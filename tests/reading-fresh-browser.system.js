'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const puppeteer=require('puppeteer');
const {fixture:authFixture}=require('./helpers/auth-server');
for(const width of [1366,390])test('Answering fresh Reading questions after submission at '+width+'px',{timeout:150000},async t=>{
 const f=await authFixture(t),username='reading-workspace-'+width,password='Synthetic-pass-123';await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage();await page.setViewport({width,height:900});page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(f.base,{waitUntil:'domcontentloaded'});await page.locator('#loginUsername').fill(username);await page.locator('#loginPassword').fill(password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&passages.length>1&&essays.length>1);
 const click=selector=>page.locator('#readingPane '+selector).click();
 const read=()=>page.evaluate(()=>AccountProgress.unpackReading(LocalStore.get(ReadingPractice.storageKey(currentUserId))));
 if(width===390)await page.evaluate(()=>{
  const write=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(key.includes('ipt_reading_v1'))throw new DOMException('Full','QuotaExceededError');
   return write.call(this,key,value);
  };
 });
 for(const type of ['dropdown','mcma','reorder','wordbank','mcsa']){
  await page.evaluate(type=>switchSection('reading-'+type),type);
  await click('[data-practice-uid]');
  await page.waitForSelector('#readingPane .reading-question fieldset:enabled',{visible:true});
  const first=(await read()).session;
  for(const fresh of [false,true]){
   if(fresh){
    await click('.reading-practice-dock [data-action="retry-question"]');
    await page.waitForSelector('#readingPane .reading-question fieldset:enabled',{visible:true});
    const attempt=(await read()).session;
    assert.notEqual(first.id,attempt.id);
    assert.equal(attempt.practiceUid,first.practiceUid);
    assert.deepEqual(attempt.answers[attempt.practiceUid]||[],[]);
   }
   await click('[data-action="check"]');
   assert.ok(await page.$('#readingPane .reading-question fieldset:enabled'));
   if(type==='dropdown'){
    await click('[data-answer="0"]');
    await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');
   }else if(type==='wordbank'){
    await click('[data-word]');await click('[data-blank="0"]');
   }else if(type==='reorder'){
    await click('[data-paragraph]');await click('[data-transfer="target"]');
   }else await click('.reading-choice');
   await page.waitForFunction(()=>{
    const s=AccountProgress.unpackReading(LocalStore.get(ReadingPractice.storageKey(currentUserId))).session;
    return s.answers[s.questions[0].uid]?.length;
   },{timeout:5000});
   const s=(await read()).session;
   assert.ok(s.answers[s.questions[0].uid]?.length,type+' response was not saved');
   await click('[data-action="check"]');
   await click('[data-action="edit-answer"]');
   assert.ok(await page.$('#readingPane .reading-question fieldset:enabled'));
   assert.deepEqual((await read()).session.answers,s.answers);
   if(!fresh){
    await click('[data-action="submit"]');
    await page.waitForSelector('#readingPane [data-review-session]',{visible:true});
   }
  }
  assert((await read()).history.some(a=>a.id===first.id));
 }
 assert.deepEqual(errors,[]);
});
