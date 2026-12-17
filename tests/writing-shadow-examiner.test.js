'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createExaminer} = require('../writing-shadow-examiner');
const item = {index:3,type:'essay',form:2,source:'Should we expand public transit?',
  answer:'Expand rail because more commuters can leave cars at home.',target:'SECRET',evidence:{mark:'SECRET'}};
const first = {index:3,traits90:[83.4,90,75,68,82,87,90],quote:'Expand rail',reason:'States a position on transit.'};
const second = {index:3,evidenceContent90:84,contentQuote:'leave cars at home',contentReason:'Explains the effect on car use.'};
function fixture(...responses) {
  const calls = [];
  const examine = createExaminer({apiKey:'test',fetch:async(url,init)=>{
    calls.push(JSON.parse(init.body));
    const text=JSON.stringify({ratings:responses.shift()});
    return {ok:true,json:async()=>({status:'completed',usage:{input_tokens:20},
      output:[{type:'function_call',name:'review_writing',status:'completed',arguments:text}]})};
  }});
  return {calls,examine};
}
test('two separate, blind Luna calls with local evidence only on essay content',async()=>{
  const {calls,examine}=fixture([first],[second]);
  const result=await examine([item]);
  assert.deepEqual(result.ratings,[{...first,...second}]);
  assert.equal(result.model,'gpt-6-luna');
  assert.deepEqual(result.usage.map(u=>u.inputTokens),[20,20]);
  assert.equal(calls.length,2);
  for (const body of calls) {
    assert.equal(body.store,false);
    assert.equal(body.model,'gpt-6-luna');
    assert.equal(body.reasoning.effort,'high');
    assert.doesNotMatch(JSON.stringify(body),/SECRET|83\.4/);
  }
  assert.equal(JSON.parse(calls[0].input[0].content)[0].evidence,undefined);
  assert.deepEqual(JSON.parse(calls[1].input[0].content)[0].evidence,[{start:0,text:item.answer}]);
});
test('summaries and empty batches do not trigger an essay review',async()=>{
  const {calls,examine}=fixture([{...first,traits90:[81,90,82,83]}]);
  assert.deepEqual((await examine([])).ratings,[]);
  await examine([{...item,type:'swt',form:1}]);
  assert.equal(calls.length,1);
});
test('reject invalid inputs before any request',async()=>{
  const {calls,examine}=fixture();
  for(const batch of [[item,item],[{...item,form:0}],[{...item,type:'wfd'}],[{...item,answer:' '}]])
    await assert.rejects(examine(batch),{code:'WRITING_SHADOW_HOLD'});
  assert.equal(calls.length,0);
});
test('hold invalid anchors, trait arrays and mismatched or missing ratings',async()=>{
  for(const invalid of [{index:9},{quote:'E'},{quote:'invented'},{reason:''},{traits90:[10]},{traits90:[91,...first.traits90.slice(1)]}])
    await assert.rejects(fixture([{...first,...invalid}],[second]).examine([item]),{code:'WRITING_SHADOW_HOLD'});
  for(const rows of [[],[second,second],[{...second,contentQuote:'invented'}],[{...second,evidenceContent90:-1}]])
    await assert.rejects(fixture([first],rows).examine([item]),{code:'WRITING_SHADOW_HOLD'});
});
test('wire schema binds SST to five traits even in a mixed task batch', async()=>{
  const {calls,examine}=fixture([{...first,traits90:[81,90,82,83]},{...first,index:5,traits90:[80,90,81,82,83]}]);
  const result=await examine([{...item,type:'swt',form:1},{...item,index:5,type:'sst',form:1}]);
  const shapes=calls[0].tools[0].parameters.properties.ratings.items.anyOf;
  assert.deepEqual(shapes.map(x=>x.properties.traits90.maxItems),[4,5]);
  assert.equal(result.ratings[1].traits90[1],45);
});
