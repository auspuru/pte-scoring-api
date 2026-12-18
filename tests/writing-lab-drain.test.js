'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const express = require('express');
const { installWritingLab } = require('../writing-lab');
const fixture = require('./swt-meaning-fixtures.json')[1];

test('Writing drain saves both in-flight SWT marks and hands off only the unclaimed answer', {timeout:10000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'writing-drain-'));
  t.after(() => rm(directory, {recursive:true,force:true}));
  const id = randomUUID(), calls = [], alerts = [];
  let release, started;
  const blocked = new Promise(resolve => {release=resolve;});
  const running = new Promise(resolve => {started=resolve;});
  const options = {directory,verifyToken:()=>null,getAccount:async()=>({}),
    onMockError:async event=>alerts.push(event),
    mockGraders:{swtGrader:async q=>{
      calls.push(q.id);
      if(calls.length===2)started();
      await blocked;
      return {content_score:4,grammar_score:2,vocabulary_score:2,cohesion:'strong',
        grammar_annotations:[],vocabulary_annotations:[],sentence_complete:true,
        consistency_reviewed:true,summary_assessment:structuredClone(fixture.assessment)};
    }}};
  const service = installWritingLab(express(),options);
  const answers = Array(3).fill(fixture.summary);
  await service.store.update('tester',id,()=>({
    id,kind:'mock',module:'writing',status:'submitted',startedAt:Date.now(),finishedAt:Date.now(),
    questions:[1,2,3].map(id=>({id,type:'swt',text:fixture.passage,minutes:10})),
    answers,completed:[1,2,3],results:[null,null,null]
  }));
  await service.recover();
  await running;
  service.beginDrain();
  await service.recover();
  const stopping=service.stop();
  release();
  await stopping;
  const saved=await service.store.get('tester',id);
  assert.deepEqual(calls.slice().sort(),[1,2]);
  assert.equal(saved.assessmentRecovery[0].status,'complete');
  assert.equal(saved.assessmentRecovery[1].status,'complete');
  assert.equal(saved.assessmentRecovery[2],undefined);
  assert.equal(saved.results[2],null);
  assert.deepEqual(alerts,[]);

  const replacement=installWritingLab(express(),options);
  await replacement.recover();
  await replacement.waitForJobs();
  const after=await replacement.store.get('tester',id);
  assert.deepEqual(calls.slice().sort(),[1,2,3]);
  assert.deepEqual(after.results.slice(0,2),saved.results.slice(0,2));
  assert.deepEqual(after.answers,answers);
  assert.equal(after.assessmentRecovery[2].status,'complete');
  assert.deepEqual(alerts,[]);
});
