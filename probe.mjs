// Reachability probe: can this machine read each operator's official catalogue?
import {chromium} from 'playwright-core';
const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const browser=await chromium.launch({channel:'chrome',headless:true});
const ctx=await browser.newContext({locale:'en-US',userAgent:UA,viewport:{width:1400,height:2000}});
async function page(url,wait=6000){const p=await ctx.newPage();let st='ERR';try{st=(await p.goto(url,{waitUntil:'domcontentloaded',timeout:60000}))?.status()}catch(e){st='ERR '+e.message.slice(0,80)}
 await p.waitForTimeout(wait);const t=await p.evaluate(()=>document.body?.innerText||'').catch(()=>'');return {p,st,len:t.length,t}}
const log=(k,v)=>console.log(k.padEnd(28),v);
{const {p,st,len}=await page('https://www.stc.com.sa/content/stc/sa/en/personal/mobile/prepaid.html');log('stc page',st+' '+len);
 const r=await p.evaluate(async()=>{try{const x=await fetch('/bin/public/subscriptionoptions?type=new&lang=en',{headers:{accept:'application/json'}});return x.status+' '+(await x.text()).length}catch(e){return 'ERR '+e.message}});log('stc store api',r);await p.close()}
for(const u of ['https://www.mobily.com.sa/web/en/personal/mobile/prepaid/voice-prepaid-plans/','https://www.mobily.com.sa/consumer/udxp/plans/details?planId=bedaya_9990&lang=en','https://www.mobily.com.sa/wps/portal/web/personal/roaming-bundle',
 'https://shop.sa.zain.com/en/','https://sa.zain.com/en/roaming/gcc'])
 {const {p,st,len,t}=await page(u,u.includes('udxp')?10000:6000);log(u.replace('https://','').slice(0,60),st+' '+len+' '+t.slice(0,80).replace(/\s+/g,' '));await p.close()}
for(const u of ['https://www.mobily.com.sa/','https://sa.zain.com/en/roaming/gcc','https://www.stc.com.sa/'])
 {try{const r=await fetch(u,{headers:{'user-agent':UA},redirect:'manual',signal:AbortSignal.timeout(20000)});log('fetch '+u.slice(8,40),r.status)}catch(e){log('fetch '+u.slice(8,40),'ERR '+e.message)}}
const ip=await fetch('https://ipinfo.io/json').then(r=>r.json()).catch(()=>({}));log('runner ip',`${ip.country} ${ip.org}`);
await browser.close();
