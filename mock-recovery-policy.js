'use strict';
// A finite retry budget, persisted with each assessment rather than each process.
const DELAYS=Object.freeze([30000,120000,600000,1800000,7200000,21600000,43200000,86400000]);
const BACKGROUND_REQUEST_MS=240000;
const MAX_BACKGROUND_RECOVERY_ROUNDS=12;
const BILLING_CODES=new Set(['insufficient_quota','billing_hard_limit_reached']);
const OPENAI_ESSAY_INCOMPLETE_CODES=new Set(['ESSAY_OPENAI_OUTPUT_LIMIT','ESSAY_OPENAI_MOCK_OUTPUT_LIMIT','ESSAY_OPENAI_CONTENT_FILTER','ESSAY_OPENAI_INCOMPLETE']);
const LIMIT_CODES=new Set([...BILLING_CODES,'rate_limit_exceeded']);
const MAX_RETRY_AFTER_MS=86400000;
const boundedRetryAfter=value=>Number.isFinite(value)&&value>=0?Math.min(MAX_RETRY_AFTER_MS,Math.ceil(value)):undefined;

async function openAiLimitDetails(response) {
  if(response.status!==429)return {};
  const getHeader=name=>response.headers?.get?.(name)?.trim();
  const milliseconds=getHeader('retry-after-ms');
  const retryAfter=getHeader('retry-after');
  const numeric=value=>/^\d+(?:\.\d+)?$/.test(value||'');
  const retryAfterMs=boundedRetryAfter(numeric(milliseconds)?Number(milliseconds):numeric(retryAfter)?Number(retryAfter)*1000:Date.parse(retryAfter)-Date.now());
  let providerCode;
  // The response body can contain input or account details. Only use fixed codes.
  try {
    const {error}=await response.json();
    providerCode=[error?.code,error?.type].find(value=>LIMIT_CODES.has(value));
  } catch {
    // The returned HTTP status is still reliable. Release any unread body.
    try { await response.body?.cancel(); } catch { /* The JSON reader may have closed it. */ }
  }
  return {...(providerCode?{providerCode}:{}),...(retryAfterMs===undefined?{}:{retryAfterMs})};
}

function failure(error={}) {
  const code=error.httpStatus||error.providerStatus||error.status||error.code||'provider';
  const providerCode=Number(code)===429&&LIMIT_CODES.has(error.providerCode)?error.providerCode:undefined;
  const retryAfterMs=Number(code)===429?boundedRetryAfter(error.retryAfterMs):undefined;
  const uncertain=!!error.uncertain||/timeout|abort|apiconnection/i.test(error.name||'')||['ETIMEDOUT','ECONNRESET'].includes(code);
  const blocked=uncertain||[400,401,403,404,409,413,422].includes(Number(code))||BILLING_CODES.has(providerCode)||
    OPENAI_ESSAY_INCOMPLETE_CODES.has(code)||BILLING_CODES.has(code)||BILLING_CODES.has(error.code)||code==='invalid_api_key'||error.code==='invalid_api_key';
  return {code:typeof code==='number'||/^[a-zA-Z0-9_:-]{1,80}$/.test(String(code))?code:'provider',uncertain,blocked,
    ...(providerCode?{providerCode}:{}),...(retryAfterMs===undefined?{}:{retryAfterMs})};
}
function retryState(error,attempts,at) {
  const reason=failure(error),delay=DELAYS[attempts-1];
  return {...reason,attempts,status:reason.blocked?'held':delay===undefined?'exhausted':'retry_wait',
    ...(delay===undefined||reason.blocked?{}:{nextAt:at+Math.max(delay,reason.retryAfterMs||0)})};
}
module.exports={DELAYS,BACKGROUND_REQUEST_MS,MAX_BACKGROUND_RECOVERY_ROUNDS,failure,retryState,openAiLimitDetails};
