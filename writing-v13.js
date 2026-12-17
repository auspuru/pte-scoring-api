'use strict';

// Candidate A. Use the verified, unrounded V1.2 result and pooled word
// accuracy. A missing reference is never interpreted as a zero.
function sectionScore(base, accuracy) {
  if (!Number.isFinite(base) || base<10 || base>90 ||
      !Number.isFinite(accuracy) || accuracy<0 || accuracy>1) {
    throw new RangeError('Invalid Writing estimate inputs');
  }
  const adjustment = Math.min(1, Math.max(0, (0.8-accuracy)/0.25));
  const raw = base - 0.2*(base-10)*adjustment;
  return {raw, display:Math.round(raw)};
}

// Four independent calls per mock. Bound aggregate load across simultaneous
// submissions. Never start a queued request after its assessment expires.
const queue=[];
let active=0;
async function limited(call,deadline) {
  if (active>=4) await new Promise(resolve=>queue.push(resolve));
  else active++;
  try {
    const remaining=deadline-Date.now();
    if (remaining<=0) throw Error('Expired Writing assessment');
    return await call(Math.min(90000,remaining));
  } finally {
    if (queue.length) queue.shift()();
    else active--;
  }
}
module.exports={sectionScore,limited};
