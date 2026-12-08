import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {JSDOM} from 'jsdom';
const script=readFileSync(new URL('../../../assets/js/homepage-like.js',import.meta.url),'utf8');
const component=readFileSync(new URL('../../../_includes/homepage-like.html',import.meta.url),'utf8').replace(/{%.*?%}/g,'').replace(/{{.*?}}/g,'https://likes.example/api/likes');
const visitor='11111111-1111-4111-8111-111111111111';
const tick=()=>new Promise(r=>setTimeout(r,10));
function mount(fetcher) {
 const dom=new JSDOM(component,{url:'https://weiyixue999.github.io',runScripts:'outside-only'});
 dom.window.fetch=fetcher;
 dom.window.localStorage.setItem('weiyi-homepage-like-visitor-v1',visitor);
 dom.window.eval(script);
 return dom;
}
test('read server count, like, unlike, and persist visitor identity',async()=>{
 const calls=[];
 const dom=mount(async(url,options)=>{
  calls.push(options);
  const liked=options.method==='PUT' ? JSON.parse(options.body).liked : false;
  return {ok:true,json:async()=>({count:liked?8:7,liked})};
 });
 await tick();const d=dom.window.document;const b=d.querySelector('button');
 assert.equal(d.querySelector('[data-like-count]').textContent,'7');assert.equal(b.disabled,false);
 b.click();b.click();await tick();
 assert.equal(calls.length,2);assert.equal(b.getAttribute('aria-pressed'),'true');
 assert.equal(d.querySelector('[data-like-count]').textContent,'8');
 assert.equal(JSON.parse(calls[1].body).visitorId,visitor);
 b.click();await tick();assert.equal(b.getAttribute('aria-pressed'),'false');
 dom.window.close();
});
test('network failure never fabricates count; retry fetches before mutating',async()=>{
 let calls=0;const methods=[];
 const dom=mount(async(url,o)=>{methods.push(o.method);if(++calls===1)throw Error('offline');return {ok:true,json:async()=>({count:12,liked:true})};});
 await tick();const d=dom.window.document;
 assert.equal(d.querySelector('[data-like-count]').textContent,'—');
 assert.equal(d.querySelector('[data-like-label]').textContent,'Retry');
 d.querySelector('button').click();await tick();assert.deepEqual(methods,['GET','GET']);
 assert.equal(d.querySelector('[data-like-count]').textContent,'12');dom.window.close();
});
test('uncertain write is reconciled by GET, not retried as a toggle',async()=>{
 const methods=[];let n=0;
 const dom=mount(async(url,o)=>{methods.push(o.method);if(++n===2)throw Error('timeout after server commit');return {ok:true,json:async()=>({count:n===1?4:5,liked:n!==1})};});
 await tick();const b=dom.window.document.querySelector('button');b.click();await tick();b.click();await tick();
 assert.deepEqual(methods,['GET','PUT','GET']);assert.equal(b.getAttribute('aria-pressed'),'true');dom.window.close();
});
test('a blocked localStorage uses a per-visit identity and explains it',async()=>{
 const dom=new JSDOM(component,{url:'https://weiyixue999.github.io',runScripts:'outside-only'});
 Object.defineProperty(dom.window,'localStorage',{get(){throw Error('blocked')}});
 dom.window.fetch=async()=>({ok:true,json:async()=>({count:0,liked:false})});
 dom.window.eval(script);await tick();
 assert.match(dom.window.document.querySelector('[data-like-status]').textContent,/only for this visit/);
 assert.equal(dom.window.document.querySelector('button').disabled,false);dom.window.close();
});
