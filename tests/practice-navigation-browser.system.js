'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express'),path=require('node:path');
const puppeteer=require('puppeteer');
const root=path.resolve(__dirname,'..');
const {fixture:authFixture}=require('./helpers/auth-server');
const desktopPractice = process.env.IPT_TEST_DESKTOP === '1';
async function optInDesktopPractice(page) {
 if(desktopPractice) await page.evaluateOnNewDocument(()=>localStorage.setItem('ipt.practice.desktop','all'));
}
async function essayGuideScreenshot(page,width,state){
 if(!process.env.CI)return;
 const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});
 await page.screenshot({path:path.join(root,'.cache','essay-guide-'+width+'-'+state+'.png')});
}
test('Practice storage: blocked browser caches preserve Essay and SWT across navigation, reload and a fresh device',{timeout:90000},async t=>{
 const f=await authFixture(t),username='storage-browser',password='Synthetic-pass-123';
 const registration=await f.request('/api/test/seed-account',{username,password,email:'storage@example.test'});
 assert.equal(registration.body.success,true);
 const original={text:'Original saved summary remains available.',timestamp:100,overall_score:79,trait_scores:{content:3,form:1,grammar:2,vocabulary:2}};
 const list=(await f.request('/api/passages')).body,passage=(Array.isArray(list)?list:list.passages)[0];
 await f.request('/api/sync/'+username,{history:{[passage.id]:[original]},scores:{[passage.id]:{...original,__text:original.text,__timestamp:100}},practiceHistory:[{id:'original-essay',date:100,questionTitle:'Original essay',questionText:'Original question',essayText:'Original essay answer',scores:{total:18}}]},registration.body.token);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width:390,height:900});const errors=[],grades=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))grades.push(r.url());});
 await page.evaluateOnNewDocument(()=>{
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){if(key.startsWith('pte_storage-browser_')||key.startsWith('ipt_practice_backup_v1:')||key.startsWith('ipt_essay_draft_v1:storage-browser'))throw new DOMException('Synthetic full cache','QuotaExceededError');return set.call(this,key,value);};
 });
 async function ready(p){await p.waitForFunction(id=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&passages.length>1&&essays.length>1&&localAccountProgress().history[id]?.length&&userProfile?.practiceHistory?.some(a=>a.id==='original-essay'),{},passage.id);}
 async function login(p){
  await p.setRequestInterception(true);
  p.on('request',request=>new URL(request.url()).origin===f.base?request.continue():request.abort());
  await p.goto(f.base,{waitUntil:'domcontentloaded'});await p.locator('#loginUsername').fill(username);await p.locator('#loginPassword').fill(password);await p.locator('#loginSubmitBtn').click();await ready(p);
 }
 await login(page);
 const swtDraft='The latest summary must survive blocked browser caches and synchronise with the account.';
 const passageId=await page.evaluate(({text,id})=>{switchSection('swt');loadPassage(passages.findIndex(p=>p.id===id)+1);const input=document.getElementById('summaryInput');input.value=text;input.dispatchEvent(new Event('input',{bubbles:true}));return swtPassageStorageId();},{text:swtDraft,id:passage.id});
 assert.equal(passageId,passage.id,'The edited question must match the seeded stable passage ID');
 const receipt=await page.evaluate(async()=>({backup:await practiceStorage.flush([getPteStorageKey('summaries')]),synced:await flushSyncDirect(),draft:localAccountProgress().summaries[swtPassageStorageId()]?.text}));
 assert.deepEqual(receipt,{backup:true,synced:true,draft:swtDraft});
 const savedSummary=(await f.request('/api/sync/'+username,undefined,registration.body.token)).body;
 assert.equal(savedSummary.data?.summaries?.[passageId]?.text,swtDraft,JSON.stringify({status:savedSummary.success,ids:Object.keys(savedSummary.data?.summaries||{})}));
 await page.reload();await ready(page);
 await page.evaluate(id=>{switchSection('swt');loadPassage(passages.findIndex(p=>p.id===id)+1);},passage.id);
 assert.equal(await page.$eval('#summaryInput',e=>e.value),swtDraft);
 const essayDraft='This exact essay draft must survive the full cache and question navigation.';
 await page.evaluate(()=>switchSection('practice'));
 await page.waitForSelector('[data-essay-open]',{visible:true});
 const essayId=await page.$eval('[data-essay-open]',button=>button.dataset.essayOpen);
 await page.locator('[data-essay-open="'+essayId+'"]').click();
 await page.waitForSelector('#practiceEssayInput',{visible:true});
 await page.type('#practiceEssayInput',essayDraft);
 const nextEssayId=await page.evaluate(()=>practiceState.questionQueue[1]);
 assert(nextEssayId&&nextEssayId!==essayId);
 await page.locator('#practiceContent button[onclick*="moveEssayQuestion(1)"]').click();
 await page.waitForFunction(id=>practiceState.selectedQuestionId===id&&!!document.querySelector('#practiceEssayInput'),{},nextEssayId);
 await page.locator('#practiceContent button[onclick*="moveEssayQuestion(-1)"]').click();
 await page.waitForFunction(id=>practiceState.selectedQuestionId===id&&!!document.querySelector('#practiceEssayInput'),{},essayId);
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),essayDraft);
 assert.equal(await page.evaluate(async()=>{savePortalEssayDraft();await practiceStorage.flush(['ipt_essay_draft_v1:'+encodeURIComponent(currentUserId)]);return await flushSyncDirect();}),true);
 await page.reload();await ready(page);await page.waitForSelector('#practiceEssayInput');
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),essayDraft);
 const cloud=(await f.request('/api/sync/'+username,undefined,registration.body.token)).body.data;
 assert.equal(cloud.summaries[passage.id].text,swtDraft);assert.equal(cloud.essayDraft.essayText,essayDraft);
 assert.equal(cloud.history[passage.id][0].overall_score,79);assert.equal(cloud.practiceHistory.find(a=>a.id==='original-essay').scores.total,18);
 const context=await browser.createBrowserContext(),fresh=await context.newPage();await login(fresh);
 assert.equal(await fresh.evaluate(()=>portalDraftStore.read(currentUserId).essayText),essayDraft);
 assert.equal(await fresh.evaluate(id=>localAccountProgress().summaries[id].text,passage.id),swtDraft);
 assert.deepEqual(errors,[]);assert.deepEqual(grades,[]);
});
for(const width of [1363,390,320])test('Essay guide: combined page, inline approaches, clock, ownership and mock isolation at '+width+'px',{timeout:90000},async t=>{
 const f=await authFixture(t),username='essay-guide-browser',password='Synthetic-pass-123';
 for(const name of [username,'essay-guide-other'])assert.equal((await f.request('/api/test/seed-account',{username:name,password,email:name+'@example.test'})).body.success,true);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[],assessmentCalls=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))assessmentCalls.push(r.url());});
 async function ready(){await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));}
 async function login(name){await page.type('#loginUsername',name);await page.type('#loginPassword',password);await page.locator('#loginSubmitBtn').click();await ready();}
 async function prepare(prompt){await ready();await page.evaluate(()=>switchSection('practice'));await page.waitForSelector('#practiceQuestionPicker');await page.evaluate(()=>{startNewPractice();setQuestionSource('custom');});await page.type('#practiceCustomPrompt',prompt);}
 const prompt=require('../content/writing-lab.json').predictionEssays[0].text;
 try {
 await page.goto(f.base);await login(username);await prepare(prompt);
 await page.locator('.practice-timer-toggle').click();assert.equal(await page.$eval('#practiceTimerToggle',e=>e.checked),true);await page.locator('#practiceStartBtn').click();await page.waitForSelector('#essay-guide[open]');
 assert.equal(await page.$eval('[data-guide-prompt]',e=>e.textContent),prompt);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'essay-guide-title');
 assert.equal(await page.$$eval('#essay-guide [role=tab]',els=>els.length),0);
 assert.equal(await page.$$eval('[data-guide-explanation]:not([hidden])',els=>els.length),0);
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),null);
 await essayGuideScreenshot(page,width,'prompt');
 for(const choice of ['0','1','own']){
  await page.locator('[data-guide-choice="'+choice+'"]').click();
  const inline=await page.$eval('[data-guide-choice="'+choice+'"]',button=>{const panel=document.getElementById(button.getAttribute('aria-controls'));return {adjacent:button.nextElementSibling===panel,shown:!panel.hidden,withinCard:panel.parentElement===button.parentElement,expanded:button.getAttribute('aria-expanded')};});
  assert.deepEqual(inline,{adjacent:true,shown:true,withinCard:true,expanded:'true'});
  assert.equal(await page.$$eval('[data-guide-explanation]:not([hidden])',els=>els.length),1);
  if(choice==='0')await essayGuideScreenshot(page,width,'approach');
 }
 await page.type('#essay-guide-own','A private teaching note, separate from the essay.');
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),null,'The optional teaching note does not start the essay clock');
 assert.equal(await page.$eval('#essay-guide',e=>e.scrollWidth<=e.clientWidth+1),true);
 assert.equal(await page.$eval('.essay-guide-footer',e=>{const r=e.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight;}),true);
 assert.equal(await page.$$eval('#essay-guide button',els=>els.every(e=>e.getBoundingClientRect().height>=44)),true);
 await page.keyboard.press('Escape');await page.waitForSelector('#essay-guide',{hidden:true});
 assert.equal(await page.evaluate(()=>practiceState.writeStep),1,'Closing does not start writing or mark the guide as seen');
 await page.locator('#practiceStartBtn').click();await page.waitForSelector('#essay-guide[open]');
 await page.locator('.essay-guide-skip').click();await page.waitForSelector('#practiceEssayInput');
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),'');
 const started=await page.evaluate(()=>practiceState.timerStartedAt);assert(started>0);
 assert.equal(await page.evaluate(()=>document.activeElement.id),'practiceEssayInput');
 const draft='Television helps me relax after a demanding workday.';await page.type('#practiceEssayInput',draft);
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),started,'Typing does not restart the response clock');
 await page.locator('#practiceEssayGuideBtn').click();await page.waitForSelector('#essay-guide[open]');
 assert.equal(await page.$eval('#essay-guide [data-guide-auto]',e=>e.checked),true);
 await page.locator('.essay-guide-primary').click();
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),draft);assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),started);
 await page.waitForFunction((text,at)=>{const saved=portalDraftStore?.read(currentUserId);return saved?.essayText===text&&saved.timerStartedAt===at;},{},draft,started);
 await page.reload();await ready();await page.waitForSelector('#practiceEssayInput');assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),draft);
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),started);
 // The same completed guide is remembered only for this account and wording.
 await prepare(prompt);
 await page.locator('#toast.show .toast-undo').click();await page.waitForSelector('#practiceEssayInput');
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),draft,'Undo remains clickable and restores the archived response');
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),started);
 assert.equal(await page.evaluate(()=>practiceState.responseCountdown),true);
 await prepare(prompt);assert.equal(await page.$eval('#toast',e=>e.classList.contains('show')),true);
 await page.evaluate(async()=>{await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));document.getElementById('practiceScreen').getAnimations({subtree:true}).forEach(a=>a.finish());});
 await page.$eval('#practiceStartBtn',e=>e.scrollIntoView({block:'nearest',behavior:'instant'}));
 assert.equal(await page.$eval('#practiceStartBtn',e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')?.id;}),'practiceStartBtn','The visible Start control receives the tap while the archive notice is shown');
 await page.locator('#practiceStartBtn').click();await page.waitForSelector('#practiceEssayInput');assert.equal(await page.$('#essay-guide'),null);
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),'','Start opens a fresh response without invoking Undo');
 const nextPrompt=require('../content/writing-lab.json').predictionEssays[1].text;
 await prepare(nextPrompt);await page.locator('#practiceStartBtn').click();await page.waitForSelector('#essay-guide[open]');
 await page.evaluate(()=>{window.__oldGuideButton=document.querySelector('.essay-guide-primary');signOut();window.__oldGuideButton.click();});
 await page.waitForSelector('#loginSubmitBtn');assert.equal(await page.$('#essay-guide'),null);
 await page.$eval('#loginUsername',e=>e.value='');await page.$eval('#loginPassword',e=>e.value='');await login('essay-guide-other');await prepare(prompt);
 await page.locator('#practiceStartBtn').click();await page.waitForSelector('#essay-guide[open]');
 assert.equal(await page.$eval('#essay-guide-own',e=>e.value),'');
 await page.click('[data-guide-auto]');await page.locator('.essay-guide-primary').click();await page.waitForSelector('#practiceEssayInput');
 await prepare(nextPrompt);await page.locator('#practiceStartBtn').click();await page.waitForSelector('#practiceEssayInput');assert.equal(await page.$('#essay-guide'),null);
 await prepare('Discuss a new custom topic using relevant examples.');await page.locator('#practiceStartBtn').click();await page.waitForSelector('#practiceEssayInput');assert.equal(await page.$('#essay-guide'),null);
 await page.locator('#practiceEssayGuideBtn').click();await page.waitForSelector('#essay-guide[open]');assert.equal(await page.$eval('#essay-guide',e=>e.textContent.includes('not been reviewed for this exact question')),true);
 await page.keyboard.press('Escape');
 // A multi-part question must retain alternatives under every stance, including an own approach.
 const deductions=require('../public/essay-guidance-data').guides.find(q=>q.n===1);
 await prepare(deductions.prompt);await page.locator('#practiceStartBtn').click();await page.waitForSelector('#practiceEssayInput');
 const manualStarted=await page.evaluate(()=>practiceState.timerStartedAt);assert(manualStarted>0);
 await page.locator('#practiceEssayGuideBtn').click();await page.waitForSelector('#essay-guide[open]');
 for(const choice of ['0','1','2','own']){
  await page.locator('[data-guide-choice="'+choice+'"]').click();
  assert.deepEqual(await page.$$eval('#essay-guide-route-'+choice+' [data-guide-paragraph]',els=>els.map(e=>Number(e.dataset.guideParagraph))),[1,2,3,4]);
  const text=await page.$eval('#essay-guide-route-'+choice,e=>e.textContent);
  assert.match(text,/Explain your opinion on mark deductions/);
  assert.match(text,/Suggest alternative actions and explain how they work/);
  assert.match(text,/required under every position/);
  assert.equal(await page.$eval('#essay-guide',e=>e.scrollWidth<=e.clientWidth+1),true);
  if(choice==='1'){
   await page.$eval('#essay-guide-route-1 [data-guide-paragraph="3"]',e=>e.scrollIntoView({block:'start',behavior:'instant'}));
   await essayGuideScreenshot(page,width,'deductions-body-hints');
  }
 }
 assert.equal(await page.evaluate(()=>practiceState.timerStartedAt),manualStarted);
 await page.evaluate(()=>switchSection('writing-mocks'));await page.waitForFunction(()=>document.body.dataset.section==='writing-mocks');assert.equal(await page.$('#essay-guide'),null);
 await page.evaluate(()=>openPracticeEssayGuide());assert.equal(await page.$('#essay-guide'),null,'No practice guidance can open in a timed mock workspace');
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.deepEqual(errors,[]);assert.deepEqual(assessmentCalls,[]);
 } catch(error) {
  await essayGuideScreenshot(page,width,'failure');
  const state=await page.evaluate(()=>{
   const button=document.getElementById('practiceStartBtn'),r=button?.getBoundingClientRect();
   const hit=r?document.elementFromPoint(r.x+r.width/2,r.y+r.height/2):null;
   return {section:document.body.dataset.section,step:practiceState.writeStep,view:practiceState.view,owner:currentUserId,
    veilHidden:document.getElementById('loadingVeil')?.classList.contains('hidden'),dialog:!!document.querySelector('#essay-guide[open]'),editor:!!document.getElementById('practiceEssayInput'),
    start:r?{x:r.x,y:r.y,width:r.width,height:r.height,disabled:button.disabled}:null,hit:hit?{tag:hit.tagName,id:hit.id,className:hit.className}:null,toast:document.getElementById('toast')?.textContent};
  }).catch(()=>({unavailable:true}));
  console.error('Essay guide browser state',JSON.stringify(state));
  throw error;
 }
});
for(const width of [1363,390,320])test('Progress opens exact saved responses and Next Steps is retired at '+width+'px',{timeout:90000},async t=>{
 const f=await authFixture(t),username='progress-browser';
 const registration=await f.request('/api/test/seed-account',{username,password:'Synthetic-pass-123',email:'progress@example.test'});
 assert.equal(registration.body.success,true);
 const passages=(await f.request('/api/passages')).body;
 const passage=(Array.isArray(passages)?passages:passages.passages)[0];
 const older={text:'Older saved summary response for exact historical feedback.',timestamp:Date.parse('2026-10-01T10:00:00.000Z'),overall_score:65,trait_scores:{content:2,form:1,grammar:2,vocabulary:2},content_details:{},feedback:'Older saved feedback'};
 const latest={...older,text:'Latest saved summary response must not replace the older response.',timestamp:'2026-10-03T10:00:00.000Z',overall_score:80};
 const history={[passage.id]:[latest,older]};
 const synced=await f.request('/api/sync/'+username,{history,summaries:{[passage.id]:{text:'A newer draft should stay out of Progress.',timestamp:'2026-10-04T10:00:00.000Z'}},scores:{[passage.id]:{...latest,__text:latest.text,__timestamp:latest.timestamp}},practiceHistory:[{id:'saved-essay',date:Date.parse('2026-10-02T10:00:00.000Z'),questionTitle:'Saved essay question',questionText:'Discuss the topic.',essayText:'The exact saved essay response.',wordCount:220,scores:{total:20}}]},registration.body.token);
 assert.equal(synced.body.success,true);
 const assigned=await f.request('/api/admin/interventions/'+username,{title:'SWT navigation plan',items:[{id:'assigned-swt',kind:'question',title:'Assigned SWT',engine:'swt',route:'swt',questionId:String(passage.id),requireNewAttempt:true},{id:'lesson',kind:'video',title:'SWT resource',url:f.base+'/fixture-resource'}]},null,true);
 assert.equal(assigned.status,200);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[],assessmentCalls=[],planReads=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(new URL(r.url()).pathname==='/api/interventions')planReads.push(r.url());if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))assessmentCalls.push(new URL(r.url()).pathname);});
 // Reproduce a cloud-visible response whose browser cache cannot be written.
 await page.evaluateOnNewDocument(()=>{
  const set=Storage.prototype.setItem;
  Storage.prototype.setItem=function(key,value){
   if(/^pte_progress-browser_(history|scores)$/.test(key))throw new DOMException('Synthetic quota limit','QuotaExceededError');
   return set.call(this,key,value);
  };
 });
 try {
 await page.goto(f.base);await page.type('#loginUsername',username);await page.type('#loginPassword','Synthetic-pass-123');await page.locator('#loginSubmitBtn').click();
 await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&location.hash==='#/home'&&document.body.dataset.section==='dashboard');
 async function navigate(id){
  if(await page.$eval('#'+id,e=>!!e.closest('#portalSidebar'))&&!await page.$eval('body',e=>e.classList.contains('portal-menu-open'))){
   const hit=await page.$eval('#portalMenuToggle',e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')?.id;});
   assert.equal(hit,'portalMenuToggle','The visible Menu control must receive the pointer');
   await page.locator('#portalMenuToggle').click();
   await page.waitForFunction(()=>document.body.classList.contains('portal-menu-open'),{timeout:5000});
  }
  await page.locator('#'+id).click();
 }
 await navigate('nav-progress');await page.waitForSelector('[data-progress-attempt="2"]');
 await page.waitForSelector('.portal-ux-history:not([hidden]) .tabulator-row');
 await page.locator('.portal-ux-history-tools button').click();
 await page.waitForFunction(()=>document.querySelector('.progress-recent>.progress-attempts')?.hidden===false);
 assert.equal(await page.$eval('#progressPane .progress-recent h3',e=>e.textContent),'Recently submitted answers');
 assert.equal(await page.$$eval('.progress-recent > .progress-attempts [data-progress-attempt]',rows=>rows.length),3);
 assert.doesNotMatch(await page.$eval('#progressPane',e=>e.textContent),/Saved draft|Continue response/);
 assert.equal(await page.$eval('[data-progress-attempt="1"]',e=>e.textContent.includes('Saved essay question')),true);
 assert.equal(await page.$eval('#progressPane',e=>e.textContent.includes('Task trends')),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.equal(await page.evaluate(()=>localStorage.getItem('pte_progress-browser_history')),null,'The response is present only in reconciled memory');
 await page.locator('[data-progress-attempt="2"]').click();
 await page.waitForFunction(()=>document.getElementById('swtResultsScreen')?.classList.contains('active'));
 assert.equal(await page.$eval('#swtResultsScreen',(e,text)=>e.textContent.includes(text),older.text),true);
 assert.equal(await page.$eval('#swtResultsScreen',(e,text)=>e.textContent.includes(text),latest.text),false);
 await page.reload();await page.waitForFunction(()=>document.getElementById('swtResultsScreen')?.classList.contains('active'));
 assert.equal(await page.$eval('#swtResultsScreen',(e,text)=>e.textContent.includes(text),older.text),true);
 assert.equal(await page.$eval('#resPassageSelect option:checked',e=>e.textContent.includes('(Attempted)')),true);
 assert.equal(await page.$('#nav-next-steps'),null);
 assert.equal(await page.$('#nextStepsDashboardCard'),null);
 assert.equal(await page.$('#nextStepNotification'),null,'Existing unread plans do not show a popup');
 await page.goto(f.base+'/#/next-steps');
 await page.waitForFunction(()=>document.body.dataset.section==='progress'&&location.hash==='#/progress');
 await page.waitForSelector('[data-progress-attempt="2"]');
 await page.reload();await page.waitForFunction(()=>document.body.dataset.section==='progress');
 assert.equal(await page.$('#nextStepsPane'),null);
 assert.equal(await page.evaluate(()=>performance.getEntriesByType('resource').some(r=>/interventions-client\.js/.test(r.name))),false);
 await navigate('nav-practice-hub');await page.waitForFunction(()=>{const image=document.querySelector('.practice-banner.writing h3 [data-emoji="essay"] img');return image?.complete&&image.naturalWidth>0;});
 assert.equal(await page.$eval('.practice-banner.writing h3 img',e=>e.complete&&e.naturalWidth>0),true);
 assert.deepEqual(assessmentCalls,[],'Reviewing a saved SWT response does not re-assess it');
 assert.deepEqual(planReads,[],'The retired feature does not fetch assigned plans in the background');
 await navigate('nav-mock-tests');await page.waitForSelector('#catalogue-module');
 assert.equal(await page.$('#catalogue-attempt'),null);
 assert.equal(await page.$('.catalogue-saved'),null);
 assert.equal(await page.$('[data-mock-history]'),null);
 await page.waitForFunction(()=>document.querySelectorAll('[data-mock-id]').length>0);
 await page.select('#catalogue-module','writing');
 assert.equal(await page.$$eval('#catalogue-board .mock-catalogue-card',nodes=>nodes.every(n=>n.classList.contains('writing'))),true);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.deepEqual(errors,[]);
 } catch(error) {
  t.diagnostic(JSON.stringify({errors,progress:await page.$eval('#progressPane',e=>e.textContent.trim()).catch(()=>null)}));
  console.error('Progress browser state',JSON.stringify(await page.evaluate(()=>({section:document.body.dataset.section,hash:location.hash,menu:document.body.classList.contains('portal-menu-open'),targets:[...document.querySelectorAll('#nav-progress,#portalMenuToggle,a[data-step-start]')].map(e=>{const r=e.getBoundingClientRect(),style=getComputedStyle(e);return {tag:e.tagName,id:e.id,step:e.dataset.stepStart,x:r.x,y:r.y,width:r.width,height:r.height,display:style.display,visibility:style.visibility};})})).catch(()=>({unavailable:true}))));
  throw error;
 }
});
async function fixture(t,width,reportUI=false,taskType='sst',seedHistory=false,{responseClock=false,longAudio=false,questions:fixtureQuestions,seedIndex=7,seedAttempts}={}){
 const app=express();app.use(express.json());const attempts=new Map();let historyReads=0,failSave=false;
 const source=taskType==='sst'?require('../content/writing-lab.json').spoken[0]:taskType==='wfd'?require('../content/writing-lab.json').dictation[0]:require('../content/listening-mocks').mocks[0].questions.find(q=>q.type===taskType);
 const questions=fixtureQuestions||Array.from({length:30},(_,i)=>({...source,id:taskType+'-'+(i+1),type:taskType,title:'Lecture '+(i+1),minutes:10,audioUrl:'/fixture.mp3',numberOnly:taskType==='wfd'}));
 if(seedHistory){const q={...questions[seedIndex],title:'Saved feedback question '+taskType},maximum=require('../public/writing-lab-report').maximumFor(q);attempts.set('saved-feedback-'+taskType,{id:'saved-feedback-'+taskType,testId:q.id,kind:taskType,mode:'exam',title:q.title,status:'submitted',startedAt:1,finishedAt:2,serverNow:Date.now(),index:0,questions:[q],answers:['Exact older saved response'],notes:'',revisions:[1],completed:[{reason:'Submitted'}],results:[{total:maximum,maximum,maxima:{content:maximum},scores:{content:maximum},feedback:{content:'Exact older feedback'},reasons:[]}],playback:[{position:3,finished:true,plays:1}],deadline:null,total:maximum,maximum});}
 seedAttempts?.(attempts);
 app.get('/api/writing-lab/catalog',(_,res)=>res.json({mocks:[],spoken:taskType==='sst'?questions:[],dictation:taskType==='wfd'?questions:[],listeningPractice:['sst','wfd'].includes(taskType)?[]:questions}));
 app.get('/api/writing-lab/session',(_,res)=>res.json({username:'navigation-fixture'}));
 app.get('/api/writing-lab/attempts',(_,res)=>{historyReads++;res.json([...attempts.values()].map(a=>({...a,questions:1})));});
 app.post('/api/writing-lab/attempts',(req,res)=>{
   const q=questions.find(q=>q.id===req.body.testId);if(!q)return res.sendStatus(404);
   const a={id:req.body.id,testId:q.id,kind:taskType,mode:req.body.mode,responseClock:responseClock&&req.body.responseClock===true,timedPractice:req.body.timedPractice===true,title:q.title,status:'ready',startedAt:Date.now(),serverNow:Date.now(),index:0,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null],deadline:null};attempts.set(a.id,a);res.json(a);
 });
 app.get('/api/writing-lab/attempts/:id',(req,res)=>{const a=attempts.get(req.params.id);if(!a)return res.sendStatus(404);res.json({...a,serverNow:Date.now()});});
 app.post('/api/writing-lab/attempts/:id/:action',(req,res)=>{
   const a=attempts.get(req.params.id);if(!a)return res.sendStatus(404);
   if(req.params.action==='begin'&&a.status==='ready'){a.status='active';if(a.responseClock)a.deadline=Date.now()+a.questions[0].minutes*60000;}
   if(req.params.action==='answer'&&failSave)return res.status(503).json({error:'Fixture offline'});
   if(req.params.action==='answer'){a.answers[0]=req.body.text;a.revisions[0]=req.body.revision;a.playback[0]=req.body.playback;}
   res.json({...a,serverNow:Date.now()});
 });
 app.get('/fixture.mp3',(_,res)=>res.sendFile(path.join(root,'content/speaking-audio',longAudio?'rl-user-20261125-booklet-006.mp3':'rs-1.mp3')));
 app.get('/spoken-text',(_,res)=>res.type('html').send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/writing-lab-portal.css"><link rel="stylesheet" href="/listening-studio.css"><link rel="stylesheet" href="/question-navigation.css"><link rel="stylesheet" href="/practice-studio.css">${reportUI?'<link rel="stylesheet" href="/mock-report-ui.css"><link rel="stylesheet" href="/swt-trait-review.css">':''}</head><body><div id="lab" tabindex="-1"></div><div id="notice" role="status"></div><dialog id="confirm-dialog"><h2 id="confirm-title"></h2><p id="confirm-text"></p><button id="confirm-ok">Continue</button><button id="confirm-cancel">Cancel</button></dialog><script>localStorage.setItem('pte_session_token','fixture-only');</script><script src="/practice-catalogue.js"></script><script src="/practice-studio.js"></script><script src="/listening-studio.js"></script><script src="/listening-tasks.js"></script><script src="/writing-lab-report.js"></script>${reportUI?'<script src="/mock-impact-feedback.js"></script><script src="/swt-trait-review.js"></script><script src="/swt-mock-feedback.js"></script><script src="/mock-report-ui.js"></script>':''}<script src="/writing-lab-client.js"></script></body></html>`));
 app.use(express.static(path.join(root,'public')));
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{}),args:['--autoplay-policy=no-user-gesture-required']});
 t.after(async()=>{await browser.close();});
 const page=await browser.newPage();
 await optInDesktopPractice(page);
 await page.setViewport({width,height:900});
 await page.goto('http://127.0.0.1:'+server.address().port+'/spoken-text');
 if(desktopPractice) {
   // The listening fixture serves only the player. Supply the portal pane and
   // assets used on an authenticated practice route for desktop cases.
   await page.evaluate(type=>{
     const pane=document.createElement('div');
     pane.id='writingLabScreen';
     const lab=document.getElementById('lab');
     lab.before(pane);
     pane.append(lab);
     document.body.dataset.section=type==='sst'?'spoken-text':type==='wfd'?'dictation':'listening-'+type;
   },taskType);
   for(const url of ['/portal-ux.css','/desktop-practice.css','/desktop-media.css']) await page.addStyleTag({url});
   for(const url of ['/portal-ux.js','/desktop-practice.js','/desktop-media.js']) await page.addScriptTag({url});
   page.setDefaultTimeout(8000);
 }
 await page.waitForSelector('#studio-search');if(taskType!=='sst'){await page.evaluate(type=>window.WritingLab.open({tab:type,requestId:'fixture-'+type}),taskType);await page.waitForSelector('#studio-search');}return {page,browser,attempts,historyReads:()=>historyReads,setFailSave:value=>failSave=value};
}
for(const width of [1363,390,320])test('NAV-05/06/08/11/12: Listening queue, draft, focus and dock at '+width+'px',async t=>{
 const f=await fixture(t,width),{page}=f;await page.type('#studio-search','8');
 assert.equal(await page.$$eval('[data-listening-open]:not([hidden])',nodes=>nodes.length),3);
 await page.click('[data-listening-open="sst-8"]');await page.waitForSelector('#audio-start');
 assert.equal(await page.evaluate(()=>document.activeElement.className),'exam-strip');
 await page.waitForFunction(()=>!document.getElementById('audio-start').disabled);await page.click('#audio-start');
 await page.waitForFunction(()=>!document.getElementById('answer').disabled);await page.type('#answer','A retained summary draft for lecture eight.');
 await page.click('[data-practice-move="1"]');await page.waitForFunction(()=>document.getElementById('answer')?.value==='');
 await page.waitForFunction(()=>document.querySelector('.exam-strip')?.textContent.includes('Question 2 of 3'));
 await page.click('[data-practice-move="-1"]');await page.waitForFunction(()=>document.getElementById('answer')?.value==='A retained summary draft for lecture eight.');
 assert.equal(f.attempts.size,2);assert.equal(f.historyReads(),1);
 await page.evaluate(()=>{document.getElementById('answer').style.minHeight='1800px';window.scrollTo(0,document.body.scrollHeight);});
 const geometry=await page.evaluate(()=>{const dock=document.querySelector('.practice-question-dock'),r=dock.getBoundingClientRect();return {top:r.top,bottom:r.bottom,viewport:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth+1,internal:[...document.querySelectorAll('body *')].filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+1).slice(0,16).map(n=>[n.tagName,n.id,n.className,n.clientWidth,n.scrollWidth]),overflowNodes:[...document.querySelectorAll('body *')].filter(n=>{const b=n.getBoundingClientRect();return b.width>0&&(b.right>innerWidth+1||b.left< -1);}).slice(0,10).map(n=>({tag:n.tagName,id:n.id,className:n.className,width:n.getBoundingClientRect().width,right:n.getBoundingClientRect().right}))};});
 assert(geometry.top>=-1&&geometry.bottom<=geometry.viewport,'Question controls remain in the viewport');assert.equal(geometry.overflow,false,JSON.stringify(geometry));
 await page.click('.practice-question-dock [data-tab="sst"]');await page.waitForSelector('#studio-search');
 assert.equal(await page.$eval('#studio-search',node=>node.value),'8');
 assert.equal(await page.$$eval('[data-listening-open]:not([hidden])',nodes=>nodes.length),3);
});

for(const width of [1363,390,320])test('Listening save failure blocks Next and empty direct-link context keeps the saved response at '+width+'px',async t=>{
 const f=await fixture(t,width),{page}=f;
 await page.click('[data-listening-open="sst-8"]');await page.waitForSelector('#audio-start');
 await page.waitForFunction(()=>!document.getElementById('audio-start').disabled);await page.click('#audio-start');
 await page.waitForFunction(()=>!document.getElementById('answer').disabled);await page.type('#answer','Keep this answer through a connection failure.');
 f.setFailSave(true);await page.click('[data-practice-move="1"]');
 await page.waitForFunction(()=>document.getElementById('notice')?.textContent.includes('Fixture offline'));
 assert.equal(f.attempts.size,1);assert.equal(await page.$eval('#answer',n=>n.value),'Keep this answer through a connection failure.');
 f.setFailSave(false);const id=[...f.attempts.keys()][0];
 await page.evaluate(id=>window.WritingLab.open({tab:'sst',attemptId:id,navigation:true,context:{type:'sst',queue:[]}}),id);
 await page.waitForFunction(()=>document.querySelector('[data-practice-move="1"]')?.disabled);
 assert.equal(await page.$eval('[data-practice-move="-1"]',n=>n.disabled),true);
 assert.equal(await page.$eval('#answer',n=>n.value),'Keep this answer through a connection failure.');assert.equal(f.attempts.size,1);
});

for(const width of [1363,390])test('A submitted Listening mock publishes background results without a retry click at '+width+'px',{timeout:30000},async t=>{
 const f=await fixture(t,width),{page}=f,id='background-listening';
 const a={id,kind:'mock',module:'listening',title:'Background listening recovery',status:'submitted',startedAt:Date.now(),index:0,questions:[{id:'saved-wfd',type:'wfd',text:'The original sentence remains saved.',title:'Saved dictation',sample:'The original sentence remains saved.',minutes:2,audioUrl:'/fixture.mp3'}],answers:['The original sentence remains saved.'],completed:[{reason:'Submitted'}],results:[null],playback:[null],deadline:null,serverNow:Date.now()};
 f.attempts.set(id,a);const assessmentRequests=[];page.on('request',r=>{if(r.method()==='POST'&&r.url().includes('/score/'))assessmentRequests.push(r.url());});
 await page.evaluate(id=>window.WritingLab.open({attemptId:id,tab:'mocks',module:'listening',requestId:'background-fixture'}),id);
 await page.waitForFunction(()=>document.getElementById('scoring-status')?.textContent.includes('automatically'));
 a.results=[{total:5,maximum:5,maxima:{spelling:5},scores:{spelling:5},feedback:{content:'All original words are correct.'},strengths:[],improvements:[],errors:[]}];
 await page.waitForFunction(()=>document.querySelector('.score-total')?.textContent.startsWith('90'),{timeout:12000});
 assert.equal(await page.$eval('.results',e=>e.textContent.includes('The original sentence remains saved.')),true);
 assert.deepEqual(assessmentRequests,[]);
});

for(const width of [1363,390,320])test('SWT review: exact corrections, drafts, saved history and ownership at '+width+'px',{timeout:90000},async t=>{
 const f=await authFixture(t),name='swt-review-browser',password='Synthetic-pass-123';
 for(const username of [name,'swt-review-other'])assert.equal((await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'})).body.success,true);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();
 await optInDesktopPractice(page);
 await page.setViewport({width,height:900});let calls=0;const errors=[];
 page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))calls++;});
 const original='Trees cool cities and improves air quality.';
 const corrected='Trees cool cities and improve air quality.';
 const prewrittenSample='The expedition led Darwin to question whether species change over time.';
 await page.setRequestInterception(true);
 page.on('request',request=>{
  const path=new URL(request.url()).pathname;
  if(path.startsWith('/api/swt/sample/')&&request.method()==='POST')return request.respond({status:200,contentType:'application/json',body:JSON.stringify({status:'verified',sample:prewrittenSample})});
  assert(!path.startsWith('/api/swt/response-examples/'),'The result uses saved correction evidence.');
  return request.continue();
 });
 await page.goto(f.base);await page.type('#loginUsername',name);await page.type('#loginPassword',password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&swtPassageAt(1)!==null&&currentUserId==='swt-review-browser');
 async function show(extra={}){await page.evaluate((text,extra,prewritten)=>{
  switchSection('swt');currentPassageId=1;const p={...swtPassageAt(1),teachingSample:prewritten};
  const d={overall_score:90,trait_scores:{content:4,content_max:4,form:1,grammar:1,vocabulary:2},content_details:{full_content_eligible:true,summary_assessment:{relationships_clear:true,missing_dependencies:[],conclusion_status:'captured'}},grammar_details:{grammar_annotations:[{phrase:'improves',fix:'improve',type:'agreement',affects_score:true,meaning_effect:'Use the plural verb with trees.'}]},...extra};
  showResults(d,p,null,text);showSwtScreen('swtResultsScreen');
 },original,extra,prewrittenSample);}
 await show({practice_version:"1.3",item_score_90:67,overall_score:67});
 const scoreText=await page.$eval("#swtResultsScreen .results-hero",e=>e.innerText);
 assert.match(scoreText,/67\s*\/90/);
 assert.doesNotMatch(scoreText,/Reading estimate|Task mark/i);
 await page.waitForFunction(expected=>document.querySelector('#swtResponseExamples .annotated-text')?.textContent===expected,{},corrected);
 assert.doesNotMatch(scoreText,/IPT V|item estimate|Task mark/);
 assert.match(scoreText,/Your raw score 8\/9\b/);
 assert.equal(await page.$eval('#swtResultsScreen .results-hero',e=>e.nextElementSibling.id),'swtComparison');
 assert.equal(await page.$eval('.swt-reference',e=>e.open),false);
 if(desktopPractice){
  await page.waitForSelector('#swtComparison .swt-result-passage',{visible:true});
  assert.equal(await page.$eval('#swtComparison',e=>e.querySelector('.swt-result-passage').getBoundingClientRect().right<=e.querySelector('.swt-review-source-stack').getBoundingClientRect().left),true);
  assert.equal(await page.$('#swtReviewLanguage .swt-scored-corrections details:not([open])'),null);
 }
 assert.equal(await page.$eval('#traitBreakdown',e=>e.textContent),'');
 assert.equal(await page.$eval('#annotatedSubmission',e=>e.textContent),original);
 assert.equal(await page.$eval('#swtResponseExamples',e=>e.scrollWidth<=e.clientWidth+1),true);
 await page.locator('#swtResultsScreen button[onclick="compareSwtSample()"]').click();
 await page.waitForFunction(()=>!document.getElementById('sbsViewSample').hidden&&document.getElementById('sampleAnswerNotes').dataset.status==='verified');
 assert.equal(await page.$eval('#sampleAnswerText',e=>e.textContent),prewrittenSample);
 assert.equal(await page.$eval('#sampleAnswerNotes',e=>e.textContent),'The portal check gave this sample full marks.');
 await page.locator('#sbsTabSummary').click();
 assert.deepEqual(await page.$$eval('.swt-review-heading h2',els=>els.map(e=>e.lastChild.textContent)),['Content & meaning','Grammar & vocabulary','Form','Revise & practise']);
 await page.locator('[data-submission-fix]').click();await page.waitForFunction(()=>!document.getElementById('swtReviewCorrection').hidden);assert.match(await page.$eval('#swtReviewCorrection',e=>e.textContent),/improves.*improve/);
 await page.focus('[data-review-fix]');await page.keyboard.press('Enter');assert.equal(await page.$eval('[data-review-fix]',e=>e.getAttribute('aria-expanded')),'true');
 await page.locator('[data-review-use]').click();await page.waitForFunction(()=>!document.getElementById('swtReviewEditor').hidden);
 assert.equal(await page.$eval('#swtReviewDraft',e=>e.value),'Trees cool cities and improve air quality.');assert.equal(await page.$eval('#annotatedSubmission',e=>e.textContent),original);
 await page.locator('[data-review-undo]').click();assert.equal(await page.$eval('#swtReviewDraft',e=>e.value),original);
 const revised='Trees cool urban areas and improve air quality.';await page.$eval('#swtReviewDraft',(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));},revised);
 await page.locator('[data-review-save]').click();assert.equal(await page.evaluate(()=>LocalStore.get(getPteStorageKey('summaries'))[swtPassageStorageId()].text),revised);
 assert.equal(await page.$eval('#annotatedSubmission',e=>e.textContent),original);
 await page.locator('[data-review-continue]').click();await page.waitForFunction(()=>document.getElementById('swtPracticeScreen').classList.contains('active'));assert.equal(await page.$eval('#summaryInput',e=>e.value),revised);
 await show({item_score_90:20,trait_scores:{content:1,form:1,grammar:2,vocabulary:2},grammar_details:{grammar_annotations:[]},
  content_details:{practice_quote:'Trees cool cities',practice_action:'Connect cooling to air quality.',summary_assessment:{relationship_explanation:'Your summary describes how trees cool cities but leaves out how they filter pollutants from the air.'}}});
 if(process.env.SWT_DESKTOP_CAPTURE){await page.evaluate(()=>document.querySelector("#swtResultsScreen .results-hero").scrollIntoView({block:"center",behavior:"instant"}));await page.screenshot({path:process.env.SWT_DESKTOP_CAPTURE});}
 const reportText=await page.$eval('#swtResultsScreen',e=>e.innerText);
 assert.match(reportText,/20\s*\/90/);
 assert.match(reportText,/grammar and word choice/);
 assert.match(reportText,/Your raw score 6\/9\b/);
 assert.doesNotMatch(reportText,/IPT V|3 points to gain/);
 assert.equal(reportText.split('Connect cooling to air quality.').length,2);
 await page.locator('[data-review-source]').click();
 assert.equal(await page.$eval('#annotatedPassage',el=>!!el.getClientRects().length && !!el.closest('#swtComparison')),true);

 const linked={practice_version:'1.4',raw_score:8,trait_scores:{content:3,form:1,grammar:2,vocabulary:2},
  grammar_details:{grammar_annotations:[]},content_details:{summary_assessment:{relationships_clear:true,synthesis:{quality:'assembly'}}}};
 await show({...linked,overall_score:null,item_score_90:null,practiceStandard:{status:'review',display:null}});
 await page.waitForSelector('#swtRetryAssessmentBtn',{hidden:true});
 assert.match(await page.$eval('#aiDegradedNotice',e=>e.textContent),/needs review/);
 assert.match(await page.$eval('#swtReadingEstimate',e=>e.innerText),/Provisional practice score[\s\S]*79\s*\/90\b[\s\S]*8\s*\/9\b/);
 await show({...linked,overall_score:79,item_score_90:79,practiceStandard:{status:'ready',display:79}});
 assert.match(await page.$eval('#swtReadingEstimate',e=>e.innerText),/79\s*\/90[\s\S]*Your raw score 8\/9\b/);
 assert.equal(await page.$eval('#swtRetryAssessmentBtn',e=>e.hidden),true);
 await show({score_provisional:true});
 assert.equal(await page.$eval('#heroScore',e=>e.textContent),'81');
 assert.match(await page.$eval('#swtReadingEstimate',e=>e.innerText),/Provisional practice score[\s\S]*81\s*\/90\b[\s\S]*Provisional raw score 8\/9/);
 assert.equal(await page.$('[data-review-save]'),null);assert.equal(await page.$('[data-review-fix]'),null);
 await show({trait_scores:{content:0,form:0,grammar:0,vocabulary:0},form_details:{reason:'Use one complete sentence.'}});assert.match(await page.$eval('#swtReviewForm',e=>e.textContent),/one complete sentence/);assert.equal(await page.$('[data-review-fix]'),null);
 await show({trait_scores:{content:4,content_max:4,form:1,grammar:2,vocabulary:2},grammar_details:{grammar_annotations:[]},
  content_details:{full_content_eligible:true,summary_assessment:{relationships_clear:true,missing_dependencies:[],
   conclusion_status:'captured',repair:'Unverified saved rewrite.',next_step:'Replace clear terms with formal alternatives.'}}});
 const fullContentText=await page.$eval('#swtReviewContent',e=>e.textContent);
 assert.match(fullContentText,/Full Content marks.*Clear, simple words/s);
 assert.doesNotMatch(fullContentText,/Unverified saved rewrite|formal alternatives/);
 assert.equal(await page.$('[data-review-use]'),null);
 await show();await page.locator('[data-review-edit]').click();
 assert.equal(await page.$eval('#swtGuidanceBody',e=>e.scrollWidth<=e.clientWidth+1),true);
 if(process.env.CI){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.$eval('#swtReviewLanguage',e=>e.scrollIntoView({block:'start',behavior:'instant'}));await page.screenshot({path:path.join(root,'.cache','swt-review-'+width+'.png')});}
 await page.evaluate(()=>{window.__oldSwtSave=document.querySelector('[data-review-save]');signOut();window.__oldSwtSave.click();});await page.waitForSelector('#loginSubmitBtn');
 await page.$eval('#loginUsername',e=>e.value='');await page.$eval('#loginPassword',e=>e.value='');await page.type('#loginUsername','swt-review-other');await page.type('#loginPassword',password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&swtPassageAt(1)!==null&&currentUserId==='swt-review-other');
 await page.evaluate(()=>window.__oldSwtSave?.click());assert.equal(await page.evaluate(()=>Object.values(LocalStore.get(getPteStorageKey('summaries'))||{}).some(x=>x.text==='Trees cool cities and improves air quality.')),false);
 assert.equal(await page.$eval('#swtGuidanceBody',(e,text)=>e.textContent.includes(text),original),false,'The new account does not retain the previous response in its feedback DOM');
 assert.equal(calls,0,'Reviewing, revising and saving do not request an assessment');assert.deepEqual(errors,[]);
});

test('SWT review: NEW and one-click reporting keep student history, focus and question identity',{timeout:90000},async t=>{
 const {randomUUID}=require('node:crypto'),{Pool}=require('pg');
 const {testDatabaseUrl,until}=require('./helpers/full-mock-systems');
 const base=testDatabaseUrl(process.env.FULL_MOCK_TEST_DATABASE_URL);
 const schema='swt_reports_'+randomUUID().replaceAll('-','');
 const pool=new Pool({connectionString:base,connectionTimeoutMillis:5000});
 await pool.query('CREATE SCHEMA '+schema);
 const connection=new URL(base);
 connection.searchParams.set('options','-c search_path='+schema);
 const passagePool=new Pool({connectionString:connection.toString(),connectionTimeoutMillis:5000});
 const f=await authFixture(t,{databaseUrl:connection.toString(),afterStop:async()=>{
  try{await passagePool.end();await pool.query('DROP SCHEMA '+schema+' CASCADE');}finally{await pool.end();}
 }});

 const staged=require('../content/swt-nov23-practice.staged.json');
 const [first,second]=staged.slice(0,2).map(passage=>passage.id);
 const search=String(first).slice(0,4);
 const students=['swt-report-first','swt-report-second'],password='Synthetic-pass-123';
 const sessions=[];
 for(const username of students){
  const registration=await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
  assert.equal(registration.body.success,true);
  sessions.push(registration.body.token);
 }
 // Service readiness precedes the additive SWT bootstrap. The boot snapshot
 // is captured after its seeds, revisions and sample backfill have completed.
 await until(async()=>Boolean((await f.request('/api/health')).body.boot_snapshot),'SWT bootstrap did not finish.');
 const baseline=(await f.request('/api/passages')).body.passages;
 const batchIds=baseline.filter(passage=>passage.questionSet==='nov23-2026-swt').map(passage=>passage.id).sort((a,b)=>a-b);
 assert.deepEqual(batchIds,staged.map(passage=>passage.id).sort((a,b)=>a-b),'The boot import exposes exactly the reviewed batch');
 const indexed=new Map(baseline.map(passage=>[passage.id,passage]));
 for(const passage of staged){
  const published=indexed.get(passage.id);
  assert.deepEqual(published&&[published.id,published.title,published.text,published.questionSet],
   [passage.id,passage.title,passage.text,passage.questionSet]);
 }
 assert.notEqual(baseline[0].id,first);

 const {importPassages}=require('../swt-nov23-import');
 const readRows=async()=>(await passagePool.query('SELECT id, payload FROM passages ORDER BY id')).rows;
 const bootRows=await readRows();
 assert.equal(bootRows.length,baseline.length);
 const replayImport=()=>importPassages(passagePool,staged);
 for(const replay of await Promise.all([replayImport(),replayImport()])){
  assert.deepEqual(replay,{checked:bootRows.length,added:0,alreadyPresent:staged.length});
 }

 const freshPassage={id:995401,title:'A staging transaction fixture',text:'A new fixture passage checks atomic insertion.'};
 await assert.rejects(importPassages(passagePool,[freshPassage,{...staged[0],id:995402}]),/duplicate-passage/);
 await assert.rejects(importPassages(passagePool,[freshPassage,{...freshPassage,id:first}]),/id-collision/);
 await assert.rejects(importPassages(passagePool,[freshPassage,{...freshPassage,text:'A separate fixture forces an insert conflict.'}]),
  {code:'23505'});
 assert.deepEqual(await readRows(),bootRows,'Rejected imports leave all boot rows and IDs intact');

 const teacherEdited={...staged.at(-1),text:'A teacher edited the imported wording while retaining its source receipt.'};
 await passagePool.query('UPDATE passages SET payload=jsonb_set(payload, \'{text}\', to_jsonb($2::text)) WHERE id=$1',[teacherEdited.id,teacherEdited.text]);
 const editedRows=await readRows();
 assert.equal(editedRows.find(row=>row.id===teacherEdited.id).payload.text,teacherEdited.text);
 assert.deepEqual(await replayImport(),{checked:bootRows.length,added:0,alreadyPresent:staged.length});
 assert.deepEqual(await readRows(),editedRows,'A startup retry preserves an existing teacher edit');

 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});
 t.after(()=>browser.close());
 const errors=[],gradePassages=[],reportPosts=[];
 const page=await browser.newPage();
 page.on('pageerror',e=>errors.push(e.stack||e.message));
 page.setDefaultTimeout(18000);
 await page.setRequestInterception(true);
 const {promise:reportGate,resolve:releaseReport}=Promise.withResolvers();
 const {promise:pendingReport,resolve:reportStarted}=Promise.withResolvers();
 t.after(releaseReport);
 page.on('request',async request=>{
  const url=new URL(request.url());
  if(url.origin!==f.base)return request.abort();
  if(request.method()==='POST'&&url.pathname==='/api/grade'){
   gradePassages.push(JSON.parse(request.postData()).passageId);
   return request.respond({status:200,contentType:'application/json',body:JSON.stringify({
    overall_score:79,trait_scores:{content:3,form:1,grammar:2,vocabulary:2}
   })});
  }
  if(request.method()==='PUT'&&url.pathname==='/api/practice-library/swt/flags'){
   const {questionId,kind,enabled}=JSON.parse(request.postData());
   if(kind!=='report'||!enabled)return request.continue();
   const id=Number(questionId);
   reportPosts.push(id);
   if(id===second){
    reportStarted();
    await reportGate;
   }
  }
  return request.continue();
 });
 const library='#swtQuestionLibrary.active',rows='#swtQuestionRows';
 const row=id=>`${library} [data-question-key="${id}"]`;
 const report=id=>row(id)+' [data-library-flag="report"]';
 async function login(target,username){
  await target.$eval('#loginUsername',e=>e.value='');
  await target.$eval('#loginPassword',e=>e.value='');
  await target.type('#loginUsername',username);
  await target.type('#loginPassword',password);
  await target.locator('#loginSubmitBtn').click();
  try{
   await target.waitForFunction((name,id)=>typeof currentUserId!=='undefined'&&currentUserId===name&&passages.some(p=>p.id===id)
     &&document.getElementById('appShell')?.style.display==='grid'
     &&document.getElementById('loadingVeil')?.classList.contains('hidden'),{},username,first);
  }catch(error){
   t.diagnostic(JSON.stringify(await target.evaluate(()=>({
    signedInAs:typeof currentUserId==='string'?currentUserId:'',passageCount:typeof passages==='undefined'?-1:passages.length,
    lastPassages:typeof passages==='undefined'?[]:passages.slice(-4).map(p=>p.id),
    loginError:document.getElementById('loginError')?.textContent,shell:document.getElementById('appShell')?.style.display,
    loading:document.getElementById('loadingVeil')?.className
   }))));
   t.diagnostic(JSON.stringify(errors));
   throw error;
  }
 }
 async function openLibrary(target){
  await target.evaluate(()=>switchSection('swt'));
  await target.waitForSelector(library+' [data-swt-open]',{visible:true});
  await target.waitForSelector(library+' [data-library-flag=report]:not(:disabled)');
 }
 async function expectReport(target,id,count,reported){
  await target.waitForFunction(({id,count,reported})=>{
   const row=document.querySelector('#swtQuestionLibrary.active [data-question-key="'+id+'"]');
   const button=row?.querySelector('[data-library-flag="report"]');
   return row?.querySelector('[data-library-report-count]')?.textContent===count+(count===1?' report':' reports')
     &&button?.getAttribute('aria-pressed')===String(reported)&&!button.disabled;
  },{},{id,count,reported});
 }
 async function fillDraft(target,text){
  await target.$eval('#summaryInput',(input,value)=>{
   input.value=value;
   input.dispatchEvent(new Event('input',{bubbles:true}));
  },text);
 }
 let step='initial login';
 try{
 await page.setViewport({width:1363,height:900});
 await page.goto(f.base,{waitUntil:'domcontentloaded'});
 await login(page,students[0]);
 await openLibrary(page);
 assert.equal(await page.$(row(baseline[0].id)+' .practice-library-label'),null);
 await page.type('#swtQuestionSearch',search);
 await expectReport(page,first,0,false);
 assert.equal(await page.$eval(row(first)+' .practice-library-label',e=>e.textContent),'NEW');
 step='first report and rerank';
 await page.$eval(report(first),button=>{button.focus();button.click();button.click();});
 await expectReport(page,first,1,true);
 assert.equal(await page.evaluate(()=>passages[0]?.id),baseline[0].id);
 await page.evaluate(id=>{
  document.querySelector('[data-question-key="'+id+'"] [data-swt-open]').focus();
  const sort=document.querySelector('#swtQuestionLibrary [data-library-sort]');
  sort.value='reported';
  sort.dispatchEvent(new Event('change',{bubbles:true}));
 },first);
 assert.equal(await page.$eval(rows+' [data-question-key]',el=>Number(el.dataset.questionKey)),first);
 assert.equal(await page.evaluate(()=>document.activeElement.closest('[data-question-key]')?.dataset.questionKey),String(first));
 assert.deepEqual(reportPosts,[first]);
 const replays=await Promise.all([1,2].map(()=>f.request('/api/swt/exam-reports/'+first,{},sessions[0])));
 for(const replay of replays){
  assert.equal(replay.body.alreadyReported,true);
  assert.deepEqual(replay.body.report,{myReported:true,reporterCount:1});
 }
 assert.equal(await page.$eval('#swtQuestionSearch',e=>e.value),search);
 assert.equal(await page.$eval(row(first)+' .practice-library-label',e=>e.textContent),'NEW');
 await page.locator(row(first)+' [data-swt-open]').click();
 await page.waitForSelector('#swtPracticeScreen.active #swtQuestionNewBadge',{visible:true});
 step='first draft, resume and submit';
 const draft=staged[0].sampleResponse;
 await fillDraft(page,draft);
 await page.locator('[data-writing-return="swt"]').click();
 await page.waitForSelector(row(first)+' [data-swt-resume]');
 assert.equal(await page.$eval(row(first)+' .practice-library-label',e=>e.textContent),'NEW');
 await page.locator(row(first)+' [data-swt-resume]').click();
 await page.waitForSelector('#swtPracticeScreen.active #swtQuestionNewBadge',{visible:true});
 assert.equal(await page.$eval('#summaryInput',e=>e.value),draft);
 await page.locator('#scoreBtn').click();
 await page.waitForSelector('#swtResultsScreen.active');
 assert.deepEqual(gradePassages,[first]);
 const persisted=await page.evaluate(async()=>{
  await flushSyncDirect();
  const result=await fetch(API_URL+'/api/sync/'+currentUserId,{headers:{'x-session-token':sessionToken}});
  return (await result.json()).data.history;
 });
 assert.equal(persisted[first][0].text,draft);
 assert.equal(persisted[second],undefined);

 step='fresh device and submitted badge';
 const freshContext=await browser.createBrowserContext();
 const fresh=await freshContext.newPage();
 await fresh.setViewport({width:390,height:900});
 await fresh.setRequestInterception(true);
 fresh.on('request',request=>new URL(request.url()).origin===f.base?request.continue():request.abort());
 await fresh.goto(f.base,{waitUntil:'domcontentloaded'});
 await login(fresh,students[0]);
 await openLibrary(fresh);
 await expectReport(fresh,first,1,true);
 assert.equal(await fresh.$(row(first)+' .practice-library-label'),null);
 await fresh.locator(row(first)+' [data-swt-open]').click();
 await fresh.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
 assert.equal(await fresh.$eval('#swtQuestionNewBadge',e=>getComputedStyle(e).display),'none');

 step='switch account';
 await page.evaluate(()=>signOut());
 await page.waitForSelector('#loginSubmitBtn',{visible:true});
 await login(page,students[1]);
 await openLibrary(page);
 assert.equal(await page.$eval('#swtQuestionSearch',e=>e.value),'');
 await expectReport(page,first,1,false);
 assert.equal(await page.$eval(row(first)+' .practice-library-label',e=>e.textContent),'NEW');
 await page.type('#swtQuestionSearch',search);
 const oldPosition=await page.$eval(row(second)+' [data-swt-open]',e=>Number(e.dataset.swtOpen));
 step='report while opening another question';
 await page.locator(report(second)).click();
 await pendingReport;
 step='open and draft while the report request is held';
 await page.locator(row(second)+' [data-swt-open]').click();
 await page.waitForSelector('#swtPracticeScreen.active #swtQuestionNewBadge',{visible:true});
 const otherDraft=staged[1].sampleResponse;
 await fillDraft(page,otherDraft);
 const savedReport=page.waitForResponse(r=>r.ok()&&r.request().method()==='PUT'&&new URL(r.url()).pathname==='/api/practice-library/swt/flags');
 step='release report and wait for the saved count';
 releaseReport();
 await savedReport;
 assert.equal(await page.evaluate(()=>swtPassageStorageId()),second);
 assert.equal(await page.$eval('#summaryInput',e=>e.value),otherDraft);
 step='restore active draft after the report';
 await page.locator('[data-writing-return="swt"]').click();
 await expectReport(page,second,1,true);
 assert.equal(await page.$eval(row(second)+' [data-swt-open]',e=>Number(e.dataset.swtOpen)),oldPosition);
 assert.equal(await page.$eval('#swtQuestionSearch',e=>e.value),search);
 assert.equal(await page.$eval(row(second)+' .practice-library-label',e=>e.textContent),'NEW');
 await page.locator(row(second)+' [data-swt-resume]').click();
 await page.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
 assert.equal(await page.$eval('#summaryInput',e=>e.value),otherDraft);
 assert.equal(await page.evaluate(id=>localAccountProgress().summaries[id]?.text,first),undefined);
 await page.locator('[data-writing-return="swt"]').click();
 await expectReport(page,first,1,false);
 step='distinct reports from different accounts';
 await page.locator(report(first)).click();
 await expectReport(page,first,2,true);
 assert.deepEqual(reportPosts,[first,second,first]);
 await page.select(library+' [data-library-sort]','reported');
 assert.deepEqual(await page.$$eval(rows+' [data-question-key]',els=>els.slice(0,2).map(e=>Number(e.dataset.questionKey))),[first,second]);
 assert.deepEqual(errors,[]);
 }catch(error){
  t.diagnostic(JSON.stringify({step,reportPosts,gradePassages,errors}));
  throw error;
 }
});

for(const width of [1363,390,320])test('SWT mock feedback: submitted Writing and Full reports are read-only and show exact corrections at '+width+'px',{timeout:45000},async t=>{
 const f=await fixture(t,width,true),{page}=f,id='swt-mock-feedback-fixture',answer='Trees cool cities and improves air quality, actually.',source='Trees cool cities and improve air quality, but species need careful selection.';
 const native={version:'saved-fixture',scores:{content:3,form:1,grammar:1,vocabulary:2},maxima:{content:4,form:1,grammar:2,vocabulary:2},total:7,maximum:9,feedback:{content:'Keep the planting caution.',grammar:'Use a plural verb.'},summary_assessment:{next_step:'Add careful species selection.',repair:'Trees cool cities and improve air quality, but species need careful selection.'},errors:[{phrase:'improves',correction:'improve',explanation:'Use the plural verb with trees.',affectsScore:true},{phrase:', actually',correction:'',explanation:'Remove the unnecessary aside.',affectsScore:true}],strengths:[],improvements:[],reasons:[]};
 const attempt={id,kind:'mock',module:'writing',title:'SWT feedback fixture',status:'submitted',startedAt:Date.now(),index:0,questions:[{id:'saved-swt',type:'swt',title:'Trees',text:source,sample:native.summary_assessment.repair,minutes:10}],answers:[answer],completed:[{reason:'Submitted'}],results:[native],playback:[null],deadline:null,serverNow:Date.now(),overallFeedback:{status:'complete',summary:'Saved overall feedback.',strengths:[],nextSteps:[],questionCount:1,unansweredCount:0,coverage:[]}};
 f.attempts.set(id,attempt);const before=JSON.stringify(attempt),requests=[];page.on('request',r=>{if(r.method()==='POST')requests.push(new URL(r.url()).pathname);});
 await page.evaluate(id=>window.WritingLab.open({attemptId:id,tab:'mocks',module:'writing',requestId:'swt-mock-fixture'}),id);await page.waitForSelector('.ipt-mock-report');
 await page.click('[data-mock-tab="answers"]');await page.waitForSelector('#review-0 .swt-mock-feedback');
 assert.equal(await page.$eval('#review-0 .swt-submitted-review',root=>root.firstElementChild.querySelector('.swt-submitted-text').textContent),source);
 assert.equal(await page.$$eval('#review-0 .swt-submitted-columns .swt-submitted-card',cards=>cards.length),3);
 assert.equal(await page.$$eval('#review-0 .swt-mock-section',els=>els.length),3);assert.equal(await page.$('#review-0 textarea,#review-0 input,#review-0 select'),null);
 await page.click('#review-0 [data-swt-mock-fix]');assert.equal(await page.$eval('#review-0 [data-swt-mock-correction]',e=>e.open),true);assert.match(await page.$eval('#review-0 [data-swt-mock-correction]',e=>e.textContent),/plural verb/);
 await page.click('#review-0 [data-swt-mock-fix="1"]');assert.match(await page.$eval('#review-0 [data-swt-mock-correction="1"]',e=>e.textContent),/Delete this text.*Remove the unnecessary aside/);
 await page.focus('#review-0 [data-swt-mock-fix]');await page.keyboard.press('Enter');assert.equal(await page.$eval('#review-0 .swt-mock-feedback',e=>e.scrollWidth<=e.clientWidth+1),true);
 const swt=require('../public/swt-mock-feedback'),full=require('../public/full-mock-report');
 const item={id:'full-swt',number:1,type:'swt',section:'speaking-writing',label:'SWT',title:'Trees',status:'assessed',total:7,maximum:9,scores:native.scores,maxima:native.maxima,assessment:{label:'Assessed'},question:{text:source},reference:{answers:[],acceptedAnswers:[],turns:[],facts:[],sample:native.summary_assessment.repair},answer:[answer],recordings:[],recovered:[],feedback:{criteria:[{key:'grammar',feedback:'Use a plural verb.'}],swt:swt.project(native,{confirmed:true,answer,source})},practice:{path:'#/swt',instruction:'Practise SWT.'}};
 const html=full.review(item);await page.evaluate(html=>{const aside=document.createElement('aside');aside.id='full-swt-browser';aside.className='ipt-mock-report';aside.innerHTML=html;document.body.append(aside);},html);
 assert.equal(await page.$$eval('#full-swt-browser .swt-mock-section',els=>els.length),3);assert.equal(await page.$('#full-swt-browser textarea,#full-swt-browser input,#full-swt-browser select'),null);
 assert.equal(await page.$eval('#full-swt-browser .swt-submitted-review',root=>root.firstElementChild.querySelector('.swt-submitted-text').textContent),source);
 assert.equal(await page.$$eval('#full-swt-browser .swt-submitted-columns .swt-submitted-card',cards=>cards.length),3);
 await page.locator('#full-swt-browser [data-swt-mock-fix]').click();assert.equal(await page.$eval('#full-swt-browser [data-swt-mock-correction]',e=>e.open),true);
 assert.equal(await page.$eval('#full-swt-browser .swt-mock-feedback',e=>e.scrollWidth<=e.clientWidth+1),true);assert.equal(JSON.stringify(attempt),before);assert.deepEqual(requests,[],'Read-only feedback does not save, submit or reassess the mock');
 if(process.env.CI){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.$eval('#full-swt-browser .swt-mock-feedback',e=>e.scrollIntoView({block:'start',behavior:'instant'}));await page.screenshot({path:path.join(root,'.cache','swt-mock-'+width+'.png')});}
});

for(const adminView of [false,true])for(const width of [1363,390,320])test('Reading mock history: '+(adminView?'admin view with blocked cache':'student view')+' restores newest results and exact review links at '+width+'px',{timeout:90000},async t=>{
 const f=await authFixture(t),username='reading-history-browser',password='Synthetic-pass-123';
 const registration=await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});assert.equal(registration.body.success,true);
 const tools=require('../public/reading-mock-tools'),bank=require('../public/reading-bank.json');
 const questions=tools.prepareQuestions(bank.sets[0].questions.map(q=>({...q,uid:bank.sets[0].id+':'+q.id})),'history-fixture');
 const base={mode:'practice-reading-5',formatVersion:bank.version,questions,index:0,answers:Object.fromEntries(questions.map((q,i)=>[q.uid,i===0?[...q.answers]:[]])),assessments:{},audioStates:{},times:{},flags:[],checked:[],done:true,startedAt:Date.parse('2026-09-30T01:00:00Z'),finishedAt:Date.parse('2026-09-30T01:23:00Z'),deadline:null};
 const old={...base,id:'older-result',name:'Reading Practice Mock 5'},latest={...base,id:'latest-result',mode:'sectional-1',name:'Integrated Reading & Listening Sectional Mock 1',startedAt:Date.parse('2026-11-02T22:37:00Z'),finishedAt:Date.parse('2026-11-02T23:30:00Z')};
 const saved={session:old,history:[old,latest],drafts:[{...base,id:'unfinished',name:'Reading Practice Mock 2',done:false,deadline:null}],practiceResults:{}};
 const packed=require('../public/account-progress').packReading(saved);assert.equal(packed.history.length,2,'The saved fixture must satisfy the normal session contract');
 const synced=await f.request('/api/sync/'+username,{readingProgress:packed},registration.body.token);assert.equal(synced.body.success,true);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width,height:950});await page.emulateTimezone('UTC');const errors=[];page.on('pageerror',e=>errors.push(e.message));
 if(adminView)await page.evaluateOnNewDocument(()=>{
  const get=Storage.prototype.getItem,set=Storage.prototype.setItem;
  Storage.prototype.getItem=function(key){if(key.startsWith('ipt_reading_v1:'))throw Error('Synthetic blocked Reading cache');return get.call(this,key);};
  Storage.prototype.setItem=function(key,value){if(key.startsWith('ipt_reading_v1:')||key.startsWith('ipt_practice_backup_v1:'))throw Error('Synthetic full cache');return set.call(this,key,value);};
 });
 try {
 if(adminView){
  const minted=await f.request('/api/admin/impersonate/'+username,undefined,null,true);assert.equal(minted.body.success,true);
  await page.goto(f.base+'/index?impersonate='+encodeURIComponent(minted.body.token)+'#/reading');
 }else{
  await page.goto(f.base);await page.type('#loginUsername',username);await page.type('#loginPassword',password);await page.locator('#loginSubmitBtn').click();
 }

 await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));
 await page.evaluate(()=>switchSection('reading',{readingRequest:{history:true}}));
 await page.waitForSelector('[data-saved-mock="latest-result"]');
 // Admin entry restores the Reading route while its entrance animation is
 // running. Measure the completed layout; narrow screens use normal scrolling.
 await page.evaluate(async admin=>{
  await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  const pane=document.getElementById('readingPane');
  await Promise.all(pane.getAnimations({subtree:true}).filter(a=>Number.isFinite(a.effect.getComputedTiming().iterations)).map(a=>a.finished.catch(()=>{})));
  if(admin)pane.querySelector('[data-saved-mock="latest-result"] button').scrollIntoView({block:'nearest',behavior:'instant'});
 },adminView);
 assert.deepEqual(await page.$$eval('[data-saved-mock]',nodes=>nodes.map(n=>n.dataset.savedMock)),['latest-result','older-result']);
 assert(await page.$eval('[data-saved-mock="latest-result"]',n=>n.textContent.includes('Latest completed mock')&&n.textContent.includes('3 Nov 2026')&&n.textContent.includes('AEST')));
 if(adminView&&width<=390)assert(await page.$eval('#impersonateBanner',banner=>{
  const text=banner.querySelector('.imp-text').getBoundingClientRect(),exit=banner.querySelector('.imp-exit').getBoundingClientRect();
  return text.width>=banner.clientWidth*.6&&exit.top>=text.bottom;
 }),'The narrow admin warning keeps its message readable and places Exit on a separate row');
 const resultAction=await page.$eval('[data-saved-mock="latest-result"] button',n=>{const r=n.getBoundingClientRect();return {height:r.height,top:r.top,bottom:r.bottom,viewport:Math.min(innerHeight,document.getElementById('readingPane').getBoundingClientRect().bottom)};});
 assert(resultAction.height>=44&&resultAction.top>=0&&resultAction.bottom<=resultAction.viewport,'The result action is at least 44px and visible after the route settles: '+JSON.stringify(resultAction));
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'History overflows at '+width);
 if(process.env.CI){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','reading-history-'+(adminView?'admin-':'')+width+'.png'),fullPage:true});}
 await page.locator('[data-saved-mock="latest-result"] button').click();await page.waitForSelector('.reading-report');
 assert(await page.$eval('#readingPane',n=>n.textContent.includes('Integrated Reading & Listening Sectional Mock 1')));
 await page.locator('#readingPane [data-action="home"]').click();await page.locator('[data-saved-mock="older-result"] button').click();await page.waitForSelector('.reading-report');
 assert(await page.$eval('#readingPane',n=>n.textContent.includes('Reading Practice Mock 5')));
 if(adminView){
  assert.match(await page.$eval('body',n=>n.innerText),/Admin view.*acting as reading-history-browser/);
  await page.reload();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));
  await page.evaluate(()=>switchSection('reading',{readingRequest:{history:true}}));await page.waitForSelector('[data-saved-mock="latest-result"]');
  assert.equal(await page.$$eval('[data-saved-mock]',nodes=>nodes.length),2);
  const after=await f.request('/api/sync/'+username,undefined,registration.body.token);
  const restored=require('../public/account-progress').unpackReading(after.body.data.readingProgress);
  const records=items=>items.map(a=>[a.id,a.answers,a.assessments,a.questions]).sort((a,b)=>a[0].localeCompare(b[0]));
  assert.deepEqual(records(restored.history),records(require('../public/account-progress').unpackReading(packed).history));
 }
 assert.deepEqual(errors,[]);
 } catch(error) { t.diagnostic('Reading history screen: '+await page.$eval('body',n=>n.innerText.slice(-2000))); if(process.env.CI){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','reading-history-failed-'+width+'.png'),fullPage:true});} throw error; }
});

for(const width of [1366,390,320])test('Writing workspace: question menus preserve drafts, clocks and exact saved feedback at '+width+'px',{timeout:180000},async t=>{
 const f=await authFixture(t),username='writing-workspace-'+width,password='Synthetic-pass-123';const registration=await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
 const data=(await f.request('/api/passages')).body,passage=(Array.isArray(data)?data:data.passages)[0];
 const original={text:'An original saved summary stays distinct from the current response.',timestamp:'2026-10-31T01:00:00Z',overall_score:79,trait_scores:{content:3,form:1,grammar:2,vocabulary:2}};
 await f.request('/api/sync/'+username,{history:{[passage.id]:[original]},scores:{[passage.id]:{...original,__text:original.text,__timestamp:original.timestamp}}},registration.body.token);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage();
 await optInDesktopPractice(page);
 await page.setViewport({width,height:900});page.setDefaultTimeout(40000);const errors=[],grades=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))grades.push(r.url());});
 await page.setRequestInterception(true);
 page.on('request',request=>request.url().startsWith(f.base+'/')?request.continue():request.abort());
 try{await page.goto(f.base,{waitUntil:'domcontentloaded',timeout:45000});await page.locator('#loginUsername').fill(username);await page.locator('#loginPassword').fill(password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&passages.length>1);
 await page.evaluate(()=>switchSection('swt'));await page.waitForSelector('#swtQuestionLibrary.active [data-swt-open="1"]',{visible:true});assert.equal(await page.$eval('#swtPracticeScreen',e=>e.classList.contains('active')),false);
 const position=await page.evaluate(id=>passages.findIndex(p=>p.id===id)+1,passage.id);
 const search='#swtQuestionSearch',rows='#swtQuestionRows [data-question-key]',preview=rows+' .practice-library-passage';
 const fixtureText=passage.text+'\n\nRarequartz & cobalt are used in an opalneedle <b data-preview-fixture>test</b>.';
 await page.evaluate((id,text)=>{passages.find(p=>p.id===id).text=text;},passage.id,fixtureText);
 assert.equal(await page.$(preview),null);
 await page.locator(search).fill('OPALNEEDLE   rarequartz');
 await page.waitForSelector(preview);
 assert.deepEqual(await page.$$eval(rows,nodes=>nodes.map(node=>node.dataset.questionKey)),[String(passage.id)]);
 assert.match(await page.$eval(preview+' > p',node=>node.textContent),/Rarequartz/);
 await page.focus(preview+' summary');
 await page.keyboard.press('Enter');
 assert.equal(await page.$eval(preview+' details',node=>node.open),true);
 assert.equal(await page.$eval(preview+' .practice-library-passage-text',node=>node.textContent),fixtureText);
 assert.equal(await page.$('[data-preview-fixture]'),null);
 assert.equal(await page.$eval('#swtPracticeScreen',node=>node.classList.contains('active')),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
 await page.evaluate((id,text)=>{passages.find(p=>p.id===id).text=text;},passage.id,passage.text);
 await page.locator(search).fill('#'+position);
 assert.deepEqual(await page.$$eval(rows,nodes=>nodes.map(node=>node.dataset.questionNumber)),[String(position)]);
 await page.locator(search).fill(String(passage.id));
 await page.locator('[data-swt-feedback="'+position+'"]').click();await page.waitForSelector('#swtResultsScreen.active .practice-feedback-heading',{visible:true});
 assert.equal(await page.$eval('#swtPane > [data-studio-navigation]',e=>e.getClientRects().length),0);
 assert.deepEqual(await page.$$eval('#swtResultsScreen > [data-swt-feedback-chrome]:first-child button',buttons=>buttons.map(b=>b.textContent.trim())),['Previous','Question list','Next','Reattempt',...(width>=1024 ? ['Full screen'] : [])]);
 assert.equal(await page.$eval('#annotatedSubmission',e=>e.textContent),original.text);
 assert.equal(await page.evaluate(()=>timerInterval),null);
 await page.locator('#swtResultsScreen [data-writing-return="swt"]').click();await page.waitForSelector('#swtQuestionLibrary.active');
 assert.equal(await page.$eval('#swtQuestionSearch',e=>e.value),String(passage.id));
 await page.locator('[data-swt-open="'+position+'"]').click();await page.waitForSelector('#summaryInput',{visible:true});
 const draft='This summary is a new draft and must survive the question menu.';await page.$eval('#summaryInput',(e,v)=>{e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));},draft);await page.evaluate(()=>{timerSeconds=453;renderTimer();document.querySelector('#swtPracticeScreen [data-writing-return="swt"]').click();});await page.waitForSelector('#swtQuestionLibrary.active');assert.equal(await page.$eval('#swtQuestionSearch',e=>e.value),String(passage.id));await page.locator('[data-swt-resume="'+position+'"]').click();await page.waitForSelector('#summaryInput',{visible:true});assert.equal(await page.$eval('#summaryInput',e=>e.value),draft);assert.match(await page.$eval('#timerDisplay',e=>e.textContent),/07:3[23]/);
 const priorClock=await page.evaluate(id=>JSON.parse(sessionStorage.getItem(getPteStorageKey('swt-response-clock:'+id))),passage.id);
 assert.equal(priorClock.mode,'untimed');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
 assert.equal(await page.$eval('#summaryInput',node=>node.value),draft);
 const restoredClock=await page.evaluate(id=>JSON.parse(sessionStorage.getItem(getPteStorageKey('swt-response-clock:'+id))),passage.id);
 assert.equal(restoredClock.endsAt,priorClock.endsAt);
 assert.equal(restoredClock.mode,'untimed');
 await page.locator('[data-writing-result="swt"]').click();await page.waitForSelector('#swtResultsScreen.active');assert.equal(await page.$eval('#annotatedSubmission',e=>e.textContent),original.text);assert.equal(await page.evaluate(()=>localAccountProgress().summaries[swtPassageStorageId()].text),draft);await page.evaluate(()=>backToPractice());await page.waitForSelector('#summaryInput',{visible:true});assert.equal(await page.$eval('#summaryInput',e=>e.value),draft);
 await page.locator('#swtPracticeScreen [data-writing-reattempt="swt"]').click();await page.waitForSelector('#summaryInput',{visible:true});assert.equal(await page.$eval('#summaryInput',e=>e.value),'');assert.equal(await page.evaluate(()=>localAccountProgress().history[swtPassageStorageId()][0].overall_score),79);
 await page.locator('#swtPracticeScreen [data-writing-return="swt"]').click();await page.waitForSelector('#swtQuestionLibrary.active');
 await page.$eval(search,node=>{node.value='';node.dispatchEvent(new Event('input',{bubbles:true}));});
 const nextSwt=await page.evaluate(position=>passages[position].id,position);
 await page.locator('[data-swt-feedback="'+position+'"]').click();await page.waitForSelector('#swtResultsScreen.active');
 await page.locator('#swtResultsScreen [data-writing-move="1"]').click();await page.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
 assert.equal(await page.evaluate(()=>swtPassageStorageId()),nextSwt);
 assert.equal(await page.$eval('#summaryInput',e=>e.value),'');
 await page.evaluate(()=>{switchSection('practice');startNewPractice();});await page.waitForSelector('#practiceQuestionPicker');await page.locator('[data-essay-open]').click();await page.waitForSelector('#practiceEssayInput',{visible:true});
 assert.equal(await page.$eval('.portal-layout-header',e=>getComputedStyle(e).display),'block');
 const essay='A current essay response should survive returning to its own question list.';await page.type('#practiceEssayInput',essay);await page.locator('[data-writing-return="essay"]').click();await page.waitForSelector('#practiceQuestionPicker',{visible:true});await page.locator('[data-essay-resume]').click();await page.waitForSelector('#practiceEssayInput',{visible:true});assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),essay);
 await page.evaluate(()=>{const id=practiceState.selectedQuestionId;savePracticeHistory([{id:'saved-example-essay',date:100,questionId:id,questionTitle:practiceState.questionTitle,questionText:practiceState.questionText,essayText:'A separate older essay answer.',scores:{total:18}}]);PracticeWritingWorkspace.refreshEssay();});await page.waitForSelector('[data-writing-result="essay"]');await page.locator('[data-writing-result="essay"]').click();await page.waitForFunction(()=>practiceState.view==='results'&&practiceState.currentAttempt.id==='saved-example-essay');assert.equal(await page.evaluate(()=>practiceState.currentAttempt.essayText),'A separate older essay answer.');
 assert.equal(await page.$eval('.portal-layout-header',e=>getComputedStyle(e).display),'block');
 const nextEssay=await page.evaluate(()=>practiceState.questionQueue[1]);
 await page.evaluate(id=>savePracticeHistory([...getPracticeHistory(),{id:'saved-next-essay',date:120,questionId:id,questionText:essays.find(e=>e.id===id).question,essayText:'A prior answer on this next question.',scores:{total:17}}]),nextEssay);
 await page.locator('#practiceContent [data-writing-move="1"]').click();
 await page.waitForSelector('#practiceEssayInput',{visible:true});
 assert.equal(await page.evaluate(()=>practiceState.selectedQuestionId),nextEssay);
 assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),'');
 assert.equal(await page.evaluate(()=>getPracticeHistory().find(a=>a.id==='saved-next-essay').scores.total),17);
 await page.locator('[data-writing-return="essay"]').click();await page.locator('[data-essay-resume]').click();await page.waitForSelector('#practiceEssayInput',{visible:true});assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),essay);
 await page.locator('[data-writing-reattempt="essay"]').click();await page.waitForSelector('#practiceEssayInput',{visible:true});assert.equal(await page.$eval('#practiceEssayInput',e=>e.value),'');assert.equal(await page.evaluate(()=>getPracticeHistory().find(a=>a.id==='saved-example-essay').scores.total),18);
 const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-writing-'+width+'.png')});assert.deepEqual(grades,[]);assert.deepEqual(errors,[]);
 }catch(error){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-writing-error-'+width+'.png')});console.error(await page.evaluate(()=>({section:document.body.dataset.section,screens:[...document.querySelectorAll('.swt-sub-screen.active')].map(n=>n.id),essayView:practiceState.view,essayStep:practiceState.writeStep})));throw error;}
});

for(const width of [1366,390,320])test('Reading workspace: all five task menus preserve attempts, reattempts and exact saved results at '+width+'px',{timeout:90000},async t=>{
 const f=await authFixture(t),username='reading-workspace-'+width,password='Synthetic-pass-123';await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage();await page.setViewport({width,height:900});page.setDefaultTimeout(15000);const errors=[],grades=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>{if(r.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(new URL(r.url()).pathname))grades.push(r.url());});
 await page.goto(f.base,{waitUntil:'domcontentloaded'});await page.locator('#loginUsername').fill(username);await page.locator('#loginPassword').fill(password);await page.locator('#loginSubmitBtn').click();await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden')&&passages.length>1&&essays.length>1);
 const snapshot=()=>page.evaluate(()=>AccountProgress.unpackReading(JSON.parse(localStorage.getItem(ReadingPractice.storageKey(currentUserId)))));
 for(const type of ['dropdown','mcma','reorder','wordbank','mcsa']){
  await page.evaluate(type=>switchSection('reading-'+type),type);await page.waitForSelector('#readingPane [data-practice-uid]',{visible:true});const uid=await page.$eval('#readingPane [data-practice-uid]',e=>e.dataset.practiceUid);await page.locator('#readingPane [data-practice-uid]').click();await page.waitForSelector('#readingPane .reading-practice-dock');const first=(await snapshot()).session.id;
  assert.equal(await page.$eval('.portal-layout-header',e=>getComputedStyle(e).display),'block',type);
  assert.equal(await page.$eval('#readingPane .reading-nav',e=>e.hidden),true);
  await page.waitForSelector('#readingPane .reading-question h2',{visible:true});
  await page.evaluate(async()=>{await document.fonts.ready;await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));});
  // Narrow layouts deliberately scroll the toolbar with the page to avoid covering inputs.
  if(width<=760){
   assert.equal(await page.$eval('#readingPane .reading-practice-dock',dock=>{
    const heading=document.querySelector('#readingPane .reading-question h2').getBoundingClientRect();
    const clear=getComputedStyle(dock).position==='static'&&dock.getBoundingClientRect().bottom<=heading.top+1;
    dock.scrollIntoView({block:'nearest',behavior:'instant'});
    return clear;
   }),true,'The mobile action bar must not cover the question heading');
  }
  assert.equal(await page.$eval('#readingPane .reading-practice-dock',e=>{
   const r=e.getBoundingClientRect(),p=document.getElementById('readingPane').getBoundingClientRect();
   return r.top>=p.top-1&&r.bottom<=p.bottom+1;
  }),true,'The complete action bar is reachable inside the pane');
  assert.equal((await snapshot()).session.deadline,null);
  await page.waitForSelector('#readingPane [data-action="submit"]',{visible:true});
  await page.locator('#readingPane .reading-practice-dock [data-action="home"]').click();await page.waitForSelector('#readingPane [data-practice-uid]',{visible:true});await page.locator('#readingPane [data-reading-resume="'+first+'"]').click();await page.waitForSelector('#readingPane .reading-practice-dock');assert.equal((await snapshot()).session.id,first);
  await page.locator('#readingPane .reading-practice-dock [data-action="retry-question"]').click();await page.waitForFunction(id=>JSON.parse(localStorage.getItem(ReadingPractice.storageKey(currentUserId))).session.id!==id,{},first);const fresh=(await snapshot()).session.id;assert((await snapshot()).drafts.some(a=>a.id===first));await page.locator('[data-saved-practice-attempt="'+first+'"]').click();await page.waitForFunction(id=>JSON.parse(localStorage.getItem(ReadingPractice.storageKey(currentUserId))).session.id===id,{},first);assert((await snapshot()).drafts.some(a=>a.id===fresh));
  if(type==='dropdown'){
   const q=(await snapshot()).session.questions[0];for(const [i,value] of q.answers.entries())await page.select('#readingPane [data-answer="'+i+'"]',value);await page.locator('#readingPane [data-action="submit"]').click();await page.waitForSelector('#readingPane [data-review-session]');const completed=(await snapshot()).history.find(a=>a.id===first);assert.equal(completed.earned,completed.possible);
   assert.equal(await page.$eval('.portal-layout-header',e=>getComputedStyle(e).display),'block');
   await page.locator('#readingPane .reading-practice-dock [data-action="retry-question"]').click();
   await page.waitForSelector('#readingPane [data-action="submit"]',{visible:true});
   const draft=(await snapshot()).session.id;assert.notEqual(draft,first);
   assert.equal((await snapshot()).history.find(a=>a.id===first).earned,completed.earned);
   await page.locator('[data-saved-practice-attempt="'+first+'"]').click();
   await page.waitForSelector('#readingPane [data-review-session="'+first+'"]');
   assert.equal((await snapshot()).session.id,draft);
   await page.locator('#readingPane .reading-practice-dock [data-action="home"]').click();
   await page.locator('#readingPane [data-reading-review="'+first+'"]').click();
   await page.waitForSelector('#readingPane [data-review-session="'+first+'"]');
   assert.equal((await snapshot()).session.id,draft);
   assert.equal(await page.$('#readingPane [data-timer]'),null);
   const readingFeedbackSections='#readingPane [data-review-session] > :is(.practice-feedback-question,.practice-feedback-scores,.reading-review-question,.practice-attempt-history)';
   assert.deepEqual(await page.$$eval(readingFeedbackSections,nodes=>nodes.map(node=>node.querySelector('h2,h3').textContent.trim())),['Original question','Scores','Feedback','Other submissions 0']);
   assert.equal(await page.$('#readingPane .practice-feedback-date'),null);
   const wordFeedback='#readingPane [data-review-blank="0"]';
   await page.focus(wordFeedback);await page.keyboard.press('Enter');
   await page.waitForSelector('#readingPane [data-review-blank-feedback]:not([hidden])',{visible:true});
   await page.keyboard.press('Escape');
   await page.waitForSelector('#readingPane [data-review-blank-feedback][hidden]');
   await page.locator('#readingPane .reading-practice-dock [data-move="1"]').click();
   await page.waitForSelector('#readingPane [data-answer="0"]',{visible:true});
   const next=(await snapshot()).session;
   assert.notEqual(next.practiceUid,uid);
   assert.deepEqual(next.answers,{});
   assert((await snapshot()).drafts.some(a=>a.id===draft));
   await page.locator('#readingPane .reading-practice-dock [data-move="-1"]').click();
   await page.waitForFunction(id=>JSON.parse(localStorage.getItem(ReadingPractice.storageKey(currentUserId))).session.id===id,{},draft);
   assert.equal(await page.$('#readingPane [data-review-session]'),null);
   assert.equal((await snapshot()).session.id,draft);
  }
 }
 const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-reading-'+width+'.png')});assert.deepEqual(grades,[]);assert.deepEqual(errors,[]);
});

for(const width of [1366,390])for(const type of ['sst','wfd','lmcma','lfi','hcs','lmcsa','smw','hiw'])
test('Listening workspace: timed '+type+' supports drafts, history and fresh Next at '+width+'px',{timeout:60000},async t=>{
  const f=await fixture(t,width,false,type,true,{responseClock:true}),{page}=f;
  assert.equal(await page.$('[data-listening-mode]'),null);
  await page.locator('#listeningTimed').click();await page.type('#studio-search','8');await page.locator('[data-listening-open="'+type+'-8"]').click();await page.waitForFunction(()=>/starts in [1-5]/.test(document.getElementById('audio-status')?.textContent||''));
  const activeCount=()=>[...f.attempts.values()].filter(a=>a.status!=='submitted').length;const id=[...f.attempts.keys()].find(id=>!id.startsWith('saved-feedback-'));assert.equal(await page.$eval('[data-practice-move="1"]',n=>n.disabled),false);assert.equal(await page.$('.studio-question-library'),null);
  await page.locator('.listening-practice-dock [data-tab="'+type+'"]').click();await page.waitForSelector('#studio-search');assert.equal(await page.$eval('#studio-search',n=>n.value),'8');await page.locator('[data-listening-attempt="'+id+'"]').click();assert.equal(activeCount(),1);
  await page.waitForFunction(()=>document.getElementById('audio-status')?.textContent==='Playing…');await page.locator('#audio-skip').click();await page.waitForFunction(()=>!document.getElementById('answer').disabled);
  await page.$eval('#answer',n=>{n.value='A retained response';n.dispatchEvent(new Event('input',{bubbles:true}));});await page.locator('[data-practice-move="1"]').click();await page.waitForFunction(()=>document.querySelector('.exam-strip')?.textContent.includes('Question 2 of 3'));await page.locator('[data-practice-move="-1"]').click();await page.waitForFunction(()=>document.getElementById('answer')?.value==='A retained response');assert.equal(activeCount(),2);
  await page.locator('.listening-practice-dock [data-reattempt]').click();await page.waitForFunction(()=>document.getElementById('answer')?.value==='');assert.equal(activeCount(),3);assert.equal(f.attempts.get(id).answers[0],'A retained response');await page.locator('[data-listening-attempt="'+id+'"]').click();await page.waitForFunction(()=>document.getElementById('answer')?.value==='A retained response');assert.equal(activeCount(),3);
  await page.locator('.listening-practice-dock [data-tab="'+type+'"]').click();await page.waitForSelector('#studio-search');await page.locator('[data-listening-open="'+type+'-8"]').click();await page.waitForFunction(()=>document.getElementById('answer')?.value==='');assert.equal(activeCount(),4);assert.equal(f.attempts.get(id).answers[0],'A retained response');await page.locator('[data-listening-attempt="'+id+'"]').click();await page.waitForFunction(()=>document.getElementById('answer')?.value==='A retained response');
  if(type==='sst'){const fs=require('node:fs/promises');await fs.mkdir(path.join(root,'.cache'),{recursive:true});await page.screenshot({path:path.join(root,'.cache','practice-listening-'+width+'.png')});}
  await page.locator('.listening-practice-dock [data-tab="'+type+'"]').click();
  await page.waitForSelector('#studio-search');
  await page.locator('[data-listening-feedback="saved-feedback-'+type+'"]').click();await page.waitForSelector('.practice-feedback-heading');
  assert.deepEqual(await page.$$eval('.results > :is(.practice-feedback-question,.practice-feedback-scores,.review-card)',nodes=>nodes.map(n=>n.querySelector('h3').textContent)),['Original question','Scores','Feedback']);
  assert.equal(await page.$('.results .practice-feedback-date, .results audio[autoplay]'),null);
  if(desktopPractice) await page.waitForSelector(".practice-feedback-question [data-practice-wave] summary",{visible:true});
  assert.match(await page.$eval('.results',n=>n.textContent),/Exact older saved response|No answer submitted/);
  const reviewHeading=await page.$eval('.practice-feedback-heading',n=>n.textContent);
  assert.match(reviewHeading,/#8/);if(type==='wfd')assert.doesNotMatch(reviewHeading,/Saved feedback question/);else assert.match(reviewHeading,/Saved feedback question/);
  assert.equal(await page.$('#answer, #audio-start, #timer'),null);assert.equal(f.attempts.get('saved-feedback-'+type).results[0].total,f.attempts.get('saved-feedback-'+type).results[0].maximum);assert.equal(activeCount(),4);
  const adjacent=[...f.attempts.values()].find(a=>a.testId!==type+'-8'&&a.status!=='submitted');
  await page.locator('[data-practice-move="1"]').click();
  await page.waitForFunction(()=>document.querySelector('.exam-strip')?.textContent.includes('Question 2 of 3'));
  await page.waitForSelector('[data-listening-attempt="'+adjacent.id+'"]');
  assert.equal(await page.$('.practice-feedback-heading, .listening-empty-feedback'),null);
  assert.equal(activeCount(),5);
  await page.locator('[data-practice-move="-1"]').click();
  await page.waitForFunction(()=>document.querySelector('.exam-strip')?.textContent.includes('Question 1 of 3'));
  assert.equal(activeCount(),5);
  await f.browser.close();
});

test('SWT Origin of Species Next stays inside the Completed queue', {timeout:60000}, async t=>{
 const f=await authFixture(t),username='swt-completed-queue',password='Synthetic-pass-123';
 const registration=await f.request('/api/test/seed-account',{username,password,email:username+'@example.test'});
 assert.equal(registration.body.success,true);
 const origin=require('../content/user-swt-predictions-part1').find(question=>question.id===910498);
 const passages=[origin,
  {id:991001,title:'Skipped fixture',category:'General',text:'An unattempted fixture question.'},
  {id:991002,title:'Completed fixture',category:'General',text:'A second completed fixture question.'}];
 const ids=[origin.id,passages[2].id];
 const records=ids.map((id,index)=>({text:'Synthetic submitted summary '+id+'.',timestamp:100+index,overall_score:79,trait_scores:{content:3,form:1,grammar:2,vocabulary:2}}));
 const token=registration.body.token;
 assert.equal((await f.request('/api/sync/'+username,{
  history:Object.fromEntries(ids.map((id,index)=>[id,[records[index]]])),
  scores:Object.fromEntries(ids.map((id,index)=>[id,{...records[index],__text:records[index].text,__timestamp:records[index].timestamp}]))
 },token)).body.success,true);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await page.setViewport({width:390,height:900});
 await page.setRequestInterception(true);
 page.on('request',request=>{
  const url=new URL(request.url());
  if(url.origin!==f.base)return request.abort();
  if(url.pathname==='/api/passages')return request.respond({status:200,contentType:'application/json',body:JSON.stringify({passages})});
  if(url.pathname==='/api/practice-library/swt/flags')return request.respond({status:200,contentType:'application/json',body:JSON.stringify({username,questions:{}})});
  return request.continue();
 });
 const grades=[];
 page.on('request',request=>{if(request.method()==='POST'&&/\/(?:score|grade)(?:\/|$)/.test(new URL(request.url()).pathname))grades.push(request.url());});
 await page.goto(f.base,{waitUntil:'domcontentloaded'});
 await page.locator('#loginUsername').fill(username);
 await page.locator('#loginPassword').fill(password);
 await page.locator('#loginSubmitBtn').click();
 await page.waitForFunction(id=>localAccountProgress().history[id]?.length&&document.getElementById('loadingVeil')?.classList.contains('hidden'),{},ids[0]);
 await page.evaluate(()=>switchSection('swt'));
 await page.waitForSelector('#swtQuestionLibrary.active');
 await page.select('#swtQuestionFilter','done');
 await page.waitForSelector('#swtQuestionLibrary [data-library-sort]:enabled');
 await page.select('#swtQuestionLibrary [data-library-sort]','reported');
 assert.deepEqual(await page.$$eval('#swtQuestionRows [data-question-key]',nodes=>nodes.map(node=>node.dataset.questionKey)),ids.map(String));
 await page.locator('#swtQuestionRows [data-question-key="'+ids[0]+'"] [data-swt-feedback]').click();
 await page.waitForSelector('#swtResultsScreen.active');
 await page.locator('#swtResultsScreen [data-writing-move="1"]').click();
 await page.waitForSelector('#swtPracticeScreen.active #summaryInput',{visible:true});
 assert.equal(await page.evaluate(()=>swtPassageStorageId()),ids[1]);
 assert.equal(await page.$eval('#summaryInput',node=>node.value),'');
 assert.equal(await page.evaluate(()=>localAccountProgress().history[swtPassageStorageId()][0].text),records[1].text);
 assert.equal(await page.$eval('#swtQuestionNavigation .practice-bank-number',node=>node.textContent),'#3');
 await page.evaluate(()=>history.back());
 await page.waitForFunction(text=>document.querySelector('#swtResultsScreen.active #annotatedSubmission')?.textContent===text,{},records[0].text);
 await page.evaluate(()=>history.back());
 await page.waitForSelector('#swtQuestionLibrary.active');
 await page.reload({waitUntil:'domcontentloaded'});
 await page.waitForSelector('#swtQuestionLibrary.active [data-library-sort]:enabled');
 assert.equal(await page.$eval('#swtQuestionFilter',node=>node.value),'done');
 assert.equal(await page.$eval('#swtQuestionLibrary [data-library-sort]',node=>node.value),'reported');
 await page.evaluate(()=>history.forward());
 await page.waitForFunction(text=>document.querySelector('#swtResultsScreen.active #annotatedSubmission')?.textContent===text,{},records[0].text);
 assert.deepEqual(grades,[]);
});

test('Untimed Dictation lets a student skip before Start and keeps submission visible in a short mobile viewport',async t=>{
 const {page,attempts}=await fixture(t,320,false,'wfd',false,{responseClock:true});
 await page.locator('[data-listening-open="wfd-1"]').click();
 await page.waitForFunction(()=>document.getElementById('audio-start')?.textContent==='Start question');
 await page.focus('#audio-skip');
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>document.getElementById('audio-skip')?.getAttribute('aria-pressed')==='true');
 assert.equal([...attempts.values()][0].deadline,null);
 await page.locator('#audio-start').click();
 await page.waitForFunction(()=>document.getElementById('answer')?.disabled===false);
 assert.ok([...attempts.values()][0].deadline);
 await page.setViewport({width:320,height:450});
 await page.focus('#answer');
 await page.type('#answer','Synthetic dictation response.');
 const visible=await page.$eval('#next',node=>{const rect=node.getBoundingClientRect();return rect.top>=0&&rect.bottom<=innerHeight+1;});
 assert.equal(visible,true);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);
});

test('Dictation bank #87 keeps the same number in a filtered list and saved feedback',async t=>{
 const questions=require('../writing-lab').individualQuestions.filter(q=>q.type==='wfd');
 const question=questions[86];
 assert.equal(question.id,'wfd-practice-48');
 const {page,attempts}=await fixture(t,390,false,'wfd',true,{questions,seedIndex:86});
 await page.locator('#studio-search').fill('#999999');
 await page.waitForSelector('#studio-question-list .practice-library-empty');
 assert.equal(await page.$('#studio-question-list [data-question-key]'),null);
 await page.locator('#studio-search').fill('#87');
 const row='[data-question-key="'+question.id+'"]';
 await page.waitForSelector(row);
 assert.match(await page.$eval(row,node=>node.innerText),/#87\b/);
 await page.locator(row+' [data-listening-feedback]').click();
 await page.waitForSelector('.practice-feedback-heading');
 assert.match(await page.$eval('.practice-feedback-heading',node=>node.innerText),/#87\b/);
 assert.equal(await page.$eval('.practice-bank-number',node=>node.textContent),'#87');
 const toolbar='.listening-practice-dock';
 assert.deepEqual(await page.$$eval(toolbar+' button',buttons=>buttons.slice(0,3).map(button=>button.textContent)),['Previous','Question list','Next']);
 assert.deepEqual(await page.$$eval(toolbar+' [data-practice-move]',buttons=>buttons.map(button=>button.disabled)),[true,true]);
 await page.locator(toolbar+' [data-tab="wfd"]').click();
 assert.equal(await page.$eval('#studio-search',node=>node.value),'#87');
 assert.equal(await page.evaluate(()=>document.activeElement.dataset.listeningFeedback),'saved-feedback-wfd');
 assert.equal(attempts.size,1);
});

test('SST Smile of Mother counts submissions in the list and shows only other submissions in feedback',async t=>{
 const questions=require('../writing-lab').individualQuestions.filter(q=>q.type==='sst');
 const id='pred26-user-sst-01';
 const seedIndex=questions.findIndex(q=>q.id===id);
 assert.notEqual(seedIndex,-1);
 const {page,attempts}=await fixture(t,390,false,'sst',true,{questions,seedIndex,seedAttempts(records){
  const older=records.get('saved-feedback-sst');
  records.set('newer-sst',{...older,id:'newer-sst',startedAt:3,finishedAt:4});
  records.set('draft-sst',{...older,id:'draft-sst',startedAt:5,status:'active'});
 }});
 await page.type('#studio-search','Smile of Mother');
 const row='[data-question-key="'+id+'"]';
 await page.waitForSelector(row);
 assert.match(await page.$eval(row,node=>node.innerText),/2 submitted · 1 draft/);
 assert.equal(await page.$eval(row+' [data-listening-attempt]',node=>node.dataset.listeningAttempt),'draft-sst');
 await page.locator(row+' [data-listening-feedback="newer-sst"]').click();
 await page.waitForSelector('.practice-feedback-heading');
 await page.waitForSelector('[data-listening-feedback="saved-feedback-sst"]');
 assert.equal(await page.$('[data-listening-attempt="draft-sst"]'),null);
 assert.equal(attempts.size,3);
});

test('Listening feedback Next starts a fresh attempt even for an already submitted question',async t=>{
 const f=await fixture(t,390,false,'sst',true,{responseClock:true,seedAttempts(records){
  const saved=records.get('saved-feedback-sst');
  records.set('old-18',{...saved,id:'old-18',testId:'sst-18',questions:[{...saved.questions[0],id:'sst-18'}]});
 }}),{page}=f;
 await page.type('#studio-search','8');
 await page.locator('[data-listening-feedback="saved-feedback-sst"]').click();
 await page.waitForSelector('.practice-feedback-heading');
 await page.locator('[data-practice-move="1"]').click();
 await page.waitForFunction(()=>document.getElementById('audio-start')?.textContent==='Start question');
 const next=[...f.attempts.values()].find(a=>a.status!=='submitted');
 assert.equal(next.testId,'sst-18');
 assert.equal(next.deadline,null);
 assert.equal(f.attempts.size,3);
 assert.equal(f.attempts.get('old-18').answers[0],'Exact older saved response');
 await page.waitForSelector('[data-listening-feedback="old-18"]');
});

for(const width of [1366,390])test('HIW practice uses the viewport and preserves words selected during playback at '+width+'px',{timeout:30000},async t=>{
 const f=await fixture(t,width,false,'hiw',false,{responseClock:true,longAudio:true}),{page}=f;
 await page.locator('[data-listening-open="hiw-1"]').click();
 await page.waitForSelector('.listening-hiw-exam [data-listening-word="1"]');
 const layout=await page.$eval('.listening-hiw-exam .listening-transcript',node=>({width:node.getBoundingClientRect().width,view:innerWidth,overflow:document.documentElement.scrollWidth>innerWidth+1}));
 assert(layout.width>layout.view*0.7,JSON.stringify(layout));assert.equal(layout.overflow,false);
 assert.equal(await page.$eval('[data-listening-word="1"]',node=>node.disabled),true);
 await page.locator('#audio-start').click();
 await page.waitForFunction(()=>document.getElementById('audio-status')?.textContent==='Playing…');
 await page.locator('[data-listening-word="1"]').click();
 await page.locator('[data-listening-word="4"]').click();
 assert.equal(await page.$eval('#answer',node=>node.value),'[1,4]');
 assert.equal(await page.$eval('#next',node=>node.disabled),true);
 const saved=[...f.attempts.values()][0];assert.equal(saved.status,'ready');assert.equal(saved.deadline,null);
 await page.locator('.listening-practice-dock [data-tab="hiw"]').click();
 await page.waitForSelector('[data-listening-attempt="'+saved.id+'"]');assert.equal(saved.answers[0],'[1,4]');
 await page.reload();await page.waitForSelector('#studio-search');
 await page.evaluate(()=>WritingLab.open({tab:'hiw',library:true}));
 await page.locator('[data-listening-attempt="'+saved.id+'"]').click();
 await page.waitForFunction(()=>document.querySelector('[data-listening-word="4"]')?.getAttribute('aria-pressed')==='true');
 assert.equal(await page.$eval('#answer',node=>node.value),'[1,4]');assert.equal(await page.$eval('#next',node=>node.disabled),true);
 await page.locator('#audio-start').click();await page.locator('#audio-skip').click();
 await page.waitForFunction(()=>!document.getElementById('next')?.disabled);
 assert.equal(await page.$eval('#answer',node=>node.value),'[1,4]');assert.equal(saved.status,'active');assert(saved.deadline>Date.now());
});

test('Desktop Writing direct entry, history and draft recovery retain the selected queue and clock',{timeout:70000},async t=>{
 const fixture=await authFixture(t),username='writing-route-fixture',password='Synthetic-pass-123';
 const registration=await fixture.request('/api/test/seed-account',{username,password,email:'writing-route@example.test'});
 assert.equal(registration.body.success,true);
 const passages=[991101,991102,991103].map((id,index)=>({
  id,title:index<2?'Queue fixture '+index:'Outside fixture',category:'Practice',text:'This synthetic passage is for a navigation test.'
 }));
 const filtered=passages.slice(0,2).map(question=>question.id);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 await optInDesktopPractice(page);

 await page.setViewport({width:1365,height:900});
 await page.setRequestInterception(true);
 const grades=[];
 page.on('request',request=>{
  const url=new URL(request.url());
  if(url.origin!==fixture.base)return request.abort();
  if(url.pathname==='/api/passages')return request.respond({status:200,contentType:'application/json',body:JSON.stringify({passages})});
  if(request.method()==='POST'&&/\/(?:grade|score)(?:\/|$)/.test(url.pathname))grades.push(url.pathname);
  return request.continue();
 });
 const ready=()=>page.waitForFunction(()=>document.getElementById('loadingVeil')?.classList.contains('hidden')&&document.getElementById('appShell')?.style.display==='grid');
 const click=selector=>page.locator(selector).click();
 const queue=()=>page.evaluate(()=>history.state?.practice?.context?.queue);
 const swtEditor=()=>page.waitForSelector('#swtPracticeScreen.active #summaryInput');
 await page.goto(fixture.base,{waitUntil:'domcontentloaded'});
 await page.locator('#loginUsername').fill(username);
 await page.locator('#loginPassword').fill(password);
 await click('#loginSubmitBtn');
 await ready();
 await page.evaluate(()=>switchSection('swt'));
 await page.locator('#swtQuestionSearch').fill('Queue fixture');
 await click('#swtQuestionRows [data-swt-open="1"]');
 await swtEditor();
 assert.doesNotMatch(page.url(),/view=ready/);
 assert.deepEqual(await queue(),filtered);
 assert.equal(await page.evaluate(()=>timerInterval!==null),true);
 await page.evaluate(()=>history.back());
 await page.waitForSelector('#swtQuestionLibrary.active');
 assert.equal(await page.$eval('#swtQuestionSearch',node=>node.value),'Queue fixture');
 assert.equal(await page.evaluate(()=>document.activeElement?.dataset.swtOpen),'1');
 await page.evaluate(()=>history.forward());
 await swtEditor();
 await page.locator('#summaryInput').fill('This synthetic draft will be retained across reload and a delayed save.');
 await page.reload({waitUntil:'domcontentloaded'});
 await ready();await swtEditor();
 assert.equal(await page.$eval('#summaryInput',node=>node.value),'This synthetic draft will be retained across reload and a delayed save.');
 assert.match(await page.$eval('#swtQuestionNavigation',node=>node.textContent),/Question 1 of 2/);
 assert.deepEqual(await queue(),filtered);
 await page.evaluate(()=>{
  const durable=practiceStorage.isDurable,flush=practiceStorage.flush;
  const summaryKey=getPteStorageKey('summaries');
  practiceStorage.isDurable=key=>key===summaryKey?false:durable(key);
  practiceStorage.flush=keys=>keys.length===3&&keys[0]===summaryKey
   ?new Promise(resolve=>{window.resolveWritingFixtureSave=resolve;})
   :flush(keys);
  const next=document.getElementById('navNext');next.click();next.click();
 });
 await page.waitForFunction(()=>typeof window.resolveWritingFixtureSave==='function');
 await page.evaluate(()=>window.resolveWritingFixtureSave(false));
 await page.waitForFunction(id=>swtPassageStorageId()===id&&timerInterval!==null,{},filtered[0]);
 await page.evaluate(()=>{
  window.resolveWritingFixtureSave=null;
  const next=document.getElementById('navNext');next.click();next.click();
 });
 await page.waitForFunction(()=>typeof window.resolveWritingFixtureSave==='function');
 await page.evaluate(()=>window.resolveWritingFixtureSave(true));
 await page.waitForFunction(id=>swtPassageStorageId()===id&&timerInterval!==null,{},filtered[1]);
 assert.match(await page.$eval('#swtQuestionNavigation',node=>node.textContent),/Question 2 of 2/);

 await page.evaluate(()=>switchSection('practice'));
 await page.locator('#practiceQuestionSearch').fill('#1');
 const essay=await page.$eval('#practiceQuestionPicker [data-essay-open]',node=>node.dataset.essayOpen);
 await click('#practiceQuestionPicker [data-essay-open="'+essay+'"]');
 await page.waitForSelector('#practiceEssayInput',{visible:true});
 assert.doesNotMatch(page.url(),/view=ready/);
 assert.deepEqual(await queue(),[essay]);
 assert.equal(await page.evaluate(()=>!!practiceState.timerStartedAt),true);
 await page.evaluate(()=>history.back());
 await page.waitForSelector('#practiceQuestionSearch');
 assert.equal(await page.$eval('#practiceQuestionSearch',node=>node.value),'#1');
 assert.equal(await page.evaluate(()=>document.activeElement?.dataset.essayOpen),essay);
 await page.evaluate(()=>history.forward());
 await page.waitForSelector('#practiceEssayInput',{visible:true});
 assert.equal(await page.$('#essay-guide[open]'),null);
 await page.locator('#practiceEssayInput').fill('A short synthetic essay draft for the restored queue.');
 await click('#practiceContent [data-writing-return="essay"]');
 await click('#practiceQuestionPicker [data-essay-resume="'+essay+'"]');
 await page.waitForSelector('#practiceEssayInput');
 assert.deepEqual(await queue(),[essay]);
 await page.reload({waitUntil:'domcontentloaded'});
 await ready();await page.waitForSelector('#practiceEssayInput');
 assert.equal(await page.$eval('#practiceEssayInput',node=>node.value),'A short synthetic essay draft for the restored queue.');
 assert.match(await page.$eval('#essayQuestionNav',node=>node.textContent),/Question 1 of 1/);
 assert.deepEqual(await queue(),[essay]);
 assert.deepEqual(grades,[]);
});
