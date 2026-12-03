'use strict';

const VERSION = 'rts-practice-prompt-reuse-v1';
const PHRASE_WORDS = 3;
const MIN_COPIED_PHRASE_WORDS = 5;
const FIRST_PERSON = new Map(Object.entries({you:'i', your:'my', yourself:'myself', "you're":"i'm"}));

function words(text) {
  return Array.from(text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu), match => {
    const token = match[0].toLowerCase().replace(/’/gu, "'");
    // Changing the prompt's second person to first person alone adds no content.
    return {word:FIRST_PERSON.get(token) ?? token, start:match.index, end:match.index+match[0].length};
  });
}

function phraseAt(tokens, index) {
  return tokens.slice(index,index+PHRASE_WORDS).map(token=>token.word).join(' ');
}

function copiedPhrases(prompt, response) {
  const source = words(prompt);
  const spoken = words(response);
  const phrases = new Set(source.slice(PHRASE_WORDS-1).map((_, index) => phraseAt(source,index)));
  const copied = Array(spoken.length).fill(false);
  for (let index=0; index+PHRASE_WORDS<=spoken.length; index++) {
    if (phrases.has(phraseAt(spoken,index))) copied.fill(true,index,index+PHRASE_WORDS);
  }
  let span=0, best=0, end=0;
  for (const [index, matched] of copied.entries()) {
    span = matched ? span+1 : 0;
    if (span>best) {
      best=span;
      end=index;
    }
  }
  const reused = copied.filter(Boolean).length;
  // Require a majority of the response in copied phrases and a sustained
  // stretch to distinguish copying from ordinary shared task vocabulary.
  if (best<MIN_COPIED_PHRASE_WORDS || reused*2 <= spoken.length) return null;
  const startIndex=end-best+1;
  // Keep the quote short even when the speaker recites the entire prompt.
  return {all:reused===spoken.length, quote:response.slice(spoken[startIndex].start,spoken[Math.min(end,startIndex+9)].end)};
}

function cap(question,result) {
  if (question.type!=='rts' || !Number.isInteger(result?.total) || result.total<=2 ||
      typeof question.text!=='string' || typeof result.transcript!=='string') return result;
  const response=result.transcript
    .replace(/^\s*(?:(?:hi|hello|hey|good (?:morning|afternoon|evening))\b[\s,.!?]+)+/iu,'')
    .replace(/(?:[\s,.!?]+(?:please|thank you(?: very much)?|thanks(?: so much| again)?)[\s,.!?]*)+$/iu,'');
  const reuse=copiedPhrases(question.text,response);
  if (!reuse) return result;
  const proposedGoal=result.communicationAssessment?.goalEvidence;
  const total=reuse.all || proposedGoal==='' ? 2 : 3;
  if (result.total<=total) return result;
  const overview=total===2
    ? 'You repeated the situation without giving the listener a usable message.'
    : 'You made a basic attempt, but most of your answer repeated the situation wording.';
  const improvement='Speak directly to the person and put your request, offer or next step into your own words.';
  return {
    ...result,total,overview,quote:reuse.quote,strengths:[],improvements:[improvement],
    ...(result.communicationAssessment?.form ? {communicationAssessment:{
      ...result.communicationAssessment,level:'limited',reason:overview,deductionEvidence:reuse.quote,
      developmentEvidence:'',ownWordingEvidence:''
    }} : {}),
    modelSuggestedTotal:result.total,contentPolicyNote:VERSION,
    ...(result.contentReview?.marks ? {contentReview:{
      ...result.contentReview,modelMarks:result.contentReview.marks,
      marks:result.contentReview.marks.map(mark=>mark===result.total?total:mark)
    }} : {})
  };
}

module.exports = {cap};
