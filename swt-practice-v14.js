'use strict';

// Keep the verified excerpt, form and zero-content contract used in V1.3.
// This module is used by standalone practice only.
const { prepare: baseRequest, verified } = require('./swt-practice-v13');
const VERSION = '1.4';

function prepare(request) {
  const result = baseRequest(request);
  const message = result.messages[0];
  message.content = message.content.replace('IPT standalone SWT V1.3.', 'IPT standalone SWT V1.4.') + `
Use the raw traits as diagnostic evidence. When judging both synthesis and the independent
practice estimate, identify the central claim and the essential support needed to understand it.
Credit a relationship implied by the student's wording when a reader can recover it without
inventing a fact. A sequence alone does not prove causation. If the missing reason changes
the main message, explain the specific gap. Otherwise treat greater explicitness as optional.
Credit meaningful clause changes, shared technical vocabulary and simple connectors such as
and, moreover and furthermore when they join clear propositions. Do not require extra synonyms.
A keyword list or disconnected fragments do not establish a relationship. Check the direction
of claims and preserve essential qualifications. Distinguish a small slip from lost meaning.
Do not deduct twice for a single defect. Keep optional refinements out of missing_dependencies.
Before flagging a missing cause, ask which assertion in the answer needs that cause.
For a summary of a process, an action that directly addresses a stated uncertainty can convey
the link without saying "because". For example, checking more records before issuing a disputed
finding links investigation to publication. It does not assert the precise motive or a delay.
Do not require a reason for a delay the student never claimed unless explaining the delay is
itself the central point. In contrast, unrelated events joined by "before" prove only sequence.
When the overall claim, a meaningful supporting link and the outcome are accurate and clear,
judge synthesis on that achievement. Do not classify it as partial merely because a stronger
causal explanation could be added. Apply that same judgment to the percentage and advice.
If only refinement is possible, name what worked in practice_action and label any suggestion optional.`;
  // Illustrative anchors belong to standalone practice only. Raw traits remain independent.
  result.system = "\nCheck the direction of the main relationship first. Distinguish a reversed outcome from omitted evidence for a correctly stated outcome. Accept the qualitative comparison if it conveys the source’s reasoning without exact quantities. Do not call an omitted illustration a meaning change. An accurate integrated summary with essential support and clear language typically merits about 96 percent. A fluent response that correctly gives the mechanism but reverses the main outcome typically merits about 45 percent. A grammatical list of related terms without the mechanism typically merits about 30 percent. These are illustrative anchors, not ceilings. Adjust for actual meaning and language. Cite the closest words before alleging a gap.";
  result.system += `
For standalone practice, distinguish accurate clause assembly from a disconnected list.
If the writer clearly connects a problem to an investigation and its finding, credit that
relationship even if a final list names categories without defining each one. When the
distinctions are secondary and the main links are clear, keep relationships_clear true.
Explain the optional improvement without marking an essential dependency missing. If classification is the central claim,
check that the basis of the distinction is actually conveyed.
When a fluent, accurate summary preserves the main links but only joins source clauses,
use synthesis_quality "assembly" and typically award 84–88 for practice_percent.
Credit effective integration even when the writer keeps useful source phrases. Judge the
language and meaning directly. Do not apply this anchor to missing central links, reversed
findings or fragments. Explain the connection in plain language. Keep word numbers in the span fields only.

Consistency check before returning the assessment:
Read the answer again against the passage. Identify who did what, the direction of each
essential link and any qualification. Check the conclusion and missing_dependencies against
that reading. A clearly implied outcome is not missing. A changed qualifier can change meaning.
When distinguishing effective synthesis from assembly, compare with the source. Name the specific
link integrated or clauses merely joined in relationship_explanation. Check the synthesis span.
For example, if the source separately states "Costs rose" and "Higher costs reduced consumer demand",
"Rising costs reduced consumer demand" and "Consumer demand fell because costs rose" both compress the same link.
"Costs rose and higher costs reduced consumer demand" simply joins those source clauses.
"Costs rose because consumer demand fell" reverses the cause despite sharing most words.
Apply the existing rubric to the whole response. Check whether an equally clear restatement
with the same integration, meaning and language quality would earn the same judgment and
practice estimate. Resolve any mismatch from the cited evidence. Assess real grammar and
word choice errors in the original wording. Keep optional stylistic edits separate.`;
  return result;
}

module.exports = { VERSION, prepare, verified };
