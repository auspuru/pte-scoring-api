'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID, createHash } = require('node:crypto');
const express = require('express');
const { parseHTML } = require('linkedom');
const { loadPaper, digest } = require('../full-mock/paper');
const session = require('../full-mock/session');
const assessment = require('../full-mock/assessment');
const { inputHash } = require('../full-mock/aggregation');
const adapters = require('../full-mock/adapters');
const reports = require('../full-mock/report');
const renderer = require('../public/full-mock-report');
const { installFullMock } = require('../full-mock/api');
const { createController } = require('../public/full-mock-client');
const paper = loadPaper();
function full(q) { return adapters.result(q, adapters.maxima(q)); }
function complete(snapshot = assessment.snapshot()) {
  const state = session.create(randomUUID(), paper, 1000000, { preview:true, assessmentSnapshot:snapshot });
  session.end(state, paper, 1060000); state.assessment.status = 'complete';
  paper.questions.forEach((candidate, index) => { state.assessment.items[candidate.id] = { status:'assessed', inputHash:inputHash(state.responses[index + 1]), snapshotHash:state.assessment.snapshotHash, result:full(candidate.question), stages:{} }; });
  return state;
}
const containsKey = (value, key) => value && typeof value === 'object' && (Object.hasOwn(value, key) || Object.values(value).some(child => containsKey(child, key)));

test('Submitted report projects all 65 answers and 22 rubrics, retains native feedback and never mutates or grades', () => {
  const state = complete(), first = paper.questions[0], job = state.assessment.items[first.id];
  job.stages = { transcription:{ status:'complete', value:'Exact saved words' }, content:{ status:'complete', value:{ overview:'Saved content feedback', strengths:['Accurate wording'], coverage:[{ point:'A fact', status:'covered', evidence:'saved words', feedback:'Supported' }], apiKey:'SECRET-CONTENT' } }, delivery:{ status:'complete', traits:{ pronunciation:{ score:5, provider:'SECRET-PROVIDER' } } } };
  job.result.native = { feedback:{ content:'Saved criterion feedback' }, feedbackIssues:[{ trait:'content', priority:'minor', affectsScore:false, evidence:{ essayQuote:'Exact saved words' }, explanation:'A saved explanation', suggestedChange:'A saved change' }], errors:[{ phrase:'saved', correction:'original', explanation:'Saved correction' }], prompt:'SECRET-PROMPT' };
  const original = JSON.stringify(state), report = reports.buildReport(paper, state);
  assert.equal(report.ready, true); assert.equal(report.items.length, 65); assert.equal(new Set(report.items.map(row => row.type)).size, 22);
  assert.equal(report.items[0].transcript, 'Exact saved words'); assert.equal(report.items[0].feedback.criteria[0].feedback, 'Saved criterion feedback');
  assert.equal(report.items[0].feedback.coverage[0].evidence, 'saved words'); assert.equal(report.items[0].feedback.issues[0].suggestedChange, 'A saved change');
  for (let index = 0; index < 65; index++) { assert.equal(report.items[index].id, paper.questions[index].id); assert.deepEqual(report.items[index].answer, state.responses[index + 1].answer); assert.deepEqual(report.items[index].maxima, adapters.maxima(paper.questions[index].question)); }
  assert.equal(report.official, false); assert.equal(report.calibrated, false); assert.equal(report.profiles.overall.practiceIndex, null);
  assert.match(report.interpretation.calibration, /Not yet calibrated/); assert.equal(report.items.some(item => item.type === 'intro'), false);
  assert.equal(report.priorities.length, 0); assert(!JSON.stringify(report).includes('SECRET-')); assert.equal(containsKey(report, 'stages'), false); assert.equal(containsKey(report, 'snapshot'), false);
  assert.equal(JSON.stringify(state), original);
});
test('Incomplete, stale and review-only assessments keep affected indices pending and cannot become weaknesses', () => {
  const state = complete(), essay = paper.questions.find(row => row.question.type === 'essay'), job = state.assessment.items[essay.id];
  job.status = 'failed'; job.reason = 'provider key SECRET'; state.assessment.status = 'needs-attention';
  let report = reports.buildReport(paper, state, state.submittedAt); assert.equal(report.ready, false); assert.equal(report.profiles.writing.practiceIndex, null); assert.equal(report.profiles.speaking.practiceIndex, 90);
  assert.equal(report.priorities.length, 0); assert.equal(report.retryAvailable, true); assert.equal(report.items.find(row => row.id === essay.id).total, undefined); assert(!JSON.stringify(report).includes('SECRET'));
  const first = state.assessment.items[paper.questions[0].id]; first.inputHash = 'stale'; first.stages = { transcription:{ status:'complete', value:'Stale transcript' } };
  report = reports.buildReport(paper, state, state.submittedAt); assert.equal(report.items[0].transcript, ''); assert.equal(report.items[0].feedback.criteria.length, 0);
  first.inputHash = inputHash(state.responses[1]); first.status = 'pending'; first.reason = 'late-recording'; delete first.result;
  job.status = 'assessed'; delete job.reason;
  report = reports.buildReport(paper, state, state.submittedAt); assert.equal(report.items[0].assessment.label, 'Recording needs recovery'); assert.equal(report.retryAvailable, false);
});
test('A published fresh Speaking assessment shows its Content change in the student report', () => {
  const state = complete();
  const index = paper.questions.findIndex(candidate => candidate.question.type === 'rts');
  const { id, question } = paper.questions[index];
  const job = state.assessment.items[id];
  const previousScores = job.result.scores;
  const freshResult = adapters.result(question, { ...previousScores, content:previousScores.content-1 });
  job.result = freshResult;
  const items = [{ questionId:id, status:'complete', previousScores, freshResult, publishedScores:freshResult.scores }];
  state.deliveryReassessments = {
    'current-policy-published':{ batch:true, status:'published', policy:'current', publishedAt:1061000, items },
    'current-policy-review':{ batch:true, status:'review', policy:'current', items }
  };
  const changes = reports.buildReport(paper, state).scoreChanges;
  assert.equal(changes.length, 1);
  assert.equal(changes[0].changes[0].number, index+1);
  assert.deepEqual(changes[0].changes[0].traits, [{
    trait:'Content', before:previousScores.content, after:freshResult.scores.content, maximum:freshResult.maxima.content
  }]);
});
test('Practice priorities use verified native fractions, and late recovered text remains separate from the scored answer', () => {
  const state = complete(), candidate = paper.questions.find(row => row.question.type === 'essay'), index = paper.questions.indexOf(candidate) + 1, response = state.responses[index];
  response.answer = ['Timed answer']; state.assessment.items[candidate.id].inputHash = inputHash(response);
  state.assessment.items[candidate.id].result = adapters.zero(candidate.question, 'Native Form gate');
  state.recoveries.push({ itemToken:response.token, answer:['Late recovered answer'], receivedAt:1061000, status:'needs-review' });
  const report = reports.buildReport(paper, state), item = report.items[index - 1];
  assert.deepEqual(item.answer, ['Timed answer']); assert.deepEqual(item.recovered[0].answer, ['Late recovered answer']);
  assert.equal(report.priorities[0].type, 'essay'); assert.equal(report.priorities[0].path, '#/essays'); assert.equal(item.feedback.gated, true);
  assert(item.feedback.criteria.every(row => row.earned === 0 && /zero/i.test(row.feedback)));
  const { document } = parseHTML(renderer.review(item)); assert.match(document.querySelector('.fm-recovery').textContent, /has not replaced your timed answer/);
});
test('Speaking delivery retains existing acoustic coaching and projects it without changing native marks', async () => {
  const state = complete(), candidate = paper.questions.find(row => row.question.type === 'rs'), position = paper.questions.indexOf(candidate) + 1;
  state.responses[position].reason = 'submitted';
  const service = adapters.createAdapters({ transcribe:async () => candidate.question.text, assessDelivery:async () => ({ deliveryVersion:'saved-delivery-version', deliveryProvider:'private-provider', pronunciation:{ score:4, descriptor:'Generally clear sounds.', coaching:'Practise the final consonant.', words:[{ word:'entrance', errorType:'Mispronunciation', private:'SECRET' }] }, fluency:{ score:5, descriptor:'Connected speech.', coaching:'Keep a steady pace.' } }) });
  const marked = await service.assess(candidate.question, state.responses[position], { recording:{} }), { stages, ...result } = marked;
  state.assessment.items[candidate.id] = { status:'assessed', result, stages, inputHash:inputHash(state.responses[position]), snapshotHash:state.assessment.snapshotHash };
  const item = reports.buildReport(paper, state).items[position - 1];
  assert.equal(item.scores.pronunciation, 4); assert.match(item.feedback.criteria.find(row => row.key === 'pronunciation').feedback, /Practise the final consonant/);
  assert.deepEqual(item.feedback.criteria.find(row => row.key === 'pronunciation').practiceWords, ['entrance']);
  assert(!JSON.stringify(item).includes('private-provider')); assert(!JSON.stringify(item).includes('SECRET'));
});
test('Full Mock speaking shows /6 Content and Azure /90 delivery with replayable mistakes', () => {
  const {STRICT_VERSION}=require('../speaking-delivery');
  const state=complete(), candidate=paper.questions.find(row=>row.question.type==='rs');
  const index=paper.questions.indexOf(candidate), response=state.responses[index+1], job=state.assessment.items[candidate.id];
  const segment={id:randomUUID(),mime:'audio/webm',finished:true,chunkCount:1,chunks:{0:{stored:true}}};
  response.segments=[segment];
  job.inputHash=inputHash(response);
  job.result=adapters.result(candidate.question,{content:2,pronunciation:4,fluency:4});
  job.stages={
    content:{status:'complete',value:{version:require('../speaking-pearson-content').SINGLE_REVIEW_VERSION,transcript:'The words actually heard.'}},
    delivery:{status:'complete',traits:{
      pronunciation:{score:4,provider:'azure-speech-pronunciation',version:STRICT_VERSION,raw:96.4,evidence:[
        {kind:'practice-cue',phrase:'reading',start:1,end:1.25,observation:'Replay this word.'}
      ]},
      fluency:{score:4,provider:'azure-speech-pronunciation',version:STRICT_VERSION,raw:91.1,evidence:[
        {kind:'practice-cue',phrase:'notes … class',start:1.3,end:2.75,observation:'Listen for a long gap.'}
      ]}
    }}
  };
  const item=reports.buildReport(paper,state).items[index];
  assert.deepEqual(item.scores,{content:2,pronunciation:4,fluency:4});
  assert.equal(item.transcript,'The words actually heard.');
  const {document}=parseHTML(renderer.review(item));
  assert.deepEqual([...document.querySelectorAll('.ipr-trait strong')].map(node=>node.textContent),['4','86.8','82']);
  assert.deepEqual([...document.querySelectorAll('.ipr-trait small')].map(node=>node.textContent),['/6','/90','/90']);
  assert.deepEqual([...document.querySelectorAll('td a[data-speaking-replay]')].map(node=>node.dataset.start),['1','1.3']);
  assert.doesNotMatch(document.querySelector('article').textContent,/Prosody|10\/13 marks/);
  state.deliveryReassessments={published:{status:'published',publishedAt:1061000,questionId:candidate.id,
    previous:structuredClone(job),publishedScores:job.result.scores,
    result:{pronunciation:{score:4,raw:96.8},fluency:{score:4,raw:91.1}}}};
  assert.deepEqual(reports.buildReport(paper,state).scoreChanges[0].changes[0].traits,[
    {trait:'Pronunciation',before:86.8,after:87.1,maximum:90}
  ]);
  const earlier=complete(require('./helpers/sst-coaching-baseline').strictAzureDeliveryBaseline(state.assessment.snapshot));
  const earlierJob=earlier.assessment.items[candidate.id];
  assert.equal(reports.buildReport(paper,earlier).items[index].deliveryScale,undefined);
  Object.assign(earlierJob,{result:job.result,stages:job.stages,scoringReassessment:{policy:'current',snapshotHash:state.assessment.snapshotHash}});
  const reassessed=reports.buildReport(paper,earlier).items[index];
  assert.equal(reassessed.deliveryScale,90);
  assert.equal(reassessed.feedback.criteria.find(row=>row.key==='pronunciation').score90,86.8);
});
test('Speaking delivery report projects contextual Fluency evidence with replay times', () => {
  const state = complete(), job = state.assessment.items[paper.questions[0].id];
  job.stages.delivery = { status:'complete', traits:{ fluency:{ score:5, reason:'The grouping makes the contrast easy to hear.', provider:'private-provider', evidence:[
    { start:2, end:3.4, phrase:'Keep this idea together', impact:'', praat:{pauseSeconds:.33,pitchSpanSemitones:3.6,intensityDeltaDb:.2}, private:'SECRET' },
    { start:5, end:1, phrase:'Malformed range', impact:'' }
  ] } } };
  const item = reports.buildReport(paper, state).items[0];
  assert.deepEqual(item.feedback.criteria.find(row => row.key === 'fluency').evidence, ['2.0–3.4s · “Keep this idea together” · Longest quiet interval 0.33s · Pitch span 3.6 semitones · Level +0.2 dB vs recording']);
  assert.match(renderer.review(item), /2\.0–3\.4s/);
  assert.match(renderer.review(item), /makes the contrast easy to hear/);
  assert.match(renderer.review(item), /Longest quiet interval 0\.33s/);
  assert(!JSON.stringify(item).includes('private-provider'));
  assert(!JSON.stringify(item).includes('SECRET'));
});
test('Full Mock reports show acoustic observations separately from the Azure mark',()=>{
  const state=complete(),job=state.assessment.items[paper.questions[0].id];
  job.stages.delivery={status:'complete',traits:{fluency:{score:5,evidence:[
    {kind:'acoustic-observation',start:2,end:3.1,observation:'Listen for whether this pause separates ideas.',praat:{pauseSeconds:1.1}},
    {kind:'acoustic-observation',start:0,end:10,observation:'Listen for changes in pitch.',praat:{pitchSpanSemitones:3.6}},
    {kind:'acoustic-observation',start:3,end:2,observation:'Invalid range',praat:{pauseSeconds:1}}
  ]}}};
  const item=reports.buildReport(paper,state).items[0];
  const fluency=item.feedback.criteria.find(row=>row.key==='fluency');
  assert.equal(fluency.earned,5);
  assert.deepEqual(fluency.evidence,[
    '2.0–3.1s · Listen for whether this pause separates ideas. · Longest quiet interval 1.10s',
    '0.0–10.0s · Listen for changes in pitch. · Pitch span 3.6 semitones'
  ]);
  assert.match(renderer.review(item),/Longest quiet interval 1\.10s/);
});
test('Full Mock v4 feedback links the final Fluency mark, replay phrase and next practice step',()=>{
  const {QUICK_RECOVERY_VERSION}=require('../speaking-fluency');
  const state=complete(),job=state.assessment.items[paper.questions[0].id];
  job.result.scores.fluency=4;
  job.result.total-=1;
  job.stages.delivery={status:'complete',traits:{fluency:{
    score:4,version:QUICK_RECOVERY_VERSION,provider:'PRIVATE_REVIEWER',azureBand:2,
    reason:'The long stop breaks up your request.',coaching:'Take a breath before saying the whole request.',
    evidence:[
      {kind:'score-impact',phrase:'I need a refund',start:2.1,end:3.4,observation:'You stop mid-phrase.',
        impact:'The listener has to wait for the request.',praat:{pauseSeconds:.9}},
      {kind:'score-impact',phrase:'Wrong range',start:5,end:3}
    ]
  }}};
  const item=reports.buildReport(paper,state).items[0];
  const fluency=item.feedback.criteria.find(row=>row.key==='fluency');
  assert.equal(fluency.earned,4);
  assert.equal(fluency.feedback,'The long stop breaks up your request.');
  assert.equal(fluency.nextStep,'Take a breath before saying the whole request.');
  assert.equal(fluency.evidence.length,1);
  const html=renderer.review(item);
  assert.match(html,/Where you lost marks/);
  assert.deepEqual([fluency.delivery.evidence[0].start, fluency.delivery.evidence[0].end], [2.1, 3.4]);
  assert.match(html,/I need a refund/);
  assert.match(html,/What to practise next/);
  assert.doesNotMatch(html,/Longest quiet interval|PRIVATE_REVIEWER|Wrong range/);
  assert.equal(containsKey(item,'azureBand'),false);
});

test('Full Mock delivery feedback enables private clip links only for a verified continuous recording', () => {
  const state = complete();
  const segment = {id:randomUUID(), mime:'audio/webm', finished:true, chunkCount:1, chunks:{0:{stored:true}}};
  const candidate = paper.questions[0], response = state.responses[1], job = state.assessment.items[candidate.id];
  job.stages.delivery = {status:'complete', traits:{pronunciation:{score:5, evidence:[
    {kind:'strength', phrase:'<clear word>', start:1.1, end:1.7, observation:'This word came through clearly.', provider:'PRIVATE'},
    {kind:'practice-cue', phrase:'a second word', start:3, end:3.8, observation:'Repeat the word in your phrase.'},
    {kind:'practice-cue', phrase:'Outside recording window', start:120, end:128}
  ]}}};
  const project = segments => {
    response.segments = segments;
    job.inputHash = inputHash(response);
    const item = reports.buildReport(paper, state).items[0];
    return {item, document:parseHTML(renderer.review(item)).document};
  };
  const ready = project([segment]);
  const links = [...ready.document.querySelectorAll('a[data-speaking-replay]')];
  assert.deepEqual(links.map(link => [link.getAttribute('href'), link.dataset.start, link.dataset.end]),
    [['#fm-review-recording-' + segment.id, '1.1', '1.7'], ['#fm-review-recording-' + segment.id, '3', '3.8']]);
  assert.equal(ready.document.querySelector('mark').textContent, '<clear word>');
  assert.match(ready.document.textContent ?? ready.document.toString(), /Optional practice/);
  assert.doesNotMatch(JSON.stringify(ready.item), /PRIVATE|Outside recording window/);
  assert.equal(ready.document.querySelector('audio'), null);
  for (const segments of [[segment, {...segment, id:randomUUID()}], [{...segment, lateActivation:true}], [{...segment, finished:false}]]) {
    const fallback = project(segments);
    assert.equal(fallback.document.querySelector('a[data-speaking-replay]'), null);
    assert.doesNotMatch(fallback.document.toString(), /1\.10–1\.70s/);
    assert.equal(fallback.document.querySelectorAll('[data-kind="recording"]').length, segments.length);
    assert.equal(fallback.document.querySelector('mark').textContent, '<clear word>');
  }
  const asq = paper.questions.findIndex(row => row.question.type === 'asq');
  state.responses[asq + 1].segments = [segment];
  state.assessment.items[paper.questions[asq].id].inputHash = inputHash(state.responses[asq + 1]);
  const asqItem = reports.buildReport(paper, state).items[asq];
  assert.deepEqual(asqItem.feedback.criteria.map(row => row.key), ['content']);
  const asqReview = parseHTML(renderer.review(asqItem)).document;
  assert(asqReview.querySelector('[data-kind="recording"]'));
  assert.equal(asqReview.querySelector('a[data-speaking-replay]'), null);
});
test('SST review shows transcript ideas and only coverage tied to the verified saved answer', () => {
  const { sstIdeas } = require('../sst-idea-guide');
  const state = complete();
  const index = paper.questions.findIndex(row => row.question.type === 'sst' && sstIdeas(row.question));
  assert.ok(index >= 0, 'The frozen paper has a reviewed SST reference');
  const candidate = paper.questions[index], response = state.responses[index + 1], job = state.assessment.items[candidate.id];
  const guide = sstIdeas(candidate.question);
  response.answer = ['An exact phrase in the saved answer.'];
  job.inputHash = inputHash(response);
  const reviewed = guide.map((idea, position) => ({
    ...idea, status:position ? 'missed' : 'covered', evidence:position ? '' : 'exact phrase'
  }));
  job.result.native = { sstCoverage:{ ideas:reviewed, nextStep:'Connect the main ideas.', providerDebug:'SECRET' } };
  let item = reports.buildReport(paper, state).items[index];
  assert.deepEqual(item.feedback.sstCoverage, { ideas:reviewed, nextStep:'Connect the main ideas.' });
  assert.equal(item.total, job.result.total);
  assert.equal(item.reference.highlights.length, guide.length);
  for (const quote of item.reference.highlights.flat()) assert.ok(item.reference.text.includes(quote));
  assert.ok(item.reference.highlights.flat().length);
  const { document } = parseHTML(renderer.review(item));
  assert.match(document.body.innerHTML || document.toString(), /Key ideas from the transcript/);
  assert.match(document.toString(), /Connect the main ideas/);
  assert.equal(document.querySelectorAll('[data-fm="review-media"][data-kind="prompt"]').length, 1);
  assert.equal(document.querySelectorAll('#fm-review-prompt').length, 1);
  reviewed[0].evidence = 'invented phrase';
  item = reports.buildReport(paper, state).items[index];
  assert.deepEqual(item.feedback.sstCoverage, { ideas:guide });
  job.status = 'failed';
  item = reports.buildReport(paper, state).items[index];
  assert.equal(item.status, 'failed');
  assert.deepEqual(item.feedback.sstCoverage, { ideas:guide });
});
test('Reports reject active or corrupt records; historical reports preserve their saved profile versions', () => {
  const state = complete(), old = structuredClone(state);
  state.status = 'active'; assert.throws(() => reports.buildReport(paper, state), { status:409 });
  old.assessment.snapshot.weighting.profiles.writing.version = 'historical-writing-profile'; old.assessment.snapshotHash = digest(old.assessment.snapshot);
  old.assessment.snapshot.scoringSources.files['full-mock/adapters.js'].version = 'full-mock-adapters-2026-10-29.1';
  old.assessment.snapshotHash = digest(old.assessment.snapshot);
  Object.values(old.assessment.items).forEach(job => { job.result.version = 'full-mock-adapters-2026-10-29.1'; });
  Object.values(old.assessment.items).forEach(job => { job.snapshotHash = old.assessment.snapshotHash; });
  assert.equal(reports.buildReport(paper, old).profiles.writing.version, 'historical-writing-profile');
  old.paperHash = 'wrong'; assert.throws(() => reports.buildReport(paper, old), /integrity/);
  const tampered = complete(); tampered.assessment.snapshot.weighting.profiles.writing.weights.essay++;
  assert.throws(() => reports.buildReport(paper, tampered), /integrity/);
});
test('Every task review is readable and escaped, with no form controls that can change a sealed answer', () => {
  const report = reports.buildReport(paper, complete());
  report.title = '<script>attack()</script>'; report.items[0].reference.sample = '<img onerror=attack() src=x>';
  report.items[0].feedback.overview = '<svg onload=attack()>';
  const { document } = parseHTML(renderer.page(report, report.items[0].id));
  assert.equal(document.querySelector('script,svg,img:not(.ipr-logo)'), null); assert.match(document.querySelector('h1').textContent, /<script>/);
  assert.equal(document.querySelectorAll('.ipr-overall,.ipr-skill').length, 5); assert.match(document.querySelector('.ipr-overall').textContent, /90/);
  assert.equal(document.querySelectorAll('#fm-review-select option').length, 65);
  for (const item of report.items) {
    const { document:doc } = parseHTML(renderer.review(item)); assert(doc.querySelector('h3,h4')); assert.equal(doc.querySelector('textarea,input,select'), null); assert(doc.querySelector(item.type==='swt'?'details.swt-submitted-sample':'details.fm-reference'));
    assert.match(doc.querySelector('article header').textContent, item.deliveryScale===90 ? /Assessed/ : /marks/);
  }
});
test('Student reports show results and coaching without exposing calculation details', () => {
  const report = reports.buildReport(paper, complete()), marker = 'PRIVATE_CALCULATION_DETAILS';
  for (const key of Object.keys(report.interpretation)) report.interpretation[key] = marker;
  report.weightingVersion = marker; report.practiceIndexPolicy.version = marker;
  for (const profile of Object.values(report.profiles)) profile.version = marker;
  for (const item of report.items) {
    for (const issue of item.feedback.issues) issue.scoreRationale = marker;
    if (item.feedback.gated) {
      item.feedback.overview = marker;
      for (const criterion of item.feedback.criteria) criterion.feedback = marker;
    }
  }
  const { document } = parseHTML(renderer.page(report, report.items[0].id));
  assert.equal(document.querySelectorAll('.ipr-overall,.ipr-skill').length, 5);
  assert.equal(document.querySelector('.fm-method,.fm-interpretation'), null);
  assert.equal(document.querySelector('.fm-task-summary').hasAttribute('open'), false);
  assert(document.querySelector('[data-fm="retry"]').hasAttribute('hidden'));
  for (const markup of [renderer.page(report), renderer.history([reports.summary(paper, complete())]), ...report.items.map(renderer.review)]) {
    assert(!markup.includes(marker));
    // A prediction passage may use "holistic" as ordinary subject vocabulary.
    assert(!/How to read this report|native marks|Index policy|Overall uses|mark fractions|holistic (?:score|scoring|estimate|assessment|mark)|separate point deductions/i.test(markup));
  }
});

async function fixture(t) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-report-')), app = express(); app.use(express.json());
  const roles = { alice:'admin', bob:'admin', student:'user' }; let calls = 0;
  const service = installFullMock(app, { directory, now:() => 1060000, verifyToken:token => roles[token] ? token : null, getAccount:async uid => ({ role:roles[uid] }), assessment:{ adapters:{ assess:async q => { calls++; return full(q); } } } });
  const state = complete(service.assessor.snapshot), id = state.id;
  await service.store.create('alice', id, paper, () => state, 1000000);
  const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
  t.after(async () => { await service.stop(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); await fs.rm(directory, { recursive:true, force:true, maxRetries:3, retryDelay:10 }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function request(route, user = 'alice') { const reply = await fetch(base + '/api/full-mocks' + route, { headers:{ 'x-session-token':user } }); return { status:reply.status, headers:reply.headers, data:reply.headers.get('content-type')?.includes('json') ? await reply.json() : Buffer.from(await reply.arrayBuffer()) }; }
  return { service, roles, state, id, base, request, calls:() => calls };
}
test('Report/history APIs enforce ownership, preview access and submission, and return no secrets or paid reads', async t => {
  const f = await fixture(t), route = '/attempts/' + f.id;
  assert.equal((await f.request(route + '/report', '')).status, 401); assert.equal((await f.request(route + '/report', 'bob')).status, 404);
  f.roles.alice = 'user'; assert.equal((await f.request(route + '/report')).status, 403); assert.deepEqual((await f.request('/attempts')).data, []); f.roles.alice = 'admin';
  const report = await f.request(route + '/report'); assert.equal(report.status, 200); assert.equal(report.headers.get('cache-control'), 'no-store'); assert.equal(report.data.ready, true);
  const history = (await f.request('/attempts')).data; assert.equal(history.length, 1); assert.equal(history[0].completedCount, 65); assert.equal(history[0].durationSeconds, 60);
  for (const key of ['answer','answers','reference','responses','paper','transcript','snapshot','stages']) assert.equal(containsKey(history, key), false, key);
  const activeId = randomUUID(); await f.service.store.create('alice', activeId, paper, (id, at) => session.create(id, paper, at, { preview:true, assessmentSnapshot:f.service.assessor.snapshot }), 1060000);
  assert.equal((await f.request('/attempts/' + activeId + '/report')).status, 409);
  const audioItem = paper.questions.find(row => row.audio), asset = audioItem.audio.entry.audioSha256;
  assert.equal((await f.request('/attempts/' + activeId + '/review/' + audioItem.question.id + '/media/' + asset)).status, 409);
  assert.equal((await f.request(route + '/media/' + asset)).status, 404, 'Active-player route must remain closed after submission');
  assert.equal(f.calls(), 0);
});
test('Submitted prompt and recording playback verify task association and every saved byte', async t => {
  const f = await fixture(t), audioItem = paper.questions.find(row => row.audio), route = '/attempts/' + f.id + '/review/' + audioItem.question.id;
  const asset = audioItem.audio.entry.audioSha256, audio = await f.request(route + '/media/' + asset);
  assert.equal(audio.status, 200); assert.equal(audio.headers.get('cache-control'), 'no-store'); assert.equal(createHash('sha256').update(audio.data).digest('hex'), asset);
  assert.equal((await f.request(route + '/media/' + asset, 'bob')).status, 404);
  assert.equal((await f.request('/attempts/' + f.id + '/review/' + paper.questions[0].question.id + '/media/' + asset)).status, 404);
  const segment = { id:randomUUID(), mime:'audio/wav', finished:true, chunkCount:2, chunks:{}, lateActivation:true }, pieces = [Buffer.from('first'), Buffer.from('second')];
  for (let n = 0; n < pieces.length; n++) segment.chunks[n] = { ...await f.service.store.putChunk('alice', f.id, segment.id, n, segment.mime, pieces[n]), stored:true };
  const position = paper.questions.indexOf(audioItem) + 1;
  await f.service.store.update('alice', f.id, state => { state.responses[position].segments = [segment]; state.assessment.items[audioItem.id].inputHash = inputHash(state.responses[position]); return state; });
  const recording = await f.request(route + '/recordings/' + segment.id); assert.equal(recording.status, 200); assert.deepEqual(recording.data, Buffer.concat(pieces));
  const item = (await f.request('/attempts/' + f.id + '/report')).data.items[position - 1]; assert.equal(item.recordings[0].reviewRequired, true);
  assert.equal((await f.request('/attempts/' + f.id + '/review/' + paper.questions[0].question.id + '/recordings/' + segment.id)).status, 404);
  await f.service.store.update('alice', f.id, state => { state.responses[position].segments[0].chunks[0].sha256 = 'bad'; return state; });
  assert.equal((await f.request(route + '/recordings/' + segment.id)).status, 503);
  await f.service.store.update('alice', f.id, state => { state.responses[position].segments[0].finished = false; return state; });
  assert.equal((await f.request(route + '/recordings/' + segment.id)).status, 409);
});

const storage = () => { const values = new Map(); return { getItem:key => values.get(key) || null, setItem:(key, value) => values.set(key, value), removeItem:key => values.delete(key) }; };
async function clientFixture(t) {
  const f = await fixture(t), { document } = parseHTML('<html><body><section id="fullMockPane"></section></body></html>');
  let owner = 'alice', offline = false, intercept; const requests = [], intervals = new Map(), revoked = []; let timer = 0;
  const env = { document, sessionStorage:storage(), localStorage:storage(), Blob, crypto:{ randomUUID },
    URL:{ createObjectURL:URL.createObjectURL, revokeObjectURL:url => { revoked.push(url); URL.revokeObjectURL(url); } }, performance:{ now:() => 1060000 },
    setInterval:fn => { intervals.set(++timer, fn); return timer; }, clearInterval:key => intervals.delete(key), setTimeout, clearTimeout, addEventListener() {}, PortalExamMode:{ set() {} },
    fetch:async (route, init) => { requests.push({ route, init }); if (offline) throw Error('Offline'); const send = () => fetch(f.base + route, init); return intercept ? intercept(route, init, send) : send(); } };
  env.sessionStorage.setItem('pte_session_token', owner);
  const client = createController(env, { getUserId:() => owner, pending:{ put:async () => {}, delete:async () => {}, list:async () => [] } });
  t.after(() => client.reset());
  const click = async selector => { const target = document.querySelector(selector); assert(target, 'Missing ' + selector); await document.getElementById('fullMockPane').onclick({ target }); };
  const until = async fn => { const end = Date.now() + 6000; while (!await fn() && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 5)); assert(await fn(), 'Client did not settle'); };
  return { ...f, env, document, client, click, requests, revoked, until, poll:async () => { for (const fn of intervals.values()) fn(); }, offline:value => { offline = value; }, intercept:value => { intercept = value; }, owner:value => { owner = value; env.sessionStorage.setItem('pte_session_token', value); } };
}
test('History opens a complete report without microphone/audio hardware; task navigation and media cleanup work', async t => {
  const f = await clientFixture(t); await f.client.open(); assert.match(f.document.getElementById('fullMockPane').textContent, /Score report/);
  await f.click('[data-fm="resume"]'); await f.until(() => f.document.querySelector('#fm-review-select'));
  assert.equal(f.document.querySelectorAll('.ipr-overall,.ipr-skill').length, 5); assert.equal(f.requests.some(row => row.route.endsWith('/claim')), false);
  await f.click('[data-fm="review-type"][data-type="rs"]'); const select = f.document.getElementById('fm-review-select'); assert.match(select.value, /fm1-rs-01/);
  await f.click('[data-fm="review-media"][data-kind="prompt"]'); assert(f.document.querySelector('#fm-review-prompt audio'));
  const request = f.requests.find(row => row.route.includes('/review/')); assert.equal(request.init.headers['x-session-token'], 'alice'); assert(!request.route.includes('alice'));
  await f.click('[data-fm="review-next"]'); assert.equal(f.document.querySelector('#fm-review-prompt audio'), null); assert.equal(f.revoked.length, 1);
  f.client.reset(); assert.equal(f.document.getElementById('fullMockPane').textContent, ''); assert.equal(f.calls(), 0);
});
test('Full Mock clip replay lazily resolves the selected private player and shares its recording download', async t => {
  const f = await clientFixture(t), first = paper.questions[0], segmentId = randomUUID(), bytes = Buffer.from('recording');
  const metadata = await f.service.store.putChunk('alice', f.id, segmentId, 0, 'audio/wav', bytes);
  await f.service.store.update('alice', f.id, state => {
    const response = state.responses[1], job = state.assessment.items[first.id];
    response.segments = [{id:segmentId, mime:'audio/wav', finished:true, chunkCount:1, chunks:{0:{...metadata, stored:true}}}];
    job.inputHash = inputHash(response);
    job.stages.delivery = {status:'complete', traits:{fluency:{score:5, evidence:[
      {kind:'strength', phrase:'These words connect', start:1, end:1.7, observation:'This phrase flowed.'}
    ]}}};
    return state;
  });
  let resolveAudio;
  const intonationChecks = [];
  f.env.MockSpeechFeedback = { async show(blob, target) {
    intonationChecks.push(await blob.text());
    target.textContent = 'Possible monotonous speech.';
  }};
  f.env.SpeakingSample = {bindReplay(root, options) {
    assert.equal(root.id, 'fm-review-detail');
    resolveAudio = options.resolveAudio;
  }};
  await f.client.open({attemptId:f.id});
  await f.until(() => resolveAudio);
  const link = f.document.querySelector('a[data-speaking-replay]');
  const recordingRequests = () => f.requests.filter(row => row.route.includes('/recordings/'));
  assert.equal(recordingRequests().length, 0);
  assert.equal(await resolveAudio('fm-review-recording-another'), undefined);
  const [audio, same] = await Promise.all([resolveAudio(link.dataset.speakingReplay), resolveAudio(link.dataset.speakingReplay)]);
  assert.equal(audio, f.document.getElementById(link.dataset.speakingReplay).querySelector('audio'));
  assert.equal(same, audio);
  const download = audio.parentElement.querySelector('a[download]');
  assert.equal(download.href, audio.src);
  assert.equal(download.download, 'full-mock-q1-part1.wav');
  assert.equal(await resolveAudio(link.dataset.speakingReplay), audio);
  assert.equal(recordingRequests().length, 1);
  assert.equal(recordingRequests()[0].init.headers['x-session-token'], 'alice');
  assert.equal(recordingRequests()[0].init.cache, 'no-store');
  await f.until(() => f.document.getElementById(link.dataset.speakingReplay).textContent.includes('Possible monotonous speech.'));
  assert.deepEqual(intonationChecks, ['recording']);
  await f.click('[data-fm="review-next"]');
  assert.equal(await resolveAudio(link.dataset.speakingReplay), undefined);
  assert.equal(f.revoked.length, 1);
});
test('A pending report recovers offline, explicitly retries incomplete work, and polls to a complete report', async t => {
  const f = await clientFixture(t), essay = paper.questions.find(row => row.question.type === 'essay');
  await f.service.store.update('alice', f.id, state => { state.assessment.items[essay.id].status = 'failed'; state.assessment.status = 'needs-attention'; return state; });
  await f.client.open({ attemptId:f.id }); await f.until(() => f.document.querySelector('.ipr-overall,.ipr-skill'));
  assert.match(f.document.querySelector('.ipr-overall').textContent, /Pending/); assert.equal(f.document.querySelector('[data-fm="assessment-retry"]').hidden, false);
  f.offline(true); await f.click('[data-fm="retry"]'); assert.match(f.document.getElementById('fm-notice').textContent, /Connection interrupted/);
  f.offline(false); await f.click('[data-fm="assessment-retry"]'); await f.service.assessor.drain();
  await f.poll(); await f.until(() => /All 65/.test(f.document.querySelector('.fm-report-status').textContent));
  assert.equal(f.calls(), 1); assert.equal(f.document.querySelector('[data-fm="assessment-retry"]').hidden, true);
  assert.equal(f.requests.filter(row => row.route.endsWith('/assessment') && row.init.method === 'POST').length, 1);
});
test('Delayed review media cannot attach after switching questions, leaving the report or changing accounts', async t => {
  const f = await clientFixture(t); await f.client.open({ attemptId:f.id }); await f.until(() => f.document.querySelector('#fm-review-select'));
  await f.click('[data-fm="review-type"][data-type="rs"]'); let release;
  f.intercept(async (route, init, send) => { if (route.includes('/review/')) { const reply = await send(); await new Promise(resolve => { release = resolve; }); return reply; } return send(); });
  const loading = f.click('[data-fm="review-media"][data-kind="prompt"]'); await f.until(() => release);
  await f.click('[data-fm="review-next"]'); release(); await loading; assert.equal(f.document.querySelector('#fm-review-prompt audio'), null);
  release = null; const second = f.click('[data-fm="review-media"][data-kind="prompt"]'); await f.until(() => release);
  f.client.reset(); f.owner('bob'); release(); await second; assert.equal(f.document.querySelector('audio[src]'), null);
});

test('Scheduled recovery displays pending feedback without asking the student to submit again',()=>{
 const state=complete(),id=paper.questions[0].id;state.assessment.status='needs-attention';state.assessment.recovery={status:'scheduled',retries:0,nextAt:30000};
 Object.assign(state.assessment.items[id],{status:'failed',result:{status:'failed',reason:'content-unavailable'}});
 const report=reports.buildReport(paper,state,state.submittedAt);assert.equal(report.ready,false);assert.equal(report.retryAvailable,false);assert.equal(report.assessmentStatus,'processing');
 assert.equal(report.items[0].assessment.label,'Assessment pending');assert.match(report.items[0].feedback.overview,/automatically/);
 state.assessment.recovery.status='exhausted';assert.equal(reports.buildReport(paper,state,state.submittedAt).retryAvailable,true);
});

test('SWT report projects validated coaching from saved native results without exposing provider payloads',()=>{
 const state=complete(),candidate=paper.questions.find(x=>x.question.type==='swt'),index=paper.questions.indexOf(candidate)+1;
 const response=state.responses[index];response.answer=['Trees cool cities and improves air quality.'];
 const job=state.assessment.items[candidate.id];job.inputHash=inputHash(response);
 job.result.native={scores:{content:4,form:1,grammar:2,vocabulary:2},feedback:{content:'Saved content explanation'},summary_assessment:{next_step:'Review the saved recommendation.',repair:'A possible repair uses the saved evidence.'},errors:[{phrase:'improves',correction:'improve',explanation:'Use a plural verb.',affectsScore:true},{phrase:'Trees',correction:'Urban trees',explanation:'Optional wording.',affectsScore:false}],apiKey:'SECRET',summary_assessment_private:{credentials:'SECRET'}};
 const before=JSON.stringify(state),item=reports.buildReport(paper,state).items[index-1];assert.equal(item.feedback.swt.status,'complete');assert.equal(item.feedback.swt.language.length,1);assert.equal(item.feedback.swt.language[0].required,true);assert(!JSON.stringify(item).includes('SECRET'));assert.equal(JSON.stringify(state),before);
 const {document}=parseHTML(renderer.review(item));assert.equal(document.querySelectorAll('.swt-mock-section').length,3);assert.equal(document.querySelector('textarea,input,select'),null);
 assert(item.feedback.swt.highlights.length > 0);
 assert.deepEqual([...document.querySelectorAll('.swt-submitted-passage mark')].map(mark=>mark.textContent),
  [...item.feedback.swt.highlights].sort((a,b)=>candidate.question.text.indexOf(a)-candidate.question.text.indexOf(b)));
 job.inputHash='stale';const stale=reports.buildReport(paper,state).items[index-1];assert.equal(stale.feedback.swt,undefined);assert(!renderer.review(stale).includes('Use a plural verb.'));
});

test('student reports and history display indices out of 90 without modifying the inputs', () => {
  const report = reports.buildReport(paper, complete());
  const over = { status:'complete', practiceIndex:103 };
  const range = { status:'complete', practiceIndexRange:{ low:87, high:101 } };
  const collapsed = { status:'complete', practiceIndexRange:{ low:92, high:99 } };
  report.profiles = { overall:over, listening:range, reading:collapsed, speaking:over, writing:{ status:'pending' } };
  const { document } = parseHTML(renderer.page(report));
  assert.equal(document.querySelector('.ipr-overall strong').textContent, '90');
  assert.deepEqual([...document.querySelectorAll('.ipr-skill strong')].map(el => el.textContent), ['87–90','90','90','Pending']);
  const summary = reports.summary(paper, complete());
  summary.profiles.overall = over;
  const history = parseHTML(renderer.history([summary])).document;
  assert.match(history.querySelector('.ipr-history-score').textContent, /^90\s+\/90$/);
  assert.equal(over.practiceIndex, 103);
  assert.deepEqual(range.practiceIndexRange, { low:87, high:101 });
  assert.deepEqual(collapsed.practiceIndexRange, { low:92, high:99 });
});

test('New Full Mock scoring freezes PronScore and prosody and reports converted delivery without raw diagnostics',()=>{
  const delivery=require('../speaking-delivery');
  const engine=assessment.createEngine({store:{},paper,prosodyDelivery:true});
  assert.equal(engine.snapshot.configuration.delivery.version,delivery.PRONSCORE_PROSODY_VERSION);
  const state=complete(engine.snapshot),index=paper.questions.findIndex(row=>row.question.type==='rs');
  const candidate=paper.questions[index],job=state.assessment.items[candidate.id];
  job.result=adapters.result(candidate.question,{content:3,pronunciation:4.12,fluency:3.35});
  job.stages.delivery={status:'complete',traits:{
    pronunciation:{score:4.12,raw:82.4,pronScore:82.4,provider:'azure-speech-pronunciation'},
    fluency:{score:3.35,raw:67,provider:'azure-speech-pronunciation',measure:'prosody'}
  }};
  job.stages.nativeAzure={status:'complete',value:{nativeFeedback:{locale:'en-US',accuracy:83,fluency:98,prosody:67}}};
  const item=reports.buildReport(paper,state).items[index],markup=renderer.review(item);
  assert.equal(item.feedback.criteria.find(row=>row.key==='pronunciation').score90,74.2);
  assert.equal(item.feedback.criteria.find(row=>row.key==='pronunciation').pronScore90,74.2);
  assert.doesNotMatch(markup,/PronScore:/);
  assert.equal(item.feedback.criteria.find(row=>row.key==='fluency').score90,60.3);
  for(const key of ['raw','nativeAzure','nativeFeedback'])assert.equal(Boolean(containsKey(item,key)),false);
  assert.doesNotMatch(markup,/Raw Azure|\/100/);
  assert.match(markup,/Fluency/);
  const historical=complete();
  assert.doesNotThrow(()=>engine.validate(historical));
  assert.notEqual(historical.assessment.snapshot.configuration.delivery.version,delivery.PRACTICE_PROSODY_VERSION);
  const compositePins=require('../content/full-mock/pronunciation-composite-compatible-pins.json');
  const beforeComposite=require('./helpers/sst-coaching-baseline').practiceReleaseBaseline(engine.snapshot,compositePins);
  beforeComposite.configuration.delivery.version=delivery.PRACTICE_PROSODY_VERSION;
  assert.equal(digest(beforeComposite.scoringSources),compositePins.previousDigest);
  assert.doesNotThrow(()=>engine.validate(complete(beforeComposite)));
  const pins=require('../content/full-mock/mock-prosody-compatible-pins.json');
  const old=require('./helpers/sst-coaching-baseline').practiceReleaseBaseline(historical.assessment.snapshot,pins);
  assert.doesNotThrow(()=>engine.validate(complete(old)));
});

test('Deadline reports omit ungraded tasks and return unavailable if no mark remains', () => {
  const {releaseDeadline,DEADLINE_VERSION,DEADLINE_MS}=require('../full-mock/exclusions');
  const state = complete(), deadline = state.submittedAt + DEADLINE_MS;
  const essay = paper.questions.find(q => q.question.type === 'essay');
  state.assessment.status='processing';
  state.assessment.deadlinePolicy=DEADLINE_VERSION;
  delete state.assessment.items[essay.id];
  const none=structuredClone(state);
  assert(releaseDeadline(state,paper,deadline));
  const partial = reports.buildReport(paper, state, deadline);
  assert.equal(partial.provisional, undefined);
  assert.equal(partial.profiles.writing.practiceIndex,90);
  assert.equal(partial.groups.find(g => g.type === 'essay').earned, null);
  none.assessment.items = {};
  assert(releaseDeadline(none,paper,deadline));
  const empty = reports.buildReport(paper, none, deadline);
  assert.equal(empty.ready, true);
  assert.equal(empty.pendingCount, 0);
  assert.equal(empty.skippedCount, 65);
  for (const profile of Object.values(empty.profiles)) {
    assert.equal(profile.status, 'unavailable');
    assert.equal(profile.practiceIndexRange, null);
  }
});

test('A pending essay leaves fully assessed skills visible without publishing an incomplete mock',()=>{
  const state=complete(), a=state.assessment, at=state.submittedAt+1000;
  const {aggregate,ALL_QUESTIONS_POLICY}=require('../full-mock/aggregation');
  a.completionPolicy={version:ALL_QUESTIONS_POLICY,snapshotHash:a.snapshotHash};
  const essay=paper.questions.find(row=>row.question.type==='essay');
  const confirmed=reports.buildReport(paper,state,at);
  a.status='processing';
  delete a.items[essay.id];
  const before=structuredClone(state);
  for(const read of [reports.summary,reports.buildReport]){
    const pending=read(paper,state,at);
    assert.equal(pending.ready,false);
    assert.equal(pending.pendingCount,1);
    for(const skill of ['listening','reading','speaking']){
      assert.equal(pending.profiles[skill].status,'complete');
      assert.equal(pending.profiles[skill].practiceIndex,confirmed.profiles[skill].practiceIndex);
    }
    for(const skill of ['writing','overall'])assert.equal(pending.profiles[skill].status,'pending');
    if(read===reports.buildReport)assert.equal(pending.items.filter(item=>Number.isFinite(item.total)).length,64);
  }
  assert.deepEqual(state,before);
  assert.equal(aggregate(paper,state).profiles.reading.status,'pending');
  state.instructorReview={version:require('../mock-result-review').VERSION,status:'awaiting-publication'};
  assert.equal(reports.buildReport(paper,state,at).profiles.reading.status,'pending');
});
