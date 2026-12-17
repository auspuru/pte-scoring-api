'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {parseHTML}=require('linkedom');
const fs=require('node:fs');
const vm=require('node:vm');
const client=fs.readFileSync(require.resolve('../public/writing-lab-client.js'),'utf8');

function harness(){
  const {document}=parseHTML('<html><body><main id="lab"></main></body></html>');
  const window={
    WritingLabReport:{labels:{}, needsReview:r=>r.pending, itemEstimate:()=>75, score90:()=>75,
      summarize:()=>({complete:true,total:8,maximum:10,score90:75,byType:[]})},
    PteEstimateDisplay:{render:()=>''},
    PracticeStudio:{createTranscriptSearch:()=>null,feedbackHeading:()=>'',feedbackScore:()=>''},
    MockReportUI:{traits:()=>'',frame:x=>x.answers,hero:()=>'',contributions:()=>'',impact:{forLab:()=>null}},
  };
  // Exercise the real result renderers without starting catalog loading or network polling.
  vm.runInNewContext(client.slice(0,client.indexOf('  window.WritingLab={'))+`
    username='student';
    setListeningStyle=setRegionLabel=questionChanged=bindOverall=bindStudioLibrary=()=>{};
    overallHTML=originalListeningQuestion=practiceNavigation=practiceHistory=scoreFeedbackHTML=()=> '';
    studioWrap=html=>html;
    window.mount=(value,prior,studioMode)=>{
      attempt=value;previousPractice=prior;
      if(studioMode)renderPracticeResults();else renderResults();
    };
  })();`,{document,window,location:{pathname:'/'},clearInterval,clearTimeout});
  return {document,window};
}
function fixture(kind,types){
  const answers=types.map(t=>t+' <img src=x>');
  return {kind,id:'next',testId:'test',status:'submitted',answers,completed:types.map(()=>({})),
    questions:types.map(type=>({type,text:'reference',title:type})),
    results:types.map((type,i)=>({scores:{content:1},maxima:{content:2},feedback:{},coachCards:[
      {kind:'issue',quote:answers[i],why:'Review '+type,source:'<script>bad()</script>',revision:'</textarea><img>',drill:'Practise'},
      {kind:'optional',quote:'invented quotation',why:'Unverified'}
    ]}))};
}

for(const type of ['sst','wfd'])test(type+' practice mounts escaped coaching and compares only the matching retry',()=>{
  const {window,document}=harness(),a=fixture(type,[type]);
  const prior={user:'student',testId:'test',next:'next',answer:'Previous answer'};
  window.mount(a,prior,true);
  const card=document.querySelector('#review-0 .lab-coach');
  assert.match(card.textContent,/Previous answer/);
  assert.equal(card.querySelectorAll('.lab-coach-note').length,1);
  assert.equal(card.querySelector('img,script'),null);
  assert.equal(card.querySelector('blockquote').textContent,a.answers[0]);
  const original=JSON.stringify(a);
  card.querySelector('textarea').value='Local edit';
  assert.equal(JSON.stringify(a),original);
  window.mount(a,{...prior,user:'other'},true);
  assert.doesNotMatch(document.body.textContent,/Previous answer/);
});

test('submitted mock mounts coaching inside each filterable answer',()=>{
  const {window,document}=harness(),a=fixture('mock',['swt','essay','sst','wfd']);
  window.mount(a);
  a.questions.forEach(({type},i)=>{
    const card=document.querySelector('#review-'+i+' .lab-coach-note');
    assert.equal(card.querySelector('blockquote').textContent,a.answers[i]);
    assert.equal(card.querySelector('img,script'),null);
    assert.match(card.textContent,new RegExp('Review '+type));
  });
  assert.equal(document.querySelectorAll('.lab-coach-note').length,4);
  assert.doesNotMatch(document.body.textContent,/Unverified/);
  a.status='active';window.mount(a);
  assert.equal(document.querySelector('.lab-coach'),null);
  a.status='submitted';a.module='listening';window.mount(a);
  assert.equal(document.querySelector('.lab-coach'),null);
});

test('polling preserves an unsaved draft only on the same mock',()=>{
  const {window,document}=harness(),a=fixture('mock',['wfd']);
  window.mount(a);
  const draft=()=>document.querySelector('[data-coach-draft]');
  const initial=draft().value;
  const button=document.querySelector('[data-check-draft]');
  button.disabled=true;
  draft().value='Private edit';
  window.mount(a);
  assert.equal(draft().value,'Private edit');
  assert.equal(document.querySelector('[data-check-draft]')===button,true);
  assert.equal(button.disabled,true);
  window.mount({...a,id:'another'});
  assert.equal(draft().value,initial);
});
