'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),{parseHTML}=require('linkedom');
const {mount,canRepair}=require('../public/admin-mock-recovery');
const id='006d4971-2ad3-4f14-8e2a-0ea3ed450bdd';
const diagnostic=()=>({owner:'student name',attemptId:id,status:'delayed',ready:false,accountedFor:26,total:27,jobs:[{id:'job',index:19,status:'needs_attention',stages:{content:{status:'needs_attention',code:'validation'},azure:{status:'ready'}}}]});
test('Recovery offers only held stages and blocks uncertain, protected and running work',()=>{
 const j=diagnostic().jobs[0];assert.equal(canRepair(j,'content',j.stages.content),true);
 for(const code of ['academy_transport','uncertain_provider_outcome',401,403,'invalid_api_key'])assert.equal(canRepair(j,'content',{status:'needs_attention',code}),false);
 assert.equal(canRepair({...j,exclusion:{note:'excluded'}},'content',j.stages.content),false);
 assert.equal(canRepair({...j,status:'running'},'content',j.stages.content),false);
 assert.equal(canRepair(j,'azure',j.stages.azure),false);
});
test('Recovery binds owner/attempt/stage and reuses an operation after an interrupted response',async()=>{
 const {document}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host'),requests=[];
 const ui=mount(host,{username:'student name',operationId:()=> 'one-operation',request:async(path,body)=>{requests.push({path,body});if(body)throw Error('Connection interrupted');return diagnostic();}});
 const input=host.querySelector('input');input.value=id;await ui.inspect();
 assert.equal(host.querySelectorAll('[data-mock-job]').length,1);
 for(let i=0;i<2;i++)await host.querySelector('[data-mock-diagnostics]').onclick({target:host.querySelector('[data-mock-job]')});
 assert.equal(requests[0].path,'/api/admin/speaking-mocks/student%20name/'+id+'/scoring');
 assert.deepEqual(requests[1].body,{jobId:'job',stage:'content',operation:'staff:one-operation',acknowledgeUncertain:false});assert.deepEqual(requests[2].body,requests[1].body);
 input.value='another';input.oninput();assert.equal(host.querySelectorAll('[data-mock-job]').length,0);
 await ui.inspect();assert.equal(requests.length,3);
});
test('An explicit final unreached-question exclusion retains its operation and verifies preserved evidence',async()=>{
 const {document}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host'),requests=[];
 const before={...diagnostic(),owner:'alice',status:'incomplete',inputsHash:'input',confirmedHash:'marks',jobs:[],deadlineRelease:{eligible:true,number:27,questionId:'rts-2',evidenceHash:'a'.repeat(64)}};let fail=true;
 const ui=mount(host,{username:'alice',operationId:()=> 'deadline-operation',request:async(path,body)=>{requests.push({path,body});if(!body)return before;if(fail)throw Error('Connection interrupted');return {...before,ready:true,status:'ready',accountedFor:27,deadlineRelease:{eligible:false}};}});
 host.querySelector('[data-mock-attempt]').value=id;await ui.inspect();const details=host.querySelector('[data-mock-diagnostics]');
 await details.onclick({target:host.querySelector('[data-mock-deadline-release]')});assert.equal(requests.length,1);
 host.querySelector('[data-mock-deadline-confirm]').checked=true;
 await details.onclick({target:host.querySelector('[data-mock-deadline-release]')});fail=false;await details.onclick({target:host.querySelector('[data-mock-deadline-release]')});
 assert.deepEqual(requests[1],requests[2]);assert.equal(requests[1].body.mode,'release-deadline');assert.equal(requests[1].body.questionId,'rts-2');assert.equal(requests[1].body.confirmInstructorExclusion,true);assert.equal(requests[1].body.acknowledgeUncertain,undefined);assert.match(host.querySelector('[data-mock-notice]').textContent,/26 assessed and 1 excluded/);
});
test('Timeout zero publication needs its own confirmation and reuses the operation after a lost response',async()=>{
 const {document}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host'),requests=[];
 const before={...diagnostic(),owner:'alice',inputsHash:'saved-input',confirmedHash:'saved-marks',jobs:[],deadlineScore:{eligible:true,zeroCount:10,assessedCount:17,evidenceHash:'a'.repeat(64),questions:Array.from({length:10},(_,i)=>({number:18+i}))}};let interrupted=true;
 const ui=mount(host,{username:'alice',operationId:()=> 'zero-publication',request:async(path,body)=>{requests.push({path,body});if(!body)return before;if(interrupted)throw Error('Connection interrupted');return {...before,ready:true,accountedFor:27,deadlineScore:{...before.deadlineScore,eligible:false,published:true}};}});
 host.querySelector('[data-mock-attempt]').value=id;await ui.inspect();const details=host.querySelector('[data-mock-diagnostics]');
 await details.onclick({target:host.querySelector('[data-mock-zero-publish]')});assert.equal(requests.length,1);
 host.querySelector('[data-mock-zero-confirm]').checked=true;await details.onclick({target:host.querySelector('[data-mock-zero-publish]')});interrupted=false;await details.onclick({target:host.querySelector('[data-mock-zero-publish]')});
 assert.deepEqual(requests[1],requests[2]);assert.equal(requests[1].body.mode,'score-deadline');assert.equal(requests[1].body.confirmDeadlineZeros,true);assert.match(host.querySelector('[data-mock-notice]').textContent,/10 timed-out, unattempted questions count as zero/);
});

test('Speaking Mock recording controls load the exact saved question for playback',async()=>{
 const {document}=parseHTML('<html><body><div id="host"></div></body></html>'),host=document.getElementById('host');
 const base='/api/admin/speaking-mocks/student%20name/'+id,requests=[];
 const ui=mount(host,{username:'student name',
  request:async path=>{
   requests.push(path);
   return path.endsWith('/recordings')?{owner:'student name',attemptId:id,usesPearsonReview:true,recordings:[{index:19,number:19,type:'di'}]}:diagnostic();
  },
  requestAudio:async path=>{requests.push(path);return new Blob(['test'],{type:'audio/webm'});}
 });
 const input=host.querySelector('[data-mock-attempt]');
 const details=host.querySelector('[data-mock-diagnostics]');
 input.value=id;
 await ui.inspect();
 await details.onclick({target:host.querySelector('[data-mock-recordings]')});
 assert.match(host.querySelector('option').textContent,/Question 19 · DI/);
 assert.equal(host.querySelectorAll('[data-mock-job]').length,1);
 assert.equal(host.querySelector('[data-delivery-load]'),null);
 host.querySelector('option').selected=true;
 await details.onclick({target:host.querySelector('[data-mock-audio]')});
 assert.deepEqual(requests,[base+'/scoring',base+'/recordings',base+'/recordings/19']);
 assert.match(host.querySelector('audio').src,/^blob:/);
 input.oninput();
 assert.equal(host.querySelector('audio'),null);
});
