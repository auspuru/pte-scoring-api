'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {parseHTML}=require('linkedom'),layout=require('../public/portal-layout'),workspace=require('../public/portal-workspace');
const preservation=require('../docs/portal-layout-preservation.json');
const practiceFeedback=preservation.practiceFeedbackUpdates;
const split=require('../docs/writing-v14-pins.json');
const recovery=require('../docs/swt-reliability-pins.json');
const v12=require('../docs/writing-v12-pins.json');
test('Layout preserves native scoring, feedback, report styles, original IPT logo and audited practice controller hashes',()=>{
 const files={
  ...preservation.files,
  ...practiceFeedback.files,
  ...preservation.describeImageFeedbackUpdate.files,
  ...preservation.speakingMockRepeatSentenceUpdate.files,
  ...preservation.practiceNextUpdate.files,
  ...preservation.singleReviewAzureUpdate.files,
  ...preservation.speakingReplayUpdate.files,
  ...preservation.fullMockScoreDisplayUpdate.files,
  ...preservation.combinedDeliveryFeedback.files,
  ...preservation.speakingVersionCompatibility.files,
  ...preservation.completeMockCoverage.files,
  ...preservation.historicalExclusionRecovery.files,
  ...preservation.independentFullMockRecovery.files,
  ...preservation.backgroundScoringDeadline.files,
  ...preservation.confirmedRateLimitRecovery.files,
  ...preservation.savedFullMockReceipt.files,
  ...preservation.deliveryTraitRecovery.files,
  ...preservation.contextualReassessment.files,
  ...preservation.deliveryReassessmentDeadline.files,
  ...preservation.speakingMockAdminRecordings.files,
  ...preservation.speakingReassessmentRetries.files,
  ...preservation.fullMockSavedPolicyReassessment.files,
  ...preservation.lunaContentActivation.files,
  ...preservation.speakingRecoveryStartup.files,
  ...preservation.fullMockSavedAssessmentCompatibility.files,
  ...preservation.speakingCurrentScoring.files,
  ...preservation.speakingRecordingAccess.files,
  ...preservation.speakingRecordingSave.files,
  ...preservation.fullMockCurrentReassessmentControls.files,
  ...preservation.speakingRecordingUpload.files,
  ...preservation.speakingReassessmentResponseWindow.files,
  ...preservation.speakingPartialDeliveryRecovery.files,
  ...require('../content/full-mock/speaking-assessment-window-compatible-pins.json').currentFiles,
  ...preservation.speakingAssessmentWindow.files,
  ...preservation.speakingRecordingReliability.files,
  ...preservation.strictAzureDelivery.files,
  ...preservation.speakingProvisionalReports.files,
  ...preservation.mockSpeechFeedback.files,
  ...preservation.speakingContentQuotaRetry.files,
  ...preservation.nativeAzureMockFeedback.files,
  ...preservation.retiredAudioReviewer.files,
  ...preservation.practiceProsodyFeedback.files,
  ...require('../content/full-mock/writing-mock-swt-recovery-compatible-pins.json').currentFiles,
  ...preservation.writingMockSwtRecovery.files,
  ...require('../content/full-mock/writing-mock-swt-budget-compatible-pins.json').currentFiles,
  ...preservation.writingMockSwtBudget.files,
  ...require('../content/full-mock/full-mock-pending-content-compatible-pins.json').currentFiles,
  ...require('../content/full-mock/confirmed-unusable-audio-compatible-pins.json').currentFiles,
  ...preservation.fullMockPendingContent.files,
  ...preservation.confirmedUnusableAudio.files,
  ...require('../content/full-mock/essay-openai-output-budget-compatible-pins.json').currentFiles,
  ...preservation.essayOpenAiOutputBudget.files,
  ...require('../content/full-mock/durable-essay-budget-compatible-pins.json').currentFiles,
  ...preservation.durableEssayBudget.files,
  ...require('../content/full-mock/essay-coverage-retry-compatible-pins.json').currentFiles,
  ...preservation.essayCoverageRetry.files,
  ...require('../content/full-mock/essay-practice-sample-compatible-pins.json').currentFiles,
  ...preservation.essayPracticeDeadline.files,
  ...preservation.fullMockRecordingReview.files,
  ...preservation.recordingRecoveryFixtureUpdate.files,
  ...preservation.practiceSwtAssessmentCompatibility.files,
  ...require('../content/full-mock/practice-prosody-fluency-compatible-pins.json').currentFiles,
  ...require('../content/full-mock/practice-prosody-retry-compatible-pins.json').currentFiles,
  ...require('../content/full-mock/read-only-practice-compatible-pins.json').currentFiles,
  ...preservation.readOnlyPracticeFeedback.files,
  ...preservation.listeningNavigationUpdate.files,
  ...require('../content/full-mock/practice-list-navigation-compatible-pins.json').currentFiles,
  ...preservation.practiceListNavigationCompletion.files,
  ...preservation.individualPracticeTiming.files,
  ...require('../content/full-mock/verified-interruption-compatible-pins.json').currentFiles,
  ...preservation.verifiedInterruptionPublication.files,
  ...preservation.curatedPracticePublication.files,
  ...preservation.portalAuditFixes.files,
  ...preservation.mockProsodyScoring.files,
  ...preservation.practiceScorePrivacy.files,
  ...preservation.portalReleaseBaseline.files,
  ...preservation.readAloudPronunciation.files,
  ...require('../content/full-mock/rajdeep-publication-compatible-pins.json').currentFiles,
  ...preservation.kokoroPracticePlayback.files,
  ...require('../content/full-mock/reading-vocabulary-timing-compatible-pins.json')[0].currentFiles,
  ...require('../content/full-mock/pronunciation-composite-compatible-pins.json').currentFiles,
  ...preservation.pronunciationCompositeFeedback.files,
  ...preservation.readAloudSamples.files,
  ...require('../content/full-mock/spoken-spelling-compatible-pins.json').currentFiles,
  ...preservation.speakingPitchAndSpelling.files,
  ...require('../content/full-mock/practice-review-words-compatible-pins.json').currentFiles,
  ...preservation.interactiveSpeechReview.files,
  ...preservation.freshIndividualPractice.files,
  ...preservation.readAloudFeedbackAudio.files,
  ...preservation.pitchPracticeRange.files,
  ...preservation.directPracticeEntry.files,
  ...preservation.approvedSpeakingVoices.files,
  ...preservation.studentWelcomeAdmin.files,
  ...preservation.speakingPracticePace.files,
  ...preservation.swtFeedbackNavigation.files,
  ...preservation.listeningReportRefresh.files,
  ...preservation.intonationShadow.files,
  'speaking-mock.js':'5f77540e5af37a17774eeec6187fc807fa17152b99b5d0d55c8e557ab89d7803',
  'speaking-lab.js':'7043de032a350f25bfe661212315084b1a884e5a7c6477098ae54d947ab3463b',
  'speaking-mock-report.js':'7ca87c251a6124cdb69124d05e88264a57bf5a4fd29c9756643cc735d616aa4a',
  'content/full-mock/scoring-lock.json':'247f42be92025b93e34fe097039d4699eaa3dfc113d561f2ad2bd7ac4276f180',
  ...Object.assign({},...require("../content/full-mock/portal-enrolment-compatible-pins.json").toReversed().map(pin=>pin.currentFiles)),...v12.files,
  ...preservation.reviewEvidence.files,
  // Shared full and sectional listening layout. The only client change removes the full-only layout guard.
  "public/full-mock-client.js":"961911c6c580050500000684aa60dcdf2d546758d228d6e8674e88f808f3d41e",
  ...split.files,
  ...require('../content/full-mock/two-retries.json').currentFiles,
  ...require('../content/full-mock/recording-pause.json').currentFiles,
  ...recovery.previousFiles,
  ...recovery.files
 };
 for(const [file,hash] of Object.entries(files)){
  const actual=crypto.createHash('sha256').update(fs.readFileSync(path.join(__dirname,'..',file))).digest('hex');
  assert.equal(actual,hash,file);
 }
});
test('Layout reuses existing controls, isolates native reports and routes saved history without reading or grading accounts',()=>{
 const {document:doc,window}=parseHTML('<body><div id="appShell"><aside id="portalSidebar"><button id="nav-dashboard">Home</button><button id="nav-practice-hub">Practice</button><button id="nav-mock-tests">Mock Tests</button><button id="nav-progress">My Progress</button><div class="sidebar-footer"><button id="userBadge">User</button></div></aside><button id="portalMenuToggle">Menu</button><div id="portalContent"><section id="practiceHubPane"><div class="practice-banners">'+['speaking','reading'].map(s=>'<details class="practice-banner '+s+'"><summary><h3>'+s+'</h3></summary><button data-practice-route="'+s+'">Existing task</button></details>').join('')+'</div></section><section id="savedResultsPane"></section><section id="speakingPane"><div class="speaking-exam-panel"></div><p class="speaking-intro">Original instructions</p></section></div></div></body>');
 const original=doc.getElementById('nav-practice-hub'),task=doc.querySelector('[data-practice-route]'),calls=[];let taps=0;original.onclick=()=>taps++;
 const env={document:doc,canUseSpeaking:()=>true,switchSection:(...args)=>calls.push(args)};const api=layout.install(env);assert.equal(doc.getElementById('nav-practice-hub'),original);original.click();assert.equal(taps,1);assert.equal(doc.querySelector('[data-practice-route]'),task);assert.equal(doc.querySelectorAll('.portal-layout-primary button').length,4);
 assert.deepEqual([...doc.querySelectorAll('[data-layout-skill]')].map(button=>button.dataset.layoutSkill),['all','speaking','reading']);
 assert.equal(doc.querySelector('[data-layout-skill="all"]').getAttribute('aria-pressed'),'true');
 assert.equal(doc.querySelector('.practice-banner.speaking').open,true);
 assert.equal(doc.querySelector('.practice-banner.reading').hidden,false);
 doc.querySelector('[data-layout-skill="reading"]').click();assert.equal(doc.querySelector('.practice-banner.reading').hidden,false);assert.equal(doc.querySelector('.practice-banner.speaking').hidden,true);
 assert(doc.getElementById('speakingPane').classList.contains('portal-layout-question'));const marker=doc.createElement('section');marker.className='speaking-result-card';marker.innerHTML='<div class="ipr-score-report">Existing report</div>';doc.getElementById('speakingPane').appendChild(marker);api.refresh();assert(doc.getElementById('speakingPane').classList.contains('portal-layout-report'));assert(!doc.getElementById('speakingPane').classList.contains('portal-layout-question'));assert.equal(marker.textContent,'Existing report');
 api.openResults();doc.querySelector('[data-saved-route="reading"]').click();assert.deepEqual(calls.pop(),['reading',{readingRequest:{history:true}}]);assert.equal(workspace.routeFromHash('#/results'),'saved-results');assert.equal(workspace.routes['speaking-history'].nav,'nav-saved-results');
});

test('Speaking practice pins the reviewed grading, upload and feedback functions',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../public/speaking-practice.js'),'utf8');
 const pins={...preservation.practiceWorkspaceUpdates.preservedFunctions,...practiceFeedback.speakingFunctions,
  ...preservation.singleReviewAzureUpdate.speakingFunctions,...preservation.speakingReplayUpdate.speakingFunctions,...preservation.speakingRecordingReliability.speakingFunctions,...preservation.strictAzureDelivery.speakingFunctions,...preservation.practiceProsodyFeedback.speakingFunctions,...preservation.readOnlyPracticeFeedback.speakingFunctions,...preservation.practiceScorePrivacy.speakingFunctions,...preservation.portalReleaseBaseline.speakingFunctions,
  ...preservation.kokoroPracticePlayback.speakingFunctions,...preservation.pronunciationCompositeFeedback.speakingFunctions,...preservation.speakingPitchAndSpelling.speakingFunctions,...preservation.interactiveSpeechReview.speakingFunctions,...preservation.speakingPracticePace.speakingFunctions,...preservation.reviewEvidence.speakingFunctions};
 Object.assign(pins,split.speakingFunctions,recovery.speakingFunctions);
 for(const [name,expected] of Object.entries(pins)){
  const match=new RegExp('^    (?:async )?function '+name+'\\(','m').exec(source);assert(match,name);
  const offset=match.index+match[0].length,next=/^    (?:async )?function /m.exec(source.slice(offset));
  const body=source.slice(match.index,next?offset+next.index:source.length).trim();assert.equal(crypto.createHash('sha256').update(body).digest('hex'),expected,name);
 }
});

test('Writing workspace preserves audited functions through the SWT display and sample updates',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../public/index.js'),'utf8'),lock=require('../docs/portal-layout-preservation.json');
 const pins={...lock.practiceWritingUpdates.nativeFunctions,...lock.swtPassageVersionUpdates.writingFunctions,...practiceFeedback.writingFunctions,...lock.individualPracticeTiming.writingFunctions,...v12.writingFunctions,...split.writingFunctions,...recovery.writingFunctions};
 for(const [name,expected] of Object.entries(pins)){
  const match=new RegExp('^(?:async )?function '+name+'\\(','m').exec(source);assert(match,name);const offset=match.index+match[0].length,next=/^(?:async )?function /m.exec(source.slice(offset));
  const body=source.slice(match.index,next?offset+next.index:source.length).trim();
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'),expected,name);
 }
});

test('Reading workspace pins native scoring, saved results and the reviewed SWT submission path',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../public/reading-practice.js'),'utf8'),lock=require('../docs/portal-layout-preservation.json');
 const pins={...lock.practiceReadingUpdates.nativeFunctions,...lock.swtPassageVersionUpdates.readingFunctions,...practiceFeedback.readingFunctions,...lock.completeMockCoverage.readingFunctions,...lock.freshIndividualPractice.readingFunctions,...recovery.readingFunctions};
 for(const [name,expected] of Object.entries(pins)){const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(source);assert(match,name);const offset=match.index+match[0].length,next=/^  (?:async )?function /m.exec(source.slice(offset));const body=source.slice(match.index,next?offset+next.index:source.length).trim();assert.equal(crypto.createHash('sha256').update(body).digest('hex'),expected,name);}
});

test('Listening workspace preserves native saving, grading, feedback, mock timer and integrity functions',()=>{
 const source=fs.readFileSync(path.join(__dirname,'../public/writing-lab-client.js'),'utf8'),pins={...preservation.practiceListeningUpdates.nativeFunctions,...preservation.completeMockCoverage.writingFunctions};
 for(const [name,expected] of Object.entries(pins)){
  const match=new RegExp('^  (?:async )?function '+name+'\\(','m').exec(source);assert(match,name);const offset=match.index+match[0].length,next=/^  (?:async )?function /m.exec(source.slice(offset));
  let body=source.slice(match.index,next?offset+next.index:source.length).trim();
  const originalBody=body;
  if (name==='reviewCard') {
   assert(body.includes('report.itemEstimate(q,r)'));
   assert(body.includes(',{swtItem:Number.isFinite(r.itemScore90)}'));
   body=body.replaceAll('report.itemEstimate(q,r)','report.score90(r.total,r.maximum)')
    .replace(',{swtItem:Number.isFinite(r.itemScore90)}','')
    .replace('      sstPracticeFeedback(q,r)+\n','')
    .replace("attempt.kind==='sst'?'Practice feedback ready':'Awaiting estimate'","'Awaiting estimate'");
  }
  if (name==='mockReviewCard') {
   const itemEstimate = `    const swtEstimate=!displayedWriting?.writingV12 && !displayedWriting?.writingV12Pending && displayedWriting?.writingVersion!=='1.3' && q.type==='swt'&&Number.isFinite(r?.itemScore90)&&!report.needsReview(r,q)
      ? '<strong>SWT item score '+esc(report.itemEstimate(q,r))+'/90</strong>' : '';
`;
   assert(body.includes(itemEstimate));
   body=body.replace(itemEstimate,'')
    .replace("+'</h2></div>'+swtEstimate+'</header>'+traits","+'</h2></div></header>'+traits");
   const teachingSample = "(q.type==='wfd'?'Correct sentence':q.teachingSample?'Plain-English sample':'Sample response')+'</summary><div class=\"response\">'+esc(q.teachingSample||q.sample||q.text||'')";
   assert(body.includes(teachingSample));
   body=body.replace(teachingSample,"(q.type==='wfd'?'Correct sentence':'Sample response')+'</summary><div class=\"response\">'+esc(q.sample||q.text||'')");
  }
  const currentPin=recovery.labFunctions[name]||v12.labFunctions[name];
  if(currentPin) assert.equal(crypto.createHash('sha256').update(originalBody).digest('hex'),currentPin,name); else assert.equal(crypto.createHash('sha256').update(body).digest('hex'),preservation.individualPracticeTiming.listeningFunctions[name]||practiceFeedback.listeningFunctions[name]||expected,name);
 }
});
