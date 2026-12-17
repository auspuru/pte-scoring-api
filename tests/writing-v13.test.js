'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {sectionScore,limited}=require('../writing-v13');
const {createExaminer}=require('../writing-shadow-examiner');
const {evaluate}=require('../writing-v12');
test('V1.3 retains precision and is monotone in both inputs',()=>{
  assert.equal(sectionScore(67,.8).display,67);
  assert.equal(sectionScore(70.49,.73).display,67);
  assert.equal(sectionScore(90,0).display,74);
  assert.throws(()=>sectionScore(67,null));
  for(let b=10;b<=90;b++) for(let w=0;w<=100;w++){
    const {raw}=sectionScore(b,w/100);
    assert.ok(raw>=10 && raw<=b);
    if(w)assert.ok(raw>=sectionScore(b,(w-1)/100).raw);
    if(b>10)assert.ok(raw>=sectionScore(b-1,w/100).raw);
  }
});
test('Expired requests consume no provider calls',async()=>{
  await assert.rejects(limited(()=>assert.fail(),0),/Expired/);
});
function attempt(){
  const line='More frequent trains help people reach work on time daily.';
  const answers=[line,line.repeat(22).replaceAll('.', '. '),line.repeat(5).replaceAll('.', '. '),'regular feedback'];
  return {id:'fixture',kind:'mock',module:'writing',status:'submitted',startedAt:100,answers,
    questions:['swt','essay','sst','wfd'].map(type=>({type,text:type==='wfd'?'regular feedback helps':'Original source.'})),
    results:[9,26,12,3].map(maximum=>({maximum,total:maximum-1}))};
}
test('Two verified passes run concurrently only on V1.3',async t=>{
  for(const v13 of [false,true]){
    let active=0,peak=0,calls=0;
    const fetch=async(url,init)=>{
      calls++;peak=Math.max(peak,++active);
      const body=JSON.parse(init.body);
      if(v13)assert.match(body.instructions,/Omitted optional details/);
      const ratings=JSON.parse(body.input[0].content).map(({index,evidence})=>evidence?
        {index,evidenceContent90:80,contentQuote:'reach work',contentReason:'Explains a benefit.'}:
        {index,traits90:Array([4,7,5][index]).fill(80),quote:'frequent trains',reason:'Identifies a service.'});
      await new Promise(r=>setTimeout(r,50));active--;
      return {ok:true,json:async()=>({status:'completed',output:[{type:'function_call',name:'review_writing',status:'completed',arguments:JSON.stringify({ratings})}]})};
    };
    const start=Date.now(),writingVersion=v13?'1.3':'1.2';
    const result=await evaluate({...attempt(),writingVersion,writingV12Enabled:true},createExaminer({apiKey:'test',fetch,v13}));
    t.diagnostic(writingVersion+' simulated elapsed ms '+(Date.now()-start));
    assert.equal(result?.version,writingVersion);
    assert.equal(calls,4);assert.equal(peak,v13?4:1);
  }
});
