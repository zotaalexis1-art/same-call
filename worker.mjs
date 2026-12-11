const TERMS_VERSION = '2026-12-11';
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
  Response.json(data, {status, headers: {'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer', ...headers}});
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
    try {
      if (path === '/account-api/login' && isGet) {
        return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sign in</title><style>body{font:16px system-ui;background:#101820;color:#fff;margin:0;padding:24px}main{max-width:360px;margin:10vh auto}label,select,button{display:block;margin:16px 0}select,button{font:inherit;padding:14px;border-radius:12px;width:100%;box-sizing:border-box}a{color:#adceff}</style><main><h1>Sign in with Google</h1><form method="post" action="/account-api/login"><label>Age group<select name="age" required><option value="">Choose your age group</option><option value="under14">Under 14</option><option value="14-17">14–17</option><option value="18plus">18 or older</option></select></label><label><input type="checkbox" name="terms" value="${TERMS_VERSION}" required> I accept the <a href="/settings.html#terms">Terms of use</a>.</label><p><a href="/settings.html#privacy">Read the privacy notice</a></p><button>Continue with Google</button></form><a href="/settings.html">Back</a></main></html>`,{headers:{'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store','X-Frame-Options':'DENY','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'"}});
      }
      if (path === '/account-api/login' && request.method === 'POST') {
        if(request.headers.get('Origin')!==url.origin)return json({error:'Request blocked.'},403);
        if(!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))return json({error:'Invalid form.'},400);
        const raw=await request.text();if(raw.length>256)return json({error:'Invalid form.'},400);
        const form=new URLSearchParams(raw);if(!['14-17','18plus'].includes(form.get('age')))return json({error:'Account sign-in is unavailable for this age group.'},403);
        if(form.get('terms')!==TERMS_VERSION)return json({error:'Accept the current terms before signing in.'},400);
        if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return json({error:'Google login is unavailable.'},503);
        const state = random();
        const verifier = random();
        await env.DB.batch([env.DB.prepare('DELETE FROM oauth_challenges WHERE expires<=?').bind(Date.now()),env.DB.prepare('INSERT INTO oauth_challenges (state_hash,verifier_hash,expires) VALUES (?,?,?)').bind(await hash(state),await hash(verifier),Date.now()+600000)]);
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
        const challenge=await env.DB.prepare('DELETE FROM oauth_challenges WHERE state_hash=? AND verifier_hash=? AND expires>? RETURNING state_hash').bind(await hash(state),await hash(verifier),Date.now()).first();
        if(!challenge)return redirect('/settings.html?login=failed',[clear]);
        const response = await fetch('https://oauth2.googleapis.com/token',{signal:AbortSignal.timeout(10000),
          method:'POST', body:new URLSearchParams({code,code_verifier:verifier,client_id:env.GOOGLE_CLIENT_ID,
            client_secret:env.GOOGLE_CLIENT_SECRET, redirect_uri:callback,grant_type:'authorization_code'})
        });
        if (!response.ok) return redirect('/settings.html?login=failed',[clear]);
        const {access_token} = await response.json();
        if (!access_token) return redirect('/settings.html?login=failed',[clear]);
        const profile = await fetch('https://openidconnect.googleapis.com/v1/userinfo',{
          signal:AbortSignal.timeout(10000),headers:{Authorization:'Bearer ' + access_token}
        });
        if (!profile.ok) return redirect('/settings.html?login=failed',[clear]);
        const {sub,email,email_verified} = await profile.json();
        if (!sub || !email || email_verified !== true) return redirect('/settings.html?login=failed',[clear]);
        const token = random();
        const previous = read(request,'__Host-session');
        const operations = [env.DB.prepare('DELETE FROM sessions WHERE expires<=?').bind(Date.now()),env.DB.prepare('INSERT INTO legal_acceptance (subject_hash,version,accepted_at) VALUES (?,?,?) ON CONFLICT(subject_hash,version) DO UPDATE SET accepted_at=excluded.accepted_at').bind(await hash(sub),TERMS_VERSION,Date.now()),env.DB.prepare('INSERT INTO sessions VALUES (?,?,?,?)')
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
        return json({email:session?.email ?? null,loginEnabled:Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)});
      }
      if (request.method !== 'POST' || request.headers.get('Origin') !== url.origin) return json({error:'Request blocked.'},403);
      if (path === '/account-api/use') {
        if (session) return json({allowed:true});
        const guest = read(request,'__Host-guest');
        const validGuest = /^[a-f0-9]{64}$/.test(guest ?? '');
        const guestId = validGuest ? guest : random();
        const counter = await env.DB.prepare(
          'INSERT INTO guest_usage (id, uses) VALUES (?,1) ON CONFLICT(id) DO UPDATE SET uses=uses+1 WHERE uses<3 RETURNING uses'
        ).bind(await hash(guestId)).first();
        const headers = validGuest ? {} : {'Set-Cookie':cookie('__Host-guest',guestId,31536000)};
        return counter
          ? json({allowed:true,remaining:3-counter.uses},200,headers)
          : json({allowed:false,remaining:0},429,headers);
      }
      if (path === '/account-api/logout' || path === '/account-api/delete') {
        if (path.endsWith('/delete') && session) {
          await env.DB.batch([env.DB.prepare('DELETE FROM sessions WHERE subject=?').bind(session.subject),env.DB.prepare('DELETE FROM legal_acceptance WHERE subject_hash=?').bind(await hash(session.subject))]);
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
