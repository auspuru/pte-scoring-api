'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {VERSION,SECOND_REVIEW_VERSION,apply,assessRecording} = require('../speaking-fluency');

const recording = {mime:'audio/wav',data:'YQ==',hash:'saved-audio'};
const azure = {
  pronunciation:{score:4,raw:94},
  fluency:{score:3,raw:86},
  deliveryEvidence:{sufficient:true}
};
const savedPrompt = {type:'rts',title:'Return faulty headphones',text:'Ask for a refund or store credit.'};
const quickHesitation = {
  kind:'score-impact',event:'hesitation',quickRecovery:true,phrase:'a refund',start:2,end:2.9,
  observation:'There is a brief hesitation before “refund”.',impact:'The request briefly loses its flow.'
};
const quickRestart = {
  kind:'score-impact',event:'restart',quickRecovery:true,phrase:'or store credit',start:4,end:5,
  observation:'You repeat the first words of the second option.',impact:'The repetition interrupts the link between the two options.'
};
const connected = {
  score:5,reason:'Your two options were connected and easy to follow.',
  coaching:'Optional practice. Say both options together once more.',sustainedDisruption:false,
  evidence:[]
};
const slowHesitation = {
  kind:'score-impact',event:'hesitation',quickRecovery:false,phrase:'a refund',start:2,end:4.5,
  observation:'You stop partway through your request.',impact:'The listener has to wait to hear what you are asking for.'
};
const slowRestart = {
  kind:'score-impact',event:'restart',quickRecovery:false,phrase:'or store credit',start:7,end:9.5,
  observation:'You start the second option twice before finishing it.',impact:'It takes effort to tell which option you mean.'
};
const uneven = {
  score:3,reason:'The request breaks up twice, which makes your two options harder to follow.',
  coaching:'Take a breath first, then say “a refund or store credit” as one thought.',
  sustainedDisruption:false,evidence:[slowHesitation,slowRestart]
};
const taskPrompts = [
  {type:'ra',text:'Storms can interrupt local train services.'},
  {type:'rs',text:'The last train leaves at six.'},
  {type:'di',facts:['The bars compare travel by train and by bus.']},
  {type:'rl',text:'More frequent trains reduce crowding.'},
  {type:'sgd',narration:'Three students talk about the timetable.',turns:[['Asha','The early train is often full.']]},
  savedPrompt
];

function review(candidate, {question=savedPrompt, error, policyVersion} = {}) {
  return (clip, options) => assessRecording(clip,{
    question,policyVersion:policyVersion??options.policyVersion,apiKey:'synthetic-key',model:'test',
    convert:async()=>({wav:Buffer.from('fixture'),seconds:12}),
    measure:async()=>null,
    request:async(_url, request)=>{
      if (error) throw error;
      const payload=JSON.parse(request.body);
      assert.equal(payload.store,false);
      const context=JSON.parse(payload.messages[1].content[0].text);
      assert.equal(context.task,question.type);
      assert.doesNotMatch(request.body,/private transcript|azureBand/);
      assert.equal(payload.messages[1].content[1].input_audio.data,Buffer.from('fixture').toString('base64'));
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify(candidate)}}]})};
    }
  });
}

test('each of the six tasks can earn band 5 for connected speech without hesitation or restart',async t=>{
  for (const question of taskPrompts) await t.test(question.type,async()=>{
    const result=await apply(recording,azure,{question,transcript:'private transcript',review:review(connected,{question})});
    assert.equal(result.fluency.score,5);
    assert.equal(result.fluency.fluencyPolicy,VERSION);
    assert.equal(result.fluency.azureBand,3);
    assert.strictEqual(result.pronunciation,azure.pronunciation);
    assert.deepEqual(result.fluency.evidence,connected.evidence);
    assert.equal(result.fluency.reason,connected.reason);
    assert.equal(result.fluency.coaching,connected.coaching);
  });
});
test('a quick recovery does not erase one confirmed hesitation or restart',async()=>{
  for (const evidence of [quickHesitation,quickRestart]){
    const withEvent={...connected,score:4,evidence:[evidence]};
    const outcome=await apply(recording,azure,{question:savedPrompt,review:review(withEvent)});
    assert.equal(outcome.fluency.score,4);
    assert.deepEqual(outcome.fluency.evidence,[evidence]);
    const unsupported=await apply(recording,azure,{question:savedPrompt,review:review({...withEvent,score:5})});
    assert.equal(unsupported.fluency.score,null);
  }
});

test('distinct slow interruptions support a lower whole-response band and a specific practice step',async()=>{
  const result=await apply(recording,azure,{question:savedPrompt,review:review(uneven)});
  assert.equal(result.fluency.score,3);
  assert.deepEqual(result.fluency.evidence,uneven.evidence);
  assert.equal(result.fluency.reason,uneven.reason);
  assert.equal(result.fluency.coaching,uneven.coaching);
  assert.strictEqual(result.pronunciation,azure.pronunciation);
});

test('duplicate, out-of-clip and unpenalised events cannot be published as deductions',async()=>{
  const invalid=[
    {...uneven,evidence:[slowHesitation,{...slowHesitation,start:2.1}]},
    {...uneven,evidence:[slowHesitation,{...slowRestart,end:12.1}]},
    {...connected,score:4,evidence:[quickHesitation,quickRestart]},
    {...connected,score:4},
    {...uneven,coaching:' '}
  ];
  for (const candidate of invalid) {
    const result=await apply(recording,azure,{question:savedPrompt,review:review(candidate)});
    assert.equal(result.fluency.score,null);
    assert.equal(result.fluency.status,'unassessed');
    assert.equal(result.fluency.azureBand,3);
    assert.strictEqual(result.pronunciation,azure.pronunciation);
  }
});

test('an expired review leaves new Fluency pending and preserves the historical fallback',async()=>{
  const error=Object.assign(new Error('Synthetic reviewer deadline expired.'),{name:'TimeoutError'});
  const expired=review(null,{error});
  const result=await apply(recording,azure,{question:savedPrompt,review:expired});
  assert.equal(result.fluency.score,null);
  assert.equal(result.fluency.fluencyPolicy,VERSION);
  assert.equal(result.fluency.status,'unassessed');
  assert.equal(result.fluency.azureBand,3);
  assert.strictEqual(result.pronunciation,azure.pronunciation);
  assert.strictEqual(await apply(recording,azure,{
    question:savedPrompt,review:expired,policyVersion:SECOND_REVIEW_VERSION
  }),azure);
});
