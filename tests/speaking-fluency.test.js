'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {VERSION,apply,assessRecording} = require('../speaking-fluency');

const recording = {mime:'audio/wav',data:'YQ==',hash:'one'};
const question = {type:'rl',title:'Survey',text:'More answers do not guarantee a representative sample.'};
const azure = {pronunciation:{score:5,raw:97},fluency:{score:3,raw:86,acousticFluency:86,prosody:71},
  deliveryEvidence:{sufficient:true},deliveryVersion:'azure-test'};
const conditional = {score:4,reason:'The two ideas run together at the main transition.',coaching:'Separate the two ideas.',
  model:'test',durationSeconds:15,evidence:[{kind:'score-impact',phrase:'the survey and then',start:6,end:8,
    impact:'It takes extra effort to hear where the example begins.'}]};

test('only the published fluency trait changes and the Azure signal remains available', async () => {
  const out = await apply(recording,azure,{question,review:async()=>conditional});
  assert.strictEqual(out.pronunciation,azure.pronunciation);
  assert.deepEqual({...out,fluency:azure.fluency},azure);
  assert.equal(out.fluency.score,4);
  assert.equal(out.fluency.azureBand,3);
  assert.equal(out.fluency.acousticFluency,86);
  assert.equal(out.fluency.fluencyPolicy,VERSION);
  assert.deepEqual(out.fluency.evidence,conditional.evidence);
});

test('a failed or unsupported deduction keeps the original Azure band', async () => {
  for (const review of [async()=>null, async()=>{throw Error('unavailable');},
    async()=>({...conditional,evidence:[]}), async()=>({...conditional,evidence:[{...conditional.evidence[0],end:16}]})]) {
    assert.strictEqual(await apply(recording,azure,{question,review}),azure);
  }
  const insufficient={...azure,deliveryEvidence:{sufficient:false}};
  assert.strictEqual(await apply(recording,insufficient,{question,review:async()=>assert.fail()}),insufficient);
});

test('a recording-bound contextual score survives a retry and a different recording is reviewed', async () => {
  const original=await apply(recording,azure,{question,review:async()=>conditional});
  const previous={...original,recordingHash:recording.hash};
  const next=await apply(recording,azure,{question,previous,review:async()=>assert.fail()});
  assert.equal(next.fluency.score,4);
  const other=await apply({...recording,hash:'other'},azure,{question,previous,review:async()=>null});
  assert.strictEqual(other,azure);
});

test('the request uses the original audio and prompt, with no transcript or other trait scores', async () => {
  const result=await assessRecording(recording,{question,apiKey:'fake',model:'test',transcript:'private transcript',
    convert:async()=>({wav:Buffer.from('audio'),seconds:15}),
    request:async(url,options)=>{
      assert.match(url,/chat\/completions$/);
      const input=JSON.parse(options.body);
      assert.equal(input.store,false);
      assert.equal(input.messages[1].content[1].type,'input_audio');
      assert.match(input.messages[1].content[0].text,/representative sample/);
      assert.doesNotMatch(options.body,/private transcript/);
      return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{
        name:'record_contextual_fluency',arguments:JSON.stringify(conditional)
      }}]}}]})};
    }});
  assert.deepEqual(result,conditional);
});
