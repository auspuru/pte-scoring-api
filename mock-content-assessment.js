'use strict';
const provider = require('./mock-content-provider');
const { BACKGROUND_REQUEST_MS } = require('./mock-recovery-policy');

function createMockContentAssessment(options={}) {
  const transport = provider.createProvider(options);
  const contentModel = transport.configuration.model;
  const speakingFormat = require('./speaking-judge-format');
  const swtFormat = require('./swt-judge-format');
  const swtPolicy = require('./swt-scoring-policy');
  const createSwtService = (policy, legacy) => require('./swt-judgment-service').createJudgmentService({
    policyVersion:policy.POLICY_VERSION+':'+contentModel,
    buildPrompt:policy.buildJudgingPrompt,
    protocolVersion:policy.POLICY_VERSION,
    applyPolicy:policy.applyScoringPolicy,
    requireEditEvidence:!legacy,
    totalTimeoutMs:180000,
    call:async (prompt,timeoutMs,{signal,semanticReassessment,stage}={}) => {
      const repairReview = stage === 'repair-review';
      const request = swtFormat.request(prompt,contentModel,{semanticReassessment,legacy,repairReview,checkSentence:policy === swtPolicy});
      const callOptions = {timeoutMs,signal,task:'swt'};
      let response;
      try {
        response = await transport.call(request,callOptions);
      } catch (error) {
        // The provider confirmed the first call ended at its output limit.
        // The judgment service's stage signal bounds both calls together.
        if (!options.recoverSwtOutputLimit || !error.outputLimit || repairReview || signal?.aborted) throw error;
        response = await transport.call({...request,max_tokens:12000},callOptions);
      }
      return {...swtFormat.response(response,{repairReview}),source:'openai'};
    },
    isComplete:(result,summary,passage) => !policy.applyScoringPolicy(result,summary,passage).needs_semantic_review,
    validationIssues:(result,summary,passage) => policy.applyScoringPolicy(result,summary,passage).assessment_issues,
    onAttemptError:options.onAttemptError
  });
  const swtService = createSwtService(swtPolicy, false);
  const formPreviousSwtService = createSwtService(swtPolicy.formPreviousPolicy, false);
  const previousSwtService = createSwtService(swtPolicy.previousPolicy, false);
  const legacySwtService = createSwtService(swtPolicy.legacyPolicy, true);
  const essayModel = options.essayModel ?? provider.MODEL;
  const essayReasoning = essayModel === provider.LUNA_MODEL ? provider.LUNA_REASONING_EFFORT : provider.REASONING_EFFORT;
  const essayEnv = { ...process.env, ...options.env, ESSAY_SCORING_PROVIDER:'openai', ESSAY_OPENAI_MODEL:essayModel,
    ESSAY_OPENAI_REASONING_EFFORT:essayReasoning };
  const essayProvider = require('./essay-provider').createEssayProvider({ apiKey:options.apiKey, fetch:options.fetch, env:essayEnv });
  const essay = require('./essay-grading').createEssayGrader(essayProvider, {
    legacyEssayGrammar: false,
    onAttemptError:options.onAttemptError,
    onAssessment:details => options.onAssessment?.({ ...details, task:'essay', provider:'openai', model:essayModel })
  });
  return {
    configuration:transport.configuration,
    essay,
    async speaking(prompt,context={}) {
      const raw = await transport.call(speakingFormat.request(prompt,contentModel,context),
        { timeoutMs:context.timeoutMs || (context.wholeMockEntries?120000:90000), task:context.question?.type || 'speaking-overall' });
      return speakingFormat.response(raw,context);
    },
    async swt(question,text,{legacy=false,policyVersion,durableSwt=false}={}) {
      const service = legacy ? legacySwtService
        : policyVersion === swtPolicy.previousPolicy.POLICY_VERSION ? previousSwtService
        : policyVersion === swtPolicy.formPreviousPolicy.POLICY_VERSION ? formPreviousSwtService : swtService;
      if (!durableSwt) return service.judge(text,question.text,'',60000);
      try { return await service.judge(text,question.text,'',BACKGROUND_REQUEST_MS,{totalMs:900000,durable:true}); }
      catch (error) {
        if (error.code === 'MOCK_CONTENT_UNAVAILABLE') error.code = 'invalid_api_key';
        throw error;
      }
    },
    async writing(prompt,{timeoutMs,signal}={}) {
      const raw = await transport.call({ max_tokens:3000, messages:[{role:'user',content:prompt}] },{task:'sst',timeoutMs,signal});
      return JSON.parse(raw.content[0].text);
    },
    async overall(attempt) {
      const format = require('./writing-mock-overall');
      return format.response(await transport.call(format.request(attempt,contentModel),{timeoutMs:120000,task:'writing-overall'}));
    }
  };
}
module.exports = { createMockContentAssessment };
