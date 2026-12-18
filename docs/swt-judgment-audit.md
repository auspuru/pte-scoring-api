# Standalone SWT judgment audit

Reviewed against cc92e948. The editor calls judgeWrittenSummary in server.js. The separate mock reviewer uses judgeWrittenSummaryWithReview. A mock review test cannot establish that the practice grader performs a second reading.

## Findings and changes

- The strict tool asked for three marks before any quotations. Practice now requests spans, missing context, relationships, synthesis and language evidence before marks. The tool constrains category names and native mark choices. The percentage still allows decimals.
- The rubric, passage, guides and answer previously shared a user message. The request builder extracts the single JSON record emitted by buildJudgingPrompt, constructs a numbered word index and keeps the data in a user message. Instructions come from the policy and practice code. Embedded commands remain untrusted data.
- Near 85, the distinction between effective integration and assembly matters alongside Content, the raw total and completeness. A copied pair of clauses, faithful compression and a reversed cause now have separate comparison examples. The same meaning can be expressed in different words. Merely swapping synonyms may leave an assembled answer assembled.
- The service still uses one model call per normal attempt. The program constructs the evidence form before the call and the existing code reconstructs exact spans, checks the practice excerpt, applies policy and determines the display afterward. Those checks establish where evidence occurs. They cannot prove a quote supports the claim. An identical span may cover two facts, so blanket rejection would risk losing valid results.
- No new grading calls, answer matching, score averaging or lock to a previous score. Existing confirmed receipts can conceal variation if reused in an evaluation.

## Evidence and limits

[G-Eval](https://arxiv.org/abs/2303.16634) studied structured evaluation and form filling for tasks including summarization. [LLM-as-a-Judge](https://arxiv.org/abs/2306.05685) documented biases including verbosity. These motivate explicit evidence and short versus elaborate controls. [Chain-of-Verification](https://arxiv.org/abs/2309.11495) evaluated independent verification for factual tasks. A same-call cross-check lacks that independence. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs/#key-ordering) documents field ordering. Output order alone cannot guarantee the model's internal decision order. None of these studies measures this portal's accuracy.

## Offline evaluation plan

Before comparing releases, have teachers independently label synthetic pairs with identical meaning, language quality and synthesis, resolving disagreements blind to model output. Include exact repeats, faithful rewordings, shorter equivalents and answers on both sides of 85. Separately test genuine changes such as lost qualifications, reversed causes, corrected grammar and better integration. Check these against the teachers' labels so a consistently wrong grader cannot pass by being stable.

Run each version with the same passage, model and budget in randomized order using uncached independent evaluations. Track failed results and latency alongside teacher agreement and the fraction of confirmed pairs crossing 85. Compare per passage. Keep first-attempt failures visible even when a retry succeeds.

Each inner array below is a single teacher-confirmed equivalence group for one passage version. Use null for a missing score. Run once per grader version. An exit status of 1 flags a split or missing score for inspection. It never changes a grade.

```sh
echo '[[73,76,72,84],[73,85,85,null]]' | node scripts/audit-swt-repeatability.js
```

These example numbers are synthetic. The local tests verify request construction, score preservation and the audit calculation. Measuring a change in grading reliability requires independent model runs and human labels.
