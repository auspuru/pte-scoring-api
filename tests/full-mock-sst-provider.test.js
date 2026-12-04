'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const assessment=require('../full-mock/assessment');
const provider=require('../mock-content-provider');
const {digest}=require('../full-mock/paper');

test('New scoring selects Luna for text assessment and retains Azure delivery',()=>{
  const luna=assessment.configuration({},provider.LUNA_MODEL,provider.LUNA_MODEL);
  const earlier=assessment.configuration({},provider.LUNA_MODEL);
  for(const task of ['speakingContent','swt','sst','essay']) assert.equal(luna[task].model,provider.LUNA_MODEL);
  assert.equal(luna.essay.provider,'openai');
  assert.equal(luna.essay.reasoningEffort,'high');
  assert.equal(earlier.essay.model,provider.MODEL);
  assert.equal(earlier.essay.reasoningEffort,provider.REASONING_EFFORT);
  assert.deepEqual(luna.delivery,earlier.delivery);
  assert.equal(luna.delivery.provider,'azure-speech-pronunciation');
});

test('A Claude SST release keeps its adapter alongside the earlier GPT snapshot',()=>{
  assert.deepEqual(assessment.claudeConfiguration({}).sst,{provider:'anthropic',model:'claude-haiku-4-5-20251001'});
  assert.deepEqual(assessment.configuration({}).sst,{provider:'openai',model:'gpt-6.1-sol'});
  const current={},previous={};
  const engine=assessment.createEngine({store:{},adapters:current,previousAdapters:previous,
    providerConfiguration:assessment.claudeConfiguration({}),previousProviderConfiguration:assessment.configuration({})});
  const recent=engine.snapshot;
  assert.equal(engine.validate({paperHash:recent.paperHash,assessment:{version:assessment.VERSION,snapshot:recent,snapshotHash:digest(recent)}}),current);
  const priorClaude={...recent,scoringSources:require('../content/full-mock/sst-form-previous-sources.json')};
  assert.equal(engine.validate({paperHash:priorClaude.paperHash,assessment:{version:assessment.VERSION,snapshot:priorClaude,snapshotHash:digest(priorClaude)}}),current);
  const altered={...priorClaude,scoringSources:structuredClone(priorClaude.scoringSources)};
  altered.scoringSources.files['writing-lab-scoring.js'].sha256='0'.repeat(64);
  assert.throws(()=>engine.validate({paperHash:altered.paperHash,assessment:{version:assessment.VERSION,snapshot:altered,snapshotHash:digest(altered)}}),/different assessment version/);
  const frozen={...assessment.snapshot(assessment.configuration({})),
    scoringSources:require('../content/full-mock/sst-claude-previous-sources.json')};
  assert.equal(engine.validate({paperHash:frozen.paperHash,assessment:{version:assessment.VERSION,snapshot:frozen,snapshotHash:digest(frozen)}}),previous);
});

test('New mock SST uses OpenAI while in-progress Claude SST uses the frozen adapter',()=>{
  const pins=require('../content/full-mock/summary-provider-compatible-pins.json');
  const current={},previous={};
  const engine=assessment.createEngine({store:{},adapters:current,previousAdapters:previous,
    previousProviderConfiguration:assessment.claudeConfiguration({})});
  const validate=snapshot=>engine.validate({paperHash:snapshot.paperHash,
    assessment:{version:assessment.VERSION,snapshot,snapshotHash:digest(snapshot)}});
  assert.equal(engine.snapshot.configuration.sst.provider,'openai');
  assert.equal(validate(engine.snapshot),current);

  const frozen=require('./helpers/sst-coaching-baseline').sstCoachingBaseline(assessment.snapshot(assessment.claudeConfiguration({})));
  const vocabularyPins=require('../content/full-mock/swt-vocabulary-upgrade-pins.json');
  for (const [file,entry] of Object.entries(vocabularyPins.previousFiles)) {
    frozen.scoringSources.files[file]=structuredClone(entry);
  }
  assert.equal(digest(frozen.scoringSources),vocabularyPins.previousDigest);
  assert.equal(validate(frozen),previous);
  const practicePins=require('../content/full-mock/practice-provider-compatible-pins.json');
  for (const [file,sha256] of Object.entries(practicePins.previousFiles)) frozen.scoringSources.files[file].sha256=sha256;
  assert.equal(digest(frozen.scoringSources),practicePins.previousDigest);
  assert.equal(validate(frozen),previous);
  for (const [file,sha256] of Object.entries(pins.previousFiles)) frozen.scoringSources.files[file].sha256=sha256;
  assert.equal(digest(frozen.scoringSources),pins.previousDigest);
  assert.equal(validate(frozen),previous);

  const earlier={...frozen,configuration:assessment.configuration({})};
  assert.equal(validate(earlier),current);
  frozen.scoringSources.files['server.js'].sha256='0'.repeat(64);
  assert.throws(()=>validate(frozen),/different assessment version/);
});

test('Saved Luna, Sol and Claude snapshots keep their original adapters after release verification',()=>{
  const current={},previousLuna={},sol={},claudeSst={},legacy={};
  const { speakingRecordingUploadBaseline, releaseVerificationBaseline, lunaSnapshotActivationBaseline, lunaActivationBaseline, retiredAudioReviewBaseline, practiceProsodyFeedbackBaseline }=require('./helpers/sst-coaching-baseline');
  const engine=assessment.createEngine({store:{},adapters:current,
    providerConfiguration:assessment.configuration({},provider.LUNA_MODEL,provider.LUNA_MODEL),
    previousAdapters:sol,previousProviderConfiguration:assessment.configuration({},provider.MODEL),
    historicalAdapters:[{adapters:previousLuna,providerConfiguration:assessment.configuration({},provider.LUNA_MODEL)},
      {adapters:claudeSst,providerConfiguration:assessment.claudeConfiguration({},provider.MODEL)}],
    legacyAdapters:legacy,legacyProviderConfiguration:assessment.legacyConfiguration({})});
  const validate=snapshot=>engine.validate({paperHash:snapshot.paperHash,
    assessment:{version:assessment.VERSION,snapshot,snapshotHash:digest(snapshot)}});
  const paper=require('../full-mock/paper').loadPaper();
  const session=require('../full-mock/session').create(require('node:crypto').randomUUID(),paper,1000,{preview:true,assessmentSnapshot:engine.snapshotFor(paper)});
  assert.deepEqual(session.assessment.snapshot,engine.snapshot);
  assert.equal(session.assessment.snapshot.configuration.speakingContent.model,provider.LUNA_MODEL);
  assert.equal(engine.validate(session),current);
  assert.equal(validate(practiceProsodyFeedbackBaseline(engine.snapshot)),current);
  const hybrid={...engine.snapshot,configuration:assessment.configuration({},provider.LUNA_MODEL)};
  assert.equal(validate(retiredAudioReviewBaseline(hybrid)),previousLuna);
  assert.equal(validate(speakingRecordingUploadBaseline(hybrid)),previousLuna);
  assert.equal(validate(releaseVerificationBaseline(hybrid)),previousLuna);
  assert.equal(validate(lunaSnapshotActivationBaseline(hybrid)),previousLuna);
  assert.equal(validate(lunaActivationBaseline(assessment.snapshot(assessment.configuration({},provider.MODEL)))),sol);
  assert.equal(validate(lunaActivationBaseline(assessment.snapshot(assessment.claudeConfiguration({},provider.MODEL)))),claudeSst);
  assert.equal(validate(lunaActivationBaseline(assessment.snapshot(assessment.legacyConfiguration({})))),legacy);

  const altered=releaseVerificationBaseline(hybrid);
  altered.scoringSources.files['full-mock/adapters.js'].sha256='0'.repeat(64);
  assert.throws(()=>validate(altered),{status:409});
});
