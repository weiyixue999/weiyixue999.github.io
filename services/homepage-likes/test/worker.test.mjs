import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import worker from '../src/worker.mjs';
const origin = 'https://weiyixue999.github.io';
const a = '11111111-1111-4111-8111-111111111111';
const b = '22222222-2222-4222-8222-222222222222';
function database(sqlite) {
  return {
    prepare(sql) {
      let params = [];
      const self = {
        bind(...args) { params = args; return self; },
        async first() { return sqlite.prepare(sql).get(...params); },
        async execute() {
          const statement = sqlite.prepare(sql);
          return { results: /^SELECT/i.test(sql) ? statement.all(...params) : (statement.run(...params), []) };
        }
      };
      return self;
    },
    async batch(statements) {
      sqlite.exec('BEGIN');
      try { const out=[]; for (const s of statements) out.push(await s.execute()); sqlite.exec('COMMIT'); return out; }
      catch(error) { sqlite.exec('ROLLBACK'); throw error; }
    }
  };
}
function setup() {
  const sql = new DatabaseSync(':memory:');
  sql.exec(readFileSync(new URL('../migrations/0001_likes.sql', import.meta.url), 'utf8'));
  return { sql, env: { ALLOWED_ORIGIN: origin, DB: database(sql), WRITE_LIMITER: { async limit() { return { success:true }; } } } };
}
function req(method='GET', payload, extra={}) {
  return new Request('https://likes.example/api/likes', {
    method, headers: {Origin:origin, ...(method==='PUT' ? {'Content-Type':'application/json'} : {}), ...extra},
    ...(payload !== undefined ? { body:JSON.stringify(payload) } : {})
  });
}
async function call(env, method, payload, headers) { const r=await worker.fetch(req(method,payload,headers),env); return {status:r.status, data:await r.json()}; }
test('global count shared across visitors; replay-safe like and unlike',async()=>{
  const {env,sql}=setup();
  assert.deepEqual((await call(env,'GET')).data,{count:0,liked:false});
  for(let i=0;i<3;i++) assert.deepEqual((await call(env,'PUT',{visitorId:a,liked:true})).data,{count:1,liked:true});
  assert.deepEqual((await call(env,'GET',undefined,{'X-Visitor-Id':b})).data,{count:1,liked:false});
  assert.deepEqual((await call(env,'PUT',{visitorId:b,liked:true})).data,{count:2,liked:true});
  assert.deepEqual((await call(env,'GET',undefined,{'X-Visitor-Id':a})).data,{count:2,liked:true});
  for(let i=0;i<2;i++) assert.deepEqual((await call(env,'PUT',{visitorId:a,liked:false})).data,{count:1,liked:false});
  assert.deepEqual((await call(env,'PUT',{visitorId:b,liked:false})).data,{count:0,liked:false});
  await call(env,'PUT',{visitorId:a,liked:true});
  const rows=sql.prepare('SELECT * FROM homepage_likes').all();
  assert.equal(rows[0].visitor_hash.length,64);assert.notEqual(rows[0].visitor_hash,a);
});
test('valid preflight, exact origin, no-store responses',async()=>{
  const {env}=setup();
  const preflight=await worker.fetch(req('OPTIONS'),env);
  assert.equal(preflight.status,204);assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),origin);
  const bad=await worker.fetch(req('PUT',{visitorId:a,liked:true},{Origin:'https://elsewhere.example'}),env);
  assert.equal(bad.status,403);assert.equal(bad.headers.has('Access-Control-Allow-Origin'),false);
  const response=await worker.fetch(req(),env);assert.equal(response.headers.get('Cache-Control'),'no-store');
  assert.equal((await worker.fetch(new Request('https://likes.example/api/likes',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({visitorId:a,liked:true})}),env)).status,403);
});
test('invalid and oversized bodies cannot change count',async()=>{
  const {env}=setup();
  for(const payload of [{},{visitorId:'bad',liked:true},{visitorId:a,liked:1},null]) assert.equal((await call(env,'PUT',payload)).status,400);
  assert.equal((await call(env,'PUT',{visitorId:a,liked:true,padding:'x'.repeat(600)})).status,413);
  assert.equal((await call(env,'PUT',{visitorId:a,liked:true},{'Content-Type':'text/plain'})).status,415);
  assert.equal((await call(env,'DELETE')).status,405);
  assert.equal((await call(env,'GET',undefined,{'X-Visitor-Id':'bad'})).status,400);
  assert.equal((await call(env,'GET')).data.count,0);
});
test('rate limiting and database failure return safe errors',async()=>{
  const {env}=setup();env.WRITE_LIMITER.limit=async()=>({success:false});
  assert.equal((await call(env,'PUT',{visitorId:a,liked:true})).status,429);
  env.DB.prepare=()=>{throw Error('secret internals')};
  const r=await call(env,'GET');assert.equal(r.status,503);assert.equal(JSON.stringify(r.data).includes('secret'),false);
});
