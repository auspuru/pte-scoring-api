'use strict';
const scoring = require('./writing-lab-scoring');

const guidance = `
SST practice V1.4: also include a top-level "sstQuality":{"meaning":number,"links":number,"clarity":number}.
Assess each independently on a continuous 0 to 100 scale. Use the whole range, including intermediate values.
Meaning measures accurate central comprehension. Links measures how accurately the summary connects those essential ideas.
Credit simple language and implicit links when clear. Sequence alone does not establish causality. Ignore optional details.
A keyword list or reversed conclusion shows little understanding even with fluent prose. Around 50 means partial understanding,
75 means sound understanding with gaps, and 95–100 means complete and faithful.
Clarity measures how easily the reader can follow the message. Minor slips that leave meaning clear still allow high clarity.
Keep the integer rubric separate. Do not use coaching annotations or count highlighted ideas to assign these ratings.`;

function assess(result, ratings) {
  if (result.score_provisional || result.needs_semantic_review) return result;
  let quality90 = 10;
  if (!result.gated) {
    const {content, grammar, vocabulary, spelling, form} = result.scores;
    const {meaning, links, clarity} = ratings;
    // Content constrains implausibly high semantic ratings. Clear prose alone
    // cannot compensate for missing meaning. Language control matters more
    // when repeated mistakes impede understanding.
    const comprehension = Math.min([0,.30,.68,.94,1][content], (.65*meaning + .35*links)/100);
    const control = (.45*grammar + .35*vocabulary + .20*spelling)/2;
    const readability = .7*clarity/100 + .3*control;
    const quality = comprehension*(.72 + .28*readability) + .15*readability*(1-comprehension);
    quality90 = Math.round(10 + 80*quality*(form === 1 ? .92 : 1));
  }
  return {...result, itemScore90:quality90, sstV14:{version:'1.4',quality90,...(!result.gated ? {ratings} : {})}};
}

async function grade(question, answer, callModel) {
  let ratings,originalContent;
  const result = await scoring.grade(question, answer, async (prompt, options) => {
    const coaching = prompt.startsWith('Review the meaning of an SST response for coaching only');
    const raw = await callModel(coaching ? prompt : prompt.replace('Schema: {',guidance+'\nSchema: {"sstQuality":{"meaning":number,"links":number,"clarity":number},'), {...options,sstPractice:true});
    if (coaching || !raw || raw.formInvalid || raw.scores?.content === 0) return raw;
    const {meaning,links,clarity} = raw.sstQuality || {};
    if (![meaning,links,clarity].every(n => Number.isFinite(n) && n >= 0 && n <= 100)) return null;
    originalContent=raw.scores?.content;
    ratings = {meaning,links,clarity};
    return raw;
  }, {propagateProviderErrors:true,durableSst:true});
  return require("./practice-standard").sst(assess(result, ratings),originalContent);
}

module.exports = {grade, assess};

// Route only standalone assessments through the tested system instructions.
// Coaching, rewrites and historical assessments retain their original provider.
const instructions = "\nIdentify the speaker’s conclusion and indispensable support. Check direction, scope and qualifications against the transcript. Distinguish small slips, lost support and reversal of the main message. Preserve meaning and links ratings for local language slips that leave propositions clear. Apply the language and spelling rubric separately. Explain the most consequential difference precisely. Example: “Costs fall after installation” preserves a future saving despite a tense slip. “Installation is free” changes the timing and claim.";
module.exports.practiceTransport = function practiceTransport(provider, fallback) {
  return (prompt, options = {}) => {
    if (!options.sstPractice || !prompt.includes(guidance)) return fallback(prompt, options);
    return provider.call({
      system:instructions, max_tokens:3000, messages:[{role:'user',content:prompt}]
    }, {task:'sst', timeoutMs:options.timeoutMs, signal:options.signal})
      .then(raw => JSON.parse(raw.content[0].text));
  };
};
