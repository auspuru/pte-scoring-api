'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const {fixture} = require('./helpers/auth-server');

test('Desktop review displays the saved score and keeps the passage available', {timeout:150000}, async t=>{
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
    if(url.origin===f.base && url.pathname==='/api/grade')return r.respond({contentType:'application/json',body:JSON.stringify({trait_scores:{form:1,content:1,grammar:2,vocabulary:2},total_score:6,item_score_90:17,content_details:{summary_assessment:{relationship_explanation:'Your summary covers the opening example but leaves out the central argument.'}}})});
    if (r.method()==='POST' && /\/(grade|score|submit)(\/|$)/.test(url.pathname)) grades.push(url.pathname);
    return url.origin===f.base ? r.continue() : r.abort();
  });
  await page.goto(f.base,{waitUntil:'domcontentloaded'});
  await page.locator('#loginUsername').fill(username);
  await page.locator('#loginPassword').fill(password);
  await page.locator('#loginSubmitBtn').click();
  await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid' && document.getElementById('loadingVeil')?.classList.contains('hidden'));
  await page.evaluate(()=>switchSection('swt'));
  await page.locator('#swtQuestionLibrary.active [data-swt-open]').setTimeout(8000).click();
  await page.waitForSelector('#summaryInput',{visible:true});
  await page.type('#summaryInput','The passage deals with the consequences of climate change.');
  await page.click('#scoreBtn');
  const ring='#swtReadingEstimate [data-review-arc]';
  await page.waitForSelector(ring,{visible:true,timeout:4000});
  await page.waitForFunction(selector=>{
    const arc=getComputedStyle(document.querySelector(selector),'::before');
    const angle=parseFloat(arc.getPropertyValue('--review-progress'));
    return arc.animationName==='ipt-review-fill' && angle>0 && angle<68;
  },{timeout:3000},ring);
  await new Promise(resolve=>setTimeout(resolve,2600));
  assert.ok(await page.$eval("#annotatedPassage",el=>el.innerText.trim().length>100&&el.scrollHeight<=el.clientHeight+1&&parseFloat(getComputedStyle(el).lineHeight)<=26));
  if(process.env.REVIEW_OUTPUT)await page.screenshot({path:process.env.REVIEW_OUTPUT+'/writing.png'});
  const metrics=await page.$eval(ring,node=>[node.textContent,getComputedStyle(node,'::before').width,getComputedStyle(node,'::before').backgroundImage,document.querySelector('#annotatedPassage').getBoundingClientRect().width]);
  assert.equal(metrics[0],'17/90');
  assert.equal(metrics[1],'104px');
  assert.match(metrics[2],/68deg/);
  assert.ok(metrics[3]>200);
  await page.setViewport({width:1000,height:900});
  await page.waitForFunction(()=>{
    const source=document.querySelector('#swtComparison .swt-result-passage');
    const answer=document.querySelector('#swtComparison .swt-review-source-stack');
    const score=document.querySelector('#swtReadingEstimate [data-review-arc]');
    return score && getComputedStyle(score,'::before').width==='104px' &&
      source && source.offsetWidth>200 && source.getBoundingClientRect().right<=answer.getBoundingClientRect().left+1;
  },{timeout:4000});
  if(process.env.REVIEW_OUTPUT)await page.screenshot({path:process.env.REVIEW_OUTPUT+'/zoom.png'});
  await page.evaluate(()=>{
    document.body.innerHTML='<div class="ipt-mock-report">'+MockReportUI.hero({title:'Full mock test',user:'Practice student',overall:67,count:52,skills:[{name:'Speaking',value:69},{name:'Writing',value:66},{name:'Listening',value:68},{name:'Reading',value:65}]})+'</div>';
  });
  await page.waitForSelector('.ipr-overall[data-review-arc]',{timeout:4000});
  await new Promise(resolve=>setTimeout(resolve,2600));
  if(process.env.REVIEW_OUTPUT)await page.screenshot({path:process.env.REVIEW_OUTPUT+'/mock.png'});
  assert.deepEqual(errors,[]);
  assert.deepEqual(grades,[]);
});

test('Desktop rings follow updated marks and ignore missing or invalid scores',async t=>{
  const browser=await puppeteer.launch({headless:true,defaultViewport:{width:1280,height:800},executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await page.setContent(`
    <section class="practice-results"><div class="practice-feedback-outcome"><strong>Task mark 13 / 26</strong></div></section>
    <section class="results"><div class="practice-feedback-outcome"><strong>Task mark 1/2</strong></div></section>
    <div id="speaking-score-cards"><div class="speaking-metric-value"><strong>4.5</strong><span>/ 6</span></div></div>
    <div class="sm-review-score-strip"><span class="sm-trait-score"><strong>0/6</strong></span></div>
    <dl class="sst-score-strip"><div><dd>6 / 12</dd></div></dl>
    <div class="ipr-overall"><span>Overall score</span><strong>—</strong><small>/90</small></div>
    <div class="ipr-traits"><span class="ipr-trait"><strong>5</strong><small>/4</small></span></div>`);
  await page.addStyleTag({path:'public/review-visuals.css'});
  await page.addScriptTag({path:'public/review-visuals.js'});
  const read=()=>page.$$eval('[data-review-arc]',nodes=>nodes.map(n=>[n.style.getPropertyValue('--review-fill'),getComputedStyle(n,'::before').animationName]));
  assert.deepEqual(await read(),['180deg','180deg','270deg','0deg','180deg'].map(x=>[x,'none']));
  await page.evaluate(()=>document.querySelector('.speaking-metric-value strong').textContent='Pending');
  await page.waitForFunction(()=>document.querySelectorAll('[data-review-arc]').length===4,{timeout:3000});
});
