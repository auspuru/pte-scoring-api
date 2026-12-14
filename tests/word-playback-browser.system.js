'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const puppeteer=require('puppeteer');
const {fixture:authFixture}=require('./helpers/auth-server');
for(const width of [1366,390])test('Kokoro in Reading and SWT at '+width+'px',{timeout:150000},async t=>{
 const f=await authFixture(t),username='reading-workspace-'+width,password='Synthetic-pass-123';await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage();await page.setViewport({width,height:900});page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(f.base,{waitUntil:'domcontentloaded'});await page.locator('#loginUsername').fill(username);await page.locator('#loginPassword').fill(password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&passages.length>1&&essays.length>1);
 const requests=[];
 const clip=require('node:fs').readFileSync(process.env.KOKORO_TEST_CLIP||'public/assets/ra-preview/ra-1-en-us.mp3');
 await page.evaluate(()=>{
   const NativeAudio=window.Audio;
   window.Audio=class extends NativeAudio{constructor(...args){super(...args);window.lastSample=this;}};
 });
 await page.setRequestInterception(true);
 page.on('request',r=>{
  const u=new URL(r.url());
  if(u.pathname!='/api/pronunciation/word')return r.continue();
  requests.push(u.searchParams.get('word'));
  if(requests.length%2===0)return r.respond({status:200,contentType:process.env.KOKORO_TEST_CLIP?'audio/wav':'audio/mpeg',body:clip}).catch(()=>{});
  setTimeout(()=>r.respond({status:503,body:'Unavailable'}).catch(()=>{}),700);
 });
 page.setDefaultTimeout(12000);
 for(const type of ['swt','dropdown','mcma','wordbank','reorder','mcsa']){
  await page.evaluate(type=>switchSection(type==='swt'?type:'reading-'+type),type);
  await page.locator(type==='swt'?'[data-swt-open]':'#readingPane [data-practice-uid]').click();
  if(type==='reorder')await page.locator('.reading-reorder-vocabulary summary').click();
  const selector=(type==='swt'?'#passageBody':'#readingPane')+' .practice-vocabulary-word';
  const button=await page.waitForSelector(selector,{visible:true});
  const word=await button.evaluate(el=>el.textContent),start=requests.length;
  await button.click();
  const popup='#practice-vocabulary-meaning';
  await page.waitForSelector(popup,{visible:true});
  await page.waitForFunction(()=>document.querySelector('#practice-vocabulary-meaning').textContent.includes('Audio unavailable'));
  assert.equal(requests[start],word);
  await page.locator(popup+' button::-p-text(Hear pronunciation)').click();
  await page.waitForFunction(()=>window.lastSample?.currentTime>0&&!window.lastSample.paused);
  await page.keyboard.press('Escape');
  assert.ok(await page.evaluate(()=>window.lastSample.paused));
  await page.waitForSelector(popup,{hidden:true});
  assert.equal(requests[start+1],word);
  if(type==='swt')await page.locator('#summaryInput').fill('Practice answer');
  if(type==='dropdown')await page.select('#readingPane select[data-answer="0"]',await page.$eval('#readingPane select[data-answer="0"]',el=>el.options[1].value));
  console.log(width,type,'ok');
 }
 assert.deepEqual(errors,[]);
});
