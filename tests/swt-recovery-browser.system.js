'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {Pool}=require('pg');
const puppeteer=require('puppeteer');
const {fixture}=require('./helpers/auth-server');
const {testDatabaseUrl}=require('./helpers/full-mock-systems');

test('SWT keeps a held answer available in the built portal across reload and isolates the next user',{timeout:90000},async t=>{
  const connectionString=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
  const schema='swt_browser_'+randomUUID().replaceAll('-','');
  const pool=new Pool({connectionString});
  await pool.query('CREATE SCHEMA '+schema);
  t.after(async()=>{
    try{await pool.query('DROP SCHEMA '+schema+' CASCADE');}
    finally{await pool.end();}
  });
  const db=new URL(connectionString);
  db.searchParams.set('options','-c search_path='+schema);
  await t.test('A saved response can be opened without another grading request',async t=>{
    const f=await fixture(t,{databaseUrl:db.toString()});
    const owner='swt-browser-owner',other='swt-browser-other',password='Synthetic-pass-123';
    const text='The independent workforce survey identified several different kinds of employment.';
    for(const username of [owner,other]){
      const registration=await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
      assert.equal(registration.body.success,true);
    }
    const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    await page.setViewport({width:1280,height:900});
    page.setDefaultTimeout(14000);
    const errors=[],grades=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request',r=>{
      const url=new URL(r.url());
      if(url.origin!==f.base)return r.abort();
      if(r.method()==='POST'&&url.pathname==='/api/grade')grades.push(url.pathname);
      return r.continue();
    });
    const ready=async user=>{
      await page.waitForFunction(name=>currentUserId===name && document.getElementById('appShell')?.style.display==='grid'
        && document.getElementById('loadingVeil')?.classList.contains('hidden') && passages.length>1,{},user);
      await page.evaluate(()=>SwtRecovery.ready());
    };
    const login=async user=>{
      await page.locator('#loginUsername').fill(user);
      await page.locator('#loginPassword').fill(password);
      await page.locator('#loginSubmitBtn').click();
      await ready(user);
    };
    const openQuestion=async()=>{
      await page.evaluate(()=>switchSection('swt'));
      const action='#swtQuestionLibrary.active [data-question-key="910108"] [data-swt-open]';
      await page.waitForSelector(action,{visible:true});
      await page.locator(action).click();
      await page.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
    };
    const inspect=async()=>{
      await page.waitForFunction(()=>!swtGradingPending && SwtRecovery.outstanding().some(item=>item.passageId===910108&&item.status==='held'));
      const details='#swtPracticeScreen.active #swtPreviousAttempts details';
      await page.waitForSelector(details,{visible:true});
      assert.match(await page.$eval('#swtPreviousAttempts',e=>e.innerText),/Saved responses/);
      const score=await page.evaluate(()=>SwtRecovery.outstanding().find(r=>r.passageId===910108).preview.estimate90);
      assert.ok(Number.isInteger(score) && score>=1 && score<=90);
      assert.ok((await page.$eval('#swtPreviousAttempts',e=>e.innerText)).includes('Provisional '+score+'/90'));
      await page.locator(details+' summary').click();
      await page.waitForSelector(details+'[open] p',{visible:true});
      assert.equal(await page.$eval(details+' p',e=>e.textContent),text);
      assert.equal(await page.evaluate(()=>localAccountProgress().history?.[910108]?.length||0),0);
      assert.equal(await page.evaluate(()=>timerOn),false);
      assert.equal(grades.length,1);
    };
    await page.goto(f.base,{waitUntil:'domcontentloaded'});
    await login(owner);
    await openQuestion();
    await page.locator('#summaryInput').fill(text);
    await page.locator('#scoreBtn').click();
    await inspect();
    await page.reload({waitUntil:'domcontentloaded'});
    await ready(owner);
    await inspect();
    await page.evaluate(()=>signOut());
    await login(other);
    assert.deepEqual(await page.evaluate(()=>SwtRecovery.outstanding()),[]);
    await openQuestion();
    assert.equal(await page.$eval('#summaryInput',e=>e.value),'');
    assert.equal(await page.$eval('#swtPreviousAttempts',e=>e.textContent.includes('Saved responses')),false);
    assert.equal(await page.$eval('#swtPane',(e,prior)=>e.textContent.includes(prior),text),false);
    assert.equal(grades.length,1);
    assert.deepEqual(errors,[]);
  });
});
