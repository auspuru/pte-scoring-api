'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),puppeteer=require('puppeteer'),{fixture}=require('./helpers/auth-server');
async function startFirstSwtQuestion(page){
 await page.evaluate(()=>switchSection('swt'));
 await page.locator('[data-swt-open="1"]').click();
 await page.locator('[data-writing-start="swt"]').click();
 await page.waitForSelector('#summaryInput',{visible:true});
}
async function isolateBrowserRequests(page,base){
 await page.setRequestInterception(true);
 page.on('request',request=>new URL(request.url()).origin===base?request.continue():request.abort());
}
test('Staff username and password sign-in survives reload and signs out on desktop and mobile',{timeout:60000},async t=>{
 require('node:fs').mkdirSync(require('node:path').join(__dirname,'../.cache'),{recursive:true});
 const f=await fixture(t,{staffUsers:'staff-browser'}),password='Staff-browser-pass-123';
 await f.request('/api/auth/register',{username:'staff-browser',password,email:'staff-browser@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const [name,width] of [['desktop',1363],['mobile',390]]){
  const page=await browser.newPage();await page.setViewport({width,height:900});await page.goto(f.base+'/admin');
  await page.waitForSelector('#staffUsername',{visible:true});await page.type('#staffUsername','staff-browser');await page.type('#staffPassword',password);
  assert.equal(await page.$eval('#staffSignIn',button=>{const rect=button.getBoundingClientRect();return rect.height>=44&&rect.width>=button.form.clientWidth*.9;}),true);
  await page.screenshot({path:require('node:path').join(__dirname,'../.cache/admin-staff-login-'+name+'.png'),fullPage:true});
  await page.click('#staffSignIn');await page.waitForFunction(()=>getComputedStyle(document.getElementById('dashboard')).display!=='none');
  assert.equal(await page.$eval('#staffPassword',e=>e.value),'');
  assert.equal(await page.evaluate(()=>sessionStorage.getItem('adminKey')),null);
  await page.reload();await page.waitForFunction(()=>getComputedStyle(document.getElementById('dashboard')).display!=='none');
  await page.evaluate(()=>adminLogout());await page.waitForSelector('#staffUsername',{visible:true});
  assert.equal((await page.goto(f.base+'/api/admin/users')).status(),403);await page.close();
 }
});
test('Duplicate-email sign-up remains recoverable through the real Forgot password screens',{timeout:60000},async t=>{
 const f=await fixture(t),username='email-browser',password='Original-pass-123';
 const original=(await f.request('/api/auth/register',{username,password,email:'email-browser@example.test'})).body;
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width:390,height:900});await page.goto(f.base);await page.waitForSelector('#loginUsername',{visible:true});
 await page.evaluate(()=>toggleSignupMode(true));await page.type('#regUsername','duplicate-email-browser');await page.type('#regEmail','EMAIL-BROWSER@example.test');await page.type('#regPassword',password);await page.click('#regSubmitBtn');
 await page.waitForSelector('#registerError.show');assert.match(await page.$eval('#registerError',e=>e.textContent),/already uses this email.*Forgot password/);assert.equal(await page.$eval('#regSubmitBtn',e=>e.disabled),false);
 await page.evaluate(()=>toggleForgotPasswordMode(true));await page.type('#forgotUsername',username);await page.click('#forgotStep1Btn');
 await page.waitForFunction(()=>document.getElementById('forgotPasswordNotice')?.textContent.includes('check your email'));
 const link=(await f.mail()).text.match(/https?:\/\/\S+/)[0];await page.goto(link);await page.waitForSelector('#emailResetPassword',{visible:true});
 await page.type('#emailResetPassword','Recovered-pass-456');await page.type('#emailResetConfirm','Recovered-pass-456');await page.click('#emailResetSubmit');
 await page.waitForFunction(()=>document.getElementById('loginError')?.textContent.includes('Password updated'));
 assert.equal((await f.request('/api/auth/login',{username,password})).body.success,false);
 assert.equal((await f.request('/api/auth/login',{username,password:'Recovered-pass-456'})).body.success,true);
 assert.equal((await f.request('/api/sync/'+username,undefined,original.token)).status,401);
});
test('Password changes renew browser authentication, revoke older sessions and retain saved drafts',{timeout:60000},async t=>{
 const f=await fixture(t),username='password-browser',password='Original-pass-123';
 const registered=(await f.request('/api/auth/register',{username,password,email:'password-browser@example.test'})).body;
 await f.request('/api/sync/'+username,{essayDraft:{essayText:'A retained synthetic draft',updatedAt:Date.now()}},registered.token);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width:390,height:900});
 await page.goto(f.base);await page.waitForSelector('#loginUsername',{visible:true});await page.type('#loginUsername',username);await page.type('#loginPassword',password);await page.click('#loginSubmitBtn');
 const ready=()=>page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));
 await ready();const old=await page.evaluate(()=>sessionToken);
 await page.evaluate(()=>openUserMenu());
 // Wait for the menu's scheduled accessibility focus before opening its form.
 // Opening both in one JS frame lets that focus interrupt password typing.
 await page.waitForFunction(()=>document.getElementById('userMenuModal').contains(document.activeElement));
 await page.locator('#userMenuModal button[onclick="changePassword()"]').click();
 await page.type('#changeCurrentPassword',password);await page.type('#changeNewPassword','Replacement-pass-456');await page.type('#changeConfirmPassword','Replacement-pass-456');
 assert.equal(await page.$eval('#changeCurrentPassword',(el,expected)=>el.value===expected,password),true,'The complete current password is entered');
 assert.equal(await page.$eval('#changeConfirmPassword',el=>el.value===document.getElementById('changeNewPassword').value),true,'The new password fields match');
 const changed=page.waitForResponse(r=>r.url().endsWith('/api/auth/change-password'));
 // The expanded mobile account form scrolls inside its modal. Use the
 // locator's stable, in-viewport click instead of a single moving coordinate.
 await page.locator('#changePasswordSubmit').click();
 const response=await changed.catch(async error=>{throw Error('Password submit did not reach the server: '+JSON.stringify(await page.evaluate(()=>({status:document.getElementById('changePasswordStatus')?.textContent,valid:document.getElementById('changePasswordForm')?.checkValidity(),lengths:['changeCurrentPassword','changeNewPassword','changeConfirmPassword'].map(id=>document.getElementById(id)?.value.length),visible:document.getElementById('userMenuModal')?.classList.contains('show')}))),{cause:error});});assert.equal(response.status(),200);
 await page.waitForFunction(previous=>sessionToken!==previous,{},old);
 const renewed=await page.evaluate(()=>({token:sessionToken,stored:getAuthStorageValue('pte_session_token')}));assert.equal(renewed.token,renewed.stored);
 assert.equal((await f.request('/api/sync/'+username,undefined,old)).status,401);
 assert.equal((await f.request('/api/sync/'+username,undefined,renewed.token)).body.data.essayDraft.essayText,'A retained synthetic draft');
 await page.reload();await ready();assert.equal(await page.evaluate(()=>currentUserId),username);
});
test('My Progress opens without a failure warning when Speaking access is intentionally disabled',{timeout:30000},async t=>{
 const f=await fixture(t),username='progress-restricted';await f.request('/api/auth/register',{username,password:'Original-pass-123',email:'progress-restricted@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.goto(f.base);await page.waitForSelector('#loginUsername',{visible:true});await page.type('#loginUsername',username);await page.type('#loginPassword','Original-pass-123');await page.click('#loginSubmitBtn');
 await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));
 await page.evaluate(()=>switchSection('progress'));await page.waitForSelector('#progressPane .progress-empty',{visible:true});
 assert.equal(await page.$('#progressPane .progress-notice'),null);
});
test('Admins can set and extend portal access dates when granting access on desktop and mobile',{timeout:60000},async t=>{
 const f=await fixture(t),browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const errors=[];
 for(const width of [390,1440]){
  const page=await browser.newPage();page.on('pageerror',error=>errors.push(error.message));
  const username='access-browser-'+width,password='Synthetic-pass-123';await f.request('/api/auth/register',{username,password,email:username+'@example.test'});
  await page.setViewport({width,height:900});await page.goto(f.base+'/admin');
  if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);
  await page.click('[data-speaking-user="'+username+'"]');await page.waitForSelector('#accessDatesModal[open]',{visible:true});
  assert.equal(await page.$eval('#accessDatesUser',e=>e.textContent),username);
  assert.equal(await page.$eval('#accessStartsOn',e=>e.value),'');assert.equal(await page.$eval('#accessExpiresOn',e=>e.value),'');
  const box=await page.$eval('#accessDatesModal',e=>{const r=e.getBoundingClientRect();return{left:r.left,right:r.right,inside:e.scrollWidth<=e.clientWidth,active:e.contains(document.activeElement)};});
  assert.ok(box.left>=0&&box.right<=width&&box.inside&&box.active,'Accessible date dialog fits '+width+'px');
  assert.match(await page.$eval('#accessDatesHelp',e=>e.textContent),/Brisbane/);
  await page.$eval('#accessExpiresOn',e=>e.value='2000-01-01');
  const saved=page.waitForResponse(r=>r.url().endsWith('/api/admin/access-dates')&&r.request().method()==='POST');await page.click('#accessDatesSave');assert.equal((await saved).status(),200);
  await page.waitForFunction(()=>!document.getElementById('accessDatesModal').open);
  assert.equal((await f.request('/api/auth/login',{username,password})).body.code,'PORTAL_ACCESS_EXPIRED');
  await page.reload();await page.waitForSelector('[data-access-dates-user="'+username+'"]');
  assert.match(await page.$eval('[data-access-dates-user="'+username+'"]',e=>e.closest('tr').textContent),/Expired.*Expires 2000-01-01/s);
  await page.click('[data-access-dates-user="'+username+'"]');assert.equal(await page.$eval('#accessExpiresOn',e=>e.value),'2000-01-01');
  await page.$eval('#accessExpiresOn',e=>e.value='');await page.click('#accessDatesSave');await page.waitForFunction(()=>!document.getElementById('accessDatesModal').open);
  assert.equal((await f.request('/api/auth/login',{username,password})).body.success,true,'Clearing expiry renews access');
  await page.click('[data-access-dates-user="'+username+'"]');await page.keyboard.press('Escape');assert.equal(await page.$eval('#accessDatesModal',e=>e.open),false);
  await page.close();
 }
 assert.deepEqual(errors,[]);
});
test('Admin sign-in controls remain separate and usable in both themes at mobile and desktop sizes',{timeout:60000},async t=>{
 const f=await fixture(t);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});
 t.after(()=>browser.close());
 const page=await browser.newPage();
 const errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
 for(const width of [320,390,768,1440]){
  await page.setViewport({width,height:900});
  for(const theme of ['dark','light']){
   await page.emulateMediaFeatures([{name:'prefers-color-scheme',value:theme},{name:'prefers-reduced-motion',value:'reduce'}]);
   await page.goto(f.base+'/admin');
   await page.waitForSelector('#authCard .theme-toggle',{visible:true});
   const layout=await page.evaluate(()=>{
    const rect=selector=>{const r=document.querySelector(selector).getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,width:r.width,height:r.height};};
    return {theme:rect('#authCard .theme-toggle'),brand:rect('#authCard .admin-brand-lockup'),input:rect('#adminKeyInput'),eye:rect('.admin-key-toggle'),submit:rect('#authCard > button'),overflow:document.documentElement.scrollWidth>innerWidth,light:document.body.classList.contains('light-mode'),logoLoaded:document.querySelector('#authCard img').naturalWidth>0};
   });
   const context=width+'px '+theme;
   assert.equal(layout.overflow,false,context+' has no horizontal overflow');
   assert.equal(layout.light,theme==='light');assert.ok(layout.logoLoaded,context+' loads the original logo');
   assert.ok(layout.theme.width>=44&&layout.theme.width<=48,context+' compact theme target');
   assert.ok(layout.theme.left>=layout.brand.right,context+' theme does not cover brand or heading');
   assert.ok(layout.input.top>=Math.max(layout.brand.bottom,layout.theme.bottom),context+' header is above the field');
   assert.ok(layout.eye.width>=44&&layout.eye.height>=44,context+' usable key visibility target');
   assert.ok(layout.eye.right<=layout.input.right&&layout.eye.left>=layout.input.left,context+' visibility control is inside field');
   assert.ok(layout.submit.top>=layout.input.bottom,context+' submit is below field');
   await page.type('#adminKeyInput','synthetic-visual-check');
   await page.click('.admin-key-toggle');
   assert.equal(await page.$eval('#adminKeyInput',e=>e.type),'text');
   assert.equal(await page.$eval('.admin-key-toggle',e=>e.getAttribute('aria-label')),'Hide admin key');
   await page.keyboard.press('Space');
   assert.equal(await page.$eval('#adminKeyInput',e=>e.type),'password');
   assert.equal(await page.$eval('#adminKeyInput',e=>e.value),'synthetic-visual-check');
   await page.click('#authCard .theme-toggle');
   assert.equal(await page.$eval('body',e=>e.classList.contains('light-mode')),theme!=='light');
   await page.evaluate(()=>localStorage.removeItem('pte_theme'));
  }
 }
 assert.deepEqual(errors,[]);
});
test('AUTH-01/03/04: real login, keyboard double-submit and expired-session draft recovery',{timeout:60000},async t=>{
 const f=await fixture(t);await f.request('/api/auth/register',{username:'browser-alice',password:'Password123',email:'alice@example.test'});await f.request('/api/auth/register',{username:'browser-bob',password:'Password123',email:'bob@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());const page=await browser.newPage();const diagnostics=[];page.on('pageerror',error=>diagnostics.push(error.message));page.on('response',async response=>{if(response.url().includes('/api/auth/')){try{const body=await response.json();diagnostics.push({status:response.status(),route:new URL(response.url()).pathname,success:body.success,error:body.error});}catch{}}});t.after(()=>{if(t.failed)console.error('Isolated auth browser diagnostics',JSON.stringify(diagnostics));});let logins=0;page.on('request',r=>{if(r.url().endsWith('/api/auth/login')&&r.method()==='POST')logins++;});
 async function workspace(stage){try{await page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'),{timeout:15000});}catch(error){const state=await page.evaluate(()=>({login:document.getElementById('loginScreen')?.style.display,shell:document.getElementById('appShell')?.style.display,error:document.getElementById('loginError')?.textContent,disabled:document.getElementById('loginSubmitBtn')?.disabled,loading:!document.getElementById('loadingVeil')?.classList.contains('hidden'),passwordLength:document.getElementById('loginPassword')?.value.length,user:document.getElementById('loginUsername')?.value}));throw Error(stage+': '+JSON.stringify({state,diagnostics}),{cause:error});}}
 await isolateBrowserRequests(page,f.base);
 await page.goto(f.base);await page.waitForSelector('#loginUsername');await page.type('#loginUsername','browser-alice');await page.type('#loginPassword','Wrong-pass-123');await page.click('#loginSubmitBtn');await page.waitForSelector('#loginError.show');assert.equal(await page.$eval('#loginSubmitBtn',e=>e.disabled),false);await page.$eval('#loginPassword',e=>e.value='');await page.type('#loginPassword','Password123');
 await page.evaluate(()=>{const form=document.getElementById('loginSubmitForm');form.dispatchEvent(new Event('submit',{cancelable:true}));form.dispatchEvent(new Event('submit',{cancelable:true}));});
 await workspace('first account');assert.equal(logins,2);
 await startFirstSwtQuestion(page);await page.type('#summaryInput','A recoverable first-account summary.');assert.equal(await page.$eval('#summaryInput',e=>e.value),'A recoverable first-account summary.');assert.equal(await page.evaluate(()=>Object.values(JSON.parse(localStorage.getItem('pte_browser-alice_summaries')||'{}')).some(entry=>entry.text==='A recoverable first-account summary.')),true,'The draft is saved before expiry');
 await f.clock(31*24*60*60*1000);await page.evaluate(()=>refreshPracticeHistory({force:true}));await page.waitForFunction(()=>document.getElementById('loginScreen')?.style.display==='flex');
 await f.clock(0);await page.type('#loginUsername','browser-bob');await page.type('#loginPassword','Password123');await page.click('#loginSubmitBtn');await workspace('second account');
 await startFirstSwtQuestion(page);assert.equal(await page.$eval('#summaryInput',e=>e.value),'');
 await page.evaluate(()=>signOut());await page.type('#loginUsername','browser-alice');await page.type('#loginPassword','Password123');await page.click('#loginSubmitBtn');await workspace('original account recovery');await page.evaluate(()=>switchSection('swt'));await page.waitForSelector('[data-swt-resume="1"]',{visible:true});await page.locator('[data-swt-resume="1"]').click();await page.waitForSelector('#summaryInput',{visible:true});assert.equal(await page.$eval('#summaryInput',e=>e.value),'A recoverable first-account summary.');
});

test('SWT practice submits with the signed-in session after login and reload',{timeout:60000},async t=>{
 const f=await fixture(t);
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const [width,reload] of [[1365,false],[390,true]]){
  const username='swt-browser-'+width,password='Synthetic-pass-123';
  await f.request('/api/auth/register',{username,password,email:username+'@example.test'});
  const context=await browser.createBrowserContext();
  const page=await context.newPage();await page.setViewport({width,height:900});
  await isolateBrowserRequests(page,f.base);
  const receipts={};await page.exposeFunction('__swtTestReceipt',(route,body)=>{receipts[route]=body;});
  // Observe actual JSON in the browser instead of retrieving a response body
  // from CDP after auth-boot reloads the document. Keep the receipt in Node
  // across both the automatic login reload and the explicit mobile reload.
  await page.evaluateOnNewDocument(()=>{
   const original=window.fetch;
   window.fetch=async function(...args){
    const response=await original.apply(this,args),path=new URL(args[0] instanceof Request?args[0].url:String(args[0]),location.href).pathname;
    if(['/api/auth/login','/api/grade'].includes(path))await window.__swtTestReceipt(path,await response.clone().json());
    return response;
   };
  });
  await page.goto(f.base);await page.waitForSelector('#loginUsername',{visible:true});
  await page.type('#loginUsername',username);await page.type('#loginPassword',password);
  const signedIn=page.waitForResponse(r=>r.url().endsWith('/api/auth/login')&&r.request().method()==='POST');
  await page.click('#loginSubmitBtn');assert.equal((await signedIn).status(),200);
  const ready=()=>page.waitForFunction(()=>document.getElementById('appShell')?.style.display==='grid'&&document.getElementById('loadingVeil')?.classList.contains('hidden'));
  await ready();const login=receipts['/api/auth/login'];assert.equal(login.success,true);
  if(reload){await page.reload();await ready();}
  await startFirstSwtQuestion(page);
  // Two sentences exercise the real server's deterministic form gate after
  // authentication, without any external scoring provider or mocked HTTP reply.
  const text='Bees support plants. Flowers grow.';await page.type('#summaryInput',text);
  const assessed=page.waitForResponse(r=>r.url().endsWith('/api/grade')&&r.request().method()==='POST');
  await page.click('#scoreBtn');const response=await assessed;
  assert.equal(response.status(),200);assert.equal(response.request().headers()['x-session-token']===login.token,true,'SWT transports the same signed session used by login');
  await page.waitForSelector('#swtResultsScreen.active',{visible:true});
  const grade=receipts['/api/grade'];assert.equal(grade.form_gate_triggered,true);assert.equal(grade.llm_used,false);
  assert.equal(await page.evaluate(()=>document.getElementById('appShell').style.display),'grid');
  assert.equal(await page.evaluate((uid,responseText)=>Object.values(JSON.parse(localStorage.getItem('pte_'+uid+'_history')||'{}')).some(attempts=>attempts.some(a=>a.text===responseText)),username,text),true,'The authenticated response is saved');
  await context.close();
 }
});

test('Staff recovery inspects one owned attempt and retries only its missing content',{timeout:60000},async t=>{
 const f=await fixture(t),username='recovery-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'recovery@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 const page=await browser.newPage();await page.setViewport({width:390,height:900});
 const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd',path='/api/admin/speaking-mocks/'+username+'/'+id+'/scoring',repairs=[];let queued=false;
 await page.setRequestInterception(true);page.on('request',async req=>{
  const pathname=new URL(req.url()).pathname;
  if(pathname===path)return req.respond({status:200,contentType:'application/json',body:JSON.stringify({owner:username,attemptId:id,status:queued?'ready':'delayed',ready:queued,accountedFor:queued?27:26,total:27,jobs:queued?[]:[{id:'job',index:19,status:'needs_attention',stages:{content:{status:'needs_attention',code:'validation'},azure:{status:'ready'}}}]})});
  if(pathname===path+'/retry'){repairs.push(JSON.parse(req.postData()));queued=true;return req.respond({status:200,contentType:'application/json',body:JSON.stringify({status:'queued',jobId:'job'})});}
  await req.continue();
 });
 await page.goto(f.base+'/admin');await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');await page.waitForSelector('#dashboard',{visible:true});
 await page.type('[aria-label="Search users"]',username);
 const view=await page.$('button[onclick="viewUser(\''+username+'\')"]');await view.click();
 await page.waitForSelector('[data-mock-attempt]',{visible:true});await page.type('[data-mock-attempt]',id);await page.click('[data-mock-inspect]');await page.waitForSelector('[data-mock-stage="content"]');
 assert.equal(await page.$$eval('[data-mock-stage]',els=>els.length),1);await page.click('[data-mock-stage="content"]');
 await page.waitForFunction(()=>document.querySelector('[data-mock-notice]')?.textContent.includes('Recovery queued'));
 assert.equal(repairs.length,1);assert.equal(repairs[0].stage,'content');assert.equal(repairs[0].acknowledgeUncertain,false);
 await page.click('[data-mock-inspect]');await page.waitForFunction(()=>document.querySelector('[data-mock-notice]')?.textContent.includes('complete report is ready'));
 assert.equal(await page.$$eval('[data-mock-stage]',els=>els.length),0);
});
test('Staff releases the final failed Repeat Sentence or ASQ with one explicit exclusion on mobile and desktop',{timeout:90000},async t=>{
 const f=await fixture(t),username='rs-release-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'rs-release@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const mode of ['delivery','transcription'])for(const width of [390,1440]){
  const transcription=mode==='transcription',number=transcription?28:16,qid=transcription?'saved-asq-28':'saved-rs-16',action=transcription?'[data-full-exclude-transcription]':'[data-full-exclude-delivery]',confirmation=transcription?'[data-full-transcription-confirm]':'[data-full-instructor-confirm]';
  const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[];page.on('pageerror',error=>errors.push(error.message));
  const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd',route='/api/admin/full-mocks/'+username+'/'+id+'/scoring',posts=[];let released=false;
  await page.setRequestInterception(true);page.on('request',async req=>{
   const pathname=new URL(req.url()).pathname;
   if(pathname===route||pathname===route+(transcription?'/exclude-audio':'/exclude-delivery')){
    if(req.method()==='POST'){posts.push(JSON.parse(req.postData()));released=true;}
    return req.respond({status:200,contentType:'application/json',body:JSON.stringify({owner:username,attemptId:id,ready:released,assessedCount:64,excludedCount:released?1:0,accountedFor:released?65:64,total:65,recovery:{status:released?'complete':'scheduled'},evidenceHash:'a'.repeat(64),responsesHash:'unchanged-responses',confirmedHash:'unchanged-64-marks',questions:released?[]:[{id:qid,number,type:transcription?'asq':'rs',status:'failed',eligible:transcription,deliveryEligible:!transcription,transcriptionEligible:transcription,reason:transcription?'transcription-unavailable':'delivery-unavailable'}]})});
   }
   await req.continue();
  });
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);await page.click('button[onclick="viewUser(\''+username+'\')"]');
  await page.waitForSelector('[data-full-attempt]',{visible:true});await page.type('[data-full-attempt]',id);await page.click('[data-full-inspect]');await page.waitForSelector(action,{visible:true});
  assert.match(await page.$eval(action,e=>e.textContent),new RegExp('Question '+number));assert.equal(await page.$('[data-full-reviewed]'),null);
  await page.click(action);assert.equal(posts.length,0,'An explicit instructor confirmation is required');
  await page.click(confirmation);await page.focus(action);await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('[data-full-notice]')?.textContent.startsWith('Result ready.'));
  assert.equal(posts.length,1);assert.deepEqual(posts[0].questionIds,[qid]);assert.equal(posts[0].confirmInstructorExclusion,true);assert.equal(posts[0].confirmUnusableAudio,undefined);if(transcription)assert.equal(posts[0].mode,'failed-transcription');
  assert.match(await page.$eval('[data-full-diagnostics]',e=>e.textContent),/64 assessed · 1 excluded · 65\/65 accounted for/);assert.match(await page.$eval('[data-full-notice]',e=>e.textContent),/completed marks are unchanged/);
  assert.equal(await page.$eval('#fullMockRecoveryPanel',e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();
 }
});
test('Staff releases the final unreached Speaking question with zero credit on mobile and desktop',{timeout:60000},async t=>{
 const f=await fixture(t),username='deadline-release-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'deadline-release@example.test'});
 const store=require('../writing-lab-store').createStore(null,require('node:path').join(f.directory,'speaking-mock'),{table:'speaking_mock_attempts'});
 const {attempt}=require('./helpers/speaking-deadline-zero-fixture'),report=require('../speaking-mock-report');
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const width of [390,1440]){
  const a=attempt(),last=a.questions.length-1;a.assessmentProfile.owner=username;
  for(let i=a.index;i<last;i++){
   const response=structuredClone(a.responses[1]),maximum=report.contentMaximum(a.questions[i]);
   response.recording.hash='retained-'+i;response.content.total=maximum;response.content.maximum=maximum;a.responses[i]=response;
  }
  a.index=last;a.submission.unattempted=[last];await store.update(username,a.id,()=>a);
  const route='/api/admin/speaking-mocks/'+username+'/'+a.id+'/scoring',posts=[];
  const diagnostic=(await f.request(route,undefined,null,true)).body;
  assert.equal(diagnostic.ready,false);assert.equal(diagnostic.deadlineRelease.eligible,false);assert.equal(diagnostic.deadlineScore.eligible,true);
  const exclusion={mode:'release-deadline',operation:'staff:blocked-final-release',questionId:diagnostic.deadlineRelease.questionId,
   evidenceHash:diagnostic.deadlineRelease.evidenceHash,note:'This would exclude the final question.',confirmInstructorExclusion:true};
  assert.equal((await f.request(route+'/retry',exclusion,null,true)).status,409);
  assert.deepEqual(await store.get(username,a.id),a);
  const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname===route+'/retry')posts.push(JSON.parse(req.postData()));});
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);await page.click('button[onclick="viewUser(\''+username+'\')"]');
  await page.waitForSelector('[data-mock-attempt]',{visible:true});await page.type('[data-mock-attempt]',a.id);await page.click('[data-mock-inspect]');
  await page.waitForSelector('[data-mock-zero-publish]',{visible:true});assert.equal(await page.$('[data-mock-deadline-release]'),null);
  assert.match(await page.$eval('[data-deadline-score]',e=>e.textContent),/26 assessed answers retained.*Questions 27/);
  await page.locator('[data-mock-zero-publish]').click();assert.equal(posts.length,0);await page.locator('[data-mock-zero-confirm]').click();
  const published=page.waitForResponse(r=>new URL(r.url()).pathname===route+'/retry'&&r.request().method()==='POST');
  await page.locator('[data-mock-zero-publish]').click();assert.equal((await published).status(),200);
  await page.waitForFunction(()=>document.querySelector('[data-mock-notice]')?.textContent.startsWith('Results published.'));
  assert.equal(posts.length,1);assert.equal(posts[0].mode,'score-deadline');assert.equal(posts[0].confirmDeadlineZeros,true);
  const saved=await store.get(username,a.id),score=report.summarize(saved).azure;
  assert.deepEqual(saved.responses,a.responses);assert.equal(score.assessedCount,27);assert.equal(score.excludedCount,0);assert.equal(score.questions.at(-1).total,0);
  assert.equal(await page.$eval('#mockRecoveryPanel',e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();
 }
});
test('Staff analyses missing mock results twice and keeps unresolved Speaking scores pending on mobile and desktop',{timeout:60000},async t=>{
 const f=await fixture(t),username='review-publish-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'review-publish@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const width of [390,1440])for(const engine of ['speaking','full']){
  const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd',route='/api/admin/'+engine+'-mocks/'+username+'/'+id+'/scoring',posts=[];let retries=0,published=false;
  const speaking=engine==='speaking',assessedCount=speaking?26:64,total=assessedCount+1;
  const holdMessage='Final results require every response to be assessed or confirmed too quiet.';
  const diagnostic=()=>({owner:username,attemptId:id,status:published?'ready':'delayed',ready:published,accountedFor:published?total:assessedCount,total,assessedCount,excludedCount:published?1:0,jobs:[],questions:[],recovery:{},
   review:{started:retries>0,published,status:published?'published':'analysing',retries,limit:2,busy:false,requireComplete:speaking,canAnalyse:retries===0,canRetry:retries<2,
    canPublish:!speaking&&retries===2&&!published,problem:speaking&&retries===2?holdMessage:null,assessedCount,excludedCount:0,evidenceHash:'evidence-'+retries,inputsHash:'saved-inputs',
    questions:[{id:'missing-question',number:total,type:'rts',reason:'Assessment unavailable',retryable:true}]}});
  await page.setRequestInterception(true);page.on('request',async req=>{const pathname=new URL(req.url()).pathname;if(pathname===route||pathname===route+(engine==='speaking'?'/retry':'/review')){if(req.method()==='POST'){const body=JSON.parse(req.postData());posts.push(body);if(body.action==='analyse')retries++;else if(body.action==='publish')published=true;}return req.respond({status:200,contentType:'application/json',body:JSON.stringify(diagnostic())});}await req.continue();});
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);await page.click('button[onclick="viewUser(\''+username+'\')"]');
  const panel=engine==='speaking'?'#mockRecoveryPanel':'#fullMockRecoveryPanel',input=engine==='speaking'?'[data-mock-attempt]':'[data-full-attempt]',inspect=engine==='speaking'?'[data-mock-inspect]':'[data-full-inspect]';
  await page.waitForSelector(input,{visible:true});await page.type(input,id);await page.click(inspect);await page.waitForSelector(panel+' [data-result-analyse]');await page.click(panel+' [data-result-analyse]');
  if(speaking){
   await page.waitForFunction(message=>document.querySelector('[data-mock-notice]')?.textContent===message,{},holdMessage);
   assert.equal(await page.$(panel+' [data-result-publish]'),null);assert.equal(posts.length,2);assert(posts.every(p=>p.mode==='instructor-review'&&p.action==='analyse'));
   const detail=await page.$eval(panel,e=>e.textContent);
   assert.match(detail,/Retry rounds 2\/2/);assert.match(detail,/Students can see verified marks/);
   await page.screenshot({path:'.cache/admin-result-review-'+(width===390?'mobile':'desktop')+'.png',fullPage:true});
   assert.equal(await page.$eval(panel,e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();continue;
  }
  await page.waitForSelector(panel+' [data-result-publish]',{visible:true});await page.waitForFunction(selector=>!document.querySelector(selector).disabled,{},panel+' [data-result-publish]');
  assert.equal(posts.length,2);assert(posts.every(p=>p.action==='analyse'));assert.match(await page.$eval(panel,e=>e.textContent),/Retry rounds 2\/2/);
  await page.click(panel+' [data-result-publish]');assert.equal(posts.length,2);await page.click(panel+' [data-result-confirm]');
  await page.screenshot({path:'.cache/admin-result-review-full-'+(width===390?'mobile':'desktop')+'.png',fullPage:true});
  await page.focus(panel+' [data-result-publish]');await page.keyboard.press('Enter');await page.waitForFunction(selector=>document.querySelector(selector).textContent.includes('Results published.'),{},panel);
  assert.equal(posts.length,3);assert.equal(posts[2].action,'publish');assert.equal(posts[2].confirmPublish,true);
  assert.equal(await page.$eval(panel,e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();
 }
});

test('User detail opens on one click and stale requests cannot replace scoring controls on mobile and desktop',{timeout:60000},async t=>{
 const f=await fixture(t),username='detail-request-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'detail-request@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const width of [390,1440]){
  const page=await browser.newPage();await page.setViewport({width,height:900});const pending=[],errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.setRequestInterception(true);page.on('request',req=>{if(new URL(req.url()).pathname.startsWith('/api/admin/user-data/'))pending.push(req);else req.continue();});
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);
  const requested=page.waitForRequest(r=>r.url().includes('/api/admin/user-data/'));
  await page.click('button[onclick="viewUser(\''+username+'\')"]');await requested;
  await page.waitForSelector('#detailModal.show [role="status"]',{visible:true});assert.match(await page.$eval('#detailContent',e=>e.textContent),/Loading saved progress/);
  assert.equal(await page.evaluate(name=>{const before=userDetailRequest;viewUser(name);return before===userDetailRequest;},username),true,'Repeated View shares the outstanding request');
  assert.equal(pending.length,1);
  // Switch while the first response is outstanding, then deliver it late.
  const switched=page.waitForRequest(r=>r.url().endsWith('/api/admin/user-data/another-detail-user'));
  await page.evaluate(()=>{viewUser('another-detail-user');});await switched;
  await pending[1].respond({status:200,contentType:'application/json',body:JSON.stringify({account:{username:'another-detail-user'},progress:{}})});
  await page.waitForSelector('[data-mock-inspect]',{visible:true});
  await page.$eval('[data-mock-attempt]',e=>e.value='retained-inspection-input');
  await pending[0].respond({status:200,contentType:'application/json',body:JSON.stringify({account:{username},progress:{}})}).catch(()=>{});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
  assert.equal(await page.$eval('#detailTitle',e=>e.textContent),'another-detail-user');
  assert.equal(await page.$eval('[data-mock-attempt]',e=>e.value),'retained-inspection-input');
  // Closing a pending panel must not reopen it when its request finishes.
  const closing=page.waitForRequest(r=>r.url().includes('/api/admin/user-data/'+username));
  await page.evaluate(name=>{viewUser(name);},username);await closing;
  await page.evaluate(()=>closeUserDetail());
  await pending[2].respond({status:200,contentType:'application/json',body:JSON.stringify({account:{username},progress:{}})}).catch(()=>{});
  assert.equal(await page.$eval('#detailModal',e=>e.classList.contains('show')),false);assert.deepEqual(errors,[]);await page.close();
 }
});

test('Staff publishes confirmed timed-out Speaking answers as zero on desktop and mobile through protected routes',{timeout:60000},async t=>{
 const f=await fixture(t),username='deadline-zero-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:username+'@example.test'});
 const store=require('../writing-lab-store').createStore(null,require('node:path').join(f.directory,'speaking-mock'),{table:'speaking_mock_attempts'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const width of [390,1440]){
  const a=require('./helpers/speaking-deadline-zero-fixture').attempt();a.assessmentProfile.owner=username;await store.update(username,a.id,()=>a);
  const route='/api/admin/speaking-mocks/'+username+'/'+a.id+'/scoring',posts=[];
  assert.equal((await f.request(route)).status,403);assert.equal((await f.request(route+'/retry',{mode:'score-deadline'})).status,403);
  assert.equal((await f.request(route.replace(username,'another-owner'),undefined,null,true)).status,404);
  const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  page.on('request',req=>{if(req.method()==='POST'&&new URL(req.url()).pathname===route+'/retry')posts.push(JSON.parse(req.postData()));});
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);await page.click('button[onclick="viewUser(\''+username+'\')"]');
  await page.waitForSelector('[data-mock-attempt]',{visible:true});await page.type('[data-mock-attempt]',a.id);await page.click('[data-mock-inspect]');
  await page.waitForSelector('[data-mock-zero-publish]',{visible:true});assert.match(await page.$eval('[data-deadline-score]',e=>e.textContent),/17 assessed answers retained/);assert.equal(await page.$('[data-result-analyse]'),null);
  await page.locator('[data-mock-zero-publish]').click();assert.equal(posts.length,0);await page.locator('[data-mock-zero-confirm]').click();
  await page.screenshot({path:'.cache/admin-deadline-zero-'+(width===390?'mobile':'desktop')+'.png',fullPage:true});
  const published=page.waitForResponse(r=>new URL(r.url()).pathname===route+'/retry'&&r.request().method()==='POST');await page.locator('[data-mock-zero-publish]').click();const response=await published;assert.equal(response.status(),200);
  await page.waitForFunction(()=>document.querySelector('[data-mock-notice]').textContent.includes('Results published.'));
  assert.equal(posts.length,1);assert.equal(posts[0].mode,'score-deadline');assert.equal(posts[0].confirmDeadlineZeros,true);
  const saved=await store.get(username,a.id);assert.deepEqual(saved.responses,a.responses);assert.equal(saved.deadlineZeroPublication.indices.length,10);
  const result=require('../speaking-mock-report').summarize(saved).azure;assert.equal(result.assessedCount,27);assert.equal(result.excludedCount,0);assert.equal(result.deadlineUnattemptedCount,10);
  assert.equal((await f.request(route+'/retry',posts[0],null,true)).status,200,'Lost responses can replay without another publication');
  assert.equal(await page.$eval('[data-mock-diagnostics]',e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();
 }
});
test('Staff reviews Azure replacement scores and publishes separately on mobile and desktop',{timeout:60000},async t=>{
 const f=await fixture(t),username='azure-review-browser';await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:'azure-review@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});t.after(()=>browser.close());
 for(const width of [390,1440]){
  const page=await browser.newPage();await page.setViewport({width,height:900});const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd',route='/api/admin/full-mocks/'+username+'/'+id+'/scoring',posts=[];let reviewed=false,published=false;
  const diagnostic=()=>({owner:username,attemptId:id,ready:true,accountedFor:65,total:65,assessedCount:65,excludedCount:0,questions:[],recovery:{}});
  const delivery=()=>({owner:username,attemptId:id,paperId:'full-mock-1',paperVersion:1,evidenceHash:'saved-evidence',profiles:{speaking:{practiceIndex:70}},questions:[{id:'saved-di',number:17,type:'di',previous:{pronunciation:4,fluency:4}}],operations:reviewed?{'delivery:browser-operation':{questionId:'saved-di',status:published?'published':'review',evidenceHash:'saved-evidence',previous:{result:{scores:{pronunciation:4,fluency:4}}},result:{pronunciation:{score:3},fluency:{score:2}},proposedProfiles:{speaking:{practiceIndex:65}}}}:{}});
  await page.setRequestInterception(true);page.on('request',async req=>{const pathname=new URL(req.url()).pathname;if(pathname===route||pathname.startsWith(route+'/delivery')){if(req.method()==='POST'){posts.push(JSON.parse(req.postData()));if(pathname.endsWith('/send'))reviewed=true;else if(pathname.endsWith('/publish'))published=true;}return req.respond({status:200,contentType:'application/json',body:JSON.stringify(pathname===route?diagnostic():delivery())});}await req.continue();});
  await page.goto(f.base+'/admin');if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');}
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);await page.click('button[onclick="viewUser(\''+username+'\')"]');
  await page.waitForSelector('[data-full-attempt]',{visible:true});await page.type('[data-full-attempt]',id);await page.click('[data-full-inspect]');await page.waitForSelector('[data-delivery-load]');await page.click('[data-delivery-load]');await page.waitForSelector('[data-delivery-send]');await page.click('[data-delivery-send]');await page.waitForSelector('[data-delivery-publish]');
  assert.equal(posts.length,1);assert.equal(published,false);assert.match(await page.$eval('[data-full-diagnostics]',e=>e.textContent),/70 → 65/);
  await page.click('[data-delivery-publish]');assert.equal(published,false);await page.click('[data-delivery-confirm]');
  await require('node:fs/promises').mkdir('.cache',{recursive:true});await page.screenshot({path:'.cache/admin-azure-review-'+(width===390?'mobile':'desktop')+'.png',fullPage:true});
  await page.focus('[data-delivery-publish]');await page.keyboard.press('Enter');await page.waitForFunction(()=>document.querySelector('[data-full-notice]')?.textContent.startsWith('Replacement scores published.'));
  assert.equal(posts.length,2);assert.equal(posts[1].confirmPublish,true);assert.equal(published,true);assert.equal(await page.$eval('#fullMockRecoveryPanel',e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);await page.close();
 }
});

test('Staff chooses current Full Mock Speaking scoring and reviews it before publishing on mobile and desktop',{timeout:60000},async t=>{
 const f=await fixture(t),username='current-full-mock-browser';
 await f.request('/api/auth/register',{username,password:'Synthetic-pass-123',email:username+'@example.test'});
 const browser=await puppeteer.launch({headless:true,...(process.env.FULL_MOCK_TEST_CHROME_PATH?{executablePath:process.env.FULL_MOCK_TEST_CHROME_PATH}:{})});
 t.after(()=>browser.close());
 for(const width of [390,1440]){
  const page=await browser.newPage(),posts=[],errors=[];
  t.after(()=>page.close().catch(()=>{}));
  await page.setViewport({width,height:900});page.on('pageerror',e=>errors.push(e.message));
  const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd',route='/api/admin/full-mocks/'+username+'/'+id+'/scoring';
  const evidenceHash='saved-evidence',previous={content:4,pronunciation:3,fluency:2};
  const recording={id:'saved-di',number:17,type:'di',previous};
  const diagnostic={owner:username,attemptId:id,ready:true,accountedFor:65,total:65,assessedCount:65,excludedCount:0,questions:[],recovery:{}};
  let proposal=null,operation=null,interruptedCurrent=false;
  const delivery=()=>({engine:'full',owner:username,attemptId:id,paperId:'full-mock-1',paperVersion:1,evidenceHash,
   profiles:{speaking:{practiceIndex:70}},questions:[recording,{...recording,id:'saved-only',number:18}],
   currentPolicyQuestions:[{...recording,fresh:true},{...recording,id:'blocked-current',number:19,fresh:true,blocked:true}],
   operations:proposal?{[operation]:proposal}:{}});
  await page.setRequestInterception(true);
  page.on('request',req=>{
   const {origin,pathname}=new URL(req.url());
   if(origin!==f.base)return req.abort();
   if(pathname!==route&&!pathname.startsWith(route+'/delivery'))return req.continue();
   const respond=(body,status=200)=>req.respond({status,contentType:'application/json',body:JSON.stringify(body)});
   if(req.method()==='POST'){
    const body=JSON.parse(req.postData());posts.push({pathname,body});
    if(pathname.endsWith('/send')){
     if(body.policy!=='current'||!interruptedCurrent){
      if(body.policy==='current')interruptedCurrent=true;
      return respond({error:'Connection interrupted'},503);
     }
     operation=body.operation;
     proposal={batch:true,policy:'current',status:'review',evidenceHash,proposalReady:true,autoPublish:false,
      items:[{questionId:recording.id,number:17,type:'di',status:'complete',previousScores:previous,
       result:{content:{score:5},pronunciation:{score:4},fluency:{score:5}},freshResult:{scores:{content:5,pronunciation:4,fluency:5}}}],
      proposedProfiles:{speaking:{practiceIndex:76}}};
    }else if(pathname.endsWith('/publish')){
     proposal={...proposal,status:'published'};
    }
   }
   return respond(pathname===route?diagnostic:delivery());
  });
  await page.goto(f.base+'/admin',{waitUntil:'domcontentloaded'});
  if(await page.$eval('#dashboard',e=>getComputedStyle(e).display==='none')){
   await page.type('#adminKeyInput','isolated-auth-test-admin');await page.click('#authCard > button');
  }
  await page.waitForSelector('#dashboard',{visible:true});await page.type('[aria-label="Search users"]',username);
  await page.click('button[onclick="viewUser(\''+username+'\')"]');await page.waitForSelector('[data-full-attempt]',{visible:true});
  await page.type('[data-full-attempt]',id);await page.click('[data-full-inspect]');await page.locator('[data-delivery-load]').click();
  const savedSelector='[data-delivery-policy="saved"]',currentSelector='[data-delivery-policy="current"]';
  const notice=message=>page.waitForFunction(value=>document.querySelector('[data-full-notice]')?.textContent.includes(value),{},message);
  await page.waitForSelector(savedSelector+'[aria-pressed="true"]');
  assert.equal(await page.$eval(savedSelector,e=>e.textContent),'Saved scoring policy');
  assert.equal(await page.$eval(currentSelector,e=>e.textContent),'Current scoring policy');
  assert(await page.$('[data-delivery-question][value="saved-only"]'));
  await page.locator('[data-delivery-send="saved-di"]').click();await notice('Connection interrupted');
  assert.equal(posts[0].body.policy,undefined);

  await page.focus(currentSelector);await page.keyboard.press('Enter');await page.waitForSelector(currentSelector+'[aria-pressed="true"]');
  assert.equal(await page.$('[data-delivery-question][value="saved-only"]'),null);
  assert.equal(await page.$eval('[data-delivery-question][value="blocked-current"]',e=>e.disabled),true);
  const send=width===390?'[data-delivery-send-all]':'[data-delivery-send-selected]';
  const prepare=async()=>{
   if(width!==390)await page.locator('[data-delivery-select-all]').click();
   await page.locator('[data-delivery-confirm-fresh]').click();
  };
  if(width!==390)await page.locator('[data-delivery-select-all]').click();
  await page.locator(send).click();await notice('Confirm the fresh paid assessment');assert.equal(posts.length,1);
  await prepare();await page.locator(send).click();await notice('Connection interrupted');
  assert.notEqual(posts[1].body.operation,posts[0].body.operation);
  assert.equal(await page.$eval('[data-delivery-confirm-fresh]',e=>e.checked),false);
  await prepare();await page.locator(send).click();await page.waitForSelector('[data-delivery-publish]');
  assert.deepEqual(posts[2],posts[1]);
  assert.deepEqual(posts[2].body,{operation,evidenceHash,questionIds:['saved-di'],policy:'current',confirmFresh:true,autoPublish:false});
  assert.equal(await page.$eval(currentSelector,e=>e.getAttribute('aria-pressed')),'true');
  const review=await page.$eval('[data-azure-panel]',e=>e.textContent);
  assert.match(review,/Current scoring reassessment/);assert.match(review,/Original marks → reassessed marks/);
  assert.match(review,/Content 4 → 5.*Pronunciation 3\/5 → 4\/5.*Fluency 2\/5 → 5\/5/);assert.match(review,/70 → 76/);
  await page.locator('[data-delivery-publish]').click();await notice('Confirm replacement of the published marks first.');assert.equal(posts.length,3);
  await require('node:fs/promises').mkdir('.cache',{recursive:true});
  await page.screenshot({path:'.cache/admin-azure-review-current-'+(width===390?'mobile':'desktop')+'.png',fullPage:true});
  await page.locator('[data-delivery-confirm]').click();await page.locator('[data-delivery-publish]').click();await notice('Replacement scores published.');
  assert.deepEqual(posts[3],{pathname:route+'/delivery/publish',body:{operation,confirmPublish:true}});
  assert.equal(await page.$eval('#fullMockRecoveryPanel',e=>e.scrollWidth<=e.clientWidth+1),true);assert.deepEqual(errors,[]);
  await page.close();
 }
});

test('Renewal reminder opens once per sign-in and uses the updated expiry', { timeout: 60000 }, async t => {
 const f = await fixture(t);
 const username = 'renewal-browser', password = 'Synthetic-pass-123';
 await f.request('/api/auth/register', { username, password, email: username + '@example.test' });
 const today = Date.parse(new Date(Date.now() + 10 * 3600000).toISOString().slice(0, 10));
 const setExpiry = async days => {
  const expiresOn = new Date(today + days * 86400000).toISOString().slice(0, 10);
  assert.equal((await f.request('/api/admin/access-dates', { username, startsOn: null, expiresOn }, null, true)).status, 200);
 };
 await setExpiry(7);
 const browser = await puppeteer.launch({ headless: true, ...(process.env.FULL_MOCK_TEST_CHROME_PATH ? { executablePath: process.env.FULL_MOCK_TEST_CHROME_PATH } : {}) });
 t.after(() => browser.close());
 const page = await browser.newPage();
 await page.setViewport({ width: 320, height: 800 });
 await isolateBrowserRequests(page, f.base);
 await page.goto(f.base);
 const ready = () => page.waitForFunction(() =>
  document.getElementById('appShell')?.style.display === 'grid' &&
  document.getElementById('loadingVeil')?.classList.contains('hidden'));
 async function signIn() {
  await page.waitForSelector('#loginUsername', { visible: true });
  await page.$eval('#loginUsername', input => { input.value = ''; });
  await page.type('#loginUsername', username);
  await page.type('#loginPassword', password);
  await page.click('#loginSubmitBtn');
 }
 const dialog = '#portal-renewal-dialog';
 await signIn();
 await page.waitForSelector(dialog + '[open]');
 assert.equal(await page.$eval('#portal-renewal-tag', el => el.textContent), 'Renewal reminder');
 assert.equal(await page.$eval(dialog + ' a', el => el.href), 'https://iptbrisbane.com.au/contact-us/');
 assert.ok(await page.$eval(dialog, el => {
  const box = el.getBoundingClientRect();
  return box.left >= 0 && box.right <= innerWidth && el.contains(document.activeElement);
 }));
 await page.click(dialog + ' button');
 await page.waitForSelector(dialog + '[open]', { hidden: true });
 await page.evaluate(() => switchSection('progress'));
 assert.equal(await page.$(dialog + '[open]'), null);
 await page.reload();
 await ready();
 assert.equal(await page.$(dialog + '[open]'), null);
 const blockRenewalStorage = () => {
  const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
   if (this === sessionStorage && key === 'pte_login_renewal') {
    throw new DOMException('Simulated storage quota', 'QuotaExceededError');
   }
   return setItem.call(this, key, value);
  };
 };
 await page.evaluateOnNewDocument(blockRenewalStorage);
 await page.evaluate(blockRenewalStorage);
 await page.evaluate(() => signOut());
 await signIn();
 await page.waitForSelector(dialog + '[open]');
 assert.equal(await page.evaluate(() => history.state?.pte_login_renewal), undefined);
 await page.keyboard.press('Escape');
 await page.waitForSelector(dialog + '[open]', { hidden: true });
 await page.reload();
 await ready();
 assert.equal(await page.$(dialog + '[open]'), null);
 await page.evaluate(() => signOut());
 await setExpiry(10);
 await signIn();
 await ready();
 assert.equal(await page.$(dialog + '[open]'), null);
});
