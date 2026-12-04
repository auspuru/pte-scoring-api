'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const provider=require('../mock-content-provider');
const {createMockContentAssessment}=require('../mock-content-assessment');
const speaking=require('../speaking-judge-format');
const completed=(name,data)=>({status:'completed',output:[{type:'reasoning',summary:[]},
  {type:'function_call',name,status:'completed',arguments:JSON.stringify(data)}]});
const message=data=>({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text:JSON.stringify(data)}]}]});
const q={type:'rts',text:'Your purchased book has missing pages. What would you say?',facts:[]};
const text='Some pages are missing. Could I have a refund please?';

test('Mock content contracts use Sol 6.1 Responses without unsupported sampling, while preserving rubrics and system instructions',()=>{
  const paper=require('../full-mock/paper').loadPaper();
  const originals=['di','rl','sgd','rts'].map(type=>{
    const question=paper.questions.find(item=>item.question.type===type).question;
    return speaking.request('Assess the response.','old-model',{question,transcript:text,
      ...(type==='di'?{contentPolicy:require('../describe-image-academy').VERSION}:{})});
  });
  originals.push(require('../swt-judge-format').request('Assess this summary.','old-model'));
  originals.push(require('../writing-mock-overall').request({questions:[{type:'swt',text:'Source'}],answers:['A response.']},'old-model'));
  for(const original of originals){
    const before=structuredClone(original),request=provider.request(original);
    assert.equal(request.model,'gpt-6.1-sol');assert.equal(request.store,false);
    assert.deepEqual(request.reasoning,{effort:'medium'});assert.equal(request.temperature,undefined);
    assert.equal(request.max_tokens,undefined);assert.equal(request.parallel_tool_calls,false);
    assert.equal(request.tools[0].strict,true);assert.equal(request.tool_choice.name,original.tools[0].name);
    assert.deepEqual(request.input,original.messages);assert.equal(request.instructions,original.system);
    function check(schema){
      if(!schema||typeof schema!=='object')return;
      if(schema.type==='object'){assert.equal(schema.additionalProperties,false);assert.deepEqual(new Set(schema.required),new Set(Object.keys(schema.properties)));}
      assert.equal(schema.uniqueItems,undefined);if(schema.$ref)assert.equal(Object.keys(schema).length,1);
      Object.values(schema).forEach(value=>Array.isArray(value)?value.forEach(check):check(value));
    }
    check(request.tools[0].parameters);assert.deepEqual(original,before);
  }
});

test('A GPT situation assessment still restores exact evidence and passes the existing communication validator',async()=>{
  let calls=0;const logs=[];
  const service=createMockContentAssessment({apiKey:'test-secret',onAssessment:value=>logs.push(value),fetch:async(url,options)=>{
    calls++;assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(options.headers.Authorization,'Bearer test-secret');
    const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6.1-sol');assert(!options.body.includes('test-secret'));
    return {ok:true,json:async()=>completed(body.tool_choice.name,{total:6,overview:'The problem and requested action are clear.',strengths:['A clear request.'],improvements:[],
      communicationAssessment:{level:'developed',form:'substantive',goalEvidence_span:[5,10],contextEvidence_span:[1,4],developmentEvidence_span:[5,10],ownWordingEvidence_span:[5,10],deductionEvidence_span:[],reason:'The request is understandable and relevant.'}})};
  }});
  const result=await require('../speaking-scoring').grade(q,text,service.speaking);
  assert.equal(result.total,6);assert.equal(result.contentStatus,'assessed');assert.equal(calls,1);
  assert.equal(result.communicationAssessment.ownWordingEvidence,'Could I have a refund please?');assert.equal(result.pronunciation,null);assert.equal(result.fluency,null);
  assert.equal(logs[0].model,'gpt-6.1-sol');assert.equal(logs[0].task,'rts');assert(!JSON.stringify(logs).includes(text));
});

test('SST JSON is complete and uses the selected model independently of legacy provider settings',async()=>{
  const service=createMockContentAssessment({apiKey:'test',env:{ESSAY_SCORING_PROVIDER:'anthropic',ESSAY_OPENAI_MODEL:'old-model'},fetch:async(url,options)=>{
    const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6.1-sol');assert.deepEqual(body.text.format,{type:'json_object'});
    return {ok:true,json:async()=>message({content:4,explanation:'The main ideas are connected.'})};
  }});
  assert.deepEqual(await service.writing('Assess the SST and return JSON.'),{content:4,explanation:'The main ideas are connected.'});
});

test('Partial, refused, wrong-tool, duplicate and malformed outputs cannot become content grades',()=>{
  const original=speaking.request('Assess.','old',{question:q,transcript:text});
  const valid=completed(speaking.NAME,{});
  const rejected=[{status:'incomplete',output:[]},{status:'failed',output:[]},completed('wrong',{}),completed(speaking.NAME,[]),
    {...valid,output:[...valid.output,...valid.output]},
    {status:'completed',output:[{type:'function_call',name:speaking.NAME,status:'completed',arguments:'bad JSON'}]},
    {status:'completed',output:[{type:'message',status:'completed',content:[{type:'refusal',refusal:'Unable'}]}]}];
  for(const value of rejected)assert.throws(()=>provider.response(value,original),/could not finish/);
  assert.throws(()=>provider.response(completed('unexpected',{}),{messages:[]}),/could not finish/);
  assert.throws(()=>provider.response(message([]),{messages:[]}),/could not finish/);
});

test('Content transport failures stay secret-safe and never invoke another provider; cancellation reaches the request',async()=>{
  for(const status of [400,401,403,404,429,500]){
    let calls=0,cancelled=0;
    const transport=provider.createProvider({apiKey:'test-secret',fetch:async()=>{calls++;return {ok:false,status,body:{cancel:async()=>cancelled++},json:()=>{throw Error('Must not read provider error body');}};}});
    await assert.rejects(transport.call({messages:[{role:'user',content:'Private sample'}]}),error=>{
      assert.equal(error.code,'MOCK_CONTENT_HTTP');assert.equal(error.status,status);assert(!error.message.includes('test-secret'));return true;
    });assert.equal(calls,1);assert.equal(cancelled,1);
  }
  const controller=new AbortController();controller.abort(Error('Cancelled'));
  const transport=provider.createProvider({apiKey:'test',fetch:async(url,options)=>{assert(options.signal.aborted);throw options.signal.reason;}});
  await assert.rejects(transport.call({messages:[]},{signal:controller.signal}),/Cancelled/);
  await assert.rejects(provider.createProvider({apiKey:''}).call({messages:[]}),{code:'MOCK_CONTENT_UNAVAILABLE'});
  const disconnected=provider.createProvider({apiKey:'test',fetch:async()=>{throw new TypeError('Network disconnected');}});
  await assert.rejects(disconnected.call({messages:[]}),{code:'MOCK_CONTENT_CONNECTION',uncertain:true});
});

test('OpenAI content 429 keeps bounded retry advice and a fixed error subtype',async()=>{
  const {failure}=require('../mock-recovery-policy');
  for(const [code,expected] of [['rate_limit_exceeded','rate_limit_exceeded'],['private-student-input',undefined]]){
    const transport=provider.createProvider({apiKey:'fixture',fetch:async()=>new Response(JSON.stringify({error:{code,message:'private-student-input'}}),
      {status:429,headers:{'retry-after':'99999999'}})});
    await assert.rejects(transport.call({messages:[]}),error=>{
      assert.equal(error.status,429);
      assert.equal(error.retryable,true);
      assert.equal(error.providerCode,expected);
      assert.equal(error.retryAfterMs,86400000);
      assert(!JSON.stringify(error).includes('private-student-input'));
      assert.deepEqual(failure(error),{code:429,uncertain:false,blocked:false,retryAfterMs:86400000,...(expected?{providerCode:expected}:{})});
      return true;
    });
  }
});

test('Plain text generation accepts a completed text response and rejects empty or refused output', async()=>{
  const original={max_tokens:250,messages:[{role:'user',content:'Give concise vocabulary feedback.'}]};
  for(const plainText of [true,false]){
    const body=provider.request(original,{plainText});
    assert.equal(body.text?.format.type,plainText?undefined:'json_object');
    assert.deepEqual(body.input,original.messages);
  }
  const output=text=>({status:'completed',output:[{type:'message',status:'completed',content:[{type:'output_text',text}]}]});
  assert.equal(provider.response(output('The word suits this sentence.'),original,{plainText:true}).content[0].text,'The word suits this sentence.');
  assert.throws(()=>provider.response(output(' '),original,{plainText:true}),{code:'MOCK_CONTENT_OUTPUT'});
  assert.throws(()=>provider.response({status:'completed',output:[{type:'message',status:'completed',content:[{type:'refusal'}]}]},original,{plainText:true}),{code:'MOCK_CONTENT_REFUSAL'});
});

test('Explicit Luna transport enforces high effort, logs actual token counts and leaves the historical Sol default unchanged',async()=>{
 const logs=[];
 const transport=provider.createProvider({apiKey:'test',model:provider.LUNA_MODEL,onAssessment:value=>logs.push(value),fetch:async(url,options)=>{
   const body=JSON.parse(options.body);
   assert.equal(body.model,'gpt-6-luna');
   assert.equal(body.reasoning.effort,'high');
   assert.equal(body.store,false);
   return {ok:true,json:async()=>({...message({content:4}),usage:{input_tokens:5000,input_tokens_details:{cached_tokens:2000},output_tokens:3000,output_tokens_details:{reasoning_tokens:2000}}})};
 }});
 assert.deepEqual(transport.configuration,{provider:'openai',model:'gpt-6-luna'});
 const result=await transport.call({messages:[{role:'user',content:'Assess.'}]},{task:'sst'});
 assert.equal(result.model,'gpt-6-luna');
 assert.deepEqual(Object.fromEntries(Object.entries(logs[0]).filter(([key])=>key.endsWith('Tokens'))),{inputTokens:5000,cachedInputTokens:2000,outputTokens:3000,reasoningTokens:2000});
 assert.equal(provider.configuration().model,'gpt-6.1-sol');
 assert.equal(provider.request({messages:[]},{model:provider.LUNA_MODEL}).reasoning.effort,'high');
 assert.equal(provider.request({messages:[]}).reasoning.effort,'medium');
 for(const effort of ['low','medium','xhigh','max'])assert.throws(()=>provider.createProvider({model:provider.LUNA_MODEL,reasoningEffort:effort}),{code:'MOCK_CONTENT_CONFIG'});
 assert.throws(()=>provider.createProvider({model:'unknown'}),{code:'MOCK_CONTENT_CONFIG'});
});

test('Luna content service uses its own model for SST rather than the essay model',async()=>{
 const service=createMockContentAssessment({model:provider.LUNA_MODEL,apiKey:'test',fetch:async(url,options)=>{
   const body=JSON.parse(options.body);assert.equal(body.model,'gpt-6-luna');assert.equal(body.reasoning.effort,'high');
   return {ok:true,json:async()=>message({content:4,explanation:'Connected ideas.'})};
 }});
 assert.equal(service.configuration.model,'gpt-6-luna');
 assert.deepEqual(await service.writing('Assess SST.'),{content:4,explanation:'Connected ideas.'});
});

test('The selected mock essay grader sends Luna high despite older environment defaults',async()=>{
 const {question,essay}=require('./essay-fixtures');
 const requests=[];
 const service=createMockContentAssessment({
   model:provider.LUNA_MODEL,essayModel:provider.LUNA_MODEL,apiKey:'test',
   env:{ESSAY_SCORING_PROVIDER:'anthropic',ESSAY_OPENAI_MODEL:provider.MODEL,ESSAY_OPENAI_REASONING_EFFORT:'medium'},
   fetch:async(url,options)=>{
     assert.equal(url,'https://api.openai.com/v1/responses');
     const body=JSON.parse(options.body);
     requests.push([body.model,body.reasoning.effort,body.store]);
     return new Response('{}',{status:401});
   }
 });
 await assert.rejects(service.essay.grade(question,essay,'9',{feedbackV3:true,includeSample:false}),{code:'ESSAY_PROVIDER_HTTP'});
 assert(requests.length>0);
 for(const request of requests)assert.deepEqual(request,[provider.LUNA_MODEL,'high',false]);
});

test('Writing Mock SWT gets extra output capacity only after a confirmed token limit', async () => {
  for (const reason of ['max_output_tokens', 'content_filter']) {
    const budgets = [];
    const service = createMockContentAssessment({
      apiKey: 'fixture',
      recoverSwtOutputLimit: true,
      fetch: async (_url, { body }) => {
        budgets.push(JSON.parse(body).max_output_tokens);
        if (budgets.length === 1 || reason === 'content_filter') {
          return new Response(JSON.stringify({ status: 'incomplete', incomplete_details: { reason }, output: [] }));
        }
        return new Response('{}', { status: 401 });
      }
    });
    const assessment = service.swt({ text: 'A passage about combining finance and advice.' },
      'Small loans work better with advice.', { durableSwt: true });
    if (reason === 'max_output_tokens') {
      await assert.rejects(assessment, { status: 401 });
      assert.deepEqual(budgets, [6000, 12000]);
    } else {
      assert.equal(await assessment, null);
      assert.deepEqual(budgets, [6000, 6000]);
    }
  }
});
