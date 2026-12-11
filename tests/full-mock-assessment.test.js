'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const express = require('express');
const { loadPaper, digest } = require('../full-mock/paper');
const session = require('../full-mock/session');
const { createStore, hash } = require('../full-mock/store');
const { createEngine, configuration } = require('../full-mock/assessment');
const adapters = require('../full-mock/adapters');
const media = require('../full-mock/recording');
const { installFullMock } = require('../full-mock/api');
const paper = loadPaper();
const accessBase = require('../content/full-mock/access-compatible-sources.json');
const {AZURE_CONTENT_VERSION,AZURE_CONTENT_V2,AZURE_CONTENT_V3}=require('../speaking-fluency');
const {SINGLE_REVIEW_VERSION,SINGLE_REVIEW_V2,SINGLE_REVIEW_V3}=require('../speaking-pearson-content');
const {EVIDENCE_DELIVERY_VERSION,EVIDENCE_DELIVERY_V2,EVIDENCE_DELIVERY_V3,STRICT_VERSION}=require('../speaking-delivery');
for (const [fluencyPolicy,contentVersion,savedDelivery] of [
  [AZURE_CONTENT_VERSION,SINGLE_REVIEW_VERSION,EVIDENCE_DELIVERY_VERSION],
  [AZURE_CONTENT_V2,SINGLE_REVIEW_V2,EVIDENCE_DELIVERY_V2],
 [AZURE_CONTENT_V3,SINGLE_REVIEW_V3,EVIDENCE_DELIVERY_V2]
]) test(`Full Mock retries ${savedDelivery} without repeating confirmed ${contentVersion}`,async()=>{
  const recording={mime:'audio/wav',data:'saved-recording',hash:'fixture-audio'};
  const response={sealed:true,segments:[{chunkCount:1}]},question={type:'rs',text:'spoken answer'};
  let contentCalls=0,azureCalls=0;
  const missing=contentVersion===SINGLE_REVIEW_V2?'fluency':'pronunciation';
  const confirmed=missing==='fluency'?'pronunciation':'fluency';
  const scores={pronunciation:4,fluency:3};
  const service=adapters.createAdapters({
    transcribe:()=>assert.fail('Content reviewer supplies the transcript'),
    reviewFluency:()=>assert.fail('Azure supplies fluency'),
    gradePearsonContent:async(q,a,options)=>{
      assert.equal(options.singleReview,contentVersion);contentCalls++;
      return {version:contentVersion,recordingHash:a.hash,total:3,maximum:3,transcript:q.text,contentReview:{marks:[3]}};
    },
    assessLegacyDelivery:async(a,options)=>{
      assert.equal(a,recording);assert.equal(options.transcript,question.text);assert.equal(options.bandPolicy,savedDelivery);
      if(++azureCalls===1)return {deliveryProvider:'azure-speech-pronunciation',
        deliveryEvidence:{sufficient:true},reviewEvidence:{azure:{},praat:[]},[confirmed]:{score:scores[confirmed]}};
      assert.equal(options.previousReview.recordingHash,recording.hash);
      assert.equal(options.previousReview[confirmed].score,scores[confirmed]);
      return {deliveryProvider:'azure-speech-pronunciation',[missing]:{score:scores[missing]}};
    }
  });
  const options={recording,fluencyPolicy,savedDelivery,backgroundAssessment:true};
  const pending=await service.assess(question,response,options);
  assert.equal(pending.reason,'delivery-unavailable');
  assert.equal(pending.stages.delivery.traits[confirmed].score,scores[confirmed]);
  const ready=await service.assess(question,response,{...options,previous:pending.stages,run:2});
  assert.deepEqual(ready.scores,{content:3,pronunciation:4,fluency:3});
  const mismatched=structuredClone(pending.stages);
  mismatched.content.value.version=contentVersion===SINGLE_REVIEW_VERSION?SINGLE_REVIEW_V2:SINGLE_REVIEW_VERSION;
  const rejected=await service.assess(question,response,{...options,previous:mismatched,run:2});
  assert.equal(rejected.reason,'content-unavailable');
  assert.equal(contentCalls,1);assert.equal(azureCalls,2);
});
test('New Full Mock delivery scores one complete recording and retains Azure raw marks',async()=>{
  const recording={mime:'audio/wav',data:'saved-recording'},response={sealed:true,segments:[{chunkCount:1}]};
  let wholeCalls=0,legacyCalls=0;
  const service=adapters.createAdapters({transcribe:async()=> 'spoken answer',
    gradeSpeaking:async()=>({total:2,maximum:3}),
    assessDelivery:async value=>{wholeCalls++;assert.equal(value,recording);return {version:'continuous',pronunciation:{raw:95,score:1},fluency:{raw:91,score:1}};},
    assessLegacyDelivery:async(value,options)=>{legacyCalls++;assert.equal(value,recording);assert.equal(options.question.type,'rs');return {deliveryVersion:'chunked',pronunciation:{score:2},fluency:{score:3}};}});
  const question={type:'rs',text:'spoken answer'};
  const current=await service.assess(question,response,{recording});
  assert.deepEqual(current.scores,{content:2,pronunciation:4,fluency:4});
  assert.equal(current.stages.delivery.traits.pronunciation.raw,95);
  assert.equal(current.stages.delivery.traits.fluency.raw,91);
  assert.equal(current.stages.delivery.traits.pronunciation.version,'continuous');
  const earlier=await service.assess(question,response,{recording,legacyDelivery:true});
  assert.deepEqual(earlier.scores,{content:2,pronunciation:2,fluency:3});
  assert.deepEqual([wholeCalls,legacyCalls],[1,1]);
});
test('A pinned contextual v3 review can change Fluency and keeps its historical fallback',async()=>{
  const {SECOND_REVIEW_VERSION}=require('../speaking-fluency');
  const recording={mime:'audio/wav',data:'saved-recording'},response={sealed:true,segments:[{chunkCount:1}]};
  const question={type:'rs',text:'spoken answer'};
  const evidence=[{kind:'strength',phrase:'spoken answer',start:0,end:1,impact:''}];
  const secondReview={initialScore:5,reviewedScore:4,applied:false};
  let calls=0;
  const service=adapters.createAdapters({
    transcribe:async()=> 'spoken answer',
    gradeSpeaking:async()=>({total:2,maximum:3}),
    assessDelivery:async()=>({version:'continuous',pronunciation:{raw:95,score:1},fluency:{raw:91,score:1}}),
    reviewFluency:async (audio, context)=>{
      assert.equal(audio,recording);
      assert.equal(context.question,question);
      return ++calls===1?{score:5,model:'test-audio',durationSeconds:2,evidence,reason:'The sentence flows naturally.',coaching:'',secondReview}:null;
    }
  });
  const original=await service.assess(question,response,{recording});
  assert.equal(calls,0);
  const revised=await service.assess(question,response,{recording,fluencyPolicy:SECOND_REVIEW_VERSION});
  assert.equal(revised.scores.content,original.scores.content);
  assert.deepEqual(revised.stages.delivery.traits.pronunciation,original.stages.delivery.traits.pronunciation);
  assert.equal(revised.scores.fluency,5);
  assert.deepEqual(revised.stages.delivery.traits.fluency.evidence,evidence);
  assert.equal(revised.stages.delivery.traits.fluency.provider,'openai');
  assert.equal(revised.stages.delivery.traits.fluency.version,SECOND_REVIEW_VERSION);
  assert.equal(revised.stages.delivery.traits.fluency.azureBand,4);
  assert.equal(revised.stages.delivery.traits.fluency.azureRaw,91);
  assert.deepEqual(revised.stages.delivery.traits.fluency.secondReview,secondReview);
  assert.equal(revised.stages.delivery.traits.fluency.raw,undefined);
  const fallback=await service.assess(question,response,{recording,fluencyPolicy:SECOND_REVIEW_VERSION});
  assert.equal(calls,2);
  assert.deepEqual(fallback.stages.delivery,original.stages.delivery);
});
test('An expired Full Mock Fluency review keeps verified Content and Pronunciation and retries only Fluency',async()=>{
  const {VERSION}=require('../speaking-fluency');
  const {COMPLETION_POLICY}=require('../full-mock/aggregation');
  const question={type:'rs',text:'The last train leaves at six.'};
  const recording={mime:'audio/wav',data:'saved-recording',hash:'checked-audio'},response={sealed:true,segments:[{chunkCount:1}]};
  let contentCalls=0,reviewCalls=0;
  const service=adapters.createAdapters({
    transcribe:async()=>assert.fail('Strict audio Content does not use separate ASR.'),
    assessDelivery:async()=>assert.fail('Strict audio delivery does not use Azure.'),
    gradePearsonContent:async()=>{
      contentCalls++;
      return {version:require('../speaking-pearson-content').VERSION,recordingHash:recording.hash,total:2,maximum:3,
        transcript:question.text,pronunciation:{score:4,maximum:5,status:'scored'},
        contentReview:{marks:[2,2],pronunciationMarks:[4,4]}};
    },
    reviewFluency:async(_recording,{policyVersion})=>{
      assert.equal(policyVersion,VERSION);
      if (++reviewCalls===1) throw Object.assign(new Error('Synthetic reviewer deadline expired.'),{name:'TimeoutError'});
      return {score:5,reason:'The train time is clear.',coaching:'Keep the time with the rest of the sentence.',
        sustainedDisruption:false,evidence:[],durationSeconds:5};
    }
  });
  const result=await service.assess(question,response,{recording,fluencyPolicy:VERSION,completionPolicy:COMPLETION_POLICY});
  assert.equal(result.status,'assessed');
  assert.deepEqual(result.scores,{content:2,pronunciation:4,fluency:null});
  assert.equal(result.maximum,8);
  assert.deepEqual(result.unavailableTraits,['fluency']);
  assert.equal(result.stages.delivery.status,'partial');
  const resumed=await service.assess(question,response,{recording,previous:result.stages,run:2,fluencyPolicy:VERSION,completionPolicy:COMPLETION_POLICY});
  assert.deepEqual(resumed.scores,{content:2,pronunciation:4,fluency:5});
  assert.equal(contentCalls,1);
  assert.equal(reviewCalls,2);
});
test('Full Mock source pins retain earlier Fluency policies and select strict Azure delivery for new snapshots',async t=>{
  const {VERSION,SECOND_REVIEW_VERSION,MEASUREMENTS_VERSION,LEGACY_VERSION,AZURE_CONTENT_VERSION}=require('../speaking-fluency');
  const {EVIDENCE_DELIVERY_VERSION}=require('../speaking-delivery');
  const {contextualFluencyBaseline,praatFluencyBaseline,fluencySecondReviewBaseline,quickRecoveryFluencyBaseline,summaryHighlightsBaseline,singleReviewAzureBaseline,naturalPauseBaseline,speakingVersionBaseline,deliveryActivationBaseline,backgroundDeadlineBaseline,rtsPracticeScoringBaseline,sharedDeliveryReplayBaseline,strictAzureDeliveryBaseline}=require('./helpers/sst-coaching-baseline');
  for (const [policy, historical] of [
    [undefined,contextualFluencyBaseline],
    [LEGACY_VERSION,praatFluencyBaseline],
    [MEASUREMENTS_VERSION,fluencySecondReviewBaseline],
    [SECOND_REVIEW_VERSION,quickRecoveryFluencyBaseline],
    [VERSION,summaryHighlightsBaseline],
    [VERSION,singleReviewAzureBaseline],
    [AZURE_CONTENT_VERSION,naturalPauseBaseline],
    [AZURE_CONTENT_VERSION,speakingVersionBaseline],
    [AZURE_CONTENT_VERSION,deliveryActivationBaseline],
    [AZURE_CONTENT_VERSION,backgroundDeadlineBaseline],
    [AZURE_CONTENT_VERSION,rtsPracticeScoringBaseline],
    [AZURE_CONTENT_VERSION,sharedDeliveryReplayBaseline],
    [AZURE_CONTENT_VERSION,strictAzureDeliveryBaseline],
    [AZURE_CONTENT_VERSION,null]
  ]) {
    const policies=[],essayPolicies=[];
    const f=await fixture(t,{adapters:{assess:async(q,response,options)=>{
      if(q.type==='ra')policies.push([options.fluencyPolicy,options.legacyDelivery,options.savedDelivery]);
      if(q.type==='essay')essayPolicies.push(options.singleEssayReview);
      return full(q);
    }}});
    const snapshot=historical?historical(f.engine.snapshot):f.engine.snapshot;
    await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(snapshot);return state;});
    await f.engine.request('alice',f.id);await f.engine.drain();
    assert.equal((await f.engine.results('alice',f.id)).ready,true);
    const recent=[null,backgroundDeadlineBaseline,rtsPracticeScoringBaseline,sharedDeliveryReplayBaseline,strictAzureDeliveryBaseline].includes(historical);
    const deliveryVersion = !historical ? STRICT_VERSION : historical === strictAzureDeliveryBaseline ? EVIDENCE_DELIVERY_V3
      : recent ? EVIDENCE_DELIVERY_V2 : [speakingVersionBaseline,deliveryActivationBaseline].includes(historical) ? EVIDENCE_DELIVERY_VERSION : null;
    assert.deepEqual(policies,Array.from({length:6},()=>[policy,false,deliveryVersion]));
    assert.deepEqual(essayPolicies,[recent||historical===naturalPauseBaseline||[speakingVersionBaseline,deliveryActivationBaseline].includes(historical)]);
    assert.deepEqual((await f.state()).assessment.snapshot,snapshot);
  }
});
test('An unfinished saved mock retains its original delivery bands while a new mock uses the stricter bands',async t=>{
  const delivery=require('../speaking-delivery');
  const bands=[];
  const f=await fixture(t,{adapters:{assess:async (q,response,{deliveryPolicy})=>{
    bands.push(deliveryPolicy);
    if(q.type==='ra')assert.equal(delivery.band5(84,deliveryPolicy,{trait:'pronunciation',type:q.type}),4);
    return full(q);
  }}});
  const original=structuredClone(f.engine.snapshot);
  original.configuration.delivery.version=delivery.PREVIOUS_VERSION;
  original.scoringSources=require('../content/full-mock/delivery-bands-compatible-sources.json');
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert(bands.includes(delivery.PREVIOUS_VERSION));
  assert.deepEqual((await f.state()).assessment.snapshot,original);
  assert.equal(delivery.band5(84,delivery.VERSION,{trait:'fluency',type:'di'}),3);
});
test('Previously started Full Mocks retain chunked delivery while new attempts use whole recordings',async t=>{
  const methods=[];
  const f=await fixture(t,{adapters:{assess:async(q,response,options)=>{if(q.type==='ra')methods.push(options.legacyDelivery);return full(q);}}});
  const original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/listening-skill-compatible-sources.json').previous)},pins=require('../content/full-mock/whole-recording-upgrade-pins.json');
  original.scoringSources.files['full-mock/store.js'].sha256=require('../content/full-mock/paper-selection-compatible-pins.json').oldStore;
  original.scoringSources.files['server.js'].sha256=require('../content/full-mock/staff-login-compatible-pins.json').oldServer;
  original.scoringSources.files['full-mock/adapters.js'].sha256=pins.oldAdapter;
  original.scoringSources.files['full-mock/assessment.js'].sha256=pins.oldAssessment;
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual(methods,[true,true,true,true,true,true]);
  const changed=structuredClone((await f.state()));
  changed.assessment.snapshot.scoringSources.files['full-mock/adapters.js'].sha256='0'.repeat(64);
  changed.assessment.snapshotHash=digest(changed.assessment.snapshot);
  assert.throws(()=>f.engine.validate(changed),{status:409});
  const storageDrift=structuredClone(await f.state());
  storageDrift.assessment.snapshot.scoringSources.files['full-mock/store.js'].sha256='0'.repeat(64);
  storageDrift.assessment.snapshotHash=digest(storageDrift.assessment.snapshot);
  assert.throws(()=>f.engine.validate(storageDrift),{status:409});
});
test('A mock started under the previous reassessment controller keeps its frozen snapshot',async t=>{
  const f=await fixture(t,{adapters:{assess:async q=>full(q)}});
  const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/reassessment-current-bands-compatible-sources.json')};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
});
test('The immediately preceding Full Mock release keeps its saved Read Aloud and Repeat Sentence bands',async t=>{
  const delivery=require('../speaking-delivery'),f=await fixture(t,{adapters:{assess:async q=>full(q)}});
  const original=structuredClone(f.engine.snapshot);
  original.configuration.delivery.version=delivery.FREE_RESPONSE_VERSION;
  original.scoringSources=require('../content/full-mock/all-speaking-bands-compatible-sources.json');
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
  for(const type of ['ra','rs']){
    assert.equal(delivery.band5(94,delivery.FREE_RESPONSE_VERSION,{trait:'pronunciation',type}),5);
    assert.equal(delivery.band5(94,delivery.VERSION,{trait:'pronunciation',type}),4);
  }
});
for(const baseline of ['session-security','account-email','image-clarity','audio-refresh'])test(baseline+' upgrade preserves old Full Mock snapshots and confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/'+baseline+'-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const baseline of ['session-security','account-email','image-clarity','audio-refresh'])for(const changed of ['model','native-source','server-source'])test(baseline+' compatibility rejects changed '+changed,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/'+baseline+'-compatible-sources.json'))};
 if(changed==='model')original.configuration.speakingContent.model='another-model';
 else original.scoringSources.files[changed==='server-source'?'server.js':'speaking-scoring.js'].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
test('Portal date upgrade finishes the prior Full Mock snapshot without repeating confirmed assessments',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/portal-access-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const changed of ['model','native-source','player-source'])test('Portal date compatibility rejects a changed '+changed,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/portal-access-compatible-sources.json'))};
 if(changed==='model')original.configuration.speakingContent.model='another-model';
 else original.scoringSources.files[changed==='player-source'?'full-mock/paper.js':'speaking-scoring.js'].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
test('Practice queue upgrade finishes the exact previous snapshot and preserves confirmed marks',async t=>{
  const f=await fixture(t),baseline=require('../content/full-mock/practice-queue-compatible-sources.json');
  const original={...structuredClone(f.engine.snapshot),scoringSources:baseline};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
  const before=structuredClone((await f.state()).assessment.items);
  await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();
  assert.deepEqual((await f.state()).assessment.items,before);
});
test('Feedback-only upgrade resumes the current production baseline with every confirmed mark and snapshot intact',async t=>{
  const f=await fixture(t),baseline=require('../content/full-mock/feedback-compatible-sources.json');
  const original={...structuredClone(f.engine.snapshot),scoringSources:baseline};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
  const before=structuredClone((await f.state()).assessment.items);
  await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();
  assert.deepEqual((await f.state()).assessment.items,before);
});
test('The content-model rollout keeps old full mocks on their pinned providers and uses GPT for new mocks',async t=>{
  let currentCalls=0,oldCalls=0;
  const legacy=require('../full-mock/assessment').legacyConfiguration({ESSAY_SCORING_PROVIDER:'openai'});
  const f=await fixture(t,{adapters:{assess:async q=>{currentCalls++;return full(q);}},
    legacyAdapters:{assess:async q=>{oldCalls++;return full(q);}},legacyProviderConfiguration:legacy});
  const baseline=require('../content/full-mock/content-provider-compatible-sources.json');
  const original={...structuredClone(f.engine.snapshot),configuration:legacy,scoringSources:baseline};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);assert.equal(oldCalls,65);assert.equal(currentCalls,0);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
  await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(oldCalls,65);
  for(const name of ['speakingContent','swt','essay','sst']){
    assert.equal(f.engine.snapshot.configuration[name].provider,'openai');assert.equal(f.engine.snapshot.configuration[name].model,'gpt-6.1-sol');
  }
  const other=await fixture(t,{adapters:{assess:async q=>{currentCalls++;return full(q);}}});
  await other.engine.request('alice',other.id);await other.engine.drain();assert.equal(currentCalls,65);
});
test('The alert-wiring upgrade resumes the pinned pre-alert snapshot and retains successful assessments',async t=>{
  const f=await fixture(t),baseline=require('../content/full-mock/alerts-compatible-sources.json');
  assert.equal(digest(baseline),'7fe217fe37f2b2e2803d911b1de3db15ccb8170f57523502508f2e0b46e2d42d');
  const original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(baseline)};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
});
const full = q => adapters.result(q, adapters.maxima(q));
async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-assessment-')), store = createStore({ directory });
  const id = randomUUID(), engines = [];
  await store.create('alice', id, paper, (key, at) => session.create(key, paper, at, { preview:true }), 1000);
  await store.update('alice', id, state => { session.end(state, paper, 1000); return state; });
  const engine = createEngine({ store, adapters:{ assess:async q => full(q) }, ...options }); engines.push(engine);
  t.after(async () => { for (const item of engines) { item.stop(); await item.drain(); } await fs.rm(directory, { recursive:true, force:true, maxRetries:3, retryDelay:10 }); });
  return { id, store, engine, engines, directory, state:async () => (await store.get('alice', id)).state };
}

test('Background scoring resumes submissions frozen before the prosody fix, pilot and practice SWT rollout', async t => {
  const { stateFor } = require('../full-mock/assessment');
  const { LUNA_MODEL } = require('../mock-content-provider');
  const { practiceReleaseBaseline } = require('./helpers/sst-coaching-baseline');
  const practiceSwtPins = require('../content/full-mock/practice-swt-first-assessment-compatible-pins.json');
  const providerConfiguration = configuration({}, LUNA_MODEL, LUNA_MODEL);
  for (const pin of [
    require('../content/full-mock/practice-prosody-retry-compatible-pins.json'),
    require('../content/full-mock/practice-prosody-fluency-compatible-pins.json'),
    ...practiceSwtPins
  ]) {
    const f = await fixture(t, { providerConfiguration });
    const snapshot = practiceReleaseBaseline(f.engine.snapshot,pin);
    const original = stateFor(snapshot);
    await f.store.update('alice', f.id, state => { state.assessment = original; return state; });
    const unexpected = structuredClone(snapshot);
    unexpected.scoringSources.files['server.js'].sha256 = '0'.repeat(64);
    assert.throws(() => f.engine.validate({ paperHash:unexpected.paperHash, assessment:stateFor(unexpected) }), { status:409 });
    const responses = (await f.state()).responses;
    await f.engine.recover();
    await f.engine.drain();
    const report = await f.engine.results('alice', f.id);
    assert.equal(report.ready, true);
    assert.equal(report.assessedCount, 65);
    const recovered = await f.state();
    assert.deepEqual(recovered.responses, responses);
    assert.deepEqual(recovered.assessment.snapshot, snapshot);
    assert.equal(recovered.assessment.snapshotHash, original.snapshotHash);
  }
});

function snapshotBeforeSwtVocabulary(current) {
  const snapshot = require('./helpers/sst-coaching-baseline').sstCoachingBaseline(current);
  const pins = require('../content/full-mock/swt-vocabulary-upgrade-pins.json');
  for (const [name, entry] of Object.entries(pins.previousFiles)) {
    if (entry) snapshot.scoringSources.files[name] = structuredClone(entry);
    else delete snapshot.scoringSources.files[name];
  }
  assert.equal(digest(snapshot.scoringSources), pins.previousDigest);
  return snapshot;
}

function snapshotBeforeSstPracticeRecovery(current) {
  const snapshot = snapshotBeforeSwtVocabulary(current);
  const practicePins = require('../content/full-mock/practice-provider-compatible-pins.json');
  for (const [name, sha] of Object.entries(practicePins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), practicePins.previousDigest);
  const pins = require('../content/full-mock/sst-practice-recovery-compatible-pins.json');
  for (const [name, sha] of Object.entries(pins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), pins.previousDigest);
  return snapshot;
}

function snapshotBeforePassageSearch(current) {
  const snapshot = snapshotBeforeSstPracticeRecovery(current);
  const submittedHistory = require('../content/full-mock/submitted-answer-history-compatible-pins.json');
  for (const [name, sha] of Object.entries(submittedHistory.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), submittedHistory.previousDigest);
  const repair = require('../content/full-mock/rts-practice-repair-compatible-pins.json');
  for (const [name, sha] of Object.entries(repair.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), repair.previousDigest);
  const pins = require('../content/full-mock/practice-passage-search-compatible-pins.json');
  for (const [name, sha] of Object.entries(pins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), pins.previousDigest);
  return snapshot;
}
function snapshotBeforePracticeIndex(current) {
  const snapshot = snapshotBeforePassageSearch(current);
  const search = require('../content/full-mock/practice-transcript-search-compatible-pins.json');
  for (const [name, sha] of Object.entries(search.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), search.previousDigest);
  const pins = require('../content/full-mock/practice-index-compatible-pins.json');
  for (const [name, sha] of Object.entries(pins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), pins.previousDigest);
  return snapshot;
}

for (const useNewPolicy of [true, false]) test(`Full Mock uses the ${useNewPolicy ? 'current' : 'frozen'} SST vocabulary rules`, async t => {
  const prompts = [];
  const writing = adapters.createAdapters({ writingContentModel: async prompt => {
    prompts.push(prompt);
    return {
      scores:{content:4, form:2, grammar:2, vocabulary:1, spelling:2}, formInvalid:false, formReason:'',
      feedback:{content:'Clear summary.', form:'Full form marks.', grammar:'Correct grammar.', vocabulary:'Limited range.', spelling:'Correct spelling.'},
      strengths:['Summarises the main points.'], improvements:['Review your choice of words.'], errors:[]
    };
  } });
  const f = await fixture(t, { adapters: { assess: async (q, response, options) => {
    if (q.type !== 'sst') return full(q);
    assert.equal(options.legacyDelivery, false);
    assert.equal(options.sstVocabularyAccuracy, useNewPolicy);
    return writing.assess(q, response, options);
  } } });
  const original = useNewPolicy ? f.engine.snapshot : require('./helpers/sst-coaching-baseline').sstVocabularyBaseline(f.engine.snapshot);
  const { stateFor } = require('../full-mock/assessment');
  const { inputHash } = require('../full-mock/aggregation');
  const index = paper.questions.findIndex(({question}) => question.type === 'sst');
  const { id, question } = paper.questions[index];
  let confirmed;
  await f.store.update('alice', f.id, state => {
    state.assessment = { ...stateFor(original), status:'needs-attention', run:1 };
    state.responses[index + 1].answer = [question.sample];
    const first = paper.questions[0];
    confirmed = {
      status:'assessed', inputHash:inputHash(state.responses[1]), snapshotHash:state.assessment.snapshotHash,
      result:full(first.question), assessedAt:1000
    };
    state.assessment.items[first.id] = confirmed;
    return state;
  });

  await f.engine.request('alice', f.id, { retry:true });
  await f.engine.drain();
  const { assessment } = await f.state();
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].includes('Vocabulary 2 appropriate word choice'), useNewPolicy);
  assert.equal(assessment.items[id].result.scores.vocabulary, useNewPolicy ? 2 : 1);
  assert.deepEqual(assessment.items[paper.questions[0].id], confirmed);
  assert.deepEqual(assessment.snapshot, original);
});

test('SST transcript review accepts the exact prior Full Mock snapshot and rejects report-source drift', async t => {
  const f = await fixture(t);
  const snapshot = require('./helpers/sst-coaching-baseline').sstTranscriptReviewBaseline(f.engine.snapshot);
  const state = await f.state();
  const { stateFor } = require('../full-mock/assessment');
  state.assessment = stateFor(snapshot);
  assert.doesNotThrow(() => f.engine.validate(state));
  snapshot.scoringSources.files['full-mock/report.js'].sha256 = '0'.repeat(64);
  state.assessment = stateFor(snapshot);
  assert.throws(() => f.engine.validate(state), { status: 409 });
});

test('Feedback-only SWT review accepts the exact prior Full Mock snapshot and rejects evidence-source drift', async t => {
  const f = await fixture(t);
  const snapshot = require('./helpers/sst-coaching-baseline').swtReviewBaseline(f.engine.snapshot);
  const state = await f.state();
  const { stateFor } = require('../full-mock/assessment');
  state.assessment = stateFor(snapshot);
  assert.doesNotThrow(() => f.engine.validate(state));
  assert.equal(snapshot.scoringSources.files['swt-scoring-policy.js'].version, '20.3.18');
  snapshot.scoringSources.files['writing-lab-scoring.js'].sha256 = '0'.repeat(64);
  state.assessment = stateFor(snapshot);
  assert.throws(() => f.engine.validate(state), { status: 409 });
});

test('Practice index and timers retain the exact previously served Full Mock assessment',async t=>{
  const f=await fixture(t);
  const previousRelease=await f.state();
  previousRelease.assessment=require('../full-mock/assessment').stateFor(snapshotBeforeSstPracticeRecovery(f.engine.snapshot));
  assert.doesNotThrow(()=>f.engine.validate(previousRelease));
  previousRelease.assessment=require('../full-mock/assessment').stateFor(snapshotBeforePassageSearch(f.engine.snapshot));
  assert.doesNotThrow(()=>f.engine.validate(previousRelease));
  const state=await f.state(),original=snapshotBeforePracticeIndex(f.engine.snapshot);
  state.assessment=require('../full-mock/assessment').stateFor(original);
  assert.doesNotThrow(()=>f.engine.validate(state));
  const changed=structuredClone(state);
  changed.assessment.snapshot.scoringSources.files['public/reading-practice.js'].sha256='0'.repeat(64);
  changed.assessment.snapshotHash=digest(changed.assessment.snapshot);
  assert.throws(()=>f.engine.validate(changed),{status:409});
});

function snapshotBeforeSwtImport(current) {
  const snapshot = snapshotBeforePracticeIndex(current);
  const pins = require('../content/full-mock/swt-nov23-import-compatible-pins.json');
  for (const [name, sha] of Object.entries(pins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), pins.previousDigest);
  return snapshot;
}

function snapshotBeforeExamReports(current) {
  const snapshot = snapshotBeforeSwtImport(current);
  const pins = require('../content/full-mock/swt-exam-report-compatible-pins.json');
  for (const [name, sha] of Object.entries(pins.previousFiles)) snapshot.scoringSources.files[name].sha256 = sha;
  assert.equal(digest(snapshot.scoringSources), require('../content/full-mock/rts-content-upgrade-pins.json').currentDigest);
  return snapshot;
}

function snapshotBeforeRts(current) {
  const snapshot = snapshotBeforeExamReports(current);
  const pins = require('../content/full-mock/rts-content-upgrade-pins.json');
  for (const [name, entry] of Object.entries(pins.previousFiles)) {
    if (entry) snapshot.scoringSources.files[name] = structuredClone(entry);
    else delete snapshot.scoringSources.files[name];
  }
  assert.equal(digest(snapshot.scoringSources), require('../content/full-mock/swt-policy-upgrade-pins.json').teachingSamples.currentDigest);
  return snapshot;
}

for (const variant of ['current', 'before SWT import', 'before exam reports', 'previous', 'pre-snapshot']) test('RTS assessment and content recovery use the ' + variant + ' Full Mock policy', async t => {
  const { claudeConfiguration, snapshot, stateFor } = require('../full-mock/assessment');
  const { LUNA_MODEL, MODEL } = require('../mock-content-provider');
  const policy = require('../situation-content-policy-developed');
  const expected = ['current', 'before SWT import', 'before exam reports'].includes(variant) ? policy.VERSION : policy.LEGACY_VERSION;
  const versions = [];
  const adapter = { assess: async q => {
    if (q.type === 'rts') versions.push(q.rtsContentPolicyVersion);
    return full(q);
  } };
  const f = await fixture(t, variant === 'pre-snapshot' ? {
    adapters: { assess: async () => assert.fail('A snapshotless attempt must retain its pre-Luna providers') },
    providerConfiguration: configuration({}, LUNA_MODEL),
    previousAdapters: { assess: async () => assert.fail('Snapshotless attempts retain Claude SST') },
    previousProviderConfiguration: configuration({}),
    historicalAdapters: [{ adapters:adapter, providerConfiguration:claudeConfiguration({}), resumeWithoutSnapshot:true }]
  } : { adapters: adapter, ...(variant === 'current' ? { providerConfiguration: configuration({}, LUNA_MODEL) } : {}) });
  const historical = variant === 'pre-snapshot' ? snapshot(claudeConfiguration({})) : f.engine.snapshot;
  const original = variant === 'current' ? f.engine.snapshot
    : variant === 'before SWT import' ? snapshotBeforeSwtImport(f.engine.snapshot)
    : variant === 'before exam reports' ? snapshotBeforeExamReports(f.engine.snapshot) : snapshotBeforeRts(historical);
  if (variant !== 'pre-snapshot') {
    await f.store.update('alice', f.id, state => { state.assessment = stateFor(original); return state; });
  } else {
    assert.equal((await f.state()).assessment, undefined);
  }
  await f.engine.request('alice', f.id);
  await f.engine.drain();
  const state = await f.state();
  assert.deepEqual(state.assessment.snapshot, original);
  if (variant === 'pre-snapshot') {
    assert.equal(state.assessment.snapshot.configuration.speakingContent.model,MODEL);
    assert.deepEqual(state.assessment.snapshot.configuration.sst,{provider:'anthropic',model:'claude-haiku-4-5-20251001'});
  }
  const situations = paper.questions.filter(candidate => candidate.question.type === 'rts');
  assert.ok(situations.length);
  assert.deepEqual(versions, situations.map(() => expected));
  for (const {id} of situations) assert.equal(state.assessment.items[id].result.contentPolicyVersion, expected);

  const before = structuredClone(state.assessment.items);
  await f.engine.request('alice', f.id, { retry:true });
  await f.engine.drain();
  assert.deepEqual((await f.state()).assessment.items, before);
  if (variant === 'current') {
    await assert.rejects(f.engine.prepareContent(state, situations[0].question, {}, {}), {status:409});
    assert.deepEqual(versions, situations.map(() => expected));
  } else {
    const prepared = await f.engine.prepareContent(state, situations[0].question, {}, {});
    assert.equal(prepared.contentPolicyVersion, expected);
    assert.deepEqual(versions, [...situations.map(() => expected), expected]);
  }

  const pin = variant === 'current' ? 'situation-content-policy-developed.js' : 'situation-content-policy.js';
  state.assessment.snapshot.scoringSources.files[pin].sha256 = '0'.repeat(64);
  state.assessment.snapshotHash = digest(state.assessment.snapshot);
  assert.throws(() => f.engine.validate(state), {status:409});
});

test('Two independent workers claim one durable assessment and process 65 questions, excluding the introduction', async t => {
  const counts = new Map();
  const implementation = { assess:async q => { const key = q.type + q.id; counts.set(key, (counts.get(key) || 0) + 1); await new Promise(resolve => setImmediate(resolve)); return full(q); } };
  const f = await fixture(t, { adapters:implementation });
  const other = createEngine({ store:createStore({ directory:f.directory }), adapters:implementation }); f.engines.push(other);
  await Promise.all([f.engine.request('alice', f.id), other.request('alice', f.id)]); await Promise.all([f.engine.drain(), other.drain()]);
  const results = await f.engine.results('alice', f.id);
  assert.equal(results.ready, true); assert.equal(results.assessedCount, 65); assert.equal(counts.size, 65); assert([...counts.values()].every(count => count === 1));
  assert.equal(results.profiles.speaking.practiceIndex, 90); assert.equal(results.profiles.overall.practiceIndex, null);
  assert.deepEqual(results.profiles.overall.practiceIndexRange, { low:90, high:90 });
  assert.equal((await f.state()).assessment.status, 'complete');
});
test('Explicit retry processes failures only and preserves every successful native assessment', async t => {
  const calls = new Map(); let failing = true;
  const f = await fixture(t, { adapters:{ assess:async q => { const key = q.type + q.id; calls.set(key, (calls.get(key) || 0) + 1); return q.type === 'asq' && failing ? { status:'failed', reason:'transcription-unavailable' } : full(q); } } });
  await f.engine.request('alice', f.id); await f.engine.drain();
  const first = await f.engine.results('alice', f.id); assert.equal(first.assessedCount, 60); assert.equal(first.profiles.listening.status, 'pending'); assert.equal(first.profiles.speaking.status, 'complete');
  await f.engine.request('alice', f.id); await f.engine.drain(); assert([...calls.values()].every(count => count === 1));
  failing = false; await f.engine.request('alice', f.id, { retry:true }); await f.engine.drain();
  assert.equal((await f.engine.results('alice', f.id)).ready, true);
  for (const [key, count] of calls) assert.equal(count, key.startsWith('asq') ? 2 : 1);
  await f.engine.request('alice', f.id, { retry:true }); await f.engine.drain(); assert.equal((await f.state()).assessment.run, 2);
});
test('The audited access-only upgrade finishes old attempts without changing their snapshot or rescoring successful items', async t => {
  const calls=new Map();let retry=false;
  const target=paper.questions[0].question.id;
  const f=await fixture(t,{adapters:{assess:async q=>{calls.set(q.id,(calls.get(q.id)||0)+1);return q.id===target&&!retry?{status:'failed',reason:'provider-unavailable'}:full(q);}}});
  const original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(accessBase)};
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  const originalHash=digest(original);await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).assessedCount,64);
  retry=true;await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  const saved=await f.state();assert.equal(saved.assessment.snapshotHash,originalHash);assert.deepEqual(saved.assessment.snapshot,original);
  for(const [id,count] of calls)assert.equal(count,id===target?2:1);
  assert(Object.values(saved.assessment.items).every(item=>item.snapshotHash===originalHash));
});
for(const change of ['model','native-source'])test('Access upgrade compatibility cannot accept a changed '+change,async t=>{
  const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(accessBase)};
  if(change==='model')original.configuration.transcription.model='different-model';
  else original.scoringSources.files['speaking-scoring.js'].sha256='0'.repeat(64);
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await assert.rejects(f.engine.request('alice',f.id),/different assessment version/);
});
test('A lost recording remains pending, then durable media wakes that question without repeating paid failures', async t => {
  let transcriptions = 0;
  const service = adapters.createAdapters({ transcribe:async () => { transcriptions++; return paper.questions.find(value => value.question.type === 'asq').question.acceptedAnswers[0]; } });
  const f = await fixture(t, { adapters:service, assemble:async () => ({ status:'ready', recording:{} }) });
  const index = paper.questions.findIndex(value => value.question.type === 'asq') + 1;
  await f.store.update('alice', f.id, state => { state.responses[index].reason = 'time-expired'; return state; });
  await f.engine.request('alice', f.id); await f.engine.drain();
  const first = await f.engine.results('alice', f.id); assert.equal(first.assessedCount, 64); assert.equal(first.profiles.listening.status, 'pending'); assert.equal(transcriptions, 0);
  await f.store.update('alice', f.id, state => { state.responses[index].segments.push({ id:randomUUID(), mime:'audio/wav', finished:true, chunkCount:1, chunks:{ 0:{ sha256:'saved', bytes:10, stored:true } } }); return state; });
  await f.engine.wakeMedia('alice', f.id); await f.engine.drain();
  assert.equal((await f.engine.results('alice', f.id)).ready, true); assert.equal(transcriptions, 1); assert.equal((await f.state()).assessment.run, 1);
});
test('A production attempt blocked only by late uploads recovers automatically without rescoring completed questions', async t => {
  const calls = new Map(), target = paper.questions[0].id;
  const f = await fixture(t, { adapters:{ assess:async q => { calls.set(q.id, (calls.get(q.id) || 0) + 1); return full(q); } } });
  const original = { ...structuredClone(f.engine.snapshot), scoringSources:require('../content/full-mock/media-compatible-sources.json') };
  const bytes = media.wav(Buffer.alloc(32000, 1)), segment = { id:randomUUID(), mime:'audio/wav', finished:true, chunkCount:1, chunks:{ 0:{ sha256:hash(bytes), bytes:bytes.length, stored:true, late:true } } };
  await f.store.putChunk('alice', f.id, segment.id, 0, segment.mime, bytes);
  await f.store.update('alice', f.id, state => {
    state.assessment = require('../full-mock/assessment').stateFor(original);
    state.responses[1].segments = [segment]; state.responses[1].reason = 'time-expired';
    return state;
  });
  await f.engine.request('alice', f.id); await f.engine.drain();
  assert.equal((await f.engine.results('alice', f.id)).ready, true);
  await f.store.update('alice', f.id, state => {
    state.assessment.status = 'needs-attention';
    const job = state.assessment.items[target]; job.status = 'pending'; job.reason = 'late-recording'; delete job.result;
    return state;
  });
  assert((await f.store.assessmentQueue()).some(row => row.id === f.id && row.status === 'needs-attention'));
  await f.engine.recover(); await f.engine.drain();
  const result = await f.engine.results('alice', f.id), state = await f.state();
  assert.equal(result.ready, true); assert.equal(state.assessment.snapshotHash, digest(original));
  for (const [id, count] of calls) assert.equal(count, id === paper.questions[0].question.id ? 2 : 1);
  await f.engine.recover(); await f.engine.drain();
  assert.equal(calls.get(paper.questions[0].question.id), 2, 'Recovery does not keep regrading the repaired response');
});
test('Recovery resumes a persisted processing attempt after lease expiry and never overwrites a different version', async t => {
  const f = await fixture(t); await f.engine.request('alice', f.id); await f.engine.drain();
  await f.store.update('alice', f.id, state => { state.assessment.status = 'processing'; state.assessment.lease = { id:randomUUID(), expiresAt:0 }; delete state.assessment.items[paper.questions[0].id]; return state; });
  const other = createEngine({ store:createStore({ directory:f.directory }), adapters:{ assess:async q => full(q) } }); f.engines.push(other);
  await other.recover(); await other.drain(); assert.equal((await other.results('alice', f.id)).ready, true);
  const changed = configuration(); changed.essay.model = 'different-assessment-model';
  const future = createEngine({ store:f.store, providerConfiguration:changed }); f.engines.push(future);
  await assert.rejects(future.request('alice', f.id, { retry:true }), /different assessment version/);
  assert.equal((await future.results('alice', f.id)).ready, true, 'A saved completed report remains readable without regrading');
  await f.store.update('alice', f.id, state => { state.assessment.snapshot.weighting.profiles.writing.weights.essay = 100; return state; });
  await assert.rejects(other.results('alice', f.id), /integrity/);
});
test('Shutdown finishes in-flight checkpoints and a replacement resumes remaining items without duplicate grades', async t => {
  let release; const gate = new Promise(resolve => { release = resolve; }), counts = new Map(); let started = 0;
  const implementation = { assess:async q => { const key = q.type + q.id; counts.set(key, (counts.get(key) || 0) + 1); started++; await gate; return full(q); } };
  const f = await fixture(t, { adapters:implementation }); await f.engine.request('alice', f.id);
  const deadline = Date.now() + 5000; while (started < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 5)); assert.equal(started, 2);
  const stopped = f.engine.stop(); release(); await stopped;
  assert.equal((await f.state()).assessment.status, 'processing');
  const replacement = createEngine({ store:f.store, adapters:implementation }); f.engines.push(replacement); await replacement.recover(); await replacement.drain();
  assert.equal((await replacement.results('alice', f.id)).ready, true); assert.equal(counts.size, 65); assert([...counts.values()].every(count => count === 1));
});
test('Malformed adapter output and changed sealed data cannot be published as a complete score', async t => {
  const f = await fixture(t, { adapters:{ assess:async q => { const result = full(q); if (q.type === 'essay') result.maxima.form = 999; return result; } } });
  await f.engine.request('alice', f.id); await f.engine.drain(); const report = await f.engine.results('alice', f.id);
  assert.equal(report.ready, false); assert.equal(report.assessedCount, 64); assert.equal(report.profiles.writing.practiceIndex, null);
  await f.store.update('alice', f.id, state => { state.responses[1].answer = ['unexpected changed input']; return state; });
  assert.equal((await f.engine.results('alice', f.id)).assessedCount, 63);
});
test('Recording reconstruction checks every immutable byte, decodes containers and isolates ownership', async t => {
  const f = await fixture(t), q = paper.questions.find(value => value.question.type === 'asq').question;
  const pcm = Buffer.alloc(32000); for (let i = 0; i < 16000; i++) pcm.writeInt16LE(Math.round(Math.sin(i * Math.PI / 20) * 10000), i * 2);
  const bytes = media.wav(pcm), segment = { id:randomUUID(), mime:'audio/wav', finished:true, chunkCount:2, chunks:{} }, pieces = [bytes.subarray(0, 9000), bytes.subarray(9000)];
  for (let sequence = 0; sequence < pieces.length; sequence++) { const chunk = pieces[sequence]; await f.store.putChunk('alice', f.id, segment.id, sequence, segment.mime, chunk); segment.chunks[sequence] = { sha256:hash(chunk), bytes:chunk.length, stored:true }; }
  const response = { segments:[segment] }, opts = { getChunk:f.store.getChunk };
  const ready = await media.assemble('alice', f.id, q, response, opts); assert.equal(ready.status, 'ready'); assert(Math.abs(ready.recording.seconds - 1) < 0.01);
  assert.equal((await media.assemble('bob', f.id, q, response, opts)).status, 'needs-review');
  const bad = structuredClone(response); bad.segments[0].chunks[0].sha256 = '0'.repeat(64); assert.equal((await media.assemble('alice', f.id, q, bad, opts)).reason, 'recording-integrity');
  const late = structuredClone(response); late.segments[0].chunks[0].late = true; assert.equal((await media.assemble('alice', f.id, q, late, opts)).status, 'ready', 'Delayed transport must not turn valid audio into permanent pending');
  late.segments[0].lateActivation = true; assert.equal((await media.assemble('alice', f.id, q, late, opts)).reason, 'late-recording', 'An undeclared late recording still requires review');
  const pending = structuredClone(response); pending.segments[0].chunks[1].stored = false; assert.equal((await media.assemble('alice', f.id, q, pending, opts)).status, 'pending');
  const decoded = await media.convert([{ mime:'audio/wav', bytes }, { mime:'audio/wav', bytes }], 10); assert(Math.abs(decoded.seconds - 2) < 0.01);
  await assert.rejects(media.convert([{ mime:'audio/wav', bytes }], 0.1), /duration/);
  assert.equal(digest((await f.store.get('alice', f.id)).paper), digest(paper));
});
test('The media decoder accepts browser containers and rejects playlists before making network requests', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-codecs-'));
  t.after(() => fs.rm(directory, { recursive:true, force:true }));
  const source = path.join(directory, 'voice.wav'); await fs.writeFile(source, media.wav(Buffer.alloc(32000, 1)));
  const run = require('node:util').promisify(require('node:child_process').execFile);
  for (const [extension, codec, mime] of [['webm','libopus','audio/webm'],['mp4','aac','audio/mp4'],['ogg','libopus','audio/ogg'],['mp3','libmp3lame','audio/mpeg']]) {
    const target = path.join(directory, 'voice.' + extension);
    await run('ffmpeg', ['-hide_banner','-loglevel','error','-nostdin','-y','-i',source,'-c:a',codec,target]);
    const decoded = await media.convert([{ mime, bytes:await fs.readFile(target) }], 10); assert(decoded.seconds >= 0.9 && decoded.seconds < 1.2, mime);
  }
  let requested = 0;
  const server = require('node:http').createServer((req, res) => { requested++; res.end(); }).listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve)); t.after(() => new Promise(resolve => server.close(resolve)));
  const playlist = Buffer.from('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:1\n#EXTINF:1,\nhttp://127.0.0.1:' + server.address().port + '/private.wav\n#EXT-X-ENDLIST\n');
  await assert.rejects(media.convert([{ mime:'audio/wav', bytes:playlist }], 10)); assert.equal(requested, 0);
});
test('Assessment HTTP endpoints require ownership and submission, ignore injected scores, and redact the saved paper', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-scoring-api-')), app = express(); app.use(express.json());
  const roles = { alice:'admin', bob:'admin' };
  const service = installFullMock(app, { directory, verifyToken:token => roles[token] ? token : null, getAccount:async uid => ({ role:roles[uid] }), assessment:{ adapters:{ assess:async q => full(q) } } });
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { service.stop(); await service.assessor.drain(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive:true, force:true, maxRetries:3, retryDelay:10 }); });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/full-mocks';
  let control;
  async function request(route, body, user = 'alice') { const reply = await fetch(base + route, { method:body === undefined ? 'GET' : 'POST', headers:{ 'x-session-token':user, 'Content-Type':'application/json', ...(control ? { 'x-full-mock-control':control.controlToken } : {}) }, body:body === undefined ? undefined : JSON.stringify(body) }); return { status:reply.status, data:await reply.json(), headers:reply.headers }; }
  const start = await request('/attempts', { id:randomUUID(), paperId:paper.id, checks:{ microphone:true, playback:true } }); const id = start.data.id;
  assert.equal(start.data.assessmentStatus, 'not-requested'); assert.equal(start.data.assessment, undefined);
  assert.equal((await request('/attempts/' + id + '/results')).status, 409);
  assert.equal((await request('/attempts/' + id + '/assessment', {})).status, 409);
  assert.equal((await request('/attempts/' + id + '/results', undefined, 'bob')).status, 404);
  control = { pageId:randomUUID(), controlToken:randomUUID(), recoveryToken:randomUUID() }; await request('/attempts/' + id + '/claim', control);
  await request('/attempts/' + id + '/end', { confirm:true, overall:90, assessment:{ status:'complete' } }); await service.assessor.drain();
  const results = await request('/attempts/' + id + '/results'); assert.equal(results.status, 200); assert.equal(results.data.ready, true); assert.equal(results.data.items.length, 65);
  assert.equal(results.data.profiles.overall.practiceIndex, null); assert.equal(results.headers.get('cache-control'), 'no-store');
  for (const key of ['paper','responses','snapshot','stages','transcript','answer','acceptedAnswers']) assert.equal(results.data[key], undefined);
  assert(results.data.items.every(item => !item.native && !item.stages && !item.transcript));
  assert.equal((await request('/attempts/' + id + '/assessment', { retry:true })).status, 202);
  roles.alice = 'user'; assert.equal((await request('/attempts/' + id + '/results')).status, 403);
});


test('Practice navigation upgrade preserves current production mock snapshots and the exact native transcription function',async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/navigation-compatible-sources.json')};
 const source=require('./helpers/sst-coaching-baseline').transcriptionBeforeBackgroundDeadline();
 assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'6779768323a86f2488ac0621c8dd7f0949ca1348bdf0c23a98d10f64eaa84f4a');
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 assert.deepEqual((await f.state()).assessment.snapshot,original);
});


test('Completion recovery retains every previously assessed item and the submitted snapshot',async t=>{
 let allow=false,calls=new Map();const target=paper.questions.find(c=>c.question.type==='essay').question.id;
 const f=await fixture(t,{adapters:{assess:async q=>{calls.set(q.id,(calls.get(q.id)||0)+1);return q.id===target&&!allow?{status:'failed',reason:'writing-unavailable'}:full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/assessment-completion-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).assessedCount,64);
 allow=true;await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 assert.deepEqual((await f.state()).assessment.snapshot,original);for(const [id,count]of calls)assert.equal(count,id===target?2:1);
});

test('Automatic recovery survives restart and competing workers, reuses saved stages and preserves completed marks',async t=>{
 let at=1000,available=false,calls=new Map();const target=paper.questions.find(c=>c.question.type==='essay').question.id;
 const implementation={assess:async(q,response,context)=>{
  calls.set(q.id,(calls.get(q.id)||0)+1);
  if(q.id===target&&!available)return{status:'failed',reason:'writing-unavailable',stages:{writing:{status:'failed',attemptedRun:context.run,uncertain:false},saved:{status:'complete',value:'verified stage'}}};
  if(q.id===target)assert.equal(context.previous.saved.value,'verified stage');
  return full(q);
 }};
 const f=await fixture(t,{now:()=>at,adapters:implementation});
 await f.engine.request('alice',f.id);await f.engine.drain();const before=await f.state();
 assert.equal(before.assessment.recovery.status,'scheduled');assert.equal(before.assessment.recovery.nextAt,31000);
 const verified=Object.fromEntries(Object.entries(before.assessment.items).filter(([,j])=>j.status==='assessed'));
 await f.engine.stop();
 const replacements=[1,2].map(()=>createEngine({store:createStore({directory:f.directory}),now:()=>at,adapters:implementation}));f.engines.push(...replacements);
 await replacements[0].recover();await replacements[0].drain();assert.equal(calls.get(target),1);
 at=31000;available=true;await Promise.all(replacements.map(e=>e.recover()));await Promise.all(replacements.map(e=>e.drain()));
 const after=await f.state();assert.equal((await replacements[0].results('alice',f.id)).ready,true);
 assert.equal(after.assessment.recovery.retries,1);assert.equal(after.assessment.recovery.status,'complete');
 assert.deepEqual(after.assessment.snapshot,before.assessment.snapshot);assert.deepEqual(after.responses,before.responses);
 for(const [id,j]of Object.entries(verified))assert.deepEqual(after.assessment.items[id],j);
 for(const [id,count]of calls)assert.equal(count,id===target?2:1);
 await replacements[0].recover();await replacements[0].drain();assert.equal(calls.get(target),2);
});

test('Persistent failures back off through the finite unattended recovery window and remain visible on exhaustion',async t=>{
 let at=1000,calls=0;const target=paper.questions[0].question.id;
 const f=await fixture(t,{now:()=>at,adapters:{assess:async q=>{if(q.id!==target)return full(q);calls++;return{status:'failed',reason:'content-unavailable'};}}});
 await f.engine.request('alice',f.id);await f.engine.drain();
 for(const delay of require('../mock-recovery-policy').DELAYS){const s=await f.state();assert.equal(s.assessment.recovery.nextAt,at+delay);at+=delay;await f.engine.recover();await f.engine.drain();}
 const held=await f.state();assert.equal(calls,9);assert.equal(held.assessment.recovery.status,'exhausted');assert.equal(held.assessment.status,'needs-attention');
 assert.equal(require('../mock-test-alert-sources').snapshot('full',held,{paper}).held,true);
 at+=3600000;await f.engine.recover();await f.engine.drain();assert.equal(calls,9);assert.equal((await f.engine.results('alice',f.id)).assessedCount,64);
});

test('Automatic recovery skips uncertain requests and old held attempts while processing safe failures',async t=>{
 let at=1000,calls=new Map(),available=false;const [uncertain,safe]=paper.questions.slice(0,2).map(c=>c.question.id);
 const f=await fixture(t,{now:()=>at,adapters:{assess:async q=>{
  calls.set(q.id,(calls.get(q.id)||0)+1);
  if(q.id===uncertain)return{status:'failed',reason:'transcription-unavailable',stages:{transcription:{status:'failed',uncertain:true}}};
  if(q.id===safe&&!available)return{status:'failed',reason:'content-unavailable'};
  return full(q);
 }}});
 await f.engine.request('alice',f.id);await f.engine.drain();at+=30000;available=true;await f.engine.recover();await f.engine.drain();
 const state=await f.state();assert.equal(calls.get(uncertain),1);assert.equal(calls.get(safe),2);assert.equal(state.assessment.recovery.status,'held');
 await assert.rejects(f.engine.request('alice',f.id,{retry:true}),{status:409});assert.equal(require('../full-mock/report').buildReport(paper,await f.state()).retryAvailable,false);assert.equal(calls.get(uncertain),1);
 await f.store.update('alice',f.id,state=>{delete state.assessment.recovery;return state;});
 at+=3600000;await f.engine.recover();await f.engine.drain();assert.equal(calls.get(uncertain),1);
});

test('The recovery upgrade accepts its exact previous production snapshot without regrading successful items',async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/automatic-recovery-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Tester guide practice changes finish the exact previous production Full Mock without changing its saved assessment',async t=>{
 const fs=require('node:fs'),current=fs.readFileSync(require.resolve('../public/reading-practice'),'utf8');
 const native=current.slice(current.indexOf('  function score('),current.indexOf('  function diagnostic('));assert.equal(require('node:crypto').createHash('sha256').update(native).digest('hex'),'68827b584c8658ed4d0f9a566952e6980c950928d3bde105d9918fc6381cb13a','Reading native scoring remains byte-for-byte unchanged.');
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/tester-guide-compatible-sources.json')};
 const source=require('./helpers/sst-coaching-baseline').transcriptionBeforeBackgroundDeadline();assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'6779768323a86f2488ac0621c8dd7f0949ca1348bdf0c23a98d10f64eaa84f4a');
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Account recovery upgrade preserves the exact previous production snapshot and never regrades completed items',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/account-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);assert.equal(calls,65);
 const complete=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,complete);
 assert.deepEqual((await f.state()).assessment.snapshot,original);
});


test('Standalone speaking modes preserve current Full Mock snapshots and every confirmed grade',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/practice-mode-compatible-sources.json')};
 const source=require('./helpers/sst-coaching-baseline').transcriptionBeforeBackgroundDeadline();assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'6779768323a86f2488ac0621c8dd7f0949ca1348bdf0c23a98d10f64eaa84f4a');
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Unattended recovery accepts the exact deployed snapshot and preserves its confirmed marks',async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/unattended-recovery-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.recover();await f.engine.drain();
 assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const before=await f.state();assert.deepEqual(before.assessment.snapshot,original);
 await f.engine.recover();await f.engine.drain();assert.deepEqual((await f.state()).assessment.items,before.assessment.items);
});

test('A saved submission resumes assessment after a crash before the first job was requested',async t=>{
 const f=await fixture(t);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(f.engine.snapshot);return state;});
 assert.equal((await f.state()).assessment.status,'not-requested');
 assert((await f.store.assessmentQueue()).some(row=>row.id===f.id&&row.status==='not-requested'));
 await f.engine.recover();await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
});

test('DI practice reference rollout completes the exact deployed Full Mock snapshot without replacing confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/di-reference-compatible-sources.json')};
 const source=require('./helpers/sst-coaching-baseline').transcriptionBeforeBackgroundDeadline();assert.equal(require('node:crypto').createHash('sha256').update(source).digest('hex'),'6779768323a86f2488ac0621c8dd7f0949ca1348bdf0c23a98d10f64eaa84f4a');
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
test('DI title display upgrade completes the exact prior Full Mock snapshot and retains confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/image-title-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const changed of ['model','native-source','player-source'])test('DI title display compatibility rejects a changed '+changed,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/image-title-compatible-sources.json'))};
 if(changed==='model')original.configuration.speakingContent.model='another-model';
 else original.scoringSources.files[changed==='player-source'?'full-mock/paper.js':'speaking-scoring.js'].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const changed of ['model','native-source'])test('DI reference compatibility rejects a changed '+changed,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/di-reference-compatible-sources.json'))};
 if(changed==='model')original.configuration.speakingContent.model='another-model';else original.scoringSources.files['speaking-scoring.js'].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('SWT practice rewrite endpoint preserves the exact preceding Full Mock snapshot', async t => {
  const f = await fixture(t);
  const pins = require('../content/full-mock/swt-policy-upgrade-pins.json');
  const original = snapshotBeforeRts(f.engine.snapshot);
  for (const [file, hash] of Object.entries(pins.teachingSamples.previousFiles)) {
    original.scoringSources.files[file].sha256 = hash;
  }
  assert.equal(digest(original.scoringSources), pins.practiceRewrites.currentDigest);
  for (const [file, hash] of Object.entries(pins.practiceRewrites.previousHashes)) {
    original.scoringSources.files[file].sha256 = hash;
  }
  assert.equal(digest(original.scoringSources), pins.currentDigest);
  const state = await f.state();
  state.assessment = require('../full-mock/assessment').stateFor(original);
  assert.doesNotThrow(() => f.engine.validate(state));
  assert.deepEqual(state.assessment.snapshot, original);
  for (const file of ['server.js', 'swt-scoring-policy.js']) {
    const changed = structuredClone(state);
    changed.assessment.snapshot.scoringSources.files[file].sha256 = '0'.repeat(64);
    changed.assessment.snapshotHash = digest(changed.assessment.snapshot);
    assert.throws(() => f.engine.validate(changed), {status:409});
  }
});

test('SWT report projection upgrade completes the exact previous snapshot and retains all confirmed grades',async t=>{
 let calls=0;
 const swtPolicies=[];
 const f=await fixture(t,{adapters:{assess:async (q,response,{legacySwt})=>{
  calls++;
  if(q.type==='swt') swtPolicies.push(legacySwt);
  return full(q);
 }}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/swt-report-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 assert.deepEqual(swtPolicies,[true,true]);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const changed of ['model','native-source','report-source'])test('SWT report compatibility rejects a changed '+changed,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/swt-report-compatible-sources.json'))};
 if(changed==='model')original.configuration.swt.model='another-model';else original.scoringSources.files[changed==='report-source'?'full-mock/report.js':'speaking-scoring.js'].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

for (const release of ['current release', 'pre-vocabulary release', 'teaching samples', 'practice rewrites', 'original 20.3.17']) test(`SWT exam reporting preserves confirmed marks from ${release}`, async t => {
  const { stateFor } = require('../full-mock/assessment');
  const { inputHash } = require('../full-mock/aggregation');
  const pins = require('../content/full-mock/swt-policy-upgrade-pins.json');
  const swtCalls = [];
  const f = await fixture(t, { adapters: { assess: async (q, response, { legacySwt, swtPolicyVersion }) => {
    if (q.type !== 'swt') return full(q);
    swtCalls.push({ id: q.id, legacySwt, swtPolicyVersion });
    return adapters.result(q, adapters.maxima(q), { nativeVersion: swtPolicyVersion });
  } } });
  const original = release === 'current release' ? structuredClone(f.engine.snapshot)
    : release === 'pre-vocabulary release' ? snapshotBeforeSwtVocabulary(f.engine.snapshot) : snapshotBeforeRts(f.engine.snapshot);
  const expectedVersion = release === 'current release' ? require('../swt-scoring-policy').POLICY_VERSION : '20.3.17';
  assert.equal(original.scoringSources.files['swt-scoring-policy.js'].version, expectedVersion);
  if (['teaching samples', 'practice rewrites', 'original 20.3.17'].includes(release)) {
    assert.equal(digest(original.scoringSources), pins.teachingSamples.currentDigest);
  }
  if (['practice rewrites', 'original 20.3.17'].includes(release)) {
    for (const [name, sha256] of Object.entries(pins.teachingSamples.previousFiles)) original.scoringSources.files[name].sha256 = sha256;
    assert.equal(digest(original.scoringSources), pins.practiceRewrites.currentDigest);
  }
  if (release === 'original 20.3.17') {
    for (const [name, sha256] of Object.entries(pins.practiceRewrites.previousHashes)) original.scoringSources.files[name].sha256 = sha256;
    assert.equal(digest(original.scoringSources), pins.currentDigest);
  }
  const [confirmed, pending] = paper.questions.map((candidate, index) => ({ ...candidate, responseIndex: index + 1 }))
    .filter(candidate => candidate.question.type === 'swt');
  const originalHash = digest(original);
  let savedMark;
  await f.store.update('alice', f.id, state => {
    state.assessment = { ...stateFor(original), status: 'needs-attention', run: 1 };
    for (const item of [confirmed, pending]) state.responses[item.responseIndex].answer = [item.question.sample];
    savedMark = {
      status: 'assessed', inputHash: inputHash(state.responses[confirmed.responseIndex]), snapshotHash: originalHash,
      result: adapters.result(confirmed.question, { ...adapters.maxima(confirmed.question), content: 3 }, { nativeVersion: expectedVersion }),
      assessedAt: 1000
    };
    state.assessment.items[confirmed.id] = savedMark;
    state.assessment.items[pending.id] = { status: 'pending', inputHash: inputHash(state.responses[pending.responseIndex]), snapshotHash: originalHash };
    return state;
  });

  await f.engine.request('alice', f.id, { retry: true });
  await f.engine.drain();
  assert.equal((await f.engine.results('alice', f.id)).ready, true);
  const { assessment } = await f.state();
  assert.deepEqual(swtCalls, [{ id: pending.question.id, legacySwt: false, swtPolicyVersion: expectedVersion }]);
  assert.deepEqual(assessment.items[confirmed.id], savedMark);
  assert.equal(assessment.items[pending.id].result.nativeVersion, expectedVersion);
  assert.equal(assessment.items[pending.id].snapshotHash, originalHash);
  assert.deepEqual(assessment.snapshot, original);

  const unknown = await f.state();
  unknown.assessment.snapshot.scoringSources.files['content/swt-plain-samples.json'].sha256 = '0'.repeat(64);
  unknown.assessment.snapshotHash = digest(unknown.assessment.snapshot);
  assert.throws(() => f.engine.validate(unknown), { status: 409 });
});

test('Exam-flow upgrade finishes the exact prior snapshot without repeating confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/exam-flow-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Reading history presentation upgrade finishes the exact prior snapshot without repeating confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/reading-history-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Reading account storage upgrade finishes the exact prior snapshot without repeating confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/reading-storage-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

for(const phase of ['verified-interruption','practice-list-navigation','read-only-practice'])test(phase+' preserves the preceding Full Mock snapshot and confirmed marks',async t=>{
 let calls=0;
 const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const pins=require('../content/full-mock/'+phase+'-compatible-pins.json');
 const original=require('./helpers/sst-coaching-baseline').practiceReleaseBaseline(f.engine.snapshot,pins);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);
 await f.engine.drain();
 assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const completed=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});
 await f.engine.drain();
 assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.snapshot,original);
 assert.deepEqual((await f.state()).assessment.items,completed);
});

test('Individual Reading workspace finishes the deployed frozen mock without regrading confirmed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/practice-workspace-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const file of ['public/reading-practice.js','speaking-scoring.js','server.js'])test('Reading workspace compatibility rejects drift in '+file,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/practice-workspace-compatible-sources.json'))};original.scoringSources.files[file].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Shared practice libraries finish the exact deployed Full Mock snapshot without repeating confirmed grades',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original={...structuredClone(f.engine.snapshot),scoringSources:require('../content/full-mock/library-compatible-sources.json')};
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

const {imageFeedbackBaseline,legacyReportBaseline,practiceQuestionFirstBaseline,practiceFeedbackBaseline}=require('./helpers/sst-coaching-baseline');
for(const [release,baseline] of [['Describe Image feedback',imageFeedbackBaseline],['legacy report fix',legacyReportBaseline],['question-first feedback',practiceQuestionFirstBaseline],['practice feedback',practiceFeedbackBaseline]])test('The '+release+' release retains prior Full Mock snapshots and finished marks',async t=>{
 let calls=0;
 const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const original=baseline(f.engine.snapshot);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();
 assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();
 assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);
 assert.deepEqual((await f.state()).assessment.snapshot,original);
});
for(const file of ['public/reading-practice.js','speaking-scoring.js','server.js'])test('Shared library compatibility rejects drift in '+file,async t=>{
 const f=await fixture(t),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/library-compatible-sources.json'))};original.scoringSources.files[file].sha256='0'.repeat(64);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Staff login upgrade retains frozen assessment sources and completed marks',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const pins=require('../content/full-mock/staff-login-compatible-pins.json');
 const original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(require('../content/full-mock/listening-skill-compatible-sources.json').previous)};
 original.scoringSources.files['server.js'].sha256=pins.oldServer;
 original.scoringSources.files['full-mock/assessment.js'].sha256=pins.oldAssessment;
 assert.equal(digest(original.scoringSources),pins.oldSourcesDigest);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);
 await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);
 assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});
test('Staff login compatibility rejects unreviewed server drift',async t=>{
 const f=await fixture(t),original=structuredClone(f.engine.snapshot),pins=require('../content/full-mock/staff-login-compatible-pins.json');
 original.scoringSources.files['server.js'].sha256='0'.repeat(64);
 original.scoringSources.files['full-mock/assessment.js'].sha256=pins.oldAssessment;
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await assert.rejects(f.engine.request('alice',f.id),error=>error.status===409);
});

test('Listening integration retains exact previous Full Mock snapshots and successful native grades',async t=>{
 let calls=0;const f=await fixture(t,{adapters:{assess:async q=>{calls++;return full(q);}}});
 const upgrade=require('../content/full-mock/listening-skill-compatible-sources.json'),original={...structuredClone(f.engine.snapshot),scoringSources:structuredClone(upgrade.previous)};
 assert.equal(digest(original.scoringSources),upgrade.previousDigest);assert.equal(digest(require('../content/full-mock/di-number-context-previous-sources.json')),upgrade.currentDigest);
 assert.deepEqual(f.engine.snapshot.scoringSources,require('../content/full-mock/scoring-lock.json').snapshot);
 await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
 await f.engine.request('alice',f.id);await f.engine.drain();assert.equal((await f.engine.results('alice',f.id)).ready,true);
 const marked=structuredClone((await f.state()).assessment.items);await f.engine.request('alice',f.id,{retry:true});await f.engine.drain();assert.equal(calls,65);assert.deepEqual((await f.state()).assessment.items,marked);assert.deepEqual((await f.state()).assessment.snapshot,original);
});


for (const [change, baseline] of [['Practice Next', 'practiceNextBaseline'], ['Speaking Mock Repeat Sentence alignment', 'speakingMockRepeatBaseline']]) test(change+' preserves the exact previous Full Mock snapshot',async t=>{
  const f=await fixture(t,{adapters:{assess:async q=>full(q)}});
  const original=require('./helpers/sst-coaching-baseline')[baseline](f.engine.snapshot);
  await f.store.update('alice',f.id,state=>{state.assessment=require('../full-mock/assessment').stateFor(original);return state;});
  await f.engine.request('alice',f.id);await f.engine.drain();
  assert.equal((await f.engine.results('alice',f.id)).ready,true);
  assert.deepEqual((await f.state()).assessment.snapshot,original);
});

test('Complete-coverage submission stays pending across repeated provider failures and publishes automatically after recovery',async t=>{
 const {ALL_QUESTIONS_POLICY}=require('../full-mock/aggregation');
 const {DELAYS}=require('../mock-recovery-policy');
 const target=paper.questions.find(row=>row.question.type==='essay').question.id;
 let at=1000,online=false,requests=0;
 const f=await fixture(t,{now:()=>at,adapters:{assess:async q=>{
   if(q.id!==target)return full(q);
   requests++;
   return online?full(q):{status:'failed',reason:'writing-unavailable',stages:{writing:{status:'failed',failureCode:429,uncertain:false}}};
 }}});
 await f.store.update('alice',f.id,a=>{a.assessment=require('../full-mock/assessment').stateFor(f.engine.snapshot);
   a.assessment.completionPolicy={version:ALL_QUESTIONS_POLICY,snapshotHash:a.assessment.snapshotHash};return a;});
 await f.engine.request('alice',f.id);await f.engine.drain();
 const before=await f.state();
 for(let round=0;round<=DELAYS.length;round++){
   const current=await f.state();
   const report=await f.engine.results('alice',f.id);
   assert.equal(report.assessedCount,64);assert.equal(report.excludedCount,0);assert.equal(report.ready,false);
   assert.ok(Object.values(report.profiles).every(profile=>profile.practiceIndex===null&&profile.practiceIndexRange===null));
   assert.equal(current.assessment.recovery.status,'scheduled');
   at=current.assessment.recovery.nextAt;
   await f.engine.recover();await f.engine.drain();
 }
 online=true;at=(await f.state()).assessment.recovery.nextAt;
 await f.engine.recover();await f.engine.drain();
 const final=await f.engine.results('alice',f.id),after=await f.state();
 assert.equal(final.ready,true);assert.equal(final.assessedCount,65);assert.equal(final.excludedCount,0);
 assert.equal(requests,DELAYS.length+3);
 assert.deepEqual(after.responses,before.responses);
 for(const [id,item] of Object.entries(before.assessment.items))if(item.status==='assessed')assert.deepEqual(after.assessment.items[id],item);
});

test('A previously published Full Mock automatically recovers an excluded SGD and Essay while retaining the 63 verified marks',async t=>{
 const {COMPLETION_POLICY}=require('../full-mock/aggregation');
 const exclusions=require('../full-mock/exclusions');
 const targets=paper.questions.filter(row=>['sgd','essay'].includes(row.question.type))
  .filter((row,i,list)=>list.findIndex(other=>other.question.type===row.question.type)===i);
 const feedback={sgd:'Explain where the speakers disagreed.',essay:'Use a specific example to support your main claim.'};
 const failures={sgd:429,essay:'ESSAY_OUTPUT_FORMAT'};
 const recovered=q=>adapters.result(q,adapters.maxima(q),{native:{feedback:{content:feedback[q.type]}}});
 const calls=[];
 let at=1000;
 const f=await fixture(t,{now:()=>at,assemble:async()=>({status:'ready',recording:{mime:'audio/wav',data:'fixture'}}),
  adapters:{assess:async(q,_response,options)=>{
   assert.equal(options.requireCompleteResult,true);
   assert.equal(options.completionPolicy,COMPLETION_POLICY);
   assert.ok(targets.some(row=>row.question.id===q.id),'Verified questions must be reused');
   const stageName=q.type==='essay'?'writing':'content';
   assert.equal(options.previous[stageName].failureCode,failures[q.type]);
   calls.push(q.id);
   return q.type==='essay'
     ? {status:'failed',reason:'writing-unavailable',stages:options.previous}
     : recovered(q);
  }}});
 const previous=require('./helpers/sst-coaching-baseline').historicalRecoveryBaseline(f.engine.snapshot);
 await f.store.update('alice',f.id,state=>{
  state.assessment=require('../full-mock/assessment').stateFor(previous);
  const assessment=state.assessment;
  assessment.completionPolicy={version:COMPLETION_POLICY,snapshotHash:assessment.snapshotHash};
  for(const [i,candidate] of paper.questions.entries()){
   const response=state.responses[i+1],q=candidate.question;
   const target=targets.includes(candidate);
   if(target&&q.type==='sgd')response.segments=[{id:'saved-audio',mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
   if(target&&q.type==='essay')response.answer=['The saved essay has material to assess.'];
   const failure=q.type==='essay'?'writing':'content';
   assessment.items[candidate.id]={status:target?'failed':'assessed',inputHash:require('../full-mock/aggregation').inputHash(response),snapshotHash:assessment.snapshotHash,
     ...(target?{reason:failure+'-unavailable',stages:{[failure]:{status:'failed',failureCode:failures[q.type],uncertain:false}}}:{result:full(q)})};
  }
  assert.equal(exclusions.releaseAvailable(state,paper,at),true);
  assessment.status='complete';
  assessment.excludedRecovery={status:'no-eligible-questions',snapshotHash:assessment.snapshotHash,at};
  return state;
 });
 const before=await f.state();
 assert.equal(exclusions.pendingExcludedRecovery(before),true);
 assert.deepEqual(exclusions.recoverableExcludedQuestions(before,paper),targets.map(q=>q.id));
 const unsafe=structuredClone(before),target=targets[0];
 const job=unsafe.assessment.items[target.id];
 Object.values(job.stages)[0].uncertain=true;
 delete unsafe.assessment.exclusions[target.id];
 assert.equal(exclusions.releaseAvailable(unsafe,paper,at),true);
 assert.equal(exclusions.recoverableExcludedQuestions(unsafe,paper).includes(target.id),false);
 const generic=structuredClone(before),genericJob=generic.assessment.items[target.id];
 genericJob.stages.content.failureCode='provider';
 delete generic.assessment.exclusions[target.id];
 assert.equal(exclusions.releaseAvailable(generic,paper,at),true);
 assert.equal(exclusions.recoverableExcludedQuestions(generic,paper).includes(target.id),false);
 assert.equal((await f.engine.results('alice',f.id)).assessedCount,63);
 await f.engine.recover();await f.engine.drain();
 const pending=await f.state(),pendingReport=await f.engine.results('alice',f.id);
 assert.equal(pendingReport.ready,false);
 assert.equal(pendingReport.assessedCount,64);
 assert.equal(pendingReport.excludedCount,0);
 assert.equal(pendingReport.profiles.overall.practiceIndexRange,null);
 assert.equal(pending.assessment.excludedRecovery.status,'reopened');
 assert.deepEqual(pending.assessment.excludedRecovery.priorExclusions,before.assessment.exclusions);
 assert.deepEqual(pending.assessment.snapshot,before.assessment.snapshot);
 await f.engine.stop();
 const restarted=createEngine({store:f.store,now:()=>at,adapters:{assess:async q=>{
  assert.equal(q.type,'essay');calls.push(q.id);return recovered(q);
 }}});
 f.engines.push(restarted);
 at=pending.assessment.recovery.nextAt;
 await restarted.recover();await restarted.drain();
 const after=await f.state(),final=require('../full-mock/report').buildReport(paper,after);
 assert.equal(final.ready,true);
 assert.equal(final.assessedCount,65);
 assert.equal(final.excludedCount,0);
 for(const target of targets){
  const item=final.items[paper.questions.indexOf(target)];
  assert.equal(item.feedback.criteria.find(criterion=>criterion.key==='content').feedback,feedback[item.type]);
 }
 assert.equal(after.assessment.excludedRecovery.status,'published');
 assert.equal(after.assessment.excludedRecovery.version,exclusions.EXCLUDED_RECOVERY_VERSION);
 assert.deepEqual(after.responses,before.responses);
 for(const [id,item] of Object.entries(before.assessment.items))if(item.status==='assessed')assert.deepEqual(after.assessment.items[id],item);
 await restarted.recover();await restarted.drain();
 assert.equal(calls.length,3);
});

for(const essayCompletes of [true,false])test('One approved independent Full Mock recovery '+(essayCompletes?'publishes both verified marks':'preserves the prior exclusion on an unconfirmed fresh outcome'),async t=>{
 const aggregation=require('../full-mock/aggregation'),exclusions=require('../full-mock/exclusions');
 const targets=['sgd','essay'].map(type=>paper.questions.find(row=>row.question.type===type));
 const f=await fixture(t),at=750000;
 const snapshot=require('./helpers/sst-coaching-baseline').independentRecoveryBaseline(f.engine.snapshot);
 await f.store.update('alice',f.id,state=>{
  const a=state.assessment=require('../full-mock/assessment').stateFor(snapshot);
  a.completionPolicy={version:aggregation.COMPLETION_POLICY,snapshotHash:a.snapshotHash};
  paper.questions.forEach((row,index)=>{
   const response=state.responses[index+1],type=row.question.type,target=targets.includes(row);
   if(target&&type==='sgd')response.segments=[{id:'saved-audio',mime:'audio/wav',finished:true,chunkCount:1,chunks:{0:{stored:true}}}];
   if(target&&type==='essay')response.answer=['The original essay.'];
   const receipt=type==='essay'?{failureCode:23,uncertain:true,recoveryBlocked:true}:{failureCode:'provider',uncertain:false};
   a.items[row.id]={inputHash:aggregation.inputHash(response),snapshotHash:a.snapshotHash,status:target?'failed':'assessed',
    ...(target?{reason:type==='essay'?'writing-unavailable':'content-unavailable',stages:{[type==='essay'?'writing':'content']:{status:'failed',...receipt}}}:{result:full(row.question)})};
  });
  assert.equal(exclusions.releaseAvailable(state,paper,1000),true);
  a.status='complete';a.excludedRecovery={version:exclusions.EXCLUDED_RECOVERY_VERSION,status:'no-eligible-questions',snapshotHash:a.snapshotHash,at:at-1};
  return state;
 });
 const before=await f.state(),calls=[];
 const config={operation:'independent-test-approval',owner:'alice',attempt:f.id,paper:paper.id,paperVersion:paper.version,
   questions:targets.map(row=>row.id),expiresAt:at+100000};
 const engineOptions={store:f.store,now:()=>at,independentRecovery:config,
  assemble:async()=>({status:'ready',recording:{mime:'audio/wav',data:'fixture'}}),adapters:{assess:async(q,response,options)=>{
   assert.deepEqual(options.previous,{});assert.match(options.independentRecoveryId,/^[a-f0-9]{64}$/);
   assert.equal((await f.engine.results('alice',f.id)).assessedCount,63);
   if(q.type==='essay'){assert.equal(options.durableEssay,true);assert.deepEqual(response.answer,['The original essay.']);}
   calls.push(q.type);
   if(q.type==='essay'&&!essayCompletes)throw Error('Synthetic original result did not return');
   return adapters.result(q,adapters.maxima(q),{native:{feedback:{content:'Reviewed from the saved answer.'}}});
  }}};
 const engines=[createEngine(engineOptions),createEngine(engineOptions)];f.engines.push(...engines);
 await Promise.all(engines.map(engine=>engine.recover()));await Promise.all(engines.map(engine=>engine.drain()));
 await Promise.all(engines.map(engine=>engine.recover()));await Promise.all(engines.map(engine=>engine.drain()));
 const after=await f.state(),report=require('../full-mock/report').buildReport(paper,after),operation=after.assessment.independentRecovery;
 assert.deepEqual(calls,['sgd','essay']);assert.deepEqual(after.responses,before.responses);
 assert.deepEqual(after.assessment.snapshot,before.assessment.snapshot);
 for(const [id,job] of Object.entries(before.assessment.items))if(job.status==='assessed')assert.deepEqual(after.assessment.items[id],job);
 assert.equal(report.ready,true);assert.equal(report.assessedCount,essayCompletes?65:64);
 assert.equal(operation.status,essayCompletes?'published':'partial');
 for(const target of targets){
  assert.deepEqual(operation.items[target.id].priorJob,before.assessment.items[target.id]);
  assert.deepEqual(operation.items[target.id].priorExclusion,before.assessment.exclusions[target.id]);
 }
 if(!essayCompletes){
  const id=targets[1].id;
  assert.equal(operation.items[id].status,'outcome-unconfirmed');
  assert.deepEqual(after.assessment.exclusions[id],before.assessment.exclusions[id]);
  assert.deepEqual(after.assessment.items[id],before.assessment.items[id]);
 }
});

test('Portal renewal login wiring accepts the previous scoring snapshot and rejects source drift', () => {
 const assessment = require('../full-mock/assessment');
 const pins = require('../content/full-mock/portal-renewal-compatible-pins.json');
 const adapters = { assess: () => { throw Error('Validation must not grade.'); } };
 const engine = assessment.createEngine({ store: {}, adapters });
 const previous = structuredClone(engine.snapshot);
 Object.assign(previous.scoringSources.files, pins.previousFiles);
 const state = { paperHash: previous.paperHash, assessment: assessment.stateFor(previous) };
 assert.equal(engine.validate(state), adapters);
 assert.deepEqual(state.assessment.snapshot, previous);
 previous.scoringSources.files['server.js'].sha256 = '0'.repeat(64);
 state.assessment = assessment.stateFor(previous);
 assert.throws(() => engine.validate(state), /different assessment version/);
});
