import {
  FEATURE,
  GUEST_LIMIT,
  createSavedTemplate,
  deleteSavedTemplate,
  hasFeature,
  listSavedTemplates,
  paidFeatureMetadata,
  processPaddleEvent,
  verifyPaddleSignature,
} from './monetization.mjs';

const cookie = (name, value, age) =>
  `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`;
const read = (request, name) =>
  (request.headers.get('Cookie') ?? '').split(/; */).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
const random = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
const hash = async value => {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
};
const json = (data, status = 200, headers = {}) =>
  Response.json(data, {status, headers: {'Cache-Control':'no-store', ...headers}});
const redirect = (where, cookies = []) => {
  const headers = new Headers({Location:where,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null,{status:303,headers});
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (!path.startsWith('/account-api/')) return env.ASSETS.fetch(request);
    if (!env.DB) return json({error:'Accounts are unavailable.'},503);
    const callback = url.origin + '/account-api/callback';
    const isGet = request.method === 'GET';

    // Paddle webhooks are signed provider events, not browser-origin requests.
    // Verify the exact raw body before parsing or changing any access.
    if (path === '/account-api/paddle-webhook') {
      if (request.method !== 'POST') return json({error:'Request blocked.'},403);
      if (!env.PADDLE_WEBHOOK_SECRET) return json({error:'Paddle webhook verification is not configured.'},503);
      let rawBody;
      try { rawBody = await request.text(); } catch { return json({error:'Invalid event.'},400); }
      const validSignature = await verifyPaddleSignature(
        rawBody,
        request.headers.get('Paddle-Signature') ?? '',
        env.PADDLE_WEBHOOK_SECRET,
      );
      if (!validSignature) return json({error:'Invalid provider signature.'},401);
      let event;
      try { event = JSON.parse(rawBody); } catch { return json({error:'Invalid event.'},400); }
      try {
        const result = await processPaddleEvent(env.DB, event, env);
        return json({received:true,duplicate:result.duplicate === true,applied:result.applied === true});
      } catch (error) {
        if (error instanceof TypeError) return json({error:'Invalid event.'},400);
        return json({error:'Payment event processing failed. Try again.'},503);
      }
    }

    try {
      if (path === '/account-api/login' && isGet) {
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({error:'Google login is unavailable.'},503);
        const state = random();
        const verifier = random();
        const params = new URLSearchParams({
          client_id:env.GOOGLE_CLIENT_ID, redirect_uri:callback, response_type:'code',
          scope:'openid email', state, code_challenge:await hash(verifier), code_challenge_method:'S256'
        });
        return redirect('https://accounts.google.com/o/oauth2/v2/auth?' + params,
          [cookie('__Host-oauth',state + '.' + verifier,600)]);
      }
      if (path === '/account-api/callback' && isGet) {
        const clear = cookie('__Host-oauth','',0);
        const [state, verifier] = (read(request,'__Host-oauth') ?? '').split('.');
        const code = url.searchParams.get('code');
        if (!state || !verifier || !code || state !== url.searchParams.get('state')) {
          return redirect('/settings.html?login=failed',[clear]);
        }
        const response = await fetch('https://oauth2.googleapis.com/token',{
          method:'POST', body:new URLSearchParams({code,code_verifier:verifier,client_id:env.GOOGLE_CLIENT_ID,
            client_secret:env.GOOGLE_CLIENT_SECRET, redirect_uri:callback,grant_type:'authorization_code'})
        });
        if (!response.ok) return redirect('/settings.html?login=failed',[clear]);
        const {access_token} = await response.json();
        if (!access_token) return redirect('/settings.html?login=failed',[clear]);
        const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
          headers:{Authorization:'Bearer ' + access_token}
        });
        if (!profile.ok) return redirect('/settings.html?login=failed',[clear]);
        const {sub,email,email_verified} = await profile.json();
        if (!sub || !email || email_verified !== true) return redirect('/settings.html?login=failed',[clear]);
        const token = random();
        const previous = read(request,'__Host-session');
        const operations = [env.DB.prepare('INSERT INTO sessions VALUES (?,?,?,?)')
          .bind(await hash(token),sub,email,Date.now()+604800000)];
        if (previous) operations.push(env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(await hash(previous)));
        await env.DB.batch(operations);
        return redirect('/settings.html',[clear,cookie('__Host-session',token,604800)]);
      }

      const token = read(request,'__Host-session');
      const id = token ? await hash(token) : '';
      const session = id && await env.DB.prepare('SELECT subject,email FROM sessions WHERE id=? AND expires>?')
        .bind(id,Date.now()).first();
      if (path === '/account-api/status' && isGet) {
        const premium = session ? await hasFeature(env.DB, session.subject, FEATURE) : false;
        return json({
          email:session?.email ?? null,
          loginEnabled:Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
          authenticated:Boolean(session),
          premium,
          features:{[FEATURE]:premium},
          checkoutEnabled:false,
          paidExtension:paidFeatureMetadata(env),
        });
      }
      if (path === '/account-api/templates' && isGet) {
        if (!session) return json({error:'Sign in to use saved call templates.'},401);
        if (!await hasFeature(env.DB, session.subject, FEATURE)) return json({error:'Saved call templates require an active paid plan.'},402);
        return json({templates:await listSavedTemplates(env.DB, session.subject)});
      }
      if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) return json({error:'Request blocked.'},403);
      if (path === '/account-api/templates' || path === '/account-api/templates/delete') {
        if (!session) return json({error:'Sign in to use saved call templates.'},401);
        if (!await hasFeature(env.DB, session.subject, FEATURE)) return json({error:'Saved call templates require an active paid plan.'},402);
        let body;
        try { body = await request.json(); } catch { return json({error:'Invalid request.'},400); }
        if (path === '/account-api/templates/delete') {
          const id = typeof body?.id === 'string' ? body.id : '';
          const deleted = await deleteSavedTemplate(env.DB, session.subject, id);
          return deleted ? json({ok:true}) : json({error:'Saved call template not found.'},404);
        }
        try {
          const template = await createSavedTemplate(env.DB, session.subject, body);
          return json({template},201);
        } catch (error) {
          if (error.code === 'template_limit') return json({error:error.message},409);
          if (error instanceof TypeError) return json({error:error.message},400);
          throw error;
        }
      }
      if (path === '/account-api/use') {
        if (session) return json({allowed:true});
        const guest = read(request,'__Host-guest');
        const validGuest = /^[a-f0-9]{64}$/.test(guest ?? '');
        const guestId = validGuest ? guest : random();
        const counter = await env.DB.prepare(
          'INSERT INTO guest_usage (id, uses) VALUES (?,1) ON CONFLICT(id) DO UPDATE SET uses=uses+1 WHERE uses<' + GUEST_LIMIT + ' RETURNING uses'
        ).bind(await hash(guestId)).first();
        const headers = validGuest ? {} : {'Set-Cookie':cookie('__Host-guest',guestId,31536000)};
        return counter
          ? json({allowed:true,remaining:GUEST_LIMIT-counter.uses},200,headers)
          : json({allowed:false,remaining:0},429,headers);
      }
      if (path === '/account-api/logout' || path === '/account-api/delete') {
        if (path.endsWith('/delete') && session) {
          await env.DB.prepare('DELETE FROM sessions WHERE subject=?').bind(session.subject).run();
        } else if (id) {
          await env.DB.prepare('DELETE FROM sessions WHERE id=?').bind(id).run();
        }
        return json({ok:true},200,{'Set-Cookie':cookie('__Host-session','',0)});
      }
      return json({error:'Unknown action.'},404);
    } catch {
      return json({error:'Account service unavailable. Try again shortly.'},503);
    }
  }
};
