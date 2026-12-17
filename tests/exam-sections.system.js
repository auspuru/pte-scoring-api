'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const puppeteer=require('puppeteer');
const {fixture}=require('./helpers/auth-server');
const path=require('node:path');
const fs=require('node:fs');

test('Reading and Writing start only after untimed preparation', {timeout:150000}, async t=>{
  const f=await fixture(t);
  const username='section-layout',password='Synthetic-pass-123';
  assert.equal((await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'})).body.success,true);
  const browser=await puppeteer.launch({executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH});
  t.after(()=>browser.close());
  for(const kind of ['reading','writing']) await t.test(kind,async st=>{
    const ctx=await browser.createBrowserContext(),p=await ctx.newPage();
    st.after(()=>ctx.close());
    const errors=[],starts=[];
    p.on('pageerror',e=>errors.push(e.message));
    await p.setRequestInterception(true);
    p.on('request',req=>{
      const url=new URL(req.url());
      if(url.origin!==f.base && !['blob:','data:'].includes(url.protocol))return req.abort();
      if(req.method()==='POST' && url.pathname.endsWith('/attempts'))starts.push(url.pathname);
      return req.continue();
    });
    p.setDefaultTimeout(16000);
    await p.setViewport({width:1280,height:720});
    await p.goto(f.base,{waitUntil:'domcontentloaded'});
    await p.locator('#loginUsername').fill(username);
    await p.locator('#loginPassword').fill(password);
    await p.locator('#loginSubmitBtn').click();
    await p.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid' && document.getElementById('loadingVeil')?.classList.contains('hidden'));
    try {
      await p.evaluate(kind=>{
        let full=null;
        Object.defineProperty(document,'fullscreenElement',{get:()=>full});
        document.documentElement.requestFullscreen=async()=>{full=document.documentElement;document.dispatchEvent(new Event('fullscreenchange'));};
        document.exitFullscreen=async()=>{full=null;document.dispatchEvent(new Event('fullscreenchange'));};
        if(kind==='reading')switchSection('reading',{readingRequest:{mockId:'practice-mock-1'}});
        else switchSection('writing-run',{labRequest:{testId:'writing-mock-1'}});
      },kind);
      async function capture(name,selector) {
        await p.waitForSelector(selector,{visible:true});
        for(const [width,height] of [[1280,720],[1366,768],[1440,900],[1536,864],[1920,1080]]){
          await p.setViewport({width,height});
          if(process.env.EXAM_SCREENSHOTS){
            fs.mkdirSync(process.env.EXAM_SCREENSHOTS,{recursive:true});
            await p.screenshot({path:path.join(process.env.EXAM_SCREENSHOTS,kind+'-'+name+'-'+width+'.png')});
          }
          assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
        }
      }
      for(const step of [1,2,3,5,6]){
        if(step===3 && !await p.$('.ipt-prep[data-step="3"]'))continue;
        await capture('prep'+step,'.ipt-prep[data-step="'+step+'"]');
        if(step===2)for(const input of await p.$$('.ipt-prep .checks input'))await input.click();
        if(step===5)assert((await p.$$('.overview li')).length>0);
        assert.equal(starts.length,0);
        await p.click('.ipt-prep .ipt-next');
      }
      await capture('question',kind==='reading'?'.reading-exam-header':'#lab .exam-header');
      assert.deepEqual(errors,[]);
    }catch(e){
      st.diagnostic(await p.evaluate(()=>document.body.innerText.slice(-700)));
      st.diagnostic(JSON.stringify(errors));
      throw e;
    }
  });
});
