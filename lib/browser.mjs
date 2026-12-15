// Shared headless Chrome session for the readers.
import {chromium} from 'playwright-core';
export const UA='Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
export async function openBrowser(){
  const browser=await chromium.launch({channel:'chrome',headless:true});
  const ctx=await browser.newContext({locale:'en-US',userAgent:UA,viewport:{width:1400,height:2200}});
  return {browser,ctx};
}
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Render a page and return its text, html and the JSON responses it loaded. Retries on failure.
export async function render(ctx,url,{wait=7000,tries=3,minText=500,expand=true,captureJson=false}={}){
  let last='';
  for(let i=1;i<=tries;i++){
    const page=await ctx.newPage();const json=[];
    if(captureJson)page.on('response',async r=>{try{const ct=r.headers()['content-type']||'';if(ct.includes('json'))json.push({url:r.url(),body:await r.json()})}catch{}});
    let status=null;
    try{status=(await page.goto(url,{waitUntil:'domcontentloaded',timeout:70000}))?.status()??null}catch(e){last=e.message}
    await page.waitForTimeout(wait);
    if(expand){await page.evaluate(()=>document.querySelectorAll('[aria-expanded="false"],.accordion-button.collapsed').forEach(e=>{try{e.click()}catch{}})).catch(()=>{});await page.waitForTimeout(800)}
    const text=await page.evaluate(()=>document.body?.innerText||'').catch(()=> '');
    const html=await page.content().catch(()=> '');
    const finalUrl=page.url();
    if(status===404||status===410){await page.close();return {ok:false,status,text,html,json,url:finalUrl,notFound:true}}
    if(status&&status<400&&text.length>=minText){const out={ok:true,status,text,html,json,url:finalUrl,page:null};await page.close();return out}
    last=`status ${status} text ${text.length}`;await page.close();await sleep(2000*i);
  }
  return {ok:false,status:null,text:'',html:'',json:[],error:last};
}
// Run fn over items with limited parallelism.
export async function pool(items,n,fn){const out=new Array(items.length);let i=0;
  await Promise.all(Array.from({length:Math.min(n,items.length)},async()=>{while(i<items.length){const k=i++;out[k]=await fn(items[k],k)}}));return out}
// Helpers for parsing
export const num=s=>{if(s==null)return undefined;const m=String(s).replace(/,/g,'').match(/-?\d+(\.\d+)?/);return m?Number(m[0]):undefined};
export const lines=t=>String(t||'').split('\n').map(s=>s.replace(/\s+/g,' ').trim()).filter(Boolean);
