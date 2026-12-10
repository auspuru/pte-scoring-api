'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const policy = require('../speaking-pearson-content');

const wav = Buffer.from('synthetic recording bytes');
const recording = {mime:'audio/wav',data:wav.toString('base64'),hash:createHash('sha256').update(wav).digest('hex')};
const convert = async () => ({wav,seconds:10});
const q = {type:'di',title:'University transport',facts:['Bus rides rose from 20 to 60.']};
const candidate = (total, p=4, quote='Bus rides jumped') => ({
  total,transcript:'Bus rides jumped from twenty to sixty.',quote,
  overview:'You gave the main change with both figures.',improvement:'Say which period the two figures describe.',
  pronunciation:{score:p,reason:'Your words were clear, with one weak word ending.',coaching:'Say rides slowly and let the last sound be heard.',
    evidence:[{kind:'score-impact',phrase:'rides',start:1.2,end:1.8,observation:'The last sound was weak.',impact:'The plural ending was harder to hear.'}]}
});

test('archived reviewers stay unavailable without an explicit offline fixture', async () => {
  const fluency = require('../speaking-fluency');
  const noCall = () => assert.fail('Archived scoring must not convert or send the recording.');
  const retiredOptions = {apiKey:'unused-fixture-key',request:noCall,convert:noCall,question:q};
  assert.equal(await policy.grade(q,recording,retiredOptions),null);
  assert.equal(await fluency.assessRecording(recording,retiredOptions),null);
  assert.equal(await fluency.reviewNaturalPauses(wav,10,q,{...retiredOptions,strictReviewErrors:true}),null);
});

test('an archived single-review fixture still requires recording-matched content evidence', async () => {
  let calls=0;
  const result=await policy.grade(q,recording,{convert,singleReview:true,fixtureReply:async(init)=>{
    calls++;
    const body=JSON.parse(init.body);
    assert.deepEqual(body.tools[0].function.parameters.required,['content']);
    const {pronunciation,...content}=candidate(4);
    return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{
      name:body.tools[0].function.name,arguments:JSON.stringify({content})
    }}]}}]})};
  }});
  assert.equal(calls,1);
  assert.equal(result.total,4);
  assert.equal(result.pronunciation,undefined);
  assert.equal(policy.confirmed(result,recording,{singleReview:true}),true);
  assert.equal(policy.confirmed(result,recording),false);
  assert.equal(policy.confirmed(result,{hash:'other'},{singleReview:true}),false);
});

test('two independent audio reviews confirm task Content and separate pronunciation', async () => {
  const passes = [];
  const result = await policy.grade(q,recording,{convert,review:async input=>{
    assert.equal(input.wav,wav);
    assert.equal(input.question,q);
    assert.equal('previousReview' in input,false);
    passes.push(input.pass);
    return candidate(4);
  }});
  assert.deepEqual(passes,[1,2]);
  assert.equal(result.total,4);
  assert.equal(result.pronunciation.score,4);
  assert.equal(result.pronunciation.evidence[0].phrase,'rides');
  assert.equal(policy.confirmed(result,recording),true);
});

test('a third independent audio review resolves disagreement only when it corroborates a mark', async () => {
  const scores = [5,3,3];
  const result = await policy.grade(q,recording,{convert,review:async({pass})=>candidate(scores[pass-1])});
  assert.equal(result.total,3);
  assert.deepEqual(result.contentReview.marks,scores);
  const absent = await policy.grade(q,recording,{convert,review:async({pass})=>candidate([5,3,2][pass-1])});
  assert.equal(absent,null);
});

test('invented quotes, invalid hashes and unavailable audio cannot turn into confirmed Content',async()=>{
  assert.equal(await policy.grade(q,recording,{convert,review:async()=>candidate(6,4,'wind power')}),null);
  assert.equal(await policy.grade(q,{...recording,hash:'other'},{convert,review:async()=>assert.fail('invalid audio reached the reviewer')}),null);
  assert.equal(await policy.grade(q,recording,{convert,review:async()=>({...candidate(null),transcript:'',quote:''})}),null);
});

test('Read Aloud scores the wording heard, including replacements and additions',async()=>{
  const ra={type:'ra',text:'The library opens at nine.'};
  const result=await policy.grade(ra,recording,{convert,review:async()=>({...candidate(0),transcript:'The library closes at nine today.',quote:''})});
  assert.deepEqual([result.total,result.maximum],[3,5]);
  assert.match(result.overview,/closes.*opens/);
});

test('two supported off-topic reviews can confirm Content zero without guessing from the prompt',async()=>{
  const result=await policy.grade(q,recording,{convert,review:async()=>({...candidate(0),transcript:'I enjoy history.',quote:'I enjoy history.'})});
  assert.equal(result.total,0);
  assert.equal(policy.confirmed(result,recording),true);
});


test('Speaking Mock 10 scores the six reported Repeat Sentences from independently transcribed words',async()=>{
  const {reviewPearsonContent} = require('../speaking-mock-jobs');
  const {papers} = require('../content/speaking-mocks');
  const questions = papers.find(paper=>paper.id==='speaking-mock-10').questions;
  for (const index of [9,11,14,15,17,19]) {
    const question = questions[index];
    assert.equal(question.type,'rs');
    const transcript = question.text.split(/\s+/).slice(0,-1).join(' ');
    const review = async()=>({...candidate(3),transcript,quote:''});
    const grade = (q,audio,options)=>policy.grade(q,audio,{...options,convert,review});
    assert.equal(await grade(question,recording),null);
    const result = await reviewPearsonContent(question,recording,grade);
    assert.deepEqual([result.total,result.maximum],[2,3]);
    assert.deepEqual(result.contentReview.marks,[2,2]);
    assert.equal(result.transcript,transcript);
    assert.equal(policy.confirmed(result,recording),true);
  }
});

test('Speaking Mock Repeat Sentence retains the unusable audio and agreement gates',async()=>{
  const {reviewPearsonContent} = require('../speaking-mock-jobs');
  const question = {type:'rs',text:'The library always opens early on weekdays.'};
  const heard = (total,transcript)=>({...candidate(total),transcript,quote:''});
  const grade = review=>(q,audio,options)=>policy.grade(q,audio,{...options,convert,review});
  const exact = await reviewPearsonContent(question,recording,grade(async()=>heard(0,question.text)));
  assert.equal(exact.total,3);
  const unusable = await reviewPearsonContent(question,recording,grade(async()=>heard(null,'')));
  assert.equal(unusable,null);
  const empty = await reviewPearsonContent(question,recording,grade(async()=>heard(0,'')));
  assert.equal(empty,null);
  const disagreement = await reviewPearsonContent(question,recording,grade(async({pass})=>
    heard(0,[question.text,'The library always opens','I enjoy history.'][pass-1])));
  assert.equal(disagreement,null);
  const missingReference = await reviewPearsonContent({type:'rs'},recording,grade(async()=>heard(0,question.text)));
  assert.equal(missingReference,null);
});

test('v2 Repeat Sentence transcribes without the title or reference and respects the saved version', async () => {
  const question = {type:'rs',title:'Library opening hours',text:'The library closes at six every Friday.'};
  const transcript = 'The library closes every Friday.';
  const results = [];
  for (const version of [policy.SINGLE_REVIEW_VERSION,policy.SINGLE_REVIEW_V2,policy.SINGLE_REVIEW_V3]) {
    const result = await policy.grade(question,recording,{convert,singleReview:version,fixtureReply:async(init)=>{
      const payload = JSON.parse(init.body);
      const source = JSON.parse(payload.messages[1].content[0].text);
      assert.deepEqual(source,version!==policy.SINGLE_REVIEW_VERSION
        ? {task:'rs',durationSeconds:10}
        : {task:'rs',title:question.title,prompt:question.text,durationSeconds:10});
      if (version!==policy.SINGLE_REVIEW_VERSION) {
        assert.equal(JSON.stringify(payload.messages).includes(question.text),false);
        assert.equal(JSON.stringify(payload.messages).includes(question.title),false);
      }
      const content = {total:0,transcript,overview:'You reproduced part of the sentence.',improvement:'Practise the full sentence.',quote:''};
      return {ok:true,json:async()=>({choices:[{message:{content:JSON.stringify({content})}}]})};
    }});
    assert.equal(result.version,version);
    assert.equal(result.total,2);
    assert.equal(policy.confirmed(result,recording,{singleReview:version}),true);
    results.push(result);
  }
  assert.equal(policy.confirmed(results[0],recording,{singleReview:policy.SINGLE_REVIEW_V2}),false);
  assert.equal(policy.confirmed(results[1],recording,{singleReview:policy.SINGLE_REVIEW_VERSION}),false);
});

function modelResponse(content) {
  return {ok:true,json:async()=>({choices:[{message:{tool_calls:[{function:{
    name:'record_pearson_speaking_review',arguments:JSON.stringify({content})
  }}]}}]})};
}

test('v3 applies the connected-meaning calibration in one audio review for both summary tasks',async()=>{
  const semantic=require('../spoken-summary-policy');
  for (const type of ['rl','sgd']) {
    const question={type,text:'The first speaker recommends evening buses for shift workers. The second supports the plan if it costs under four dollars.',
      facts:['Evening buses will serve shift workers.','The plan needs to cost under four dollars.']};
    const transcript='The first speaker wanted evening buses for shift workers, and the second agreed if it cost around five dollars.';
    const content={total:5,transcript,overview:'You connected the positions and their main reason.',strengths:['You made the condition clear.'],improvements:[],
      coverage:[{point:0,status:'covered',evidence:'evening buses for shift workers',feedback:'You stated who would benefit.',errorImpact:'none'},
        {point:1,status:'inaccurate',evidence:'around five dollars',feedback:'The secondary figure was a little high.',errorImpact:'minor'}],
      summaryAssessment:{responseForm:'connected',mainMessageAccurate:true,relationshipsClear:true,sufficientSubstance:true,
        mostlyAccurate:true,materialMeaningChange:false,speakerAttributionClear:true,evidence:transcript,reason:'The main proposals and relationship are clear.'}};
    let calls=0;
    const result=await policy.grade(question,recording,{convert,singleReview:policy.SINGLE_REVIEW_V3,fixtureReply:async(init)=>{
      calls++;
      const body=JSON.parse(init.body);
      assert.match(body.messages[0].content,/CONNECTED-MEANING CONTENT POLICY/);
      assert.ok(body.tools[0].function.parameters.properties.content.properties.summaryAssessment);
      assert.match(JSON.parse(body.messages[1].content[0].text).prompt,/recommends evening buses/);
      return modelResponse(content);
    }});
    assert.equal(calls,1);
    assert.equal(result.total,6);
    assert.equal(result.contentPolicyVersion,semantic.VERSION);
    assert.equal(result.coverage[1].errorImpact,'minor');
    assert.equal(result.modelSuggestedTotal,5);
    assert.deepEqual(result.contentReview.marks,[6]);
    assert.equal(policy.confirmed(result,recording,{singleReview:policy.SINGLE_REVIEW_V3}),true);
  }
});

test('v3 repairs unsupported RTS evidence once and applies the saved developed-policy band',async()=>{
  const situation=require('../situation-content-policy-developed');
  const question={type:'rts',text:'Your advisor offers Tuesday or Thursday. Tell them which day works.',
    facts:['A teaching sample proposes Thursday.'],rtsContentPolicyVersion:situation.VERSION};
  const content={total:4,transcript:'Thursday, please.',overview:'You gave your preferred day.',strengths:['The choice was clear.'],
    improvements:['Ask the advisor to book the Thursday slot.'],communicationAssessment:{level:'partial',form:'minimal',goalEvidence:'Thursday',
      contextEvidence:'',developmentEvidence:'',ownWordingEvidence:'',deductionEvidence:'Thursday, please.',reason:'The choice was clear, with room to confirm the arrangement.'}};
  let calls=0;
  const result=await policy.grade(question,recording,{convert,singleReview:policy.SINGLE_REVIEW_V3,fixtureReply:async(init)=>{
    const body=JSON.parse(init.body);
    const prompt=body.messages[0].content;
    assert.match(prompt,/IPT RESPOND TO A SITUATION CONTENT POLICY/);
    assert.doesNotMatch(prompt,/persuasive/);
    assert.equal(JSON.parse(body.messages[1].content[0].text).facts,undefined);
    assert.equal(body.tools[0].function.parameters.properties.content.properties.coverage,undefined);
    if (++calls===1) return modelResponse({...content,communicationAssessment:{...content.communicationAssessment,deductionEvidence:'Invented phrase'}});
    assert.match(prompt,/preceding response failed validation/);
    return modelResponse(content);
  }});
  assert.equal(calls,2);
  assert.equal(result.total,4);
  assert.equal(result.contentPolicyVersion,situation.VERSION);
  assert.equal(result.communicationAssessment.deductionEvidence,'Thursday, please.');
  assert.equal(result.validationRepair,true);
  assert.deepEqual(result.contentReview.marks,[4]);
});

test('v3 uses one repair at most and exits immediately for unusable audio or provider errors',async()=>{
  const question={type:'rl',text:'The lecture is about evening buses.',facts:['Evening buses serve shift workers.']};
  for (const [raw,expectedCalls] of [[{total:5,transcript:'Buses for shift workers.'},2],[{total:null,transcript:''},1]]) {
    let calls=0;
    const result=await policy.grade(question,recording,{convert,singleReview:policy.SINGLE_REVIEW_V3,review:async()=>{calls++;return raw;}});
    assert.equal(result,null);
    assert.equal(calls,expectedCalls);
  }
  let calls=0;
  await assert.rejects(policy.grade(question,recording,{convert,singleReview:policy.SINGLE_REVIEW_V3,review:async()=>{
    calls++;
    throw new Error('temporary failure');
  }}),/temporary failure/);
  assert.equal(calls,1);
});

test('RTS practice sends all seven bands to OpenAI for different situations only when opted in',async()=>{
  const questions=[
    {type:'rts',text:'Ask your family to turn down the music so you can sleep.'},
    {type:'rts',text:'Tell an adviser which appointment you want, Tuesday or Thursday.'}
  ];
  for(const question of questions)for(const practiceRts of [true,false]){
    await policy.grade(question,recording,{convert,singleReview:true,practiceRts,
      fixtureReply:async(init)=>{
        const body=JSON.parse(init.body);
        const prompt=body.messages[0].content;
        assert.equal(prompt.includes('Apply the zero gate first.'),practiceRts);
        if(practiceRts){
          for(let band=0;band<=6;band++)assert.match(prompt,new RegExp('^   '+band+'\\. ','m'));
          assert.match(prompt,/Disconnected topic words/);
          assert.match(prompt,/technically unassessable, return null/);
          assert.match(prompt,/A ceiling never raises a lower band/);
        }
        assert.match(body.messages[1].content[0].text,new RegExp(question.text.slice(0,20)));
        return {ok:true,json:async()=>({choices:[{message:{content:'{"content":{"total":null}}'}}]})};
      }});
  }
});

test('new Repeat Sentence practice grants full credit at 80% without changing the legacy mark', async () => {
  const ten = 'The local library opens early for students during exam week';
  const twelve = ten + ' this year';
  const score = (text, transcript, repeatContentPolicy) => policy.grade({type:'rs',text},recording,{
    convert,singleReview:true,repeatContentPolicy,
    review:async()=>({...candidate(0),transcript,quote:''})
  });
  const current = policy.PRACTICE_REPEAT_80;
  const eight = 'The local library opens early for students during';
  const boundary = await score(ten,'um '+eight,current);
  assert.equal(boundary.total,3);
  assert.deepEqual(boundary.contentReview.marks,[3]);
  assert.match(boundary.overview,/8 of 10 reference words in order \(80%\)/);
  assert.equal((await score(ten,eight)).total,2);
  const transposed = await score('one two three four five','one three two four five',current);
  assert.equal(transposed.total,3);
  assert.match(transposed.overview,/4 of 5 reference words in order \(80%\)/);
  assert.equal((await score('one two three four five','one three two four five')).total,2);
  const interruption = await score('one two three four five','one two three some extra words four five',current);
  assert.equal(interruption.total,3);
  assert.match(interruption.overview,/5 of 5 reference words in order \(100%\)/);
  assert.equal((await score(ten,'The local library opens early for students',current)).total,2);
  assert.equal((await score(twelve,'The local library opens early for students during exam',current)).total,2);
  assert.equal((await score(twelve,ten,current)).total,3);
  assert.equal((await score(ten,'students early library opens the for during local',current)).total < 3,true);
});
