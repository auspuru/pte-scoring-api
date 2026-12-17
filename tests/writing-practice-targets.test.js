'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const studio=require('../public/practice-studio');
const report=require('../public/writing-lab-report');
for(const [task,low,high] of [['swt','7/9','8/9'],['essay','19/26','23/26'],['sst','8/12','10/12']]){
 test(task+' explicitly labels individual Writing targets for bands 5 through 8',()=>{
   const html=studio.writingTargets(task);
   const {document}=require('linkedom').parseHTML('<html><body>'+html+'</body></html>');
   studio.install({document});
   const buttons=[...document.querySelectorAll('button.ipt-goal')];
   const shown=()=>[...document.querySelectorAll('.ipt-goal-tip:not([hidden])')];
   assert.equal(buttons.length,4);
   assert.equal(shown().length,0);
   for(const [i,n] of [29,51,69,85].entries()) {
     const button=buttons[i];
     assert.equal(button.querySelector('span').textContent,'Band '+(5+i));
     assert.equal(button.querySelector('strong').textContent,n+'/90');
     assert.equal(button.type,'button');
     button.querySelector('strong').click();
     assert.equal(shown().length,1);
     assert.equal(button.getAttribute('aria-expanded'),'true');
     assert(shown()[0].textContent.includes('Writing '+n));
     if(i>1)assert(shown()[0].textContent.includes(i===2?low:high));
   }
   buttons[3].click();
   assert.equal(shown().length,0);
 });
}
test('reviewed SST keeps its raw mark without fallback',()=>{
 assert.equal(studio.writingTargets('hiw'),'');
 const s=report.summarize([{type:'sst'}],[{total:9,maximum:12,practiceStandard:{status:'review'}}],{kind:'sst'});
 assert.equal(s.total,9);
 assert.equal(s.score90,null);
});
test('Band 8 essay minimum is visible and inclusive for confirmed practice marks',()=>{
  for(const mark of [null,undefined,22,23,24,25,26,27]){
    const html=studio.writingTargets('essay',mark);
    assert.match(html,/23\/26 min<\/span>/);
    assert.match(html,/Minimum 23\/26/);
    assert.equal(html.includes('Band 8 essay minimum met'), mark>=23 && mark<=26);
  }
  for(const type of ['sst','swt','wfd'])assert(!studio.writingTargets(type,23).includes('23/26'));
});
test('SWT and SST show inclusive task floors before and after practice',()=>{
 for(const [task,max,low,high] of [['swt',9,7,8],['sst',12,8,10]]){
   const panel=studio.writingTargets(task);
   for(const n of [low,high])assert(panel.includes(n+'/'+max+' min'));
   assert(!panel.includes('minimum met'));
   assert(studio.writingTargets(task,low).includes('Band 7 '+task.toUpperCase()+' minimum met'));
   assert(studio.writingTargets(task,high).includes('Band 8 '+task.toUpperCase()+' minimum met'));
 }
});
test('WFD uses percentage guidance before submission and rounds required correct words up after grading',()=>{
 const panel=studio.writingTargets('wfd');
 assert(panel.includes('75% min')&&panel.includes('90% min'));
 for(let max=1;max<=40;max++){
   for(let correct=0;correct<=max;correct++){
     const html=studio.writingTargets('wfd',correct,max);
     assert(html.includes(Math.ceil(90*max/100)+'/'+max+' min'));
     assert.equal(html.includes('Band 8 WFD minimum met'),correct*100>=90*max);
     assert.equal(html.includes('minimum met'),correct*100>=75*max);
   }
 }
});
