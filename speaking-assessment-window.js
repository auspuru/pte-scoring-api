'use strict';

const WINDOW_MS = 10 * 60 * 1000;

function deadlineError(uncertain) {
  return Object.assign(Error('The question assessment window expired.'), {
    code: 'assessment_deadline',
    uncertain
  });
}

function createWindow({now = Date.now, startedAt = now(), limitMs = WINDOW_MS} = {}) {
  const expiresAt = startedAt + Math.min(limitMs, WINDOW_MS);
  function remaining(cap = WINDOW_MS) {
    const left = expiresAt - now();
    if (left <= 0) throw deadlineError(false);
    return Math.min(cap, left);
  }

  async function run(call, {provider = false} = {}) {
    const left = remaining();
    let timer;
    const expiry = new Promise((_, reject) => {
      timer = setTimeout(() => reject(deadlineError(provider)), left);
    });
    try {
      return await Promise.race([expiry, Promise.resolve().then(call)]);
    } finally {
      clearTimeout(timer);
    }
  }

  return {expiresAt, remaining, run};
}

module.exports = {WINDOW_MS, createWindow};
