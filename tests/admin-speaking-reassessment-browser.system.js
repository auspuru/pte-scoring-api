'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),express=require('express'),puppeteer=require('puppeteer');
const {fixture,raw,content}=require('./helpers/speaking-reassessment-fixture');
test('Admin Speaking current-rules whole-mock review and selected recording resend work on mobile and desktop',{timeout:90000},async t=>{
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});t.after(()=>browser.close());
 for(const width of [390,1440])await t.test(String(width),async t=>{
  let calls=0,contentCalls=0;const requireAdmin=(req,res,next)=>req.headers['x-admin-key']==='synthetic-admin'?next():res.sendStatus(403);
  const f=await fixture(t,{policy:false,requireAdmin,
   gradePearsonContent:async(q,recording,options)=>{contentCalls++;const mark=content(q);return {...mark,version:options.singleReview,
    transcript:'A clear synthetic response.',recordingHash:recording.hash,contentReview:{marks:[mark.total]}};},
   assessAzure:async()=>({...raw,deliveryProvider:'azure-speech-pronunciation'}),
   deliveryReassessment:{assess:async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,35));return raw;},gradeContent:async q=>content(q)}}),app=f.app;
  if(width===1440)await f.store.update(f.owner,f.id,a=>{delete a.responses[1].azure;a.assessment.status='needs-attention';a.grading.status='pending';return a;});
  app.get('/api/admin/users',requireAdmin,(req,res)=>res.json([{username:f.owner,hasAccount:true,createdAt:new Date().toISOString()}]));
  app.get('/api/admin/user-data/:username',requireAdmin,(req,res)=>res.json({account:{username:f.owner},progress:{}}));
  app.get('/api/admin/speaking-mocks/:owner/:id/scoring',requireAdmin,async(req,res)=>res.json(await f.service.progressive.diagnostics(req.params.owner,req.params.id)));
  app.get('/admin',(req,res)=>res.sendFile(path.resolve('public/admin.html')));app.use(express.static(path.resolve('public')));
  const posts=[];const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',request=>{if(request.method()==='POST'&&request.url().endsWith('/delivery/send'))posts.push(JSON.parse(request.postData()));});t.after(()=>page.close());await page.setViewport({width,height:900});
  await page.goto('http://127.0.0.1:'+server.address().port+'/admin');await page.type('#adminKeyInput','synthetic-admin');await page.click('#authCard > button');await page.waitForSelector('#dashboard',{visible:true});
  await page.click('button[onclick="viewUser(\''+f.owner+'\')"]');await page.waitForSelector('[data-mock-list]',{visible:true});await page.locator('[data-mock-list]').click();await page.waitForSelector('[data-mock-select]');await page.select('[data-mock-select]',f.id);await page.locator('[data-mock-inspect]').click();await page.waitForSelector('[data-mock-question-scoring] li');
  assert.equal(await page.$$eval('[data-mock-question-scoring] li',rows=>rows.length),27);
  await page.locator('#mockRecoveryPanel [data-delivery-load]').click();await page.waitForSelector('#mockRecoveryPanel [data-delivery-send-current]');
  await page.waitForFunction(()=>document.querySelector('[data-mock-notice]').textContent.startsWith('Reassessment status loaded.'));
  assert.equal(await page.$$eval('#mockRecoveryPanel [data-delivery-question]',inputs=>inputs.length),27);
  if(width===390){
   const before=await f.store.get(f.owner,f.id);
   await page.click('#mockRecoveryPanel [data-delivery-confirm-current]');
   await page.locator('#mockRecoveryPanel [data-delivery-send-current]').click();
   await page.waitForSelector('#mockRecoveryPanel [data-delivery-confirm]',{visible:true,timeout:30000});
   const proposal=await f.store.get(f.owner,f.id);
   assert.deepEqual(proposal.responses,before.responses);
   assert.equal(Object.values(proposal.deliveryReassessments)[0].status,'review');
   assert(contentCalls>0);
   await page.click('#mockRecoveryPanel [data-delivery-confirm]');
   await page.locator('#mockRecoveryPanel [data-delivery-publish]').click();
  }else{
   const boxes=await page.$$('#mockRecoveryPanel [data-delivery-question]');await boxes[0].click();await boxes[1].click();await page.locator('#mockRecoveryPanel [data-delivery-send-selected]').click();
  }
  await page.waitForFunction(()=>/^(Replacement scores published|Confirmed replacement marks applied)/.test(document.querySelector('[data-mock-notice]').textContent),{timeout:30000});
  assert.equal(posts.length,1);
  const a=await f.store.get(f.owner,f.id),op=Object.values(a.deliveryReassessments)[0];assert.equal(op.status,'published');
  if(width===390){assert.equal(posts[0].currentRules,true);assert.equal(op.items.length,27);assert.equal(calls,0);}
  else{assert.equal(posts[0].autoPublish,true);assert.equal(posts[0].questionIds.length,2);assert.equal(calls,2);}
  assert.equal(await page.$eval('#mockRecoveryPanel',el=>el.scrollWidth<=el.clientWidth+1),true);assert.deepEqual(errors,[]);
  await page.screenshot({path:'.cache/admin-speaking-reassessment-'+width+'.png',fullPage:true});
 });
});

test('Staff can listen to a saved Speaking Mock recording while scoring diagnostics are unavailable',{timeout:45000},async t=>{
 const requireAdmin=(req,res,next)=>req.headers['x-admin-key']==='synthetic-admin'?next():res.sendStatus(403);
 const f=await fixture(t,{requireAdmin}),app=f.app;
 const wav=require('../speaking-delivery').pcmWav(Buffer.alloc(16000));
 const recording={mime:'audio/wav',data:wav.toString('base64'),hash:require('../scoring-jobs').hash(wav)};
 await f.store.update(f.owner,f.id,a=>{a.responses[1].recording=recording;return a;});
 let unavailable=true;
 app.get('/api/admin/users',requireAdmin,(req,res)=>res.json([{username:f.owner,hasAccount:true,createdAt:new Date().toISOString()}]));
 app.get('/api/admin/user-data/:username',requireAdmin,(req,res)=>res.json({account:{username:f.owner},progress:{}}));
 app.get('/api/admin/speaking-mocks/:owner/:id/scoring',requireAdmin,async(req,res)=>{
  if(unavailable)return res.status(503).json({error:'Scoring diagnostics temporarily unavailable.'});
  res.json(await f.service.progressive.diagnostics(req.params.owner,req.params.id));
 });
 app.get('/admin',(req,res)=>res.sendFile(path.resolve('public/admin.html')));app.use(express.static(path.resolve('public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
 const browser=await puppeteer.launch({headless:true,executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH||'/usr/bin/chromium'});
 t.after(()=>browser.close());
 const page=await browser.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.setViewport({width:390,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/admin');
 await page.type('#adminKeyInput','synthetic-admin');await page.click('#authCard > button');
 await page.waitForSelector('#dashboard',{visible:true});await page.click('button[onclick="viewUser(\''+f.owner+'\')"]');
 await page.locator('[data-mock-list]').click();await page.waitForSelector('[data-mock-select]');await page.select('[data-mock-select]',f.id);
 await page.locator('[data-mock-inspect]').click();
 await page.waitForFunction(()=>document.querySelector('[data-mock-notice]').textContent.includes('temporarily unavailable'));
 await page.locator('[data-mock-recordings]').click();await page.waitForSelector('[data-mock-audio-index]');
 await page.select('[data-mock-audio-index]','1');await page.locator('[data-mock-audio]').click();
 await page.waitForFunction(()=>document.querySelector('[data-mock-media] audio')?.readyState>=1);
 const audioUrl=await page.$eval('[data-mock-media] audio',audio=>audio.src);
 assert.match(audioUrl,/^blob:/);
 assert.match(await page.$eval('[data-mock-notice]',el=>el.textContent),/temporarily unavailable/);
 await page.locator('#mockRecoveryPanel [data-delivery-load]').click();
 await page.waitForSelector('#mockRecoveryPanel [data-delivery-send-current]');
 unavailable=false;
 await page.locator('[data-mock-inspect]').click();await page.waitForSelector('[data-mock-question-scoring] li');
 assert.equal(await page.$$eval('[data-mock-question-scoring] li',rows=>rows.length),27);
 assert.equal(await page.$eval('[data-mock-media] audio',audio=>audio.src),audioUrl);
 assert.deepEqual(errors,[]);
});
