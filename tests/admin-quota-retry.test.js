'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { canRepair } = require('../public/admin-mock-recovery');

test('Staff can retry a confirmed Content quota rejection only after confirming recovery', () => {
  const content = {status:'needs_attention',code:429,detail:{code:'insufficient_quota'}};
  const job = {status:'needs_attention',stages:{content}};
  const confirmed = {quotaRestored:true};
  assert.equal(canRepair(job,'content',content),false);
  assert.equal(canRepair(job,'content',content,confirmed),true);
  assert.equal(canRepair(job,'azure',content,confirmed),false);
  for (const detail of ['billing_hard_limit_reached','invalid_api_key','insufficient_quota']) {
    assert.equal(canRepair(job,'content',{...content,code:403,detail:{code:detail}},confirmed),false);
  }
  assert.equal(canRepair(job,'content',{...content,code:'uncertain_provider_outcome'},confirmed),false);
  assert.equal(canRepair({...job,recoveryScheduled:true},'content',content,confirmed),false);
  assert.equal(canRepair({...job,exclusion:true},'content',content,confirmed),false);
  assert.equal(canRepair({...job,status:'running'},'content',content,confirmed),false);
  assert.equal(canRepair(job,'content',{...content,status:'ready'},confirmed),false);
});
