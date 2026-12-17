'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const {fixture} = require('./helpers/auth-server');
const {groups} = require('../public/practice-catalogue');

test('Desktop practice opens and returns from all 16 non-reading tasks without grading', {timeout:150000}, async t=>{
  const f = await fixture(t);
  const username = 'desktop-practice', password = 'Synthetic-pass-123';
  assert.equal((await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'})).body.success,true);
  assert.equal((await f.request('/api/admin/speaking-access',{username,enabled:true},null,true)).status,200);
  const browser = await puppeteer.launch({headless:true,defaultViewport:{width:1440,height:900},executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||undefined});
  t.after(()=>browser.close());
  const page = await browser.newPage();
  const errors = [], grades = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setRequestInterception(true);
  page.on('request',r=>{
    const url = new URL(r.url());
    if (r.method()==='POST' && /\/(grade|score|submit)(\/|$)/.test(url.pathname)) grades.push(url.pathname);
    return url.origin===f.base ? r.continue() : r.abort();
  });
  await page.evaluateOnNewDocument(()=>{
    localStorage.setItem('ipt.practice.desktop','all');
  });
  await page.goto(f.base,{waitUntil:'domcontentloaded'});
  await page.locator('#loginUsername').fill(username);
  await page.locator('#loginPassword').fill(password);
  await page.locator('#loginSubmitBtn').click();
  await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid' && document.getElementById('loadingVeil')?.classList.contains('hidden'));
  const routes = groups.filter(g=>g.id!=='reading').flatMap(g=>g.tasks.map(t=>t.route));
  assert.equal(new Set(routes).size,16);
  page.setDefaultTimeout(8000);
  const screenshots = process.env.DESKTOP_PRACTICE_SCREENSHOTS;
  if (screenshots) await require('node:fs/promises').mkdir(screenshots,{recursive:true});
  const toolbar = '.pane.active .practice-question-toolbar';
  const fullscreen = toolbar+' [data-practice-fullscreen]';
  for (const route of routes) {
    t.diagnostic(route);
    await page.evaluate(r=>switchSection(r),route);
    const library = '[data-practice-library-task="'+route+'"]';
    const open = library+' :is([data-speaking-question],[data-listening-open],[data-swt-open],[data-essay-open])';
    await page.waitForSelector(open,{visible:true});
    await page.locator(open).click();
    await page.waitForSelector(toolbar,{visible:true});
    const back = toolbar+' :is([data-speaking-action="list"],[data-writing-return],[data-tab])';
    await page.waitForSelector(back,{visible:true});
    await page.waitForSelector('body[data-practice-desktop="'+route+'"] '+fullscreen,{visible:true});
    assert.equal(await page.$$eval(fullscreen,buttons=>buttons.filter(b=>b.getClientRects().length).length),1,route);
    if (route==='swt' || route==='speaking-di') {
      const writing = route==='swt';
      if (!writing) await page.waitForSelector(".portal-layout-help[open] .speaking-intro",{visible:true});
      const source = writing ? '#passageBody' : '.speaking-question-image img';
      const control = writing ? '#summaryInput' : '.speaking-exam-status';
      await page.waitForSelector(source,{visible:true});
      if (!writing) await page.$eval(source,img=>img.decode());
      await page.waitForFunction((source,control,writing)=>{
        const element = document.querySelector(source);
        const rect = element.getBoundingClientRect();
        const action = document.querySelector(control).getBoundingClientRect();
        return rect.top>=0 && rect.bottom<=innerHeight && action.bottom<=innerHeight &&
          (writing ? element.scrollHeight<=element.clientHeight+1 && rect.bottom<=action.top
                   : getComputedStyle(element).objectFit==='contain' && rect.right<=action.left);
      },{},source,control,writing);
    }
    if (screenshots) await page.screenshot({path:require('node:path').join(screenshots,route+'.png')});
    if (route==='swt') {
      const draft = 'Keep this draft through both fullscreen transitions.';
      await page.type('#summaryInput',draft);
      // Linux headless Chromium can leave native fullscreen unresolved indefinitely.
      // Exercise the browser-denied path by default, with a separate native run on supported hosts.
      const native = process.env.DESKTOP_PRACTICE_NATIVE_FULLSCREEN==='1';
      if (!native) await page.evaluate(()=>{
        document.body.requestFullscreen = async()=>{throw new DOMException('Denied','NotAllowedError');};
      });
      await page.locator(fullscreen).click();
      await page.waitForFunction(()=>document.body.hasAttribute('data-practice-focus'));
      const mode = await page.evaluate(()=>document.fullscreenElement===document.body?'native':'focus fallback');
      t.diagnostic('SWT fullscreen mode '+mode);
      assert.equal(mode,native?'native':'focus fallback');
      if (!native) await page.evaluate(()=>{delete document.body.requestFullscreen;});
      await page.locator(fullscreen).click();
      await page.waitForFunction(()=>!document.fullscreenElement && !document.body.hasAttribute('data-practice-focus'));
      assert.equal(await page.$eval('#summaryInput',e=>e.value),draft);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true,route+' horizontal overflow');
    await page.locator(back).click();
    await page.waitForSelector(open,{visible:true});
  }
  await page.evaluate(()=>switchSection('reading-dropdown'));
  await page.waitForSelector('[data-practice-library-task="reading-dropdown"] [data-practice-uid]',{visible:true});
  assert.equal(await page.$('body[data-practice-desktop]'),null);
  assert.deepEqual(errors,[]);
  assert.deepEqual(grades,[]);
});

test('Desktop rollout is opt-in and late fullscreen cannot reopen a dismissed practice session',async t=>{
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setViewport({width:1366,height:768});
  await page.setRequestInterception(true);
  page.on('request',r=>r.respond({contentType:'text/html',body:'<body data-section="swt"><div id="swtPane"><div class="practice-question-actions"></div></div></body>'}));
  await page.goto('http://localhost/');
  await page.evaluate(groups=>{window.PracticeCatalogue={groups};},groups);
  const install=()=>page.addScriptTag({path:require.resolve('../public/desktop-practice.js')});
  await install();
  assert.equal(await page.$('[data-practice-desktop]'),null);
  await page.evaluate(()=>{
    localStorage.setItem('ipt.practice.desktop','swt');
    let element=null;
    Object.defineProperty(document,'fullscreenElement',{get:()=>element});
    document.body.requestFullscreen=()=>new Promise(resolve=>{
      window.grantLate=()=>{element=document.body;document.dispatchEvent(new Event('fullscreenchange'));resolve();};
    });
    document.exitFullscreen=async()=>{element=null;document.dispatchEvent(new Event('fullscreenchange'));};
  });
  await install();
  const button='[data-practice-fullscreen]';
  await page.locator(button).click();
  await page.waitForSelector('[data-practice-focus]',{timeout:5000});
  await page.keyboard.press('Escape');
  await page.evaluate(()=>window.grantLate());
  await page.waitForFunction(()=>!document.fullscreenElement && !document.body.hasAttribute('data-practice-focus'));
  assert.equal(await page.$eval('[data-practice-fullscreen]',el=>el.disabled),false);
  for(const route of ['practice','speaking-ra','reading-dropdown','full-mock']){
    await page.evaluate(section=>document.body.dataset.section=section,route);
    assert.equal(await page.$('[data-practice-desktop]'),null);
  }
});
