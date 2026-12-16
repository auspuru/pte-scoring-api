'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');

test('Intensity and pause review playback, transcript, looping and comparison on mobile and desktop', async t => {
  const browser = await puppeteer.launch({headless:true, executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH || '/usr/bin/chromium'});
  t.after(() => browser.close());
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.setViewport({width:360,height:800});
  await page.setContent('<main></main>');
  await page.addStyleTag({path:require.resolve('../public/speech-review.css')});
  await page.addScriptTag({path:require.resolve('../public/speech-review.js')});
  await page.evaluate(() => {
    const frames = Array.from({length:400}, (_,i) => ({t:i/40, st:i<200 ? Math.sin(i/6)*3 : null, db:i>=200&&i<240?-80:-23}));
    const audio = new EventTarget();
    Object.assign(audio, {
      paused:true, currentTime:0,
      play(){this.paused=false;this.dispatchEvent(new Event('play'));},
      pause(){this.paused=true;this.dispatchEvent(new Event('pause'));}
    });
    const options = {audio, analysis:{duration:10, frames, semitones:6},
      words:[{start:0,end:.25,word:'The'},{start:.3,end:1,word:'technology',important:true,flagged:true},
        {start:2,end:2.5,word:'changed',weak:true},{word:'<test>'}],
      comparisons:[{label:'Earlier',load:async()=>({duration:5,frames:frames.slice(0,200),semitones:4})},
        {label:'Invalid',load:async()=>null}],
      onReady(fn){window.range=fn;}, practise(w){window.focusWord=w.word;}};
    window.options = options;
    window.dispose = SpeechReview.mount(document.querySelector('main'),options);
  });
  const state = () => page.evaluate(() => [options.audio.currentTime,options.audio.paused]);
  assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
  await page.click('.sr-flagged');
  assert.deepEqual(await state(),[.3,false]);
  await page.waitForSelector('.sr-flagged[aria-current=true]');
  await page.click('.sr-phrase');
  assert.deepEqual(await state(),[0,false]);
  await page.click('.sr-practise');
  assert.equal(await page.evaluate(()=>focusWord),'technology');
  await page.evaluate(()=>window.range(4,6));
  assert.deepEqual(await state(),[4,false]);
  await page.evaluate(()=>{options.audio.currentTime=6.2; options.audio.dispatchEvent(new Event('timeupdate'));});
  assert.deepEqual(await state(),[6,true]);
  await page.select('.sr-speed','.75');
  assert.equal(await page.evaluate(()=>options.audio.playbackRate),.75);
  assert.equal(await page.$('.sr-intensity,.sr-pauses'),null);
  assert.doesNotMatch(await page.$eval('.speech-review',e=>e.textContent),/pitch|semitone|\bST\b/i);
  const chart=await (await page.$('canvas')).boundingBox();
  await page.mouse.move(chart.x+39+(chart.width-57)*.55,chart.y+60);
  assert.match(await page.$eval('.sr-reading',e=>e.textContent),/dBFS.*Possible pause · 1.00 s/);
  await page.click('.sr-labels');
  await page.select('.sr-compare','0');
  assert.match(await page.$eval('.sr-overlay', el=>el.textContent),/Dotted teal is Earlier/);
  await page.select('.sr-compare','1');
  assert.match(await page.$eval('.sr-overlay', el=>el.textContent),/unavailable/);
  await page.setViewport({width:1280,height:800});
  await page.select('.sr-zoom','2');
  const {x,y,width}=await (await page.$('canvas')).boundingBox();
  await page.mouse.move(x+width*.25,y+60);
  await page.mouse.down();
  await page.mouse.move(x+width*.75,y+60);
  await page.mouse.up();
  assert.equal(await page.$eval('.sr-loop',el=>el.getAttribute('aria-pressed')),'true');
  const [start] = await state();
  assert(start>4 && start<5);
  await page.evaluate(()=>{options.audio.currentTime=8; options.audio.dispatchEvent(new Event('timeupdate'));});
  assert.deepEqual(await state(),[start,false]);
  await page.click('canvas');
  assert.equal(await page.$eval('.sr-loop',el=>el.getAttribute('aria-pressed')),'false');
  await page.evaluate(()=>{
    window.dispose();
    options.audio.pause();
    SpeechReview.mount(document.querySelector('main'),{...options, words:[{word:'<script>'}]});
  });
  assert.match(await page.$eval('.sr-key',el=>el.textContent),/Word timing unavailable/);
  assert.equal(await page.$('.sr-words script'),null);
  assert.deepEqual(errors,[]);
});

test('Word review highlights wrap on phones and replay the selected clip', async t=>{
  const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});
  t.after(()=>browser.close());
  const page=await browser.newPage();
  await page.setContent('<main><div id="speaking-playback"><audio></audio></div></main>');
  await page.addStyleTag({path:require.resolve('../public/speech-review.css')});
  await page.addScriptTag({path:require.resolve('../public/speaking-sample.js')});
  await page.evaluate(()=>{
    const main=document.querySelector('main'),audio=main.querySelector('audio');
    Object.defineProperties(audio,{readyState:{value:4},currentTime:{value:0,writable:true}});
    audio.play=async()=>{audio.dataset.played=audio.currentTime;};
    const clips=[{word:'Textile',start:1,end:1.5,cue:'stress',pause:'pause'},
      {word:'exposure',start:2,end:2.5,cue:'sound',tone:'flat'}];
    main.insertAdjacentHTML('beforeend',SpeakingSample.voiceReview({clips},'speaking-playback','ra'));
    SpeakingSample.bindReplay(main);
    main.querySelector('.wr-review').open=true;
  });
  for(const width of [360,1024]){
    await page.setViewport({width,height:800});
    assert.ok(await page.$eval('.wr-review',el=>el.scrollWidth<=el.clientWidth));
    assert.equal(await page.$$eval('.wr-legend > span',els=>els.length),4);
    await page.click('.wr-passage a[data-start="2"]');
    assert.equal(await page.$eval('audio',el=>el.dataset.played),'2');
  }
});
