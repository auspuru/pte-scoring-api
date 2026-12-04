'use strict';

const assert=require('node:assert/strict');
const test=require('node:test');
const {createAdapters}=require('../full-mock/adapters');
const {STRICT_VERSION}=require('../speaking-delivery');
const {AZURE_CONTENT_V2}=require('../speaking-fluency');
const {mkdtemp,rm}=require('node:fs/promises');
const {tmpdir}=require('node:os');
const {join}=require('node:path');
const {randomUUID}=require('node:crypto');

test('Full Mock keeps the completed Azure receipt when OpenAI rejects Content',async()=>{
  const recording={hash:'saved-hash',mime:'audio/webm',data:'c2F2ZWQgYXVkaW8='};
  const q={type:'di'};
  const response={sealed:true,segments:[{chunkCount:1}]};
  let azureCalls=0;
  const adapter=createAdapters({
    transcribe:()=>assert.fail('This task has no separate transcription stage'),
    gradePearsonContent:async()=>{throw Object.assign(Error('Rejected'),{providerStatus:429,providerCode:'insufficient_quota'});},
    assessNativeDelivery:async (audio,options)=>{
      azureCalls++;
      assert.equal(audio,recording);
      assert.equal(options.nativeFeedback,true);
      return {deliveryProvider:'azure-speech-pronunciation',pronunciation:{raw:90,score:4},fluency:{raw:80,score:3},
        nativeFeedback:{locale:'en-US',accuracy:90,fluency:80,prosody:73,monotone:true}};
    }
  });
  const options={recording,fluencyPolicy:AZURE_CONTENT_V2,savedDelivery:STRICT_VERSION,nativeAzureFeedback:true};
  const first=await adapter.assess(q,response,options);
  assert.equal(first.reason,'content-unavailable');
  assert.equal(first.stages.content.providerCode,'insufficient_quota');
  assert.equal(first.stages.nativeAzure.value.nativeFeedback.prosody,73);
  const second=await adapter.assess(q,response,{...options,run:2,previous:first.stages});
  assert.deepEqual(second.stages.nativeAzure,first.stages.nativeAzure);
  assert.equal(azureCalls,1);
});

for(const trigger of ['background scan','staff retry','setup recovery'])test(`A legacy Speaking Mock fills only its missing trait after ${trigger}`,async t=>{
  const {createMockJobs,identity}=require('../speaking-mock-jobs');
  const {createStore}=require('../writing-lab-store');
  const {hash}=require('../scoring-jobs');
  const {EVIDENCE_DELIVERY_V3}=require('../speaking-delivery');
  const {SINGLE_REVIEW_V2}=require('../speaking-pearson-content');
  const directory=await mkdtemp(join(tmpdir(),'native-speaking-recovery-'));
  const store=createStore(null,directory,{table:'speaking_mock_attempts'});
  const original=Buffer.from('Saved recording bytes');
  const recording={hash:hash(original),data:original.toString('base64'),mime:'audio/webm'};
  const question={id:'rs1',type:'rs',text:'The autumn rain has finally arrived.'};
  const content={version:SINGLE_REVIEW_V2,recordingHash:recording.hash,total:3,maximum:3,
    transcript:question.text,contentReview:{marks:[3]},scoringMode:'ai'};
  const pronunciation={score:3,maximum:5,raw:80};
  const azure={status:'assessed',recordingHash:recording.hash,deliveryProvider:'azure-speech-pronunciation',
    pronunciation,fluency:{score:null,maximum:5},deliveryEvidence:{sufficient:true}};
  const response={recording,content,transcript:question.text,transcriptionStatus:'assessed',azure};
  const attempt={id:randomUUID(),paperId:'paper-1',status:'submitted',questions:[question],index:1,questionCount:1,
    responses:[response],assessmentProfile:{mode:'progressive-v1',fluencyPolicy:AZURE_CONTENT_V2,deliveryBandPolicy:EVIDENCE_DELIVERY_V3}};
  let nativeCalls=0;
  const jobs=createMockJobs({directory,store,transcribe:()=>assert.fail('Reuse transcript'),
    gradePearsonContent:()=>assert.fail('Reuse Content'),assessAzure:()=>assert.fail('Use the whole saved recording'),
    assessNativeAzure:async(audio,options)=>{
      nativeCalls++;
      assert.deepEqual(Buffer.from(audio.data,'base64'),original);
      assert.equal(options.bandPolicy,EVIDENCE_DELIVERY_V3);
      return {...azure,pronunciation:{score:5,maximum:5,raw:99},fluency:{score:4,maximum:5,raw:93},
        nativeFeedback:{locale:'en-US',accuracy:99,fluency:93,prosody:72,monotone:false}};
    }});
  t.after(async()=>{await jobs.stop();await rm(directory,{recursive:true,force:true});});
  await store.update('student',attempt.id,()=>attempt);
  const id=identity(attempt,0);
  const setupRecovery=trigger==='setup recovery';
  await jobs.jobs.enqueue({id,owner:'student',groupId:attempt.id,inputHash:hash({recording:recording.hash,question}),data:{
    index:0,recordingHash:recording.hash,questionHash:hash(question),fluencyPolicy:AZURE_CONTENT_V2,patch:{},
    nativeAzureStarted:setupRecovery,
    repairs:[{operation:setupRecovery?'native-azure-recovery-v2':'native-azure-recovery-v1',stages:['azure'],at:1}],
    stages:{azure:{status:'needs_attention',attempts:3,...(setupRecovery?{failure:'provider'}:{
      failure:'validation',detail:{code:'confirmed_delivery_validation',traits:['fluency']}})}}}});
  const held=await jobs.jobs.claim();
  await jobs.jobs.save(held,held.data,{status:'needs_attention'});
  const diagnostics=await jobs.diagnostics('student',attempt.id);
  assert.equal(diagnostics.jobs[0].nativeRecoveryEligible,true);
  if(trigger==='staff retry')await jobs.repair('student',attempt.id,{mode:'native-azure-recovery-v1',jobId:id});
  else await jobs.ensure('student',attempt);
  await jobs.wait();
  const saved=await store.get('student',attempt.id);
  assert.equal(saved.assessment.status,'ready');
  assert.deepEqual(saved.responses[0].azure.pronunciation,pronunciation);
  assert.equal(saved.responses[0].azure.fluency.score,4);
  assert.equal(saved.responses[0].azureNativeDiagnostics.prosody,72);
  assert.deepEqual(saved.responses[0].content,content);
  await jobs.ensure('student',saved);
  await jobs.wait();
  assert.equal(nativeCalls,1);
});
