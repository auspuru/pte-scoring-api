'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {pcmWav}=require('../speaking-delivery');
const {measure}=require('../speaking-praat');

test('word loudness is relative to neighbors and internal silences retain audio timestamps',
  {skip:process.env.PTE_TEST_INTONATION_AUDIO!=='1'},async()=>{
    const words='We can compare the graphs and discuss their differences'.split(' ').map((word,i)=>{
      const start=i*.5+(i>=5?.5:0);
      return {word,start,end:start+.5};
    });
    const pcm=Buffer.alloc(16000*5*2);
    let phase=0;
    for(const [i,{start,end}] of words.entries()){
      for(let j=start*16000;j<end*16000;j++){
        phase+=2*Math.PI*(170+25*Math.sin(2*Math.PI*j/16000))/16000;
        pcm.writeInt16LE(Math.round((i===2?12000:4000)*Math.sin(phase)),2*j);
      }
    }
    const profile=await measure(pcmWav(pcm),words,{profile:true,ideas:{task:'di',transcript:'We can compare the graphs. And discuss their differences.',source:'Compare the graphs.'}});
    assert.ok(profile);
    assert.ok(profile.ideas.targets>=1);
    assert.ok(Number.isInteger(profile.ideas.example));
    assert.deepEqual(profile.loud,words.map((_,i)=>i===2));
    assert.ok(profile.quiet.some(([a,b])=>Math.abs(a-2.5)<.1&&Math.abs(b-3)<.1));
    assert.equal(profile.boundaries.length,words.length);
    assert.ok(profile.replaySpan>0);
  });
