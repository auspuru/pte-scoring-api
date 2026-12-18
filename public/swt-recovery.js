// Receipts belong to the signed-in account. The server is the source of
// truth after a reload or a move to another device. Never cache session tokens
// or unfinished answers in a separate browser store.
(function(root,create) {
  if (typeof module==='object' && module.exports) { module.exports=create; return; }
  const client=create({
    session:()=>({owner:currentUserId,token:sessionToken}),
    list:async (token,signal)=>{
      const r=await fetch(API_URL+'/api/swt-assessments',{cache:'no-store',signal,headers:{'x-session-token':token}});
      if(!r.ok) throw Error('Cannot refresh assessments.');
      const {assessments}=await r.json();
      if(!Array.isArray(assessments)) throw Error('Invalid assessment response.');
      return assessments;
    },
    changed:()=>root.dispatchEvent(new CustomEvent('pte:swt-recovery')),
    sync:async()=>{
      // A refresh already in flight may have taken its snapshot before the
      // worker committed. Fetch again after it completes.
      if(practiceRefreshInFlight) await practiceRefreshInFlight;
      return refreshPracticeHistory({force:true});
    },
    retry:row=>{
      if (swtGradingPending || row.passageId!==swtPassageStorageId()) return;
      const passage=swtPassageAt(currentPassageId);
      if (!passage || (row.passageHash && row.passageHash!==passage.passageHash)) {
        return toast('The passage has changed. Your earlier response is still saved.',true);
      }
      return scoreSummary({passageId:row.passageId,passageHash:row.passageHash,
        passageText:passage.text,text:row.text,retryId:row.assessmentId});
    },
    visible:()=>!document.hidden
  });
  root.SwtRecovery=client;
  root.addEventListener('online',client.refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden) client.refresh();});
  root.addEventListener('load',client.ready,{once:true});
})(globalThis,function create({session,list,changed,sync,retry,visible=()=>true,timeout=12000,interval=12000}) {
  let owner,token,rows=[],revision=0,timer,loading,hydrated=false;
  function scope() {
    const next=session();
    if (next.owner!==owner || next.token!==token) {
      clearTimeout(timer);
      owner=next.owner; token=next.token; rows=[]; loading=null; hydrated=false; revision++;
    }
    return !!owner && !!token;
  }
  function schedule(force=false) {
    clearTimeout(timer);
    if (force || rows.some(row=>row.status!=='held')) timer=setTimeout(refresh,interval);
  }
  function refresh() {
    if(!scope() || !visible()) return Promise.resolve(false);
    if(loading) return loading;
    const version=revision;
    const controller=new AbortController();
    const current=()=>scope() && version===revision && !controller.signal.aborted;
    let deadline;
    const fetchRows=async()=>{
      const fresh=await list(token,controller.signal);
      if(!current()) return false;
      // Keep the receipt visible until its replacement is available locally.
      const completed=rows.some(old=>!fresh.some(row=>row.assessmentId===old.assessmentId));
      if(completed && !await sync()) return false;
      if(!current()) return false;
      const updated=JSON.stringify(rows)!==JSON.stringify(fresh);
      rows=fresh; hydrated=true;
      if(updated) changed();
      return true;
    };
    loading=Promise.race([fetchRows(),new Promise(resolve=>{
      deadline=setTimeout(()=>{controller.abort();resolve(false);},timeout);
    })]).catch(()=>false).then(ok=>{
      clearTimeout(deadline);
      if(scope() && revision===version) {
        loading=null;
        schedule(!ok);
      }
      return ok;
    });
    return loading;
  }
  function note(payload,receipt) {
    if(!scope()) return;
    const prior=rows.find(r=>r.assessmentId===receipt.assessmentId);
    const row={passageId:payload.passageId,text:payload.text,createdAt:prior?.createdAt || new Date().toISOString(),
      ...prior,...receipt};
    if(JSON.stringify(prior)===JSON.stringify(row))return;
    revision++; loading=null;
    rows=[row,...rows.filter(r=>r.assessmentId!==row.assessmentId)];
    schedule(); changed();
  }
  return {
    ready:()=>scope() && !hydrated ? refresh() : Promise.resolve(hydrated),
    outstanding:()=>scope() ? rows.slice() : [],
    retry:id=>{
      if(!scope()) return;
      const row=rows.find(r=>r.assessmentId===id);
      if(row?.status==='held' && row.retryable) return retry(row);
    },
    refresh,note,reset:()=>{clearTimeout(timer);owner=token=null;rows=[];revision++;loading=null;hydrated=false;}
  };
});
