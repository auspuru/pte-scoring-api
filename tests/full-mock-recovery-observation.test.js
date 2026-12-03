'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, createHash, randomUUID } = require('node:crypto');
const { loadPaper } = require('../full-mock/paper');
const session = require('../full-mock/session');
const { VERSION } = require('../full-mock/independent-recovery');
const { createRecoveryObservation } = require('../full-mock/recovery-observation');

test('Recovery observation scopes a short-lived key to one attempt and returns only bounded receipts',async()=>{
  const owner='synthetic-student', id=randomUUID(), operation='synthetic-recovery', paper=loadPaper('full-mock-4');
  const token=randomBytes(32).toString('base64url'), keyHash=createHash('sha256').update(token).digest('hex');
  const questionId=paper.questions[34].id, state=session.create(id,paper,1000,{preview:true});
  session.end(state,paper,1000);
  state.assessment={independentRecovery:{version:VERSION,operation,status:'held',items:{
    [questionId]:{type:'essay',index:34,status:'assessment-unavailable',priorJob:{private:'original answer'},stages:{
      writing:{status:'failed',failureCode:'ESSAY_ASSESSMENT_TIMEOUT',uncertain:true,value:'private evidence'}
    }}
  }}};
  let at=1000,reads=0;
  const approval=JSON.stringify({owner,attempt:id,operation,paper:paper.id,paperVersion:paper.version});
  const handler=createRecoveryObservation({approval,access:JSON.stringify({keyHash,expiresAt:1500}),now:()=>at,
    store:{get:async (...keys)=>{reads++;assert.deepEqual(keys,[owner,id]);return {paper,state};}}});
  function request(value) {
    const res={set:(key,header)=>assert.deepEqual([key,header],['Cache-Control','no-store']),
      sendStatus:(code)=>({code}),json:(body)=>({code:200,body})};
    return handler({get:()=>value},res);
  }
  assert.deepEqual(await request(randomBytes(32).toString('base64url')),{code:404});
  assert.equal(reads,0);
  const result=await request(token);
  assert.equal(result.code,200);
  assert.equal(result.body.recovery.status,'held');
  assert.deepEqual(result.body.recovery.items[questionId].receipts,[{
    stage:'writing',status:'failed',failure:'ESSAY_ASSESSMENT_TIMEOUT',uncertain:true
  }]);
  const output=JSON.stringify(result.body);
  assert.doesNotMatch(output,/synthetic-student|original answer|private evidence/);
  assert.equal(output.includes(id),false);
  at=1500;
  assert.deepEqual(await request(token),{code:404});
  assert.equal(reads,1);
});
