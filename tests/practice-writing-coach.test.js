'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {withEssayCoach} = require('../practice-writing-coach');
const base = {raw_score:8,max_raw_score:9,trait_scores:{content:4,form:1,grammar:1,vocabulary:2},
  grammar_details:{grammar_annotations:[{phrase:'they is',fix:'they are',rationale:'Subject agreement',affects_score:true}]}};
test('practice coach is optional and failures leave results intact', t=>{
  const old = process.env.IPT_WRITING_COACH;
  t.after(()=>{if(old===undefined) delete process.env.IPT_WRITING_COACH; else process.env.IPT_WRITING_COACH=old;});
  const grade={scores:{total:26}};
  const essay=()=>withEssayCoach('Prompt','My argument',grade);
  process.env.IPT_WRITING_COACH='0';
  assert.equal(essay(),grade);
  process.env.IPT_WRITING_COACH='1';
  assert.equal(essay().coachCards[0].kind,'strength');
  assert.equal(grade.coachCards,undefined);
  t.mock.method(require('../writing-coach-cards'),'cardsFor',()=>{throw Error('unavailable');});
  assert.equal(essay(),grade);
});
test('standalone SWT only presents verified final findings',()=>{
  const src=fs.readFileSync(require.resolve('../public/index.js'),'utf8');
  const cards=Function(src.slice(src.indexOf('function swtCoachCards('),src.indexOf('async function mountSwtCoach('))+';return swtCoachCards;')();
  assert.equal(cards(base,'they is ready')[0].revision,'they are');
  assert.deepEqual(cards(base,'other answer'),[]);
  assert.deepEqual(cards({...base,score_provisional:true},'they is ready'),[]);
  assert.equal(cards({...base,raw_score:9,trait_scores:{grammar:2}},'they is ready')[0].kind,'strength');
});
test('practice card display escapes HTML and drops stale quotes and repeated drills',()=>{
  const src=fs.readFileSync(require.resolve('../public/index.js'),'utf8');
  const fn=name=>src.match(new RegExp('function '+name+'\\([^]*?\\n}'))[0];
  const render=Function(fn('escapeHtml')+'\n'+fn('practiceCoachHtml')+'\nreturn practiceCoachHtml;')();
  const card={kind:'development',quote:'<img>',source:'A',why:'<script>',revision:'B',drill:'Review'};
  assert.equal(render([card],'different','A'),'');
  const html=render([card,card],'<img>','A');
  assert.equal(html.match(/Review/g).length,1);
  assert.doesNotMatch(html,/<img>|<script>/);
});
