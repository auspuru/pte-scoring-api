'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {expiry,fulfill}=require('../portal-billing');
const {fixture}=require('./helpers/auth-server');
test('Paid days include activation day and preserve unexpired days',()=>{
  assert.equal(expiry('week',null,'2026-12-14'),'2026-12-20');
  assert.equal(expiry('fortnight','2026-12-20','2026-12-14'),'2027-01-03');
  assert.equal(expiry('month','2026-11-30','2026-12-14'),'2027-01-13');
  assert.equal(expiry('month',null,'2028-01-31'),'2028-02-29');
});
test('No activation for unpaid or wrong-currency events',async()=>{
  for(const session of [{payment_status:'unpaid',currency:'aud'},{payment_status:'paid',currency:'usd'}])
    await fulfill({connect:()=>assert.fail()}, {...session,mode:'payment'});
});
test('Only admins can create accounts directly and expiry is required',async t=>{
  const f=await fixture(t),account={username:'billing-test',password:'Test-pass-123',email:'billing@example.test'};
  assert.equal((await f.request('/api/auth/register',account)).status,403);
  const path='/api/admin/create-account';
  assert.equal((await f.request(path,account)).status,403);
  assert.equal((await f.request(path,account,null,true)).status,400);
  const expiresOn='2099-11-30';
  assert.equal((await f.request(path,{...account,expiresOn},null,true)).status,201);
  assert.equal((await f.request('/api/admin/access-dates',{username:account.username,startsOn:null,expiresOn:null},null,true)).body.success,false);
  const {body}=await f.request('/api/auth/login',account);
  assert.ok(body.token);
  assert.equal((await f.request('/api/portal/access',undefined,body.token)).body.expiresOn,expiresOn);
  assert.equal((await f.request('/api/portal/checkout',{...account,plan:'week'})).status,503);
});
