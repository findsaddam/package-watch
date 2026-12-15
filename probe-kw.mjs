// Reachability probe for the Kuwaiti operators: can this machine read each official catalogue?
import {chromium} from 'playwright-core';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const browser=await chromium.launch({channel:'chrome',headless:true});
const ctx=await browser.newContext({locale:'en-US',userAgent:UA,viewport:{width:1400,height:2000}});
const log=(k,v)=>console.log(String(k).padEnd(60),v);
async function page(url,wait=8000){
  const p=await ctx.newPage();const json=[];
  p.on('response',async r=>{try{const ct=r.headers()['content-type']||'';if(ct.includes('json')&&r.status()<400)json.push(r.url().slice(0,110)+' '+((await r.body()).length))}catch{}});
  let st='ERR';try{st=(await p.goto(url,{waitUntil:'domcontentloaded',timeout:60000}))?.status()}catch(e){st='ERR '+e.message.split('\n')[0].slice(0,70)}
  await p.waitForTimeout(wait);const t=await p.evaluate(()=>document.body?.innerText||'').catch(()=>'');
  log(url.replace('https://','').slice(0,60),`${st} text=${t.length} json=${json.length} | ${t.slice(0,70).replace(/\s+/g,' ')}`);
  for(const j of json.slice(0,8))console.log('     json',j);
  await p.close();
}
const urls=[
  'https://www.stc.com.kw/en/prepaid-plans','https://www.stc.com.kw/en/postpaid-plans','https://www.stc.com.kw/en/roaming-bundles',
  'https://www.ooredoo.com.kw/en/','https://www.ooredoo.com.kw/en/shababi','https://store.ooredoo.com.kw/mobile-plans/prepaid-plans.html',
  'https://www.virginmobile.com.kw/join/#/plan',
  'https://www.kw.zain.com/en/shop/eezee-plans','https://www.kw.zain.com/en/shop/alshabab',
];
for(const u of urls)await page(u);
for(const u of ['https://www.stc.com.kw/en/','https://www.ooredoo.com.kw/o/c/addons?pageSize=5','https://store.ooredoo.com.kw/','https://www.virginmobile.com.kw/en/','https://www.kw.zain.com/en/','https://digitalapi-gateway.stc.com.kw/b2c_cms/v1?contentType=content&featureKey=prepaidGnl'])
  {try{const r=await fetch(u,{headers:{'user-agent':UA},redirect:'manual',signal:AbortSignal.timeout(25000)});log('fetch '+u.slice(8,70),r.status)}catch(e){log('fetch '+u.slice(8,70),'ERR '+(e.cause?.code||e.message))}}
const ip=await fetch('https://ipinfo.io/json').then(r=>r.json()).catch(()=>({}));log('machine ip',`${ip.country} ${ip.org}`);
await browser.close();
