'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const report = require('../public/writing-lab-report');
const bank = require('../content/writing-lab.json');
const predictions = require('../content/writing-predictions-sep-2026');
const { present, advance } = require('../writing-lab');
const { createController } = require('../public/portal-exam-mode');
const { installWritingLab } = require('../writing-lab');
const express = require('express');
const os = require('node:os');
const client = fs.readFileSync(path.join(__dirname, '../public/writing-lab-client.js'), 'utf8');
function harness({ audioReadyState = 4, protectedMode = false, portal = false, studioMode=false } = {}) {
  const nodes = new Map(), intervals = new Map(), timeouts = new Map(), recordings = [], requests = [], memory = new Map();
  let now = 100000, seq = 0;
  class Element {
    constructor(id,tagName='DIV') { this.id=id; this.tagName=tagName; this.parentElement=null; this.children=[]; this.attrs=new Map();this.inert=false;this.hidden=false;this.value=''; this.isConnected=true; this.textContent=''; this.disabled=false;this.readOnly=false; this.classes=new Set(); this.events={};
      this.classList={add:c=>this.classes.add(c),remove:c=>this.classes.delete(c),contains:c=>this.classes.has(c),toggle:c=>this.classes.has(c)?this.classes.delete(c):this.classes.add(c)}; }
    addEventListener(name,fn) { this.events[name]=fn; }
    querySelectorAll(selector){return (this.controls||[]).filter(node=>selector.split(',').some(part=>node.attrs.has(part.trim().slice(1,-1))));}
    appendChild(child){child.parentElement=this;this.children.push(child);}
    contains(target){return target===this||this.children.some(child=>child.contains(target));}
    getAttribute(name){return this.attrs.get(name)??null;}
    setAttribute(name,value){this.attrs.set(name,value);}
    removeAttribute(name){this.attrs.delete(name);}
    focus() {for(let n=this;n;n=n.parentElement)if(n.inert||n.hidden)return;document.activeElement=this;}
    close() {this.open=false;this.onclose?.();} showModal() {this.open=true;}
    set innerHTML(html) {
      this.html=html;
      if(this.id!=='lab') return;
      this.children=[];this.controls=[];
      for(const tag of html.matchAll(/<(input|button)[^>]*data-listening-(?:choice|blank|word)=[^>]*>/g)){
        const node=new Element('',tag[1].toUpperCase());node.dataset={};
        for(const attr of tag[0].matchAll(/([\w-]+)="([^"]*)"/g)){node.attrs.set(attr[1],attr[2]);if(attr[1].startsWith('data-'))node.dataset[attr[1].slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=attr[2];}
        this.controls.push(node);
      }
      for(const [id,node] of nodes) if(!['lab','notice','writingLabScreen'].includes(id)&&!id.startsWith('confirm-')) { node.isConnected=false; nodes.delete(id); }
      for(const match of html.matchAll(/<([a-z]+)[^>]*id="([^"]+)"/g)) {const node=new Element(match[2],match[1].toUpperCase());nodes.set(match[2],node);this.appendChild(node);}
      for(const match of html.matchAll(/<[^>]+id="([^"]+)"[^>]*>/g)) if(/\bdisabled\b/.test(match[0])) nodes.get(match[1]).disabled=true;
      for(const match of html.matchAll(/<textarea[^>]*id="([^"]+)"[^>]*>([^]*?)<\/textarea>/g)) nodes.get(match[1]).value=match[2];
    }
    get innerHTML() { return this.html||''; }
  }
  for(const id of ['lab','notice','confirm-dialog']) nodes.set(id,new Element(id,id==='confirm-dialog'?'DIALOG':'DIV'));
  if(portal)nodes.set('writingLabScreen',new Element('writingLabScreen'));
  class Audio {
    constructor(url) { this.src=url; this.readyState=audioReadyState; this.currentTime=0; this.duration=80; this.paused=true; this.ended=false; this.plays=0; this.loads=0; recordings.push(this); }
    async play() { this.paused=false; this.plays++; }
    pause() { const changed=!this.paused; this.paused=true; if(changed) this.onpause?.(); }
    load() { this.loads++; this.error=null; this.readyState=0; }
  }
  class Clock extends Date { static now() { return now; } }
  const listen=(events,name,fn)=>{const prior=events[name];events[name]=prior?e=>{prior(e);fn(e);}:fn;};
  const document={getElementById:id=>nodes.get(id)||null,body:new Element('body'),documentElement:new Element('html'),hidden:false,focused:true,hasFocus(){return this.focused;},events:{},addEventListener(name,fn){listen(this.events,name,fn);},createElement:tag=>new Element('',tag.toUpperCase())};
  document.documentElement.appendChild(document.body);
  const shell=nodes.get('writingLabScreen')||document.body;if(portal)document.body.appendChild(shell);
  for(const id of ['lab','notice','confirm-dialog'])shell.appendChild(nodes.get(id));
  if(protectedMode)for(const id of ['confirm-title','confirm-text','confirm-ok','confirm-cancel']) {const node=new Element(id,id.endsWith('ok')||id.endsWith('cancel')?'BUTTON':'DIV');nodes.set(id,node);nodes.get('confirm-dialog').appendChild(node);}
  document.documentElement.requestFullscreen=async()=>{document.fullscreenElement=document.documentElement;document.events.fullscreenchange?.({});};
  document.exitFullscreen=async()=>{document.fullscreenElement=null;document.events.fullscreenchange?.({});};
  const context={document,Audio,Date:Clock,console,AbortSignal,crypto:require('node:crypto').webcrypto,
    location:{pathname:'/writing-mocks',origin:'https://practice.test'},navigator:{},
    localStorage:{getItem:k=>memory.get(k)||null,setItem:(k,v)=>memory.set(k,v),removeItem:k=>memory.delete(k)},
    sessionStorage:{getItem:()=>null},
    setInterval:(fn,ms)=>{const id=++seq;intervals.set(id,{fn,ms});return id;},clearInterval:id=>intervals.delete(id),
    setTimeout:(fn,ms)=>{const id=++seq;timeouts.set(id,{fn,ms});return id;},clearTimeout:id=>timeouts.delete(id),
    fetch:async(url,options)=>{ requests.push({url,body:options.body?JSON.parse(options.body):null});
      const value=structuredClone(context.reply || context.window.testApi.current());
      if(context.replyOnce) {context.reply=null;context.replyOnce=false;}
      return {ok:true,json:async()=>value}; }
  };
  context.window={WritingV12Report:require('../public/writing-v12-report'),PracticeStudio:require('../public/practice-studio'),MockReportUI:require('../public/mock-report-ui'),WritingLabReport:report,PteEstimateDisplay:{render:(reading,writing)=>'<div class="test-estimate">'+writing+'<small> / 90</small></div>'},parent:{postMessage(){}},events:{},addEventListener(name,fn){listen(this.events,name,fn);},scrollTo(){}};
  if(studioMode){context.window.ListeningStudio=require('../public/listening-studio');context.window.ListeningTasks=require('../public/listening-tasks');}
  const recovery = require('../public/grading-request');
  context.window.GradingRequest = { request: (url, options, extra) => recovery.request(url, options,
    { ...extra, fetch: context.fetch, wait: async () => {} }) };
  vm.createContext(context);
  const instrumented=client.replace('  if(!inPortal) boot();',`  window.testApi={set(value){username='tester';setAttempt(value);},current:()=>attempt,setCatalog(value){catalog=value;username='tester';},start,edit,recordInterruption,flushIntegrity,hub,handleRequest,showAttempt,tick,writeDraft,renderResults,overallHTML,refreshOverall,saveAnswer,resume,reattempt,movePractice,suspend,boot,api,setContext(value){practiceContext=value;view=value.type;},getContext:()=>practiceContext}; return;`);
  vm.runInContext(instrumented,context);
  if(protectedMode)context.window.PortalExamMode=createController(document,context.window);
  const hooks=context.window.testApi;
  return {hooks,nodes,recordings,requests,memory,context,intervals,timeouts,document,setNow:value=>now=value,
    countdown:async()=>{for(let i=0;i<3;i++) for(const task of [...intervals.values()]) if(task.ms===1000) await task.fn();}};
}
function attempt(index=3) {
  const questions=structuredClone(bank.mocks[0].questions);
  return present({id:'test-id',title:'Writing Sectional Mock 1',kind:'mock',index,status:'active',startedAt:100000,deadline:700000,
    questions,answers:questions.map(()=>''),notes:'',revisions:questions.map(()=>0),completed:questions.map(()=>null),results:questions.map(()=>null),playback:questions.map(()=>null),serverNow:100000});
}
function open(h,a) { a.serverNow=100000;h.hooks.set(a);h.hooks.showAttempt(); }
async function flush() { for(let i=0;i<5;i++) await new Promise(resolve=>setImmediate(resolve)); }

test('The real protected controller allows typing and saving in every Writing mock task, including dictations',async()=>{
  for(const portal of [false,true]) {
    const h=harness({protectedMode:true,portal}),mode=h.context.window.PortalExamMode;
    const server=attempt(0),events=[];h.hooks.setCatalog({mocks:bank.mocks,spoken:[],dictation:[]});
    h.context.fetch=async(url,options={})=>{
      const body=options.body?JSON.parse(options.body):{};h.requests.push({url,body});
      if(url.endsWith('/answer')) {
        server.answers[body.index]=body.text;server.revisions[body.index]=body.revision;server.notes=body.notes;
        if(body.next)advance(server,100000,'Submitted');
      }
      if(url.endsWith('/integrity')){events.push(...body.events);return {ok:true,json:async()=>({protected:true,events})};}
      return {ok:true,json:async()=>({...structuredClone(server),serverNow:100000})};
    };
    const starting=h.hooks.start(bank.mocks[0].id,{disabled:false});
    h.nodes.get('confirm-ok').onclick();await flush();
    const guard=h.document.body.children.find(n=>n.id==='portal-exam-guard'),enter=guard.children[0].children.find(n=>n.tagName==='BUTTON');
    assert(mode.isLocked());await enter.onclick();await starting;
    const typed=new Set();
    for(let index=0;index<server.questions.length;index++) {
      const question=server.questions[index],editor=h.nodes.get('answer'),text='My response for '+question.type+' '+index;
      assert.equal(h.hooks.current().index,index);assert(!mode.isLocked());assert(guard.hidden);
      editor.focus();assert.equal(h.document.activeElement,editor);assert(!editor.disabled);assert(!editor.readOnly);
      let blocked=false;h.document.events.keydown({key:'a',target:editor,preventDefault(){blocked=true;},stopImmediatePropagation(){}});assert(!blocked);
      editor.value=text;editor.events.input();typed.add(question.type);
      if(question.type==='sst') {
        h.document.focused=false;h.context.window.events.blur({});assert(mode.isLocked());assert(!guard.hidden);
        h.document.focused=true;await enter.onclick();
        assert.equal(h.nodes.get('answer').value,text);h.nodes.get('answer').focus();assert.equal(h.document.activeElement,h.nodes.get('answer'));
      }
      await h.hooks.saveAnswer(false);assert.equal(server.answers[index],text);
      if(index<server.questions.length-1)await h.nodes.get('next').onclick();
    }
    assert.deepEqual([...typed].sort(),['essay','sst','swt','wfd']);assert.equal(events.length,1);
    mode.reset();
  }
});

test('A Next save conflict keeps the response editable while preserving the draft and blocking advancement',async()=>{
  const h=harness();open(h,attempt(0));const editor=h.nodes.get('answer');editor.value='My unsaved response';editor.events.input();
  const conflict=attempt(0);conflict.answers[0]='A newer response';conflict.revisions[0]=20;h.context.reply=conflict;
  await h.nodes.get('next').onclick();
  assert.equal(h.hooks.current().index,0);assert.equal(editor.value,'My unsaved response');assert(!editor.readOnly);assert(h.nodes.get('next').disabled);
});

test('Writing mock creation waits for protected preflight and cancelling starts no server attempt',async()=>{
  for(const accepted of [false,true]) {
    const h=harness();h.hooks.setCatalog({mocks:bank.mocks,spoken:[],dictation:[]});
    for(const id of ['confirm-title','confirm-text','confirm-ok','confirm-cancel'])h.nodes.set(id,{textContent:''});
    const dialog=h.nodes.get('confirm-dialog');dialog.close=()=>dialog.onclose();
    let ready;h.context.window.PortalExamMode={prepare:()=>new Promise(resolve=>ready=resolve),set(){}};
    h.context.reply=attempt(0);const button={disabled:false},starting=h.hooks.start(bank.mocks[0].id,button);
    h.nodes.get('confirm-ok').onclick();await flush();
    assert.equal(h.requests.length,0);assert.equal(h.hooks.current(),null);
    ready(accepted);await starting;
    assert.equal(h.requests.filter(request=>request.url==='/api/writing-lab/attempts').length,accepted?1:0);
    if(!accepted)assert.equal(button.disabled,false);
  }
});

test('Writing interruption records retry after offline recovery and survive stale server snapshots without changing the deadline',async()=>{
  const h=harness(),initial=attempt(0);open(h,initial);let online=false;
  h.context.fetch=async(url,options)=>{
    h.requests.push({url,body:JSON.parse(options.body),keepalive:options.keepalive});
    if(!online)throw Error('Offline');
    return {ok:true,json:async()=>({protected:true,events:JSON.parse(options.body).events.map(event=>({...event,receivedAt:200000}))})};
  };
  h.hooks.recordInterruption({id:'interruption-1',reason:'window-blur',at:100000});await flush();
  const key='ipt-mock-interruptions:tester:test-id';assert(h.memory.has(key));
  h.hooks.set({...initial,integrity:{protected:true,events:[]}});assert.equal(h.hooks.current().integrity.events.length,1);
  online=true;await h.hooks.flushIntegrity();assert(!h.memory.has(key));
  assert.equal(h.hooks.current().integrity.events[0].receivedAt,200000);assert.equal(h.hooks.current().deadline,initial.deadline);
  assert(h.requests.every(request=>request.keepalive));
  const practice=attempt(3);practice.kind='sst';open(h,practice);const count=h.requests.length;
  h.hooks.recordInterruption({id:'practice',reason:'tab-hidden',at:100000});await flush();assert.equal(h.requests.length,count);
});

test('Protected Writing clipboard controls delegate to the internal clipboard and do not access the system clipboard',async()=>{
  const h=harness(),calls=[];open(h,attempt(0));
  h.context.window.PortalExamMode={edit:(command,editor)=>{calls.push({command,id:editor.id});return true;}};
  h.context.navigator.clipboard={readText(){throw Error('System clipboard must not be read');},writeText(){throw Error('System clipboard must not be written');}};
  await h.hooks.edit('paste');assert.deepEqual(calls,[{command:'paste',id:'answer'}]);
});

test('Writing mocks show only forward navigation and release exam mode after submission or suspension', async () => {
  const h=harness(),calls=[];
  h.context.window.PortalExamMode={set:(owner,enabled,pane,options)=>calls.push({owner,enabled,clipboardFromEditorsOnly:options?.clipboardFromEditorsOnly})};
  open(h,attempt(0));
  assert.deepEqual(calls.at(-1),{owner:'writing',enabled:true,clipboardFromEditorsOnly:true});
  assert.doesNotMatch(h.nodes.get('lab').innerHTML,/data-leave=|data-portal=|data-tab=|data-practice-move=/);
  assert.match(h.nodes.get('lab').innerHTML,/id="next"/);
  await h.hooks.suspend(); assert.equal(calls.at(-1).enabled,false);
  const completed=attempt(0); completed.status='submitted'; completed.questions=structuredClone(bank.mocks[0].questions); completed.results=completed.questions.map(q=>({total:0,maximum:report.maximumFor(q),maxima:{content:report.maximumFor(q)},scores:{content:0},feedback:{},reasons:[]}));
  h.hooks.set(completed); h.hooks.showAttempt(); assert.equal(calls.at(-1).enabled,false);
  const practice=attempt(3); practice.kind='sst'; open(h,practice);
  assert.equal(calls.at(-1).enabled,false); assert.doesNotMatch(h.nodes.get('lab').innerHTML,/data-leave="1"/);
});

test('Task pages and saved attempts stay scoped to individual practice or mocks',async()=>{
 const h=harness();h.hooks.setCatalog({mocks:bank.mocks,spoken:bank.spoken,dictation:bank.mocks[0].questions.filter(q=>q.type==='wfd')});
 await h.hooks.hub('sst');assert.match(h.nodes.get('lab').innerHTML,/Summarise Spoken Text/);assert.doesNotMatch(h.nodes.get('lab').innerHTML,/data-board|Start Exam/);
 await h.hooks.hub('wfd');assert.match(h.nodes.get('lab').innerHTML,/Write From Dictation/);assert.doesNotMatch(h.nodes.get('lab').innerHTML,/Summarise Spoken Text/);
 h.context.reply=[{id:'d',kind:'wfd',testId:bank.mocks[0].questions.find(q=>q.type==='wfd').id,title:'Dictation saved',startedAt:1,status:'ready'}, {id:'s',kind:'sst',title:'Spoken saved',startedAt:1,status:'ready'}, {id:'m',kind:'mock',title:'Mock saved',startedAt:1,status:'active'}];
 await h.hooks.hub('history');assert.match(h.nodes.get('history-list').innerHTML,/<b>#1<\/b>/);assert.doesNotMatch(h.nodes.get('history-list').innerHTML,/Dictation saved|Spoken saved|Mock saved/);
 await h.hooks.handleRequest({tab:'history',requestId:'mock-history'});
 assert.match(h.nodes.get('history-list').innerHTML,/Mock saved/);assert.doesNotMatch(h.nodes.get('history-list').innerHTML,/Dictation saved|Spoken saved/);
});
test('Returning to a task opens its question menu without creating another attempt',async()=>{
 const h=harness(),a=attempt(3);a.kind='sst';open(h,a);h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation:[]});
 await h.hooks.handleRequest({tab:'sst',requestId:'return-sst'});
 assert.equal(h.hooks.current(),null);assert.match(h.nodes.get('lab').innerHTML,/Choose a question|Listen to a short lecture/);
 assert(!h.requests.some(r=>r.url.endsWith('/attempts')));
 const n=h.requests.length;await h.hooks.handleRequest({tab:'sst',requestId:'return-sst'});assert.equal(h.requests.length,n);
});
test('A delayed navigation cannot reopen a suspended lab',async()=>{
 const h=harness();open(h,attempt());h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation:[]});
 const old=h.nodes.get('lab').innerHTML;let release;
 h.context.fetch=()=>new Promise(resolve=>release=()=>resolve({ok:true,json:async()=>attempt()}));
 const request=h.hooks.handleRequest({tab:'wfd',requestId:'slow'});await flush();
 h.context.window.events.message({source:h.context.window.parent,origin:h.context.location.origin,data:{type:'writing-lab-suspend'}});
 release();await request;
  assert.equal(h.nodes.get('lab').innerHTML,old);assert.equal(h.hooks.current().kind,'mock');
});

for(const action of ['resume','reattempt']) {
  test('A delayed '+action+' cannot reopen the task after leaving the workspace',async()=>{
    const h=harness(), original=attempt();original.kind='sst';open(h,original);
    const fetchNormally=h.context.fetch;
    let release;
    h.context.fetch=(url,options)=>url.endsWith('/answer')?fetchNormally(url,options):new Promise(resolve=>{
      release=()=>resolve({ok:true,json:async()=>({...attempt(),id:'late-attempt',serverNow:100000})});
    });
    const request=h.hooks[action]('late-attempt',{disabled:false});
    await flush();await h.hooks.suspend();
    const old=h.nodes.get('lab').innerHTML;
    release();await request;
    assert.equal(h.hooks.current().id,original.id);
    assert.equal(h.nodes.get('lab').innerHTML,old);
    assert.equal(h.recordings.length,1);
  });
}

test('Returning to the question list cancels a pending Resume response',async()=>{
  const h=harness();h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation:[]});
  let release;
  h.context.fetch=()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({...attempt(),serverNow:100000})});});
  const request=h.hooks.resume('test-id',{disabled:false});
  await h.hooks.hub('sst');
  const list=h.nodes.get('lab').innerHTML;
  release();await request;
  assert.equal(h.hooks.current(),null);
  assert.equal(h.nodes.get('lab').innerHTML,list);
});

test('The most recent Resume selection wins when responses arrive out of order',async()=>{
  const h=harness(), responses=new Map();
  h.context.fetch=(url,options)=>url.endsWith('/answer')
    ? Promise.resolve({ok:true,json:async()=>structuredClone(h.hooks.current())})
    : new Promise(resolve=>responses.set(url.split('/').pop(),()=>resolve({ok:true,json:async()=>({...attempt(),id:url.split('/').pop(),serverNow:100000})})));
  const first=h.hooks.resume('first',{disabled:false});
  const second=h.hooks.resume('second',{disabled:false});
  responses.get('second')();await second;
  responses.get('first')();await first;
  assert.equal(h.hooks.current().id,'second');
});

test('Play can start loading when a browser defers preloading, without starting the timer early',async()=>{
  const h=harness({audioReadyState:0}), a=attempt();
  Object.assign(a,{kind:'sst',testId:'sst-test',status:'ready',deadline:null,mode:'practice'});open(h,a);
  const button=h.nodes.get('audio-start'),player=h.recordings[0];
  assert.equal(button.disabled,false,'The learner must be able to supply the gesture that loads audio');
  let allowPlayback;
  player.play=()=>{player.plays++;return new Promise(resolve=>{allowPlayback=()=>{player.paused=false;resolve();};});};
  const clicked=button.onclick();
  assert.equal(player.plays,1);
  assert.equal(h.requests.length,0);
  assert.equal(h.hooks.current().deadline,null);
  player.readyState=4;player.oncanplay();
  assert.equal(h.requests.length,0);
  h.context.reply={...a,status:'active',deadline:700000};h.context.replyOnce=true;
  allowPlayback();await clicked;
  assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
  assert.equal(h.hooks.current().status,'active');
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
});

test('A stale start response cannot pause audio after returning to the same question',async()=>{
  const h=harness(), a=attempt();Object.assign(a,{kind:'sst',testId:'sst-test',status:'ready',deadline:null,mode:'practice'});
  h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation:[]});open(h,a);
  let release;
  const fetchNormally=h.context.fetch;
  h.context.fetch=()=>new Promise(resolve=>{release=()=>resolve({ok:true,json:async()=>({...a,status:'active',deadline:700000})});});
  const oldClick=h.nodes.get('audio-start').onclick();await flush();
  await h.hooks.suspend();
  await h.hooks.handleRequest({tab:'sst',requestId:'returned',testId:a.testId});
  h.context.fetch=fetchNormally;h.context.reply={...a,status:'active',deadline:700000};h.context.replyOnce=true;
  await h.nodes.get('audio-start').onclick();
  assert.equal(h.recordings[0].paused,false);
  release();await oldClick;
  assert.equal(h.recordings[0].paused,false,'The earlier request no longer owns the visible player');
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
});

test('The standalone SST Play button starts through the real API, saves playback, and resumes the same timer',async t=>{
  const directory=await fs.promises.mkdtemp(path.join(os.tmpdir(),'sst-start-flow-'));
  const app=express();app.use(express.json());
  installWritingLab(app,{directory,verifyToken:t=>t==='tester'?'tester':null,getAccount:async()=>({}),callModel:()=>{throw Error('Not scoring');}});
  // Match the main app's page fallback: a wrong GET previously returned HTML 200.
  app.get('*',(_,res)=>res.type('html').send('<!doctype html><title>Practice workspace</title>'));
  const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(async()=>{await new Promise(resolve=>server.close(resolve));await fs.promises.rm(directory,{recursive:true,force:true});});
  const base='http://127.0.0.1:'+server.address().port;
  const h=harness();h.memory.set('pte_session_token','tester');
  h.context.fetch=async(url,options)=>{
    h.requests.push({url,method:options.method,body:options.body?JSON.parse(options.body):null});
    return fetch(base+url,options);
  };
  const id=require('node:crypto').randomUUID();
  const response=await fetch(base+'/api/writing-lab/attempts',{method:'POST',headers:{'Content-Type':'application/json','x-session-token':'tester'},body:JSON.stringify({id,testId:require('../content/writing-predictions-sep-2026').sst[0].id,mode:'practice'})});
  const a=await response.json();assert.equal(a.status,'ready');
  h.hooks.set(a);h.hooks.showAttempt();
  const button=h.nodes.get('audio-start'), player=h.recordings[0];
  const clicked=button.onclick();
  assert.equal(player.plays,1,'Playback is requested during the click, before any network await');
  await clicked;
  assert.deepEqual(h.requests.filter(r=>r.url.endsWith('/begin')).map(r=>r.method),['POST']);
  assert.equal(h.hooks.current().status,'active');
  assert.equal(player.plays,1);
  assert.equal(h.nodes.get('answer').disabled,false);
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
  const deadline=h.hooks.current().deadline;
  player.currentTime=5;await h.hooks.saveAnswer(false);
  player.pause();await button.onclick();await h.hooks.saveAnswer(false);
  assert.equal(player.plays,2);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
  const saved=await (await fetch(base+'/api/writing-lab/attempts/'+id,{headers:{'x-session-token':'tester'}})).json();
  assert.equal(saved.deadline,deadline);assert.equal(saved.playback[0].position,5);
});

test('A rejected browser play leaves SST ready and does not consume its timer',async()=>{
  const h=harness(), a=attempt(3);Object.assign(a,{kind:'sst',testId:'sst-test',status:'ready',deadline:null,mode:'practice'});
  open(h,a);
  const player=h.recordings[0];
  player.play=async()=>{throw Object.assign(Error('A user gesture is required'),{name:'NotAllowedError'});};
  await h.nodes.get('audio-start').onclick();
  assert.equal(h.hooks.current().status,'ready');
  assert.equal(h.hooks.current().deadline,null);
  assert.equal(h.requests.length,0);
  assert.equal(h.nodes.get('audio-start').disabled,false);
  assert.match(h.nodes.get('audio-status').textContent,/allow audio/);
});

test('A start API failure pauses playback and permits a fresh click to retry',async()=>{
  const h=harness(), a=attempt(3);Object.assign(a,{kind:'sst',testId:'sst-test',status:'ready',deadline:null,mode:'practice'});
  open(h,a);
  const fetchNormally=h.context.fetch;
  h.context.fetch=async()=>({ok:false,json:async()=>({error:'Your attempt could not be started.'})});
  await h.nodes.get('audio-start').onclick();
  assert(h.recordings[0].paused);
  assert.equal(h.hooks.current().status,'ready');
  assert.equal(h.nodes.get('audio-start').disabled,false);
  assert.match(h.nodes.get('audio-status').textContent,/attempt could not be started/);
  h.context.fetch=fetchNormally;h.context.reply={...a,status:'active',deadline:700000};h.context.replyOnce=true;
  await h.nodes.get('audio-start').onclick();await flush();
  assert.equal(h.hooks.current().status,'active');
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
});

test('Submitted SST polls saved assessment and shows reviewed feedback without a retry request', async () => {
  const h=harness(), q=bank.spoken[0], base=attempt();
  const submitted={...base,kind:'sst',testId:q.id,status:'submitted',questions:[q],answers:[q.sample],
    completed:[{at:100100,reason:'Submitted'}],results:[null],playback:[null],assessmentStatus:'pending',
    practiceFeedback:{wordCount:55,form:{score:2,maximum:2,reasons:[]},transcriptIdeas:['<img src=x onerror=alert(1)>']}};
  open(h,submitted);
  assert.match(h.nodes.get('scoring-status').textContent,/Awaiting feedback.*summary is saved/);
  assert.match(h.nodes.get('lab').innerHTML,/Form check 2\/2 · 55 words/);
  assert.match(h.nodes.get('lab').innerHTML,/&lt;img src=x onerror=alert\(1\)&gt;/);
  const unavailable=harness();
  open(unavailable,{...submitted,assessmentStatus:'unavailable'});
  assert.match(unavailable.nodes.get('scoring-status').textContent,/AI score is currently unavailable/);
  assert.match(unavailable.nodes.get('lab').innerHTML,/Form check 2\/2/);
  assert.doesNotMatch(unavailable.nodes.get('lab').innerHTML,/Retry assessment/);
  const result={total:8,maximum:12,maxima:{content:4},scores:{content:2},feedback:{content:'Reviewed feedback.'}};
  h.context.reply={...submitted,results:[result],assessmentStatus:undefined};
  const check=[...h.timeouts.values()].find(timer=>timer.ms===5000);
  assert.ok(check);
  await check.fn();
  assert.deepEqual(h.hooks.current().results,[result]);
  assert.match(h.nodes.get('lab').innerHTML,/Reviewed feedback/);
  assert.equal(h.requests.filter(request=>request.url.includes('/score/')).length,0);
});
test('A gated standalone SST result shows the form reason and visible transcript ideas', async () => {
  const h=harness(), q=bank.spoken[0], base=attempt();
  const answer='A response that is too short.';
  const result=await require('../writing-lab-scoring').grade(q,answer);
  const submitted=present({...base,kind:'sst',testId:q.id,status:'submitted',questions:[q],answers:[answer],
    completed:[{at:100100,reason:'Submitted'}],results:[result],playback:[null]});
  open(h,submitted);
  const html=h.nodes.get('lab').innerHTML;
  assert.match(html,/Score 10\/90/);
  assert.match(html,/This response did not meet the scoring requirement/);
  const visibleIdeas=html.slice(html.indexOf('Transcript points'),html.indexOf('</section>',html.indexOf('Transcript points')));
  assert.ok(visibleIdeas.includes(q.keyPoints[0]));
  assert.equal(h.requests.filter(request=>request.url.includes('/score/')).length,0);
});
test('Standalone and sectional SST reviews show the saved transcript, marks and coaching together', () => {
  const quote='Trees cool cities by providing shade.';
  const idea={ main:'Trees cool streets.', supporting:['Shade reduces heat.'] };
  const q={ ...bank.spoken[0], text:'Opening. '+quote, audioUrl:'/test-audio.mp3',
    sstIdeas:[idea], sstHighlights:[[quote]] };
  const answer='Shade keeps streets cooler.';
  const score={ total:8,maximum:12,maxima:{content:4,form:2,grammar:2,vocabulary:2,spelling:2},
    scores:{content:2,form:2,grammar:1,vocabulary:2,spelling:1},feedback:{grammar:'Check the verb.'},
    sstCoverage:{ ideas:[{...idea,status:'covered',evidence:answer}],nextStep:'Connect your ideas.' },
    improvements:['Include the main relation.'],errors:[{phrase:'Shade keeps streets cooler.',correction:'Shade cools streets.'}] };
  for (const kind of ['sst','mock']) {
    const h=harness();
    h.context.window.SstFeedback=require('../public/sst-feedback');
    const a={...attempt(),kind,module:'listening',status:'submitted',questions:[q],answers:[answer],completed:[{reason:'Submitted'}],results:[score]};
    h.hooks.set(a);h.hooks.renderResults();
    const doc=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML).document;
    const review=doc.querySelector('#review-0');
    assert.equal(review.querySelector('.sst-transcript mark').textContent,quote);
    assert.equal(review.querySelector('.sst-transcript audio').getAttribute('src'),q.audioUrl);
    assert.equal(review.querySelector('.sst-saved-summary').textContent,answer);
    assert.equal(review.querySelector('.sst-score-strip dd').textContent,'8 / 12');
    if (kind==='sst') {
      assert.equal(doc.querySelector('.score-banner'),null);
      assert.equal(doc.querySelector('.task-scores'),null);
      assert.match(review.querySelector('.review-top').textContent,/Score 63\/90/);
    }
    assert.match(review.querySelector('.sst-marking').textContent,/Check the verb/);
    assert.match(review.querySelector('.sst-idea-status').textContent,/Covered/);
    assert.match(review.querySelector('.sst-next-step').textContent,/Connect your ideas/);
    assert.match(review.textContent,/Shade cools streets/);
    assert.equal(doc.querySelectorAll('audio').length,1);
    assert.equal(h.requests.filter(request=>request.url.includes('/score/')).length,0);
  }
});
test('The SST review shows source material without grading a pending or legacy summary', () => {
  const h=harness(), q={...bank.spoken[0],text:'Lecture transcript.'};
  h.context.window.SstFeedback=require('../public/sst-feedback');
  const a={...attempt(),kind:'sst',status:'submitted',questions:[q],answers:['Saved summary.'],
    completed:[{reason:'Submitted'}],results:[null],assessmentStatus:'unavailable',
    practiceFeedback:{form:{score:1,maximum:2,reasons:[]},wordCount:43,transcriptIdeas:['A saved transcript point.']}};
  h.hooks.set(a);h.hooks.renderResults();
  const doc=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML).document;
  const review=doc.querySelector('#review-0');
  assert.match(review.querySelector('.sst-coverage-notice').textContent,/score is currently unavailable/);
  assert.equal(review.querySelector('.sst-score-strip dd').textContent,'—');
  assert.equal(review.querySelector('.sst-idea-status'),null);
  assert.equal(review.querySelector('.sst-transcript-text').textContent,q.text);
  assert.match(review.textContent,/Form check 1\/2 · 43 words/);
  assert.match(review.textContent,/A saved transcript point/);
  assert.equal(h.requests.filter(request=>request.url.includes('/score/')).length,0);
});
test('Submitted standalone SST results offer a fresh reattempt while retaining the completed attempt',async()=>{
  const h=harness();
  const q=structuredClone(bank.spoken[0]);
  const result={total:report.maximumFor(q),maximum:report.maximumFor(q),maxima:{content:4,form:2,grammar:2,vocabulary:2,spelling:2},scores:{content:4,form:2,grammar:2,vocabulary:2,spelling:2},feedback:{content:'Complete',form:'Complete',grammar:'Complete',vocabulary:'Complete',spelling:'Complete'},strengths:[],improvements:[],errors:[]};
  const submitted=present({id:'old-id',testId:q.id,title:q.title,kind:'sst',index:0,status:'submitted',startedAt:100000,deadline:null,questions:[q],answers:[q.sample],notes:'',revisions:[1],completed:[{at:100100,reason:'Submitted'}],results:[result],playback:[{position:75,finished:true}],serverNow:100000});
  h.hooks.set(submitted);h.hooks.renderResults();
  assert.match(h.nodes.get('lab').innerHTML,/Reattempt this question/);
  assert.match(h.nodes.get('lab').innerHTML,/data-reattempt="sst-urban-trees"/);
  const fresh=present({id:'new-id',testId:q.id,title:q.title,kind:'sst',index:0,status:'ready',startedAt:200000,deadline:null,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null],serverNow:200000});
  h.context.reply=fresh;
  const button={disabled:false};
  await h.hooks.reattempt(q.id,button);
  assert.equal(button.disabled,true);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/attempts')).length,1);
  const request=h.requests[0];
  assert.equal(request.body.testId,q.id);
  assert.notEqual(request.body.id,'old-id');
  assert.equal(h.hooks.current().id,'new-id');
  assert.equal(h.hooks.current().status,'ready');
  assert.equal(h.nodes.get('audio-start').textContent,'Play');
  assert(h.nodes.get('audio-skip'));
  const originalFetch=h.context.fetch,active={...fresh,status:'active',deadline:700000};
  h.context.fetch=async(url,options)=>{
    if(url.endsWith('/begin'))return {ok:true,json:async()=>active};
    if(url.endsWith('/answer')){const body=JSON.parse(options.body);return {ok:true,json:async()=>({...active,revisions:[body.revision],answers:[body.text]})};}
    return originalFetch(url,options);
  };
  await h.nodes.get('audio-skip').onclick();await flush();
  assert.equal(h.recordings[0].plays,0);
  assert.equal(h.hooks.current().status,'active');
  assert.equal(h.nodes.get('next').disabled,false);
  assert.equal(h.memory.get('ipt-listening-skip-audio:tester:new-id:done'),'1');
});

test('Integrated audio advances to each new recording and ignores late events from the previous question',async()=>{
  const h=harness();open(h,attempt(3));
  assert.match(h.recordings[0].src,/wm1-sst/);
  await h.countdown();await flush();assert.equal(h.recordings[0].plays,1);
  const first=h.recordings[0], lateEnd=first.onended;
  first.currentTime=80;first.ended=true;first.onended();await flush();
  const next=attempt(4);open(h,next);
  assert(first.paused);assert.equal(h.recordings.length,2);
  assert.match(h.recordings[1].src,/wm1-wfd1/);assert.equal(h.recordings[1].currentTime,0);
  lateEnd();await h.countdown();await flush();
  assert.equal(h.recordings[1].plays,1);
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
  open(h,attempt(5));assert.match(h.recordings[2].src,/wm1-wfd2/);
});

test('Refresh resumes the current question from server progress without inheriting the previous recording',()=>{
  const h=harness(), a=attempt(5);
  a.playback[5]={position:3,finished:false};
  h.memory.set('ipt-writing-lab:tester:test-id',JSON.stringify({index:4,audioTime:75,audioFinished:true}));
  open(h,a);assert.equal(h.recordings[0].currentTime,3);
  assert.equal(h.nodes.get('audio-start').textContent,'Continue recording');
  assert.equal([...h.intervals.values()].filter(t=>t.ms===1000).length,0);
  const finished=harness(), b=attempt(6);b.playback[6]={position:7,finished:true};open(finished,b);
  assert(finished.nodes.get('audio-start').classes.has('hidden'));
  assert.equal(finished.recordings[0].plays,0);
});

test('SST retries a failed load in one click and starts its timer only after playback begins',async()=>{
  const h=harness({audioReadyState:1}), a=attempt(3);
  Object.assign(a,{kind:'sst',testId:'sst-test',status:'ready',deadline:null,mode:'practice'});
  open(h,a);
  const player=h.recordings[0], button=h.nodes.get('audio-start');
  player.onloadedmetadata();
  assert.equal(button.disabled,false);
  assert.equal(h.requests.length,0);
  player.error={code:2};player.onerror();
  assert.equal(button.textContent,'Retry audio');
  assert.equal(h.hooks.current().status,'ready');
  assert.equal(h.requests.length,0);
  let allowPlayback;
  player.play=()=>{player.plays++;return new Promise(resolve=>{allowPlayback=()=>{player.paused=false;resolve();};});};
  const clicked=button.onclick();assert.equal(player.loads,1);
  assert.equal(player.plays,1,'Retry requests playback within the same user gesture');
  player.readyState=4;player.oncanplay();
  assert.equal(button.disabled,true);
  assert.equal(h.requests.length,0);
  h.context.reply={...a,status:'active',deadline:700000};
  h.context.replyOnce=true;
  allowPlayback();await clicked;await flush();
  assert.equal(player.plays,1);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
  player.currentTime=80;player.ended=true;player.onended();await flush();
  assert(button.classes.has('hidden'));
  assert(h.requests.some(r=>r.body?.playback?.finished && r.body.playback.position===80));
});

test('A zero-second completion from the old silent fallback does not lock a recording',async()=>{
  const h=harness(), a=attempt(3);
  a.playback[3]={position:0,finished:true};
  h.memory.set('ipt-writing-lab:tester:test-id',JSON.stringify({index:3,audioTime:0,audioFinished:true}));
  open(h,a);await h.countdown();await flush();
  assert.equal(h.recordings[0].plays,1);
  assert.equal(h.nodes.get('audio-status').textContent,'Playing…');
  assert(h.requests.some(r=>r.body?.playback?.finished===false));
});

test('Backgrounding or expiry cancels a queued recording without resetting the shared timer',async()=>{
  const h=harness();open(h,attempt(4));h.document.hidden=true;h.document.events.visibilitychange();await flush();
  await h.countdown();assert.equal(h.recordings[0].plays,0);
  const expiry=harness(), a=attempt(4);a.deadline=102000;open(expiry,a);
  const finished={...a,status:'submitted',deadline:null,questions:bank.mocks[0].questions,results:bank.mocks[0].questions.map(q=>({total:0,maximum:report.maximumFor(q),maxima:{content:report.maximumFor(q)},scores:{content:0},feedback:{},strengths:[],improvements:[],errors:[]}))};
  expiry.context.reply=finished;expiry.setNow(102001);await expiry.hooks.tick();await expiry.countdown();
  assert.equal(expiry.recordings[0].plays,0);
  assert.match(expiry.nodes.get('lab').innerHTML,/<strong>10<\/strong><small>\/90/);
});

test('Results render pending and completed task scores out of 90 with safe dictation feedback',()=>{
  const h=harness(), a=attempt(6);a.status='submitted';a.questions=structuredClone(bank.mocks[0].questions);
  a.results=a.questions.map(q=>({total:report.maximumFor(q),maximum:report.maximumFor(q),maxima:{content:report.maximumFor(q)},scores:{content:report.maximumFor(q)},feedback:{content:'Complete'},strengths:[],improvements:[],errors:[]}));
  a.results[4].wordFeedback=[{word:'<script>bad</script>',correct:false}];
  open(h,a);const html=h.nodes.get('lab').innerHTML;
  assert.match(html,/<strong>90<\/strong><small>\/90/);assert.match(html,/Write from Dictation/);
  assert.match(html,/Correct sentence/);assert.match(html,/&lt;script&gt;bad&lt;\/script&gt;/);
  assert.doesNotMatch(html,/<script>bad/);
});

test('SST Next saves the outgoing draft and starts fresh without overwriting a neighbouring draft',async()=>{
  const h=harness();h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation:[]});
  const first=attempt(0);Object.assign(first,{id:'first',kind:'sst',testId:bank.spoken[0].id,questions:[bank.spoken[0]],answers:[''],revisions:[0],completed:[null],results:[null],playback:[null]});
  const second=structuredClone(first);Object.assign(second,{id:'second',testId:bank.spoken[1].id,questions:[bank.spoken[1]],answers:['Saved second response']});
  h.context.fetch=async(url,opts={})=>{h.requests.push({url,opts});let value;
    if(url.endsWith('/answer')){const body=JSON.parse(opts.body),current=url.includes('/first/')?first:second;current.answers[0]=body.text;current.revisions[0]=body.revision;value=current;}
    else if(url.endsWith('/attempts')&&opts.method==='POST')value={...second,id:JSON.parse(opts.body).id,answers:['']};
    else if(url.endsWith('/attempts'))value=[{id:'second',testId:second.testId,startedAt:1}];
    else value=second;
    return {ok:true,json:async()=>structuredClone(value)};
  };
  open(h,first);h.hooks.setContext({type:'sst',queue:bank.spoken.map(q=>q.id)});h.nodes.get('answer').value='Keep my first response';
  await h.hooks.movePractice(1,{disabled:false,isConnected:false});
  assert.equal(first.answers[0],'Keep my first response');assert.notEqual(h.hooks.current().id,'second');
  assert.equal(h.nodes.get('answer').value,'');assert.equal(second.answers[0],'Saved second response');
  assert.equal(h.requests.filter(r=>r.url.endsWith('/attempts')&&r.opts.method==='POST').length,1);
});
test('Dictation catalogue puts 33 labelled predictions before the previous 56 questions',async()=>{
 const h=harness();
 const previous=[...new Map([...bank.mocks.flatMap(m=>m.questions.filter(q=>q.type==='wfd')),...bank.dictation].map(q=>[q.id,q])).values()];
 const predictionRows=predictions.wfd.slice(0,33).map(q=>({id:q.id,minutes:q.minutes,prediction:true}));
 const dictation=[...predictionRows,...previous.map(q=>({id:q.id,minutes:q.minutes,prediction:false}))];
 h.hooks.setCatalog({mocks:[],spoken:bank.spoken,dictation});await h.hooks.hub('wfd');
 let html=h.nodes.get('lab').innerHTML;
 assert.equal((html.match(/data-start=/g)||[]).length,12);assert.match(html,/Question 1</);assert.equal((html.match(/>Prediction</g)||[]).length,12);
 assert.match(html,/pred26-user-wfd-01/);assert.doesNotMatch(html,/estimate|scoring|raw marks|How the/);
 await h.nodes.get('lab').events.click({target:{closest:()=>({disabled:false,dataset:{libraryPage:'2'}})}});
 html=h.nodes.get('lab').innerHTML;
 assert.equal((html.match(/data-start=/g)||[]).length,12);assert.match(html,/Question 33</);assert.equal((html.match(/>Prediction</g)||[]).length,9);
 assert.match(html,new RegExp(previous[0].id));
 await h.nodes.get('lab').events.click({target:{closest:()=>({disabled:false,dataset:{libraryPage:'7'}})}});
 html=h.nodes.get('lab').innerHTML;
 assert.equal((html.match(/data-start=/g)||[]).length,5);assert.match(html,/Question 89</);assert.doesNotMatch(html,/>Prediction</);
});


test('Writing Lab prefers the sessionStorage login token before stale localStorage auth', () => {
  assert.match(client, /sessionStorage\.getItem\('pte_session_token'\)/);
  const sessionIndex=client.indexOf("sessionStorage.getItem('pte_session_token')");
  const localIndex=client.indexOf("storage.get('pte_session_token')");
  assert(sessionIndex >= 0 && localIndex > sessionIndex);
});


test('Writing Lab result UI exposes practice scores only', () => {
  assert.match(client, /<h2>Practice score<\/h2>/);
  assert.match(client, /<small> \/ 90<\/small>/);
  assert.doesNotMatch(client, /Native practice result/);
  assert.doesNotMatch(client, /<th>Marks<\/th>/);
  assert.doesNotMatch(client, /No marks awarded for this response/);
});


test('Writing Lab question view hides prediction provenance descriptions', () => {
  assert.doesNotMatch(client, /content-provenance/);
  assert.doesNotMatch(client, /Unseen prediction/);
  assert.doesNotMatch(client, /Adapted practice/);
});


test('Writing Lab exposes a direct in-page portal lifecycle API',()=>{
  assert.match(client,/window\.WritingLab=\{/);
  assert.match(client,/leave:suspend/);
  assert.match(client,/async open\(request=\{\}\)/);
  assert.match(client,/const inPortal = !!portalShell/);
});


test('Supported listening practice renders the shared workspace, begins untimed and saves native blank inputs',async()=>{
 const h=harness({studioMode:true,portal:true});
 const source=require('../content/listening-mocks').mocks[0].questions.find(q=>q.type==='lfi');
 h.hooks.setCatalog({mocks:[],spoken:[],dictation:[],listeningPractice:[{id:source.id,type:source.type,minutes:5}]});
 const a=present({id:'studio-attempt',testId:source.id,title:source.title,kind:'lfi',module:'listening',mode:'practice',index:0,status:'ready',startedAt:100000,deadline:null,questions:[source],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
 open(h,a);const html=h.nodes.get('lab').innerHTML;
 assert.match(html,/Listening practice/);assert.doesNotMatch(html,/data-listening-mode=/);assert.match(html,/Check answer/);assert.match(html,/data-practice-move="1"[^>]*>Next<\/button>/);
 const inputs=h.nodes.get('lab').controls.filter(c=>c.dataset.listeningBlank!==undefined);assert.equal(inputs.length,5);assert(inputs.every(i=>i.disabled));
 h.context.reply={...a,status:'active',deadline:null};h.context.replyOnce=true;
 await h.nodes.get('audio-start').onclick();await flush();assert(inputs.every(i=>!i.disabled));
 inputs[0].value='context';inputs[0].events.input();assert.equal(h.nodes.get('answer').value,'["context"]');
 await h.hooks.tick();assert.equal(h.nodes.get('timer').textContent,'Untimed');
 assert.match(h.nodes.get('lab').innerHTML,/id="audio-replay"/);
});

test('Supported WFD allows pause and replay without creating another attempt or resetting the answer',async()=>{
 const h=harness({studioMode:true,portal:true}),q=bank.dictation[0];
 h.hooks.setCatalog({mocks:[],spoken:[],dictation:[q]});
 const a=present({id:'replay-attempt',testId:q.id,title:q.title,kind:'wfd',module:'listening',mode:'practice',index:0,status:'active',startedAt:100000,deadline:null,questions:[q],answers:['Keep this response'],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
 open(h,a);await h.nodes.get('audio-start').onclick();await flush();const player=h.recordings[0];
 player.currentTime=3;await h.nodes.get('audio-start').onclick();assert(player.paused);
 await h.nodes.get('audio-replay').onclick();await flush();assert.equal(player.currentTime,0);assert.equal(h.nodes.get('answer').value,'Keep this response');assert.equal(h.hooks.current().id,'replay-attempt');
 assert.equal(h.requests.filter(r=>r.url.endsWith('/attempts')).length,0);assert.equal(h.hooks.current().deadline,null);
});

test('Explicit exam-style individual listening has no practice hints or replay control',()=>{
 const h=harness({studioMode:true,portal:true}),q=bank.dictation[0];h.hooks.setCatalog({mocks:[],spoken:[],dictation:[q]});
 const a=present({id:'exam-attempt',testId:q.id,title:q.title,kind:'wfd',module:'listening',mode:'exam',index:0,status:'active',startedAt:100000,deadline:220000,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
 open(h,a);assert.doesNotMatch(h.nodes.get('lab').innerHTML,/id="audio-replay"|class="studio-help"|data-listening-mode=/);assert.match(h.nodes.get('lab').innerHTML,/Timed practice/);
});

test('Writing overview renders grounded strengths, priorities and all-question coverage with safe HTML',()=>{
 const h=harness(),a=attempt();a.status='submitted';a.module='writing';
 a.overallFeedback={status:'complete',summary:'Relevant ideas <script>bad()</script>',questionCount:7,unansweredCount:1,
   strengths:[{title:'Clear position',advice:'Your essay states an opinion.',questionIndices:[2]}],
   nextSteps:[{title:'Finish each response',advice:'Leave time for dictation.',questionIndices:[6]}],
   coverage:a.questions.map((q,i)=>({index:i,title:q.title,status:i===6?'unanswered':'reviewed',observation:'Specific observation '+i,quote:i===6?'':'Exact response <text>'}))};
 h.hooks.set(a);const html=h.hooks.overallHTML();
 assert.match(html,/Overall writing feedback/);assert.match(html,/Focus on next/);
 assert.match(html,/Review of all 7 questions · 1 unanswered/);assert.match(html,/href="#review-6"/);
 assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
 for(let i=0;i<7;i++)assert.match(html,new RegExp('Specific observation '+i));
 a.module='listening';h.hooks.set(a);assert.equal(h.hooks.overallHTML(),'');
});

test('Overall feedback refresh preserves individual results and ignores responses after navigation',async()=>{
 const h=harness(),a=attempt();a.status='submitted';a.module='writing';a.results[0]={total:7};h.hooks.set(a);
 h.context.reply={...a,results:[{total:1}],overallFeedback:{status:'complete',summary:'Finished'}};
 await h.hooks.refreshOverall(false);assert.equal(h.hooks.current().results[0].total,7);assert.equal(h.hooks.current().overallFeedback.status,'complete');
 assert.match(h.requests.at(-1).url,/\/attempts\/test-id$/);
 let resolve;h.context.fetch=()=>new Promise(r=>resolve=r);
 const request=h.hooks.refreshOverall(false);await flush();
 const next={...a,id:'other-attempt',overallFeedback:{status:'processing'}};h.hooks.set(next);
 resolve({ok:true,json:async()=>({overallFeedback:{status:'complete',summary:'Old review'}})});await request;
 assert.equal(h.hooks.current().id,'other-attempt');assert.equal(h.hooks.current().overallFeedback.status,'processing');
});

test('A pending writing mock reports progress and only reads its saved assessment',async()=>{
 const h=harness(),a=attempt();a.status='submitted';a.module='writing';a.overallFeedback={status:'unavailable'};h.hooks.set(a);
 assert.match(h.hooks.overallHTML(),/recovery continues automatically/);
 assert.doesNotMatch(h.hooks.overallHTML(),/Retry overall feedback/);
 h.hooks.renderResults();assert.doesNotMatch(h.nodes.get('lab').innerHTML,/Retry assessment|Request a complete assessment/);
 h.context.reply={...a,overallFeedback:{status:'processing'}};await h.hooks.refreshOverall();
 assert.match(h.requests.at(-1).url,/\/attempts\/test-id$/);assert.equal((h.requests.at(-1).method ?? 'GET'),'GET');
 assert.equal(h.requests.filter(r=>r.url.includes('/score/')).length,0);
});

test('Saved Writing and Listening mocks render their integrated skill contributions without rescoring',()=>{
 for(const module of ['writing','listening']){
  const h=harness(),a=attempt();a.status='submitted';a.module=module;
  a.questions=structuredClone(module==='writing'?bank.mocks[0].questions:require('../content/listening-mocks').mocks[0].questions);
  a.answers=a.questions.map(()=>'');
  a.results=a.questions.map(q=>({total:report.maximumFor(q),maximum:report.maximumFor(q),feedback:{content:'Saved assessment.'}}));
  h.hooks.set(a);h.hooks.renderResults();
  const {document}=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML);
  assert.equal(document.querySelector('.ipr-overall strong').textContent,'90');
  const other=[...document.querySelectorAll('[data-contribution-skill]')].map(node=>node.dataset.contributionSkill);
  assert.deepEqual(other,module==='writing'?['listening','reading']:['reading','writing']);
  assert.equal(document.querySelector('[data-contribution-skill="reading"] strong').textContent,module==='writing'?'23':'16');
  if(module==='listening'){
   assert.equal(document.querySelector('[data-contribution-skill="writing"] strong').textContent,'41');
   a.results[a.questions.findIndex(q=>q.type==='sst')].score_provisional=true;h.hooks.renderResults();
   const pending=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML).document;
   assert.equal(pending.querySelector('[data-contribution-skill="writing"] strong').textContent,'Pending');
   assert.equal(pending.querySelector('[data-contribution-skill="reading"] strong').textContent,'16');
  }
  assert.equal(h.requests.filter(r=>r.url.includes('/score/')).length,0);
 }
});

test('Writing results retain the saved overall and feedback without exposing calculation details',()=>{
 const h=harness(),a=attempt();a.status='submitted';a.module='writing';a.questions=structuredClone(bank.mocks[0].questions);
 const texts=['Classical mechanics is sometimes considered as a branch of applied mathematics.','Coursework gives students the chance to thoroughly explore the subject.','In my view the damaged car should be repaired as soon as possible.'];
 texts.forEach((text,i)=>a.questions[i+4].text=text);
 a.results=[8,7,16,9,8,7,12].map((total,i)=>({total,maximum:report.maximumFor(a.questions[i]),maxima:{content:report.maximumFor(a.questions[i])},scores:{content:total},feedback:{content:'Saved feedback.'},reasons:[]}));
 h.hooks.set(a);h.hooks.renderResults();const html=h.nodes.get('lab').innerHTML;
 assert.match(html,/<strong>69<\/strong>/);assert.match(html,/alt="IPT Brisbane"/);
 assert.doesNotMatch(html,/weighted accuracy|mock weight|not calibrated|Weighted Writing/);
 assert.match(html,/data-mock-tab="answers"/);assert.match(html,/data-mock-tab="feedback"/);
 assert(h.nodes.get('overall-feedback').innerHTML.includes('Overall writing feedback'));
 assert.equal(h.requests.filter(r=>r.url.includes('/score/')).length,0);
});

test('NAV-05/08: Listening Next uses queue 8/18/28 and shares history across adjacent moves',async()=>{
 const h=harness({studioMode:true}),base=attempt(0),questions=['8','18','28'].map(id=>({...bank.spoken[0],id,type:'sst',minutes:10}));
 h.hooks.setCatalog({mocks:[],spoken:questions,dictation:[]});
 const make=id=>({...base,id:'attempt-'+id,testId:id,kind:'sst',mode:'practice',status:'ready',questions:[questions.find(q=>q.id===id)],index:0,answers:[''],revisions:[0],completed:[null],results:[null],playback:[null],deadline:null,serverNow:100000});
 const all=questions.map(q=>({...make(q.id),status:'submitted',startedAt:1}));
 h.context.fetch=async(url,options={})=>{
   h.requests.push({url,options});
   if(options.method==='POST'){
     const {id,testId}=JSON.parse(options.body),fresh={...make(testId),id,startedAt:2};
     all.push(fresh);return {ok:true,json:async()=>structuredClone(fresh)};
   }
   return {ok:true,json:async()=>structuredClone(url.endsWith('/attempts')?all:all.find(a=>url.endsWith('/'+a.id)))};
 };
 open(h,make('8'));h.hooks.setContext({type:'sst',queue:['8','18','28'],search:'8',page:2});
 await h.hooks.movePractice(1,{disabled:false});assert.equal(h.hooks.current().testId,'18');
 await h.hooks.movePractice(1,{disabled:false});assert.equal(h.hooks.current().testId,'28');
 await h.hooks.movePractice(1,{disabled:false});assert.equal(h.hooks.current().testId,'28');
 await h.hooks.movePractice(-1,{disabled:false});assert.equal(h.hooks.current().testId,'18');
 assert.equal(h.requests.filter(r=>r.url.endsWith('/attempts')&&r.options.method==='GET').length,1);
 assert.deepEqual(h.requests.filter(r=>r.options?.method==='POST').map(r=>JSON.parse(r.options.body).testId),['18','28']);
 assert.equal(h.hooks.current().id,all[3].id);assert.equal(h.hooks.getContext().page,2);
});

test('All listening tasks advance from feedback to a fresh attempt while retaining the next submission',async()=>{
 for(const kind of ['sst','wfd','lmcma','lfi','hcs','lmcsa','smw','hiw']){
  const h=harness({studioMode:true});
  const source=kind==='sst'?bank.spoken[0]:kind==='wfd'?bank.dictation[0]:require('../content/listening-mocks').mocks[0].questions.find(q=>q.type===kind);
  const questions=['first','next'].map(id=>({...source,id,type:kind}));
  h.hooks.setCatalog({mocks:[],spoken:kind==='sst'?questions:[],dictation:kind==='wfd'?questions:[],listeningPractice:questions});
  const submitted={...attempt(0),kind,id:'old',testId:'next',mode:'practice',status:'submitted',questions:[questions[1]],answers:['Earlier response'],results:[{total:1,maximum:1}]};
  h.hooks.set(submitted);
  h.hooks.set({...submitted,id:'current',testId:'first',questions:[questions[0]]});
  h.hooks.setContext({type:kind,queue:['first','next']});
  h.context.fetch=async(url,opts)=>{
   h.requests.push({url,opts});
   const {id,testId}=JSON.parse(opts.body);
   return {ok:true,json:async()=>({...submitted,id,testId,status:'ready',answers:[''],results:[null],deadline:null,playback:[null],completed:[null],revisions:[0]})};
  };
  await h.hooks.movePractice(1,{disabled:false});
  assert.equal(h.requests.length,1,kind);
  assert.equal(h.requests[0].opts.method,'POST',kind);
  assert.equal(h.hooks.current().testId,'next',kind);
  assert.equal(h.hooks.current().status,'ready',kind);
  assert.notEqual(h.hooks.current().id,'old',kind);
  assert.match(h.nodes.get('lab').innerHTML,/data-listening-feedback="old"/,kind);
 }
});

test('MOCK-06: Double-clicking the final Writing Next sends one saved submission without a routine dialog',async()=>{
 for(const response of ['A final dictated response','']){
  const h=harness(),a=attempt(6);open(h,a);h.nodes.get('answer').value=response;
  let saves=0,release;h.context.fetch=async(url,options)=>{if(url.endsWith('/answer')){saves++;const body=JSON.parse(options.body);a.answers[body.index]=body.text;a.revisions[body.index]=body.revision;await new Promise(resolve=>release=resolve);}return {ok:true,json:async()=>({...structuredClone(a),serverNow:100000})};};
  const first=h.nodes.get('next').onclick(),second=h.nodes.get('next').onclick();await flush();assert.equal(saves,1);assert.equal(h.nodes.get('confirm-dialog').open,undefined);release();await Promise.all([first,second]);assert.equal(h.nodes.get('answer').value,response);
 }
});
test('NAV-16: A queued Writing save is never dispatched under a replacement session',async()=>{
 const h=harness(),a=attempt(0);let session='old';h.context.sessionStorage.getItem=key=>key==='pte_session_token'?session:null;open(h,a);
 let release;h.context.fetch=async(url,options)=>{h.requests.push({url,options});await new Promise(resolve=>release=resolve);return {ok:true,json:async()=>({...structuredClone(a),serverNow:100000})};};
 const first=h.hooks.saveAnswer(false);await flush();const queued=h.hooks.saveAnswer(false);session='new';release();await Promise.all([first,queued]);assert.equal(h.requests.length,1);assert.doesNotMatch(h.nodes.get('save-status').textContent,/Connection issue/);
});

test('Writing and Listening reports poll background results without making browser assessment requests',async()=>{
 for(const module of ['writing','listening']){
  const h=harness(),a=attempt();a.status='submitted';a.module=module;
  const q={id:'saved-question',type:module==='writing'?'essay':'wfd',title:'Saved task',text:'one two',sample:'Sample response.'};
  a.questions=[q];a.answers=['one'];a.results=[null];a.completed=[{}];a.index=0;
  a.impactFeedback={status:'pending',profiles:[]};
  const maximum=report.maximumFor(q),native={total:Math.floor(maximum/2),maximum,maxima:{content:maximum},scores:{content:Math.floor(maximum/2)},feedback:{content:'Check the saved response.'},improvements:[],errors:[]};
  h.context.fetch=async(url,options={})=>{h.requests.push({url});return {ok:true,json:async()=>({...structuredClone(a),results:[native]})};};
  h.hooks.set(a);h.hooks.renderResults();await h.hooks.refreshOverall(false);await flush();
  assert.equal(h.hooks.current().impactFeedback.status,'complete');
  assert.match(h.nodes.get('lab').innerHTML,/Practise next, in this order/);
  assert(!h.nodes.get('lab').innerHTML.includes('is waiting for verified assessments'));
  assert.equal(h.requests.filter(r=>r.url.includes('/score/')).length,0);
  assert.equal(h.requests.filter(r=>!r.url.includes('/score/')).length,1);
 }
});

test('Writing narrative refresh recomputes score priorities in place from current verified marks',async()=>{
 const h=harness(),a=attempt();a.status='submitted';a.module='writing';a.questions=structuredClone(bank.mocks[0].questions);
 a.results=a.questions.map(q=>({total:report.maximumFor(q),maximum:report.maximumFor(q)}));
 h.hooks.set(a);h.hooks.renderResults();
 assert(h.nodes.has('score-impact-feedback'),[...h.nodes.keys()].join(','));
 a.impactFeedback={status:'pending',profiles:[]};
 h.context.reply={...a,overallFeedback:{status:'complete',summary:'Finished',strengths:[],nextSteps:[],coverage:[],questionCount:a.questions.length},impactFeedback:{status:'pending',profiles:[]}};
 await h.hooks.refreshOverall(false);
 assert.equal(h.hooks.current().impactFeedback.status,'complete');
 assert.match(h.nodes.get('score-impact-feedback').innerHTML,/earned all available marks/);
 assert.equal(h.requests.filter(r=>r.url.includes('/score/')).length,0);
});

test('Listening saved feedback never navigates from an empty or wrong-task selection',async()=>{
 for(const context of [{type:'sst',queue:[]},{type:'sst',queue:['other']},{type:'wfd',queue:['one','two']}]){
  const h=harness({studioMode:true}),base=attempt(0),questions=['one','two'].map(id=>({...bank.spoken[0],id,type:'sst'}));
  h.hooks.setCatalog({mocks:[],spoken:questions,dictation:[]});
  open(h,{...base,id:'saved-one',testId:'one',kind:'sst',mode:'practice',status:'submitted',questions:[questions[0]],index:0,answers:['Saved summary'],revisions:[1],completed:[1],results:[null],playback:[null]});
  const reads=h.requests.length;h.hooks.setContext(context);await h.hooks.movePractice(1,{disabled:false});
  assert.equal(h.hooks.current().id,'saved-one');assert.equal(h.requests.length,reads);
 }
});
test('Listening restores an exact saved Dictation by ID without starting playback, a timer, or another attempt',async()=>{
  const h=harness({studioMode:true,portal:true}), q={...bank.dictation[0],title:'Private question title',numberOnly:true,audioUrl:'/saved-dictation.mp3'};
  h.hooks.setCatalog({mocks:[],dictation:[{id:'before',numberOnly:true},q],spoken:[]});
  const saved={id:'older',testId:q.id,kind:'wfd',mode:'practice',status:'submitted',questions:[q],index:0,startedAt:100000,finishedAt:100001,serverNow:100000,
    answers:['Exact older response'],revisions:[1],completed:[{reason:'Submitted'}],results:[{total:3,maximum:report.maximumFor(q)}],playback:[null]};
  h.context.reply=saved;
  await h.hooks.handleRequest({tab:'wfd',testId:q.id,attemptId:saved.id,feedback:true,navigation:true});
  const html=h.nodes.get('lab').innerHTML;
  assert.match(html,/Practice feedback/);assert.match(html,/Write from Dictation · #2/);assert.match(html,/Exact older response/);
  assert.match(html,new RegExp('Task mark 3/'+report.maximumFor(q)));assert.equal((html.match(/Practice score/g)||[]).length,1);
  assert.doesNotMatch(html,/Private question title|id="timer"|id="audio-start"|autoplay/);
  const {document}=require('linkedom').parseHTML(html);
  const [original,scores,feedback]=document.querySelectorAll('.results > :is(.practice-feedback-question,.practice-feedback-scores,.review-card)');
  assert.deepEqual([original,scores,feedback].map(area=>area.querySelector('h3').textContent),['Original question','Scores','Feedback']);
  assert.equal(original.querySelector('audio').getAttribute('src'),q.audioUrl);
  assert.equal(original.textContent.includes(q.text),false);
  assert.match(feedback.textContent,/Your response.*Correct answer/);
  assert.equal(document.querySelector('.practice-feedback-date'),null);
  assert.equal(h.recordings.length,0);
  assert.deepEqual(h.requests.map(request=>request.url),['/api/writing-lab/attempts/older?feedback=1']);
});

test('Listening SST puts the saved audio first and keeps its highlighted transcript and coaching in feedback',()=>{
  const h=harness({studioMode:true,portal:true});
  const q={...bank.spoken[0],audioUrl:'/saved-lecture.mp3',text:'Original saved lecture text.',
    sstIdeas:[{main:'A key idea from the recording',supporting:['A supporting detail']}],sstHighlights:[['saved lecture']]};
  h.hooks.setCatalog({mocks:[],dictation:[],spoken:[q]});
  h.context.window.SstFeedback=require('../public/sst-feedback');
  open(h,{...attempt(0),id:'saved-lecture',testId:q.id,kind:'sst',mode:'practice',status:'submitted',questions:[q],answers:['Retained exact response.'],results:[null],completed:[{reason:'Submitted'}]});
  const {document}=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML);
  const [original,scores,feedback]=document.querySelectorAll('.results > :is(.practice-feedback-question,.practice-feedback-scores,.review-card)');
  assert.deepEqual([original,scores,feedback].map(area=>area.querySelector('h3').textContent),['Original question','Scores','Feedback']);
  assert.equal(original.querySelector('audio').getAttribute('src'),q.audioUrl);
  assert.equal(document.querySelectorAll('.results audio').length,1);
  assert.equal(feedback.querySelector('[data-sst-idea="0"]').textContent,'saved lecture');
  assert.match(feedback.textContent,/Retained exact response.*A key idea from the recording/);
  assert.equal(document.querySelector('.practice-feedback-date'),null);
});

test('Untimed Listening waits for Start and holds the response timer until Skip audio, then retries a failed final save once',async()=>{
  const h=harness({studioMode:true,portal:true}), q={...bank.dictation[0]};
  h.hooks.setCatalog({mocks:[],spoken:[],dictation:[q]});
  const ready=present({id:'ready-clock',testId:q.id,title:q.title,kind:'wfd',mode:'practice',responseClock:true,index:0,status:'ready',startedAt:100000,deadline:null,
    questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
  const active={...ready,status:'active',deadline:105000,serverNow:100000};
  let failures=0;
  h.context.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);h.requests.push({url,body});
    if(url.endsWith('/begin'))return {ok:true,json:async()=>active};
    if(body.next&&failures++===0)return {ok:false,json:async()=>({error:'Fixture offline'})};
    const saved={...active,answers:[body.text],revisions:[body.revision]};
    if(body.next){saved.status='submitted';saved.completed=[{reason:'Time expired'}];}
    return {ok:true,json:async()=>saved};
  };
  open(h,ready);
  assert.equal(h.nodes.get('audio-start').textContent,'Start question');assert.equal(h.nodes.get('audio-skip').disabled,false);
  await h.hooks.tick();assert.equal(h.requests.length,0);assert.equal(h.recordings[0].plays,0);
  await h.nodes.get('audio-start').onclick();assert.equal(h.recordings[0].plays,1);assert.equal(h.nodes.get('answer').disabled,true);assert.equal(h.requests.length,0);
  await h.nodes.get('audio-skip').onclick();await flush();
  assert(h.recordings[0].paused);assert.equal(h.nodes.get('answer').disabled,false);assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
  const editor=h.nodes.get('answer');editor.value='Latest unsent response';editor.events.input();
  h.setNow(105000);await h.hooks.tick();await h.hooks.tick();
  assert.equal(h.requests.filter(r=>r.body.next).length,1);assert.equal(h.nodes.get('next').textContent,'Retry submission');
  assert.equal(h.nodes.get('answer').value,'Latest unsent response');assert(h.nodes.get('answer').readOnly);
  await h.nodes.get('next').onclick();
  assert.deepEqual(h.requests.filter(r=>r.body.next).map(r=>r.body.text),['Latest unsent response','Latest unsent response']);
  assert.equal(h.hooks.current().status,'submitted');
});

for(const kind of ['sst','wfd'])test(kind+' can skip audio before manual Start and reload without starting the clock',async()=>{
  const h=harness({studioMode:true,portal:true}),q=(kind==='sst'?bank.spoken:bank.dictation)[0];
  h.hooks.setCatalog({mocks:[],spoken:kind==='sst'?[q]:[],dictation:kind==='wfd'?[q]:[]});
  const ready=present({id:'preselected-'+kind,testId:q.id,kind,mode:'practice',responseClock:true,index:0,status:'ready',
    startedAt:100000,deadline:null,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
  h.context.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);h.requests.push({url,body});
    const active={...ready,status:'active',deadline:220000,serverNow:100000};
    return {ok:true,json:async()=>url.endsWith('/begin')?active:{...active,revisions:[body.revision]}};
  };
  open(h,ready);
  await h.nodes.get('audio-skip').onclick();
  assert.match(h.nodes.get('audio-status').textContent,/will be skipped/);
  await h.nodes.get('audio-skip').onclick();
  assert.match(h.nodes.get('audio-status').textContent,/Select Start question/);
  await h.nodes.get('audio-skip').onclick();
  open(h,ready);
  assert.match(h.nodes.get('audio-status').textContent,/will be skipped/);
  assert.equal(h.nodes.get('answer').disabled,true);
  assert.equal(h.requests.length,0);
  await h.nodes.get('audio-start').onclick();
  assert.equal(h.recordings[0].plays,0);
  assert.equal(h.nodes.get('answer').disabled,false);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
});

test('Timed SST skips during the existing lead-in without playing or opening the response twice',async()=>{
  const h=harness({studioMode:true,portal:true}),q=bank.spoken[0];
  h.hooks.setCatalog({mocks:[],spoken:[q],dictation:[]});
  const ready=present({id:'skip-lead-in',testId:q.id,kind:'sst',mode:'practice',timedPractice:true,responseClock:true,index:0,status:'ready',
    startedAt:100000,deadline:null,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
  h.context.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);h.requests.push({url,body});
    const active={...ready,status:'active',deadline:220000,serverNow:100000};
    return {ok:true,json:async()=>url.endsWith('/begin')?active:{...active,revisions:[body.revision]}};
  };
  open(h,ready);
  assert.match(h.nodes.get('audio-status').textContent,/starts in 5/);
  const skip=h.nodes.get('audio-skip').onclick;
  await Promise.all([skip(),skip()]);
  assert.equal(h.recordings[0].plays,0);
  assert.equal(h.nodes.get('answer').disabled,false);
  assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
});

test('Listening expiry does not submit again while a manual submission is awaiting its receipt',async()=>{
  const h=harness({studioMode:true,portal:true}),q=bank.dictation[0];
  h.hooks.setCatalog({mocks:[],spoken:[],dictation:[q]});
  const active=present({id:'pending-manual-save',testId:q.id,kind:'wfd',mode:'practice',responseClock:true,index:0,status:'active',
    startedAt:100000,deadline:105000,questions:[q],answers:['Kept answer'],notes:'',revisions:[1],completed:[null],results:[null],playback:[null]});
  let finish;
  const receipt=new Promise(resolve=>{finish=resolve;});
  h.context.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);h.requests.push({url,body});
    if(!body.next)return {ok:true,json:async()=>({...active,revisions:[body.revision]})};
    await receipt;
    return {ok:true,json:async()=>({...active,status:'submitted',answers:[body.text],revisions:[body.revision],completed:[{reason:'Submitted'}]})};
  };
  open(h,active);
  const submission=h.nodes.get('next').onclick();
  await flush();
  h.setNow(105001);await h.hooks.tick();
  assert.equal(h.requests.filter(r=>r.body.next).length,1);
  finish();await submission;
  assert.equal(h.hooks.current().status,'submitted');
  assert.equal(h.requests.filter(r=>r.body.next).length,1);
});

test('HIW saves genuine word selections during audio without opening submission or starting its response timer',async()=>{
  const h=harness({studioMode:true,portal:true});
  const q=require('../content/listening-mocks').mocks[0].questions.find(question=>question.type==='hiw');
  h.hooks.setCatalog({mocks:[],spoken:[],dictation:[],listeningPractice:[q]});
  const ready=present({id:'hiw-prompt',testId:q.id,kind:'hiw',module:'listening',mode:'practice',responseClock:true,index:0,status:'ready',startedAt:100000,deadline:null,
    questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});
  h.context.fetch=async(url,options)=>{
    const body=JSON.parse(options.body);h.requests.push({url,body});
    if(url.endsWith('/begin'))return {ok:true,json:async()=>({...ready,status:'active',answers:[''],revisions:[0],deadline:220000,serverNow:100000})};
    const current=h.hooks.current();
    return {ok:true,json:async()=>({...current,answers:[body.text],revisions:[body.revision],serverNow:100000})};
  };
  open(h,ready);
  const words=h.nodes.get('lab').controls.filter(node=>node.dataset.listeningWord!==undefined);
  assert(words.every(node=>node.disabled));
  await h.nodes.get('audio-start').onclick();
  assert.equal(h.recordings[0].paused,false);assert.equal(h.hooks.current().status,'ready');assert.equal(h.nodes.get('next').disabled,true);
  assert(words.every(node=>!node.disabled));
  words[1].events.click();words[4].events.click();assert.equal(h.nodes.get('answer').value,'[1,4]');
  assert.equal(words[1].getAttribute('aria-pressed'),'true');
  await h.hooks.saveAnswer(false);
  assert(h.requests.every(request=>request.url.endsWith('/answer')&&request.body.next===false));
  assert.equal(h.requests.at(-1).body.text,'[1,4]');
  assert.equal(h.hooks.current().deadline,null);
  await h.recordings[0].onended();await flush();
  assert.equal(h.hooks.current().status,'active');assert.equal(h.hooks.current().answers[0],'[1,4]');
  assert.equal(h.nodes.get('next').disabled,false);assert.equal(h.requests.filter(r=>r.url.endsWith('/begin')).length,1);
});

test('Volume remains available on silent questions and applies to current and subsequent mock audio',()=>{
 const h=harness();open(h,attempt(3));const audio=h.recordings.at(-1),deadline=h.hooks.current().deadline;
 const slider=h.nodes.get('audio-volume');assert(slider);slider.value='0.4';slider.oninput({target:slider});
 assert.equal(audio.volume,0.4);assert.equal(h.memory.get('ipt-exam-volume'),'0.4');assert.equal(h.hooks.current().deadline,deadline);
 open(h,attempt(0));assert(h.nodes.get('audio-volume'));assert.match(h.nodes.get('lab').innerHTML,/id="audio-volume"[^>]*value="0.4"/);
 open(h,attempt(4));assert.equal(h.recordings.at(-1).volume,0.4);
});

for(const type of ['sst','wfd','lmcma','lfi','hcs','lmcsa','smw','hiw'])test('Timed Listening '+type+': five-second lead-in survives navigation without changing its answer or deadline',async()=>{
 const h=harness({studioMode:true,portal:true}),source=type==='sst'?bank.spoken[0]:type==='wfd'?bank.dictation[0]:require('../content/listening-mocks').mocks[0].questions.find(q=>q.type===type),q={...source,id:source.id||'fixture-'+type};
 h.hooks.setCatalog({mocks:[],spoken:type==='sst'?[q]:[],dictation:type==='wfd'?[q]:[],listeningPractice:['sst','wfd'].includes(type)?[]:[q]});h.hooks.setContext({type,queue:[q.id],selectedId:q.id});
 const a=present({id:'lead-'+type,testId:q.id,title:q.title,kind:type,module:'listening',mode:'exam',index:0,status:'ready',startedAt:100000,deadline:null,questions:[q],answers:[''],notes:'',revisions:[0],completed:[null],results:[null],playback:[null]});open(h,a);
 assert.match(h.nodes.get('audio-status').textContent,/starts in 5/);assert.equal(h.recordings[0].plays,0);assert.match(h.nodes.get('lab').innerHTML,/Question list/);assert.doesNotMatch(h.nodes.get('lab').innerHTML,/studio-question-library/);
 h.setNow(102000);for(const task of [...h.intervals.values()])if(task.ms===200)await task.fn();await h.hooks.suspend();assert.equal(h.recordings[0].plays,0);
 h.setNow(150000);await h.hooks.handleRequest({tab:type,testId:q.id,requestId:'resume-'+type});assert.match(h.nodes.get('audio-status').textContent,/starts in 3/);
 h.context.reply={...a,status:'active',deadline:750000,serverNow:153000};h.context.replyOnce=true;h.setNow(153000);for(const task of [...h.intervals.values()])if(task.ms===200)await task.fn();await flush();assert.equal(h.recordings[0].plays,1);assert.equal(h.hooks.current().status,'active');assert.equal(h.hooks.current().deadline,750000);
 const deadline=h.hooks.current().deadline;h.nodes.get('answer').value='Saved response';h.recordings[0].currentTime=2;await h.hooks.suspend();assert(h.recordings[0].paused);
 await h.hooks.handleRequest({tab:type,testId:q.id,requestId:'resume-audio-'+type});assert.equal(h.hooks.current().deadline,deadline);assert.equal(h.recordings[0].currentTime,2);assert.equal(h.recordings[0].plays,1);assert.equal(h.nodes.get('answer').value,'Saved response');
});

test('V1.3 distinguishes pending verification from unavailable scores and retains task marks',()=>{
 const h=harness(),a=attempt();
 Object.assign(a,{status:'submitted',module:'writing',writingVersion:'1.3',writingV12Pending:true,
   questions:structuredClone(bank.mocks[0].questions)});
 a.answers=a.questions.map(()=>'');
 a.results=a.questions.map(q=>({total:0,maximum:report.maximumFor(q),feedback:{content:'Saved assessment.'}}));
 h.hooks.set(a);
 for(const failed of [false,true]){
   a.writingV12Pending=!failed;
   a.writingV12Fallback=failed;
   h.hooks.renderResults();
   const doc=require('linkedom').parseHTML(h.nodes.get('lab').innerHTML).document;
   assert.equal(doc.querySelector('.ipr-overall strong').textContent,failed?'Unavailable':'Pending');
   const tasks=[...doc.querySelectorAll('.task-score strong')];
   assert.equal(tasks.length,4);
   for(const task of tasks)assert.match(task.textContent,/^Rubric marks: 0 \/ [0-9]+$/);
 }
});

test('Writing preparation displays catalogue counts and defers server creation through fullscreen',async()=>{
  const h=harness({portal:true});
  const mock={id:'writing-special',title:'Writing Special',minutes:24,tasks:[
    {type:'essay',label:'Write Essay',count:1},{type:'wfd',label:'Write from Dictation',count:3,shared:true}
  ]};
  let step,allow,cleaned=0;
  h.context.window.IPTPrep={mount:(root,options)=>{step=options;return ()=>cleaned++;}};
  h.context.window.PortalExamMode={prepare:()=>new Promise(resolve=>allow=resolve),set(){}};
  h.hooks.setCatalog({mocks:[mock],spoken:[],dictation:[]});
  h.context.reply=attempt(0);
  await h.hooks.start(mock.id,{disabled:false});
  assert.equal(step.audio,true);
  assert.equal(step.mic,false);
  assert.equal(step.sections[0].seconds,24*60);
  assert.equal(step.sections[0].items['Write from Dictation'],3);
  assert.equal(allow,undefined);
  const starting=step.onStart();
  assert.equal(h.requests.length,0);
  allow(true);
  await starting;
  assert.equal(cleaned,1);
  assert.equal(h.requests.filter(r=>r.url==='/api/writing-lab/attempts').length,1);
  assert.match(h.nodes.get('lab').innerHTML,/--exam-progress:/);
});

test('A finalized Writing report replaces the waiting screen, names skipped answers and stops assessment polling',async()=>{
  const h=harness(),a=attempt();
  a.status='submitted';a.module='writing';a.writingV12Pending=true;
  a.questions=[{type:'essay',title:'Essay',text:'Topic'},{type:'wfd',title:'Dictation',text:'one two'}];
  a.answers=['A saved answer.','one'];a.completed=[{},{}];a.index=1;
  a.results=[null,{total:1,maximum:2,maxima:{content:2},scores:{content:1},feedback:{}}];
  h.hooks.set(a);h.hooks.renderResults();
  const released={...a,writingV12Pending:false,sectionRelease:{skipped:[0],assessedCount:1,questionCount:2,
    report:report.summarize(a.questions.slice(1),a.results.slice(1),a)}};
  h.context.reply=released;
  await h.hooks.refreshOverall();
  const html=h.nodes.get('lab').innerHTML;
  assert.match(html,/1 of 2 questions scored · 1 skipped/);
  assert.match(html,/A saved answer\./);
  assert.match(html,/Skipped\. This question did not affect your score\./);
  assert.doesNotMatch(html,/Assessment pending|Preparing your results|Awaiting feedback|Provisional|estimate/i);
  assert.equal(h.requests.length,1);
  assert.equal([...h.timeouts.values()].filter(timer=>timer.ms===2000||timer.ms===5000).length,0);
});

test('A failed section examiner keeps polling for verified marks even with complete overall feedback',async()=>{
  const h=harness(),a=attempt();
  Object.assign(a,{status:'submitted',module:'writing',writingVersion:'1.3',writingV12Fallback:true,assessmentEndsAt:101200,
    questions:structuredClone(bank.mocks[0].questions),overallFeedback:{status:'complete',summary:'Review text',questionCount:7,strengths:[],nextSteps:[],coverage:[]}});
  a.answers=a.questions.map(()=>'');
  a.results=a.questions.map(q=>({total:0,maximum:report.maximumFor(q),feedback:{content:'Saved assessment.'}}));
  open(h,a);
  assert.match(h.nodes.get('lab').innerHTML,/Preparing your IPT Writing/);
  const timer=[...h.timeouts.values()].find(timer=>timer.ms===1200);
  assert.ok(timer);
  h.context.reply={...a,assessmentEndsAt:undefined,writingV12Fallback:false,sectionRelease:{skipped:[],
    assessedCount:a.questions.length,questionCount:a.questions.length,report:report.summarize(a.questions,a.results,a)}};
  h.setNow(101200);
  await timer.fn();
  assert.match(h.nodes.get('lab').innerHTML,/This score uses the available rubric marks/);
  assert.doesNotMatch(h.nodes.get('lab').innerHTML,/Score unavailable|Preparing your IPT Writing/);
  await h.hooks.refreshOverall();
  assert.equal(h.requests.length,1);
});

test('Standalone SST polling has no request or timer left after one minute',async()=>{
  const h=harness(),q=bank.spoken[0];
  const submitted={...attempt(),kind:'sst',testId:q.id,status:'submitted',questions:[q],answers:[q.sample],assessmentEndsAt:160000,
    completed:[{at:100000,reason:'Submitted'}],results:[null],playback:[null],assessmentStatus:'pending',
    practiceFeedback:{wordCount:55,form:{score:2,maximum:2,reasons:[]},transcriptIdeas:[]}};
  open(h,submitted);
  const requests=[];
  h.context.AbortSignal={timeout:ms=>{requests.push(ms);return {};}};
  h.setNow(159000);
  await [...h.timeouts.values()].find(t=>t.ms===5000).fn();
  assert.deepEqual(requests,[1000]);
  h.setNow(160000);
  await [...h.timeouts.values()].find(t=>t.ms===1000).fn();
  assert.deepEqual(requests,[1000]);
  assert.match(h.nodes.get('scoring-status').textContent,/Your response is saved/);
});

test('Stale provisional results do not reach practice, sectional feedback, or the legacy score card',()=>{
  for(const kind of ['sst','mock']){
    for(const studioMode of [true,false]){
      const h=harness({studioMode}),q=bank.spoken[0];
      if(!studioMode)delete h.context.window.MockReportUI;
      const r={score_provisional:true,total:11,maximum:12,feedback:{content:'Provisional details'},maxima:{content:4},scores:{content:4},
        improvements:['Provisional note'],itemScore90:83,sstV14:{version:'1.4',quality90:83}};
      const a={...attempt(),kind,testId:q.id,module:'listening',status:'submitted',questions:[q],answers:['Original response.'],
        completed:[{reason:'Submitted'}],results:[r],assessmentStatus:'pending',
        report:{complete:true,total:11,maximum:12,score90:83}};
      open(h,a);
      const html=h.nodes.get('lab').innerHTML;
      assert.doesNotMatch(html,/Provisional|11\s*\/\s*12|83\s*(?:<small>)?\s*\/\s*90|Score null|estimate/i);
      assert.match(html,/Original response\./);
      assert.equal(h.hooks.current().results[0],null);
    }
  }
});
