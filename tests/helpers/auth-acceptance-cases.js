'use strict';
const assert=require('node:assert/strict');
const account=(username,password='Original-pass-123')=>({username,password,email:username+'@example.test'});
async function acceptance(t,f){
 const alice=(await f.request('/api/auth/register',account('auth-alice'))).body,bob=(await f.request('/api/auth/register',account('auth-bob'))).body;
 await t.test('Portal access dates persist, protect all old sessions and preserve saved work',async()=>{
   const username='auth-dates',student=(await f.request('/api/auth/register',account(username))).body;
   const route='/api/admin/access-dates',today=new Date(Date.now()+10*3600000).toISOString().slice(0,10);
   const day=offset=>new Date(Date.parse(today+'T00:00:00Z')+offset*86400000).toISOString().slice(0,10);
   const setting={username:' AUTH-DATES ',startsOn:day(1),expiresOn:day(2)};
   await f.request('/api/sync/'+username,{essayDraft:{essayText:'Retained draft',updatedAt:Date.now()}},student.token);
   const saved=(await f.request('/api/sync/'+username,undefined,student.token)).body.data;
   assert.equal((await f.request(route,setting)).status,403);
   assert.equal((await f.request(route,setting,student.token)).status,403);
   for(const invalid of [{...setting,expiresOn:'2026-02-30'},{...setting,expiresOn:day(0)},{...setting,startsOn:[]},{username}])assert.equal((await f.request(route,invalid,null,true)).status,400);
   assert.equal((await f.request(route,{...setting,username:'missing-login'},null,true)).status,404);
   const updated=await f.request(route,setting,null,true);assert.equal(updated.status,200);assert.equal(updated.body.portalAccess.status,'scheduled');
   assert.equal((await f.request('/api/auth/login',account(username))).body.code,'PORTAL_ACCESS_SCHEDULED');
   for(const path of ['/api/sync/'+username,'/api/auth/check/'+username,'/api/speaking-access','/api/full-mocks/catalog'])assert.equal((await f.request(path,undefined,student.token)).status,403,path);
   assert.equal((await f.request('/api/grade',{text:'A saved response'},student.token)).status,403);
   assert.equal((await f.request('/api/essay/grade',{essay:'A saved response'},student.token)).status,403);
   await f.clock(Date.parse(day(1)+'T00:00:00+10:00')-Date.now()+1000);
   assert.equal((await f.request('/api/sync/'+username,undefined,student.token)).status,200);
   await f.clock(0);
   assert.equal((await f.request(route,{username,startsOn:null,expiresOn:today},null,true)).status,200);
   assert.equal((await f.request('/api/sync/'+username,undefined,student.token)).status,200,'The expiry day is included');
   await f.clock(Date.parse(day(1)+'T00:00:00+10:00')-Date.now()+1000);
   assert.equal((await f.request('/api/sync/'+username,undefined,student.token)).body.code,'PORTAL_ACCESS_EXPIRED');
   const login=(await f.request('/api/auth/login',account(username))).body;assert.equal(login.success,false);assert.equal(login.token,undefined);assert.match(login.error,/expired/);
   await f.clock(0);
   const users=(await f.request('/api/admin/users',undefined,null,true)).body;
   assert.equal(users.find(u=>u.username===username).portalAccess.expiresOn,today);
   assert.equal(users.find(u=>u.username==='auth-alice').portalAccess.expiresOn,null);
   await f.request(route,{username,startsOn:'',expiresOn:''},null,true);
   assert.deepEqual((await f.request('/api/sync/'+username,undefined,student.token)).body.data,saved);
   assert.equal((await f.request('/api/auth/login',account(username))).body.success,true);
   await f.request('/api/admin/block-user',{username,blocked:true},null,true);
   await f.request(route,{username,startsOn:null,expiresOn:day(3)},null,true);
   assert.equal((await f.request('/api/sync/'+username,undefined,student.token)).status,403,'Editing dates cannot unblock an account');
 });
 await t.test('Renewal reminders use the current expiry and only appear on the four reminder days', async () => {
   const username = 'renewal-api';
   await f.request('/api/auth/register', account(username));
   const today = Date.parse(new Date(Date.now() + 10 * 3600000).toISOString().slice(0, 10));
   for (const daysLeft of [7, 6, 3, 2, 1, 0, null]) {
     const expiresOn = daysLeft === null ? null : new Date(today + daysLeft * 86400000).toISOString().slice(0, 10);
     const updated = await f.request('/api/admin/access-dates', { username, startsOn: null, expiresOn }, null, true);
     assert.equal(updated.status, 200);
     const { body } = await f.request('/api/auth/login', account(username));
     assert.equal(body.success, true);
     assert.deepEqual(body.renewalReminder, [7, 3, 2, 1].includes(daysLeft) ? { expiresOn, daysLeft } : undefined);
   }
 });
 await t.test('AUTH-03: an outgoing profile write cannot collide with the next account sign-in',async()=>{for(let i=0;i<8;i++){const results=await Promise.all([f.request('/api/sync/auth-bob',{summaries:{'1':{text:'Outgoing draft '+i,timestamp:new Date().toISOString()}}},bob.token),f.request('/api/auth/login',{username:'auth-alice',password:'Original-pass-123'})]);for(const result of results){assert.equal(result.status,200);assert.equal(result.body.success,true);}}assert.equal((await f.request('/api/sync/auth-bob',undefined,bob.token)).body.data.summaries['1'].text,'Outgoing draft 7');});
 await t.test('AUTH-08: profile reads reject anonymous and another account',async()=>{assert.equal((await f.request('/api/sync/auth-alice')).status,401);assert.equal((await f.request('/api/sync/auth-alice',undefined,bob.token)).status,403);});
 await t.test('AUTH-02: reject malformed fields and a duplicate account',async()=>{for(const body of [{}, {username:[],password:'Password123',email:'a@example.test'}, {...account('badpass'),password:[]}, account('u'.repeat(101)),account('oversized','a'.repeat(1025)),{...account('invalidmail'),email:'not-an-email'}])assert.equal((await f.request('/api/auth/register',body)).status,400);assert.equal((await f.request('/api/auth/register',account('auth-alice','Other-pass-123'))).body.success,false);});
 await t.test('AUTH-02: racing duplicate registrations create exactly one account',async()=>{const results=await Promise.all(['First-pass-123','Other-pass-123'].map(password=>f.request('/api/auth/register',account('auth-racing',password))));assert.equal(results.filter(r=>r.body.success).length,1);});
 await t.test('AUTH-05: password changes revoke old sessions and renew the current session',async()=>{
   assert.equal((await f.request('/api/auth/change-password',{oldPassword:'wrong',newPassword:'Replacement-123'},alice.token)).body.success,false);
   assert.equal((await f.request('/api/sync/auth-alice',undefined,alice.token)).status,200,'A rejected change cannot revoke sessions');
   const changed=await f.request('/api/auth/change-password',{oldPassword:'Original-pass-123',newPassword:'Replacement-123'},alice.token);
   assert.equal(changed.body.success,true);assert(changed.body.token);
   assert.equal((await f.request('/api/auth/login',{username:'auth-alice',password:'Original-pass-123'})).body.success,false);
   assert.equal((await f.request('/api/auth/login',{username:'auth-alice',password:'Replacement-123'})).body.success,true);
   for(const path of ['/api/sync/auth-alice','/api/auth/check/auth-alice','/api/full-mocks/catalog'])assert.equal((await f.request(path,undefined,alice.token)).status,401,path);
   alice.token=changed.body.token;assert.equal((await f.request('/api/sync/auth-alice',undefined,alice.token)).status,200);
 });
 await t.test('AUTH-06: a delivered reset token is single use, even concurrently',async()=>{await f.request('/api/auth/email-reset/request',{identifier:'auth-alice'});const token=new URL((await f.mail()).text.match(/https?:\/\/\S+/)[0]).searchParams.get('reset');const results=await Promise.all([1,2].map(i=>f.request('/api/auth/email-reset/complete',{token,newPassword:'Reset-password-'+i})));assert.equal(results.filter(r=>r.body.success).length,1);assert.equal((await f.request('/api/auth/email-reset/complete',{token,newPassword:'Repeated-pass-123'})).status,400);assert.equal((await f.request('/api/auth/reset-password',{})).status,410);assert.equal((await f.request('/api/sync/auth-alice',undefined,alice.token)).status,401);alice.token=(await f.request('/api/auth/login',{username:'auth-alice',password:'Reset-password-'+(results[0].body.success?1:2)})).body.token;assert(alice.token);});
 await t.test('Administrative resets revoke existing sessions',async()=>{
   const username='auth-admin-reset',student=(await f.request('/api/auth/register',account(username))).body;
   await f.request('/api/sync/'+username,{essayDraft:{essayText:'Preserved response',updatedAt:Date.now()}},student.token);
   assert.equal((await f.request('/api/admin/reset-password',{username,newPassword:'Admin-reset-123'},null,true)).body.success,true);
   assert.equal((await f.request('/api/sync/'+username,undefined,student.token)).status,401);
   const renewed=(await f.request('/api/auth/login',{username,password:'Admin-reset-123'})).body;
   assert.equal((await f.request('/api/sync/'+username,undefined,renewed.token)).body.data.essayDraft.essayText,'Preserved response');
 });
 await t.test('Legacy session tokens remain valid until their account credentials change',async()=>{
   const crypto=require('node:crypto'),username='auth-legacy-session';await f.request('/api/auth/register',account(username));
   const payload=username+'|'+(Date.now()+30*86400000),secret=crypto.createHash('sha256').update('session:isolated-auth-test-session').digest();
   const token=Buffer.from(payload).toString('base64')+'.'+crypto.createHmac('sha256',secret).update(payload).digest('hex');
   assert.equal((await f.request('/api/sync/'+username,undefined,token)).status,200);
   await f.request('/api/admin/reset-password',{username,newPassword:'Revoked-legacy-123'},null,true);
   assert.equal((await f.request('/api/sync/'+username,undefined,token)).status,401);
 });
 await t.test('AUTH-06: expired and malformed reset tokens cannot change a password',async()=>{await f.request('/api/auth/email-reset/request',{identifier:'auth-bob'});const token=new URL((await f.mail()).text.match(/https?:\/\/\S+/)[0]).searchParams.get('reset');await f.clock(16*60*1000);assert.equal((await f.request('/api/auth/email-reset/complete',{token,newPassword:'Expired-pass-123'})).status,400);await f.clock(0);assert.equal((await f.request('/api/auth/email-reset/complete',{token:token.split('.')[0]+'.'+'é'.repeat(64),newPassword:'Bad-token-pass-123'})).status,400);});
 await t.test('AUTH-04/08: expired and malformed sessions receive safe denial',async()=>{await f.clock(31*24*60*60*1000);assert.equal((await f.request('/api/sync/auth-alice',undefined,alice.token)).status,401);await f.clock(0);const invalid=alice.token.split('.')[0]+'.'+'é'.repeat(64);assert.equal((await f.request('/api/sync/auth-alice',undefined,invalid)).status,401);assert.equal((await f.request('/api/essay/grade',{question:'A question',essay:'A response'})).status,401);});
 await t.test('AUTH-07: private recording access follows account blocking immediately',async()=>{
   await f.request('/api/admin/speaking-access',{username:'auth-bob',enabled:true},null,true);
   const id=require('node:crypto').randomUUID();await f.request('/api/speaking/attempts',{id,questionId:'ra-1'},bob.token);
   const uploaded=await fetch(f.base+'/api/speaking/attempts/'+id+'/recording',{method:'POST',headers:{'Content-Type':'audio/webm','x-session-token':bob.token},body:Buffer.alloc(256,1)});assert.equal(uploaded.status,200);
   assert.equal((await fetch(f.base+'/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':bob.token}})).status,200);assert.equal((await fetch(f.base+'/api/speaking/attempts/'+id+'/recording')).status,401);assert.equal((await fetch(f.base+'/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':alice.token}})).status,403);
   await f.request('/api/admin/block-user',{username:'auth-bob',blocked:true},null,true);
   assert.equal((await fetch(f.base+'/api/speaking/attempts/'+id+'/recording',{headers:{'x-session-token':bob.token}})).status,403);
   assert.equal((await f.request('/api/essay/grade',{question:'A question',essay:'A response'},bob.token)).status,403);await f.request('/api/admin/delete-user',{username:'auth-bob'},null,true);assert.equal((await fetch(f.base+'/api/speaking/attempts/'+id+'/recording?token='+encodeURIComponent(bob.token))).status,403);await f.request('/api/auth/register',account('auth-bob'));assert.equal((await f.request('/api/sync/auth-bob',undefined,bob.token)).status,403,'A recreated username cannot reactivate the original token');
 });
 await t.test('AUTH-07: blocking denies old profile tokens and deleting cannot recreate data',async()=>{await f.request('/api/admin/block-user',{username:'auth-bob',blocked:true},null,true);assert.equal((await f.request('/api/sync/auth-bob',undefined,bob.token)).status,403);assert.equal((await f.request('/api/sync/auth-bob',{essayDraft:{essayText:'must not save',updatedAt:Date.now()}},bob.token)).status,403);await f.request('/api/admin/delete-user',{username:'auth-bob'},null,true);assert.equal((await f.request('/api/sync/auth-bob',undefined,bob.token)).status,403);});
}
module.exports={acceptance};
