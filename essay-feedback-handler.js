'use strict';
const {randomUUID} = require('node:crypto');
const feedback = require('./public/essay-feedback');
const {enabledFor} = require('./essay-feedback-rollout');
const essayPolicy = require('./public/essay-scoring');
const {withPracticeQuality} = require('./essay-practice-quality');
const {essayResultForClient} = require('./essay-grading');
// Leave time for result validation and the browser's return trip. A revision
// lookup and all provider calls share this single practice deadline.
const PRACTICE_ESSAY_TIMEOUT_MS = 54000;
const timeoutError = () => Object.assign(Error('Essay assessment deadline exceeded.'), {code:'ESSAY_ASSESSMENT_TIMEOUT',retryable:false});
function createEssayGradeHandler({grader,verifyToken,getUserData,env=process.env,onError=()=>{}}) {
  const sample = createEssaySampleHandler({grader,verifyToken,getUserData});
  return async (req,res) => {
    // An already-open client can still request a sample for an existing grade.
    if (req.body?.includeSample === true && req.body.attemptId) return sample(req,res);
    const deadline=Date.now()+PRACTICE_ESSAY_TIMEOUT_MS;
    const {question,essay} = req.body || {};
    const sampleBand=String(req.body?.sampleBand ?? '9').trim().toLowerCase().replace(/^band\s*/,'');
    if(typeof question!=='string' || !question.trim() || question.length>5000 || typeof essay!=='string' || !essay.trim() || essay.length>20000) return res.status(400).json({error:'Provide an essay question and response within the size limits.'});
    if(!['6','7','8','9'].includes(sampleBand)) return res.status(400).json({error:'Choose a sample band from 6, 7, 8 or 9.'});
    try {
      const uid=verifyToken(req.get('x-session-token') || '');
      const feedbackV3=enabledFor(uid,env);
      let parent=null;
      if(feedbackV3 && req.body.parentAttemptId) {
        let timer,history;
        try {
          const expiry=new Promise((_,reject)=>{timer=setTimeout(()=>reject(timeoutError()),Math.max(0,deadline-Date.now()));});
          history=(await Promise.race([getUserData(uid),expiry])).practiceHistory || [];
        } finally { clearTimeout(timer); }
        parent=history.find(a=>a.id===req.body.parentAttemptId);
        if(!parent) return res.status(404).json({error:'The original essay attempt was not found in your account.'});
        if(parent.questionText?.trim()!==question.trim()) return res.status(409).json({error:'Revisions must answer the original question. Start a new attempt for a different question.'});
      }
      // Compare the writing problem, without carrying the previous deduction or
      // score rationale into an otherwise independent assessment of this draft.
      const revisionContext=parent?.feedbackVersion===feedback.VERSION ? {issues:(parent.feedbackIssues || []).filter(i=>i.priority!=='optional')
        .map(({id,code,category,priority,requirementId,trait,evidence,explanation,suggestedChange})=>({id,code,category,priority,requirementId,trait,evidence,explanation,suggestedChange}))} : null;
      const clientVersion = req.get('x-essay-scoring-version') || '';
      // An already-open older browser would recalculate Grammar under the old rule.
      const legacyEssayGrammar = /^essay-unified-2\.[0-6]$/.test(clientVersion) && clientVersion !== essayPolicy.VERSION;
      const totalTimeoutMs=deadline-Date.now();
      if(totalTimeoutMs<=0)throw timeoutError();
      const result=await grader.grade(question,essay,sampleBand,{feedbackV3,revisionContext,includeSample:false,legacyEssayGrammar,singleReview:true,
        durableEssay:true,totalTimeoutMs});
      const attemptId=typeof req.body.attemptId==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(req.body.attemptId)?req.body.attemptId:randomUUID();
      const output=essayResultForClient(feedback.scope(require('./practice-standard').essay(withPracticeQuality(result)),{attemptId,parent}),clientVersion,req.get('x-essay-sample-contract') || '');
      res.json(require('./practice-writing-coach').withEssayCoach(question,essay,output));
    } catch(error) {
      onError(error);
      if(['ESSAY_ASSESSMENT_TIMEOUT','ESSAY_CALL_BUDGET'].includes(error.code)) return res.status(503).json({code:error.code,retryable:false,error:'The assessment took too long to verify. Your writing is safe; please try again shortly.'});
      if(error.retryable===false) return res.status(503).json({code:'ESSAY_EVIDENCE_VALIDATION_FAILED',retryable:false,error:'The assessment evidence could not be verified. Your writing is safe. Please wait before submitting again.'});
      res.status(503).json({error:'The essay assessment could not be completed. Your writing is safe; please try again.'});
    }
  };
}
function createEssaySampleHandler({grader,verifyToken,getUserData}) {
  return async (req,res) => {
    const uid=verifyToken(req.get('x-session-token') || '');
    if(!uid)return res.status(401).json({error:'Please sign in to your practice account.'});
    const {attemptId,sampleBand='9'}=req.body || {};
    if(typeof attemptId!=='string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(attemptId) || !['6','7','8','9'].includes(sampleBand))
      return res.status(400).json({error:'Choose a saved essay and a sample band from 6, 7, 8 or 9.'});
    try {
      const {practiceHistory=[]}=await getUserData(uid);
      const attempt=practiceHistory.find(item=>item.id===attemptId);
      if(!attempt?.questionText || !attempt?.essayText || !Number.isInteger(attempt.scores?.total))
        return res.status(404).json({error:'The scored essay is not in your saved history yet. Try again after it syncs.',retryable:false});
      const assessment=essayPolicy.normalizeResult(attempt,attempt.essayText);
      return res.json(await grader.sample(attempt.questionText,attempt.essayText,assessment,sampleBand));
    } catch (_) {
      return res.status(503).json({error:'The sample could not be prepared. Your score is still saved.',retryable:false});
    }
  };
}
module.exports={createEssayGradeHandler,createEssaySampleHandler};
