'use strict';
const VERSION='holistic-delivery-v3';
const isHolistic=policy=>policy===VERSION||policy==='holistic-delivery-v2';
const cutoffs={
  pronunciation:[95.5,89,78,66.5,40],
  fluency:[94.5,87,78,66.5,40]
};
function midpoint(name,raw){
  return cutoffs[name].filter(cutoff=>raw>=cutoff).length;
}

// Each recording contributes one pitch span. Pool counts for sustained
// emphasis so a short phrase cannot outweigh an entire long answer.
function adjustment(reviews,policy){
  if(!isHolistic(policy))return 0;
  const rows=reviews.filter(review=>review?.version===policy).map(review=>review.holistic)
    .filter(row=>Number.isFinite(row?.span)&&row.span>=0&&row.span<=36);
  if(!rows.length)return 0;
  const spans=rows.map(row=>row.span).sort((a,b)=>a-b);
  const median=(spans[Math.floor((spans.length-1)/2)]+spans[Math.floor(spans.length/2)])/2;
  const eligible=rows.filter(row=>row.eligible===true&&row.long===true&&typeof row.consistent==='boolean'&&
    Number.isInteger(row.targets)&&row.targets>0&&
    Number.isInteger(row.loud)&&row.loud>=0&&row.loud<=row.targets);
  if(eligible.length<2)return 0;
  const loud=eligible.reduce((sum,row)=>sum+row.loud,0);
  const targets=eligible.reduce((sum,row)=>sum+row.targets,0);
  const limited=median<5.5&&loud/targets<.25;
  const consistent=eligible.filter(row=>row.consistent).length>=eligible.length/2;
  return (consistent?4:0)-(limited?4:0)-1;
}
module.exports={VERSION,isHolistic,midpoint,adjustment};
