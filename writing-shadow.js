'use strict';

// Private replay only. No provider calls, storage or changes to published results.
const { formFor, gradeDictation } = require('./writing-lab-scoring');
const { needsReview } = require('./public/writing-lab-report');
const weights = {
  swt: [4,1,2,2],
  essay: [6,2,6,6,2,2,2],
  sst: [4,2,2,2,2]
};

function check(ok, reason) {
  if (!ok) throw Object.assign(new Error(reason), {code:'WRITING_SHADOW_HOLD'});
}
function mean(values) {
  check(values.length, 'Missing task type');
  return values.reduce((sum,x)=>sum+x,0)/values.length;
}
function fraction(value) {
  check(Number.isFinite(value) && value>=0 && value<=90, 'Invalid granular score');
  return value/90;
}
function anchor(text,quote) {
  check(typeof quote==='string' && quote.trim() && text.includes(quote), 'Unverified quotation');
}
function assess(type,text,form,rating) {
  const w=weights[type], traits=rating?.traits90;
  check(Array.isArray(traits) && traits.length===w.length, 'Missing trait assessment');
  anchor(text,rating.quote);
  // The replay had full Form on valid responses. Use the actual deterministic
  // fraction for partial Form instead of silently granting full credit.
  const values=w.map((weight,j)=>j===1 ? form : weight*fraction(traits[j]));
  const quality=values[0] ? mean(values)/mean(w) : 0;
  if (type!=='essay') return quality;
  anchor(text,rating.contentQuote);
  const content=fraction(rating.evidenceContent90);
  check(Boolean(content)===Boolean(quality), 'Conflicting essay content gates');
  return (quality+content)/2;
}
function estimate(raw) {
  return {raw,display:Math.round(raw)};
}
function calculate(attempt,passes) {
  const {questions,answers,results}=attempt||{};
  check(Array.isArray(questions) && questions.length, 'Missing questions');
  check(Array.isArray(passes) && passes.length===2 && passes[0]!==passes[1]
    && Array.isArray(passes[0]) && Array.isArray(passes[1]), 'Two assessment passes required');
  let matched=0, possible=0;
  const items=Array.from(questions,(q,index)=>{
    const type=q?.type, answer=answers?.[index], result=results?.[index];
    check(type==='wfd' || Object.hasOwn(weights,type), 'Unknown task');
    check(typeof answer==='string', 'Missing answer');
    check(result && !needsReview(result,q) && !result.error && !result.hold, 'Incomplete or provisional result');
    let fractions;
    if (type==='wfd') {
      const score=gradeDictation(q,answer);
      check(score.maximum>0 && score.total===result.total, 'Invalid dictation reference or result');
      matched+=score.total;
      possible+=score.maximum;
      fractions=Array(2).fill(score.total/score.maximum);
    } else {
      const form=formFor(type,answer).score;
      const gated=!form || !answer.trim() || result.gated || result.scores?.content===0 ||
        (result.scoreGate?.status && result.scoreGate.status!=='valid');
      if (gated) {
        check(result.total===0, 'Conflicting native gate');
        fractions=[0,0];
      } else {
        check(result.total>0, 'Unexplained zero');
        fractions=passes.map(pass=>assess(type,answer,form,pass[index]));
        check(Boolean(fractions[0])===Boolean(fractions[1]), 'Conflicting content gates');
      }
    }
    return {index,type,quality90:90*mean(fractions),passes90:fractions.map(x=>90*x)};
  });
  check(possible>0, 'Missing dictation');
  const W=matched/possible;
  const components=passes.map((_,j)=>{
    const task=type=>mean(items.filter(x=>x.type===type).map(x=>x.passes90[j]/90));
    const S=task('swt'), E=task('essay'), T=task('sst');
    return {S,E,T,W,Q:.33*S**2.75+.26*E**1.25+.19*T+.22*W};
  });
  const base=10+80*mean(components.map(c=>c.Q))**.46;
  const alternative=10+80*Math.cbrt(mean(components.map(c=>Math.min(c.S,c.E,c.T))))*W**.25;
  return {v11:estimate(base),v12:estimate(base+.95*Math.min(4.5,Math.max(0,alternative-base))),
    alternative,components,items};
}
module.exports={calculate};
