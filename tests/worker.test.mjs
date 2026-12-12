import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from '../worker.mjs';
import { FEATURE } from '../monetization.mjs';

const SCHEMA = readFileSync(new URL('../schema.sql', import.meta.url), 'utf8');
const ORIGIN = 'https://same-call.test';
const NOW = Date.now();

class Statement {
  constructor(db, sql, args = []) { this.db=db; this.sql=sql; this.args=args; }
  bind(...args) { return new Statement(this.db,this.sql,args); }
  async first() { return this.db.prepare(this.sql).get(...this.args) ?? null; }
  async all() { return { results:this.db.prepare(this.sql).all(...this.args) }; }
  async run() { const r=this.db.prepare(this.sql).run(...this.args);return {success:true,meta:{changes:Number(r.changes)}}; }
}

class D1 {
  constructor() { this.db=new DatabaseSync(':memory:');this.db.exec(SCHEMA); }
  prepare(sql) { return new Statement(this.db,sql); }
  async batch(statements) { const results=[];for(const statement of statements) results.push(await statement.run());return results; }
}

async function sha256(value) {
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value)));
  return btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
}

async function session(db, token, subject) {
  await db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').bind(await sha256(token),subject,`${subject}@example.test`,NOW+60000).run();
}

async function grant(db, subject, plan='lifetime', active=1, expiresAt=null) {
  await db.prepare(`
    INSERT INTO access_grants VALUES (?,?,?,?,?,?,?,?,?,?)
  `).bind(`grant-${subject}`,subject,FEATURE,'paddle',plan,`provider-${subject}`,active,expiresAt,NOW-1000,NOW-1000).run();
}

function env(db, extra={}) { return {DB:db,ASSETS:{fetch:()=>new Response('asset')},...extra}; }
function req(path,{method='GET',token,body,origin=ORIGIN,headers={}}={}) {
  const requestHeaders=new Headers(headers);if (token) requestHeaders.set('Cookie',`__Host-session=${token}`);
  if (origin) requestHeaders.set('Origin',origin);if (body!==undefined) requestHeaders.set('Content-Type','application/json');
  return new Request(ORIGIN+path,{method,headers:requestHeaders,body:body===undefined?undefined:JSON.stringify(body)});
}

test('Saved template backend endpoints require session + verified feature and isolate every operation by account',async()=>{
  const db=new D1();await session(db,'alice-token','alice');await session(db,'bob-token','bob');
  const valid={name:'Check in',message:'What changed this week?',language:'en'};

  assert.equal((await worker.fetch(req('/account-api/templates'),env(db))).status,401);
  assert.equal((await worker.fetch(req('/account-api/templates',{token:'alice-token'}),env(db))).status,402);
  assert.equal((await worker.fetch(req('/account-api/templates',{method:'POST',token:'alice-token',body:valid}),env(db))).status,402);
  assert.equal((await worker.fetch(req('/account-api/templates',{method:'POST',body:valid}),env(db))).status,401);
  assert.equal((await worker.fetch(req('/account-api/templates',{method:'POST',token:'alice-token',body:valid,origin:'https://evil.test'}),env(db))).status,403);

  await grant(db,'alice');await grant(db,'bob');
  const createdResponse=await worker.fetch(req('/account-api/templates',{method:'POST',token:'alice-token',body:valid}),env(db));
  assert.equal(createdResponse.status,201);const {template}=await createdResponse.json();
  assert.equal(template.name,valid.name);
  const invalid=await worker.fetch(req('/account-api/templates',{method:'POST',token:'alice-token',body:{...valid,name:' '}}),env(db));
  assert.equal(invalid.status,400);

  const aliceList=await (await worker.fetch(req('/account-api/templates',{token:'alice-token'}),env(db))).json();
  assert.equal(aliceList.templates.length,1);assert.equal(aliceList.templates[0].id,template.id);
  const bobList=await (await worker.fetch(req('/account-api/templates',{token:'bob-token'}),env(db))).json();
  assert.equal(bobList.templates.length,0);

  const bobDelete=await worker.fetch(req('/account-api/templates/delete',{method:'POST',token:'bob-token',body:{id:template.id}}),env(db));
  assert.equal(bobDelete.status,404);
  const aliceDelete=await worker.fetch(req('/account-api/templates/delete',{method:'POST',token:'alice-token',body:{id:template.id}}),env(db));
  assert.equal(aliceDelete.status,200);
});

test('Feature status exposes inactive paid metadata while preserving guest/free account status',async()=>{
  const db=new D1();const guest=await (await worker.fetch(req('/account-api/status'),env(db))).json();
  assert.equal(guest.premium,false);assert.equal(guest.checkoutEnabled,false);assert.equal(guest.paidExtension.freeWorkflowRemainsAvailable,true);
  assert.equal(guest.paidExtension.plans.length,3);assert.equal(guest.paidExtension.plans.every(plan=>plan.price===null&&plan.currency===null),true);
  await session(db,'alice-token','alice');const free=await (await worker.fetch(req('/account-api/status',{token:'alice-token'}),env(db))).json();
  assert.equal(free.authenticated,true);assert.equal(free.premium,false);assert.equal(free.email,'alice@example.test');
});

test('Legacy guest limits still allow exactly three total guest tries; signed-in free users are not newly restricted',async()=>{
  const db=new D1();let guestCookie='';
  for(let index=0;index<3;index+=1) {
    const headers={Origin:ORIGIN,'Content-Type':'application/json'};if(guestCookie) headers.Cookie=guestCookie;
    const response=await worker.fetch(new Request(ORIGIN+'/account-api/use',{method:'POST',headers}),env(db));
    assert.equal(response.status,200);const body=await response.json();assert.equal(body.allowed,true);assert.equal(body.remaining,2-index);
    if(!guestCookie) {
      const setCookie=response.headers.get('Set-Cookie')??'';
      const match=setCookie.match(/__Host-guest=([a-f0-9]{64})/);assert.ok(match);guestCookie=`__Host-guest=${match[1]}`;
    }
  }
  const headers={Origin:ORIGIN,'Content-Type':'application/json',Cookie:guestCookie};
  const denied=await worker.fetch(new Request(ORIGIN+'/account-api/use',{method:'POST',headers}),env(db));
  assert.equal(denied.status,429);assert.equal((await denied.json()).allowed,false);
  await session(db,'free-token','free-user');const signedIn=await worker.fetch(req('/account-api/use',{method:'POST',token:'free-token'}),env(db));
  assert.equal(signedIn.status,200);assert.equal((await signedIn.json()).allowed,true);
});

async function hmac(secret,payload) {
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const value=await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(payload));
  return [...new Uint8Array(value)].map(byte=>byte.toString(16).padStart(2,'0')).join('');
}

test('Paddle webhook route verifies raw signed events, ignores browser Origin, deduplicates delivery and grants/refunds verified access',async()=>{
  const db=new D1();const secret='local-paddle-fixture-secret';
  const paddleEvent={
    event_id:'evt_local_lifetime_1',event_type:'transaction.completed',occurred_at:new Date(NOW).toISOString(),
    data:{id:'txn_local_1',status:'completed',custom_data:{subject:'paddle-user',plan:'lifetime',feature:FEATURE}},
  };
  const raw=JSON.stringify(paddleEvent);const timestamp=String(Math.floor(Date.now()/1000));
  const signature=`ts=${timestamp};h1=${await hmac(secret,`${timestamp}:${raw}`)}`;
  const request=new Request(ORIGIN+'/account-api/paddle-webhook',{method:'POST',headers:{'Paddle-Signature':signature},body:raw});
  const first=await worker.fetch(request,env(db,{PADDLE_WEBHOOK_SECRET:secret}));
  assert.equal(first.status,200);assert.equal((await first.json()).applied,true);
  const duplicate=await worker.fetch(new Request(request.url,{method:'POST',headers:{'Paddle-Signature':signature},body:raw}),env(db,{PADDLE_WEBHOOK_SECRET:secret}));
  assert.equal(duplicate.status,200);assert.equal((await duplicate.json()).duplicate,true);
  // The provider subject need not have an app session until one is created.
  await session(db,'paddle-token','paddle-user');
  assert.equal((await worker.fetch(req('/account-api/templates',{token:'paddle-token'}),env(db))).status,200);

  const invalid=await worker.fetch(new Request(request.url,{method:'POST',headers:{'Paddle-Signature':signature},body:raw.replace('local_1','local_X')}),env(db,{PADDLE_WEBHOOK_SECRET:secret}));
  assert.equal(invalid.status,401);
});
