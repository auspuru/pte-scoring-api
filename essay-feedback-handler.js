'use strict';
const {randomUUID} = require('node:crypto');
const feedback = require('./public/essay-feedback');
const {enabledFor} = require('./essay-feedback-rollout');
const essayPolicy = require('./public/essay-scoring');
const {withPracticeQuality} = require('./essay-practice-quality');
const {essayResultForClient} = require('./essay-grading');
// Leave time for result validation and the browser's return trip. A revision
// lookup and all provider calls share this single practice deadline.
const PRACTICE_ESSAY_TIMEOUT_MS = 120000;
const timeoutError = () => Object.assign(Error('Essay assessment deadline exceeded.'), {code:'ESSAY_ASSESSMENT_TIMEOUT',retryable:false});
function createEssayGradeHandler({grader,verifyToken,getUserData,savePracticeAttempt,env=process.env,onError=()=>{}}) {
  const pending = new Map();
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
      const clientVersion = req.get('x-essay-scoring-version') || '';
      // An already-open older browser would recalculate Grammar under the old rule.
      const legacyEssayGrammar = /^essay-unified-2\.[0-6]$/.test(clientVersion) && clientVersion !== essayPolicy.VERSION;
      const attemptId=typeof req.body.attemptId==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(req.body.attemptId)?req.body.attemptId:randomUUID();
      const practice = req.body.practiceAttempt;
      const persist = uid && savePracticeAttempt && practice && req.body.includeSample === false && /^pr_[a-zA-Z0-9_-]{1,97}$/.test(attemptId);
      const key = JSON.stringify([uid, attemptId]);
      const parentId = req.body.parentAttemptId || null;
      // Sample preference can change while recovering the same graded answer.
      const signature = JSON.stringify([question, essay, parentId]);
      const conflict = () => res.status(409).json({error:'This attempt ID belongs to a different submission.'});
      const assess = async () => {
        let account;
        if (persist || (feedbackV3 && parentId)) {
          let timer;
          try {
            const expiry = new Promise((_,reject) => {
              timer = setTimeout(() => reject(timeoutError()), Math.max(0,deadline-Date.now()));
            });
            account = await Promise.race([getUserData(uid),expiry]);
          } finally { clearTimeout(timer); }
        }
        if (persist) {
          const saved = account?.practiceHistory?.find(attempt => attempt.id === attemptId);
          if (saved) {
            return JSON.stringify([saved.questionText, saved.essayText, saved.submittedParentId || saved.parentAttemptId || null]) === signature
              ? saved : null;
          }
          if (account?.practiceHistoryDeleted?.includes(attemptId)) return null;
        }
        let parent=null;
        if(feedbackV3 && req.body.parentAttemptId) {
          const history=account.practiceHistory || [];
          parent=history.find(a=>a.id===req.body.parentAttemptId);
          if(!parent) throw Object.assign(new Error('The original essay attempt was not found in your account.'), {code:'PARENT_MISSING'});
          if(parent.questionText?.trim()!==question.trim()) return null;
        }
        // Compare the writing problem, without carrying the previous deduction or
        // score rationale into an otherwise independent assessment of this draft.
        const revisionContext=parent?.feedbackVersion===feedback.VERSION ? {issues:(parent.feedbackIssues || []).filter(i=>i.priority!=='optional')
          .map(({id,code,category,priority,requirementId,trait,evidence,explanation,suggestedChange})=>({id,code,category,priority,requirementId,trait,evidence,explanation,suggestedChange}))} : null;
        const totalTimeoutMs = deadline - Date.now();
        if (totalTimeoutMs <= 0) throw timeoutError();
        const grade = await grader.grade(question,essay,sampleBand,{
          feedbackV3,revisionContext,includeSample:false,legacyEssayGrammar,singleReview:true,
          durableEssay:true,totalTimeoutMs
        });
        const scoped = feedback.scope(require('./practice-standard').essay(withPracticeQuality(grade)), {attemptId,parent});
        const result = require('./practice-writing-coach').withEssayCoach(question,essay,scoped);
        if (!persist) return result;
        const elapsedMs = practice.elapsedMs;
        const attempt = {
          ...result, id:attemptId, date:Date.now(), questionText:question, essayText:essay, sampleBand,
          questionId:typeof practice.questionId === 'string' ? practice.questionId.slice(0, 200) : '',
          questionTitle:typeof practice.questionTitle === 'string' ? practice.questionTitle.slice(0, 300) : '',
          submittedParentId:parentId,
          ...(Number.isFinite(elapsedMs) && elapsedMs >= 0 ? {elapsedMs} : {})
        };
        const stored = await savePracticeAttempt(uid, attempt, req);
        if (stored?.practiceHistoryDeleted?.includes(attemptId)) return null;
        return attempt;
      };
      let job = persist && pending.get(key);
      if (job && job.signature !== signature) return conflict();
      if (!job) {
        const promise = assess().finally(() => { if (persist) pending.delete(key); });
        job = {signature, promise};
        if (persist) pending.set(key, job);
      }
      const result = await job.promise;
      if (!result) return conflict();
      res.json(essayResultForClient(result,clientVersion,req.get('x-essay-sample-contract') || ''));
    } catch(error) {
      if (error.code === 'PARENT_MISSING') return res.status(404).json({error:error.message});
      if (error.code === 'ACCOUNT_CHANGED') return res.status(403).json({error:'Account changed. Please sign in again.'});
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
