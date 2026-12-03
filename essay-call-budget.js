'use strict';

// The independent readers share one deadline and call allowance. A failed
// reader cancels its peer; neither a late response nor a client retry may
// publish a primary-only assessment.
function createEssayCallBudget(providerCall, { timeoutMs = 120000, maxCalls = 8, requestTimeoutMs = 85000, holdUncertain = false } = {}) {
  const controller = new AbortController();
  const deadline = Date.now() + timeoutMs;
  let calls = 0;
  const failure = (code, message) => Object.assign(new Error(message), { code, retryable: false });
  function expire() {
    const error = failure('ESSAY_ASSESSMENT_TIMEOUT', 'Essay assessment deadline exceeded.');
    if (holdUncertain) error.uncertain = true;
    controller.abort(error);
  }
  const timer = setTimeout(expire, timeoutMs);

  async function call(prompt, options = {}) {
    if (controller.signal.aborted) throw controller.signal.reason;
    if (calls >= maxCalls) {
      controller.abort(failure('ESSAY_CALL_BUDGET', 'Essay assessment call allowance exhausted.'));
      throw controller.signal.reason;
    }
    calls++;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      expire();
      throw controller.signal.reason;
    }
    return new Promise((resolve, reject) => {
      const onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', onAbort, { once: true });
      Promise.resolve().then(() => {
        if (controller.signal.aborted) throw controller.signal.reason;
        return providerCall(prompt, { ...options, signal: controller.signal, timeoutMs: Math.min(requestTimeoutMs, remaining) });
      }).then(resolve, error => {
        if (!controller.signal.aborted && holdUncertain && (require('./mock-recovery-policy').failure(error).uncertain ||
          ['UND_ERR_SOCKET','UND_ERR_CONNECT_TIMEOUT','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT','UND_ERR_ABORTED',
            'ECONNRESET','ETIMEDOUT','ABORT_ERR','ESSAY_ASSESSMENT_TIMEOUT','ESSAY_CANCELLED'].includes(error?.cause?.code || error?.code))) {
          error.uncertain = true;
          error.retryable = false;
          controller.abort(error);
        }
        if ([400,401,403].includes(error?.status)) error.retryable=false;
        reject(error);
      }).finally(() => controller.signal.removeEventListener('abort', onAbort));
    });
  }

  function close() {
    clearTimeout(timer);
    if (!controller.signal.aborted) controller.abort(failure('ESSAY_CANCELLED', 'Essay assessment finished or a required reader failed.'));
  }
  return { call, close };
}

module.exports = { createEssayCallBudget };
