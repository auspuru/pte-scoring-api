'use strict';
const { confirmedSwt, mergeSwtAttempt } = require('./public/account-progress');

// A submission still counts as an attempt when the /90 estimate needs review.
// Never use its raw /9 mark as an estimate or treat a missing estimate as zero.
function stats(history) {
  let totalAttempts = 0, scored = 0, total = 0;
  for (const attempts of Object.values(history || {})) {
    if (!Array.isArray(attempts)) continue;
    for (const attempt of attempts) {
      totalAttempts++;
      const score = attempt?.overall_score;
      if (!confirmedSwt(attempt)) continue;
      scored++;
      total += score;
    }
  }
  return { totalAttempts, averageScore: scored ? Math.round(total / scored) : 0 };
}

// The browser syncs this same attempt using the returned timestamp and text.
// Keep the result available for review even if that sync never arrives.
function record(user, passageId, summary, data) {
  // A recovered job can finish after a later submission. Keep its original
  // position in history, and reuse that timestamp as the browser receipt.
  const submittedAt = Date.parse(data?.assessmentSubmittedAt);
  let clock = Number.isFinite(submittedAt) ? submittedAt : Date.now();
  // Legacy synchronous attempts have no job UUID. Keep their timestamp
  // receipts distinct even if two saves finish in the same millisecond.
  if (!Number.isFinite(submittedAt) && Array.isArray(user.history?.[passageId])) {
    const receipts = new Set(user.history[passageId].map(a => a?.timestamp));
    while (receipts.has(new Date(clock).toISOString())) clock++;
  }
  const timestamp = new Date(clock).toISOString();
  const review = data?.practiceStandard?.status === 'review';
  const score = review ? null : data?.overall_score ?? null;
  user.attempted ||= [];
  if (!user.attempted.includes(passageId)) user.attempted.push(passageId);
  user.summaries ||= {};
  user.scores ||= {};
  user.history ||= {};
  const entry = mergeSwtAttempt({
    summary:user.summaries[passageId], score:user.scores[passageId], history:user.history[passageId]
  }, { ...data, overall_score:score, band:review ? null : data?.band ?? null, text:summary, timestamp });
  user.summaries[passageId] = entry.summary;
  user.scores[passageId] = entry.score;
  user.history[passageId] = entry.history;
  user.stats = stats(user.history);
  return timestamp;
}

module.exports = { stats, record };
