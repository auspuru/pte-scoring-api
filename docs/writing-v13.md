# IPT Writing V1.3

New Writing sectional mocks with SWT, Essay, SST and WFD use this version.
Existing attempts retain their original version and results. Full mocks and standalone practice keep their own rubrics.
Set IPT_WRITING_V13=0 to assign V1.2 to new attempts. IPT_WRITING_V12=0 disables both for new attempts.

B is the unrounded V1.2 estimate. W is total matched dictation words divided by total reference words.
The estimate is B − 0.20 × (B − 10) × clamp((0.80 − W) / 0.25, 0, 1).
Only the final estimate is rounded to a whole point. At 80% accuracy or higher B is unchanged.
The adjustment is provisional given limited paired student results. It does not guarantee a four-point error bound.
A failed V1.3 review leaves the rubric available without substituting a converted section estimate.

Two independent Luna passes each evaluate traits and essay evidence in parallel.
Up to four V1.3 examiner calls can run per process. The limit excludes native grading.
Local dictation uses its own worker. Check [writing-v13] logs for review duration, usage and failures.
Provider latency and queue time still affect total wait. Run node --test tests/writing-v13.test.js for a simulated review benchmark.

## Standalone SWT practice

The practice endpoint uses the existing Luna call to assess the submitted summary directly
as a percentage independent of the diagnostic marks. Multiply by 90/100 and round once to a whole point, with a minimum of 1. For example 74% yields 67/90. It asks for a specific coaching action and checks the quoted words against the
submission. A failed form or zero content receives the minimum score. Unverified results do
not display an item estimate. Content, form, grammar and vocabulary remain diagnostic marks.
The item estimate does not predict a Reading or Writing section score. An earlier stored item
estimate is shown as saved without rescoring. No dictation adjustment applies to a single SWT.
