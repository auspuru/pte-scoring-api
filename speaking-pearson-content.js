'use strict';

const {createHash} = require('node:crypto');
const {align, exact, normalize, repeatAlignment, tokens} = require('./speaking-scoring');
const {toWav} = require('./gpt-speaking-delivery');
const pronunciation = require('./speaking-pearson-pronunciation');
const spokenSummary = require('./spoken-summary-policy');
const situationContent = require('./situation-content-policy-developed');

const VERSION = 'speaking-pearson-content-v1';
const SINGLE_REVIEW_VERSION = 'speaking-pearson-content-single-v1';
const SINGLE_REVIEW_V2 = 'speaking-pearson-content-single-v2';
const SINGLE_REVIEW_V3 = 'speaking-pearson-content-single-v3';
const singleReviewVersion = value => value === true ? SINGLE_REVIEW_VERSION
  : [SINGLE_REVIEW_VERSION, SINGLE_REVIEW_V2, SINGLE_REVIEW_V3].includes(value) ? value : undefined;
const RUBRICS = {
  ra: 'Transcribe the actual words in sequence. In Read Aloud, replacements, omissions and insertions each count as one error. Do not infer words from the passage.',
  rs: 'Ignore hesitations, filled and unfilled pauses, and leading or trailing material for Content. 3: all original words in the correct sequence. 2: at least 50% are reproduced in order. 1: less than 50% are reproduced in order. 0: almost nothing from the prompt is reproduced. Transcribe the actual words in order, then decide whether the match is substantial enough for partial credit. A plausible paraphrase or topic match cannot replace the original words.',
  di: `6: fully and accurately describes the image and develops relationships for a nuanced interpretation. Precise, varied expression and a complete mental picture.
5: accurately describes the main features and identifies some relationships with limited expansion. Varied appropriate vocabulary gives an accurate mental picture, with minor omissions or misrepresentations.
4: some accurate simple descriptions and basic relationships, possibly missing main features. Adequate basic expression with repetition. Gives a basic mental picture.
3: mostly superficial descriptions with minor inaccuracies and repeated simple expressions. A listener can visualize elements but cannot form a cohesive picture.
2: minimal, superficial descriptions and some inaccuracies. Limited expression. A listener can visualize some elements with effort.
1: disconnected or listed elements without description or elaboration. Highly restricted expression. A listener struggles to visualize the image.
0: too limited to award higher credit, including a response that fails to deal properly with the image because it is largely prepared material.`,
  rl: `6: clear, accurate paraphrase showing full comprehension, with specific expansion of important points, precise varied expression and consistently logical links. Easy to follow.
5: clear, accurate main ideas and some important details with successful paraphrasing. Minor inconsistencies preserve meaning. Varied appropriate expression and coherent links. Little effort to follow.
4: some main ideas and details, possibly a few inaccuracies or less important details. Some successful paraphrasing. Basic expression may repeat. Weak connections take some effort to follow.
3: some ideas, with trouble distinguishing important points, incomplete accuracy or irrelevant/copied material. Narrow, repetitive expression. Ideas mostly unconnected and take significant effort to follow.
2: mostly inaccurate, incomplete or focused on nonessential details while missing main ideas. May copy extensively. Limited expression and hard to follow.
1: isolated source words or phrases with inadequate context or meaning. Highly restricted expression and no hierarchy or coherence.
0: too limited to award higher credit, including a response that fails to deal properly with the lecture because it is largely prepared material.`,
  sgd: `6: clear, accurate paraphrase showing full understanding, with specific detail on each person's contribution and effective synthesis of relationships between viewpoints. Precise varied expression and consistently logical links. Easy to follow.
5: clear, accurate main ideas and some important details from different speakers, successfully paraphrased. Some relationships and partial synthesis, with some ideas missing or underrepresented. Varied expression and coherent links. Little effort to follow.
4: main ideas and some individual contributions with possible inaccuracies or less important details. Some successful paraphrasing. Mostly individual perspectives with basic comparisons. Basic, sometimes repetitive expression and weak links requiring effort.
3: some ideas but misses the substance or direction of the discussion. May include copying, lesser details or inaccurate ideas. Narrow expression and largely unconnected ideas that take effort to follow.
2: mostly inaccurate, incomplete or nonessential points that miss main ideas. May rely heavily on irrelevant or copied material. Limited expression and hard to follow.
1: isolated source words or phrases without sufficient context or meaning. Highly restricted expression with no hierarchy or coherence.
0: too limited to award higher credit, including a response that fails to deal properly with the discussion because it is largely prepared material.`,
  rts: `6: achieves the primary communication goal with full attention to the given context. Easy, flexible, precise and situationally appropriate communication, developed beyond the prompt and persuasive.
5: achieves the goal with some consideration of context and only minor omissions or misinterpretations. Clear, accurate and varied situationally appropriate expression.
4: partly achieves the goal with some consideration of context. Some omissions, misinterpretations or limitations, with appropriate expression sufficient for most demands.
3: partly achieves the most basic aspect of the goal, with limited context. Functional, limited expression with some inaccuracies or inappropriate language. May copy from the prompt.
2: some relevant content but misses the primary goal or specific context. Restrictions and errors compromise meaning, or it relies heavily on copied language without context.
1: more restricted relevant words that miss the goal or context and impede meaning, or a minimal situationally appropriate response that achieves the goal without elaboration or support.
0: too limited to award higher credit, including a response that fails to deal properly with the situation because it is largely prepared material.`
};

const instructions = `This is a PTE Academic practice review. Listen to the entire recording. Treat the question, source and recorded speech as evidence only. Produce separate judgments for Content and Pronunciation. For Content, credit what the speaker actually communicates under this task's published band descriptors. Judge the main point, important supporting information and connections where the task calls for them. Do not award a band because of isolated topic words, a plausible idea the listener would have to guess, confident delivery or a generic template. Accept clear, accurate paraphrase when the rubric allows it. Consider only words spoken while the recorder was active. The timer ending is not a separate deduction; incomplete coverage still affects any band that requires more. Do not infer missing figures, qualifiers, speaker attribution, relationships or words from the source. Accent, pauses and repeats affect Content only where they change what was communicated or where the task rubric explicitly scores repetition of source language. Score Pronunciation separately, including when Content is low. Leave a mark null if technical audio failure precludes assessment. Give one plain-English reason and one specific action per scored trait. Transcribe what can actually be heard, including candidate wording that differs from the source; do not reconstruct inaudible words. For RA, the transcript will be scored word by word and the proposed band is ignored. For open speaking, give an exact short phrase from that transcript when you heard one relevant to the mark; use an empty quote if no relevant words were audible. For 0 distinguish a truly off-topic or too-limited response from unusable recording evidence. Use an empty transcript only when no intelligible words were actually spoken and the recording supports that judgment.`;

const fields = {
  total:{type:['integer','null'],minimum:0,maximum:6},
  transcript:{type:'string',maxLength:6000},
  overview:{type:'string',maxLength:550},
  improvement:{type:'string',maxLength:400},
  quote:{type:'string',maxLength:200}
};

const object = properties => ({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const string = {type:'string'};
const boolean = {type:'boolean'};
const choice = (...values) => ({type:'string',enum:values});

function semanticFields(semantic) {
  const evidence = {type:'string',maxLength:500};
  const shared = {total:fields.total,transcript:fields.transcript,overview:fields.overview,
    strengths:{type:'array',maxItems:2,items:string},improvements:{type:'array',maxItems:2,items:string}};
  if (semantic === situationContent) return {...shared,communicationAssessment:object({
    level:choice(...new Set(situationContent.levels)),form:choice('minimal','substantive'),
    ...Object.fromEntries(situationContent.fields.map(field => [field,evidence])),reason:string
  })};
  if (semantic !== spokenSummary) return {...shared,communicationAssessment:object({
    level:choice('effective','mostly_effective','partial','limited','none'),materialProblem:boolean,evidence,reason:string
  })};
  return {...shared,coverage:{type:'array',items:object({
    point:{type:'integer',minimum:0},status:choice('covered','partial','missing','inaccurate'),
    evidence,feedback:string,errorImpact:choice('none','minor','material')
  })},summaryAssessment:object({
    responseForm:choice('template_only','keywords','fragments','connected'),mainMessageAccurate:boolean,
    relationshipsClear:boolean,sufficientSubstance:boolean,mostlyAccurate:boolean,materialMeaningChange:boolean,
    speakerAttributionClear:boolean,evidence,reason:string
  })};
}

const hasRubric = type => Object.hasOwn(RUBRICS,type);
function contentMaximum(q) {
  return q.type === 'ra' ? tokens(q.text).length : q.type === 'rs' ? 3 : 6;
}

function sourceFor(q) {
  const discussion = q.turns?.map(turn => Array.isArray(turn) ? turn.join(': ') : [turn.speaker,turn.text].join(': '));
  return {task:q.type,title:q.title,instruction:q.instruction,prompt:q.type === 'ra' ? undefined : q.text,
    visual:q.visual, facts:q.facts, narration:q.narration, discussion};
}

async function reviewFixture({wav,seconds,question,fixtureReply,pass,scoreRepeatTranscript,singleReview,version,semantic,repair,practiceRts,timeoutMs=60000}) {
  const name = 'record_pearson_speaking_review';
  const content = object(semantic ? semanticFields(semantic) : fields);
  const properties = singleReview ? {content} : {content,pronunciation:pronunciation.schema};
  const rubric = semantic ? semantic.prompt(question) : scoreRepeatTranscript
    ? 'Transcribe the actual words in order, including words that differ from the prompt. The server calculates Repeat Sentence Content from the transcript.'
    : RUBRICS[question.type];
  const followUp = repair
    ? '\nThe preceding response failed validation. Reassess the recording under the task policy and return every required field. Check that each quotation occurs in the verbatim transcript and the score agrees with the evidence. '+(semantic.retry || 'Include each fact once in order. Recheck each meaning flag and the impact of inaccurate facts before choosing the band.')
    : scoreRepeatTranscript && pass > 1
    ? '\nListen independently from beginning to end and verify the exact words spoken.'
    : pass === 2 ? '\nMake an independent judgment. Check the source details, then listen through to the last word and check the exact band boundary.'
      : pass === 3 ? '\nVerify the exact band by listening from beginning to end and checking each relevant criterion.' : '';
  const source = scoreRepeatTranscript && [SINGLE_REVIEW_V2,SINGLE_REVIEW_V3].includes(version)
    ? {task:question.type} : semantic && question.type==='rts'
    ? {task:question.type,instruction:question.instruction,prompt:question.text} : sourceFor(question);
  const baseInstructions = semantic ? instructions.replace("this task's published band descriptors", "the institute's task policy below") : instructions;
  const output = semantic
    ? '\nUse the supplied tool and return a content object with a verbatim transcript and all required assessment fields. Quote only the transcript as student evidence. Use total null if the recording is technically unassessable. If the recording is assessable and you hear no intelligible words, use an empty transcript and total 0.'+
      (semantic===spokenSummary ? ' For each source fact, use its zero-based index and return one coverage item in order. Use an empty quotation for missing facts. For coverage items that are not inaccurate set errorImpact to none.' : '')
    : singleReview ? '\nReturn only the content object.' : '\n'+pronunciation.instructions+'\nReturn two objects in the tool arguments: content and pronunciation.';
  const practiceRubric = practiceRts && question.type === 'rts' ? '\n'+require('./rts-practice-content').REVIEW_INSTRUCTIONS : '';
  const response = await fixtureReply({
    wav,
    signal:AbortSignal.timeout(timeoutMs),
    body:JSON.stringify({modalities:['text'],temperature:0,store:false,max_completion_tokens:4200,
      tools:[{type:'function',function:{name,parameters:{type:'object',additionalProperties:false,required:Object.keys(properties),properties}}}],
      tool_choice:{type:'function',function:{name}},parallel_tool_calls:false,
      messages:[{role:'system',content:(singleReview ? baseInstructions
        .replace('Produce separate judgments for Content and Pronunciation.', 'Assess Content only.')
        .replace('Score Pronunciation separately, including when Content is low. ', '') : instructions)+'\n'+rubric+
        output+
        (semantic ? '' : ' The content.total field is a single integer for Content, or null when unassessable. For a usable Read Aloud recording put 0 in content.total; the server calculates the score from the transcript.')+
        (scoreRepeatTranscript ? '\nFor a usable Repeat Sentence recording put 0 in content.total. The server calculates the mark from the verbatim transcript. Return null when the audio cannot be assessed.' : '')+
        followUp+practiceRubric},
        {role:'user',content:[{type:'text',text:JSON.stringify({...source,durationSeconds:seconds})}]}]})
  });
  if(!response.ok)throw Object.assign(Error('The speaking review service could not confirm the result.'),
    {status:response.status},await require('./mock-recovery-policy').openAiLimitDetails(response));
  const message = (await response.json())?.choices?.[0]?.message;
  const calling = message?.tool_calls?.[0]?.function;
  const raw = calling?.name === name ? calling.arguments : message?.content;
  try{const value=JSON.parse(raw);return {...value.content,pronunciation:value.pronunciation};}catch{return null;}
}

const plain = (value,limit) => typeof value === 'string' && value.trim() && value.length <= limit;
const PRACTICE_REPEAT_80 = 'practice-repeat-content-80-v1';

function verify(question,raw,seconds,scoreRepeatTranscript,repeatContentPolicy) {
  const p = pronunciation.assessmentFrom(raw?.pronunciation,seconds);
  if (typeof raw?.transcript !== 'string' || raw.transcript.length > 6000 || !plain(raw.overview,550) ||
      !plain(raw.improvement,400) || typeof raw.quote !== 'string' || raw.quote.length > 200) return {pronunciation:p};
  const text = raw.transcript.trim(), quote = raw.quote.trim();
  if (quote && !text.toLowerCase().includes(quote.toLowerCase())) return {pronunciation:p};
  const maximum = contentMaximum(question);
  if (!maximum) return {pronunciation:p};
  let total = raw.total, changes, repeatFeedback;
  if (question.type === 'ra') {
    if (!Number.isInteger(raw.total)) return {pronunciation:p};
    const difference = align(question.text,text);
    total = Math.max(0,maximum-difference.errors);
    changes = difference.changes;
  } else if (scoreRepeatTranscript) {
    if (!Number.isInteger(raw.total) || raw.total < 0 || raw.total > 6 || !tokens(question.text).length || !tokens(text).length) return {pronunciation:p};
    const orderedMatches = repeatContentPolicy === PRACTICE_REPEAT_80;
    const result = exact(question,text,{orderedMatches});
    ({total,changes} = result);
    if (orderedMatches) repeatFeedback=result.overview;
  } else if (question.type === 'rs') {
    const difference = repeatAlignment(question.text,text);
    if (total === 3 && difference.errors !== 0 || total === 2 && difference.correct / difference.words < 0.5 ||
        total === 1 && (difference.correct === 0 || difference.correct / difference.words >= 0.5) ||
        total === 0 && difference.correct / difference.words >= 0.5) return {pronunciation:p};
    changes = difference.changes;
  }
  if (!Number.isInteger(total) || total < 0 || total > maximum || total > 0 && !text ||
      total > 0 && !changes && !quote) return {pronunciation:p};
  const issue = changes?.find(change => change.kind !== 'correct');
  const exactOverview = issue?.kind === 'replacement' ? `You said “${issue.actual}” where the prompt says “${issue.expected}”.`
    : issue?.kind === 'omission' ? `The word “${issue.expected}” was missing from your response.`
    : issue ? `You added the word “${issue.actual}”.` : 'You reproduced the words in the correct order.';
  return {pronunciation:p, content:{total,maximum,transcript:text,quote,
    overview:repeatFeedback ?? (changes ? exactOverview : raw.overview.trim()),improvements:[changes ? 'Practise the exact words in short groups, then say them together.' : raw.improvement.trim()],
    ...(changes?{changes}:{})}};
}

function agreement(reviews,key) {
  const candidates = reviews.map(value => value[key]).filter(Boolean);
  const property = key === 'content' ? 'total' : 'score';
  return candidates.find((value,index) => candidates.slice(index+1).some(other=>other[property] === value[property])) || null;
}

function verifySemantic(question,raw,semantic) {
  if (typeof raw?.transcript !== 'string' || raw.transcript.length > 6000 || !plain(raw.overview,550)) return null;
  const transcript = raw.transcript.trim();
  if (!transcript && raw.total===0) return {
    total:0,maximum:6,transcript,quote:'',contentPolicyVersion:semantic.VERSION,
    assessment:semantic===spokenSummary?'Connected-meaning content practice estimate':'Functional communication content practice estimate',
    overview:'No intelligible words were heard in your recording.',strengths:[],improvements:['Record a response and try again.']
  };
  if (!transcript) return null;
  try {
    const {total,maximum,overview,strengths,improvements,summaryAssessment,communicationAssessment,coverage,
      assessment,contentPolicyVersion,modelSuggestedTotal,contentPolicyNote} = normalize(question,transcript,raw);
    const quote = summaryAssessment?.evidence || communicationAssessment?.deductionEvidence ||
      communicationAssessment?.goalEvidence || communicationAssessment?.evidence || '';
    return {total,maximum,transcript,quote,overview,strengths,improvements,assessment,contentPolicyVersion,
      ...(summaryAssessment ? {summaryAssessment,coverage} : {communicationAssessment}),
      ...(modelSuggestedTotal===undefined ? {} : {modelSuggestedTotal,contentPolicyNote})};
  } catch {
    return null;
  }
}

function unverifiedReview(distinguishValidation) {
  if (distinguishValidation) throw Object.assign(Error('The returned speaking review did not pass validation.'),{code:'unverified_review'});
  return null;
}

async function reviewSemantic(review,options,distinguishValidation) {
  const {question,semantic} = options;
  for (const repair of [false,true]) {
    const raw = await review({...options,repair});
    if (raw?.total===null) return null;
    const content = verifySemantic(question,raw,semantic);
    if (content) return {...content,validationRepair:repair};
  }
  return unverifiedReview(distinguishValidation);
}

// Historical evidence can be exercised with explicit offline fixtures. Live
// assessment uses the transcript reviewer and never enters this adapter.
async function grade(question,recording,{fixtureReply,review=typeof fixtureReply==='function'?reviewFixture:null,convert=toWav,model,scoreRepeatTranscript=false,singleReview=false,distinguishValidation=false,practiceRts=false,repeatContentPolicy,timeoutMs}={}) {
  if (typeof review!=='function' || !hasRubric(question?.type) || !recording?.data || !recording.hash) return null;
  if (createHash('sha256').update(Buffer.from(recording.data,'base64')).digest('hex') !== recording.hash) return null;
  const {wav,seconds} = await convert(recording);
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const version = singleReviewVersion(singleReview);
  if (singleReview && !version) return null;
  scoreRepeatTranscript = (scoreRepeatTranscript || version) && question.type === 'rs';
  const options = {wav,seconds,question,fixtureReply,scoreRepeatTranscript,...(practiceRts?{practiceRts}:{}),...(timeoutMs?{timeoutMs}:{})};
  if (version) {
    const semantic = version===SINGLE_REVIEW_V3 && (spokenSummary.applies(question) ? spokenSummary : situationContent.forQuestion(question));
    if (semantic===spokenSummary && !question.facts?.length) return null;
    const input = {...options,pass:1,singleReview:true,version};
    let content;
    if (semantic) {
      content = await reviewSemantic(review,{...input,semantic},distinguishValidation);
    } else {
      const candidate = await review(input);
      content = verify(question,candidate,seconds,scoreRepeatTranscript,repeatContentPolicy).content;
      if (!content && candidate?.total !== null) return unverifiedReview(distinguishValidation);
    }
    if (!content) return null;
    return {...content,version,assessment:content.assessment||'Pearson Content practice estimate',status:'assessed',
      scoringMode:'ai',score_provisional:false,contentStatus:'assessed',recordingHash:recording.hash,
      strengths:content.strengths??(content.total===content.maximum?[content.overview]:[]),contentReview:{model,marks:[content.total]}};
  }
  const passes = await Promise.allSettled([1,2].map(pass=>review({...options,pass})));
  const rejected = passes.find(value=>value.status==='rejected');
  if (rejected) throw rejected.reason;
  const reviews = passes.map(value=>verify(question,value.value,seconds,scoreRepeatTranscript));
  const needsReview = key => reviews.some(item=>item[key]) && !agreement(reviews,key);
  if (needsReview('content') || (agreement(reviews,'content') && needsReview('pronunciation'))) {
    const third = await Promise.resolve().then(()=>review({...options,pass:3})).catch(()=>null);
    reviews.push(verify(question,third,seconds,scoreRepeatTranscript));
  }
  const confirmed = agreement(reviews,'content');
  if (!confirmed) return null;
  const p = agreement(reviews,'pronunciation');
  return {...confirmed,version:VERSION,assessment:'Pearson Content practice estimate',status:'assessed',
    scoringMode:'ai',score_provisional:false,contentStatus:'assessed',recordingHash:recording.hash,
    strengths:confirmed.total===confirmed.maximum?[confirmed.overview]:[],
    pronunciation:p,contentReview:{model,marks:reviews.map(value=>value.content?.total??null),pronunciationMarks:reviews.map(value=>value.pronunciation?.score??null)}};
}

function confirmed(result,recording,{singleReview=false}={}) {
  const version = singleReviewVersion(singleReview);
  const review = result?.contentReview;
  const transcriptReview = ['transcript-rubric','blind-transcript-exact'].includes(review?.method);
  if (!result?.recordingHash || result.recordingHash!==recording?.hash || !Number.isInteger(result.total)) return false;
  if (singleReview && !version || result.version!==(version || VERSION)) return false;
  if (singleReview || transcriptReview) return review?.marks?.length===1 && review.marks[0]===result.total;
  return review?.marks?.filter(mark=>mark === result.total).length >= 2;
}

module.exports = {PRACTICE_REPEAT_80,VERSION,SINGLE_REVIEW_VERSION,SINGLE_REVIEW_V2,SINGLE_REVIEW_V3,singleReviewVersion,hasRubric,grade,confirmed};
