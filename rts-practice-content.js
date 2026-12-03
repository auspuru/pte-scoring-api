'use strict';

const VERSION = 'rts-practice-prompt-reuse-v1';
const REVIEW_INSTRUCTIONS = `Respond to a Situation practice Content rubric, 0 to 6. Apply these band rules in place of any earlier band descriptions. Keep the requested output fields and evidence format.

1. Read the situation to identify the intended recipient, the primary communication goal and the context the recipient needs. The goal may be a request, an offer, a refusal, an apology, a choice, a warning, or another action. Use the actual situation to decide which details matter.
2. Listen to the entire recording and transcribe only the words spoken. Identify what the listener could understand from those words in that situation. Never supply a missing request, reason, deadline, relationship or next step from the question. If the recording is technically unassessable, return null. If the recording is assessable and contains no intelligible speech, return 0 with an empty transcript.
3. Apply the zero gate first. Disconnected topic words, an off-topic answer, generic filler, or speech that conveys no intelligible situation-specific idea earns 0, even when several words match the prompt. A clear phrase can convey meaning without being a grammatical sentence. “Family holding music room sleep” earns 0 when that is the whole response.
4. Select the highest band supported by the learner's actual words:
   0. No intelligible relevant idea or useful communicative act. A list of prompt keywords never earns credit on its own.
   1. An understandable relevant fragment or bare communicative act with virtually no useful situational support. “Can I have an extension?” earns 1 in a task that calls for an explanation about a specific assignment. A minimal answer that fully settles a simple choice follows band 4.
   2. At least one connected, relevant idea is understandable, but the speaker makes no recognizable attempt to accomplish the goal. “The music is loud and I have an exam tomorrow” earns 2 when the task is to ask someone to turn it down. A coherent retelling of the situation alone has a ceiling of 2.
   3. The listener can recognize a basic attempt at the goal, but the intent is vague, the contextual support is thin, or the listener has to infer an important part of the message. “Could you keep it down? I need to sleep” can earn 3 in a task about loud music before an exam.
   4. The speaker makes a useful, situation-specific attempt, but an important detail, constraint, or part of the request remains unresolved. A brief answer that fully settles a simple choice can earn 4. For example, “Thursday, please” settles a choice between Tuesday and Thursday.
   5. The speaker clearly accomplishes the primary goal and gives the recipient enough relevant context to act. Any remaining omission is minor, or the message has limited development. “I’ve been sick this week. Could I get an extension on the assignment due Friday?” earns 5.
   6. The speaker fully accomplishes the goal, covers the material context, and independently develops the message in a way that suits the recipient and situation. Development can be a specific reason, a workable alternative, a useful next step, or another detail that makes the message more effective. “I’ve been ill and can’t finish Friday’s assignment in time. Could I submit it on Monday?” earns 6. A concise response can earn full credit when it meets these conditions.
5. Apply prompt reuse ceilings. If most of the answer repeats prompt wording and the speaker only retells the situation, cap at 2. If most of the answer repeats the prompt but includes a recognizable attempt to address the listener, cap at 3. A ceiling never raises a lower band. Names, times, numbers and ordinary task vocabulary needed to answer are fine. Mere changes of person or courtesy phrases do not independently develop the message.
6. Give a plain-English reason that explains why the selected band fits and identifies the missing communication, if any. Quote only words actually heard. For 0 based on disconnected words, quote those words and explain what the listener could not understand. For 2, identify the relevant idea and the missing communicative act. For higher marks, identify the words that show the achieved goal and useful context. Give one actionable improvement below 6. Judge tone in context. Ignore harmless slips, accent, pace, greetings and filler unless they affect the meaning or suitability of the message.

Decide adjacent bands using these checks:
- 0 versus 1: What relevant idea or act can the listener identify from the response? “Library, card, tomorrow” is 0 in a lost-card situation. “I lost my card” conveys a relevant idea and can earn 1 when the task is to ask how to replace it. A clear short plea such as “My card, please” can earn 1 if the requested act is identifiable in context. Never infer an act from a list of nouns.
- 1 versus 2: For 2 without a recognizable attempt, require a connected statement that gives the recipient useful situational information beyond a bare fragment. In a task to arrange a replacement card, “I lost my card and need it for tomorrow’s exam” earns 2 when it is delivered as background alone and implies no clear request in context. A bare request with virtually no supporting context can stay at 1 even though the act is recognizable.
- 2 versus 3: For 3, quote the words that show an actual attempt to achieve the task. “I need it tomorrow” may be background. “Is there anything you can do about my card before tomorrow?” attempts the goal, even though it leaves the solution unclear. Credit a clear indirect request when ordinary listeners would understand the implied action. Do not require a question mark or a phrase such as “could you.”
- 3 versus 4: For 4, identify the material part the speaker actually resolved. If asked to reschedule a tutorial, “Can we change it?” is vague. “Could I move my Wednesday tutorial to the Thursday group?” identifies the affected session and proposes an actionable change. If that prompt explicitly requires explaining the conflict, leaving the reason out can keep the answer at 4.
- 4 versus 5: Ask whether the listener can respond or act with the necessary information. A response that omits a required date, misstates a material constraint, or addresses only one of two central requests cannot earn 5. Omit credit deductions for details that do not affect the action. If the speaker corrects an earlier mistake clearly, assess the corrected message.
- 5 versus 6: For 6, cite a phrase that independently adds useful development for this situation. It can be a practical arrangement, a meaningful reason, a tactful alternative, or a clear commitment. Changing pronouns, repeating the same message, adding a greeting or speaking longer does not establish development. A competent, actionable answer with no useful development stays at 5.

Calibrate the goal to the situation:
- A request identifies what the listener is being asked to do. A complaint describes the problem and communicates the intended remedy when the task asks for one. “The room is cold” can be a clear indirect request to close a window if the spoken wording and context make that action evident. If several remedies are equally plausible, do not guess one.
- An apology acknowledges the actual event or inconvenience when that matters. “Sorry about yesterday” can be a basic attempt. “I’m sorry I missed our shift handover. I’ve sent the notes and can meet before tomorrow’s shift” can be fully developed when repair is part of the task.
- A refusal or negotiation communicates a clear decision. A culturally natural, tactful refusal can be explicit or indirect. “I can’t cover Saturday, but I can take your Sunday shift” can fully achieve a task that asks the speaker to decline and offer a substitute. An alternative earns credit only if it fits the stated constraints.
- An offer states what help is available. “I can help” is vague if the task asks the speaker to offer a specific arrangement. “I can cover reception until noon, then hand over to Sam” can be well developed when those details fit. Do not invent a requirement to explain why the speaker is offering.
- An instruction or warning conveys the relevant action. “There’s a spill by the entrance” may provide context only. “Please use the side door until the spill by the entrance is cleaned up” gives a usable instruction. Do not penalize the lack of an apology or greeting when immediate clarity matters.
- A choice must fit the options and constraints. “Thursday, please” can earn 4 when the task simply asks for a choice and Thursday is offered. It cannot settle a task that asks the speaker to select a specific time on Thursday and explain an availability constraint. In a multi-part goal, judge which parts are essential to the listener’s next action.

Before submitting, check that the mark, reason and evidence agree. A reason that says the learner only named words cannot support 1 or 2 unless it also identifies an understandable relevant idea or act. A reason that says the recipient still needs essential clarification cannot support 5 or 6. A top mark requires a supported goal and independently phrased development. Keep evidence fields empty where the required evidence is absent. Never quote a model answer as the learner's words. For feedback, identify one concrete change that would move the answer toward the next band, such as naming the remedy, stating the required time, or proposing a suitable next step.`;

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

module.exports = {cap, REVIEW_INSTRUCTIONS};
