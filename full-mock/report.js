'use strict';
const swtFeedback = require('../public/swt-mock-feedback');
const { swtHighlights } = require('../swt-highlight-guide');
const { plainSwtSample } = require('../swt-plain-samples');
const { POLICY_VERSION: SWT_POLICY_VERSION, previousPolicy, formPreviousPolicy } = require('../swt-scoring-policy');
const { swtQuestionSourceIdentity } = require('../writing-lab-scoring');
const { sstIdeas } = require('../sst-idea-guide');
const { sstHighlights } = require('../sst-highlight-guide');
const { QUICK_RECOVERY_VERSION } = require('../speaking-fluency');
const { VERSION: PEARSON_CONTENT_VERSION, singleReviewVersion } = require('../speaking-pearson-content');
const { STRICT_VERSION } = require('../speaking-delivery');
const { azureScore90 } = require('../speaking-feedback-view');
const { TASKS } = require('./blueprint');
const { aggregate, inputHash } = require('./aggregation');
const { questionForPlayer } = require('./paper');
const { fail, hash } = require('./store');
const impact = require('../public/mock-impact-feedback');
const imageFeedback = require('../mock-image-feedback');
const VERSION = 'full-mock-report-2026-10-29.1';
const GUIDANCE = {
  ra: ['speaking-ra', 'Read a short passage aloud, then compare the recording with the text for omissions and replacements.'],
  rs: ['speaking-rs', 'Listen for meaningful phrases, repeat the exact wording, then check the recording against the reference.'],
  di: ['speaking-di', 'Describe the main pattern and a few accurate supporting details; connect the comparisons.'],
  rl: ['speaking-rl', 'Note the main message and supporting relationships, then retell them in a connected response.'],
  asq: ['practice', 'Practise short listening questions and concise vocabulary answers with your teacher.'],
  sgd: ['speaking-sgd', 'Track each speaker’s position and explain how the discussion develops or reaches agreement.'],
  rts: ['speaking-rts', 'Address the intended listener directly, explain the situation and make an appropriate request.'],
  swt: ['swt', 'Combine the central message and essential relationships into one complete sentence of 5–75 words.'],
  essay: ['essays', 'Plan a clear position, develop relevant reasons and examples, then check sentence structure and spelling.'],
  dropdown: ['reading-dropdown', 'Read around each gap and check both the grammatical structure and the meaning.'],
  wordbank: ['reading-wordbank', 'Identify the required word class, then check the phrase and the passage meaning.'],
  mcma: ['reading-mcma', 'Find evidence for each selection. Incorrect selections can subtract points, with a zero floor.'],
  mcsa: ['reading-mcsa', 'Identify the passage’s main claim and eliminate choices that change its meaning.'],
  reorder: ['reading-reorder', 'Find the opening paragraph, then link references, connectors and adjacent ideas.'],
  sst: ['spoken-text', 'Capture the main message and supporting connections in a clear 50–70-word summary.'],
  lmcma: ['listening-lmcma', 'Support each selected answer with what you heard; incorrect selections can subtract points.'],
  lfi: ['listening-lfi', 'Use the surrounding sentence to anticipate the word, then check its exact spelling.'],
  hcs: ['listening-hcs', 'Compare the main message and supporting relationships, rather than matching isolated words.'],
  lmcsa: ['listening-lmcsa', 'Listen for the answer to the question and check the speaker’s intended meaning.'],
  smw: ['listening-smw', 'Use the sentence structure and the speaker’s argument to predict the missing ending.'],
  hiw: ['listening-hiw', 'Follow the transcript while listening and select only words that differ from the recording.'],
  wfd: ['dictation', 'Rebuild the sentence in order, then check every word, ending and spelling.']
};
const LABELS = { content:'Content', form:'Form', grammar:'Grammar', vocabulary:'Vocabulary', spelling:'Spelling', pronunciation:'Pronunciation', fluency:'Fluency', coherence:'Development, structure and coherence', structure:'Development, structure and coherence', linguistic:'General linguistic range', general_linguistic_range:'General linguistic range', development_structure_coherence:'Development, structure and coherence', vocabulary_range:'Vocabulary range' };
const clean = (value, maximum = 3000) => typeof value === 'string' ? value.trim().slice(0, maximum) : '';
const texts = value => Array.isArray(value) ? value.filter(x => typeof x === 'string').slice(0, 6).map(x => clean(x)).filter(Boolean) : [];
function praatSummary(measurements) {
  const { pauseSeconds, pitchSpanSemitones, intensityDeltaDb } = measurements || {};
  return [
    Number.isFinite(pauseSeconds) && pauseSeconds >= 0 ? 'Longest quiet interval ' + pauseSeconds.toFixed(2) + 's' : '',
    Number.isFinite(pitchSpanSemitones) && pitchSpanSemitones >= 0 ? 'Pitch span ' + pitchSpanSemitones.toFixed(1) + ' semitones' : '',
    Number.isFinite(intensityDeltaDb) ? 'Level ' + (intensityDeltaDb > 0 ? '+' : '') + intensityDeltaDb.toFixed(1) + ' dB vs recording' : ''
  ].filter(Boolean).join(' · ');
}
function validDeliveryWindow(row, seconds) {
  return Number.isFinite(seconds) && Number.isFinite(row?.start) && Number.isFinite(row?.end) &&
    row.start >= 0 && row.end > row.start && row.end <= Math.min(130, seconds + 0.5);
}
function deliveryEvidenceText(evidence, seconds) {
  if (!Array.isArray(evidence)) return [];
  const observations = evidence.slice(0, 3).flatMap(row => {
    const phrase = clean(row?.phrase, 180);
    if (!validDeliveryWindow(row, seconds)) return [];
    const range = row.start.toFixed(1) + '–' + row.end.toFixed(1) + 's';
    if (row.kind==='acoustic-observation'){
      const measurements=praatSummary(row.praat);
      return measurements ? [[range,clean(row.observation,350),measurements].filter(Boolean).join(' · ')] : [];
    }
    if (!phrase) return [];
    return [[range + ' · “' + phrase + '”', clean(row.impact, 350), praatSummary(row.praat)].filter(Boolean).join(' · ')];
  });
  return [...texts(evidence), ...observations];
}

function fluencyReplay(evidence, score, seconds) {
  if (!Array.isArray(evidence)) return [];
  return evidence.slice(0, 3).flatMap(row => {
    const phrase = clean(row?.phrase, 180);
    if (!phrase || !validDeliveryWindow(row, seconds)) return [];
    const label = row.kind === 'strength' ? 'Strength' :
      row.kind === 'tolerated' && score === 5 ? 'Optional practice' :
      row.kind === 'score-impact' && score < 5 ? 'Score impact' : '';
    if (!label) return [];
    const range = row.start.toFixed(2) + '–' + row.end.toFixed(2) + 's';
    return [[label, range, '“' + phrase + '”', clean(row.observation, 350), clean(row.impact, 350)].filter(Boolean).join(' · ')];
  });
}
function speakingDeliveryFeedback(trait, score, maximum, seconds, score90) {
  if (!trait || !Number.isFinite(score)) return;
  const evidence = (Array.isArray(trait.evidence) ? trait.evidence : []).flatMap(row => {
    const kind = row?.kind === 'tolerated' && score === maximum ? 'practice-cue' : row?.kind;
    const {start, end} = row || {};
    if (!['strength', 'practice-cue', 'score-impact', 'acoustic-observation'].includes(kind) ||
        (kind === 'score-impact' && score === maximum) || !validDeliveryWindow(row, seconds)) return [];
    const phrase = kind === 'acoustic-observation' ? '' : clean(row.phrase, 180);
    const observation = clean(row.observation, 350), impact = kind === 'acoustic-observation' ? '' : clean(row.impact, 350);
    if (!phrase && !observation) return [];
    const praat = Object.fromEntries(['pauseSeconds', 'pitchSpanSemitones', 'intensityDeltaDb']
      .filter(key => Number.isFinite(row.praat?.[key])).map(key => [key, row.praat[key]]));
    return [{kind, phrase, start, end, observation, impact, praat}];
  }).slice(0, 6);
  if (!evidence.length && score90 == null) return;
  const words = Array.isArray(trait.words) ? trait.words.slice(0, 20)
    .map(row => ({word:clean(row?.word, 200)})).filter(row => row.word) : [];
  return {score, maximum, ...(score90 == null ? {} : {score90}), reason:clean(trait.reason, 480), descriptor:clean(trait.descriptor, 350),
    coaching:clean(trait.coaching, 350), words, evidence};
}
const pendingMedia = state => state.responses.reduce((n, response) => n + response.segments.filter(segment => !segment.cancelled && !segment.finished).length, 0);

// Submitted-report teaching references, keyed by the exact frozen text, ideas,
// and sample together. The frozen question still supplies the scoring inputs.
const SWT_REPORT_REFERENCES = {
  // Origin of Species
  '52c64ea807c88c3375d4bac5ae39f72cf91001c109427c16dfdd539550700d09': {
    sample:'Darwin developed his evolutionary theory after observing evidence of species change during his voyage, but delayed publication while gathering evidence for his controversial ideas; when On the Origin of Species appeared in 1859, it provoked scientific praise and religious criticism and became an enduring contribution to human knowledge.'
  },
  // Working Nine to Five (Independent Work)
  '59946accfd55f2af005fe7992a1943f569af1108638d0a8a974d051027820699': {
    sample:'Official statistics poorly measure independent work, but a survey found it widespread and showed that people do it by choice or necessity, either as their main source of income or to earn extra money.',
    ideas:{
      1:'Official statistics poorly measure independent work, obscuring a large share of labour-market activity.',
      2:'A McKinsey survey identified four groups based on whether people worked independently by choice or necessity and for primary or additional income.',
      3:'The study estimated that up to 162 million people in Europe and the United States participate in independent work.'
    }
  },
  // Education Technology
  'de3938a1d16279236284b674e603ca276b6d03ec88f38447239e20f01c04cb3b': {
    ideas:{1:'Past promises disappointed because benefits remained unproven and teachers and their unions were cautious.'}
  }
};

function swtReportReference(q, scored, snapshotVersion) {
  if (q.type !== 'swt' || ![SWT_POLICY_VERSION, formPreviousPolicy.POLICY_VERSION, previousPolicy.POLICY_VERSION].includes(snapshotVersion)
    || scored?.nativeVersion !== snapshotVersion) return null;
  const recorded = scored.native?.source_identity, expected = swtQuestionSourceIdentity(q);
  if (recorded?.passage_sha256 !== expected.passage_sha256 || recorded.reference_sha256 !== expected.reference_sha256) return null;
  return SWT_REPORT_REFERENCES[hash(JSON.stringify([q.text, q.keyPoints, q.sample]))] || null;
}

function reasonFor(job, trusted, recovering = false, automatic = false) {
  if (!trusted) return { code:'not-assessed', label:'Assessment pending', action:'Your saved response has not received a verified assessment.' };
  const code = job.result?.reason || job.reason || 'not-assessed';
  if (code==='late-recording') return {code,label:'Recording needs recovery',action:'The recording arrived late. Assessment will continue if the original upload can be verified.'};
  if (require('./recording').permanentFailure(code)) return { code, label:'Recording requires instructor review', action:'The saved recording could not be verified for scoring. The original recording is retained.' };
  if (['recording-not-ready','missing-recording'].includes(code)) return { code, label:'Recording pending', action:automatic?'Keep the original device online so the upload can finish. Assessment continues once the recording is saved.':'Keep the recording device online and retry pending saves. Missing audio is not scored as zero.' };
  if(job.status!=='assessed'&&Object.values(job.stages||{}).some(stage=>stage.uncertain))return{code:'assessment-confirmation-pending',label:'Assessment confirmation pending',action:'Your response is saved. The earlier assessment request must be confirmed before it can be repeated.'};
  if (job.status === 'failed' && recovering) return {code:'assessment-pending',label:'Assessment pending',action:'Your response is saved. Feedback is being prepared automatically.'};
  if (job.status === 'failed' && automatic) return {code:'assessment-on-hold',label:'Assessment on hold',action:'The response is saved. Assessment is on hold until the issue can be resolved.'};
  if (job.status === 'failed') return { code:'assessment-unavailable', label:'Assessment interrupted', action:'Retry assessment to request the incomplete stages again. Completed stages are retained.' };
  return { code:'not-assessed', label:'Assessment pending', action:'This item is waiting for a verified assessment.' };
}
function sstReportFeedback(question, response, saved) {
  const ideas = sstIdeas(question);
  if (!ideas?.length) return null;
  const answer = (response.answer || []).join(' ');
  const reviewed = saved?.ideas;
  const valid = Array.isArray(reviewed) && reviewed.length === ideas.length && ideas.every(({main}, index) => {
    const row = reviewed[index];
    return row?.main === main && (row.status === 'missed' ||
      (['covered','partial'].includes(row.status) && typeof row.evidence === 'string' && row.evidence.trim() && answer.includes(row.evidence)));
  });
  if (!valid) return { ideas };
  return {
    ideas:ideas.map((idea, index) => ({
      ...idea,
      status:reviewed[index].status,
      evidence:reviewed[index].status === 'missed' ? '' : reviewed[index].evidence
    })),
    nextStep:clean(saved.nextStep, 1000)
  };
}
function transcriptFor(job) {
  const content = job?.stages?.content?.status === 'complete' ? job.stages.content.value : null;
  if (content?.version === PEARSON_CONTENT_VERSION || singleReviewVersion(content?.version)) return content.transcript;
  return job?.stages?.transcription?.status === 'complete' ? job.stages.transcription.value : '';
}
function hasImageFeedback(question, job, marks) {
  return marks?.status === 'assessed' && Number.isInteger(marks.scores.content) && job?.stages?.content?.status === 'complete'
    && imageFeedback.available(question, transcriptFor(job));
}
function feedbackFor(q, response, job, marks, trusted, recovering, automatic, strictAzure) {
  if (marks.status === 'excluded') return { overview:marks.exclusion.reason === 'deadline-skipped' ? marks.exclusion.note : marks.exclusion.note + ' This question is excluded from the score calculation; the original recording is retained.', criteria:[], strengths:[], improvements:[], coverage:[], corrections:[], issues:[], changes:[] };
  if (marks.status !== 'assessed') return { overview:reasonFor(job, trusted, recovering, automatic).action, criteria:[], strengths:[], improvements:[], coverage:[], corrections:[], issues:[], changes:[] };
  const result = job.result, di = q.type === 'di';
  const savedContent = job.stages?.content?.status === 'complete' ? job.stages.content.value || {} : {};
  const content = di ? {} : ['ra','rs'].includes(q.type)
    ? require('../speaking-scoring').spokenComparison(savedContent) : savedContent;
  const native = di ? {} : result.native || {};
  const gated = result.gated === true;
  const overview = di ? (gated ? 'This answer received no Content marks.' : imageFeedback.overview)
    : gated ? clean(result.reason).replace(/[.!?]+$/, '') + '. This answer received zero points.' : clean(content.overview || native.overallVerdict || native.overview);
  const criteria = Object.entries(marks.maxima).map(([key, maximum]) => {
    const delivery = job.stages?.delivery?.traits?.[key];
    const base = { key, label:LABELS[key] || key.replace(/_/g, ' '), earned:marks.scores[key], maximum };
    const deliveryMark = ['pronunciation', 'fluency'].includes(key);
    const confirmedDelivery = deliveryMark && trusted && !gated && !marks.unavailableTraits?.includes(key);
    if (strictAzure && deliveryMark) {
      base.score90 = confirmedDelivery && ['azure-speech-pronunciation','azure'].includes(delivery?.provider) && delivery.score === base.earned
        ? azureScore90(delivery.adjustedRaw??delivery.raw) : null;
    }
    if (key==='pronunciation'&&confirmedDelivery&&!require('../speaking-intonation').isHolistic(job.stages?.delivery?.intonationShadow?.version)) {
      const nativeAzure = job.stages?.nativeAzure?.status==='complete' ? job.stages.nativeAzure.value : null;
      const nativePronunciation = nativeAzure?.deliveryProvider==='azure-speech-pronunciation' && nativeAzure.pronunciation;
      base.pronScore90 = azureScore90(delivery?.adjustedRaw ?? delivery?.pronScore ??
        (nativePronunciation?.score===base.earned ? nativePronunciation.pronScore : null));
    }
    const speakingDelivery = confirmedDelivery && speakingDeliveryFeedback(delivery, base.earned, maximum, q.seconds, base.score90);
    if (speakingDelivery) base.delivery = speakingDelivery;
    if (speakingDelivery && key==='fluency' && base.score90!=null && job.stages.delivery.voiceReview)
      base.delivery.voiceReview=require('../speaking-feedback-view').studentVoiceReview(job.stages.delivery.voiceReview);
    const pearsonSpeaking = savedContent.version === PEARSON_CONTENT_VERSION;
    if (di && key === 'content') return {...base, feedback:gated?'This answer received no Content marks.':imageFeedback.overview, evidence:[], practiceWords:[]};
    if (pearsonSpeaking && key === 'content') {
      const quote = clean(content.quote, 200), nextStep = clean(content.improvements?.[0], 400);
      return {...base, feedback:clean(content.overview, 550), ...(nextStep ? {nextStep} : {}),
        evidence:quote ? ['“' + quote + '”'] : [], practiceWords:[]};
    }
    const reviewedFluency = job.stages?.contextualFluency || delivery?.version === QUICK_RECOVERY_VERSION;
    if (!gated && ((key === 'fluency' && reviewedFluency) || (key === 'pronunciation' && pearsonSpeaking))) {
      if (marks.unavailableTraits?.includes(key))
        return {...base, feedback:base.label + ' could not be assessed. This mark is left out of the score calculation.', evidence:[], practiceWords:[]};
      const nextStep = clean(delivery?.coaching, 350);
      return {...base, feedback:clean(delivery?.reason, 480), ...(nextStep ? {nextStep} : {}),
        evidence:fluencyReplay(delivery?.evidence, marks.scores[key], q.seconds), practiceWords:[]};
    }
    return { ...base,
      feedback:marks.unavailableTraits?.includes(key) ? 'Not assessed; omitted from the score calculation.' : gated ? 'No points are awarded for this trait when the whole answer scores zero.' : clean(native.feedback?.[key] || native.rationale?.[key] || (key === 'content' ? content.overview : '')) ||
        [clean(delivery?.reason) || clean(delivery?.descriptor), clean(delivery?.coaching)].filter(Boolean).join(' ') || (marks.scores[key] === maximum ? 'Full native marks awarded for this criterion.' : 'Review this criterion alongside the saved response and reference material.'),
      evidence:gated ? [] : deliveryEvidenceText(delivery?.evidence, q.seconds), practiceWords:gated || !Array.isArray(delivery?.words) ? [] : delivery.words.slice(0, 20).map(row => clean(row.word, 200)).filter(Boolean) };
  });
  const improvements = gated ? [GUIDANCE[q.type][1]] : [...texts(native.improvements), ...texts(content.improvements)];
  if (!di && !improvements.length && result.total < result.maximum) improvements.push(GUIDANCE[q.type][1]);
  // Only selected student-facing fields leave the server. Provider payloads,
  // dispatch metadata, prompts, credentials and arbitrary nested fields do not.
  return { overview:overview || (result.total === result.maximum ? 'Full native marks awarded.' : 'Compare your response with the reference and the criterion marks below.'),
    ...(q.type === 'swt' ? {swt:swtFeedback.project(native,{confirmed:trusted,answer:(response.answer||[]).join(' '),source:q.text||'',scores:marks.scores,maxima:marks.maxima,gated,highlights:swtHighlights(q.text)})} : {}),
    gated, criteria, strengths:[...new Set([...texts(native.strengths), ...texts(content.strengths)])], improvements:[...new Set(improvements)],
    coverage:(Array.isArray(content.coverage) ? content.coverage : []).slice(0, 30).map(row => ({ point:clean(row.point), status:clean(row.status, 40), evidence:clean(row.evidence), feedback:clean(row.feedback) })),
    corrections:(Array.isArray(native.errors) ? native.errors : []).slice(0, 30).map(row => ({ phrase:clean(row.phrase), correction:clean(row.correction), explanation:clean(row.explanation) })),
    issues:(Array.isArray(native.feedbackIssues) ? native.feedbackIssues : []).slice(0, 20).map(row => ({ trait:clean(row.trait, 80), priority:clean(row.priority, 40), affectsScore:row.affectsScore === true, evidence:clean(row.evidence?.essayQuote || row.evidence?.promptQuote), explanation:clean(row.explanation), suggestedChange:clean(row.suggestedChange), scoreRationale:clean(row.scoreRationale) })),
    changes:(Array.isArray(content.changes) ? content.changes : []).slice(0, 400).map(row => ({ kind:clean(row.kind, 40), expected:clean(row.expected, 200), actual:clean(row.actual, 200) })) };
}
function metadata(paper, state, at) {
  return { id:state.id, title:state.title, paperId:state.paperId, paperVersion:state.paperVersion, ...(paper.module?{module:paper.module}:{}),status:state.status, preview:!!state.preview,
    createdAt:state.createdAt, submittedAt:state.submittedAt || null, durationSeconds:Math.max(0, Math.round(((state.submittedAt || at) - state.createdAt) / 1000)),
    completedCount:state.responses.slice(1).filter(row => row.sealed).length, expectedCount:paper.questions.length, mediaPending:pendingMedia(state) };
}
function statusFor(state, result) {
  if(require('../mock-result-review').held(state))return 'awaiting-instructor';
  return state.assessment?.displayStatus || (state.assessment?.status === 'needs-attention' && state.assessment.recovery?.status === 'scheduled' ? 'processing' : null) || (result.ready ? 'complete' : state.assessment?.status === 'complete' ? 'needs-attention' : state.assessment?.status) || 'not-requested';
}
function reportProfiles(paper, state, result) {
  if (paper.module === 'listening' || !result.ready || state.assessment?.deadlinePublication) return result.profiles;
  const profiles = state.assessment?.snapshot?.weighting?.profiles || require('./profiles').PROFILES;
  return Object.fromEntries(Object.entries(result.profiles).map(([name, profile]) => {
    const omitted = Object.keys(profiles[name].weights).some(type => result.groups[type]?.omitted);
    return [name, omitted ? {...profile,status:'unavailable',practiceIndex:null,practiceIndexRange:null} : profile];
  }));
}
const {TARGET_MS, DEADLINE_MS, deadlineEnabled} = require('./exclusions');
function assessmentProgress(state,result,at) {
  const pending=result.items.filter(row=>!['assessed','excluded'].includes(row.status));
  if (deadlineEnabled(state) && Number.isFinite(state.submittedAt)) {
    return {pendingCount:pending.length, delayedCount:at-state.submittedAt >= TARGET_MS ? pending.length : 0,
      skippedCount:result.items.filter(row=>row.exclusion?.reason==='deadline-skipped').length,
      targetAt:state.submittedAt+TARGET_MS, deadlineAt:state.submittedAt+DEADLINE_MS};
  }
  return {pendingCount:pending.length,delayedCount:pending.filter(row=>{
    const startedAt=state.assessment?.items?.[row.id]?.assessmentStartedAt;
    return Number.isFinite(startedAt)&&at-startedAt>=TARGET_MS;
  }).length};
}
function summary(paper, state, at = Date.now()) {
  const common = metadata(paper, state, at);
  if (state.status !== 'submitted') return { ...common, section:TASKS.find(task => task.type === state.responses[state.index]?.type)?.section || 'introduction' };
  const result = aggregate(paper, state, {studentReportAt:at});
  return { ...common, ...assessmentProgress(state,result,at), ready:result.ready, assessmentStatus:statusFor(state, result), assessedCount:result.assessedCount, excludedCount:result.excludedCount, partialCount:result.partialCount,
    calibrated:false, official:false, profiles:Object.fromEntries(Object.entries(reportProfiles(paper, state, result)).map(([key, profile]) => [key, { status:profile.status, practiceIndex:profile.practiceIndex, practiceIndexRange:profile.practiceIndexRange }])) };
}
function scoreChanges(paper,state,strictAzure) {
  return Object.values(state.deliveryReassessments||{}).filter(op=>op.status==='published'&&Number.isFinite(op.publishedAt)).sort((a,b)=>b.publishedAt-a.publishedAt).map(op=>{
    const entries=op.batch?op.items.filter(item=>item.status==='complete'):[op];
    const changes=entries.flatMap(item=>{
      const index=paper.questions.findIndex(candidate=>candidate.id===item.questionId);if(index<0)return [];
      const before=item.previousScores||item.previous?.result?.scores||{},after=item.publishedScores||{pronunciation:item.result?.pronunciation?.score,fluency:item.result?.fluency?.score};
      const keys=item.needsContent||item.freshResult?['content','pronunciation','fluency']:['pronunciation','fluency'];
      const traits=keys.flatMap(key=>{
        const maximum=state.assessment.snapshot.nativeMaxima?.[item.questionId]?.[key]||5;
        if(strictAzure&&key!=='content'){
          const previous=azureScore90(item.previous?.stages?.delivery?.traits?.[key]?.raw);
          const updated=azureScore90(item.freshStages?.delivery?.traits?.[key]?.raw ?? item.result?.[key]?.raw);
          return updated!=null&&updated!==previous?[{trait:LABELS[key],before:previous,after:updated,maximum:90}]:[];
        }
        if(!Number.isFinite(after[key])||before[key]===after[key])return [];
        const previous=Number.isFinite(before[key])?before[key]:null;
        if(strictAzure){
          const {contentMark}=require('../public/speaking-sample');
          return [{trait:LABELS[key],before:contentMark(previous,maximum).score,after:contentMark(after[key],maximum).score,maximum:6}];
        }
        return [{trait:LABELS[key],before:previous,after:after[key],maximum}];
      });
      return traits.length?[{number:index+1,label:TASKS.find(task=>task.type===paper.questions[index].question.type)?.label||'Speaking',traits}]:[];
    });
    return {publishedAt:op.publishedAt,changes};
  }).filter(op=>op.changes.length);
}
function buildReport(paper, state, at = Date.now()) {
  const result = aggregate(paper, state, {studentReportAt:at}); // Enforces submission, paper and snapshot integrity.
  const swtSnapshotVersion = state.assessment?.snapshot?.scoringSources?.files?.['swt-scoring-policy.js']?.version;
  const strictAzure = state.assessment?.snapshot?.scoringSources?.files?.['speaking-delivery.js']?.version === STRICT_VERSION
    || require('../speaking-delivery').prosodyPolicy(state.assessment?.snapshot?.configuration?.delivery?.version);
  const publicationHeld = require('../mock-result-review').held(state);
  const items = result.items.map((marks, index) => {
    const candidate = paper.questions[index], q = candidate.question, response = state.responses[index + 1], job = state.assessment?.items?.[candidate.id];
    const trusted = !!job && job.inputHash === inputHash(response) && job.snapshotHash === state.assessment?.snapshotHash;
    const strictAzureItem = strictAzure || trusted && job.scoringReassessment?.policy === 'current' &&
      ['pronunciation','fluency'].some(key => job.stages?.delivery?.traits?.[key]?.version === STRICT_VERSION);
    const task = TASKS.find(value => value.type === q.type), question = questionForPlayer(candidate);
    const reviewed = marks.status === 'assessed' ? swtReportReference(q, job.result, swtSnapshotVersion) : null;
    const facts = q.type === 'di' ? imageFeedback.evidence(q).facts
      : reviewed?.ideas ? q.keyPoints.map((point, index) => reviewed.ideas[index] ?? point) : q.facts || q.keyPoints;
    const teachingSample = q.type === 'swt' ? plainSwtSample(q.text) : null;
    // WFD and listening reference transcripts are deliberately submitted-only.
    const reference = { text:clean(q.text, 20000), sample:clean(q.type==='di' ? imageFeedback.example(q) : reviewed?.sample ?? q.sample, 12000), ...(teachingSample ? {teachingSample} : {}), explanation:clean(q.explanation), facts:texts(facts), acceptedAnswers:texts(q.acceptedAnswers),
      ...(q.type === 'sst' ? { highlights:sstHighlights(q) } : {}),
      answers:Array.isArray(q.answers) ? structuredClone(q.answers) : Number.isInteger(q.answer) ? [q.answer] : [],
      turns:Array.isArray(q.turns) ? q.turns.slice(0, 20).map(row => [clean(row[0], 100), clean(row[1], 5000)]) : [] };
    const recordings = response.segments.filter(segment => !segment.cancelled).map((segment, position) => ({ id:segment.id, number:position + 1,
      ready:segment.finished && segment.chunkCount > 0 && Object.keys(segment.chunks).length === segment.chunkCount && Object.values(segment.chunks).every(chunk => chunk.stored),
      reviewRequired:!!segment.lateActivation || response.segments.filter(value => !value.cancelled && value.chunkCount !== 0).length > 1 }));
    const replaySegment = trusted && !publicationHeld && marks.status === 'assessed' &&
      ['ra', 'rs', 'di', 'rl', 'sgd', 'rts'].includes(q.type) &&
      recordings.length === 1 && recordings[0].ready && !recordings[0].reviewRequired ? recordings[0].id : null;
    const transcription = trusted ? clean(transcriptFor(job), 20000) : '';
    return { ...marks, number:index + 1,...(paper.module==='listening'?{questionCount:paper.questions.length}:{}), label:task.label, section:task.section, skills:[...task.skills], title:clean(q.title), question, reference,
      ...(strictAzureItem && marks.maxima?.pronunciation===5 ? {deliveryScale:90} : {}),
      answer:structuredClone(response.answer), responseReason:clean(response.reason, 80), transcript:transcription, recordings,
      ...(replaySegment ? {replaySegment} : {}),
      recovered:state.recoveries.filter(row => row.itemToken === response.token).map(row => ({ answer:structuredClone(row.answer), receivedAt:row.receivedAt, status:'needs-review' })),
      assessment:marks.status === 'assessed' ? { code:'assessed', label:marks.unavailableTraits?.length?'Assessed · some marks unavailable':'Assessed' } : marks.status === 'excluded' ? { code:marks.exclusion.reason, label:marks.exclusion.reason==='deadline-skipped'?'Skipped · assessment time limit':['automatic-recovery-exhausted','assessment-unavailable'].includes(marks.exclusion.reason) ? 'Excluded · assessment unavailable' : ['recording-missing','recording-incomplete'].includes(marks.exclusion.reason)?'Excluded · recording unavailable':['instructor-recording-exclusion','instructor-delivery-exclusion','instructor-transcription-exclusion','instructor-review-unavailable'].includes(marks.exclusion.reason) ? 'Excluded · instructor request' : 'Excluded · unusable audio', action:marks.exclusion.note } : reasonFor(job, trusted, state.assessment?.recovery?.status === 'scheduled',require('./aggregation').needsAllQuestions(state)),
      feedback:{
        ...feedbackFor(q, response, job, marks, trusted, state.assessment?.recovery?.status === 'scheduled',require('./aggregation').needsAllQuestions(state),strictAzureItem),
        ...(trusted && !publicationHeld && hasImageFeedback(q, job, marks) ? {imageFeedbackAvailable:true} : {}),
        ...(q.type === 'sst' ? { sstCoverage:sstReportFeedback(q, response, marks.status === 'assessed' && trusted ? job.result.native?.sstCoverage ?? job.result.sstCoverage : null) } : {})
      }, practice:{ path:'#/' + GUIDANCE[q.type][0], instruction:GUIDANCE[q.type][1] } };
  });
  const groups = TASKS.filter(task=>result.groups[task.type]).map(task => ({ type:task.type, label:task.label, section:task.section, skills:paper.module==='listening'?['listening']:[...task.skills], ...result.groups[task.type],
    skippedCount:items.filter(item => item.type === task.type && item.exclusion?.reason === 'deadline-skipped').length,
    assessedCount:items.filter(item => item.type === task.type && item.status === 'assessed').length }));
  const allProfiles = state.assessment?.snapshot?.weighting?.profiles || require('./profiles').PROFILES;
  const sourceProfiles = paper.module==='listening'?{listening:allProfiles.listening}:allProfiles;
  const impactFeedback = impact.build({ groups, profiles:sourceProfiles, items:items.map(item => {
    const responseText = item.transcript || (Array.isArray(item.answer) ? item.answer.join(' ') : '');
    const issue = item.feedback.issues.find(issue => issue.affectsScore && issue.evidence && responseText.includes(issue.evidence));
    const criterion=item.feedback.gated?null:item.feedback.criteria.filter(row=>(item.type!=='di'||row.key!=='content')&&Number.isFinite(row.earned)&&row.earned<row.maximum && row.feedback && !/^Review this criterion/.test(row.feedback)).sort((a,b)=>a.earned/a.maximum-b.earned/b.maximum)[0];
    return { type:item.type, number:item.number, status:item.status, total:item.total, maximum:item.maximum,
      advice:issue?.suggestedChange || criterion?.feedback || item.feedback.improvements[0], strength:item.feedback.strengths[0], quote:issue?.evidence };
  }) });
  const priorities = impactFeedback.priorities.map(point => ({ ...point, earned:result.groups[point.type].earned,
    possible:result.groups[point.type].possible, path:'#/' + GUIDANCE[point.type][0] }));
  const assessmentStatus = statusFor(state, result);
  const {needsAllQuestions,recoveringExclusions}=require('./aggregation');
  const automaticAssessment=needsAllQuestions(state)||recoveringExclusions(state);
  return { ...result, ...assessmentProgress(state,result,at), automaticAssessment, profiles:reportProfiles(paper, state, result), ...metadata(paper, state, at), version:VERSION, aggregationVersion:result.version, assessmentStatus,
    retryAvailable:!automaticAssessment&&!require('../mock-result-review').held(state)&&!Object.values(state.assessment?.items||{}).some(job=>job.status!=='assessed'&&Object.values(job.stages||{}).some(stage=>stage.uncertain)) && !result.ready && assessmentStatus !== 'processing' && assessmentStatus !== 'version-mismatch' && items.some(item => item.status !== 'assessed' && item.assessment.label !== 'Recording needs recovery'),
    recoveredEvidenceCount:state.recoveries.length, scoreChanges:scoreChanges(paper,state,strictAzure), groups, items, priorities, impactFeedback,
    interpretation:{ label:'IPT practice assessment', calibration:'Not yet calibrated', description:'These are IPT practice indices out of 90. They are not official Pearson scores or predictions of an exam result.',
      overall:'Overall is calculated directly from task contributions, independently of the four skill indices. Its range preserves three weights published as <1%; it is not an exam-score confidence interval.',
      incomplete:state.assessment?.deadlinePublication ? 'The final report uses verified marks. Questions still unresolved after 15 minutes were skipped and do not count towards your score. A skill with no verified marks is unavailable.' : require('./aggregation').availableMarks(state)?'Scores use the available assessed marks. Unavailable traits and excluded questions do not count in the score calculation. A Full Mock score is unavailable when an entire task contributing to that score has no verified marks.':'The report is complete when every response has a verified assessment or an explicit instructor exclusion. Excluded recordings are noted and removed from the scoring denominator. Required missing assessments keep the affected indices pending.' } };
}
function reviewItem(paper, state, questionId) {
  if (state.status !== 'submitted') throw fail('Submit the test before reviewing its media.');
  const index = paper.questions.findIndex(candidate => candidate.question.id === questionId);
  if (index < 0) throw fail('Review item not found.', 404);
  return { candidate:paper.questions[index], response:state.responses[index + 1] };
}
function imageFeedbackInput(paper, state, questionId) {
  const {candidate} = reviewItem(paper, state, questionId);
  const question = candidate.question;
  if (question.type !== 'di') throw fail('Describe Image response not found.', 404);
  if (require('../mock-result-review').held(state)) throw fail('Image feedback is available after the mock report is published.', 409);
  const marks = aggregate(paper, state).items.find(item => item.id === candidate.id);
  const job = state.assessment?.items?.[candidate.id];
  if (!hasImageFeedback(question, job, marks)) throw fail('This response does not have a verified transcript and Content mark.', 409);
  return {question, transcript:transcriptFor(job)};
}
async function recordingBytes(uid, id, response, segmentId, getChunk) {
  const segment = response.segments.find(value => value.id === segmentId && !value.cancelled);
  if (!segment) throw fail('Recording not found.', 404);
  if (!['audio/webm','audio/mp4','audio/ogg','audio/wav','audio/mpeg'].includes(segment.mime)) throw fail('Recording format could not be verified.', 503);
  if (!segment.finished || !Number.isInteger(segment.chunkCount) || segment.chunkCount < 1 || segment.chunkCount > 256 || Object.keys(segment.chunks).length !== segment.chunkCount) throw fail('This recording is still uploading.');
  const pieces = []; let length = 0;
  for (let sequence = 0; sequence < segment.chunkCount; sequence++) {
    const expected = segment.chunks[sequence];
    if (!expected?.stored) throw fail('This recording is still uploading.');
    const chunk = await getChunk(uid, id, segment.id, sequence);
    if (!chunk || chunk.mime !== segment.mime || chunk.sha256 !== expected.sha256 || chunk.bytes.length !== expected.bytes || hash(chunk.bytes) !== expected.sha256) throw fail('Recording integrity could not be verified.', 503);
    length += chunk.bytes.length; if (length > 12 * 1024 * 1024) throw fail('Recording is too large.', 413);
    pieces.push(chunk.bytes);
  }
  return { mime:segment.mime, bytes:Buffer.concat(pieces) };
}
module.exports = { VERSION, GUIDANCE, summary, buildReport, reviewItem, imageFeedbackInput, recordingBytes };
