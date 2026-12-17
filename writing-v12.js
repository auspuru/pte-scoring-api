'use strict';
const {compare} = require('./writing-shadow-runner');
const {createExaminer} = require('./writing-shadow-examiner');

// The worker owns the durable claim. Never call a provider from a report read.
async function evaluate(attempt, examine) {
  if (attempt?.writingV12Enabled !== true || attempt.writingV12 || attempt.writingV12Fallback) return null;
  if (!examine && !process.env.OPENAI_API_KEY) return null;
  try {
    const {v12,items} = await compare(attempt, examine || createExaminer({apiKey:process.env.OPENAI_API_KEY}));
    if (!Number.isInteger(v12.display) || v12.display < 10 || v12.display > 90 ||
        items.some(({quality90})=>!Number.isFinite(quality90)||quality90<0||quality90>90)) return null;
    return {version:'1.2',score90:v12.display,items:items.map(({index,quality90})=>({index,quality90}))};
  } catch {
    console.warn('[writing-v12] Unable to verify both assessment passes');
    return null;
  }
}
module.exports={evaluate};
