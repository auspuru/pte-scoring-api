'use strict';

// Read-only diagnostics. Never infer the current policy from an older report,
// or include account identifiers, question content or submitted answers.
function logEstimate(version,score,emit=console.info) {
  try {
    if (!Number.isFinite(score.raw) || !Number.isInteger(score.display)) return;
    emit('[writing-estimate]',JSON.stringify({version,unrounded:score.raw,display:score.display}));
  } catch { /* Diagnostics cannot interrupt a result. */ }
}
function logWeighted(summary,emit=console.info) {
  try {
    const {weighting,byType,complete,score90}=summary;
    if (!complete || !Number.isInteger(score90) || !(weighting.weightTotal>0) ||
        !byType.length || byType.some(g=>!Number.isFinite(g.maximum) || g.maximum<=0 ||
        !Number.isFinite(g.total) || g.total<0 || g.total>g.maximum)) return;
    // Preserve the exact arithmetic order used before rounding in writing-lab-report.
    const ratio=byType.reduce((sum,g)=>sum+g.weight*g.total/g.maximum,0)/weighting.weightTotal;
    if (!Number.isFinite(ratio) || ratio<0 || ratio>1) return;
    const wfd=byType.find(g=>g.type==='wfd');
    emit('[writing-estimate]',JSON.stringify({version:weighting.version,ratio,
      unrounded:10+80*ratio,display:score90,activeWeight:weighting.weightTotal,
      dictationWords:wfd?.maximum??0,
      pointsPerWord:wfd ? 80*wfd.weight/weighting.weightTotal/wfd.maximum : null}));
  } catch { /* Diagnostics cannot interrupt a result. */ }
}
module.exports={logWeighted,logEstimate};
