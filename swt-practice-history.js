'use strict';

// A submission still counts as an attempt when the /90 estimate needs review.
// Never use its raw /9 mark as an estimate or treat a missing estimate as zero.
function stats(history) {
  let totalAttempts = 0, scored = 0, total = 0;
  for (const attempts of Object.values(history || {})) {
    if (!Array.isArray(attempts)) continue;
    for (const attempt of attempts) {
      totalAttempts++;
      const score = attempt?.overall_score;
      if (attempt?.practiceStandard?.status === 'review' || attempt?.score_provisional ||
          attempt?.ai_feedback_degraded || !Number.isFinite(score) || score < 0 || score > 90) continue;
      scored++;
      total += score;
    }
  }
  return { totalAttempts, averageScore: scored ? Math.round(total / scored) : 0 };
}

// The browser syncs this same attempt using the returned timestamp and text.
// Keep the result available for review even if that sync never arrives.
function record(user, passageId, summary, data) {
  const timestamp = new Date().toISOString();
  const review = data?.practiceStandard?.status === 'review';
  const score = review ? null : data?.overall_score ?? null;
  user.attempted ||= [];
  if (!user.attempted.includes(passageId)) user.attempted.push(passageId);
  user.summaries ||= {};
  user.scores ||= {};
  user.history ||= {};
  const attempts = Array.isArray(user.history[passageId]) ? user.history[passageId] : [];
  const current = user.summaries[passageId];
  // A retry can finish while the learner is editing a different draft.
  const isDraft = current && !attempts.some(a => a?.timestamp === current.timestamp && a?.text === current.text);
  if (!isDraft || String(current.text || '').trim() === String(summary || '').trim()) {
    user.summaries[passageId] = { text: summary, timestamp, score };
  }
  const result = { ...data, overall_score: score, band: review ? null : data?.band ?? null };
  user.scores[passageId] = { ...result, __text: summary, __timestamp: timestamp };
  user.history[passageId] = [{ ...result, text: summary, timestamp }, ...attempts.slice(0, 9)];
  user.stats = stats(user.history);
  return timestamp;
}

module.exports = { stats, record };
