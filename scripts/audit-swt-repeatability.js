'use strict';

// Offline only. A reviewer groups equivalent responses to the same passage
// version in advance. Each array contains independent, uncached observations.
function audit(groups) {
  if (!Array.isArray(groups) || !groups.length) throw Error('Expected groups of equivalent answers');
  return groups.map((runs,index)=>{
    if (!Array.isArray(runs) || runs.length<2) throw Error('Each group needs at least two runs');
    const scores = runs.filter(score=>score!==null);
    if (scores.some(score=>!Number.isInteger(score)||score<1||score>90)) throw Error('Expected /90 scores or null');
    const low = scores.filter(score=>score<85).length;
    const pairs = scores.length*(scores.length-1)/2;
    const splitPairs = low*(scores.length-low);
    return {group:index+1,missing:runs.length-scores.length,confirmed:scores.length,
      spread:pairs ? Math.max(...scores)-Math.min(...scores) : null,
      splitPairs,pairs,crosses85:pairs ? splitPairs>0 : null};
  });
}
if (require.main===module) {
  const report=audit(JSON.parse(require('node:fs').readFileSync(0,'utf8')));
  console.log(JSON.stringify(report,null,2));
  if (report.some(row=>row.missing||row.crosses85)) process.exitCode=1;
}
module.exports={audit};
