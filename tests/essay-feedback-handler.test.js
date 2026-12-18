'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),express=require('express');
const {createEssayGradeHandler}=require('../essay-feedback-handler');
const F=require('../public/essay-feedback');
async function start(t,{env={ESSAY_FEEDBACK_V3:'true',ESSAY_FEEDBACK_V3_PERCENT:'100'},fail=false}={}) {
 const calls=[],lookups=[];
 const parent={id:'original',questionText:'Do you agree?',attemptGroupId:'original',feedbackVersion:F.VERSION,essayText:'Original draft',feedbackIssues:[],scores:{total:24}};
 const app=express();app.use(express.json());app.post('/grade',createEssayGradeHandler({env,
  verifyToken:token=>({'signed-a':'student-a','signed-b':'student-b'}[token]||null),
  getUserData:async uid=>{lookups.push(uid);return {practiceHistory:uid==='student-a'?[parent]:[]};},
  grader:{grade:async(...args)=>{calls.push(args);if(fail)throw (fail instanceof Error ? fail : Error('Provider failed'));return {feedbackVersion:args[3].feedbackV3?F.VERSION:undefined,feedbackIssues:[],revisionDecisions:[],scores:{total:24},improvements:[]};}}
 }));
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));t.after(()=>new Promise(r=>server.close(r)));
 const post=async(body={},token='signed-a')=>{const res=await fetch('http://127.0.0.1:'+server.address().port+'/grade',{method:'POST',headers:{'content-type':'application/json','x-session-token':token},body:JSON.stringify({question:'Do you agree?',essay:'Current essay.',attemptId:'revision',includeSample:false,...body})});return {status:res.status,body:await res.json()};};
 return {post,calls,lookups,parent};
}
test('Revision handler loads only the signed-in account history and scopes its new result',async t=>{
 const h=await start(t);const r=await h.post({parentAttemptId:'original'});assert.equal(r.status,200);assert.deepEqual(h.lookups,['student-a']);assert.equal(r.body.attemptGroupId,'original');assert.equal(r.body.parentAttemptId,'original');assert.equal(h.calls[0][3].includeSample,false);assert.deepEqual(h.calls[0][3].revisionContext,{issues:[]});assert.equal(h.parent.essayText,'Original draft');
});
test('Another student cannot load a revision parent by guessing its ID',async t=>{
 const h=await start(t);const r=await h.post({parentAttemptId:'original'},'signed-b');assert.equal(r.status,404);assert.equal(h.calls.length,0);assert.deepEqual(h.lookups,['student-b']);
});
test('Revision comparison excludes prior score rationales and deduction metadata',async t=>{
 const h=await start(t);h.parent.feedbackIssues=[{id:'prior',code:'development_gap',category:'reasoning',priority:'major',trait:'content',requirementId:'req_1',evidence:{essayQuote:'Original draft'},explanation:'Explain how the effect occurs.',suggestedChange:'Add the causal connection.',affectsScore:true,scoreRationale:'Previous Content was 2 out of 6.',scores:{content:2}}];
 assert.equal((await h.post({parentAttemptId:'original'})).status,200);
 const context=h.calls[0][3].revisionContext;assert.equal(context.issues[0].id,'prior');assert.equal(context.issues[0].explanation,h.parent.feedbackIssues[0].explanation);
 assert.equal(context.issues[0].scoreRationale,undefined);assert.equal(context.issues[0].affectsScore,undefined);assert.equal(context.issues[0].scores,undefined);
 assert.equal(h.parent.feedbackIssues[0].scoreRationale,'Previous Content was 2 out of 6.');
});
test('A different prompt cannot silently join an existing revision chain',async t=>{
 const h=await start(t);assert.equal((await h.post({parentAttemptId:'original',question:'Another question?'})).status,409);assert.equal(h.calls.length,0);
});
test('Anonymous requests and disabled rollout use the legacy grader contract',async t=>{
 const h=await start(t);await h.post({parentAttemptId:'original'},'forged');assert.equal(h.calls[0][3].feedbackV3,false);assert.deepEqual(h.lookups,[]);
 const off=await start(t,{env:{ESSAY_FEEDBACK_V3:'false',ESSAY_FEEDBACK_V3_PERCENT:'100'}});assert.equal((await off.post()).body.feedbackVersion,undefined);assert.equal(off.calls[0][3].feedbackV3,false);
});
test('Feedback failures return an honest unavailable response instead of an invented score',async t=>{
 const h=await start(t,{fail:true});const r=await h.post();assert.equal(r.status,503);assert.equal(r.body.scores,undefined);assert.match(r.body.error,/writing is safe/);
});
test('Invalid prompt and sample options stop before provider calls',async t=>{
 const h=await start(t);assert.equal((await h.post({question:''})).status,400);assert.equal((await h.post({sampleBand:'10'})).status,400);assert.equal(h.calls.length,0);
});
test('an exhausted assessment budget stops automatic whole-assessment retries and never returns scores',async t=>{
 for(const code of ['ESSAY_ASSESSMENT_TIMEOUT','ESSAY_CALL_BUDGET']) {
  const h=await start(t,{fail:Object.assign(Error('Assessment budget exhausted.'),{code,retryable:false})});
  const result=await h.post();assert.equal(result.status,503);assert.equal(result.body.code,code);
  assert.equal(result.body.retryable,false);assert.equal(result.body.scores,undefined);assert.match(result.body.error,/writing is safe/);
 }
});

test('practice recovery shares work, isolates accounts and survives deletion of a revision parent', async () => {
  const accounts = {
    alice: {practiceHistory:[{id:'original',questionText:'Question'}]},
    bob: {practiceHistory:[]}
  };
  let calls = 0;
  const handler = createEssayGradeHandler({
    env:{ESSAY_FEEDBACK_V3:'true', ESSAY_FEEDBACK_V3_PERCENT:'100'},
    verifyToken: token => token,
    getUserData: async uid => accounts[uid],
    savePracticeAttempt: async (uid, attempt) => accounts[uid].practiceHistory.push(attempt),
    grader:{grade: async () => {
      calls++;
      return {feedbackVersion:F.VERSION, feedbackIssues:[], scores:{total:21}};
    }}
  });
  async function submit(uid, overrides = {}) {
    const req = {
      get: key => key === 'x-session-token' ? uid : '',
      body:{question:'Question', essay:'Response', attemptId:'pr_recovery', practiceAttempt:{},
        includeSample:false, parentAttemptId:uid === 'alice' ? 'original' : null, ...overrides}
    };
    const res = {statusCode:200, status(code){this.statusCode=code;return this;},json(data){this.data=data;}};
    await handler(req,res);
    return res;
  }
  const [first, duplicate] = await Promise.all([submit('alice'),submit('alice')]);
  assert.equal(first.statusCode,200);
  assert.deepEqual(first.data,duplicate.data);
  assert.equal(accounts.alice.practiceHistory.length,2);
  accounts.alice.practiceHistory.shift();
  assert.equal((await submit('alice',{sampleBand:'7'})).data.date,first.data.date);
  assert.equal((await submit('alice',{essay:'Different'})).statusCode,409);
  assert.equal(calls,1);
  assert.equal((await submit('bob')).statusCode,200);
  assert.equal(calls,2);
  assert.equal(accounts.bob.practiceHistory.length,1);
  accounts.bob.practiceHistory=[];
  accounts.bob.practiceHistoryDeleted=['pr_recovery'];
  assert.equal((await submit('bob')).statusCode,409);
  assert.equal(calls,2);
});

test('failed practice writes release pending work and never publish an unsaved score', async () => {
  let writes = 0;
  const history = [];
  const handler = createEssayGradeHandler({
    verifyToken: () => 'fixture',
    getUserData: async () => ({practiceHistory:history}),
    grader: {grade: async () => ({scores:{total:19},feedbackIssues:[]})},
    savePracticeAttempt: async (_, attempt) => {
      if (++writes === 1) throw new Error('Storage unavailable');
      history.push(attempt);
    }
  });
  async function submit() {
    const res = {code:200, status(code){this.code=code;return this;}, json(data){this.data=data;}};
    await handler({get:()=>'', body:{question:'Question',essay:'Response',
      attemptId:'pr_write_retry',practiceAttempt:{},includeSample:false}},res);
    return res;
  }
  const failed = await submit();
  assert.equal(failed.code,503);
  assert.equal(failed.data.scores,undefined);
  assert.equal(history.length,0);
  const recovered = await submit();
  assert.equal(recovered.code,200);
  assert.equal(recovered.data.scores.total,19);
  assert.deepEqual((await submit()).data,recovered.data);
  assert.equal(writes,2);
  assert.equal(history.length,1);
});
