'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const studio=require('../public/practice-studio');
const report=require('../public/writing-lab-report');
for(const [task,low,high] of [['swt','7/9','8/9'],['essay','19/26','23/26'],['sst','8/12','10/12']]){
 test(task+' explicitly labels individual Writing targets for bands 5 through 8',()=>{
   const html=studio.writingTargets(task);
   for(const [i,n] of [29,51,69,85].entries()) assert.ok(html.includes('Band '+(5+i)+' · Writing '+n+' → Aim for '+n+'/90'));
   const visible=html.split('</summary>')[0];
   assert.match(visible,/Aim for at least this score on this task/);
   for(const [i,n] of [29,51,69,85].entries()) assert.ok(visible.includes('Band '+(5+i)+' · Writing '+n+' → '+n+'/90'));
   for(const mark of [low,high])assert.ok(html.includes(mark));
   assert.match(html,/full Writing score depends/);
 });
}
test('dictation has no Writing target panel and reviewed SST keeps its raw mark without fallback',()=>{
 assert.equal(studio.writingTargets('wfd'),'');
 const s=report.summarize([{type:'sst'}],[{total:9,maximum:12,practiceStandard:{status:'review'}}],{kind:'sst'});
 assert.equal(s.total,9);
 assert.equal(s.score90,null);
});
