'use strict';
// Run with EXAM_SCREENSHOTS=/tmp/exam node --test tests/exam-desktop.system.js.
// Uses the portal UI and local paper presenters. Mock HTTP responses are synthetic
// snapshots, so this checks browser layout and prep gates, not persistence or clocks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const puppeteer = require('puppeteer');
const { fixture } = require('./helpers/auth-server');
const session = require('../full-mock/session');
const speaking = require('../content/speaking-mocks');
const { present } = require('../speaking-mock');
const root = path.resolve(__dirname, '..');
const sizes = [[1280,720], [1366,768], [1440,900], [1536,864], [1920,1080]];
const papers = {
  full: require('../full-mock/paper').loadPaper(),
  listening: require('../listening-mock/papers').registeredPapers()[0],
  speaking: speaking.papers[0]
};

function responses(kind, paper) {
  const oral = kind === 'speaking';
  const catalogue = oral ? speaking.catalogue() : [{
    id: paper.id, title: paper.title, questionCount: paper.questions.length,
    taskTypeCount: new Set(paper.questions.map(c=>c.question.type)).size,
    version: paper.version, minutes: paper.estimatedMinutes
  }];
  let state, created = 0;
  function respond(req, route) {
    const json = data => req.respond({status:200, contentType:'application/json', body:JSON.stringify(data)});
    if (route === 'catalog') return json({available:true, papers:catalogue});
    if (route === 'legacy-attempts') return json([]);
    if (route === 'attempts') {
      if (req.method() === 'GET') return json([]);
      const { id } = JSON.parse(req.postData());
      const startedAt = Date.now();
      created++;
      state = oral ? {
        ...paper, id, paperId:paper.id, status:'active', index:0, responses:[],
        startedAt, deadline:startedAt + paper.minutes * 60000
      } : session.create(id, paper, startedAt, {preview:true, sectionTransitions:true});
    }
    if (!state) return json({});
    if (oral) {
      if (route.endsWith('/begin')) state.questionStartedAt = Date.now();
      return json(present(state));
    }
    if (route.includes('/media/')) {
      const item = session.item(paper, state.index);
      const image = item.displayImage || item.image;
      const media = image?.sha256 === route.split('/').pop() ? image : item.audio;
      if (!media) return req.abort();
      return req.respond({status:200,contentType:media === image ? 'image/png' : 'audio/mpeg',
        body:fs.readFileSync(path.join(root,media.path))});
    }
    if (route.endsWith('/begin-section')) session.beginSection(state, paper, state.transition.id, Date.now());
    return json({...session.present(state,paper,Date.now()),preview:false});
  }
  function jump(type) {
    // Drive a later item through the normal /pulse handler, without grading.
    while (session.item(paper,state.index).question.type !== type) {
      if (state.transition) session.beginSection(state,paper,state.transition.id,Date.now());
      session.next(state,paper,{itemToken:state.current.token,skip:true},Date.now());
    }
    if (state.transition) session.beginSection(state,paper,state.transition.id,Date.now());
    return state.index;
  }
  return {respond, jump, count:()=>created};
}

const layoutErrors = [];
async function capture(page, kind, name) {
  const editor = ['swt','essay','sst','wfd'].includes(name);
  if (editor) await page.$eval('#fm-text', field => {
    field.focus();
    field.value = 'The study explored how students learn in different environments.';
    field.dispatchEvent(new Event('input',{bubbles:true}));
  });
  if (['sgd','rl'].includes(name)) await page.waitForSelector('.exam-visual',{visible:true,timeout:5000});
  const folder = process.env.EXAM_SCREENSHOTS;
  for (const [width,height] of sizes) {
    await page.setViewport({width,height});
    const metrics = await page.evaluate(async () => {
      const el = document.querySelector('.ipt-prep, .fm-shell, .sm-exam');
      await document.fonts.ready;
      await Promise.all([...el.querySelectorAll('img[src]')].map(img=>img.decode()));
      await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
      const next = el.querySelector('.ipt-next,#fm-next,#sm-next,[data-fm="begin-section"]');
      const rect = next?.getBoundingClientRect();
      const field = el.querySelector('#fm-text');
      if (field) {
        const box = field.getBoundingClientRect();
        const style = getComputedStyle(field);
        const ring = Math.max(0, parseFloat(style.outlineOffset)+parseFloat(style.outlineWidth));
        if (el.querySelector('.fm-editor-label').getBoundingClientRect().bottom > box.top-ring ||
            el.querySelector('#fm-word-count').getBoundingClientRect().top < box.bottom+ring)
          throw Error('Answer field overlaps its label or count');
      }
      const visual = el.querySelector('.exam-visual')?.getBoundingClientRect();
      if (visual && visual.right > el.querySelector('.fm-prompt').getBoundingClientRect().left)
        throw Error('Visual overlaps audio controls');
      return {
        width:document.documentElement.scrollWidth,
        next:!!rect && rect.top >= 0 && rect.bottom <= innerHeight + 1 && rect.width > 0 &&
          rect.left >= 0 && rect.right <= innerWidth + 1
      };
    });
    const label = [kind,name,width].join('-');
    if (folder) {
      fs.mkdirSync(folder,{recursive:true});
      await page.screenshot({optimizeForSpeed:true,path:path.join(folder,label+'.png')});
    }
    if(metrics.width > width+1) layoutErrors.push(label+' horizontal overflow');
    if(!metrics.next) layoutErrors.push(label+' navigation outside viewport');
  }
}

async function prepare(page, kind, http) {
  const oral = kind === 'speaking';
  const next = '.ipt-prep .ipt-next';
  const step = n => page.waitForSelector('.ipt-prep[data-step="'+n+'"]',{visible:true});
  for (let n=1;n<=6;n++) {
    await step(n);
    await capture(page,kind,'prep'+n);
    if (n===2) {
      assert.equal(await page.$eval(next,b=>b.disabled),true);
      const checks = await page.$$('.ipt-prep .checks input');
      assert.equal(checks.length,6);
      for (const input of checks) await input.click();
    }
    if (n===4) {
      assert.equal(await page.$eval(next,b=>b.disabled),true);
      await page.click(oral?'#sm-check-record':'#fm-sample-button');
      const stop = oral ? '#sm-check-stop' : '#fm-stop-sample';
      await page.waitForSelector(stop+':enabled',{visible:true});
      await new Promise(resolve=>setTimeout(resolve,1700));
      await page.click(stop);
      if (oral) {
        await page.waitForSelector('#sm-check-play:enabled');
        await page.click('#sm-check-play');
      } else {
        await page.waitForSelector('#fm-sample audio');
        await page.$eval('#fm-sample audio',el=>el.play());
      }
      const confirm = oral ? '#sm-check-heard' : '#fm-heard';
      await page.waitForSelector(confirm+':enabled');
      assert.equal(await page.$eval(next,b=>b.disabled),true);
      await page.click(confirm);
    }
    assert.equal(http.count(),0,'No attempt creation during setup');
    await page.waitForSelector(next+':enabled');
    await page.click(next);
  }
  await page.waitForSelector(oral?'#sm-next':'.fm-transition',{visible:true});
  assert.equal(http.count(),1);
}

test('Desktop mock preparation and exam layouts', {timeout:360000}, async t=>{
  const f = await fixture(t);
  const username = 'exam-layout', password = 'Synthetic-pass-123';
  assert.equal((await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'})).body.success,true);
  assert.equal((await f.request('/api/admin/speaking-access',{username,enabled:true},null,true)).status,200);
  const browser = await puppeteer.launch({
    executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH || undefined,
    args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']
  });
  t.after(()=>browser.close());
  for (const [kind,paper] of Object.entries(papers)) await t.test(kind,async st=>{
    const http = responses(kind,paper);
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    st.after(()=>context.close());
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(18000);
    await page.setViewport({width:1440,height:900});
    await page.setRequestInterception(true);
    page.on('request',req=>{
      const url = new URL(req.url());
      if (url.origin !== f.base && !['blob:','data:'].includes(url.protocol)) return req.abort();
      const base = '/api/'+kind+'-mocks/';
      if (url.pathname.startsWith(base)) return http.respond(req,url.pathname.slice(base.length));
      if (/\/(grade|score|submit)(\/|$)/.test(url.pathname)) {
        errors.push('Unexpected assessment request');
        return req.abort();
      }
      return req.continue();
    });
    try {
      await page.goto(f.base,{waitUntil:'domcontentloaded'});
      await page.locator('#loginUsername').fill(username);
      await page.locator('#loginPassword').fill(password);
      await page.locator('#loginSubmitBtn').click();
      await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid' && document.getElementById('loadingVeil')?.classList.contains('hidden'));
      // Headless Chromium cannot reliably request native fullscreen.
      await page.evaluate(kind=>{
        let full = null;
        Object.defineProperty(document,'fullscreenElement',{get:()=>full});
        document.documentElement.requestFullscreen=async()=>{full=document.documentElement;document.dispatchEvent(new Event('fullscreenchange'));};
        document.exitFullscreen=async()=>{full=null;document.dispatchEvent(new Event('fullscreenchange'));};
        switchSection(kind==='full'?'full-mock':kind+'-run');
      },kind);
      const start = (kind==='speaking'?'[data-sm="start"]':'[data-fm="setup"]')+'[data-paper="'+paper.id+'"]';
      await page.waitForSelector(start,{visible:true});
      await page.click(start);
      await prepare(page,kind,http);
      if (kind==='speaking') await capture(page,kind,'intro');
      else {
        await capture(page,kind,'section');
        await page.click('[data-fm="begin-section"]');
        await page.waitForSelector('.fm-exam-meta',{visible:true});
        const types = kind==='full' ? ['intro',...new Set(paper.questions.map(q=>q.question.type))] : ['rs','sst','lfi','wfd'];
        for (const type of types) {
          const index = http.jump(type);
          await page.waitForFunction(n=>document.querySelector('.fm-exam-meta')?.textContent.includes(n===0?'Introduction':'Question '+n+' of '),{},index);
          if (type==='di') await page.waitForFunction(()=>document.querySelector('#fm-image')?.naturalWidth>0);
          await capture(page,kind,type);
        }
      }
      assert.deepEqual(errors,[]);
    } catch (error) {
      st.diagnostic(await page.evaluate(()=>document.body.innerText.slice(-1200)));
      st.diagnostic(JSON.stringify(errors));
      throw error;
    }
  });
  assert.deepEqual(layoutErrors,[]);
});
