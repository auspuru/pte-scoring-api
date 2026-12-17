'use strict';

// Project the standalone essay contract into the same cards as Writing Lab.
function withEssayCoach(text, answer, result) {
  if (process.env.IPT_WRITING_COACH !== '1' || !result || result.ai_feedback_degraded || result.score_provisional) return result;
  try {
    const policy = require('./public/essay-scoring');
    const gate = result.scoreGate;
    const view = {...result, gated: !!gate && gate.status !== 'valid', reasons: [gate?.reason],
      maxima:policy.MAXIMA, total:result.scores.total, maximum:policy.MAXIMUM};
    const coachCards = require('./writing-coach-cards').cardsFor({type:'essay',text},answer,view);
    return coachCards.length ? {...result,coachCards} : result;
  } catch {
    return result;
  }
}
module.exports = {withEssayCoach};
