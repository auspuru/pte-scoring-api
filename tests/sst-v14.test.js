'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {assess,grade} = require('../sst-v14');
const report = require('../public/writing-lab-report');
const scores = {content:4,form:2,grammar:2,vocabulary:2,spelling:2};
const full = {scores,maximum:12,total:12};
const clear = {meaning:99,links:97,clarity:98};
const q = {type:'sst',text:'Large telescopes collect more light and reduce diffraction blur. Digital detectors improve sensitivity.'};

test('SST quality distinguishes relationships at identical raw marks and protects clear meaning from small slips',()=>{
  const strong = assess(full,clear);
  const slips = assess({...full,total:10,scores:{...scores,grammar:1,spelling:1}},clear);
  const weak = assess({...full,total:10,scores:{...scores,content:2}},{...clear,meaning:53,links:30});
  assert.ok(strong.itemScore90 > slips.itemScore90 && strong.itemScore90-slips.itemScore90 < 5);
  assert.ok(slips.itemScore90 > weak.itemScore90 + 20);
  assert.ok(assess(full,{...clear,links:77}).itemScore90 < strong.itemScore90);
  assert.ok(assess({...full,total:9,scores:{...scores,content:1}},clear).itemScore90 < 45);
  assert.equal(assess({gated:true}).itemScore90,10);
  assert.equal(report.summarize([q],[slips],{kind:'sst'}).score90,slips.itemScore90);
  assert.equal(report.summarize([q],[slips],{kind:'mock',module:'listening'}).score90,77);
  assert.equal(report.summarize([q],[{total:10,maximum:12}],{kind:'sst'}).score90,77);
});

test('SST practice retries missing quality and keeps malformed ratings pending',async()=>{
  const answer = Array(10).fill('Large telescopes collect more light.').join(' ');
  let calls=0;
  const result=await grade(q,answer,async prompt=>{
    calls++;
    assert.match(prompt,/SST practice V1.4/);
    return {scores,formInvalid:false,feedback:Object.fromEntries(Object.keys(scores).map(k=>[k,'Reviewed'])),
      improvements:[],errors:[],strengths:[],sstQuality:calls===1?undefined:{...clear,meaning:101}};
  });
  assert.equal(calls,2);
  assert.equal(result.score_provisional,true);
  assert.equal(result.sstV14,undefined);
});

test('Only fresh standalone grades receive the example, without a second call', async () => {
  let requests = 0;
  const transport = require('../sst-v14').practiceTransport({
    async call(body) {
      requests++;
      assert.match(body.system, /Installation is free/);
      assert.match(body.messages[0].content, /SST practice V1.4/);
      const value = {scores, formInvalid:false, feedback:Object.fromEntries(Object.keys(scores).map(k=>[k,'Reviewed'])),
        improvements:[],errors:[],strengths:[],sstQuality:clear};
      return {content:[{text:JSON.stringify(value)}]};
    }
  }, async () => 'unchanged');
  assert.equal(await transport('Review the meaning of an SST response for coaching only',{sstPractice:true}), 'unchanged');
  const result = await grade(q, Array(10).fill('Large telescopes collect more light.').join(' '),transport);
  assert.equal(result.total,12);
  assert.equal(requests,1);
});
