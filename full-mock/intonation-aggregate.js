'use strict';
const VERSION='holistic-delivery-v9-4d';
const V3D='holistic-delivery-v8-3d';
const V3C='holistic-delivery-v7-3c';
const V3B='holistic-delivery-v6-3b';
const usesCap=policy=>policy===VERSION||policy===V3D||policy===V3C||policy===V3B;
const PREVIOUS='holistic-delivery-v5-2b';
const usesPhonemes=policy=>usesCap(policy)||policy===PREVIOUS;
const isHolistic=policy=>usesPhonemes(policy)||policy==='holistic-delivery-v3'||policy==='holistic-delivery-v2';
const cutoffs={
  pronunciation:[95.5,89,78,66.5,40],
  fluency:[94.5,87,78,66.5,40]
};
function midpoint(name,raw){
  return cutoffs[name].filter(cutoff=>raw>=cutoff).length;
}

const extended = new Set(['di','rl','sgd','rts']);
const tasks = new Set(['ra','rs',...extended]);
const validScore = x => Number.isFinite(x) && x >= 0 && x <= 100;
const count = x => Number.isSafeInteger(x) && x >= 0;
const sum = (rows,key) => rows.reduce((total,row)=>total+row[key],0);
function mean(rows,key) {
  if (!rows.length || !rows.every(row=>validScore(row[key]))) return null;
  return sum(rows,key)/rows.length;
}

// Only use aggregate evidence from the scored rows provided by the caller.
// Listening therefore sees only its integrated tasks. Never pool practice
// attempts or derive a pronunciation penalty from missing provider fields.
function calibrate(reviews,policy) {
  const result={bonus:0,penalty:0,clarity:0,flags:{}};
  if (!usesPhonemes(policy)) return result;
  const all=reviews.filter(r=>r?.version===policy && Number.isFinite(r.holistic?.span) &&
    r.holistic.span>=0 && r.holistic.span<=36)
    .map(r=>r.holistic.calibration)
    .filter(c=>tasks.has(c?.type) && count(c.words) && c.words>0);
  result.clarity=reviews.filter(r=>r?.version===policy && r.readingGap===true).length;
  const long=all.filter(c=>extended.has(c.type) && c.words>=24);
  const eligible=long.length>=2 && new Set(long.map(c=>c.type)).size>=2;
  // The five-point ramp uses all extended answers. The high-end gate
  // uses the original three-point ramp on longer responses only.
  function ramp(long,maximum,minBreaks){
  const accuracy=mean(long,'accuracy');
  if (accuracy>=94 && long.every(c=>count(c.placed) && count(c.breaks) &&
      c.placed<=c.breaks && Number.isFinite(c.run) && c.run>0)) {
    const total=sum(long,'breaks');
    const runs=long.map(c=>c.run).sort((a,b)=>a-b);
    const mid=Math.floor(runs.length/2);
    const run=(runs[mid]+runs[Math.floor((runs.length-1)/2)])/2;
    if (total>=minBreaks) {
      const placed=sum(long,'placed')/total;
      return Math.round(maximum*Math.max(0,Math.min(1,(placed-.30)/.15,(9-run)/4)));
    }
  }
  return 0;
  }
  result.bonus=ramp(reviews.filter(r=>r?.version===policy).map(r=>r.holistic?.calibration)
    .filter(c=>extended.has(c?.type)),5,1);
  if(!eligible)return result;
  result.highEligible=ramp(long,3,2)>0;
  if (!long.every(c=>count(c.low) && c.low<=c.words && count(c.repeats) &&
      c.repeats<=c.words/2)) return result;
  const words=sum(long,'words');
  const low=sum(long,'low'), repeats=sum(long,'repeats');
  const strength=usesCap(policy)
    ? Math.max(0,Math.min(1,200*repeats/words-1,100*low/words/1.5-1))
    : Number(100*low>=3*words && 100*repeats>=words);
  if(!strength)return result;
  result.strength=strength;
  const endings=mean(all,'ending');
  const rs=mean(all.filter(c=>c.type==='rs'),'accuracy');
  const pron=mean(all,'pron'),prosody=mean(all,'prosody');
  const groups=[...tasks].map(type=>mean(all.filter(c=>c.type===type),'pron')).filter(validScore);
  result.flags={
    endings:endings!==null && endings<87,
    spread:groups.length>=2 && Math.max(...groups)-Math.min(...groups)>5,
    repeatSentence:rs!==null && rs<85,
    prosody:pron!==null && prosody!==null && pron<85 && prosody<80
  };
  result.penalty=strength*(3+Object.values(result.flags).filter(Boolean).length);
  return result;
}

// Each recording contributes one pitch span. Pool counts for sustained
// emphasis so a short phrase cannot outweigh an entire long answer.
// Complete speaking mocks only. Inputs are native content marks and saved
// word measurements, never the combined task totals shown in a report.
function mockCredit(rows,base,policy){
  if(!Array.isArray(rows)||base<=55||(policy===V3D&&base>=90))return 0;
  const seen=new Set();
  let repeat=0,rs=0,content=0,n=0,accuracy=0,placed=0,breaks=0;
  for(const {type,score,review} of rows){
    if(!tasks.has(type)||!Number.isFinite(score)||score<0)return 0;
    seen.add(type);
    if(type==='ra')continue;
    if(type==='rs'){
      if(score>3)return 0;
      repeat+=score;
      rs++;
      continue;
    }
    if(score>6)return 0;
    const c=review?.holistic?.calibration;
    if(review?.version!==policy||c?.type!==type||!validScore(c.accuracy)||
       !count(c.breaks)||!count(c.placed)||c.placed>c.breaks)return 0;
    content+=score;
    n++;
    accuracy+=c.accuracy;
    placed+=c.placed;
    breaks+=c.breaks;
  }
  if(seen.size!==tasks.size||!breaks)return 0;
  const R=100*repeat/(3*rs),C=100*content/(6*n),A=accuracy/n,H=100*placed/breaks;
  const ramp=(value,start,width)=>Math.max(0,Math.min(1,(value-start)/width));
  const weight=ramp(base,55,10)*ramp(R,40,15)*ramp(C,60,15)*ramp(A,85,5)*ramp(H,20,20);
  const amount=Math.max(0,Math.min(15,15+(R-70)/3+.4*(H-50)));
  const candidate=Math.min(90,Math.round(base+amount*weight));
  if(policy===V3D||candidate<76)return candidate-base;

  // Pool word counts across extended answers, as in the calibration replay.
  // Missing emphasis evidence cannot earn a vote. The other two still count.
  let hits=0,targets=0,complete=true;
  for(const {type,review} of rows){
    if(!extended.has(type))continue;
    if(!count(review.hits)||!count(review.targets)||review.hits>review.targets){
      complete=false;
      break;
    }
    hits+=review.hits;
    targets+=review.targets;
  }
  const emphasis=complete&&targets>0&&100*hits>=70*targets;
  const votes=Number(accuracy+1e-9>=93*n)+Number(H>=30)+Number(emphasis);
  return (votes>=2?candidate:Math.min(base,75))-base;
}
function adjustment(reviews,policy,base,rows){
  const calibration=calibrate(reviews,policy);
  const offset=firstPass(reviews,policy,calibration);
  if(!usesPhonemes(policy)||!Number.isFinite(base))return offset;
  const first=Math.max(10,Math.min(90,Math.round(base+offset)));
  const high=calibration.highEligible?Math.min(4,Math.max(0,(first-75)*.4)):0;
  const low=Object.values(calibration.flags).filter(Boolean).length>=3?
    calibration.strength*Math.min(2,Math.max(0,(60-first)*.25)):0;
  const prior=Math.max(10,Math.min(90,Math.round(first+high-low)));
  return offset+prior-first+(policy===VERSION||policy===V3D?mockCredit(rows,prior,policy):0);
}
function firstPass(reviews,policy,calibration){
  if(!isHolistic(policy))return 0;
  const {bonus,penalty,clarity}=calibration;
  const offset=bonus-penalty-clarity;
  const rows=reviews.filter(review=>review?.version===policy).map(review=>review.holistic)
    .filter(row=>Number.isFinite(row?.span)&&row.span>=0&&row.span<=36);
  if(!rows.length)return offset;
  const spans=rows.map(row=>row.span).sort((a,b)=>a-b);
  const median=(spans[Math.floor((spans.length-1)/2)]+spans[Math.floor(spans.length/2)])/2;
  const eligible=rows.filter(row=>row.eligible===true&&row.long===true&&typeof row.consistent==='boolean'&&
    Number.isInteger(row.targets)&&row.targets>0&&
    Number.isInteger(row.loud)&&row.loud>=0&&row.loud<=row.targets);
  if(eligible.length<2)return offset;
  const loud=eligible.reduce((sum,row)=>sum+row.loud,0);
  const targets=eligible.reduce((sum,row)=>sum+row.targets,0);
  const limited=median<5.5&&loud/targets<.25;
  const consistent=eligible.filter(row=>row.consistent).length>=eligible.length/2;
  return offset+(consistent?4:0)-(limited?4:0)-1;
}
// The experiment caps the native pronunciation mark at 2. For a capped
// mark display the highest one-decimal raw value in that band. Never
// overwrite provider evidence, or alter the raw value of a lower band.
function responseRaw(name,raw,policy,review,type,content){
  const row=review?.holistic?.calibration;
  if(!usesCap(policy) || review?.version!==policy || name!=='pronunciation' ||
     !tasks.has(type) || type==='ra' || row?.type!==type ||
     !Number.isInteger(content) || content<1 || content>3 ||
     !validScore(row.accuracy) || row.accuracy===0 || row.accuracy>=86 ||
     !validScore(raw) || midpoint(name,raw)<=2)return raw;
  return cutoffs.pronunciation[2]-.1;
}
module.exports={VERSION,V3D,V3C,V3B,PREVIOUS,usesPhonemes,responseRaw,isHolistic,midpoint,adjustment,calibrate};
