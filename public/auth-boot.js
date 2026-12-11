(function(){
'use strict';
const PROD='https://swt.up.railway.app';
const API=location.protocol==='file:'?PROD:'';
let generation=0;const pending=new Map();
function begin(kind){if(pending.has(kind))return null;const controller=new AbortController(),job={kind,generation,controller};job.timer=setTimeout(()=>controller.abort(),20000);pending.set(kind,job);return job;}
const current=job=>job.generation===generation&&pending.get(job.kind)===job;
function finish(job){clearTimeout(job.timer);if(pending.get(job.kind)===job)pending.delete(job.kind);}
function cancel(){generation++;for(const job of pending.values()){job.controller.abort();clearTimeout(job.timer);}pending.clear();}
function store(key,value){try{localStorage.setItem(key,value);try{sessionStorage.removeItem(key);}catch(_){}return;}catch(_){try{sessionStorage.setItem(key,value);}catch(__){}}}
function error(id,msg){const el=document.getElementById(id);if(el){el.textContent=msg;el.classList.add('show');}}
function clear(id){document.getElementById(id)?.classList.remove('show');}
const renewalKey = 'pte_login_renewal';
function takeRenewalReminder(token) {
  let fromHistory;
  let fromStorage;
  try {
    const { [renewalKey]: pending, ...state } = history.state || {};
    if (pending) {
      history.replaceState(state, '');
      fromHistory = pending;
    }
  } catch (_) { /* A reminder must be cleared before it can be shown. */ }
  try {
    const stored = sessionStorage.getItem(renewalKey);
    sessionStorage.removeItem(renewalKey);
    fromStorage = JSON.parse(stored);
  } catch (_) { /* The login may have used the history entry instead. */ }
  return [fromHistory, fromStorage].find(pending => pending && pending.token === token)?.reminder;
}
function queueRenewalReminder(token, reminder) {
  takeRenewalReminder();
  if (!reminder) return;
  const pending = { token, reminder };
  try {
    sessionStorage.setItem(renewalKey, JSON.stringify(pending));
  } catch (_) {
    // The current history entry survives sign-in's reload and stays in this tab.
    try { history.replaceState({ ...history.state, [renewalKey]: pending }, ''); }
    catch (_) { /* Keep sign-in available if both handoffs are unavailable. */ }
  }
}
async function login(ev){
  ev.preventDefault();const job=begin('login');if(!job)return;
  const u=document.getElementById('loginUsername')?.value.trim()||'',password=document.getElementById('loginPassword')?.value||'',btn=document.getElementById('loginSubmitBtn');
  clear('loginError');if(btn){btn.disabled=true;btn.textContent='Signing in…';}
  try{
    const r=await fetch(API+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},signal:job.controller.signal,body:JSON.stringify({username:u,password})});
    const d=await r.json().catch(()=>({}));if(!current(job))return;if(!r.ok||!d.success||!d.token)throw new Error(d.error||'Unable to sign in. Please try again.');
    const uid=String(d.user?.username||u).trim().toLowerCase();store('pte_user_id',uid);store('pte_session_token',d.token);
    queueRenewalReminder(d.token, d.renewalReminder);
    const pw=document.getElementById('loginPassword');if(pw)pw.value='';if(btn)btn.textContent='Signed in · Loading workspace…';
    if(typeof window.enterApp==='function')location.reload();
  }catch(e){if(current(job)){error('loginError',e.name==='AbortError'?'Sign-in timed out. Please retry.':e.message||'Connection error. Try again.');if(btn){btn.disabled=false;btn.textContent='Sign in';}}}finally{finish(job);}
}
async function requestReset(ev){
  ev.preventDefault();const job=begin('reset-request');if(!job)return;const identifier=document.getElementById('forgotUsername')?.value.trim()||'',btn=document.getElementById('forgotStep1Btn');
  clear('forgotPasswordError');if(btn){btn.disabled=true;btn.textContent='Sending…';}
  try{const response=await fetch(API+'/api/auth/email-reset/request',{method:'POST',headers:{'Content-Type':'application/json'},signal:job.controller.signal,body:JSON.stringify({identifier})});if(!current(job))return;if(!response.ok)throw Error('Reset service unavailable.');const note=document.getElementById('forgotPasswordNotice');if(note)note.textContent='If your details match an account, check your email shortly. If nothing arrives, contact IPT Brisbane.';}
  catch(_){if(current(job))error('forgotPasswordError','Unable to request a reset right now. Please try again.');}
  finally{const active=current(job);finish(job);if(active&&btn){btn.disabled=false;btn.textContent='Email reset link';}}
}
async function completeReset(ev){
  ev.preventDefault();const token=new URLSearchParams(location.search).get('reset')||'',password=document.getElementById('emailResetPassword')?.value||'',confirmPassword=document.getElementById('emailResetConfirm')?.value||'',status=document.getElementById('emailResetStatus');
  if(password.length<8){if(status)status.textContent='Use at least 8 characters.';return;}if(password!==confirmPassword){if(status)status.textContent='Passwords do not match.';return;}
  const job=begin('reset-complete');if(!job)return;
  const button=document.getElementById('emailResetSubmit');if(button)button.disabled=true;
  try{
    const r=await fetch(API+'/api/auth/email-reset/complete',{method:'POST',headers:{'Content-Type':'application/json'},signal:job.controller.signal,body:JSON.stringify({token,newPassword:password})}),d=await r.json().catch(()=>({}));
    if(!current(job))return;
    if(!r.ok||!d.success)throw new Error(d.error||'Reset link is invalid or expired.');
    history.replaceState({},document.title,location.pathname+location.hash);document.getElementById('emailResetForm')?.remove();document.getElementById('loginForm').style.display='block';error('loginError','Password updated. Sign in with your new password.');
  }catch(e){if(current(job)&&status)status.textContent=e.name==='AbortError'?'The request timed out. Please retry.':e.message;}finally{const active=current(job);finish(job);if(active&&button)button.disabled=false;}
}
function installResetForm(){
  if(!new URLSearchParams(location.search).get('reset'))return;
  for(const id of ['loginForm','registerForm','forgotPasswordForm']){const el=document.getElementById(id);if(el)el.style.display='none';}
  const card=document.querySelector('.login-card');if(!card)return;const wrap=document.createElement('div');wrap.id='emailResetForm';
  wrap.innerHTML='<h2 class="login-title">Choose a new password</h2><p class="login-sub">Use at least 8 characters.</p><form id="emailResetCompleteForm"><div class="login-field"><label for="emailResetPassword">New password</label><input type="password" id="emailResetPassword" autocomplete="new-password" minlength="8" required></div><div class="login-field"><label for="emailResetConfirm">Confirm new password</label><input type="password" id="emailResetConfirm" autocomplete="new-password" minlength="8" required></div><p id="emailResetStatus" class="login-error show" role="status"></p><button id="emailResetSubmit" class="login-submit" type="submit">Update password</button></form>';
  card.appendChild(wrap);wrap.querySelector('form').addEventListener('submit',completeReset);
}
function toggleForgot(show){
  const login=document.getElementById('loginForm'),register=document.getElementById('registerForm'),forgot=document.getElementById('forgotPasswordForm');
  if(!login||!forgot)return;
  login.style.display=show?'none':'block';if(register)register.style.display='none';forgot.style.display=show?'block':'none';
  clear('loginError');clear('forgotPasswordError');
  if(show)document.getElementById('forgotUsername')?.focus();
}
function install(){document.getElementById('loginSubmitForm')?.addEventListener('submit',login);document.getElementById('emailResetRequestForm')?.addEventListener('submit',requestReset);installResetForm();}
window.toggleForgotPasswordMode=toggleForgot;
window.PortalAuthBoot={login,requestReset,completeReset,toggleForgot,cancel,takeRenewalReminder};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',install,{once:true});else install();
})();