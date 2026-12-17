'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { verify, accents, checkRecording, checkSamples } = require('../scripts/mock-voice-policy');
const inventory = require('../scripts/mock-audio-inventory');
const hash = value => createHash('sha256').update(String(value)).digest('hex');
const voices = Object.entries(accents).flatMap(([accent,names])=>names.map(name=>({accent,name})));
const entry = (i, voice=voices[i%12]) => ({
  paper:'example', slot:'rs-'+i, type:'rs', sha256:hash(i), textSha256:hash('script'+i),
  provider:'openai', model:'gpt-4o-mini-tts', voices:[voice],
  technicalChecksPassed:true, listenedSha256:hash(i)
});

test('active Speaking and Full Mock prompts match pinned legacy bytes or reviewed approvals',()=>{
  const baseline = require('../content/mock-voice-baseline.json');
  assert.equal(hash(JSON.stringify(baseline)),'ab7cbbee32c296c03984917b535e65f5e1164b4bb6066a25dec677f3f7c7a4ed');
  const files = new Map();
  const rows = inventory((row,file)=>files.set(row,file));
  const approvals = require('../content/mock-voice-approvals.json');
  verify(rows,baseline,approvals);
  const reviewed = new Set(approvals.map(row=>row.sha256));
  for (const row of rows) {
    if (reviewed.has(row.sha256)) checkRecording(files.get(row),row.paper+'/'+row.slot);
  }
});
test('repairs require approved OpenAI voice, matching script, review and exact audio',()=>{
  const row = {...entry(0),reason:'distortion'};
  const old = {...row,sha256:hash('old')};
  verify([row],[old],[row]);
  assert.throws(()=>verify([row],[old],[]),/approval/);
  for(const patch of [{provider:'kokoro'}, {model:'tts-1'}, {voices:[{name:'marin',accent:'british'}]},
    {textSha256:hash('wrong')},{technicalChecksPassed:false},{listenedSha256:old.sha256}]) {
    assert.throws(()=>verify([],[old],[{...row,...patch}]));
  }
});
test('allow known Kokoro voices for new prompts, reject other providers',()=>{
  const row={...entry(0),provider:'kokoro',model:'Kokoro-82M',voices:[{name:'af_heart',accent:'american'}]};
  verify([row],[],[row]);
  for(const provider of ['edge','piper']) assert.throws(()=>verify([],[],[{...row,provider}]));
});
test('rotation survives paper boundaries and checks playback as well as approval order',()=>{
  const rows=Array.from({length:13},(_,i)=>entry(i));
  verify(rows,[],rows);
  assert.throws(()=>verify([],[],[rows[0],{...rows[12],paper:'other'}]),/repeated/);
  assert.throws(()=>verify([rows[0],rows[12]],[],rows),/in paper/);
  assert.throws(()=>verify([],[],[...rows.slice(0,12),entry(12,voices[11])]),/repeated/);
});
test('discussion requires distinct approved speakers and narrator',()=>{
  const row={...entry(0),type:'sgd',slot:'sgd-1',voices:[voices[0],voices[8],voices[10]],narrator:'marin'};
  verify([row],[],[row]);
  assert.throws(()=>verify([],[],[{...row,narrator:'unknown'}]));
  assert.throws(()=>verify([],[],[{...row,voices:voices.slice(0,3)}]));
});

test('decoded samples reject full scale, overflows, silence and invalid data',()=>{
  for (const value of [1,-1,1.02,0,NaN,Infinity]) {
    const sample = Buffer.alloc(4);
    sample.writeFloatLE(value);
    assert.throws(()=>checkSamples(sample,'example'));
  }
  const sample = Buffer.alloc(4);
  sample.writeFloatLE(-0.85);
  checkSamples(sample,'example');
});
