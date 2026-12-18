'use strict';
const claudeFormat = require('./essay-judge-format');

const lowEffortAudit = practice => `Final evidence audit. Apply the supplied descriptors consistently. Verify top marks and deductions with equal care. Use only the requested fields.
Content: Map each explicit task to an actual claim and its strongest support anywhere in the response. Distinguish naming a view from developing it. For 6, verify that every required part is meaningfully supported. Credit valid implicit reasoning. Never require an unasked counterargument.
Development and coherence: Remove stock transitions mentally. Identify the new consequence, qualification or connection each paragraph contributes. Two quotations that repeat one claim do not prove sustained progression. Distinguish a purposeful recap from circular filler. Clear organisation with recurring stalls fits 5 when minor. Explain the precise break for lower bands. Do not reuse a content deduction without independent evidence of disrupted progression.
${practice ? 'Vocabulary: For 2, verify sustained breadth and precision across the response. Cite representative original wording from different parts where available. Prompt terms, close derivatives, stock introductions and one apt collocation cannot by themselves establish breadth. If generic evaluations repeatedly substitute for naming a specific effect or relationship, identify the lost meaning and apply 1 for adequate but imprecise vocabulary. Reserve 0 for language insufficient for the task. Credit precise everyday words and necessary repetition. Do not demand synonyms or penalise a missing idea as a lexical error.' : 'Vocabulary: Check breadth across the whole essay. Isolated specialist terms cannot offset repeated vague placeholders that obscure meaning. Identify the lost precision. Respect necessary repetition, accurate everyday words and regional usage.'}
Grammar: Check every finite verb against its controlling subject, including intervening nouns and gerund subjects. Check tense, clause boundaries, articles, number and verb forms. Record each real error with exact evidence. An obvious basic agreement slip warrants checking the 1 versus 2 boundary even when meaning survives. Apply the whole-response descriptor and accept valid variants.
${practice ? 'Linguistic range: Check what the sentences actually express. Compare clauses across paragraphs. Repeated frames that merely restate a benefit with different connectors do not demonstrate flexibility. For 5 verify varied, clear expression with little restriction. For 4 cite a recurring pattern and explain which complex relationship it leaves unclear or indirect. For 6 verify sustained control of distinct relationships. Credit concise ordinary language. Assess range independently from lexical imprecision, argument development and grammar slips. Never deduct twice for the same evidence without a distinct effect.' : 'Linguistic range: Verify that varied structures express distinct relationships accurately. Repeated sentence frames with different connectors alone do not prove flexibility. Credit concise, controlled complexity. Assess range independently of individual grammar slips.'}
Spelling: Check every token. Verify each suspected misspelling against accepted regional variants and proper names. Apply the prescribed count rule. Keep inflection and agreement errors under Grammar.
Form: Copy the supplied deterministic mark exactly. Respect all zero gates. Reconcile scores, quoted evidence, corrections and feedback. Never invent a weakness or deduct for optional polish.`;

function model(env=process.env) { return env.ESSAY_OPENAI_MODEL || 'gpt-6.1-sol'; }

function wireSchema(schema) {
  function visit(value) {
    if(Array.isArray(value))return value.map(visit);
    if(!value || typeof value!=='object')return value;
    // OpenAI strict tools disallow a description alongside $ref. Inline that
    // local definition while preserving the scoring contract and description.
    if(value.$ref && Object.keys(value).length>1) {
      const name=value.$ref.startsWith('#/$defs/')?value.$ref.slice(8):'';
      const target=schema.$defs?.[name];
      if(!target)throw invalid('ESSAY_PROVIDER_SCHEMA','Unsupported essay schema reference');
      const {$ref,...rest}=value;
      return visit({...target,...rest});
    }
    return Object.fromEntries(Object.entries(value).map(([key,item])=>[key,visit(item)]));
  }
  return visit(schema);
}

function request(prompt, options={}, env=process.env) {
  // Reuse the exact teaching prompt and evidence contract; change only the
  // provider's wire format. Reasoning models use Responses, without temperature.
  const effort = env.ESSAY_OPENAI_REASONING_EFFORT || 'medium';
  if (effort === 'low' && options.stage === 'assessment' && !options.legacyEssayGrammar) {
    prompt += '\n' + lowEffortAudit(env.practiceLexicalReview === true);
  }
  const original=claudeFormat.request(prompt,claudeFormat.essayModel(env),options);
  const tool=original.tools?.[0];
  const mockAssessment = tool && options.durableEssay === true;
  return {model:model(env),store:false,input:original.messages,
    reasoning:{effort},
    // Structured grades need room for both reasoning and the tool arguments.
    max_output_tokens:Math.max(mockAssessment ? 32000 : tool ? 12000 : 4500,original.max_tokens),
    ...(tool ? {parallel_tool_calls:false,
      tools:[{type:'function',name:tool.name,description:tool.description,parameters:wireSchema(tool.input_schema),strict:true}],
      tool_choice:{type:'function',name:tool.name}}
      : {text:{format:{type:'json_object'}}})};
}

function invalid(code,message) { return Object.assign(new Error(message),{code}); }
function response(value, options={}) {
  if (value?.status === 'incomplete') {
    const reason = value.incomplete_details?.reason;
    const outputLimitCode = options.durableEssay === true ? 'ESSAY_OPENAI_MOCK_OUTPUT_LIMIT' : 'ESSAY_OPENAI_OUTPUT_LIMIT';
    const code = reason === 'max_output_tokens' ? outputLimitCode
      : reason === 'content_filter' ? 'ESSAY_OPENAI_CONTENT_FILTER'
      : 'ESSAY_OPENAI_INCOMPLETE';
    throw Object.assign(invalid(code, 'Incomplete OpenAI essay assessment'), { retryable: false });
  }
  if(value?.status!=='completed' || !Array.isArray(value.output))throw invalid('ESSAY_OUTPUT_FORMAT','Missing completed essay assessment');
  const tool=claudeFormat.toolFor(options.stage);
  let data;
  if(tool) {
    const calls=value.output.filter(item=>item.type==='function_call');
    if(calls.length!==1 || calls[0].name!==tool.name || calls[0].status!=='completed')throw invalid('ESSAY_OUTPUT_FORMAT','Missing structured essay assessment');
    try { data=JSON.parse(calls[0].arguments); } catch {throw invalid('ESSAY_OUTPUT_FORMAT','Invalid structured essay assessment');}
  } else {
    const content=value.output.filter(item=>item.type==='message').flatMap(item=>item.content || []);
    if(content.some(item=>item.type==='refusal'))throw invalid('ESSAY_OUTPUT_FORMAT','Essay sample could not be prepared');
    try { data=JSON.parse(content.filter(item=>item.type==='output_text').map(item=>item.text).join('')); }
    catch { throw invalid('ESSAY_OUTPUT_FORMAT','Invalid essay sample output'); }
  }
  if(!data || typeof data!=='object' || Array.isArray(data))throw invalid('ESSAY_OUTPUT_FORMAT','Missing essay assessment object');
  return data;
}
module.exports={model,request,response};
