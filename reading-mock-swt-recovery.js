'use strict';

const {hash}=require('./scoring-jobs');
const {unpackReading}=require('./public/account-progress');
const {MemoryStore}=require('express-rate-limit');
const POLICY='complete-evidence-v1';
const RELEASE_WINDOW=15*60000;
const cutoff=attempt=>Number.isFinite(attempt.readingDeadlineAt) ? attempt.readingDeadlineAt
  : Number.isFinite(attempt.finishedAt) ? attempt.finishedAt+RELEASE_WINDOW : Infinity;
const validSessionId=id=>typeof id==='string'&&/^[a-z0-9-]{5,80}$/i.test(id);
const key=(owner,id,index)=>hash({kind:'reading-mock-swt',owner,id,index})
  .slice(0,32).replace(/^(........)(....)(....)(....)(............)$/,'$1-$2-$3-$4-$5');

function createReadingMockSwtRecovery({store,assessSubmitted,getPassage,now=Date.now}){
  const submissions=new MemoryStore();
  submissions.init({windowMs:60000});
  async function enqueue(owner,progress,changed) {
    if(typeof getPassage!=='function')return;
    const records=unpackReading(progress);
    const sessions=new Map([...records.history,records.session].filter(Boolean).map(s=>[s.id,s]));
    const changedIds=changed?.version===3&&Array.isArray(changed.patches)?new Set(changed.patches.map(patch=>patch?.id)):null;
    for(const session of sessions.values()){
      if(changedIds&&!changedIds.has(session.id))continue;
      if(session.completionPolicy!==POLICY||session.done!==true||session.practiceUid||!validSessionId(session.id))continue;
      // Reopening or resyncing a submitted mock must never restart its clock.
      const submittedAt=Number.isFinite(session.finishedAt)?Math.min(now(),session.finishedAt):now();
      const readingDeadlineAt=submittedAt+RELEASE_WINDOW;
      if(now()>=readingDeadlineAt)continue;
      const swt=session.questions.filter(q=>q.type==='swt');
      if(swt.length!==2||new Set(swt.map(q=>q.uid)).size!==2)continue;
      for(const [index,q] of swt.entries()){
        const answer=session.answers[q.uid]?.[0];
        if(!Number.isSafeInteger(Number(q.passageId))||Number(q.passageId)<1||typeof answer!=='string'||!answer.trim()||answer.length>4000||q.uid!=='mixed:swt:'+q.passageId)continue;
        const id=key(owner,session.id,index);
        const saved=await store.get(owner,id);
        if(saved){
          // A browser can reopen before the scanner reaches this row. Wake
          // only this session's ungraded answer, respecting its persisted lease.
          if(saved.kind==='reading-swt' && now()<cutoff(saved) && saved.status==='submitted' && saved.readingSessionId===session.id &&
             saved.readingQuestionUid===q.uid && saved.answers[0]===answer && saved.questions[0].text===q.passage &&
             (!saved.results[0] || require('./public/writing-lab-report').needsReview(saved.results[0],saved.questions[0])))
            assessSubmitted(owner,saved);
          continue;
        }
        const source=await getPassage(q.passageId);
        if(!source||String(source.id)!==String(q.passageId)||source.text!==q.passage)continue;
        // Reading sync is also an authenticated entry point to paid grading.
        const {totalHits}=await submissions.increment(owner);
        if(totalHits>20)return;
        const at=now(),question={id:q.passageId,type:'swt',text:source.text,keyPoints:source.keyElements,title:source.title};
        const attempt=await store.update(owner,id,current=>current||{
          id,kind:'reading-swt',module:'reading',status:'submitted',startedAt:at,finishedAt:at,
          readingDeadlineAt,readingSessionId:session.id,readingQuestionUid:q.uid,questions:[question],answers:[answer],completed:[{at}],results:[null]
        });
        if(now()<cutoff(attempt))assessSubmitted(owner,attempt);
      }
    }
  }
  async function view(owner,id){
    if(!validSessionId(id))return null;
    const result=[];
    for(const index of [0,1]){
      const attempt=await store.get(owner,key(owner,id,index)), score=attempt?.results[0];
      if(attempt?.kind!=='reading-swt'||attempt.readingSessionId!==id)continue;
      const item={uid:attempt.readingQuestionUid,input:hash({answer:attempt.answers[0],passage:attempt.questions[0].text})};
      const deadline=cutoff(attempt);
      // Preserve already published legacy marks. A late worker cannot change a
      // release, even if the student first opens it after the deadline.
      const late=Number.isFinite(attempt.readingDeadlineAt)&&attempt.assessmentRecovery?.[0]?.completedAt>=deadline;
      if(!score||late||require('./public/writing-lab-report').needsReview(score,attempt.questions[0])){
        if(now()>=deadline)result.push({...item,status:'skipped',reason:'assessment-deadline'});
        continue;
      }
      result.push({...item,result:{
        raw_score:score.total,max_raw_score:score.maximum,trait_scores:score.scores,
        content_details:{summary_assessment:score.summary_assessment,notes:score.feedback?.content},
        form_reason:score.gated?score.reasons?.join(' '):undefined
      }});
    }
    return {status:'accepted',results:result};
  }
  return {enqueue,view};
}
module.exports={POLICY,createReadingMockSwtRecovery};
