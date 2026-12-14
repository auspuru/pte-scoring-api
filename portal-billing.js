'use strict';
const {randomUUID,randomBytes}=require('node:crypto');
const Security=require('./account-security');
const Email=require('./account-email');
const Access=require('./portal-access');
const plans=new Map([['week',[5000,'1 week']],['fortnight',[7000,'2 weeks']],['month',[11000,'1 month']]]);
const today=()=>new Date(Date.now()+36000000).toISOString().slice(0,10);
function expiry(plan,previous,day=today()){
  const start=new Date(day+'T00:00:00Z');
  if(previous>=day)start.setTime(Date.parse(previous)+86400000);
  if(plan==='month'){
    const date=start.getUTCDate();
    start.setUTCMonth(start.getUTCMonth()+1,1);
    const last=new Date(Date.UTC(start.getUTCFullYear(),start.getUTCMonth()+1,0)).getUTCDate();
    start.setUTCDate(Math.min(date-1,last));
  }else start.setUTCDate(start.getUTCDate()+(plan==='week'?6:13));
  return start.toISOString().slice(0,10);
}
const schema=`
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS expiry_required boolean NOT NULL DEFAULT false;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS paid_portal boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS portal_orders(
 id uuid PRIMARY KEY, username text NOT NULL, plan text NOT NULL, email text, pw text,
 account_created timestamptz, session_id text UNIQUE, fulfilled date, created timestamptz DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS pending_student ON portal_orders(username) WHERE fulfilled IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS pending_email ON portal_orders(email) WHERE fulfilled IS NULL;`;
async function fulfill(pool,session,invalidate,hashPw){
  if(session.payment_status!=='paid'||session.mode!=='payment'||session.currency!=='aud')return;
  const c=await pool.connect();
  try{
    await c.query('BEGIN');
    const {rows:[order]}=await c.query('SELECT * FROM portal_orders WHERE session_id=$1 FOR UPDATE',[session.id]);
    if(!order||order.fulfilled){await c.query('ROLLBACK');return;}
    const {username,plan,email,pw}=order;
    if(order.id!==session.client_reference_id||plans.get(plan)[0]!==session.amount_total)throw Error('Payment mismatch');
    let previous;
    let welcome;
    if(email){
      // Existing pending orders may have a student-selected password hash.
      const password=pw?null:randomBytes(15).toString('base64url');
      if(password)welcome={username,email,password};
      await Email.lock(c,email);
      await Email.availablePostgres(c,email,username);
      await c.query('INSERT INTO accounts(username,password_hash) VALUES($1,$2)',[username,pw||hashPw(password)]);
      await c.query('INSERT INTO user_data(username,data) VALUES($1,$2)',[username,{email,attempted:[],summaries:{},scores:{},history:{},stats:{totalAttempts:0,averageScore:0}}]);
    }else{
      const {rows:[account]}=await c.query(`SELECT access_expires_on::text AS expiry FROM accounts
        WHERE username=$1 AND NOT blocked AND created_at=(SELECT account_created FROM portal_orders WHERE id=$2)
        AND (access_starts_on IS NULL OR access_starts_on<=$3) FOR UPDATE`,[username,order.id,today()]);
      if(!account?.expiry)throw Error('Account changed');
      previous=account.expiry;
    }
    const end=expiry(plan,previous);
    await c.query('UPDATE accounts SET paid_portal=true,expiry_required=true,access_expires_on=$2 WHERE username=$1',[username,end]);
    await c.query(`INSERT INTO speaking_access(username,enabled) VALUES($1,true)
      ON CONFLICT(username) DO UPDATE SET enabled=true,updated_at=now()`,[username]);
    await c.query('UPDATE portal_orders SET fulfilled=$2,pw=NULL,email=NULL WHERE id=$1',[order.id,end]);
    await c.query('COMMIT');
    invalidate(username);
    if(welcome)return {...welcome,expiresOn:end};
  }catch(error){await c.query('ROLLBACK');throw error;}finally{c.release();}
}
function install(app,{pool,sendWelcome,hashPw,verifyPw,invalidate,initSpeaking,
  stripe=process.env.STRIPE_SECRET_KEY&&require('stripe')(process.env.STRIPE_SECRET_KEY),
  secret=process.env.STRIPE_WEBHOOK_SECRET}){
  app.post('/api/portal/checkout',async(req,res)=>{
    res.set('Cache-Control','no-store');
    const {username,password,email,plan,renew}=req.body||{};
    const error=Security.credentialsError(username,renew===true?password:randomBytes(15).toString('base64url'),{register:renew!==true,email});
    if(error||!plans.has(plan))return res.status(400).json({error:error||'Select a plan.'});
    if(!pool||!stripe||!secret)return res.status(503).json({error:'Online payments are unavailable. Please contact IPT Brisbane.'});
    const uid=username.trim().toLowerCase(),id=randomUUID(),address=renew===true?null:Email.key(email);
    try{
      const {rows:[account]}=await pool.query('SELECT *,access_starts_on::text AS "accessStartsOn" FROM accounts WHERE username=$1',[uid]);
      if(renew===true){
        if(!account||account.blocked||!verifyPw(password,account.password_hash).ok)return res.status(403).json({error:'Check your login details or contact IPT Brisbane.'});
        if(!account.access_expires_on||Access.state(account).status==='scheduled')return res.status(409).json({error:'This account does not need renewal. Contact IPT Brisbane for help.'});
      }else{
        const reserved=(process.env.ADMIN_STAFF_USERS||'').toLowerCase().split(',').map(s=>s.trim());
        if(account||reserved.includes(uid)||(await pool.query('SELECT 1 FROM user_data WHERE username=$1',[uid])).rowCount)
          return res.status(409).json({error:'Username unavailable. Existing students can select Renew.'});
        await Email.availablePostgres(pool,address,uid);
      }
      await initSpeaking();
      await pool.query("DELETE FROM portal_orders WHERE fulfilled IS NULL AND session_id IS NULL AND created<now()-interval '1 hour'");
      await pool.query(`INSERT INTO portal_orders(id,username,plan,email,pw,account_created)
        VALUES($1,$2,$3,$4,$5,(SELECT created_at FROM accounts WHERE username=$2))`,[id,uid,plan,address,null]);
      const [unit_amount,label]=plans.get(plan),origin=Security.resetOrigin(req);
      const session=await stripe.checkout.sessions.create({
        mode:'payment',payment_method_types:['card'],client_reference_id:id,customer_email:address||undefined,
        expires_at:Math.floor(Date.now()/1000)+1860,
        line_items:[{quantity:1,price_data:{currency:'aud',unit_amount,product_data:{name:'IPT Brisbane • Portal only • '+label}}}],
        success_url:origin+'/?portal=paid&order='+id,cancel_url:origin+'/?portal=cancelled'
      });
      await pool.query('UPDATE portal_orders SET session_id=$2 WHERE id=$1',[id,session.id]);
      res.json({url:session.url});
    }catch(e){
      await pool.query('DELETE FROM portal_orders WHERE id=$1 AND session_id IS NULL',[id]).catch(()=>{});
      if(e.code==='EMAIL_IN_USE')return res.status(409).json({error:e.message});
      if(e.code==='23505')return res.status(409).json({error:'Checkout already started. Finish it or retry in 31 minutes.'});
      res.status(503).json({error:'Checkout unavailable. Please contact IPT Brisbane.'});
    }
  });
  app.get('/api/portal/order/:id',async(req,res)=>{
    res.set('Cache-Control','no-store');
    try{
      const {rows:[order]}=await pool.query('SELECT fulfilled::text FROM portal_orders WHERE id=$1',[req.params.id]);
      res.json({expiresOn:order?.fulfilled||null});
    }catch{res.sendStatus(400);}
  });
  app.post('/api/portal/webhook',async(req,res)=>{
    if(!pool||!stripe||!secret)return res.sendStatus(503);
    let event;
    try{event=stripe.webhooks.constructEvent(req.body,req.get('stripe-signature'),secret);}catch{return res.sendStatus(400);}
    const session=event.data.object;
    try{
      if(event.type==='checkout.session.expired')await pool.query('DELETE FROM portal_orders WHERE session_id=$1 AND fulfilled IS NULL',[session.id]);
      if(event.type==='checkout.session.completed'){
        await initSpeaking();
        const student=await fulfill(pool,session,invalidate,hashPw);
        if(student&&!await sendWelcome(student))console.error('Portal welcome email failed',event.id);
      }
      res.sendStatus(200);
    }catch{console.error('Portal payment requires retry',event.id);res.sendStatus(500);}
  });
}
module.exports={install,schema,expiry,fulfill};
