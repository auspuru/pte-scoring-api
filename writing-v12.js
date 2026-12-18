'use strict';
const {compare} = require('./writing-shadow-runner');
const {createExaminer} = require('./writing-shadow-examiner');

// The worker owns the durable claim. Never call a provider from a report read.
async function evaluate(attempt, examine) {
  if (attempt?.writingV12Enabled !== true || attempt.writingV12 || attempt.writingV12Fallback) return null;
  if (!examine && !process.env.OPENAI_API_KEY) return null;
  const v13=attempt.writingVersion==='1.3';
  const start=Date.now();
  try {
    const {v12,items,components,audit} = await compare(attempt, examine || createExaminer({apiKey:process.env.OPENAI_API_KEY,v13,deadline:attempt.writingV12Claim?.expiresAt}));
    if (!Number.isInteger(v12.display) || v12.display < 10 || v12.display > 90 ||
        items.some(({quality90})=>!Number.isFinite(quality90)||quality90<0||quality90>90)) return null;
    const score=v13 ? require('./writing-v13').sectionScore(v12.raw,components[0].W) : v12;
    if(process.env.IPT_WRITING_DIAGNOSTICS==='1') {
      require('./writing-diagnostics').logEstimate(v13?'1.3':'1.2',score);
    }
    if(v13) console.info('[writing-v13]',JSON.stringify({durationMs:Date.now()-start,
      calls:audit.flatMap(a=>a.usage||[]).map(({task,durationMs,inputTokens,outputTokens,reasoningTokens})=>
        ({task,durationMs,inputTokens,outputTokens,reasoningTokens}))}));
    return {version:v13?'1.3':'1.2',score90:score.display,items:items.map(({index,quality90})=>({index,quality90}))};
  } catch (error) {
    if(v13) console.warn('[writing-v13]',JSON.stringify({durationMs:Date.now()-start,
      failure:error.outputLimit?'token_limit':error.uncertain?'connection':error.status===429?'rate_limit':'validation_or_provider'}));
    console.warn('[writing-v12] Unable to verify both assessment passes');
    return null;
  }
}
module.exports={evaluate};
