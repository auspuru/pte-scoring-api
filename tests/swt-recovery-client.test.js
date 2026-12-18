'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const create=require('../public/swt-recovery');
const answer={assessmentId:'test-id',passageId:1,text:'Synthetic answer',createdAt:'2026-12-18T00:00:00Z'};
const active={...answer,status:'recovering',retryable:false,reason:'transport'};
const held={...answer,status:'held',retryable:true,reason:'transport'};
function fixture(t,overrides={}) {
  const data={user:{owner:'first',token:'token'},remote:[],events:0,retries:[],synced:0};
  const client=create({session:()=>data.user,list:async()=>data.remote,
    changed:()=>data.events++,sync:async()=>{data.synced++;return true;},
    retry:r=>data.retries.push(r),...overrides});
  t.after(()=>client.reset());
  return {client,data};
}
test('SWT receipt survives a lost foreground request and stays visible until the result syncs',async t=>{
  let saved=false;
  const {client,data}=fixture(t,{sync:async()=>saved});
  client.note(answer,active);
  assert.equal(await client.refresh(),false);
  assert.deepEqual(client.outstanding(),[active]);
  saved=true;
  assert.equal(await client.refresh(),true);
  assert.deepEqual(client.outstanding(),[]);
  assert.equal(data.events,2);
});
test('Outstanding responses reload for their owner and only held retryable work can be requested',async t=>{
  const {client,data}=fixture(t);
  data.remote=[active];
  await client.ready();
  client.retry(answer.assessmentId);
  assert.equal(data.retries.length,0);
  data.remote=[held];
  await client.refresh();
  client.retry(answer.assessmentId);
  assert.deepEqual(data.retries,[held]);
  data.user={owner:'second',token:'second-token'};
  client.retry(answer.assessmentId);
  assert.deepEqual(client.outstanding(),[]);
  assert.equal(data.retries.length,1);
});
test('A stale list cannot remove a newly accepted job or cross a session switch',async t=>{
  let finish;
  const {client,data}=fixture(t,{list:()=>new Promise(r=>{finish=r;})});
  const request=client.ready();
  client.note(answer,active);
  finish([]);
  assert.equal(await request,false);
  assert.equal(client.outstanding().length,1);
  const second=client.refresh();
  data.user.token='replacement';
  finish([held]);
  assert.equal(await second,false);
  assert.deepEqual(client.outstanding(),[]);
});
test('Aborted list request does not block later refreshes or release a held job',async t=>{
  let calls=0;
  const {client}=fixture(t,{timeout:10,list:()=>++calls===1 ? new Promise(()=>{}) : Promise.resolve([held])});
  assert.equal(await client.ready(),false);
  assert.equal(await client.ready(),true);
  assert.deepEqual(client.outstanding(),[held]);
});
