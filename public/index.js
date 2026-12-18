// ============================================================
//  GLOBAL ERROR BOUNDARY — surface failures as a friendly toast
//  instead of silent console-only errors or a frozen UI.
// ============================================================
(function installErrorBoundary() {
  let lastErrorToastAt = 0;
  function friendlyErrorToast(detail) {
    // Throttle: at most one error toast per 4s so we don't spam
    const now = Date.now();
    if (now - lastErrorToastAt < 4000) return;
    lastErrorToastAt = now;
    // toast() may not be defined yet during early load — guard it
    if (typeof toast === 'function') {
      toast('Something went wrong, but your work is safe. Try again in a moment.', true);
    }
    console.warn('[error-boundary]', detail);
  }
  window.addEventListener('error', (ev) => {
    // Ignore benign ResizeObserver noise + cross-origin script errors with no detail
    const msg = ev.message || '';
    if (msg.includes('ResizeObserver') || msg === 'Script error.') return;
    friendlyErrorToast(msg || ev.error);
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const reason = ev.reason;
    // Ignore the browser-extension message-channel noise the user saw earlier
    const rmsg = (reason && reason.message) || String(reason || '');
    if (rmsg.includes('message channel closed') || rmsg.includes('listener indicated')) return;
    friendlyErrorToast(rmsg);
  });
})();

// ============================================================
//  STUDENT PORTAL — ADMIN ENTRY REMOVED
//  The student-facing application must never expose an admin navigation link,
//  admin launch button, or embedded admin modal. Protected backend maintenance
//  endpoints remain server-side and are not part of the student interface.
// ============================================================
function removeAdminPortalEntry() {
  const selectors = [
    '#nav-admin',
    '#adminModal',
    '[data-section="admin"]',
    '[data-target="admin"]',
    'a[href="/admin"]',
    'a[href="/admin.html"]',
    'a[href$="/admin"]',
    'a[href$="/admin.html"]',
    '[onclick*="openAdmin"]'
  ];
  for (const selector of selectors) {
    document.querySelectorAll(selector).forEach(el => el.remove());
  }
}

(function installAdminEntryRemoval() {
  sessionStorage.removeItem('pte_admin_key');
  const run = () => removeAdminPortalEntry();
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', run, { once: true });
  else run();
  // Some layouts are injected after authentication; remove any late-added entry.
  const observer = new MutationObserver(records => {
    // Word counters replace text nodes on every keystroke. Only newly inserted
    // elements can introduce an admin entry; ignore text-only mutations.
    if (records.some(record => [...record.addedNodes].some(node => node.nodeType === 1))) run();
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
})();

// ============================================================
//  STATE — Unified Client State
// ============================================================
let essays = [];
let currentId = null;
let currentPassageId = 1;
let currentFilter = 'all';
let currentZoom = 0.7;
let currentUserId = '';       // Custom session username
let currentUser = null;
let userProfile = null;       // Combined profile stashed locally
let offlineMode = false;      // True if offline fallback is chosen
let sessionToken = '';        // Custom sync authentication token
let authFlowRevision = 0;       // Invalidates stale saved-session boot work when the user signs in manually

// SWT progress elements
let passages = [];
// Navigation uses 1-based visual positions; assessment and saved work use stable passage IDs.
const swtPassageAt = position => passages[Number(position) - 1] || null;
const swtPassageStorageId = (position = currentPassageId) => swtPassageAt(position)?.id ?? null;
let swtResultPassage = null;
let swtResultSubmission = null;
let swtGradingPending = false;
const swtSampleChecks = new Map();
let adminKey = ''; // Student portal has no admin entry
let attempted = new Set();
let timerOn = false;
let timerSeconds = 0;
let timerInterval = null;
let lastSpellData = null;
let writeTab = 'write';
let swtPracticeMode = 'summary';
let swtHighlightExercise = null;
let swtHighlightSelected = [];
let swtHighlightResult = null;
let swtHighlightLoadToken = 0;

// Sync state
let syncQueued = false;
let syncTimer = null;
let lastSyncOk = true;
let syncRetryCount = 0;
let syncInFlight = null;
let syncInFlightSession = null;
let practiceHistoryDeleted = [];
let practiceSubmissionPending = false;
let practiceRevision = null;
let practiceRefreshInFlight = null;
let lastPracticeRefreshAt = 0;
const SYNC_MAX_RETRIES = 5;

// API configuration
const RAILWAY_URL = 'https://swt.up.railway.app';
const isLocalFile = location.protocol === 'file:';
const API_URL = isLocalFile ? RAILWAY_URL : '';

const BAND9_TEMPLATE = {
  intro: `The topic of [paraphrase topic] has become increasingly important in recent years, prompting varied opinions. Its significance lies in its influence on [specific group/area] across multiple dimensions. This essay will examine the [causes and effects / problems and solutions / advantages and disadvantages / positive and negative impacts] of [topic name] incorporating different perspectives and practical examples. [In my view, [insert your own opinion here — e.g., television offers both relaxation and entertainment, but should also be used in moderation].] (Include this line only when the question asks for your opinion.)`,
  bp1: `To begin with, one major [merit / cause / problem] is [point 1], as it leads to [explanation]. For example, [give a specific, topic-relevant example — name a real place, study, statistic, or scenario; NOT generic phrasing like "in many cases"] shows its [benefits / effects] in practice. Additionally, another significant [point in favour / reason / challenge] is [point 2], which [promotes / impacts] [explanation]. This can be illustrated by [give a SECOND specific, topic-relevant example], highlighting how [topic] contributes [positively / negatively] to [society / field].`,
  bp2: `On the other hand, one notable [demerit / negative effect / solution] is [point 1], which may [cause / prevent] [explanation]. For instance, [give a specific, topic-relevant example — a real place, study, statistic, or scenario] illustrates this [drawback / consequence] clearly. Furthermore, another [limitation / adverse consequence / measure to be taken] is [point 2], which results in [explanation]. A clear example of this is [give a SECOND specific, topic-relevant example], demonstrating the impact on [affected group / outcome].`,
  concl: `To conclude, [reword topic] presents [compelling advantages and disadvantages / notable causes and consequences / key problems and remedies] that significantly influence outcomes. Hence, prioritising [name the specific positive aspect of THIS topic — e.g., "well-planned public transport investment" or "supporting student mental health"] while addressing [name the specific drawback to mitigate for THIS topic — e.g., "the funding burden on local councils" or "the disruption to students from underprivileged backgrounds"] is essential for [topic-specific desired outcome — what good thing this leads to]. [Therefore, this reaffirms my earlier view that [echo the specific opinion from the introduction in fresh words — do NOT copy the intro verbatim, restate the same stance with a forward-looking framing].] (Include this Therefore sentence whenever the introduction stated an opinion — it gives the conclusion a stronger, more personal finish.)`,
  notes: `Use sophisticated Band 9 vocabulary (yet still student-friendly — words students recognize from class). Replace [square brackets] with topic-specific content. Choose ONE option when brackets show slashed alternatives based on question type. The "In my view..." line is optional — omit if the question doesn't ask for opinion. CRITICAL: Each body paragraph must contain TWO concrete topic-specific examples (one per supporting idea). Generic phrases like "in many places" or "as research shows" are NOT acceptable examples — use named places, real studies, named populations, or specific scenarios. CRITICAL: The conclusion's middle sentence ("Hence, prioritising...") must be REWRITTEN with topic-specific nouns — never copy it verbatim. If the introduction states an opinion, the conclusion must end with a "Therefore..." sentence that echoes that opinion in fresh wording.`
};
const BAND9_TEMPLATE_VERSION = 2;

const BAND9_TEMPLATE_LEGACY_V1 = {
  intro: `The topic of [paraphrase topic] has become increasingly important in recent years, prompting varied opinions. Its significance lies in its influence on [specific group/area] across multiple dimensions. This essay will examine the [causes and effects / problems and solutions / advantages and disadvantages / positive and negative impacts] of [topic name] incorporating different perspectives and practical examples. [In my view, [insert your own opinion here — e.g., television offers both relaxation and entertainment, but should also be used in moderation].] (Include this line only when the question asks for your opinion.)`,
  bp1: `To begin with, one major [merit / cause / problem] is [point 1], as it leads to [explanation]. For example, [example] shows its [benefits / effects] in practice. Additionally, another significant [point in favour / reason / challenge] is [point 2], which [promotes / impacts] [explanation]. This can be illustrated by [example], highlighting how [topic] contributes [positively / negatively] to [society / field].`,
  bp2: `On the other hand, one notable [demerit / negative effect / solution] is [point 1], which may [cause / prevent] [explanation], as seen in [example]. Furthermore, another [limitation / adverse consequence / measure to be taken] is [point 2], which results in [explanation].`,
  concl: `To conclude, [reword topic] presents [compelling advantages and disadvantages / notable causes and consequences / key problems and remedies] that significantly influence outcomes. Hence, prioritising the maximisation of its (advantages) and the alleviation of its (drawbacks) is essential for fostering long-term progress and collective well-being. [Therefore, [insert your own solution-oriented closing sentence — e.g., with the right strategies and proactive measures, these challenges can be transformed into opportunities for practical solutions and long-term improvement].] (This Therefore line is OPTIONAL — if you've already met the required word count, you can completely skip this sentence.)`
};

const BAND6_TEMPLATE = {
  intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Its significance lies in its impact on individuals and society in various ways. This essay will discuss the advantages and disadvantages of [topic], supported by relevant examples.`,
  bp1: `To begin with, one important benefit of [topic] is that [positive idea 1]. For example, [insert specific example related to positive idea 1]. Additionally, another key advantage is that [positive idea 2], leading to long-term growth and an improved quality of life. This can be clearly seen in modern society, where such positive impacts are becoming more common.`,
  bp2: `On the other hand, a major concern regarding [topic] is that [negative idea 1], as seen in various sectors today. Furthermore, this issue can result in [negative idea 2], including financial burden or reduced well-being for certain groups. However, with effective planning and appropriate measures, these challenges can be controlled and reduced.`,
  concl: `In conclusion, [topic rephrased] has both benefits and drawbacks that strongly influence outcomes. Therefore, it is essential to maximise the positive aspects while minimising the negative ones to achieve long-term progress.`,
  notes: `Use simple, clear Band 6 vocabulary. Keep sentences short and direct. Use everyday words students know. Avoid academic phrases like "incorporating different perspectives" or "fostering long-term progress" — use plain English instead. Do not include any "[EXTRA IDEA]" line in BP1. Do not include any "Therefore," solution line at the end of BP2. Keep paragraphs around 80-100 words each.`
};

const DEFAULT_TEMPLATE = BAND9_TEMPLATE;

// ============================================================
//  BAND 6 PER-TYPE EXAM FRAMES (mirror of server.js)
//  Used by paragraph regeneration so rewritten paragraphs follow
//  the same frames the server used for the full essay.
// ============================================================
const QUESTION_TYPE_TEMPLATES = {
  agree_disagree: {
    bp1Role: "your supporting reasons with examples",
    bp2Role: "limitations or drawbacks (balanced view)",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some people believe that [restate the statement in simple words]. I [completely agree / mostly agree / mostly disagree / completely disagree] with this idea. This essay will explain my opinion with clear reasons and examples.`,
    bp1: `To begin with, one important reason for my opinion is that [supporting reason 1]. For example, [insert a simple everyday example related to reason 1]. Additionally, another key reason is that [supporting reason 2]. For example, [insert a simple everyday example related to reason 2].`,
    bp2: `On the other hand, there are some limitations of [topic]. One concern is that [drawback or limitation 1]. For example, [insert a simple everyday example related to this concern]. Furthermore, [drawback or limitation 2] can also create problems for some people. However, these points do not change my overall opinion.`,
    concl: `In conclusion, [topic rephrased] has strong reasons on my side, even though it also has some limitations. Therefore, I [restate your exact stance in fresh simple words] because [your strongest reason in a few words].`
  },

  opinion: {
    bp1Role: "your supporting reasons with examples",
    bp2Role: "limitations or drawbacks (balanced view)",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some people think that [restate the idea in simple words]. In my opinion, [state your view clearly in simple words]. This essay will explain my opinion with clear reasons and examples.`,
    bp1: `To begin with, one important reason for my opinion is that [supporting reason 1]. For example, [insert a simple everyday example related to reason 1]. Additionally, another key reason is that [supporting reason 2]. For example, [insert a simple everyday example related to reason 2].`,
    bp2: `On the other hand, there are some limitations of [topic]. One concern is that [drawback or limitation 1]. For example, [insert a simple everyday example related to this concern]. Furthermore, [drawback or limitation 2] can also create problems for some people. However, these points do not change my overall opinion.`,
    concl: `In conclusion, [topic rephrased] has strong reasons on my side, even though it also has some limitations. Therefore, I believe that [restate your view in fresh simple words] because [your strongest reason in a few words].`
  },

  opinion_alternatives: {
    bp1Role: "support the chosen stance with two reasons",
    bp2Role: "propose alternative actions to take instead",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some institutions believe that [the practice in simple words] is useful, but I [agree / partially disagree / completely disagree] with this practice. This essay will explain my opinion and suggest some better alternative actions.`,
    bp1: `To begin with, one important reason for my view is that [reason 1]. For example, [insert a simple everyday example related to reason 1]. Additionally, another key reason is that [reason 2]. For example, [insert a simple everyday example related to reason 2].`,
    bp2: `On the other hand, there are better alternative actions instead of [the practice]. One helpful option is to [alternative action 1]. For example, [insert a short everyday example of how it helps]. Furthermore, another practical step is to [alternative action 2]. For example, [insert a short everyday example of how it helps].`,
    concl: `In conclusion, although [the practice rephrased] has a purpose, it can be unfair in some cases. Therefore, it is better to [restate the strongest alternative action] so that [the positive outcome in simple words].`
  },

  advantages_disadvantages: {
    bp1Role: "the main advantages",
    bp2Role: "the main disadvantages",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. [If the question asks for your opinion, add one sentence: In my opinion, the advantages outweigh the disadvantages / the disadvantages outweigh the advantages.] This essay will discuss the main advantages and disadvantages of [topic], supported by relevant examples.`,
    bp1: `To begin with, one important benefit of [topic] is that [advantage 1]. For example, [insert a simple everyday example related to advantage 1]. Additionally, another key advantage is that [advantage 2]. For example, [insert a simple everyday example related to advantage 2].`,
    bp2: `On the other hand, one major concern regarding [topic] is that [disadvantage 1]. For example, [insert a simple everyday example related to disadvantage 1]. Furthermore, [disadvantage 2] is another drawback that affects some people. For example, [insert a simple everyday example related to disadvantage 2].`,
    concl: `In conclusion, [topic rephrased] brings both clear benefits and real drawbacks. Therefore, [state which side is stronger, or give a short balanced recommendation, in simple words] because [short reason].`
  },

  positive_negative_impact: {
    bp1Role: "the positive effects",
    bp2Role: "the negative effects",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some people see this change as positive, while others see it as negative. In my opinion, it is a [mainly positive / mainly negative] development. This essay will look at both sides with examples.`,
    bp1: `To begin with, one important positive effect of [topic] is that [positive effect 1]. For example, [insert a simple everyday example related to this effect]. Additionally, another benefit is that [positive effect 2]. For example, [insert a simple everyday example related to this effect].`,
    bp2: `On the other hand, one major negative effect is that [negative effect 1]. For example, [insert a simple everyday example related to this effect]. Furthermore, [negative effect 2] can also cause problems for some people. For example, [insert a simple everyday example related to this effect].`,
    concl: `In conclusion, [topic rephrased] brings both positive and negative effects. Therefore, I believe it is a [mainly positive / mainly negative] development because [your strongest reason in a few words].`
  },

  problem_solution: {
    bp1Role: "the main problems or causes",
    bp2Role: "practical solutions matched to them",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This situation creates several [problems / difficulties] for [affected group in simple words]. This essay will discuss the main [problems / causes] and suggest some practical solutions.`,
    bp1: `To begin with, one major [problem / cause] is that [problem or cause 1]. For example, [insert a simple everyday example related to it]. Additionally, another serious [problem / cause] is that [problem or cause 2]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, there are practical solutions to these [problems / causes]. One useful step is to [solution 1], which helps to deal with the first [problem / cause]. For example, [insert a short everyday example of how it helps]. Furthermore, another helpful measure is to [solution 2], which answers the second [problem / cause]. For example, [insert a short everyday example of how it helps].`,
    concl: `In conclusion, [topic rephrased] causes real [problems / difficulties], but they can be reduced with the right actions. Therefore, [restate the strongest solution] should be the first step because [short reason].`
  },

  cause_effect: {
    bp1Role: "the main causes",
    bp2Role: "the effects that follow",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This essay will explain the main [causes / problems] of this situation and the effects it has on [affected group in simple words].`,
    bp1: `To begin with, one major [cause / problem] is that [cause 1]. For example, [insert a simple everyday example related to it]. Additionally, another important [cause / problem] is that [cause 2]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, these [causes / problems] lead to serious effects. One clear effect is that [effect 1]. For example, [insert a simple everyday example related to it]. Furthermore, [effect 2] is another result that affects many people. For example, [insert a simple everyday example related to it].`,
    concl: `In conclusion, [topic rephrased] happens for clear reasons and has real effects on daily life. Therefore, understanding [restate the main cause in a few words] is the first step to dealing with [the main effect in a few words].`
  },

  single_best_option: {
    bp1Role: "why the chosen problem is the most serious",
    bp2Role: "practical solutions for it",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. There are many serious problems in this area, but I believe the most pressing one is [chosen problem]. This essay will explain why this problem is so serious and what can be done about it.`,
    bp1: `To begin with, [chosen problem] is the most serious issue because [cause or challenge 1]. For example, [insert a simple everyday example related to it]. Additionally, [cause or challenge 2] makes the situation worse. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, there are practical solutions to this problem. One useful step is to [solution 1]. For example, [insert a short everyday example of how it helps]. Furthermore, another helpful measure is to [solution 2]. For example, [insert a short everyday example of how it helps].`,
    concl: `In conclusion, [chosen problem rephrased] is the most pressing problem and needs quick action. Therefore, [restate the strongest solution] should be the first step because [short reason].`
  },

  single_best_option_focus: {
    bp1Role: "why the chosen area matters",
    bp2Role: "examples, affected groups, research questions or likely findings",
    intro: `The topic of [paraphrased topic] has become increasingly important. If I were assigned to study it, I would focus on one area: [chosen focus area]. This essay will explain why this area matters and support the choice with examples.`,
    bp1: `To begin with, [chosen focus area] is important because [reason 1]. For example, [insert a simple relevant example]. Additionally, [reason 2] shows why this area deserves careful study. For example, [insert another relevant example].`,
    bp2: `A useful study could examine [research question, affected group or practical situation 1]. For example, [insert a concrete example]. It could also investigate [research question, affected group or practical situation 2], which would help explain [why this evidence matters].`,
    concl: `In conclusion, I would focus on [chosen focus area] because [strongest reason]. The examples above show why this area deserves focused study.`
  },

  discuss_both_views: {
    bp1Role: "reasons behind the first view",
    bp2Role: "reasons behind the second view",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some people believe that [view A in simple words], while others think that [view B in simple words]. This essay will discuss both views and then give my own opinion.`,
    bp1: `To begin with, people who support the first view say that [reason for view A]. For example, [insert a simple everyday example related to it]. Additionally, they also believe that [second reason for view A]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, people who support the second view argue that [reason for view B]. For example, [insert a simple everyday example related to it]. Furthermore, they point out that [second reason for view B]. For example, [insert a simple everyday example related to it].`,
    concl: `In conclusion, both views have their own reasons. Therefore, in my opinion, [state which view you support in simple words] because [your strongest reason in a few words].`
  },

  responsibility: {
    bp1Role: "why the chosen group holds the main responsibility",
    bp2Role: "the supporting role and limits of the other groups",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. People disagree about who should take the main responsibility for this issue. In my opinion, [chosen group: the government / companies / individuals] should carry the main responsibility. This essay will explain my reasons with examples.`,
    bp1: `To begin with, [chosen group] should take the main responsibility because [reason 1]. For example, [insert a simple everyday example related to it]. Additionally, [reason 2] also shows why [chosen group] is in the best position to act. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, the other groups also have a supporting role. [Other group] can help by [supporting action]. For example, [insert a simple everyday example related to it]. However, they cannot solve the problem alone because [limitation in simple words].`,
    concl: `In conclusion, while everyone has a part to play, [chosen group rephrased] should lead the effort. Therefore, [restate who is mainly responsible] because [your strongest reason in a few words].`
  },

  two_option_preference: {
    bp1Role: "reasons for your chosen option",
    bp2Role: "brief contrast or further support, ending on your choice",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Some people prefer [option A in simple words], while others prefer [option B in simple words]. In my opinion, [chosen option] is the better choice. This essay will explain my preference with clear reasons and examples.`,
    bp1: `To begin with, one important reason I prefer [chosen option] is that [reason 1]. For example, [insert a simple everyday example related to it]. Additionally, another key reason is that [reason 2]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, [the other option] also has some good points, such as [brief contrast point OR a third supporting reason]. For example, [insert a simple everyday example related to it]. However, I still believe [chosen option] is better because [short explanation].`,
    concl: `In conclusion, both options have their own value, but [chosen option rephrased] works better for most people. Therefore, I would choose [chosen option] because [your strongest reason in a few words].`
  },

  example_specific: {
    bp1Role: "your main reasons with concrete everyday examples",
    bp2Role: "how the measure looks in real daily life",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This question is about one specific measure: [restate the rule or measure in simple words]. In my opinion, [state your position on this measure clearly]. This essay will explain my position with real, everyday examples.`,
    bp1: `To begin with, one important reason for my position is that [main point 1]. For example, [insert a very concrete everyday example related to it]. Additionally, another key reason is that [main point 2]. For example, [insert a very concrete everyday example related to it].`,
    bp2: `On the other hand, this measure can also be judged by daily life. One clear point is that [supporting point or example 1]. For example, [insert a very concrete everyday situation related to it]. Furthermore, [supporting point or example 2] shows the same idea in practice. For example, [insert a very concrete everyday situation related to it].`,
    concl: `In conclusion, [restate the measure in fresh words] should be judged by how it works in real life. Therefore, I [restate your position in fresh simple words] because [your strongest reason in a few words].`
  },

  policy_recommendation: {
    bp1Role: "your first recommended actions and why they work",
    bp2Role: "further measures and the support they need",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This situation calls for clear and practical action. This essay will recommend some useful steps and explain why they can work.`,
    bp1: `To begin with, one useful step is to [recommended action 1]. This works because [short reason in simple words]. For example, [insert a simple everyday example of how it helps]. Additionally, another helpful step is to [recommended action 2]. For example, [insert a simple everyday example of how it helps].`,
    bp2: `On the other hand, good plans also need support to work in real life. One more practical measure is to [recommended action or support 1]. For example, [insert a simple everyday example of how it helps]. Furthermore, [recommended action or support 2] will make the results stronger. For example, [insert a simple everyday example of how it helps].`,
    concl: `In conclusion, [topic rephrased] can be improved with practical steps. Therefore, [restate the action that should come first] should be the starting point because [short reason].`
  },

  rights_ethics: {
    bp1Role: "your moral reasons (fairness, harm, freedom, honesty)",
    bp2Role: "the opposing moral view and why it is weaker",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This question asks whether [restate the issue in simple words] is right or fair. In my opinion, [state your moral position clearly in simple words]. This essay will explain my position with clear reasons and examples.`,
    bp1: `To begin with, one important reason for my position is that [moral reason 1, such as fairness, harm, freedom, or honesty]. For example, [insert a simple everyday example related to it]. Additionally, another key reason is that [moral reason 2]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, some people see this issue differently. They may argue that [opposing point or further reason 1]. For example, [insert a simple everyday example related to it]. However, [answer that point in simple words], and [opposing point or further reason 2] does not change the main question of right and wrong.`,
    concl: `In conclusion, [restate the issue in fresh words] is a question of what is right, not only what is useful. Therefore, I believe [restate your moral position in fresh simple words] because [your strongest reason in a few words].`
  },

  future_prediction: {
    bp1Role: "the changes you predict, with early signs today",
    bp2Role: "the conditions and factors that shape the outcome",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This question asks what will happen in the future. In my opinion, [state your clear prediction in simple words]. This essay will explain the reasons behind my prediction with examples.`,
    bp1: `To begin with, one important change I expect is that [predicted change 1]. For example, [insert a simple everyday example of early signs we can already see today]. Additionally, another likely change is that [predicted change 2]. For example, [insert a simple everyday example of early signs related to it].`,
    bp2: `On the other hand, the future also depends on some conditions. One key factor is that [factor or further change 1]. For example, [insert a simple everyday example related to it]. Furthermore, [factor or further change 2] could also shape the outcome. For example, [insert a simple everyday example related to it].`,
    concl: `In conclusion, [topic rephrased] is likely to change in clear ways. Therefore, I predict that [restate your prediction in fresh simple words] because [your strongest reason in a few words].`
  },

  social_impact: {
    bp1Role: "the first big effects on society",
    bp2Role: "further effects on how people live together",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This trend affects not only individuals but society as a whole. This essay will discuss its main effects on society, such as families, communities, and workplaces.`,
    bp1: `To begin with, one important social effect is that [social effect 1]. For example, [insert a simple everyday example about families, neighbours, or workplaces]. Additionally, another key effect is that [social effect 2]. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, society also feels this trend in other ways. One further effect is that [social effect 3]. For example, [insert a simple everyday example related to it]. Furthermore, [social effect 4] changes how people live together. For example, [insert a simple everyday example related to it].`,
    concl: `In conclusion, [topic rephrased] has real effects on how people live together. Therefore, [sum up the overall effect on society in simple words] because [your strongest reason in a few words].`
  },

  education_effectiveness: {
    bp1Role: "where and why the approach works",
    bp2Role: "its limits and what it depends on",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. This question asks whether [restate the teaching or learning approach in simple words] really works. In my opinion, [state your verdict in simple words]. This essay will judge this approach with clear examples.`,
    bp1: `To begin with, this approach works well in some ways. One important strength is that [strength 1]. For example, [insert a simple classroom or study example related to it]. Additionally, [strength 2] also helps students. For example, [insert a simple classroom or study example related to it].`,
    bp2: `On the other hand, this approach also has limits. One clear weakness is that [weakness or condition 1]. For example, [insert a simple classroom or study example related to it]. Furthermore, [weakness or condition 2] can reduce its results. For example, [insert a simple classroom or study example related to it].`,
    concl: `In conclusion, [restate the approach in fresh words] has both strengths and limits. Therefore, my verdict is that [state your final judgement in simple words] because [your strongest reason in a few words].`
  },

  importance_reasons: {
    bp1Role: "why the goal is important",
    bp2Role: "the obstacles that make it hard to achieve",
    intro: `The topic of [paraphrased topic] has become increasingly important in recent years and has attracted different opinions. Most people agree that [restate the goal in simple words] matters, but it is not easy to achieve. This essay will explain why it is important and why it is difficult to reach.`,
    bp1: `To begin with, [the goal] is important for clear reasons. One key reason is that [reason for importance 1]. For example, [insert a simple everyday example related to it]. Additionally, [reason for importance 2] also shows its value. For example, [insert a simple everyday example related to it].`,
    bp2: `On the other hand, reaching [the goal] is difficult in real life. One major obstacle is that [obstacle 1]. For example, [insert a simple everyday example related to it]. Furthermore, [obstacle 2] makes it even harder. For example, [insert a simple everyday example related to it].`,
    concl: `In conclusion, [the goal rephrased] is important, yet hard to achieve. Therefore, [name the biggest obstacle in a few words] is the main challenge that people must understand first.`
  }
};

/* Relation/legacy variants that share a skeleton. */
const TYPE_TEMPLATE_ALIASES = {
  advantages_disadvantages_opinion: "advantages_disadvantages",
  advantages_disadvantages_scope: "advantages_disadvantages",
  causes_solutions: "problem_solution",
  problems_solutions: "problem_solution",
  cause_solution: "problem_solution",
  problem_effect: "cause_effect",
  causes_effects: "cause_effect",
  problems_effects: "cause_effect",
  compare_two_sides: "advantages_disadvantages",
  blessing_curse: "positive_negative_impact",
  positive_negative_impacts: "positive_negative_impact",
  single_focus: "two_option_preference"
};

function getTypeTemplateStructure(questionType, fallbackTemplate) {
  const key = TYPE_TEMPLATE_ALIASES[questionType] || questionType;
  const t = QUESTION_TYPE_TEMPLATES[key];
  if (!t) return fallbackTemplate;
  return {
    ...(fallbackTemplate || {}),
    bp1Role: t.bp1Role,
    bp2Role: t.bp2Role,
    intro: t.intro,
    bp1: t.bp1,
    bp2: t.bp2,
    concl: t.concl
  };
}

/* Band 6 swaps in the per-type frame; every other template passes through. */
function getEffectiveTemplateForEssay(e, template) {
  const bag = getTemplatesBag();
  const effectiveTplKey = (e.templateChoice && e.templateChoice !== 'default') ? e.templateChoice : (bag.default || 'band9');
  if (effectiveTplKey !== 'band6') return template;
  const t = getActiveQuestionType(e);
  const isFocus = (t === 'single_best_option') && (e.secondaryFeatures || []).includes('focus_area');
  const structureKey = isFocus ? 'single_best_option_focus' : t;
  return getTypeTemplateStructure(structureKey, template);
}

function getDefaultTemplates() {
  return {
    band6: BAND6_TEMPLATE,
    band9: BAND9_TEMPLATE,
    custom: BAND9_TEMPLATE,
    default: 'band9'
  };
}

function cleanAndParseJSON(text) {
  if (typeof text !== 'string') return text;
  let cleaned = text.trim();
  
  // Remove markdown code block markers
  cleaned = cleaned.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  
  // Find first '{' or '[' and last '}' or ']'
  const firstBrace = cleaned.indexOf('{');
  const firstBracket = cleaned.indexOf('[');
  let startIndex = -1;
  let endIndex = -1;
  
  if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
    startIndex = firstBrace;
    endIndex = cleaned.lastIndexOf('}');
  } else if (firstBracket !== -1) {
    startIndex = firstBracket;
    endIndex = cleaned.lastIndexOf(']');
  }
  
  if (startIndex !== -1 && endIndex !== -1 && endIndex > startIndex) {
    cleaned = cleaned.substring(startIndex, endIndex + 1);
  }
  
  // Strip lines starting with // (comment lines)
  cleaned = cleaned.replace(/^\s*\/\/.*$/gm, '');

  // Strip block comments: /* ... */
  cleaned = cleaned.replace(/\/\*[\s\S]*?\*\//g, '');

  // Strip trailing commas before closing braces/brackets
  cleaned = cleaned.replace(/,\s*([\]}])/g, '$1');

  try {
    return JSON.parse(cleaned);
  } catch (err) {
    console.warn("Standard JSON parse failed, attempting quote/smart quote healing. Error:", err.message);
    
    // Attempt to replace smart quotes
    cleaned = cleaned
      .replace(/[\u201C\u201D\u201E\u201F\u2033\u2036]/g, '"')
      .replace(/[\u2018\u2019\u201A\u201B\u2032\u2035]/g, "'");

    try {
      return JSON.parse(cleaned);
    } catch (err2) {
      throw new Error(`JSON parsing failed: ${err2.message}. Response snippet: ${text.slice(0, 200)}...`);
    }
  }
}


function getAuthStorageValue(key) {
  // sessionStorage wins when localStorage is full and contains a stale value.
  try {
    const sessionValue = sessionStorage.getItem(key);
    if (sessionValue) return sessionValue;
  } catch (_) { /* keep going */ }
  try { return localStorage.getItem(key) || ''; }
  catch (_) { return ''; }
}

function setAuthStorageValue(key, value) {
  // Prefer durable localStorage, but authentication must never fail simply
  // because practice/history data has filled the browser's local quota.
  try {
    localStorage.setItem(key, value);
    try { sessionStorage.removeItem(key); } catch (_) {}
    return 'local';
  } catch (error) {
    console.warn('[auth] localStorage unavailable/full; using sessionStorage for', key, error?.name || error);
    try {
      sessionStorage.setItem(key, value);
      return 'session';
    } catch (sessionError) {
      console.warn('[auth] sessionStorage unavailable; keeping auth in memory for this page.', sessionError?.name || sessionError);
      return 'memory';
    }
  }
}

function removeAuthStorageValue(key) {
  try { localStorage.removeItem(key); } catch (_) {}
  try { sessionStorage.removeItem(key); } catch (_) {}
}

const practiceStorage = PracticeStorage.create({local:()=>window.localStorage,session:()=>window.sessionStorage,database:()=>window.indexedDB});

const LocalStore = {
  get(k){ try{ const i=practiceStorage.getItem(k); return i?JSON.parse(i):null; }catch(e){ return null; } },
  set(k,v){ try{ practiceStorage.setItem(k,JSON.stringify(v)); return true; }catch(e){ return false; } },
  remove(k){ try{ practiceStorage.removeItem(k); return true; }catch(e){ return false; } },
  getUserId(){ return getAuthStorageValue('pte_user_id'); },
  setUserId(id){ if (id) return setAuthStorageValue('pte_user_id', id); removeAuthStorageValue('pte_user_id'); return 'cleared'; }
};

// Account names are stored lowercase by the API.  Always use that canonical
// identity for local keys and sync URLs so logging in as "Student" on one
// device and "student" on another reaches the same cloud record.
function canonicalClientUserId(value) {
  if (window.EssayAttemptSync?.canonicalUserId) return window.EssayAttemptSync.canonicalUserId(value);
  return String(value || '').trim().toLowerCase();
}

// All practice uses the same signed-in account. Browser storage is the
// recovery queue; the authenticated sync endpoint is the durable copy.
const accountProgressMemory = new Map();
const accountCloudSnapshot = new Map();
function localAccountProgress(uid = currentUserId) {
  uid = canonicalClientUserId(uid);
  const get = suffix => LocalStore.get(`pte_${uid}_${suffix}`);
  const scratch = get('scratch') || {}, scratchUpdatedAt = get('scratchUpdatedAt') || {};
  const cached = {
    attempted: get('attempted') || [], summaries: get('summaries') || {}, scores: get('scores') || {}, history: get('history') || {},
    essays: get('essays') || [], essayLibraryDeleted: get('essayLibraryDeleted') || {}, vocabProgress: get('vocabProgress') || {},
    scratch: Object.fromEntries(Object.entries(scratch).map(([id, text]) => [id, { text, updatedAt: scratchUpdatedAt[id] || 0 }])),
    essayDraft: LocalStore.get('ipt_essay_draft_v1:' + encodeURIComponent(uid)),
    readingProgress: LocalStore.get('ipt_reading_v1:' + encodeURIComponent(uid)) || {}
  };
  return window.AccountProgress.mergeProgress(accountProgressMemory.get(uid) || {}, cached);
}

function cacheAccountProgress(data, uid = currentUserId) {
  uid = canonicalClientUserId(uid);
  accountProgressMemory.set(uid, data);
  let saved = true;
  const set = (key, value) => { if (!LocalStore.set(key, value)) saved = false; };
  for (const key of ['attempted', 'summaries', 'scores', 'history', 'essays', 'essayLibraryDeleted', 'vocabProgress']) set(`pte_${uid}_${key}`, data[key]);
  set(`pte_${uid}_scratch`, Object.fromEntries(Object.entries(data.scratch || {}).map(([id, value]) => [id, value.text || ''])));
  set(`pte_${uid}_scratchUpdatedAt`, Object.fromEntries(Object.entries(data.scratch || {}).map(([id, value]) => [id, value.updatedAt || 0])));
  set('ipt_reading_v1:' + encodeURIComponent(uid), data.readingProgress);
  if (data.essayDraft) set('ipt_essay_draft_v1:' + encodeURIComponent(uid), data.essayDraft);
  return saved;
}

function captureAccountProgress(options = {}) {
  if (!currentUserId || !userProfile || !window.AccountProgress) return null;
  const owner = canonicalClientUserId(currentUserId);
  const cached = options.localOnly ? Object.fromEntries(['essays', 'essayLibraryDeleted', 'vocabProgress', 'attempted']
    .map(key => [key, LocalStore.get(`pte_${owner}_${key}`) || (['essays', 'attempted'].includes(key) ? [] : {})])) : localAccountProgress();
  const library = window.AccountProgress.stampLibrary(essays, cached.essays, cached.essayLibraryDeleted);
  essays = library.essays;
  const progress = { ...cached, ...library,
    attempted: [...new Set([...cached.attempted, ...attempted])],
    vocabProgress: window.AccountProgress.stampVocab(userProfile.vocabProgress, cached.vocabProgress)
  };
  userProfile.vocabProgress = progress.vocabProgress;
  if (options.localOnly) {
    accountProgressMemory.set(owner, { ...(accountProgressMemory.get(owner) || {}), ...progress });
    for (const key of ['essays', 'essayLibraryDeleted', 'vocabProgress', 'attempted']) {
      if (!window.AccountProgress.equal(cached[key], progress[key])) LocalStore.set(`pte_${owner}_${key}`, progress[key]);
    }
  } else cacheAccountProgress(progress);
  return progress;
}

function receiveAccountProgress(remote, initial = false, options = {}) {
  if (!currentUserId || !window.AccountProgress) return remote;
  // Full GET reconciliation replaces the cloud baseline. Compact POST responses
  // are partial by design; replacing the baseline with one would make the next
  // queued delta look like the student's entire profile changed.
  if (!options.partial) accountCloudSnapshot.set(canonicalClientUserId(currentUserId), remote);
  const studyPlanChanged = userProfile && Number(remote?.studyPlan?.updatedAt || 0) > Number(userProfile.studyPlan?.updatedAt || 0);
  if (studyPlanChanged) {
    userProfile.studyPlan = remote.studyPlan;
    LocalStore.set(`pte_${canonicalClientUserId(currentUserId)}_studyPlan`, remote.studyPlan);
  }
  const local = initial ? localAccountProgress() : captureAccountProgress() || localAccountProgress();
  const merged = window.AccountProgress.mergeProgress(remote, local);
  const changed = key => !window.AccountProgress.equal(local[key], merged[key]);
  const progressChanged = !window.AccountProgress.equal(local, merged);
  if (initial || progressChanged) cacheAccountProgress(merged);
  attempted = new Set(merged.attempted);
  essays = merged.essays;
  if (userProfile) userProfile.vocabProgress = merged.vocabProgress;
  if (!initial && (progressChanged || studyPlanChanged)) {
    if (changed('readingProgress')) window.ReadingPractice?.receiveProgress?.(merged.readingProgress, currentUserId);
    const editing = document.activeElement?.matches?.('input,textarea,select,[contenteditable="true"]');
    if (!editing) {
      if (changed('essays') || changed('essayLibraryDeleted')) {
        if (!currentId || !getCurrent()) currentId = essays[0]?.id || null;
        renderList(); loadCurrent(); renderPreview();
      }
      if (changed('vocabProgress')) {
        if (currentVocabCategory) renderVocabMain();
        updateVocabProgressSummary();
      }
      const input = document.getElementById('summaryInput');
      if (input && changed('summaries')) { input.value = merged.summaries[swtPassageStorageId()]?.text || ''; onSummaryInput(); }
      const scratch = document.getElementById('scratchInput');
      if (scratch && changed('scratch')) scratch.value = merged.scratch[swtPassageStorageId()]?.text || '';
      if (practiceState.view === 'write' && !practiceSubmissionPending && window.AccountProgress.time(merged.essayDraft?.updatedAt) > portalDraftRevision) {
        restorePortalEssayDraft();
        if (document.getElementById('practiceScreen')?.classList.contains('show')) renderPracticeMain();
      }
    }
    updatePortalResume(); updateDashboard();
  }
  return { ...remote, ...merged };
}

function accountSyncPayload(full) {
  const previous = accountCloudSnapshot.get(canonicalClientUserId(currentUserId)) || {};
  const out = { ...window.AccountProgress.progressDelta(previous, full) };
  for (const key of ['email', 'templates', 'currentId', 'quotaUsed', 'quotaDate', 'studyPlan']) {
    const next = key === 'studyPlan' ? (full[key] || {}) : full[key];
    if (!window.AccountProgress.equal(previous[key], next)) out[key] = next;
  }
  const oldAttempts = new Map((previous.practiceHistory || []).map(a => [String(a.id), a]));
  const practiceHistory = (full.practiceHistory || []).filter(a => !window.AccountProgress.equal(a, oldAttempts.get(String(a.id))));
  const practiceHistoryDeleted = (full.practiceHistoryDeleted || []).filter(id => !(previous.practiceHistoryDeleted || []).includes(id));
  if (practiceHistory.length) out.practiceHistory = practiceHistory;
  if (practiceHistoryDeleted.length) out.practiceHistoryDeleted = practiceHistoryDeleted;
  return out;
}

function practiceHistoryCacheKey(uid = currentUserId) {
  const id = canonicalClientUserId(uid);
  return id ? `pte_${id}_practiceHistory` : 'ipt_practice';
}

function practiceHistoryDeletedCacheKey(uid = currentUserId) {
  const id = canonicalClientUserId(uid);
  return id ? `pte_${id}_practiceHistoryDeleted` : 'ipt_practice_deleted';
}

function getCachedPracticeHistory(uid = currentUserId) {
  const value = LocalStore.get(practiceHistoryCacheKey(uid));
  return Array.isArray(value) ? value : [];
}

function getCachedPracticeHistoryDeleted(uid = currentUserId) {
  const value = LocalStore.get(practiceHistoryDeletedCacheKey(uid));
  return Array.isArray(value) ? value : [];
}

function cachePracticeHistory(history, deleted = practiceHistoryDeleted, uid = currentUserId) {
  LocalStore.set(practiceHistoryCacheKey(uid), Array.isArray(history) ? history : []);
  LocalStore.set(practiceHistoryDeletedCacheKey(uid), Array.isArray(deleted) ? deleted : []);
}

function mergePracticeHistoryClient(serverHistory, localHistory, deleted = []) {
  if (window.EssayAttemptSync?.mergeHistory) {
    return window.EssayAttemptSync.mergeHistory(serverHistory, localHistory, deleted);
  }
  const removed = new Set((deleted || []).map(id => String(id)));
  const byId = new Map();
  [...(serverHistory || []), ...(localHistory || [])].forEach(item => {
    if (!item || typeof item !== 'object' || (item.id && removed.has(String(item.id)))) return;
    const key = item.id ? String(item.id) : `${item.date || item.timestamp || ''}|${item.essayText || ''}`;
    const previous = byId.get(key);
    const time = Number(item.updatedAt || item.date || Date.parse(item.timestamp || '') || 0);
    const previousTime = Number(previous?.updatedAt || previous?.date || Date.parse(previous?.timestamp || '') || 0);
    if (!previous || time >= previousTime) byId.set(key, { ...item });
  });
  return [...byId.values()].sort((a, b) => (Number(b.updatedAt || b.date || 0) - Number(a.updatedAt || a.date || 0))).slice(0, 50);
}

function mergePracticeDeletedClient(serverDeleted, localDeleted) {
  if (window.EssayAttemptSync?.mergeDeleted) return window.EssayAttemptSync.mergeDeleted(serverDeleted, localDeleted);
  return [...new Set([...(serverDeleted || []), ...(localDeleted || [])].map(id => String(id).trim()).filter(Boolean))].slice(-200);
}

// ============================================================
//  AUTH FLOW
// ============================================================
function showLogin() {
  document.getElementById('expiryReminder')?.close();
  if (portalWorkspace) portalWorkspace.reset();
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('appShell').style.display = 'none';
  document.body.style.overflow = 'hidden';
}
function hideLogin() {
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appShell').style.display = 'grid';
  checkPortalExpiry();
  void globalThis.SwtRecovery?.ready();
  document.body.style.overflow = '';
}

let isSignupMode = false;
function toggleSignupMode(signup) {
  isSignupMode = signup;
  document.getElementById('loginForm').style.display = isSignupMode ? 'none' : 'block';
  document.getElementById('registerForm').style.display = isSignupMode ? 'block' : 'none';
  document.getElementById('forgotPasswordForm').style.display = 'none';
  hideLoginError();
  hideRegisterError();
  hideForgotPasswordError();
}

function showLoginError(msg) {
  const el = document.getElementById('loginError');
  el.textContent = msg;
  el.classList.add('show');
}
function hideLoginError() { document.getElementById('loginError').classList.remove('show'); }

function showRegisterError(msg) {
  const el = document.getElementById('registerError');
  el.textContent = msg;
  el.classList.add('show');
}
function hideRegisterError() { document.getElementById('registerError').classList.remove('show'); }

const SECRET_QUESTIONS_MAP = {
  pet: "What was the name of your first pet?",
  school: "What primary school did you attend?",
  city: "What city were you born in?",
  mother: "What is your mother's maiden name?",
  food: "What is your favourite food?",
  friend: "What was your childhood best friend's name?"
};

function toggleForgotPasswordMode(show) {
  const loginForm = document.getElementById('loginForm');
  const registerForm = document.getElementById('registerForm');
  const forgotForm = document.getElementById('forgotPasswordForm');
  if (!loginForm || !forgotForm) return;
  loginForm.style.display = show ? 'none' : 'block';
  if (registerForm) registerForm.style.display = 'none';
  forgotForm.style.display = show ? 'block' : 'none';
  hideLoginError();
  hideForgotPasswordError();
  if (show) document.getElementById('forgotUsername')?.focus();
}

function showForgotPasswordError(msg) {
  const el = document.getElementById('forgotPasswordError');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
}
function hideForgotPasswordError() {
  document.getElementById('forgotPasswordError')?.classList.remove('show');
}

async function handleLoginSubmit(ev) {
  ev.preventDefault();if(document.getElementById('loginSubmitBtn')?.disabled)return;
  const revision = ++authFlowRevision;
  const u = document.getElementById('loginUsername').value.trim();
  const pw = document.getElementById('loginPassword').value;
  const btn = document.getElementById('loginSubmitBtn');
  btn.disabled = true;
  btn.textContent = 'Signing in...';
  hideLoginError();

  let d = null;
  try {
    const r = await fetch(API_URL+'/api/auth/login',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      signal:AbortSignal.timeout(20000),body:JSON.stringify({username:u,password:pw})
    });
    d = await r.json().catch(() => null);
    if (revision !== authFlowRevision) return;
    if (!r.ok || !d || !d.success) {
      if(d?.code==='PORTAL_ACCESS_EXPIRED'){
        toggleSignupMode(true);
        setRenewal(true);
        document.getElementById('regUsername').value=u;
        showRegisterError(d.error+' Renew below to keep your history.');
      }
      showLoginError(d?.error || (r.ok ? 'Login failed.' : 'Unable to sign in. Please try again.'));
      btn.disabled = false;
      btn.textContent = 'Sign in';
      return;
    }
    if (!d.token) {
      showLoginError('Sign-in session could not be created. Please try again.');
      btn.disabled = false;
      btn.textContent = 'Sign in';
      return;
    }
  } catch(e) {
    if (revision !== authFlowRevision) return;
    console.error('[auth] Login request failed:', e);
    showLoginError('Connection error. Try again.');
    btn.disabled = false;
    btn.textContent = 'Sign in';
    return;
  }

  sessionToken = d.token;
  setAuthStorageValue('pte_session_token', d.token);
  try {
    await enterApp(d.user?.username || canonicalClientUserId(u));
  } catch (e) {
    if (revision !== authFlowRevision) return;
    console.error('[auth] Workspace failed after successful login:', e);
    showLoading(false);
    showLogin();
    showLoginError('Signed in successfully, but the workspace could not finish loading. Refresh this page to continue.');
    btn.disabled = false;
    btn.textContent = 'Sign in';
  }
}

function setRenewal(renew){
  document.getElementById('renewPlan').checked=renew;
  const email=document.getElementById('regEmail');
  email.disabled=renew;
  email.parentElement.hidden=renew;
  document.getElementById('renewPasswordField').hidden=!renew;
  document.getElementById('regPassword').disabled=!renew;
  document.getElementById('welcomeNotice').hidden=renew;
}
async function handleRegisterSubmit(ev){
  ev.preventDefault();
  const btn=document.getElementById('regSubmitBtn');
  if(btn.disabled)return;
  btn.disabled=true;
  hideRegisterError();
  const value=id=>document.getElementById(id).value;
  try{
    const response=await fetch(API_URL+'/api/portal/checkout',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({username:value('regUsername'),password:document.getElementById('renewPlan').checked?value('regPassword'):undefined,email:value('regEmail'),
        renew:document.getElementById('renewPlan').checked,plan:ev.target.elements.plan.value})});
    const data=await response.json();
    if(data.url)location.assign(data.url);
    else showRegisterError(data.error||'Unable to start checkout.');
  }catch{showRegisterError('Unable to start checkout. Please try again.');}
  finally{btn.disabled=false;}
}
let reminderShown='';
async function checkPortalExpiry(){
  try { if (sessionToken && sessionStorage.getItem('pte_impersonate_token')===sessionToken) return; }
  catch { return; }
  const token=sessionToken,uid=currentUserId;
  if(!uid||!token||document.hidden||document.getElementById('appShell').style.display==='none')return;
  const today=new Date(Date.now()+36000000).toISOString().slice(0,10);
  const key='ipt-expiry:'+uid;
  if(reminderShown===key+today)return;
  try{if(localStorage.getItem(key)===today)return;}catch{}
  try{
    const r=await fetch(API_URL+'/api/portal/access',{headers:{'x-session-token':token}});
    if(!r.ok)return;
    const {expiresOn}=await r.json();
    const days=(Date.parse(expiresOn)-Date.parse(today))/86400000;
    if(!expiresOn||days<0||days>=7||token!==sessionToken||uid!==currentUserId)return;
    document.getElementById('expiryDate').textContent='Your access ends on '+new Date(expiresOn).toLocaleDateString('en-AU',{dateStyle:'long',timeZone:'UTC'})+' (Brisbane time).';
    document.getElementById('expiryReminder').showModal();
    reminderShown=key+today;
    localStorage.setItem(key,today);
  }catch{}
}
setInterval(checkPortalExpiry,15*60*1000);
document.addEventListener('visibilitychange',checkPortalExpiry);
window.addEventListener('load',async()=>{
  const params=new URLSearchParams(location.search);
  if(params.get('portal')==='cancelled')showLoginError('Checkout cancelled. No payment was made.');
  const order=params.get('order');
  if(params.get('portal')!=='paid'||!order)return;
  showLoginError('Checking payment with Stripe…');
  for(let i=0;i<12;i++){
    try{
      const r=await fetch(API_URL+'/api/portal/order/'+encodeURIComponent(order));
      const {expiresOn}=await r.json();
      if(expiresOn){showLoginError('Payment confirmed. New students, check your email for login details. If needed, use Forgot password. Access runs through '+expiresOn+'.');return;}
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,1500));
  }
  showLoginError('Payment confirmation pending. Please contact IPT Brisbane before paying again.');
});

function signOutUser() { signOut(); }

function exitImpersonation() {
  sessionStorage.removeItem('pte_impersonate_token');
  const url = new URL(window.location);
  url.searchParams.delete('impersonate');
  window.history.replaceState({}, document.title, url.pathname + url.search);
  window.location.reload();
}
window.exitImpersonation = exitImpersonation;

function signOut() {
  globalThis.EssayGuide?.close();
  authFlowRevision++;window.PortalAuthBoot?.cancel?.();
  savePortalEssayDraft();
  resetWritingLabFrame();
  window.RandomPractice?.reset?.();
  window.SpeakingPractice?.reset();
  window.ReadingPractice?.leave();
  captureAccountProgress();
  flushPendingSyncOnExit();
  window.ReadingPractice?.reset();
  stopPracticeTimer();
  stopLoadingMessages();
  practiceState = emptyPracticeState();
  currentUserId = '';
  sessionToken = '';
  globalThis.SwtRecovery?.reset();
  swtResultSubmission = null;
  swtResultPassage = null;
  document.getElementById('swtResponseExamples')?.replaceChildren();
  removeAuthStorageValue('pte_session_token');
  sessionStorage.removeItem('pte_impersonate_token');
  LocalStore.setUserId('');
  userProfile = null;
  essays = [];
  currentId = null;
  practiceHistoryDeleted = [];
  syncQueued = false;
  clearTimeout(syncTimer);

  const banner = document.getElementById('impersonateBanner');
  if (banner) banner.style.display = 'none';

  showLogin();
  toggleSignupMode(false);
  document.getElementById('loginUsername').value = '';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginSubmitBtn').disabled = false;
  document.getElementById('loginSubmitBtn').textContent = 'Sign in';
  removeAdminPortalEntry();
}

function changePassword() {
  if (sessionStorage.getItem('pte_impersonate_token')) {
    toast('Password changes are unavailable while viewing another account.', true);
    return;
  }
  const form = document.getElementById('changePasswordForm');
  const status = document.getElementById('changePasswordStatus');
  if (!form) return;
  form.hidden = !form.hidden;
  if (status) status.textContent = '';
  if (!form.hidden) document.getElementById('changeCurrentPassword')?.focus();
}

async function submitPasswordChange(ev) {
  ev.preventDefault();
  const passwordOwner=currentUserId,passwordToken=sessionToken;
  const currentPassword = document.getElementById('changeCurrentPassword')?.value || '';
  const newPassword = document.getElementById('changeNewPassword')?.value || '';
  const confirmPassword = document.getElementById('changeConfirmPassword')?.value || '';
  const status = document.getElementById('changePasswordStatus');
  const button = document.getElementById('changePasswordSubmit');
  const fail = message => {
    if (status) { status.textContent = message; status.style.color = 'var(--accent)'; }
  };
  if (!currentPassword) return fail('Enter your current password.');
  if (newPassword.length < 8) return fail('New password must be at least 8 characters.');
  if (newPassword !== confirmPassword) return fail('New passwords do not match.');

  if (button) { button.disabled = true; button.textContent = 'Updating…'; }
  if (status) { status.textContent = ''; status.style.color = 'var(--ink-mute)'; }
  try {
    const r = await fetch(API_URL + '/api/auth/change-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-session-token': sessionToken },
      body: JSON.stringify({ oldPassword: currentPassword, newPassword })
    });
    const d = await r.json().catch(() => ({}));
    if(currentUserId!==passwordOwner||sessionToken!==passwordToken)return;
    if (r.status === 401 || r.status === 403) {
      handleAuthExpired();
      return;
    }
    if (!r.ok || !d.success) return fail(d.error || 'Password could not be changed.');
    if(d.token){sessionToken=d.token;setAuthStorageValue('pte_session_token',d.token);}
    document.getElementById('changeCurrentPassword').value = '';
    document.getElementById('changeNewPassword').value = '';
    document.getElementById('changeConfirmPassword').value = '';
    document.getElementById('changePasswordForm').hidden = true;
    toast('Password changed successfully ✓');
  } catch (err) {
    fail('Connection error. Please try again.');
  } finally {
    if (button) { button.disabled = false; button.textContent = 'Update password'; }
  }
}

// ============================================================
//  SYNC AND PERSISTENCE ENGINE
// ============================================================

async function enterApp(uid) {
  if (!portalWorkspace) initialisePortalWorkspace();
  if (!portalWorkspace) throw new Error('Portal workspace is unavailable.');
  const entryToken = sessionToken;
  await practiceStorage.ready;
  if (entryToken !== sessionToken) return;
  clearTimeout(portalDraftTimer);
  stopPracticeTimer();
  practiceState = emptyPracticeState();
  uid = canonicalClientUserId(uid);
  currentUserId = uid;
  await refreshSpeakingAccess(uid);
  offlineMode = false;
  currentUser = { uid: uid, email: uid.includes('@') ? uid : (uid + '@ptewriting.com') };
  LocalStore.setUserId(uid);
  document.getElementById('userAvatar').textContent = uid.slice(0, 2).toUpperCase();
  document.getElementById('userName').textContent = uid;
  hideLogin();
  portalWorkspace.activate('dashboard', { history: 'none', focus: false });
  
  // Account data and the public SWT passage bank are independent. Loading
  // them in parallel removes a full network round trip from sign-in.
  const passagesPromise = loadPassages();
  const ok = await loadUserData(uid);
  if (!ok) {
    await passagesPromise.catch(() => {});
    return;
  }

  await passagesPromise;
  loadStoredData();
  if (typeof loadPassage === 'function') loadPassage(1);
  showSwtScreen('swtPracticeScreen');
  
  if (!currentId || !getCurrent()) {
    currentId = essays[0]?.id || null;
  }
  renderList();
  loadCurrent();
  renderPreview();
  setZoom(0.7);
  updateDashboard();
  restorePortalEssayDraft(true);
  portalWorkspace.start();
  checkAIStatus();
  removeAdminPortalEntry();

  // Prompt existing users if they don't have a real email address configured
  checkUserEmailRequirement();
}

async function fetchAccountProgress(url, options, sameSession) {
  // Reads can safely retry during the short volume-backed deployment gap.
  for (let attempt = 0; ; attempt++) {
    if (!sameSession()) throw new Error('Account session changed');
    try {
      const response = await fetch(url, { ...options, signal: AbortSignal.timeout(20000) });
      if (![502, 503, 504].includes(response.status) || attempt >= 3) return response;
    } catch (error) {
      if (attempt >= 3 || !sameSession()) throw error;
    }
    await new Promise(resolve => setTimeout(resolve, 2000 * (2 ** attempt)));
  }
}

async function loadUserData(uid) {
  uid = canonicalClientUserId(uid);
  const token = sessionToken;
  const sameSession = () => uid === canonicalClientUserId(currentUserId) && token === sessionToken;
  setSync('syncing', 'Loading...');
  try {
    const r = await fetchAccountProgress(API_URL + '/api/sync/' + encodeURIComponent(uid), {
      cache: 'no-store', signal: AbortSignal.timeout(20000),
      headers: { 'x-session-token': token }
    }, sameSession);
    if (!sameSession()) return false;
    if (r.status === 401 || r.status === 403) {
      handleAuthExpired();
      return false;
    }
    if (!r.ok) throw Error('Account progress could not load');
    const d = await r.json();
    if (!sameSession()) return false;
    if (d.success && d.data) {
      refreshPracticeHistory.snapshot = { uid, token, etag: r.headers?.get?.('etag') || '' };
      const data = receiveAccountProgress(d.data, true);
      
      // Load SWT state components
      attempted = new Set(data.attempted || []);
      LocalStore.set(`pte_${uid}_attempted`, data.attempted || []);
      LocalStore.set(`pte_${uid}_summaries`, data.summaries || {});
      LocalStore.set(`pte_${uid}_scores`, data.scores || {});
      LocalStore.set(`pte_${uid}_history`, data.history || {});
      
      // Load Essay state components
      essays = data.essays || [];
      currentId = data.currentId || (essays[0]?.id || null);

      // Reconcile attempts from the cloud with this device's scoped cache.
      // The cache covers the short window before a debounced sync completes;
      // the server merge below then makes attempts from multiple devices
      // additive instead of last-write-wins.
      const serverDeleted = Array.isArray(data.practiceHistoryDeleted) ? data.practiceHistoryDeleted : [];
      const localDeleted = getCachedPracticeHistoryDeleted(uid);
      practiceHistoryDeleted = mergePracticeDeletedClient(serverDeleted, localDeleted);
      const serverPracticeHistory = Array.isArray(data.practiceHistory) ? data.practiceHistory : [];
      const localPracticeHistory = getCachedPracticeHistory(uid);
      const mergedPracticeHistory = mergePracticeHistoryClient(serverPracticeHistory, localPracticeHistory, practiceHistoryDeleted);
      const practiceNeedsPush = !window.EssayAttemptSync?.sameHistory
        ? JSON.stringify(mergedPracticeHistory) !== JSON.stringify(serverPracticeHistory)
        : !window.EssayAttemptSync.sameHistory(mergedPracticeHistory, serverPracticeHistory)
          || practiceHistoryDeleted.some(id => !serverDeleted.includes(id));
      cachePracticeHistory(mergedPracticeHistory, practiceHistoryDeleted, uid);
      
      userProfile = {
        email: data.email || '',
        quotaUsed: data.quotaUsed || { essay: 0, idea: 0 },
        quotaDate: data.quotaDate || todayStamp(),
        practiceHistory: mergedPracticeHistory,
        practiceHistoryDeleted,
        vocabProgress: data.vocabProgress || {},
        studyPlan: data.studyPlan || LocalStore.get(`pte_${uid}_studyPlan`) || {},
        templates: data.templates || { band6: BAND6_TEMPLATE, band9: BAND9_TEMPLATE, custom: BAND9_TEMPLATE, default: 'band9' }
      };
      if (userProfile.email) {
        currentUser.email = userProfile.email;
      }
      if (userProfile.templates && userProfile.templates.band9TemplateVersion) {
        userProfile.band9TemplateVersion = userProfile.templates.band9TemplateVersion;
      }

      // Keep a recovery copy for this account, without mixing users on a
      // shared browser.  It is only used when a later pull cannot reach the
      // server.
      LocalStore.set(`pte_${uid}_essays`, essays);
      LocalStore.set(`pte_${uid}_currentId`, currentId);
      LocalStore.set(`pte_${uid}_studyPlan`, userProfile.studyPlan || {});
      
      let backgroundPushNeeded = practiceNeedsPush;

      // Seed first-time content locally and let the normal sync queue persist it
      // after the dashboard is usable. Cloud durability remains unchanged; only
      // the sign-in critical path stops waiting on a write.
      if (essays.length === 0) {
        const seeded = SEED_TOPICS.map((t, i) => ({
          id: 'seed_' + i,
          title: t.title,
          question: t.question,
          explanation: t.explanation,
          badge: t.badge || '',
          pros: '', cons: '', approach: '',
          intro: '', bp1: '', bp2: '', concl: '',
          vocab: 3,
          seedIdeas: '',
          questionType: t.type || '',
          secondaryFeatures: t.secondaryFeatures || []
        }));
        essays = seeded;
        currentId = seeded[0].id;
        userProfile.templates = { band6: BAND6_TEMPLATE, band9: BAND9_TEMPLATE, custom: BAND9_TEMPLATE, default: 'band9' };
        backgroundPushNeeded = true;
      } else if (syncSeedTopics()) {
        backgroundPushNeeded = true;
      }

      // Daily housekeeping is also safe to persist just after sign-in.
      if (userProfile.quotaDate !== todayStamp()) {
        userProfile.quotaUsed = { essay: 0, idea: 0 };
        userProfile.quotaDate = todayStamp();
        backgroundPushNeeded = true;
      }

      if (!window.AccountProgress.equal(window.AccountProgress.mergeProgress(d.data, {}), window.AccountProgress.mergeProgress(data, {}))) {
        backgroundPushNeeded = true;
      }
      if (backgroundPushNeeded) queueSync();

      setSync(syncQueued ? 'syncing' : 'synced', syncQueued ? 'Saving latest changes…' : 'Synced across devices');
      maybeOfferDraftRecovery();
      return true;
    }
    return false;
  } catch (err) {
    if (!sameSession()) return false;
    console.error(err);
    setSync('error', 'Sync failed');
    toast('Failed to load your data from cloud. Working offline.', true);
    offlineMode = true;
    // Preserve any scored attempts made on this device and make them
    // available immediately; the queue will retry when connectivity returns.
    practiceHistoryDeleted = getCachedPracticeHistoryDeleted(uid);
    const cachedPracticeHistory = getCachedPracticeHistory(uid);
    const cachedEssays = LocalStore.get(`pte_${uid}_essays`);
    if (Array.isArray(cachedEssays)) {
      essays = cachedEssays;
      currentId = LocalStore.get(`pte_${uid}_currentId`) || essays[0]?.id || null;
    }
    const cachedProgress = localAccountProgress(uid);
    attempted = new Set(cachedProgress.attempted);
    essays = cachedProgress.essays;
    userProfile = {
      email: '', quotaUsed: {}, quotaDate: todayStamp(),
      practiceHistory: cachedPracticeHistory, practiceHistoryDeleted,
      vocabProgress: cachedProgress.vocabProgress, studyPlan: LocalStore.get(`pte_${uid}_studyPlan`) || {}, templates: getDefaultTemplates()
    };
    syncQueued = true;
    return true; // continue in offline mode
  }
}

function handleAuthExpired() {
  toast('Session expired. Please log in again.', true);
  signOut();
}

function todayStamp() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function queueSync(options = {}) {
  // Keep the queue alive during a temporary network outage.  An authenticated
  // account can still retry later; only a signed-out/local-only session is
  // excluded.
  if (!currentUserId || !sessionToken) return;
  // SWT, Reading and essay draft editors already persist their own small
  // recovery record. Do not re-read, merge and rewrite every practice history
  // on their input events. The coalesced cloud save captures them all below.
  if (!options.localSaved && typeof captureAccountProgress === 'function') captureAccountProgress({ localOnly: true });
  syncQueued = true;
  LocalStore.set(`pte_${canonicalClientUserId(currentUserId)}_syncPending`, true);
  setSync('syncing', 'Saving to your account…');
  clearTimeout(syncTimer);
  // Coalesce rapid editor updates instead of creating a train of writes.
  // LocalStorage/draft stores already protect the student's work immediately.
  syncTimer = setTimeout(flushSync, 1800);
}

async function flushSync() {
  if (!syncQueued || !currentUserId || !sessionToken) return false;
  return flushSyncDirect();
}

async function flushSyncDirect(options = {}) {
  const syncUserId = canonicalClientUserId(currentUserId);
  const syncToken = sessionToken;
  if (!syncUserId || !syncToken) return false;
  const sameSession = () => canonicalClientUserId(currentUserId) === syncUserId && sessionToken === syncToken;
  if (syncInFlight) {
    // An immediate save must wait for its own data to be included, not merely
    // for an older request that captured the profile before this attempt.
    syncQueued = true;
    const sameFlight = syncInFlightSession?.uid === syncUserId && syncInFlightSession?.token === syncToken;
    const ok = await syncInFlight;
    if (!sameSession()) return false;
    if (!ok && sameFlight) return false;
    return syncQueued ? flushSyncDirect(options) : true;
  }
  syncQueued = false;
  let completed = false;
  syncInFlightSession = { uid: syncUserId, token: syncToken };
  syncInFlight = (async () => {
   try {
    if (userProfile && userProfile.templates) {
      userProfile.templates.band9TemplateVersion = userProfile.band9TemplateVersion || 0;
    }
    const accountProgress = typeof captureAccountProgress === 'function' ? captureAccountProgress() : null;
    const fullPayload = {
      ...(accountProgress || {}),
      // SWT progress fields
      attempted: accountProgress?.attempted || Array.from(attempted),
      history: accountProgress?.history || {},
      summaries: accountProgress?.summaries || {},
      scores: accountProgress?.scores || {},
      
      // Email
      email: userProfile?.email || '',

      // Essay progress fields
      essays: essays,
      currentId: currentId,
      quotaUsed: userProfile?.quotaUsed || { essay: 0, idea: 0 },
      quotaDate: userProfile?.quotaDate || todayStamp(),
      studyPlan: userProfile?.studyPlan || {},
      practiceHistory: userProfile?.practiceHistory || [],
      practiceHistoryDeleted: practiceHistoryDeleted || userProfile?.practiceHistoryDeleted || [],
      vocabProgress: userProfile?.vocabProgress || {},
      templates: userProfile?.templates || { band6: BAND6_TEMPLATE, band9: BAND9_TEMPLATE, custom: BAND9_TEMPLATE, default: 'band9' }
    };
    // The account-progress layer has field clocks and patch support specifically
    // so routine saves do not retransmit the student's entire accumulated
    // Reading/SWT/essay history. Keeping this request small is also essential
    // for pagehide/visibility keepalive saves, which browsers may drop when a
    // request body grows beyond their keepalive budget.
    const payload = typeof accountSyncPayload === 'function' ? accountSyncPayload(fullPayload) : fullPayload;
    if (!Object.keys(payload).length) {
      LocalStore.set(`pte_${syncUserId}_syncPending`, false);
      setSync('synced', 'Synced across devices');
      lastSyncOk = true;
      syncRetryCount = 0;
      completed = true;
      return true;
    }

    const r = await fetch(API_URL + '/api/sync/' + encodeURIComponent(syncUserId), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-session-token': syncToken,
        'x-sync-response': 'delta'
      },
      keepalive: !!options.keepalive,
      signal: AbortSignal.timeout(20000),
      body: JSON.stringify(payload)
    });
    
    if (!sameSession()) return false;
    if (r.status === 401 || r.status === 403) {
      handleAuthExpired();
      return false;
    }
    if (!r.ok) throw new Error(`Sync push failed (${r.status})`);
    const response = await r.json().catch(() => ({}));
    if (!sameSession()) return false;
    if (response && response.success === false) throw new Error(response.error || 'Sync push rejected');
    if (response.progress && typeof receiveAccountProgress === 'function') receiveAccountProgress({ ...response.progress,
      practiceHistory: response.practiceHistory, practiceHistoryDeleted: response.practiceHistoryDeleted }, false, { partial: true });
    if (Array.isArray(response.practiceHistory)) {
      const priorHistory = userProfile?.practiceHistory || [], priorDeleted = practiceHistoryDeleted;
      const serverDeleted = Array.isArray(response.practiceHistoryDeleted) ? response.practiceHistoryDeleted : [];
      practiceHistoryDeleted = mergePracticeDeletedClient(serverDeleted, practiceHistoryDeleted);
      const merged = mergePracticeHistoryClient(response.practiceHistory, userProfile?.practiceHistory || [], practiceHistoryDeleted);
      if (userProfile) {
        userProfile.practiceHistory = merged;
        userProfile.practiceHistoryDeleted = practiceHistoryDeleted;
      }
      if (!window.AccountProgress.equal(priorHistory, merged) || !window.AccountProgress.equal(priorDeleted, practiceHistoryDeleted)) {
        if (document.getElementById('practiceHistoryList')) renderPracticeHistory();
        updatePracticeStats(); updateDashboard();
      }
    }
    if (typeof accountCloudSnapshot !== 'undefined') {
      const nextSnapshot = {
        ...fullPayload,
        ...(response.progress || {}),
        practiceHistory: Array.isArray(response.practiceHistory) ? response.practiceHistory : fullPayload.practiceHistory,
        practiceHistoryDeleted: Array.isArray(response.practiceHistoryDeleted) ? response.practiceHistoryDeleted : fullPayload.practiceHistoryDeleted
      };
      accountCloudSnapshot.set(syncUserId, JSON.parse(JSON.stringify(nextSnapshot)));
    }
    offlineMode = false;
    cachePracticeHistory(userProfile?.practiceHistory || fullPayload.practiceHistory, practiceHistoryDeleted);
    LocalStore.set(`pte_${currentUserId}_essays`, essays || []);
    LocalStore.set(`pte_${currentUserId}_currentId`, currentId);
    LocalStore.set(`pte_${syncUserId}_studyPlan`, userProfile?.studyPlan || {});
    LocalStore.set(`pte_${syncUserId}_syncPending`, syncQueued);
    setSync(syncQueued ? 'syncing' : 'synced', syncQueued ? 'Saving latest changes…' : 'Synced across devices');
    lastSyncOk = true;
    syncRetryCount = 0;
    safeLSRemove('ipt_unsaved_backup');
    completed = true;
    return true;
  } catch (err) {
    if (!sameSession()) return false;
    console.error(err);
    syncQueued = true;
    LocalStore.set(`pte_${syncUserId}_syncPending`, true);
    setSync('error', typeof practiceStorage !== 'undefined' && practiceStorage.hasPendingWrites() ? 'Save not confirmed — keep this page open' : 'Saved on this device — waiting to sync');
    lastSyncOk = false;
    if (syncRetryCount < SYNC_MAX_RETRIES) {
      syncRetryCount++;
      setTimeout(() => { if (sameSession() && syncQueued) flushSync(); }, 5000);
    } else {
      setSync('error', 'Offline changes waiting to sync');
    }
    return false;
  }
  })();
  try {
    return await syncInFlight;
  } finally {
    syncInFlight = null;
    syncInFlightSession = null;
    if (completed && sameSession() && syncQueued) {
      clearTimeout(syncTimer);
      // If edits arrived during a slow request, give them a brief window to
      // coalesce before sending the next delta. This avoids back-to-back row locks.
      syncTimer = setTimeout(flushSync, 650);
    }
  }
}

async function refreshPracticeHistory(options = {}) {
  const uid = canonicalClientUserId(currentUserId), token = sessionToken;
  if (!uid || !token || !userProfile || document.visibilityState === 'hidden') return false;
  if (!options.force && document.activeElement?.matches?.('input,textarea,[contenteditable="true"]')) return false;
  if (practiceRefreshInFlight) return practiceRefreshInFlight;
  if (!options.force && Date.now() - lastPracticeRefreshAt < 15000) return false;
  const sameSession = () => uid === canonicalClientUserId(currentUserId) && token === sessionToken;
  practiceRefreshInFlight = (async () => {
    try {
      // Reconcile every practice area. Field clocks preserve newer edits,
      // and active editors are never rebuilt by a background refresh.
      const snapshot = refreshPracticeHistory.snapshot;
      const etag = snapshot?.uid === uid && snapshot?.token === token ? snapshot.etag : '';
      const response = await fetchAccountProgress(API_URL + '/api/sync/' + encodeURIComponent(uid), {
        cache: 'no-store', signal: AbortSignal.timeout(20000),
        headers: { 'x-session-token': token, ...(etag ? { 'If-None-Match': etag } : {}) }
      }, sameSession);
      if (!sameSession()) return false;
      if (response.status === 401 || response.status === 403) { handleAuthExpired(); return false; }
      if (response.status === 304) {
        lastPracticeRefreshAt = Date.now();
        if (!syncQueued && !syncInFlight) setSync('synced', 'Synced across devices');
        return true;
      }
      if (!response.ok) throw new Error('Could not refresh cloud history');
      const body = await response.json();
      if (!sameSession() || !userProfile || !body.success || !body.data) return false;
      refreshPracticeHistory.snapshot = { uid, token, etag: response.headers?.get?.('etag') || '' };
      if (typeof receiveAccountProgress === 'function') receiveAccountProgress(body.data);
      const priorHistory = getPracticeHistory(), priorDeleted = practiceHistoryDeleted;
      const deleted = mergePracticeDeletedClient(body.data.practiceHistoryDeleted || [], practiceHistoryDeleted);
      const merged = mergePracticeHistoryClient(body.data.practiceHistory || [], getPracticeHistory(), deleted);
      practiceHistoryDeleted = deleted;
      userProfile.practiceHistoryDeleted = deleted;
      userProfile.practiceHistory = merged;
      cachePracticeHistory(merged, deleted, uid);
      lastPracticeRefreshAt = Date.now();
      if (!window.AccountProgress.equal(priorHistory, merged) || !window.AccountProgress.equal(priorDeleted, deleted)) {
        renderPracticeHistory(); updatePracticeStats(); updateDashboard();
      }
      if (!syncQueued && !syncInFlight) setSync('synced', 'Synced across devices');
      return true;
    } catch (error) {
      if (sameSession() && !syncQueued && !syncInFlight) setSync('error', 'Cloud sync unavailable — work is saved on this device');
      return false;
    }
  })();
  try { return await practiceRefreshInFlight; }
  finally { practiceRefreshInFlight = null; }
}

async function manualSync() {
  syncQueued = true;
  const ok = await flushSync();
  toast(ok ? 'Synced ✓' : 'Sync is pending — we will retry when connected.', !ok);
}

function setSync(state, text) {
  window.ReadingPractice?.setSyncStatus?.(state, text);
  const draft = document.getElementById('practiceDraftStatus');
  if (draft && practiceState.view === 'write') { draft.textContent = state === 'synced' ? 'Draft synced across devices' : text; draft.dataset.state = state; }
  const dot = document.getElementById('syncDot');
  const txt = document.getElementById('syncText');
  if (!dot || !txt) return;
  dot.className = 'sync-dot ' + state;
  txt.textContent = text;
  const practice = document.getElementById('practiceSyncStatus');
  if (practice) {
    practice.dataset.state = state;
    practice.textContent = state === 'synced' ? 'Progress synced across devices' : text;
  }
}

// A tab may be closed before a debounced request fires.  keepalive gives the
// browser a chance to finish the final profile write while pagehide/visibility
// transitions are still in progress.
function flushPendingSyncOnExit() {
  if (syncQueued && currentUserId && sessionToken) {
    flushSyncDirect({ keepalive: true }).catch(() => {});
  }
}
window.addEventListener('pagehide', flushPendingSyncOnExit);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushPendingSyncOnExit();
  else resumeAccountSync();
});
window.addEventListener('focus', () => resumeAccountSync());
setInterval(() => {
  if (currentUserId && sessionToken && document.visibilityState !== 'hidden') resumeAccountSync();
}, 30000);
window.addEventListener('storage', event => {
  if (event.key?.startsWith('pte_' + currentUserId + '_') || event.key === 'ipt_reading_v1:' + encodeURIComponent(currentUserId)) resumeAccountSync();
});

async function resumeAccountSync() {
  if (!currentUserId || !sessionToken || !userProfile || document.visibilityState === 'hidden') return;
  if (syncQueued || LocalStore.get(`pte_${canonicalClientUserId(currentUserId)}_syncPending`)) { syncQueued = true; if (!await flushSync()) return; }
  return refreshPracticeHistory();
}

window.addEventListener('online', () => {
  if (!currentUserId || !sessionToken) return;
  offlineMode = false;
  syncQueued = true;
  flushSync().then(() => refreshPracticeHistory({ force: true }));
});

// ============================================================
//  QUOTA
// ============================================================
const DAILY_ESSAY_QUOTA = 20;
const DAILY_IDEA_QUOTA = 50;

function getQuota() {
  const usedE = userProfile?.quotaUsed?.essay || 0;
  const usedI = userProfile?.quotaUsed?.idea || 0;
  return {
    essay: DAILY_ESSAY_QUOTA - usedE,
    idea: DAILY_IDEA_QUOTA - usedI,
    essayMax: DAILY_ESSAY_QUOTA,
    ideaMax: DAILY_IDEA_QUOTA
  };
}

function updateQuotaChip() {
  const el = document.getElementById('quotaChip');
  if (el) el.style.display = 'none'; // Hide quota chip completely since quota is unlimited
}

async function consumeQuota(kind) {
  // Enforce no limits (unlimited practice attempts)
  if (userProfile) {
    if (!userProfile.quotaUsed) userProfile.quotaUsed = {};
    userProfile.quotaUsed[kind] = (userProfile.quotaUsed[kind] || 0) + 1;
    updateQuotaChip();
    queueSync();
  }
  return true;
}

// ============================================================
//  STUDY TARGET + TODAY'S PLAN
// ============================================================
function normaliseStudyPlan(plan = {}) {
  const score = Number(plan.targetScore);
  const frequency = Number(plan.weeklyFrequency);
  return {
    targetScore: Number.isFinite(score) && score >= 10 && score <= 90 ? Math.round(score) : null,
    testDate: /^\d{4}-\d{2}-\d{2}$/.test(String(plan.testDate || '')) ? String(plan.testDate) : '',
    weeklyFrequency: Number.isInteger(frequency) && frequency >= 2 && frequency <= 7 ? frequency : null,
    updatedAt: Number(plan.updatedAt || 0)
  };
}

function currentStudyPlan() {
  return normaliseStudyPlan(userProfile?.studyPlan || LocalStore.get(`pte_${canonicalClientUserId(currentUserId)}_studyPlan`) || {});
}

function saveStudyPlanSettings() {
  if (!userProfile) return;
  const scoreRaw = document.getElementById('studyTargetScore')?.value.trim() || '';
  const dateRaw = document.getElementById('studyTestDate')?.value || '';
  const frequencyRaw = document.getElementById('studyWeeklyFrequency')?.value || '';
  const score = scoreRaw === '' ? null : Number(scoreRaw);
  if (score !== null && (!Number.isInteger(score) || score < 10 || score > 90)) {
    toast('Target PTE score must be a whole number from 10 to 90.', true);
    return;
  }
  const frequency = frequencyRaw ? Number(frequencyRaw) : null;
  userProfile.studyPlan = normaliseStudyPlan({ targetScore: score, testDate: dateRaw, weeklyFrequency: frequency, updatedAt: Date.now() });
  LocalStore.set(`pte_${canonicalClientUserId(currentUserId)}_studyPlan`, userProfile.studyPlan);
  queueSync();
  renderTodayPlan();
  const status = document.getElementById('studyPlanSettingsStatus');
  if (status) status.textContent = 'Saved to your account.';
  toast('Study target saved.');
}

function fillStudyPlanSettings() {
  const plan = currentStudyPlan();
  const score = document.getElementById('studyTargetScore');
  const date = document.getElementById('studyTestDate');
  const frequency = document.getElementById('studyWeeklyFrequency');
  if (score) score.value = plan.targetScore ?? '';
  if (date) date.value = plan.testDate || '';
  if (frequency) frequency.value = plan.weeklyFrequency || '';
  const status = document.getElementById('studyPlanSettingsStatus');
  if (status) status.textContent = '';
}

function openStudyPlanSettings() {
  openUserMenu();
  fillStudyPlanSettings();
  setTimeout(() => document.getElementById('studyTargetScore')?.focus(), 0);
}

function swtHistoryEstimate(attempt) {
  const score = attempt?.overall_score;
  if (attempt?.practiceStandard?.status === 'review' || attempt?.score_provisional ||
      attempt?.ai_feedback_degraded || !Number.isFinite(score) || score < 0 || score > 90) return null;
  return score;
}

function todayPlanWeakArea() {
  const candidates = [];
  const swt = Object.values(LocalStore.get(getPteStorageKey('history')) || {}).flat().filter(Boolean)
    .map(swtHistoryEstimate).filter(Number.isFinite);
  if (swt.length >= 2) candidates.push({ label: 'Summarise Written Text', route: 'swt', score: swt.reduce((a,b)=>a+b,0) / swt.length / 90 });

  const essays = getPracticeHistory().filter(a => Number.isFinite(a?.scores?.total));
  if (essays.length >= 2) candidates.push({ label: 'Write Essay', route: 'practice', score: essays.reduce((n,a)=>n+a.scores.total,0) / essays.length / 26 });

  const reading = localAccountProgress()?.readingProgress;
  const results = Object.values(window.AccountProgress?.unpackReading?.(reading)?.practiceResults || {})
    .filter(r => Number.isFinite(r?.earned) && Number.isFinite(r?.maximum || r?.total) && Number(r.maximum || r.total) > 0);
  if (results.length >= 2) candidates.push({ label: 'Reading practice', route: 'practice-hub',
    score: results.reduce((n,r)=>n + (r.earned / Number(r.maximum || r.total)),0) / results.length });

  return candidates.sort((a,b)=>a.score-b.score)[0] || null;
}

function todayPlanActionHtml({ eyebrow, title, detail, route, primary = false, resume = false }) {
  const action = resume ? 'resumePortalActivity()' : 'switchSection(\''+route+'\')';
  return '<button type="button" class="today-plan-action'+(primary?' primary':'')+'" onclick="'+action+'">'+
    '<small>'+escapeHtml(eyebrow)+'</small><strong>'+escapeHtml(title)+'</strong><span class="portal-task-link">'+escapeHtml(detail)+' <span aria-hidden="true">→</span></span></button>';
}

function renderTodayPlan() {
  const host = document.getElementById('todayPlanActions');
  const target = document.getElementById('todayPlanTarget');
  if (!host || !target) return;

  const plan = currentStudyPlan();
  const parts = [];
  if (plan.targetScore) parts.push('Target PTE ' + plan.targetScore);
  if (plan.testDate) {
    const parsed = new Date(plan.testDate + 'T12:00:00');
    if (!Number.isNaN(parsed.getTime())) parts.push('Test ' + parsed.toLocaleDateString('en-AU',{day:'numeric',month:'short',year:'numeric'}));
  }
  if (plan.weeklyFrequency) parts.push(plan.weeklyFrequency === 7 ? 'Daily study' : plan.weeklyFrequency + ' days/week');
  target.textContent = parts.length ? parts.join(' · ') : 'Set a target score and test date to personalise this plan.';

  const actions = [];
  const resume = localPortalResumeCandidate();
  if (resume) {
    portalResumeTarget = resume;
    actions.push({ eyebrow:'Continue', title:resume.title, detail:resume.detail, route:resume.route || 'practice', primary:true, resume:true });
  } else {
    actions.push({ eyebrow:'Start here', title:'One focused practice question', detail:'Build momentum in 10–15 minutes', route:'practice-hub', primary:true });
  }

  const weak = todayPlanWeakArea();
  actions.push(weak
    ? { eyebrow:'Focus area', title:weak.label, detail:'Based on your saved practice results', route:weak.route }
    : { eyebrow:'Build your baseline', title:'Complete two scored practices', detail:'Unlock a data-backed focus area', route:'practice-hub' });
  actions.push({ eyebrow:'Short revision', title:'Review vocabulary', detail:'Finish with a quick recall task', route:'vocab' });
  host.innerHTML = actions.slice(0,3).map(todayPlanActionHtml).join('');
}

// ============================================================
//  USER MENU
// ============================================================
function openUserMenu() {
  document.getElementById('userMenuEmail').textContent = (currentUser && currentUser.email) || (currentUserId.includes('@') ? currentUserId : (currentUserId + '@ptewriting.com'));
  fillStudyPlanSettings();
  const written = essays.filter(e => essayStatus(e) === 'written').length;
  document.getElementById('userMenuStats').innerHTML =
    `${essays.length} essays · ${written} written · Unlimited practice attempts`;
  document.getElementById('userMenuModal').classList.add('show');
}
function closeUserMenu() { document.getElementById('userMenuModal').classList.remove('show'); }

async function importLocalEssays() {
  const raw = safeLSGet('ipt_essays_v2');
  if (!raw) { toast('No local essays found in this browser', true); return; }
  try {
    const local = JSON.parse(raw);
    if (!Array.isArray(local) || local.length === 0) { toast('No local essays found', true); return; }
    if (!await portalConfirm(`Found ${local.length} local essays. Merge them into your cloud account? Local essays with the same title will be skipped to avoid duplicates.`, { title:'Import local essays', confirmLabel:'Import essays' })) return;
    const existingTitles = new Set(essays.map(e => (e.title || '').toLowerCase().trim()));
    let added = 0;
    for (const e of local) {
      const t = (e.title || '').toLowerCase().trim();
      if (t && existingTitles.has(t)) continue;
      essays.push({ ...e, id: uid() });
      added++;
    }
    saveAll();
    renderList(); loadCurrent(); renderPreview();
    closeUserMenu();
    toast(`Imported ${added} essays from local browser`);
  } catch (err) {
    toast('Failed to read local essays', true);
  }
}

// ----- ADMIN PANEL -----
let adminUsersCache = [];

async function openAdmin() {
  removeAdminPortalEntry();
  return false;
}
function closeAdmin() {
  const modal = document.getElementById('adminModal');
  if (modal) modal.remove();
}

function isAdmin() {
  return false;
}

async function loadAdminUsers() {
  const list = document.getElementById('adminUserList');
  list.innerHTML = '<div style="text-align:center; color:var(--ink-mute); padding:24px; font-style:italic; font-family:var(--serif);">Loading users...</div>';
  try {
    const r = await fetch(API_URL + '/api/admin/users', {
      headers: { 'x-admin-key': adminKey }
    });
    if (!r.ok) throw new Error('Server returned ' + r.status);
    const d = await r.json();
    adminUsersCache = (d.users || []).map(u => ({
      uid: u.username,
      email: u.username.includes('@') ? u.username : (u.username + '@ptewriting.com'),
      disabled: !!u.blocked,
      createdAt: u.created_at,
      essayCount: (u.essays || []).length,
      writtenCount: (u.essays || []).filter(e => (e.intro || '').length > 30 && (e.bp1 || '').length > 30).length,
      vocabRead: Object.keys(u.vocabProgress || {}).length,
      quizzes: (u.vocabProgress || {}).read ? Object.keys(u.vocabProgress.read).length : 0,
      practiceAttempts: (u.history ? Object.keys(u.history).length : 0)
    }));
    renderAdminUsers();
  } catch (err) {
    list.innerHTML = `<div style="color:var(--accent); padding:16px;">Failed to load users: ${escapeHtml(err.message)}</div>`;
  }
}

function renderAdminUsers() {
  const q = (document.getElementById('adminSearch')?.value || '').toLowerCase().trim();
  const list = document.getElementById('adminUserList');
  const filtered = q
    ? adminUsersCache.filter(u => u.uid.toLowerCase().includes(q))
    : adminUsersCache;
  if (filtered.length === 0) {
    list.innerHTML = '<div style="text-align:center; color:var(--ink-mute); padding:24px; font-style:italic; font-family:var(--serif);">No users match.</div>';
    return;
  }
  list.innerHTML = filtered.map(u => {
    const adminEmailLc = (window.FB?.adminEmail || 'admin@ptewriting.com').trim().toLowerCase();
    const adminPrefix = adminEmailLc.split('@')[0];
    const isThisAdmin = u.uid.toLowerCase() === 'admin' || (u.uid.includes('@') ? u.uid : (u.uid + '@ptewriting.com')).toLowerCase() === adminEmailLc || u.uid.toLowerCase() === adminPrefix;
    return `
    <div class="admin-user-row">
      <div>
        <div class="admin-user-email">${escapeHtml(u.uid)}</div>
        <div class="admin-user-meta">${u.writtenCount} written / ${u.essayCount} essays · ${u.vocabRead || 0} vocab read · ${u.practiceAttempts || 0} practice attempts</div>
      </div>
      <span class="admin-user-status ${u.disabled ? 'disabled' : 'active'}">${u.disabled ? 'Disabled' : 'Active'}</span>
      <button class="admin-btn" onclick="adminToggleUser('${u.uid}', ${!u.disabled})" ${isThisAdmin ? 'disabled style="opacity:0.4"' : ''}>${u.disabled ? 'Enable' : 'Disable'}</button>
      <button class="admin-btn danger" onclick="adminDeleteUser('${u.uid}', '${escapeHtml(u.uid).replace(/'/g, "\\'")}')" ${isThisAdmin ? 'disabled style="opacity:0.4"' : ''}>Delete</button>
    </div>
  `;}).join('');
}

async function adminToggleUser(uid, disabledNew) {
  try {
    const r = await fetch(API_URL + '/api/admin/block-user', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ username: uid, blocked: disabledNew })
    });
    if (!r.ok) throw new Error('Server returned ' + r.status);
    const d = await r.json();
    if (d.success) {
      toast(`User ${disabledNew ? 'disabled' : 'enabled'}`);
      await loadAdminUsers();
    } else {
      throw new Error(d.error || 'Operation failed');
    }
  } catch (err) {
    toast('Failed: ' + err.message, true);
  }
}

async function adminDeleteUser(uid, email) {
  if (!await portalConfirm(`Delete account for user "${uid}"? This removes their data permanently. This cannot be undone.`, { title:'Delete account', confirmLabel:'Delete account', destructive:true })) return;
  try {
    const r = await fetch(API_URL + '/api/admin/delete-user', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ username: uid })
    });
    if (!r.ok) throw new Error('Server returned ' + r.status);
    const d = await r.json();
    if (d.success) {
      toast('User deleted successfully');
      await loadAdminUsers();
    } else {
      throw new Error(d.error || 'Operation failed');
    }
  } catch (err) {
    toast('Failed: ' + err.message, true);
  }
}

// ============================================================
//  ALL 34 PRE-LOADED TOPICS
// ============================================================
const SEED_TOPICS = [
  { title: "Late Submission and Mark Deduction", question: "Some universities deduct marks from students' work if it is given in late. What is your opinion? Suggest some alternative actions.", explanation: "Examine deducting marks for late submissions and propose your opinion with alternative recommendations.", type: "opinion_alternatives" },
  { title: "Television as a Relaxation Tool and Companion", question: "Television serves many useful functions. It helps people to relax. Besides, it can also be seen as a companion for the lonely. To what extent do you agree with this? Explain why with your own experience.", explanation: "Evaluate whether television effectively helps people relax and acts as a companion for lonely individuals.", type: "agree_disagree" },
  { title: "Studying Old Plays and Theatre Works", question: "What are the problems and the benefits for high school students of studying plays and other works for theatre that were written centuries ago? Do you agree with it? Use your own experience to discuss it.", explanation: "Examine the benefits and problems of studying historical theatre in high schools using personal experience.", type: "advantages_disadvantages_opinion" },
  { title: "Combining Study and Employment", question: "Effective study requires time, comfort and peace. It is impossible to study with employment because one may distract the other. To what extent do you think the statements are realistic? Give your opinion with examples.", explanation: "Explore whether students can effectively combine work and study.", type: "agree_disagree" },
  { title: "Experiential Learning in Education", question: "Some people point that experiential learning (i.e. learning by doing it) can work well in formal education. However, others think a traditional form of teaching is the best. Do you think experiential learning can work well in high schools or colleges?", explanation: "Explore whether experiential learning is effective in high schools and colleges.", type: "education_effectiveness" },
  { title: "Digital Materials and Libraries", question: "With the increase of new digital media available online, the role of the library has become obsolete. Therefore universities should only procure digital materials rather than constantly update textbooks. Discuss both the advantages and disadvantages of this position and give your own point of view.", explanation: "Examine whether universities should replace physical libraries with digital-only resources.", type: "advantages_disadvantages_opinion" },
  { title: "Public Transport and Road Building", question: "As cities expand, governments should look forward to creating better networks of public transport available for everyone rather than building more roads for vehicle owning population. To what extent do you agree or disagree?", explanation: "Evaluate whether governments should prioritise public transport networks over new road construction.", type: "agree_disagree" },
  { title: "Tourism in Less Developed Countries", question: "For a less developed country, the disadvantages of tourism are as great as the advantages. Please discuss this statement, and give and explain your opinion.", explanation: "Evaluate whether tourism brings equal benefits and drawbacks to less developed nations.", type: "advantages_disadvantages_opinion" },
  { title: "Formal Written Examinations", question: "Many education systems assess students' learning using formal written examinations. Those kinds of exams are a valid method. To what extent do you agree or disagree? Give examples with your own experience.", explanation: "Evaluate formal written examinations as an assessment method using personal experience.", type: "agree_disagree" },
  { title: "Compulsory Foreign Language Learning", question: "Some people think learning a foreign language at school should be compulsory. To what extent do you agree with it? Use your experience or examples to support your viewpoint.", explanation: "Evaluate whether foreign language learning should be compulsory in schools.", type: "agree_disagree" },
  { title: "The Most Pressing Global Problem", question: "In today's world, different government and international organisations are confronting many global problems. What is the most pressing problem among them and give solutions?", explanation: "Select one global problem as most pressing and justify your choice with practical solutions.", type: "single_best_option" },
  { title: "Medical Technology and Life Expectancy", question: "The medical technology can increase the average life expectancy. Do you think it is a curse or a blessing?", explanation: "Determine whether increasing life expectancy through medical technology is beneficial or harmful.", type: "blessing_curse" },
  { title: "Parental Legal Responsibility", question: "Should parents be held legally responsible for the actions of their children? Support your opinion from your study, observations or experiences.", explanation: "Evaluate whether parents should bear legal responsibility for their children's behaviour.", type: "opinion" },
  { title: "Building Design and Daily Life", question: "Do you think the design of buildings affects, positively or negatively, where people live and work?", explanation: "Evaluate how building design influences living and working environments.", type: "positive_negative_impact" },
  { title: "Mass Media Influence on Young People", question: "The mass media, such as TV, radio and newspapers, have an influence on people, particularly on younger generations. It plays a pivotal role in shaping the opinions of people, especially teenagers and young people. To what extent do you agree with this? Please give examples.", explanation: "Evaluate the extent to which mass media shapes the opinions of teenagers and young people.", type: "agree_disagree" },
  { title: "Modern Inventions and Their Impact", question: "In our technological world, the number of new inventions has been evolving on a daily basis. Please describe a new invention and determine whether it brings beneficial or detrimental impact to society.", explanation: "Describe a modern invention and evaluate whether its societal impact is positive or negative.", type: "positive_negative_impact" },
  { title: "Workers in Decision-Making", question: "In some companies, employers involve workers in decision-making process about products and services. What are the advantages and disadvantages of such a policy?", explanation: "Examine the benefits and drawbacks of involving employees in company decision-making.", type: "advantages_disadvantages" },
  { title: "Age Restrictions", question: "Age restrictions are placed on many activities. It is believed that people should not do things until they reach the right ages, such as getting married, driving, voting, buying certain products, and doing particular things. Give an example, state which minimum age you think it should be and share your own experience.", explanation: "Evaluate age restrictions on activities and justify an appropriate minimum age with personal experience.", type: "example_specific" },
  { title: "Responsibility for Tackling Climate Change", question: "Climate change is a concerning global issue. Who should take the responsibilities, governments, big companies or individuals?", explanation: "Evaluate who bears primary responsibility for addressing climate change.", type: "responsibility" },
  { title: "Laws and Human Behaviour", question: "Some people think human behaviours can be limited by laws, and others think laws have little effect. What is your opinion?", explanation: "Evaluate whether laws effectively control human behaviour.", type: "opinion" },
  { title: "Shopping Malls Replacing Small Shops", question: "Large shopping malls are replacing small shops. What is your opinion on this? Do you think this is a good or bad change?", explanation: "Evaluate whether the replacement of small shops by large shopping malls is positive or negative.", type: "positive_negative_impact" },
  { title: "Youth Unemployment and Shorter Working Week", question: "Unemployment among young people is a serious problem. One solution has been suggested is to shorten the working week. What do you think are the advantages and disadvantages? Do you think this policy should apply to just young workers or the whole workforce?", explanation: "Evaluate shortening the working week to address youth unemployment.", type: "advantages_disadvantages_scope" },
  { title: "Fewer Working Hours in the Future", question: "\"In the future, people will work fewer hours at their jobs than they do now.\" Do you agree with the statement? Please support your opinion with your own experience.", explanation: "Evaluate whether future working hours will decrease compared to present levels.", type: "agree_disagree" },
  { title: "Maximum Wage for High-Paying Jobs", question: "Some people say there should be a maximum wage for high-paying jobs. Do you support that? Can you give your point of view or your own experience?", explanation: "Evaluate whether maximum wage caps should be applied to high-paying jobs.", type: "opinion" },
  { title: "Famous People and the Right to Privacy", question: "People who are famous entertainers or sportspeople should give up the right to privacy, because this is the price of fame. To what extent do you agree/disagree with this point of view? Give your opinion with your experiences.", explanation: "Evaluate whether celebrities should sacrifice privacy as the price of fame.", type: "agree_disagree" },
  { title: "Studying Climate Change", question: "Imagine you have been assigned on the study of climate change. Which area of climate change will you focus on and why? Use examples.", explanation: "Choose a specific area of climate change to study and justify your choice with examples.", type: "single_best_option", secondaryFeatures: ["focus_area"] },
  { title: "Work-Life Balance", question: "Nowadays, it is increasingly more difficult to maintain the right balance between work and the other aspects of one's life, such as leisure pursuits with family members. How important do you think this balance is? What are the reasons that make some people think that this is hard to achieve?", explanation: "Explore the importance of work-life balance and reasons why it is difficult to maintain.", type: "importance_reasons" },
  { title: "Experience is the Best Teacher", question: "Some people argue that experience is the best teacher. Life experiences can teach more effectively than books or formal school education. How far do you agree with this idea? Support your opinion with reasons and/or your personal experience.", explanation: "Evaluate whether life experience teaches more effectively than formal education.", type: "agree_disagree" },
  { title: "AI and Foreign Language Learning", question: "While artificial intelligence becomes so advanced, people can use computers to translate foreign languages that makes learning a foreign language unnecessary. To what extent do you agree with it?", explanation: "Examine whether AI translation makes foreign language learning unnecessary.", type: "agree_disagree" },
  { title: "Travel and Quality of Education", question: "Some believe the value of travel is overrated. 'One brilliant scholar never leaves the home bases.' People argue whether travel is a necessary component of quality education or not. To what extent do you agree with it?", explanation: "Ask whether travel is essential for quality education.", type: "agree_disagree" },
  { title: "City vs Countryside Living", question: "Some people prefer to live in cities, while some people prefer to live in the countryside. Which is better for you? Give your reasons or experience.", explanation: "Compare city and countryside living and justify personal preference.", type: "two_option_preference" },
  { title: "Growing Up in the 21st Century", question: "It is harder for children to grow up in the 21st century than it was in the past. How far do you agree with this statement? Give your opinions.", explanation: "Evaluate whether growing up today is more difficult than in previous generations.", type: "agree_disagree" },
  { title: "Historic Buildings vs Modern Housing", question: "Many countries spend large amounts of money on the restoration of historic buildings instead of on modern housing. To what extent do you agree or disagree with this analysis? What are advantages and disadvantages of this? Support your writing with your experience or examples.", explanation: "Evaluate whether governments should prioritise historic building restoration over modern housing.", type: "advantages_disadvantages_opinion" },
  { title: "Communication Methods in Modern Society", question: "The means of communicating in society today has changed markedly over the last ten years. In your opinion, what are the positive and negative impacts of this change?", explanation: "Evaluate the positive and negative impacts of modern communication technology changes over the last decade.", type: "advantages_disadvantages" },
  { title: "The Value of Humanities", question: "Some say that in today's world the value of humanities has been eclipsed by the necessity of preparing for specific wealth-producing careers, such as medicine. Discuss whether you think there is a role in today's changing world for study of the humanities.", explanation: "Evaluate whether study of the humanities still has a role in today's wealth-focused world.", type: "opinion", badge: "Pearson Mock Test v2" },
  { title: "Personal Life", addedOn: "2026-11-24", question: "Many people find that work leaves little time for people's personal life. How widespread do you think it is? How can we solve the problems caused by the shortage of time?", explanation: "Explain how widespread the shortage of personal time is and propose ways to address the problems it causes.", type: "problem_solution" },
  { title: "Information Revolution", addedOn: "2026-11-24", question: "The information revolution brought about by modern mass communications has both positive and negative consequences for individuals and society. To what extent do you agree with this statement? Give the reason with your own experience.", explanation: "State how far you agree that modern mass communication has both positive and negative consequences for individuals and society, and support your position with reasons and your own experience.", type: "agree_disagree" }
];

const VOCAB_LEVELS = [
  { label: "Band 6-7", desc: "Very simple, everyday words. No academic vocabulary. Short sentences." },
  { label: "Band 7", desc: "Clear and accessible. Common words only. Familiar phrases." },
  { label: "Band 7-8", desc: "Mostly common words with a few stronger ones. Students recognize everything." },
  { label: "Band 8", desc: "Stronger vocabulary, some academic words, varied sentence structures." },
  { label: "Band 8-9", desc: "Sophisticated but still familiar. Some advanced phrases, no obscure terms." }
];

// ============================================================
//  QUESTION TYPE CATALOG
//  Each entry tells the AI how to (a) generate ideas and (b)
//  frame the body paragraphs when writing the full essay.
// ============================================================
const QUESTION_TYPES = {
  opinion: {
    id: "opinion",
    displayName: "Opinion",
    stanceRequired: true,
    stanceType: "agreement",
    stanceOptions: ["strongly agree", "largely agree", "partially agree", "partially disagree", "largely disagree", "strongly disagree"],
    bp1Role: "reasons supporting opinion",
    bp2Role: "further support, limitation, or solution",
    conclusionRole: "clear opinion",
    detect: "Express a clear personal opinion on a topic",
    validationRules: [
      "Must take a clear stance in introduction",
      "Stance must be maintained consistently in BP1 and BP2",
      "Conclusion must reiterate the chosen opinion clearly"
    ]
  },
  agree_disagree: {
    id: "agree_disagree",
    displayName: "Agree / disagree",
    stanceRequired: true,
    stanceType: "agreement",
    stanceOptions: ["strongly agree", "largely agree", "partially agree", "partially disagree", "largely disagree", "strongly disagree"],
    bp1Role: "support selected degree of agreement",
    bp2Role: "support stance further or show limited contrast",
    conclusionRole: "selected degree of agreement",
    detect: "To what extent do you agree or disagree?",
    validationRules: [
      "Stance must match the selected degree of agreement",
      "BP1 must strongly support the chosen agreement side",
      "Disagreement points must not dominate the essay if agreement is chosen"
    ]
  },
  advantages_disadvantages: {
    id: "advantages_disadvantages",
    displayName: "Advantages / disadvantages",
    stanceRequired: false,
    bp1Role: "advantages",
    bp2Role: "disadvantages",
    conclusionRole: "balanced judgement or recommendation",
    detect: "Discuss the advantages and disadvantages of a trend or policy",
    validationRules: [
      "Must cover both advantages and disadvantages",
      "BP1 must focus entirely on advantages",
      "BP2 must focus entirely on disadvantages",
      "Must not be one-sided"
    ]
  },
  advantages_disadvantages_opinion: {
    id: "advantages_disadvantages_opinion",
    displayName: "Advantages / disadvantages + opinion",
    stanceRequired: true,
    stanceType: "advantages_disadvantages_opinion",
    stanceOptions: ["advantages are stronger", "disadvantages are stronger", "balanced benefits and drawbacks"],
    leftLabel: "Advantages",
    rightLabel: "Disadvantages",
    bp1Role: "advantages",
    bp2Role: "disadvantages",
    conclusionRole: "clear opinion",
    detect: "Discuss advantages and disadvantages and give your opinion",
    validationRules: [
      "Must discuss both sides (advantages in BP1, disadvantages in BP2)",
      "Conclusion must state a clear opinion; a balanced conclusion is valid unless the prompt explicitly asks which side outweighs the other"
    ]
  },
  advantages_disadvantages_scope: {
    id: "advantages_disadvantages_scope",
    displayName: "Advantages / disadvantages + scope choice",
    stanceRequired: true,
    stanceType: "workforce_scope",
    stanceOptions: ["apply to young workers only", "apply to the whole workforce"],
    leftLabel: "Advantages",
    rightLabel: "Disadvantages",
    bp1Role: "advantages",
    bp2Role: "disadvantages",
    conclusionRole: "state who the policy should apply to",
    detect: "Discuss advantages and disadvantages, then choose the policy scope",
    validationRules: [
      "Must discuss both advantages and disadvantages",
      "Must answer whether the policy should apply only to young workers or to the whole workforce"
    ]
  },
  problem_solution: {
    id: "problem_solution",
    displayName: "Problem / solution",
    stanceRequired: false,
    bp1Role: "problems or causes",
    bp2Role: "solutions",
    conclusionRole: "strongest solution",
    detect: "Identify problems/causes and suggest practical solutions",
    validationRules: [
      "BP1 must contain problem/cause logic",
      "BP2 must contain solutions that directly address the problems in BP1",
      "Solutions must be paired 1-to-1 with problems"
    ]
  },
  cause_solution: {
    id: "cause_solution",
    displayName: "Cause / solution",
    stanceRequired: false,
    bp1Role: "causes",
    bp2Role: "solutions",
    conclusionRole: "strongest solution",
    detect: "Identify causes and suggest practical solutions",
    validationRules: [
      "BP1 must contain cause logic",
      "BP2 must contain solutions that directly address the causes in BP1",
      "Solutions must be paired 1-to-1 with causes"
    ]
  },
  cause_effect: {
    id: "cause_effect",
    displayName: "Cause / effect",
    stanceRequired: false,
    bp1Role: "causes",
    bp2Role: "effects or consequences",
    conclusionRole: "main cause/effect summary",
    detect: "Explain the causes and effects of a trend or phenomenon",
    validationRules: [
      "BP1 must contain main causes",
      "BP2 must contain corresponding effects or consequences",
      "Effects must directly result from the causes in BP1"
    ]
  },
  problem_effect: {
    id: "problem_effect",
    displayName: "Problem / effect",
    stanceRequired: false,
    bp1Role: "problems",
    bp2Role: "effects or consequences",
    conclusionRole: "main problem/effect summary",
    detect: "Identify problems and explain their effects/consequences",
    validationRules: [
      "BP1 must contain main problems",
      "BP2 must contain corresponding effects or consequences",
      "Effects must directly result from the problems in BP1"
    ]
  },
  discuss_both_views: {
    id: "discuss_both_views",
    displayName: "Discuss both views",
    stanceRequired: true,
    stanceType: "discuss_both_views",
    stanceOptions: ["strongly support View A", "strongly support View B", "balanced perspective/neutral"],
    leftLabel: "View A Reasons",
    rightLabel: "View B Reasons",
    bp1Role: "first view",
    bp2Role: "second view",
    conclusionRole: "opinion only if required",
    detect: "Discuss both views and give your opinion",
    validationRules: [
      "BP1 must explain the first view",
      "BP2 must explain the second view",
      "Conclusion must express a clear opinion if stance is selected"
    ]
  },
  two_option_preference: {
    id: "two_option_preference",
    displayName: "Two-option personal preference",
    stanceRequired: true,
    stanceType: "option_choice",
    stanceOptions: ["Option A is better", "Option B is better"],
    bp1Role: "Support the selected option with two strong reasons",
    bp2Role: "Support the selected option further and optionally contrast the opposite option briefly",
    conclusionRole: "Repeat the selected option clearly",
    detect: "Choose between two distinct options and justify your choice",
    validationRules: [
      "Essay must not be fully balanced",
      "Selected option must control introduction, BP1, BP2, and conclusion",
      "Opposite option may appear only as brief contrast",
      "PDF model stance must not override selected stance"
    ]
  },
  responsibility: {
    id: "responsibility",
    displayName: "Responsibility",
    stanceRequired: true,
    stanceType: "responsibility",
    stanceOptions: ["governments mainly responsible", "companies mainly responsible", "individuals mainly responsible", "shared responsibility", "governments and companies mainly responsible, individuals supporting"],
    leftLabel: "Primary Group Reasons",
    rightLabel: "Supporting/Shared Reasons",
    bp1Role: "primary responsible group",
    bp2Role: "supporting groups, limits, or shared responsibility",
    conclusionRole: "responsibility judgement",
    detect: "Who should take responsibility (governments, companies, or individuals)?",
    validationRules: [
      "Essay must focus on responsible parties, not just general causes of the issue",
      "BP1 must develop reasons for the primary responsible group",
      "Conclusion must state a clear responsibility judgement"
    ]
  },
  positive_negative_impact: {
    id: "positive_negative_impact",
    displayName: "Positive / negative impact",
    stanceRequired: true,
    stanceType: "positive_negative",
    stanceOptions: ["largely positive", "largely negative", "positive with risks", "negative unless controlled"],
    leftLabel: "Positive Impacts",
    rightLabel: "Negative Impacts",
    bp1Role: "positive effects",
    bp2Role: "negative effects",
    conclusionRole: "final judgement",
    detect: "Is this trend a positive or negative development?",
    validationRules: [
      "Must evaluate both positive and negative impacts",
      "Conclusion must deliver a clear final judgement aligning with chosen stance"
    ]
  },
  blessing_curse: {
    id: "blessing_curse",
    displayName: "Blessing / curse",
    stanceRequired: true,
    stanceType: "blessing_curse",
    stanceOptions: ["mostly a blessing", "mostly a curse", "a blessing if managed responsibly"],
    leftLabel: "Blessing Reasons",
    rightLabel: "Curse Reasons",
    bp1Role: "blessing side",
    bp2Role: "curse side or risks",
    conclusionRole: "final judgement",
    detect: "Is this development a blessing or a curse?",
    validationRules: [
      "Must evaluate both benefits (blessing) and risks/drawbacks (curse)",
      "Conclusion must give a clear final judgement"
    ]
  },
  compare_two_sides: {
    id: "compare_two_sides",
    displayName: "Compare two sides",
    stanceRequired: false,
    bp1Role: "side A",
    bp2Role: "side B",
    conclusionRole: "comparative judgement",
    detect: "Compare and contrast two different systems or options",
    validationRules: [
      "BP1 must cover the first side",
      "BP2 must cover the second side",
      "Must maintain an objective comparison throughout"
    ]
  },
  single_best_option: {
    id: "single_best_option",
    displayName: "Single best option",
    stanceRequired: true,
    stanceType: "best_option",
    stanceOptions: ["climate change", "poverty", "youth unemployment", "wealth inequality"],
    bp1Role: "why selected option is most important",
    bp2Role: "solution, support, or alternative consideration",
    conclusionRole: "repeat selected best option",
    detect: "Identify the single best or most important option among alternatives",
    validationRules: [
      "Must justify why the selected option is superior to other options",
      "Conclusion must repeat the selected best option"
    ]
  },
  example_specific: {
    id: "example_specific",
    displayName: "Example-specific",
    stanceRequired: true,
    stanceType: "example_choice",
    stanceOptions: ["custom selected example"],
    bp1Role: "selected example and main justification",
    bp2Role: "impact, limitation, or recommendation",
    conclusionRole: "final judgement",
    detect: "Provide and analyze a specific example (e.g. an age restriction)",
    validationRules: [
      "Must specify one clear example",
      "Justification in BP1 must match the selected example"
    ]
  },
  policy_recommendation: {
    id: "policy_recommendation",
    displayName: "Policy / recommendation",
    stanceRequired: true,
    stanceType: "policy_stance",
    stanceOptions: ["strongly support policy", "oppose policy", "support with conditions"],
    bp1Role: "reasons for policy",
    bp2Role: "limitations and implementation",
    conclusionRole: "practical recommendation",
    detect: "Evaluate a proposed policy and make recommendations",
    validationRules: [
      "BP1 must justify the stance on the policy",
      "BP2 must cover implementation challenges or conditions"
    ]
  },
  rights_ethics: {
    id: "rights_ethics",
    displayName: "Rights / ethics",
    stanceRequired: true,
    stanceType: "ethical_stance",
    stanceOptions: ["prioritize social/public interest", "prioritize individual rights", "balanced ethical compromise"],
    bp1Role: "social/public interest",
    bp2Role: "individual rights and ethical limits",
    conclusionRole: "balanced ethical judgement",
    detect: "Evaluate the ethics or human rights aspect of a topic",
    validationRules: [
      "Must balance public interest (BP1) vs individual rights (BP2)",
      "Conclusion must offer a balanced ethical judgement"
    ]
  },
  future_prediction: {
    id: "future_prediction",
    displayName: "Future / prediction",
    stanceRequired: true,
    stanceType: "prediction",
    stanceOptions: ["highly likely to occur", "unlikely to occur", "will occur with major changes"],
    bp1Role: "why future change may happen",
    bp2Role: "effects, benefits, or risks",
    conclusionRole: "clear prediction",
    detect: "Predict future developments or trends",
    validationRules: [
      "BP1 must explain the drivers of the predicted change",
      "Conclusion must state a clear, forward-looking prediction"
    ]
  },
  social_impact: {
    id: "social_impact",
    displayName: "Social impact",
    stanceRequired: false,
    bp1Role: "immediate social benefits",
    bp2Role: "long-term social consequences or challenges",
    conclusionRole: "overall social impact assessment",
    detect: "Analyze the social consequences and impact of a trend",
    validationRules: [
      "BP1 must focus on benefits to society",
      "BP2 must focus on social challenges or long-term issues"
    ]
  },
  education_effectiveness: {
    id: "education_effectiveness",
    displayName: "Education effectiveness",
    stanceRequired: true,
    stanceType: "effectiveness",
    stanceOptions: ["highly effective", "ineffective", "effective only under specific conditions"],
    bp1Role: "educational benefits and arguments in favor",
    bp2Role: "drawbacks, limits, or alternative educational methods",
    conclusionRole: "final effectiveness verdict",
    detect: "Evaluate the effectiveness of an educational method or policy",
    validationRules: [
      "BP1 must analyze the positive educational outcomes",
      "BP2 must analyze the limits or alternative methods"
    ]
  },
  opinion_alternatives: {
    id: "opinion_alternatives",
    displayName: "Opinion + Alternatives",
    stanceRequired: true,
    stanceType: "agreement",
    stanceOptions: ["strongly agree", "largely agree", "partially agree", "partially disagree", "largely disagree", "strongly disagree"],
    leftLabel: "Supporting Reasons",
    rightLabel: "Alternative Actions",
    bp1Role: "reasons supporting opinion",
    bp2Role: "suggest alternative actions",
    conclusionRole: "clear opinion and summary of alternatives",
    detect: "Express your opinion and suggest alternative actions",
    validationRules: [
      "Must take a clear stance (agree/disagree) in introduction",
      "BP1 must support the chosen stance",
      "BP2 must suggest practical alternative actions",
      "Conclusion must reiterate the opinion and summarize alternatives"
    ]
  },
  importance_reasons: {
    id: "importance_reasons",
    displayName: "Importance + reasons",
    stanceRequired: false,
    bp1Role: "how important it is / why it matters",
    bp2Role: "the reasons it is hard to achieve",
    conclusionRole: "restate importance and the main obstacle",
    detect: "How important is something, and why is it hard to achieve?",
    validationRules: [
      "BP1 must explain why it matters / how important it is",
      "BP2 must give the reasons it is hard to achieve (obstacles, not solutions)",
      "Conclusion must restate the importance and the main obstacle"
    ]
  }
};

// Backward compatibility aliases
QUESTION_TYPES.single_focus = QUESTION_TYPES.two_option_preference;
QUESTION_TYPES.problems_solutions = QUESTION_TYPES.problem_solution;
QUESTION_TYPES.causes_solutions = QUESTION_TYPES.problem_solution;
QUESTION_TYPES.causes_effects = QUESTION_TYPES.cause_effect;
QUESTION_TYPES.problems_benefits = QUESTION_TYPES.advantages_disadvantages;
QUESTION_TYPES.positive_negative_impacts = QUESTION_TYPES.positive_negative_impact;

// ============================================================
//  v20.2.0 — DETERMINISTIC CLASSIFICATION + STATIC EXPLANATIONS
//  Classification is no longer trusted to the AI when a curated
//  library type or a confident local pattern match exists. The
//  AI only classifies unseen custom questions, and even then it
//  is constrained by explicit disambiguation rules.
// ============================================================

function normalizeQuestionType(t) {
  const key = String(t || '').trim();
  if (!key) return '';
  if (QUESTION_TYPES[key] && QUESTION_TYPES[key].id === key) return key;
  const map = {
    single_focus: 'two_option_preference',
    problems_solutions: 'problem_solution',
    causes_solutions: 'problem_solution',
    causes_effects: 'cause_effect',
    problems_effects: 'problem_effect',
    problems_benefits: 'advantages_disadvantages',
    positive_negative_impacts: 'positive_negative_impact',
    advantage_disadvantage: 'advantages_disadvantages',
    agree_or_disagree: 'agree_disagree',
    discuss_both: 'discuss_both_views',
    best_option: 'single_best_option'
  };
  if (map[key]) return map[key];
  if (QUESTION_TYPES[key]) return QUESTION_TYPES[key].id || key;
  return key;
}

// Ordered, deterministic pattern classifier. First hit wins.
// Returns { type, secondaryFeatures, confident, rule }.
// confident=false means only the last-resort fallback fired and the
// AI is allowed to classify instead.
function classifyQuestionLocally(q) {
  const out = { type: 'opinion', secondaryFeatures: [], confident: false, rule: 'fallback' };
  if (!q) return out;
  const s = String(q).toLowerCase();
  const hit = (type, rule, feats) => {
    out.type = type; out.rule = rule; out.confident = true;
    out.secondaryFeatures = feats || [];
    return out;
  };

  // 0. Legacy curated exception kept from the old staticClassifyQuestion.
  if (/(age restrictions?|minimum age)/.test(s)) return hit('example_specific', 'age_restriction');

  // 1. "…what alternatives / what should be done instead" + agreement context.
  if ((/alternativ/.test(s) || /what (could|should|can)[\s\S]{0,40}\binstead\b/.test(s)) &&
      /(agree|opinion|do you think|do you believe|support)/.test(s)) {
    return hit('opinion_alternatives', 'alternatives');
  }

  // Shared signals for the two-sided rules below.
  const advWords = /(advantages? and disadvantages?|disadvantages? and advantages?|benefits? and drawbacks?|drawbacks? and benefits?|problems? and (the )?benefits?|benefits? and (the )?problems?|pros and cons|merits and demerits)/.test(s);
  const opinionDemand = /(your opinion|your (own )?(view|point of view)|do you believe|do you agree|outweigh)/.test(s) ||
    (/do you think/.test(s) && !/what do you think (are|is)/.test(s));

  // 2a. Explicit two-views discussion.
  if (/discuss both (these |the )?(views|sides|opinions|perspectives)/.test(s) ||
      /discuss these (two )?(views|sides|opinions)/.test(s)) {
    return hit('discuss_both_views', 'discuss_both');
  }

  // 6/7 hoisted: blessing/curse and positive/negative development are more
  // specific than the generic "some…others" two-views pattern below.
  if (/blessing/.test(s) && /curse/.test(s)) return hit('blessing_curse', 'blessing_curse');
  if (/positive (or|and) negative/.test(s) || /negative or positive/.test(s)) {
    return hit('positive_negative_impact', 'pos_neg');
  }

  // 2b. Two views presented ("some think X … others think Y") + a view ask.
  if (/some (people )?(think|believe|say|argue|feel|claim)[\s\S]{0,140}\bothers (think|believe|say|argue|feel|claim|prefer)/.test(s) &&
      /(what is your (view|opinion)|give your (own )?opinion|\bdiscuss\b)/.test(s)) {
    return hit('discuss_both_views', 'some_others_views');
  }

  // 2c. "Discuss both the advantages and disadvantages" is an adv/disadv ask,
  //     not a two-views essay — only bare "discuss both" without adv-words
  //     falls to discuss_both_views.
  if (/discuss both/.test(s) && !advWords) {
    return hit('discuss_both_views', 'discuss_both');
  }

  // 2d. An interrogative ask for BOTH sides ("What are the problems and the
  //     benefits…?") outranks a trailing "do you agree" — the task is to list
  //     both sides first.
  if (advWords && /what (are|do you think are) (the )?(advantages?|benefits?|problems?|drawbacks?|pros)/.test(s)) {
    return hit(opinionDemand ? 'advantages_disadvantages_opinion' : 'advantages_disadvantages',
      opinionDemand ? 'adv_disadv_opinion' : 'adv_disadv');
  }

  // 3. Agree / disagree — NEVER problem_solution, even if the statement
  //    inside the prompt mentions problems, causes or solutions.
  if (/to what extent do you agree/.test(s) || /agree or disagree/.test(s) || /\bdo you agree\b/.test(s)) {
    return hit('agree_disagree', 'agree_disagree');
  }

  // 4/5. Advantages & disadvantages (with or without an opinion demand).
  if (/outweigh/.test(s)) return hit('advantages_disadvantages_opinion', 'outweigh');
  if (advWords && opinionDemand) {
    return hit('advantages_disadvantages_opinion', 'adv_disadv_opinion');
  }
  if (advWords) return hit('advantages_disadvantages', 'adv_disadv');

  // 8. "Most pressing problem" family → single_best_option + solution_required.
  if (/(most (pressing|serious|important|significant|urgent)|biggest|greatest) (global |single )?(problem|issue|challenge)/.test(s) ||
      /(which|what) (one |single )?(problem|issue|challenge)[\s\S]{0,50}most (pressing|serious|important|significant|urgent)/.test(s)) {
    return hit('single_best_option', 'most_pressing', ['solution_required']);
  }

  // 9. "Choose one area / aspect to focus on" → single_best_option + focus_area.
  if (/(which|what) (one )?(area|aspect|field|sector|part)[\s\S]{0,60}(focus|choose|select|research|address)/.test(s) ||
      /choose one (area|aspect|field)/.test(s)) {
    return hit('single_best_option', 'focus_area', ['focus_area']);
  }

  // 10. Responsibility questions.
  if (/who(se)?[\s\S]{0,60}responsib/.test(s) ||
      (/responsib/.test(s) && /(governments?|individuals?|companies|parents?|schools?)[\s\S]{0,50}\bor\b/.test(s))) {
    return hit('responsibility', 'responsibility');
  }

  // 11. Relation matrix — only when the question ITSELF asks for
  //     solutions/effects, not when the topic merely mentions a problem.
  const wantsSolution = /(solutions?|measures?|remed(y|ies)|what can be done|what should be done|steps[\s\S]{0,30}taken|suggest (some )?ways|ways to (solve|tackle|address|reduce|combat|prevent|overcome)|what (can|could|should)[\s\S]{0,30}\bdo\b|to (address|tackle|solve|combat|overcome) (the |this |these )?(problem|issue|situation)|how (can|could|should)[\s\S]{0,60}(solve|solved|tackle|tackled|address|addressed|reduce|reduced|prevent|prevented|overcome|deal))/.test(s);
  const wantsEffect = /(effects?|impacts?|consequences?)\b/.test(s) || /how (do|does)[\s\S]{0,60}affect/.test(s);
  const asksCause = /(what|main|major|possible|the) causes?\b/.test(s) || /\bcauses? of\b/.test(s) || /reasons? (for|behind|why)/.test(s) || /why (do|does|is|are|has|have)/.test(s);
  const asksProblem = /\bproblems?\b/.test(s) || /\bissues?\b/.test(s) || /\bchallenges?\b/.test(s) || /difficult(y|ies)/.test(s);
  if (wantsSolution) {
    // An explicit "what are the causes…" ask outranks a scene-setting "problem" mention.
    return hit(asksCause ? 'cause_solution' : 'problem_solution', 'relation_solution');
  }
  if (wantsEffect && (asksCause || asksProblem)) {
    return hit(asksCause ? 'cause_effect' : 'problem_effect', 'relation_effect');
  }

  // 12. Two-option personal preference.
  if (/which (of these |one |option )?(do|would) you (prefer|choose)/.test(s) ||
      /would you (rather|prefer)/.test(s) || /is it better to/.test(s) ||
      /which is better/.test(s) || /\bdo you prefer\b/.test(s)) {
    return hit('two_option_preference', 'preference');
  }

  // 13. Plain opinion (confident forms only).
  if (/what is your (own )?(view|opinion)/.test(s) || /give your (own )?opinion/.test(s) ||
      /in your opinion/.test(s) || /do you (think|believe|support)/.test(s) ||
      (/\bshould\b/.test(s) && /\?/.test(s))) {
    return hit('opinion', 'opinion');
  }

  return out; // fallback: opinion, confident:false → AI may classify.
}

// ------------------------------------------------------------
// Static, deterministic per-type explanations shown to students
// BEFORE they pick a stance or any ideas. No AI involved.
// ------------------------------------------------------------
const TYPE_EXPLANATIONS = {
  opinion: {
    ask: 'The question gives you one idea and asks what YOU think about it. Your job: pick your side clearly and keep the same side for the whole essay. Your opinion IS the answer.',
    intro: 'Say the topic in your own words, then give your opinion in one clear sentence (e.g. "In my opinion, this is a good idea because…").',
    bp1: 'Give reason 1 and reason 2 for your opinion. After each reason, add one simple example from everyday life.',
    bp2: 'You may show one small weak point of your side, but then answer it. Finish the paragraph still on YOUR side.',
    concl: 'Say your opinion again in different words. Do not add any new ideas here.',
    trap: 'Do NOT write problems and solutions. Do NOT give both sides the same weight. One clear side from start to end.'
  },
  agree_disagree: {
    ask: 'The question gives you a statement. Your job: say HOW MUCH you agree or disagree — completely agree, mostly agree, mostly disagree, or completely disagree. Then prove that exact level for the whole essay.',
    intro: 'Say the statement in your own words, then state your level clearly (e.g. "I mostly disagree with this idea").',
    bp1: 'Give reason 1 and reason 2 for YOUR side. After each reason, add one simple everyday example.',
    bp2: 'Add more support for your side. A short "on the other hand" point is OK only for "mostly/partially" answers — and you must answer it.',
    concl: 'Repeat your exact level of agreement in fresh words.',
    trap: 'Even if the statement talks about problems, this is NOT a problem/solution essay. Answer the agree/disagree question only.'
  },
  advantages_disadvantages: {
    ask: 'The question asks for the good points AND the bad points of the topic. Your job: explain both sides fairly. Your personal opinion is not the main focus here.',
    intro: 'Say the topic in your own words and tell the reader you will look at both the advantages and the disadvantages.',
    bp1: 'Give advantage 1 and advantage 2 (the good points). After each one, add a simple everyday example.',
    bp2: 'Give disadvantage 1 and disadvantage 2 (the bad points). After each one, add a simple everyday example.',
    concl: 'Give a short, balanced final judgement — which side is a little stronger, or a simple recommendation.',
    trap: 'Do NOT argue for one side only, and do NOT turn it into problems + solutions. BOTH sides must appear.'
  },
  advantages_disadvantages_opinion: {
    ask: 'The question asks you to discuss the advantages AND disadvantages and then give your own opinion. Your opinion may favour one side or be balanced unless the question explicitly asks which side outweighs the other.',
    intro: 'Say the topic in your own words and give a brief overall position that matches the exact question.',
    bp1: 'Explain the main advantages with reasons and relevant examples.',
    bp2: 'Explain the main disadvantages with reasons and relevant examples.',
    concl: 'Give your own clear conclusion. A balanced conclusion is valid when the prompt allows it.',
    trap: 'Do not invent an “outweigh” requirement. Cover both sides and answer the opinion wording that is actually in the question.'
  },
  advantages_disadvantages_scope: {
    ask: 'This question has TWO jobs: discuss the advantages and disadvantages of a shorter working week, then decide whether the policy should apply only to young workers or to the whole workforce.',
    intro: 'Introduce the proposed shorter working week and signal that you will examine both sides before stating who should be covered.',
    bp1: 'Explain the main advantages of the policy with relevant examples.',
    bp2: 'Explain the main disadvantages of the policy with relevant examples, then make clear whether it should cover young workers only or the whole workforce.',
    concl: 'Summarise the main trade-off and clearly repeat your chosen policy scope.',
    trap: 'Do not stop after listing advantages and disadvantages. The final scope question—young workers only or the whole workforce—must also be answered.'
  },
  problem_solution: {
    ask: 'The question asks two things: what PROBLEMS does the topic create, and what SOLUTIONS can fix them. Your job: name real problems, then give practical fixes that match those exact problems.',
    intro: 'Say the topic in your own words and tell the reader you will discuss the main problems and some practical solutions.',
    bp1: 'Give problem 1 and problem 2. After each problem, add a simple everyday example showing it.',
    bp2: 'Give solution 1 (it must fix problem 1) and solution 2 (it must fix problem 2). Add a short example of how each helps.',
    concl: 'Name the strongest solution and say why it should come first.',
    trap: 'Every solution must match a problem from Body 1. Do NOT start agreeing or disagreeing — nobody asked for your opinion on the topic.'
  },
  cause_solution: {
    ask: 'The question asks WHY this situation happens (the causes) and WHAT can be done about it (the solutions). Causes = the reasons behind it, not the problem itself.',
    intro: 'Say the topic in your own words and tell the reader you will explain the main causes and suggest solutions.',
    bp1: 'Give cause 1 and cause 2 — the reasons WHY it happens. Add a simple everyday example after each.',
    bp2: 'Give solution 1 (it must answer cause 1) and solution 2 (it must answer cause 2). Add a short example of how each helps.',
    concl: 'Name the strongest solution and say why it should come first.',
    trap: 'Do not just describe the problem — explain WHY it happens. And pair each solution with its cause.'
  },
  cause_effect: {
    ask: 'The question asks WHY this happens (causes) and WHAT HAPPENS because of it (effects). Your job: show the chain — this cause leads to that effect. NO solutions are needed.',
    intro: 'Say the topic in your own words and tell the reader you will explain the main causes and their effects.',
    bp1: 'Give cause 1 and cause 2 — why the situation happens. Add a simple everyday example after each.',
    bp2: 'Give effect 1 and effect 2 — what happens as a result. Add a simple everyday example after each.',
    concl: 'Sum up the main chain in one line: because of [cause], we see [effect].',
    trap: 'Do NOT give solutions. The question never asked for them — adding them loses focus.'
  },
  problem_effect: {
    ask: 'The question asks what PROBLEMS exist and what EFFECTS they have on people or society. Your job: name the problems, then show what damage they cause. NO solutions are needed.',
    intro: 'Say the topic in your own words and tell the reader you will discuss the main problems and their effects.',
    bp1: 'Give problem 1 and problem 2, each with a simple everyday example.',
    bp2: 'Give effect 1 and effect 2 — what these problems do to people. Add a simple everyday example after each.',
    concl: 'Sum up the main problem and its biggest effect in one or two lines.',
    trap: 'Do NOT give solutions. The question only asks for problems and their effects.'
  },
  discuss_both_views: {
    ask: 'The question shows two different opinions (View A and View B). Your job: explain BOTH views fairly — why each group thinks that way — and then give YOUR opinion at the end.',
    intro: 'Say both views in your own words and tell the reader you will discuss both before giving your own opinion.',
    bp1: 'Explain View A: why do these people think this? Give their reason(s) with a simple everyday example.',
    bp2: 'Explain View B: why do these people think this? Give their reason(s) with a simple everyday example.',
    concl: 'Now give YOUR opinion clearly: which view do you support, and why, in one or two short sentences.',
    trap: 'Explaining only one view fails the question. Give both views real space — your opinion belongs at the end.'
  },
  two_option_preference: {
    ask: 'The question gives two options and asks WHICH ONE you prefer. Your job: pick ONE option and spend the whole essay showing why your choice is better.',
    intro: 'Say both options in your own words, then state your choice clearly (e.g. "I would choose to study alone").',
    bp1: 'Give reason 1 and reason 2 why YOUR option is better. Add a simple everyday example after each.',
    bp2: 'You may mention one good point of the OTHER option briefly — then explain why your option still wins.',
    concl: 'Repeat your choice clearly and give your strongest reason in a few words.',
    trap: 'A 50/50 balanced essay is wrong here. Your chosen option must lead every paragraph.'
  },
  responsibility: {
    ask: 'The question asks WHO should fix or handle the issue — the government, companies, or individuals. Your job: choose which group carries the MAIN responsibility and defend that choice.',
    intro: 'Say the issue in your own words, then state clearly who you think is mainly responsible.',
    bp1: 'Explain why YOUR chosen group must lead — give one or two reasons with simple everyday examples.',
    bp2: 'Show how the OTHER groups can help, but also why they cannot solve it alone.',
    concl: 'Repeat who is mainly responsible and your strongest reason.',
    trap: 'Saying "everyone is responsible" with no leader is a weak answer. Pick the MAIN group and commit.'
  },
  positive_negative_impact: {
    ask: 'The question asks if this change is a POSITIVE or NEGATIVE development. Your job: look at both sides, then give a clear verdict — mainly positive or mainly negative.',
    intro: 'Say the change in your own words and state your verdict early (e.g. "I see this as a mainly positive development").',
    bp1: 'Give positive effect 1 and positive effect 2, each with a simple everyday example.',
    bp2: 'Give negative effect 1 and negative effect 2, each with a simple everyday example.',
    concl: 'Give your verdict clearly: mainly positive or mainly negative, and your strongest reason.',
    trap: 'This is NOT a problem/solution question. Do not suggest fixes — judge the change.'
  },
  blessing_curse: {
    ask: 'The question asks if the topic is a blessing (mostly good) or a curse (mostly harmful). Your job: show both sides, then give your verdict.',
    intro: 'Say the topic in your own words and state your verdict early (blessing, curse, or blessing with conditions).',
    bp1: 'Show two ways it works as a blessing (the good side), each with a simple everyday example.',
    bp2: 'Show two ways it works as a curse (the harmful side), each with a simple everyday example.',
    concl: 'Give your verdict: blessing, curse, or "blessing if used carefully" — with your strongest reason.',
    trap: 'Do NOT drift into solutions. Your job is to judge, not to fix.'
  },
  compare_two_sides: {
    ask: 'The question asks you to COMPARE two things — how they are different, and which one matters more. Your job: keep linking them to each other, not just describe each one alone.',
    intro: 'Introduce both things in your own words and say what the essay will compare.',
    bp1: 'Describe the first side: its key points, with a simple everyday example.',
    bp2: 'Describe the second side AND compare it with the first: how is it different or stronger/weaker?',
    concl: 'State the most important difference, or which side matters more, and why.',
    trap: 'Describing each side separately is not comparing. Every paragraph should connect the two sides.'
  },
  single_best_option: {
    ask: 'The question asks you to pick ONE option as the most important and prove that single choice. Your job: choose early and build everything around it.',
    intro: 'Name the topic and state your ONE chosen option clearly in the first paragraph.',
    bp1: 'Explain why your chosen option is the most important — two reasons, each with a simple everyday example.',
    bp2: 'Give more support: what can be done about it, or more proof that your choice is right.',
    concl: 'Repeat your chosen option as the clear answer.',
    trap: 'Do NOT discuss several options equally. ONE choice, made early, defended fully.'
  },
  example_specific: {
    ask: 'The question asks for your position on a specific practical rule or measure. Your job: take a side and prove it with real, everyday examples — the examples ARE the essay.',
    intro: 'Say the rule/measure in your own words and state your position clearly.',
    bp1: 'Give your first main point with a very concrete everyday example (a real-life situation people know).',
    bp2: 'Give your second main point with another concrete everyday example.',
    concl: 'Repeat your position on the measure in fresh words.',
    trap: 'Big vague sentences fail here. Keep the examples simple, real, and specific.'
  },
  policy_recommendation: {
    ask: 'The question asks what ACTIONS or policies should be taken. Your job: recommend clear, doable measures and explain why they would work.',
    intro: 'Say the issue in your own words and tell the reader you will recommend practical actions.',
    bp1: 'Give your first recommended action: what exactly should be done, why it works, plus a simple example.',
    bp2: 'Give your second recommended action the same way.',
    concl: 'Name the action you would do FIRST and why.',
    trap: '"People should care more" is not an action. Every recommendation must be something someone can actually DO.'
  },
  rights_ethics: {
    ask: 'The question asks if something is RIGHT or FAIR to do. Your job: take a moral position — is it right or wrong — and defend it.',
    intro: 'Say the issue in your own words and state your moral position clearly.',
    bp1: 'Give your strongest moral reasons (fairness, harm, freedom, honesty…), with a simple everyday example.',
    bp2: 'Add more support, or show why the opposite moral view is weaker.',
    concl: 'Repeat your moral position in fresh words.',
    trap: 'Do NOT turn it into advantages vs disadvantages. The question is about right and wrong, not useful and useless.'
  },
  future_prediction: {
    ask: 'The question asks what WILL HAPPEN in the future. Your job: make a clear prediction and explain the reasons behind it.',
    intro: 'Say the topic in your own words and state your prediction clearly (e.g. "I believe most people will…").',
    bp1: 'Give your first predicted change and WHY you expect it, with a simple example of early signs today.',
    bp2: 'Give your second predicted change, or the main thing that could change the outcome.',
    concl: 'Repeat your overall prediction in fresh words.',
    trap: 'Too much "maybe / perhaps / it depends" looks like no answer. Commit to a prediction.'
  },
  social_impact: {
    ask: 'The question asks how the trend affects SOCIETY — families, communities, how people live together. Your job: keep the focus on society, not on one person\'s private gain.',
    intro: 'Say the trend in your own words and tell the reader you will discuss its effects on society.',
    bp1: 'Give the first big social effect, with a simple everyday example (families, neighbours, workplaces…).',
    bp2: 'Give the second big social effect the same way.',
    concl: 'Sum up the overall effect on society in one or two lines.',
    trap: 'Stay on SOCIETY. Do not drift into technical details or one individual\'s benefits.'
  },
  education_effectiveness: {
    ask: 'The question asks if a way of teaching or learning actually WORKS. Your job: judge it — where it works, where it fails — and give a verdict.',
    intro: 'Say the approach in your own words and hint at your verdict.',
    bp1: 'Show where and why the approach works, with a simple classroom example.',
    bp2: 'Show where it falls short, or what it depends on (teacher, money, student age…).',
    concl: 'Give your verdict: does it work, and under what conditions?',
    trap: 'Do not just DESCRIBE the approach. The question asks you to JUDGE it.'
  },
  opinion_alternatives: {
    ask: 'This question has TWO jobs. Job 1: say if you agree or disagree with the practice. Job 2: suggest what could be done INSTEAD. You must do both.',
    intro: 'Say the practice in your own words, give your stance (agree / partially disagree / disagree), and promise some better alternatives.',
    bp1: 'Give reason 1 and reason 2 for YOUR stance on the practice. Add a simple everyday example after each.',
    bp2: 'Give alternative action 1 and alternative action 2 — real things that could be done INSTEAD — with a short example of how each helps.',
    concl: 'Repeat your stance, then name the alternative you think is best.',
    trap: 'Alternative actions are required whatever your opinion. Explain how they work; a smaller deduction is still a deduction, so include genuine alternatives such as extensions or planning support.'
  },
  importance_reasons: {
    ask: 'The question asks HOW IMPORTANT something is, and WHY it is hard to achieve. Your job: show it matters, then show the obstacles.',
    intro: 'Say the topic in your own words and state clearly that it is important but not easy to achieve.',
    bp1: 'Explain WHY it matters — its importance — with a simple everyday example.',
    bp2: 'Explain the main OBSTACLES that make it hard to achieve (not solutions!).',
    concl: 'Repeat the importance and name the biggest obstacle.',
    trap: 'Body 2 is about obstacles, NOT solutions. Do not start fixing things.'
  }
};

function buildQuestionExplanationHtml(e, activeType, typeCfg) {
  const cfg = typeCfg || QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const feats = (e && e.secondaryFeatures) || [];
  let ex = TYPE_EXPLANATIONS[activeType];

  if (String(e?.title || '').trim() === 'Age Restrictions') {
    ex = {
      ask: 'Choose ONE activity affected by an age restriction, state the minimum age you think is appropriate, explain why, and connect your own experience to that choice.',
      intro: 'Name the activity and state your proposed minimum age clearly.',
      bp1: 'Explain the main reasons for that minimum age, using a relevant example if useful.',
      bp2: 'Describe your own experience and explain how it supports your chosen age restriction.',
      concl: 'Restate the activity and minimum age, then summarise your strongest reason.',
      trap: 'You do not need to discuss every activity listed in the question. One well-developed example is enough.'
    };
  }

  // Sub-variant overrides for single_best_option.
  if (activeType === 'single_best_option' && feats.includes('focus_area')) {
    ex = {
      ask: 'The question asks you to choose ONE area of climate change to study, explain why you would focus on it, and support your choice with examples.',
      intro: 'Name the specific area you would study and state why it deserves attention.',
      bp1: 'Explain the main reasons for choosing that area and why the research matters.',
      bp2: 'Develop your choice with concrete examples, affected groups, research questions or likely findings. Solutions are optional unless you use them only as supporting examples.',
      concl: 'Restate the chosen area and the strongest reason for studying it.',
      trap: 'Do not invent a requirement to propose solutions. The required tasks are: choose an area, explain why, and use examples.'
    };
  } else if (activeType === 'single_best_option' && feats.includes('solution_required')) {
    ex = {
      ask: 'The question asks you to name the ONE most serious (most pressing) problem and show what can be done about it. Your job: choose one problem, prove it is the biggest, then fix it.',
      intro: 'Name the topic and state your ONE chosen problem clearly (e.g. "The most pressing problem is air pollution").',
      bp1: 'Prove your problem is the most serious — give two causes or challenges behind it, each with a simple example.',
      bp2: 'Give practical solutions that match those causes, with a short example of how each helps.',
      concl: 'Repeat your chosen problem and name the strongest solution.',
      trap: 'Do NOT list several different problems. ONE problem, argued deeply, then solved.'
    };
  }

  if (!ex) {
    ex = {
      ask: `This question asks you to write a "${cfg.displayName}" essay: ${cfg.detect}.`,
      intro: 'Introduce the topic in your own words and give your clear answer or position.',
      bp1: cfg.bp1Role || 'develop your first main point with an example',
      bp2: cfg.bp2Role || 'develop your second main point with an example',
      concl: cfg.conclusionRole || 'summarise your answer clearly',
      trap: ''
    };
  }

  // Reviewed wording supplies task-specific paragraph roles for the guide only.
  // Keep manual type overrides and all generation/scoring paths unchanged.
  const reviewedGuide = !e?.manualQuestionTypeOverride && window.EssayGuide?.lookup(e?.question);
  if (reviewedGuide?.organisation) {
    const plan = reviewedGuide.organisation;
    ex = {ask:reviewedGuide.meaning, intro:plan.introduction,
      bp1:plan.body1.role + '. ' + plan.body1.hints.join(' '),
      bp2:plan.body2.role + '. ' + plan.body2.hints.join(' '),
      concl:plan.conclusion, trap:reviewedGuide.pitfall};
  }

  // Slot in detected options where the type is built around named options.
  let optionsLine = '';
  const opts = (e && e.detectedOptions) || [];
  if (opts.length >= 2 && ['two_option_preference', 'discuss_both_views'].includes(activeType)) {
    optionsLine = `<div style="margin-top:6px;">The two options here are <strong>${escapeHtml(opts[0])}</strong> and <strong>${escapeHtml(opts[1])}</strong>.</div>`;
  } else if (opts.length >= 2 && activeType === 'single_best_option') {
    optionsLine = `<div style="margin-top:6px;">Your choices: ${opts.map(o => `<strong>${escapeHtml(o)}</strong>`).join(' · ')}.</div>`;
  }

  const row = (label, text) => `
      <div style="display:flex; gap:8px; align-items:baseline;">
        <span style="flex:0 0 92px; font-size:12px; text-transform:uppercase; letter-spacing:0.08em; font-weight:700; color:#6b5d3f;">${label}</span>
        <span>${escapeHtml(text)}</span>
      </div>`;

  return `
    <div class="question-explainer" style="background:#fdf9ef; border:1px solid #e8dcc0; border-radius:8px; padding:12px 14px; margin-bottom:12px; font-size:12px; color:#4a4030; line-height:1.55;">
      <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.06em; font-weight:800; color:#8a713d; margin-bottom:6px;">📖 What this question is asking</div>
      <div>${escapeHtml(ex.ask)}</div>
      ${optionsLine}
      <div style="display:flex; flex-direction:column; gap:4px; margin-top:9px; padding-top:9px; border-top:1px dashed #e8dcc0;">
        ${row('Intro', ex.intro || 'Introduce the topic in your own words and give your clear answer.')}
        ${row('Body 1', ex.bp1)}
        ${row('Body 2', ex.bp2)}
        ${row('Conclusion', ex.concl)}
      </div>
      ${ex.trap ? `<div style="margin-top:9px; padding:7px 10px; background:#fbeee2; border-left:3px solid #d98f4e; border-radius:4px; color:#7a4a1e;"><strong>⚠ Watch out:</strong> ${escapeHtml(ex.trap)}</div>` : ''}
    </div>`;
}


// ============================================================
//  UNIVERSAL ESSAY STATE HELPERS & MODULES
// ============================================================

function getActiveQuestionType(e) {
  if (!e) return 'advantages_disadvantages';
  let t = e.manualQuestionTypeOverride || e.questionType || e.detectedQuestionType || 'advantages_disadvantages';
  const qLower = (e.question || '').toLowerCase();
  // The student's manual override is a deliberate choice — never hijack it.
  if (!e.manualQuestionTypeOverride && qLower.includes('opinion') && qLower.includes('alternative')) {
    t = 'opinion_alternatives';
  }
  t = normalizeQuestionType(t) || 'advantages_disadvantages';
  return t;
}

function isStrongStance(activeType, stance) {
  if (!stance) return false;
  if (activeType === 'discuss_both_views') return false;
  if (activeType === 'opinion' || activeType === 'agree_disagree' || activeType === 'opinion_alternatives') return false;
  
  const stanceLower = stance.toLowerCase();
  
  if (stanceLower.includes('strongly') || stanceLower.includes('largely') || stanceLower.includes('mostly') || stanceLower.includes('is better') || stanceLower.includes('most pressing') || stanceLower.includes('mainly responsible')) {
    if (stanceLower.includes('balanced') || stanceLower.includes('shared') || stanceLower.includes('partially') || stanceLower.includes('if managed') || stanceLower.includes('unless controlled') || stanceLower.includes('with risks')) {
      return false;
    }
    return true;
  }
  
  return false;
}

function staticClassifyQuestion(q) {
  // Kept for backward compatibility (old essays loaded without a type).
  // Now backed by the deterministic rule classifier above.
  return classifyQuestionLocally(q).type;
}

function getPairedTextForIdea(e, leftIdea, leftIdx) {
  if (!leftIdea) return '';
  if (leftIdea.pairedText) return leftIdea.pairedText;
  if (leftIdea.pairedSolutionOrEffect) return leftIdea.pairedSolutionOrEffect;
  
  if (leftIdea.pairedId && e.suggestedIdeas) {
    const found = e.suggestedIdeas.find(i => i.id === leftIdea.pairedId);
    if (found && found.text) return found.text;
  }
  
  if (e.suggestedIdeas && typeof leftIdx === 'number') {
    const rightIdeas = e.suggestedIdeas.filter(i => i.category === 'example' || i.category === 'disadvantage' || i.category === 'solution' || i.category === 'effect' || (i.supports && i.supports.includes('right')));
    if (rightIdeas[leftIdx] && rightIdeas[leftIdx].text) {
      return rightIdeas[leftIdx].text;
    }
  }
  
  const txt = leftIdea.text || '';
  const activeType = getActiveQuestionType(e);
  if (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution') {
    return 'tackle and resolve the issue of ' + txt.toLowerCase();
  } else {
    return 'adverse effects and consequences resulting from ' + txt.toLowerCase();
  }
}

function ensureSuggestedIdeas(e) {
  if (!e.suggestedIdeas || e.suggestedIdeas.length === 0) {
    const list = [];
    if (suggestedLeftIdeas && suggestedLeftIdeas.length > 0) {
      suggestedLeftIdeas.forEach((item, i) => {
        list.push(normalizeSingleIdea(item, `left_${i}`, 'left', e));
      });
    }
    if (suggestedRightIdeas && suggestedRightIdeas.length > 0) {
      suggestedRightIdeas.forEach((item, i) => {
        list.push(normalizeSingleIdea(item, `right_${i}`, 'right', e));
      });
    }
    if (list.length > 0) {
      e.suggestedIdeas = list;
    }
  }

  // Normalize existing or newly constructed list elements
  if (e.suggestedIdeas && Array.isArray(e.suggestedIdeas)) {
    e.suggestedIdeas = normalizeIdeasArray(e.suggestedIdeas, e);
  }
}

function normalizeSingleIdea(item, fallbackId, side, e) {
  if (typeof item === 'string') {
    const activeType = getActiveQuestionType(e);
    const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution');
    return {
      id: fallbackId,
      text: item,
      category: side === 'left' ? 'main_support' : (isSolution ? 'solution' : 'example'),
      supports: side === 'left' ? ['left'] : ['right'],
      opposes: side === 'left' ? ['right'] : ['left'],
      pairedText: '',
      pairedType: '',
      pairedId: '',
      supportsStance: ''
    };
  } else if (item && typeof item === 'object') {
    const activeType = getActiveQuestionType(e);
    const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution');
    return {
      id: item.id || fallbackId,
      text: item.text || '',
      category: item.category || (side === 'left' ? 'main_support' : (isSolution ? 'solution' : 'example')),
      supports: item.supports || (side === 'left' ? ['left'] : ['right']),
      opposes: item.opposes || (side === 'left' ? ['right'] : ['left']),
      area: item.area || '',
      pairedText: item.pairedText || item.pairedSolutionOrEffect || '',
      pairedType: item.pairedType || '',
      pairedId: item.pairedId || '',
      supportsStance: item.supportsStance || ''
    };
  }
  return { id: fallbackId, text: '', category: 'main_support' };
}

function normalizeIdeasArray(arr, e) {
  if (!arr || !Array.isArray(arr)) return [];

  // Focus-area single_best_option ideas carry their sub-area name in `supports`
  // (e.g. ["agriculture and food security"]), NOT stance sides. The agree/left
  // healing below must NOT touch them, or the area tags get wiped and per-area
  // filtering breaks.
  const isFocusAreaEssay = !!(e && getActiveQuestionType(e) === 'single_best_option'
    && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area'));
  
  // Step 1: convert all string/object items to basic object structures
  const objArr = arr.map((item, idx) => {
    if (typeof item === 'string') {
      const txt = item.trim();
      if (txt === '[object Object]' || !txt) return null;
      return {
        id: `idea_${idx}`,
        text: txt,
        category: 'main_support',
        supports: [],
        opposes: [],
        area: '',
        pairedText: '',
        pairedType: '',
        pairedId: '',
        supportsStance: ''
      };
    }
    if (item && typeof item === 'object') {
      const txt = (item.text || '').trim();
      if (txt === '[object Object]' || !txt) return null;
      return {
        id: item.id || `idea_${idx}`,
        text: txt,
        category: ideaCategoryNormalize(item.category),
        supports: item.supports || [],
        opposes: item.opposes || [],
        area: item.area || '',
        pairedText: item.pairedText || item.pairedSolutionOrEffect || '',
        pairedType: item.pairedType || '',
        pairedId: item.pairedId || '',
        supportsStance: item.supportsStance || ''
      };
    }
    return null;
  }).filter(Boolean);

  // Step 2: heal missing supports/opposes dynamically
  return objArr.map((item, idx) => {
    const origCategory = item.category || '';
    let supports = [...(item.supports || [])];
    let opposes = [...(item.opposes || [])];

    // For focus-area essays, `supports` holds the sub-area name. Never overwrite
    // it with agree/left stance sides — just leave it as-is (and leave opposes
    // empty; focus-area filtering only reads `supports`).
    if (isFocusAreaEssay) {
      item.supports = supports;
      item.opposes = opposes;
      return item;
    }

    if (supports.length === 0 || opposes.length === 0) {
      const catLower = origCategory.toLowerCase();
      if (catLower === 'counter_point' || catLower === 'disadvantage' || catLower === 'con' || catLower === 'oppose') {
        supports = ['disagree', 'right'];
        opposes = ['agree', 'left'];
      } else if (catLower === 'main_support' || catLower === 'advantage' || catLower === 'pro' || catLower === 'support') {
        supports = ['agree', 'left'];
        opposes = ['disagree', 'right'];
      } else if (catLower === 'example') {
        // Find nearest reason in the object array
        let nearestReason = null;
        let minDistance = Infinity;
        for (let j = 0; j < objArr.length; j++) {
          if (j === idx) continue;
          const other = objArr[j];
          const otherCat = (other.category || '').toLowerCase();
          if (otherCat === 'main_support' || otherCat === 'advantage' || otherCat === 'disadvantage' || otherCat === 'counter_point' || otherCat === 'cause' || otherCat === 'problem' || otherCat === 'challenge' || otherCat === 'pro' || otherCat === 'con' || otherCat === 'support' || otherCat === 'oppose') {
            const dist = Math.abs(idx - j);
            if (dist < minDistance) {
              minDistance = dist;
              nearestReason = other;
            }
          }
        }
        
        if (nearestReason) {
          const nrCat = nearestReason.category.toLowerCase();
          if (nrCat === 'counter_point' || nrCat === 'disadvantage' || nrCat === 'con' || nrCat === 'oppose') {
            supports = ['disagree', 'right'];
            opposes = ['agree', 'left'];
          } else if (nrCat === 'main_support' || nrCat === 'advantage' || nrCat === 'pro' || nrCat === 'support') {
            supports = ['agree', 'left'];
            opposes = ['disagree', 'right'];
          } else {
            supports = nearestReason.supports || [];
            opposes = nearestReason.opposes || [];
          }
        }

        // Fallback to ID-prefix if no nearest reason found or it didn't have supports/opposes
        if (supports.length === 0 && opposes.length === 0) {
          if (item.id && String(item.id).startsWith('right')) {
            supports = ['disagree', 'right'];
            opposes = ['agree', 'left'];
          } else if (item.id && String(item.id).startsWith('left')) {
            supports = ['agree', 'left'];
            opposes = ['disagree', 'right'];
          }
        }
      }
    }

    item.supports = supports;
    item.opposes = opposes;
    return item;
  });
}

function ideaCategoryNormalize(cat) {
  if (!cat) return 'main_support';
  const c = cat.toLowerCase();
  if (['problem', 'cause', 'challenge', 'main_support', 'advantage'].includes(c)) return c;
  if (['solution', 'effect', 'consequence', 'example', 'disadvantage'].includes(c)) return c;
  return 'main_support';
}

function getAgreementSide(stance) {
  const s = (stance || '').toLowerCase().trim();

  const agreeStances = [
    'strongly agree',
    'largely agree',
    'partially agree',
    'agree'
  ];

  const disagreeStances = [
    'strongly disagree',
    'largely disagree',
    'partially disagree',
    'disagree'
  ];

  if (disagreeStances.includes(s)) return 'disagree';
  if (agreeStances.includes(s)) return 'agree';
  return '';
}

function stanceMatches(stance, target) {
  if (!stance || !target) return false;
  const s = stance.toLowerCase();
  const t = target.toLowerCase();
  const e = getCurrent();
  
  let leftOpt = '';
  let rightOpt = '';
  if (e && e.detectedOptions && e.detectedOptions.length >= 2) {
    leftOpt = e.detectedOptions[0].toLowerCase();
    rightOpt = e.detectedOptions[1].toLowerCase();
  }

  if (t === 'left' || t === 'agree') {
    const matchesAgree = s.includes('agree') && !s.includes('disagree');
    const matchesLeftOpt = leftOpt && s.includes(leftOpt);
    return matchesAgree || matchesLeftOpt;
  }
  
  if (t === 'right' || t === 'disagree') {
    const matchesDisagree = s.includes('disagree');
    const matchesRightOpt = rightOpt && s.includes(rightOpt);
    return matchesDisagree || matchesRightOpt;
  }

  return s.includes(t);
}

function filterIdeasForStance(activeType, chosenStance, allIdeas) {
  const alignedIdeas = [];
  const optionalContrastIdeas = [];
  const blockedIdeas = [];
  const warnings = [];
  if (!allIdeas || !Array.isArray(allIdeas)) {
    return { alignedIdeas, optionalContrastIdeas, blockedIdeas, warnings };
  }
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  if (typeCfg.stanceRequired && !chosenStance) {
    return { alignedIdeas, optionalContrastIdeas, blockedIdeas, warnings };
  }
  allIdeas.forEach(idea => {
    let isOpposed = false;
    if (chosenStance) {
      if (idea.opposes && idea.opposes.some(o => stanceMatches(chosenStance, o))) {
        isOpposed = true;
      }
      if (activeType === 'two_option_preference') {
        const opposesStance = idea.opposes && idea.opposes.some(o => stanceMatches(chosenStance, o));
        const supportsOpposite = idea.supports && idea.supports.some(s => !stanceMatches(chosenStance, s));
        if (opposesStance || supportsOpposite) {
          isOpposed = true;
        }
      }
    }
    if (isOpposed) {
      optionalContrastIdeas.push(idea);
      blockedIdeas.push(idea);
    } else {
      alignedIdeas.push(idea);
    }
  });
  return { alignedIdeas, optionalContrastIdeas, blockedIdeas, warnings };
}

function revalidateSelectedIdeas(e) {
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  
  if (!e.selectedReasonIds) e.selectedReasonIds = [];
  if (!e.selectedExampleIds) e.selectedExampleIds = [];
  if (!e.selectedSolutionIds) e.selectedSolutionIds = [];
  if (!e.optionalContrastIds) e.optionalContrastIds = [];
  
  let didAutopopulate = false;
  if (e.suggestedIdeas && e.suggestedIdeas.length > 0) {
    const relationTypes = ['problem_solution', 'cause_solution', 'cause_effect', 'problem_effect', 'causes_solutions', 'causes_effects'];
    const isFocusArea = (activeType === 'single_best_option') && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
    const isRel = relationTypes.includes(activeType) || (activeType === 'single_best_option' && e.secondaryFeatures && e.secondaryFeatures.includes('solution_required') && !isFocusArea);

    if (isFocusArea) {
      // Don't force-pick: the student chooses a sub-area, then deliberately picks
      // 2 reasons + 2 examples within it. But if they switch areas, prune any
      // selections that no longer belong to the newly chosen area.
      const areaText = (e.chosenStance || '').replace(/^focus:\s*/i, '').toLowerCase();
      if (areaText) {
        const matchArea = (val) => {
          const v = (val || '').toLowerCase();
          return v && (v.includes(areaText) || areaText.includes(v));
        };
        const inArea = (idea) => {
          if (!idea) return false;
          if (idea.area) return matchArea(idea.area);
          if (idea.supports && idea.supports.length) {
            return idea.supports.some(matchArea);
          }
          return true;
        };
        // Mirror the picker's graceful fallback: if fewer than 2 ideas of a
        // category are tagged to this area, the picker shows ALL of them, so we
        // must NOT prune that category (otherwise valid picks would vanish).
        const reasonIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'cause' || i.category === 'problem' || i.category === 'challenge' || i.category === 'advantage');
        const solutionIdeas = e.suggestedIdeas.filter(i => i.category === 'solution' || i.category === 'example');
        const reasonsInArea = reasonIdeas.filter(inArea);
        const solutionsInArea = solutionIdeas.filter(inArea);
        const reasonsFellBack = reasonsInArea.length < 2 && reasonIdeas.length > reasonsInArea.length;
        const solutionsFellBack = solutionsInArea.length < 2 && solutionIdeas.length > solutionsInArea.length;

        if (!reasonsFellBack) {
          const prunedReasons = e.selectedReasonIds.filter(txt => inArea(e.suggestedIdeas.find(i => i.text === txt)));
          if (prunedReasons.length !== e.selectedReasonIds.length) { e.selectedReasonIds = prunedReasons; didAutopopulate = true; }
        }
        if (!solutionsFellBack) {
          const prunedSolutions = e.selectedSolutionIds.filter(txt => inArea(e.suggestedIdeas.find(i => i.text === txt)));
          if (prunedSolutions.length !== e.selectedSolutionIds.length) { e.selectedSolutionIds = prunedSolutions; didAutopopulate = true; }
        }
      }
      if (e.selectedExampleIds && e.selectedExampleIds.length > 0) {
        e.selectedExampleIds = [];
        didAutopopulate = true;
      }
    } else if (isRel) {
      if (e.selectedReasonIds.length === 0) {
        const leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left')));
        e.selectedReasonIds = leftIdeas.slice(0, 2).map(i => i.text);
        didAutopopulate = true;
      }
    } else if (activeType === 'opinion_alternatives') {
      const stanceSide = getAgreementSide(e.chosenStance);
      if (stanceSide) {
        const allowedCategory = stanceSide === 'agree' ? 'advantage' : 'disadvantage';
        const allowedReasonTexts = new Set(
          e.suggestedIdeas
            .filter(i => i.category === allowedCategory)
            .map(i => i.text)
        );
        const originalLength = e.selectedReasonIds.length;
        e.selectedReasonIds = e.selectedReasonIds
          .filter(txt => allowedReasonTexts.has(txt))
          .slice(0, 2);
        if (e.selectedReasonIds.length !== originalLength) {
          didAutopopulate = true;
        }
      }
      if (e.selectedExampleIds && e.selectedExampleIds.length > 0) {
        e.selectedExampleIds = [];
        didAutopopulate = true;
      }
      if (e.selectedSolutionIds.length > 2) {
        e.selectedSolutionIds = e.selectedSolutionIds.slice(0, 2);
        didAutopopulate = true;
      }
    } else if (['opinion', 'agree_disagree', 'two_option_preference'].includes(activeType)) {
      if (e.chosenStance) {
        const { alignedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
        const mainSupport = alignedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'cause' || i.category === 'problem');
        
        if (e.selectedReasonIds.length === 0) {
          e.selectedReasonIds = mainSupport.slice(0, 2).map(i => i.text);
          didAutopopulate = true;
        }
        if (e.selectedExampleIds && e.selectedExampleIds.length > 0) {
          e.selectedExampleIds = [];
          didAutopopulate = true;
        }
      }
    } else {
      const leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || (i.supports && i.supports.includes('left')));
      const rightIdeas = e.suggestedIdeas.filter(i => i.category === 'example' || i.category === 'disadvantage' || i.category === 'solution' || i.category === 'effect' || (i.supports && i.supports.includes('right')));
      
      if (e.selectedReasonIds.length === 0) {
        e.selectedReasonIds = leftIdeas.slice(0, 2).map(i => i.text);
        didAutopopulate = true;
      }
      
      const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution');
      if (isSolution) {
        if (e.selectedSolutionIds.length === 0) {
          e.selectedSolutionIds = rightIdeas.slice(0, 2).map(i => i.text);
          didAutopopulate = true;
        }
      } else {
        if (e.selectedExampleIds.length === 0) {
          e.selectedExampleIds = rightIdeas.slice(0, 2).map(i => i.text);
          didAutopopulate = true;
        }
      }
    }
  }
  
  if (didAutopopulate) {
    setTimeout(() => saveAll(), 0);
  }
  
  let warnings = [];
  let errors = [];
  
  if (typeCfg.stanceRequired) {
    if (!e.chosenStance) {
      errors.push("Please select a stance first.");
    } else {
      const { blockedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
      const blockedTexts = blockedIdeas.map(i => i.text);
      e.selectedReasonIds.forEach(txt => {
        if (blockedTexts.includes(txt)) {
          warnings.push(`"${txt}" supports the opposite side, so it can only be used as optional contrast.`);
        }
      });
    }
  }
  
  const pickedReasonsCount = e.selectedReasonIds.length;
  const pickedExamplesCount = e.selectedExampleIds.length;
  const pickedSolutionsCount = e.selectedSolutionIds.length;
  
  const isFocusAreaWarn = (activeType === 'single_best_option') && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
  const isRel = ['problem_solution', 'cause_solution', 'cause_effect', 'problem_effect', 'causes_solutions', 'causes_effects'].includes(activeType) || (activeType === 'single_best_option' && e.secondaryFeatures && e.secondaryFeatures.includes('solution_required') && !isFocusAreaWarn);
  
  if (isFocusAreaWarn) {
    if (!e.chosenStance) {
      warnings.push("Please choose a focus area first.");
    } else if (pickedReasonsCount !== 2 || pickedSolutionsCount !== 2) {
      warnings.push("Please select exactly 2 reasons and 2 examples or research angles.");
    }
  } else if (isRel) {
    if (pickedReasonsCount !== 2) {
      warnings.push(`Please select exactly 2 causes/problems/challenges.`);
    }
  } else if (['opinion', 'agree_disagree', 'two_option_preference'].includes(activeType)) {
    if (pickedReasonsCount !== 2) {
      warnings.push("Please select exactly 2 supporting reasons.");
    }
  } else if (activeType === 'problem_solution') {
    if (pickedReasonsCount !== 2 || pickedSolutionsCount !== 2) {
      warnings.push("Please select 2 problems and 2 solutions.");
    }
  } else {
    if (pickedReasonsCount !== 2 || pickedExamplesCount !== 2) {
      warnings.push("Please select 2 left-side and 2 right-side ideas.");
    }
  }
  
  e.ideaValidationErrors = errors;
  e.ideaValidationWarnings = warnings;
}

function syncSelectedIdeasToSeed(e) {
  const prefs = getEssayGenerationPreferences(e);
  if (prefs.ideaSource !== 'ai') {
    setGenerationSeedIdeas(e, e.userManualIdeasRaw || prefs.manualIdeas.join('\n'));
    return;
  }
  const qType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[qType] || QUESTION_TYPES.advantages_disadvantages;
  let lines = [
    `QUESTION TYPE: ${qType}`,
    `STANCE: ${e.chosenStance || 'None'}`
  ];
  if (e.selectedReasonIds && e.selectedReasonIds.length > 0) {
    lines.push(`MAIN REASONS: ${e.selectedReasonIds.join('; ')}`);
  }
  if (e.selectedExampleIds && e.selectedExampleIds.length > 0) {
    lines.push(`EXAMPLES: ${e.selectedExampleIds.join('; ')}`);
  }
  if (e.selectedSolutionIds && e.selectedSolutionIds.length > 0) {
    lines.push(`SOLUTIONS: ${e.selectedSolutionIds.join('; ')}`);
  }
  if (e.optionalContrastIds && e.optionalContrastIds.length > 0) {
    lines.push(`OPTIONAL CONTRAST: ${e.optionalContrastIds.join('; ')}`);
  }
  const joined = lines.join('\n');
  setGenerationSeedIdeas(e, joined);
}

function setGenerationSeedIdeas(e, value) {
  e.seedIdeas = value;
  if (getCurrent()?.id !== e.id) return;
  const input = document.getElementById('f_seedIdeas');
  if (input) input.value = value;
  if (libraryRenderedId === e.id) libraryRenderedValues.seedIdeas = value;
}

function getEssayOutputMode(e) {
  return EssayGenerationPolicy.outputMode({ target_band_level: getTemplateKeyForEssay(e), band6Mode: e.band6Mode });
}

function buildStructuredEssayPlan(e) {
  const qType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[qType] || QUESTION_TYPES.advantages_disadvantages;
  const bag = getTemplatesBag();
  const selectedTemplateChoice = e.templateChoice || 'default';
  const templateChoice = selectedTemplateChoice === 'default' ? (bag.default || 'band9') : selectedTemplateChoice;
  const prefs = getEssayGenerationPreferences(e);
  const manualIdeas = prefs.manualIdeas || [];
  const studentIdeas = prefs.ideaSource === 'mixed' ? manualIdeas : [];

  // Compile paired ideas if they are paired in the question type
  const paired_ideas = [];
  if (typeCfg.ideasPaired) {
    const leftIdeas = e.suggestedIdeas ? e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left'))) : [];
    
    (e.selectedReasonIds || []).forEach(leftText => {
      const leftIdea = leftIdeas.find(i => i.text === leftText) || { text: leftText };
      const leftIdx = leftIdeas.findIndex(i => i.text === leftText);
      const pairedText = getPairedTextForIdea(e, leftIdea, leftIdx > -1 ? leftIdx : 0);
      
      if (qType === 'problem_solution') {
        paired_ideas.push({ problem: leftText, solution: pairedText });
      } else if (qType === 'cause_solution') {
        paired_ideas.push({ cause: leftText, solution: pairedText });
      } else if (qType === 'cause_effect') {
        paired_ideas.push({ cause: leftText, effect: pairedText });
      } else if (qType === 'problem_effect') {
        paired_ideas.push({ problem: leftText, effect: pairedText });
      } else if (qType === 'single_best_option') {
        paired_ideas.push({ cause: leftText, solution: pairedText });
      }
    });
  }

  const isFocusAreaPlan = (qType === 'single_best_option') && (e.secondaryFeatures || []).includes('focus_area');
  const focusAreaName = (e.chosenStance || '').replace(/^focus:\s*/i, '').trim();
  const planParagraphRoles = isFocusAreaPlan
    ? {
        intro: `Introduce the broad topic briefly, then state that the essay will focus on "${focusAreaName || 'the chosen area'}" and why it matters`,
        bp1: `Explain why "${focusAreaName || 'the chosen area'}" is important and how the broader topic affects it`,
        bp2: `Give concrete examples and practical solutions specifically for "${focusAreaName || 'the chosen area'}"`,
        conclusion: `Restate that "${focusAreaName || 'the chosen area'}" is a priority area, summarise the reasons and solutions, and finish with a strong forward-looking sentence`
      }
    : {
        intro: "Introduce the topic and state a clear opinion or paraphrase the essay question",
        bp1: typeCfg.bp1Role || "Discuss body paragraph 1 arguments",
        bp2: typeCfg.bp2Role || "Discuss body paragraph 2 arguments",
        conclusion: typeCfg.conclusionRole || "Summarise the main arguments and provide a final recommendation"
      };

  return {
    id: e.id || '',
    topic: e.title || '',
    band6Mode: getEssayOutputMode(e) === 'idea_guide' ? 'just_phrases' : 'full_essay',
    output_mode: getEssayOutputMode(e),
    question: e.question || '',
    question_type: qType,
    stance: typeCfg.stanceRequired ? (e.chosenStance || '') : '',
    selected_ideas: {
      reasons: e.selectedReasonIds || [],
      examples: e.selectedExampleIds || [],
      advantages: qType === 'advantages_disadvantages' || qType === 'advantages_disadvantages_opinion' || qType === 'advantages_disadvantages_scope' ? (e.selectedReasonIds || []) : [],
      disadvantages: qType === 'advantages_disadvantages' || qType === 'advantages_disadvantages_opinion' || qType === 'advantages_disadvantages_scope' ? (e.selectedExampleIds || []) : [],
      problems: qType === 'problem_solution' || qType === 'problem_effect' ? (e.selectedReasonIds || []) : [],
      solutions: ['problem_solution', 'cause_solution', 'single_best_option', 'opinion_alternatives'].includes(qType) ? (e.selectedSolutionIds || []) : [],
      causes: qType === 'cause_solution' || qType === 'cause_effect' ? (e.selectedReasonIds || []) : [],
      effects: qType === 'cause_effect' || qType === 'problem_effect' ? (e.selectedExampleIds || []) : [],
      contrast: e.optionalContrastIds || []
    },
    manual_ideas: prefs.ideaSource === 'manual' ? manualIdeas : [],
    student_ideas: studentIdeas,
    idea_source: prefs.ideaSource,
    paired_ideas: paired_ideas,
    secondary_features: e.secondaryFeatures || [],
    detected_options: e.detectedOptions || [],
    topic_keywords: deriveTopicKeywords(e.question || '', e.title || ''),
    user_preferences: {
      target_exam: prefs.targetExam,
      template_choice: templateChoice,
      writing_style: prefs.writingStyle,
      vocabulary_level: prefs.vocabularyLevel,
      idea_source: prefs.ideaSource,
      example_preference: prefs.examplePreference
    },
    paragraph_roles: planParagraphRoles,
    target_band_level: templateChoice,
    generation_mode: e.generationMode || 'template',
    vocabulary_level: e.vocab || 3
  };
}

function generatePreviewSignature(e) {
  if (!e) return '';
  const activeType = getActiveQuestionType(e);
  const prefs = getEssayGenerationPreferences(e);
  const templateKey = getTemplateKeyForEssay(e);
  const bag = getTemplatesBag();
  const customStr = (templateKey === 'custom' && bag && bag.custom) ? JSON.stringify(bag.custom) : '';
  const parts = [
    e.id || '',
    e.title || '',
    (e.question || '').trim(),
    activeType,
    e.chosenStance || '',
    (e.selectedReasonIds || []).join(','),
    (e.selectedExampleIds || []).join(','),
    (e.selectedSolutionIds || []).join(','),
    (e.optionalContrastIds || []).join(','),
    e.templateChoice || '',
    e.vocab || '',
    e.generationMode || '',
    getEssayOutputMode(e),
    prefs.targetExam || '',
    prefs.ideaSource || '',
    prefs.examplePreference || '',
    (prefs.manualIdeas || []).join(','),
    JSON.stringify(e.secondaryFeatures || []),
    JSON.stringify(e.detectedOptions || []),
    templateKey,
    customStr
  ];
  return JSON.stringify(parts);
}

function hasApprovedEssayPlan(e) {
  const prefs = e && e.generationPreferences;
  return !!(prefs && prefs.setupComplete && prefs.planApproved &&
    prefs.approvedSignature === generatePreviewSignature(e));
}

function validateEssayConsistency(e) {
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const results = {
    valid: true,
    errors: [],
    warnings: []
  };
  const currentSig = generatePreviewSignature(e);
  if (!e.previewSignature || e.previewSignature !== currentSig) {
    results.valid = false;
    results.errors.push("Essay plan or preferences have changed. Review them before generating again.");
    return results;
  }
  const essayText = `${e.intro || ''} ${e.bp1 || ''} ${e.bp2 || ''} ${e.concl || ''}`.trim();
  if (!essayText) {
    results.valid = false;
    results.errors.push("Essay has not been generated yet. Review the plan to generate it.");
    return results;
  }
  if (getEssayOutputMode(e) === 'idea_guide') {
    return results;
  }
  const introLower = (e.intro || '').toLowerCase();
  const bp1Lower = (e.bp1 || '').toLowerCase();
  const bp2Lower = (e.bp2 || '').toLowerCase();
  const conclLower = (e.concl || '').toLowerCase();
  const textLower = essayText.toLowerCase();
  
  // 1. Question Type correctness check
  if (e.manualQuestionTypeOverride && e.manualQuestionTypeOverride !== activeType) {
    results.warnings.push("Active question type differs from manual override.");
  }
  
  // 2. Selected stance check
  if (typeCfg.stanceRequired && !e.chosenStance) {
    results.errors.push("Stance is required but none was selected.");
  }
  
  // 3. Stance matching check (intro and concl have stance keywords)
  if (typeCfg.stanceRequired && e.chosenStance) {
    const stanceLower = e.chosenStance.toLowerCase();
    const stanceWords = stanceLower.split(/\s+/).filter(w => w.length > 3 && !['better', 'mostly', 'largely', 'strongly', 'should', 'pressing', 'problem', 'most', 'issue'].includes(w));
    const introHasStance = stanceWords.length === 0 || stanceWords.some(w => introLower.includes(w));
    const conclHasStance = stanceWords.length === 0 || stanceWords.some(w => conclLower.includes(w));
    if (!introHasStance) {
      results.warnings.push("Introduction might not clearly state the chosen stance.");
    }
    if (!conclHasStance) {
      results.warnings.push("Conclusion might not clearly reaffirm the chosen stance.");
    }
  }

  // 4. Relation pairs completeness check
  const relationTypes = ['problem_solution', 'cause_solution', 'cause_effect', 'problem_effect', 'causes_solutions', 'causes_effects'];
  const isSingleBestSolution = (activeType === 'single_best_option' && e.secondaryFeatures && e.secondaryFeatures.includes('solution_required'));
  const isRel = relationTypes.includes(activeType) || isSingleBestSolution;
  if (isRel) {
    const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution' || isSingleBestSolution);
    const leftCount = (e.selectedReasonIds || []).length;
    const rightCount = isSolution ? (e.selectedSolutionIds || []).length : (e.selectedExampleIds || []).length;
    if (leftCount !== rightCount) {
      results.errors.push(`Relation pairs are incomplete: selected ${leftCount} causes/problems but only ${rightCount} solutions/effects.`);
    }
  }
  
  // 5. Single-best-option check
  if (activeType === 'single_best_option') {
    if (!e.chosenStance) {
      results.errors.push("Single-best-option questions must have exactly one main option/problem selected.");
    }
  }

  // 6. Problem-solution essays solutions check
  if (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution') {
    const solutionKeywords = ['solution', 'solve', 'address', 'measure', 'tackle', 'remedy', 'mitigate', 'implement'];
    const bp2HasSolution = solutionKeywords.some(w => bp2Lower.includes(w)) || (e.selectedSolutionIds && e.selectedSolutionIds.length > 0 && e.selectedSolutionIds.some(s => bp2Lower.includes(s.toLowerCase().split(/\s+/)[0])));
    if (!bp2HasSolution) {
      results.warnings.push("Problem-solution essay's Body Paragraph 2 does not seem to include solutions.");
    }
  }

  // 7. Cause-effect essays effects check
  if (activeType === 'cause_effect' || activeType === 'causes_effects' || activeType === 'problem_effect') {
    const effectKeywords = ['effect', 'consequence', 'result', 'impact', 'lead to', 'outcome'];
    const bp2HasEffect = effectKeywords.some(w => bp2Lower.includes(w)) || (e.selectedExampleIds && e.selectedExampleIds.length > 0 && e.selectedExampleIds.some(x => bp2Lower.includes(x.toLowerCase().split(/\s+/)[0])));
    if (!bp2HasEffect) {
      results.warnings.push("Cause-effect essay's Body Paragraph 2 does not seem to include effects or consequences.");
    }
  }

  // 8. Two-option preference balance check
  if (activeType === 'two_option_preference') {
    if (bp2Lower.includes('however') && (bp2Lower.includes('on the other hand') || bp2Lower.includes('balanced')) && bp2Lower.includes('equally')) {
      results.warnings.push("Two-option preference essays must not be fully balanced; they must strongly support the chosen option.");
    }
  }

  // 9 & 10. Strong opinion and BP2 transition checks
  if (typeCfg.stanceRequired && e.chosenStance && activeType !== 'discuss_both_views') {
    const stanceLower = e.chosenStance.toLowerCase();
    const isStrong = stanceLower.includes('strongly') || stanceLower.includes('largely') || stanceLower.includes('is better') || stanceLower.includes('most pressing');
    if (isStrong) {
      const contrastTransitions = ['on the other hand', 'however, another view', 'nevertheless', 'yet'];
      const usesContrast = contrastTransitions.some(t => bp2Lower.includes(t));
      if (usesContrast) {
        results.warnings.push("Strong opinion essay uses contrasting BP2 transition, which might make it sound too balanced.");
      }
    }
  }

  const allSelected = (e.selectedReasonIds || [])
    .concat(e.selectedExampleIds || [])
    .concat(e.selectedSolutionIds || [])
    .concat(e.optionalContrastIds || []);
  allSelected.forEach(idea => {
    const words = idea.toLowerCase().split(/\s+/).filter(w => w.length > 3 && !['good', 'help', 'make', 'people', 'many', 'some', 'more', 'less'].includes(w));
    if (words.length > 0) {
      const matchCount = words.filter(w => textLower.includes(w)).length;
      const pct = matchCount / words.length;
      if (pct < 0.35) {
        results.warnings.push(`Selected idea "${idea}" might not be clearly developed in the essay.`);
      }
    }
  });
  
  const isPersonalRequired = e.secondaryFeatures && e.secondaryFeatures.includes('personal_experience_required');
  if (isPersonalRequired) {
    const personalKeywords = ['i ', 'my ', 'me ', 'myself', 'personal'];
    const hasPersonal = personalKeywords.some(w => textLower.includes(w));
    if (!hasPersonal) {
      results.warnings.push("Question requires personal experience/example, but none was detected.");
    }
  }
  if (results.errors.length > 0) {
    results.valid = false;
  }
  return results;
}

function parseManualIdeas(text) {
  if (!text || typeof text !== "string") return [];
  const lines = text.split(/\n/);
  const ideas = [];
  lines.forEach(line => {
    let clean = line.trim();
    if (!clean) return;
    
    if (clean.toUpperCase().startsWith("QUESTION TYPE:") || clean.toUpperCase().startsWith("STANCE:")) {
      return;
    }
    
    const prefixes = ["MAIN REASONS:", "EXAMPLES:", "SOLUTIONS:", "OPTIONAL CONTRAST:"];
    for (const prefix of prefixes) {
      if (clean.toUpperCase().startsWith(prefix)) {
        clean = clean.slice(prefix.length).trim();
        break;
      }
    }
    
    const parts = clean.split(/;/);
    parts.forEach(part => {
      const item = part.trim().replace(/^[-*•\d.)\s]+/, "").trim();
      if (item.length >= 6) {
        ideas.push(item);
      }
    });
  });
  return ideas;
}

// ============================================================
//  PREFERENCE-FIRST ESSAY GENERATION
// ============================================================
const ESSAY_GENERATION_PREFERENCES_VERSION = 1;
let essayGenerationSetupId = null;
let essayGenerationSetupStance = '';

function normalizeGenerationIdeaSource(source) {
  return ['ai', 'manual', 'mixed'].includes(source) ? source : 'ai';
}

function getStudentManualIdeas(e) {
  if (!e) return [];
  const prefs = e.generationPreferences || {};
  if (Array.isArray(prefs.manualIdeas)) {
    return prefs.manualIdeas.map(x => String(x || '').trim()).filter(x => x.length >= 6);
  }
  if (Array.isArray(e.userManualIdeas)) {
    return e.userManualIdeas.map(x => String(x || '').trim()).filter(x => x.length >= 6);
  }
  return parseManualIdeas(e.seedIdeas || '');
}

function getEssayGenerationPreferences(e) {
  const explicit = (e && e.generationPreferences && typeof e.generationPreferences === 'object')
    ? e.generationPreferences
    : {};
  const rawSeed = (e && e.seedIdeas) || '';
  const manualIdeas = getStudentManualIdeas(e);
  const selectedCount = (e && ((e.selectedReasonIds || []).length + (e.selectedExampleIds || []).length + (e.selectedSolutionIds || []).length)) || 0;
  const hasStructuredIdeaState = /(?:QUESTION TYPE|MAIN REASONS|EXAMPLES|SOLUTIONS|OPTIONAL CONTRAST):/i.test(rawSeed);
  const inferredSource = hasStructuredIdeaState || selectedCount > 0
    ? 'ai'
    : (manualIdeas.length > 0 ? 'manual' : 'ai');
  const hasExplicitManualIdeas = Object.prototype.hasOwnProperty.call(explicit, 'manualIdeas');
  const resolvedManualIdeas = hasExplicitManualIdeas || explicit.ideaSource || explicit.setupComplete
    ? (hasExplicitManualIdeas ? manualIdeas : [])
    : manualIdeas;
  const templateChoice = explicit.templateChoice || (e && e.templateChoice) || 'default';
  const vocabularyLevel = Math.max(1, Math.min(5, parseInt(explicit.vocabularyLevel || (e && e.vocab) || 3, 10) || 3));
  return {
    version: explicit.version || ESSAY_GENERATION_PREFERENCES_VERSION,
    targetExam: explicit.targetExam || 'pte',
    templateChoice,
    vocabularyLevel,
    writingStyle: explicit.writingStyle || (e && e.generationMode) || 'template',
    ideaSource: normalizeGenerationIdeaSource(explicit.ideaSource || inferredSource),
    examplePreference: explicit.examplePreference || 'topic_everyday',
    stance: explicit.stance || (e && e.chosenStance) || '',
    manualIdeas: resolvedManualIdeas,
    setupComplete: !!explicit.setupComplete,
    planApproved: !!explicit.planApproved
  };
}

function getGenerationStanceOptions(e) {
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  if (!typeCfg.stanceRequired) return [];

  let options = [];
  if (activeType === 'two_option_preference' && e.detectedOptions && e.detectedOptions.length === 2) {
    options = [`${e.detectedOptions[0]} is better`, `${e.detectedOptions[1]} is better`];
  } else if (activeType === 'discuss_both_views' && e.detectedOptions && e.detectedOptions.length === 2) {
    options = [
      `strongly support ${e.detectedOptions[0]}`,
      `strongly support ${e.detectedOptions[1]}`,
      'balanced perspective/neutral'
    ];
  } else if (activeType === 'single_best_option') {
    const detected = (e.detectedOptions && e.detectedOptions.length > 0) ? e.detectedOptions : (typeCfg.stanceOptions || []);
    const isFocusArea = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
    options = detected.map(opt => isFocusArea
      ? (/^focus/i.test(opt) ? opt : `Focus: ${opt}`)
      : (opt.toLowerCase().includes('pressing problem') || opt.toLowerCase().includes('is best') ? opt : `${opt} is the most pressing problem`));
  } else {
    options = typeCfg.stanceOptions || [];
  }
  return Array.from(new Set(options.filter(Boolean)));
}

function deriveTopicKeywords(question, title) {
  const stopwords = new Set([
    'about', 'after', 'again', 'also', 'among', 'because', 'before', 'being', 'between', 'could',
    'does', 'from', 'give', 'have', 'how', 'into', 'many', 'more', 'most', 'people', 'should',
    'some', 'such', 'than', 'that', 'their', 'them', 'there', 'these', 'they', 'this', 'those',
    'what', 'when', 'which', 'while', 'with', 'would', 'your', 'opinion', 'think', 'agree',
    'disagree', 'extent', 'following', 'question', 'view', 'views', 'ways', 'write', 'using'
  ]);
  return Array.from(new Set(`${title || ''} ${question || ''}`
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .map(w => w.trim())
    .filter(w => w.length >= 4 && !stopwords.has(w))))
    .slice(0, 12);
}

function updateGenerationIdeaSourceUI() {
  const source = document.querySelector('input[name="genIdeaSource"]:checked')?.value || 'ai';
  const field = document.getElementById('genSetupManualIdeasField');
  if (field) field.classList.toggle('show', source === 'manual' || source === 'mixed');
}

function setGenerationSetupStanceFromButton(button) {
  if (!button) return;
  essayGenerationSetupStance = button.dataset.stance || '';
  document.querySelectorAll('#genSetupStanceChoices .generation-stance-pill').forEach(pill => {
    pill.classList.toggle('active', pill === button);
  });
  const custom = document.getElementById('genSetupCustomStance');
  if (custom) custom.value = '';
}

function setGenerationSetupCustomStance(value) {
  essayGenerationSetupStance = (value || '').trim();
  if (essayGenerationSetupStance) {
    document.querySelectorAll('#genSetupStanceChoices .generation-stance-pill').forEach(pill => pill.classList.remove('active'));
  }
}

function renderGenerationSetupStance(e) {
  const section = document.getElementById('genSetupStanceSection');
  const choices = document.getElementById('genSetupStanceChoices');
  const custom = document.getElementById('genSetupCustomStance');
  if (!section || !choices || !custom) return;

  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const options = getGenerationStanceOptions(e);
  if (!typeCfg.stanceRequired) {
    section.style.display = 'none';
    choices.innerHTML = '';
    custom.value = '';
    return;
  }

  section.style.display = '';
  choices.innerHTML = options.length
    ? `<div class="generation-stance-list">${options.map(option => `
        <button type="button" class="generation-stance-pill ${essayGenerationSetupStance === option ? 'active' : ''}" data-stance="${escapeHtml(option)}" onclick="setGenerationSetupStanceFromButton(this)">${escapeHtml(option)}</button>
      `).join('')}</div>`
    : '<div class="generation-setup-help" style="margin:0 0 8px;">Write the position you want the essay to take.</div>';
  custom.value = options.includes(essayGenerationSetupStance) ? '' : essayGenerationSetupStance;
}

function openEssayGenerationSetup(e = getCurrent()) {
  if (!e) { toast('No essay selected', true); return; }
  if (!e.title || !e.question) { toast('Add the essay title and question first.', true); return; }

  essayGenerationSetupId = e.id;
  const prefs = getEssayGenerationPreferences(e);
  essayGenerationSetupStance = prefs.stance || e.chosenStance || '';
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;

  const questionEl = document.getElementById('generationSetupQuestion');
  if (questionEl) {
    questionEl.innerHTML = `<div style="font-size:12px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; color:#8a713d; margin-bottom:5px;">${escapeHtml(typeCfg.displayName)} question</div><div>${escapeHtml(e.question)}</div>`;
  }
  const exam = document.getElementById('genSetupExam');
  const band = document.getElementById('genSetupBand');
  const vocab = document.getElementById('genSetupVocab');
  const style = document.getElementById('genSetupStyle');
  const example = document.getElementById('genSetupExamplePreference');
  if (exam) exam.value = prefs.targetExam;
  if (band) band.value = ['default', 'band6', 'band9', 'custom'].includes(prefs.templateChoice) ? prefs.templateChoice : 'default';
  if (vocab) vocab.value = String(prefs.vocabularyLevel);
  if (style) style.value = prefs.writingStyle === 'natural' ? 'natural' : 'template';
  if (example) example.value = prefs.examplePreference;
  const output = document.getElementById('genSetupOutputMode');
  if (output) output.value = getEssayOutputMode(e);
  updateGenerationOutputModeUI();
  const manual = document.getElementById('genSetupManualIdeas');
  if (manual) manual.value = prefs.manualIdeas.join('\n');
  document.querySelectorAll('input[name="genIdeaSource"]').forEach(input => {
    input.checked = input.value === prefs.ideaSource;
  });
  updateGenerationIdeaSourceUI();
  renderGenerationSetupStance(e);
  document.getElementById('essayGenerationSetupModal')?.classList.add('show');
}

function closeEssayGenerationSetup() {
  document.getElementById('essayGenerationSetupModal')?.classList.remove('show');
  essayGenerationSetupId = null;
  essayGenerationSetupStance = '';
}

function updateGenerationOutputModeUI() {
  const choice = document.getElementById('genSetupBand')?.value || 'default';
  const key = choice === 'default' ? (getTemplatesBag().default || 'band9') : choice;
  const field = document.getElementById('genSetupOutputField');
  const input = document.getElementById('genSetupOutputMode');
  if (field) field.style.display = key === 'band6' ? '' : 'none';
  if (input && key !== 'band6') input.value = 'full_essay';
}

async function continueEssayGenerationSetup() {
  const e = essays.find(item => item.id === essayGenerationSetupId) || getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  const source = normalizeGenerationIdeaSource(document.querySelector('input[name="genIdeaSource"]:checked')?.value || 'ai');
  const manualRaw = document.getElementById('genSetupManualIdeas')?.value || '';
  const manualIdeas = parseManualIdeas(manualRaw);
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const selectedStance = (essayGenerationSetupStance || document.getElementById('genSetupCustomStance')?.value || '').trim();

  if ((source === 'manual' || source === 'mixed') && manualIdeas.length === 0) {
    toast('Add at least one clear idea before using your own ideas.', true);
    return;
  }
  if (typeCfg.stanceRequired && !selectedStance) {
    toast('Choose the position you want the essay to take before continuing.', true);
    return;
  }

  const previousPrefs = getEssayGenerationPreferences(e);
  const previousManual = JSON.stringify(previousPrefs.manualIdeas || []);
  const templateChoice = ['default', 'band6', 'band9', 'custom'].includes(document.getElementById('genSetupBand')?.value)
    ? document.getElementById('genSetupBand').value
    : 'default';
  const vocabularyLevel = Math.max(1, Math.min(5, parseInt(document.getElementById('genSetupVocab')?.value || '3', 10) || 3));
  const writingStyle = document.getElementById('genSetupStyle')?.value === 'natural' ? 'natural' : 'template';
  const targetExam = document.getElementById('genSetupExam')?.value || 'pte';
  const examplePreference = document.getElementById('genSetupExamplePreference')?.value || 'topic_everyday';

  e.templateChoice = templateChoice;
  const resolvedBand = templateChoice === 'default' ? (getTemplatesBag().default || 'band9') : templateChoice;
  e.band6Mode = resolvedBand === 'band6' && document.getElementById('genSetupOutputMode')?.value === 'idea_guide'
    ? 'just_phrases' : 'full_essay';
  e.vocab = vocabularyLevel;
  e.generationMode = writingStyle;
  e.chosenStance = typeCfg.stanceRequired ? selectedStance : '';
  e.userManualIdeas = source === 'ai' ? [] : manualIdeas.slice();
  e.userManualIdeasRaw = source === 'ai' ? '' : manualRaw;
  if (source === 'ai') {
    if (!/QUESTION TYPE:|MAIN REASONS:|EXAMPLES:|SOLUTIONS:/i.test(e.seedIdeas || '')) e.seedIdeas = '';
  } else {
    e.seedIdeas = manualRaw;
  }
  setGenerationSeedIdeas(e, e.seedIdeas);
  e.generationPreferences = {
    version: ESSAY_GENERATION_PREFERENCES_VERSION,
    targetExam,
    templateChoice,
    vocabularyLevel,
    writingStyle,
    ideaSource: source,
    examplePreference,
    stance: e.chosenStance || '',
    manualIdeas: e.userManualIdeas,
    setupComplete: true,
    planApproved: false
  };
  e.previewSignature = '';
  saveAll();
  closeEssayGenerationSetup();
  updateEssayTplPills();
  setVocab(vocabularyLevel, true);
  updateGenerationModeUI();

  const needsFreshIdeas = source !== 'manual' && (!e.suggestedIdeas || e.suggestedIdeas.length === 0 || e.suggestedIdeasQuestion !== e.question || (source === 'mixed' && previousManual !== JSON.stringify(manualIdeas)));
  if (needsFreshIdeas) {
    if (await aiSuggestIdeas()) toast('Ideas are ready. Choose the arguments before generating the essay.');
    return;
  }
  if (source !== 'manual') {
    renderIdeasPicker();
    document.getElementById('ideasPicker')?.classList.add('show');
    toast('Review the topic-specific ideas, then choose the arguments.');
    return;
  }
  openEssayPlanReview(e);
}

function openEssayPlanReview(e = getCurrent()) {
  if (!e) { toast('No essay selected', true); return; }
  const prefs = getEssayGenerationPreferences(e);
  if (!prefs.setupComplete) {
    openEssayGenerationSetup(e);
    return;
  }
  const stateValidation = validateEssayStateBeforeGeneration(e);
  if (!stateValidation.valid) {
    toast(stateValidation.errors.join(' '), true);
    return;
  }

  essayGenerationSetupId = e.id;
  const plan = buildStructuredEssayPlan(e);
  const typeCfg = QUESTION_TYPES[plan.question_type] || QUESTION_TYPES.advantages_disadvantages;
  const examLabels = { pte: 'PTE Essay', ielts: 'IELTS Writing Task 2', met_naati: 'MET / NAATI CCL adaptable' };
  const exampleLabels = {
    topic_everyday: 'Specific everyday topic examples',
    student_experience: 'Student or personal experience',
    local_australian: 'Australian or local context',
    general_realistic: 'General realistic examples'
  };
  const templateKey = getTemplateKeyForEssay(e);
  const meta = document.getElementById('generationPlanMeta');
  if (meta) meta.innerHTML = [
    ['Exam', examLabels[prefs.targetExam] || prefs.targetExam],
    ['Question type', typeCfg.displayName],
    ['Template', tplLabel(templateKey)],
    ['Output', getEssayOutputMode(e) === 'idea_guide' ? 'Idea explanations and example phrases' : 'Complete essay'],
    ['Vocabulary', (VOCAB_LEVELS[prefs.vocabularyLevel - 1] || VOCAB_LEVELS[2]).label],
    ['Style', prefs.writingStyle === 'natural' ? 'Natural mode' : 'Exam template mode'],
    ['Examples', exampleLabels[prefs.examplePreference] || prefs.examplePreference]
  ].map(([label, value]) => `<div class="generation-plan-meta-item"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`).join('');

  const questionEl = document.getElementById('generationPlanQuestion');
  if (questionEl) questionEl.innerHTML = `<div style="font-size:12px; font-weight:800; letter-spacing:.08em; text-transform:uppercase; color:#8a713d; margin-bottom:5px;">${escapeHtml(e.title || 'Essay topic')}</div><div>${escapeHtml(e.question)}</div>`;
  const card = (title, items) => `<div class="generation-plan-card"><h3>${escapeHtml(title)}</h3><ul>${(items.length ? items : ['No item selected']).map(item => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div>`;
  const reasons = plan.selected_ideas.reasons || [];
  const second = plan.selected_ideas.solutions?.length ? plan.selected_ideas.solutions : (plan.selected_ideas.examples || []);
  const manual = prefs.manualIdeas || [];
  const grid = document.getElementById('generationPlanGrid');
  if (grid) {
    const cards = [];
    if (prefs.ideaSource === 'manual') {
      cards.push(card('Student ideas', manual));
    } else {
      cards.push(card('Selected arguments', reasons));
      if (second.length) cards.push(card('Supporting examples or solutions', second));
      if (plan.selected_ideas.contrast?.length) cards.push(card('Contrast points', plan.selected_ideas.contrast));
      if (prefs.ideaSource === 'mixed') cards.push(card('Your ideas to keep central', manual));
    }
    if (plan.stance) cards.push(card('Position', [plan.stance]));
    grid.innerHTML = cards.join('');
  }
  const note = document.getElementById('generationPlanNote');
  const wordRange = prefs.targetExam === 'ielts' ? '250–330' : '240–285';
  if (note) note.innerHTML = `The writer will develop these arguments across two body paragraphs, use concrete examples tied to <strong>${escapeHtml((plan.topic || e.title || 'this topic'))}</strong>, aim for ${wordRange} words, and avoid unsupported statistics, studies or named authorities.`;
  if (note && plan.output_mode === 'idea_guide') note.textContent = 'The writer will explain these ideas and suggest topic-specific example phrases. This is a learning guide to help you write your own essay.';
  const generateButton = document.getElementById('genPlanGenerateBtn');
  if (generateButton) generateButton.textContent = plan.output_mode === 'idea_guide' ? 'Generate idea guide →' : 'Generate essay →';
  document.getElementById('essayPlanReviewModal')?.classList.add('show');
}

function backToEssayGenerationSetup() {
  const e = essays.find(item => item.id === essayGenerationSetupId) || getCurrent();
  document.getElementById('essayPlanReviewModal')?.classList.remove('show');
  if (e) openEssayGenerationSetup(e);
}

function confirmEssayPlanAndGenerate() {
  const e = essays.find(item => item.id === essayGenerationSetupId) || getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  const validation = validateEssayStateBeforeGeneration(e);
  if (!validation.valid) { toast(validation.errors.join(' '), true); return; }
  if (!e.generationPreferences) e.generationPreferences = getEssayGenerationPreferences(e);
  e.generationPreferences.setupComplete = true;
  e.generationPreferences.planApproved = true;
  e.generationPreferences.approvedAt = new Date().toISOString();
  e.generationPreferences.approvedSignature = generatePreviewSignature(e);
  saveAll();
  document.getElementById('essayPlanReviewModal')?.classList.remove('show');
  aiWriteFullEssay({ essay: e, confirmedSetup: true });
}

function detectUnsupportedClaims(text, question, sourceText, plan) {
  const essayLower = text.toLowerCase();
  const qLower = (question || '').toLowerCase();
  const sLower = (sourceText || '').toLowerCase();
  
  const allowedTokens = new Set();
  const allowedTexts = [];
  
  const addAllowedText = (txt) => {
    if (!txt) return;
    allowedTexts.push(String(txt).toLowerCase());
    const words = txt.toLowerCase().split(/[\s,.:;?!"'()]+/);
    words.forEach(w => {
      if (w.length > 2 || /^\d+$/.test(w)) allowedTokens.add(w);
    });
  };

  addAllowedText(question);
  addAllowedText(sourceText);
  if (plan) {
    if (plan.manual_ideas) {
      plan.manual_ideas.forEach(i => addAllowedText(i));
    }
    if (plan.student_ideas) {
      plan.student_ideas.forEach(i => addAllowedText(i));
    }
    if (plan.selected_ideas) {
      Object.values(plan.selected_ideas).forEach(arr => {
        if (Array.isArray(arr)) {
          arr.forEach(i => addAllowedText(i));
        }
      });
    }
  }

  const detected = [];

  // 1. Check for invented percentages (e.g. "85%")
  const pctRegex = /\b(\d+)\s*(?:%|percent\b|percentage\b)/gi;
  let match;
  while ((match = pctRegex.exec(essayLower)) !== null) {
    const num = match[1];
    if (!allowedTokens.has(num) && !allowedTexts.some(t => t.includes(match[0]))) {
      detected.push(`Invented percentage: "${match[0]}"`);
    }
  }

  // 2. Check for fake citation phrases
  const fakePhrases = [
    "studies show", "research shows", "research proves", "experts say", "survey found",
    "according to researchers", "a recent study", "harvard study", "university of",
    "university researchers", "experts suggest", "scientists prove", "scientists say",
    "researchers say", "according to a survey", "according to a study", "according to research",
    "according to experts", "according to scientists", "according to statistics", "statistical analysis",
    "survey of", "researchers at", "study by"
  ];
  for (const phrase of fakePhrases) {
    if (essayLower.includes(phrase) && !qLower.includes(phrase) && !sLower.includes(phrase)) {
      detected.push(`Unsupported citation claim: "${phrase}"`);
    }
  }

  // 3. Named organizations
  const orgs = [
    "oecd", "pew research", "who", "world health organization", "un", "united nations", "unesco",
    "world bank", "imf", "harvard", "stanford", "oxford", "cambridge", "mit", "apa", "american psychological association",
    "nasa", "fda", "yale", "princeton"
  ];
  for (const org of orgs) {
    const orgRegex = new RegExp(`\\b${org}\\b`, 'i');
    if (orgRegex.test(essayLower) && !orgRegex.test(qLower) && !orgRegex.test(sLower) && !allowedTokens.has(org)) {
      detected.push(`Unsupported organization citation: "${org.toUpperCase()}"`);
    }
  }

  // 4. University or research center regex patterns (e.g. "University of [name]")
  const patterns = [
    /\buniversity of [a-z]+/gi,
    /\b[a-z]+ university\b/gi,
    /\b[a-z]+ research (?:center|centre|institute)\b/gi,
    /\b[a-z]+ association\b/gi
  ];
  for (const regex of patterns) {
    let patMatch;
    while ((patMatch = regex.exec(essayLower)) !== null) {
      const matchedText = patMatch[0].toLowerCase();
      const words = matchedText.split(/\s+/).filter(w => !['university', 'of', 'research', 'center', 'centre', 'institute', 'association'].includes(w));
      const isAllowed = words.every(w => allowedTokens.has(w)) || qLower.includes(matchedText) || sLower.includes(matchedText);
      if (!isAllowed) {
        detected.push(`Unsupported institution citation: "${patMatch[0]}"`);
      }
    }
  }

  return detected;
}

function validateEssayStateBeforeGeneration(e) {
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const errors = [];
  const warnings = [];

  // Stance check
  if (typeCfg.stanceRequired && !e.chosenStance) {
    errors.push("A stance/opinion selection is required for this question type.");
  }

  // Ideas check follows the explicit setup choice. Do not infer a manual
  // generation path merely because the synced AI plan is stored in seedIdeas.
  const prefs = getEssayGenerationPreferences(e);
  const manualIdeas = prefs.manualIdeas || [];
  if (prefs.ideaSource === 'manual' || prefs.ideaSource === 'mixed') {
    if (manualIdeas.length === 0) {
      errors.push("Your manual idea is too short. Please write at least one clear idea, such as 'traffic congestion slows down public transport.'");
    }
  }

  if (prefs.ideaSource !== 'manual') {
    // Validate selected AI ideas
    const pickedReasonsCount = (e.selectedReasonIds || []).length;
    const pickedExamplesCount = (e.selectedExampleIds || []).length;
    const pickedSolutionsCount = (e.selectedSolutionIds || []).length;

    const isSolution = ['problem_solution', 'cause_solution', 'causes_solutions'].includes(activeType);
    const isEffect = ['cause_effect', 'problem_effect', 'causes_effects', 'problems_effects'].includes(activeType);
    const isStanceAgreement = ['opinion', 'agree_disagree', 'two_option_preference', 'opinion_alternatives'].includes(activeType);

    if (isSolution) {
      if (pickedReasonsCount !== 2 || pickedSolutionsCount !== 2) {
        errors.push("Please select exactly 2 problems/causes and 2 matching solutions.");
      }
    } else if (isEffect) {
      if (pickedReasonsCount !== 2 || pickedExamplesCount !== 2) {
        errors.push("Please select exactly 2 causes/problems and 2 matching effects.");
      }
    } else if (activeType === 'single_best_option') {
      const isFocusArea = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
      if (isFocusArea) {
        if (!e.chosenStance) {
          errors.push("Please choose a focus area first.");
        } else if (pickedReasonsCount !== 2 || pickedSolutionsCount !== 2) {
          errors.push("Please select exactly 2 reasons and 2 examples or research angles.");
        }
      } else if (pickedReasonsCount !== 2) {
        errors.push("Please select exactly 2 causes/challenges.");
      }
    } else if (activeType === 'opinion_alternatives') {
      if (pickedReasonsCount !== 2 || pickedSolutionsCount !== 2) {
        errors.push("Please select exactly 2 supporting reasons and 2 alternative actions.");
      }
    } else if (isStanceAgreement) {
      if (pickedReasonsCount !== 2) {
        errors.push("Please select exactly 2 supporting reasons.");
      }
    } else {
      // Balanced stance types and non-stance types (require 2 left-side and 2 right-side ideas)
      if (pickedReasonsCount !== 2 || pickedExamplesCount !== 2) {
        const leftLabel = typeCfg.leftLabel || 'left-side';
        const rightLabel = typeCfg.rightLabel || 'right-side';
        errors.push(`Please select exactly 2 ${leftLabel.toLowerCase()} and 2 ${rightLabel.toLowerCase()} ideas.`);
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings
  };
}

function generateEssayPrompt(plan, template) {
  const isBand6 = (plan.target_band_level === 'band6');
  const isNatural = (plan.generation_mode === 'natural');

  const vocabSpec = VOCAB_LEVELS[(plan.vocabulary_level || 3) - 1] || VOCAB_LEVELS[2];

  let ideasBlock = '';
  if (plan.manual_ideas && plan.manual_ideas.length > 0) {
    ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
You MUST write the essay using these manual ideas. Address them clearly.
- Manual ideas: ${plan.manual_ideas.map(x => `"${x}"`).join(' and ')}
`;
  } else {
    const reasons = plan.selected_ideas.reasons || [];
    const solutions = plan.selected_ideas.solutions || [];
    const examples = plan.selected_ideas.examples || [];
    const contrast = plan.selected_ideas.contrast || [];
    
    const isOpinionAlts = (plan.question_type === 'opinion_alternatives');
    const isFocusArea = (plan.question_type === 'single_best_option') && (plan.secondary_features || []).includes('focus_area');
    const isOpinionOrAgreeDisagree = ['opinion', 'agree_disagree'].includes(plan.question_type);
    const isOpinionOrPreference = ['opinion', 'agree_disagree', 'two_option_preference'].includes(plan.question_type);
    
    if (isFocusArea) {
      const focusArea = (plan.stance || '').replace(/^focus:\s*/i, '').trim() || 'the chosen area';
      ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
This question asks the writer to choose ONE specific area of the broader topic and justify that choice. The writer has chosen to focus on: "${focusArea}". The essay must commit to this ONE area only — do NOT drift into a general overview of the whole topic and do NOT discuss other areas except for a brief mention in the introduction.

- Introduction: Briefly introduce the broad topic in one sentence, then clearly state that this essay will focus on "${focusArea}" and give the reason this area matters most.

- Body Paragraph 1 (Why this area matters): Explain WHY "${focusArea}" is important and how the broader topic affects it. Build the paragraph around these chosen reasons:
  * Reason 1: "${reasons[0] || ''}" (develop it with a short, concrete, everyday explanation)
  * Reason 2: "${reasons[1] || ''}" (develop it with a short, concrete, everyday explanation)

- Body Paragraph 2 (Examples and solutions): Give concrete examples for "${focusArea}" and practical ways the issue can be approached or managed. Build the paragraph around these chosen items:
  * Example/Solution 1: "${solutions[0] || examples[0] || 'a relevant example or solution'}" (explain how it helps, with a short relatable example)
  * Example/Solution 2: "${solutions[1] || examples[1] || 'another relevant example or solution'}" (explain how it helps, with a short relatable example)

- Conclusion: Restate that "${focusArea}" is an important area to focus on, briefly summarise the reasons and solutions, and end with a strong forward-looking sentence about why protecting/addressing this area matters.
`;
    } else if (isOpinionAlts) {
      ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
You MUST write the essay using exactly these chosen supporting reasons and alternative actions:
- Body Paragraph 1 (Supporting Stance): Focus on supporting the stance: "${plan.stance || ''}".
  * Supporting Reason 1: "${reasons[0] || ''}" (You MUST autogenerate a short, concrete, everyday example to support this reason, e.g. "employees using translation apps")
  * Supporting Reason 2: "${reasons[1] || ''}" (You MUST autogenerate a short, concrete, everyday example to support this reason, e.g. "students submitting homework online")

- Body Paragraph 2 (Alternative Actions): Suggest and discuss alternative actions to take instead:
  * Alternative Action 1: "${solutions[0] || 'a relevant alternative action'}" (provide a supporting explanation and a short relatable example for it).
  * Alternative Action 2: "${solutions[1] || 'another alternative action'}" (provide a supporting explanation and a short relatable example for it).
  * Keep the discussion very simple, presenting the opinion/stance in Body Paragraph 1 and the alternative actions in Body Paragraph 2.
`;
    } else if (isOpinionOrAgreeDisagree) {
      ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
For all opinion-based essays, keep it very simple and present both the positives and negatives of the topic:
- Body Paragraph 1 (Positives / Supporting Side): Focus on the positive aspects or supporting reasons for the stance.
  * Supporting Reason 1: "${reasons[0] || ''}" (You MUST autogenerate a short, concrete, everyday, and relatable example for this reason, e.g. "employees using translation apps")
  * Supporting Reason 2: "${reasons[1] || ''}" (You MUST autogenerate a short, concrete, everyday, and relatable example for this reason, e.g. "students submitting homework online")

- Body Paragraph 2 (Negatives / Drawbacks / Limitations): Focus on the negative aspects, drawbacks, or limitations of the topic to present a balanced view.
  * Develop the Contrast point: "${contrast[0] || 'a relevant drawback or limitation of the topic'}" (provide a supporting explanation and a short relatable example for it, e.g. "some people feeling isolated"). If no contrast point is selected, you MUST automatically generate a simple, common negative aspect or drawback of the topic yourself.
  * Keep the discussion very simple, presenting the positives in Body Paragraph 1 and the negatives/limitations in Body Paragraph 2, regardless of how strong the chosen stance is.
`;
    } else if (isOpinionOrPreference) {
      ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
You MUST write the essay using exactly these chosen supporting reasons. You MUST automatically generate a very simple, concrete, everyday, and relatable supporting example for each reason yourself (do NOT use academic/unsupported statistics or citations):
- Body Paragraph 1:
  * Supporting Reason 1: "${reasons[0] || ''}" (You MUST autogenerate a short, concrete, everyday example to support this reason, e.g. "employees using translation apps")
  * Supporting Reason 2: "${reasons[1] || ''}" (You MUST autogenerate a short, concrete, everyday example to support this reason, e.g. "students submitting homework online")
`;
      if (contrast && contrast.length > 0) {
        ideasBlock += `
- Body Paragraph 2:
  * Develop the Optional Contrast point: "${contrast[0]}" (provide a supporting explanation and a short relatable example for it).
  * If the stance is strong and one-sided, write another supporting reason and autogenerated example instead of contrasting, or present the contrast point briefly without weakening the stance.
`;
      } else {
        ideasBlock += `
- Body Paragraph 2:
  * Since no contrast point is selected, write two further supporting reasons/points and short relatable examples that reinforce the stance: "${plan.stance || ''}". Do NOT repeat or reuse the reasons from Body Paragraph 1.
`;
      }
    } else {
      ideasBlock = `
=== KEY IDEAS TO USE (MANDATORY) ===
You MUST write the essay using exactly these chosen ideas. Do NOT substitute synonyms. Do NOT skip them.
- Body Paragraph 1 ideas: ${reasons.map(x => `"${x}"`).join(' and ')}
- Body Paragraph 2 ideas: ${solutions.length > 0 ? solutions.map(x => `"${x}"`).join(' and ') : examples.map(x => `"${x}"`).join(' and ')}
${contrast.length > 0 ? `- Optional Contrast: "${contrast[0]}"` : ''}
`;
    }
  }

  const naturalStyleInstruction = `
=== WRITING STYLE: NATURAL MODE (CRITICAL) ===
Write naturally and avoid standard templates or rigid, formulaic transitions. Focus on fluid, sophisticated, and varied sentence structures that feel authentic and custom-written.
- Do NOT use formulaic transitional boilerplate.
- Do NOT start the introduction with "The topic of [X] has become increasingly important in recent years, prompting varied opinions. Its significance lies in..." or any variation of it.
- Do NOT start body paragraphs with "To begin with, one major reason/merit/cause/problem is..." or "On the other hand, one notable solution/demerit/negative effect is...".
- Do NOT start the conclusion with "To conclude, [X] presents key problems and remedies..." or "Hence, prioritising... is essential for...".
These formulaic templates make the essay look robotic and rehearsed. Write a completely fresh, organically structured essay where ideas are connected logically with diverse, natural transitions (e.g. 'First and foremost', 'A primary consideration', 'Conversely', 'Another approach worth exploring', 'In sum', 'Ultimately', etc., used naturally).
`;

  const templateStyleInstruction = `
=== WRITING STYLE: EXAM TEMPLATE MODE (FOLLOW TEMPLATE CLOSELY) ===
Fill in the [square bracket] placeholders with content specific to the essay topic. Keep the template's structure and transitions. You may shorten wordy/boilerplate phrasing when needed to stay under the 300-word limit.
  
INTRODUCTION TEMPLATE:
${template.intro}

BODY PARAGRAPH 1 TEMPLATE:
${template.bp1}

BODY PARAGRAPH 2 TEMPLATE:
${template.bp2}

CONCLUSION TEMPLATE:
${template.concl}
`;

  const band6VocabRule = `
=== STRICT RULES FOR VOCABULARY (BAND 6 LEVEL) ===
- Use SIMPLE, PLAIN ENGLISH only — CEFR A2-B1 level.
- Keep sentences short, direct, and easy to understand.
- AVOID all academic, sophisticated, or formal words (e.g. avoid foster, cultivate, facilitate, enhance, mitigate, exacerbate, prioritise, optimise, leverage, harness, undermine, sustainable, comprehensive, substantial, pivotal, paramount, deleterious, multifaceted).
- Use everyday words like "helps", "makes", "gives", "saves", "easy", "good", "important".
`;

  const band9VocabRule = `
=== VOCABULARY LEVEL: ${vocabSpec.label} ===
- Desc: ${vocabSpec.desc}
- Avoid obscure/overly flowery words unless they fit naturally (e.g. avoid paramount, deleterious, ubiquitous, salient, exacerbate, mitigate unless truly Band 9+).
`;

  return `You are a professional PTE / IELTS essay writer writing a high-scoring ${plan.target_band_level === 'band6' ? 'Band 6' : 'Band 9'} essay for IPT Brisbane tutoring.
  
ESSAY TOPIC: ${plan.topic || ''}
QUESTION: ${plan.question}

=== STANCE INFORMATION ===
Stance/Opinion: "${plan.stance || 'None'}"
- The essay must align with this stance consistently from intro to conclusion.

${ideasBlock}

${isNatural ? naturalStyleInstruction : templateStyleInstruction}

${isBand6 ? band6VocabRule : band9VocabRule}

=== LENGTH LIMIT (CRITICAL — STRICTLY UNDER 300 WORDS) ===
The COMPLETE essay (introduction + Body Paragraph 1 + Body Paragraph 2 + conclusion) must be UNDER 300 words in total.
Target roughly: introduction ~45 words, each body paragraph ~100 words, conclusion ~45 words.
Target length range is 240-285 words. This is the ideal target.
This 300-word limit is a HARD CAP. If the essay is 300 words or more, it is a FAILURE.
To stay under 300:
- Write concisely. Avoid filler and repetitive transition phrases.
- Keep the actual content rich: keep BOTH key ideas, keep BOTH examples in each body paragraph, and keep the opinion.
- Do NOT write long explanations. Make the point and move directly to the example.

=== STRUCTURAL REQUIREMENTS ===
A. INTRODUCTION:
- Introduce the topic and paraphrase the question naturally.
- State a clear opinion/thesis statement if the question asks for your view or opinion.
- Wrap the topic paraphrase and the essay-type phrase (e.g., "examine the benefits and drawbacks of this practice") in ==double equals==.

B. BODY PARAGRAPHS (BP1 and BP2):
- BP1 Role: ${plan.paragraph_roles.bp1}
- BP2 Role: ${plan.paragraph_roles.bp2}
- For opinion, agree_disagree, and two_option_preference question types, develop the reasons and examples in Body Paragraph 1 and Body Paragraph 2 as specified in the KEY IDEAS AND EXAMPLES section. For other question types, each paragraph must develop exactly the two ideas specified in the plan (either selected or manual).
- Each supporting idea must be followed by a short, concrete, everyday, relatable example (e.g., a student submitting late due to a sudden laptop crash, a traveler using a translation app, or people checking their phones during a meal).
- CRITICAL WARNING: You MUST NOT use any percentages (e.g. 10%, 80%), numbers representing statistics, or words like "percent" / "percentage". Doing so will cause a validation failure.
- CRITICAL WARNING: You MUST NOT use phrases like "studies show", "research shows", "research proves", "according to researchers", "a recent study", "harvard study", "university of ...", "survey found", or "according to a survey".
- Any mention of studies, research, surveys, statistics, or organizations (like WHO, OECD, UN, etc.) is STRICTLY FORBIDDEN.
- Wrap the main clauses of the two supporting ideas/points in ==double equals== (do not wrap the examples or transitions).

C. CONCLUSION:
- Conclusion Role: ${plan.paragraph_roles.conclusion}
- Summarize the main arguments using topic-specific nouns. Avoid boilerplate sentences like "maximising the positive aspects while minimising the negative ones".
- If the introduction stated an opinion, conclude the paragraph and add a final sentence starting with "Therefore, [echo the opinion in fresh, forward-looking wording]" on a new line.

=== HIGHLIGHTING MARKERS (CRITICAL) ===
Wrap clauses in ==double equals== so the PDF can highlight them in yellow:
INTRO: wrap the topic paraphrase (after "topic of"), and the essay-type phrase (after "examine the").
BP1: wrap KEY IDEA 1 clause (after "is" before period), wrap KEY IDEA 2 clause.
BP2: wrap KEY IDEA 1 clause, wrap KEY IDEA 2 clause.
DO NOT wrap: "This is because...", "For example...", "Another problem is...", or the Therefore line.

=== OUTPUT FORMAT ===
Respond with EXACTLY these sections, nothing else, no preamble:

===TITLE===
[a short 3-6 word title for this essay]
===INTRO===
[filled introduction paragraph with ==markers==]
===BP1===
[filled BP1 paragraph with ==markers== — MUST contain TWO concrete everyday examples]
===BP2===
[filled BP2 paragraph with ==markers== — MUST contain TWO concrete everyday examples — NO Therefore line here]
===CONCL===
[filled conclusion paragraph — topic-specific nouns; add the Therefore line on a new line if the intro had an opinion sentence]`;
}

function validateGeneratedEssayText(plan, text) {
  if (plan && plan.id && typeof plan.id === 'string' && !plan.question_type) {
    plan = buildStructuredEssayPlan(plan);
  }

  const errors = [];
  const warnings = [];

  if (!text) {
    errors.push("Generated essay text is empty.");
    return { ok: false, errors, warnings };
  }

  const introIdx = text.indexOf('===INTRO===');
  const bp1Idx = text.indexOf('===BP1===');
  const bp2Idx = text.indexOf('===BP2===');
  const conclIdx = text.indexOf('===CONCL===');

  if (introIdx === -1 || bp1Idx === -1 || bp2Idx === -1 || conclIdx === -1) {
    errors.push("The generated essay is missing some of the required section headers (===INTRO===, ===BP1===, ===BP2===, ===CONCL===).");
    return { ok: false, errors, warnings };
  }

  const getSectionText = (startHeader, nextHeader) => {
    const start = text.indexOf(startHeader);
    if (start === -1) return '';
    const contentStart = start + startHeader.length;
    if (!nextHeader) return text.slice(contentStart).trim();
    const end = text.indexOf(nextHeader);
    if (end === -1) return text.slice(contentStart).trim();
    return text.slice(contentStart, end).trim();
  };

  const intro = getSectionText('===INTRO===', '===BP1===');
  const bp1 = getSectionText('===BP1===', '===BP2===');
  const bp2 = getSectionText('===BP2===', '===CONCL===');
  const concl = getSectionText('===CONCL===', null);

  if (intro.length < 15 || bp1.length < 15 || bp2.length < 15 || concl.length < 15) {
    errors.push("One or more of the required paragraph sections are empty or too short.");
  }

  if (plan && EssayGenerationPolicy.outputMode(plan) === 'idea_guide') {
    return {
      ok: errors.length === 0,
      errors,
      warnings
    };
  }

  const fullEssayClean = `${intro} ${bp1} ${bp2} ${concl}`.replace(/==/g, '').trim();
  const words = fullEssayClean.split(/\s+/).filter(Boolean);
  const wordCount = words.length;

  if (wordCount >= 300 && wordCount <= 319) {
    errors.push("The generated essay is too long (300-319 words). Please regenerate a shorter version.");
  } else if (wordCount >= 320) {
    errors.push("The generated essay is too long. Please regenerate a shorter version.");
  }

  const countMarkers = (str) => (str.match(/==/g) || []).length;
  const introMarkers = countMarkers(intro);
  const bp1Markers = countMarkers(bp1);
  const bp2Markers = countMarkers(bp2);

  if (introMarkers % 2 !== 0) {
    errors.push("Introduction has mismatched yellow highlighting markers (==).");
  }
  if (bp1Markers % 2 !== 0) {
    errors.push("Body Paragraph 1 has mismatched yellow highlighting markers (==).");
  }
  if (bp2Markers % 2 !== 0) {
    errors.push("Body Paragraph 2 has mismatched yellow highlighting markers (==).");
  }

  const unsupportedClaims = detectUnsupportedClaims(fullEssayClean, plan.question, '', plan);
  if (unsupportedClaims.length > 0) {
    errors.push("The essay contains unsupported statistics or research claims. Please regenerate without invented data.");
  }

  const isOneSidedType = ['opinion', 'agree_disagree', 'two_option_preference'].includes(plan.question_type);
  if (plan.stance && isOneSidedType) {
    const isBand6Template = (plan.target_band_level === 'band6' && plan.generation_mode === 'template');
    if (!isBand6Template) {
      const stanceLower = plan.stance.toLowerCase();
      const conclLower = concl.toLowerCase();
      const introLower = intro.toLowerCase();

      const stopwords = ['the', 'a', 'an', 'and', 'but', 'or', 'for', 'nor', 'so', 'yet', 'at', 'by', 'in', 'of', 'on', 'to', 'with', 'is', 'are', 'was', 'were', 'been', 'being', 'better', 'mostly', 'largely', 'strongly', 'should', 'pressing', 'problem', 'most', 'issue', 'agree', 'disagree', 'opinion'];
      const stanceWords = stanceLower.split(/[\s,.:;?!"'()]+/).filter(w => w.length > 3 && !stopwords.includes(w));
      
      const introHasStance = stanceWords.length === 0 || stanceWords.some(w => introLower.includes(w));
      const conclHasStance = stanceWords.length === 0 || stanceWords.some(w => conclLower.includes(w));

      if (!introHasStance || !conclHasStance) {
        errors.push("The essay’s conclusion does not clearly match your selected stance.");
      }
    }

    const isStrong = plan.stance.toLowerCase().includes('strongly') || plan.stance.toLowerCase().includes('largely') || plan.stance.toLowerCase().includes('is better') || plan.stance.toLowerCase().includes('most pressing') || plan.stance.toLowerCase().includes('mainly responsible');
    if (isStrong) {
      const bp2Lower = bp2.toLowerCase();
      const contrastTransitions = ['on the other hand', 'however', 'nevertheless', 'conversely', 'yet'];
      const usesContrast = contrastTransitions.some(t => bp2Lower.includes(t));
      if (usesContrast) {
        errors.push("Stance consistency error: A strong one-sided stance was selected, but Body Paragraph 2 contains contrasting transitions (like 'On the other hand' or 'However').");
      }
    }
  }

  const stopwords = ['the', 'a', 'an', 'and', 'but', 'or', 'for', 'nor', 'so', 'yet', 'at', 'by', 'in', 'of', 'on', 'to', 'with', 'is', 'are', 'was', 'were', 'been', 'being'];
  const textLower = fullEssayClean.toLowerCase();

  if (plan.manual_ideas && plan.manual_ideas.length > 0) {
    plan.manual_ideas.forEach(idea => {
      const keywords = idea.toLowerCase().split(/[\s,.:;?!"'()]+/).filter(w => w.length > 3 && !stopwords.includes(w));
      if (keywords.length > 0) {
        const hasMatch = keywords.some(w => textLower.includes(w));
        if (!hasMatch) {
          errors.push(`Your manual idea "${idea}" was not used in the generated essay.`);
        }
      }
    });
  } else {
    const reasons = plan.selected_ideas.reasons || [];
    const solutions = plan.selected_ideas.solutions || [];
    const examples = plan.selected_ideas.examples || [];

    reasons.forEach(idea => {
      const keywords = idea.toLowerCase().split(/[\s,.:;?!"'()]+/).filter(w => w.length > 3 && !stopwords.includes(w));
      if (keywords.length > 0) {
        const hasMatch = keywords.some(w => textLower.includes(w));
        if (!hasMatch) {
          errors.push(`Selected idea "${idea}" was not used in the generated essay.`);
        }
      }
    });
    
    const secondParaIdeas = solutions.length > 0 ? solutions : examples;
    secondParaIdeas.forEach(idea => {
      const keywords = idea.toLowerCase().split(/[\s,.:;?!"'()]+/).filter(w => w.length > 3 && !stopwords.includes(w));
      if (keywords.length > 0) {
        const hasMatch = keywords.some(w => textLower.includes(w));
        if (!hasMatch) {
          errors.push(`Selected idea "${idea}" was not used in the generated essay.`);
        }
      }
    });
  }

  const bp1Sentences = splitSentences(bp1);
  const bp2Sentences = splitSentences(bp2);
  const allSentences = bp1Sentences.concat(bp2Sentences);

  const exampleSentences = allSentences.filter(s => {
    const l = s.toLowerCase();
    return l.includes('for example') || l.includes('for instance') || l.includes('to illustrate') || l.includes('illustrates this') || l.includes('such as');
  });

  const qWords = plan.question.toLowerCase().split(/[\s,.:;?!"'()]+/).filter(w => w.length > 3 && !['good', 'help', 'make', 'people', 'many', 'some', 'more', 'less', 'should', 'would', 'could', 'about', 'question', 'opinion', 'example'].includes(w));
  const weakPhrases = ["in many places", "in modern society", "in some countries", "people can benefit", "this can be seen everywhere"];

  for (const ex of exampleSentences) {
    const exLower = ex.toLowerCase();
    const hasTopicWord = qWords.some(w => exLower.includes(w));
    const isWeak = weakPhrases.some(p => exLower.includes(p));
    
    if (!hasTopicWord || isWeak || ex.split(/\s+/).length < 5) {
      warnings.push(`The essay example is too generic. Try regenerating for a more topic-specific example.`);
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings
  };
}

function showTypeOverrideSelect(show) {
  const e = getCurrent();
  if (!e) return;
  const containerId = 'typeOverrideContainer';
  let el = document.getElementById(containerId);
  if (!el) return;
  if (show) {
    const activeType = getActiveQuestionType(e);
    const optionsHtml = Object.keys(QUESTION_TYPES)
      .filter(k => QUESTION_TYPES[k].id === k)
      .map(k => `<option value="${k}" ${k === activeType ? 'selected' : ''}>${escapeHtml(QUESTION_TYPES[k].displayName)}</option>`)
      .join('');
    el.innerHTML = `
      <div style="display:flex; align-items:center; gap:8px; width:100%;">
        <select id="typeOverrideSelect" onchange="changeQuestionTypeOverride(this.value)" style="flex:1; padding:6px; font-size:12px; border-radius:4px; border:1px solid var(--line); background:var(--bg); color:var(--ink);">
          ${optionsHtml}
        </select>
        <button class="btn-cancel-type" onclick="event.preventDefault(); showTypeOverrideSelect(false)" style="background:none; border:none; color:var(--accent); font-size:12px; font-weight:600; cursor:pointer; padding:4px 8px;">Cancel</button>
      </div>
    `;
  } else {
    renderIdeasPicker();
  }
}

function changeQuestionTypeOverride(val) {
  const e = getCurrent();
  if (!e) return;
  e.manualQuestionTypeOverride = val;
  e.chosenStance = '';
  e.selectedReasonIds = [];
  e.selectedExampleIds = [];
  e.selectedSolutionIds = [];
  e.optionalContrastIds = [];
  saveAll();
  renderIdeasPicker();
  e.previewSignature = '';
  saveAll();
  renderPreview();
}

function changeChosenStance(opt) {
  const e = getCurrent();
  if (!e) return;
  e.chosenStance = opt;
  if (e.generationPreferences) e.generationPreferences.stance = opt;
  saveAll();
  revalidateSelectedIdeas(e);
  renderIdeasPicker();
  e.previewSignature = '';
  saveAll();
  renderPreview();
}

function updatePairedText(idx, newValue) {
  const e = getCurrent();
  if (!e) return;
  
  const activeType = getActiveQuestionType(e);
  let leftIdeas = [];
  if (activeType === 'single_best_option') {
    const { alignedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
    leftIdeas = alignedIdeas.filter(i => i.category === 'main_support' || i.category === 'cause' || i.category === 'problem' || i.category === 'challenge');
  } else {
    leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left')));
  }
  
  const leftIdea = leftIdeas[idx];
  if (leftIdea) {
    const oldValue = leftIdea.pairedText || leftIdea.pairedSolutionOrEffect || '';
    leftIdea.pairedText = newValue;
    leftIdea.pairedSolutionOrEffect = newValue;
    
    const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution' || activeType === 'single_best_option');
    const rightList = isSolution ? e.selectedSolutionIds : e.selectedExampleIds;
    if (rightList) {
      const rIdx = rightList.indexOf(oldValue);
      if (rIdx > -1) {
        rightList[rIdx] = newValue;
      }
    }
    saveAll();
    syncSelectedIdeasToSeed(e);
    renderIdeasPicker();
  }
}

function toggleIdeaText(category, text) {
  const e = getCurrent();
  if (!e) return;
  if (!e.selectedReasonIds) e.selectedReasonIds = [];
  if (!e.selectedExampleIds) e.selectedExampleIds = [];
  if (!e.selectedSolutionIds) e.selectedSolutionIds = [];
  if (!e.optionalContrastIds) e.optionalContrastIds = [];
  
  const activeType = getActiveQuestionType(e);
  
  const relationTypes = ['problem_solution', 'cause_solution', 'cause_effect', 'problem_effect', 'causes_solutions', 'causes_effects'];
  const isFocusArea = (activeType === 'single_best_option') && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
  // Focus-area single_best_option is NOT a paired/relation type — reasons and
  // examples are picked independently, so it must skip the auto-pairing branch.
  const isSingleBestSolution = (activeType === 'single_best_option') && !isFocusArea;
  const isRel = relationTypes.includes(activeType) || isSingleBestSolution;
  
  if (isRel) {
    if (category === 'problem' || category === 'cause' || category === 'main_support' || category === 'challenge') {
      let leftIdeas = [];
      let rightIdeas = [];
      
      if (activeType === 'single_best_option') {
        const { alignedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
        leftIdeas = alignedIdeas.filter(i => i.category === 'main_support' || i.category === 'cause' || i.category === 'problem' || i.category === 'challenge');
        rightIdeas = alignedIdeas.filter(i => i.category === 'example' || i.category === 'solution' || i.category === 'effect');
      } else {
        leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left')));
        rightIdeas = e.suggestedIdeas.filter(i => i.category === 'example' || i.category === 'disadvantage' || i.category === 'solution' || i.category === 'effect' || (i.supports && i.supports.includes('right')));
      }
      
      const leftIdx = leftIdeas.findIndex(i => i.text === text);
      if (leftIdx > -1) {
        const leftIdea = leftIdeas[leftIdx];
        const pairedVal = getPairedTextForIdea(e, leftIdea, leftIdx);
        
        const isSolution = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution' || activeType === 'single_best_option');
        const rightList = isSolution ? e.selectedSolutionIds : e.selectedExampleIds;
        
        const existIdx = e.selectedReasonIds.indexOf(text);
        if (existIdx > -1) {
          e.selectedReasonIds.splice(existIdx, 1);
          if (pairedVal) {
            const prIdx = rightList.indexOf(pairedVal);
            if (prIdx > -1) rightList.splice(prIdx, 1);
          }
        } else {
          if (e.selectedReasonIds.length >= 2) {
            toast("You can select at most 2 items.", true);
            return;
          }
          e.selectedReasonIds.push(text);
          if (pairedVal && !rightList.includes(pairedVal)) {
            rightList.push(pairedVal);
          }
        }
        saveAll();
        revalidateSelectedIdeas(e);
        renderIdeasPicker();
        syncSelectedIdeasToSeed(e);
        return;
      }
    }
  }
  
  let targetList;
  if (activeType === 'opinion_alternatives') {
    if (category === 'solution') {
      targetList = e.selectedSolutionIds;
    } else {
      targetList = e.selectedReasonIds;
    }
  } else if (category === 'main_support' || category === 'advantage' || category === 'problem' || category === 'cause') {
    const typeCfg = QUESTION_TYPES[activeType];
    if (typeCfg && typeCfg.stanceRequired && e.chosenStance) {
      const { blockedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
      if (blockedIdeas.some(i => i.text === text)) {
        targetList = e.optionalContrastIds;
      } else {
        targetList = e.selectedReasonIds;
      }
    } else {
      targetList = e.selectedReasonIds;
    }
  } else if (category === 'example') {
    targetList = e.selectedExampleIds;
  } else if (category === 'solution') {
    targetList = e.selectedSolutionIds;
  } else if (category === 'optional_contrast' || category === 'counter_point' || category === 'disadvantage' || category === 'effect') {
    targetList = e.optionalContrastIds;
  } else {
    targetList = e.selectedReasonIds;
  }
  const idx = targetList.indexOf(text);
  if (idx > -1) {
    targetList.splice(idx, 1);
  } else {
    const limit = 2;
    if (targetList.length >= limit) {
      toast(`You can select at most ${limit} items for this category.`, true);
      return;
    }
    targetList.push(text);
  }
  saveAll();
  revalidateSelectedIdeas(e);
  renderIdeasPicker();
  syncSelectedIdeasToSeed(e);
}

function usePickerSelectedIdeas() {
  const e = getCurrent();
  if (!e) return;
  const prefs = getEssayGenerationPreferences(e);
  if (prefs.ideaSource === 'manual') {
    e.seedIdeas = e.userManualIdeasRaw || prefs.manualIdeas.join('\n');
    const seedEl = document.getElementById('f_seedIdeas');
    if (seedEl) seedEl.value = e.seedIdeas;
  } else {
    syncSelectedIdeasToSeed(e);
  }
  if (e.generationPreferences) {
    e.generationPreferences.planApproved = false;
    e.generationPreferences.stance = e.chosenStance || '';
  }
  saveAll();
  document.getElementById('ideasPicker').classList.remove('show');
  openEssayPlanReview(e);
}

// State for the type-aware picker (replaces the old pickedPros / pickedCons)
let pickedLeftIdeas = new Set();
let pickedRightIdeas = new Set();
let suggestedLeftIdeas = [];
let suggestedRightIdeas = [];
let detectedQuestionType = 'advantages_disadvantages';

// Multi-column picker state (for 3-column "sided" types like opinion_alternatives)
// suggestedCols = { colKey: [idea strings] }, pickedCols = { colKey: Set(indices) }
let suggestedCols = {};
let pickedCols = {};
let chosenSide = null;   // which side column the student picked (e.g. 'agree')
let dynamicLabels = {};
let fsDynamicLabels = {};

function getColLabel(col, e) {
  if (e && e.dynamicLabels && e.dynamicLabels[col.key]) {
    return e.dynamicLabels[col.key];
  }
  if (dynamicLabels && dynamicLabels[col.key]) {
    return dynamicLabels[col.key];
  }
  return col.label;
}

function getFsColLabel(col) {
  if (fsDynamicLabels && fsDynamicLabels[col.key]) {
    return fsDynamicLabels[col.key];
  }
  return col.label;
}


// ============================================================
//  TEMPLATES — Band 6 preset, Band 9 preset, and editable Custom
// ============================================================
// ============================================================
//  VOCABULARY DATA — C1/C2 level
//  30 categories, ~5 words each (~150 starter words)
//  Add more words by editing this constant.
// ============================================================
const VOCAB_DATA = {
  law: {
    label: "Law & Crime", icon: "⚖", order: 1,
    words: [
      {
        word: "litigation", pos: "noun", level: "C1",
        meaning: "The process of taking legal action; a dispute resolved through the court system.",
        examples: [
          "After three years of costly litigation, the two companies finally reached a settlement.",
          "Many businesses avoid litigation by including arbitration clauses in their contracts.",
          "The threat of litigation alone was enough to make him return the disputed property."
        ],
        compare: "vs. lawsuit: 'litigation' refers to the whole legal process; 'lawsuit' is one specific legal action."
      },
      {
        word: "suspect", pos: "noun / verb", level: "C1",
        meaning: "(noun) A person believed to have committed a crime; (verb) to believe someone is guilty.",
        examples: [
          "Police have detained a suspect in connection with the burglary.",
          "She suspected that her colleague had been leaking confidential information.",
          "The main suspect was released after his alibi was confirmed."
        ],
        compare: "vs. accused: 'suspect' is suspected but not yet formally charged; 'accused' has been formally charged."
      },
      {
        word: "attorney", pos: "noun", level: "C1",
        meaning: "A lawyer, especially one qualified to represent clients in court (more common in American English).",
        examples: [
          "You have the right to consult an attorney before answering any questions.",
          "The attorney argued that the evidence had been obtained illegally.",
          "She hired a top defense attorney for her trial."
        ],
        compare: "vs. solicitor / barrister: 'attorney' (US) covers both; UK splits into solicitor (advisor) and barrister (court advocate)."
      },
      {
        word: "juvenile", pos: "adjective / noun", level: "C1",
        meaning: "Relating to young people, especially in the context of crime and law; or, a young person under the age of legal adulthood.",
        examples: [
          "The teenager was tried in a juvenile court rather than as an adult.",
          "Juvenile offenders often respond better to rehabilitation than to imprisonment.",
          "The book explores why juvenile delinquency rates rise in certain neighbourhoods."
        ],
        compare: "vs. child vs. minor: 'child' is anyone young (informal); 'minor' is anyone under legal adult age (general legal term); 'juvenile' is specifically used in criminal/justice contexts (e.g. juvenile detention)."
      },
      {
        word: "incarceration", pos: "noun", level: "C2",
        meaning: "The state of being confined in prison; imprisonment.",
        examples: [
          "Mass incarceration disproportionately affects minority communities.",
          "His ten-year incarceration ended when new evidence proved his innocence.",
          "Critics argue that incarceration alone does not reduce recidivism."
        ],
        compare: "vs. imprisonment / detention: 'incarceration' is formal and emphasises long-term confinement; 'detention' usually means short-term holding before trial."
      }
    ]
  },
  education: {
    label: "Education", icon: "🎓", order: 2,
    words: [
      {
        word: "curriculum", pos: "noun", level: "C1",
        meaning: "The subjects and topics studied in a school, college, or other educational institution.",
        examples: [
          "The new curriculum places a stronger emphasis on critical thinking.",
          "Schools across the country are revising their curricula to include digital literacy.",
          "A balanced curriculum should expose students to both sciences and the humanities."
        ]
      },
      {
        word: "pedagogy", pos: "noun", level: "C2",
        meaning: "The method and practice of teaching; the theory behind how subjects are taught.",
        examples: [
          "Modern pedagogy emphasises active learning over passive memorisation.",
          "Her doctoral thesis focused on pedagogy in early-childhood education.",
          "Effective pedagogy adapts to the diverse needs of individual learners."
        ],
        compare: "vs. teaching: 'teaching' is the act itself; 'pedagogy' is the theory and approach behind it."
      },
      {
        word: "rote learning", pos: "noun phrase", level: "C1",
        meaning: "Memorising information through repetition, without necessarily understanding it.",
        examples: [
          "Rote learning may help students pass exams but rarely produces deep understanding.",
          "Critics argue that an over-reliance on rote learning stifles creativity.",
          "While rote learning has its place, it should be balanced with critical thinking exercises."
        ]
      },
      {
        word: "tertiary", pos: "adjective", level: "C1",
        meaning: "Relating to the third level of education — universities and colleges, after primary and secondary school.",
        examples: [
          "Tertiary education has become essential for most professional careers.",
          "Government funding for tertiary institutions has declined over the past decade.",
          "He decided to pursue tertiary studies in environmental engineering."
        ]
      },
      {
        word: "extracurricular", pos: "adjective", level: "C1",
        meaning: "Relating to activities done at school but not part of the official curriculum.",
        examples: [
          "Extracurricular activities like debate club develop skills exams cannot measure.",
          "Universities increasingly value extracurricular involvement in admissions decisions.",
          "Students who participate in extracurricular sports tend to manage time better."
        ]
      }
    ]
  },
  technology: {
    label: "Technology", icon: "💻", order: 3,
    words: [
      {
        word: "algorithm", pos: "noun", level: "C1",
        meaning: "A set of step-by-step instructions used by a computer to solve a problem or perform a task.",
        examples: [
          "Social media algorithms determine which posts appear in your feed.",
          "The new algorithm reduced processing time by nearly forty percent.",
          "Critics worry that biased algorithms can amplify social inequalities."
        ]
      },
      {
        word: "encryption", pos: "noun", level: "C1",
        meaning: "The process of converting information into a code to prevent unauthorised access.",
        examples: [
          "End-to-end encryption ensures only the sender and recipient can read the message.",
          "Strong encryption is essential for protecting financial transactions online.",
          "The hacker was unable to decode the file due to its advanced encryption."
        ]
      },
      {
        word: "obsolete", pos: "adjective", level: "C1",
        meaning: "No longer in use or useful, because something newer has replaced it.",
        examples: [
          "Fax machines have become almost entirely obsolete in modern offices.",
          "Technology evolves so rapidly that smartphones become obsolete within a few years.",
          "Many traditional jobs risk becoming obsolete due to automation."
        ],
        compare: "vs. outdated: 'outdated' just means old; 'obsolete' means no longer used at all."
      },
      {
        word: "automate", pos: "verb", level: "C1",
        meaning: "To make a process or system operate by itself, using machines or computers instead of people.",
        examples: [
          "The factory has automated most of its assembly line to cut labour costs.",
          "We use software to automate repetitive administrative tasks.",
          "Automating customer service has both reduced costs and frustrated some users."
        ]
      },
      {
        word: "ubiquitous", pos: "adjective", level: "C2",
        meaning: "Present, found, or seemingly everywhere at once.",
        examples: [
          "Smartphones have become ubiquitous in modern life.",
          "Surveillance cameras are now ubiquitous in major city centres.",
          "The ubiquitous use of plastic packaging has created an environmental crisis."
        ]
      }
    ]
  },
  health: {
    label: "Health & Medicine", icon: "🩺", order: 4,
    words: [
      {
        word: "chronic", pos: "adjective", level: "C1",
        meaning: "(Of an illness) lasting a long time or constantly recurring; persistent.",
        examples: [
          "Diabetes is a chronic condition that requires lifelong management.",
          "Chronic stress can contribute to heart disease and depression.",
          "She has been living with chronic back pain for over a decade."
        ],
        compare: "vs. acute: 'chronic' = long-lasting; 'acute' = severe and sudden but short."
      },
      {
        word: "diagnose", pos: "verb", level: "C1",
        meaning: "To identify the nature of an illness or problem by examining the symptoms.",
        examples: [
          "It took several specialists to correctly diagnose her rare condition.",
          "Modern imaging technology helps doctors diagnose tumours earlier.",
          "He was diagnosed with hypertension during a routine check-up."
        ]
      },
      {
        word: "sedentary", pos: "adjective", level: "C1",
        meaning: "Involving little physical activity; sitting for long periods.",
        examples: [
          "A sedentary lifestyle is linked to obesity and cardiovascular disease.",
          "Office workers should counteract their sedentary jobs with regular exercise.",
          "Doctors warn that sedentary behaviour increases the risk of early mortality."
        ]
      },
      {
        word: "epidemic", pos: "noun", level: "C1",
        meaning: "A widespread occurrence of an infectious disease in a community at a particular time.",
        examples: [
          "The flu epidemic overwhelmed hospital emergency departments.",
          "Obesity has been described as a public health epidemic in many countries.",
          "Vaccination programmes have prevented several major epidemics."
        ],
        compare: "vs. pandemic: 'epidemic' affects a region; 'pandemic' affects multiple countries or worldwide."
      },
      {
        word: "convalescence", pos: "noun", level: "C2",
        meaning: "The gradual recovery of health and strength after illness or injury.",
        examples: [
          "After her surgery, she spent six weeks in convalescence at a coastal retreat.",
          "Adequate rest during convalescence is essential to prevent relapse.",
          "His convalescence was prolonged by complications from the infection."
        ]
      }
    ]
  },
  environment: {
    label: "Environment", icon: "🌳", order: 5,
    words: [
      {
        word: "sustainable", pos: "adjective", level: "C1",
        meaning: "Able to be maintained at a certain level without depleting natural resources or causing harm.",
        examples: [
          "Sustainable farming practices protect soil for future generations.",
          "Many companies now publish sustainable development reports.",
          "Affordable, sustainable energy remains a major challenge for developing nations."
        ]
      },
      {
        word: "biodiversity", pos: "noun", level: "C1",
        meaning: "The variety of plant and animal life in a particular habitat or on Earth as a whole.",
        examples: [
          "The Amazon rainforest is home to extraordinary biodiversity.",
          "Loss of biodiversity threatens entire ecosystems and food chains.",
          "Conservation efforts aim to preserve biodiversity in marine environments."
        ]
      },
      {
        word: "deforestation", pos: "noun", level: "C1",
        meaning: "The clearing or removal of forests, usually for farming, mining, or urban development.",
        examples: [
          "Deforestation in the tropics accelerates climate change.",
          "Satellite imagery has revealed alarming rates of deforestation in the Congo Basin.",
          "Local communities are working to reverse decades of deforestation."
        ]
      },
      {
        word: "ecosystem", pos: "noun", level: "C1",
        meaning: "A community of living organisms together with the non-living parts of their environment.",
        examples: [
          "Coral reefs are among the most diverse ecosystems on the planet.",
          "Even small changes in temperature can disrupt an entire ecosystem.",
          "The wetland's ecosystem provides crucial flood protection for nearby cities."
        ]
      },
      {
        word: "pristine", pos: "adjective", level: "C2",
        meaning: "In its original condition; unspoiled, completely clean.",
        examples: [
          "The expedition reached a pristine valley untouched by human activity.",
          "Antarctica's pristine wilderness is increasingly threatened by tourism.",
          "She remembers the pristine beaches of her childhood, now lined with hotels."
        ]
      }
    ]
  },
  business: {
    label: "Business & Economics", icon: "📈", order: 6,
    words: [
      {
        word: "recession", pos: "noun", level: "C1",
        meaning: "A period of temporary economic decline during which trade and industrial activity are reduced.",
        examples: [
          "The 2008 recession affected economies across the globe.",
          "Many small businesses failed during the recession.",
          "Government stimulus packages aim to soften the impact of recession."
        ]
      },
      {
        word: "monopoly", pos: "noun", level: "C1",
        meaning: "Exclusive control of a market by a single company, eliminating competition.",
        examples: [
          "Antitrust laws are designed to prevent a single company from forming a monopoly.",
          "The state holds a monopoly on the sale of alcohol in some countries.",
          "Tech giants have been accused of abusing their near-monopoly status."
        ]
      },
      {
        word: "entrepreneur", pos: "noun", level: "C1",
        meaning: "A person who starts and runs a business, typically taking on financial risks in hopes of profit.",
        examples: [
          "She left her corporate job to become a tech entrepreneur.",
          "Successful entrepreneurs are usually willing to take calculated risks.",
          "Government grants now support young entrepreneurs in rural areas."
        ]
      },
      {
        word: "inflation", pos: "noun", level: "C1",
        meaning: "A general increase in prices, leading to a fall in the purchasing power of money.",
        examples: [
          "Rising fuel costs are a major driver of inflation.",
          "Central banks raise interest rates to combat inflation.",
          "Pensioners on fixed incomes suffer the most from sustained inflation."
        ],
        compare: "vs. deflation: 'inflation' = prices rising; 'deflation' = prices falling."
      },
      {
        word: "liquidity", pos: "noun", level: "C2",
        meaning: "The availability of cash or assets that can quickly be converted into cash without losing value.",
        examples: [
          "The bank faced a liquidity crisis when too many customers withdrew funds at once.",
          "Property is a poor investment when liquidity is a concern.",
          "Companies must maintain adequate liquidity to meet short-term obligations."
        ]
      }
    ]
  },
  travel: {
    label: "Travel & Tourism", icon: "✈", order: 7,
    words: [
      {
        word: "itinerary", pos: "noun", level: "C1",
        meaning: "A planned route or schedule for a journey.",
        examples: [
          "Our two-week itinerary covered five European capitals.",
          "She prefers loose itineraries that allow for spontaneous discoveries.",
          "The travel agent emailed me a detailed itinerary the night before departure."
        ]
      },
      {
        word: "excursion", pos: "noun", level: "C1",
        meaning: "A short journey or trip, especially one taken for pleasure or learning.",
        examples: [
          "The cruise offered a guided excursion to the ancient ruins.",
          "We took a day excursion from Rome to Pompeii.",
          "School excursions to museums help bring history lessons to life."
        ],
        compare: "vs. trip: 'excursion' is usually short and organised; 'trip' is general."
      },
      {
        word: "destination", pos: "noun", level: "C1",
        meaning: "The place to which someone or something is going or being sent.",
        examples: [
          "Bali has become a popular destination for digital nomads.",
          "Our final destination was a small village in the Italian Alps.",
          "Off-the-beaten-path destinations are increasingly attractive to seasoned travellers."
        ]
      },
      {
        word: "cosmopolitan", pos: "adjective", level: "C2",
        meaning: "Containing or having experience of people and things from many different parts of the world.",
        examples: [
          "Singapore is one of the most cosmopolitan cities in Asia.",
          "Her cosmopolitan upbringing made her fluent in four languages.",
          "The neighbourhood has a wonderfully cosmopolitan atmosphere, with cuisines from every continent."
        ]
      },
      {
        word: "wanderlust", pos: "noun", level: "C2",
        meaning: "A strong desire to travel and explore the world.",
        examples: [
          "Her wanderlust took her to over forty countries before she turned thirty.",
          "The documentary stirred a wanderlust in viewers who had never travelled abroad.",
          "Some careers are perfect for those bitten by wanderlust."
        ]
      }
    ]
  },
  science: {
    label: "Science", icon: "🔬", order: 8,
    words: [
      {
        word: "hypothesis", pos: "noun", level: "C1",
        meaning: "A proposed explanation for a phenomenon, used as a starting point for further investigation.",
        examples: [
          "The team tested their hypothesis through a series of controlled experiments.",
          "A good hypothesis must be testable and falsifiable.",
          "Initial data contradicted the original hypothesis."
        ],
        compare: "vs. theory: 'hypothesis' is an untested idea; 'theory' is a well-supported explanation backed by evidence."
      },
      {
        word: "empirical", pos: "adjective", level: "C2",
        meaning: "Based on observation, experience, or experimentation rather than theory.",
        examples: [
          "There is now considerable empirical evidence supporting the treatment's effectiveness.",
          "Empirical research distinguishes science from speculation.",
          "Her conclusions are drawn from empirical data collected over twenty years."
        ]
      },
      {
        word: "scrutiny", pos: "noun", level: "C1",
        meaning: "Careful and thorough examination or inspection.",
        examples: [
          "The findings have come under intense scrutiny from rival researchers.",
          "Any new drug must withstand rigorous scientific scrutiny.",
          "Under closer scrutiny, the data revealed several errors."
        ]
      },
      {
        word: "phenomenon", pos: "noun", level: "C1",
        meaning: "A fact, situation, or event that can be observed; often something unusual or remarkable.",
        examples: [
          "El Niño is a complex meteorological phenomenon.",
          "The aurora borealis is a stunning natural phenomenon.",
          "Social media addiction is a relatively new psychological phenomenon."
        ],
        compare: "Plural is 'phenomena' (not 'phenomenons')."
      },
      {
        word: "paradigm", pos: "noun", level: "C2",
        meaning: "A typical example, pattern, or model of something; a fundamental framework of thought.",
        examples: [
          "Einstein's theory of relativity caused a paradigm shift in physics.",
          "The new model has become the dominant paradigm in cognitive science.",
          "She challenged the prevailing paradigm with revolutionary findings."
        ]
      }
    ]
  },
  sports: {
    label: "Sports", icon: "⚽", order: 9,
    words: [
      {
        word: "endurance", pos: "noun", level: "C1",
        meaning: "The ability to keep doing something difficult, especially physical activity, for a long time.",
        examples: [
          "Marathon runners need extraordinary endurance.",
          "Cycling builds both leg strength and cardiovascular endurance.",
          "Mental endurance is just as important as physical fitness in chess."
        ]
      },
      {
        word: "underdog", pos: "noun", level: "C1",
        meaning: "A competitor thought to have little chance of winning.",
        examples: [
          "The underdog team defeated the reigning champions in extra time.",
          "Audiences love stories about an underdog rising to victory.",
          "She thrived on being the underdog throughout her tennis career."
        ]
      },
      {
        word: "stamina", pos: "noun", level: "C1",
        meaning: "The ability to sustain prolonged physical or mental effort.",
        examples: [
          "Long hikes through the mountains require exceptional stamina.",
          "Her stamina on the football field is unmatched.",
          "Building stamina takes months of consistent training."
        ],
        compare: "vs. endurance: very similar; 'endurance' often emphasises mental persistence too."
      },
      {
        word: "tournament", pos: "noun", level: "C1",
        meaning: "A series of contests between a number of competitors, leading to one overall winner.",
        examples: [
          "Wimbledon is one of the oldest tennis tournaments in the world.",
          "The chess tournament attracted players from over thirty countries.",
          "Winning the tournament qualified them for the international championship."
        ]
      },
      {
        word: "exhilaration", pos: "noun", level: "C2",
        meaning: "A feeling of excitement, happiness, and energy.",
        examples: [
          "Crossing the finish line, she felt pure exhilaration.",
          "The sheer exhilaration of skydiving keeps people coming back.",
          "There is no exhilaration quite like scoring the winning goal."
        ]
      }
    ]
  },
  media: {
    label: "Media & Communication", icon: "📡", order: 10,
    words: [
      {
        word: "censorship", pos: "noun", level: "C1",
        meaning: "The suppression of speech, public communication, or information considered objectionable.",
        examples: [
          "State censorship of the press is a hallmark of authoritarian regimes.",
          "Censorship of social media platforms remains a contentious issue.",
          "Many artists have spoken out against government censorship."
        ]
      },
      {
        word: "propaganda", pos: "noun", level: "C1",
        meaning: "Information, especially biased or misleading, used to promote a political cause or point of view.",
        examples: [
          "Wartime propaganda was designed to maintain public morale.",
          "Critics dismissed the documentary as little more than political propaganda.",
          "Modern propaganda often spreads through targeted social media campaigns."
        ]
      },
      {
        word: "broadcast", pos: "verb / noun", level: "C1",
        meaning: "(verb) To transmit a programme by radio or television; (noun) the programme itself.",
        examples: [
          "The concert will be broadcast live on national television.",
          "Yesterday's news broadcast covered the floods extensively.",
          "Royal weddings are broadcast to audiences worldwide."
        ]
      },
      {
        word: "sensationalism", pos: "noun", level: "C2",
        meaning: "The presentation of information in a way that provokes strong emotion, especially at the expense of accuracy.",
        examples: [
          "Tabloid newspapers are often criticised for sensationalism.",
          "Sensationalism in reporting can distort public perception of crime rates.",
          "She refused to engage with the sensationalism surrounding her divorce."
        ]
      },
      {
        word: "discourse", pos: "noun", level: "C2",
        meaning: "Written or spoken communication or debate, often formal and on a particular subject.",
        examples: [
          "Public discourse on climate change has shifted dramatically in recent years.",
          "The book contributed to academic discourse on post-colonial identity.",
          "Social media has both broadened and coarsened political discourse."
        ]
      }
    ]
  },
  politics: {
    label: "Politics & Government", icon: "🏛", order: 11,
    words: [
      {
        word: "democracy", pos: "noun", level: "C1",
        meaning: "A system of government where citizens choose leaders through free and fair elections.",
        examples: [
          "Democracy depends on an informed and engaged electorate.",
          "Many young democracies struggle with corruption.",
          "Press freedom is essential to any functioning democracy."
        ]
      },
      {
        word: "constituency", pos: "noun", level: "C1",
        meaning: "A group of voters in a specified area who elect a representative; or a body of supporters.",
        examples: [
          "She has represented this constituency in parliament for over a decade.",
          "The new policy alienates the party's traditional working-class constituency.",
          "Each constituency elects one member to the lower house."
        ]
      },
      {
        word: "legislation", pos: "noun", level: "C1",
        meaning: "Laws considered as a body, or the process of making them.",
        examples: [
          "The government introduced legislation to tighten environmental standards.",
          "Anti-discrimination legislation has improved workplace fairness.",
          "New legislation on data privacy will take effect next year."
        ]
      },
      {
        word: "autocracy", pos: "noun", level: "C2",
        meaning: "A system of government by one person with absolute power.",
        examples: [
          "The country slid from democracy into autocracy within a single decade.",
          "Critics argue that increased surveillance is a step toward autocracy.",
          "Autocracy thrives where civil institutions are weak."
        ],
        compare: "vs. dictatorship: very similar; 'autocracy' is broader and includes monarchies with absolute rule."
      },
      {
        word: "demagogue", pos: "noun", level: "C2",
        meaning: "A political leader who gains popularity by appealing to emotions and prejudices rather than reason.",
        examples: [
          "Historians have studied how demagogues exploit economic hardship to gain power.",
          "She accused her opponent of being a populist demagogue.",
          "A demagogue thrives on dividing the electorate into 'us' and 'them'."
        ]
      }
    ]
  },
  culture: {
    label: "Culture & Traditions", icon: "🎭", order: 12,
    words: [
      {
        word: "heritage", pos: "noun", level: "C1",
        meaning: "Valued objects, traditions, and qualities passed down from previous generations.",
        examples: [
          "The old town is a UNESCO World Heritage site.",
          "She is proud of her Irish heritage.",
          "Cultural heritage must be protected for future generations."
        ]
      },
      {
        word: "indigenous", pos: "adjective", level: "C1",
        meaning: "Originating or naturally occurring in a particular place; native.",
        examples: [
          "Indigenous communities have lived in the region for thousands of years.",
          "The festival celebrates indigenous music and dance.",
          "Many indigenous languages are at risk of disappearing."
        ]
      },
      {
        word: "assimilation", pos: "noun", level: "C2",
        meaning: "The process by which a person or group becomes part of a different culture and adopts its customs.",
        examples: [
          "Government policies of forced assimilation caused lasting harm.",
          "Second-generation immigrants often experience tension between assimilation and tradition.",
          "Schools play a major role in the assimilation of newcomers."
        ],
        compare: "vs. integration: 'integration' allows keeping one's original culture; 'assimilation' implies adopting the dominant culture and giving up the original."
      },
      {
        word: "ritual", pos: "noun", level: "C1",
        meaning: "A ceremony or series of actions performed in a fixed way, especially for religious or cultural reasons.",
        examples: [
          "Tea ceremonies are an important ritual in Japanese culture.",
          "Morning rituals can structure the day and reduce stress.",
          "The wedding ritual has remained largely unchanged for centuries."
        ]
      },
      {
        word: "ethnocentric", pos: "adjective", level: "C2",
        meaning: "Judging other cultures by the standards and values of one's own.",
        examples: [
          "Anthropologists must guard against ethnocentric assumptions in their research.",
          "Ethnocentric thinking often leads to misunderstanding of unfamiliar customs.",
          "The textbook was criticised for its ethnocentric portrayal of history."
        ]
      }
    ]
  },
  food: {
    label: "Food & Nutrition", icon: "🍎", order: 13,
    words: [
      {
        word: "nutrient", pos: "noun", level: "C1",
        meaning: "A substance in food that the body needs to live and grow.",
        examples: [
          "Leafy greens are packed with essential nutrients.",
          "Processed foods often strip away natural nutrients.",
          "A varied diet is the best way to get all the nutrients you need."
        ]
      },
      {
        word: "obesity", pos: "noun", level: "C1",
        meaning: "The condition of being seriously overweight, posing health risks.",
        examples: [
          "Childhood obesity rates have tripled in many developed nations.",
          "Obesity is linked to diabetes, heart disease, and certain cancers.",
          "Combating obesity requires both individual and policy-level changes."
        ]
      },
      {
        word: "perishable", pos: "adjective", level: "C1",
        meaning: "(Of food) likely to decay or go bad quickly, especially if not refrigerated.",
        examples: [
          "Perishable goods like fresh fish must be transported in cooled containers.",
          "Always check the dates on perishable products before buying.",
          "The store discounts perishable items late in the evening."
        ]
      },
      {
        word: "palatable", pos: "adjective", level: "C2",
        meaning: "Pleasant to taste; (figuratively) acceptable or agreeable.",
        examples: [
          "The cook found a way to make the bitter vegetables palatable to children.",
          "The compromise was barely palatable to either side, but it ended the dispute.",
          "Adding a little honey made the medicine more palatable."
        ]
      },
      {
        word: "gastronomy", pos: "noun", level: "C2",
        meaning: "The practice or art of preparing and eating good food.",
        examples: [
          "Lyon is widely regarded as the heart of French gastronomy.",
          "She wrote her thesis on the influence of immigration on local gastronomy.",
          "The festival celebrates the gastronomy of the Mediterranean region."
        ]
      }
    ]
  },
  transport: {
    label: "Transportation", icon: "🚆", order: 14,
    words: [
      {
        word: "congestion", pos: "noun", level: "C1",
        meaning: "Crowding that causes traffic or other things to move slowly or stop.",
        examples: [
          "Rush-hour congestion adds an hour to most commutes.",
          "Many cities introduce congestion charges to reduce inner-city traffic.",
          "Air traffic congestion has worsened with the rise of low-cost airlines."
        ]
      },
      {
        word: "commute", pos: "verb / noun", level: "C1",
        meaning: "(verb) To travel regularly between home and work; (noun) the journey itself.",
        examples: [
          "She commutes nearly two hours each way to her office in the city.",
          "The new train line has shortened his commute considerably.",
          "Remote work has eliminated the daily commute for millions."
        ]
      },
      {
        word: "infrastructure", pos: "noun", level: "C1",
        meaning: "The basic physical systems of a country, such as roads, bridges, and public transport.",
        examples: [
          "Decades of underinvestment have left the country's infrastructure in poor condition.",
          "The government has pledged billions for green infrastructure projects.",
          "Robust transport infrastructure is essential for economic growth."
        ]
      },
      {
        word: "logistics", pos: "noun", level: "C1",
        meaning: "The detailed organisation of a complex operation; especially the movement of goods.",
        examples: [
          "Global logistics chains were severely disrupted by the pandemic.",
          "The logistics of moving a thousand troops overnight are formidable.",
          "She works in logistics, coordinating shipments across three continents."
        ]
      },
      {
        word: "decarbonise", pos: "verb", level: "C2",
        meaning: "To reduce or eliminate carbon dioxide emissions from a sector, especially transport or energy.",
        examples: [
          "Many governments aim to decarbonise their transport networks by 2050.",
          "Electric vehicles play a central role in efforts to decarbonise.",
          "Decarbonising heavy industry remains technologically challenging."
        ]
      }
    ]
  },
  entertainment: {
    label: "Entertainment", icon: "🎬", order: 15,
    words: [
      {
        word: "blockbuster", pos: "noun", level: "C1",
        meaning: "A film, book, or other work that achieves very high commercial success.",
        examples: [
          "The studio's latest blockbuster has earned over a billion dollars worldwide.",
          "Summer is traditionally blockbuster season at the cinema.",
          "Not every blockbuster is a critical success — and vice versa."
        ]
      },
      {
        word: "ovation", pos: "noun", level: "C1",
        meaning: "A long, enthusiastic round of applause from an audience.",
        examples: [
          "The performance received a five-minute standing ovation.",
          "Her speech ended to a thunderous ovation.",
          "It is rare for a debut author to earn such an ovation."
        ]
      },
      {
        word: "binge", pos: "verb / noun", level: "C1",
        meaning: "To indulge excessively in something, especially watching many TV episodes in a row.",
        examples: [
          "I spent the whole weekend binge-watching that new crime drama.",
          "Streaming services have changed how we binge content.",
          "Binge eating disorder requires professional treatment."
        ]
      },
      {
        word: "renowned", pos: "adjective", level: "C1",
        meaning: "Known and admired by many people; famous for some specific quality.",
        examples: [
          "The renowned author drew a huge crowd at the book festival.",
          "She is renowned for her interpretations of Mozart.",
          "The restaurant is renowned across Asia for its dim sum."
        ]
      },
      {
        word: "highbrow", pos: "adjective", level: "C2",
        meaning: "Intellectually demanding; suited to or aimed at people of high taste or education.",
        examples: [
          "He prefers highbrow literature over popular fiction.",
          "The festival mixes highbrow opera with mainstream pop concerts.",
          "Critics dismissed her debut film as too highbrow for general audiences."
        ],
        compare: "vs. lowbrow: 'highbrow' = intellectual/sophisticated; 'lowbrow' = popular/unsophisticated. Both can be neutral or insulting depending on tone."
      }
    ]
  },
  social: {
    label: "Social Issues", icon: "🤝", order: 16,
    words: [
      {
        word: "inequality", pos: "noun", level: "C1",
        meaning: "Unequal distribution of opportunities, wealth, or social status across groups in a society.",
        examples: [
          "Rising income inequality has become a major political issue.",
          "The pandemic worsened existing inequalities in healthcare access.",
          "Gender inequality persists in many traditionally male-dominated industries."
        ]
      },
      {
        word: "marginalised", pos: "adjective", level: "C1",
        meaning: "Treated as unimportant or pushed to the edges of a society, group, or system.",
        examples: [
          "Marginalised communities often lack a voice in policymaking.",
          "The programme is designed to support marginalised youth.",
          "She writes powerfully about the lives of marginalised women."
        ]
      },
      {
        word: "stigma", pos: "noun", level: "C1",
        meaning: "A strong feeling of social disapproval associated with a particular trait or condition.",
        examples: [
          "There is still significant stigma surrounding mental illness.",
          "Many former prisoners struggle with the stigma of incarceration.",
          "Campaigns aim to reduce the stigma attached to seeking therapy."
        ]
      },
      {
        word: "homelessness", pos: "noun", level: "C1",
        meaning: "The state of having no permanent place to live.",
        examples: [
          "Homelessness has risen sharply in major urban centres.",
          "Charities provide emergency shelter to those experiencing homelessness.",
          "Tackling homelessness requires both housing and mental-health support."
        ]
      },
      {
        word: "disenfranchised", pos: "adjective", level: "C2",
        meaning: "Deprived of a right or privilege, especially the right to vote; (more broadly) feeling powerless.",
        examples: [
          "Voter ID laws have left many low-income citizens disenfranchised.",
          "Generations of disenfranchised workers fuelled the political uprising.",
          "She works with disenfranchised refugee communities."
        ]
      }
    ]
  },
  work: {
    label: "Work & Employment", icon: "💼", order: 17,
    words: [
      {
        word: "remuneration", pos: "noun", level: "C2",
        meaning: "Money paid for work or a service; compensation.",
        examples: [
          "The role offers competitive remuneration and excellent benefits.",
          "His remuneration was tied to the company's annual performance.",
          "Adequate remuneration is essential for retaining skilled staff."
        ],
        compare: "vs. salary: 'remuneration' is formal and includes salary + bonuses + benefits."
      },
      {
        word: "burnout", pos: "noun", level: "C1",
        meaning: "Physical or mental collapse caused by overwork or stress.",
        examples: [
          "Burnout is increasingly common among healthcare workers.",
          "She left the law firm after experiencing severe burnout.",
          "Companies are now investing in programmes to prevent employee burnout."
        ]
      },
      {
        word: "delegate", pos: "verb", level: "C1",
        meaning: "To assign a task or responsibility to another person, typically one in a more junior position.",
        examples: [
          "Good managers delegate effectively rather than micromanaging.",
          "He delegated the report to his deputy and focused on strategy.",
          "Learning to delegate is essential as a small business grows."
        ]
      },
      {
        word: "redundancy", pos: "noun", level: "C1",
        meaning: "The state of being no longer needed at work, leading to job loss.",
        examples: [
          "Hundreds of staff face redundancy after the merger.",
          "The company offered generous redundancy packages.",
          "Voluntary redundancy was preferred to forced layoffs."
        ]
      },
      {
        word: "headhunt", pos: "verb", level: "C2",
        meaning: "To actively recruit a specific person, often from another company, for a senior role.",
        examples: [
          "She was headhunted by a rival firm with a much higher salary offer.",
          "Top executives are routinely headhunted across industries.",
          "Specialist agencies headhunt talent for technology start-ups."
        ]
      }
    ]
  },
  housing: {
    label: "Housing & Architecture", icon: "🏠", order: 18,
    words: [
      {
        word: "affordability", pos: "noun", level: "C1",
        meaning: "The degree to which something is reasonably priced; especially housing within reach of average incomes.",
        examples: [
          "Housing affordability is a major challenge in most large cities.",
          "Government policies aim to improve affordability for first-time buyers.",
          "The crisis of affordability is pushing young people out of the capital."
        ]
      },
      {
        word: "gentrification", pos: "noun", level: "C2",
        meaning: "The process whereby a poor area becomes more affluent, often displacing original residents.",
        examples: [
          "Gentrification has transformed once-affordable neighbourhoods into luxury enclaves.",
          "Local activists protest against gentrification of their community.",
          "Gentrification raises difficult questions about who benefits from urban renewal."
        ]
      },
      {
        word: "tenant", pos: "noun", level: "C1",
        meaning: "A person who rents and lives in a property owned by someone else.",
        examples: [
          "Tenants have legal protection against unfair eviction.",
          "Long-term tenants often build strong ties to the local community.",
          "The landlord agreed to lower the rent to keep his existing tenants."
        ],
        compare: "vs. landlord: 'tenant' rents; 'landlord' owns and rents out."
      },
      {
        word: "skyscraper", pos: "noun", level: "C1",
        meaning: "A very tall building consisting of many storeys.",
        examples: [
          "Dubai is home to some of the world's most spectacular skyscrapers.",
          "The new skyscraper will dominate the city skyline.",
          "Modern skyscrapers are built to withstand earthquakes and high winds."
        ]
      },
      {
        word: "dilapidated", pos: "adjective", level: "C2",
        meaning: "(Of a building or object) in a state of severe disrepair due to age or neglect.",
        examples: [
          "They restored the dilapidated farmhouse over many years.",
          "Children should not have to attend such a dilapidated school.",
          "The dilapidated factory was finally demolished to make way for housing."
        ]
      }
    ]
  },
  nature: {
    label: "Nature & Wildlife", icon: "🦁", order: 19,
    words: [
      {
        word: "extinction", pos: "noun", level: "C1",
        meaning: "The state or process of a species ceasing to exist; dying out completely.",
        examples: [
          "Hundreds of species face extinction due to habitat loss.",
          "The dodo's extinction is a famous example of human impact on wildlife.",
          "Conservation efforts have brought several species back from the brink of extinction."
        ]
      },
      {
        word: "habitat", pos: "noun", level: "C1",
        meaning: "The natural environment in which a particular type of plant or animal lives.",
        examples: [
          "Logging is destroying the habitat of countless rainforest species.",
          "Beavers create wetland habitats that support many other animals.",
          "Each species is adapted to its own habitat."
        ]
      },
      {
        word: "migration", pos: "noun", level: "C1",
        meaning: "Seasonal movement of animals (or large-scale movement of people) from one region to another.",
        examples: [
          "Whales undertake one of the longest migrations of any mammal.",
          "Climate change is altering the timing of bird migration.",
          "The wildebeest migration across the Serengeti is a remarkable spectacle."
        ]
      },
      {
        word: "predator", pos: "noun", level: "C1",
        meaning: "An animal that naturally preys on others; (figuratively) someone who exploits others.",
        examples: [
          "Lions and wolves are apex predators in their ecosystems.",
          "Without natural predators, deer populations can grow unchecked.",
          "Online predators target vulnerable young users."
        ]
      },
      {
        word: "symbiosis", pos: "noun", level: "C2",
        meaning: "A close, often mutually beneficial relationship between two different organisms or things.",
        examples: [
          "Bees and flowering plants exist in a remarkable symbiosis.",
          "There is a strange symbiosis between the artist and her loyal critics.",
          "Healthy coral reefs depend on the symbiosis between coral and algae."
        ]
      }
    ]
  },
  space: {
    label: "Space & Astronomy", icon: "🌌", order: 20,
    words: [
      {
        word: "galaxy", pos: "noun", level: "C1",
        meaning: "A vast system of stars, gas, and dust held together by gravity.",
        examples: [
          "The Milky Way is the galaxy that contains our solar system.",
          "Some galaxies contain hundreds of billions of stars.",
          "Modern telescopes have observed galaxies billions of light years away."
        ]
      },
      {
        word: "orbit", pos: "noun / verb", level: "C1",
        meaning: "The curved path of a celestial object around a star, planet, or moon.",
        examples: [
          "The International Space Station orbits Earth roughly every 90 minutes.",
          "The new satellite was successfully placed in geostationary orbit.",
          "Mercury has the most eccentric orbit of any planet in our solar system."
        ]
      },
      {
        word: "asteroid", pos: "noun", level: "C1",
        meaning: "A small rocky body orbiting the Sun, mostly found between Mars and Jupiter.",
        examples: [
          "A large asteroid impact may have caused the extinction of the dinosaurs.",
          "Scientists track thousands of near-Earth asteroids.",
          "The mission plans to land on an asteroid and return samples."
        ]
      },
      {
        word: "cosmic", pos: "adjective", level: "C2",
        meaning: "Relating to the universe or cosmos, especially on a vast scale.",
        examples: [
          "Cosmic radiation poses a serious challenge for long-duration space travel.",
          "On a cosmic timescale, human history is barely a moment.",
          "The discovery had cosmic implications for our understanding of dark matter."
        ]
      },
      {
        word: "interstellar", pos: "adjective", level: "C2",
        meaning: "Existing or occurring between stars, often referring to vast distances of space.",
        examples: [
          "Voyager 1 was the first spacecraft to enter interstellar space.",
          "Interstellar travel remains in the realm of science fiction.",
          "She studies interstellar dust clouds that give birth to new stars."
        ]
      }
    ]
  },
  psychology: {
    label: "Psychology & Human Behaviour", icon: "🧠", order: 21,
    words: [
      {
        word: "cognitive", pos: "adjective", level: "C1",
        meaning: "Relating to mental processes such as thinking, learning, and remembering.",
        examples: [
          "Cognitive decline is a major concern in ageing populations.",
          "The therapist used cognitive behavioural techniques to treat the patient's anxiety.",
          "Sleep deprivation impairs cognitive performance significantly."
        ]
      },
      {
        word: "introvert", pos: "noun", level: "C1",
        meaning: "A person who tends to be reserved and gain energy from being alone rather than in groups.",
        examples: [
          "As a strong introvert, she finds large parties exhausting.",
          "Introverts often excel at deep focus and reflective work.",
          "Many writers describe themselves as introverts."
        ],
        compare: "vs. extrovert: 'introvert' recharges alone; 'extrovert' recharges from social interaction."
      },
      {
        word: "resilience", pos: "noun", level: "C1",
        meaning: "The ability to recover quickly from difficulties; mental toughness.",
        examples: [
          "Children's resilience often surprises adults.",
          "Building resilience is essential for coping with workplace stress.",
          "Her resilience after the accident inspired everyone around her."
        ]
      },
      {
        word: "empathy", pos: "noun", level: "C1",
        meaning: "The ability to understand and share the feelings of another person.",
        examples: [
          "Empathy is a vital skill for therapists and teachers.",
          "Reading fiction has been shown to increase empathy.",
          "He listened with genuine empathy to his friend's difficulties."
        ],
        compare: "vs. sympathy: 'empathy' is feeling WITH someone; 'sympathy' is feeling FOR them."
      },
      {
        word: "self-actualisation", pos: "noun", level: "C2",
        meaning: "The realisation of one's full potential and inner gifts.",
        examples: [
          "Maslow placed self-actualisation at the top of his hierarchy of needs.",
          "Creative work was, for her, a path to self-actualisation.",
          "Therapy helped him pursue self-actualisation rather than mere happiness."
        ]
      }
    ]
  },
  internet: {
    label: "Internet & Social Media", icon: "🌐", order: 22,
    words: [
      {
        word: "viral", pos: "adjective", level: "C1",
        meaning: "(Of content) spreading very quickly and widely on the internet.",
        examples: [
          "Her cooking video went viral overnight.",
          "Brands try to create viral marketing campaigns, with mixed success.",
          "A single viral tweet can change a person's life."
        ]
      },
      {
        word: "anonymity", pos: "noun", level: "C1",
        meaning: "The condition of being unknown or unidentified.",
        examples: [
          "Online anonymity can encourage cruelty as well as honest discussion.",
          "Many whistleblowers depend on anonymity for their safety.",
          "The platform allows users to comment under conditions of anonymity."
        ]
      },
      {
        word: "echo chamber", pos: "noun", level: "C2",
        meaning: "An environment, often online, where people only encounter views that reinforce their own.",
        examples: [
          "Social media algorithms can create dangerous echo chambers.",
          "Stepping outside one's echo chamber requires conscious effort.",
          "Echo chambers contribute to political polarisation."
        ]
      },
      {
        word: "cyberbullying", pos: "noun", level: "C1",
        meaning: "The use of digital technologies to bully, harass, or intimidate someone.",
        examples: [
          "Schools now have specific policies addressing cyberbullying.",
          "Cyberbullying can have serious mental health consequences.",
          "Parents should talk to their children about how to respond to cyberbullying."
        ]
      },
      {
        word: "influencer", pos: "noun", level: "C1",
        meaning: "A person who has gained a following on social media and can influence audience purchasing decisions.",
        examples: [
          "Brands pay influencers handsomely to promote their products.",
          "Some influencers have larger audiences than traditional media outlets.",
          "She started as a fashion influencer before launching her own clothing line."
        ]
      }
    ]
  },
  climate: {
    label: "Climate Change", icon: "🌡", order: 23,
    words: [
      {
        word: "emissions", pos: "noun (plural)", level: "C1",
        meaning: "The release of gases, especially polluting ones, into the atmosphere.",
        examples: [
          "Reducing carbon emissions is essential to limit global warming.",
          "The factory's emissions exceeded legal limits.",
          "Electric vehicles produce no tailpipe emissions."
        ]
      },
      {
        word: "renewable", pos: "adjective", level: "C1",
        meaning: "(Of energy or resources) able to be replaced naturally; not running out.",
        examples: [
          "Wind and solar are the fastest-growing forms of renewable energy.",
          "The country aims to generate 80% of its electricity from renewable sources by 2030.",
          "Renewable resources offer a sustainable alternative to fossil fuels."
        ]
      },
      {
        word: "greenhouse effect", pos: "noun phrase", level: "C1",
        meaning: "The trapping of the sun's heat in Earth's atmosphere by certain gases, leading to warming.",
        examples: [
          "The greenhouse effect is essential for life but is being amplified by human activity.",
          "Methane is a far more potent greenhouse gas than carbon dioxide.",
          "Without the greenhouse effect, Earth would be too cold to inhabit."
        ]
      },
      {
        word: "mitigation", pos: "noun", level: "C2",
        meaning: "Action taken to reduce the severity or seriousness of something.",
        examples: [
          "Climate mitigation focuses on reducing emissions at the source.",
          "Effective mitigation requires international cooperation.",
          "Flood mitigation measures saved hundreds of homes."
        ],
        compare: "vs. adaptation: 'mitigation' = reducing the cause; 'adaptation' = adjusting to the effects."
      },
      {
        word: "anthropogenic", pos: "adjective", level: "C2",
        meaning: "Caused or produced by human activity.",
        examples: [
          "Scientists agree that current climate change is anthropogenic.",
          "Anthropogenic noise disrupts marine wildlife.",
          "The data clearly shows an anthropogenic source for the temperature rise."
        ]
      }
    ]
  },
  art: {
    label: "Art & Literature", icon: "🎨", order: 24,
    words: [
      {
        word: "masterpiece", pos: "noun", level: "C1",
        meaning: "A work of outstanding artistry, skill, or workmanship.",
        examples: [
          "The Mona Lisa is widely regarded as Leonardo's masterpiece.",
          "Her debut novel was hailed as a literary masterpiece.",
          "Visitors travel from around the world to see this Renaissance masterpiece."
        ]
      },
      {
        word: "protagonist", pos: "noun", level: "C1",
        meaning: "The leading character in a play, novel, or film; the main figure in any event.",
        examples: [
          "The protagonist undergoes a profound transformation by the novel's end.",
          "Children often identify strongly with the protagonist of their favourite books.",
          "She was a key protagonist in the civil rights movement."
        ],
        compare: "vs. antagonist: 'protagonist' is the hero/main character; 'antagonist' is the opponent."
      },
      {
        word: "abstract", pos: "adjective", level: "C1",
        meaning: "(Of art) not representing physical objects realistically; existing as an idea rather than a concrete thing.",
        examples: [
          "Picasso's later work moved toward more abstract forms.",
          "Mathematics deals with abstract concepts that may have practical applications.",
          "Abstract paintings can mean different things to different viewers."
        ]
      },
      {
        word: "satire", pos: "noun", level: "C1",
        meaning: "The use of humour, irony, or exaggeration to criticise people's stupidity or vices.",
        examples: [
          "Jonathan Swift's 'A Modest Proposal' is a classic example of political satire.",
          "Late-night television relies heavily on political satire.",
          "Her novel is a sharp satire of contemporary office life."
        ]
      },
      {
        word: "evocative", pos: "adjective", level: "C2",
        meaning: "Bringing strong images, memories, or feelings to mind.",
        examples: [
          "The poem is deeply evocative of childhood summers.",
          "Her paintings are evocative of the colours of Provence.",
          "The novel's evocative descriptions transport the reader to 19th-century Russia."
        ]
      }
    ]
  },
  history: {
    label: "History", icon: "📜", order: 25,
    words: [
      {
        word: "civilisation", pos: "noun", level: "C1",
        meaning: "A complex society marked by urban development, social hierarchy, and cultural achievement.",
        examples: [
          "Ancient Egyptian civilisation flourished along the Nile for thousands of years.",
          "The Mayan civilisation made significant advances in astronomy and mathematics.",
          "Historians debate what caused the collapse of certain ancient civilisations."
        ]
      },
      {
        word: "revolution", pos: "noun", level: "C1",
        meaning: "A forcible overthrow of a government or social order; a fundamental change.",
        examples: [
          "The French Revolution transformed European politics forever.",
          "The Industrial Revolution reshaped how people lived and worked.",
          "The digital revolution has changed nearly every aspect of daily life."
        ]
      },
      {
        word: "colonialism", pos: "noun", level: "C1",
        meaning: "The policy of acquiring and maintaining colonies, often by exploiting indigenous populations.",
        examples: [
          "European colonialism shaped much of the modern world's borders.",
          "The lasting effects of colonialism are still studied by historians today.",
          "Many countries gained independence after long struggles against colonialism."
        ]
      },
      {
        word: "treaty", pos: "noun", level: "C1",
        meaning: "A formal agreement between two or more countries.",
        examples: [
          "The Treaty of Versailles formally ended the First World War.",
          "Climate treaties commit nations to specific emission reductions.",
          "A peace treaty was signed after decades of conflict."
        ]
      },
      {
        word: "abolition", pos: "noun", level: "C2",
        meaning: "The formal ending of a system, practice, or institution, especially slavery.",
        examples: [
          "The abolition of slavery was a long and bloody struggle.",
          "Many reformers fought for the abolition of capital punishment.",
          "The abolition of feudalism transformed European society."
        ]
      }
    ]
  },
  fashion: {
    label: "Fashion & Lifestyle", icon: "👗", order: 26,
    words: [
      {
        word: "trend", pos: "noun", level: "C1",
        meaning: "A general direction in which something is developing or changing; a current fashion.",
        examples: [
          "Sustainable fashion is one of the biggest trends in the industry.",
          "She has a knack for spotting trends before they become mainstream.",
          "The trend toward minimalism is reshaping interior design."
        ]
      },
      {
        word: "bespoke", pos: "adjective", level: "C2",
        meaning: "Made specifically for an individual customer; custom-made.",
        examples: [
          "He had a bespoke suit tailored on Savile Row.",
          "The company offers bespoke kitchen design services.",
          "Bespoke products usually cost considerably more than ready-made alternatives."
        ],
        compare: "vs. tailor-made: very similar; 'bespoke' is more common in British English and implies high-end craftsmanship."
      },
      {
        word: "wardrobe", pos: "noun", level: "C1",
        meaning: "A collection of clothes belonging to a person; also a piece of furniture for storing clothes.",
        examples: [
          "She refreshed her entire wardrobe for the new job.",
          "A capsule wardrobe focuses on a small number of versatile pieces.",
          "He has an entire wardrobe dedicated to vintage suits."
        ]
      },
      {
        word: "minimalist", pos: "adjective", level: "C1",
        meaning: "Using or favouring simple, uncluttered designs with few elements.",
        examples: [
          "Her minimalist apartment contains only essential furniture.",
          "Minimalist fashion focuses on classic cuts and neutral colours.",
          "The brand is known for its sleek, minimalist aesthetic."
        ]
      },
      {
        word: "haute couture", pos: "noun", level: "C2",
        meaning: "Expensive, high-fashion clothing designed and made to a customer's exact specifications.",
        examples: [
          "Paris remains the world capital of haute couture.",
          "Haute couture pieces are works of art rather than everyday wear.",
          "She owned a few cherished haute couture dresses from the 1960s."
        ]
      }
    ]
  },
  relationships: {
    label: "Relationships & Family", icon: "❤", order: 27,
    words: [
      {
        word: "sibling", pos: "noun", level: "C1",
        meaning: "A brother or sister.",
        examples: [
          "He has three older siblings.",
          "Sibling rivalry is common in early childhood.",
          "Adult siblings often become each other's closest friends."
        ]
      },
      {
        word: "estranged", pos: "adjective", level: "C2",
        meaning: "No longer close to a family member or partner because of an argument or separation.",
        examples: [
          "She had been estranged from her father for over a decade.",
          "The estranged couple met to discuss custody arrangements.",
          "Therapy helped him reconnect with his estranged brother."
        ]
      },
      {
        word: "spouse", pos: "noun", level: "C1",
        meaning: "A married partner — husband or wife.",
        examples: [
          "He listed his spouse as his next of kin.",
          "Many benefits extend to spouses and dependents.",
          "Both spouses contributed to the household income."
        ]
      },
      {
        word: "nurture", pos: "verb", level: "C1",
        meaning: "To care for and encourage the growth or development of someone or something.",
        examples: [
          "Good parents nurture their children's curiosity.",
          "She nurtured her writing talent throughout her teenage years.",
          "The mentorship programme nurtures young entrepreneurs."
        ],
        compare: "vs. nature vs. nurture: 'nature' = innate biology; 'nurture' = environment and upbringing."
      },
      {
        word: "reconcile", pos: "verb", level: "C1",
        meaning: "To restore friendly relations between people; to bring conflicting things into agreement.",
        examples: [
          "The siblings finally reconciled after years of silence.",
          "It is hard to reconcile his public image with his private behaviour.",
          "She struggled to reconcile her career ambitions with family life."
        ]
      }
    ]
  },
  globalisation: {
    label: "Globalisation", icon: "🌍", order: 28,
    words: [
      {
        word: "multinational", pos: "adjective / noun", level: "C1",
        meaning: "(adj) Operating in several countries; (noun) a large company that does so.",
        examples: [
          "Multinational corporations employ millions of people worldwide.",
          "The country offers tax incentives to attract multinationals.",
          "Multinational supply chains were disrupted during the pandemic."
        ]
      },
      {
        word: "outsourcing", pos: "noun", level: "C1",
        meaning: "Obtaining goods or services from an outside or foreign supplier, especially in place of an internal source.",
        examples: [
          "Outsourcing customer service to overseas call centres has cut costs but raised concerns about quality.",
          "Many software companies rely on outsourcing for routine development tasks.",
          "Critics argue that outsourcing has hollowed out manufacturing in developed countries."
        ]
      },
      {
        word: "homogenisation", pos: "noun", level: "C2",
        meaning: "The process of making things similar or uniform, especially across cultures.",
        examples: [
          "Globalisation has led to a homogenisation of consumer tastes.",
          "Activists fight cultural homogenisation by preserving local traditions.",
          "The homogenisation of high streets is a common complaint in many countries."
        ]
      },
      {
        word: "expatriate", pos: "noun", level: "C1",
        meaning: "A person who lives outside their native country, often for work.",
        examples: [
          "Singapore hosts a large expatriate community.",
          "Many expatriates miss the food of their homeland.",
          "He returned to his country after fifteen years as an expatriate."
        ],
        compare: "vs. immigrant: 'expatriate' is usually temporary or skilled professional; 'immigrant' usually implies permanent settlement."
      },
      {
        word: "interdependence", pos: "noun", level: "C2",
        meaning: "The state of two or more people, countries, or systems depending on each other.",
        examples: [
          "Modern economies are characterised by deep interdependence.",
          "The pandemic exposed our global interdependence.",
          "Healthy ecosystems rely on interdependence among species."
        ]
      }
    ]
  },
  advertising: {
    label: "Advertising & Marketing", icon: "📣", order: 29,
    words: [
      {
        word: "endorsement", pos: "noun", level: "C1",
        meaning: "A public expression of approval or support, especially for a product or person.",
        examples: [
          "The brand secured a high-profile celebrity endorsement.",
          "Political candidates compete for newspaper endorsements.",
          "An endorsement from a trusted figure can dramatically boost sales."
        ]
      },
      {
        word: "demographic", pos: "noun / adjective", level: "C1",
        meaning: "A particular section of a population, defined by age, gender, income, etc.",
        examples: [
          "The product is aimed at the 18-to-24 demographic.",
          "Demographic shifts are reshaping the consumer market.",
          "Advertisers tailor messages to specific demographics."
        ]
      },
      {
        word: "branding", pos: "noun", level: "C1",
        meaning: "The activity of giving a company or product a particular design, name, and image.",
        examples: [
          "Strong branding helps customers recognise and trust a product.",
          "The company spent millions on rebranding.",
          "Personal branding has become essential for freelancers."
        ]
      },
      {
        word: "consumerism", pos: "noun", level: "C2",
        meaning: "The preoccupation with buying and accumulating consumer goods, often seen as excessive.",
        examples: [
          "Critics blame consumerism for the rise of disposable culture.",
          "Black Friday epitomises modern consumerism.",
          "Some communities try to resist consumerism through minimalism."
        ]
      },
      {
        word: "subliminal", pos: "adjective", level: "C2",
        meaning: "Acting below the level of conscious awareness; influencing without being noticed.",
        examples: [
          "Some advertisers have been accused of using subliminal messaging.",
          "Subliminal cues in store music can influence purchasing.",
          "Research on subliminal advertising remains controversial."
        ]
      }
    ]
  },
  agriculture: {
    label: "Agriculture", icon: "🌾", order: 30,
    words: [
      {
        word: "irrigation", pos: "noun", level: "C1",
        meaning: "The supply of water to land or crops to help growth, typically by means of channels.",
        examples: [
          "Modern irrigation systems are essential in arid farming regions.",
          "Inefficient irrigation wastes huge amounts of water.",
          "Drip irrigation delivers water directly to plant roots."
        ]
      },
      {
        word: "pesticide", pos: "noun", level: "C1",
        meaning: "A substance used to destroy insects or other organisms harmful to cultivated plants.",
        examples: [
          "Overuse of pesticides can contaminate water supplies.",
          "Organic farming avoids synthetic pesticides altogether.",
          "Some pesticides have been linked to declines in bee populations."
        ]
      },
      {
        word: "yield", pos: "noun / verb", level: "C1",
        meaning: "(noun) The amount of crop produced from an area of land; (verb) to produce.",
        examples: [
          "The new wheat variety produces significantly higher yields.",
          "Drought has reduced yields across the region.",
          "Better farming techniques can yield more food without expanding farmland."
        ]
      },
      {
        word: "agrarian", pos: "adjective", level: "C2",
        meaning: "Relating to cultivated land or the cultivation of land; rural.",
        examples: [
          "Many developing countries still have predominantly agrarian economies.",
          "The novel depicts traditional agrarian life in rural India.",
          "Land reform has been a key demand of agrarian movements."
        ]
      },
      {
        word: "sustainable farming", pos: "noun phrase", level: "C1",
        meaning: "Farming practices that protect the environment and remain productive over the long term.",
        examples: [
          "Sustainable farming reduces reliance on chemical fertilisers.",
          "Many young farmers are turning to sustainable farming methods.",
          "Sustainable farming aims to feed people without harming future generations."
        ]
      }
    ]
  },
  energy: {
    label: "Energy & Resources", icon: "⚡", order: 31,
    words: [
      {
        word: "fossil fuel", pos: "noun phrase", level: "C1",
        meaning: "A natural fuel such as coal, oil, or gas formed from ancient organisms.",
        examples: [
          "Fossil fuels still provide most of the world's energy.",
          "Burning fossil fuels releases greenhouse gases.",
          "The transition away from fossil fuels is one of the great challenges of our time."
        ]
      },
      {
        word: "depletion", pos: "noun", level: "C1",
        meaning: "Reduction in the number or quantity of something, especially natural resources.",
        examples: [
          "Rapid depletion of freshwater reserves threatens many regions.",
          "Soil depletion reduces farmland productivity over time.",
          "Companies must report on natural-resource depletion in their sustainability reports."
        ]
      },
      {
        word: "grid", pos: "noun", level: "C1",
        meaning: "A network of cables that carry electrical power from generators to consumers.",
        examples: [
          "Storms knocked out the electrical grid across the region.",
          "Solar panels can feed surplus power back into the grid.",
          "Modernising the grid is essential for integrating renewable energy."
        ]
      },
      {
        word: "conservation", pos: "noun", level: "C1",
        meaning: "Preserving and protecting natural environments and resources.",
        examples: [
          "Water conservation is critical in drought-prone areas.",
          "Energy conservation can save households hundreds of dollars a year.",
          "Conservation efforts have saved several species from extinction."
        ]
      },
      {
        word: "harness", pos: "verb", level: "C2",
        meaning: "To use the energy or strength of something for a specific purpose.",
        examples: [
          "Engineers are finding new ways to harness wind energy.",
          "Harnessing the power of artificial intelligence requires careful regulation.",
          "Solar panels harness sunlight to produce electricity."
        ]
      }
    ]
  }
};




// Check whether a saved template object is byte-identical to a known legacy version (any field).
function isLegacyBand9(t) {
  if (!t) return false;
  const fields = ['intro', 'bp1', 'bp2', 'concl'];
  for (const f of fields) {
    if ((t[f] || '') !== (BAND9_TEMPLATE_LEGACY_V1[f] || '')) return false;
  }
  return true;
}

// Migrate a user's templates bag.
// Returns { bag, changed, notifyUntouched, notifyCustomKept }.
//
// Rules:
//   - bag.band9 is the READ-ONLY preset → always force to current BAND9_TEMPLATE.
//     This is cheap because users never edit band9, so we never destroy any user work.
//   - bag.custom is user-editable:
//       * Only touched during a version migration (gated by BAND9_TEMPLATE_VERSION)
//       * If byte-identical to OLD Band 9 (untouched) → update to new BAND9_TEMPLATE silently
//       * If customised → keep as-is, notify the user they can reset if they want
function migrateBand9IfNeeded(bag) {
  if (!bag) return { bag: getDefaultTemplates(), changed: false };

  let changed = false;
  let notifyUntouched = false;
  let notifyCustomKept = false;
  const newBag = { ...bag };

  // ALWAYS force band9 to the current preset (safe — read-only field, never user-edited).
  // This applies even if BAND9_TEMPLATE_VERSION hasn't bumped — handles any drift.
  if (!isCurrentBand9(newBag.band9)) {
    newBag.band9 = BAND9_TEMPLATE;
    changed = true;
  }

  // Custom field migration is gated by version bump (avoids overwriting user edits twice).
  const currentVer = parseInt(userProfile?.band9TemplateVersion || 0, 10);
  if (currentVer < BAND9_TEMPLATE_VERSION) {
    if (isLegacyBand9(newBag.custom)) {
      // Untouched — safe to update silently
      newBag.custom = BAND9_TEMPLATE;
      changed = true;
      notifyUntouched = true;
    } else if (newBag.custom && !isCurrentBand9(newBag.custom)) {
      // Customised — keep theirs, let them know they can reset
      notifyCustomKept = true;
    }
  }

  return { bag: newBag, changed, notifyUntouched, notifyCustomKept };
}

function isCurrentBand9(t) {
  if (!t) return false;
  return ['intro','bp1','bp2','concl'].every(f => (t[f] || '') === (BAND9_TEMPLATE[f] || ''));
}



// Migrate legacy single-template state to new shape + apply Band 9 version migration
function getTemplatesBag() {
  // Cloud mode
  if (userProfile) {
    if (userProfile.templates) {
      // Apply Band 9 version migration if needed
      const migrated = migrateBand9IfNeeded(userProfile.templates);
      if (migrated.changed) {
        userProfile.templates = migrated.bag;
        userProfile.band9TemplateVersion = BAND9_TEMPLATE_VERSION;
        saveAll();  // persist the migration
        if (migrated.notifyUntouched || migrated.notifyCustomKept) {
          // Defer toast to next tick so it doesn't fire during init render
          setTimeout(() => {
            if (migrated.notifyUntouched) {
              toast('Band 9 template updated — examples in both body paragraphs + a personal conclusion. ✓');
            } else if (migrated.notifyCustomKept) {
              toast('Your custom template was kept as-is. Tap "Reset to Band 9" to use the new improved version.');
            }
          }, 1500);
        }
      }
      return userProfile.templates;
    }
    // Legacy: a single template field exists from older versions
    if (userProfile.template) {
      const bag = getDefaultTemplates();
      bag.custom = userProfile.template;  // promote their edited template to "custom"
      bag.default = 'custom';
      userProfile.templates = bag;
      userProfile.band9TemplateVersion = BAND9_TEMPLATE_VERSION;
      return bag;
    }
    return getDefaultTemplates();
  }
  // Offline mode
  const raw = safeLSGet('ipt_templates');
  if (raw) {
    try {
      const bag = JSON.parse(raw);
      // Apply migration in offline mode too
      const ver = parseInt(safeLSGet('ipt_band9_v') || '1', 10);
      if (ver < BAND9_TEMPLATE_VERSION) {
        const migrated = migrateBand9IfNeeded(bag);
        if (migrated.changed) {
          safeLSSet('ipt_templates', JSON.stringify(migrated.bag));
          safeLSSet('ipt_band9_v', String(BAND9_TEMPLATE_VERSION));
          return migrated.bag;
        }
        safeLSSet('ipt_band9_v', String(BAND9_TEMPLATE_VERSION));
      }
      return bag;
    } catch (e) {}
  }
  // Migrate from legacy local key
  const legacy = safeLSGet('ipt_template');
  if (legacy) {
    try {
      const bag = getDefaultTemplates();
      bag.custom = JSON.parse(legacy);
      bag.default = 'custom';
      return bag;
    } catch (e) {}
  }
  return getDefaultTemplates();
}

// Get the right template for a given essay
// essay.templateChoice can be: undefined/'default' (use the user's default), 'band6', 'band9', or 'custom'
function getTemplateForEssay(essay) {
  const bag = getTemplatesBag();
  let key = essay && essay.templateChoice;
  if (!key || key === 'default') key = bag.default || 'band9';
  return bag[key] || bag.band9 || BAND9_TEMPLATE;
}

// Resolve which template KEY ('band6' | 'band9' | 'custom') an essay actually uses
function getTemplateKeyForEssay(essay) {
  const bag = getTemplatesBag();
  let key = essay && essay.templateChoice;
  if (!key || key === 'default') key = bag.default || 'band9';
  // Treat 'custom' as Band 9-flavoured for labelling (it's seeded from Band 9 and edited by user)
  return key;
}

// Pretty label for the template tier — used in PDF headers / cover
// Returns "Band 6", "Band 9" (custom counts as Band 9 since it's derived from Band 9)
function templateTierLabel(key) {
  if (key === 'band6') return 'Band 6';
  return 'Band 9';
}

// Label for the default — used by cover & TOC headers
function defaultTemplateTierLabel() {
  const bag = getTemplatesBag();
  return templateTierLabel(bag.default || 'band9');
}

// Save the templates bag (used when user edits "custom" or changes default)
async function saveTemplatesBag(bag) {
  if (offlineMode || !currentUser) {
    safeLSSet('ipt_templates', JSON.stringify(bag));
    return;
  }
  userProfile.templates = bag;
  queueSync();
}

// ============================================================
//  STATE
// ============================================================
// (state variables are declared higher up in the AUTH section now)

function saveAll() {
  // In cloud mode: queue a debounced Firestore sync
  // In offline mode: write to localStorage
  queueSync();
}
function uid() { return 'e' + Date.now() + Math.random().toString(36).slice(2, 6); }

// Safe localStorage wrappers — setItem throws in Safari private mode / at quota.
// These never throw; they log and continue so the app keeps working.
function safeLSSet(key, value) {
  try {
    practiceStorage.setItem(key, value);
    return true;
  } catch (e) {
    console.warn('localStorage write failed (private mode or quota?):', key, e.name);
    return false;
  }
}
function safeLSGet(key) {
  try {
    return practiceStorage.getItem(key);
  } catch (e) {
    console.warn('localStorage read failed:', key, e.name);
    return null;
  }
}
function safeLSRemove(key) {
  try {
    practiceStorage.removeItem(key);
  } catch (e) { /* ignore */ }
}

const workspaceLoadingMessages = [
  'Setting up your practice space...',
  'Bringing your latest progress into view...',
  "Preparing today's writing practice...",
  'Loading your tools and saved work...'
];
let workspaceLoadingTimer = null;
let workspaceLoadingIndex = 0;

function showLoading(on, context = 'workspace'){
  const el = document.getElementById('loadingVeil');
  if (!el) return;
  const scoring = on && context === 'scoring';
  el.classList.toggle('hidden', !on);
  el.classList.toggle('ipt-assessment', scoring);
  const logo = document.getElementById('loadingBrandLogo');
  if (logo) logo.classList.toggle('hidden', !scoring);
  if (workspaceLoadingTimer) {
    clearInterval(workspaceLoadingTimer);
    workspaceLoadingTimer = null;
  }
  if (on) {
    const label = el.querySelector('span');
    if (scoring) {
      if (label) label.textContent = 'Checking your response…';
      return;
    }
    if (label) label.textContent = workspaceLoadingMessages[workspaceLoadingIndex];
    workspaceLoadingTimer = setInterval(() => {
      workspaceLoadingIndex = (workspaceLoadingIndex + 1) % workspaceLoadingMessages.length;
      const currentLabel = el.querySelector('span');
      if (currentLabel && !el.classList.contains('hidden')) {
        currentLabel.textContent = workspaceLoadingMessages[workspaceLoadingIndex];
      }
    }, 1800);
  }
}

// If beforeunload stashed a backup that's newer than what we loaded, offer to restore it.
function maybeOfferDraftRecovery() {
  try {
    const raw = safeLSGet('ipt_unsaved_backup');
    if (!raw) return;
    const backup = JSON.parse(raw);
    // Only offer if backup is recent (< 24h) and has essays
    if (!backup || !Array.isArray(backup.essays) || !backup.ts) {
      safeLSRemove('ipt_unsaved_backup');
      return;
    }
    const ageMs = Date.now() - backup.ts;
    if (ageMs > 24 * 60 * 60 * 1000) {
      safeLSRemove('ipt_unsaved_backup');
      return;
    }
    // Compare: does the backup differ from what we just loaded?
    const sameLength = backup.essays.length === essays.length;
    const backupStr = JSON.stringify(backup.essays);
    const loadedStr = JSON.stringify(essays);
    if (backupStr === loadedStr) {
      // No difference — backup is stale, clear it
      safeLSRemove('ipt_unsaved_backup');
      return;
    }
    // There's a meaningful difference — offer recovery
    setTimeout(async () => {
      const mins = Math.max(1, Math.round(ageMs / 60000));
      if (await portalConfirm(`You have unsaved changes from ${mins} minute(s) ago that didn't finish syncing. Restore them?`, { title:'Restore unsaved changes', confirmLabel:'Restore' })) {
        essays = backup.essays;
        if (backup.currentId) currentId = backup.currentId;
        renderList();
        if (typeof loadEssay === 'function' && currentId) loadEssay(currentId);
        queueSync();
        toast('Unsaved changes restored ✓');
      }
      safeLSRemove('ipt_unsaved_backup');
    }, 800);
  } catch (e) {
    console.warn('Draft recovery check failed:', e);
    safeLSRemove('ipt_unsaved_backup');
  }
}

function getCurrent() { return essays.find(e => e.id === currentId); }

async function checkAIStatus(){
  try {
    const r = await fetch(API_URL+'/api/health');
    const d = await r.json();
    const live = !!(d.aiConfigured ?? d.anthropicConfigured);
    ['aiStatusTag','aiStatusTag2'].forEach(id => {
      const el = document.getElementById(id);
      if(el) el.innerHTML = '<span class="dot"></span>' + (live ? 'OpenAI Live' : 'Local Mode');
    });
  } catch(e){ /* leave default */ }
}

function essayStatus(e) {
  const body = (e.intro || '') + (e.bp1 || '') + (e.bp2 || '') + (e.concl || '');
  if (!body.trim()) return 'empty';
  // count how many of the 4 paragraphs have content
  const filled = [e.intro, e.bp1, e.bp2, e.concl].filter(p => p && p.trim().length > 30).length;
  return filled === 4 ? 'written' : 'draft';
}

// ============================================================
//  LIST + FILTERS + SEARCH
// ============================================================
function setFilter(f) {
  currentFilter = f;
  document.querySelectorAll('.chip').forEach(c => c.classList.toggle('active', c.dataset.filter === f));
  renderList();
}

function renderList() {
  const list = document.getElementById('essayList');
  const q = (document.getElementById('searchInput')?.value || '').toLowerCase().trim();
  document.getElementById('essayCount').textContent = essays.length;

  // status counts
  let cWritten = 0, cDraft = 0, cEmpty = 0;
  essays.forEach(e => {
    const s = essayStatus(e);
    if (s === 'written') cWritten++;
    else if (s === 'draft') cDraft++;
    else cEmpty++;
  });
  document.getElementById('cnt-all').textContent = essays.length;
  document.getElementById('cnt-written').textContent = cWritten;
  document.getElementById('cnt-draft').textContent = cDraft;
  document.getElementById('cnt-empty').textContent = cEmpty;
  const progressDoneEl = document.getElementById('progressDone');
  if (progressDoneEl) progressDoneEl.textContent = cWritten;
  const progressTotalEl = document.getElementById('progressTotal');
  if (progressTotalEl) progressTotalEl.textContent = essays.length;
  const progressFillEl = document.getElementById('progressFill');
  if (progressFillEl) progressFillEl.style.width = (essays.length ? (cWritten / essays.length * 100) : 0) + '%';

  let filtered = essays.map((e, i) => ({ e, i }));
  if (currentFilter !== 'all') {
    filtered = filtered.filter(({e}) => essayStatus(e) === currentFilter);
  }
  if (q) {
    filtered = filtered.filter(({e}) =>
      (e.title || '').toLowerCase().includes(q) ||
      (e.question || '').toLowerCase().includes(q)
    );
  }

  if (filtered.length === 0) {
    list.innerHTML = '<div style="text-align:center;color:var(--ink-mute);font-size:12px;padding:24px 8px;font-style:italic;font-family:var(--serif);">No essays match this filter.</div>';
    return;
  }

  list.innerHTML = filtered.map(({e, i}) => {
    const s = essayStatus(e);
    const statusLabel = s === 'written' ? 'WRITTEN' : (s === 'draft' ? 'DRAFT' : 'EMPTY');
    const statusClass = 'status-' + s;
    const isActive = e.id === currentId;
    return `
      <div class="essay-item ${isActive ? 'active' : ''}" onclick="selectEssay('${e.id}')">
        <div class="essay-item-meta">
          <span>ESSAY ${String(i + 1).padStart(2, '0')}</span>
          ${e.badge ? `<span class="essay-item-badge" style="background: var(--accent-soft); color: var(--accent); font-size:12px; font-weight: 700; padding: 2px 6px; border-radius: 4px; margin-left: 6px; font-family: var(--sans);">${escapeHtml(e.badge)}</span>` : ''}
          <span class="essay-item-status ${statusClass}">${statusLabel}</span>
        </div>
        <div class="essay-item-title">${escapeHtml(e.title || 'Untitled')}</div>
        ${isActive ? `
          <div class="essay-item-practice-lnk" onclick="event.stopPropagation(); practiceCurrentEssay()" title="Test yourself under exam conditions">
            ✏️ Practice this essay →
          </div>
        ` : ''}
        <button class="essay-item-del" onclick="event.stopPropagation(); deleteEssay('${e.id}')" title="Delete">✕</button>
      </div>
    `;
  }).join('');
}

function addEssay() {
  const e = {
    id: uid(), title: '', question: '', explanation: '',
    pros: '', cons: '', approach: '',
    intro: '', bp1: '', bp2: '', concl: '',
    vocab: 3, seedIdeas: ''
  };
  essays.push(e);
  currentId = e.id;
  saveAll(); renderList(); loadCurrent(); renderPreview();
}

// ----- BULK IMPORT -----
function openBulkImport() {
  document.getElementById('bulkImportText').value = '';
  document.getElementById('bulkPreview').innerHTML = 'Paste topics above to see a preview.';
  document.getElementById('bulkImportBtn').disabled = true;
  document.getElementById('bulkImportBtn').textContent = 'Add 0 topics';
  document.getElementById('bulkImportModal').classList.add('show');
}
function closeBulkImport() { document.getElementById('bulkImportModal').classList.remove('show'); }

// Parse the textarea into a list of { title, question, explanation }
function parseBulkInput(text) {
  text = (text || '').trim();
  if (!text) return [];
  const topics = [];

  // Format 2: pipe-separated lines
  if (text.split('\n').some(l => l.includes('|'))) {
    text.split('\n').forEach(line => {
      line = line.trim();
      if (!line) return;
      const parts = line.split('|').map(s => s.trim());
      if (parts[0]) {
        topics.push({
          title: parts[0],
          question: parts[1] || '',
          explanation: parts[2] || ''
        });
      }
    });
    return topics;
  }

  // Format 1: blank-line-separated blocks (title + question)
  if (text.includes('\n\n')) {
    text.split(/\n\s*\n/).forEach(block => {
      const lines = block.split('\n').map(l => l.trim()).filter(Boolean);
      if (lines.length === 0) return;
      topics.push({
        title: lines[0],
        question: lines.slice(1).join(' '),
        explanation: ''
      });
    });
    return topics;
  }

  // Format 3: one title per line
  text.split('\n').forEach(line => {
    line = line.trim();
    if (line) topics.push({ title: line, question: '', explanation: '' });
  });
  return topics;
}

function updateBulkPreview() {
  const text = document.getElementById('bulkImportText').value;
  const parsed = parseBulkInput(text);
  const preview = document.getElementById('bulkPreview');
  const btn = document.getElementById('bulkImportBtn');
  if (parsed.length === 0) {
    preview.innerHTML = 'Paste topics above to see a preview.';
    btn.disabled = true;
    btn.textContent = 'Add 0 topics';
    return;
  }
  const first3 = parsed.slice(0, 3).map((t, i) =>
    `<div style="padding:6px 8px; background:var(--bg); border-radius:4px; margin:4px 0;">
      <strong>${escapeHtml(t.title || '(no title)')}</strong>
      ${t.question ? `<div style="color:var(--ink-mute); font-size:12px; margin-top:2px;">${escapeHtml(t.question.slice(0, 100))}${t.question.length > 100 ? '…' : ''}</div>` : ''}
    </div>`
  ).join('');
  preview.innerHTML = `
    <div style="font-style:normal; font-family:var(--sans); color:var(--ink);">
      <strong>${parsed.length} topic${parsed.length === 1 ? '' : 's'} detected.</strong> Preview of first ${Math.min(3, parsed.length)}:
    </div>
    ${first3}
    ${parsed.length > 3 ? `<div style="text-align:center; color:var(--ink-mute); padding:4px;">… and ${parsed.length - 3} more</div>` : ''}
  `;
  btn.disabled = false;
  btn.textContent = `Add ${parsed.length} topic${parsed.length === 1 ? '' : 's'}`;
}

async function doBulkImport() {
  const parsed = parseBulkInput(document.getElementById('bulkImportText').value);
  if (parsed.length === 0) { toast('Nothing to import', true); return; }

  // Check for duplicates against existing essays
  const existing = new Set(essays.map(e => (e.title || '').toLowerCase().trim()));
  const dupes = parsed.filter(t => existing.has((t.title || '').toLowerCase().trim()));
  if (dupes.length > 0) {
    if (!await portalConfirm(`${dupes.length} of ${parsed.length} topics have titles that already exist. Skip duplicates and add the rest?`, { title:'Duplicate topics found', confirmLabel:'Skip duplicates' })) return;
  }

  let added = 0;
  let firstAddedId = null;
  parsed.forEach(t => {
    const title = (t.title || '').trim();
    if (!title) return;
    if (existing.has(title.toLowerCase())) return;
    const e = {
      id: uid(),
      title: title,
      question: t.question || '',
      explanation: t.explanation || '',
      pros: '', cons: '', approach: '',
      intro: '', bp1: '', bp2: '', concl: '',
      vocab: 3, seedIdeas: ''
    };
    essays.push(e);
    if (!firstAddedId) firstAddedId = e.id;
    existing.add(title.toLowerCase());
    added++;
  });

  if (added > 0 && firstAddedId) currentId = firstAddedId;
  saveAll(); renderList(); loadCurrent(); renderPreview();
  closeBulkImport();
  toast(`Added ${added} new ${added === 1 ? 'topic' : 'topics'}`);
}
// ----- END BULK IMPORT -----

function selectEssay(id) {
  currentId = id;
  saveAll(); renderList(); loadCurrent(); renderPreview();
  setPortalLibraryView('edit');
}

async function deleteEssay(id) {
  if (!await portalConfirm('Delete this essay? This cannot be undone.', { title:'Delete essay', confirmLabel:'Delete essay', destructive:true })) return;
  essays = essays.filter(e => e.id !== id);
  if (currentId === id) currentId = essays.length ? essays[0].id : null;
  saveAll(); renderList(); loadCurrent(); renderPreview();
}

// ============================================================
//  EDITOR
// ============================================================
const FIELDS = ['title', 'question', 'explanation', 'pros', 'cons', 'approach', 'intro', 'bp1', 'bp2', 'concl'];
let libraryRenderedId = null;
let libraryRenderedValues = {};

function loadCurrent() {
  const e = getCurrent();
  document.getElementById('emptyState').style.display = e ? 'none' : 'block';
  document.getElementById('editor').style.display = e ? 'block' : 'none';
  if (!e) return;
  
  // Initialize and normalize state fields to strings
  const cleanField = item => {
    if (!item) return '';
    if (typeof item === 'object') return (item.text || '').trim();
    const str = String(item).trim();
    return str === '[object Object]' ? '' : str;
  };
  e.selectedReasonIds = (e.selectedReasonIds || []).map(cleanField).filter(Boolean);
  e.selectedExampleIds = (e.selectedExampleIds || []).map(cleanField).filter(Boolean);
  e.selectedSolutionIds = (e.selectedSolutionIds || []).map(cleanField).filter(Boolean);
  e.optionalContrastIds = (e.optionalContrastIds || []).map(cleanField).filter(Boolean);
  
  // Local classification fallback for old essays
  if (!e.detectedQuestionType && !e.manualQuestionTypeOverride && !e.questionType) {
    const localType = staticClassifyQuestion(e.question);
    e.detectedQuestionType = localType;
    e.questionType = localType;
    saveAll();
  }

  FIELDS.forEach(f => { document.getElementById('f_' + f).value = e[f] || ''; });
  document.getElementById('f_seedIdeas').value = e.seedIdeas || '';
  libraryRenderedId = e.id;
  libraryRenderedValues = Object.fromEntries([...FIELDS, 'seedIdeas'].map(f => [f, e[f] || '']));

  const idx = essays.findIndex(x => x.id === e.id) + 1;
  document.getElementById('bcEssayNum').textContent = 'ESSAY ' + String(idx).padStart(2, '0');
  const s = essayStatus(e);
  document.getElementById('bcStatus').textContent = s.toUpperCase();
  document.getElementById('editorTitle').textContent = e.title || 'Untitled essay';
  document.getElementById('previewEssayNum').textContent = 'ESSAY ' + String(idx).padStart(2, '0');

  // Topic banner: show the full question above the AI Writer card
  updateTopicBanner(e);

  setVocab(e.vocab || 3, true);
  updateEssayTplPills();
  updateGenerationModeUI();
  updateCounters();
  
  // Restore and render ideas picker if we have suggested ideas
  ensureSuggestedIdeas(e);
  if (e.suggestedIdeas && e.suggestedIdeas.length > 0) {
    renderIdeasPicker();
    document.getElementById('ideasPicker').classList.add('show');
  } else {
    document.getElementById('ideasPicker').classList.remove('show');
  }

  // Render sentence lists for each paragraph
  ['intro', 'bp1', 'bp2', 'concl'].forEach(p => renderSentenceList(p));
}

function saveCurrent() {
  const e = getCurrent();
  if (!e) return;
  const previousQuestion = e.question;
  const seedInput = document.getElementById('f_seedIdeas');
  const seedEdited = libraryRenderedId !== e.id || seedInput.value !== libraryRenderedValues.seedIdeas;
  [...FIELDS, 'seedIdeas'].forEach(f => {
    const input = document.getElementById('f_' + f);
    if (libraryRenderedId !== e.id || input.value !== libraryRenderedValues[f]) e[f] = input.value;
    else if (document.activeElement !== input) input.value = e[f] || '';
    libraryRenderedValues[f] = input.value;
  });
  if (seedEdited && !/(?:QUESTION TYPE|MAIN REASONS|EXAMPLES|SOLUTIONS|OPTIONAL CONTRAST):/i.test(e.seedIdeas || '')) {
    const prefs = getEssayGenerationPreferences(e);
    e.userManualIdeas = parseManualIdeas(e.seedIdeas || '');
    e.userManualIdeasRaw = e.seedIdeas || '';
    e.generationPreferences = { ...prefs, manualIdeas: e.userManualIdeas,
      ideaSource: prefs.ideaSource === 'ai' && e.userManualIdeas.length ? 'mixed' : prefs.ideaSource,
      planApproved: false };
  }
  if (previousQuestion !== e.question) {
    e.suggestedIdeas = [];
    e.suggestedIdeasQuestion = '';
    e.selectedReasonIds = []; e.selectedExampleIds = [];
    e.selectedSolutionIds = []; e.optionalContrastIds = [];
    e.detectedOptions = []; e.secondaryFeatures = [];
    if (!e.manualQuestionTypeOverride) {
      e.questionType = staticClassifyQuestion(e.question);
      e.detectedQuestionType = e.questionType;
    }
    if (e.generationPreferences) e.generationPreferences.planApproved = false;
  }
  saveAll();
  // Update breadcrumb status live
  const s = essayStatus(e);
  document.getElementById('bcStatus').textContent = s.toUpperCase();
  document.getElementById('editorTitle').textContent = e.title || 'Untitled essay';
  // Keep topic banner in sync as the user edits the question field
  updateTopicBanner(e);
  // Lightly refresh list counts
  renderList();
}

// Topic banner: shows the essay's question above the AI Writer card so the user
// can keep the prompt in view while picking ideas / writing.
function updateTopicBanner(e) {
  const banner = document.getElementById('topicBanner');
  const qEl = document.getElementById('topicBannerQuestion');
  if (!banner || !qEl) return;
  const q = (e && e.question) ? e.question.trim() : '';
  if (q) {
    qEl.textContent = q;
    banner.style.display = '';
  } else {
    banner.style.display = 'none';
  }
}

function setVocab(v, suppressSave) {
  v = parseInt(v);
  document.querySelectorAll('.vocab-pill').forEach(p => p.classList.toggle('active', parseInt(p.dataset.v) === v));
  document.getElementById('vocabLabelAux').textContent = VOCAB_LEVELS[v-1].label;
  document.getElementById('vocabDesc').textContent = VOCAB_LEVELS[v-1].desc;
  const e = getCurrent();
  if (e && !suppressSave) {
    e.vocab = v;
    if (e.generationPreferences) e.generationPreferences.vocabularyLevel = v;
    e.previewSignature = '';
    saveAll();
    renderPreview();
    renderIdeasPicker();
  }
}

function updateCounters() {
  const wordCount = s => (s || '').trim() ? (s.trim().split(/\s+/).length) : 0;
  const ch = id => document.getElementById('f_' + id)?.value || '';
  const $ = id => document.getElementById('ch_' + id);
  if ($('title')) $('title').textContent = ch('title').length + ' ch';
  if ($('question')) $('question').textContent = wordCount(ch('question')) + ' words';
  if ($('explanation')) $('explanation').textContent = wordCount(ch('explanation')) + ' words';
  if ($('intro')) $('intro').textContent = wordCount(ch('intro')) + ' words';
  if ($('bp1')) $('bp1').textContent = wordCount(ch('bp1')) + ' words';
  if ($('bp2')) $('bp2').textContent = wordCount(ch('bp2')) + ' words';
  if ($('concl')) $('concl').textContent = wordCount(ch('concl')) + ' words';
}

// ============================================================
//  HIGHLIGHTING
// ============================================================
// Phrases that mark the START of a key idea clause. The highlight runs from
// AFTER the phrase to the end of that clause (next sentence boundary).
// These match the actual phrasing AI produces from the user's template.
const KEY_IDEA_TRIGGERS = [
  // BP1 — first key idea (Band 9 style)
  /\b(one major (?:merit|advantage|benefit|cause|problem|reason)(?: of [^,.]+?)? is(?: that(?: it)?)?)\s+/i,
  // BP1 — second key idea (Band 9 style)
  /\b(another significant (?:point in favour|advantage|benefit|reason|merit|challenge|point) is(?: that(?: it)?)?)\s+/i,
  // BP2 — first demerit (Band 9 style)
  /\b(one notable (?:demerit|drawback|disadvantage|negative effect|limitation|solution|concern)(?: of [^,.]+?)? is(?: that(?: it)?)?)\s+/i,
  // BP2 — second demerit (Band 9 style)
  /\b(another (?:notable |significant |major )?(?:demerit|drawback|disadvantage|adverse consequence|limitation|negative effect|measure)(?: to be taken)? is(?: that(?: it)?)?)\s+/i,
  // Generic fallbacks (Band 9 style)
  /\b(furthermore,? another [a-z]+(?: [a-z]+)? is(?: that(?: it)?)?)\s+/i,
  /\b(additionally,? another [a-z]+(?: [a-z]+)? is(?: that(?: it)?)?)\s+/i,
  // ---- Band 6 phrasing ----
  /\b(one important (?:benefit|advantage|reason|point) (?:of [^,.]+?)?is(?: that(?: it)?)?)\s+/i,
  /\b(another key (?:advantage|benefit|reason|point) is(?: that(?: it)?)?)\s+/i,
  /\b(a major concern (?:regarding [^,.]+?)?is(?: that(?: it)?)?)\s+/i,
  /\b(this issue can result in)\s+/i,
  /\b(another (?:major )?problem is(?: that(?: it)?)?)\s+/i,
];

function highlightParagraph(text, opts = {}) {
  if (!text) return '';
  const { section } = opts; // 'intro', 'bp1', 'bp2', 'concl'
  const isConcl = section === 'concl';
  // Pre-process: if "Therefore," appears mid-line in conclusion, split it onto its own line
  if (isConcl) {
    text = text.replace(/([^\n])\s+(Therefore[,\s])/g, '$1\n$2');
  }
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  return lines.map((line) => {
    // 1. EXTRA IDEA — green pill on its own line
    if (/^\[EXTRA\s*IDEA\]/i.test(line)) {
      const rest = line.replace(/^\[EXTRA\s*IDEA\]\s*/i, '');
      return `<p class="essay-body-text extra-line"><span class="hl-extra">[EXTRA IDEA]</span> ${escapeHtml(rest.replace(/==/g, ''))}</p>`;
    }
    // 2. Therefore line in CONCLUSION — yellow + red highlight (the punchy closing sentence)
    if (isConcl && /^therefore[,\s]/i.test(line)) {
      const cleanLine = line.replace(/==/g, '');
      return `<p class="essay-body-text therefore-line"><span class="hl-red hl-yellow">${escapeHtml(cleanLine)}</span></p>`;
    }
    // 3. Regular line
    return `<p class="essay-body-text">${highlightLine(line)}</p>`;
  }).join('');
}

function highlightLine(line) {
  // If the AI already added ==markers==, honor them and skip auto-detection.
  if (/==[^=]{3,}==/.test(line)) {
    return applyInlineMarkers(line);
  }
  // Otherwise, auto-detect key idea clauses using transition phrases.
  const segments = [];
  for (const trigger of KEY_IDEA_TRIGGERS) {
    const m = trigger.exec(line);
    if (!m) continue;
    const triggerEnd = m.index + m[0].length;
    // The clause runs from triggerEnd to the EARLIEST natural break.
    // Breaks include: comma, ", which/as/leading/etc", or sentence end.
    // We require a minimum clause length (25 chars) so we don't stop too early.
    const rest = line.slice(triggerEnd);
    const minLen = 25;
    let clauseEnd = -1;
    const breakPatterns = [
      /[.!?](?=\s|$)/,                   // sentence end
      /,\s+(?:which|as|leading|but|and|so|that|when|where|while|since|because)\b/i,  // smart break
      /,\s/,                             // any comma
    ];
    // Find the EARLIEST break across all patterns (not first matching pattern)
    let earliestIdx = -1;
    for (const pat of breakPatterns) {
      const idx = rest.slice(minLen).search(pat);
      if (idx !== -1) {
        const actual = minLen + idx;
        if (earliestIdx === -1 || actual < earliestIdx) earliestIdx = actual;
      }
    }
    if (earliestIdx !== -1) clauseEnd = triggerEnd + earliestIdx;
    // No length cap — highlight the full clause up to its natural break.
    // (Puppeteer renders multi-line highlighted spans correctly.)
    if (clauseEnd === -1) {
      const sentEnd = rest.search(/[.!?](?=\s|$)/);
      clauseEnd = triggerEnd + (sentEnd !== -1 ? sentEnd : rest.length);
    }
    if (!segments.some(s => s.hl && triggerEnd < s.end && clauseEnd > s.start)) {
      segments.push({ start: triggerEnd, end: clauseEnd, hl: true });
    }
  }
  if (segments.length === 0) return escapeHtml(line);
  segments.sort((a, b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  for (const seg of segments) {
    if (seg.start > cursor) out += escapeHtml(line.slice(cursor, seg.start));
    const clauseText = line.slice(seg.start, seg.end).trim();
    if (clauseText) {
      out += `<span class="hl-yellow">${escapeHtml(clauseText)}</span>`;
    }
    const after = line.slice(seg.start, seg.end);
    const tail = after.length - after.trimEnd().length;
    if (tail > 0) out += escapeHtml(after.slice(after.trimEnd().length));
    cursor = seg.end;
  }
  if (cursor < line.length) out += escapeHtml(line.slice(cursor));
  return out;
}

function applyInlineMarkers(text) {
  const parts = text.split(/(==[^=]+==)/);
  return parts.map(part => {
    const m = part.match(/^==([^=]+)==$/);
    if (m) {
      const clause = m[1].trim();
      // Highlight the FULL clause — no length cap. The PDF renders server-side
      // via Puppeteer, which wraps multi-line highlighted spans correctly (and
      // .hl-yellow uses box-decoration-break: clone), so the old html2canvas
      // truncation — which silently DROPPED the tail of any clause over 90
      // chars — has been removed.
      return `<span class="hl-yellow">${escapeHtml(clause)}</span>`;
    }
    return escapeHtml(part);
  }).join('');
}
function escapeHtml(s) {
  return (s || '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
}

// ============================================================
//  PREVIEW + ZOOM
// ============================================================
function setZoom(z) {
  currentZoom = z;
  document.querySelectorAll('.zoom-btn').forEach(b => b.classList.toggle('active', parseFloat(b.dataset.zoom) === z));
  document.getElementById('previewWrap').style.transform = `scale(${z})`;
}

function renderPreview() {
  const e = getCurrent();
  const area = document.getElementById('previewArea');
  if (!e) {
    area.innerHTML = '<div style="text-align:center; padding:60px; color:var(--ink-mute); font-style:italic;">Select an essay to preview.</div>';
    return;
  }
  
  const validation = validateEssayConsistency(e);
  
  let validationAlertHtml = '';
  if (validation.errors.length > 0 || validation.warnings.length > 0) {
    const alerts = validation.errors.concat(validation.warnings);
    validationAlertHtml = `
      <div class="validation-alerts-box" style="background: #fff3cd; border: 1px solid #ffeeba; border-radius: 8px; padding: 12px 16px; margin: 16px auto; max-width: 800px; color: #856404; font-size: 12px; font-family: var(--sans); box-shadow: 0 2px 4px rgba(0,0,0,0.05);">
        <strong style="display: block; margin-bottom: 6px; font-size: 13px; color: #664d03;">⚠️ Review before generating</strong>
        <ul style="margin: 0; padding-left: 20px; line-height: 1.5;">
          ${alerts.map(a => `<li>${escapeHtml(a)}</li>`).join('')}
        </ul>
        <div style="margin-top: 8px; font-size:12px; font-style: italic; color: #664d03;">
          Open <strong>Review preferences &amp; plan</strong> when you are ready to generate or regenerate the essay.
        </div>
      </div>
    `;
  }
  
  area.innerHTML = validationAlertHtml + renderEssayPageHTML(e, essays.findIndex(x => x.id === e.id) + 1);
}

function renderEssayPageHTML(e, num) {
  const prosList = (e.pros || '').split('\n').map(s => s.trim()).filter(Boolean);
  const consList = (e.cons || '').split('\n').map(s => s.trim()).filter(Boolean);
  const templateKey = e.generatedTemplateKey || getTemplateKeyForEssay(e);
  const bandLabel = templateTierLabel(templateKey);
  const isIdeaGuide = EssayGenerationPolicy.containsPlanningNotes([e.intro, e.bp1, e.bp2, e.concl].filter(Boolean).join('\n')) ||
    e.generatedOutputMode === 'idea_guide';
  // Diagnostic: log once per render so we can verify the right band is being used
  console.log('[render] essay#' + num, 'templateChoice=', e.templateChoice, 'resolvedKey=', templateKey, 'bandLabel=', bandLabel);
  return `
    <div class="essay-page">
      <div class="essay-page-header">
        <span class="essay-page-header-brand">IPT Brisbane — ${isIdeaGuide ? 'Essay Planning Guide' : bandLabel + ' Target · Essay Practice'}</span>
        <span class="essay-page-header-tag">2026 Edition</span>
      </div>
      <div class="essay-num-label">ESSAY ${String(num).padStart(2, '0')}</div>
      <h2 class="essay-title">${escapeHtml(e.title || 'Untitled')}</h2>
      ${e.question ? `<div class="essay-question">${escapeHtml(e.question)}</div>` : ''}
      ${e.explanation ? `<div class="essay-topic-exp"><strong>Topic Explanation:</strong> ${escapeHtml(e.explanation)}</div>` : ''}
      ${(prosList.length || consList.length) ? `
        <table class="pros-cons-table">
          <tr><th style="width:50%;">Key Points</th><th>Counter-Points / Solutions</th></tr>
          <tr>
            <td><ul>${prosList.map(p => `<li>${escapeHtml(p)}</li>`).join('')}</ul></td>
            <td><ul>${consList.map(c => `<li>${escapeHtml(c)}</li>`).join('')}</ul></td>
          </tr>
        </table>` : ''}
      ${e.approach ? `<div class="approach-tip"><strong>APPROACH TIP:</strong> ${escapeHtml(e.approach)}</div>` : ''}
      <div class="model-essay-label">${isIdeaGuide ? 'IDEA EXPLANATIONS &amp; EXAMPLE PHRASES' : 'COMPLETE MODEL ESSAY'}</div>
      ${e.intro ? `<div class="essay-body-section-title">INTRODUCTION</div>${highlightParagraph(e.intro, { section: 'intro' })}` : ''}
      ${e.bp1 ? `<div class="essay-body-section-title">BODY PARAGRAPH 1</div>${highlightParagraph(e.bp1, { section: 'bp1' })}` : ''}
      ${e.bp2 ? `<div class="essay-body-section-title">BODY PARAGRAPH 2</div>${highlightParagraph(e.bp2, { section: 'bp2' })}` : ''}
      ${e.concl ? `<div class="essay-body-section-title">CONCLUSION</div>${highlightParagraph(e.concl, { section: 'concl' })}` : ''}
    </div>
  `;
}

function renderCoverHTML() {
  const bandLabel = defaultTemplateTierLabel();
  return `
    <div class="essay-page cover">
      <div class="cover-accent"></div>
      <div class="cover-body">
        <div class="cover-top">
          <div class="cover-logo-box">IPT</div>
          <div class="cover-tag">IELTS &amp; PTE Tutorial Brisbane</div>
        </div>
        <div class="cover-center">
          <div class="cover-edition">2026 Edition</div>
          <h1 class="cover-title">${bandLabel} Essay<br><strong>Template Guide</strong></h1>
          <div class="cover-subtitle">${essays.length} Updated Model Essays for PTE Academic &amp; IELTS Writing Success</div>
          <div class="cover-badge">Premium Essay Collection</div>
        </div>
        <div style="width:100%;">
          <div class="cover-features">
            <div class="cover-features-title">What's Inside</div>
            ✓ High-Scoring Templates<br>
            ✓ Competent-Level Vocabulary<br>
            ✓ ${bandLabel === 'Band 9' ? 'Band 9 Structures &amp; Real-World Examples' : 'Band 6 Structures &amp; Clear Examples'}<br>
            ✓ Key Ideas &amp; Explanations Highlighted
          </div>
          <div class="cover-footer">
            <div class="cover-footer-line">iptbrisbane.com.au &nbsp;·&nbsp; portal.ptepro.com.au</div>
            <div>2072 Logan Road, Upper Mount Gravatt, Brisbane, QLD</div>
            <div>© 2026 IPT Brisbane. All Rights Reserved. Personal Use Only. Not for Resale or Distribution.</div>
          </div>
        </div>
      </div>
    </div>
  `;
}
function renderTocFor(list) {
  const bandLabel = defaultTemplateTierLabel();
  return `
    <div class="essay-page">
      <div class="essay-page-header">
        <span class="essay-page-header-brand">IPT Brisbane — ${bandLabel} Essay Template Guide</span>
        <span class="essay-page-header-tag">Table of Contents</span>
      </div>
      <div class="toc-title">TABLE OF CONTENTS</div>
      <div class="toc-hint">— Click any title to jump to that essay —</div>
      <div class="toc-list">
        ${list.map((e, i) => `
          <div class="toc-row">
            <span class="toc-num">${String(i+1).padStart(2,'0')}</span>
            <span class="toc-name">${escapeHtml(e.title || 'Untitled')}</span>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

// ============================================================
//  EXPORT MENU
// ============================================================
let exportPicked = new Set();

function openExportMenu() {
  const e = getCurrent();
  const written = essays.filter(x => essayStatus(x) !== 'empty');
  document.getElementById('exportCurrentName').textContent = e ? `"${e.title || 'Untitled'}" — current essay only` : 'Select an essay first';
  document.getElementById('exportBookCount').textContent = `${written.length} essays · cover page + table of contents + every written essay`;

  // Email option label
  const emailEl = document.getElementById('emailRecipient');
  const emailOpt = document.getElementById('emailOption');
  if (offlineMode || !currentUser) {
    emailEl.textContent = 'Sign in with an email account to use this';
    emailOpt.style.opacity = '0.5';
    emailOpt.style.pointerEvents = 'none';
  } else if (!e) {
    emailEl.textContent = 'Select an essay first';
    emailOpt.style.opacity = '0.5';
    emailOpt.style.pointerEvents = 'none';
  } else if (essayStatus(e) === 'empty') {
    emailEl.textContent = 'This essay is empty — write it first';
    emailOpt.style.opacity = '0.5';
    emailOpt.style.pointerEvents = 'none';
  } else {
    emailEl.textContent = `Sending to ${currentUser.email}`;
    emailOpt.style.opacity = '1';
    emailOpt.style.pointerEvents = '';
  }

  // Email book option label
  const emailBookEl = document.getElementById('emailBookRecipient');
  const emailBookOpt = document.getElementById('emailBookOption');
  if (offlineMode || !currentUser) {
    emailBookEl.textContent = 'Sign in to email essays';
    emailBookOpt.style.opacity = '0.5';
    emailBookOpt.style.pointerEvents = 'none';
  } else if (written.length === 0) {
    emailBookEl.textContent = 'No written essays yet';
    emailBookOpt.style.opacity = '0.5';
    emailBookOpt.style.pointerEvents = 'none';
  } else {
    emailBookEl.textContent = `Sending ${written.length} essays to ${currentUser.email} (~${Math.round(written.length * 3)}s to generate)`;
    emailBookOpt.style.opacity = '1';
    emailBookOpt.style.pointerEvents = '';
  }

  // Reset picker
  document.getElementById('exportPicker').style.display = 'none';
  exportPicked = new Set();
  document.getElementById('exportModal').classList.add('show');
}
function closeExportMenu() { document.getElementById('exportModal').classList.remove('show'); }

function doExportCurrent() {
  closeExportMenu();
  downloadSingle();
}
function doExportBook() {
  closeExportMenu();
  downloadBook();
}

function getValidatedRecipientEmail() {
  if (offlineMode || !currentUser) { toast('Sign in to email essays', true); return null; }
  const email=String(userProfile?.email||currentUser.email||'').trim();
  if(!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.toLowerCase().endsWith('@ptewriting.com')){
    toast('Add your email address in Account before emailing a PDF.', true);
    openUserMenu();
    const form=document.getElementById('updateEmailForm');if(form)form.hidden=false;
    document.getElementById('accountEmailInput')?.focus();
    return null;
  }
  return email;
}

async function doEmailCurrent() {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  if (essayStatus(e) === 'empty') { toast('This essay is empty — write it first', true); return; }
  if (offlineMode || !currentUser) { toast('Sign in to email essays', true); return; }

  const recipient = getValidatedRecipientEmail("Send this essay as a PDF to");
  if (!recipient) return;

  closeExportMenu();
  toast('Sending to server for PDF render…');

  const idx = essays.findIndex(x => x.id === e.id) + 1;
  const fileName = `${(e.title || 'Essay').replace(/[^a-zA-Z0-9 _-]/g, '').slice(0, 80) || 'Essay'}.pdf`;
  const html = buildFullPdfHtml([renderEssayPageHTML(e, idx)], fileName);

  try {
    const res = await fetch(API_URL + '/api/email-essay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: recipient,
        essayTitle: e.title || `Essay ${idx}`,
        fileName: fileName,
        html: html
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Server returned ${res.status}`);
    }
    toast(`PDF emailed to ${recipient} ✓`);
  } catch (err) {
    console.error(err);
    toast('Email failed: ' + err.message, true);
  }
}

// Email the entire book (cover + TOC + all written essays) as one PDF
async function doEmailBook() {
  if (offlineMode || !currentUser) { toast('Sign in to email essays', true); return; }
  const written = essays.filter(e => essayStatus(e) !== 'empty');
  if (written.length === 0) { toast('No written essays to include in the book', true); return; }

  const recipient = getValidatedRecipientEmail(`Send the whole book (${written.length} essays + cover + table of contents) as a PDF to`);
  if (!recipient) return;

  closeExportMenu();
  await generateAndEmailBook(written, `IPT_Essay_Book_${new Date().toISOString().slice(0,10)}.pdf`, 'IPT Brisbane Essay Book', recipient);
}

// Email a custom selection of essays
async function doEmailPicked() {
  if (offlineMode || !currentUser) { toast('Sign in to email essays', true); return; }
  if (exportPicked.size === 0) { toast('Pick at least one essay first', true); return; }
  const selected = essays.filter(e => exportPicked.has(e.id));
  const recipient = getValidatedRecipientEmail(`Send ${selected.length} selected essay${selected.length === 1 ? '' : 's'} as a PDF to`);
  if (!recipient) return;
  closeExportMenu();
  await generateAndEmailBook(selected, `IPT_Essays_Selection_${new Date().toISOString().slice(0,10)}.pdf`, 'IPT Brisbane Essay Selection', recipient);
}

// Shared: build a multi-essay PDF + email it (server-side render via Puppeteer)
async function generateAndEmailBook(essayList, fileName, displayTitle, recipient) {
  const targetEmail = recipient || getValidatedRecipientEmail();
  if (!targetEmail) return;
  const t0 = Date.now();
  showProgressToast(`Preparing ${essayList.length} essays…`);
  try {
    // Build all pages as HTML (cover + TOC + essays)
    const pages = [
      renderCoverHTML(),
      renderTocFor(essayList),
      ...essayList.map((e, i) => renderEssayPageHTML(e, i + 1))
    ];
    const html = buildFullPdfHtml(pages, fileName);
    const htmlSizeKb = Math.round(html.length / 1024);

    // Send HTML to server; server renders + emails. ~3-8s for 30 essays.
    showProgressToast(`Server is rendering ${essayList.length} essays to PDF…`);
    const res = await fetch(API_URL + '/api/email-essay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        to: targetEmail,
        essayTitle: displayTitle,
        fileName: fileName,
        html: html
      })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `Server returned ${res.status}`);
    }
    const reply = await res.json().catch(() => ({}));
    const pdfSize = reply.pdfSize || 0;
    const pdfSizeStr = pdfSize >= 1024 * 1024
      ? (pdfSize / 1024 / 1024).toFixed(1) + 'MB'
      : Math.round(pdfSize / 1024) + 'KB';
    hideProgressToast();
    const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
    toast(`PDF book (${essayList.length} essays, ${pdfSizeStr}) emailed to ${targetEmail} ✓ (${elapsed}s)`);
  } catch (err) {
    console.error(err);
    hideProgressToast();
    toast('Email failed: ' + err.message, true);
  }
}

// Progress toast — a sticky toast that updates instead of disappearing
let progressToastVisible = false;
function showProgressToast(msg) {
  const t = document.getElementById('toast');
  t.innerHTML = `<span class="spinner-dark" style="border-color:rgba(255,255,255,0.3); border-top-color:#fff;"></span> ${escapeHtml(msg)}`;
  t.classList.remove('error');
  t.classList.add('show');
  clearTimeout(toastTimer);
  progressToastVisible = true;
}
function hideProgressToast() {
  if (!progressToastVisible) return;
  progressToastVisible = false;
  const t = document.getElementById('toast');
  t.classList.remove('show');
}

// Render the essay-page HTML into an A4 PDF and return base64 (no data: prefix).
// Uses html2canvas (rasterize the page node) + jsPDF (wrap image into PDF, handle multi-page).
// Render a single essay page into a canvas. Caller is responsible for cleanup.
async function rasterizeEssayPage(pageHtml, opts = {}) {
  const stage = document.createElement('div');
  stage.style.cssText = 'position:fixed; left:-99999px; top:0; width:210mm; background:#fff; z-index:-1;';
  stage.innerHTML = pageHtml;
  document.body.appendChild(stage);
  try {
    // FIX 1: Wait for web fonts to actually be loaded.
    // Without this, html2canvas captures BEFORE Fraunces/Inter finish downloading,
    // producing glyph corruption like 'd' → 'a', 'f' → 't', 'b' → 'p'.
    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (e) { /* ignore */ }
    }
    await new Promise(r => requestAnimationFrame(() => r()));
    await new Promise(r => setTimeout(r, 250));   // give fonts another beat to settle
    const pageNode = stage.querySelector('.essay-page');
    if (!pageNode) throw new Error('Essay page node not found');

    // FIX 2: Force highlight spans to have explicit padding + line-height so multi-line
    // wraps don't clip text. This is the root cause of the "missing words before highlight"
    // bug in the emailed PDF. html2canvas measures spans incorrectly when box-decoration-break
    // is used; we force inline-block-ish behaviour with explicit metrics instead.
    const highlightStyle = document.createElement('style');
    highlightStyle.id = 'rasterize-highlight-fix';
    highlightStyle.textContent = `
      .essay-page .hl-yellow,
      .essay-page .hl-orange,
      .essay-page .hl-green {
        padding: 1px 3px !important;
        line-height: 1.85 !important;
        white-space: normal !important;
        word-wrap: break-word !important;
      }
      .essay-page p, .essay-page .essay-para {
        line-height: 1.85 !important;
      }
    `;
    stage.appendChild(highlightStyle);
    await new Promise(r => requestAnimationFrame(() => r()));

    // Optionally extract bounding rectangles of selected elements, relative to the page node.
    // Returned as { selector: [{x, y, w, h} in mm] }.
    // Caller passes opts.extractRects = ['.toc-row'] etc.
    let extractedRects = null;
    if (opts.extractRects && opts.extractRects.length) {
      extractedRects = {};
      const pageRect = pageNode.getBoundingClientRect();
      // Page is rendered at 210mm wide; compute px-to-mm using actual width
      const pxPerMm = pageRect.width / 210;
      for (const sel of opts.extractRects) {
        extractedRects[sel] = [];
        pageNode.querySelectorAll(sel).forEach((node) => {
          const r = node.getBoundingClientRect();
          extractedRects[sel].push({
            x: (r.left - pageRect.left) / pxPerMm,
            y: (r.top - pageRect.top) / pxPerMm,
            w: r.width / pxPerMm,
            h: r.height / pxPerMm
          });
        });
      }
    }

    // FIX 3: scale 3 (was 2) for sharper glyph rasterization. Eliminates pixel-level
    // glyph corruption. Trade-off: ~2.25× larger canvas, ~2× larger PDF file.
    const canvas = await window.html2canvas(pageNode, {
      scale: 3,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      // Crisp text rendering — disable letter-spacing optimizations
      letterRendering: true,
      onclone: (clonedDoc) => {
        const style = clonedDoc.createElement('style');
        style.textContent = `
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          /* Force fonts on cloned doc too */
          .essay-page, .essay-page * {
            font-family: 'Inter', -apple-system, 'Segoe UI', sans-serif !important;
          }
          .essay-page h1, .essay-page h2, .essay-page h3,
          .essay-page .essay-title, .essay-page .cover-title {
            font-family: 'Fraunces', Georgia, serif !important;
          }
          /* Same highlight fix in cloned doc */
          .hl-yellow, .hl-orange, .hl-green {
            padding: 1px 3px !important;
            line-height: 1.85 !important;
          }
        `;
        clonedDoc.head.appendChild(style);
      }
    });
    if (extractedRects) return { canvas, rects: extractedRects };
    return canvas;
  } finally {
    document.body.removeChild(stage);
  }
}

// Add a single canvas as one or more A4 pages of an existing jsPDF document.
// Returns the number of PDF pages this canvas consumed.
function addCanvasToPdf(pdf, canvas, isFirstPageOfDoc) {
  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const canvasMmH = (canvas.height * pageW) / canvas.width;
  const imgData = canvas.toDataURL('image/jpeg', 0.92);

  if (!isFirstPageOfDoc) pdf.addPage();

  if (canvasMmH <= pageH + 0.5) {
    pdf.addImage(imgData, 'JPEG', 0, 0, pageW, canvasMmH);
    return 1;
  }
  // Slice into A4-height chunks
  const pxPerMm = canvas.width / pageW;
  const pageHpx = Math.floor(pageH * pxPerMm);
  let y = 0;
  let slice = 0;
  while (y < canvas.height) {
    const sliceHeight = Math.min(pageHpx, canvas.height - y);
    const sliceCanvas = document.createElement('canvas');
    sliceCanvas.width = canvas.width;
    sliceCanvas.height = sliceHeight;
    const ctx = sliceCanvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
    ctx.drawImage(canvas, 0, -y);
    const sliceData = sliceCanvas.toDataURL('image/jpeg', 0.92);
    const sliceMmH = (sliceHeight * pageW) / canvas.width;
    if (slice > 0) pdf.addPage();
    pdf.addImage(sliceData, 'JPEG', 0, 0, pageW, sliceMmH);
    y += sliceHeight;
    slice++;
  }
  return slice;
}

// Build a single-essay PDF and return base64
async function renderEssayToPdfBase64(essay, num) {
  if (!window.html2canvas || !window.jspdf) throw new Error('PDF libraries not loaded yet');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const canvas = await rasterizeEssayPage(renderEssayPageHTML(essay, num));
  addCanvasToPdf(pdf, canvas, true);
  const dataUri = pdf.output('datauristring');
  return dataUri.replace(/^data:application\/pdf;base64,/, '').replace(/^data:application\/pdf;filename=[^;]+;base64,/, '');
}

// Build a multi-essay book PDF (cover + TOC + each essay) and return base64.
// Calls onProgress(stepIndex, totalSteps, label) so the UI can show progress.
// Adds clickable hyperlinks on the TOC pointing to each essay.
async function renderBookToPdfBase64(essayList, onProgress) {
  if (!window.html2canvas || !window.jspdf) throw new Error('PDF libraries not loaded yet');
  if (!essayList || essayList.length === 0) throw new Error('No essays to include in the book');
  const { jsPDF } = window.jspdf;
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });

  const totalSteps = essayList.length + 2; // cover + TOC + N essays
  let step = 0;
  let currentPage = 0;  // 1-indexed page tracker
  const essayStartPages = [];  // essayStartPages[i] = PDF page number where essay i begins

  // Cover (page 1)
  if (onProgress) onProgress(++step, totalSteps, 'Rendering cover');
  const coverCanvas = await rasterizeEssayPage(renderCoverHTML());
  const coverPages = addCanvasToPdf(pdf, coverCanvas, true);
  currentPage += coverPages;
  coverCanvas.width = 0; coverCanvas.height = 0;

  // TOC (next pages) — extract row rectangles so we can add hyperlinks afterward
  if (onProgress) onProgress(++step, totalSteps, 'Rendering table of contents');
  const tocResult = await rasterizeEssayPage(renderTocFor(essayList), { extractRects: ['.toc-row'] });
  const tocCanvas = tocResult.canvas;
  const tocRowRects = (tocResult.rects && tocResult.rects['.toc-row']) || [];
  const tocStartPage = currentPage + 1;
  const tocPagesUsed = addCanvasToPdf(pdf, tocCanvas, false);
  currentPage += tocPagesUsed;
  tocCanvas.width = 0; tocCanvas.height = 0;

  // Each essay
  for (let i = 0; i < essayList.length; i++) {
    const e = essayList[i];
    if (onProgress) onProgress(++step, totalSteps, `Rendering essay ${i + 1} of ${essayList.length}: ${e.title || 'Untitled'}`);
    const canvas = await rasterizeEssayPage(renderEssayPageHTML(e, i + 1));
    essayStartPages[i] = currentPage + 1;  // first PDF page of this essay
    const pagesUsed = addCanvasToPdf(pdf, canvas, false);
    currentPage += pagesUsed;
    canvas.width = 0; canvas.height = 0;
    await new Promise(r => setTimeout(r, 10));
  }

  // Add hyperlinks on the TOC page(s).
  // The TOC may span multiple pages if there are many essays — but typical case is 1 page.
  // If TOC fits on one page (tocPagesUsed === 1), all rows map to page tocStartPage.
  // For simplicity we assume TOC fits on 1 page (34 essays in 2 columns fits comfortably on A4).
  if (tocRowRects.length > 0 && essayStartPages.length === tocRowRects.length) {
    pdf.setPage(tocStartPage);
    for (let i = 0; i < tocRowRects.length; i++) {
      const r = tocRowRects[i];
      const targetPage = essayStartPages[i];
      if (!targetPage) continue;
      try {
        pdf.link(r.x, r.y, r.w, r.h, { pageNumber: targetPage });
      } catch (err) {
        console.warn('Could not add TOC link for row', i, err);
      }
    }
  }

  const dataUri = pdf.output('datauristring');
  return dataUri.replace(/^data:application\/pdf;base64,/, '').replace(/^data:application\/pdf;filename=[^;]+;base64,/, '');
}

function openExportPicker() {
  // Default-select written essays
  exportPicked = new Set(essays.filter(e => essayStatus(e) !== 'empty').map(e => e.id));
  document.getElementById('exportPicker').style.display = 'block';
  renderExportPicker();
}

function renderExportPicker() {
  const list = document.getElementById('exportPickerList');
  list.innerHTML = essays.map((e, i) => {
    const s = essayStatus(e);
    const statusLabel = s === 'written' ? 'WRITTEN' : (s === 'draft' ? 'DRAFT' : 'EMPTY');
    const statusClass = 'status-' + s;
    const checked = exportPicked.has(e.id) ? 'checked' : '';
    return `
      <label class="export-pick-row">
        <input type="checkbox" ${checked} onchange="toggleExportPick('${e.id}', this.checked)">
        <span class="export-pick-num">ESSAY ${String(i+1).padStart(2,'0')}</span>
        <span class="export-pick-title">${escapeHtml(e.title || 'Untitled')}</span>
        <span class="export-pick-status ${statusClass}">${statusLabel}</span>
      </label>
    `;
  }).join('');
  updateExportPickedCount();
}

function toggleExportPick(id, checked) {
  if (checked) exportPicked.add(id);
  else exportPicked.delete(id);
  updateExportPickedCount();
}

function selectAllForExport(all) {
  exportPicked = all ? new Set(essays.map(e => e.id)) : new Set();
  renderExportPicker();
}

function selectWrittenForExport() {
  exportPicked = new Set(essays.filter(e => essayStatus(e) !== 'empty').map(e => e.id));
  renderExportPicker();
}

function updateExportPickedCount() {
  const n = exportPicked.size;
  document.getElementById('exportPickedCount').textContent = n;
  const disabled = (n === 0);
  document.getElementById('exportPickedBtn').disabled = disabled;
  const emailBtn = document.getElementById('emailPickedBtn');
  if (emailBtn) {
    // Also disable email if user isn't signed in
    emailBtn.disabled = disabled || offlineMode || !currentUser;
  }
}

function doExportPicked() {
  if (exportPicked.size === 0) return;
  const selected = essays.filter(e => exportPicked.has(e.id));
  closeExportMenu();
  if (selected.length === 1) {
    const idx = essays.findIndex(x => x.id === selected[0].id) + 1;
    openPrintWindow([renderEssayPageHTML(selected[0], idx)], `${selected[0].title || 'essay'}.pdf`);
    return;
  }
  // Multiple — include cover + TOC
  const pages = [renderCoverHTML(), renderTocFor(selected)];
  selected.forEach((e, i) => pages.push(renderEssayPageHTML(e, i + 1)));
  openPrintWindow(pages, 'IPT_Brisbane_Selection.pdf');
}

// ============================================================
//  PDF EXPORT
// ============================================================
function downloadSingle() {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  openPrintWindow([renderEssayPageHTML(e, essays.findIndex(x => x.id === e.id) + 1)], `${e.title || 'essay'}.pdf`);
}
async function downloadBook() {
  if (essays.length === 0) { toast('No essays to export', true); return; }
  const written = essays.filter(e => essayStatus(e) !== 'empty');
  if (written.length < essays.length) {
    if (!await portalConfirm(`Only ${written.length} of ${essays.length} essays have content. Export only the written ones?`, { title:'Export essay book', confirmLabel:'Export written essays' })) return;
    const pages = [renderCoverHTML(), renderTocFor(written)];
    written.forEach((e, i) => pages.push(renderEssayPageHTML(e, i + 1)));
    openPrintWindow(pages, 'IPT_Brisbane_Essay_Book.pdf');
    return;
  }
  const pages = [renderCoverHTML(), renderTocFor(essays), ...essays.map((e, i) => renderEssayPageHTML(e, i + 1))];
  openPrintWindow(pages, 'IPT_Brisbane_Essay_Book.pdf');
}
function openPrintWindow(pages, filename) {
  const w = window.open('', '_blank');
  if (!w) { toast('Pop-up blocked — please allow pop-ups', true); return; }
  w.document.write(buildFullPdfHtml(pages, filename, { withPrintScript: true }));
  w.document.close();
  toast('Opening print preview — save as PDF from there');
}

// Build a complete standalone HTML document (CSS + Google Fonts link + pages).
// Used by:
//  - openPrintWindow (browser native print → user saves as PDF)
//  - sendEssayToServerForEmail (server renders via Puppeteer → emails PDF)
// Identical HTML in both paths → identical output.
function buildFullPdfHtml(pages, filename, opts = {}) {
    let styles = '';
  try {
    for (const sheet of document.styleSheets) {
      if (sheet.href && sheet.href.includes('index.css')) {
        for (const rule of sheet.cssRules) {
          styles += rule.cssText + '\n';
        }
        break;
      }
    }
  } catch (e) {
    console.warn('Could not read index.css dynamically:', e);
  }
  const printScript = opts.withPrintScript
    ? '<script>window.addEventListener("load", () => { setTimeout(() => { window.print(); }, 400); });<\/script>'
    : '';
  return `<!DOCTYPE html>
<html><head>
<meta charset="utf-8">
<title>${escapeHtml(filename || 'Essay')}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
${styles}
body { background: #fff; -webkit-print-color-adjust: exact; print-color-adjust: exact; margin: 0; }
* { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
.essay-page { box-shadow: none; margin: 0 auto; page-break-after: always; }
.essay-page:last-child { page-break-after: auto; }
@page { size: A4; margin: 0; }
</style>
</head>
<body>
${pages.join('')}
${printScript}
</body></html>`;
}

// ============================================================
//  TEMPLATE MODAL
// ============================================================
// ============================================================
//  TEMPLATE MODAL — 3 slots (Band 6, Band 9, Custom) with default selector
// ============================================================
let currentTplTab = 'band6';

function openTemplate() {
  // Default to opening on whichever slot the user picked as default
  const bag = getTemplatesBag();
  currentTplTab = bag.default || 'band9';
  switchTemplateTab(currentTplTab);
  updateDefaultPills();
  document.getElementById('templateModal').classList.add('show');
}
function closeTemplate() { document.getElementById('templateModal').classList.remove('show'); }

function closeBand6ModeModal() {
  document.getElementById('band6ModeModal').classList.remove('show');
}

function selectBand6Mode(mode) {
  closeBand6ModeModal();
  const e = getCurrent();
  if (!e) return;
  e.band6Mode = mode;
  saveAll();
  openEssayGenerationSetup(e);
}

function switchTemplateTab(tab) {
  currentTplTab = tab;
  // Update tab visuals
  document.querySelectorAll('.tpl-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  // Load the template into the textareas
  const bag = getTemplatesBag();
  const t = bag[tab] || BAND9_TEMPLATE;
  document.getElementById('tpl_intro').value = t.intro || '';
  document.getElementById('tpl_bp1').value = t.bp1 || '';
  document.getElementById('tpl_bp2').value = t.bp2 || '';
  document.getElementById('tpl_concl').value = t.concl || '';
  document.getElementById('tpl_notes').value = t.notes || '';
  // Toggle read-only state
  const readonly = (tab !== 'custom');
  ['tpl_intro', 'tpl_bp1', 'tpl_bp2', 'tpl_concl', 'tpl_notes'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.readOnly = readonly;
      el.style.background = readonly ? 'var(--bg)' : 'var(--bg-card)';
      el.style.opacity = readonly ? '0.85' : '1';
    }
  });
  document.getElementById('tplReadonlyBanner').style.display = readonly ? 'block' : 'none';
  document.getElementById('tplCopyToCustom').style.display = readonly ? 'inline-flex' : 'none';
  document.getElementById('tplSaveBtn').style.display = readonly ? 'none' : 'inline-flex';
  const resetBtn = document.getElementById('tplResetBtn');
  if (resetBtn) resetBtn.style.display = (tab === 'custom') ? 'inline-flex' : 'none';
  updateTemplateCharCount();
}

function updateDefaultPills() {
  const bag = getTemplatesBag();
  document.querySelectorAll('.tpl-default-pill').forEach(p =>
    p.classList.toggle('active', p.dataset.tpl === (bag.default || 'band9'))
  );
}

async function setDefaultTemplate(tpl) {
  const bag = getTemplatesBag();
  bag.default = tpl;
  await saveTemplatesBag(bag);
  updateDefaultPills();
  updateTplDefaultNote();
  // Also refresh the AI Writer's "Default" pill label
  loadCurrent();
  toast(`Default template set to ${tplLabel(tpl)}`);
}

async function saveTemplate() {
  // Only "custom" is editable
  if (currentTplTab !== 'custom') {
    toast('Band 6 and Band 9 are read-only. Switch to "My Custom" to edit.', true);
    return;
  }
  const t = {
    intro: document.getElementById('tpl_intro').value.trim(),
    bp1: document.getElementById('tpl_bp1').value.trim(),
    bp2: document.getElementById('tpl_bp2').value.trim(),
    concl: document.getElementById('tpl_concl').value.trim(),
    notes: document.getElementById('tpl_notes').value.trim()
  };
  if (!t.intro || !t.bp1 || !t.bp2 || !t.concl) {
    toast('Please fill all four paragraphs', true); return;
  }
  const bag = getTemplatesBag();
  bag.custom = t;
  await saveTemplatesBag(bag);
  closeTemplate();
  toast('My Custom template saved');
}

async function copyPresetToCustom() {
  if (!await portalConfirm(`Copy ${tplLabel(currentTplTab)} into "My Custom"? Your current custom template will be overwritten.`, { title:'Replace custom template', confirmLabel:'Replace template', destructive:true })) return;
  const bag = getTemplatesBag();
  bag.custom = JSON.parse(JSON.stringify(bag[currentTplTab]));
  await saveTemplatesBag(bag);
  switchTemplateTab('custom');
  toast(`${tplLabel(currentTplTab)} copied into My Custom — you can now edit it`);
}

// Legacy reset (kept for backward compatibility, just resets Custom to Band 9)
async function resetTemplateToDefault() {
  if (!await portalConfirm('Reset My Custom template to the Band 9 preset?', { title:'Reset custom template', confirmLabel:'Reset template', destructive:true })) return;
  const bag = getTemplatesBag();
  bag.custom = JSON.parse(JSON.stringify(BAND9_TEMPLATE));
  saveTemplatesBag(bag);
  if (currentTplTab === 'custom') switchTemplateTab('custom');
}

function updateTemplateCharCount() {
  const total = ['tpl_intro', 'tpl_bp1', 'tpl_bp2', 'tpl_concl', 'tpl_notes']
    .reduce((sum, id) => sum + (document.getElementById(id)?.value.length || 0), 0);
  document.getElementById('tplCharCount').textContent = total.toLocaleString() + ' characters';
}

function tplLabel(key) {
  return ({ band6: 'Band 6', band9: 'Band 9', custom: 'My Custom', default: 'Default' })[key] || key;
}

// Per-essay template selector (in the AI Writer card)
async function setEssayTemplate(choice) {
  const e = getCurrent();
  if (!e) return;
  e.templateChoice = choice;
  if (getTemplateKeyForEssay(e) !== 'band6') e.band6Mode = 'full_essay';
  if (e.generationPreferences) e.generationPreferences.templateChoice = choice;
  e.previewSignature = '';
  saveAll();
  updateEssayTplPills();
  renderPreview();
  renderIdeasPicker();
}

function updateEssayTplPills() {
  const e = getCurrent();
  if (!e) return;
  const choice = e.templateChoice || 'default';
  document.querySelectorAll('.tpl-essay-pill').forEach(p =>
    p.classList.toggle('active', p.dataset.tpl === choice)
  );
  // Update "Using default" label
  const bag = getTemplatesBag();
  const effective = (choice === 'default') ? (bag.default || 'band9') : choice;
  document.getElementById('tplChoiceAux').textContent =
    (choice === 'default') ? `Using default (${tplLabel(effective)})` : `Override: ${tplLabel(effective)}`;
  updateTplDefaultNote();
}

function updateTplDefaultNote() {
  const bag = getTemplatesBag();
  const note = document.getElementById('tplDefaultNote');
  if (note) note.textContent = `(${tplLabel(bag.default || 'band9')})`;
}

function setGenerationMode(mode) {
  const e = getCurrent();
  if (!e) return;
  e.generationMode = mode === 'natural' ? 'natural' : 'template';
  if (e.generationPreferences) e.generationPreferences.writingStyle = e.generationMode;
  saveAll();
  updateGenerationModeUI();
  renderPreview();
}

function setGenerationModeFromFs(mode) {
  const e = getCurrent();
  if (!e) return;
  e.generationMode = mode === 'natural' ? 'natural' : 'template';
  if (e.generationPreferences) e.generationPreferences.writingStyle = e.generationMode;
  saveAll();
  updateGenerationModeUI();
}

function updateGenerationModeUI() {
  const e = getCurrent();
  if (!e) return;
  const mode = e.generationMode || 'template';
  
  const mainSelect = document.getElementById('generationModeSelect');
  if (mainSelect) {
    mainSelect.value = mode;
  }
  const labelAux = document.getElementById('generationModeAux');
  if (labelAux) {
    labelAux.textContent = mode === 'natural' ? 'Natural Band 8/9 Mode' : 'Structure Practice';
  }
  const fsSelect = document.getElementById('fsStyle');
  if (fsSelect) {
    fsSelect.value = mode;
  }
}

// ============================================================
//  AI: SUGGEST IDEAS (5 pros + 5 cons → pick 2+2)
// ============================================================
// ============================================================
// (Old globals pickedPros/pickedCons/suggestedPros/suggestedCons + parseIdeas
//  removed — replaced by pickedLeftIdeas / pickedRightIdeas / etc. defined
//  near QUESTION_TYPES at the top.)
// ============================================================

async function aiSuggestIdeas() {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  if (!e.title || !e.question) { toast('Need essay title and question first', true); return; }

  const preservedStance = e.chosenStance || (e.generationPreferences && e.generationPreferences.stance) || '';
  const generationPrefs = getEssayGenerationPreferences(e);
  const studentIdeaContext = generationPrefs.ideaSource === 'mixed' && generationPrefs.manualIdeas.length
    ? `\nSTUDENT IDEAS TO RESPECT (MIXED MODE):\n${generationPrefs.manualIdeas.map(idea => `- ${idea}`).join('\n')}\nUse these as the central starting points. Add distinct topic-specific options around them; do not replace them with generic ideas.\n`
    : '';

  if (!await consumeQuota('idea')) return;

  const vocabIdx = (e.vocab || 3) - 1;
  const vocabSpec = VOCAB_LEVELS[vocabIdx];
  const bag = getTemplatesBag();
  const effectiveTplKey = (e.templateChoice && e.templateChoice !== 'default') ? e.templateChoice : (bag.default || 'band9');
  const isBand6 = (effectiveTplKey === 'band6');

  // ---- v20.2.0 classification lock -------------------------------------
  // Priority: (1) the student's manual override, (2) the curated library
  // type stamped on seed topics, (3) a confident local pattern match.
  // Only when none of these exist is the AI allowed to classify.
  const isSeedEssay = typeof e.id === 'string' && e.id.indexOf('seed_') === 0;
  const curatedTypeRaw = e.manualQuestionTypeOverride || (isSeedEssay ? (e.questionType || '') : '');
  const curatedType = normalizeQuestionType(curatedTypeRaw);
  const localCls = classifyQuestionLocally(e.question || '');
  const lockedType = (curatedType && QUESTION_TYPES[curatedType])
    ? curatedType
    : ((localCls.confident && QUESTION_TYPES[localCls.type]) ? localCls.type : '');
  const lockedFeatures = curatedType
    ? ((e.secondaryFeatures || []).slice())
    : (localCls.confident ? (localCls.secondaryFeatures || []).slice() : []);
  const lockedCfg = lockedType ? QUESTION_TYPES[lockedType] : null;
  // -----------------------------------------------------------------------

  const picker = document.getElementById('ideasPicker');
  const body = document.getElementById('ideasPickerBody');
  picker.classList.add('show');
  body.innerHTML = '<div class="ideas-loading"><div class="spinner-dark"></div> Analyzing the question and finding ideas...</div>';

  const btn = document.getElementById('suggestIdeasBtn');
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner-dark"></span> Thinking...';

  const typeOptions = Object.keys(QUESTION_TYPES)
    .filter(key => QUESTION_TYPES[key].id === key)
    .map(key => `  "${key}" — ${QUESTION_TYPES[key].displayName}: ${QUESTION_TYPES[key].detect}`)
    .join('\n');

  const bandVocabRule = isBand6
    ? `- Use SIMPLE, PLAIN ENGLISH — the kind of words a Band 6 student already knows from everyday life.
- Stay in A2-B1 territory (CEFR). Words like "good", "important", "helpful", "hard", "easy", "save money", "stay healthy", "learn faster".
- AVOID any academic vocabulary, sophisticated phrasing, formal Latinate words, or anything a Band 7+ student would use.
- BANNED words (these are too advanced for Band 6): foster, cultivate, facilitate, enhance, mitigate, exacerbate, prioritise, optimise, leverage, harness, undermine, sustainable, comprehensive, substantial, pivotal, paramount, deleterious, multifaceted.
- Keep phrases short and direct: "saves money", "helps students learn", "makes traffic worse" — NOT "yields substantial economic benefits" or "ameliorates traffic congestion".
- A 12-year-old should be able to understand every phrase.`
    : `- Use simple Band 7-8 vocabulary students recognise from class — clear and accessible, not overly academic.
- Avoid fancy academic words students don't know — favour everyday phrasing over Latinate vocabulary.`;

  const bandHeadline = isBand6 ? 'a Band 6 IELTS/PTE essay (simple, plain English)' : 'a Band 9 IELTS/PTE essay';

  const task1Block = lockedType ? `TASK 1 — THE QUESTION TYPE IS ALREADY DETERMINED. DO NOT RE-CLASSIFY.
The verified question type for this prompt is:
  "${lockedType}" — ${lockedCfg.displayName}: ${lockedCfg.detect}
${lockedFeatures.length ? `Secondary features (verified): ${lockedFeatures.join(', ')}
` : ''}You MUST set "primaryQuestionType" to exactly "${lockedType}"${lockedFeatures.length ? ` and "secondaryFeatures" to ${JSON.stringify(lockedFeatures)}` : ''} in your JSON output. Choosing any other type is an error.
Generate ideas that fit THIS type's paragraph roles:
- Body Paragraph 1: ${lockedCfg.bp1Role}
- Body Paragraph 2: ${lockedCfg.bp2Role}` : `TASK 1 — CLASSIFY the question type. Read the question carefully and pick ONE type that best matches:

${typeOptions}

*DISAMBIGUATION RULES — APPLY IN THIS ORDER*:
1. "discuss both views/sides" → discuss_both_views (even if it also says "give your own opinion").
2. "agree or disagree" / "to what extent do you agree" → agree_disagree — NEVER problem_solution, even when the statement inside the prompt mentions problems, causes or solutions.
3. advantages + disadvantages + ("outweigh" or "your opinion") → advantages_disadvantages_opinion; without an opinion demand → advantages_disadvantages.
4. Only classify as problem_solution / cause_solution when the question ITSELF asks for problems/causes AND solutions/measures. A topic that merely mentions a problem is NOT a problem_solution question.
5. "which do you prefer" / "is it better to" with two options → two_option_preference.
6. If the question only asks for your view ("do you think…?", "should…?", "what is your opinion?") → opinion.`;

  const prompt = `You are helping a tutor at IPT Brisbane prepare ${bandHeadline}. There are TWO tasks:

═══════════════════════════════════════════════════
${task1Block}

*SPECIAL RULE FOR "MOST PRESSING PROBLEM" QUESTIONS*:
If the question prompt asks about the "most pressing problem", "most important issue", "biggest problem", "most serious global issue", or similar:
- You MUST classify it as primaryQuestionType: "single_best_option" and secondaryFeatures: ["solution_required"].
- The detectedOptions array should contain the main problem/option chosen (e.g. ["climate change"]).

*SPECIAL RULE FOR "CHOOSE ONE AREA / ASPECT TO FOCUS ON" QUESTIONS*:
If the question asks the writer to choose ONE area, aspect, or field of a broad topic and justify that choice (e.g. "Which area of climate change will you focus on and why?", "Which aspect of education would you research?"):
- You MUST classify it as primaryQuestionType: "single_best_option" and secondaryFeatures: ["focus_area"].
- The detectedOptions array MUST list 4 distinct CANDIDATE SUB-AREAS the writer could pick (these become the choice pills). For "climate change" these would be things like ["agriculture and food security", "human health", "sea-level rise", "extreme weather events"]. Each must be a real sub-area of the topic — NOT a generic impact phrase.
- This is NOT a problem/solution debate and NOT a two-sided agree/disagree essay. The writer picks ONE sub-area, explains WHY it matters (Body Paragraph 1), then gives EXAMPLES and SOLUTIONS for it (Body Paragraph 2).
- Do NOT generate two opposing columns of generic impacts. Do NOT duplicate the same idea across categories.

═══════════════════════════════════════════════════
TASK 2 — Generate high-quality, topic-specific ideas so the student can CHOOSE (they will pick only 2 per body paragraph, so give them a real menu).
You MUST generate:
- 5-6 supporting reasons (category "main_support" or "advantage") for EACH body paragraph role. For stance-based or option-based types this means 5-6 reasons FOR EACH stance side or option (tagged via "supports"/"opposes"), so whichever side the student picks they still see 5-6 reasons to choose from.
- 5-6 supporting examples (category "example"). These examples must be extremely simple, concrete, everyday, and relatable scenarios that students can easily relate to (e.g. "employees using translation apps", "students submitting homework online", "travelers taking buses in cities", "people buying groceries online"). Avoid academic, formal, or abstract examples.
- 2-3 optional contrast points (category "optional_contrast").
- HALLUCINATION BAN: every idea must be a plain, real-world point about the topic. Do NOT put statistics, studies, named organizations, named people, brands, or invented facts inside any idea.

Each idea must be represented as a JSON object with:
- id: short unique string (e.g. "city_hospitals")
- text: a concrete 3-7 word phrase (no filler)
- category: one of ["main_support", "example", "solution", "optional_contrast", "counter_point", "advantage", "disadvantage", "cause", "effect"]
- supports: array of strings representing stances or options that this idea aligns with.
- opposes: array of strings representing stances or options that this idea contradicts.
- essayTypes: array of matching essay types.
- strength: integer 1 to 5.

*RULES FOR "OPINION_ALTERNATIVES" QUESTIONS*:
If the question is classified as "opinion_alternatives":
- The "ideas" array MUST contain:
  - At least 5 supporting reasons to agree with the topic/practice (category "advantage").
  - At least 5 supporting reasons to disagree with the topic/practice (category "disadvantage").
  - At least 5 alternative actions (category "solution") representing alternative actions to take instead.
- For each reason (category "advantage" or "disadvantage"), define "supports" and "opposes" arrays using the stance choices:
  - Agreeing ideas: supports = ["strongly agree", "largely agree", "partially agree"], opposes = ["strongly disagree", "largely disagree", "partially disagree"]
  - Disagreeing ideas: supports = ["strongly disagree", "largely disagree", "partially disagree"], opposes = ["strongly agree", "largely agree", "partially agree"]
- For alternative action ideas (category "solution"), set supports array to contain all stance choices: ["strongly agree", "largely agree", "partially agree", "strongly disagree", "largely disagree", "partially disagree"].

*RELATIONSHIP PAIRING FIELD RULES*:
If the question is relation-based (problem_solution, cause_solution, cause_effect, problem_effect, causes_solutions, causes_effects) or is a "most pressing problem" single_best_option question requiring solutions:
- Each left-side idea (of category "problem", "cause", or "challenge") MUST include these extra fields:
  - pairedText: a concrete 3-7 word phrase representing the matching solution, effect, or consequence for this problem/cause.
  - pairedType: "solution", "effect", or "consequence".
  - pairedId: a unique string for the paired solution/effect/consequence.
  - supportsStance: the stance/option this pair is associated with (if any).
- If the question is about a "most pressing problem" (single_best_option + solution_required), select exactly ONE main problem as the choice, and generate 5-6 cause/challenge ideas under that problem, where each has a "pairedText" solution. Do NOT suggest multiple unrelated problems.

If the question is a "choose one area/aspect to focus on" question (single_best_option + focus_area):
- Put EXACTLY 3 candidate sub-areas in detectedOptions (these are the choice pills), e.g. ["agriculture and food security", "human health", "sea-level rise and coastal flooding"]. Each must be a real sub-area of the topic.
- For EVERY ONE of the 3 sub-areas you listed, you MUST generate BOTH of the following (do this per area — do not concentrate ideas on one area and starve the others):
  - At least 5 "main_support" ideas = REASONS this area matters / how the broad topic harms this area (Body Paragraph 1 material). Noun phrases. Example for "agriculture and food security": "droughts reduce wheat yields", "irregular rainfall ruins harvests", "rising heat lowers crop quality".
  - At least 5 "solution" ideas = EXAMPLES and practical SOLUTIONS for that area (Body Paragraph 2 material). Actionable where natural. Example for "agriculture and food security": "use drought-resistant crops", "install drip irrigation", "build local food storage".
- TAGGING IS CRITICAL: every "main_support" and "solution" idea MUST have a "supports" array containing the EXACT sub-area string from detectedOptions it belongs to (copy it verbatim, e.g. supports: ["agriculture and food security"]). Do NOT use stance words like "agree"/"left"/"right" here. Do NOT leave the supports array empty.
- This means you will produce at least 15 reasons (3 areas × 5) and at least 15 solutions (3 areas × 5), each tagged to its area. Whichever area the student picks, there MUST be at least 5 reasons and 5 solutions tagged to it.
- Do NOT generate a generic two-column impacts list and do NOT repeat the same phrase in both categories.

ESSAY DETAILS:
TITLE: ${e.title}
QUESTION: ${e.question}
${e.explanation ? `TOPIC EXPLANATION: ${e.explanation}` : ''}
${studentIdeaContext}
TEMPLATE BAND: ${isBand6 ? 'Band 6 — plain English only' : 'Band 9 — sophisticated but student-friendly'}
VOCABULARY LEVEL: ${vocabSpec.label}

═══════════════════════════════════════════════════
RULES FOR IDEAS:
- Each idea is a short phrase, 3-7 words.
- Concrete and topic-specific — NOT generic.
${bandVocabRule}
- Each idea is a distinct angle — no overlap.
- Order from strongest/most obvious to more nuanced.
- For "solution" categories or "pairedText" solutions: write ACTIONABLE items (start with a verb where natural).
- For "cause", "problem" or "challenge" categories: state them clearly as a noun phrase.

═══════════════════════════════════════════════════
RETURN ONLY A JSON OBJECT — no preamble, no markdown fences.
CRITICAL:
1. Do NOT use smart quotes (like “ or ”). Use standard straight double quotes (").
2. Do NOT write nested double quotes inside any string properties. If you want to quote a word inside a string, use single quotes (e.g. "better access to 'smart' devices").
3. Do NOT add any comments (like // or /* */) or trailing commas.
4. Ensure the JSON is 100% syntactically correct and fully complete.

Format:

{
  "primaryQuestionType": "two_option_preference",
  "secondaryFeatures": ["personal_experience_required"],
  "confidenceScore": 0.95,
  "detectedOptions": ["city living", "countryside living"],
  "explanationForDetection": "Question asks to choose between living in cities or countryside.",
  "stanceRequired": true,
  "ideas": [
    {
      "id": "city_healthcare",
      "text": "better access to hospitals and schools",
      "category": "main_support",
      "supports": ["city living"],
      "opposes": ["countryside living"],
      "essayTypes": ["two_option_preference"],
      "strength": 5,
      "pairedText": "promoting electric public transit",
      "pairedType": "solution",
      "pairedId": "transit_promo"
    }
  ]
}`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 3500,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API error ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    let text = data.content.map(c => c.text || '').join('').trim();
    let result = cleanAndParseJSON(text);
    
    if (!result.ideas || !Array.isArray(result.ideas)) {
      throw new Error('AI did not return the expected ideas format');
    }
    
    let activeType = lockedType || normalizeQuestionType(result.primaryQuestionType) || 'advantages_disadvantages';
    if (!QUESTION_TYPES[activeType]) activeType = 'advantages_disadvantages';
    const lowerQ = (e.question || '').toLowerCase();
    // Legacy keyword backstops below only apply when NO lock exists —
    // a manual override, curated seed type, or confident local match
    // must never be second-guessed by substring sniffing.
    const isMostPressing = !lockedType && (lowerQ.includes('most pressing problem') || lowerQ.includes('most important issue') || lowerQ.includes('biggest problem') || lowerQ.includes('most serious global issue') || lowerQ.includes('most serious problem'));

    // If the library preset this essay to single_best_option, that wins over the
    // AI's free classification. The AI sometimes downgrades these "choose one X
    // and justify it" prompts into a generic 2-column type, which produces the
    // wrong ideas. Honour the curated preset instead.
    const presetType = e.questionType || e.detectedQuestionType || '';
    if (!lockedType && presetType === 'single_best_option') {
      activeType = 'single_best_option';
    }

    if (isMostPressing) {
      activeType = 'single_best_option';
      if (!result.secondaryFeatures) result.secondaryFeatures = [];
      if (!result.secondaryFeatures.includes('solution_required')) {
        result.secondaryFeatures.push('solution_required');
      }
    }

    // Distinguish the two single_best_option sub-variants:
    //  - "most pressing problem": pick ONE problem, list causes + paired solutions
    //  - "focus area": pick ONE sub-area of a topic, give reasons + examples or research angles
    // The focus-area variant is signalled by "which area / aspect ... focus on".
    const isFocusArea = !lockedType && (activeType === 'single_best_option') && !isMostPressing && (
      (lowerQ.includes('area') || lowerQ.includes('aspect') || lowerQ.includes('field')) &&
      (lowerQ.includes('focus') || lowerQ.includes('choose') || lowerQ.includes('which') || lowerQ.includes('select'))
    );
    if (isFocusArea) {
      if (!result.secondaryFeatures) result.secondaryFeatures = [];
      if (!result.secondaryFeatures.includes('focus_area')) {
        result.secondaryFeatures.push('focus_area');
      }
    }

    e.detectedQuestionType = activeType;
    e.questionType = activeType;
    e.detectedOptions = result.detectedOptions || [];
    e.suggestedIdeas = result.ideas;
    e.suggestedIdeasQuestion = e.question;
    // Locked classifications carry their own verified features; the AI's
    // guesses are discarded so curated seeds stay exactly as curated.
    e.secondaryFeatures = lockedType ? lockedFeatures.slice() : (result.secondaryFeatures || []);

    // For focus-area questions, stamp each idea with a durable `area` field
    // derived from its `supports` tag (matched against the candidate areas).
    // Filtering reads this field instead of `supports`, which the idea
    // normalizer can overwrite with stance sides for main_support ideas.
    const focusAreaActive = (activeType === 'single_best_option') && e.secondaryFeatures.includes('focus_area');
    if (focusAreaActive && Array.isArray(e.suggestedIdeas)) {
      const areaOpts = (e.detectedOptions || []).map(a => (a || '').toLowerCase());
      e.suggestedIdeas.forEach(idea => {
        if (idea.area) return;
        const sup = idea.supports || [];
        let matched = '';
        for (const s of sup) {
          const sl = (s || '').toLowerCase();
          const hit = (e.detectedOptions || []).find((opt, i) => areaOpts[i].includes(sl) || sl.includes(areaOpts[i]));
          if (hit) { matched = hit; break; }
        }
        idea.area = matched || (sup.length ? sup[0] : '');
      });
    }
    
    e.chosenStance = preservedStance;
    if (e.generationPreferences) e.generationPreferences.stance = preservedStance;
    e.selectedReasonIds = [];
    e.selectedExampleIds = [];
    e.selectedSolutionIds = [];
    e.optionalContrastIds = [];
    
    const leftIdeas = result.ideas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left')));
    const rightIdeas = result.ideas.filter(i => i.category === 'example' || i.category === 'disadvantage' || i.category === 'solution' || i.category === 'effect' || (i.supports && i.supports.includes('right')));
    suggestedLeftIdeas = leftIdeas.slice(0, 5).map(i => ({
      id: i.id || '',
      text: i.text || '',
      category: i.category || 'main_support',
      pairedText: i.pairedText || i.pairedSolutionOrEffect || '',
      pairedType: i.pairedType || '',
      pairedId: i.pairedId || '',
      supportsStance: i.supportsStance || '',
      supports: i.supports || [],
      opposes: i.opposes || []
    }));
    suggestedRightIdeas = rightIdeas.slice(0, 5).map(i => ({
      id: i.id || '',
      text: i.text || '',
      category: i.category || 'example',
      pairedText: i.pairedText || i.pairedSolutionOrEffect || '',
      pairedType: i.pairedType || '',
      pairedId: i.pairedId || '',
      supportsStance: i.supportsStance || '',
      supports: i.supports || [],
      opposes: i.opposes || []
    }));
    pickedLeftIdeas = new Set();
    pickedRightIdeas = new Set();
    
    saveAll();
    renderIdeasPicker();
    return true;
  } catch (err) {
    console.error(err);
    body.innerHTML = `<div style="text-align:center; padding:16px; color:var(--accent); font-size:12px;">${escapeHtml(err.message)}</div>`;
    toast('Failed to get ideas: ' + err.message, true);
    return false;
  } finally {
    btn.disabled = false;
    btn.innerHTML = '💡 Let AI suggest ideas for me';
  }
}

function renderStanceController(e) {
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  
  if (!typeCfg.stanceRequired) {
    return '';
  }
  
  let options = [];
  if (activeType === 'two_option_preference' && e.detectedOptions && e.detectedOptions.length === 2) {
    options = [
      `${e.detectedOptions[0]} is better`,
      `${e.detectedOptions[1]} is better`
    ];
  } else if (activeType === 'discuss_both_views' && e.detectedOptions && e.detectedOptions.length === 2) {
    options = [
      `strongly support ${e.detectedOptions[0]}`,
      `strongly support ${e.detectedOptions[1]}`,
      `balanced perspective/neutral`
    ];
  } else if (activeType === 'single_best_option') {
    const opts = (e.detectedOptions && e.detectedOptions.length > 0) ? e.detectedOptions : (typeCfg.stanceOptions || []);
    const isFocusAreaQ = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
    if (isFocusAreaQ) {
      // Focus-area questions: the pill is simply the chosen sub-area, read naturally.
      options = opts.map(opt => /^focus/i.test(opt) ? opt : `Focus: ${opt}`);
    } else {
      options = opts.map(opt => opt.toLowerCase().includes('pressing problem') || opt.toLowerCase().includes('is best') ? opt : `${opt} is the most pressing problem`);
    }
  } else {
    options = typeCfg.stanceOptions || [];
  }
  
  if (options.length === 0) return '';

  const stanceHeaderLabel = (activeType === 'single_best_option' && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area'))
    ? 'Choose Your Focus Area'
    : 'Choose Your Stance';

  const pillsHtml = options.map(opt => {
    const isSelected = e.chosenStance === opt;
    return `
      <button class="stance-pill ${isSelected ? 'active' : ''}" 
              onclick="event.preventDefault(); changeChosenStance('${escapeHtml(opt)}')"
              style="padding: 6px 12px; font-size:12px; border-radius: 20px; border: 1px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; background: ${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; color: ${isSelected ? 'var(--accent-deep)' : 'var(--ink-soft)'}; font-weight: 600; cursor: pointer; transition: all 0.2s; white-space: nowrap; margin-bottom: 4px;">
        ${escapeHtml(opt)}
      </button>
    `;
  }).join('');
  
  return `
    <div class="stance-controller" style="margin-bottom: 14px;">
      <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--ink-soft); font-weight: 700; margin-bottom: 6px;">
        ${stanceHeaderLabel}
      </div>
      <div style="display: flex; flex-wrap: wrap; gap: 8px;">
        ${pillsHtml}
      </div>
    </div>
  `;
}

function renderIdeasPicker() {
  const e = getCurrent();
  if (!e) return;
  
  ensureSuggestedIdeas(e);
  revalidateSelectedIdeas(e);
  
  const activeType = getActiveQuestionType(e);
  const typeCfg = QUESTION_TYPES[activeType] || QUESTION_TYPES.advantages_disadvantages;
  const isStanceAgreement = ['opinion', 'agree_disagree', 'two_option_preference', 'opinion_alternatives'].includes(activeType);
  
  const helpEl = document.getElementById('ideasPickerHelp');
  if (helpEl) {
    if (activeType === 'single_best_option') {
      const isFocusArea = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
      if (isFocusArea) {
        helpEl.innerHTML = `Choose a focus area, then pick exactly 2 reasons and 2 examples or research angles`;
      } else {
        helpEl.innerHTML = `Choose a stance, pick exactly 2 causes/challenges`;
      }
    } else if (activeType === 'opinion_alternatives') {
      helpEl.innerHTML = `Choose a stance, pick exactly 2 supporting reasons and 2 alternative actions`;
    } else if (isStanceAgreement) {
      helpEl.innerHTML = `Choose a stance, pick exactly 2 reasons`;
    } else if (typeCfg.stanceRequired) {
      helpEl.innerHTML = `Choose a stance, pick exactly 2 left-side + 2 right-side ideas`;
    } else if (['problem_solution', 'cause_solution', 'causes_solutions'].includes(activeType)) {
      helpEl.innerHTML = `Choose exactly 2 problems/causes (solutions are auto-paired)`;
    } else if (['cause_effect', 'problem_effect', 'causes_effects'].includes(activeType)) {
      helpEl.innerHTML = `Choose exactly 2 causes/problems (effects are auto-paired)`;
    } else {
      helpEl.innerHTML = `Choose exactly 2 left-side + 2 right-side ideas`;
    }
  }

  const body = document.getElementById('ideasPickerBody');
  if (!body) return;

  // 1. Question Type status with manual override Change button
  let typeHeaderHtml = `
    <div id="typeOverrideContainer" style="background:#f0f4ff; border:1px solid #c8d4f0; border-radius:6px; padding:9px 13px; margin-bottom:12px; font-size:12px; color:#2a3a7a; display:flex; align-items:center; justify-content:space-between; gap:8px;">
      <div style="display:flex; align-items:center; gap:8px;">
        <span style="font-size:14px;">🤖</span>
        <span><strong>Question type:</strong> ${escapeHtml(typeCfg.displayName)}</span>
      </div>
      <button class="btn-change-type" onclick="event.preventDefault(); showTypeOverrideSelect(true)" style="background:var(--bg); border:1px solid #c8d4f0; color:#2a3a7a; font-weight:600; font-size:12px; cursor:pointer; padding:3px 7px; border-radius:4px; font-family:var(--sans);">Change</button>
    </div>
  `;

  // 1b. Static, deterministic explanation of what the question is asking.
  const questionExplanationHtml = buildQuestionExplanationHtml(e, activeType, typeCfg);

  // 2. Stance Selector if stance is required
  let stanceSelectorHtml = '';
  if (typeCfg.stanceRequired) {
    stanceSelectorHtml = renderStanceController(e);
  }

  // 2b. Stance gate: for stance-based types the idea lists stay hidden
  // until the student makes a deliberate choice.
  const stanceGateActive = !!typeCfg.stanceRequired && !e.chosenStance && stanceSelectorHtml !== '';
  const gateNoun = (activeType === 'single_best_option' && (e.secondaryFeatures || []).includes('focus_area'))
    ? 'focus area'
    : (activeType === 'single_best_option' ? 'option' : 'stance');

  // 3. Main columns / lists
  let listsHtml = '';
  const relationTypes = ['problem_solution', 'cause_solution', 'cause_effect', 'problem_effect', 'causes_solutions', 'causes_effects'];
  const isRel = relationTypes.includes(activeType) || activeType === 'single_best_option';

  if (activeType === 'single_best_option') {
    // Single-best-option layout
    const isFocusArea = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');

    if (isFocusArea) {
      // FOCUS-AREA layout: pick ONE sub-area (stance), then pick 2 reasons it
      // matters (BP1) and 2 examples or research angles (BP2). Ideas are filtered to the
      // chosen sub-area via their "supports" tag. No auto-pairing.
      const reasonIdeas = (e.suggestedIdeas || []).filter(i => i.category === 'main_support' || i.category === 'cause' || i.category === 'problem' || i.category === 'challenge' || i.category === 'advantage');
      const solutionIdeas = (e.suggestedIdeas || []).filter(i => i.category === 'solution' || i.category === 'example');

      // Restrict to the chosen area when one is selected.
      const areaText = (e.chosenStance || '').replace(/^focus:\s*/i, '').toLowerCase();
      const matchArea = (val) => {
        const v = (val || '').toLowerCase();
        return v && (v.includes(areaText) || areaText.includes(v));
      };
      const belongsToArea = (idea) => {
        if (!areaText) return true;
        // Prefer the durable `area` field (immune to supports clobbering).
        if (idea.area) return matchArea(idea.area);
        if (idea.supports && idea.supports.length) {
          return idea.supports.some(matchArea);
        }
        return true; // untagged ideas stay visible so the column is never empty
      };
      // Filter to the chosen area, but never leave a column unusable: if the AI
      // tagged fewer than 2 ideas to this area, fall back to showing all ideas of
      // that category so the student can always pick 2.
      let leftFiltered = reasonIdeas.filter(belongsToArea);
      let rightFiltered = solutionIdeas.filter(belongsToArea);
      const leftFellBack = areaText && leftFiltered.length < 2 && reasonIdeas.length > leftFiltered.length;
      const rightFellBack = areaText && rightFiltered.length < 2 && solutionIdeas.length > rightFiltered.length;
      if (leftFellBack) leftFiltered = reasonIdeas;
      if (rightFellBack) rightFiltered = solutionIdeas;

      const pickedReasons = e.selectedReasonIds || [];
      const pickedSolutions = e.selectedSolutionIds || [];
      const needStance = !e.chosenStance;
      const fallbackHint = `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:2px 8px 6px;">Showing all options — pick the ones that fit this area.</div>`;

      const colA = leftFiltered.length === 0
        ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">${needStance ? 'Choose a focus area above to see reasons.' : 'No reasons available — try Refresh.'}</div>`
        : (leftFellBack ? fallbackHint : '') + leftFiltered.map((idea) => {
            const isSelected = pickedReasons.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('main_support', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('');

      const colB = rightFiltered.length === 0
        ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">${needStance ? 'Choose a focus area above to see examples.' : 'No examples available — try Refresh.'}</div>`
        : (rightFellBack ? fallbackHint : '') + rightFiltered.map((idea) => {
            const isSelected = pickedSolutions.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('solution', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('');

      listsHtml = `
        <div class="ideas-cols">
          <div>
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
              Why this area matters
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
            </div>
            ${colA}
          </div>
          <div>
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
              Examples &amp; research angles
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
            </div>
            ${colB}
          </div>
        </div>
      `;
    } else {
    const { alignedIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
    const leftIdeas = alignedIdeas.filter(i => i.category === 'main_support' || i.category === 'cause' || i.category === 'problem' || i.category === 'challenge');
    const pickedReasons = e.selectedReasonIds || [];
    
    listsHtml = `
      <div class="ideas-cols">
        <!-- Left Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
            Causes / Challenges
            <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
          </div>
          ${leftIdeas.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available. Choose a stance/option.</div>` : leftIdeas.map((idea) => {
            const isSelected = pickedReasons.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('')}
        </div>
        
        <!-- Right Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
            Solutions (Auto-paired)
            <span style="margin-left:auto; display:flex; align-items:center; gap:6px;">
              <span style="font-size:12px; color:var(--ink-mute); font-weight:600;">auto-paired</span>
              <button onclick="event.preventDefault(); window.ideasEditMode = !window.ideasEditMode; renderIdeasPicker();" style="background:none; border:none; color:var(--accent); font-size:12px; font-weight:600; cursor:pointer; padding:2px 4px;">
                ${window.ideasEditMode ? 'Done' : 'Edit'}
              </button>
            </span>
          </div>
          ${leftIdeas.map((leftIdea, idx) => {
            const isSelected = pickedReasons.includes(leftIdea.text);
            const pairedVal = getPairedTextForIdea(e, leftIdea, idx);
            
            let rightContentHtml = '';
            if (window.ideasEditMode) {
              rightContentHtml = `
                <input type="text" value="${escapeHtml(pairedVal)}" onchange="updatePairedText(${idx}, this.value)" style="width:100%; font-size:12px; padding:3px 6px; border:1px solid var(--line); border-radius:4px; font-family:var(--sans); background:var(--bg); color:var(--ink);" />
              `;
            } else {
              rightContentHtml = `<div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(pairedVal)}</div>`;
            }
            
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" style="padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; opacity: ${isSelected ? 1 : 0.65}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                ${rightContentHtml}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
    }

  } else if (isStanceAgreement) {
    const isOpinionAlts = (activeType === 'opinion_alternatives');
    if (isOpinionAlts) {
      // 3-column layout: Column A (Agree Reasons), Column B (Disagree Reasons), Column C (Alternative Actions)
      const agreeReasons = e.suggestedIdeas ? e.suggestedIdeas.filter(i => i.category === 'advantage') : [];
      const disagreeReasons = e.suggestedIdeas ? e.suggestedIdeas.filter(i => i.category === 'disadvantage') : [];
      const alternativeActions = e.suggestedIdeas ? e.suggestedIdeas.filter(i => i.category === 'solution') : [];
      
      const pickedReasons = e.selectedReasonIds || [];
      const pickedSolutions = e.selectedSolutionIds || [];
      
      // Determine columns state based on stance
      const stanceLower = (e.chosenStance || '').toLowerCase();
      const isAgreeStance = e.chosenStance && ['strongly agree', 'largely agree', 'partially agree', 'agree'].some(s => stanceLower.includes(s));
      const isDisagreeStance = e.chosenStance && ['strongly disagree', 'largely disagree', 'partially disagree', 'disagree'].some(s => stanceLower.includes(s));
      
      const agreeColDisabled = e.chosenStance && !isAgreeStance;
      const disagreeColDisabled = e.chosenStance && !isDisagreeStance;
      
      listsHtml = `
        <div class="ideas-cols ideas-cols-3">
          <!-- Column A: Reasons to Agree -->
          <div class="ideas-side-col ${agreeColDisabled ? 'col-disabled' : ''}" style="${agreeColDisabled ? 'opacity: 0.35; pointer-events: none;' : ''}">
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
              Reasons to Agree
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">${isAgreeStance ? 'pick 2' : (e.chosenStance ? 'inactive' : 'pick 2')}</span>
            </div>
            ${agreeReasons.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available.</div>` : agreeReasons.map((idea) => {
              const isSelected = pickedReasons.includes(idea.text);
              return `
                <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                  <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                    ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                  </div>
                  <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
                </div>
              `;
            }).join('')}
          </div>
          
          <!-- Column B: Reasons to Disagree -->
          <div class="ideas-side-col ${disagreeColDisabled ? 'col-disabled' : ''}" style="${disagreeColDisabled ? 'opacity: 0.35; pointer-events: none;' : ''}">
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
              Reasons to Disagree
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">${isDisagreeStance ? 'pick 2' : (e.chosenStance ? 'inactive' : 'pick 2')}</span>
            </div>
            ${disagreeReasons.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available.</div>` : disagreeReasons.map((idea) => {
              const isSelected = pickedReasons.includes(idea.text);
              return `
                <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                  <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                    ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                  </div>
                  <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
                </div>
              `;
            }).join('')}
          </div>
          
          <!-- Column C: Alternative Actions -->
          <div>
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">C</span>
              Alternative Actions
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
            </div>
            ${alternativeActions.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No alternative actions.</div>` : alternativeActions.map((idea) => {
              const isSelected = pickedSolutions.includes(idea.text);
              return `
                <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                  <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                    ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                  </div>
                  <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    } else {
      // Stance-based layout (2-column: reasons and optional contrast)
      const { alignedIdeas, optionalContrastIdeas } = filterIdeasForStance(activeType, e.chosenStance, e.suggestedIdeas);
      const mainSupport = alignedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'disadvantage' || i.category === 'cause' || i.category === 'problem');
      
      const pickedReasons = e.selectedReasonIds || [];
      const pickedSecondCol = e.optionalContrastIds || [];
      const secondColIdeas = optionalContrastIdeas;
      const secondColLabel = 'Optional Contrast';
      const secondColCategory = 'optional_contrast';
      const secondColLimit = 1;
      
      listsHtml = `
        <div class="ideas-cols">
          <!-- Main reasons -->
          <div>
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
              Supporting Reasons
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
            </div>
            ${mainSupport.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No supporting reasons. Choose a stance.</div>` : mainSupport.map((idea) => {
              const isSelected = pickedReasons.includes(idea.text);
              return `
                <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                  <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                    ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                  </div>
                  <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
                </div>
              `;
            }).join('')}
          </div>
          
          <!-- Second Column (Optional Contrast) -->
          <div>
            <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
              <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
              ${secondColLabel}
              <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick ${secondColLimit}</span>
            </div>
            ${secondColIdeas.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ${secondColLabel.toLowerCase()} points.</div>` : secondColIdeas.map((idea) => {
              const isSelected = pickedSecondCol.includes(idea.text);
              return `
                <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${secondColCategory}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; opacity: 0.8; transition:all 0.2s;">
                  <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                    ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                  </div>
                  <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `;
    }
    
  } else if (relationTypes.includes(activeType)) {
    // Relation-pair layout (2-column)
    const leftLabel = ['problem_solution', 'causes_solutions', 'cause_solution'].includes(activeType) ? 'Problems / Causes' : 'Causes / Problems';
    const rightLabel = ['problem_solution', 'causes_solutions', 'cause_solution'].includes(activeType) ? 'Solutions (Auto-paired)' : 'Effects (Auto-paired)';
    
    const leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || i.category === 'challenge' || (i.supports && i.supports.includes('left')));
    const pickedReasons = e.selectedReasonIds || [];
    
    listsHtml = `
      <div class="ideas-cols">
        <!-- Left Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
            ${escapeHtml(leftLabel)}
            <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
          </div>
          ${leftIdeas.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available.</div>` : leftIdeas.map((idea) => {
            const isSelected = pickedReasons.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('')}
        </div>
        
        <!-- Right Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
            ${escapeHtml(rightLabel)}
            <span style="margin-left:auto; display:flex; align-items:center; gap:6px;">
              <span style="font-size:12px; color:var(--ink-mute); font-weight:600;">auto-paired</span>
              <button onclick="event.preventDefault(); window.ideasEditMode = !window.ideasEditMode; renderIdeasPicker();" style="background:none; border:none; color:var(--accent); font-size:12px; font-weight:600; cursor:pointer; padding:2px 4px;">
                ${window.ideasEditMode ? 'Done' : 'Edit'}
              </button>
            </span>
          </div>
          ${leftIdeas.map((leftIdea, idx) => {
            const isSelected = pickedReasons.includes(leftIdea.text);
            const pairedVal = getPairedTextForIdea(e, leftIdea, idx);
            
            let rightContentHtml = '';
            if (window.ideasEditMode) {
              rightContentHtml = `
                <input type="text" value="${escapeHtml(pairedVal)}" onchange="updatePairedText(${idx}, this.value)" style="width:100%; font-size:12px; padding:3px 6px; border:1px solid var(--line); border-radius:4px; font-family:var(--sans); background:var(--bg); color:var(--ink);" />
              `;
            } else {
              rightContentHtml = `<div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(pairedVal)}</div>`;
            }
            
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" style="padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; opacity: ${isSelected ? 1 : 0.65}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                ${rightContentHtml}
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
    
  } else {
    // Normal two-column layout
    const leftLabel = typeCfg.leftLabel || 'Advantages / Benefits';
    const rightLabel = typeCfg.rightLabel || 'Disadvantages / Drawbacks';
    
    const leftIdeas = e.suggestedIdeas.filter(i => i.category === 'main_support' || i.category === 'advantage' || i.category === 'problem' || i.category === 'cause' || (i.supports && i.supports.includes('left')));
    const rightIdeas = e.suggestedIdeas.filter(i => i.category === 'example' || i.category === 'disadvantage' || i.category === 'solution' || i.category === 'effect' || (i.supports && i.supports.includes('right')));
    
    const pickedReasons = e.selectedReasonIds || [];
    const pickedRight = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution') ? (e.selectedSolutionIds || []) : (e.selectedExampleIds || []);
    const rightCategory = (activeType === 'problem_solution' || activeType === 'causes_solutions' || activeType === 'cause_solution') ? 'solution' : 'example';
    
    listsHtml = `
      <div class="ideas-cols">
        <!-- Left Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
            ${escapeHtml(leftLabel)}
            <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
          </div>
          ${leftIdeas.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available.</div>` : leftIdeas.map((idea) => {
            const isSelected = pickedReasons.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${idea.category}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('')}
        </div>
        
        <!-- Right Column -->
        <div>
          <div style="font-size:12px; text-transform:uppercase; letter-spacing:0.1em; color:var(--ink-soft); font-weight:700; margin-bottom:8px; display:flex; align-items:center; gap:6px;">
            <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
            ${escapeHtml(rightLabel)}
            <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
          </div>
          ${rightIdeas.length === 0 ? `<div style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:8px;">No ideas available.</div>` : rightIdeas.map((idea) => {
            const isSelected = pickedRight.includes(idea.text);
            return `
              <div class="idea-item ${isSelected ? 'selected' : ''}" onclick="toggleIdeaText('${rightCategory}', '${escapeHtml(idea.text)}')" style="cursor:pointer; padding:8px 10px; margin-bottom:6px; border:1px solid ${isSelected ? 'var(--accent)' : 'var(--line-soft)'}; border-radius:6px; display:flex; align-items:center; gap:8px; background:${isSelected ? 'var(--accent-soft)' : 'var(--bg)'}; transition:all 0.2s;">
                <div class="idea-checkbox" style="width:14px; height:14px; border:1.5px solid ${isSelected ? 'var(--accent)' : 'var(--line)'}; border-radius:3px; background:${isSelected ? 'var(--accent)' : 'transparent'}; display:flex; align-items:center; justify-content:center;">
                  ${isSelected ? `<span style="color:white; font-size:12px; font-weight:bold;">✓</span>` : ''}
                </div>
                <div class="idea-text" style="font-size:12px; color:var(--ink);">${escapeHtml(idea.text)}</div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  let warningsHtml = '';
  if (e.ideaValidationWarnings && e.ideaValidationWarnings.length > 0) {
    warningsHtml = e.ideaValidationWarnings.map(w => `
      <div style="background:#fff3cd; border:1px solid #ffeeba; color:#856404; padding:8px 12px; border-radius:6px; margin-top:10px; font-size:12px; font-weight:600; display:flex; align-items:center; gap:6px;">
        <span>⚠️</span>
        <span>${escapeHtml(w)}</span>
      </div>
    `).join('');
  }
  
  if (stanceGateActive) {
    listsHtml = `
      <div style="border:1.5px dashed var(--line); border-radius:8px; padding:24px 16px; text-align:center; background:var(--bg); color:var(--ink-soft); font-size:12.5px; line-height:1.6;">
        <div style="font-size:22px; margin-bottom:6px;">🧭</div>
        <strong>Step 2 — choose your ${escapeHtml(gateNoun)} above.</strong><br>
        The idea lists stay hidden until you pick, so the decision is yours — not the AI's.
      </div>`;
  }

  let errorsHtml = '';
  if (e.ideaValidationErrors && e.ideaValidationErrors.length > 0) {
    errorsHtml = e.ideaValidationErrors.map(err => `
      <div style="background:#f8d7da; border:1px solid #f5c6cb; color:#721c24; padding:8px 12px; border-radius:6px; margin-top:10px; font-size:12px; font-weight:600; display:flex; align-items:center; gap:6px;">
        <span>❌</span>
        <span>${escapeHtml(err)}</span>
      </div>
    `).join('');
  }

  let isReady = false;
  const pickedReasonsCount = (e.selectedReasonIds || []).length;
  const pickedExamplesCount = (e.selectedExampleIds || []).length;
  const pickedSolutionsCount = (e.selectedSolutionIds || []).length;
  
  if (activeType === 'single_best_option') {
    const isFocusArea = e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
    if (isFocusArea) {
      isReady = e.chosenStance && pickedReasonsCount === 2 && pickedSolutionsCount === 2 && (!e.ideaValidationErrors || e.ideaValidationErrors.length === 0);
    } else {
      isReady = e.chosenStance && pickedReasonsCount === 2;
    }
  } else if (activeType === 'opinion_alternatives') {
    isReady = e.chosenStance && pickedReasonsCount === 2 && pickedSolutionsCount === 2 && (!e.ideaValidationErrors || e.ideaValidationErrors.length === 0);
  } else if (isStanceAgreement) {
    isReady = e.chosenStance && pickedReasonsCount === 2 && (!e.ideaValidationErrors || e.ideaValidationErrors.length === 0);
  } else if (typeCfg.stanceRequired) {
    isReady = e.chosenStance && pickedReasonsCount === 2 && pickedExamplesCount === 2 && (!e.ideaValidationErrors || e.ideaValidationErrors.length === 0);
  } else if (relationTypes.includes(activeType)) {
    isReady = pickedReasonsCount === 2;
  } else {
    isReady = pickedReasonsCount === 2 && pickedExamplesCount === 2;
  }

  const isFocusAreaStatus = (activeType === 'single_best_option') && e.secondaryFeatures && e.secondaryFeatures.includes('focus_area');
  let statusText = isReady 
    ? `<strong>Ready! All required ideas selected.</strong>` 
    : isFocusAreaStatus
      ? `Choose a focus area, then select exactly 2 reasons and 2 examples or research angles.`
      : (activeType === 'single_best_option')
        ? `Pick a stance/option, then select exactly 2 causes/challenges.`
        : (activeType === 'opinion_alternatives')
          ? `Pick a stance, then select exactly 2 supporting reasons and 2 alternative actions.`
          : isStanceAgreement
            ? `Pick a stance, then select exactly 2 supporting reasons.`
            : typeCfg.stanceRequired
              ? `Pick a stance, then select 2 reasons and 2 examples.` 
              : relationTypes.includes(activeType)
                ? `Select exactly 2 causes/problems/challenges.` 
                : `Select 2 left-side and 2 right-side ideas.`;

  if (stanceGateActive) {
    errorsHtml = '';
    warningsHtml = '';
    statusText = `Pick your ${escapeHtml(gateNoun)} to reveal the ideas.`;
  }

  body.innerHTML = `
    ${typeHeaderHtml}
    ${questionExplanationHtml}
    ${stanceSelectorHtml}
    <div style="margin-top:14px; margin-bottom:14px;">
      ${listsHtml}
    </div>
    ${errorsHtml}
    ${warningsHtml}
    <div class="ideas-actions" style="margin-top:14px; display:flex; align-items:center; justify-content:space-between; gap:8px;">
      <div class="ideas-counter" style="font-size:12px; color:${isReady ? 'green' : 'var(--ink-soft)'};">${statusText}</div>
      <div style="display:flex; gap:8px;">
        <button class="ideas-refresh-btn" onclick="aiSuggestIdeas()" style="background:var(--bg); border:1px solid var(--line); color:var(--ink-soft); font-size:12px; cursor:pointer; padding:6px 12px; border-radius:6px; font-weight:600; font-family:var(--sans);">↻ Refresh</button>
        <button class="ideas-use-btn" id="ideasUseBtn" onclick="usePickerSelectedIdeas()" ${isReady ? '' : 'disabled'} style="background:${isReady ? 'var(--accent)' : 'var(--line-soft)'}; color:${isReady ? 'white' : 'var(--ink-mute)'}; border:none; font-size:12px; cursor:${isReady ? 'pointer' : 'default'}; padding:6px 14px; border-radius:6px; font-weight:600; font-family:var(--sans);">Review plan &amp; generate →</button>
      </div>
    </div>
  `;
}

// ============================================================
//  AI: WRITE FULL ESSAY
// ============================================================
async function aiWriteFullEssay(opts = {}) {
  const e = opts.essay || getCurrent();
  if (!e) { if (!opts.silent) toast('No essay selected', true); return false; }
  if (!opts.silent && !opts.confirmedSetup) {
    openEssayGenerationSetup(e);
    return false;
  }
  if (!hasApprovedEssayPlan(e)) {
    if (!opts.silent) openEssayGenerationSetup(e);
    return false;
  }
  return generateEssayFromApprovedPlan(opts);
}

async function generateEssayFromApprovedPlan(opts = {}) {
  const e = opts.essay || getCurrent();
  if (!e) { if (!opts.silent) toast('No essay selected', true); return false; }
  if (!hasApprovedEssayPlan(e)) return false;
  if (!e.title || !e.question) { if (!opts.silent) toast('Need essay title and question first', true); return false; }

  const activeType = getActiveQuestionType(e);

  const stateValidation = validateEssayStateBeforeGeneration(e);
  if (!stateValidation.valid) {
    if (!opts.silent) {
      toast('Validation failed: ' + stateValidation.errors.join(' '), true);
    }
    return false;
  }

  const bag = getTemplatesBag();
  const effectiveTplKey = (e.templateChoice && e.templateChoice !== 'default') ? e.templateChoice : (bag.default || 'band9');
  const isBand6 = (effectiveTplKey === 'band6');

  const mode = getEssayOutputMode(e) === 'idea_guide' ? 'just_phrases' : 'full_essay';
  e.band6Mode = mode;

  const hasContent = (e.intro || e.bp1 || e.bp2 || e.concl).trim().length > 0;
  if (hasContent && !opts.skipConfirm) {
    if (!await portalConfirm('This essay already has content. Overwrite it with a new AI-written essay?', { title:'Replace essay content', confirmLabel:'Generate and replace', destructive:true })) return false;
  }
  if (!await consumeQuota('essay')) return false;
  
  const template = getTemplateForEssay(e);
  const btn = opts.silent ? null : document.getElementById('aiWriteBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = mode === 'just_phrases' ? '<span class="spinner"></span> Writing explanations...' : '<span class="spinner"></span> Writing essay...';
    startWriteButtonMessages(btn);
  }

  let bp2Template = template.bp2 || '';
  const isStrong = isStrongStance(activeType, e.chosenStance);
  if (isStrong) {
    if (isBand6) {
      bp2Template = bp2Template
        .replace("On the other hand, a major concern regarding [topic] is that [negative idea 1]", "Furthermore, another key advantage of [topic] is that [positive idea 1]")
        .replace("this issue can result in [negative idea 2], including financial burden or reduced well-being", "this can lead to [positive idea 2], including financial benefits or improved well-being")
        .replace("However, with effective planning and appropriate measures, these challenges can be controlled and reduced.", "Hence, with proper implementation, these advantages can be further maximised.");
    } else {
      if (bp2Template.includes("On the other hand, one notable [demerit / negative effect / solution] is [point 1]")) {
        bp2Template = bp2Template.replace("On the other hand, one notable [demerit / negative effect / solution] is [point 1]", "Furthermore, another significant [merit / benefit / positive effect] is [point 1]");
      } else if (bp2Template.trim().startsWith("On the other hand,")) {
        bp2Template = bp2Template.replace("On the other hand,", "Furthermore,");
      } else if (bp2Template.trim().startsWith("On the other hand")) {
        bp2Template = bp2Template.replace("On the other hand", "Furthermore");
      } else if (bp2Template.trim().startsWith("However,")) {
        bp2Template = bp2Template.replace("However,", "In addition,");
      } else if (bp2Template.trim().startsWith("Conversely,")) {
        bp2Template = bp2Template.replace("Conversely,", "Furthermore,");
      }

      bp2Template = bp2Template
        .replace("illustrates this [drawback / consequence] clearly", "illustrates this [benefit / outcome] clearly")
        .replace("another [limitation / adverse consequence / measure to be taken] is [point 2]", "another [advantage / positive consequence / further point in support] is [point 2]")
        .replace("demonstrating the impact on [affected group / outcome]", "demonstrating the positive impact on [affected group / outcome]");
    }
  }

  const templateCopy = { ...template, bp2: bp2Template };
  const plan = buildStructuredEssayPlan(e);
  const generationSignature = generatePreviewSignature(e);

  try {
    const res = await fetch(API_URL + '/api/generate-essay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, template: templateCopy })
    });
    if (!res.ok) {
      const t = await res.text();
      let errDetail = '';
      try {
        const parsed = JSON.parse(t);
        if (parsed.code === 'PLAN_STANCE_CONFLICT') {
          if (e.generationPreferences) e.generationPreferences.planApproved = false;
          saveAll();
          if (!opts.silent) openEssayGenerationSetup(e);
        }
        if (parsed.details) errDetail = '\nDetails: ' + parsed.details.join(' | ');
        else if (parsed.error) errDetail = '\n' + parsed.error;
      } catch (e) {
        errDetail = `\nAPI error ${res.status}: ${t.slice(0, 300)}`;
      }
      throw new Error(errDetail || `Server failed to generate essay`);
    }
    const data = await res.json();
    if (!data.success || !data.text) {
      throw new Error(data.error || 'Server returned empty generation');
    }
    const text = data.text;
    if (generationSignature !== generatePreviewSignature(e)) {
      throw new Error('The essay preferences changed while writing. Review the updated plan before generating again.');
    }
    const format = EssayGenerationPolicy.validateFormat(plan, text);
    if (!format.ok) throw new Error(format.errors.join(' '));

    if (data.warnings && data.warnings.length > 0 && !opts.silent) {
      console.warn("Generated essay warnings:", data.warnings);
      toast("Warning: " + data.warnings[0], false);
    }

    const sections = parseEssaySections(text);
    if (!sections.intro || !sections.bp1 || !sections.bp2 || !sections.concl) {
      throw new Error('AI response was incomplete. Try again.');
    }
    e.intro = sections.intro;
    e.bp1 = sections.bp1;
    e.bp2 = sections.bp2;
    e.concl = sections.concl;
    e.previewSignature = generatePreviewSignature(e);
    e.stanceUsed = e.chosenStance || '';
    e.questionTypeUsed = getActiveQuestionType(e);
    e.ideasUsed = (e.selectedReasonIds || []).concat(e.selectedExampleIds || []).concat(e.selectedSolutionIds || []).concat(e.optionalContrastIds || []);
    e.generatedAt = new Date().toISOString();
    e.generatedOutputMode = plan.output_mode;
    e.generatedTemplateKey = plan.target_band_level;
    if (e.generationPreferences) {
      e.generationPreferences.lastGeneratedAt = e.generatedAt;
      e.generationPreferences.planApproved = true;
    }
    saveAll();
    if (!opts.silent) {
      loadCurrent(); renderPreview(); renderList();
      if (isBand6 && mode === 'just_phrases') {
        toast('Idea explanations and phrases written!');
      } else {
        toast('Essay written! Auto-extracting pros/cons next...');
        setTimeout(() => aiGenerate('all', { skipQuota: true }), 600);
      }
    }
    return true;
  } catch (err) {
    console.error(err);
    if (!opts.silent) toast('AI failed: ' + err.message, true);
    if (opts.silent) throw err;
    return false;
  } finally {
    if (btn) {
      stopWriteButtonMessages();
      btn.disabled = false;
      btn.innerHTML = 'Review preferences &amp; plan →';
    }
  }
}

// Cycling progress messages on the "Write the full essay" button so the ~15s
// wait feels responsive instead of frozen.
let writeBtnMsgTimer = null;
function startWriteButtonMessages(btn) {
  const messages = [
    'Reading the question…',
    'Planning the structure…',
    'Writing the introduction…',
    'Developing body paragraphs…',
    'Adding examples…',
    'Polishing the conclusion…'
  ];
  let i = 0;
  if (writeBtnMsgTimer) clearInterval(writeBtnMsgTimer);
  writeBtnMsgTimer = setInterval(() => {
    i = (i + 1) % messages.length;
    if (btn) btn.innerHTML = '<span class="spinner"></span> ' + messages[i];
  }, 2500);
}
function stopWriteButtonMessages() {
  if (writeBtnMsgTimer) { clearInterval(writeBtnMsgTimer); writeBtnMsgTimer = null; }
}

// ============================================================
//  FREESTYLE — quick AI essay on ANY question (not saved unless chosen)
// ============================================================
let freestyleLast = null;
let fsSuggestedLeftIdeas = [];
let fsSuggestedRightIdeas = [];
let fsSuggestedThirdIdeas = [];
let fsPickedLeftIdeas = new Set();
let fsPickedRightIdeas = new Set();
let fsPickedThirdIdeas = new Set();
let fsDetectedQuestionType = null;
let fsChosenSide = null;
let fsPickedCols = {};

function openFreestyle() {
  document.getElementById('fsQuestion').value = '';
  document.getElementById('fsResultArea').style.display = 'none';
  document.getElementById('fsResult').innerHTML = '';
  document.getElementById('fsIdeasArea').style.display = 'none';
  document.getElementById('fsIdeasArea').innerHTML = '';
  populateFreestyleLibrary();
  freestyleResetActions();
  freestyleLast = null;
  const e = getCurrent();
  const currentMode = e ? (e.generationMode || 'template') : 'template';
  const fsStyle = document.getElementById('fsStyle');
  if (fsStyle) fsStyle.value = currentMode;
  document.getElementById('freestyleModal').classList.add('show');
  setTimeout(() => { const q = document.getElementById('fsQuestion'); if (q) q.focus(); }, 50);
}

function populateFreestyleLibrary() {
  const sel = document.getElementById('fsLibrarySelect');
  if (!sel) return;
  const opts = ['<option value="">— Choose from your library —</option>'];
  essays
    .filter(e => (e.title || '').trim() && (e.question || '').trim())
    .forEach(e => { opts.push(`<option value="${e.id}">${escapeHtml(e.title)}</option>`); });
  sel.innerHTML = opts.join('');
  sel.value = '';
}

function fsPickFromLibrary(id) {
  if (!id) return;
  const e = essays.find(x => x.id === id);
  if (!e) return;
  document.getElementById('fsQuestion').value = e.question || '';
  // Match the saved essay's band where possible (custom/default → Band 9)
  const key = (typeof getTemplateKeyForEssay === 'function') ? getTemplateKeyForEssay(e) : 'band9';
  document.getElementById('fsBand').value = (key === 'band6') ? 'band6' : 'band9';
  if (e.vocab) {
    const vocabSel = document.getElementById('fsVocab');
    if (vocabSel) vocabSel.value = String(Math.min(5, Math.max(1, e.vocab)));
  }
  // If a result is already showing, clear it so the picked topic writes fresh
  if (freestyleLast) {
    document.getElementById('fsResultArea').style.display = 'none';
    document.getElementById('fsResult').innerHTML = '';
    document.getElementById('fsIdeasArea').style.display = 'none';
    document.getElementById('fsIdeasArea').innerHTML = '';
    freestyleLast = null;
    freestyleResetActions();
  }
}

function closeFreestyle() {
  document.getElementById('freestyleModal').classList.remove('show');
}

function freestyleResetActions() {
  document.getElementById('fsActions').innerHTML =
    '<button class="tb-text-btn" onclick="closeFreestyle()">Close</button>' +
    '<button class="tb-text-btn dark" id="fsWriteBtn" onclick="freestyleSuggestIdeas()">💡 Suggest Ideas</button>';
}

function freestyleReset() {
  document.getElementById('fsResultArea').style.display = 'none';
  document.getElementById('fsResult').innerHTML = '';
  document.getElementById('fsIdeasArea').style.display = 'none';
  document.getElementById('fsIdeasArea').innerHTML = '';
  freestyleLast = null;
  freestyleResetActions();
  const q = document.getElementById('fsQuestion');
  if (q) q.focus();
}

async function freestyleSuggestIdeas() {
  const question = document.getElementById('fsQuestion').value.trim();
  if (!question) { toast('Paste an essay question first', true); return; }
  if (!await consumeQuota('idea')) return;

  const band = document.getElementById('fsBand').value === 'band6' ? 'band6' : 'band9';
  const isBand6 = band === 'band6';

  // v20.2.0 — deterministic classification lock for Freestyle.
  // Canonical local types are mapped onto Freestyle's column recipes.
  const FS_CANON_TO_FSID = {
    problem_solution: 'problems_solutions',
    cause_solution: 'causes_solutions',
    cause_effect: 'causes_effects',
    problem_effect: 'causes_effects',
    advantages_disadvantages: 'advantages_disadvantages',
    advantages_disadvantages_opinion: 'advantages_disadvantages',
    advantages_disadvantages_scope: 'advantages_disadvantages',
    agree_disagree: 'agree_disagree',
    opinion: 'agree_disagree',
    discuss_both_views: 'discuss_both_views',
    positive_negative_impact: 'positive_negative_impacts',
    blessing_curse: 'positive_negative_impacts',
    two_option_preference: 'single_focus',
    opinion_alternatives: 'opinion_alternatives'
  };
  const fsLocal = classifyQuestionLocally(question);
  const fsLockedId = (fsLocal.confident && FS_CANON_TO_FSID[fsLocal.type]) ? FS_CANON_TO_FSID[fsLocal.type] : '';
  const fsLockHint = fsLockedId ? `
LOCKED TYPE — the question type has been verified as "${fsLockedId}". You MUST return exactly this questionType and generate ideas for its columns as described below. Choosing any other type is an error.
` : `
DISAMBIGUATION: "agree or disagree" → agree_disagree (NEVER a problems/solutions type, even if the statement mentions problems). Only pick a problems/causes + solutions type when the question ITSELF asks for solutions or measures.
`;
  const vocabIdx = Math.min(4, Math.max(0, (parseInt(document.getElementById('fsVocab').value, 10) || 3) - 1));
  const vocabSpec = VOCAB_LEVELS[vocabIdx];

  const btn = document.getElementById('fsWriteBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Suggesting ideas...';
  }

  const ideasArea = document.getElementById('fsIdeasArea');
  ideasArea.style.display = 'block';
  ideasArea.innerHTML = '<div class="ideas-loading" style="padding:16px; text-align:center;"><div class="spinner-dark" style="margin:0 auto 8px auto; border:3px solid var(--line); border-top-color:var(--accent); border-radius:50%; width:24px; height:24px; animation:spin 1s linear infinite;"></div>Analyzing the question and finding ideas...</div>';

  const typeOptions = Object.entries(QUESTION_TYPES)
    .filter(([key, t]) => t.id === key)
    .map(([key, t]) => `  "${key}" — ${t.detect}`)
    .join('\n');

  const bandVocabRule = isBand6
    ? `- Use SIMPLE, PLAIN ENGLISH — the kind of words a Band 6 student already knows from everyday life.
- Stay in A2-B1 territory (CEFR). Words like "good", "important", "helpful", "hard", "easy", "save money", "stay healthy", "learn faster".
- AVOID any academic vocabulary, sophisticated phrasing, formal Latinate words, or anything a Band 7+ student would use.
- BANNED words: foster, cultivate, facilitate, enhance, mitigate, exacerbate, prioritise, optimise, leverage, harness, undermine, sustainable, comprehensive, substantial, pivotal, paramount, deleterious, multifaceted.
- Keep phrases short and direct: "saves money", "helps students learn" — NOT "yields substantial economic benefits".`
    : `- Use simple Band 7-8 vocabulary students recognise from class.
- Avoid fancy academic words students don't know — favour everyday phrasing over Latinate vocabulary.`;

  const prompt = `You are helping a tutor at IPT Brisbane prepare a high-scoring ${isBand6 ? 'Band 6 (simple, plain English)' : 'Band 9'} IELTS/PTE essay. There are TWO tasks:

TASK 1 — CLASSIFY the question type. Read the question carefully and pick ONE type that best matches:
${typeOptions}
${fsLockHint}
TASK 2 — Generate ideas for the columns that match the chosen type.

For MOST types, generate 5 ideas for EACH of TWO columns (leftIdeas + rightIdeas):
- "causes_solutions": left = 5 causes, right = 5 solutions/measures. Crucially, the solution at index i in rightIdeas must address the cause at index i in leftIdeas (e.g. rightIdeas[0] is the solution to leftIdeas[0]).
- "agree_disagree": left = 5 reasons to agree, right = 5 reasons to disagree
- "problems_solutions": left = 5 problems, right = 5 solutions. Crucially, the solution at index i in rightIdeas must address the problem at index i in leftIdeas (e.g. rightIdeas[0] is the solution to leftIdeas[0]).
- "advantages_disadvantages": left = 5 advantages, right = 5 disadvantages
- "causes_effects": left = 5 causes, right = 5 effects. Crucially, the effect at index i in rightIdeas must be the consequence of the cause at index i in leftIdeas (e.g. rightIdeas[0] is the effect of leftIdeas[0]).
- "problems_benefits": left = 5 benefits, right = 5 problems
- "positive_negative_impacts": left = 5 positive impacts, right = 5 negative impacts
- "discuss_both_views": left = 5 reasons for view A, right = 5 reasons for view B

For TWO SPECIAL types, generate THREE columns (leftIdeas + rightIdeas + thirdIdeas):
- "opinion_alternatives": left = 5 reasons to AGREE with the practice, right = 5 reasons to DISAGREE, third = 5 ALTERNATIVE ACTIONS to take instead
- "single_focus": left = 5 reasons for Option A, right = 5 reasons for Option B, third = 5 supporting examples

For the "single_focus" type, the question asks the student to choose between two focus areas/options (Option A or Option B) and justify it.
For "single_focus" specifically, you MUST identify what Option A and Option B actually represent for this question, and output:
1. "optionALabel": A short, clear label for Option A (e.g. "Focus on rising sea levels" or "Governments should act").
2. "optionBLabel": A short, clear label for Option B (e.g. "Focus on extreme weather" or "Individuals should act").
Additionally, because the student will choose either Option A or Option B, the "thirdIdeas" column (supporting examples) MUST contain exactly 5 examples total:
- Exactly 2 examples that specifically and clearly support Option A (the first option).
- Exactly 2 examples that specifically and clearly support Option B (the second option).
- Exactly 1 general/neutral example that can relate to either focus or is neutral.
Do NOT make it one-sided (e.g. do NOT provide 3 examples for one side and 2 for the other side, or 4 and 1). It must be an exact 2-2-1 split, and the examples must clearly correspond to the two option labels you defined.

ESSAY DETAILS:
QUESTION: ${question}
TEMPLATE BAND: ${isBand6 ? 'Band 6' : 'Band 9'}
VOCABULARY LEVEL: ${vocabSpec.label}

RULES FOR IDEAS:
- Each idea is a short phrase, 3-7 words.
- Concrete and topic-specific — NOT generic (BAD: "it's good for society"; GOOD: "boosts career opportunities").
${bandVocabRule}
- Each idea is a distinct angle — no overlap.
- For "solution / measure / alternative action" columns: write ACTIONABLE items (start with a verb where natural).
- For "cause" or "problem" columns: state the cause/problem clearly as a noun phrase.

RETURN ONLY A JSON OBJECT — no preamble, no markdown fences. Format for TWO-column types:
{
  "questionType": "causes_solutions",
  "reasoning": "Question asks about causes and measures to improve",
  "leftIdeas": ["population growth in cities", "...", "...", "...", "..."],
  "rightIdeas": ["invest in sustainable agriculture", "...", "...", "...", "..."]
}

Format for THREE-column types (opinion_alternatives, single_focus) — INCLUDE thirdIdeas. For "single_focus", also include "optionALabel" and "optionBLabel":
{
  "questionType": "single_focus",
  "reasoning": "Select one focus area and justify it",
  "optionALabel": "Focus on rising sea levels",
  "optionBLabel": "Focus on extreme weather events",
  "leftIdeas": ["rising sea levels threaten coastal cities", "...", "...", "...", "..."],
  "rightIdeas": ["extreme weather events increasing globally", "...", "...", "...", "..."],
  "thirdIdeas": ["Miami and Bangladesh already flood regularly", "...", "...", "...", "..."]
}`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 1000,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API error ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data.content.map(c => c.text || '').join('\n').trim();
    
    let parsed;
    try {
      parsed = cleanAndParseJSON(text);
    } catch (e) {
      console.error('Failed to parse OpenAI ideas JSON:', text);
      throw new Error('Could not parse the suggested ideas. Please try again.');
    }

    fsDetectedQuestionType = fsLockedId || parsed.questionType || 'advantages_disadvantages';
    fsSuggestedLeftIdeas = parsed.leftIdeas || [];
    fsSuggestedRightIdeas = parsed.rightIdeas || [];
    fsSuggestedThirdIdeas = parsed.thirdIdeas || [];
    fsPickedLeftIdeas = new Set();
    fsPickedRightIdeas = new Set();
    fsPickedThirdIdeas = new Set();
    fsChosenSide = null;
    fsPickedCols = {};
    fsDynamicLabels = {};
    if (parsed.optionALabel) fsDynamicLabels['optionA'] = String(parsed.optionALabel).trim();
    if (parsed.optionBLabel) fsDynamicLabels['optionB'] = String(parsed.optionBLabel).trim();
    if (parsed.agreeLabel) fsDynamicLabels['agree'] = String(parsed.agreeLabel).trim();
    if (parsed.disagreeLabel) fsDynamicLabels['disagree'] = String(parsed.disagreeLabel).trim();

    renderFreestyleIdeasPicker();
  } catch (err) {
    console.error(err);
    ideasArea.innerHTML = `<div style="text-align:center; padding:16px; color:var(--bad); font-size:12px;">${escapeHtml(err.message)}</div>`;
    toast('Failed to get ideas: ' + err.message, true);
    freestyleResetActions();
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.innerHTML = '💡 Suggest Ideas';
    }
  }
}

function renderFreestyleIdeasPicker() {
  const type = QUESTION_TYPES[fsDetectedQuestionType] || QUESTION_TYPES.advantages_disadvantages;
  const area = document.getElementById('fsIdeasArea');
  if (!area) return;

  const writeBtnHtml = `<button class="tb-text-btn" onclick="closeFreestyle()">Close</button>` +
                       `<button class="tb-text-btn dark" id="fsWriteBtn" onclick="freestyleWriteWithIdeas()" disabled>Write essay</button>`;
  document.getElementById('fsActions').innerHTML = writeBtnHtml;

  if (type.pickMode === 'sided' && Array.isArray(type.columns)) {
    renderFreestyleSidedPicker(type);
    return;
  }

  // Column labels: prefer the recipe-specific pair, then any labels on the
  // type config, then the paragraph roles — never blank headers.
  const FS_COL_LABELS = {
    causes_solutions: ['Causes', 'Solutions / measures'],
    problems_solutions: ['Problems', 'Solutions'],
    agree_disagree: ['Reasons to agree', 'Reasons to disagree'],
    advantages_disadvantages: ['Advantages', 'Disadvantages'],
    causes_effects: ['Causes', 'Effects'],
    problems_benefits: ['Benefits', 'Problems']
  };
  const fsLbls = FS_COL_LABELS[fsDetectedQuestionType] ||
    [type.leftLabel || type.bp1Role || 'Column A', type.rightLabel || type.bp2Role || 'Column B'];

  area.innerHTML = `
    <div style="background:var(--accent-soft); border:1px solid var(--accent); border-radius:6px; padding:8px 12px; margin-bottom:12px; font-size:12px; color:var(--accent-deep); display:flex; align-items:center; gap:8px;">
      <span style="font-size:14px;">🤖</span>
      <span><strong>Question Type:</strong> ${escapeHtml(type.detect)}</span>
    </div>
    ${buildQuestionExplanationHtml(null, normalizeQuestionType(fsDetectedQuestionType), type)}
    <div class="ideas-cols" style="display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:12px;">
      <div>
        <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.15em; color: var(--ink-soft); font-weight: 700; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
          <span style="background:#d4ebf5; color:#2a5577; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">A</span>
          ${escapeHtml(fsLbls[0])}
        </div>
        ${fsSuggestedLeftIdeas.map((p, i) => `
          <div class="idea-item ${fsPickedLeftIdeas.has(i) ? 'selected' : ''}" onclick="toggleFreestyleIdea('left', ${i})" id="fs-left-${i}">
            <div class="idea-checkbox"></div>
            <div class="idea-text">${escapeHtml(p)}</div>
          </div>
        `).join('')}
      </div>
      <div>
        <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.15em; color: var(--ink-soft); font-weight: 700; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
          <span style="background:#f5dbd4; color:#7a4030; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">B</span>
          ${escapeHtml(fsLbls[1])}
        </div>
        ${fsSuggestedRightIdeas.map((c, i) => `
          <div class="idea-item ${fsPickedRightIdeas.has(i) ? 'selected' : ''}" onclick="toggleFreestyleIdea('right', ${i})" id="fs-right-${i}">
            <div class="idea-checkbox"></div>
            <div class="idea-text">${escapeHtml(c)}</div>
          </div>
        `).join('')}
      </div>
    </div>
    <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--line); padding-top:10px; font-size:12px;">
      <div id="fsIdeasCounter" style="font-weight:600; color:var(--ink-soft);">Pick <strong>2 from each side</strong> (4 total)</div>
      <button class="tb-text-btn" style="padding:4px 8px; font-size:12px; border:1px solid var(--line); border-radius:4px;" onclick="freestyleSuggestIdeas()">↻ Refresh Ideas</button>
    </div>
  `;
  updateFreestyleIdeasCounter();
}

function toggleFreestyleIdea(side, idx) {
  if (side === 'left') {
    if (fsPickedLeftIdeas.has(idx)) {
      fsPickedLeftIdeas.delete(idx);
    } else {
      if (fsPickedLeftIdeas.size >= 2) {
        const first = fsPickedLeftIdeas.values().next().value;
        fsPickedLeftIdeas.delete(first);
      }
      fsPickedLeftIdeas.add(idx);
    }
  } else if (side === 'right') {
    if (fsPickedRightIdeas.has(idx)) {
      fsPickedRightIdeas.delete(idx);
    } else {
      if (fsPickedRightIdeas.size >= 2) {
        const first = fsPickedRightIdeas.values().next().value;
        fsPickedRightIdeas.delete(first);
      }
      fsPickedRightIdeas.add(idx);
    }
  }

  fsSuggestedLeftIdeas.forEach((_, i) => {
    const el = document.getElementById(`fs-left-${i}`);
    if (el) {
      if (fsPickedLeftIdeas.has(i)) el.classList.add('selected');
      else el.classList.remove('selected');
    }
  });
  fsSuggestedRightIdeas.forEach((_, i) => {
    const el = document.getElementById(`fs-right-${i}`);
    if (el) {
      if (fsPickedRightIdeas.has(i)) el.classList.add('selected');
      else el.classList.remove('selected');
    }
  });

  updateFreestyleIdeasCounter();
}

function updateFreestyleIdeasCounter() {
  const type = QUESTION_TYPES[fsDetectedQuestionType] || QUESTION_TYPES.advantages_disadvantages;
  const isSided = type.pickMode === 'sided';
  const writeBtn = document.getElementById('fsWriteBtn');

  if (isSided) {
    const sideCol = type.columns.find(c => c.key === fsChosenSide);
    const fixedCol = type.columns.find(c => !c.side);
    const sidePicks = fsChosenSide ? (fsPickedCols[fsChosenSide] || new Set()) : new Set();
    const fixedPicks = fsPickedCols[fixedCol.key] || new Set();

    const sideCount = sidePicks.size;
    const fixedCount = fixedPicks.size;
    const isComplete = sideCount === 2 && fixedCount === 2;

    const labelEl = document.getElementById('fsIdeasCounter');
    if (labelEl) {
      if (!fsChosenSide) {
        labelEl.innerHTML = '👈 First, click an idea to choose your stance.';
      } else {
        const sideLabel = getFsColLabel(sideCol).replace('Reasons to ', '').replace('If you choose ', '');
        const sideColor = fsChosenSide === 'agree' || fsChosenSide === 'optionA' ? '#16803d' : '#b91c1c';
        labelEl.innerHTML = `Stance: <strong style="color:${sideColor}">${escapeHtml(sideLabel)}</strong> (reasons: ${sideCount}/2) &amp; ${escapeHtml(getFsColLabel(fixedCol))} (${fixedCount}/2)`;
      }
    }

    if (writeBtn) {
      writeBtn.disabled = !isComplete;
    }
  } else {
    const lCount = fsPickedLeftIdeas.size;
    const rCount = fsPickedRightIdeas.size;
    const isComplete = lCount === 2 && rCount === 2;

    const labelEl = document.getElementById('fsIdeasCounter');
    if (labelEl) {
      labelEl.innerHTML = `Picked: <strong>${escapeHtml(type.leftLabel)}</strong> (${lCount}/2) &amp; <strong>${escapeHtml(type.rightLabel)}</strong> (${rCount}/2)`;
      if (isComplete) {
        labelEl.classList.add('complete');
      } else {
        labelEl.classList.remove('complete');
      }
    }

    if (writeBtn) {
      writeBtn.disabled = !isComplete;
    }
  }
}

function renderFreestyleSidedPicker(type) {
  const area = document.getElementById('fsIdeasArea');
  if (!area) return;

  const cols = type.columns;
  const sideCols = cols.filter(c => c.side);
  const fixedCol = cols.find(c => !c.side);

  cols.forEach(c => {
    if (!fsPickedCols[c.key]) {
      fsPickedCols[c.key] = new Set();
    }
  });

  const palette = [
    { bg: '#d4ebf5', fg: '#2a5577' },
    { bg: '#f5dbd4', fg: '#7a4030' },
  ];
  const thirdPalette = { bg: '#d8ecd8', fg: '#2a5a3a' };

  function colHtml(col, badge, badgeColor) {
    let ideas = [];
    if (col.key === 'agree' || col.key === 'optionA') {
      ideas = fsSuggestedLeftIdeas;
    } else if (col.key === 'disagree' || col.key === 'optionB') {
      ideas = fsSuggestedRightIdeas;
    } else {
      ideas = fsSuggestedThirdIdeas;
    }

    const picks = fsPickedCols[col.key] || new Set();
    const isDisabledSide = col.side && fsChosenSide && fsChosenSide !== col.key;
    const colLabel = getFsColLabel(col);

    return `
      <div class="ideas-side-col ${isDisabledSide ? 'col-disabled' : ''}" id="fs-col-${col.key}" style="opacity:${isDisabledSide ? '0.4' : '1'}; pointer-events:${isDisabledSide ? 'none' : 'auto'};">
        <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.15em; color: var(--ink-soft); font-weight: 700; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
          <span style="background:${badgeColor.bg}; color:${badgeColor.fg}; width:18px; height:18px; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; font-size:12px; font-weight:700;">${badge}</span>
          ${escapeHtml(colLabel)}
          <span style="margin-left:auto; font-size:12px; color:var(--ink-mute); font-weight:600;">pick 2</span>
        </div>
        ${ideas.map((idea, i) => {
          let badgeHtml = '';
          if (col.key === 'examples' && fsDetectedQuestionType === 'single_focus') {
            const sideCols = cols.filter(c => c.side);
            if (sideCols.length >= 2) {
              const labelA = getFsColLabel(sideCols[0]).replace(/Reasons to/gi, '').replace(/If you choose/gi, '').replace(/living is better/gi, '').replace(/is better/gi, '').trim();
              const labelB = getFsColLabel(sideCols[1]).replace(/Reasons to/gi, '').replace(/If you choose/gi, '').replace(/living is better/gi, '').replace(/is better/gi, '').trim();
              if (i === 0 || i === 1) {
                badgeHtml = `<span style="font-size:12px; background:#d4ebf5; color:#2a5577; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:8px; display:inline-block;">for ${escapeHtml(labelA)}</span>`;
              } else if (i === 2 || i === 3) {
                badgeHtml = `<span style="font-size:12px; background:#f5dbd4; color:#7a4030; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:8px; display:inline-block;">for ${escapeHtml(labelB)}</span>`;
              } else if (i === 4) {
                badgeHtml = `<span style="font-size:12px; background:#f3f4f6; color:#4b5563; padding:2px 6px; border-radius:4px; font-weight:600; margin-left:8px; display:inline-block;">neutral</span>`;
              }
            }
          }
          return `
            <div class="idea-item ${picks.has(i) ? 'selected' : ''}" onclick="toggleFreestyleSidedIdea('${col.key}', ${i})" id="fs-sided-${col.key}-${i}">
              <div class="idea-checkbox"></div>
              <div class="idea-text" style="display:flex; align-items:center; flex-wrap:wrap; gap:4px;">
                <span>${escapeHtml(idea)}</span>
                ${badgeHtml}
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
  }

  const sideColsHtml = sideCols.map((c, i) => colHtml(c, String.fromCharCode(65 + i), palette[i])).join('');
  const fixedColHtml = colHtml(fixedCol, '+', thirdPalette);

  area.innerHTML = `
    <div style="background:var(--accent-soft); border:1px solid var(--accent); border-radius:6px; padding:8px 12px; margin-bottom:10px; font-size:12px; color:var(--accent-deep); display:flex; align-items:center; gap:8px;">
      <span style="font-size:14px;">🤖</span>
      <span><strong>Question Type:</strong> ${escapeHtml(type.detect)}</span>
    </div>
    ${buildQuestionExplanationHtml(null, normalizeQuestionType(fsDetectedQuestionType), type)}
    <div style="background:#e0f2fe; border:1px solid #7dd3fc; border-radius:6px; padding:8px 12px; margin-bottom:12px; font-size:12px; color:#0369a1; line-height:1.4;">
      <strong>👉 First, choose your stance.</strong> Click an idea in <strong>${escapeHtml(getFsColLabel(sideCols[0]))}</strong> or <strong>${escapeHtml(getFsColLabel(sideCols[1]))}</strong> to pick your stance. Then pick 2 ideas from that stance, and 2 from <strong>${escapeHtml(getFsColLabel(fixedCol))}</strong>.
    </div>
    <div class="ideas-cols" style="display:grid; grid-template-columns:1fr 1fr; gap:16px; margin-bottom:12px;">
      <div style="display:flex; flex-col; gap:16px; grid-column:span 2; display:grid; grid-template-columns:1fr 1fr; gap:16px;">
        ${sideColsHtml}
      </div>
      <div style="grid-column:span 2; margin-top:8px;">
        ${fixedColHtml}
      </div>
    </div>
    <div style="display:flex; justify-content:space-between; align-items:center; border-top:1px solid var(--line); padding-top:10px; font-size:12px;">
      <div id="fsIdeasCounter" style="font-weight:600; color:var(--ink-soft);">👈 First, click an idea to choose your stance.</div>
      <button class="tb-text-btn" style="padding:4px 8px; font-size:12px; border:1px solid var(--line); border-radius:4px;" onclick="freestyleSuggestIdeas()">↻ Refresh Ideas</button>
    </div>
  `;
  updateFreestyleIdeasCounter();
}

function toggleFreestyleSidedIdea(colKey, idx) {
  const type = QUESTION_TYPES[fsDetectedQuestionType] || QUESTION_TYPES.advantages_disadvantages;
  const cols = type.columns;
  const targetCol = cols.find(c => c.key === colKey);

  if (targetCol.side) {
    if (fsChosenSide && fsChosenSide !== colKey) {
      if (fsPickedCols[fsChosenSide]) {
        fsPickedCols[fsChosenSide].clear();
      }
    }
    fsChosenSide = colKey;
  }

  const picks = fsPickedCols[colKey] || new Set();
  if (picks.has(idx)) {
    picks.delete(idx);
    if (targetCol.side && picks.size === 0) {
      fsChosenSide = null;
    }
  } else {
    if (picks.size >= 2) {
      const first = picks.values().next().value;
      picks.delete(first);
    }
    picks.add(idx);
  }

  renderFreestyleSidedPicker(type);
}

async function freestyleWriteWithIdeas() {
  const question = document.getElementById('fsQuestion').value.trim();
  if (!question) { toast('Paste an essay question first', true); return; }
  if (!await consumeQuota('essay')) return;

  const band = document.getElementById('fsBand').value === 'band6' ? 'band6' : 'band9';
  const isBand6 = band === 'band6';
  const vocabIdx = Math.min(4, Math.max(0, (parseInt(document.getElementById('fsVocab').value, 10) || 3) - 1));
  const vocabSpec = VOCAB_LEVELS[vocabIdx];

  const btn = document.getElementById('fsWriteBtn');
  if (btn) {
    btn.disabled = true;
    btn.innerHTML = '<span class="spinner"></span> Writing essay...';
    startWriteButtonMessages(btn);
  }

  const type = QUESTION_TYPES[fsDetectedQuestionType] || QUESTION_TYPES.advantages_disadvantages;
  let bp1Ideas = [];
  let bp2Ideas = [];
  let sidedNote = '';

  if (type.pickMode === 'sided') {
    const sideCol = type.columns.find(c => c.key === fsChosenSide);
    const fixedCol = type.columns.find(c => !c.side);
    
    let sideSource = [];
    if (fsChosenSide === 'agree' || fsChosenSide === 'optionA') {
      sideSource = fsSuggestedLeftIdeas;
    } else {
      sideSource = fsSuggestedRightIdeas;
    }
    const sidePicks = fsPickedCols[fsChosenSide] || new Set();
    bp1Ideas = Array.from(sidePicks).map(idx => sideSource[idx]);

    const fixedPicks = fsPickedCols[fixedCol.key] || new Set();
    bp2Ideas = Array.from(fixedPicks).map(idx => fsSuggestedThirdIdeas[idx]);

    const sideLabel = getFsColLabel(sideCol);
    const fixedLabel = getFsColLabel(fixedCol);

    sidedNote = `
=== STANCE INFORMATION ===
The student has taken a clear position: "${sideLabel}".
- The WHOLE essay must argue consistently for this stance. Do NOT present the opposing side as if it were equally valid.
- Body Paragraph 1: develop the chosen stance and explicitly explain WHY this choice was made, using these specific ideas: ${bp1Ideas.map(x => `"${x}"`).join(' and ')}.
- Body Paragraph 2: present the ${fixedLabel} using these specific ideas: ${bp2Ideas.map(x => `"${x}"`).join(' and ')}.
- The introduction's opinion sentence must clearly state this stance.
- The conclusion must reaffirm this stance.`;
  } else {
    bp1Ideas = Array.from(fsPickedLeftIdeas).map(idx => fsSuggestedLeftIdeas[idx]);
    bp2Ideas = Array.from(fsPickedRightIdeas).map(idx => fsSuggestedRightIdeas[idx]);
  }

  const plan = {
    question: question,
    question_type: fsDetectedQuestionType || 'advantages_disadvantages',
    stance: fsChosenSide || '',
    selected_ideas: {
      reasons: bp1Ideas,
      examples: bp2Ideas,
      advantages: (fsDetectedQuestionType === 'advantages_disadvantages' || fsDetectedQuestionType === 'advantages_disadvantages_opinion' || fsDetectedQuestionType === 'advantages_disadvantages_scope') ? bp1Ideas : [],
      disadvantages: (fsDetectedQuestionType === 'advantages_disadvantages' || fsDetectedQuestionType === 'advantages_disadvantages_opinion' || fsDetectedQuestionType === 'advantages_disadvantages_scope') ? bp2Ideas : [],
      problems: (fsDetectedQuestionType === 'problem_solution' || fsDetectedQuestionType === 'problem_effect') ? bp1Ideas : [],
      solutions: (fsDetectedQuestionType === 'problem_solution' || fsDetectedQuestionType === 'cause_solution' || fsDetectedQuestionType === 'single_best_option') ? bp2Ideas : [],
      causes: (fsDetectedQuestionType === 'cause_solution' || fsDetectedQuestionType === 'cause_effect') ? bp1Ideas : [],
      effects: (fsDetectedQuestionType === 'cause_effect' || fsDetectedQuestionType === 'problem_effect') ? bp2Ideas : []
    },
    manual_ideas: [],
    paired_ideas: [],
    paragraph_roles: {
      intro: "Introduce the topic and state a clear opinion or paraphrase the essay question",
      bp1: type.bp1Role || "Discuss body paragraph 1 arguments",
      bp2: type.bp2Role || "Discuss body paragraph 2 arguments",
      conclusion: type.conclusionRole || "Summarise the main arguments and provide a final recommendation"
    },
    target_band_level: band,
    generation_mode: document.getElementById('fsStyle').value || 'template',
    vocabulary_level: vocabIdx + 1
  };

  const paired_ideas = [];
  if (type.ideasPaired) {
    for (let i = 0; i < bp1Ideas.length; i++) {
      const leftText = bp1Ideas[i];
      const rightText = bp2Ideas[i] || '';
      if (fsDetectedQuestionType === 'problem_solution') {
        paired_ideas.push({ problem: leftText, solution: rightText });
      } else if (fsDetectedQuestionType === 'cause_solution') {
        paired_ideas.push({ cause: leftText, solution: rightText });
      } else if (fsDetectedQuestionType === 'cause_effect') {
        paired_ideas.push({ cause: leftText, effect: rightText });
      } else if (fsDetectedQuestionType === 'problem_effect') {
        paired_ideas.push({ problem: leftText, effect: rightText });
      } else if (fsDetectedQuestionType === 'single_best_option') {
        paired_ideas.push({ cause: leftText, solution: rightText });
      }
    }
  }
  plan.paired_ideas = paired_ideas;

  const template = getTemplateForEssay({ templateChoice: band });

  try {
    const res = await fetch(API_URL + '/api/generate-essay', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ plan, template, sidedNote })
    });
    if (!res.ok) {
      const t = await res.text();
      let errDetail = '';
      try {
        const parsed = JSON.parse(t);
        if (parsed.details) errDetail = '\nDetails: ' + parsed.details.join(' | ');
        else if (parsed.error) errDetail = '\n' + parsed.error;
      } catch (e) {
        errDetail = `\nAPI error ${res.status}: ${t.slice(0, 300)}`;
      }
      throw new Error(errDetail || `Server failed to generate essay`);
    }
    const data = await res.json();
    if (!data.success || !data.text) {
      throw new Error(data.error || 'Server returned empty generation');
    }
    const text = data.text;

    if (data.warnings && data.warnings.length > 0) {
      console.warn("Generated essay warnings:", data.warnings);
      toast("Warning: " + data.warnings[0], false);
    }

    const titleMatch = text.match(/===TITLE===\s*([\s\S]*?)(?====INTRO===)/);
    const title = titleMatch ? titleMatch[1].trim().replace(/^["']|["']$/g, '').slice(0, 80) : '';
    const sections = parseEssaySections(text);
    if (!sections.intro || !sections.bp1 || !sections.bp2 || !sections.concl) {
      throw new Error('The essay came back incomplete. Please try again.');
    }

    document.getElementById('fsIdeasArea').style.display = 'none';

    freestyleLast = { question, band, vocab: vocabIdx + 1, title, sections };
    renderFreestyleResult(sections);
  } catch (err) {
    console.error(err);
    toast('AI failed: ' + err.message, true);
  } finally {
    if (btn) {
      stopWriteButtonMessages();
      btn.disabled = false;
      btn.innerHTML = 'Write essay';
    }
  }
}

function fsRenderText(s) {
  let html = escapeHtml(s);
  html = html.replace(/==([^=]+)==/g, '<mark>$1</mark>');
  html = html.replace(/\[EXTRA IDEA\]\s*/g, '<span class="fs-extra">+ Extra idea: </span>');
  return html.replace(/\n/g, '<br>');
}

function renderFreestyleResult(sections) {
  const parts = [
    ['Introduction', sections.intro],
    ['Body paragraph 1', sections.bp1],
    ['Body paragraph 2', sections.bp2],
    ['Conclusion', sections.concl]
  ];
  document.getElementById('fsResult').innerHTML = parts.map(([label, txt]) =>
    `<div class="fs-result-para"><div class="fs-result-label">${label}</div><div class="fs-result-text">${fsRenderText(txt)}</div></div>`
  ).join('');
  document.getElementById('fsResultArea').style.display = 'block';
  document.getElementById('fsActions').innerHTML =
    '<button class="tb-text-btn" onclick="closeFreestyle()">Close</button>' +
    '<button class="tb-text-btn" onclick="copyFreestyle()">📋 Copy</button>' +
    '<button class="tb-text-btn" onclick="freestyleReset()">↻ Write another</button>' +
    '<button class="tb-text-btn dark" onclick="saveFreestyleToLibrary()">💾 Save to library</button>';
  document.getElementById('fsResultArea').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function copyFreestyle() {
  if (!freestyleLast) return;
  const s = freestyleLast.sections;
  const txt = [s.intro, s.bp1, s.bp2, s.concl]
    .map(p => p.replace(/==/g, '').replace(/\[EXTRA IDEA\]\s*/g, ''))
    .join('\n\n');
  navigator.clipboard.writeText(txt).then(
    () => toast('Essay copied ✓'),
    () => toast('Copy failed', true)
  );
}

function saveFreestyleToLibrary() {
  if (!freestyleLast) return;
  const fl = freestyleLast;
  const derived = fl.question.replace(/\s+/g, ' ').trim().split(/[.?!]/)[0].slice(0, 60);
  const e = {
    id: uid(),
    title: fl.title || derived || 'Freestyle essay',
    question: fl.question,
    explanation: '',
    pros: '', cons: '', approach: '',
    intro: fl.sections.intro, bp1: fl.sections.bp1, bp2: fl.sections.bp2, concl: fl.sections.concl,
    vocab: fl.vocab,
    seedIdeas: '',
    templateChoice: fl.band
  };
  essays.push(e);
  currentId = e.id;
  saveAll(); renderList(); loadCurrent(); renderPreview();
  closeFreestyle();
  toast('Saved to your library ✓');
}

// ============================================================
//  BULK WRITE — pick essays, AI writes them sequentially
// ============================================================
let bulkWritePicked = new Set();
let bulkWriteAborted = false;
let bulkWriteRunning = false;

function openBulkWrite() {
  // Bulk generation only uses essays whose preferences and plans were already
  // approved individually; it must never bypass the setup flow.
  bulkWritePicked = new Set(essays.filter(e => {
    return essayStatus(e) === 'empty' && e.title && e.question && hasApprovedEssayPlan(e);
  }).map(e => e.id));
  bulkWriteAborted = false;
  document.getElementById('bulkWriteProgress').style.display = 'none';
  document.getElementById('bulkWriteAbortBtn').style.display = 'none';
  document.getElementById('bulkWriteStartBtn').style.display = '';
  document.getElementById('bulkWriteStartBtn').disabled = bulkWritePicked.size === 0;
  document.getElementById('bulkWriteCloseBtn').textContent = 'Cancel';
  renderBulkWritePicker();
  document.getElementById('bulkWriteModal').classList.add('show');
}

async function closeBulkWrite() {
  if (bulkWriteRunning) {
    if (!await portalConfirm('A bulk write is still running. Close anyway? Completed essays are saved; the in-progress essay will finish and then stop.', { title:'Stop bulk writing', confirmLabel:'Stop after current essay' })) return;
    bulkWriteAborted = true;
  }
  document.getElementById('bulkWriteModal').classList.remove('show');
}

function renderBulkWritePicker() {
  const list = document.getElementById('bulkWritePickerList');
  list.innerHTML = essays.map((e, i) => {
    const s = essayStatus(e);
    const statusLabel = s === 'written' ? 'WRITTEN' : (s === 'draft' ? 'DRAFT' : 'EMPTY');
    const statusClass = 'status-' + s;
    const checked = bulkWritePicked.has(e.id) ? 'checked' : '';
    const missingFields = !e.title || !e.question;
    const missingSetup = !hasApprovedEssayPlan(e);
    const disabled = missingFields
      ? 'disabled title="No title or question — fill these in first"'
      : (missingSetup ? 'disabled title="Open this essay and approve its preferences and plan first"' : '');
    const disabledRow = missingFields || missingSetup;
    return `
      <label class="export-pick-row${disabledRow ? ' export-pick-row-disabled' : ''}" style="${disabledRow ? 'opacity:0.48;' : ''}">
        <input type="checkbox" ${checked} ${disabled} onchange="toggleBulkWritePick('${e.id}', this.checked)">
        <span class="export-pick-num">ESSAY ${String(i+1).padStart(2,'0')}</span>
        <span class="export-pick-title">${escapeHtml(e.title || '(no title)')}</span>
        <span class="export-pick-status ${statusClass}">${missingSetup && !missingFields ? 'SETUP NEEDED' : statusLabel}</span>
      </label>
    `;
  }).join('');
  updateBulkWritePickedCount();
}

function toggleBulkWritePick(id, checked) {
  if (checked) bulkWritePicked.add(id);
  else bulkWritePicked.delete(id);
  updateBulkWritePickedCount();
}

function updateBulkWritePickedCount() {
  const n = bulkWritePicked.size;
  document.getElementById('bulkWritePickedCount').textContent = n;
  document.getElementById('bulkWriteStartBtn').disabled = (n === 0);
  const est = document.getElementById('bulkWriteEstimate');
  if (!est) return;
  if (n === 0) {
    est.textContent = 'Pick essays below to see total time and quota usage.';
  } else {
    const secs = n * 12;
    const mins = Math.floor(secs / 60);
    const remainder = secs % 60;
    const timeStr = mins > 0 ? `${mins}m ${remainder}s` : `${secs}s`;
    est.textContent = `Selected ${n} essay${n === 1 ? '' : 's'} — about ${timeStr} total, uses ${n} quota credit${n === 1 ? '' : 's'}.`;
  }
}

function selectAllForBulkWrite(mode) {
  if (mode === 'all') {
    bulkWritePicked = new Set(essays.filter(e => {
      return e.title && e.question && hasApprovedEssayPlan(e);
    }).map(e => e.id));
  } else if (mode === 'none') {
    bulkWritePicked = new Set();
  } else if (mode === 'empty') {
    bulkWritePicked = new Set(essays.filter(e => {
      return essayStatus(e) === 'empty' && e.title && e.question && hasApprovedEssayPlan(e);
    }).map(e => e.id));
  } else if (mode === 'draft') {
    bulkWritePicked = new Set(essays.filter(e => {
      return (essayStatus(e) === 'empty' || essayStatus(e) === 'draft') && e.title && e.question && hasApprovedEssayPlan(e);
    }).map(e => e.id));
  }
  renderBulkWritePicker();
}

async function doBulkWrite() {
  if (bulkWritePicked.size === 0) return;
  const targets = essays.filter(e => bulkWritePicked.has(e.id));
  if (targets.length === 0) return;

  // Final confirm if user is about to overwrite already-written essays
  const overwriteCount = targets.filter(e => (e.intro || e.bp1 || e.bp2 || e.concl).trim().length > 0).length;
  if (overwriteCount > 0) {
    if (!await portalConfirm(`${overwriteCount} of the selected ${targets.length} essays already have content. Continuing will overwrite them.`, { title:'Replace existing essays', confirmLabel:'Continue and replace', destructive:true })) return;
  }

  // Quota check upfront (warn if user will hit limit mid-run)
  const q = getQuota();
  if (!offlineMode && q.essay < targets.length) {
    if (!await portalConfirm(`You have ${q.essay} essay quota credits left today but selected ${targets.length} essays. Only the first ${q.essay} can be written today.`, { title:'Not enough quota', confirmLabel:'Write available essays' })) return;
  }

  // Switch UI to "running" mode
  bulkWriteRunning = true;
  bulkWriteAborted = false;
  document.getElementById('bulkWriteStartBtn').style.display = 'none';
  document.getElementById('bulkWriteAbortBtn').style.display = '';
  document.getElementById('bulkWriteCloseBtn').textContent = 'Close';
  document.getElementById('bulkWriteProgress').style.display = '';

  let done = 0;
  let failed = 0;
  let skipped = 0;
  const errors = [];

  for (let i = 0; i < targets.length; i++) {
    if (bulkWriteAborted) break;
    const e = targets[i];
    updateBulkWriteProgress(done + failed + skipped + 1, targets.length, `Writing essay ${i + 1} of ${targets.length}: "${e.title}"`);

    try {
      const ok = await aiWriteFullEssay({ essay: e, skipConfirm: true, silent: true });
      if (ok) done++;
      else { skipped++; errors.push(`Essay ${i+1} (${e.title}): skipped (no quota or missing fields)`); }
    } catch (err) {
      failed++;
      errors.push(`Essay ${i+1} (${e.title}): ${err.message}`);
      // If the error looks like a quota/auth issue, stop the run early
      if (/quota|limit|401|403|auth/i.test(err.message)) {
        errors.push('Stopping bulk run due to error.');
        break;
      }
    }
    // Small delay between requests to be polite to the API
    await new Promise(r => setTimeout(r, 300));
  }

  bulkWriteRunning = false;

  // Final summary
  document.getElementById('bulkWriteAbortBtn').style.display = 'none';
  document.getElementById('bulkWriteStartBtn').style.display = '';
  document.getElementById('bulkWriteStartBtn').textContent = 'Write more →';

  const summary =
    `Bulk write complete: ${done} written` +
    (failed > 0 ? `, ${failed} failed` : '') +
    (skipped > 0 ? `, ${skipped} skipped` : '') +
    (bulkWriteAborted ? ' (stopped by user)' : '');
  updateBulkWriteProgress(done + failed + skipped, targets.length, summary);
  const progressNote = document.getElementById('bulkWriteProgressNote');
  if (errors.length > 0) {
    console.warn('Bulk write errors:', errors);
    if (progressNote) progressNote.innerHTML =
      `<span style="color:var(--accent);">Some essays had issues — check browser console for details.</span>`;
  } else {
    if (progressNote) progressNote.textContent = 'All done! Close this window to see the results.';
  }

  // Refresh the main UI
  renderList(); loadCurrent(); renderPreview();
  toast(summary);
}

function abortBulkWrite() {
  if (!bulkWriteRunning) return;
  bulkWriteAborted = true;
  document.getElementById('bulkWriteAbortBtn').textContent = 'Stopping after current…';
  document.getElementById('bulkWriteAbortBtn').disabled = true;
}

function updateBulkWriteProgress(step, total, label) {
  document.getElementById('bulkWriteProgressText').textContent = label;
  document.getElementById('bulkWriteProgressBar').style.width = `${Math.min(100, Math.round((step / total) * 100))}%`;
}


// ============================================================
//  PARAGRAPH + SENTENCE REGENERATE
// ============================================================
const PARA_LABELS = {
  intro: 'Introduction',
  bp1: 'Body Paragraph 1',
  bp2: 'Body Paragraph 2',
  concl: 'Conclusion'
};

// Render the sentence list under each paragraph textarea
function renderSentenceList(which) {
  const container = document.getElementById('sentences_' + which);
  if (!container) return;
  const text = (document.getElementById('f_' + which).value || '').trim();
  if (!text) {
    container.innerHTML = '';
    container.classList.remove('has-content');
    return;
  }
  const sentences = splitSentences(text);
  if (sentences.length <= 1) {
    container.innerHTML = '';
    container.classList.remove('has-content');
    return;
  }
  container.innerHTML = sentences.map((s, i) =>
    `<div class="sentence-row">
       <span class="sentence-row-num">${i + 1}.</span>
       <span class="sentence-row-text">${escapeHtml(s)}</span>
       <button class="sentence-regen-btn" onclick="regenerateSentence('${which}', ${i})" title="Rewrite this sentence">✎ Rewrite</button>
     </div>`
  ).join('');
  container.classList.add('has-content');
}

// Split paragraph into sentences (handles common edge cases: abbreviations, EXTRA IDEA / Therefore lines)
function splitSentences(text) {
  // Treat [EXTRA IDEA] lines and Therefore lines as their own sentences
  const lines = text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const out = [];
  for (const line of lines) {
    if (/^\[EXTRA\s*IDEA\]/i.test(line) || /^therefore[,\s]/i.test(line)) {
      out.push(line);
      continue;
    }
    // Split on sentence boundaries — period/!/? followed by whitespace + capital letter
    // (Avoids breaking on "e.g." or "i.e." or numbered lists)
    const parts = line.split(/(?<=[.!?])\s+(?=[A-Z\[])/);
    for (const p of parts) {
      const trimmed = p.trim();
      if (trimmed) out.push(trimmed);
    }
  }
  return out;
}

async function regenerateParagraph(which) {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  const existing = (e[which] || '').trim();
  if (!existing) {
    toast('This paragraph is empty — use "Write the full essay" first', true);
    return;
  }
  if (!await consumeQuota('idea')) return;

  const btn = document.querySelector(`.regen-btn[onclick*="regenerateParagraph('${which}')"]`);
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Rewriting…'; }

  const template = getTemplateForEssay(e);
  const effTemplate = getEffectiveTemplateForEssay(e, template);
  const bag = getTemplatesBag();
  const effectiveTplKey = (e.templateChoice && e.templateChoice !== 'default') ? e.templateChoice : (bag.default || 'band9');
  const isBand6 = (effectiveTplKey === 'band6');
  const vocabIdx = (e.vocab || 3) - 1;
  const vocabSpec = VOCAB_LEVELS[vocabIdx];
  const seedIdeas = (e.seedIdeas || '').trim();
  const isNatural = (e.generationMode === 'natural');

  // Build context: the OTHER paragraphs so AI knows what it's connecting to
  const others = ['intro', 'bp1', 'bp2', 'concl']
    .filter(p => p !== which)
    .map(p => `[${PARA_LABELS[p].toUpperCase()}]\n${e[p] || '(empty)'}`)
    .join('\n\n');

  const naturalStyleInstruction = `
=== WRITING STYLE: NATURAL MODE (CRITICAL) ===
Write naturally and avoid standard templates or rigid, formulaic transitions. Focus on fluid, sophisticated, and varied sentence structures that feel authentic and custom-written.
- Do NOT use formulaic transitional boilerplate.
- Do NOT use robotic, rehearsed transitions.
- Smoothly connect ideas with diverse, natural transitions.
- AVOID adding unsupported statistics or research claims.
`;

  const templateStyleInstruction = `
=== WRITING STYLE: EXAM TEMPLATE MODE (STRICT — FOLLOW THE TEMPLATE EXACTLY) ===
This is a memorised exam template. Copy the template's fixed wording and replace ONLY the [square bracket] slots with topic-specific content.
- The rewritten paragraph must START with the template's opening words (e.g. "The topic of", "To begin with,", "On the other hand,", "In conclusion,").
- Where brackets show slashed alternatives [A / B / C], choose exactly ONE option.
- Do NOT reorder, merge, drop, or add sentences. Do NOT paraphrase the fixed wording.
`;

  const prompt = `You are rewriting ONE paragraph of an IELTS/PTE essay for IPT Brisbane tutoring. Keep the same overall meaning and key points, but rephrase the language so it differs from the existing version.

ESSAY TOPIC: ${e.title}
QUESTION: ${e.question}
${seedIdeas ? `KEY IDEAS TO USE: ${seedIdeas}` : ''}
VOCABULARY LEVEL: ${vocabSpec.label} — ${vocabSpec.desc}

${isNatural ? naturalStyleInstruction : templateStyleInstruction}

EXISTING ${PARA_LABELS[which].toUpperCase()} (rewrite this):
${existing}

OTHER PARAGRAPHS (do NOT rewrite — for context only):
${others}

TEMPLATE FOR ${PARA_LABELS[which].toUpperCase()} (only relevant in Structure Practice):
${effTemplate[which]}

INSTRUCTIONS:
- Rewrite the paragraph text according to the selected WRITING STYLE.
- Wrap key idea clauses in ==yellow markers==.
${which === 'bp1' && !isBand6 ? '- Keep the [EXTRA IDEA] Moreover, ... line at the end.' : ''}
${which === 'concl' && !isBand6 ? '- The "Therefore, [solution]" line is OPTIONAL. Include it only if the conclusion would otherwise be under the target word count.' : ''}
${which === 'bp2' ? '- Do NOT add a "Therefore" line at the end of BP2.' : ''}
- Do NOT introduce any unsupported claims or fake statistics (e.g. invented percentages or citations).
- Output ONLY the rewritten paragraph text. No preamble, no labels, no markdown headers.`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 800,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API error ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    const newText = data.content.map(c => c.text || '').join('\n').trim();
    if (!newText) throw new Error('Empty response from AI');
    e[which] = newText;
    document.getElementById('f_' + which).value = newText;
    saveAll();
    renderPreview();
    updateCounters();
    renderSentenceList(which);
    toast(`${PARA_LABELS[which]} rewritten ✓`);
  } catch (err) {
    console.error(err);
    toast('Rewrite failed: ' + err.message, true);
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '↻ Rewrite'; }
  }
}

async function regenerateSentence(which, sentenceIdx) {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }
  const text = (e[which] || '').trim();
  const sentences = splitSentences(text);
  if (sentenceIdx < 0 || sentenceIdx >= sentences.length) {
    toast('Sentence not found', true);
    return;
  }
  const original = sentences[sentenceIdx];
  if (!await consumeQuota('idea')) return;

  const btn = event && event.target;
  if (btn) { btn.disabled = true; btn.textContent = '…'; }

  const template = getTemplateForEssay(e);
  const vocabIdx = (e.vocab || 3) - 1;
  const vocabSpec = VOCAB_LEVELS[vocabIdx];
  const seedIdeas = (e.seedIdeas || '').trim();
  const isNatural = (e.generationMode === 'natural');

  const naturalStyleInstruction = `
=== WRITING STYLE: NATURAL MODE ===
- Make the sentence smoother and improve fluency.
- Reduce robotic, rehearsed phrasing.
- AVOID adding unsupported statistics or research claims.
`;

  const templateStyleInstruction = `
=== WRITING STYLE: EXAM TEMPLATE MODE ===
- Preserve exam-safe wording and clear template transitions.
`;

  const prompt = `You are rewriting ONE sentence inside an essay paragraph. Keep the same meaning and any specific facts/examples. Just rephrase the language naturally.

ESSAY TOPIC: ${e.title}
QUESTION: ${e.question}
${seedIdeas ? `KEY IDEAS: ${seedIdeas}` : ''}
VOCABULARY LEVEL: ${vocabSpec.label} — ${vocabSpec.desc}

${isNatural ? naturalStyleInstruction : templateStyleInstruction}

FULL PARAGRAPH (for context — do not rewrite this whole paragraph):
${text}

THE SENTENCE TO REWRITE:
${original}

INSTRUCTIONS:
- Rewrite ONLY this single sentence according to the WRITING STYLE.
- Preserve any ==yellow markers== if they exist in the original.
- Preserve [EXTRA IDEA] prefix if present.
- Match the surrounding paragraph's tone and complexity.
- Do NOT introduce any unsupported claims or fake statistics.
- Output ONLY the rewritten sentence. No preamble, no quotes, no labels.`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 300,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API error ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    let newSentence = data.content.map(c => c.text || '').join('\n').trim();
    // Strip any wrapping quotes the AI may have added
    newSentence = newSentence.replace(/^["'`](.*)["'`]$/, '$1').trim();
    if (!newSentence) throw new Error('Empty response from AI');

    // Reassemble the paragraph with the new sentence in place
    sentences[sentenceIdx] = newSentence;
    const rebuilt = reassembleSentences(text, sentences);
    e[which] = rebuilt;
    document.getElementById('f_' + which).value = rebuilt;
    saveAll();
    renderPreview();
    updateCounters();
    renderSentenceList(which);
    toast('Sentence rewritten ✓');
  } catch (err) {
    console.error(err);
    toast('Rewrite failed: ' + err.message, true);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '✎ Rewrite'; }
  }
}

// Stitch sentences back together preserving line breaks where the original had them
function reassembleSentences(originalText, sentences) {
  // Track which sentences were on their own line in the original (e.g. [EXTRA IDEA], Therefore lines)
  const originalLines = originalText.split(/\n+/).map(l => l.trim()).filter(Boolean);
  // Build a fresh string by walking original lines and consuming sentences from the array
  const out = [];
  let sIdx = 0;
  for (const line of originalLines) {
    if (/^\[EXTRA\s*IDEA\]/i.test(line) || /^therefore[,\s]/i.test(line)) {
      // These are single-sentence lines
      out.push(sentences[sIdx++] || '');
    } else {
      // This line may have had multiple sentences — count how many
      const lineSentenceCount = splitSentences(line).length;
      const lineSentences = sentences.slice(sIdx, sIdx + lineSentenceCount);
      sIdx += lineSentenceCount;
      out.push(lineSentences.join(' '));
    }
  }
  // If any extra sentences leftover (shouldn't happen but be safe), append them
  if (sIdx < sentences.length) {
    out.push(sentences.slice(sIdx).join(' '));
  }
  return out.join('\n');
}

function parseEssaySections(text) {
  const out = { intro: '', bp1: '', bp2: '', concl: '' };
  const intro = text.match(/===INTRO===\s*([\s\S]*?)(?====BP1===)/);
  const bp1 = text.match(/===BP1===\s*([\s\S]*?)(?====BP2===)/);
  const bp2 = text.match(/===BP2===\s*([\s\S]*?)(?====CONCL===)/);
  const concl = text.match(/===CONCL===\s*([\s\S]*?)$/);
  if (intro) out.intro = intro[1].trim();
  if (bp1) out.bp1 = bp1[1].trim();
  if (bp2) out.bp2 = bp2[1].trim();
  if (concl) out.concl = concl[1].trim();
  return out;
}

// ============================================================
//  AI: SMALLER HELPERS
// ============================================================
function openSettings() {
  document.getElementById('apiKeyInput').value = safeLSGet('ipt_apikey') || '';
  document.getElementById('settingsModal').classList.add('show');
}
function closeSettings() { document.getElementById('settingsModal').classList.remove('show'); }
function saveApiKey() {
  safeLSSet('ipt_apikey', document.getElementById('apiKeyInput').value.trim());
  closeSettings();
  toast('API key saved');
}

async function aiGenerate(kind, opts = {}) {
  const e = getCurrent();
  if (!e) { toast('No essay selected', true); return; }

  // Quota check (skip if called automatically right after a write)
  if (!opts.skipQuota) {
    if (!await consumeQuota('idea')) return;
  }
  const essayText = [e.intro, e.bp1, e.bp2, e.concl].filter(Boolean).join('\n\n');
  if (!essayText.trim()) { toast('Write or generate essay text first', true); return; }
  const btns = document.querySelectorAll('.gen-btn');
  btns.forEach(b => b.disabled = true);

  let prompt = '';
  if (kind === 'proscons') {
    prompt = `Read this Band 9 essay and extract:
1. KEY POINTS (pros from BP1) — 3 short bullets, 2-4 words each
2. COUNTER-POINTS (from BP2) — 3 short bullets, 2-4 words each

Title: ${e.title}
Question: ${e.question}
Essay:
${essayText}

Format:
KEY POINTS:
- ...
- ...
- ...
COUNTER-POINTS:
- ...
- ...
- ...`;
  } else if (kind === 'approach') {
    prompt = `Write a one-sentence APPROACH TIP. 12-20 words, starts with a verb.
Title: ${e.title}
Essay: ${essayText}
Respond with ONLY the sentence.`;
  } else if (kind === 'explanation') {
    prompt = `Write a one-sentence Topic Explanation. 10-18 words, starts with Evaluate/Examine/Discuss.
Question: ${e.question}
Title: ${e.title}
Respond with ONLY the sentence.`;
  } else if (kind === 'all') {
    prompt = `Read this essay and produce:
TOPIC_EXPLANATION: one sentence, 10-18 words, starts with Evaluate/Examine/Discuss
KEY_POINTS: 3 phrases, 2-4 words each, from BP1
COUNTER_POINTS: 3 phrases, 2-4 words each, from BP2
APPROACH_TIP: one sentence, 12-20 words, starts with verb

Title: ${e.title}
Question: ${e.question}
Essay:
${essayText}

Format EXACTLY:
TOPIC_EXPLANATION: ...
KEY_POINTS:
- ...
- ...
- ...
COUNTER_POINTS:
- ...
- ...
- ...
APPROACH_TIP: ...`;
  }

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 800,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const t = await res.text();
      throw new Error(`API error ${res.status}: ${t.slice(0, 200)}`);
    }
    const data = await res.json();
    const text = data.content.map(c => c.text || '').join('\n').trim();
    applyAiResult(kind, text);
    toast('AI done');
  } catch (err) {
    console.error(err);
    toast('AI failed: ' + err.message, true);
  } finally {
    btns.forEach(b => b.disabled = false);
  }
}

function applyAiResult(kind, text) {
  const e = getCurrent();
  if (kind === 'approach') { e.approach = text.replace(/^["']|["']$/g, ''); }
  else if (kind === 'explanation') { e.explanation = text.replace(/^["']|["']$/g, ''); }
  else if (kind === 'proscons' || kind === 'all') {
    const lines = text.split('\n').map(l => l.trim());
    let section = '';
    const pros = [], cons = [];
    let approach = '', expl = '';
    for (const line of lines) {
      if (/^TOPIC_EXPLANATION/i.test(line)) { expl = line.replace(/^TOPIC_EXPLANATION:?\s*/i, ''); section = ''; continue; }
      if (/^KEY[_\s]POINTS/i.test(line)) { section = 'pros'; continue; }
      if (/^COUNTER[_\s-]POINTS/i.test(line)) { section = 'cons'; continue; }
      if (/^APPROACH[_\s]TIP/i.test(line)) { approach = line.replace(/^APPROACH[_\s]TIP:?\s*/i, ''); section = ''; continue; }
      const bullet = line.replace(/^[-•*]\s*/, '').trim();
      if (!bullet) continue;
      if (section === 'pros') pros.push(bullet);
      else if (section === 'cons') cons.push(bullet);
    }
    if (pros.length) e.pros = pros.join('\n');
    if (cons.length) e.cons = cons.join('\n');
    if (approach) e.approach = approach;
    if (expl) e.explanation = expl;
  }
  saveAll(); loadCurrent(); renderPreview();
}

// ============================================================
//  BACKUP / RESTORE
// ============================================================
function exportData() {
  const blob = new Blob([JSON.stringify({ essays, templates: getTemplatesBag(), version: 6 }, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ipt_essays_backup_' + new Date().toISOString().slice(0,10) + '.json';
  a.click();
  URL.revokeObjectURL(url);
  toast('Backup downloaded');
}
function importData() {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json';
  input.onchange = (ev) => {
    const file = ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!Array.isArray(data.essays)) throw new Error('Invalid backup');
        if (!await portalConfirm(`Restore ${data.essays.length} essays from this backup?`, { title:'Restore backup', confirmLabel:'Restore essays', destructive:true })) return;
        essays = data.essays;
        if (data.templates) {
          await saveTemplatesBag(data.templates);
        } else if (data.template) {
          // Legacy backup — promote single template to custom
          const bag = getDefaultTemplates();
          bag.custom = data.template;
          bag.default = 'custom';
          await saveTemplatesBag(bag);
        }
        currentId = essays[0]?.id || null;
        saveAll(); renderList(); loadCurrent(); renderPreview();
        toast('Backup restored');
      } catch (err) {
        toast('Invalid backup file', true);
      }
    };
    reader.readAsText(file);
  };
  input.click();
}

// ============================================================
//  TOAST
// ============================================================
let toastTimer;
function toast(msg, isError) {
  const t = document.getElementById('toast');
  if (!t) return;
  // A normal notification must never inherit the sticky PDF/progress state.
  if (typeof progressToastVisible !== 'undefined') progressToastVisible = false;
  clearTimeout(toastTimer);
  const text = String(msg || '').trim();
  t.textContent = text;
  t.classList.toggle('error', !!isError);
  t.classList.toggle('long', text.length > 180);
  t.classList.add('show');
  const dismiss = () => {
    t.classList.remove('show', 'long');
    // Clear stale text after the exit animation so it cannot reappear.
    setTimeout(() => { if (!t.classList.contains('show')) t.textContent = ''; }, 300);
  };
  toastTimer = setTimeout(dismiss, 4200);
}

// ============================================================
//  LEARN VOCABULARY
// ============================================================
let currentVocabCategory = null;
let vocabMasterLoadPromise = null;

function ensureMasterVocabLoaded() {
  if (typeof VOCAB_1000 !== 'undefined') return Promise.resolve(VOCAB_1000);
  if (vocabMasterLoadPromise) return vocabMasterLoadPromise;

  vocabMasterLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'vocab_1000.js?v=1';
    script.dataset.vocabMaster = 'true';
    script.onload = () => {
      if (typeof VOCAB_1000 === 'undefined') {
        reject(new Error('Vocabulary bank loaded without data.'));
        return;
      }
      resolve(VOCAB_1000);
    };
    script.onerror = () => reject(new Error('Vocabulary bank could not be loaded.'));
    document.head.appendChild(script);
  }).catch(error => {
    vocabMasterLoadPromise = null;
    throw error;
  });

  return vocabMasterLoadPromise;
}

function openVocab(options = {}) {
  savePortalEssayDraft();
  portalWorkspace.activate('vocab', options);
  if (!document.getElementById('vocabMainContent').children.length) {
    renderVocabCategoryList();
    renderVocabMain();
  }
  updateVocabProgressSummary();
}
function closeVocab() {
  switchSection('dashboard');
}

// Get user's vocab progress object: { read: {"cat:word": true}, attempts: {...} }
function getVocabProgress() {
  let progress = {};
  if (userProfile) progress = userProfile.vocabProgress || LocalStore.get(`pte_${canonicalClientUserId(currentUserId)}_vocabProgress`) || {};
  else if (currentUserId) progress = LocalStore.get(`pte_${canonicalClientUserId(currentUserId)}_vocabProgress`) || {};

  // Ensure progress is parsed if it was loaded or synced as a JSON string
  if (typeof progress === 'string') {
    try {
      progress = JSON.parse(progress);
    } catch (e) {
      progress = {};
    }
  }

  // Ensure progress is a valid plain object
  if (!progress || typeof progress !== 'object') {
    progress = {};
  }

  // Ensure read property is a valid plain object
  if (!progress.read || typeof progress.read !== 'object') {
    progress.read = {};
  }

  // Ensure attempts property is a valid plain object
  if (!progress.attempts || typeof progress.attempts !== 'object') {
    progress.attempts = {};
  }

  // Sync back to userProfile reference to keep them in sync
  if (userProfile && typeof userProfile === 'object') {
    userProfile.vocabProgress = progress;
  }

  return progress;
}
async function saveVocabProgress() {
  if (!currentUserId) return;
  queueSync();
}

function vocabKey(catId, word) { return `${catId}:${word}`; }
function isWordRead(catId, word) {
  return !!getVocabProgress().read[vocabKey(catId, word)];
}
function totalWordsRead() {
  return Object.keys(getVocabProgress().read || {}).length;
}
function totalWordsAvailable() {
  let n = 0;
  for (const k of Object.keys(VOCAB_DATA)) n += VOCAB_DATA[k].words.length;
  return n;
}

function updateVocabProgressSummary() {
  const r = totalWordsRead();
  const total = totalWordsAvailable();
  const el = document.getElementById('vocabProgressSummary');
  if (el) el.textContent = `${r} / ${total} words read`;
  
  // Update streak text in vocab hub from dashboard
  const dashStreakText = document.getElementById('dashStreakCurrent')?.textContent || '0 days';
  const vocabStreakEl = document.getElementById('vocabStreak');
  if (vocabStreakEl) {
    vocabStreakEl.textContent = dashStreakText;
  }
}

function renderVocabCategoryList() {
  const q = (document.getElementById('vocabSearch')?.value || '').toLowerCase().trim();
  const list = document.getElementById('vocabCategoryList');
  if (!list) return;
  const progress = getVocabProgress();
  const sorted = Object.entries(VOCAB_DATA).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
  
  let html = '';
  
  if (!q) {
    const isHubActive = (currentVocabCategory === null);
    const isMasterActive = (currentVocabCategory === 'master1000');
    html += `
      <div class="vocab-cat-item ${isHubActive ? 'active' : ''}" onclick="selectVocabCategory(null)">
        <span class="vocab-cat-icon">🏠</span>
        <span class="vocab-cat-label">Vocabulary Hub</span>
        <span class="vocab-cat-progress">All</span>
      </div>
      <div class="vocab-cat-item ${isMasterActive ? 'active' : ''}" onclick="selectVocabCategory('master1000')">
        <span class="vocab-cat-icon">🏆</span>
        <span class="vocab-cat-label">1000 Exam Words</span>
        
      </div>
      <div class="h-[1px] bg-outline-variant/20 w-full my-2"></div>
    `;
  } else if ("1000 exam words".includes(q) || "master list".includes(q) || "exam essentials".includes(q)) {
    const isMasterActive = (currentVocabCategory === 'master1000');
    html += `
      <div class="vocab-cat-item ${isMasterActive ? 'active' : ''}" onclick="selectVocabCategory('master1000')">
        <span class="vocab-cat-icon">🏆</span>
        <span class="vocab-cat-label">1000 Exam Words</span>
        
      </div>
      <div class="h-[1px] bg-outline-variant/20 w-full my-2"></div>
    `;
  }
  
  sorted.forEach(([catId, cat]) => {
    // If search term matches category title or id
    if (q && !cat.label.toLowerCase().includes(q) && !catId.toLowerCase().includes(q)) {
      return;
    }
    
    const read = cat.words.filter(w => progress.read[vocabKey(catId, w.word)]).length;
    const total = cat.words.length;
    const percent = total > 0 ? Math.round((read / total) * 100) : 0;
    const isActive = (currentVocabCategory === catId);
    
    html += `
      <div class="vocab-cat-item ${isActive ? 'active' : ''}" onclick="selectVocabCategory('${catId}')" title="${escapeHtml(cat.label)}">
        <span class="vocab-cat-icon">${escapeHtml(cat.icon || '📚')}</span>
        <span class="vocab-cat-label">${escapeHtml(cat.label)}</span>
        <span class="vocab-cat-progress">${percent}%</span>
      </div>
    `;
  });
  
  list.innerHTML = html;
}

function selectVocabCategory(catId) {
  currentVocabCategory = catId;
  renderVocabCategoryList();
  renderVocabMain();
  closePortalSecondary('vocab');
}

function jumpToVocabWord(catId, word) {
  // 1. Open Vocab Pane
  openVocab();
  // 2. Select the category
  selectVocabCategory(catId);
  // 3. Find the word index
  const cat = VOCAB_DATA[catId];
  if (!cat) return;
  const idx = cat.words.findIndex(w => w.word.toLowerCase() === word.toLowerCase());
  if (idx !== -1) {
    // 4. Force List view
    setVocabViewState('list');
    // 5. Scroll to the card element
    setTimeout(() => {
      const cardEl = document.getElementById(`word-card-${idx}`);
      if (cardEl) {
        cardEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        // Highlight card temporarily with a beautiful frosted accent glow
        cardEl.style.transition = 'all 0.4s ease';
        cardEl.style.boxShadow = '0 0 25px var(--accent)';
        cardEl.style.borderColor = 'var(--accent)';
        cardEl.style.transform = 'scale(1.02)';
        setTimeout(() => {
          cardEl.style.boxShadow = '';
          cardEl.style.borderColor = '';
          cardEl.style.transform = '';
        }, 2500);
      }
    }, 150);
  }
}

let vocabViewState = 'list'; // 'list' or 'flashcard'

let masterSearchQuery = '';
let masterPage = 0;
const masterPageSize = 15;
let masterLevelFilter = 'all';

function renderVocabMain() {
  const progress = getVocabProgress();
  const main = document.getElementById('vocabMainContent');
  if (!main) return;

  if (currentVocabCategory === 'master1000') {
    if (typeof VOCAB_1000 === 'undefined') {
      main.innerHTML = '<div class="vocab-loading" role="status">Loading the 1000-word vocabulary bank…</div>';
      ensureMasterVocabLoaded()
        .then(() => {
          if (currentVocabCategory === 'master1000') renderMaster1000Vocab();
        })
        .catch(error => {
          if (currentVocabCategory !== 'master1000') return;
          main.innerHTML = '<div class="vocab-loading" role="alert">The vocabulary bank could not load. <button type="button" class="tb-text-btn" onclick="renderVocabMain()">Retry</button></div>';
          toast(error.message, true);
        });
      return;
    }
    renderMaster1000Vocab();
    return;
  }

  const descriptions = {
    law: "Criminal justice, court proceedings, and legal rights.",
    education: "Learning frameworks, pedagogical systems, and academic performance.",
    tech: "Technological advancements, digital societies, and data systems.",
    env: "Natural ecology, climate policies, urban architecture, and resource conservation.",
    health: "Public health, medical research, ethics, and wellness ecosystems.",
    econ: "Financial systems, market trends, social policies, and corporate responsibility.",
    society: "Social structures, community relations, demographics, and cultural norms.",
    science: "Scientific inquiry, experimental research, methodologies, and natural phenomena.",
    media: "Information dissemination, journalism, advertising, and digital communication.",
    culture: "Artistic expression, societal values, heritage, and modern beliefs.",
    politics: "Government structures, policy formulation, civil liberties, and international relations.",
    history: "Historical events, cultural evolutions, societal shifts, and chronological eras.",
    philosophy: "Theoretical frameworks, ethical dilemmas, cognitive logic, and abstract reasoning.",
    psychology: "Human behavior, cognitive functions, mental health, and social psychology.",
    business: "Commerce, corporate strategies, organizational structures, and entrepreneurship.",
    art: "Visual arts, architecture, aesthetics, creative expression, and design principles.",
    sports: "Athletic activities, wellness, competition dynamics, and physical performance.",
    travel: "Tourism, migration patterns, cultural exploration, and globalization.",
    food: "Gastronomy, nutrition science, global supply chains, and culinary traditions.",
    fashion: "Textile industries, design trends, visual identity, and cultural style expressions.",
    music: "Acoustics, cultural significance, auditory art, and historical genres.",
    nature: "Biodiversity, ecosystems, botanical studies, and environmental dynamics.",
    space: "Cosmology, space exploration, astrophysics, and orbital systems.",
    weather: "Meteorological systems, climate patterns, atmospheric conditions, and forecasting.",
    family: "Kinship systems, domestic structures, child development, and social cohesion.",
    communication: "Linguistics, interpersonal dynamics, structural semiotics, and language acquisition.",
    transport: "Logistical infrastructure, transit systems, urban planning, and mechanical systems.",
    shopping: "Consumer patterns, marketing strategies, e-commerce, and retail economics.",
    hobbies: "Recreational activities, cognitive engagement, skill development, and leisure studies.",
    work: "Labor markets, professional ethics, workplace dynamics, and human resource management."
  };

  if (!currentVocabCategory) {
    const sorted = Object.entries(VOCAB_DATA).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
    const totalRead = totalWordsRead();
    const totalAvail = totalWordsAvailable();
    const totalPercent = totalAvail > 0 ? Math.round((totalRead / totalAvail) * 100) : 0;
    
    const catTitleEl = document.getElementById('vocabCatTitle');
    if (catTitleEl) catTitleEl.textContent = "Vocabulary Vault";
    
    const catDescEl = document.getElementById('vocabCatDesc');
    if (catDescEl) catDescEl.textContent = "Build your academic vocabulary. Practice using advanced terms in context, grade sentences using AI, and pass writing quizzes.";
    
    const catStatsEl = document.getElementById('vocabCatStats');
    if (catStatsEl) catStatsEl.textContent = `${totalRead} / ${totalAvail}`;
    
    const catPercentEl = document.getElementById('vocabCatPercent');
    if (catPercentEl) catPercentEl.textContent = `${totalPercent}%`;
    
    const progressRing = document.getElementById('vocabCatProgressRing');
    if (progressRing) {
      const radius = 50;
      const circumference = 2 * Math.PI * radius; // ~314.16
      const offset = circumference - (totalPercent / 100) * circumference;
      progressRing.style.strokeDasharray = `${circumference}`;
      progressRing.style.strokeDashoffset = `${offset}`;
    }
    
    const studyModeBlock = document.getElementById('vocabStudyModeBlock');
    if (studyModeBlock) studyModeBlock.style.display = 'none';
    const studyModePlaceholder = document.getElementById('vocabStudyModePlaceholder');
    if (studyModePlaceholder) studyModePlaceholder.style.display = 'block';

    let gridHtml = `
      <div style="margin-bottom: 8px;">
        <h3 class="vocab-grid-title">Categories</h3>
      </div>
      <div class="vocab-grid">
    `;
    
    sorted.forEach(([catId, cat]) => {
      const read = cat.words.filter(w => progress.read[vocabKey(catId, w.word)]).length;
      const total = cat.words.length;
      const percent = total > 0 ? Math.round((read / total) * 100) : 0;
      
      gridHtml += `
        <div class="vocab-grid-card" onclick="selectVocabCategory('${catId}')">
          <div>
            <div class="vocab-grid-card-header">
              <span class="vocab-grid-card-icon">${escapeHtml(cat.icon || '📚')}</span>
              <h4 class="vocab-grid-card-label">${escapeHtml(cat.label)}</h4>
            </div>
            <p class="vocab-grid-card-desc">
              ${escapeHtml(descriptions[catId] || cat.desc || `Practice vocabulary in the ${cat.label} domain.`)}
            </p>
          </div>
          <div class="vocab-grid-card-progress">
            <div class="vocab-grid-card-progress-text">
              <span>PROGRESS</span>
              <span>${read} / ${total} words (${percent}%)</span>
            </div>
            <div class="vocab-grid-card-progress-bar-bg">
              <div class="vocab-grid-card-progress-bar" style="width: ${percent}%"></div>
            </div>
          </div>
        </div>
      `;
    });
    
    gridHtml += `</div>`;
    
    main.innerHTML = gridHtml;
    return;
  }

  const cat = VOCAB_DATA[currentVocabCategory];
  if (!cat || !Array.isArray(cat.words)) return;
  const readCount = cat.words.filter(w => w && w.word && progress.read[vocabKey(currentVocabCategory, w.word)]).length;
  const percent = cat.words.length > 0 ? Math.round((readCount / cat.words.length) * 100) : 0;
  
  const catTitleEl = document.getElementById('vocabCatTitle');
  if (catTitleEl) catTitleEl.textContent = cat.label;
  
  const catDescEl = document.getElementById('vocabCatDesc');
  if (catDescEl) catDescEl.textContent = descriptions[currentVocabCategory] || `Improve vocabulary in the ${cat.label} domain.`;
  
  const catStatsEl = document.getElementById('vocabCatStats');
  if (catStatsEl) catStatsEl.textContent = `${readCount} / ${cat.words.length}`;
  
  const catPercentEl = document.getElementById('vocabCatPercent');
  if (catPercentEl) catPercentEl.textContent = `${percent}%`;
  
  const progressRing = document.getElementById('vocabCatProgressRing');
  if (progressRing) {
    const radius = 50;
    const circumference = 2 * Math.PI * radius; // ~314.16
    const offset = circumference - (percent / 100) * circumference;
    progressRing.style.strokeDasharray = `${circumference}`;
    progressRing.style.strokeDashoffset = `${offset}`;
  }
  
  const studyModeBlock = document.getElementById('vocabStudyModeBlock');
  if (studyModeBlock) studyModeBlock.style.display = 'block';
  const studyModePlaceholder = document.getElementById('vocabStudyModePlaceholder');
  if (studyModePlaceholder) studyModePlaceholder.style.display = 'none';

  const btnList = document.getElementById('vocabToggleList');
  const btnFlashcard = document.getElementById('vocabToggleFlashcard');
  if (btnList && btnFlashcard) {
    if (vocabViewState === 'list') {
      btnList.className = "vocab-mode-btn active";
      btnFlashcard.className = "vocab-mode-btn";
    } else {
      btnFlashcard.className = "vocab-mode-btn active";
      btnList.className = "vocab-mode-btn";
    }
  }
  
  let contentHtml = '';
  if (vocabViewState === 'list') {
    contentHtml = cat.words.filter(w => w && w.word).map((w, i) => renderVocabWordCard(w, i)).join('');
    main.innerHTML = `<div class="vocab-word-list">${contentHtml}</div>`;
  } else {
    contentHtml = renderVocabFlashcardContainer();
    main.innerHTML = contentHtml;
    showVocabFlashcard();
  }
}

function setVocabViewState(state) {
  vocabViewState = state;
  renderVocabMain();
}

let currentModelAudio;
window.playModelAudio=function(params,status,anchor,done){
  currentModelAudio?.();
  const controller=new AbortController(),player=new Audio(),session=sessionToken;
  let url,active=true;
  function stop(message=''){
    if(!active)return;
    active=false;
    controller.abort();
    player.pause();
    if(url)URL.revokeObjectURL(url);
    if(status)status.textContent=message;
    else if(message)toast(message);
    currentModelAudio=null;
    done?.();
  }
  currentModelAudio=stop;
  if(status)status.textContent='Preparing audio…';
  player.onended=()=>stop();
  player.onerror=()=>stop('Audio unavailable. Please retry.');
  fetch((params.word!==undefined?'/api/pronunciation/word?':'/api/speaking/model-audio?')+new URLSearchParams(params),{headers:{'x-session-token':session},signal:controller.signal})
    .then(response=>{if(!response.ok)throw Error();return response.blob();})
    .then(blob=>{
      if(!active||session!==sessionToken||anchor?.isConnected===false)return stop();
      if(status)status.textContent='Playing…';
      player.src=url=URL.createObjectURL(blob);
      return player.play();
    }).catch(()=>stop('Audio unavailable. Please retry.'));
  return stop;
};
window.addEventListener('pagehide',()=>currentModelAudio?.());
document.addEventListener('play',event=>{
  if(event.target?.tagName==='AUDIO')currentModelAudio?.();
},true);
function speakWord(word) {
  window.playModelAudio({word});
}

function renderVocabWordCard(w, idx) {
  if (!w || !w.word) return '';
  const wordText = w.word;
  const read = isWordRead(currentVocabCategory, wordText);
  const safeWord = wordText.replace(/'/g, "\\'");
  const safeCat = (currentVocabCategory || '').replace(/'/g, "\\'");
  
  const posVal = (w.pos || '').toLowerCase().trim();
  let posClass = 'pos-noun';
  if (posVal.includes('verb')) posClass = 'pos-verb';
  else if (posVal.includes('adj') || posVal.includes('adjective')) posClass = 'pos-adjective';
  else if (posVal.includes('adv') || posVal.includes('adverb')) posClass = 'pos-adverb';
  
  const posHtml = `<span class="pos-badge ${posClass}">${escapeHtml(w.pos || '')}</span>`;
  
  const readBtnHtml = read 
    ? `<button class="vocab-read-btn read vocab-mark-read" onclick="toggleWordRead('${safeCat}', '${safeWord}', ${idx})">
         <span class="material-symbols-outlined" style="font-size: 16px; vertical-align: middle;">done_all</span>
         <span>✓ Read</span>
       </button>`
    : `<button class="vocab-read-btn vocab-mark-read" onclick="toggleWordRead('${safeCat}', '${safeWord}', ${idx})">
         <span class="material-symbols-outlined" style="font-size: 16px; vertical-align: middle;">done_all</span>
         <span>Mark as read</span>
       </button>`;

  const regex = new RegExp(`\\b(${wordText})\\b`, 'i');
  const examplesHtml = (w.examples || []).map(ex => {
    const bolded = escapeHtml(ex).replace(regex, '<strong>$1</strong>');
    return `<li style="font-size: 13px; color: var(--ink-soft); margin-bottom: 8px; line-height: 1.45; list-style-type: none; position: relative; padding-left: 14px;">
      <span style="position: absolute; left: 0; color: var(--accent);">•</span>
      "${bolded}"
    </li>`;
  }).join('');

  return `
    <div class="vocab-word-card" id="word-card-${idx}">
      <div class="vocab-card-top">
        <div class="vocab-word-title" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <span>${escapeHtml(w.word)}</span>
          <div class="vocab-badges" style="display: inline-flex; gap: 4px; align-items: center; vertical-align: middle; margin-left: 4px;">
            ${posHtml}
            
          </div>
          <button class="vocab-audio-btn" onclick="speakWord('${safeWord}')" title="Listen to pronunciation">
            <span class="material-symbols-outlined" style="font-size: 18px;">volume_up</span>
          </button>
        </div>
        ${readBtnHtml}
      </div>
      
      <div class="vocab-word-meaning" style="margin-top: 8px; font-size: 13.5px; color: var(--ink-soft); line-height: 1.5;">
        ${escapeHtml(w.meaning)}
      </div>
      
      ${w.compare ? `
      <div style="font-size: 12px; margin-top: 8px; color: var(--ink-soft); font-style: italic; background: var(--bg); border: 1px solid var(--line-soft); border-radius: 6px; padding: 10px 14px;">
        <strong>Compare:</strong> ${escapeHtml(w.compare)}
      </div>` : ''}
      
      <div style="margin-top: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px;">
        <div style="background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; padding: 14px; display: flex; flex-direction: column;">
          <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-soft); font-weight: 700; margin-bottom: 10px;">In Context</div>
          <ul style="margin: 0; padding: 0;">
            ${examplesHtml}
          </ul>
        </div>
        <div class="vocab-try" style="margin: 0; display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div class="vocab-try-label">Practice Bench</div>
            <div class="vocab-try-row">
              <input type="text" placeholder="Write a sentence using '${safeWord}'..." id="try-${idx}" onkeypress="if(event.key==='Enter') checkSentence(${idx}, '${safeWord}')">
              <button class="vocab-try-check" onclick="checkSentence(${idx}, '${safeWord}')">Check</button>
              <button class="vocab-try-ai" onclick="aiGradeSentence(${idx}, '${safeWord}', '${safeCat}')">🤖 AI Grade</button>
            </div>
          </div>
          <div class="vocab-try-feedback" id="try-fb-${idx}"></div>
        </div>
      </div>
    </div>
  `;
}

function renderMaster1000Vocab() {
  const main = document.getElementById('vocabMainContent');
  if (!main) return;
  
  // Save focus and cursor selection state
  const activeElId = document.activeElement ? document.activeElement.id : null;
  let selectionStart = null;
  let selectionEnd = null;
  if (activeElId && document.activeElement instanceof HTMLInputElement) {
    selectionStart = document.activeElement.selectionStart;
    selectionEnd = document.activeElement.selectionEnd;
  }
  
  // 1. Update Hero Statistics to show Master List info
  const progress = getVocabProgress();
  const readMasterKeys = Object.keys(progress.read).filter(k => k.startsWith('master1000:'));
  const totalRead = readMasterKeys.length;
  const totalAvail = typeof VOCAB_1000 !== 'undefined' ? VOCAB_1000.length : 0;
  const totalPercent = totalAvail > 0 ? Math.round((totalRead / totalAvail) * 100) : 0;
  
  const catTitleEl = document.getElementById('vocabCatTitle');
  if (catTitleEl) catTitleEl.textContent = "1000 Exam Essentials";
  
  const catDescEl = document.getElementById('vocabCatDesc');
  if (catDescEl) catDescEl.textContent = "Interactive master list of the 1,000 most repeated C1 & C2 words for IELTS, PTE, and TOEFL. Click on any word to load its definitions in different contexts, plus 5 example sentences.";
  
  const catStatsEl = document.getElementById('vocabCatStats');
  if (catStatsEl) catStatsEl.textContent = `${totalRead} / ${totalAvail}`;
  
  const catPercentEl = document.getElementById('vocabCatPercent');
  if (catPercentEl) catPercentEl.textContent = `${totalPercent}%`;
  
  const progressRing = document.getElementById('vocabCatProgressRing');
  if (progressRing) {
    const radius = 50;
    const circumference = 2 * Math.PI * radius; // ~314.16
    const offset = circumference - (totalPercent / 100) * circumference;
    progressRing.style.strokeDasharray = `${circumference}`;
    progressRing.style.strokeDashoffset = `${offset}`;
  }
  
  // Hide study mode block for category view since master list has custom built-in controls
  const studyModeBlock = document.getElementById('vocabStudyModeBlock');
  if (studyModeBlock) studyModeBlock.style.display = 'none';
  const studyModePlaceholder = document.getElementById('vocabStudyModePlaceholder');
  if (studyModePlaceholder) studyModePlaceholder.style.display = 'block';

  // 2. Filter words
  let filtered = typeof VOCAB_1000 !== 'undefined' ? VOCAB_1000 : [];
  filtered = filtered.filter(w => w && w.w);
  if (masterLevelFilter !== 'all') {
    filtered = filtered.filter(w => w.l === masterLevelFilter);
  }
  if (masterSearchQuery) {
    const q = masterSearchQuery.toLowerCase().trim();
    filtered = filtered.filter(w => (w.w || '').toLowerCase().includes(q) || (w.p || '').toLowerCase().includes(q));
  }
  
  // Pagination math
  const totalFiltered = filtered.length;
  const maxPage = Math.max(0, Math.ceil(totalFiltered / masterPageSize) - 1);
  if (masterPage > maxPage) masterPage = maxPage;
  
  const startIdx = masterPage * masterPageSize;
  const endIdx = Math.min(startIdx + masterPageSize, totalFiltered);
  const pageWords = filtered.slice(startIdx, endIdx);
  
  // Build controls HTML
  let controlsHtml = `
    <div class="vocab-control-card" style="margin-bottom: 24px; padding: 20px; display: flex; flex-direction: row; gap: 16px; align-items: center; justify-content: space-between; flex-wrap: wrap;">
      <div style="display: flex; gap: 12px; align-items: center; flex: 1; min-width: 280px;">
        <input type="text" id="masterSearch" class="vocab-search" style="margin: 0; flex: 1;" placeholder="Search 1000 words..." value="${escapeHtml(masterSearchQuery)}" oninput="handleMasterSearch(this.value)">
        
        <select id="masterLevelSelect" onchange="handleMasterLevelFilter(this.value)" style="padding: 8px 12px; border: 1px solid var(--line-soft); border-radius: 6px; background: var(--bg-card); color: var(--ink); font-size: 13px;">
          <option value="all" ${masterLevelFilter === 'all' ? 'selected' : ''}>All Levels</option>
          <option value="C1" ${masterLevelFilter === 'C1' ? 'selected' : ''}>C1 Words</option>
          <option value="C2" ${masterLevelFilter === 'C2' ? 'selected' : ''}>C2 Words</option>
        </select>
      </div>
      
      <div style="display: flex; gap: 8px; align-items: center;">
        <button class="vocab-action-btn" onclick="changeMasterPage(-1)" ${masterPage === 0 ? 'disabled style="opacity: 0.5; cursor: default;"' : ''}>
          <span class="material-symbols-outlined">chevron_left</span> Prev
        </button>
        <span style="font-size: 13px; font-weight: 700; color: var(--ink-soft); min-width: 90px; text-align: center;">
          ${totalFiltered > 0 ? `${startIdx + 1} - ${endIdx} of ${totalFiltered}` : '0 of 0'}
        </span>
        <button class="vocab-action-btn" onclick="changeMasterPage(1)" ${masterPage >= maxPage ? 'disabled style="opacity: 0.5; cursor: default;"' : ''}>
          Next <span class="material-symbols-outlined">chevron_right</span>
        </button>
      </div>
    </div>
  `;
  
  // Build list HTML
  let listHtml = '';
  if (totalFiltered === 0) {
    const qClean = (masterSearchQuery || '').trim();
    if (qClean) {
      listHtml = `
        <div class="vocab-word-card" style="border: 1px dashed var(--line-soft); text-align: center; padding: 30px; width: 100%;">
          <div style="font-size: 40px; margin-bottom: 12px;">🔍</div>
          <h4 style="font-size: 16px; font-weight: 700; margin-bottom: 8px;">"${escapeHtml(qClean)}" not found in Exam Essentials</h4>
          <p style="color: var(--ink-soft); font-size: 13.5px; margin-bottom: 16px; max-width: 440px; margin-left: auto; margin-right: auto; line-height: 1.5;">
            We couldn't find this exact word in our 1,000 IELTS/PTE database. You can query OpenAI AI to generate layman-friendly definition contexts and examples, or suggest spell-checks if it was mistyped.
          </p>
          <button class="vocab-action-btn coach" onclick="queryExternalWord('${escapeHtml(qClean.replace(/'/g, "\\'"))}')" style="padding: 10px 24px; border-radius: 30px; margin: 0 auto; display: inline-flex; gap: 8px;">
            <span class="material-symbols-outlined">psychology</span>
            <span>Ask OpenAI AI for Definitions &amp; Options</span>
          </button>
          <div id="externalWordResult" style="margin-top: 20px; text-align: left; width: 100%;"></div>
        </div>
      `;
    } else {
      listHtml = `<div class="list-empty-state">No matching words found. Try adjusting your search query.</div>`;
    }
  } else {
    listHtml = `<div class="vocab-word-list" style="display: flex; flex-direction: column; gap: 20px; width: 100%;">
      ${pageWords.map((w, i) => renderMasterWordCard(w, startIdx + i)).join('')}
    </div>`;
  }
  
  main.innerHTML = controlsHtml + listHtml;
  
  // Restore focus and cursor selection state
  if (activeElId) {
    const el = document.getElementById(activeElId);
    if (el) {
      el.focus();
      if (selectionStart !== null && selectionEnd !== null && typeof el.setSelectionRange === 'function') {
        try { el.setSelectionRange(selectionStart, selectionEnd); } catch (e) {}
      }
    }
  }
}

function handleMasterSearch(q) {
  masterSearchQuery = q;
  masterPage = 0;
  renderMaster1000Vocab();
}

function handleMasterLevelFilter(lvl) {
  masterLevelFilter = lvl;
  masterPage = 0;
  renderMaster1000Vocab();
}

function changeMasterPage(delta) {
  masterPage += delta;
  renderMaster1000Vocab();
  // Scroll to top of content
  document.getElementById('vocabMainContent')?.scrollIntoView({ behavior: 'smooth' });
}

function renderMasterWordCard(w, idx) {
  if (!w || !w.w) return '';
  const wordText = w.w;
  const cacheKey = `cached_master_vocab_${wordText}`;
  const cached = localStorage.getItem(cacheKey);
  const data = cached ? JSON.parse(cached) : null;
  
  const read = isWordRead('master1000', wordText);
  const safeWord = wordText.replace(/'/g, "\\'");
  
  const posVal = (w.p || '').toLowerCase().trim();
  let posClass = 'pos-noun';
  if (posVal.includes('verb')) posClass = 'pos-verb';
  else if (posVal.includes('adj') || posVal.includes('adjective')) posClass = 'pos-adjective';
  else if (posVal.includes('adv') || posVal.includes('adverb')) posClass = 'pos-adverb';
  
  const posHtml = `<span class="pos-badge ${posClass}">${escapeHtml(w.p || '')}</span>`;
  
  const readBtnHtml = read 
    ? `<button class="vocab-read-btn read vocab-mark-read" onclick="toggleWordRead('master1000', '${safeWord}', ${idx})">
         <span class="material-symbols-outlined" style="font-size: 16px; vertical-align: middle;">done_all</span>
         <span>✓ Read</span>
       </button>`
    : `<button class="vocab-read-btn vocab-mark-read" onclick="toggleWordRead('master1000', '${safeWord}', ${idx})">
         <span class="material-symbols-outlined" style="font-size: 16px; vertical-align: middle;">done_all</span>
         <span>Mark as read</span>
       </button>`;

  let innerHtml = '';
  if (data) {
    const contextsHtml = (data.contexts || []).map(ctx => {
      const examplesList = (ctx.examples || []).map(ex => {
        const regex = new RegExp(`\\b(${w.w})\\b`, 'i');
        const bolded = escapeHtml(ex).replace(regex, '<strong>$1</strong>');
        return `<li style="font-size: 13px; color: var(--ink-soft); margin-bottom: 8px; line-height: 1.45; list-style-type: none; position: relative; padding-left: 14px;">
          <span style="position: absolute; left: 0; color: var(--accent);">•</span>
          "${bolded}"
        </li>`;
      }).join('');
      return `
        <div style="background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; padding: 14px; margin-bottom: 12px; text-align: left;">
          <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); font-weight: 700; margin-bottom: 4px;">${escapeHtml(ctx.name)} Context</div>
          <div style="font-size: 13px; color: var(--ink); margin-bottom: 8px;">${escapeHtml(ctx.meaning)}</div>
          <ul style="margin: 0; padding: 0;">${examplesList}</ul>
        </div>
      `;
    }).join('');

    innerHtml = `
      <div class="vocab-word-meaning" style="margin-top: 8px; font-size: 13.5px; color: var(--ink-soft); line-height: 1.5; text-align: left;">
        <strong>Definition:</strong> ${escapeHtml(data.meaning || '')}
      </div>
      
      ${data.compare ? `
      <div style="font-size: 12px; margin-top: 8px; color: var(--ink-soft); font-style: italic; background: var(--bg); border: 1px solid var(--line-soft); border-radius: 6px; padding: 10px 14px; margin-bottom: 14px; text-align: left;">
        <strong>Compare:</strong> ${escapeHtml(data.compare)}
      </div>` : ''}
      
      <div style="margin-top: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px;">
        <div>
          <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-soft); font-weight: 700; margin-bottom: 10px; text-align: left;">Contextual Meanings &amp; Examples</div>
          ${contextsHtml}
        </div>
        <div class="vocab-try" style="margin: 0; display: flex; flex-direction: column; justify-content: space-between;">
          <div>
            <div class="vocab-try-label" style="text-align: left;">Practice Bench</div>
            <div class="vocab-try-row">
              <input type="text" placeholder="Write a sentence using '${safeWord}'..." id="try-${idx}" onkeypress="if(event.key==='Enter') checkSentence(${idx}, '${safeWord}')">
              <button class="vocab-try-check" onclick="checkSentence(${idx}, '${safeWord}')">Check</button>
              <button class="vocab-try-ai" onclick="aiGradeSentence(${idx}, '${safeWord}', 'master1000')">🤖 AI Grade</button>
            </div>
          </div>
          <div class="vocab-try-feedback" id="try-fb-${idx}" style="text-align: left;"></div>
        </div>
      </div>
    `;
  } else {
    innerHtml = `
      <div style="margin-top: 12px; display: flex; align-items: center; justify-content: center; padding: 20px; background: var(--bg); border: 1px dashed var(--line-soft); border-radius: 12px;">
        <button class="vocab-action-btn coach" id="load-btn-${idx}" onclick="loadMasterWordDetails('${safeWord}', ${idx})" style="padding: 10px 20px; gap: 8px; border-radius: 30px;">
          <span class="material-symbols-outlined">psychology</span>
          <span>💡 Load AI Definitions &amp; 5 Examples</span>
        </button>
      </div>
    `;
  }

  return `
    <div class="vocab-word-card" id="word-card-${idx}">
      <div class="vocab-card-top">
        <div class="vocab-word-title" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
          <span>${escapeHtml(w.w)}</span>
          <div class="vocab-badges" style="display: inline-flex; gap: 4px; align-items: center; vertical-align: middle; margin-left: 4px;">
            ${posHtml}
            
          </div>
          <button class="vocab-audio-btn" onclick="speakWord('${safeWord}')" title="Listen to pronunciation">
            <span class="material-symbols-outlined" style="font-size: 18px;">volume_up</span>
          </button>
        </div>
        ${readBtnHtml}
      </div>
      
      ${innerHtml}
    </div>
  `;
}

async function loadMasterWordDetails(word, idx) {
  const btn = document.getElementById(`load-btn-${idx}`);
  if (!btn) return;
  
  const originalHtml = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = `<span class="spinner-dark" style="border-color: var(--accent); border-top-color: transparent; width: 14px; height: 14px; margin-right: 6px;"></span><span>Loading details...</span>`;
  
  if (offlineMode) {
    const data = {
      meaning: `Academic vocabulary word.`,
      compare: `Connect to the internet to trigger AI generation of comparison notes and context examples.`,
      contexts: [
        { name: "General Usage", meaning: "Standard academic vocabulary item.", examples: [`Please practice using "${word}" in your own sentences.`] }
      ]
    };
    localStorage.setItem(`cached_master_vocab_${word}`, JSON.stringify(data));
    renderMaster1000Vocab();
    return;
  }
  
  const prompt = `Define the C1/C2 academic word "${word}" for English tests (PTE/IELTS). Provide:
1. One general formal meaning (written in simple, clear, layman-friendly plain English so that a student can easily grasp it without looking up other difficult words).
2. A comparison note (e.g. versus a similar word).
3. Context-specific meanings for 2-3 different academic/professional contexts (explained in clear, layman-friendly language).
4. Exactly 5 example sentences total demonstrating the word in these contexts.

Return ONLY a valid JSON object matching this structure (do not include markdown outside JSON, just output the JSON plain text):
{
  "meaning": "general meaning here",
  "compare": "comparison note here",
  "contexts": [
    { "name": "Academic Writing", "meaning": "meaning in this context", "examples": ["example sentence 1", "example sentence 2"] },
    { "name": "Professional/Business", "meaning": "meaning in this context", "examples": ["example sentence 3", "example sentence 4"] },
    { "name": "General/Scientific", "meaning": "meaning in this context", "examples": ["example sentence 5"] }
  ]
}`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 800,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    const resData = await res.json();
    const text = (resData.content || []).map(c => c.text || '').join('\n').trim();
    
    const data = cleanAndParseJSON(text);
    localStorage.setItem(`cached_master_vocab_${word}`, JSON.stringify(data));
    renderMaster1000Vocab();
  } catch (err) {
    console.error('Failed to load AI vocab details:', err);
    toast('AI generation failed: ' + err.message, true);
    btn.disabled = false;
    btn.innerHTML = originalHtml;
  }
}

async function toggleWordRead(catId, word, idx) {
  const progress = getVocabProgress();
  const key = vocabKey(catId, word);
  if (progress.read[key]) {
    delete progress.read[key];
  } else {
    progress.read[key] = Date.now();
  }
  await saveVocabProgress();
  
  if (catId === 'master1000') {
    renderMaster1000Vocab();
    updateVocabProgressSummary();
    return;
  }
  
  // Update UI in place
  const card = document.getElementById(`word-card-${idx}`);
  if (card) card.classList.toggle('read', !!progress.read[key]);
  const btn = card?.querySelector('.vocab-mark-read');
  if (btn) {
    btn.classList.toggle('read', !!progress.read[key]);
    btn.textContent = progress.read[key] ? '✓ Read' : 'Mark as read';
  }
  renderVocabCategoryList();
  updateVocabProgressSummary();
}

// Free instant check: is the word present in the user's sentence?
function checkSentence(idx, word) {
  const input = document.getElementById(`try-${idx}`);
  const fb = document.getElementById(`try-fb-${idx}`);
  if (!input || !fb) return;
  const text = (input.value || '').trim();
  if (!text) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'Write a sentence first.';
    return;
  }
  // Word-present check — match the word stem (handles plurals, verb endings)
  const stem = word.toLowerCase().replace(/(ation|isation|ing|ed|ies|es|s)$/, '').slice(0, Math.max(4, word.length - 3));
  const re = new RegExp(`\\b${stem}[a-z]*\\b`, 'i');
  if (!re.test(text)) {
    fb.className = 'vocab-try-feedback show warn';
    fb.innerHTML = `Hmm — I couldn't find <strong>"${escapeHtml(word)}"</strong> (or a form of it) in your sentence. Try again.`;
    return;
  }
  if (text.length < 15) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'Your sentence is very short. Try a sentence with more context.';
    return;
  }
  fb.className = 'vocab-try-feedback show ok';
  fb.innerHTML = `✓ Nice — you used <strong>"${escapeHtml(word)}"</strong>. For deeper feedback on grammar and meaning, click 🤖 AI grade.`;
}

async function aiGradeSentence(idx, word, catId) {
  if (offlineMode) { toast('AI grade requires sign-in', true); return; }
  const input = document.getElementById(`try-${idx}`);
  const fb = document.getElementById(`try-fb-${idx}`);
  if (!input || !fb) return;
  const sentence = (input.value || '').trim();
  if (!sentence) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'Write a sentence first.';
    return;
  }
  // Quota
  if (!await consumeQuota('idea')) return;

  let wordData = null;
  if (catId === 'master1000') {
    const found = (typeof VOCAB_1000 !== 'undefined' ? VOCAB_1000 : []).find(w => w.w === word);
    if (found) {
      const cached = localStorage.getItem(`cached_master_vocab_${word}`);
      const cachedData = cached ? JSON.parse(cached) : null;
      wordData = {
        word: found.w,
        pos: found.p,
        meaning: cachedData ? cachedData.meaning : "Academic vocabulary word"
      };
    }
  } else if (catId === 'external') {
    wordData = {
      word: word,
      pos: lastExternalWordData ? lastExternalWordData.pos : '',
      meaning: lastExternalWordData ? lastExternalWordData.meaning : 'Vocabulary word'
    };
  } else {
    wordData = (VOCAB_DATA[catId]?.words || []).find(w => w.word === word);
  }
  fb.className = 'vocab-try-feedback show thinking';
  fb.innerHTML = '<span class="spinner-dark"></span> AI is reviewing your sentence…';

  const prompt = `You are an IELTS / PTE English tutor at IPT Brisbane. A student is practising the C1/C2 word "${word}" (${wordData?.pos || ''}). The word means: ${wordData?.meaning || ''}

The student's sentence: "${sentence}"

Evaluate it in 2-3 short bullet points, written in very simple, clear, layman-friendly plain English. Avoid complex grammatical jargon; explain any mistakes in a straightforward way that a beginner can easily understand:
1. Did they USE the word correctly (right meaning + grammar)? Yes/No + brief, simple explanation of why.
2. Is the sentence grammatically correct overall? Brief note in simple terms.
3. ONE concrete, easy-to-understand improvement if relevant (or a "well done" if it's already great).

Keep total response under 80 words. Be encouraging, simple, and accurate. Plain text, no markdown.`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 250,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    const data = await res.json();
    const text = (data.content || []).map(c => c.text || '').join('\n').trim();
    fb.className = 'vocab-try-feedback show ok';
    fb.innerHTML = '🤖 ' + escapeHtml(text).replace(/\n/g, '<br>');
    // Save attempt
    const progress = getVocabProgress();
    if (!progress.attempts[vocabKey(catId, word)]) progress.attempts[vocabKey(catId, word)] = [];
    progress.attempts[vocabKey(catId, word)].push({ sentence, feedback: text.slice(0, 200), ts: Date.now() });
    if (progress.attempts[vocabKey(catId, word)].length > 5) {
      progress.attempts[vocabKey(catId, word)] = progress.attempts[vocabKey(catId, word)].slice(-5);
    }
    await saveVocabProgress();
  } catch (err) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'AI grade failed: ' + err.message;
  }
}

// ============================================================
//  PRACTICE QUIZ
// ============================================================
let quizWords = [];
let quizUserAnswers = {};

function openVocabPractice() {
  const progress = getVocabProgress();
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push({ ...w, catId, catLabel: cat.label, read: !!progress.read[vocabKey(catId, w.word)] });
    }
  }
  const readPool = allWords.filter(w => w.read);
  const unreadPool = allWords.filter(w => !w.read);

  document.getElementById('vocabPracticeContent').innerHTML = `
    <h2>🎯 Vocabulary Practice Center</h2>
    <p style="margin-bottom: 20px;">Choose a practice mode to test your vocabulary knowledge.</p>
    
    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 20px;">
      <!-- Quiz Panel -->
      <div style="background: rgba(0,92,139,0.05); border: 1px solid rgba(0,92,139,0.15); border-radius: 8px; padding: 16px; display: flex; flex-direction: column;">
        <h3 style="font-size:15px; margin-bottom:6px; color:var(--accent);">🎯 Definition Quiz</h3>
        <p style="font-size:12px; color:var(--ink-soft); flex:1; line-height:1.4;">Test your knowledge of definitions. Choose spelling or multiple-choice questions.</p>
        <div style="margin-top:14px; display:flex; flex-direction:column; gap:8px;">
          <button class="tb-text-btn dark" onclick="startQuizMode('spelling')">Start Spelling Quiz</button>
          <button class="tb-text-btn dark" onclick="startQuizMode('mcq')">Start Multiple Choice</button>
        </div>
      </div>
      
      <!-- Matching Game Panel -->
      <div style="background: rgba(16, 185, 129, 0.05); border: 1px solid rgba(16, 185, 129, 0.15); border-radius: 8px; padding: 16px; display: flex; flex-direction: column;">
        <h3 style="font-size:15px; margin-bottom:6px; color:#10b981;">⚡ Synonyms Matcher</h3>
        <p style="font-size:12px; color:var(--ink-soft); flex:1; line-height:1.4;">Match advanced terms to their synonyms against the clock. Compete for the high score!</p>
        <div style="margin-top:14px;">
          <button class="tb-text-btn dark" onclick="startSynonymsMatcher()" style="background:#10b981; border-color:#10b981; width:100%;">Play Matcher Game</button>
        </div>
      </div>
    </div>
    
    <div style="font-size:12.5px; color:var(--ink-mute); border-top:1px solid var(--line-soft); padding-top:12px; display:flex; justify-content:space-between; align-items:center;">
      <span>Pool: <strong>${readPool.length}</strong> read words · <strong>${unreadPool.length}</strong> unread</span>
      <button class="tb-text-btn" onclick="closeVocabPractice()">Close</button>
    </div>
  `;
  document.getElementById('vocabPracticeModal').classList.add('show');
}
function closeVocabPractice() { document.getElementById('vocabPracticeModal').classList.remove('show'); }

function startQuiz(n, pool) {
  const progress = getVocabProgress();
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push({ ...w, catId, catLabel: cat.label, read: !!progress.read[vocabKey(catId, w.word)] });
    }
  }
  const source = (pool === 'read') ? allWords.filter(w => w.read) : allWords;
  if (source.length === 0) { toast('No words available — read some first', true); return; }
  // Shuffle and pick n
  const shuffled = [...source].sort(() => Math.random() - 0.5).slice(0, Math.min(n, source.length));
  quizWords = shuffled;
  quizUserAnswers = {};
  renderQuiz();
}

function renderQuiz() {
  const c = document.getElementById('vocabPracticeContent');
  c.innerHTML = `
    <h2>🎯 Practice Quiz — ${quizWords.length} words</h2>
    <p>For each meaning, type the matching word.</p>
    <div style="max-height:420px; overflow-y:auto; padding-right:4px;">
      ${quizWords.map((w, i) => `
        <div class="quiz-question">
          <div class="quiz-question-prompt">
            <strong>${i+1}.</strong> <em>${escapeHtml(w.catLabel)}</em><br>
            ${escapeHtml(w.meaning)}
          </div>
          <input type="text" id="quiz-q-${i}" placeholder="Your answer…" autocomplete="off" spellcheck="false">
          <div class="quiz-result" id="quiz-r-${i}"></div>
        </div>
      `).join('')}
    </div>
    <div class="modal-actions">
      <button class="tb-text-btn" onclick="closeVocabPractice()">Cancel</button>
      <button class="tb-text-btn dark" onclick="submitQuiz()">Check answers</button>
    </div>
  `;
  setTimeout(() => document.getElementById('quiz-q-0')?.focus(), 60);
}

function submitQuiz() {
  let correct = 0;
  for (let i = 0; i < quizWords.length; i++) {
    const w = quizWords[i];
    const input = document.getElementById(`quiz-q-${i}`);
    const r = document.getElementById(`quiz-r-${i}`);
    const ans = (input?.value || '').trim().toLowerCase();
    const target = w.word.toLowerCase();
    const targetStem = target.replace(/(ation|isation|ing|ed|ies|es|s)$/, '');
    const isOk = ans === target || (ans.length >= 4 && ans.startsWith(targetStem.slice(0, Math.min(5, targetStem.length))) && Math.abs(ans.length - target.length) <= 4);
    if (isOk) {
      correct++;
      r.className = 'quiz-result show ok';
      r.textContent = `✓ Correct: ${w.word}`;
    } else {
      r.className = 'quiz-result show fail';
      r.textContent = `✗ Answer: ${w.word}`;
    }
    if (input) input.disabled = true;
  }
  // Save practice result
  const progress = getVocabProgress();
  if (!progress.practiceHistory) progress.practiceHistory = [];
  progress.practiceHistory.push({
    date: Date.now(),
    total: quizWords.length,
    correct: correct,
    pct: Math.round(correct / quizWords.length * 100)
  });
  if (progress.practiceHistory.length > 50) progress.practiceHistory = progress.practiceHistory.slice(-50);
  saveVocabProgress();

  // Show summary
  const c = document.getElementById('vocabPracticeContent');
  const summary = document.createElement('div');
  summary.style.cssText = 'background: var(--bg-card); border: 2px solid var(--accent); border-radius: 8px; padding: 14px 18px; margin: 14px 0; font-size: 14px;';
  summary.innerHTML = `
    <strong>Score: ${correct} / ${quizWords.length}</strong> (${Math.round(correct/quizWords.length*100)}%)
    <div style="margin-top:6px; font-size:12px; color:var(--ink-soft);">
      ${correct === quizWords.length ? 'Perfect! 🎉' :
        correct >= quizWords.length * 0.7 ? 'Great work — keep practising the ones you missed.' :
        correct >= quizWords.length * 0.4 ? 'Good effort. Review those words and try again.' :
        'Read through the words again — you\'ll improve fast.'}
    </div>
  `;
  c.insertBefore(summary, c.firstChild);
  // Replace footer buttons
  const footer = c.querySelector('.modal-actions');
  if (footer) {
    footer.innerHTML = `
      <button class="tb-text-btn" onclick="closeVocabPractice()">Close</button>
      <button class="tb-text-btn dark" onclick="openVocabPractice()">New quiz</button>
    `;
  }
}


// ============================================================
//  ADMIN — VOCAB MANAGEMENT (add new words globally)
// ============================================================
// Admin-added words are stored in Firestore at /admin/vocab and merged
// into the in-memory VOCAB_DATA at app load.
async function loadGlobalVocabExtras() {
  if (offlineMode) return;
  try {
    const res = await fetch(API_URL + '/api/vocab/extras');
    if (!res.ok) throw new Error('Status ' + res.status);
    const d = await res.json();
    const extras = d.extras || {};
    // Merge into VOCAB_DATA
    for (const catId of Object.keys(extras)) {
      if (!VOCAB_DATA[catId]) continue;
      const existingWords = new Set(VOCAB_DATA[catId].words.map(w => w.word.toLowerCase()));
      for (const w of (extras[catId] || [])) {
        if (!existingWords.has(w.word.toLowerCase())) {
          VOCAB_DATA[catId].words.push({ ...w, _admin: true });
          existingWords.add(w.word.toLowerCase());
        }
      }
    }
    console.log('Vocab extras loaded:', Object.keys(extras).length, 'categories with admin words');
  } catch (err) {
    console.warn('Could not load admin vocab extras:', err);
  }
}

function adminSwitchTab(tab) {
  document.getElementById('adminTabUsers').style.display = (tab === 'users') ? '' : 'none';
  document.getElementById('adminTabPassages').style.display = (tab === 'passages') ? '' : 'none';
  document.getElementById('adminTabVocab').style.display = (tab === 'vocab') ? '' : 'none';

  const usersBtn = document.getElementById('adminTabUsersBtn');
  const passagesBtn = document.getElementById('adminTabPassagesBtn');
  const vocabBtn = document.getElementById('adminTabVocabBtn');

  usersBtn.style.background = (tab === 'users') ? 'var(--ink)' : '';
  usersBtn.style.color = (tab === 'users') ? '#fff' : '';
  if (passagesBtn) {
    passagesBtn.style.background = (tab === 'passages') ? 'var(--ink)' : '';
    passagesBtn.style.color = (tab === 'passages') ? '#fff' : '';
  }
  vocabBtn.style.background = (tab === 'vocab') ? 'var(--ink)' : '';
  vocabBtn.style.color = (tab === 'vocab') ? '#fff' : '';

  if (tab === 'vocab') populateAdminVocabCategorySelect();
  if (tab === 'passages') {
    if (typeof loadAdminPassages === 'function') loadAdminPassages();
  }
}

function populateAdminVocabCategorySelect() {
  const select = document.getElementById('adminVocabCat');
  const current = select.value;
  const sorted = Object.entries(VOCAB_DATA).sort((a, b) => (a[1].order || 99) - (b[1].order || 99));
  select.innerHTML = '<option value="">— Pick a category —</option>' +
    sorted.map(([id, cat]) => `<option value="${id}">${cat.icon} ${escapeHtml(cat.label)} (${cat.words.length} words)</option>`).join('');
  if (current && VOCAB_DATA[current]) select.value = current;
}

function renderAdminVocabList() {
  const catId = document.getElementById('adminVocabCat').value;
  const list = document.getElementById('adminVocabList');
  if (!catId || !VOCAB_DATA[catId]) {
    list.innerHTML = '<div style="text-align:center; color:var(--ink-mute); padding:24px; font-style:italic; font-family:var(--serif);">Pick a category above to see its words.</div>';
    return;
  }
  const cat = VOCAB_DATA[catId];
  list.innerHTML = cat.words.map((w, i) => `
    <div style="display:flex; align-items:center; gap:10px; padding:8px 12px; border-bottom:1px solid var(--line);">
      <div style="flex:1;">
        <div style="font-weight:600; font-family:var(--serif); font-size:14px;">
          ${escapeHtml(w.word)}
          <span style="font-size:12px; color:var(--ink-mute); font-weight:400; font-style:italic; margin-left:6px;">${escapeHtml(w.pos || '')} · ${escapeHtml(w.level || 'C1')}</span>
          ${w._admin ? '<span style="background:#8fd18f; color:#fff; font-size:12px; padding:1px 6px; border-radius:3px; margin-left:6px;">ADMIN</span>' : ''}
        </div>
        <div style="font-size:12px; color:var(--ink-soft); margin-top:2px;">${escapeHtml((w.meaning || '').slice(0, 90))}${(w.meaning || '').length > 90 ? '…' : ''}</div>
      </div>
      ${w._admin ? `<button class="tb-text-btn" onclick="deleteAdminWord('${catId}', '${escapeHtml(w.word).replace(/'/g, "\\'")}')" style="font-size:12px; padding:4px 10px;">Delete</button>` : '<span style="font-size:12px; color:var(--ink-mute); font-style:italic; padding:0 6px;">seed</span>'}
    </div>
  `).join('');
}

function openAddWord() {
  const catId = document.getElementById('adminVocabCat').value;
  if (!catId) { toast('Pick a category first', true); return; }
  document.getElementById('addWordCatId').value = catId;
  document.getElementById('addWordEditId').value = '';
  document.getElementById('addWordTitle').textContent = `+ Add Word to ${VOCAB_DATA[catId].label}`;
  ['addWordWord', 'addWordPos', 'addWordMeaning', 'addWordEx1', 'addWordEx2', 'addWordEx3', 'addWordCompare'].forEach(id => {
    document.getElementById(id).value = '';
  });
  document.getElementById('addWordLevel').value = 'C1';
  document.getElementById('addWordModal').classList.add('show');
  setTimeout(() => document.getElementById('addWordWord').focus(), 60);
}
function closeAddWord() { document.getElementById('addWordModal').classList.remove('show'); }

async function saveNewWord() {
  const catId = document.getElementById('addWordCatId').value;
  if (!catId || !VOCAB_DATA[catId]) { toast('Category missing', true); return; }
  const word = document.getElementById('addWordWord').value.trim();
  const meaning = document.getElementById('addWordMeaning').value.trim();
  const ex1 = document.getElementById('addWordEx1').value.trim();
  const ex2 = document.getElementById('addWordEx2').value.trim();
  const ex3 = document.getElementById('addWordEx3').value.trim();

  if (!word) { toast('Word is required', true); return; }
  if (!meaning) { toast('Meaning is required', true); return; }
  if (!ex1 || !ex2) { toast('Please provide at least 2 example sentences', true); return; }

  // Check duplicate
  const exists = VOCAB_DATA[catId].words.some(w => w.word.toLowerCase() === word.toLowerCase());
  if (exists) { toast(`"${word}" already exists in this category`, true); return; }

  const newWord = {
    word,
    pos: document.getElementById('addWordPos').value.trim() || 'noun',
    level: document.getElementById('addWordLevel').value || 'C1',
    meaning,
    examples: [ex1, ex2, ex3].filter(Boolean),
    _admin: true
  };
  const compare = document.getElementById('addWordCompare').value.trim();
  if (compare) newWord.compare = compare;

  // Push into in-memory VOCAB_DATA so the UI reflects immediately
  VOCAB_DATA[catId].words.push(newWord);

  try {
    const getRes = await fetch(API_URL + '/api/vocab/extras');
    if (!getRes.ok) throw new Error('Failed to fetch vocab extras');
    const getD = await getRes.json();
    let extras = getD.extras || {};

    if (!extras[catId]) extras[catId] = [];
    const persistable = { ...newWord };
    delete persistable._admin;
    extras[catId].push(persistable);

    const postRes = await fetch(API_URL + '/api/admin/vocab/extras', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ extras })
    });
    if (!postRes.ok) throw new Error('Failed to save vocab extras: ' + postRes.status);
    toast(`"${word}" added — visible to all students ✓`);
  } catch (err) {
    // Roll back in-memory addition
    VOCAB_DATA[catId].words = VOCAB_DATA[catId].words.filter(w => w !== newWord);
    toast('Save failed: ' + err.message, true);
    return;
  }

  closeAddWord();
  renderAdminVocabList();
  populateAdminVocabCategorySelect();  // update word counts
}

async function deleteAdminWord(catId, word) {
  if (!VOCAB_DATA[catId]) return;
  if (!await portalConfirm(`Remove "${word}" from ${VOCAB_DATA[catId].label}?\n\nThis removes it for all students.`, { title:'Remove vocabulary item', confirmLabel:'Remove word', destructive:true })) return;

  const before = VOCAB_DATA[catId].words.length;
  VOCAB_DATA[catId].words = VOCAB_DATA[catId].words.filter(w => !(w.word === word && w._admin));
  if (VOCAB_DATA[catId].words.length === before) {
    toast(`Could not find admin-added word "${word}"`, true);
    return;
  }

  try {
    const getRes = await fetch(API_URL + '/api/vocab/extras');
    if (!getRes.ok) throw new Error('Failed to fetch vocab extras');
    const getD = await getRes.json();
    let extras = getD.extras || {};

    if (extras[catId]) {
      extras[catId] = extras[catId].filter(w => w.word !== word);
      if (extras[catId].length === 0) delete extras[catId];
    }

    const postRes = await fetch(API_URL + '/api/admin/vocab/extras', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ extras })
    });
    if (!postRes.ok) throw new Error('Failed to save delete');
    toast(`"${word}" deleted ✓`);
  } catch (err) {
    toast('Delete sync failed: ' + err.message, true);
  }
  renderAdminVocabList();
  populateAdminVocabCategorySelect();
}


// ============================================================
//  AI-SUGGEST VOCABULARY WORDS (admin)
//  Two-pass flow:
//    1. Fetch 20 candidate words (cheap — names + one-line meanings)
//    2. Admin ticks which to keep
//    3. Generate full details (definition + 3 examples + compare) for kept ones
//    4. Admin reviews, clicks Save All
// ============================================================
let suggestState = { catId: null, suggestions: [], details: [] };

async function openSuggestWords() {
  if (!isAdmin()) {
    toast('Admin only', true);
    return;
  }
  const catSelect = document.getElementById('adminVocabCat');
  if (!catSelect) {
    console.error('Suggest: adminVocabCat dropdown not found in DOM');
    toast('Category dropdown missing — refresh and try again', true);
    return;
  }
  const catId = catSelect.value;
  if (!catId) {
    toast('Pick a category from the dropdown first', true);
    return;
  }
  const cat = VOCAB_DATA[catId];
  if (!cat) {
    console.error('Suggest: category not in VOCAB_DATA:', catId);
    toast('Category not found', true);
    return;
  }
  const modal = document.getElementById('suggestWordsModal');
  if (!modal) {
    console.error('Suggest: suggestWordsModal element not found');
    toast('Suggest modal missing — refresh page', true);
    return;
  }
  suggestState = { catId, suggestions: [], details: [] };
  document.getElementById('suggestCatId').value = catId;
  document.getElementById('suggestTitle').textContent = `🤖 Suggest words for "${cat.label}"`;
  // Stage 1: loading
  suggestShowStage(1);
  document.getElementById('suggestStage1Msg').textContent = `Asking AI for 20 fresh ${cat.label} words…`;
  modal.classList.add('show');

  // Build the prompt
  const existing = cat.words.map(w => w.word).join(', ');
  const prompt = `You are a vocabulary expert for IELTS / PTE preparation at the C1-C2 (advanced) level.

CATEGORY: ${cat.label}

Already-included words to AVOID duplicating:
${existing}

Suggest 20 NEW C1 or C2 level words or short phrases that are commonly used when discussing "${cat.label}" topics, especially in formal essays. Bias toward useful, high-frequency academic vocabulary that students would benefit from. Avoid obscure words.

For each, give one short line (≤90 chars) describing what it means.

Return ONLY a JSON array — no preamble, no markdown fences. Format:
[
  {"word": "litigation", "pos": "noun", "level": "C1", "preview": "The process of taking legal action through courts."},
  {"word": "incarceration", "pos": "noun", "level": "C2", "preview": "..."}
]`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 1500,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.error('Suggest: /api/openai-text error body:', errText);
      throw new Error(`Server returned ${res.status} — see console for details`);
    }
    const data = await res.json();
    const text = (data.content || []).map(c => c.text || '').join('').trim();
    const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    let words = cleanAndParseJSON(text);
    if (!Array.isArray(words) || words.length === 0) throw new Error('AI returned no suggestions');

    // Mark which words already exist in this category
    const existingLc = new Set(cat.words.map(w => w.word.toLowerCase()));
    suggestState.suggestions = words.map(w => ({
      word: String(w.word || '').trim(),
      pos: String(w.pos || 'noun').trim(),
      level: String(w.level || 'C1').trim(),
      preview: String(w.preview || '').trim(),
      duplicate: existingLc.has(String(w.word || '').toLowerCase().trim()),
      checked: !existingLc.has(String(w.word || '').toLowerCase().trim())  // default: tick all non-duplicates
    })).filter(w => w.word);

    renderSuggestionList();
    suggestShowStage(2);
    document.getElementById('suggestNextBtn').style.display = '';
    document.getElementById('suggestNextBtn').textContent = 'Generate details →';
  } catch (err) {
    console.error(err);
    document.getElementById('suggestStage1Msg').innerHTML = `<span style="color:var(--accent-deep);">Could not get suggestions: ${escapeHtml(err.message)}</span>`;
  }
}

function suggestShowStage(stage) {
  for (let i = 1; i <= 4; i++) {
    document.getElementById(`suggestStage${i}`).style.display = (i === stage) ? '' : 'none';
  }
}

function renderSuggestionList() {
  const list = document.getElementById('suggestList');
  list.innerHTML = suggestState.suggestions.map((w, i) => `
    <label style="display:flex; align-items:center; gap:10px; padding:7px 10px; border-radius:4px; cursor:${w.duplicate ? 'not-allowed' : 'pointer'}; ${w.duplicate ? 'opacity:0.4;' : ''}" onmouseover="this.style.background='var(--bg-card)';" onmouseout="this.style.background='';">
      <input type="checkbox" ${w.checked ? 'checked' : ''} ${w.duplicate ? 'disabled' : ''} onchange="toggleSuggestion(${i}, this.checked)">
      <div style="flex:1; line-height:1.4;">
        <strong style="font-family:var(--serif); font-size:14px;">${escapeHtml(w.word)}</strong>
        <span style="color:var(--ink-mute); font-size:12px; margin-left:6px;">${escapeHtml(w.pos)} · ${escapeHtml(w.level)}</span>
        ${w.duplicate ? '<span style="background:#bbb; color:#fff; font-size:12px; padding:1px 5px; border-radius:3px; margin-left:6px;">EXISTS</span>' : ''}
        <div style="font-size:12px; color:var(--ink-soft); margin-top:2px;">${escapeHtml(w.preview)}</div>
      </div>
    </label>
  `).join('');
  updateSuggestCount();
}

function toggleSuggestion(idx, checked) {
  if (suggestState.suggestions[idx]) {
    suggestState.suggestions[idx].checked = checked;
    updateSuggestCount();
  }
}

function toggleAllSuggestions(on) {
  for (const w of suggestState.suggestions) {
    if (!w.duplicate) w.checked = on;
  }
  renderSuggestionList();
}

function updateSuggestCount() {
  const n = suggestState.suggestions.filter(w => w.checked && !w.duplicate).length;
  document.getElementById('suggestPickedCount').textContent = `${n} selected`;
  document.getElementById('suggestNextBtn').disabled = (n === 0);
}

async function suggestNextStep() {
  // Called from stage 2 (Generate details) or stage 4 (Save all)
  const stage4Visible = document.getElementById('suggestStage4').style.display !== 'none';
  if (stage4Visible) {
    await saveAllSuggestions();
  } else {
    await generateAllDetails();
  }
}

async function generateAllDetails() {
  const picked = suggestState.suggestions.filter(w => w.checked && !w.duplicate);
  if (picked.length === 0) { toast('Pick at least one word', true); return; }

  suggestShowStage(3);
  document.getElementById('suggestNextBtn').style.display = 'none';
  document.getElementById('suggestStage3Msg').textContent = `Generating full cards for ${picked.length} word${picked.length === 1 ? '' : 's'}…`;

  const cat = VOCAB_DATA[suggestState.catId];
  const wordsJson = JSON.stringify(picked.map(w => ({ word: w.word, pos: w.pos, level: w.level })));

  const prompt = `You are a vocabulary expert for IELTS / PTE preparation at the C1-C2 level.

For the following words in the "${cat.label}" category, generate a full card for each.

Words: ${wordsJson}

For each word produce:
- "word": the word itself (exact)
- "pos": part of speech (use the one provided, or refine if needed)
- "level": "C1" or "C2"
- "meaning": one clear plain-English definition (one sentence, ≤180 chars)
- "examples": exactly 3 natural example sentences showing the word in real use. Each ≤120 chars. Should sound like sentences a student would meet in essays or articles.
- "compare": (OPTIONAL — include only if useful) a one-line note comparing this word with a similar word students might confuse it with. Format: "vs. X: ..." (≤140 chars). Omit entirely if no useful comparison.

Return ONLY a JSON array — no preamble, no markdown fences. Format:
[
  {"word":"litigation","pos":"noun","level":"C1","meaning":"...","examples":["...","...","..."],"compare":"vs. lawsuit: ..."},
  ...
]`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 8000,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    const data = await res.json();
    const text = (data.content || []).map(c => c.text || '').join('').trim();
    const jsonText = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
    let details = cleanAndParseJSON(text);
    if (!Array.isArray(details)) throw new Error('AI response was not a list');

    // Normalise / validate each entry
    suggestState.details = details
      .filter(d => d && d.word && d.meaning && Array.isArray(d.examples) && d.examples.length > 0)
      .map(d => ({
        word: String(d.word).trim(),
        pos: String(d.pos || 'noun').trim(),
        level: (String(d.level || 'C1').trim().toUpperCase() === 'C2') ? 'C2' : 'C1',
        meaning: String(d.meaning).trim(),
        examples: d.examples.map(e => String(e).trim()).filter(Boolean).slice(0, 3),
        compare: d.compare ? String(d.compare).trim() : '',
        keep: true  // default: keep all generated
      }))
      .filter(d => d.examples.length >= 2);

    if (suggestState.details.length === 0) throw new Error('AI returned no valid word details');

    renderDetailsPreview();
    suggestShowStage(4);
    document.getElementById('suggestNextBtn').style.display = '';
    document.getElementById('suggestNextBtn').textContent = `Save ${suggestState.details.length} words →`;
  } catch (err) {
    console.error(err);
    document.getElementById('suggestStage3Msg').innerHTML = `<span style="color:var(--accent-deep);">${escapeHtml(err.message)}</span>`;
    setTimeout(() => {
      suggestShowStage(2);
      document.getElementById('suggestNextBtn').style.display = '';
    }, 2500);
  }
}

function renderDetailsPreview() {
  const c = document.getElementById('suggestPreview');
  c.innerHTML = suggestState.details.map((d, i) => `
    <div style="background:var(--bg-card); border:1px solid var(--line); border-radius:8px; padding:12px 14px; margin-bottom:10px;">
      <div style="display:flex; align-items:center; gap:10px; margin-bottom:6px;">
        <input type="checkbox" ${d.keep ? 'checked' : ''} onchange="suggestState.details[${i}].keep = this.checked; updateSaveBtnCount();">
        <strong style="font-family:var(--serif); font-size:15px;">${escapeHtml(d.word)}</strong>
        <span style="color:var(--ink-mute); font-size:12px; font-style:italic;">${escapeHtml(d.pos)}</span>
        <span style="background:var(--accent); color:#fff; font-size:12px; padding:2px 6px; border-radius:3px; font-weight:700; letter-spacing:0.07em;">${escapeHtml(d.level)}</span>
      </div>
      <div style="font-size:12.5px; line-height:1.55; color:var(--ink); margin:6px 0;">${escapeHtml(d.meaning)}</div>
      ${d.compare ? `<div style="background:#fff8e6; border-left:3px solid #b07a2a; padding:6px 10px; border-radius:0 4px 4px 0; font-size:12px; color:#5a4400; margin:6px 0;">${escapeHtml(d.compare)}</div>` : ''}
      <ul style="margin:6px 0 0; padding:0 0 0 18px; list-style:none;">
        ${d.examples.map(ex => `<li style="font-size:12px; color:var(--ink-soft); font-style:italic; line-height:1.5; padding:2px 0;">› ${escapeHtml(ex)}</li>`).join('')}
      </ul>
    </div>
  `).join('');
  updateSaveBtnCount();
}

function updateSaveBtnCount() {
  const n = suggestState.details.filter(d => d.keep).length;
  document.getElementById('suggestNextBtn').textContent = `Save ${n} word${n === 1 ? '' : 's'} →`;
  document.getElementById('suggestNextBtn').disabled = (n === 0);
}

async function saveAllSuggestions() {
  const toSave = suggestState.details.filter(d => d.keep);
  if (toSave.length === 0) { toast('Nothing to save', true); return; }
  const catId = suggestState.catId;
  if (!VOCAB_DATA[catId]) { toast('Category missing', true); return; }

  // Add to in-memory VOCAB_DATA
  const existing = new Set(VOCAB_DATA[catId].words.map(w => w.word.toLowerCase()));
  const newlyAdded = [];
  for (const d of toSave) {
    if (existing.has(d.word.toLowerCase())) continue;
    const w = {
      word: d.word,
      pos: d.pos,
      level: d.level,
      meaning: d.meaning,
      examples: d.examples,
      _admin: true
    };
    if (d.compare) w.compare = d.compare;
    VOCAB_DATA[catId].words.push(w);
    newlyAdded.push(w);
    existing.add(d.word.toLowerCase());
  }

  if (newlyAdded.length === 0) {
    toast('All those words already exist', true);
    return;
  }

  try {
    const getRes = await fetch(API_URL + '/api/vocab/extras');
    if (!getRes.ok) throw new Error('Failed to fetch vocab extras');
    const getD = await getRes.json();
    let extras = getD.extras || {};

    if (!extras[catId]) extras[catId] = [];
    for (const w of newlyAdded) {
      const persistable = { ...w };
      delete persistable._admin;
      extras[catId].push(persistable);
    }

    const postRes = await fetch(API_URL + '/api/admin/vocab/extras', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ extras })
    });
    if (!postRes.ok) throw new Error('Failed to save suggestions');
    toast(`Added ${newlyAdded.length} word${newlyAdded.length === 1 ? '' : 's'} to ${VOCAB_DATA[catId].label} ✓`);
  } catch (err) {
    // Rollback
    for (const w of newlyAdded) {
      VOCAB_DATA[catId].words = VOCAB_DATA[catId].words.filter(x => x !== w);
    }
    toast('Save failed: ' + err.message, true);
    return;
  }

  closeSuggestWords();
  renderAdminVocabList();
  populateAdminVocabCategorySelect();
}

function closeSuggestWords() {
  document.getElementById('suggestWordsModal').classList.remove('show');
  suggestState = { catId: null, suggestions: [], details: [] };
}


function syncSeedTopics() {
  let changed = false;
  SEED_TOPICS.forEach((t, i) => {
    const seedId = 'seed_' + i;
    const item = essays.find(e => e.id === seedId);
    if (!item) {
      essays.push({
        id: seedId,
        title: t.title,
        question: t.question,
        explanation: t.explanation,
        badge: t.badge || '',
        pros: '', cons: '', approach: '',
        intro: '', bp1: '', bp2: '', concl: '',
        vocab: 3,
        seedIdeas: '',
        questionType: t.type || '',
        secondaryFeatures: t.secondaryFeatures || []
      });
      changed = true;
    } else {
      if (item.title !== t.title) { item.title = t.title; changed = true; }
      if (item.question !== t.question) { item.question = t.question; changed = true; }
      if (item.explanation !== t.explanation) { item.explanation = t.explanation; changed = true; }
      if ((item.badge || '') !== (t.badge || '')) { item.badge = t.badge || ''; changed = true; }
      if (item.questionType !== t.type && t.type) { item.questionType = t.type; changed = true; }
      if (t.secondaryFeatures && JSON.stringify(item.secondaryFeatures || []) !== JSON.stringify(t.secondaryFeatures)) { item.secondaryFeatures = t.secondaryFeatures.slice(); changed = true; }
    }
  });
  return changed;
}

// ============================================================
function initOfflineMode() {
  // Pure browser-local mode (Firebase not configured OR user chose offline)
  offlineMode = true;
  const raw = safeLSGet('ipt_essays_v2');
  if (raw) {
    try { essays = JSON.parse(raw) || []; } catch (e) { essays = []; }
    currentId = safeLSGet('ipt_current_v2') || essays[0]?.id || null;
    const changed = syncSeedTopics();
    if (changed) {
      safeLSSet('ipt_essays_v2', JSON.stringify(essays));
    }
  } else {
    essays = SEED_TOPICS.map((t, i) => ({
      id: 'seed_' + i,
      title: t.title,
      question: t.question,
      explanation: t.explanation,
      badge: t.badge || '',
      pros: '', cons: '', approach: '',
      intro: '', bp1: '', bp2: '', concl: '',
      vocab: 3,
      seedIdeas: '',
      questionType: t.type || '',
      secondaryFeatures: t.secondaryFeatures || []
    }));
    currentId = essays[0].id;
    safeLSSet('ipt_essays_v2', JSON.stringify(essays));
    safeLSSet('ipt_current_v2', currentId);
  }
  // Override saveAll to write to localStorage in offline mode
  window.saveAll = function() {
    safeLSSet('ipt_essays_v2', JSON.stringify(essays));
    if (currentId) safeLSSet('ipt_current_v2', currentId);
  };
  // Hide cloud-only UI
  document.getElementById('userBadge').style.display = 'none';
  document.getElementById('syncIndicator').style.display = 'none';
  document.getElementById('quotaChip').style.display = 'none';
  removeAdminPortalEntry();
  // Boot the app
  renderList();
  loadCurrent();
  renderPreview();
  setZoom(0.7);
  switchSection('dashboard');
}

async function bootForUser(user) {
  currentUser = user;
  // Update badges
  document.getElementById('userBadge').style.display = '';
  document.getElementById('userName').textContent = user.email.split('@')[0];
  document.getElementById('userAvatar').textContent = (user.email[0] || '?').toUpperCase();
  removeAdminPortalEntry();
  // Load their data
  const ok = await loadUserData(user.uid);
  if (!ok) return;
  // Load admin-added vocab (merged into VOCAB_DATA — fire-and-forget)
  loadGlobalVocabExtras().catch(err => console.warn('vocab extras load failed:', err));
  hideLogin();
  updateQuotaChip();
  if (!currentId || !getCurrent()) currentId = essays[0]?.id || null;
  renderList();
  loadCurrent();
  renderPreview();
  setZoom(0.7);
  switchSection('dashboard');
}

function bootForLoggedOut() {
  currentUser = null;
  userProfile = null;
  essays = [];
  currentId = null;
  showLogin();
  // Reset the login form state
  document.getElementById('loginEmail').value = '';
  document.getElementById('loginPassword').value = '';
  const btn = document.getElementById('loginSubmit');
  btn.disabled = false;
  btn.textContent = isSignupMode ? 'Create account' : 'Sign in';
  hideLoginError();
}

async function initApp() {
  const bootAuthRevision = authFlowRevision;
  initialisePortalWorkspace();
  console.log('[IPT] Integrated app initializing...');
  window.FB = window.FB || { adminEmail: 'admin@ptewriting.com' };

  // Public display configuration does not need to delay authentication.
  fetch(API_URL + '/api/config').then(async res => {
    if (res.ok) {
      const cfg = await res.json();
      if (cfg.adminEmail) window.FB.adminEmail = cfg.adminEmail;
    }
  }).catch(() => console.log('Could not fetch /api/config — using hardcoded admin email'));

  // Check for admin impersonation token
  const urlParams = new URLSearchParams(window.location.search);
  let impToken = urlParams.get('impersonate') || sessionStorage.getItem('pte_impersonate_token');
  if (impToken) {
    showLoading(true);
    try {
      const r = await fetch(API_URL + '/api/impersonate/redeem?token=' + encodeURIComponent(impToken));
      if (r.ok) {
        const d = await r.json();
        if (d.success && d.username) {
          sessionStorage.setItem('pte_impersonate_token', impToken);
          sessionToken = impToken;

          // The token is now safely held in sessionStorage for this tab. Remove
          // it from the address bar/history so an 8-hour admin-view credential
          // is not left in copied URLs, screenshots, browser history or referrers.
          if (urlParams.has('impersonate')) {
            const cleanUrl = new URL(window.location);
            cleanUrl.searchParams.delete('impersonate');
            window.history.replaceState({}, document.title, cleanUrl.pathname + cleanUrl.search + cleanUrl.hash);
          }
          
          const banner = document.getElementById('impersonateBanner');
          if (banner) banner.style.display = 'flex';
          const nameEl = document.getElementById('impersonateName');
          if (nameEl) nameEl.textContent = d.username;
          
          await enterApp(d.username);
          showLoading(false);
          return;
        }
      }
    } catch (e) {
      console.error('Impersonation token verification failed:', e);
    }
    // Clear stale or invalid impersonation session
    sessionStorage.removeItem('pte_impersonate_token');
    const url = new URL(window.location);
    url.searchParams.delete('impersonate');
    window.history.replaceState({}, document.title, url.pathname + url.search);
    showLoading(false);
  }

  const last = LocalStore.getUserId();
  if (!last) {
    showLogin();
    return;
  }

  const savedSessionToken = getAuthStorageValue('pte_session_token');
  sessionToken = savedSessionToken;
  if (!savedSessionToken) {
    showLogin();
    return;
  }

  showLoading(true);
  let verdict = 'enter'; // enter | login
  try {
    const r = await fetch(API_URL + '/api/auth/check/' + encodeURIComponent(last), {
      headers: { 'x-session-token': savedSessionToken },
      cache: 'no-store'
    });
    if (r.ok) {
      const d = await r.json();
      if (d && d.exists === false) {
        verdict = 'login';
      } else if (d && d.blocked === true) {
        verdict = 'login';
        setTimeout(() => toast('This account has been blocked. Contact your administrator.', true), 50);
      }
    } else if (r.status === 401 || r.status === 403) {
      verdict = 'login';
    }
  } catch (e) {
    // Network error — trust the saved session, enter offline
    verdict = 'enter';
  }

  // A manual login/register may have completed while the saved-session check
  // was in flight. Never let stale boot work overwrite the fresh session.
  if (bootAuthRevision !== authFlowRevision || sessionToken !== savedSessionToken) {
    showLoading(false);
    return;
  }

  if (verdict === 'login') {
    showLoading(false);
    LocalStore.setUserId('');
    removeAuthStorageValue('pte_session_token');
    if (sessionToken === savedSessionToken) sessionToken = '';
    showLogin();
  } else {
    await enterApp(last);
    showLoading(false);
  }
}

let portalWorkspace = null;
let portalCatalogue = null;
let portalDraftStore = null;
let portalDraftTimer = null;
let portalDraftRevision = 0;
let readingRuntimeLoadPromise = null;
let speakingRuntimeLoadPromise = null;
let writingLabRuntimeLoadPromise = null;
let studentProgressRuntimeLoadPromise = null;

function loadDeferredScript(src, key) {
  const existing = document.querySelector('script[data-deferred-module="' + key + '"]');
  if (existing?.dataset.loaded === 'true') return Promise.resolve();
  if (existing?._loadPromise) return existing._loadPromise;

  const script = existing || document.createElement('script');
  script.src = src;
  script.dataset.deferredModule = key;
  script.async = false;
  script._loadPromise = new Promise((resolve, reject) => {
    script.addEventListener('load', () => {
      script.dataset.loaded = 'true';
      resolve();
    }, { once: true });
    script.addEventListener('error', () => {
      script._loadPromise = null;
      script.remove();
      reject(new Error('Unable to load ' + key + '.'));
    }, { once: true });
  });
  if (!existing) document.head.appendChild(script);
  return script._loadPromise;
}

function ensureReadingRuntimeLoaded() {
  if (window.ReadingPractice) return Promise.resolve(window.ReadingPractice);
  if (readingRuntimeLoadPromise) return readingRuntimeLoadPromise;

  readingRuntimeLoadPromise = (async () => {
    const modules = [
      ['reading-predictions-sep-2026.js?v=1', 'reading predictions'],
      ['reading-mock-tools.js?v=sha256-454e25483be0', 'reading mock tools'],
      ['reading-exam-player.js?v=sha256-c12c5f003302', 'reading exam player'],
      ['reading-session-timing.js?v=1', 'reading session timing'],
      ['reading-review.js?v=sha256-0cc4bd4fb03c', 'reading review'],
      ['reading-practice.js?v=sha256-19fa2bb9d447', 'reading practice']
    ];
    // async=false preserves insertion/execution order while the dependency
    // downloads overlap. Initialise the practice client only after all succeed.
    await Promise.all(modules.slice(0,-1).map(([src,key])=>loadDeferredScript(src,key)));
    await loadDeferredScript(...modules.at(-1));
    if (!window.ReadingPractice) throw new Error('Reading practice did not initialise.');
    return window.ReadingPractice;
  })().catch(error => {
    readingRuntimeLoadPromise = null;
    throw error;
  });

  return readingRuntimeLoadPromise;
}

let speakingCueLoadPromise=null;
function ensureSpeakingCueLoaded(){
  if(window.SpeakingStartCue&&window.SpeakingImages)return Promise.resolve(window.SpeakingStartCue);
  if(!speakingCueLoadPromise)speakingCueLoadPromise=Promise.all([
    window.SpeakingStartCue?null:loadDeferredScript('/speaking-start-cue.js?v=sha256-75e64b87d5f8','speaking start sound'),
    window.SpeakingImages?null:loadDeferredScript('/speaking-images.js?v=sha256-64e96a99ea48','speaking image viewer')
  ]).then(()=>{
    if(!window.SpeakingStartCue||!window.SpeakingImages)throw Error('Speaking media did not load.');return window.SpeakingStartCue;
  }).catch(error=>{speakingCueLoadPromise=null;throw error;});
  return speakingCueLoadPromise;
}
function ensureSpeakingRuntimeLoaded() {
  if (window.SpeakingPractice) return Promise.resolve(window.SpeakingPractice);
  if (speakingRuntimeLoadPromise) return speakingRuntimeLoadPromise;

  speakingRuntimeLoadPromise = Promise.all([
    ensureSpeakingCueLoaded(),
    loadMockSpeechFeedback(),
    loadDeferredScript('/speech-review.js?v=sha256-57961051c46e','speech review').catch(()=>{}),
    loadDeferredScript('/speech-coach.js?v=sha256-7edad3d11e40','speech coaching').catch(()=>{}),
    window.SpeakingReferenceAudio?null:loadDeferredScript('/speaking-reference-audio.js?v=sha256-1d1b5145bd24', 'speaking reference audio').catch(()=>{})
  ]).then(()=>loadDeferredScript('speaking-practice.js?v=sha256-8fbc394fb8ad', 'speaking practice'))
    .then(() => {
      if (!window.SpeakingPractice) throw new Error('Speaking practice did not initialise.');
      return window.SpeakingPractice;
    })
    .catch(error => {
      speakingRuntimeLoadPromise = null;
      throw error;
    });

  return speakingRuntimeLoadPromise;
}

let speakingMockRuntimeLoadPromise=null;
let randomPracticeRuntimeLoadPromise;
function ensureRandomPracticeRuntimeLoaded(){
  if(window.RandomPractice)return Promise.resolve(window.RandomPractice);
  if(!randomPracticeRuntimeLoadPromise)randomPracticeRuntimeLoadPromise=loadDeferredScript('/random-practice.js?v=sha256-1a895d47f4d8','random practice sets').then(()=>{
    window.RandomPractice=window.RandomPracticeUI.createController(window,{getUserId:()=>currentUserId,launchSpeaking:request=>switchSection('speaking-practice-set',{mockRequest:request,...(request.attemptId?{routeHash:PortalWorkspace.questionHash('speaking-practice-set',{attempt:request.attemptId})}:{})}),launchWriting:request=>switchSection('listening-practice-set',{labRequest:request,...(request.attemptId?{routeHash:PortalWorkspace.questionHash('listening-practice-set',{attempt:request.attemptId})}:{})})});return window.RandomPractice;
  }).catch(error=>{randomPracticeRuntimeLoadPromise=null;throw error;});return randomPracticeRuntimeLoadPromise;
}
function loadMockSpeechFeedback() {
  return loadDeferredScript('/mock-speech-feedback.js?v=sha256-32fa0289edf7', 'mock speech feedback').catch(() => {});
}
function ensureSpeakingMockRuntimeLoaded() {
  if(window.SpeakingMock)return Promise.resolve(window.SpeakingMock);
  if(!speakingMockRuntimeLoadPromise)speakingMockRuntimeLoadPromise=Promise.all([ensureSpeakingCueLoaded(),loadMockSpeechFeedback()]).then(()=>loadDeferredScript('/speaking-mock-client.js?v=sha256-096de4a2c346','speaking mock')).then(()=>{if(!window.SpeakingMock)throw Error('Speaking mock did not load.');return window.SpeakingMock;}).catch(error=>{speakingMockRuntimeLoadPromise=null;throw error;});
  return speakingMockRuntimeLoadPromise;
}
let fullMockRuntimeLoadPromise = null;
function ensureFullMockRuntimeLoaded() {
  if (window.FullMock) return Promise.resolve(window.FullMock);
  if (!fullMockRuntimeLoadPromise) fullMockRuntimeLoadPromise = loadMockSpeechFeedback().then(() => loadDeferredScript('/full-mock-report.js?v=sha256-d9275134ee43', 'full mock report'))
    .then(() => loadDeferredScript('/full-mock-client.js?v=sha256-d0e300a7d2e2', 'full mock'))
    .then(() => { if (!window.FullMock) throw Error('Full mock did not load.'); return window.FullMock; })
    .catch(error => { fullMockRuntimeLoadPromise = null; throw error; });
  return fullMockRuntimeLoadPromise;
}

function ensureWritingLabRuntimeLoaded() {
  if (window.WritingLab?.open) return Promise.resolve(window.WritingLab);
  if (writingLabRuntimeLoadPromise) return writingLabRuntimeLoadPromise;
  writingLabRuntimeLoadPromise = loadDeferredScript('/writing-lab-client.js?v=sha256-78ab1a58bc3e', 'writing lab')
    .then(() => {
      if (!window.WritingLab?.open) throw new Error('Writing practice did not initialise.');
      return window.WritingLab;
    })
    .catch(error => {
      writingLabRuntimeLoadPromise = null;
      throw error;
    });
  return writingLabRuntimeLoadPromise;
}

function ensureStudentProgressRuntimeLoaded() {
  if (window.StudentProgress?.create) return Promise.resolve(window.StudentProgress);
  if (studentProgressRuntimeLoadPromise) return studentProgressRuntimeLoadPromise;
  studentProgressRuntimeLoadPromise = loadDeferredScript('/student-progress.js?v=sha256-0de30624e25b', 'student progress')
    .then(() => {
      if (!window.StudentProgress?.create) throw new Error('Progress history did not initialise.');
      return window.StudentProgress;
    })
    .catch(error => {
      studentProgressRuntimeLoadPromise = null;
      throw error;
    });
  return studentProgressRuntimeLoadPromise;
}

let portalCatalogueProgressCache = { uid:'', at:0, value:null };
let portalWritingAttemptsCache = null;
async function getPortalWritingAttempts(engine='writing-lab') {
  const uid=canonicalClientUserId(currentUserId), token=sessionToken;
  if (!uid || !token) return [];
  portalWritingAttemptsCache ||= {};
  const prior=portalWritingAttemptsCache[engine];
  if (prior?.uid===uid && prior.token===token) {
    if (prior.pending) return prior.pending;
    if (prior.rows && Date.now()-prior.at<10000) return prior.rows;
  }
  const cache={uid,token,at:0,rows:null,pending:null};
  portalWritingAttemptsCache[engine]=cache;
  cache.pending=(async()=>{
    const endpoint=engine==='listening-mocks'?'/api/listening-mocks/attempts':'/api/writing-lab/attempts';
    const response=await fetch(API_URL+endpoint,{
      cache:'no-store',signal:AbortSignal.timeout(10000),headers:{'x-session-token':token}
    });
    if (!response.ok) throw Error('Saved attempts could not load.');
    const rows=await response.json();
    if (uid!==canonicalClientUserId(currentUserId) || token!==sessionToken) throw Error('Account session changed');
    cache.rows=Array.isArray(rows)?rows:[];
    cache.at=Date.now();
    return cache.rows;
  })();
  try { return await cache.pending; }
  finally { cache.pending=null; }
}
function practiceLastTime(value) {
  if (value == null) return 0;
  if (Array.isArray(value)) return value.reduce((max,item)=>Math.max(max,practiceLastTime(item)),0);
  if (typeof value !== 'object') return 0;
  let max=0;
  for (const key of ['finishedAt','updatedAt','date','timestamp','startedAt','createdAt']) {
    const raw=value[key], time=typeof raw==='string'?Date.parse(raw):Number(raw||0);
    if (Number.isFinite(time)) max=Math.max(max,time);
  }
  for (const item of Object.values(value)) if (item && typeof item==='object') max=Math.max(max,practiceLastTime(item));
  return max;
}
function setLatestPracticeMeta(target, route, time) {
  time=Number(time||0); if(!time)return;
  target[route] ||= {};
  target[route].lastAttempt=Math.max(Number(target[route].lastAttempt||0),time);
}
async function getPortalCatalogueProgress() {
  const uid=canonicalClientUserId(currentUserId), token=sessionToken;
  if (!uid) return { practice:{}, mocks:{} };
  if (portalCatalogueProgressCache.uid===uid && portalCatalogueProgressCache.token===token) {
    if (portalCatalogueProgressCache.pending) return portalCatalogueProgressCache.pending;
    if (Date.now()-portalCatalogueProgressCache.at<10000 && portalCatalogueProgressCache.value) return portalCatalogueProgressCache.value;
  }
  const cache={uid,token,at:0,value:null,pending:null};
  portalCatalogueProgressCache=cache;
  cache.pending=(async()=>{
    // These reads are independent. Share the attempts request with the dashboard
    // and start all three before awaiting any of them.
    const read=async(path,privateRead=false)=>{
      const response=await fetch(API_URL+path,{cache:'no-store',signal:AbortSignal.timeout(10000),
        ...(privateRead?{headers:{'x-session-token':token}}:{})});
      if (!response.ok) throw Error('Practice progress could not load.');
      return response.json();
    };
    const [catalogRead,speakingRead,writingRead,speakingMockRead,listeningMockRead]=await Promise.allSettled([
      read('/api/speaking/catalog',true),
      token?read('/api/speaking/attempts',true):Promise.resolve([]),
      token?getPortalWritingAttempts():Promise.resolve([]),
      token?read('/api/speaking-mocks/attempts',true):Promise.resolve([]),
      token?getPortalWritingAttempts('listening-mocks'):Promise.resolve([])
    ]);
    if (uid!==canonicalClientUserId(currentUserId) || token!==sessionToken) return {practice:{},mocks:{}};
    const result={ practice:{ swt:{count:Array.isArray(passages)?passages.length:0}, practice:{count:Array.isArray(essays)?essays.length:0} }, mocks:{} };
    try { setLatestPracticeMeta(result.practice,'swt',practiceLastTime(LocalStore.get(getPteStorageKey('history'))||{})); } catch (_) {}
    try { setLatestPracticeMeta(result.practice,'practice',practiceLastTime(getPracticeHistory())); } catch (_) {}
    try {
      if(catalogRead.status==='fulfilled'){
        const catalog=catalogRead.value;
        const routeBySpeakingType={ra:'speaking-ra',rs:'speaking-rs',di:'speaking-di',rl:'speaking-rl',sgd:'speaking-sgd',rts:'speaking-rts'};
        const counts={};
        for(const question of Array.isArray(catalog?.questions)?catalog.questions:[]){
          const route=routeBySpeakingType[question?.type];
          if(!route)continue;
          counts[route]=(counts[route]||0)+1;
        }
        for(const [route,count] of Object.entries(counts)){
          result.practice[route] ||= {};
          result.practice[route].count=count;
        }
      }
    } catch (_) {}
    try {
      const packed=localAccountProgress(uid)?.readingProgress;
      const reading=window.AccountProgress?.unpackReading ? window.AccountProgress.unpackReading(packed) : packed;
      const sessions=[reading?.session,...(reading?.drafts||[]),...(reading?.history||[])].filter(Boolean);
      const routeByType={dropdown:'reading-dropdown',mcma:'reading-mcma',reorder:'reading-reorder',wordbank:'reading-wordbank',mcsa:'reading-mcsa',hcs:'listening-hcs',hiw:'listening-hiw'};
      for(const session of sessions){
        const at=Number(session.finishedAt||session.updatedAt||session.startedAt||0);
        if(session.practiceUid){
          const type=session.questions?.[0]?.type,route=routeByType[type];
          if(route)setLatestPracticeMeta(result.practice,route,at);
        } else if(session.mode){
          const current=result.mocks[session.mode], done=!!session.done;
          if(!current || done || current.status!=='Done') result.mocks[session.mode]={status:done?'Done':'In progress',date:at};
        }
      }
    } catch (_) {}
    if(token){
      try{
        if(speakingRead.status==='fulfilled'){
          const rows=speakingRead.value;
          const routeBySpeakingType={ra:'speaking-ra',rs:'speaking-rs',di:'speaking-di',rl:'speaking-rl',sgd:'speaking-sgd',rts:'speaking-rts'};
          for(const attempt of Array.isArray(rows)?rows:[]){
            const route=routeBySpeakingType[attempt?.type];
            if(route)setLatestPracticeMeta(result.practice,route,practiceLastTime(attempt));
          }
        }
      }catch(_){}
      try{
        if(writingRead.status==='fulfilled'){
          const rows=writingRead.value;
          for(const attempt of Array.isArray(rows)?rows:[]){
            const at=Number(attempt.finishedAt||attempt.updatedAt||attempt._updatedAt||attempt.startedAt||0);
            if(attempt.kind==='sst')setLatestPracticeMeta(result.practice,'spoken-text',at);
            if(attempt.kind==='wfd')setLatestPracticeMeta(result.practice,'dictation',at);
            if(['lmcma','lfi','hcs','lmcsa','smw','hiw'].includes(attempt.kind))setLatestPracticeMeta(result.practice,'listening-'+attempt.kind,at);
            if(attempt.kind==='mock'&&attempt.testId){
              const done=attempt.status==='submitted', prior=result.mocks[attempt.testId];
              if(attempt.module==='listening'){if(!prior||at>prior.date)result.mocks[attempt.testId]={status:done?'Done':'In progress',date:at,attemptId:attempt.id,engine:'writing-lab'};}
              else if(!prior || done || prior.status!=='Done')result.mocks[attempt.testId]={status:done?'Done':'In progress',date:at};
            }
          }
        }
      }catch(_){}
    }
    if(speakingMockRead.status==='fulfilled')for(const a of speakingMockRead.value||[]){const prior=result.mocks[a.paperId],at=Number(a.startedAt||0);if(!prior||at>prior.date)result.mocks[a.paperId]={status:a.status==='active'?'In progress':'Done',date:at};}
    if(listeningMockRead.status==='fulfilled')for(const a of listeningMockRead.value||[]){const prior=result.mocks[a.paperId],at=Number(a.submittedAt||a.createdAt||0);if(!prior||a.status==='active'||at>prior.date)result.mocks[a.paperId]={status:a.status==='active'?'In progress':'Done',date:at,attemptId:a.id,engine:'listening-mock'};}
    cache.at=Date.now();cache.value=result;
    return result;
  })();
  try { return await cache.pending; }
  finally {cache.pending=null;}
}

function initialisePortalWorkspace() {
  if (portalWorkspace) return;
  portalWorkspace = PortalWorkspace.createController({ document, window, onNavigate: switchSection, getUserId:()=>String(currentUserId||'').trim().toLowerCase() });
  portalCatalogue = PracticeCatalogue.createController({
    document, navigate: switchSection, canAccessSpeaking:canUseSpeaking, getSessionToken:()=>sessionToken,
    launchSpeaking: paperId => switchSection('speaking-run', {mockRequest:{paperId}}),
    launchReading: mockId => switchSection('reading', { readingRequest: { mockId } }),
    launchWriting: (testId,target) => switchSection(testId.startsWith('listening-mock-')?'listening-run':'writing-run', {labRequest:{testId,...(target?.legacy?{attemptId:target.attemptId}:{})},...(!target?.legacy&&target?.attemptId?{mockRequest:{attemptId:target.attemptId}}:{})}),
    getProgress: getPortalCatalogueProgress
  });
  // Progress and Writing Lab are loaded only when needed so the
  // dashboard can become interactive without parsing feature-specific clients.
  // Writing Lab is mounted directly in this document; navigation uses switchSection().
  // Access to storage can be denied by browser privacy settings.
  try { portalDraftStore = PortalWorkspace.createDraftStore(practiceStorage); } catch (_) { /* In-memory editing still works. */ }
  window.addEventListener('pagehide', savePortalEssayDraft);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') savePortalEssayDraft();
  });
}

async function openWritingLab(tab = 'mocks', options = {}) {
  const nextTab = Object.values(PortalWorkspace.routes).some(route => route.labTab === tab) ? tab : 'mocks';
  const request = { tab: nextTab, ...options, requestId: crypto.randomUUID() };
  try {
    const writingLab = await ensureWritingLabRuntimeLoaded();
    await writingLab.open(request);
  } catch (error) {
    const host=document.getElementById('lab');
    if(host)host.innerHTML='<div class="hub"><h2>Writing practice could not load</h2><p>'+escapeHtml(error.message||'Please retry.')+'</p><button class="primary" type="button" data-writing-retry>Retry</button></div>';
    host?.querySelector('[data-writing-retry]')?.addEventListener('click',()=>openWritingLab(nextTab,options),{once:true});
    toast(error.message || 'Writing practice could not load.', true);
  }
}

function resetWritingLabFrame() {
  window.WritingLab?.reset?.();
}

let speakingAccessUser = '', speakingAccessEnabled = false;
async function refreshSpeakingAccess(uid) {
  speakingAccessUser='';speakingAccessEnabled=false;
  const ownerToken=sessionToken;
  try {
    const response=await fetch(API_URL+'/api/speaking-access',{headers:{'x-session-token':ownerToken},cache:'no-store',signal:AbortSignal.timeout(10000)});
    const data=response.ok?await response.json():null;
    if(currentUserId===uid && sessionToken===ownerToken){speakingAccessUser=uid;speakingAccessEnabled=data?.enabled===true;}
  } catch (_) { /* Retry on the next sign-in or refresh. */ }
}
function canUseSpeaking(){return speakingAccessUser===currentUserId && speakingAccessEnabled;}
function switchSection(section, options = {}) {
  globalThis.EssayGuide?.close();
  if(String(section).startsWith('speaking-')&&!canUseSpeaking())section='dashboard';
  if (window.PortalExamMode?.isActive()) {
    portalWorkspace?.activate(section, { history:'replace', focus:false });
    return;
  }
  if(section!=='swt'&&portalWorkspace?.current()==='swt')window.PracticeWritingWorkspace?.suspendSwtClock();
  savePortalEssayDraft();
  if (section === 'practice') {
    openPractice(false, options);
    const request=options.essayRequest;
    if(request?.questionId&&!request.attemptId){
      if(request.feedback)window.PracticeWritingWorkspace?.openEmptyFeedback('essay',request.questionId,request.context);
      else window.PracticeWritingWorkspace?.openEssayQuestion(request.questionId,{resume:!request.ready,ready:request.ready,context:request.context||{queue:[]}});
    }
    else if(!request||request.library)window.PracticeWritingWorkspace?.openEssayMenu(request?.context);
    return;
  }
  if (section === 'vocab') { openVocab(options); return; }
  if (section === 'test-centre') section = 'mock-tests';
  // Older teacher assignments retain their original reading-engine question identity.
  if(['listening-hcs','listening-hiw'].includes(section) && options.readingRequest) section+='-bank';
  if(section==='listening-run'&&options.labRequest?.attemptId)section='listening-legacy-history';
  const route = PortalWorkspace.routes[section];
  if (route?.labTab) {
    portalWorkspace.activate(section, options);
    openWritingLab(route.labTab, {module:section.startsWith('listening-')?'listening':'writing',...(options.labRequest || {})});
    return;
  }

  const needsReadingRuntime = route?.pane === 'readingPane' && !window.ReadingPractice;
  const needsSpeakingRuntime = !!route?.speakingType && !window.SpeakingPractice;
  if (needsReadingRuntime) {
    const host = document.getElementById('readingPane');
    if (host) host.innerHTML = '<div class="reading-card" role="status">Preparing Reading practice…</div>';
  }
  if (needsSpeakingRuntime) {
    const host = document.getElementById('speakingPane');
    if (host) host.innerHTML = '<div class="speaking-card" role="status">Preparing Speaking practice…</div>';
  }

  const active = portalWorkspace.activate(section, options);
  const activeRoute = PortalWorkspace.routes[active];

  if (needsReadingRuntime) {
    const request = {
      mockOnly: active === 'reading',
      ...options.readingRequest,
      ...(activeRoute?.readingLibrary ? { libraryId: activeRoute.readingLibrary } : {})
    };
    ensureReadingRuntimeLoaded()
      .then(reading => {
        if (portalWorkspace.current() === active) reading.open(request);
      })
      .catch(error => {
        if (portalWorkspace.current() !== active) return;
        const host = document.getElementById('readingPane');
        if (host) {
          host.innerHTML = '<div class="reading-card" role="alert">Reading practice could not load. <button type="button" class="portal-button" data-reading-load-retry>Retry</button></div>';
          host.querySelector('[data-reading-load-retry]')?.addEventListener('click', () => switchSection(active, { ...options, history: 'replace' }), { once: true });
        }
        toast(error.message, true);
      });
  }

  if (needsSpeakingRuntime) {
    ensureSpeakingRuntimeLoaded()
      .then(speaking => {
        if (portalWorkspace.current() === active) speaking.open(activeRoute.speakingType, options.speakingRequest?.questionId, options.speakingRequest || {});
      })
      .catch(error => {
        if (portalWorkspace.current() !== active) return;
        const host = document.getElementById('speakingPane');
        if (host) {
          host.innerHTML = '<div class="speaking-card" role="alert">Speaking practice could not load. <button type="button" class="portal-button" data-speaking-load-retry>Retry</button></div>';
          host.querySelector('[data-speaking-load-retry]')?.addEventListener('click', () => switchSection(active, { ...options, history: 'replace' }), { once: true });
        }
        toast(error.message, true);
      });
  }

  if (active === 'progress') openStudentProgress();
  if (active === 'swt' && options.swtRequest?.feedback && options.swtRequest.timestamp==null) window.PracticeWritingWorkspace?.openEmptyFeedback('swt',options.swtRequest.passageId,options.swtRequest.context);
  else if (active === 'swt' && options.swtRequest && !options.swtRequest.library) openSavedSwtResponse(options.swtRequest);
  else if (active === 'swt') window.PracticeWritingWorkspace?.openSwtMenu(options.swtRequest?.context);
  if(active==='practice-sets')ensureRandomPracticeRuntimeLoaded().then(controller=>{if(portalWorkspace.current()===active)controller.open();}).catch(error=>{const host=document.getElementById('randomPracticePane');if(host)host.innerHTML='<p role="alert">Practice sets could not load. Return to Practice and retry.</p>';toast(error.message,true);});
  if (active === 'practice-hub') portalCatalogue.openPractice();
  if(activeRoute?.speakingMock)ensureSpeakingMockRuntimeLoaded().then(mock=>{if(portalWorkspace.current()===active)mock.open({...options.mockRequest,history:activeRoute.mockHistory});}).catch(error=>{const host=document.getElementById('speakingMockPane');if(host)host.innerHTML='<p role="alert">Speaking mock could not load. Return to Mock Tests and retry.</p>';toast(error.message,true);});
  if (activeRoute?.fullMock) ensureFullMockRuntimeLoaded().then(mock => { if (portalWorkspace.current() === active) (activeRoute.listeningMock?window.ListeningMock:mock).open({...options.mockRequest,...(activeRoute.listeningMock?{paperId:options.labRequest?.testId,historyOnly:!!activeRoute.mockHistory}:{})}); }).catch(error => { const host = document.getElementById('fullMockPane'); if (host) host.innerHTML = '<p role="alert">Full Mock could not load. Return to Mock Tests and retry.</p>'; toast(error.message, true); });
  if (activeRoute?.pane === 'mockTestsPane') portalCatalogue.openMocks({ module: route?.catalogueModule });
  if (active === 'dashboard') {
    updateDashboard();
    updatePortalResume();
  }
  // SWT's current passage, results tab and editor node stay intact.
}


let studentProgressController;
function openSavedSwtResponse(entry) {
  const owner = currentUserId, token = sessionToken;
  const generation = openSavedSwtResponse.generation = (openSavedSwtResponse.generation || 0) + 1;
  const same = () => owner === currentUserId && token === sessionToken
    && generation === openSavedSwtResponse.generation && portalWorkspace.current() === 'swt';
  const position = passages.findIndex(p => String(p.id) === String(entry.passageId));
  if (position < 0) { toast('This saved SWT passage is no longer available.', true); return; }
  if (entry.ready || entry.draft) {
    if (window.PracticeWritingWorkspace?.openSwtRoute) return window.PracticeWritingWorkspace.openSwtRoute(position + 1, entry);
    if (entry.draft) { setSwtPracticeMode('summary'); loadPassage(position + 1); showSwtScreen('swtPracticeScreen'); }
    return;
  }
  globalThis.PracticeWritingWorkspace?.suspendSwtClock();
  const resolve = () => {
    // Use the same owner-bound, reconciled snapshot as My Progress. Cloud
    // history may be retained in memory when browser storage is unavailable.
    const progress = localAccountProgress(owner), history = progress.history?.[entry.passageId] || [];
    const matches = entry.timestamp != null
      ? history.filter(a => String(a.timestamp) === String(entry.timestamp)
        && (entry.responseText === undefined || a.text === entry.responseText))
      : [history[entry.attemptIndex]].filter(Boolean);
    if (matches.length !== 1) return null;
    const saved = matches[0];
    if (entry.responseText !== undefined && saved.text !== entry.responseText) return null;
    const latest = progress.scores?.[entry.passageId];
    const result = latest && String(latest.__timestamp) === String(saved.timestamp) && latest.__text === saved.text ? latest : saved;
    return {saved,result};
  };
  const render = record => {
    if (!same()) return;
    const {saved,result} = record;
    currentPassageId = position + 1;
    loadStoredData();
    populatePassageDropdowns();
    updateResultsNav();
    showResults({...result,__timestamp:saved.timestamp}, passages[position], result.__spellData || saved.spellData || null, saved.text || '');
    showSwtScreen('swtResultsScreen');
    globalThis.PracticeWritingWorkspace?.presentSwtFeedback(entry,passages[position],saved);
  };
  const record = resolve();
  if (record) { render(record); return; }
  toast('Loading your saved SWT response…');
  return refreshPracticeHistory({force:true}).then(() => {
    if (!same()) return;
    const refreshed = resolve();
    if (refreshed) render(refreshed);
    else toast('This saved response could not be loaded. Return to My Progress and refresh to try again.', true);
  }).catch(() => {
    if (same()) toast('This saved response could not be loaded. Return to My Progress and refresh to try again.', true);
  });
}

function reviewSavedPractice(entry) {
  if (entry.engine === 'essay') {
    return switchSection('practice', {essayRequest:{attemptId:entry.id,questionId:entry.questionId,feedback:true},routeHash:PortalWorkspace.questionHash('practice',{question:entry.questionId,attempt:entry.id,feedback:true})});
  }
  if (entry.engine === 'swt') return switchSection('swt', {swtRequest:entry,routeHash:PortalWorkspace.questionHash('swt',{question:entry.passageId,attempt:entry.timestamp,feedback:true})});
  if (entry.engine === 'speaking') return switchSection(entry.route, {speakingRequest:{questionId:entry.questionId,attemptId:entry.id,navigation:true,feedback:true},routeHash:PortalWorkspace.questionHash(entry.route,{question:entry.questionId,attempt:entry.id,feedback:true})});
  if (entry.engine === 'reading') return switchSection(entry.route || 'reading', {readingRequest:{practiceUid:entry.practiceUid,attemptId:entry.id,feedback:true},routeHash:PortalWorkspace.questionHash(entry.route || 'reading',{question:entry.practiceUid,attempt:entry.id,feedback:true})});
  return switchSection(entry.route || 'writing-history', {labRequest:{testId:entry.testId,attemptId:entry.id,feedback:true},routeHash:PortalWorkspace.questionHash(entry.route || 'writing-history',{question:entry.testId,attempt:entry.id,feedback:true})});
}

function readStudentProgressSnapshot() {
  const owner=currentUserId;
  let reading = {};
  try {
    const packed = localAccountProgress(owner).readingProgress;
    reading = window.AccountProgress ? AccountProgress.unpackReading(packed) : packed;
  } catch (_) {}
  reading ||= {};
  const enrich = a => {
    if (!a || !a.done || !Array.isArray(a.questions)) return a;
    return window.ReadingPractice ? {...a,...ReadingPractice.totals(a)} : a;
  };
  reading = {...reading,history:(reading.history||[]).map(enrich),session:enrich(reading.session)};
  const progress = localAccountProgress(owner);
  return {
    reading,
    swt:progress.history||{},
    passages:passages.map(p=>({id:p.id,title:p.title,passageHash:p.passageHash})),
    essays:getPracticeHistory()
  };
}

function openStudentProgress() {
  if (!window.StudentProgress) {
    const pane = document.getElementById('progressPane');
    if (pane && !pane.children.length) pane.innerHTML = '<div class="dash-card" role="status">Preparing progress history…</div>';
    return ensureStudentProgressRuntimeLoaded()
      .then(() => {
        if (portalWorkspace.current() === 'progress') return openStudentProgress();
      })
      .catch(error => {
        if (portalWorkspace.current() !== 'progress') return;
        if (pane) pane.innerHTML = '<div class="dash-card" role="alert">Progress history could not load. <button type="button" class="portal-button" onclick="openStudentProgress()">Retry</button></div>';
        toast(error.message, true);
      });
  }
  if (!studentProgressController) studentProgressController = StudentProgress.create({
    document,
    identity: () => ({uid:currentUserId,token:sessionToken}),
    navigate: switchSection,
    review: reviewSavedPractice,
    loadLocal: readStudentProgressSnapshot,
    refreshLocal: async () => {
      const owner = currentUserId, token = sessionToken;
      // My Progress is an observation surface, so always pull the latest cloud
      // snapshot when it opens or the user presses Refresh. This avoids the
      // normal background-sync throttle hiding another device's recent work.
      await Promise.all([ensureReadingRuntimeLoaded(),(async()=>{
        if (syncQueued || LocalStore.get(`pte_${canonicalClientUserId(owner)}_syncPending`)) {
          if (typeof flushSync === 'function') await flushSync();
        }
        if (typeof refreshPracticeHistory === 'function') await refreshPracticeHistory({ force: true });
        else if (typeof resumeAccountSync === 'function') await resumeAccountSync();
      })()]);
      if (owner !== currentUserId || token !== sessionToken) throw Error('Account changed.');
      const snapshot=readStudentProgressSnapshot();
      if (window.ReadingPractice?.refreshProgress) snapshot.reading=await ReadingPractice.refreshProgress(snapshot.reading);
      if (owner !== currentUserId || token !== sessionToken) throw Error('Account changed.');
      return snapshot;
    }
  });
  return studentProgressController.open();
}

function togglePortalSecondary(section, button) {
  const pane = document.getElementById(section === 'vocab' ? 'vocabScreen' : 'practiceScreen');
  const open = pane.classList.toggle('portal-secondary-open');
  button.setAttribute('aria-expanded', String(open));
}

function closePortalSecondary(section) {
  const pane = document.getElementById(section === 'vocab' ? 'vocabScreen' : 'practiceScreen');
  pane.classList.remove('portal-secondary-open');
  pane.querySelector('.portal-secondary-toggle')?.setAttribute('aria-expanded', 'false');
}

function setPortalLibraryView(view) {
  if (!['topics', 'edit', 'preview'].includes(view)) view = 'edit';
  const pane = document.getElementById('libraryPane');
  pane.dataset.libraryView = view;
  pane.querySelectorAll('[data-library-view]').forEach(button => {
    button.setAttribute('aria-pressed', String(button.dataset.libraryView === view));
  });
}

function savePortalEssayDraft(options = {}) {
  clearTimeout(portalDraftTimer);
  if (!currentUserId || practiceState.view !== 'write') return false;
  if(practiceState.writeStep===1&&practiceState.questionSource==='library'&&!practiceState.essayText.trim())return true;
  const signature = JSON.stringify(['essayText', 'questionText', 'questionTitle', 'selectedQuestionId', 'questionSource', 'writeStep', 'sampleBand', 'timerEnabled', 'timerStartedAt', 'responseCountdown', 'responseDeadlineHandled', 'revisionParentId', 'submissionId', 'submissionSignature'].map(k => practiceState[k]));
  if (savePortalEssayDraft.owner === currentUserId && savePortalEssayDraft.signature === signature) return true;
  const saved = !!portalDraftStore?.write(currentUserId, practiceState);
  if (saved) {
    savePortalEssayDraft.owner = currentUserId;
    savePortalEssayDraft.signature = signature;
    portalDraftRevision = portalDraftStore?.read?.(currentUserId)?.updatedAt || 0;
  }
  const status = document.getElementById('practiceDraftStatus');
  if (status) {
    status.textContent = saved ? 'Draft saved on this device' : 'Draft is open here. Device saving is unavailable.';
    status.dataset.state = saved ? 'saved' : 'error';
  }
  if (!options.skipSync && typeof queueSync === 'function') queueSync({ localSaved: saved });
  return saved;
}

function queuePortalEssayDraft() {
  clearTimeout(portalDraftTimer);
  const status = document.getElementById('practiceDraftStatus');
  if (status) { status.textContent = 'Saving your draft…'; status.dataset.state = 'saving'; }
  portalDraftTimer = setTimeout(savePortalEssayDraft, 350);
}

function restorePortalEssayDraft(resetSession = false) {
  stopPracticeTimer();
  practiceState = emptyPracticeState();
  const draft = portalDraftStore?.read(currentUserId);
  portalDraftRevision = draft?.updatedAt || 0;
  if (draft && (draft.essayText.trim() || draft.questionText.trim())) {
    // Copy only fields produced by our draft schema, never arbitrary storage keys.
    for (const key of ['essayText', 'questionText', 'questionTitle', 'selectedQuestionId', 'questionSource', 'writeStep', 'sampleBand', 'timerEnabled', 'timerStartedAt', 'responseCountdown', 'responseDeadlineHandled', 'revisionParentId', 'submissionId', 'submissionSignature']) {
      practiceState[key] = draft[key];
    }
    practiceState.view = 'write';
  }
  savePortalEssayDraft.owner = currentUserId;
  savePortalEssayDraft.signature = JSON.stringify(['essayText', 'questionText', 'questionTitle', 'selectedQuestionId', 'questionSource', 'writeStep', 'sampleBand', 'timerEnabled', 'timerStartedAt', 'responseCountdown', 'responseDeadlineHandled', 'revisionParentId', 'submissionId', 'submissionSignature'].map(k => practiceState[k]));
  practiceRevision = null;
  document.getElementById('practiceContent').replaceChildren();
  if (resetSession) {
    currentVocabCategory = null;
    document.getElementById('vocabMainContent').replaceChildren();
    document.getElementById('vocabSearch').value = '';
  }
  updatePortalResume();
}

let portalResumeTarget = null;
let portalResumeFetchSerial = 0;
let portalResumeCache = { uid: '', at: 0, item: null };

function readingResumeRoute(session) {
  const type = session?.questions?.[session.index]?.type || session?.questions?.[0]?.type;
  return ({ dropdown:'reading-dropdown', mcma:'reading-mcma', reorder:'reading-reorder', wordbank:'reading-wordbank',
    mcsa:'reading-mcsa', hcs:'listening-hcs', hiw:'listening-hiw' })[type] || 'reading';
}

function localPortalResumeCandidate() {
  const candidates = [];
  const draft = portalDraftStore?.read(currentUserId);
  const writing = practiceState.view === 'write' && !!(practiceState.essayText.trim() || practiceState.questionText.trim());
  const reviewing = practiceState.view === 'loading';
  if ((draft?.essayText || '').trim() || writing || reviewing) {
    const text = writing ? practiceState.essayText : draft?.essayText || '';
    candidates.push({
      engine:'essay', at:Number(draft?.updatedAt || Date.now()), title:reviewing?'Essay feedback in progress':'Essay draft',
      detail:(writing ? practiceState.questionTitle : draft?.questionTitle) || 'Your unfinished response',
      subdetail:reviewing?'Feedback is still being prepared.':countWords(text)+' words saved'
    });
  }

  try {
    const packed = localAccountProgress()?.readingProgress;
    const reading = window.AccountProgress?.unpackReading ? window.AccountProgress.unpackReading(packed) : packed;
    const sessions = [reading?.session, ...(reading?.drafts || [])].filter(s => s && !s.done);
    const latest = sessions.sort((a,b)=>Number(b.updatedAt || b.startedAt || 0)-Number(a.updatedAt || a.startedAt || 0))[0];
    if (latest) {
      const q = latest.questions?.[latest.index];
      candidates.push({
        engine:'reading', id:latest.id, route:readingResumeRoute(latest), at:Number(latest.updatedAt || latest.startedAt || 0),
        title:latest.practiceUid ? (q?.title || 'Reading practice question') : (latest.name || 'Reading mock'),
        detail:latest.practiceUid ? (PortalWorkspace.routes[readingResumeRoute(latest)]?.title || 'Reading practice') : 'Question '+(Number(latest.index || 0)+1)+' of '+(latest.questions?.length || 1),
        subdetail:latest.deadline==null&&latest.pausedRemainingSeconds==null?'Saved progress':'Timer paused while you are away'
      });
    }
  } catch (_) {}

  return candidates.sort((a,b)=>b.at-a.at)[0] || null;
}

function applyPortalResumeCandidate(candidate) {
  const banner = document.getElementById('portalResume');
  if (!banner) return;
  portalResumeTarget = candidate || null;
  const resume = document.getElementById('portalPracticeResume');
  if (resume) resume.hidden = candidate?.engine !== 'essay';
  banner.hidden = !candidate;
  if (!candidate) return;
  document.getElementById('portalResumeTitle').textContent = 'Continue your last activity';
  document.getElementById('portalResumeDetail').textContent = candidate.title + ' · ' + candidate.detail + (candidate.subdetail ? ' · ' + candidate.subdetail : '');
  const button = document.getElementById('portalResumeButton');
  if (button) button.firstChild.textContent = 'Continue ';
}

async function refreshWritingPortalResume(localCandidate) {
  const uid = canonicalClientUserId(currentUserId), token = sessionToken, serial = ++portalResumeFetchSerial;
  if (!uid || !token) return;
  let item = null;
  if (portalResumeCache.uid === uid && portalResumeCache.token === token && Date.now() - portalResumeCache.at < 10000) item = portalResumeCache.item;
  else {
    try {
      const [rows,listening] = await Promise.all([getPortalWritingAttempts(),getPortalWritingAttempts('listening-mocks').catch(()=>[])]);
      const active = (Array.isArray(rows) ? rows : []).filter(a => ['active','ready'].includes(a.status))
        .sort((a,b)=>Number(b.startedAt || 0)-Number(a.startedAt || 0))[0];
      if (active) item = {
        engine:'writing-lab', id:active.id,
        route:active.kind==='mock'?(active.module==='listening'?'listening-legacy-history':'writing-run'):active.kind==='wfd'?'dictation':active.kind==='sst'?'spoken-text':'listening-'+active.kind,
        at:Number(active.startedAt || 0), title:active.title || 'Writing practice',
        detail:active.kind==='mock'?'Question '+(Number(active.index || 0)+1)+' of '+(active.questions || 1):'Saved listening practice',
        subdetail:active.kind==='mock'?'Timer continues while you are away':'Resume from your saved response'
      };
      const integrated=(Array.isArray(listening)?listening:[]).filter(a=>a.status==='active').sort((a,b)=>b.createdAt-a.createdAt)[0];
      if(integrated&&Number(integrated.createdAt)>=(item?.at||0))item={engine:'listening-mock',id:integrated.id,route:'listening-run',at:Number(integrated.createdAt),title:integrated.title,detail:integrated.completedCount+'/'+integrated.expectedCount+' questions completed',subdetail:'Your answers and recordings are saved'};
      portalResumeCache = { uid, token, at:Date.now(), item };
    } catch (_) { return; }
  }
  if (serial !== portalResumeFetchSerial || uid !== canonicalClientUserId(currentUserId) || token !== sessionToken) return;
  const latest = [localCandidate, item].filter(Boolean).sort((a,b)=>b.at-a.at)[0] || null;
  applyPortalResumeCandidate(latest);
}

function updatePortalResume() {
  if (document.body?.dataset?.section && document.body.dataset.section !== 'dashboard') return;
  const local = localPortalResumeCandidate();
  applyPortalResumeCandidate(local);
  refreshWritingPortalResume(local);
}

function resumePortalEssay() {
  if (practiceState.view !== 'write' && practiceState.view !== 'loading' && portalDraftStore?.read(currentUserId)) {
    restorePortalEssayDraft();
  }
  openPractice();
  document.getElementById('practiceEssayInput')?.focus();
}

function resumePortalActivity() {
  const target = portalResumeTarget || localPortalResumeCandidate();
  if (!target) return;
  if (target.engine === 'essay') return resumePortalEssay();
  if (target.engine === 'reading') return switchSection(target.route || 'reading', { readingRequest:{ attemptId:target.id } });
  if (target.engine === 'writing-lab') return switchSection(target.route || 'writing-run', { labRequest:{ attemptId:target.id } });
  if (target.engine === 'listening-mock') return switchSection('listening-run', { mockRequest:{ attemptId:target.id } });
}

window.addEventListener?.('pte:attempt-completed', () => {
  portalResumeCache.at = 0;
  portalWritingAttemptsCache = null;
  portalCatalogueProgressCache = {uid:'',at:0,value:null};
  if (document.body?.dataset?.section === 'dashboard') {
    updatePortalResume();
    renderTodayPlan();
  }
});

// Dashboard statistics renderer
function updateDashboard() {
  if (document.body?.dataset?.section && document.body.dataset.section !== 'dashboard') return;
  if (!document.getElementById('dashboardPane')) return;

  const total = essays.length;
  const written = essays.filter(e => essayStatus(e) === 'written').length;
  const draft = essays.filter(e => essayStatus(e) === 'draft').length;
  const empty = essays.filter(e => essayStatus(e) === 'empty').length;

  // Calculate percentage
  const percent = total > 0 ? Math.round((written / total) * 100) : 0;
  
  // Set counts
  document.getElementById('dashWrittenCount').textContent = written;
  document.getElementById('dashDraftCount').textContent = draft;
  document.getElementById('dashEmptyCount').textContent = empty;
  document.getElementById('dashPercent').textContent = percent;

  // Update SVG circular ring
  const circle = document.getElementById('dashProgressFill');
  if (circle) {
    const radius = circle.r.baseVal.value;
    const circumference = 2 * Math.PI * radius; // 213.628
    const offset = circumference - (percent / 100) * circumference;
    circle.style.strokeDashoffset = offset;
  }

  // Vocab read count
  const vocabProgress = getVocabProgress();
  const readCount = Object.keys(vocabProgress.read || {}).length;
  document.getElementById('dashVocabRead').textContent = readCount;

  // Average Practice Score
  const history = getPracticeHistory();
  const avgScoreEl = document.getElementById('dashAvgScore');
  const scoreDescEl = document.getElementById('dashScoreDesc');
  
  if (history.length > 0) {
    const sum = history.reduce((acc, h) => acc + (h.scores?.total || 0), 0);
    const avg = (sum / history.length).toFixed(1);
    avgScoreEl.textContent = avg;
    
    // Suggest feedback based on score
    if (avg >= 24) {
      scoreDescEl.innerHTML = '✨ <strong>Excellent profile!</strong> Consistent Band 9 potential. Focus on timing.';
    } else if (avg >= 20) {
      scoreDescEl.innerHTML = '👍 <strong>Strong performance.</strong> Refine structural cohesion.';
    } else {
      scoreDescEl.innerHTML = '💪 <strong>Keep writing!</strong> Target vocabulary variety and syntax variations.';
    }
  } else {
    avgScoreEl.textContent = '—';
    scoreDescEl.textContent = 'Submit a practice attempt to calculate your scoring profile.';
  }

  // SWT stats
  const swtHistory = LocalStore.get(getPteStorageKey('history')) || {};
  let totalSwtAttempts = 0;
  let swtScoresSum = 0;
  let swtScoresCount = 0;
  
  Object.keys(swtHistory).forEach(pid => {
    const list = swtHistory[pid];
    if (Array.isArray(list)) {
      totalSwtAttempts += list.length;
      list.forEach(att => {
        if (swtHistoryEstimate(att) !== null) {
          swtScoresSum += att.overall_score;
          swtScoresCount++;
        }
      });
    }
  });

  const swtAvg = swtScoresCount > 0 ? Math.round(swtScoresSum / swtScoresCount) : 0;
  const swtPassagesCount = Object.keys(swtHistory).length;
  
  const avgSwtScoreEl = document.getElementById('dashSwtAvgScore');
  if (avgSwtScoreEl) avgSwtScoreEl.textContent = swtScoresCount > 0 ? swtAvg : '—';
  
  const swtAttemptsEl = document.getElementById('dashSwtAttempts');
  if (swtAttemptsEl) swtAttemptsEl.textContent = totalSwtAttempts;

  const swtPassagesEl = document.getElementById('dashSwtPassages');
  if (swtPassagesEl) swtPassagesEl.textContent = swtPassagesCount;

  renderTodayPlan();

  // Quota Status
  updateDashboardQuota();

  // Render lists
  renderDashboardRecentPractice();
  renderDashboardRecentSwt();
  renderDashboardRecentEssays();

  // Glassmorphism dashboard interactive widgets
  try {
    updateDashboardStreak();
    renderDashboardCharts(currentDashboardChartMetric || 'swt');
    updateDailyVocabChallenge();
    renderDashboardActionItems();
  } catch (err) {
    console.error('Error rendering interactive widgets:', err);
  }
}

function updateDashboardQuota() {
  const essayEl = document.getElementById('dashQuotaEssay');
  const ideaEl = document.getElementById('dashQuotaIdea');
  if (!essayEl || !ideaEl) return;

  const used = userProfile?.quotaUsed || { essay: {}, idea: {} };
  const today = todayStamp();
  const usedEssay = used.essay[today] || 0;
  const usedIdea = used.idea[today] || 0;

  essayEl.textContent = `${DAILY_ESSAY_QUOTA - usedEssay} / ${DAILY_ESSAY_QUOTA}`;
  ideaEl.textContent = `${DAILY_IDEA_QUOTA - usedIdea} / ${DAILY_IDEA_QUOTA}`;
}

function renderDashboardRecentPractice() {
  const container = document.getElementById('dashRecentPractice');
  if (!container) return;
  
  const history = [...getPracticeHistory()].sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0)).slice(0, 3);
  if (history.length === 0) {
    container.innerHTML = '<div class="list-empty-state">No recent scored essays. Go to the Essay Practice tab to begin.</div>';
    return;
  }

  container.innerHTML = history.map(h => {
    const dVal = h.date ? new Date(h.date) : null;
    const date = dVal ? dVal.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
    const totalScore = h.scores?.total || 0;
    const scoreColor = totalScore >= 22 ? 'var(--accent)' : totalScore >= 18 ? '#b45309' : 'var(--ink-soft)';
    
    return `
      <button type="button" class="dash-list-item" data-attempt-id="${escapeHtml(h.id || '')}" onclick="openPractice(); viewPracticeAttempt(this.dataset.attemptId)">
        <div class="item-main">
          <div class="item-title">${escapeHtml(h.questionTitle || 'Untitled Practice')}</div>
          <div class="item-date">Completed on ${date}</div>
        </div>
        <div class="item-badge" style="background: ${scoreColor}20; color: ${scoreColor}">
          ${totalScore}/26
        </div>
      </button>
    `;
  }).join('');
}

function renderDashboardRecentEssays() {
  const container = document.getElementById('dashRecentEssays');
  if (!container) return;

  // Get active essays (draft or empty) first, then written
  const activeEssays = [...essays]
    .sort((a, b) => {
      const statusA = essayStatus(a);
      const statusB = essayStatus(b);
      const scoreA = statusA === 'written' ? 1 : 0;
      const scoreB = statusB === 'written' ? 1 : 0;
      return scoreA - scoreB;
    })
    .slice(0, 3);

  if (activeEssays.length === 0) {
    container.innerHTML = '<div class="list-empty-state">No active essays in progress.</div>';
    return;
  }

  container.innerHTML = activeEssays.map(e => {
    const estatus = essayStatus(e);
    let badgeClass = 'status-empty';
    if (estatus === 'written') badgeClass = 'status-written';
    else if (estatus === 'draft') badgeClass = 'status-draft';
    
    return `
      <button type="button" class="dash-list-item" data-essay-id="${escapeHtml(e.id)}" onclick="switchSection('library'); selectEssay(this.dataset.essayId)">
        <div class="item-main">
          <div class="item-title">${escapeHtml(e.title || 'Untitled Essay')}</div>
          <div class="item-date">${escapeHtml(e.question || '').slice(0, 75)}${e.question && e.question.length > 75 ? '...' : ''}</div>
        </div>
        <div class="item-status ${badgeClass}">
          ${estatus.toUpperCase()}
        </div>
      </button>
    `;
  }).join('');
}

function renderDashboardRecentSwt() {
  const container = document.getElementById('dashRecentSwt');
  if (!container) return;

  const swtHistory = localAccountProgress().history || {};
  const allAttempts = [];
  for (const [passageId, attempts] of Object.entries(swtHistory)) {
    if (!Array.isArray(attempts)) continue;
    attempts.forEach((attempt, attemptIndex) => {
      if (!attempt) return;
      const time = Number(attempt.timestamp) || Date.parse(attempt.timestamp) || 0;
      allAttempts.push({ ...attempt, passageId, attemptIndex, time });
    });
  }
  allAttempts.sort((a, b) => b.time - a.time);

  const recent = allAttempts.slice(0, 3);
  if (recent.length === 0) {
    container.innerHTML = '<div class="list-empty-state">No recent SWT attempts. Go to the SWT tab to begin.</div>';
    return;
  }

  container.innerHTML = recent.map(h => {
    const passage = passages.find(p => String(p.id) === String(h.passageId));
    const title = passage ? passage.title : `Passage ${h.passageId}`;
    const date = h.time ? new Date(h.time).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '—';
    const score = swtHistoryEstimate(h);
    const scoreColor = score >= 79 ? 'var(--accent)' : score >= 58 ? '#b45309' : 'var(--ink-soft)';
    const badge = score != null ? score + '/90' : h.practiceStandard?.status === 'review' ? 'Needs review' : 'Pending';
    
    return `
      <button type="button" class="dash-list-item" data-passage-id="${escapeHtml(h.passageId)}">
        <div class="item-main">
          <div class="item-title">${escapeHtml(title)}</div>
          <div class="item-date">Completed on ${date}</div>
        </div>
        <div class="item-badge" style="background: ${scoreColor}20; color: ${scoreColor}">
          ${badge}
        </div>
      </button>
    `;
  }).join('');
  container.querySelectorAll('[data-passage-id]').forEach((button, index) => {
    const { passageId, timestamp, attemptIndex, text } = recent[index];
    button.addEventListener('click', () => reviewSavedPractice({
      engine:'swt', passageId, timestamp, attemptIndex, responseText:text
    }));
  });
}

// Theme Toggle
function toggleTheme() {
  const isDark = document.body.classList.contains('dark');
  if (isDark) {
    document.body.classList.remove('dark');
    document.body.classList.add('light-mode');
    localStorage.setItem('ipt-theme', 'light');
  } else {
    document.body.classList.add('dark');
    document.body.classList.remove('light-mode');
    localStorage.setItem('ipt-theme', 'dark');
  }
  updateThemeToggleButton();
}
function updateThemeToggleButton() {
  const btn = document.getElementById('themeToggleBtn');
  if (!btn) return;
  const isDark = document.body.classList.contains('dark');
  btn.innerHTML = isDark ? '☀️ Light' : '🌙 Dark';
}
// Initialize theme
(function initTheme() {
  const savedTheme = localStorage.getItem('ipt-theme');
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  
  if (savedTheme === 'light') {
    document.body.classList.add('light-mode');
    document.body.classList.remove('dark');
  } else if (savedTheme === 'dark') {
    document.body.classList.add('dark');
    document.body.classList.remove('light-mode');
  } else {
    if (prefersDark) {
      document.body.classList.add('dark');
      document.body.classList.remove('light-mode');
    } else {
      document.body.classList.add('light-mode');
      document.body.classList.remove('dark');
    }
  }
  updateThemeToggleButton();
})();

// Boot immediately
initApp();

// Boot a minimal state IMMEDIATELY so the login screen can render only if no saved session
const urlParams = new URLSearchParams(window.location.search);
const hasImpersonate = urlParams.get('impersonate') || sessionStorage.getItem('pte_impersonate_token');
if (!hasImpersonate && (!LocalStore.getUserId() || !getAuthStorageValue('pte_session_token'))) {
  showLogin();
}


// ============================================================
//  PRACTICE ESSAY MODULE
//  - Students write essays, get PTE-style scoring (out of 26)
//  - Plain-English feedback (no jargon)
//  - History saved to Firestore (or localStorage in offline mode)
//  - Uses essay quota (1 credit per scored attempt)
// ============================================================

// State
function emptyPracticeState() { return {
  view: 'welcome',          // 'welcome' | 'write' | 'loading' | 'results'
  writeStep: 1,             // 1 = setup (select question), 2 = focus mode (writing simulator)
  promptExpanded: true,     // controls collapse/expand state of the prompt in simulator
  questionSource: 'library', // 'library' | 'custom'
  selectedQuestionId: null,
  questionTitle: '',
  questionText: '',
  essayText: '',
  revisionParentId: null,
  submissionId: null,
  submissionSignature: '',
  sampleBand: '9',          // target level for the learning sample; scoring itself is unchanged
  currentAttempt: null,      // the in-memory attempt object (post-scoring)
  viewingAttemptId: null,    // ID of the history attempt being viewed
  expandedQuestions: {},     // accordion expand state mapping questionKey -> boolean
  // Timer (exam-mode simulation)
  timerEnabled: false,       // user-toggled
  timerStartedAt: null,      // ms timestamp when writing started
  responseCountdown: false,
  responseDeadlineHandled: false,
  timerIntervalId: null      // setInterval handle for the live counter
}; }
let practiceState = emptyPracticeState();

// 20-minute IELTS Task 2 / PTE Write Essay target
const PRACTICE_TIMER_LIMIT_MIN = 20;

// PTE rubric — max points for each category (matches user's screenshot)
const PRACTICE_RUBRIC = [
  { key: 'content',         label: 'Content',    max: 6 },
  { key: 'form',            label: 'Form',       max: 2 },
  { key: 'spelling',        label: 'Spelling',   max: 2 },
  { key: 'grammar',         label: 'Grammar',    max: 2 },
  { key: 'vocabulary',      label: 'Vocabulary', max: 2 },
  { key: 'linguistic',      label: 'Language range', max: 6 },
  { key: 'coherence',       label: 'Organisation', max: 6 }
  // Total = 26
];
const PRACTICE_MAX_TOTAL = 26;

function openPractice(defaultToWelcome = false, options = {}) {
  const selection=openPractice.selection=(openPractice.selection||0)+1;
  globalThis.EssayGuide?.close();
  savePortalEssayDraft();
  const refreshed = refreshPracticeHistory();
  portalWorkspace.activate('practice', options);
  renderPracticeHistory();
  if (defaultToWelcome && !practiceState.essayText && !practiceSubmissionPending) {
    practiceState.view = 'welcome';
  }
  if (!(options.essayRequest?.attemptId||options.essayRequest?.questionId||options.essayRequest?.feedback) && (defaultToWelcome || !document.getElementById('practiceContent').children.length)) renderPracticeMain();
  updatePracticeStats();
  if (options.essayRequest?.attemptId) {
    const {attemptId:id,questionId,context}=options.essayRequest,owner=currentUserId,token=sessionToken;
    const open=()=>window.PracticeWritingWorkspace?window.PracticeWritingWorkspace.openEssayFeedback(id,context,questionId):viewPracticeAttempt(id);
    if (getPracticeHistory().some(a=>a.id===id)) open();
    else Promise.resolve(refreshed).then(() => {
      if (selection!==openPractice.selection||owner !== currentUserId || token !== sessionToken || portalWorkspace.current() !== 'practice') return;
      if (getPracticeHistory().some(a=>a.id===id)) open();
      else toast('This saved response is unavailable. Refresh My Progress and try again.', true);
    });
  }
}

function archivePracticeDraftForUndo(message='Previous draft archived') {
  const stored=portalDraftStore?.read(currentUserId),live=practiceState.view==='write'?practiceState:null;
  const source=live?.essayText?.trim()?live:stored;if(!source?.essayText?.trim())return false;
  const snapshot=JSON.parse(JSON.stringify(source));
  try{localStorage.setItem('ipt_essay_draft_archive_v1:'+encodeURIComponent(currentUserId),JSON.stringify({savedAt:Date.now(),draft:snapshot}));}catch(_){}
  window.portalUndoToast?.(message,()=>{
    stopPracticeTimer();practiceState=emptyPracticeState();
    for(const key of ['essayText','questionText','questionTitle','selectedQuestionId','questionSource','writeStep','sampleBand','timerEnabled','timerStartedAt','responseCountdown','responseDeadlineHandled']) if(snapshot[key]!==undefined)practiceState[key]=snapshot[key];
    practiceState.view='write';portalDraftStore?.write(currentUserId,practiceState);renderPracticeMain();updatePortalResume();queueSync();document.getElementById('practiceEssayInput')?.focus();
  });
  return true;
}

function practiceCurrentEssay() {
  const e = getCurrent();
  if (!e) return;
  if (!e.question || !e.question.trim()) {
    toast('Please enter a question prompt for this essay before practicing.', true);
    return;
  }
  savePortalEssayDraft();
  archivePracticeDraftForUndo('Previous essay draft archived.');
  
  practiceState.view = 'write';
  practiceState.writeStep = 1;
  practiceState.promptExpanded = true;
  practiceState.questionSource = 'library';
  practiceState.selectedQuestionId = e.id;
  practiceState.questionTitle = e.title || '';
  practiceState.questionText = e.question || '';
  practiceState.essayText = ''; // start fresh
  practiceState.viewingAttemptId = null;
  practiceState.currentAttempt = null;
  
  resetPracticeTimer();
  renderPracticeMain();
  openPractice(false);
  startExamSimulator();
}

function closePractice() {
  switchSection('dashboard');
}

function getCleanSampleResponse(html, kind) {
  if (!html) return '';
  if (kind === 'full-essay') return html.trim();
  // Replace deletions with empty string
  let clean = html.replace(/<span class=["']diff-del["']>[\s\S]*?<\/span>/g, '');
  // Strip the insertion tags but keep the content inside them
  clean = clean.replace(/<span class=["']diff-ins["']>([\s\S]*?)<\/span>/g, '$1');
  // Strip any other HTML tags
  clean = clean.replace(/<[^>]*>/g, '');
  // Unescape any HTML entities if needed (e.g. &amp;, &lt;, &gt;, &quot;)
  const temp = document.createElement('textarea');
  temp.innerHTML = clean;
  return temp.value.trim();
}

function prunePracticeAttempts(history, newAttempt) {
  const qKey = newAttempt.questionId || newAttempt.questionTitle || newAttempt.questionText;
  if (!qKey) return history;
  
  const questionAttempts = [];
  for (let i = 0; i < history.length; i++) {
    const a = history[i];
    const key = a.questionId || a.questionTitle || a.questionText;
    if (key === qKey) {
      questionAttempts.push(i);
    }
  }
  
  if (questionAttempts.length > 10) {
    const indexesToRemove = questionAttempts.slice(10);
    return history.filter((_, idx) => !indexesToRemove.includes(idx));
  }
  return history;
}

function copyToClipboardFallback(text) {
  const textArea = document.createElement("textarea");
  textArea.value = text;
  textArea.style.top = "0";
  textArea.style.left = "0";
  textArea.style.position = "fixed";
  document.body.appendChild(textArea);
  textArea.focus();
  textArea.select();
  try {
    const successful = document.execCommand('copy');
    if (successful) {
      toast('Essay copied to clipboard! ✓');
    } else {
      toast('Failed to copy essay', true);
    }
  } catch (err) {
    console.error('Fallback copy failed: ', err);
    toast('Failed to copy essay', true);
  }
  document.body.removeChild(textArea);
}

function copyPracticeText(type) {
  const a = practiceState.currentAttempt;
  if (!a) {
    toast('No attempt active', true);
    return;
  }
  let text = '';
  if (type === 'attempted') {
    text = a.essayText;
  } else if (type === 'rewritten') {
    text = getCleanSampleResponse(a.sampleResponse, a.sampleKind);
  }
  if (!text) {
    toast('No essay text to copy', true);
    return;
  }
  
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => {
      toast('Essay copied to clipboard! ✓');
    }).catch(err => {
      console.warn('Clipboard API failed, trying fallback...', err);
      copyToClipboardFallback(text);
    });
  } else {
    copyToClipboardFallback(text);
  }
}

// ---------- History (Firestore-synced via user profile, or localStorage offline) ----------

function getPracticeHistory() {
  if (offlineMode) {
    const accountHistory = currentUserId ? mergePracticeHistoryClient(userProfile?.practiceHistory || [], getCachedPracticeHistory(currentUserId), practiceHistoryDeleted) : [];
    if (accountHistory.length > 0 || currentUserId) return accountHistory;
    try { return JSON.parse(safeLSGet('ipt_practice') || '[]'); }
    catch (e) { return []; }
  }
  if (!userProfile) return [];
  if (!userProfile.practiceHistory) userProfile.practiceHistory = [];
  return userProfile.practiceHistory;
}

async function savePracticeHistory(history, options = {}) {
  const nextHistory = Array.isArray(history) ? history : [];
  if (currentUserId) cachePracticeHistory(nextHistory, practiceHistoryDeleted, currentUserId);
  if (offlineMode) {
    if (currentUserId) {
      // Keep the account-scoped copy and attempt a cloud retry when a token is
      // still available; offline mode is a network state, not a data state.
      if (userProfile) userProfile.practiceHistory = nextHistory;
      queueSync();
      if (options.immediate) await flushSync();
    } else {
      safeLSSet('ipt_practice', JSON.stringify(nextHistory));
    }
    return;
  }
  if (!currentUser) return;
  userProfile.practiceHistory = nextHistory;
  userProfile.practiceHistoryDeleted = practiceHistoryDeleted;
  cachePracticeHistory(nextHistory, practiceHistoryDeleted, currentUserId);
  queueSync();
  if (options.immediate) await flushSync();
}

function updatePracticeStats() {
  const h = getPracticeHistory();
  const el = document.getElementById('practiceStats');
  if (!el) return;
  if (h.length === 0) {
    el.textContent = 'No attempts yet';
    return;
  }
  const avg = (h.reduce((s, a) => s + (a.scores?.total || 0), 0) / h.length);
  el.textContent = `${h.length} attempt${h.length === 1 ? '' : 's'} · avg ${avg.toFixed(1)}/${PRACTICE_MAX_TOTAL}`;
  const countEl = document.getElementById('practiceHistoryCount');
  if (countEl) countEl.textContent = h.length;
}

function renderPracticeHistory() {
  const list = document.getElementById('practiceHistoryList');
  const h = getPracticeHistory();
  if (h.length === 0) {
    list.innerHTML = `<div class="practice-history-empty">
      No practice attempts yet.<br>
      Click <strong>+ New attempt</strong> to write your first practice essay.
    </div>`;
    return;
  }
  
  // Group attempts by question
  const groups = {};
  h.forEach(a => {
    const qKey = a.questionId || a.questionTitle || a.questionText;
    if (!groups[qKey]) {
      groups[qKey] = {
        title: a.questionTitle || (a.questionText.slice(0, 50) + '...'),
        id: a.questionId || '',
        attempts: []
      };
    }
    groups[qKey].attempts.push(a);
  });
  
  // Sort attempts within each group by date (newest first)
  Object.values(groups).forEach(g => {
    g.attempts.sort((a, b) => (b.date || 0) - (a.date || 0));
  });
  
  // Sort groups by their most recent attempt date
  const sortedGroups = Object.values(groups).sort((g1, g2) => {
    const d1 = g1.attempts[0]?.date || 0;
    const d2 = g2.attempts[0]?.date || 0;
    return d2 - d1;
  });
  
  list.innerHTML = sortedGroups.map(g => {
    const qKey = g.id || g.title;
    const hasActiveAttempt = g.attempts.some(a => a.id === practiceState.viewingAttemptId);
    const isExpanded = practiceState.expandedQuestions[qKey] !== undefined 
      ? practiceState.expandedQuestions[qKey] 
      : hasActiveAttempt;
      
    const visibleAttempts = g.attempts.filter(a=>!a.parentAttemptId || a.isFinalDraft || a.id === practiceState.viewingAttemptId || a === g.attempts.find(x=>(x.attemptGroupId || x.id)===(a.attemptGroupId || a.id)));
    const hiddenAttempts = g.attempts.filter(a=>!visibleAttempts.includes(a));
    const renderAttempt = a => {
      const isActive = (a.id === practiceState.viewingAttemptId);
      const total = a.scores?.total || 0;
      const scoreBand = total >= 22 ? 'high' : (total >= 15 ? 'mid' : 'low');
      const ordinal = g.attempts.length - g.attempts.indexOf(a);
      return `
        <div class="practice-history-item ${isActive ? 'active' : ''}" style="margin-left: 8px; padding: 10px 14px; position: relative;" onclick="event.stopPropagation(); viewPracticeAttempt('${a.id}')">
          <div class="practice-history-meta" style="margin-bottom: 2px;">
            <span>Attempt ${ordinal}</span>
            <span class="practice-history-score ${scoreBand}">${total}/${PRACTICE_MAX_TOTAL}</span>
          </div>
          <div style="font-size:12px; color: var(--ink-soft); line-height: 1.4;">
            ${a.isFinalDraft ? 'Final draft' : a.parentAttemptId ? 'Revision ' + a.revisionNumber : 'Original attempt'} · ${a.wordCount} words
          </div>
          <button class="practice-history-del" style="right: 6px; top: 8px;" onclick="event.stopPropagation(); deletePracticeAttempt('${a.id}')" title="Delete">✕</button>
        </div>
      `;
    };
    const attemptsHtml = visibleAttempts.map(renderAttempt).join('') + (hiddenAttempts.length ? '<details><summary>Intermediate drafts (' + hiddenAttempts.length + ')</summary>' + hiddenAttempts.map(renderAttempt).join('') + '</details>' : '');
    
    return `
      <div class="practice-history-group" style="margin-bottom: 12px; border: 1px solid var(--line-soft); border-radius: 12px; overflow: hidden; background: var(--bg-card); box-shadow: var(--shadow);">
        <div class="practice-history-group-header" style="padding: 12px 14px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; background: var(--card-raised); border-bottom: ${isExpanded ? '1px solid var(--line-soft)' : 'none'};" data-qkey="${escapeHtml(qKey)}" onclick="toggleGroupHeader(this)">
          <div style="flex: 1; min-width: 0; padding-right: 8px;">
            <div style="font-family: var(--serif); font-size: 13.5px; font-weight: 700; color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${escapeHtml(g.title)}">
              ${escapeHtml(g.title)}
            </div>
            <div style="font-size:12px; color: var(--ink-soft); margin-top: 2px;">
              ${g.attempts.length} attempt${g.attempts.length === 1 ? '' : 's'}
            </div>
          </div>
          <span style="font-size: 12px; color: var(--ink-soft); transition: transform 0.2s; transform: ${isExpanded ? 'rotate(90deg)' : 'rotate(0deg)'};">▶</span>
        </div>
        <div class="practice-history-group-attempts" style="display: ${isExpanded ? 'block' : 'none'}; padding: 8px; background: var(--bg-list);">
          ${attemptsHtml}
        </div>
      </div>
    `;
  }).join('');
}

function toggleGroupHeader(el) {
  const qKey = el.getAttribute('data-qkey');
  practiceState.expandedQuestions[qKey] = !practiceState.expandedQuestions[qKey];
  renderPracticeHistory();
}

async function deletePracticeAttempt(id) {
  if (!await portalConfirm('Delete this practice attempt? This cannot be undone.', { title:'Delete practice attempt', confirmLabel:'Delete attempt', destructive:true })) return;
  let h = getPracticeHistory();
  h = h.filter(a => a.id !== id);
  if (id && !practiceHistoryDeleted.includes(id)) practiceHistoryDeleted.push(id);
  await savePracticeHistory(h, { immediate: true });
  if (practiceState.viewingAttemptId === id) {
    practiceState.viewingAttemptId = null;
    practiceState.view = 'welcome';
    renderPracticeMain();
  }
  renderPracticeHistory();
  updatePracticeStats();
}

function viewPracticeAttempt(id) {
  savePortalEssayDraft();
  const h = getPracticeHistory();
  const attempt = h.find(a => a.id === id);
  if (!attempt) return;
  practiceState.currentAttempt = attempt;
  practiceState.viewingAttemptId = id;
  practiceState.view = 'results';
  closePortalSecondary('practice');
  renderPracticeMain();
  renderPracticeHistory();
}

// ---------- Main view rendering (welcome / write / loading / results) ----------

function saveEssayQuestionDraft(state = practiceState) {
  if (!state.selectedQuestionId || !['write','loading'].includes(state.view)) return true;
  const key = getPteStorageKey('essay-question-drafts'), drafts = LocalStore.get(key) || {};
  drafts[state.selectedQuestionId] = { ...state, timerIntervalId: null };
  return safeLSSet(key, JSON.stringify(drafts));
}
function essayReviewPending(id) {
  return typeof submitPracticeEssay === 'function' && submitPracticeEssay.jobs?.has(id);
}
function essayQuestionNavigation() {
  if(!['write','loading','results'].includes(practiceState.view)||(practiceState.view!=='results'&&practiceState.questionSource!=='library'))return '';
  const available=essays.filter(e=>e.question?.trim());
  const selected=Array.isArray(practiceState.questionQueue)?practiceState.questionQueue.map(id=>available.find(e=>e.id===id)):available;
  const questions=selected.every(Boolean)?selected:[],index=questions.findIndex(e=>e.id===(practiceState.view==='results'?practiceState.currentAttempt?.questionId:practiceState.selectedQuestionId));
  return `<nav class="speaking-actions" aria-label="Practice questions"><button class="btn" onclick="moveEssayQuestion(-1)" ${index<=0?'disabled':''}>← Back</button><span>${index<0?'Choose a question':'Question '+(index+1)+' of '+questions.length}</span><button class="btn" onclick="moveEssayQuestion(1)" ${index<0||index>=questions.length-1?'disabled':''}>Next →</button></nav>`;
}
async function moveEssayQuestion(direction) {
  if(practiceState.view==='results')return window.PracticeWritingWorkspace?.moveEssayFeedback(direction);
  const available=essays.filter(e=>e.question?.trim());
  const selected=Array.isArray(practiceState.questionQueue)?practiceState.questionQueue.map(id=>available.find(e=>e.id===id)):available;
  const questions=selected.every(Boolean)?selected:[],index=questions.findIndex(e=>e.id===(practiceState.view==='results'?practiceState.currentAttempt?.questionId:practiceState.selectedQuestionId)),target=questions[index+direction];
  if(index<0||!target)return;
  const ta=document.getElementById('practiceEssayInput');if(ta&&practiceState.view==='write')practiceState.essayText=ta.value;
  if(moveEssayQuestion.pending)return;
  const owner=currentUserId,token=sessionToken,signature=JSON.stringify([practiceState.selectedQuestionId,practiceState.essayText,practiceState.questionText,practiceState.view]);
  const activeSaved=practiceState.view!=='write'||savePortalEssayDraft();
  const questionSaved=saveEssayQuestionDraft();
  if(!activeSaved||!questionSaved){
    moveEssayQuestion.pending=true;
    let saved=false;
    try{saved=typeof practiceStorage!=='undefined'&&await practiceStorage.flush([getPteStorageKey('essay-question-drafts'),'ipt_essay_draft_v1:'+encodeURIComponent(owner)]);}finally{moveEssayQuestion.pending=false;}
    if(owner!==currentUserId||token!==sessionToken||signature!==JSON.stringify([practiceState.selectedQuestionId,practiceState.essayText,practiceState.questionText,practiceState.view]))return;
    if(!saved){toast('Could not save your draft. Please keep this question open.',true);return;}
  }
  stopPracticeTimer();stopLoadingMessages();
  const context={questionQueue:practiceState.questionQueue,pickerSearch:practiceState.pickerSearch,pickerScroll:practiceState.pickerScroll};
  const saved=(LocalStore.get(getPteStorageKey('essay-question-drafts'))||{})[target.id];
  Object.assign(practiceState,saved&&saved.view!=='results'?saved:{view:'write',writeStep:1,questionSource:'library',selectedQuestionId:target.id,questionTitle:target.title||'',questionText:target.question,essayText:'',revisionParentId:null,submissionId:null,submissionSignature:'',currentAttempt:null,viewingAttemptId:null,timerStartedAt:null});
  Object.assign(practiceState,context);
  // After refresh a saved response opens for review; it never submits itself.
  if(practiceState.view==='loading'&&!essayReviewPending(practiceState.submissionId))practiceState.view='write';
  practiceState.timerIntervalId=null;renderPracticeMain();
  if(practiceState.view==='loading')startLoadingMessages();
}
function backToEssayQuestions() {
  stopPracticeTimer();stopLoadingMessages();
  const reviewed=practiceState.view==='results'?practiceState.currentAttempt:null;
  if(reviewed)Object.assign(practiceState,{selectedQuestionId:reviewed.questionId||null,questionTitle:reviewed.questionTitle||'',questionText:reviewed.questionText||'',essayText:reviewed.essayText||''});
  practiceState.view='write';practiceState.writeStep=1;practiceState.questionSource='library';
  renderPracticeMain();
  document.getElementById('practiceQuestionSearch')?.focus();
}
function renderPracticeMain() {
  globalThis.EssayGuide?.close();
  const c = document.getElementById('practiceContent');
  if (practiceState.view === 'welcome') c.innerHTML = welcomeView();
  else if (practiceState.view === 'write') c.innerHTML = writeView();
  else if (practiceState.view === 'loading') c.innerHTML = loadingView();
  else if (practiceState.view === 'results') c.innerHTML = resultsView();
  c.insertAdjacentHTML('afterbegin', PracticeStudio.heading('Writing', 'Write Essay', 'Choose a topic, build your response and review your feedback.', '200–300 words'));
  c.insertAdjacentHTML('beforeend','<div id="essayQuestionNav">'+essayQuestionNavigation()+'</div>');
  c.dataset.view = practiceState.view;
  c.setAttribute('aria-busy', String(practiceState.view === 'loading'));

  // Wire up live word counter
  const ta = document.getElementById('practiceEssayInput');
  if (ta) {
    ta.addEventListener('input', updateLiveWordCount);
    updateLiveWordCount();
  }
  // Wire up question search input AND populate the picker initially
  const qs = document.getElementById('practiceQuestionSearch');
  if (qs) qs.addEventListener('input', renderQuestionPicker);
  // Populate library picker on first render (when on library tab in write view)
  if (practiceState.view === 'write' && practiceState.questionSource === 'library') {
    renderQuestionPicker();
    const picker=document.getElementById('practiceQuestionPicker');if(picker)picker.scrollTop=practiceState.pickerScroll||0;
  }
  // If we're back on the write view AND a timer was already running, resume the live counter
  if (practiceState.view === 'write' && (practiceState.timerEnabled || practiceState.responseCountdown) && practiceState.timerStartedAt) {
    startPracticeTimerInterval();
  } else if (practiceState.view !== 'write') {
    stopPracticeTimer();
  }
  if (practiceState.view === 'write') savePortalEssayDraft();
  updatePortalResume();
}

function welcomeView() {
  return `<div class="practice-welcome"><span class="practice-studio-eyebrow">Your next attempt</span><h3>Make progress, one essay at a time</h3><p>Choose a question from your library or use your own prompt. Write at your own pace, then use your feedback to improve.</p><ol class="practice-studio-steps"><li>Choose a question</li><li>Write your response</li><li>Review and improve</li></ol><button class="practice-welcome-cta" onclick="startNewPractice()">Choose a question</button></div>`;
}

function startNewPractice() {
  const previous = portalDraftStore?.read(currentUserId);
  if ((practiceState.view === 'write' && practiceState.essayText.trim()) || previous?.essayText.trim()) {
    archivePracticeDraftForUndo('Previous essay draft archived.');
  }
  practiceState.view = 'write';
  practiceState.writeStep = 1;
  practiceState.promptExpanded = true;
  practiceState.questionSource = 'library';
  practiceState.selectedQuestionId = null;
  practiceState.questionTitle = '';
  practiceState.questionText = '';
  practiceState.essayText = '';
  practiceState.revisionParentId = null;
  practiceState.submissionId = null;
  practiceState.submissionSignature = '';
  practiceState.viewingAttemptId = null;
  practiceState.currentAttempt = null;
  // Reset timer (but keep user's toggle preference)
  resetPracticeTimer();
  renderPracticeMain();
  renderPracticeHistory();
}

function startExamSimulator({ skipGuide = false } = {}) {
  if (practiceState.writeStep !== 1) return;
  if (!practiceState.questionText || practiceState.questionText.trim().length < 10) {
    toast('Please pick a question or enter your own custom prompt first.', true);
    return;
  }
  const owner = currentUserId, token = sessionToken, prompt = practiceState.questionText, questionId = practiceState.selectedQuestionId;
  const isCurrent = () => !!owner && currentUserId === owner && sessionToken === token && practiceState.view === 'write' && practiceState.writeStep === 1 && practiceState.questionText === prompt && practiceState.selectedQuestionId === questionId && portalWorkspace?.current() === 'practice' && !window.PortalExamMode?.isActive();
  const begin = () => {
    if (!isCurrent()) return;
    practiceState.writeStep = 2;
    practiceState.promptExpanded = true;
    practiceState.essayText = ''; // start fresh
    resetPracticeTimer();
    practiceState.responseCountdown = true;
    practiceState.timerStartedAt = Date.now();
    renderPracticeMain();
    savePortalEssayDraft();
    saveEssayQuestionDraft();
    document.getElementById('practiceEssayInput')?.focus();
  };
  if (!skipGuide && window.EssayGuide?.shouldShow(owner, prompt) && window.EssayGuide.open({owner, prompt, title:practiceState.questionTitle, isCurrent, onContinue:begin})) return;
  begin();
}

function openPracticeEssayGuide() {
  const owner = currentUserId, token = sessionToken, prompt = practiceState.questionText, questionId = practiceState.selectedQuestionId;
  const isCurrent = () => !!owner && currentUserId === owner && sessionToken === token && practiceState.view === 'write' && practiceState.writeStep === 2 && practiceState.questionText === prompt && practiceState.selectedQuestionId === questionId && portalWorkspace?.current() === 'practice' && !window.PortalExamMode?.isActive();
  // Reopening only reads teaching guidance. It never resets the editor or its clock.
  window.EssayGuide?.open({owner, prompt, title:practiceState.questionTitle, mode:'resume', isCurrent, onContinue:()=>document.getElementById('practiceEssayInput')?.focus()});
}

function resetPracticeSetup() {
  if (practiceState.essayText && practiceState.essayText.trim().length > 10) {
    archivePracticeDraftForUndo('Previous topic draft archived.');
  }
  practiceState.writeStep = 1;
  practiceState.essayText = '';
  stopPracticeTimer();
  resetPracticeTimer();
  renderPracticeMain();
}

function togglePracticePrompt() {
  practiceState.promptExpanded = !practiceState.promptExpanded;
  const box = document.getElementById('practicePromptBox');
  const btn = document.querySelector('.simulator-toggle-prompt-btn');
  if (box) {
    if (practiceState.promptExpanded) {
      box.style.maxHeight = '200px';
      box.style.opacity = '1';
      box.style.paddingTop = '14px';
      box.style.paddingBottom = '14px';
      box.style.marginTop = '14px';
      box.style.border = '1px solid var(--line-soft)';
    } else {
      box.style.maxHeight = '0';
      box.style.opacity = '0';
      box.style.paddingTop = '0';
      box.style.paddingBottom = '0';
      box.style.marginTop = '0';
      box.style.border = 'none';
    }
  }
  if (btn) {
    btn.textContent = practiceState.promptExpanded ? '👁️ Hide Question' : '👁️ Show Question';
  }
}

function writeView() {
  if (practiceState.writeStep === 1) {
    // Step 1: Select Topic Setup
    return `
      <div class="practice-step setup-mode" style="border: 1px solid var(--line-soft); border-radius: 14px; padding: 28px 32px; background: var(--bg-card); box-shadow: var(--shadow);">
        <div class="practice-step-header" style="margin-bottom: 22px;">
          <div class="practice-step-title" style="font-family: var(--serif); font-size: 20px; font-weight: 700; display: flex; align-items: baseline; gap: 12px;">
            <span class="practice-step-num" style="background: var(--accent); color: #fff; border-radius: 50%; width: 26px; height: 26px; display: inline-flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 700;">1</span>
            Pick a question
          </div>
          <div class="practice-step-aux" style="font-size: 12px; color: var(--ink-mute); font-style: italic; font-family: var(--serif);">Choose a saved topic, or write your own custom prompt</div>
        </div>
        <div class="practice-source-tabs" style="display: flex; gap: 4px; margin-bottom: 12px; background: var(--bg); padding: 4px; border-radius: 8px; border: 1px solid var(--line-soft);">
          <button class="practice-source-tab ${practiceState.questionSource === 'library' ? 'active' : ''}" onclick="setQuestionSource('library')">Question library</button>
          <button class="practice-source-tab ${practiceState.questionSource === 'custom' ? 'active' : ''}" onclick="setQuestionSource('custom')">Custom prompt</button>
        </div>
        <div id="practiceQuestionArea">
          ${practiceState.questionSource === 'library' ? libraryPickerHTML() : customPromptHTML()}
        </div>
        <div class="practice-selected-question ${practiceState.questionText ? 'show' : ''}" id="practiceSelectedQuestion">
          <strong>Selected question</strong>
          ${escapeHtml(practiceState.questionText || '')}
        </div>
        
        <div class="practice-setup-actions" style="margin-top: 28px; border-top: 1px solid var(--line-soft); padding-top: 20px; display: flex; justify-content: flex-end; gap: 16px; align-items: center; flex-wrap: wrap;">
          <label class="practice-timer-toggle" style="margin-right: auto; display: inline-flex; align-items: center; gap: 8px; cursor: pointer; font-size: 12.5px; color: var(--ink-soft); font-weight: 600;" title="Track how long you take (20 min exam target)">
            <input type="checkbox" id="practiceTimerToggle" ${practiceState.timerEnabled ? 'checked' : ''} onchange="toggleTimerMode(this.checked)">
            <span class="practice-timer-toggle-slider"></span>
            <span class="practice-timer-toggle-label">⏱ Time mode</span>
          </label>
          <button class="practice-action-btn primary" id="practiceStartBtn" onclick="startExamSimulator()" ${practiceState.questionText ? '' : 'disabled'} style="padding: 12px 28px; font-size: 14px; font-weight: 700; background: var(--accent); color: #fff; border: none; border-radius: 8px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 4px 12px -3px var(--accent);">
            Start writing →
          </button>
        </div>
      </div>
    `;
  } else {
    // Step 2: Exam Simulator Focus Mode
    return `
      <div class="practice-step simulator-mode" style="border: 1px solid var(--line-soft); border-radius: 14px; padding: 28px 32px; background: var(--bg-card); box-shadow: var(--shadow);">
        <div class="simulator-header" style="display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap;">
          <div style="flex: 1; min-width: 200px;">
            <div style="font-size: 12px; color: var(--accent); font-weight: 700;">Your essay · 200–300 words</div>
            <div class="simulator-topic-title" style="font-family: var(--serif); font-size: 18px; font-weight: 700; color: var(--ink); margin-top: 2px;">
              ${escapeHtml(practiceState.questionTitle || 'Custom Writing Prompt')}
            </div>
          </div>
          <button type="button" class="essay-guide-help" id="practiceEssayGuideBtn" onclick="openPracticeEssayGuide()">Understand this question</button>
          <button class="simulator-toggle-prompt-btn" onclick="togglePracticePrompt()" style="background: transparent; border: 1px solid var(--line-soft); border-radius: 8px; padding: 8px 14px; font-size: 12.5px; font-weight: 600; color: var(--ink-soft); cursor: pointer; transition: var(--transition);">
            ${practiceState.promptExpanded ? '👁️ Hide Question' : '👁️ Show Question'}
          </button>
        </div>

        <!-- Collapsible Prompt Box -->
        <div class="practice-prompt-collapsible ${practiceState.promptExpanded ? 'show' : ''}" id="practicePromptBox" style="margin-top: 14px; background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; padding: 14px 18px; line-height: 1.6; font-size: 13.5px; color: var(--ink); transition: all 0.22s ease-in-out; overflow: hidden; ${practiceState.promptExpanded ? 'max-height: 200px; opacity: 1;' : 'max-height: 0; opacity: 0; padding-top: 0; padding-bottom: 0; border: none; margin-top: 0;'}">
          ${escapeHtml(practiceState.questionText)}
        </div>

        <div style="border-top: 1px solid var(--line-soft); margin: 20px 0 16px;"></div>

        <div class="simulator-timer-row" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px; gap: 10px; flex-wrap: wrap;">
          <div class="practice-timer-bar ${practiceState.timerEnabled || practiceState.responseCountdown ? 'show' : ''}" id="practiceTimerBar" style="margin: 0; display: ${practiceState.timerEnabled || practiceState.responseCountdown ? 'inline-flex' : 'none'}; align-items: center; gap: 8px; padding: 6px 14px; background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; font-family: 'SF Mono', Monaco, Consolas, monospace; font-size: 13.5px; font-weight: 700; color: var(--ink);">
            <span id="practiceTimerElapsed">${practiceState.responseCountdown?PRACTICE_TIMER_LIMIT_MIN+':00':'00:00'}</span>
            <span class="practice-timer-target" style="color: var(--ink-mute); font-family: var(--sans); font-weight: 400; font-size:12px;">${practiceState.responseCountdown?'remaining':'/ '+PRACTICE_TIMER_LIMIT_MIN+':00 exam target'}</span>
          </div>
          <div style="font-size: 12px; color: var(--ink-soft); font-family: var(--serif); font-style: italic; display: flex; align-items: center; gap: 6px;">
            <span>⏱️ Time Mode:</span>
            <strong>${practiceState.timerEnabled ? 'Timed start' : 'Manual start'}</strong>
          </div>
        </div>

        ${window.PracticeStudio?.writingTargets?.('essay') || ''}
        <div class="practice-textarea-container" style="position: relative; border-radius: 12px; border: 1px solid var(--line-soft); background: var(--bg); box-shadow: inset 0 2px 4px rgba(0,0,0,0.02); overflow: hidden; margin-bottom: 16px; transition: border-color 0.2s;">
          <textarea class="practice-essay-area" id="practiceEssayInput" aria-label="Your essay response" aria-describedby="practiceDraftStatus practiceWordCount practiceTemplateOverlapGuidance" placeholder="Write your response here..." style="width: 100%; border: none; background: transparent; padding: 20px 24px; font-family: var(--sans); font-size: 16px; color: var(--ink); line-height: 1.8; min-height: 340px; resize: vertical; box-sizing: border-box;">${escapeHtml(practiceState.essayText)}</textarea>
        </div>
        <span id="practiceDraftStatus" class="portal-draft-status" role="status" aria-live="polite">Saving draft on this device…</span>

        <details class="practice-optional"><summary>Template wording check</summary>
        <div id="practiceTemplateOverlap" data-level="low" role="status" aria-live="polite" style="margin-top:14px; background:var(--bg-list); border:1px solid var(--line-soft); border-radius:12px; padding:14px 16px;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
            <div>
              <strong style="font-size:13px; color:var(--ink);">Template overlap</strong>
              <span style="font-size:12px; color:var(--ink-mute); margin-left:6px;">with your stored scaffolds</span>
            </div>
            <div style="display:flex; align-items:center; gap:8px;">
              <strong id="practiceTemplateOverlapValue" style="font-size:13px; color:var(--ink);">—</strong>
              <span id="practiceTemplateOverlapLevel" style="font-size:12px; font-weight:700; color:var(--ink-mute);">Waiting</span>
            </div>
          </div>
          <div style="height:7px; background:var(--line-soft); border-radius:999px; overflow:hidden; margin-top:10px;">
            <div id="practiceTemplateOverlapBar" style="height:100%; width:0%; border-radius:999px; background:#10b981; transition:width .2s ease, background-color .2s ease;"></div>
          </div>
          <p id="practiceTemplateOverlapGuidance" style="font-size:12px; line-height:1.5; color:var(--ink-soft); margin:8px 0 0;">Write at least 20 words to check how much wording matches your saved templates.</p>
        </div>

        </details>

        <!-- Dynamic Word Count Progress Visualizer -->
        <div class="practice-progress-container" style="margin-top: 20px; background: var(--bg); padding: 16px 20px; border-radius: 12px; border: 1px solid var(--line-soft);">
          <div style="display: flex; justify-content: space-between; font-size: 12.5px; margin-bottom: 8px; font-family: var(--serif); font-style: italic; color: var(--ink-soft);">
            <span id="practiceWordCountLabel">✍️ Keep writing...</span>
            <span style="font-weight: 700; font-family: var(--sans); font-style: normal;" id="practiceWordCount">0 words</span>
          </div>
          <div class="practice-progress-track" style="height: 10px; background: var(--line-soft); border-radius: 10px; position: relative; overflow: hidden;">
            <!-- Indicator markers for target zone (200-300 words) -->
            <div style="position: absolute; left: 57.14%; top: 0; bottom: 0; width: 28.57%; background: rgba(16, 185, 129, 0.12); border-left: 1px dashed rgba(16, 185, 129, 0.3); border-right: 1px dashed rgba(16, 185, 129, 0.3);" title="Ideal range (200-300 words)"></div>
            <div class="practice-progress-bar" id="practiceProgressBar" style="height: 100%; width: 0%; background: var(--accent); border-radius: 10px; transition: width 0.2s ease, background-color 0.2s ease;"></div>
          </div>
          <div style="display: flex; justify-content: space-between; font-size:12px; color: var(--ink-mute); margin-top: 6px; padding: 0 2px; font-family: var(--sans);">
            <span>0 words</span>
            <span style="margin-left: 32%;">200 words (min)</span>
            <span>300 words (max)</span>
            <span>350+</span>
          </div>
        </div>

        <details class="practice-optional"><summary>Sample answer options</summary>
        <div class="practice-sample-band" style="margin-top:20px; padding:16px 18px; background:var(--bg-list); border:1px solid var(--line-soft); border-radius:12px; display:flex; align-items:center; justify-content:space-between; gap:16px; flex-wrap:wrap;">
          <div style="min-width:220px; flex:1;">
            <label for="practiceSampleBand" style="display:block; font-size:13px; font-weight:700; color:var(--ink); margin-bottom:4px;">Desired sample response band</label>
            <div style="font-size:12px; line-height:1.5; color:var(--ink-soft);">Choose the level for the model answer shown after scoring. This choice does not change your essay score.</div>
          </div>
          <select id="practiceSampleBand" class="field-input" aria-label="Desired sample response band" onchange="setPracticeSampleBand(this.value, event)" style="width:auto; min-width:130px;">
            ${['6','7','8','9'].map(b => '<option value="' + b + '" ' + (practiceSampleBand(practiceState.sampleBand) === b ? 'selected' : '') + '>Band ' + b + '</option>').join('')}
          </select>
        </div>

        </details>

        <div class="simulator-actions" style="margin-top: 28px; border-top: 1px solid var(--line-soft); padding-top: 20px; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap;">
          <button class="practice-back-btn" onclick="resetPracticeSetup()" style="border: 1px solid var(--line-soft); color: var(--ink-soft); background: transparent; border-radius: 8px; padding: 10px 18px; font-size: 13px; font-weight: 600; cursor: pointer; transition: var(--transition);">
            ← Change Topic / Reset
          </button>
          <button class="practice-submit-btn primary" id="practiceSubmitBtn" onclick="submitPracticeEssay()" disabled style="width: auto; padding: 12px 32px; font-size: 14px; font-weight: 700; background: var(--accent); color: #fff; border: none; border-radius: 8px; cursor: pointer; display: inline-flex; align-items: center; gap: 8px; box-shadow: 0 4px 12px -3px var(--accent); transition: var(--transition);">
            Review my essay
          </button>
        </div>
      </div>
    `;
  }
}

function setQuestionSource(src) {
  practiceState.questionSource = src;
  const navigation=document.getElementById('essayQuestionNav');if(navigation)navigation.innerHTML=essayQuestionNavigation();
  if (src === 'custom') {
    // Don't auto-clear; let user keep what they had
  }
  document.getElementById('practiceQuestionArea').innerHTML =
    (src === 'library') ? libraryPickerHTML() : customPromptHTML();
  document.querySelectorAll('.practice-source-tab').forEach(t => t.classList.remove('active'));
  document.querySelector(`.practice-source-tab[onclick*="${src}"]`)?.classList.add('active');
  // Re-wire search input AND populate picker when switching to library
  const qs = document.getElementById('practiceQuestionSearch');
  if (qs) qs.addEventListener('input', renderQuestionPicker);
  if (src === 'library') renderQuestionPicker();
  updateSubmitBtnState();
}

function libraryPickerHTML() {
  return `
    <label class="practice-studio-search" for="practiceQuestionSearch">Find a question</label>
    <input type="search" class="practice-question-search" id="practiceQuestionSearch" placeholder="Search your essay library…" value="${escapeHtml(practiceState.pickerSearch||'')}">
    <div class="practice-question-picker" id="practiceQuestionPicker"></div>
  `;
}

function renderQuestionPicker() {
  const picker = document.getElementById('practiceQuestionPicker');
  if (!picker) return;
  const q = (document.getElementById('practiceQuestionSearch')?.value || '').toLowerCase().trim();
  practiceState.pickerSearch=document.getElementById('practiceQuestionSearch')?.value||'';
  // Only show essays that have a question prompt
  let filtered = essays.filter(e => e.question && e.question.trim());
  if (q) {
    filtered = filtered.filter(e =>
      (e.title || '').toLowerCase().includes(q) ||
      (e.question || '').toLowerCase().includes(q)
    );
  }
  if (filtered.length === 0) {
    picker.innerHTML = `<div style="padding:20px; text-align:center; color:var(--ink-mute); font-size:12px; font-style:italic; font-family:var(--serif);">
      ${q ? 'No essays match.' : 'No essays in your library have a question prompt yet.'}
    </div>`;
    return;
  }
  picker.innerHTML = filtered.map(e => `
    <div class="practice-question-item ${practiceState.selectedQuestionId === e.id ? 'selected' : ''}" onclick="pickLibraryQuestion('${e.id}')">
      <div class="practice-question-item-title">${escapeHtml(e.title || 'Untitled')}</div>
      <div class="practice-question-item-text">${escapeHtml(e.question)}</div>
    </div>
  `).join('');
}

function pickLibraryQuestion(id) {
  const e = essays.find(x => x.id === id);
  if (!e) return;
  practiceState.questionQueue=essays.filter(x=>x.question?.trim()&&(!practiceState.pickerSearch||[x.title,x.question].join(' ').toLowerCase().includes(practiceState.pickerSearch.toLowerCase()))).map(x=>x.id);
  practiceState.pickerScroll=document.getElementById('practiceQuestionPicker')?.scrollTop||0;
  practiceState.selectedQuestionId = id;
  practiceState.questionTitle = e.title || '';
  practiceState.questionText = e.question || '';
  renderQuestionPicker();
  // Update the "Selected" preview
  const sel = document.getElementById('practiceSelectedQuestion');
  if (sel) {
    sel.classList.add('show');
    sel.innerHTML = `<strong>Selected question</strong>${escapeHtml(practiceState.questionText)}`;
  }
  const navigation=document.getElementById('essayQuestionNav');if(navigation)navigation.innerHTML=essayQuestionNavigation();
  // Live-update the topic banner inside the write step
  refreshPracticeTopicBanner();
  updateSubmitBtnState();
}

// Inject (or update) the topic banner inside the practice Step 2 card without re-rendering everything.
function refreshPracticeTopicBanner() {
  // Find the write-step card — second .practice-step in the practice content
  const steps = document.querySelectorAll('.practice-content .practice-step');
  if (steps.length < 2) return;
  const writeStep = steps[1];
  // Remove any existing banner
  const existing = writeStep.querySelector('.practice-topic-banner');
  if (existing) existing.remove();
  if (!practiceState.questionText) return;
  // Build a fresh banner
  const banner = document.createElement('div');
  banner.className = 'topic-banner practice-topic-banner';
  banner.innerHTML = `
    <div class="topic-banner-label">${practiceState.questionTitle ? escapeHtml(practiceState.questionTitle) : 'The question'}</div>
    <div class="topic-banner-question">${escapeHtml(practiceState.questionText)}</div>
  `;
  // Insert AFTER the step-header (which is the first child)
  const header = writeStep.querySelector('.practice-step-header');
  if (header && header.nextSibling) {
    writeStep.insertBefore(banner, header.nextSibling);
  } else {
    writeStep.appendChild(banner);
  }
}

function customPromptHTML() {
  return `
    <textarea class="practice-custom-input" id="practiceCustomPrompt" placeholder="Paste or type any essay question — IELTS, PTE, or your own..." oninput="onCustomPromptInput(this.value)">${escapeHtml(practiceState.questionSource === 'custom' ? practiceState.questionText : '')}</textarea>
  `;
}

function onCustomPromptInput(val) {
  practiceState.selectedQuestionId = null;
  practiceState.questionTitle = '';
  practiceState.questionText = val.trim();
  queuePortalEssayDraft();
  // Update preview banner
  const sel = document.getElementById('practiceSelectedQuestion');
  if (sel) {
    if (practiceState.questionText) {
      sel.classList.add('show');
      sel.innerHTML = `<strong>Your prompt</strong>${escapeHtml(practiceState.questionText)}`;
    } else {
      sel.classList.remove('show');
    }
  }
  // Live-update the topic banner inside the write step
  refreshPracticeTopicBanner();
  updateSubmitBtnState();
}

function practiceTemplateTextsForOverlap() {
  const bag = getTemplatesBag();
  return ['band6', 'band9', 'custom'].map(key => {
    const template = bag?.[key];
    if (!template || typeof template !== 'object') return '';
    return [template.intro, template.bp1, template.bp2, template.concl].filter(Boolean).join(' ');
  }).filter(Boolean);
}

function getPracticeTemplateOverlap(text = practiceState.essayText) {
  if (!window.EssayScoring?.templateOverlap) return { percent: 0, level: 'low', matchedWords: 0, totalWords: countWords(text), thresholds: { medium: 20, high: 35 } };
  return window.EssayScoring.templateOverlap(text, practiceTemplateTextsForOverlap(), { ngram: 4, medium: 20, high: 35 });
}

function updatePracticeTemplateOverlap() {
  const box = document.getElementById('practiceTemplateOverlap');
  if (!box) return;
  const result = getPracticeTemplateOverlap(practiceState.essayText);
  const value = document.getElementById('practiceTemplateOverlapValue');
  const level = document.getElementById('practiceTemplateOverlapLevel');
  const bar = document.getElementById('practiceTemplateOverlapBar');
  const guidance = document.getElementById('practiceTemplateOverlapGuidance');

  if (result.totalWords < 20) {
    box.dataset.level = 'low';
    if (value) value.textContent = '—';
    if (level) { level.textContent = 'Waiting'; level.style.color = 'var(--ink-mute)'; }
    if (bar) { bar.style.width = '0%'; bar.style.backgroundColor = '#10b981'; }
    if (guidance) guidance.textContent = 'Write at least 20 words to check how much wording matches your saved templates.';
    return result;
  }

  box.dataset.level = result.level;
  if (value) value.textContent = result.percent + '%';
  if (bar) bar.style.width = Math.min(100, result.percent) + '%';

  if (result.level === 'high') {
    if (level) { level.textContent = 'High'; level.style.color = '#b91c1c'; }
    if (bar) bar.style.backgroundColor = '#ef4444';
    if (guidance) guidance.textContent = 'High overlap: keep the structure if it helps, but replace memorised wording with prompt-specific arguments, explanations and examples before the exam.';
  } else if (result.level === 'medium') {
    if (level) { level.textContent = 'Medium'; level.style.color = '#b45309'; }
    if (bar) bar.style.backgroundColor = '#f59e0b';
    if (guidance) guidance.textContent = 'Some scaffold wording is repeated. Personalise the explanation and examples so the response clearly answers this question.';
  } else {
    if (level) { level.textContent = 'Low'; level.style.color = '#047857'; }
    if (bar) bar.style.backgroundColor = '#10b981';
    if (guidance) guidance.textContent = 'Low overlap. Your wording is mostly topic-specific; keep using the structure only as an organisational guide.';
  }
  return result;
}

let practiceOverlapTimer = null;
function queuePracticeTemplateOverlap() {
  clearTimeout(practiceOverlapTimer);
  practiceOverlapTimer = setTimeout(() => {
    if (practiceState.view === 'write') updatePracticeTemplateOverlap();
  }, 500);
}

function updateLiveWordCount() {
  const ta = document.getElementById('practiceEssayInput');
  if (!ta) return;
  practiceState.essayText = ta.value;
  queuePortalEssayDraft();
  const count = countWords(ta.value);
  
  // Update plain count display
  const el = document.getElementById('practiceWordCount');
  if (el) {
    el.textContent = count + ' word' + (count === 1 ? '' : 's');
  }

  // Update Progress Bar & Labels
  const progressBar = document.getElementById('practiceProgressBar');
  const countLabel = document.getElementById('practiceWordCountLabel');
  if (progressBar) {
    let pct = 0;
    let barColor = 'var(--accent)';
    let statusText = '✍️ Keep writing...';

    if (count < 200) {
      pct = (count / 200) * 57.14;
      barColor = 'var(--accent)';
      statusText = `✍️ Keep writing... Need at least 200 words (current: ${count})`;
    } else if (count >= 200 && count <= 300) {
      pct = 57.14 + ((count - 200) / 100) * 28.57;
      barColor = '#10b981'; // green for target zone
      statusText = `✓ Perfect length! Ready to score (current: ${count})`;
    } else {
      pct = 85.71 + (Math.min(count - 300, 50) / 50) * 14.29;
      barColor = '#f59e0b'; // amber for warning
      statusText = `⚠ Length warning: Try to keep it under 300 words (current: ${count})`;
      if (count > 350) {
        barColor = '#ef4444'; // red for way over limit
        statusText = `✗ Length problem: Way over target limit (current: ${count})`;
      }
    }
    
    progressBar.style.width = pct + '%';
    progressBar.style.backgroundColor = barColor;
    if (countLabel) {
      countLabel.textContent = statusText;
      countLabel.style.color = count >= 200 && count <= 300 ? '#10b981' : (count > 300 ? (count > 350 ? '#ef4444' : '#f59e0b') : 'var(--ink-soft)');
    }
  }

  // Start the timer on first typing keystroke when timer mode is on
  if (practiceState.timerEnabled && !practiceState.timerStartedAt && count > 0) {
    startPracticeTimer();
  }
  queuePracticeTemplateOverlap();
  updateSubmitBtnState();
}

// ---------- Timer (exam-mode simulation) ----------
// Format ms-since-start as "MM:SS"
function formatTimerElapsed(ms) {
  const total = Math.floor(ms / 1000);
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function toggleTimerMode(on) {
  practiceState.timerEnabled = on;
  const bar = document.getElementById('practiceTimerBar');
  if (bar) bar.classList.toggle('show', on);
  if (!on) {
    // Turn off — clear running interval, but KEEP started time
    // (so if they re-enable, the bar shows what's elapsed since they started writing)
    if (practiceState.timerIntervalId) {
      clearInterval(practiceState.timerIntervalId);
      practiceState.timerIntervalId = null;
    }
  } else {
    // Turn on — if user already started writing, start the live counter immediately
    if (practiceState.essayText && countWords(practiceState.essayText) > 0) {
      if (!practiceState.timerStartedAt) practiceState.timerStartedAt = Date.now();
      startPracticeTimerInterval();
    }
    // Otherwise the counter starts on first keystroke (handled in updateLiveWordCount)
  }
}

function startPracticeTimer() {
  // Begin the timer right now (called on first keystroke when timer mode is on)
  practiceState.timerStartedAt = Date.now();
  startPracticeTimerInterval();
}

function startPracticeTimerInterval() {
  stopPracticeTimer();
  const tick=() => {
    const el = document.getElementById('practiceTimerElapsed');
    if (!el || !practiceState.timerStartedAt) return;
    const elapsed = Date.now() - practiceState.timerStartedAt;
    const limitMs = PRACTICE_TIMER_LIMIT_MIN * 60 * 1000;
    const remaining=limitMs-elapsed;
    el.textContent = formatTimerElapsed(practiceState.responseCountdown?Math.ceil(Math.max(0,remaining)/1000)*1000:elapsed);
    el.classList.toggle('exceeded', elapsed >= limitMs);
    if (!practiceState.responseCountdown||remaining>0||portalWorkspace?.current()!=='practice') return;
    stopPracticeTimer();
    if(practiceState.responseDeadlineHandled)return;
    practiceState.responseDeadlineHandled=true;
    const state=practiceState,owner=currentUserId,token=sessionToken;
    const questionId=state.selectedQuestionId,questionText=state.questionText,startedAt=state.timerStartedAt;
    queueMicrotask(()=>{
      if(state===practiceState&&owner===currentUserId&&token===sessionToken&&portalWorkspace?.current()==='practice'
        &&state.view==='write'&&state.writeStep===2&&state.responseCountdown&&state.selectedQuestionId===questionId
        &&state.questionText===questionText&&state.timerStartedAt===startedAt){
        updateSubmitBtnState();submitPracticeEssay();
      }
    });
  };
  practiceState.timerIntervalId = setInterval(tick, 1000);
  tick();
}

function stopPracticeTimer() {
  if (practiceState.timerIntervalId) {
    clearInterval(practiceState.timerIntervalId);
    practiceState.timerIntervalId = null;
  }
}

function getPracticeElapsedMs() {
  if (!practiceState.timerEnabled || !practiceState.timerStartedAt) return null;
  return Date.now() - practiceState.timerStartedAt;
}

function resetPracticeTimer() {
  stopPracticeTimer();
  practiceState.timerStartedAt = null;
  practiceState.responseCountdown = false;
  practiceState.responseDeadlineHandled = false;
  const el = document.getElementById('practiceTimerElapsed');
  if (el) { el.textContent = '00:00'; el.classList.remove('exceeded'); }
}

function countWords(text) {
  text = (text || '').trim();
  if (!text) return 0;
  return text.split(/\s+/).length;
}

function practiceSampleBand(value) {
  if (window.EssayScoring?.normalizeSampleBand) return EssayScoring.normalizeSampleBand(value);
  const match = String(value == null ? '9' : value).match(/[6789]/);
  return match ? match[0] : '9';
}

function practiceSampleBandLabel(value) {
  return 'Band ' + practiceSampleBand(value);
}

function setPracticeSampleBand(value, event) {
  event?.stopPropagation?.();
  practiceState.sampleBand = practiceSampleBand(value);
  // Persist the preference locally without starting account sync while the
  // native select control is open. A sync response can otherwise repaint the
  // workspace and make the Essay Practice tab appear to close.
  savePortalEssayDraft({ skipSync: true });
}

function updateSubmitBtnState() {
  const btn = document.getElementById('practiceSubmitBtn');
  if (btn) {
    const wordCount=countWords(practiceState.essayText),expired=practiceState.responseCountdown&&practiceState.timerStartedAt!=null&&Date.now()-practiceState.timerStartedAt>=PRACTICE_TIMER_LIMIT_MIN*60000;
    const ready = practiceState.questionText.trim().length >= 10 &&
                  (wordCount >= 120 || expired && wordCount > 0);
    btn.disabled = !ready;
    if (!ready && wordCount < 120) {
      btn.innerHTML = '🤖 Write at least 120 words to score';
    } else if (practiceState.questionText.trim().length < 10) {
      btn.innerHTML = '🤖 Pick or write a question first';
    } else {
      btn.innerHTML = 'Review my essay';
    }
  }

  const startBtn = document.getElementById('practiceStartBtn');
  if (startBtn) {
    const ready = practiceState.questionText.trim().length >= 10;
    startBtn.disabled = !ready;
  }
}

function loadingView() {
  return `
    <div class="practice-loading ipt-assessment">
      <img class="ipt-assessment-logo" src="assets/ipt-brisbane-logo.png" alt="IPT Brisbane — IELTS and PTE Tutorial" width="180" height="109">
      <div class="practice-loading-icon" aria-hidden="true"></div>
      <div class="practice-loading-text" role="status" aria-live="polite">Checking your response…</div>
      <div class="practice-loading-sub" id="practiceLoadingText" aria-live="off">Your response is saved. You can move to another question while feedback is prepared.</div>
    </div>
  `;
}

// Keep the branded assessment status visible while cycling supporting copy.
let practiceLoadingTimer = null;
function startLoadingMessages() {
  const sampleLabel = practiceSampleBandLabel(practiceState.sampleBand);
  const messages = [
    'Your original essay is being assessed.',
    'Waiting for the independent second assessment before showing your final score.',
    'Checking that the feedback matches the final assessment.',
    'Your results will appear as soon as they are ready.'
  ];
  let i = 0;
  if (practiceLoadingTimer) clearInterval(practiceLoadingTimer);
  practiceLoadingTimer = setInterval(() => {
    i = (i + 1) % messages.length;
    const el = document.getElementById('practiceLoadingText');
    if (el) el.textContent = messages[i];
  }, 4000);
}
function stopLoadingMessages() {
  if (practiceLoadingTimer) { clearInterval(practiceLoadingTimer); practiceLoadingTimer = null; }
}

// ---------- Submit & score with OpenAI ----------

async function submitPracticeEssay() {
  const jobs = submitPracticeEssay.jobs ||= new Map();
  if (jobs.has(practiceState.submissionId)) return;
  const ta = document.getElementById('practiceEssayInput');
  if (ta) practiceState.essayText = ta.value;
  const customInput = document.getElementById('practiceCustomPrompt');
  if (customInput && practiceState.questionSource === 'custom') practiceState.questionText = customInput.value.trim();
  const question = practiceState.questionText.trim();
  const essay = practiceState.essayText.trim();
  if (!question) { toast('Please pick or write a question first', true); return; }
  const deadlineReached=practiceState.responseCountdown&&practiceState.timerStartedAt!=null&&Date.now()-practiceState.timerStartedAt>=PRACTICE_TIMER_LIMIT_MIN*60000;
  if (!essay || (!deadlineReached&&countWords(essay) < 120)) { toast(deadlineReached?'Time is up. No essay was entered.':'Please write at least 120 words before scoring', true); return; }
  const sampleBand = practiceSampleBand(practiceState.sampleBand);
  practiceState.sampleBand = sampleBand;
  const templateOverlap = getPracticeTemplateOverlap(essay);
  if (templateOverlap.level === 'high') {
    toast('High template overlap (' + templateOverlap.percent + '%). Your essay will still be assessed, but replace memorised wording with question-specific reasoning before the exam.', true);
  }
  savePortalEssayDraft();

  const owner = { uid: canonicalClientUserId(currentUserId), token: sessionToken };
  const questionId = practiceState.selectedQuestionId || '';
  const questionTitle = practiceState.questionTitle || '';
  const elapsedMsAtSubmit = getPracticeElapsedMs();
  const submissionSignature = JSON.stringify([question,essay,practiceState.revisionParentId]);
  if (!practiceState.submissionId || practiceState.submissionSignature !== submissionSignature) {
    practiceState.submissionId = 'pr_' + (globalThis.crypto?.randomUUID?.() || Date.now() + Math.random().toString(36).slice(2));
    practiceState.submissionSignature = submissionSignature;
  }
  const submissionId = practiceState.submissionId;
  const parentAttemptId = practiceState.revisionParentId;
  const activeSaved=savePortalEssayDraft(),questionSaved=saveEssayQuestionDraft();
  const sameOwner = () => owner.uid === canonicalClientUserId(currentUserId) && owner.token === sessionToken;
  if(!activeSaved||!questionSaved){
    const saved=typeof practiceStorage!=='undefined'&&await practiceStorage.flush([getPteStorageKey('essay-question-drafts'),'ipt_essay_draft_v1:'+encodeURIComponent(currentUserId)]);
    if(!sameOwner()||practiceState.submissionId!==submissionId||practiceState.essayText.trim()!==essay||practiceState.questionText.trim()!==question)return;
    if(!saved){toast('Could not save your draft. Please keep this question open.',true);return;}
  }
  if(!sameOwner()||jobs.has(submissionId))return;
  stopPracticeTimer();
  jobs.set(submissionId, owner);
  practiceSubmissionPending = true;
  practiceState.view = 'loading';
  renderPracticeMain();
  startLoadingMessages();
  try {
    const controller = new AbortController();
    let data, deadline;
    try {
      data = await Promise.race([GradingRequest.request(API_URL + '/api/essay/grade', {
        method: 'POST', signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Essay-Scoring-Version': EssayScoring.VERSION || '',
          'X-Essay-Sample-Contract': EssayScoring.SAMPLE_CONTRACT_VERSION || '',
          'X-Session-Token': owner.token || ''
        },
        body: JSON.stringify({ question, essay, sampleBand, attemptId:submissionId, parentAttemptId, includeSample:false,
          practiceAttempt:{questionId,questionTitle,elapsedMs:elapsedMsAtSubmit} })
      }, { canRetry: () => sameOwner() && !controller.signal.aborted,
        validate: value => !!EssayScoring.normalizeResult(value, essay),
        onRecover: () => {
          const status = document.getElementById('practiceLoadingText');
          if (status && sameOwner() && practiceState.submissionId === submissionId) status.textContent = 'Completing your review… Your essay is saved; no need to submit again.';
        } }), new Promise((_,reject)=>{
          deadline=setTimeout(()=>{
            reject(new Error('The assessment took too long. Your essay is saved.'));
            controller.abort();
          },130000);
        })]);
    } finally { clearTimeout(deadline); }
    const result = EssayScoring.normalizeResult(data, essay);
    const attempt = {
      ...result,
      ...(Array.isArray(data.coachCards) ? {coachCards:data.coachCards} : {}),
      id: result.attemptId || submissionId,
      date: data.date || Date.now(), questionId, questionTitle, questionText: question, essayText: essay, sampleBand,
      submittedParentId: parentAttemptId || null,
      ...(elapsedMsAtSubmit !== null ? { elapsedMs: elapsedMsAtSubmit } : {})
    };

    // A response may finish after sign-out or an account switch. Keep it only
    // in the originating account's recovery cache; never upload as another user.
    if (!sameOwner()) {
      if (owner.uid) {
        const deleted = getCachedPracticeHistoryDeleted(owner.uid);
        cachePracticeHistory(mergePracticeHistoryClient(getCachedPracticeHistory(owner.uid), [attempt], deleted), deleted, owner.uid);
      }
      return;
    }
    await consumeQuota('essay');
    const history = mergePracticeHistoryClient(getPracticeHistory(), [attempt], practiceHistoryDeleted);
    const saving = savePracticeHistory(history, { immediate: true });
    if (!sameOwner()) return;
    const draftKey = getPteStorageKey('essay-question-drafts'), drafts = LocalStore.get(draftKey) || {};
    if (drafts[questionId]?.submissionId === submissionId) {
      drafts[questionId] = { ...drafts[questionId], view:'results', currentAttempt:attempt, viewingAttemptId:attempt.id };
      safeLSSet(draftKey, JSON.stringify(drafts));
    }
    if (practiceState.view === 'loading' && practiceState.submissionId === submissionId) {
      stopLoadingMessages();
      practiceState.currentAttempt = attempt;
      practiceState.viewingAttemptId = attempt.id;
      practiceRevision = null;
      practiceState.view = 'results';
      const savedDraft = portalDraftStore?.read(owner.uid);
      if (savedDraft?.essayText.trim() === essay && savedDraft?.questionText.trim() === question) { portalDraftStore.remove(owner.uid); queueSync(); }
      renderPracticeMain();
    }
    renderPracticeHistory();
    updatePracticeStats();
    await saving;
    if (!sameOwner()) return;
    if(typeof window!=='undefined'&&typeof window.CustomEvent==='function')window.dispatchEvent(new window.CustomEvent('pte:attempt-completed',{detail:{engine:'essay',questionId}}));
    toast('Essay review saved to your history.');
    if (elapsedMsAtSubmit !== null && elapsedMsAtSubmit > PRACTICE_TIMER_LIMIT_MIN * 60000) {
      setTimeout(() => { if (sameOwner()) toast('You took ' + Math.round(elapsedMsAtSubmit / 60000) +
        ' min. Aim for ' + PRACTICE_TIMER_LIMIT_MIN + ' minutes next time.', true); }, 2200);
    }
  } catch (err) {
    if (sameOwner()) {
      if (practiceState.view === 'loading' && practiceState.submissionId === submissionId) { stopLoadingMessages(); practiceState.view = 'write'; renderPracticeMain(); }
      toast(err.message || 'Scoring could not be completed. Your essay is still here.', true);
    }
  } finally {
    jobs.delete(submissionId);
    practiceSubmissionPending = jobs.size > 0;
  }
}

// ---------- Results view ----------

let practiceSamplePendingId = null;
async function retryPracticeSample() {
  const attempt = practiceState.currentAttempt;
  if (!attempt || !['unavailable','not-requested'].includes(attempt.sampleKind) || practiceSamplePendingId) return;
  const owner = { uid: canonicalClientUserId(currentUserId), token: sessionToken };
  const sameOwner = () => owner.uid === canonicalClientUserId(currentUserId) && owner.token === sessionToken;
  practiceSamplePendingId = attempt.id;
  renderPracticeMain();
  try {
    if (!await flushSyncDirect() || !sameOwner()) throw new Error('Your score is saved on this device. Try the sample again after syncing.');
    const sampleBand = practiceSampleBand(attempt.sampleBand);
    const data = await GradingRequest.request(API_URL + '/api/essay/sample', {
      method: 'POST', headers: {
        'Content-Type': 'application/json',
        'X-Session-Token': owner.token || ''
      },
      body: JSON.stringify({ sampleBand, attemptId:attempt.id })
    }, { canRetry: sameOwner });
    const sample = EssayScoring.normalizeSample(data, attempt.essayText, attempt, { sampleBand });
    if (!sameOwner()) return;
    const current = getPracticeHistory().find(item => item.id === attempt.id);
    if (!current) return;
    const updated = { ...current, ...sample, updatedAt: Date.now() };
    const save = savePracticeHistory(mergePracticeHistoryClient(getPracticeHistory(), [updated], practiceHistoryDeleted), { immediate: true });
    if (practiceState.currentAttempt?.id === attempt.id) {
      practiceState.currentAttempt = updated;
      renderPracticeMain();
    }
    await save;
    if (!sameOwner()) return;
    renderPracticeHistory();
    const sampleLabel = practiceSampleBandLabel(sample.sampleBand);
    toast(
      sample.sampleStatus === 'ready'
        ? 'Your ' + sampleLabel + ' sample is ready.'
        : sample.sampleStatus === 'needs-ideas'
          ? 'Add the missing personal/task detail shown in your results to generate the ' + sampleLabel + ' sample.'
          : 'The sample could not be prepared. Your score is still saved.',
      sample.sampleStatus === 'unavailable'
    );
  } catch (error) {
    if (sameOwner()) toast(error.message || 'The sample could not be prepared. Your score is still saved.', true);
  } finally {
    practiceSamplePendingId = null;
    if (sameOwner() && practiceState.currentAttempt?.id === attempt.id) renderPracticeMain();
  }
}

function renderPracticeSample(a) {
  const sampleLabel = practiceSampleBandLabel(a.sampleBand);
  if (['unavailable','not-requested'].includes(a.sampleKind)) {
    const pending = practiceSamplePendingId === a.id;
    return `<div class="practice-grammar-section" style="margin-top:20px;">
      <div class="practice-grammar-title">${sampleLabel} sample · Your ideas</div>
      <p style="font-size:13px; line-height:1.6; color:var(--ink-soft);">${escapeHtml(a.sampleNote || '')}</p>
      <button class="admin-btn" onclick="retryPracticeSample()" ${pending ? 'disabled' : ''}>${pending ? 'Preparing your sample…' : (a.sampleKind === 'not-requested' ? 'Generate optional sample' : 'Retry sample')}</button>
    </div>`;
  }
  if (a.sampleKind === 'needs-ideas') {
    return `<div class="practice-grammar-section" style="margin-top:20px;">
      <div class="practice-grammar-title">Add ideas for your ${sampleLabel} sample</div>
      <p style="font-size:13px; line-height:1.6; color:var(--ink-soft);">${escapeHtml(a.sampleNote || '')}</p>
    </div>`;
  }
  if (!a.sampleResponse) return '';
  const fullEssay = a.sampleKind === 'full-essay';
  return `
    <div class="practice-grammar-section" style="margin-top:20px;">
      <div class="practice-grammar-header" style="display:flex; flex-wrap:wrap; gap:12px; justify-content:space-between; align-items:center;">
        <div style="flex:1; min-width:200px;">
          <div class="practice-grammar-title">${fullEssay ? sampleLabel + ' sample · Your ideas' : 'Example revision'}</div>
          <div style="font-size:12px; color:var(--ink-soft); line-height:1.5; font-weight:normal;">
            ${fullEssay
              ? 'A complete essay using your ideas and viewpoint, with stronger language and structure. ' + EssayScoring.words(a.sampleResponse) + ' words. '
              : 'A saved excerpt showing suggested changes. Keep the rest of your essay and your own viewpoint.'}
          </div>
        </div>
        <button class="admin-btn" style="padding:6px 12px; font-size:12px; cursor:pointer;" onclick="copyPracticeText('rewritten')">${fullEssay ? 'Copy sample essay' : 'Copy revised excerpt'}</button>
      </div>
      <div style="padding:18px 24px; background:var(--bg-card); border:1px solid var(--line-soft); border-radius:12px; margin-bottom:18px; box-shadow:var(--shadow);">
        ${fullEssay ? '' : `<div style="display:flex; flex-wrap:wrap; gap:16px; font-size:12px; margin-bottom:14px; border-bottom:1px solid var(--line-soft); padding-bottom:8px; color:var(--ink-soft);">
          <div><span class="diff-ins">ins</span> Added / Improved</div>
          <div><span class="diff-del">del</span> Replaced / Removed</div>
        </div>`}
        <div style="white-space:pre-wrap; font-family:var(--serif); font-size:14px; line-height:1.8; color:var(--ink);">${fullEssay ? escapeHtml(a.sampleResponse) : EssayScoring.renderExcerpt(a.sampleResponse)}</div>
      </div>
    </div>
  `;
}

// Project existing SWT findings locally. The feature check sends no answer or grade.
function swtCoachCards(data,answer) {
  if(!answer || data.score_provisional || data.ai_feedback_degraded)return [];
  const cards=[];
  for (const trait of ['grammar','vocabulary']) {
    const notes=data[trait+'_details']?.[trait+'_annotations'];
    if(!Array.isArray(notes))continue;
    for(const n of notes){
      if(!n?.phrase || !answer.includes(n.phrase) || !n.fix || !n.rationale || n.phrase===n.fix)continue;
      const issue=n.affects_score===true && data.trait_scores?.[trait]<2;
      cards.push({kind:issue?'issue':'optional',quote:n.phrase,source:'',why:n.rationale,revision:n.fix,
        drill:trait==='grammar'?'Rewrite this clause, keeping its meaning and correcting the structure.':'Use the suggested expression in a second sentence about the passage.'});
    }
  }
  const content=data.content_details;
  if(content?.notes && content.summary_assessment?.next_step && data.trait_scores?.content<4)
    cards.unshift({kind:'development',quote:'',source:'',why:content.notes,revision:content.summary_assessment.next_step,
      drill:'Read your summary alone. Can a reader tell how the supporting idea relates to the main point?'});
  if(data.trait_scores?.form===0 && content?.notes)return [{kind:'issue',quote:'',source:'',why:content.notes,
    revision:'Write one sentence of 5–75 words.',drill:'Check sentence boundaries and length before resubmitting.'}];
  if(data.raw_score===9)cards.unshift({kind:'strength',quote:'',source:'',why:'All four traits received full credit.',revision:'',
    drill:'Cover the passage and explain the relationship you conveyed in your summary.'});
  return cards;
}

async function mountSwtCoach(host,submission,data,passage,answer){
  try {
    const cards=swtCoachCards(data,answer);
    if(!cards.length)return;
    const response=await fetch(API_URL+'/api/writing-lab/coaching',{cache:'no-store'});
    if(!response.ok || !(await response.json()).enabled || submission!==swtResultSubmission ||
        submission.ownerId!==canonicalClientUserId(currentUserId) || submission.token!==sessionToken)return;
    host.insertAdjacentHTML('beforeend',practiceCoachHtml(cards,answer,passage.text));
  } catch { /* Optional coaching cannot invalidate a saved assessment. */ }
}

function practiceCoachHtml(cards, answer, source) {
  if (!Array.isArray(cards)) return '';
  const seen = new Set();
  const labels = new Map([['issue','Correction'],['optional','Optional refinement'],['strength','Strength'],['development','Development']]);
  const sections = [];
  for (const c of cards.slice(0,3)) {
    if (!c || !labels.has(c.kind) || ![c.quote,c.source,c.why,c.revision,c.drill].every(v=>typeof v==='string')
        || !c.drill || seen.has(c.drill) || (c.quote && !answer?.includes(c.quote)) || (c.source && !source?.includes(c.source))) continue;
    seen.add(c.drill);
    const row = (label, value) => value ? '<p><strong>'+label+'</strong> '+escapeHtml(value)+'</p>' : '';
    sections.push('<details><summary>'+labels.get(c.kind)+' · '+escapeHtml(c.drill)+'</summary>'+
      row('Your words',c.quote)+row('Source',c.source)+row('Why',c.why)+row('Suggested revision',c.revision)+'</details>');
  }
  return sections.length ? '<section class="practice-feedback-section" data-practice-coach><h3>Try this next</h3>'+sections.join('')+'</section>' : '';
}

function resultsView() {
  const a = practiceState.currentAttempt;
  if (!a) return welcomeView();
  const structuredFeedback = !!a.feedbackVersion && a.feedbackVersion === window.EssayFeedback?.VERSION;
  const pending = a.score_provisional || a.ai_feedback_degraded;
  const hasMark = Number.isFinite(a.scores?.total);
  const originalQuestion = window.PracticeStudio.feedbackQuestion(a.questionText?.trim()
    ? '<p class="annotated-text">'+escapeHtml(a.questionText)+'</p>' : '');
  const scores = window.PracticeStudio.feedbackScore({
    mark: hasMark && !pending ? a.scores.total+' / '+PRACTICE_MAX_TOTAL : null,
    estimate: hasMark && !pending && a.practiceQuality?.version === '1.4'
      && Number.isInteger(a.practiceQuality.score) && a.practiceQuality.score >= 10 && a.practiceQuality.score <= 90
      ? a.practiceQuality.score+' / 90' : null,
    status: a.practiceStandard?.status === 'review' ? 'See the task feedback for your marks.' : pending ? 'Feedback incomplete' : hasMark ? '' : 'Task mark unavailable'
  }) + (window.PracticeStudio?.writingTargets?.('essay',hasMark && !pending ? a.scores.total : null) || '');

  // Form check banner
  let formBanner = '';
  const wc = a.wordCount;
  if (wc >= 200 && wc <= 300) {
    formBanner = `<div class="practice-form-banner ok">
      <span class="practice-form-banner-icon">✓</span>
      <span class="practice-form-banner-text"><strong>Length OK:</strong> ${wc} words (target is 200–300).</span>
    </div>`;
  } else if ((wc >= 120 && wc < 200) || (wc > 300 && wc <= 380)) {
    formBanner = `<div class="practice-form-banner warn">
      <span class="practice-form-banner-icon">⚠</span>
      <span class="practice-form-banner-text"><strong>Length off-target:</strong> ${wc} words. Try to land between 200–300 next time.</span>
    </div>`;
  } else {
    formBanner = `<div class="practice-form-banner bad">
      <span class="practice-form-banner-icon">✗</span>
      <span class="practice-form-banner-text"><strong>Length problem:</strong> ${wc} words is well outside the 200–300 target. Write 200–300 words.</span>
    </div>`;
  }

  // Template banner — three states: good (praise IPT structure), ok (neutral), flag (warning)
  const tplState = a.templateDetector || 'ok';
  let tplClass = '';        // CSS class (good → green, flag → amber, ok → default)
  let tplStatus = 'OK';
  let tplIcon = '✓';
  let tplDefaultNote = 'Template check passed. Your writing looks natural.';
  if (tplState === 'good') {
    tplClass = '';            // uses the default green ".practice-template-banner" style
    tplStatus = 'Structure ✓';
    tplIcon = '✓';
    tplDefaultNote = 'Nice — you applied the IPT Band 9 structure correctly. Keep using these transitions.';
  } else if (tplState === 'flag') {
    tplClass = 'flag';        // amber warning style (already defined in CSS)
    tplStatus = 'Flagged';
    tplIcon = '⚠';
    tplDefaultNote = 'Some phrases sound over-rehearsed — try writing more naturally about THIS topic.';
  }
  const templateBanner = `<div class="practice-template-banner ${tplClass}">
    <span style="font-weight:700;">${tplIcon} Structure and relevance:</span>
    <span class="practice-template-status">${tplStatus}</span>
    <span style="flex:1;">${escapeHtml(a.templateNote || tplDefaultNote)}</span>
  </div>`;

  const scoreBreakdown = window.EssayFeedback?.renderScoreBreakdown(a) || '';

  // Strengths / improvements summary
  const strengths = (a.strengths || []).map(s => `<li>${escapeHtml(s)}</li>`).join('');
  const improvements = (a.improvements || []).map(s => `<li>${escapeHtml(s)}</li>`).join('');
  const summaryRow = (strengths || improvements) ? `
    <div class="practice-summary-row">
      ${strengths ? `<div class="practice-summary-col good">
        <div class="practice-summary-col-title">✓ What you did well</div>
        <ul class="practice-summary-list">${strengths}</ul>
      </div>` : ''}
      ${improvements ? `<div class="practice-summary-col improve">
        <div class="practice-summary-col-title">→ What to work on next</div>
        <ul class="practice-summary-list">${improvements}</ul>
      </div>` : ''}
    </div>
  ` : '';

  const taskFocus = EssayScoring.taskFocusNote?.(a.questionText) || '';
  const taskFocusSection = taskFocus ? `
    <div class="practice-task-focus-note" role="note">
      <strong>Task focus:</strong> ${escapeHtml(taskFocus)}
    </div>
  ` : '';

  const legacyOverall = !structuredFeedback && a.overallVerdict
    ? '<section class="essay-feedback-v3"><h3>Overall assessment</h3><p>'+escapeHtml(a.overallVerdict)+'</p></section>' : '';
  const optionalItems = (a.optionalRefinements || []).map(item => '<li><p>“' + escapeHtml(item.phrase) +
    '” → “' + escapeHtml(item.correction) + '”</p><p>' + escapeHtml(item.explanation || '') + '</p></li>').join('');
  const optionalSection = optionalItems ? '<details class="essay-feedback-details essay-optional"><summary>Optional refinements</summary><ul>' + optionalItems + '</ul></details>' : '';
  // Grammar & Spelling inline-error section
  const grammarSection = renderGrammarSpellingSection(a);

  const sampleResponseSection = renderPracticeSample(a);

  return `
    <div class="practice-results">
      ${originalQuestion}
      ${scores}
      ${scoreBreakdown}
      <section class="practice-feedback-section" aria-label="Feedback">
        <h3>Feedback</h3>
        ${formBanner}
        ${templateBanner}
        ${taskFocusSection}
        ${structuredFeedback ? window.EssayFeedback.render(a,{includeLanguage:false,includeScores:false}) : legacyOverall + summaryRow}
        ${grammarSection}
        ${optionalSection}
        ${!pending && a.coachCards ? practiceCoachHtml(a.coachCards,a.essayText,a.questionText) : ''}
        ${window.EssayNextSteps?.render(a) || ''}
      </section>
      <section class="practice-feedback-section">
        <h3>Your response</h3>
        <p class="annotated-text" style="white-space:pre-wrap">${escapeHtml(a.essayText || 'Response unavailable.')}</p>
        ${a.essayText ? '<button type="button" class="admin-btn" onclick="copyPracticeText(\'attempted\')">Copy response</button>' : ''}
      </section>
      ${sampleResponseSection}

      <div class="practice-actions">
        <button class="practice-action-btn primary" onclick="revisePracticeEssay()">Revise this essay</button>
        ${structuredFeedback ? `<button class="practice-action-btn" onclick="markPracticeFinal()">${a.isFinalDraft ? 'Final draft ✓' : 'Mark as my final draft'}</button>` : ''}
        <button class="practice-action-btn primary" onclick="reattemptPractice()">↻ Re-attempt this question</button>
        <button class="practice-action-btn" onclick="startNewPractice()">+ Try a different question</button>
        <button class="practice-action-btn" onclick="window.print()"><span style="margin-right: 4px;">🖨</span> Print / Save PDF</button>
        <button class="practice-action-btn" onclick="backToEssayQuestions()">← Back to essays</button>
      </div>
    </div>
  `;
}

function reattemptPractice() {
  archivePracticeDraftForUndo('Previous essay draft archived.');
  // Keep the same question, blank the essay, switch back to write view
  const a = practiceState.currentAttempt;
  if (!a) return startNewPractice();
  practiceState.view = 'write';
  practiceState.writeStep = 2;
  practiceState.promptExpanded = true;
  practiceState.questionSource = a.questionTitle ? 'library' : 'custom';
  practiceState.questionTitle = a.questionTitle || '';
  practiceState.questionText = a.questionText || '';
  practiceState.selectedQuestionId = null;
  // Try to re-match to library by title
  if (a.questionTitle) {
    const match = essays.find(e => e.title === a.questionTitle);
    if (match) practiceState.selectedQuestionId = match.id;
  }
  practiceState.essayText = '';
  practiceState.revisionParentId = null;
  practiceState.submissionId = null;
  practiceState.sampleBand = practiceSampleBand(a.sampleBand);
  practiceRevision = null;
  practiceState.viewingAttemptId = null;
  practiceState.currentAttempt = null;
  resetPracticeTimer();
  renderPracticeMain();
  renderPracticeHistory();
}

function revisePracticeEssay() {
  const a = practiceState.currentAttempt;
  if (!a) return;
  archivePracticeDraftForUndo('Previous essay draft archived.');
  const text = practiceRevision?.attemptId === a.id ? practiceRevision.text : a.essayText;
  practiceState.questionTitle = a.questionTitle || '';
  practiceState.questionText = a.questionText || '';
  practiceState.questionSource = a.questionId ? 'library' : 'custom';
  practiceState.selectedQuestionId = a.questionId || null;
  practiceState.essayText = text;
  practiceState.revisionParentId = a.id;
  practiceState.submissionId = null;
  practiceState.submissionSignature = '';
  practiceState.sampleBand = practiceSampleBand(a.sampleBand);
  practiceState.view = 'write';
  practiceState.writeStep = 2;
  practiceState.promptExpanded = true;
  practiceState.viewingAttemptId = null;
  resetPracticeTimer();
  renderPracticeMain();
  savePortalEssayDraft();
  document.getElementById('practiceEssayInput')?.focus();
}

async function markPracticeFinal() {
  const a=practiceState.currentAttempt;
  if (!a || !a.feedbackVersion) return;
  const group=a.attemptGroupId || a.id;
  const updated=getPracticeHistory().map(item=>(item.attemptGroupId || item.id)===group ? {...item,isFinalDraft:item.id===a.id,updatedAt:Date.now()} : item);
  practiceState.currentAttempt=updated.find(item=>item.id===a.id);
  await savePracticeHistory(updated,{immediate:true});
  renderPracticeMain(); renderPracticeHistory();
  toast('Final draft saved. Your original and other revisions remain available.');
}

// ---------- Grammar & Spelling section (Grammarly-style hybrid) ----------
// Layout: two columns —
//   left = essay with subtle underlines (click to focus sidebar entry)
//   right = sidebar listing all errors with [Apply] buttons (click to scroll & flash in essay)

function renderGrammarSpellingSection(a) {
  const grammarScore = a.scores?.grammar || 0;
  const spellingScore = a.scores?.spelling || 0;
  const errors = [...(Array.isArray(a.errors) ? a.errors : []),...(Array.isArray(a.languageCorrections) ? a.languageCorrections : [])].filter(e=>e && e.phrase);
  const grammarPillClass = grammarScore === 2 ? '' : (grammarScore === 1 ? 'warn' : 'bad');
  const spellingPillClass = spellingScore === 2 ? '' : (spellingScore === 1 ? 'warn' : 'bad');

  // Render essay with errors marked (each error gets a data-error-id="i" for cross-linking)
  const highlightedEssay = highlightEssayErrors(a.essayText, errors);

  if (errors.length === 0) {
    return `
    <div class="practice-grammar-section">
      <div class="practice-grammar-header">
        <div class="practice-grammar-title">📝 Grammar &amp; Spelling</div>
        <div class="practice-grammar-pills">
          <span class="practice-grammar-pill ${grammarPillClass}">Grammar: ${grammarScore}/2</span>
          <span class="practice-grammar-pill ${spellingPillClass}">Spelling: ${spellingScore}/2</span>
        </div>
      </div>
      <div class="practice-essay-display">${highlightedEssay}</div>
      <div class="practice-grammar-no-errors">
        <span>✓</span>
        <span><strong>No specific corrections were returned by this assessment.</strong> Review the language feedback and check your writing.</span>
      </div>
    </div>
    `;
  }

  const spellingCount = errors.filter(e => e.type === 'spelling').length;
  const grammarCount = errors.filter(e => e.type !== 'spelling').length;

  // Build sidebar entries
  const entries = errors.map((err, i) => {
    const typeClass = err.type === 'spelling' ? 'spelling' : 'grammar';
    const typeLabel = err.type === 'spelling' ? 'Spelling' : 'Grammar';
    return `
      <div class="gh-card" data-error-id="${i}" onclick="focusErrorInEssay(${i})">
        <div class="gh-card-head">
          <span class="gh-card-type ${typeClass}">${typeLabel}</span>
          <button class="gh-card-apply" onclick="applyErrorFix(event, ${i})" title="Replace this error in the text">Apply</button>
        </div>
        <div class="gh-card-suggestion">
          <span class="gh-card-old">${escapeHtml(err.phrase)}</span>
          <span class="gh-card-arrow">→</span>
          <span class="gh-card-new">${escapeHtml(err.correction || '—')}</span>
        </div>
        ${err.explanation ? `<div class="gh-card-why">${escapeHtml(err.explanation)}</div>` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="practice-grammar-section">
      <div class="practice-grammar-header">
        <div class="practice-grammar-title">📝 Grammar &amp; Spelling</div>
        <div class="practice-grammar-pills">
          <span class="practice-grammar-pill ${grammarPillClass}">Grammar: ${grammarScore}/2</span>
          <span class="practice-grammar-pill ${spellingPillClass}">Spelling: ${spellingScore}/2</span>
        </div>
      </div>

      <div class="gh-layout">
        <!-- LEFT: essay with subtle inline underlines -->
        <div class="gh-essay">
          <div class="practice-essay-display" id="practiceEssayDisplay">${highlightedEssay}</div>
        </div>

        <!-- RIGHT: sidebar with one card per error -->
        <aside class="gh-sidebar">
          <div class="gh-sidebar-header">
            <div class="gh-sidebar-count">
              <strong>${errors.length}</strong> issue${errors.length === 1 ? '' : 's'} to review
            </div>
            <div class="gh-sidebar-breakdown">
              ${spellingCount ? `<span class="gh-sidebar-breakdown-item spelling">●&nbsp;${spellingCount} spelling</span>` : ''}
              ${grammarCount ? `<span class="gh-sidebar-breakdown-item grammar">●&nbsp;${grammarCount} grammar</span>` : ''}
            </div>
          </div>
          <div class="gh-cards">
            ${entries}
          </div>
          <div class="gh-sidebar-hint">
            <span>💡 <strong>Tip:</strong> Click an issue to find it in your essay, or hit <em>Apply</em> to replace it inline.</span>
          </div>
        </aside>
      </div>
    </div>
  `;
}

// Click on a sidebar card → scroll to underline + flash it
function focusErrorInEssay(idx) {
  const span = document.querySelector(`.practice-error[data-error-id="${idx}"]`);
  if (!span) return;
  span.scrollIntoView({ behavior: 'smooth', block: 'center' });
  // Pulse it
  span.classList.add('flash');
  setTimeout(() => span.classList.remove('flash'), 1200);
  // Also visually mark the card as active
  document.querySelectorAll('.gh-card.active').forEach(c => c.classList.remove('active'));
  document.querySelector(`.gh-card[data-error-id="${idx}"]`)?.classList.add('active');
}

// Click on an underlined error → scroll the sidebar entry into view + flash it
function focusErrorCard(idx) {
  // Flash the clicked word in the essay so the user gets immediate local feedback
  const span = document.querySelector(`.practice-error[data-error-id="${idx}"]`);
  if (span) {
    span.classList.remove('flash');
    // force reflow so the animation can restart if clicked repeatedly
    void span.offsetWidth;
    span.classList.add('flash');
    setTimeout(() => span.classList.remove('flash'), 1200);
  }
  // Highlight + scroll the matching sidebar card
  const card = document.querySelector(`.gh-card[data-error-id="${idx}"]`);
  if (card) {
    card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    document.querySelectorAll('.gh-card.active').forEach(c => c.classList.remove('active'));
    card.classList.add('active');
    // brief pulse so it's obvious which card lit up
    card.classList.remove('pulse');
    void card.offsetWidth;
    card.classList.add('pulse');
    setTimeout(() => card.classList.remove('pulse'), 800);
  }
}

// Apply a fix: replace the phrase in the rendered essay text + cross out the card
function applyErrorFix(ev, idx) {
  if (ev) ev.stopPropagation();
  const card = document.querySelector(`.gh-card[data-error-id="${idx}"]`);
  if (!card || card.classList.contains('applied')) return;
  const span = document.querySelector(`.practice-error[data-error-id="${idx}"]`);
  if (!span) return;

  // Get the correction text from the card's data
  const newText = card.querySelector('.gh-card-new')?.textContent || '';
  if (!newText || newText === '—') return;
  const attempt = practiceState.currentAttempt;
  const error = [...(attempt?.errors || []),...(attempt?.languageCorrections || [])][idx];
  if (!error) return;
  if (practiceRevision?.attemptId !== attempt.id) practiceRevision = { attemptId: attempt.id, text: attempt.essayText };
  if (!practiceRevision.text.includes(error.phrase)) { toast('That wording has already changed in your draft.'); return; }
  practiceRevision.text = practiceRevision.text.replace(error.phrase, () => newText);

  // Replace the underlined span with plain text (correction), inline
  const correctionNode = document.createElement('span');
  correctionNode.className = 'practice-error-fixed';
  correctionNode.textContent = newText;
  span.replaceWith(correctionNode);

  // Update the card visual: strike through, mark applied
  card.classList.add('applied');
  const btn = card.querySelector('.gh-card-apply');
  if (btn) {
    btn.textContent = '✓ In draft';
    btn.disabled = true;
  }
  toast('Correction added to your draft. Choose “Revise this essay” to review and rescore it.');
}

// Apply ALL remaining fixes at once (helper for the "Apply all" button if we add it later)
function applyAllErrorFixes() {
  document.querySelectorAll('.gh-card:not(.applied)').forEach(card => {
    const idx = parseInt(card.dataset.errorId, 10);
    if (!isNaN(idx)) applyErrorFix(null, idx);
  });
}

// Given the essay text and an array of {type, phrase, correction, explanation},
// return HTML with each phrase wrapped in a clickable .practice-error span carrying
// data-error-id so it can be cross-linked with sidebar cards.
// Paragraphs are preserved (double-newline => <p>).
function highlightEssayErrors(essayText, errors) {
  if (!essayText) return '';
  // Step 1: split into paragraphs
  const paragraphs = essayText.split(/\n\s*\n+/).map(p => p.trim()).filter(Boolean);
  // If only single-newlines, treat each line as a paragraph too
  const finalParas = paragraphs.length > 1 ? paragraphs : essayText.split(/\n+/).map(p => p.trim()).filter(Boolean);

  // Build a list of unique errors (avoid double-wrapping the same phrase) — preserve original index
  const seen = new Set();
  const uniqueErrors = [];
  errors.forEach((err, originalIdx) => {
    if (!err || !err.phrase) return;
    const key = (err.phrase || '').toLowerCase().trim();
    if (!key || seen.has(key)) return;
    seen.add(key);
    uniqueErrors.push({ ...err, originalIdx });
  });
  // Sort errors by length DESC so longer phrases match before shorter substrings
  uniqueErrors.sort((a, b) => (b.phrase || '').length - (a.phrase || '').length);

  return finalParas.map(para => {
    let html = escapeHtml(para);
    // Apply each error by finding its escaped form
    for (let i = 0; i < uniqueErrors.length; i++) {
      const err = uniqueErrors[i];
      const escapedPhrase = escapeHtml(err.phrase);
      const placeholder = `\x00ERR_${i}\x00`;
      const idx = html.indexOf(escapedPhrase);
      if (idx === -1) continue;
      html = html.slice(0, idx) + placeholder + html.slice(idx + escapedPhrase.length);
    }
    // Swap placeholders back with .practice-error spans (no tooltip — just underline + click handler)
    for (let i = 0; i < uniqueErrors.length; i++) {
      const err = uniqueErrors[i];
      const placeholder = `\x00ERR_${i}\x00`;
      const typeClass = (err.type === 'grammar') ? ' grammar' : '';
      // data-error-id refers to the ORIGINAL index in the errors[] array so the sidebar finds the right card
      const span = `<span class="practice-error${typeClass}" data-error-id="${err.originalIdx}" onclick="focusErrorCard(${err.originalIdx})">${escapeHtml(err.phrase)}</span>`;
      html = html.split(placeholder).join(span);
    }
    return `<p>${html}</p>`;
  }).join('');
}

// Legacy: keep togglePracticeErrorTip as a no-op so old saved attempts don't break.
function togglePracticeErrorTip(ev, el) {
  if (ev) ev.stopPropagation();
  // Tooltip removed in v29 — focus the sidebar card instead
  const id = el?.dataset?.errorId;
  if (id != null) focusErrorCard(parseInt(id, 10));
}

// ============================================================
//  PTE SWT PRACTICE PORTAL LOGIC & SWT ADMIN
// ============================================================

function getPteStorageKey(suffix) {
  return `pte_${currentUserId}_${suffix}`;
}

async function loadPassages(){
  try {
    const r = await fetch(API_URL+'/api/passages',{cache:'no-store'});
    const d = await r.json();
    if(Array.isArray(d) && d.length){ passages = d; }
    else if(d.passages && Array.isArray(d.passages)){ passages = d.passages; }
  } catch(e){ /* fall through */ }
  if(!passages.length){
    passages = [{ id:1, title:'Sample', category:'General', text:'Passage unavailable — check your connection.', keyElements:{what:'',why:'',how:'',result:''} }];
  }
  const navTotalEl = document.getElementById('navTotal');
  if (navTotalEl) navTotalEl.textContent = passages.length;
  const practiceFootLabelEl = document.getElementById('practiceFootLabel');
  if (practiceFootLabelEl) {
    practiceFootLabelEl.textContent = String(passages.length).padStart(2,'0') + ' · Practice Session';
  }
  populatePassageDropdowns();
}

function showSwtScreen(id) {
  document.querySelectorAll('.swt-sub-screen').forEach(s => s.classList.remove('active'));
  const target = document.getElementById(id);
  if (target) {
    target.classList.add('active');
    const heading = target.querySelector('h1');
    if (heading) heading.focus({ preventScroll: true });
  }
  const pane = document.getElementById('swtPane');
  if (pane) pane.scrollTop = 0;
}

let activeFilter = 'all';
let activeResFilter = 'all';

function populatePassageDropdowns() {
  const select1 = document.getElementById('passageSelect');
  if (select1) {
    select1.innerHTML = '';
    passages.forEach((p, idx) => {
      const isAttempted = attempted.has(p.id);
      if (activeFilter === 'attempted' && !isAttempted) return;
      if (activeFilter === 'unattempted' && isAttempted) return;
      
      const opt = document.createElement('option');
      opt.value = idx + 1;
      const statusSuffix = isAttempted ? ' (Attempted)' : ' (Unattempted)';
      opt.textContent = `Passage ${String(idx + 1).padStart(2, '0')}: ${p.title || 'Untitled'}${statusSuffix}`;
      select1.appendChild(opt);
    });
  }

  const select2 = document.getElementById('resPassageSelect');
  if (select2) {
    select2.innerHTML = '';
    passages.forEach((p, idx) => {
      const isAttempted = attempted.has(p.id);
      if (activeResFilter === 'attempted' && !isAttempted) return;
      if (activeResFilter === 'unattempted' && isAttempted) return;
      
      const opt = document.createElement('option');
      opt.value = idx + 1;
      const statusSuffix = isAttempted ? ' (Attempted)' : ' (Unattempted)';
      opt.textContent = `Passage ${String(idx + 1).padStart(2, '0')}: ${p.title || 'Untitled'}${statusSuffix}`;
      select2.appendChild(opt);
    });
  }
}

function changePassageFilter(val) {
  activeFilter = val;
  populatePassageDropdowns();
  const select = document.getElementById('passageSelect');
  if (select) {
    const hasCurrent = Array.from(select.options).some(opt => parseInt(opt.value) === currentPassageId);
    if (hasCurrent) {
      select.value = currentPassageId;
    } else if (select.options.length > 0) {
      jumpToPassage(parseInt(select.options[0].value));
    }
  }
  updateSwtPracticeNavigation();
}

function changeResultsPassageFilter(val) {
  activeResFilter = val;
  populatePassageDropdowns();
  const select = document.getElementById('resPassageSelect');
  if (select) {
    const hasCurrent = Array.from(select.options).some(opt => parseInt(opt.value) === currentPassageId);
    if (hasCurrent) {
      select.value = currentPassageId;
    } else if (select.options.length > 0) {
      jumpToResultsPassage(parseInt(select.options[0].value));
    }
  }
}

async function jumpToPassage(target) {
  if (target < 1 || target > passages.length) return;
  const key=getPteStorageKey('summaries');
  if(!practiceStorage.isDurable(key)){
    if(jumpToPassage.pending)return;
    const owner=currentUserId,token=sessionToken,position=currentPassageId;
    jumpToPassage.pending=true;
    let saved=false;
    try{saved=await practiceStorage.flush([key]);}finally{jumpToPassage.pending=false;}
    if(owner!==currentUserId||token!==sessionToken||position!==currentPassageId)return;
    if(!saved){toast('Could not save your summary. Please keep this question open.',true);return;}
  }
  loadPassage(target);
  const select1 = document.getElementById('passageSelect');
  if (select1) select1.value = target;
}

function hasSwtFeedback(result) {
  return Number.isFinite(result?.overall_score) || result?.practiceStandard?.status === 'review';
}

function jumpToResultsPassage(target) {
  if (target < 1 || target > passages.length) return;
  const select2 = document.getElementById('resPassageSelect');
  if (select2) select2.value = target;
  
  const scores = localAccountProgress().scores || {};
  const p = swtPassageAt(target);
  if (!p) return;
  
  switchSection('swt');
  if (hasSwtFeedback(scores[p.id])) {
    currentPassageId = target;
    updateResultsNav();
    showResults(scores[p.id], p, scores[p.id].__spellData || null, scores[p.id].__text || '');
    showSwtScreen('swtResultsScreen');
  } else {
    loadPassage(target);
    showSwtScreen('swtPracticeScreen');
  }
}

function loadStoredData(){
  const progress = localAccountProgress();
  const ids = new Set([...(progress.attempted || []).map(String), ...Object.keys(progress.history || {}).filter(id => progress.history[id]?.length)]);
  passages.forEach(p => { if (ids.has(String(p.id))) attempted.add(p.id); });
}


function setSwtPracticeMode(mode){
  if(mode!=='summary') return;
  swtPracticeMode = mode;
  document.querySelectorAll('[data-swt-mode]').forEach(button => {
    const active = button.dataset.swtMode === mode;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  const nav = document.getElementById('swtPracticeNav');
  const grid = document.getElementById('swtPracticeGrid');
  if(nav) nav.hidden = false;
  const questionNav=document.getElementById('swtQuestionNavigation');
  if(questionNav) questionNav.hidden=false;
  if(grid) grid.hidden = false;
  const requirements = document.getElementById('swtSummaryRequirements');
  if(requirements) requirements.hidden = mode !== 'summary';
  const writePane = document.getElementById('swtWritePane');
  const highlightPane = document.getElementById('swtHighlightPane');
  if(writePane) writePane.hidden = mode !== 'summary';
  if(highlightPane) highlightPane.hidden = mode !== 'highlight';
  const timerToggle = document.getElementById('timerToggle');
  if(timerToggle) timerToggle.hidden = mode !== 'summary';
  const description = document.getElementById('swtModeDescription');
  if(description) description.textContent = mode === 'summary'
    ? 'Full Summary Mode: write one sentence of 5–75 words and receive the normal SWT score.'
    : 'Highlight Key Phrases Mode: drag over the important words and phrases before writing a summary.';
  if(mode === 'highlight'){
    stopTimer();
    const timer = document.getElementById('timerDisplay');
    if(timer) timer.textContent = '—';
  }
  loadPassage(currentPassageId);
}

function swtHighlightOverlaps(range,start,end){return range&&Number(range.start)<end&&Number(range.end)>start;}
function mergeSwtHighlightRanges(ranges){
  const source=String(swtHighlightExercise?.text||'');
  const clean=(ranges||[]).map(r=>({start:Number(r.start),end:Number(r.end)}))
    .filter(r=>Number.isInteger(r.start)&&Number.isInteger(r.end)&&r.start>=0&&r.end<=source.length&&r.end>r.start)
    .sort((x,y)=>x.start-y.start||x.end-y.end);
  const out=[];
  for(const range of clean){const last=out.at(-1);if(last&&range.start<=last.end)last.end=Math.max(last.end,range.end);else out.push({...range});}
  return out.map(r=>({...r,text:source.slice(r.start,r.end)}));
}
function swtHighlightParagraphs(){
  const ex=swtHighlightExercise,source=String(ex?.text||'');
  if(Array.isArray(ex?.paragraphs)&&ex.paragraphs.every(p=>Number.isInteger(p.start)&&Number.isInteger(p.end)))return ex.paragraphs;
  return [{start:0,end:source.length,text:source}];
}
function swtHighlightSegmentHtml(source,start,end){
  const text=source.slice(start,end);if(!text)return '';
  const selected=(swtHighlightSelected||[]).some(r=>swtHighlightOverlaps(r,start,end));
  if(!swtHighlightResult){
    return selected
      ? '<mark class="swt-practice-highlight selected" data-swt-highlight-remove="'+start+':'+end+'" title="Click to remove this highlight">'+escapeHtml(text)+'</mark>'
      : escapeHtml(text);
  }
  const target=(swtHighlightResult.targetRanges||[]).some(r=>swtHighlightOverlaps(r,start,end));
  const cls=target?(selected?' correct-selected':' central-missed'):(selected?' extra-selected':'');
  return cls?'<mark class="swt-practice-highlight '+cls+'">'+escapeHtml(text)+'</mark>':escapeHtml(text);
}
function swtHighlightParagraphHtml(paragraph){
  const source=String(swtHighlightExercise?.text||''),start=Number(paragraph.start)||0,end=Number(paragraph.end)||source.length;
  const ranges=[...(swtHighlightSelected||[]),...(swtHighlightResult?.targetRanges||[])].filter(r=>swtHighlightOverlaps(r,start,end));
  const points=[start,end];
  for(const r of ranges){points.push(Math.max(start,Number(r.start)),Math.min(end,Number(r.end)));}
  const boundaries=[...new Set(points.filter(n=>Number.isFinite(n)&&n>=start&&n<=end))].sort((x,y)=>x-y);
  let html='';for(let i=0;i<boundaries.length-1;i++)html+=swtHighlightSegmentHtml(source,boundaries[i],boundaries[i+1]);
  return '<p data-swt-highlight-paragraph-start="'+start+'">'+html+'</p>';
}
function renderSwtHighlightPassage(){
  const host=document.getElementById('passageBody');
  if(!host||!swtHighlightExercise)return;
  host.classList.add('swt-highlight-source');
  host.innerHTML=swtHighlightParagraphs().map(swtHighlightParagraphHtml).join('');
  host.onclick=event=>{
    const remove=event.target.closest?.('[data-swt-highlight-remove]');
    if(remove&&!swtHighlightResult){
      const [start,end]=String(remove.dataset.swtHighlightRemove||'').split(':').map(Number);
      swtHighlightSelected=(swtHighlightSelected||[]).filter(r=>!(r.start===start&&r.end===end));
      renderSwtHighlightPassage();
    }
  };
  host.onpointerup=event=>{
    if(event.target.closest?.('[data-swt-highlight-remove]'))return;
    setTimeout(captureSwtHighlightSelection,0);
  };
  host.onkeyup=event=>{if(event.key==='Shift')setTimeout(captureSwtHighlightSelection,0);};
  renderSwtHighlightControls();
}
function swtSelectionOffset(root,node,offset){
  const range=document.createRange();range.selectNodeContents(root);range.setEnd(node,offset);return range.toString().length;
}
function captureSwtHighlightSelection(){
  if(!swtHighlightExercise||swtHighlightResult)return;
  const selection=window.getSelection?.();if(!selection||selection.rangeCount<1||selection.isCollapsed)return;
  const range=selection.getRangeAt(0),paragraph=range.commonAncestorContainer.nodeType===1
    ? range.commonAncestorContainer.closest?.('[data-swt-highlight-paragraph-start]')
    : range.commonAncestorContainer.parentElement?.closest?.('[data-swt-highlight-paragraph-start]');
  if(!paragraph||!paragraph.contains(range.startContainer)||!paragraph.contains(range.endContainer))return;
  const base=Number(paragraph.dataset.swtHighlightParagraphStart)||0;
  let start=base+swtSelectionOffset(paragraph,range.startContainer,range.startOffset);
  let end=base+swtSelectionOffset(paragraph,range.endContainer,range.endOffset);
  const source=String(swtHighlightExercise.text||'');
  while(start<end&&/\s/.test(source[start]))start++;
  while(end>start&&/\s/.test(source[end-1]))end--;
  selection.removeAllRanges();
  if(end-start<2)return;
  swtHighlightSelected=mergeSwtHighlightRanges([...(swtHighlightSelected||[]),{start,end}]);
  renderSwtHighlightPassage();
}
function renderSwtHighlightControls(){
  const selectedCount=(swtHighlightSelected||[]).length;
  const count=document.getElementById('swtHighlightCount');
  if(count)count.textContent=selectedCount+' phrase'+(selectedCount===1?'':'s')+' highlighted';
  const button=document.getElementById('swtHighlightCheckBtn');
  if(button){button.disabled=!selectedCount||!!swtHighlightResult;button.textContent=swtHighlightResult?'Checked':'Check my highlights';}
  const status=document.getElementById('swtHighlightStatus');
  if(status&&!swtHighlightResult)status.textContent=selectedCount
    ? 'Review your highlighted phrases, then check your selection.'
    : 'Drag across the exact words or phrases you think are important.';
  const feedback=document.getElementById('swtHighlightFeedback');
  if(!feedback)return;
  if(!swtHighlightResult){feedback.hidden=true;feedback.innerHTML='';return;}
  const r=swtHighlightResult;
  const missed=(r.missedIdeas||[]).map(item=>'<article><strong>'+escapeHtml(item.label)+': '+escapeHtml(item.idea)+'</strong><p>'+escapeHtml(item.why)+'</p>'
    +((item.phrases||[]).length?'<div class="key-phrases">'+item.phrases.map(p=>'<span>'+escapeHtml(p)+'</span>').join('')+'</div>':'')+'</article>').join('');
  const central=(r.centralPhrases||[]).map(p=>'<span>'+escapeHtml(p)+'</span>').join('');
  const extras=(r.extraRanges||[]).map(x=>'<span>“'+escapeHtml(x.text)+'”</span>').join('');
  feedback.hidden=false;
  feedback.innerHTML='<div class="swt-highlight-score"><strong>'+r.ideaRecall.captured+'/'+r.ideaRecall.total+' key ideas found</strong><span>'+r.selectionPrecision.percent+'% phrase precision</span></div>'
    +'<p>'+escapeHtml(r.feedback||'')+'</p>'
    +(central?'<h3>Central phrases</h3><div class="key-phrases">'+central+'</div>':'')
    +(missed?'<h3>What you missed and why it matters</h3>'+missed:'')
    +(extras?'<p><strong>Extra wording highlighted:</strong></p><div class="key-phrases">'+extras+'</div>':'')
    +'<div class="write-actions"><button type="button" class="btn btn-ghost" onclick="resetSwtHighlightSelection()">Try this passage again</button><button type="button" class="btn btn-primary" onclick="nextPassage()">Next passage →</button></div>';
  if(status)status.textContent='Feedback is shown below. Green = useful phrase you selected; amber = central phrase you missed; red = unnecessary wording.';
}
function resetSwtHighlightSelection(){
  swtHighlightSelected=[];
  swtHighlightResult=null;
  if(swtHighlightExercise)renderSwtHighlightPassage();
}
async function loadSwtHighlightExercise(id){
  const requestId=++swtHighlightLoadToken;
  swtHighlightExercise=null;swtHighlightSelected=[];swtHighlightResult=null;
  const host=document.getElementById('passageBody');
  if(host){host.classList.add('swt-highlight-source');host.innerHTML='<p>Loading highlight practice…</p>';}
  renderSwtHighlightControls();
  try{
    const response=await fetch(API_URL+'/api/interventions/swt-selection/practice/'+encodeURIComponent(id),{
      cache:'no-store',headers:{'x-session-token':sessionToken},signal:AbortSignal.timeout(15000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||'Highlight practice could not load.');
    if(requestId!==swtHighlightLoadToken||swtPracticeMode!=='highlight'||swtPassageStorageId()!==id)return;
    swtHighlightExercise=data.exercise;
    renderSwtHighlightPassage();
  }catch(error){
    if(requestId!==swtHighlightLoadToken||swtPracticeMode!=='highlight'||swtPassageStorageId()!==id)return;
    if(host)host.innerHTML='<p>'+escapeHtml(error.message||'Highlight practice could not load.')+'</p>';
    const status=document.getElementById('swtHighlightStatus');
    if(status)status.textContent='Choose another passage or switch to Full Summary Mode.';
  }
}
async function checkSwtHighlightSelection(){
  if(!swtHighlightExercise||!(swtHighlightSelected||[]).length||swtHighlightResult)return;
  const button=document.getElementById('swtHighlightCheckBtn');
  if(button){button.disabled=true;button.textContent='Checking…';}
  try{
    const response=await fetch(API_URL+'/api/interventions/swt-selection/practice/'+encodeURIComponent(swtPassageStorageId())+'/check',{
      method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','x-session-token':sessionToken},
      body:JSON.stringify({selected:swtHighlightSelected||[]}),signal:AbortSignal.timeout(15000)
    });
    const data=await response.json().catch(()=>({}));
    if(!response.ok)throw Error(data.error||'Your highlights could not be checked.');
    swtHighlightResult=data.result;
    renderSwtHighlightPassage();
  }catch(error){
    const status=document.getElementById('swtHighlightStatus');
    if(status)status.textContent=error.message||'Your highlights could not be checked.';
    if(button){button.disabled=false;button.textContent='Check my highlights';}
  }
}

function loadPassage(id){
  if(id < 1 || id > passages.length) return;
  currentPassageId = id;
  const p = swtPassageAt(id);
  if(!p) return;

  const num = String(id).padStart(2,'0');
  const navCurrentEl = document.getElementById('navCurrent');
  if (navCurrentEl) navCurrentEl.textContent = num;
  const swtInput = document.getElementById('summaryInput');
  if (swtInput && !swtInput.parentElement?.querySelector('.ipt-writing-goals')) {
    swtInput.insertAdjacentHTML('beforebegin', window.PracticeStudio?.writingTargets?.('swt') || '');
  }
  const pasNumEl = document.getElementById('pasNum');
  if (pasNumEl) pasNumEl.textContent = num;

  const wordCount = (p.text || '').trim().split(/\s+/).filter(Boolean).length;
  const pasWordCountEl = document.getElementById('pasWordCount');
  if (pasWordCountEl) pasWordCountEl.textContent = wordCount + ' words';
  const mins = Math.max(1, Math.round(wordCount / 26));
  const pasCategoryEl = document.getElementById('pasCategory');
  if (pasCategoryEl) pasCategoryEl.textContent = '~' + mins + ' min';

  const paras = (p.text || '').split(/\n\n+/).filter(Boolean);
  const passageBodyEl = document.getElementById('passageBody');
  if (passageBodyEl) {
    if(swtPracticeMode==='highlight'){
      loadSwtHighlightExercise(p.id);
    } else {
      ++swtHighlightLoadToken;
      swtHighlightExercise=null;swtHighlightSelected=new Set();swtHighlightResult=null;
      passageBodyEl.classList.remove('swt-highlight-source');
      passageBodyEl.onclick=null;passageBodyEl.onkeydown=null;
      passageBodyEl.innerHTML = (paras.length ? paras : [p.text]).map(t => '<p>' + escapeHtml(t) + '</p>').join('');
      renderSwtHighlightControls();
    }
  }

  const navPrevEl = document.getElementById('navPrev');
  if (navPrevEl) navPrevEl.toggleAttribute('disabled', id === 1);
  const navNextEl = document.getElementById('navNext');
  if (navNextEl) navNextEl.toggleAttribute('disabled', id === passages.length);

  const summaries = LocalStore.get(getPteStorageKey('summaries')) || {};
  const summaryInputEl = document.getElementById('summaryInput');
  if (summaryInputEl) summaryInputEl.value = (summaries[p.id] && summaries[p.id].text) || '';
  const scratch = LocalStore.get(getPteStorageKey('scratch')) || {};
  const scratchInputEl = document.getElementById('scratchInput');
  if (scratchInputEl) scratchInputEl.value = scratch[p.id] || '';

  const scores = LocalStore.get(getPteStorageKey('scores')) || {};
  const prevAnswerBtn = document.getElementById('prevAnswerBtn');
  if (prevAnswerBtn) {
    prevAnswerBtn.style.display = hasSwtFeedback(scores[p.id]) ? 'inline-flex' : 'none';
  }

  switchWriteTab('write');
  onSummaryInput();
  if(swtPracticeMode==='summary') resetTimer(); else stopTimer();
  const select1 = document.getElementById('passageSelect');
  if (select1) select1.value = id;
  updateSwtPracticeNavigation();
}

function swtNavigationPositions(filter = activeFilter) {
  return passages.flatMap((p, index) => {
    const done = attempted.has(p.id);
    return (filter === 'attempted' && !done) || (filter === 'unattempted' && done) ? [] : [index + 1];
  });
}
function updateSwtPracticeNavigation() {
  const positions = swtNavigationPositions(), index = positions.indexOf(currentPassageId);
  document.getElementById('navPrev')?.toggleAttribute('disabled', index <= 0);
  document.getElementById('navNext')?.toggleAttribute('disabled', index < 0 || index >= positions.length - 1);
}
function moveSwtQuestion(direction) {
  const positions = swtNavigationPositions(), index = positions.indexOf(currentPassageId), target = positions[index + direction];
  if(index < 0 || target == null) return;
  jumpToPassage(target);
  document.getElementById('swtReadHeading')?.focus({preventScroll:true});
}
function prevPassage(){ moveSwtQuestion(-1); }
function nextPassage(){ moveSwtQuestion(1); }

function switchWriteTab(tab){
  writeTab = tab;
  const tabWriteEl = document.getElementById('tabWrite');
  const tabPlanEl = document.getElementById('tabPlan');
  const writeTabPaneEl = document.getElementById('writeTabPane');
  const planTabPaneEl = document.getElementById('planTabPane');
  if (tabWriteEl) tabWriteEl.classList.toggle('active', tab === 'write');
  if (tabPlanEl) tabPlanEl.classList.toggle('active', tab === 'plan');
  if (writeTabPaneEl) writeTabPaneEl.classList.toggle('hidden', tab !== 'write');
  if (planTabPaneEl) planTabPaneEl.classList.toggle('hidden', tab !== 'plan');
  for (const [button, selected] of [[tabWriteEl, tab === 'write'], [tabPlanEl, tab === 'plan']]) {
    if (button) { button.setAttribute('aria-selected', String(selected)); button.tabIndex = selected ? 0 : -1; }
  }
}



function countSentences(t){
  const trimmed = (t || '').trim();
  if(!trimmed) return 0;
  const matches = trimmed.match(/[.!?]+(?=\s|$)/g);
  return matches ? matches.length : 1;
}

const CONNECTORS = ['however','moreover','therefore','consequently','furthermore','whereas','thus'];

function detectConnectors(t){
  const lower = (t || '').toLowerCase();
  return CONNECTORS.filter(c => new RegExp('\\b' + c + '\\b').test(lower));
}

function onSummaryInput(){
  const summaryInputEl = document.getElementById('summaryInput');
  if (!summaryInputEl) return;
  const text = summaryInputEl.value;
  const words = countWords(text);

  const wordCountEl = document.getElementById('wordCount');
  if (wordCountEl) wordCountEl.textContent = words;
  const fill = document.getElementById('wordMeterFill');
  if (fill) {
    const pct = Math.min(100, (words / 75) * 100);
    fill.style.width = pct + '%';
    fill.classList.toggle('over', words > 75);
  }

  setHealthRow('hrWordBand', words >= 5 && words <= 75, words, (words >= 5 && words <= 75) ? 'ok' : 'warn');
  const status = document.getElementById('swtWordStatus');
  if (status) {
    const message = words > 75 ? ''
      : words >= 5 ? 'Within the word limit. Check that this is one complete sentence.'
      : words ? 'Add at least ' + (5 - words) + ' more words.' : 'Write 5–75 words.';
    if (status.textContent !== message) status.textContent = message;
    status.className = !message ? '' : words >= 5 ? 'is-ready' : words ? 'is-warning' : '';
  }
  summaryInputEl.setAttribute('aria-invalid', String(words > 75));
  const undo = document.getElementById('swtUndoClear');
  if (undo) undo.hidden = true;

  const summaries = LocalStore.get(getPteStorageKey('summaries')) || {};
  const storageId = swtPassageStorageId();
  if (storageId != null && String(summaries[storageId]?.text || '') !== text) {
    summaries[storageId] = { text, timestamp: new Date().toISOString(), score: summaries[storageId]?.score || 0 };
    const saved = LocalStore.set(getPteStorageKey('summaries'), summaries);
    queueSync({ localSaved: saved });
  }
}

function setHealthRow(rowId, ok, value, cls){
  const row = document.getElementById(rowId);
  if(!row) return;
  row.classList.remove('ok','warn');
  row.classList.add(cls);
  const icon = row.querySelector('.h-icon');
  if (icon) icon.textContent = ok ? '✓' : '!';
  const valSpan = document.getElementById(rowId + 'Val');
  if (valSpan) valSpan.textContent = value;
}

let swtClearedDraft = null;
function resetSummary(){
  const input = document.getElementById('summaryInput');
  if (!input || !input.value) return;
  swtClearedDraft = { text: input.value, passageId: swtPassageStorageId(), storageKey: getPteStorageKey('summaries') };
  input.value = '';
  onSummaryInput();
  const undo = document.getElementById('swtUndoClear');
  if (undo) undo.hidden = false;
  input.focus();
}
function undoSwtClear(){
  const draft = swtClearedDraft;
  if (!draft || draft.passageId !== swtPassageStorageId() || draft.storageKey !== getPteStorageKey('summaries')) return;
  const input = document.getElementById('summaryInput');
  if (!input || input.value) return;
  input.value = draft.text;
  swtClearedDraft = null;
  onSummaryInput();
  input.focus();
}

// Scratch Pad events
document.addEventListener('input', function(e){
  if(e.target && e.target.id === 'scratchInput'){
    const scratch = LocalStore.get(getPteStorageKey('scratch')) || {};
    scratch[swtPassageStorageId()] = e.target.value;
    const saved = LocalStore.set(getPteStorageKey('scratch'), scratch);
    const updated = LocalStore.get(getPteStorageKey('scratchUpdatedAt')) || {};
    updated[swtPassageStorageId()] = Date.now();
    const clockSaved = LocalStore.set(getPteStorageKey('scratchUpdatedAt'), updated);
    queueSync({ localSaved: saved && clockSaved });
  }
});

const TIMER_START_SECONDS = 10 * 60;
function toggleTimer(){
  timerOn = !timerOn;
  const timerStateEl = document.getElementById('timerState');
  if (timerStateEl) timerStateEl.textContent = timerOn ? 'Timer on' : 'Timer off';
  const toggle = document.getElementById('timerToggle');
  if (toggle) {
    toggle.setAttribute('aria-pressed', String(timerOn));
    toggle.setAttribute('aria-label', timerOn ? 'Turn off the timer' : 'Turn on the 10-minute timer');
  }
  if(timerOn){
    timerSeconds = TIMER_START_SECONDS;
    startTimer();
  } else {
    stopTimer();
    const disp = document.getElementById('timerDisplay');
    if (disp) {
      disp.textContent = '—';
      disp.classList.remove('expired');
    }
  }
}
function startTimer(){
  stopTimer();
  renderTimer();
  timerInterval = setInterval(() => {
    timerSeconds=window.PracticeWritingWorkspace?.swtRemainingSeconds?.()??timerSeconds-1;
    if(timerSeconds <= 0){
      timerSeconds = 0;
      renderTimer();
      stopTimer();
      const disp = document.getElementById('timerDisplay');
      if (disp) disp.classList.add('expired');
      if(window.PracticeWritingWorkspace?.swtDeadlineReached()){window.PracticeWritingWorkspace.settleSwtDeadline();scoreSummary();}
      else toast('Time up — submit when you\'re ready.');
      return;
    }
    renderTimer();
  }, 1000);
}
function renderTimer(){
  const m = String(Math.floor(timerSeconds/60)).padStart(2,'0');
  const s = String(timerSeconds%60).padStart(2,'0');
  const disp = document.getElementById('timerDisplay');
  if (disp) {
    disp.textContent = m + ':' + s;
    disp.classList.toggle('warning', timerSeconds > 0 && timerSeconds <= 60);
  }
}
function stopTimer(){ if(timerInterval){ clearInterval(timerInterval); timerInterval = null; } }
function resetTimer(){
  if(timerOn){
    timerSeconds = TIMER_START_SECONDS;
    const disp = document.getElementById('timerDisplay');
    if (disp) disp.classList.remove('expired');
    startTimer();
  }
}

async function requestSwtGrade(payload, timeoutMs = 0, canRetry = () => true, retrySaved = false, followId = null) {
  const token = sessionToken;
  const controller = new AbortController();
  const standalone = !!(payload.userId && payload.passageId && payload.type==='swt');
  if (standalone) payload = {...payload,swtRecovery:true,requestId:globalThis.crypto?.randomUUID?.()};
  let timer, assessmentId = followId, expire;
  async function send(url, options) {
    for (;;) {
      if (!canRetry() || controller.signal.aborted) throw new Error('Assessment interrupted.');
      const response = assessmentId
        ? await fetch(API_URL+'/api/swt-assessments/'+assessmentId, {
            headers:{'x-session-token':token},signal:controller.signal,cache:'no-store'})
        : await fetch(url,options);
      if (response.status!==202 && response.status!==422) return response;
      const pending = await response.json();
      if (!canRetry() || controller.signal.aborted) throw new Error('Assessment interrupted.');
      if (!/^[a-f0-9-]{36}$/i.test(pending.assessmentId)) {
        throw new Error(response.status===422 ? 'The assessment could not finish. Please try again.' : 'Invalid assessment receipt.');
      }
      // The results page may predate the owner-bound receipt. A POST can
      // return the old hold immediately. Re-arm that exact receipt once only
      // on an explicit retry. A newly failed poll must never start a new job.
      if (standalone && retrySaved && !assessmentId && !payload.retryId &&
          response.status===422 && pending.status==='held' && pending.retryable===true) {
        payload={...payload,retryId:pending.assessmentId};
        options.body=JSON.stringify(payload);
        continue;
      }
      if (assessmentId && assessmentId!==pending.assessmentId) throw new Error('Assessment receipt changed.');
      if (!assessmentId) globalThis.PracticeWritingWorkspace?.swtAccepted?.(payload.passageId,payload.text);
      if (!assessmentId && standalone && response.status===202 && expire) {
        clearTimeout(timer);
        timer = setTimeout(expire, 130000);
      }
      assessmentId = pending.assessmentId;
      globalThis.SwtRecovery?.note(payload,pending);
      if (response.status===422) throw new Error(pending.retryable
        ? 'Scoring stopped before a score was confirmed. Your answer is saved. Tap Submit to retry it.'
        : 'Your response is saved and needs review. See Saved responses.');
      await new Promise(resolve=>setTimeout(resolve,followId ? 4000 : 1000));
    }
  }
  try {
    return await Promise.race([
      GradingRequest.request(API_URL + '/api/grade', { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-session-token': token }, body: JSON.stringify(payload), signal: controller.signal }, {
        canRetry, fetch:send,
        validate: data => (!followId || (data?.assessmentId===followId && data.saved===true)) && !data?.score_provisional && !data?.ai_feedback_degraded && !!data?.trait_scores && ['content', 'form', 'grammar', 'vocabulary'].every(key => Number.isFinite(data.trait_scores[key])),
        onRecover: () => { if (!followId) showLoading(true, 'scoring'); }
      }),
      new Promise((_, reject) => { if (timeoutMs > 0) timer = setTimeout(expire = () => {
        reject(new Error(assessmentId
          ? 'Your response is saved. Check Saved responses for the latest status.'
          : standalone ? 'The assessment took too long. Keep your summary and check Saved responses before trying again.'
          : 'The assessment took too long. Your summary is safe; please try again.'));
        controller.abort();
      }, timeoutMs); })
    ]);
  } catch (error) {
    if (standalone && assessmentId && !followId &&
        (controller.signal.aborted || error.name==='TypeError' || error.retryable===true)) {
      error.followId = assessmentId;
    }
    throw error;
  } finally { clearTimeout(timer); }
}

async function scoreSummary(submission = null){
  if (swtGradingPending) return;
  const summaryInputEl = document.getElementById('summaryInput');
  if (!summaryInputEl && !submission) return;
  const text = (submission ? submission.text : summaryInputEl.value).trim();
  const p = submission ? passages.find(x => x.id === submission.passageId) : swtPassageAt(currentPassageId);
  if (submission && (!p || (submission.passageText !== undefined && submission.passageText !== p.text)
    || (submission.passageHash && submission.passageHash !== p.passageHash))) {
    submission.retryAllowed = false;
    showSwtRetryStatus(false, 'This passage has changed or is unavailable. Your saved summary is still here. Reopen the passage to start a new attempt.');
    return;
  }
  const passageId = p?.id;
  const deadlineReached=globalThis.PracticeWritingWorkspace?.swtDeadlineReached();
  if(!text){ toast(deadlineReached?'Time is up. No summary was entered.':'Write a summary first.'); return; }
  const words = countWords(text);
  if(words < 5&&!deadlineReached){ toast('Too short — minimum 5 words.'); return; }
  if(!p){ toast('Passage not loaded.'); return; }

  const owner = { uid: canonicalClientUserId(currentUserId), token: sessionToken };
  const sameOwner = () => owner.uid === canonicalClientUserId(currentUserId) && owner.token === sessionToken;
  const attempt = scoreSummary.active = {};
  const originalDraft = summaryInputEl?.value;
  swtGradingPending = true;
  const viewGeneration=globalThis.PracticeWritingWorkspace?.swtViewGeneration();
  showLoading(true, 'scoring');
  const scoreBtn = document.getElementById('scoreBtn');
  if (scoreBtn) { scoreBtn.disabled = true; scoreBtn.textContent = 'Checking…'; }
  const workspace = document.getElementById('writeTabPane');
  if (workspace) workspace.setAttribute('aria-busy', 'true');

  try {
    const payload = { type: 'swt', passageId, prompt: p.text, keyPoints: p.keyElements, text };
    if (owner.uid) payload.userId = owner.uid;
    if (submission?.retryId) payload.retryId=submission.retryId;
    // This bounds a stalled fetch or response body as well as a slow server.
    // Timing out the browser never cancels an accepted server job.
    // Allow the queued worker's final retry to finish. Keep the original
    // timeout for synchronous grading and requests without a receipt.
    // Manual Submit can reopen the same held answer, just like Results Retry.
    // A timer firing must never restart an exhausted assessment.
    const data = await requestSwtGrade(payload, 130000, sameOwner, !!submission || !deadlineReached);
    if (!sameOwner()) return;
    globalThis.PracticeWritingWorkspace?.swtAccepted?.(passageId,text);
    // The grade already includes spelling feedback. A separate dictionary
    // request must not delay the student's completed assessment.
    const spellData = data.spelling_details || null;
    let saved = true;
    if (data.assessmentId && data.saved) {
      // The worker already committed the history. Don't replay it over a newer draft.
      void refreshPracticeHistory({force:true}).catch(()=>{}).finally(()=>{
        if(sameOwner()) void globalThis.SwtRecovery?.refresh();
      });
    } else {
      try { await saveAttempt(passageId, text, data, spellData); }
      catch { saved = false; }
      if (!sameOwner()) return;
      try{if(saved) void flushSync().catch(()=>{}); else saved=(await flushSync())===true;}catch(_){}
    }
    if(!sameOwner())return;
    if(saved){
      if(typeof window!=='undefined'&&typeof window.CustomEvent==='function')window.dispatchEvent(new window.CustomEvent('pte:attempt-completed',{detail:{engine:'swt',passageId}}));
    }
    attempted.add(passageId);
    populatePassageDropdowns();
    if (swtPassageStorageId() !== passageId || viewGeneration!==globalThis.PracticeWritingWorkspace?.swtViewGeneration()) {
      toast(saved ? 'Feedback saved for ' + (p.title || 'your summary') + '.' : 'Feedback could not be saved. Please retry this summary.');
      return;
    }
    lastSpellData = spellData;
    stopTimer();
    
    let resultPassage = p;
    if(data.passage_current){
      resultPassage = Object.assign({}, p, data.passage_current);
      const idx = passages.findIndex(x => x.id === passageId);
      if(idx >= 0) passages[idx] = Object.assign({}, passages[idx], data.passage_current);
    }
    showResults(data, resultPassage, spellData, text);
    showSwtScreen('swtResultsScreen');
    globalThis.PracticeWritingWorkspace?.showLatestSwtFeedback(resultPassage,text,saved,data.saved_at);
    if (!saved) toast('Your score is ready, but this device could not save it. Keep this result open.', true);
  } catch(e){
    if (sameOwner()) {
      void globalThis.SwtRecovery?.refresh();
      if (e.followId) {
        // Release the editor, then read only the original receipt. Never resubmit.
        const current = () => sameOwner() && attempt === scoreSummary.active &&
          swtPassageStorageId() === passageId && summaryInputEl?.value === originalDraft &&
          viewGeneration === globalThis.PracticeWritingWorkspace?.swtViewGeneration();
        if (!current()) return;
        toast('Your response is saved. Still checking Saved responses for your score.');
        void requestSwtGrade({type:'swt',passageId,text,userId:owner.uid},240000,current,false,e.followId)
          .then(data => {
            if (!current()) return;
            void refreshPracticeHistory({force:true}).catch(()=>{});
            attempted.add(passageId);
            populatePassageDropdowns();
            lastSpellData = data.spelling_details || null;
            stopTimer();
            showResults(data,p,lastSpellData,text);
            showSwtScreen('swtResultsScreen');
            globalThis.PracticeWritingWorkspace?.showLatestSwtFeedback(p,text,true,data.saved_at);
          }).catch(error => {
            if (current()) toast(error.message || 'Check Saved responses for your score.',true);
          });
      } else toast(e.message || 'Scoring could not be completed. Your summary is still here.', true);
    }
  } finally {
    swtGradingPending = false;
    showLoading(false);
    if (scoreBtn) { scoreBtn.disabled = false; scoreBtn.textContent = 'Submit →'; }
    if (workspace) workspace.removeAttribute('aria-busy');
  }
}

function retrySwtAssessment(){
  const submission = swtResultSubmission;
  if (!submission || submission.retryAllowed === false || submission.ownerId !== canonicalClientUserId(currentUserId)
    || submission.token !== sessionToken || swtPassageStorageId() !== submission.passageId) return;
  if (document.getElementById('swtPane')?.classList.contains('active') === false
    || document.getElementById('swtResultsScreen')?.classList.contains('active') === false) return;
  return scoreSummary(submission);
}

async function saveAttempt(pid, text, data, spellData){
  // Account sync identifies a submission by timestamp and response text.
  const ts = data.saved && typeof data.saved_at === 'string' && Number.isFinite(Date.parse(data.saved_at))
    ? data.saved_at : new Date().toISOString();
  let durable=true;
  const set=(suffix,value)=>{if(LocalStore.set(getPteStorageKey(suffix),value)===false)durable=false;};
  
  attempted.add(pid);
  set('attempted', Array.from(attempted));

  const summaries = LocalStore.get(getPteStorageKey('summaries')) || {};
  const scores = LocalStore.get(getPteStorageKey('scores')) || {};
  const h = LocalStore.get(getPteStorageKey('history')) || {};
  const saved = AccountProgress.mergeSwtAttempt({
    summary:summaries[pid], score:scores[pid], history:h[pid]
  },{
    ...data, text, timestamp:ts, spellData:spellData || null,
    overall_score:data.overall_score ?? null, band:data.band ?? null,
    trait_scores:data.trait_scores || {}, word_count:data.word_count || 0,
    content_details:data.content_details || {}, scoring_version:data.scoring_version || 'unknown'
  });
  summaries[pid]=saved.summary;
  scores[pid]=saved.score;
  h[pid]=saved.history;
  set('summaries', summaries);
  set('scores', scores);
  set('history', h);

  queueSync();
  if(!durable){
    const saved=typeof practiceStorage!=='undefined'&&await practiceStorage.flush(['attempted','summaries','scores','history'].map(getPteStorageKey));
    if(!saved)throw Error('Practice backup could not be confirmed.');
  }
}

function loadPreviousAnswer(){
  const scores = LocalStore.get(getPteStorageKey('scores')) || {};
  const stored = scores[swtPassageStorageId()];
  if(!stored){ toast('No previous answer for this passage.'); return; }
  const p = swtPassageAt(currentPassageId);
  if(!p){ return; }
  globalThis.PracticeWritingWorkspace?.suspendSwtClock();
  showResults(stored, p, stored.__spellData || null, stored.__text || '');
  showSwtScreen('swtResultsScreen');
}

function showResults(data, passage, spellData, submittedText){
  const savedHash = data.source_identity?.passage_sha256;
  const sourceUnavailable = !!(savedHash && savedHash !== passage.passageHash);
  if (sourceUnavailable) {
    passage = { id:passage.id, title:passage.title, text:'', sampleVersionMismatch:true };
  }
  data = SwtStudentFeedback.savedPracticeView(data,passage.passageHash,submittedText);
  const assessmentIncomplete = data.ai_feedback_degraded || data.score_provisional;
  const review = data.practiceStandard?.status === 'review';
  const item = data.item_score_90 ?? (data.practiceStandard?.status === 'ready' ? data.practiceStandard.display : null);
  const verified = !assessmentIncomplete && !review && Number.isInteger(item) && item>=1 && item<=90;
  const retryAllowed = !verified && !sourceUnavailable && !!submittedText?.trim() && !!passage.text;
  swtResultPassage = passage;
  swtResultSubmission = { passageId: passage.id, text: submittedText || '',
    passageText: passage.text, passageHash: savedHash || passage.passageHash, retryAllowed,
    ownerId: canonicalClientUserId(currentUserId), token: sessionToken };
  const display = SwtStudentFeedback.presentation(data);
  const traits = data.trait_scores || {};
  const rawMax = display.max;
  const rawScore = display.score;

  const breadcrumbEl = document.getElementById('resultsBreadcrumb');
  if (breadcrumbEl) breadcrumbEl.textContent = passage.title || 'Passage ' + currentPassageId;

  const ringCirc = 339.29;
  const heroRing = document.getElementById('heroRing');
  if (heroRing) {
    heroRing.style.strokeDasharray = ringCirc;
    heroRing.style.strokeDashoffset = ringCirc * (1 - Math.max(0, Math.min(1, rawScore/rawMax)));
  }
  const heroScoreEl = document.getElementById('heroScore');
  if (heroScoreEl) heroScoreEl.textContent = rawScore == null ? '—' : fmtNum(rawScore);
  const maxEl = document.getElementById('swtRawMax');
  if (maxEl) maxEl.textContent = '/ ' + rawMax;
  const estimateEl = document.getElementById('swtEstimate');
  if (estimateEl) {
    estimateEl.textContent = display.secondary;
    const body = document.querySelector?.('#swtResultsScreen .results-hero-body');
    if (body) {
      body.querySelector('.ipt-writing-goals')?.remove();
      const confirmed = rawMax===9 && !data.score_provisional && !data.ai_feedback_degraded;
      body.insertAdjacentHTML('beforeend', window.PracticeStudio?.writingTargets?.('swt',confirmed ? rawScore : null) || '');
    }
  }
  const scoreLabel = document.getElementById('swtScoreLabel');
  if (scoreLabel) scoreLabel.textContent = display.label;

  const overLimitZero = !assessmentIncomplete && !review && data.form_gate_triggered === true &&
    data.raw_score === 0 && data.max_raw_score === 9 && traits.form === 0 &&
    Number.isInteger(data.word_count) && data.word_count > 75;
  const heroVerdictEl = document.getElementById('heroVerdict');
  if (heroVerdictEl) {
    heroVerdictEl.textContent = overLimitZero ? '0/9 — word limit exceeded' : display.headline;
  }
  const heroSummaryEl = document.getElementById('heroSummary');
  if (heroSummaryEl) heroSummaryEl.textContent = overLimitZero
    ? 'You submitted '+data.word_count+' words. The maximum is 75. This response earned zero raw marks.'
    : buildResultSummary(data, traits);

  const rubricNotice = document.getElementById('swtRubricNotice');
  if (rubricNotice) {
    rubricNotice.hidden = !sourceUnavailable;
    rubricNotice.textContent = sourceUnavailable ? 'The passage used for this result is unavailable. Your saved summary and feedback are still here.' : '';
  }
  document.querySelectorAll('#swtResultsScreen details').forEach(detail => { detail.open = false; });
  const retryMessage = review && !assessmentIncomplete
    ? 'This assessment needs review. Your raw marks are saved.'
    : 'The assessment could not be completed. Your summary is still available. Please try again.';
  showSwtRetryStatus(retryAllowed, retryAllowed || (review && !sourceUnavailable) ? retryMessage : '');

  const heroTraitChipsEl = document.getElementById('heroTraitChips');
  if (heroTraitChipsEl) {
    heroTraitChipsEl.innerHTML = [
      `${data.word_count || countWords(submittedText)} words`,
      overLimitZero ? 'Over the 75-word limit' : Number(traits.form) >= 1 ? 'One sentence · within word limit' : 'Check sentence and word limits'
    ].map(t => `<span class="trait-chip">${t}</span>`).join('');
  }

  let readingEstimateEl = document.getElementById('swtReadingEstimate');
  if (!readingEstimateEl && heroTraitChipsEl) {
    readingEstimateEl = document.createElement('div');
    readingEstimateEl.id = 'swtReadingEstimate';
    heroTraitChipsEl.after(readingEstimateEl);
  }
  if (readingEstimateEl) {
    // History may retain the awarded traits without the raw total.
    const complete = Object.entries({content:4, form:1, grammar:2, vocabulary:2}).every(([key,max]) =>
      Number.isFinite(traits[key]) && traits[key]>=0 && traits[key]<=max &&
      (traits[key+'_max']==null || traits[key+'_max']===max));
    const total = data.raw_score ?? (complete ? display.raw : null);
    const hasMarks = Number.isFinite(total) && total>=0 && total<=9 &&
      (data.max_raw_score==null || data.max_raw_score===9);
    const caption = 'Your raw score';
    readingEstimateEl.innerHTML = '<span>Writing performance</span>' + (verified
      ? '<div class="swt-writing-value"><strong>'+item+'</strong><span>/90</span></div>'
        + (hasMarks ? '<small><strong>'+caption+' '+fmtNum(total)+'/9</strong></small>' : '<small>For this summary</small>')
      : hasMarks && !assessmentIncomplete
        ? '<div class="swt-writing-value"><strong>'+fmtNum(total)+'</strong><span>/9</span></div><small>'+caption+' · /90 score under review</small>'
        : '<p>Assessment incomplete</p>');
  }

  renderSwtSourceEvidence(data, passage, submittedText);
  renderAnnotatedSubmission(data, passage, spellData, submittedText);
  renderTraitBreakdown(data, traits);
  renderSwtFeedbackReview(data, passage, submittedText);
  const coachHost = document.getElementById('swtResultsScreen')?.querySelector?.('.results-hero');
  if (coachHost) {
    coachHost.querySelector('[data-practice-coach]')?.remove();
    if (!assessmentIncomplete && !sourceUnavailable && typeof mountSwtCoach==='function') {
      void mountSwtCoach(coachHost,swtResultSubmission,data,passage,submittedText);
    }
  }

  const sampleEl = document.getElementById('sampleAnswerText');
  const sampleNotes = document.getElementById('sampleAnswerNotes');
  if(sampleEl){
    const sample = passage.teachingSample || passage.sampleResponse || '';
    sampleEl.textContent = sample || '(No sample answer authored for this passage yet.)';
  }
  if(sampleNotes){
    sampleNotes.textContent = 'Simple words work when the main ideas connect clearly.';
    sampleNotes.dataset.status = 'unchecked';
    sampleNotes.style.display = '';
  }
  switchSbsView('summary');

  updateResultsNav();
  globalThis.PracticeWritingWorkspace?.arrangeSwtFeedbackSections(data,passage);
}

function showSwtRetryStatus(available, message){
  const notice = document.getElementById('aiDegradedNotice');
  if (notice) {
    notice.style.display = message ? 'block' : 'none';
    notice.textContent = message;
  }
  const button = document.getElementById('swtRetryAssessmentBtn');
  if (button) {
    button.hidden = !available;
    button.style.display = available ? 'inline-flex' : 'none';
  }
}

function renderSwtSourceEvidence(data, passage, submittedText){
  const unavailable = passage.sampleVersionMismatch === true;
  const source = document.getElementById('annotatedPassage');
  const phrases = document.getElementById('swtKeyPhrases');
  const overlap = document.getElementById('originalityChecks');
  const about = document.getElementById('aboutPassageCard');
  const comparison = document.getElementById('swtComparison');
  const guide = comparison?.querySelector('.swt-help');
  for (const element of [source?.closest('.sbs-col'), phrases?.closest('details'), overlap?.closest('details'),
    about, document.getElementById('sbsTabSample'), document.querySelector('#swtResultsScreen button[onclick="compareSwtSample()"]')]) {
    if (element) element.hidden = unavailable;
  }
  if (guide) guide.hidden = unavailable;
  if (unavailable) {
    if (source) source.textContent = '';
    if (phrases) phrases.replaceChildren();
    if (overlap) overlap.replaceChildren();
    return;
  }
  renderAnnotatedPassage(passage);
  const planHost = document.getElementById('swtReadingPlan');
  if (planHost) planHost.innerHTML = window.SwtMockFeedback?.planSlot?.(passage.text) || '';
  renderSwtKeyPhrases(passage);
  renderOriginality(data, passage, submittedText);
  renderAboutPassage(passage);
}

function fmtNum(n){
  if(n == null) return '0';
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function verdictLine(pte, band){
  let word;
  if(pte >= 86) word = 'Excellent';
  else if(pte >= 79) word = 'Strong attempt';
  else if(pte >= 65) word = 'Solid attempt';
  else if(pte >= 50) word = 'Developing';
  else word = 'Needs work';
  return escapeHtml(word) + ' — <em>' + escapeHtml(band) + '</em>';
}

function buildResultSummary(data, traits){
  return SwtStudentFeedback.build(data).summary;
}
function renderSwtGuidance(data){
  const target = document.getElementById('swtGuidanceBody');
  if (!target) return;
  const feedback = SwtStudentFeedback.build(data);
  target.innerHTML = '<ul class="swt-guidance-list">' + feedback.priorities.map(item =>
    '<li><h3>' + escapeHtml(item.title) + '</h3><p>' + escapeHtml(item.detail) + '</p>' +
    (item.repair ? '<p class="swt-repair"><strong>Try:</strong> ' + escapeHtml(item.repair) + '</p>' : '') + '</li>'
  ).join('') + '</ul>' + (feedback.optional.length
    ? '<details class="swt-refinements"><summary>Optional refinements (' + feedback.optional.length + ')</summary><ul>' +
      feedback.optional.map(item => '<li><span>“' + escapeHtml(item.phrase) + '” → “' + escapeHtml(item.fix) + '”</span>' +
      (item.reason ? '<p>' + escapeHtml(item.reason) + '</p>' : '') + '</li>').join('') + '</ul></details>' : '');
}
function renderSwtFeedbackReview(data, passage, submittedText){
  const target = document.getElementById('swtGuidanceBody');
  if (!target) return;
  const submission = swtResultSubmission;
  const isCurrent = () => swtResultSubmission === submission && submission
    && submission.ownerId === canonicalClientUserId(currentUserId) && submission.token === sessionToken
    && swtPassageStorageId() === passage.id
    && document.getElementById('swtPane')?.classList.contains('active')
    && document.getElementById('swtResultsScreen')?.classList.contains('active');
  const review = SwtFeedbackReview.mount(target, data, passage, submittedText, { isCurrent, deductionsOnly: true,
    saveDraft(text){
      if (!isCurrent() || passage.sampleVersionMismatch) return false;
      const summaries = LocalStore.get(getPteStorageKey('summaries')) || {};
      summaries[passage.id] = { text, timestamp: new Date().toISOString(), score: summaries[passage.id]?.score || 0 };
      const saved = LocalStore.set(getPteStorageKey('summaries'), summaries);
      queueSync({ localSaved: saved });
      return saved;
    },
    continueWriting(){ if (isCurrent()) backToPractice(); }
  });
  if (passage.sampleVersionMismatch) {
    target.querySelectorAll('[data-review-source], [data-review-use], #swtReviewRevision').forEach(element => element.remove());
  }
  const correction = document.getElementById('swtResponseExamples');
  if (correction) {
    const revision = !passage.sampleVersionMismatch && review.repair ? review.repair : review.languageDraft;
    correction.hidden = !revision;
    correction.innerHTML = revision ? '<h3>Corrected response</h3><p class="swt-help">'
      + (revision === review.repair ? 'This version addresses the Content feedback. See individual language corrections below.' : 'This version applies the unambiguous language corrections.')
      + '</p><p class="annotated-text">' + escapeHtml(revision) + '</p>' : '';
  }
}
async function requestSwtResponseCorrection(submission){
  const response = await fetch(API_URL + '/api/swt/response-examples/' + encodeURIComponent(submission.passageId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-session-token': submission.token },
    body: JSON.stringify({ text: submission.text, passage: submission.passageText }),
    signal: AbortSignal.timeout(70000)
  });
  if (!response.ok) throw Object.assign(new Error('Response correction unavailable'), { status: response.status });
  return response.json();
}
function compareSwtSample(){
  if (swtResultPassage?.sampleVersionMismatch) return;
  switchSbsView('sample');
  const tab = document.getElementById('sbsTabSample');
  if (tab) { tab.scrollIntoView({ block: 'center' }); tab.focus({ preventScroll: true }); }
}
document.addEventListener('keydown', function(event){
  if (!event.target || !event.target.closest || !event.target.closest('#swtPane [role="tablist"]')) return;
  const list = event.target.closest('[role="tablist"]');
  const tabs = Array.from(list.querySelectorAll('[role="tab"]')).filter(tab => !tab.hidden);
  const index = tabs.indexOf(event.target);
  if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1
    : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next].click();
  tabs[next].focus();
});

function renderOriginality(data, passage, submittedText){
  const el = document.getElementById('originalityChecks');
  if (!el) return;
  const overlap = computeCopyMetrics(submittedText, passage.text || '');
  el.innerHTML = '<div class="orig-cell"><p>Accurate source wording is acceptable when your summary is concise and connected.</p>' +
    '<p class="orig-detail">Longest matching phrase: ' + overlap.longestRun + ' words. ' + overlap.pct +
    '% of your four-word sequences also appear in the passage. This is a wording comparison, not an authorship or plagiarism assessment.</p></div>';
}

function computeCopyMetrics(student, passage){
  function words(s){ return (s||'').toLowerCase().replace(/[^a-z0-9\s]/g,' ').split(/\s+/).filter(Boolean); }
  const sw = words(student), pw = words(passage);
  if(sw.length === 0) return { pct: 0, longestRun: 0 };

  const pGrams = new Set();
  for(let i = 0; i <= pw.length - 4; i++) pGrams.add(pw.slice(i,i+4).join(' '));
  let hits = 0;
  const total = Math.max(1, sw.length - 3);
  for(let i = 0; i <= sw.length - 4; i++){
    if(pGrams.has(sw.slice(i,i+4).join(' '))) hits++;
  }
  const pct = Math.round((hits / total) * 100);

  let longest = 0;
  const pJoined = ' ' + pw.join(' ') + ' ';
  for(let i = 0; i < sw.length; i++){
    for(let len = Math.min(25, sw.length - i); len >= 4; len--){
      if(pJoined.includes(' ' + sw.slice(i,i+len).join(' ') + ' ')){
        if(len > longest) longest = len;
        break;
      }
    }
  }
  return { pct, longestRun: longest };
}

function renderAnnotatedSubmission(data, passage, spellData, submittedText){
  const el = document.getElementById('annotatedSubmission');
  if (!el) return;
  el.textContent = submittedText || '—';
  const cd = data.content_details || {};
  const fb = document.getElementById('annotatedFeedback');
  if (fb) {
    const traits = data.trait_scores || {};
    const assessment = cd.summary_assessment || {};
    const validForm = Number((data.diagnostic_trait_scores || traits).form) >= 1;
    const items = [{ cls: validForm ? 'good' : 'warn', icon: validForm ? '✓' : '!',
      text: validForm ? 'One sentence within 5–75 words.' : 'Check the form: one complete sentence within 5–75 words.' }];
    if (!data.score_provisional && !data.ai_feedback_degraded && validForm) {
      if (assessment.relationships_clear === true && !(assessment.missing_dependencies || []).length) {
        items.push({ cls: 'good', icon: '✓', text: 'The selected ideas connect clearly.' });
      } else if (assessment.relationships_clear === false || (assessment.missing_dependencies || []).length) {
        items.push({ cls: 'warn', icon: '!', text: 'A connection needs attention. See Content & meaning below.' });
      }
    }
    fb.innerHTML = items.map(it => '<div class="ann-fb-item ' + it.cls + '"><span class="fb-icon">' +
      it.icon + '</span><span class="fb-text">' + escapeHtml(it.text) + '</span></div>').join('');
  }
}

function renderAnnotatedPassage(passage){
  const el = document.getElementById('annotatedPassage');
  if (!el) return;
  if (typeof SwtFeedbackReview !== 'undefined' && passage?.text) el.innerHTML = SwtFeedbackReview.highlightedPassage(passage);
  else el.textContent = passage?.text || '—';
}

function renderSwtKeyPhrases(passage){
  const el = document.getElementById('swtKeyPhrases');
  if (!el) return;
  const guide = passage.studyGuide || {};
  const items = Array.isArray(guide.items) && typeof SwtFeedbackReview !== 'undefined'
    ? SwtFeedbackReview.passageIdeas(passage) : Array.isArray(guide.items) ? guide.items : Object.entries(passage.keyElements || {})
    .filter(([, idea]) => typeof idea === 'string' && idea.trim())
    .map(([, idea]) => ({ label: 'Key idea', phrases: [], idea }));
  el.innerHTML = (guide.overview ? '<p class="swt-help">' + escapeHtml(guide.overview) + '</p>' : '') +
    (items.length ? '<ul class="swt-key-grid">' + items.map((item, index) =>
      '<li><h3 class="swt-source-key swt-source-tone-' + (index % 6) + '">' + escapeHtml(item.label || 'Key idea') + '</h3>' +
      '<div class="swt-key-phrases">' + (Array.isArray(item.phrases) ? item.phrases : [])
        .map(phrase => '<q>' + escapeHtml(phrase) + '</q>').join('') + '</div>' +
      '<p>' + escapeHtml(item.idea || '') + '</p></li>').join('') + '</ul>'
      : '<p>Identify what the passage mainly says, then choose one or two supporting ideas that explain it.</p>') +
    (guide.connection ? '<p class="swt-connections"><strong>How the ideas connect:</strong> ' +
      escapeHtml(guide.connection) + '</p>' : '');
}

async function fetchSwtSampleText(passage){
  if (passage.sampleVersionMismatch) return '';
  const local = String(passage.teachingSample || passage.sampleResponse || '').trim();
  if (passage.teachingSample) return local;
  try {
    const response = await fetch(API_URL + '/api/swt/sample/' + encodeURIComponent(passage.id), { cache: 'no-store' });
    const result = await response.json();
    if (response.ok && (!passage.passageHash || passage.passageHash === result.passageHash)
      && String(result.sample || '').trim()) return String(result.sample).trim();
  } catch (error) { /* fall back to the passage copy below */ }
  return local;
}

async function checkSwtSample(passage){
  const key = JSON.stringify([passage.id, passage.text, passage.sampleResponse]);
  const cached = swtSampleChecks.get(key);
  if (cached && cached.expires > Date.now()) return cached.promise;
  const promise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 70000);
    try {
      const response = await fetch(API_URL + '/api/swt/sample/' + encodeURIComponent(passage.id),
        { method: 'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({passage:passage.text}),
          signal: controller.signal });
      const result = await response.json();
      if (!response.ok || !['verified', 'needs_revision'].includes(result.status)) {
        swtSampleChecks.delete(key);
        return { status: 'unavailable', sample: result.sample || passage.sampleResponse || '',
          note: result.note || 'The score check is unavailable. You can still study how the example connects the ideas.' };
      }
      return { ...result, sample: result.sample || passage.sampleResponse || '' };
    } catch (error) {
      swtSampleChecks.delete(key);
      return { status: 'unavailable', sample: passage.sampleResponse || '', note: 'The score check is unavailable. You can still study how the example connects the ideas.' };
    } finally {
      clearTimeout(timer);
    }
  })();
  swtSampleChecks.set(key, { promise, expires: Date.now() + 10 * 60 * 1000 });
  return promise;
}

async function refreshSwtSample(passage){
  const note = document.getElementById('sampleAnswerNotes');
  if (!note) return;
  if (passage.sampleVersionMismatch) {
    note.textContent = 'This result belongs to an earlier version of the passage.';
    note.dataset.status = 'unavailable';
    note.setAttribute('aria-busy', 'false');
    return;
  }
  const submission = swtResultSubmission;
  note.textContent = 'Loading sample…';
  note.dataset.status = 'checking';
  note.setAttribute('aria-busy', 'true');
  const sampleText = await fetchSwtSampleText(passage);
  if (swtResultPassage !== passage || swtResultSubmission !== submission) return;
  const sample = document.getElementById('sampleAnswerText');
  if (sample) sample.textContent = sampleText || '(No sample answer authored for this passage yet.)';
  if (!sampleText) {
    note.textContent = 'No sample answer is authored for this passage yet.';
    note.dataset.status = 'unavailable';
    note.setAttribute('aria-busy', 'false');
    return;
  }
  let result = { sample: sampleText };
  if (sampleText !== submission?.text) {
    note.textContent = 'Checking this sample against the current rubric…';
    result = await checkSwtSample({ ...passage, sampleResponse: sampleText });
  }
  if (swtResultPassage !== passage || swtResultSubmission !== submission) return;
  const displayedSample = result.sample || sampleText;
  const matchesSubmission = displayedSample === submission?.text;
  if (sample) sample.textContent = displayedSample;
  note.textContent = matchesSubmission ? 'This sample matches your submitted summary. See your result below.'
    : result.status === 'verified' ? 'The portal check gave this sample full marks.' : result.note;
  note.dataset.status = matchesSubmission ? 'submitted' : result.status;
  note.setAttribute('aria-busy', 'false');
}

function annotateGrammar(clause, issues){
  if(!issues || issues.length === 0) return escapeHtml(clause);
  const sorted = [...issues].sort((a,b) => (b.phrase||'').length - (a.phrase||'').length);
  let result = escapeHtml(clause);
  const lowerClause = clause.toLowerCase();
  const insertions = [];
  const claimed = new Array(clause.length).fill(false);
  for(const issue of sorted){
    if(!issue.phrase) continue;
    const needle = issue.phrase.toLowerCase();
    let pos = 0;
    while(pos < lowerClause.length){
      const idx = lowerClause.indexOf(needle, pos);
      if(idx < 0) break;
      let conflict = false;
      for(let i = idx; i < idx + needle.length; i++){ if(claimed[i]){ conflict = true; break; } }
      if(!conflict){
        for(let i = idx; i < idx + needle.length; i++) claimed[i] = true;
        const sev = issue.affects_score === false ? 'grammar-minor swt-optional' : (issue.severity === 'major' ? 'grammar-major' : 'grammar-minor');
        const tipParts = [];
        if(issue.fix) tipParts.push('→ ' + issue.fix);
        if(issue.meaning_effect) tipParts.push(issue.meaning_effect);
        if(issue.rationale) tipParts.push(issue.rationale);
        insertions.push({
          start: idx, end: idx + needle.length, sev,
          tip: tipParts.join('  '),
          fix: issue.fix || '',
          rationale: issue.rationale || ''
        });
      }
      pos = idx + needle.length;
    }
  }
  insertions.sort((a,b) => a.start - b.start);
  let out = '';
  let cursor = 0;
  const attrEscape = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;');
  for(const ins of insertions){
    out += escapeHtml(clause.slice(cursor, ins.start));
    out += `<span class="ann-seg ${ins.sev}" title="${attrEscape(ins.tip)}" data-fix="${attrEscape(ins.fix)}" data-rationale="${attrEscape(ins.rationale)}">${escapeHtml(clause.slice(ins.start, ins.end))}</span>`;
    cursor = ins.end;
  }
  out += escapeHtml(clause.slice(cursor));
  return out;
}

(function setupGrammarPopovers(){
  const open = new Set();

  function closePopover(pop){
    if(!pop) return;
    pop.classList.add('gp-closing');
    setTimeout(() => { if(pop.parentNode) pop.parentNode.removeChild(pop); }, 120);
    open.delete(pop);
  }

  function closeAll(){
    [...open].forEach(closePopover);
  }

  function buildPopover(target){
    const fix = target.getAttribute('data-fix') || '';
    const rationale = target.getAttribute('data-rationale') || '';
    if(!fix && !rationale) return null;

    const pop = document.createElement('div');
    pop.className = 'gp-popover';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Grammar feedback');

    const close = document.createElement('button');
    close.className = 'gp-close';
    close.type = 'button';
    close.setAttribute('aria-label', 'Close');
    close.textContent = '×';
    close.addEventListener('click', (e) => { e.stopPropagation(); closePopover(pop); });
    pop.appendChild(close);

    if(fix){
      const fixEl = document.createElement('div');
      fixEl.className = 'gp-fix';
      const arrow = document.createElement('span');
      arrow.className = 'gp-arrow';
      arrow.textContent = '→';
      fixEl.appendChild(arrow);
      fixEl.appendChild(document.createTextNode(' ' + fix));
      pop.appendChild(fixEl);
    }

    if(rationale){
      const ratEl = document.createElement('div');
      ratEl.className = 'gp-rationale';
      ratEl.textContent = rationale;
      pop.appendChild(ratEl);
    }

    return pop;
  }

  function positionPopover(pop, target){
    document.body.appendChild(pop);
    const rect = target.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    const margin = 6;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const scrollY = window.scrollY || window.pageYOffset;
    const scrollX = window.scrollX || window.pageXOffset;

    let top = rect.bottom + scrollY + margin;
    let left = rect.left + scrollX;

    if(rect.bottom + popRect.height + margin > vh){
      top = rect.top + scrollY - popRect.height - margin;
    }
    if(left + popRect.width > scrollX + vw - 12){
      left = scrollX + vw - popRect.width - 12;
    }
    if(left < scrollX + 8) left = scrollX + 8;

    pop.style.top = top + 'px';
    pop.style.left = left + 'px';
  }

  document.addEventListener('click', (e) => {
    const target = e.target.closest('.ann-seg.grammar-major, .ann-seg.grammar-minor');
    if(target){
      e.stopPropagation();
      for(const pop of open){
        if(pop._target === target){ closePopover(pop); return; }
      }
      closeAll();
      const pop = buildPopover(target);
      if(!pop) return;
      pop._target = target;
      positionPopover(pop, target);
      open.add(pop);
      requestAnimationFrame(() => { pop.classList.add('gp-shown'); });
      return;
    }
    if(open.size > 0){
      const inside = e.target.closest('.gp-popover');
      if(!inside) closeAll();
    }
  });

  document.addEventListener('keydown', (e) => {
    if(e.key === 'Escape' && open.size > 0){ closeAll(); }
  });

  window.addEventListener('scroll', () => {
    for(const pop of open){ if(pop._target) positionPopover(pop, pop._target); }
  }, { passive: true });
  window.addEventListener('resize', () => {
    for(const pop of open){ if(pop._target) positionPopover(pop, pop._target); }
  });
})();

function annotateSpelling(clauseOrHtml, spellWords, alreadyHtml){
  if(Object.keys(spellWords).length === 0) return alreadyHtml ? clauseOrHtml : escapeHtml(clauseOrHtml);
  if(!alreadyHtml){
    const parts = clauseOrHtml.split(/(\s+|[.,;:!?"'()])/);
    return parts.map(tok => {
      const stripped = tok.toLowerCase().replace(/[^a-z']/g,'');
      if(stripped && spellWords[stripped] !== undefined){
        const fix = spellWords[stripped];
        return `<span class="ann-seg spell" title="${escapeHtml(fix ? 'Suggested: ' + fix : 'Possible misspelling')}">${escapeHtml(tok)}</span>`;
      }
      return escapeHtml(tok);
    }).join('');
  }
  const parts = clauseOrHtml.split(/(<span[^>]*>[\s\S]*?<\/span>)/);
  return parts.map(p => {
    if(p.startsWith('<span')) return p;
    if(!p) return p;
    const tokParts = p.split(/(\s+|[.,;:!?"'()]|&[a-z]+;)/);
    return tokParts.map(tok => {
      if(tok.startsWith('&') && tok.endsWith(';')) return tok;
      const stripped = tok.toLowerCase().replace(/[^a-z']/g,'');
      if(stripped && spellWords[stripped] !== undefined){
        const fix = spellWords[stripped];
        return `<span class="ann-seg spell" title="${escapeHtml(fix ? 'Suggested: ' + fix : 'Possible misspelling')}">${tok}</span>`;
      }
      return tok;
    }).join('');
  }).join('');
}

function switchSbsView(view){
  const isSample = view === 'sample' && !swtResultPassage?.sampleVersionMismatch;
  const vSum = document.getElementById('sbsViewSummary');
  const vSam = document.getElementById('sbsViewSample');
  const tSum = document.getElementById('sbsTabSummary');
  const tSam = document.getElementById('sbsTabSample');
  if(!vSum || !vSam || !tSum || !tSam) return;
  vSum.hidden = isSample;
  vSam.hidden = !isSample;
  tSum.classList.toggle('active', !isSample);
  tSam.classList.toggle('active', isSample);
  tSum.setAttribute('aria-selected', String(!isSample));
  tSam.setAttribute('aria-selected', String(isSample));
  tSum.tabIndex = isSample ? -1 : 0;
  tSam.tabIndex = isSample ? 0 : -1;
  if (isSample && swtResultPassage) refreshSwtSample(swtResultPassage);
}

function renderTraitBreakdown(data, traits){
  const el = document.getElementById('traitBreakdown');
  if (!el) return;
  const content = data.content_details || {};
  const assessment = content.summary_assessment || {};
  const confirmed = !SwtStudentFeedback.build(data).provisional && !data.ai_feedback_degraded;
  const reasons = (items, fallback) => (Array.isArray(items) ? items : []).filter(item => item?.affects_score === true)
    .map(item => item.meaning_effect || item.rationale).filter(Boolean).join(' ') || fallback;
  el.innerHTML = window.SwtTraitReview.render({
    scores: traits,
    maxima: {content: traits.content_max || 4, form: 1, grammar: 2, vocabulary: 2},
    pending: !confirmed,
    gated: data.form_gate_triggered === true || data.content_gate_triggered === true
      || ['zero_form', 'zero_content'].includes(data.score_gate?.status),
    total: data.raw_score,
    details: {
      content: traits.content < (traits.content_max || 4) ? assessment.relationship_explanation || content.feedback_note || content.notes : '',
      form: traits.form >= 1 ? 'Your answer is one complete sentence within the word limit.' : data.form_details?.reason || data.form_reason,
      grammar: traits.grammar < 2 ? reasons(data.grammar_details?.grammar_annotations, '') : '',
      vocabulary: traits.vocabulary < 2 ? reasons(data.vocabulary_details?.vocabulary_annotations, '') : ''
    }
  });
}

function renderCoverage(data, passage){
  const el = document.getElementById('coverageTable');
  if (!el) return;
  const keyEls = passage.keyElements || {};
  const cd = data.content_details || {};
  const assessment = cd.summary_assessment || {};
  const captured = new Set(cd.key_ideas_present || []);
  const missing = new Set(cd.key_ideas_missing || []);

  const labels = keyEls.topic || keyEls.pivot || keyEls.conclusion
    ? [['topic','Main idea'],['pivot','Support'],['conclusion','Conclusion']]
    : [['what','Main idea'],['why','Reason'],['how','Support'],['result','Result']];
  const semantic = new Set();
  const mainKey = labels.some(([k]) => k === 'what') ? 'what' : 'topic';
  const conclusionKey = labels.some(([k]) => k === 'result') ? 'result' : 'conclusion';
  if (assessment.main_idea_accurate === true && keyEls[mainKey]) semantic.add(mainKey);
  if (['captured', 'clearly_implied', 'not_applicable'].includes(assessment.conclusion_status)
      && keyEls[conclusionKey]) semantic.add(conclusionKey);

  // The semantic judge may describe a support proposition without using the
  // passage's checklist label. Map it to the closest support row for display;
  // this keeps the table consistent with the explanation and avoids showing
  // every row as “Not selected” when the summary clearly contains support.
  const evidence = Array.isArray(assessment.supporting_evidence)
    ? assessment.supporting_evidence.filter(v => typeof v === 'string' && v.trim()) : [];
  const supportKeys = labels.map(([k]) => k)
    .filter(k => ![mainKey, conclusionKey].includes(k) && keyEls[k]);
  const tokens = value => String(value || '').toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  const stop = new Set(['that','this','with','from','into','than','their','they','have','been','will','which','also','more','such','what','where','when']);
  const overlap = (a, b) => {
    const left = new Set(tokens(a).filter(t => !stop.has(t)));
    const right = new Set(tokens(b).filter(t => !stop.has(t)));
    let hits = 0;
    left.forEach(t => { if (right.has(t)) hits += 1; });
    return hits;
  };
  evidence.forEach((item, index) => {
    let best = '', bestHits = 0;
    supportKeys.forEach(k => {
      if (semantic.has(k)) return;
      const hits = overlap(item, keyEls[k]);
      if (hits > bestHits) { best = k; bestHits = hits; }
    });
    if (best && bestHits >= 1) semantic.add(best);
    else if (supportKeys[index] && !semantic.has(supportKeys[index])) semantic.add(supportKeys[index]);
  });

  el.innerHTML = labels.filter(([k]) => keyEls[k]).map(([k, label]) => {
    let status, statusCls;
    if(captured.has(k) || semantic.has(k)){ status = 'Included'; statusCls = 'covered'; }
    else if(missing.has(k)){ status = 'Not selected'; statusCls = 'partial'; }
    else { status = 'Review'; statusCls = 'partial'; }
    const txt = String(keyEls[k] || '').replace(/<[^>]+>/g,'');
    return `
      <div class="coverage-row">
        <div class="cov-key"><span class="cov-dot ${k}"></span>${label.toUpperCase()}</div>
        <div class="cov-text">${escapeHtml(txt)}</div>
        <div class="cov-status ${statusCls}" title="${status === 'Included' ? 'This proposition is represented in the summary.' : status === 'Not selected' ? 'This idea was not identified in the summary.' : 'The assessment did not map this checklist row with certainty.'}">${status}</div>
      </div>`;
  }).join('');
}

function renderAboutPassage(passage){
  const card = document.getElementById('aboutPassageCard');
  const body = document.getElementById('aboutPassageBody');
  if(!card || !body || !passage){ return; }

  const r = passage.keyElementsRationale || {};
  const topic = r.topic || generateTopicFallback(passage);
  const importance = r.importance || generateImportanceFallback(passage);
  const elementsExplained = r.elements || generateElementsFallback(passage);

  const sections = [];
  sections.push(`
    <div class="about-section">
      <div class="about-eyebrow">📖 What this passage is about</div>
      <p>${escapeHtml(topic)}</p>
    </div>`);
  sections.push(`
    <div class="about-section">
      <div class="about-eyebrow">🎯 How the diagnostic ideas support the passage</div>
      <p>${escapeHtml(importance)}</p>
    </div>`);
  if(elementsExplained && Object.keys(elementsExplained).length){
    const order = [['what','What','what'],['why','Why','why'],['how','How','how'],['result','Result','result']];
    sections.push(`
      <div class="about-section">
        <div class="about-eyebrow">🧩 What each diagnostic element represents</div>
        ${order.filter(([k]) => elementsExplained[k]).map(([k,label,cls]) => `
          <p><strong style="display:inline-flex;align-items:center;gap:6px;">
            <span class="e-dot" style="background:var(--${cls});display:inline-block;width:9px;height:9px;border-radius:2px;"></span>${label}:
          </strong> ${escapeHtml(elementsExplained[k])}</p>
        `).join('')}
      </div>`);
  }
  body.innerHTML = sections.join('');
  card.style.display = 'block';
}

function generateTopicFallback(passage){
  const title = passage.title || 'this passage';
  const cat = passage.category ? ' (' + passage.category + ')' : '';
  return `This passage covers ${title}${cat}. It presents a topic, supporting evidence or reasoning, and a result or implication.`;
}
function generateImportanceFallback(passage){
  const keys = passage.keyElements || {};
  const count = ['what','why','how','result'].filter(k => keys[k]).length;
  return `These ${count} diagnostic headlines help identify the passage structure, but a strong summary does not always need to state every one of them.`;
}
function generateElementsFallback(passage){
  const keys = passage.keyElements || {};
  const out = {};
  if(keys.what)   out.what   = 'States the central claim or topic.';
  if(keys.why)    out.why    = 'Supplies the reason or evidence that makes the claim credible.';
  if(keys.how)    out.how    = 'Describes the mechanism or process.';
  if(keys.result) out.result = 'Captures the consequence or implication.';
  return out;
}

async function showSample(){
  const p = swtPassageAt(currentPassageId);
  if(!p){ toast('Passage not loaded.'); return; }
  const passageId = p.id;
  const sampleText = await fetchSwtSampleText(p);
  if (swtPassageStorageId() !== passageId) return;
  if(!sampleText){ toast('No sample available for this passage.'); return; }
  const summaryInputEl = document.getElementById('summaryInput');
  if (summaryInputEl) summaryInputEl.value = sampleText;
  showSwtScreen('swtPracticeScreen');
  switchWriteTab('write');
  onSummaryInput();
  toast('Sample answer loaded.');
}

function backToPractice(){
  loadPassage(currentPassageId);
  showSwtScreen('swtPracticeScreen');
  switchWriteTab('write');
  const summaryInputEl = document.getElementById('summaryInput');
  if (summaryInputEl) summaryInputEl.focus();
}

function navResultsPassage(delta){
  const positions = swtNavigationPositions(activeResFilter), index = positions.indexOf(currentPassageId), target = positions[index + delta];
  if(index < 0 || target == null) return;
  const scores = localAccountProgress().scores || {};
  const p = swtPassageAt(target);
  if(!p) return;
  if(hasSwtFeedback(scores[p.id])){
    currentPassageId = target;
    updateResultsNav();
    showResults(scores[p.id], p, scores[p.id].__spellData || null, scores[p.id].__text || '');
  } else {
    return window.PracticeWritingWorkspace?.openEmptyFeedback('swt',p.id,null);
  }
}

function goToNextPassage(){
  if(window.PracticeWritingWorkspace?.moveSwtFeedback(1))return;
  return navResultsPassage(1);
}

function updateResultsNav(){
  const cur = document.getElementById('resNavCurrent');
  const tot = document.getElementById('resNavTotal');
  const prev = document.getElementById('resNavPrev');
  const next = document.getElementById('resNavNext');
  const nextBtn = document.getElementById('nextPassageBtn');
  if(cur) cur.textContent = String(currentPassageId).padStart(2,'0');
  if(tot) tot.textContent = passages.length;
  const positions=swtNavigationPositions(activeResFilter),index=positions.indexOf(currentPassageId);
  if(prev) prev.toggleAttribute('disabled', index <= 0);
  if(next) next.toggleAttribute('disabled', index < 0 || index >= positions.length - 1);
  if(nextBtn) nextBtn.style.display = (index < 0 || index >= positions.length - 1) ? 'none' : 'inline-flex';
  const select = document.getElementById('resPassageSelect');
  if(select) select.value = currentPassageId;
}

// Keyboard listeners for SWT
document.addEventListener('keydown', function(e){
  if((e.metaKey || e.ctrlKey) && e.key === 'Enter'){
    const swtPane = document.getElementById('swtPane');
    const swtPractice = document.getElementById('swtPracticeScreen');
    if (swtPane && swtPane.classList.contains('active') && swtPractice && swtPractice.classList.contains('active') && writeTab === 'write') {
      e.preventDefault();
      scoreSummary();
    }
  }
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
  const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
  const resultsActive = document.getElementById('swtResultsScreen') && document.getElementById('swtResultsScreen').classList.contains('active');
  if(resultsActive && !typing){
    if(e.key === 'Escape'){ e.preventDefault(); if(!window.PracticeWritingWorkspace?.returnSwtFeedback())backToPractice(); }
    else if(e.key === 'ArrowLeft'){ if(window.PracticeWritingWorkspace?.moveSwtFeedback(-1))e.preventDefault();else if(currentPassageId > 1){ e.preventDefault(); navResultsPassage(-1); } }
    else if(e.key === 'ArrowRight'){ if(window.PracticeWritingWorkspace?.moveSwtFeedback(1))e.preventDefault();else if(currentPassageId < passages.length){ e.preventDefault(); navResultsPassage(1); } }
  }
});

// Vocab extra admin aliases
function adminAddVocabWord() {
  openAddWord();
}
function loadAdminVocab() {
  populateAdminVocabCategorySelect();
  renderAdminVocabList();
}

// SWT Passage Admin CRUD
async function loadAdminPassages() {
  const list = document.getElementById('adminPassageList');
  if (!list) return;
  list.innerHTML = '<div style="text-align:center; color:var(--ink-mute); padding:24px; font-style:italic; font-family:var(--serif);">Loading passages...</div>';
  try {
    const r = await fetch(API_URL + '/api/admin/passages', {
      headers: { 'x-admin-key': adminKey }
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Failed to load');
    renderAdminPassages(d.passages || []);
  } catch (err) {
    list.innerHTML = `<div style="text-align:center; color:red; padding:24px;">Failed to load passages: ${escapeHtml(err.message)}</div>`;
  }
}

function renderAdminPassages(passagesList) {
  const list = document.getElementById('adminPassageList');
  if (!list) return;
  if (!passagesList.length) {
    list.innerHTML = '<div style="text-align:center; color:var(--ink-mute); padding:24px;">No passages in database.</div>';
    return;
  }
  list.innerHTML = passagesList.map(p => `
    <div class="passage-row" style="display:flex; align-items:center; gap:12px; padding:12px; border-bottom:1px solid var(--line);">
      <div class="pid" style="font-weight:700; width:30px;">#${p.id}</div>
      <div class="pinfo" style="flex:1;">
        <div class="ptitle" style="font-weight:600; font-size:14px;">${escapeHtml(p.title || 'Untitled')}</div>
        <div class="pcat" style="font-size:12px; color:var(--ink-soft); margin-top:2px;">${escapeHtml(p.category || 'General')} · ${(p.text || '').split(/\s+/).filter(Boolean).length} words</div>
      </div>
      <div class="pactions" style="display:flex; gap:6px;">
        <button class="tb-text-btn" onclick="adminEditPassage(${p.id})" style="font-size:12px; padding:4px 10px;">Edit</button>
        <button class="tb-text-btn" onclick="adminDeletePassage(${p.id})" style="font-size:12px; padding:4px 10px; color:var(--accent);">Delete</button>
      </div>
    </div>
  `).join('');
}

function adminAddPassage() {
  discardDraft();

  document.getElementById('peId').value = '';
  document.getElementById('peTitle').value = '';
  document.getElementById('peCategory').value = '';
  document.getElementById('peText').value = '';

  document.getElementById('peWhat').value = '';
  document.getElementById('peWhy').value = '';
  document.getElementById('peHow').value = '';
  document.getElementById('peResult').value = '';
  setEditorFramework('wwhr');

  document.getElementById('peRatTopic').value = '';
  document.getElementById('peRatImportance').value = '';

  document.getElementById('peSampleResponse').value = '';
  document.getElementById('peSampleNotes').value = '';

  document.getElementById('passageEditModal').dataset.extractionMeta = '';

  document.getElementById('passageEditTitle').textContent = 'Add New Passage';
  document.getElementById('passageEditModal').classList.add('show');
}

function adminEditPassage(id) {
  const p = passages.find(x => x.id === id);
  if (!p) { toast('Passage not found', true); return; }

  discardDraft();

  document.getElementById('peId').value = p.id;
  document.getElementById('peTitle').value = p.title || '';
  document.getElementById('peCategory').value = p.category || '';
  document.getElementById('peText').value = p.text || '';

  const ke = p.keyElements || {};
  const isTpc = (p.extractionMeta && p.extractionMeta.framework === 'tpc');
  if (isTpc) {
    document.getElementById('peWhat').value   = ke.topic || '';
    document.getElementById('peWhy').value    = ke.pivot || '';
    document.getElementById('peResult').value = ke.conclusion || '';
    document.getElementById('peHow').value    = '';
    setEditorFramework('tpc');
  } else {
    document.getElementById('peWhat').value   = ke.what || '';
    document.getElementById('peWhy').value    = ke.why || '';
    document.getElementById('peHow').value    = ke.how || '';
    document.getElementById('peResult').value = ke.result || '';
    setEditorFramework('wwhr');
  }

  const rat = p.keyElementsRationale || {};
  document.getElementById('peRatTopic').value = rat.topic || '';
  document.getElementById('peRatImportance').value = rat.importance || '';

  document.getElementById('peSampleResponse').value = p.sampleResponse || '';
  document.getElementById('peSampleNotes').value = p.sampleNotes || '';

  document.getElementById('passageEditModal').dataset.extractionMeta =
    JSON.stringify(p.extractionMeta || {});

  document.getElementById('passageEditTitle').textContent = `Edit Passage #${p.id}`;
  document.getElementById('passageEditModal').classList.add('show');
}

function closePassageEdit() {
  document.getElementById('passageEditModal').classList.remove('show');
}

async function savePassageEdit() {
  const id = document.getElementById('peId').value;
  const title = document.getElementById('peTitle').value.trim();
  const category = document.getElementById('peCategory').value.trim();
  const text = document.getElementById('peText').value.trim();

  if (!title || !text) { toast('Title and text are required', true); return; }

  const fw = document.getElementById('passageEditModal').dataset.editorFramework || 'wwhr';
  const ke = {};
  if (fw === 'tpc') {
    ke.topic = document.getElementById('peWhat').value.trim();
    ke.pivot = document.getElementById('peWhy').value.trim();
    ke.conclusion = document.getElementById('peResult').value.trim();
  } else {
    ke.what = document.getElementById('peWhat').value.trim();
    ke.why = document.getElementById('peWhy').value.trim();
    ke.how = document.getElementById('peHow').value.trim();
    ke.result = document.getElementById('peResult').value.trim();
  }

  const pObj = {
    title,
    category,
    text,
    keyElements: ke,
    keyElementsRationale: {
      topic: document.getElementById('peRatTopic').value.trim(),
      importance: document.getElementById('peRatImportance').value.trim()
    },
    sampleResponse: document.getElementById('peSampleResponse').value.trim(),
    sampleNotes: document.getElementById('peSampleNotes').value.trim()
  };

  if (id) pObj.id = Number(id);

  const metaStr = document.getElementById('passageEditModal').dataset.extractionMeta;
  if (metaStr) {
    try { pObj.extractionMeta = JSON.parse(metaStr); } catch(e){}
  } else if (fw) {
    pObj.extractionMeta = { framework: fw };
  }

  try {
    const r = await fetch(API_URL + '/api/admin/passages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify(pObj)
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Save failed');
    toast('Passage saved successfully ✓');
    closePassageEdit();
    await loadPassages();
    await loadAdminPassages();
  } catch (err) {
    toast('Failed to save passage: ' + err.message, true);
  }
}

async function adminDeletePassage(id) {
  if (!await portalConfirm(`Delete passage #${id}? This action cannot be undone.`, { title:'Delete passage', confirmLabel:'Delete passage', destructive:true })) return;
  try {
    const r = await fetch(API_URL + `/api/admin/passages/${id}`, {
      method: 'DELETE',
      headers: { 'x-admin-key': adminKey }
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Delete failed');
    toast('Passage deleted ✓');
    await loadPassages();
    await loadAdminPassages();
  } catch (err) {
    toast('Delete failed: ' + err.message, true);
  }
}

// AI auto-extraction logic
let currentDraft = null;
async function runExtraction() {
  const btn = document.getElementById('extractBtn');
  const draftBox = document.getElementById('extractDraft');
  const text = document.getElementById('peText').value.trim();
  const title = document.getElementById('peTitle').value.trim();

  if (!text || text.length < 40) {
    draftBox.style.display = 'block';
    draftBox.innerHTML = '<div class="draft-low-warn">Add the passage text first (at least 40 characters), then auto-extract.</div>';
    return;
  }

  btn.disabled = true;
  btn.textContent = '✨ Extracting…';
  draftBox.style.display = 'block';
  draftBox.innerHTML = '<div class="draft-reason">OpenAI is reading the passage and drafting key elements…</div>';

  try {
    const r = await fetch(API_URL + '/api/admin/passages/extract', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-key': adminKey
      },
      body: JSON.stringify({ text, title })
    });
    const d = await r.json();
    if (!r.ok || !d.success) {
      draftBox.innerHTML = '<div class="draft-low-warn">Extraction failed: ' +
        escapeHtml(d.error || ('HTTP ' + r.status)) + '</div>';
      return;
    }
    currentDraft = d.draft;
    renderDraft(d.draft);
  } catch (e) {
    draftBox.innerHTML = '<div class="draft-low-warn">Network error: ' + escapeHtml(e.message) + '</div>';
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Auto-extract with AI';
  }
}

function renderDraft(draft) {
  const box = document.getElementById('extractDraft');
  const fw = draft.framework === 'tpc' ? 'Topic / Pivot / Conclusion' : 'What / Why / How / Result';
  const conf = draft.confidence || 'medium';
  const ke = draft.keyElements || {};
  const rat = draft.keyElementsRationale || {};
  const ratEls = rat.elements || {};

  const order = draft.framework === 'tpc'
    ? [['topic','Topic'],['pivot','Pivot'],['conclusion','Conclusion']]
    : [['what','What'],['why','Why'],['how','How'],['result','Result']];

  const warnings = Array.isArray(draft.warnings) ? draft.warnings : [];
  const warnedSlots = {};
  warnings.forEach(w => { warnedSlots[w.element] = w.issue; });

  const elsHtml = order.filter(([k]) => ke[k]).map(([k, label]) => `
    <div class="draft-el${warnedSlots[k] ? ' draft-el-warn' : ''}">
      <span class="del-key">${label}</span>${escapeHtml(ke[k])}
      ${ratEls[k] ? '<span class="del-rationale">↳ ' + escapeHtml(ratEls[k]) + '</span>' : ''}
      ${warnedSlots[k] ? '<span class="del-warn">⚠ ' + escapeHtml(warnedSlots[k]) + '</span>' : ''}
    </div>`).join('');

  const lowWarn = conf === 'low'
    ? '<div class="draft-low-warn">⚠ Low confidence — this passage\'s structure is genuinely ambiguous. Review the key elements carefully before applying.</div>'
    : '';

  const exampleWarn = warnings.length
    ? '<div class="draft-low-warn">⚠ ' + warnings.length + ' key element' +
      (warnings.length > 1 ? 's' : '') + ' may have captured an EXAMPLE rather than the ' +
      'general idea (highlighted below). A key idea should state the principle, not the ' +
      'specific case — edit these before applying so students aren\'t marked wrong for ' +
      'summarising the principle without naming the example.</div>'
    : '';

  box.style.display = 'block';
  box.innerHTML = `
    <div class="extract-draft-head" style="display:flex; align-items:center; gap:8px; margin-bottom:8px;">
      <span class="extract-draft-title" style="font-weight:700;">AI Draft — review before applying</span>
      <span class="draft-badge fw" style="font-size:12px; padding:2px 6px; background:var(--accent-soft); color:var(--accent);">${fw}</span>
      <span class="draft-badge conf-${conf}">${conf} confidence</span>
    </div>
    ${draft.framework_reason ? '<div class="draft-reason">' + escapeHtml(draft.framework_reason) + '</div>' : ''}
    ${lowWarn}
    ${exampleWarn}
    <div class="draft-elements">${elsHtml}</div>
    <div class="draft-actions" style="display:flex; gap:6px; margin-top:8px;">
      <button type="button" class="tb-text-btn dark" onclick="applyDraft()">Apply to fields</button>
      <button type="button" class="tb-text-btn" onclick="discardDraft()">Discard</button>
    </div>`;
}

function applyDraft() {
  if (!currentDraft) return;
  const ke = currentDraft.keyElements || {};
  const rat = currentDraft.keyElementsRationale || {};

  if (currentDraft.framework === 'tpc') {
    document.getElementById('peWhat').value   = ke.topic || '';
    document.getElementById('peWhy').value    = ke.pivot || '';
    document.getElementById('peResult').value = ke.conclusion || '';
    document.getElementById('peHow').value    = '';
    setEditorFramework('tpc');
  } else {
    document.getElementById('peWhat').value   = ke.what || '';
    document.getElementById('peWhy').value    = ke.why || '';
    document.getElementById('peHow').value    = ke.how || '';
    document.getElementById('peResult').value = ke.result || '';
    setEditorFramework('wwhr');
  }

  document.getElementById('peRatTopic').value = rat.topic || '';
  document.getElementById('peRatImportance').value = rat.importance || '';

  document.getElementById('passageEditModal').dataset.extractionMeta =
    JSON.stringify(currentDraft.extractionMeta || {});

  const box = document.getElementById('extractDraft');
  box.style.display = 'none';
}

function discardDraft() {
  currentDraft = null;
  const box = document.getElementById('extractDraft');
  box.style.display = 'none';
  box.innerHTML = '';
}

function setEditorFramework(fw) {
  const labels = fw === 'tpc'
    ? { what: 'Topic — what the passage is about',
        why: 'Pivot — the turn / counterpoint / shift',
        result: 'Conclusion — the resolution / takeaway' }
    : { what: 'What (Primary Subject)',
        why: 'Why (Motivation)',
        how: 'How (Action/Method)',
        result: 'Result (Outcome)' };
        
  ['what','why','how','result'].forEach(k => {
    const lbl = document.getElementById('lbl_' + k);
    if (labels[k]) {
      if (lbl) lbl.textContent = labels[k];
    }
  });
  const howField = document.getElementById('field_how');
  if (howField) howField.style.display = (fw === 'tpc') ? 'none' : '';
  document.getElementById('passageEditModal').dataset.editorFramework = fw;
}

// ============================================================
//  CUSTOM GLASSMORPHISM DASHBOARD & VOCABULARY ENGINE FUNCTIONS
// ============================================================

function localDateStamp(dateInput) {
  const d = new Date(dateInput);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function formatDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function updateDashboardStreak() {
  const activeDates = new Set();
  
  // 1. Collect SWT history dates
  const swtHistory = LocalStore.get(getPteStorageKey('history')) || {};
  Object.keys(swtHistory).forEach(pid => {
    const list = swtHistory[pid];
    if (Array.isArray(list)) {
      list.forEach(att => {
        if (att.timestamp) {
          const stamp = localDateStamp(att.timestamp);
          if (stamp) activeDates.add(stamp);
        }
      });
    }
  });
  
  // 2. Collect Essay history dates
  const essayHistory = getPracticeHistory() || [];
  essayHistory.forEach(h => {
    if (h.date) {
      const stamp = localDateStamp(h.date);
      if (stamp) activeDates.add(stamp);
    }
  });
  
  const sortedDates = Array.from(activeDates).sort();
  
  // 3. Compute current streak
  let currentStreak = 0;
  const todayVal = new Date();
  const todayStr = formatDate(todayVal);
  const hasToday = activeDates.has(todayStr);
  
  let yesterdayVal = new Date();
  yesterdayVal.setDate(yesterdayVal.getDate() - 1);
  const yesterdayStr = formatDate(yesterdayVal);
  const hasYesterday = activeDates.has(yesterdayStr);
  
  if (hasToday || hasYesterday) {
    let curr = hasToday ? todayVal : yesterdayVal;
    while (true) {
      const currStr = formatDate(curr);
      if (activeDates.has(currStr)) {
        currentStreak++;
        curr.setDate(curr.getDate() - 1);
      } else {
        break;
      }
    }
  }
  
  // 4. Compute best streak
  let bestStreak = 0;
  if (sortedDates.length > 0) {
    let tempStreak = 1;
    bestStreak = 1;
    for (let i = 1; i < sortedDates.length; i++) {
      const prevDate = new Date(sortedDates[i - 1] + 'T12:00:00');
      const currDate = new Date(sortedDates[i] + 'T12:00:00');
      const diffTime = Math.abs(currDate - prevDate);
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      if (diffDays === 1) {
        tempStreak++;
      } else if (diffDays > 1) {
        tempStreak = 1;
      }
      if (tempStreak > bestStreak) {
        bestStreak = tempStreak;
      }
    }
  }
  if (currentStreak > bestStreak) {
    bestStreak = currentStreak;
  }
  
  // 5. Update DOM values
  const currEl = document.getElementById('dashStreakCurrent');
  const bestEl = document.getElementById('dashStreakBest');
  if (currEl) currEl.textContent = `${currentStreak} day${currentStreak === 1 ? '' : 's'}`;
  if (bestEl) bestEl.textContent = `${bestStreak} day${bestStreak === 1 ? '' : 's'}`;
  
  // 6. Draw 7-day grid ending with today
  const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const gridContainer = document.getElementById('dashStreakGrid');
  if (gridContainer) {
    let gridHtml = '';
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dStr = formatDate(d);
      const isToday = (i === 0);
      const isActive = activeDates.has(dStr);
      const label = isToday ? 'Today' : dayLabels[d.getDay()];
      
      gridHtml += `
        <div class="streak-day-cell ${isActive ? 'active' : ''} ${isToday ? 'today' : ''}">
          <span class="day-name">${label}</span>
          <div class="day-dot"></div>
        </div>
      `;
    }
    gridContainer.innerHTML = gridHtml;
  }
}

// --- Analytics Chart Toggle & Generator ---
let currentDashboardChartMetric = 'swt';
function setDashboardChartMetric(metric) {
  currentDashboardChartMetric = metric;
  
  const swtBtn = document.getElementById('chartToggleSwt');
  const essayBtn = document.getElementById('chartToggleEssay');
  if (swtBtn) swtBtn.classList.toggle('active', metric === 'swt');
  if (essayBtn) essayBtn.classList.toggle('active', metric === 'essay');
  
  renderDashboardCharts(metric);
}

function renderDashboardCharts(metricType) {
  const svg = document.getElementById('analyticsSvg');
  if (!svg) return;
  
  let points = [];
  const maxScore = (metricType === 'swt') ? 90 : 26;
  
  if (metricType === 'swt') {
    const swtHistory = LocalStore.get(getPteStorageKey('history')) || {};
    const swtAttempts = [];
    Object.keys(swtHistory).forEach(pid => {
      const list = swtHistory[pid];
      if (Array.isArray(list)) {
        list.forEach(att => {
          if (att.timestamp && swtHistoryEstimate(att) !== null) {
            const passage = passages.find(p => String(p.id) === String(pid));
            swtAttempts.push({
              title: passage ? passage.title : `Passage ${pid}`,
              score: att.overall_score,
              date: new Date(att.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
              timestamp: att.timestamp
            });
          }
        });
      }
    });
    swtAttempts.sort((a, b) => a.timestamp - b.timestamp);
    points = swtAttempts.slice(-10);
  } else {
    const essayHistory = getPracticeHistory() || [];
    const essayAttempts = [];
    essayHistory.forEach(h => {
      if (h.date && h.scores && typeof h.scores.total === 'number') {
        essayAttempts.push({
          title: h.questionTitle || 'Practice Essay',
          score: h.scores.total,
          date: new Date(h.date).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
          timestamp: new Date(h.date).getTime()
        });
      }
    });
    essayAttempts.sort((a, b) => a.timestamp - b.timestamp);
    points = essayAttempts.slice(-10);
  }
  
  // Clean dynamic content from previous renderings
  const previousPlotElements = svg.querySelectorAll('.chart-dynamic-el');
  previousPlotElements.forEach(el => el.remove());
  
  // Define coordinate bounds mapping for SVG (responsive layout based on SVG client dimensions)
  const width = svg.clientWidth || 800;
  const height = svg.clientHeight || 240;
  
  const padLeft = 45;
  const padRight = 30;
  const padTop = 25;
  const padBottom = 35;
  
  function getY(val) {
    return padTop + (1 - val / maxScore) * (height - padTop - padBottom);
  }
  
  function getX(idx) {
    if (points.length <= 1) return width / 2;
    const maxSpacing = 100; // max px between points to prevent stretching
    const defaultSpacing = (width - padLeft - padRight) / (points.length - 1);
    const spacing = Math.min(defaultSpacing, maxSpacing);
    return padLeft + idx * spacing;
  }
  
  let gridHtml = '';
  
  // Draw standard horizontal grids
  const gridVals = (metricType === 'swt') ? [0, 30, 60, 90] : [0, 10, 20, 26];
  gridVals.forEach(g => {
    const yVal = getY(g);
    gridHtml += `
      <line class="chart-grid-line chart-dynamic-el" x1="${padLeft}" y1="${yVal}" x2="${width - padRight}" y2="${yVal}"></line>
      <text class="chart-grid-text chart-dynamic-el" x="${padLeft - 25}" y="${yVal + 4}">${g}</text>
    `;
  });
  
  if (points.length === 0) {
    gridHtml += `
      <text class="chart-dynamic-el" x="${width / 2}" y="${height / 2}" text-anchor="middle" fill="var(--ink-mute)" font-weight="600" font-size="13px">
        No scored attempts found. Submit a practice task to compile trend analytics.
      </text>
    `;
    svg.insertAdjacentHTML('beforeend', gridHtml);
    return;
  }
  
  // Construct line and area paths
  const pathCoordinates = points.map((p, idx) => `${getX(idx)},${getY(p.score)}`).join(' ');
  const dLine = points.map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${getX(idx)} ${getY(p.score)}`).join(' ');
  const dArea = `${dLine} L ${getX(points.length - 1)} ${getY(0)} L ${getX(0)} ${getY(0)} Z`;
  
  gridHtml += `
    <path class="chart-path-area chart-dynamic-el" d="${dArea}"></path>
    <path class="chart-path-line chart-dynamic-el" d="${dLine}"></path>
  `;
  
  // Render points and labels
  points.forEach((p, idx) => {
    const cx = getX(idx);
    const cy = getY(p.score);
    const safeTitle = p.title.replace(/'/g, "\\'");
    const safeDate = p.date.replace(/'/g, "\\'");
    
    gridHtml += `
      <circle class="chart-point chart-dynamic-el" cx="${cx}" cy="${cy}" 
        onmouseover="showChartTooltip(${cx}, ${cy}, '${safeTitle}', ${p.score}, '${safeDate}', ${maxScore})" 
        onmouseout="hideChartTooltip()"></circle>
      <text class="chart-grid-text chart-dynamic-el" x="${cx}" y="${height - padBottom + 20}" text-anchor="middle">${p.date}</text>
    `;
  });
  
  svg.insertAdjacentHTML('beforeend', gridHtml);
}

// Debounced resize listener to redraw active chart responsively without stretching
let chartResizeTimeout;
window.addEventListener('resize', () => {
  clearTimeout(chartResizeTimeout);
  chartResizeTimeout = setTimeout(() => {
    const pane = document.getElementById('dashboardPane');
    if (pane && pane.classList.contains('active')) {
      const activeBtn = document.querySelector('.chart-toggle-btn.active');
      const metric = (activeBtn && activeBtn.id === 'chartToggleEssay') ? 'essay' : 'swt';
      renderDashboardCharts(metric);
    }
  }, 150);
});

function showChartTooltip(x, y, title, score, date, maxScore) {
  const tooltip = document.getElementById('chartTooltip');
  if (!tooltip) return;
  const svg = document.getElementById('analyticsSvg');
  const width = svg ? (svg.clientWidth || 800) : 800;
  const height = svg ? (svg.clientHeight || 240) : 240;
  
  const xPct = (x / width) * 100;
  const yPct = (y / height) * 100;
  
  tooltip.innerHTML = `
    <div style="font-weight:800; color:var(--accent); font-size:13px; margin-bottom:2px;">${score} / ${maxScore}</div>
    <div style="font-weight:700; max-width:180px; text-overflow:ellipsis; overflow:hidden; white-space:nowrap; color:var(--ink); font-size:12px;">${escapeHtml(title)}</div>
    <div style="font-size:12px; color:var(--ink-mute); margin-top:2px;">${date}</div>
  `;
  tooltip.style.left = `${xPct}%`;
  tooltip.style.top = `${yPct}%`;
  tooltip.classList.add('show');
}

function hideChartTooltip() {
  const tooltip = document.getElementById('chartTooltip');
  if (tooltip) tooltip.classList.remove('show');
}

// --- Daily Vocabulary Challenge Widget ---
let currentChallengeWordObj = null;
let challengeOffset = 0;

function updateDailyVocabChallenge() {
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push({ ...w, catId });
    }
  }
  
  if (allWords.length === 0) return;
  
  // Deterministic daily lookup index + custom offset
  const d = new Date();
  const baseIndex = d.getFullYear() * 365 + d.getMonth() * 31 + d.getDate();
  const dayIndex = (baseIndex + challengeOffset) % allWords.length;
  currentChallengeWordObj = allWords[dayIndex];
  
  const wordEl = document.getElementById('challengeWord');
  if (wordEl) wordEl.textContent = currentChallengeWordObj.word;
  
  const revealBtn = document.getElementById('challengeRevealBtn');
  if (revealBtn) revealBtn.style.display = 'inline-block';
  
  const defEl = document.getElementById('challengeDefinition');
  if (defEl) {
    defEl.style.display = 'none';
    const exHtml = currentChallengeWordObj.examples && currentChallengeWordObj.examples.length > 0 
      ? `<div class="challenge-example" style="margin-top: 8px; font-style: italic; border-left: 2px solid var(--accent); padding-left: 8px; color: var(--ink-soft);">"${escapeHtml(currentChallengeWordObj.examples[0])}"</div>`
      : '';
    const hubLinkHtml = `<div style="margin-top: 10px; font-size: 12px;">
      <a href="#" onclick="jumpToVocabWord('${currentChallengeWordObj.catId}', '${currentChallengeWordObj.word}'); return false;" style="color:var(--accent); font-weight:700; text-decoration:underline;">
        🔗 View & practice in Vocabulary Hub →
      </a>
    </div>`;
    defEl.innerHTML = `
      <div style="font-weight: 600; color: var(--ink);">(${escapeHtml(currentChallengeWordObj.pos)})</div>
      <div>${escapeHtml(currentChallengeWordObj.meaning)}</div>
      ${exHtml}
      ${hubLinkHtml}
    `;
  }
  
  const inputEl = document.getElementById('challengeInput');
  if (inputEl) inputEl.value = '';
  
  const fbEl = document.getElementById('challengeFeedback');
  if (fbEl) {
    fbEl.className = 'vocab-try-feedback';
    fbEl.innerHTML = '';
  }
}

function loadNextChallengeWord() {
  challengeOffset++;
  updateDailyVocabChallenge();
}

function revealChallengeWord() {
  const revealBtn = document.getElementById('challengeRevealBtn');
  if (revealBtn) revealBtn.style.display = 'none';
  const defEl = document.getElementById('challengeDefinition');
  if (defEl) defEl.style.display = 'block';
}

function checkChallengeSentence() {
  if (!currentChallengeWordObj) return;
  const input = document.getElementById('challengeInput');
  const fb = document.getElementById('challengeFeedback');
  if (!input || !fb) return;
  
  const text = (input.value || '').trim();
  if (!text) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'Write a sentence first.';
    return;
  }
  
  const word = currentChallengeWordObj.word;
  const stem = word.toLowerCase().replace(/(ation|isation|ing|ed|ies|es|s)$/, '').slice(0, Math.max(4, word.length - 3));
  const re = new RegExp(`\\b${stem}[a-z]*\\b`, 'i');
  
  if (!re.test(text)) {
    fb.className = 'vocab-try-feedback show warn';
    fb.innerHTML = `Hmm — I couldn't find <strong>"${escapeHtml(word)}"</strong> (or a form of it) in your sentence. Try again.`;
    return;
  }
  if (text.length < 15) {
    fb.className = 'vocab-try-feedback show warn';
    fb.textContent = 'Your sentence is very short. Try a sentence with more context.';
    return;
  }
  
  fb.className = 'vocab-try-feedback show ok';
  fb.innerHTML = `✓ Nice! You used <strong>"${escapeHtml(word)}"</strong>. Go to <a href="#" onclick="jumpToVocabWord('${currentChallengeWordObj.catId}', '${currentChallengeWordObj.word}'); return false;" style="color:var(--accent); font-weight:700; text-decoration:underline;">Vocabulary Hub</a> for deeper AI review.`;
}

// --- Smart Action Items Planner ---
function renderDashboardActionItems() {
  const container = document.getElementById('dashActionItems');
  if (!container) return;
  
  const actions = [];
  
  // 1. Next unattempted SWT passage
  const swtHistory = LocalStore.get(getPteStorageKey('history')) || {};
  const unattemptedSwt = passages.find(p => !swtHistory[p.id] || swtHistory[p.id].length === 0);
  if (unattemptedSwt) {
    actions.push({
      icon: '📝',
      title: `Practice SWT: ${unattemptedSwt.title}`,
      desc: 'Master summarizing complex academic texts in a single sentence.',
      action: `switchSection('swt'); jumpToPassage(${unattemptedSwt.id});`
    });
  }
  
  // 2. Next unwritten Essay Topic
  const unwrittenEssay = essays.find(e => essayStatus(e) === 'empty' || essayStatus(e) === 'draft');
  if (unwrittenEssay) {
    actions.push({
      icon: '✍️',
      title: `Write Essay: ${unwrittenEssay.title}`,
      desc: essayStatus(unwrittenEssay) === 'draft' ? 'Finish your saved draft essay.' : 'Develop a Band 9 essay using advanced academic structure.',
      action: `switchSection('library'); selectEssay('${unwrittenEssay.id}');`
    });
  }
  
  // 3. Vocab category with lowest progress
  const progress = getVocabProgress();
  let lowestCat = null;
  let lowestRatio = 1.0;
  
  Object.entries(VOCAB_DATA).forEach(([catId, cat]) => {
    const readCount = cat.words.filter(w => (progress.read || {})[vocabKey(catId, w.word)]).length;
    const ratio = readCount / cat.words.length;
    if (ratio < 1.0 && ratio < lowestRatio) {
      lowestRatio = ratio;
      lowestCat = { id: catId, ...cat };
    }
  });
  
  if (lowestCat) {
    actions.push({
      icon: '📖',
      title: `Learn Vocab: ${lowestCat.label}`,
      desc: `Practise academic vocabulary. Current category progress: ${Math.round(lowestRatio * 100)}%.`,
      action: `openVocab(); selectVocabCategory('${lowestCat.id}');`
    });
  }
  
  if (actions.length === 0) {
    actions.push({
      icon: '🎉',
      title: 'All tasks completed!',
      desc: 'Excellent job. You have explored all current passages and vocabulary files.',
      action: ''
    });
  }
  
  container.innerHTML = actions.map(act => `
    <div class="action-item-card" onclick="${act.action ? act.action : ''}">
      <div class="action-icon">${act.icon}</div>
      <div class="action-details">
        <div class="action-title">${escapeHtml(act.title)}</div>
        <div class="action-desc">${escapeHtml(act.desc)}</div>
      </div>
      <div class="action-arrow">→</div>
    </div>
  `).join('');
}

// --- Flashcards Mode Functions ---
let flashcardIndex = 0;
let flashcardFlipped = false;

function renderVocabFlashcardContainer() {
  return `
    <div class="flashcard-wrapper" id="flashcardWrapper" onclick="toggleFlashcardFlip()">
      <div class="flashcard-inner">
        <div class="flashcard-front" id="fcFront">
          <!-- Populated via JS -->
        </div>
        <div class="flashcard-back" id="fcBack">
          <!-- Populated via JS -->
        </div>
      </div>
    </div>
    <div class="fc-progress" id="fcProgress">Card 1 of 1</div>
    <div class="flashcard-controls" id="fcControls" style="visibility: hidden;">
      <button class="fc-btn again" onclick="handleFlashcardAction(false); event.stopPropagation();">Again (Study)</button>
      <button class="fc-btn good" onclick="handleFlashcardAction(true); event.stopPropagation();">Good (Got it)</button>
    </div>
  `;
}

function showVocabFlashcard() {
  const cat = VOCAB_DATA[currentVocabCategory];
  if (!cat || cat.words.length === 0) return;
  
  if (flashcardIndex >= cat.words.length) {
    flashcardIndex = 0;
  }
  
  const w = cat.words[flashcardIndex];
  flashcardFlipped = false;
  
  const wrapper = document.getElementById('flashcardWrapper');
  if (wrapper) wrapper.classList.remove('flipped');
  
  const front = document.getElementById('fcFront');
  const back = document.getElementById('fcBack');
  const progress = document.getElementById('fcProgress');
  const controls = document.getElementById('fcControls');
  
  if (front) {
    front.innerHTML = `
      <div class="fc-word">${escapeHtml(w.word)}</div>
      <div class="pos-badge" style="background:var(--accent-soft); color:var(--accent); font-weight:700; font-size:12px; margin-top:10px;">${escapeHtml(w.pos || '')}</div>
      <div class="fc-hint">Tap card to reveal definition</div>
    `;
  }
  
  if (back) {
    back.innerHTML = `
      <div style="font-weight: 800; font-size: 18px; color: var(--accent); margin-bottom: 8px;">${escapeHtml(w.word)}</div>
      <div style="font-size: 13px; line-height: 1.5; color: var(--ink); margin-bottom: 12px;">
        <strong>Meaning:</strong> ${escapeHtml(w.meaning)}
      </div>
      ${w.compare ? `<div style="font-size: 12px; margin-bottom: 12px; padding: 6px 10px; background: rgba(0,92,139,0.05); border-radius: 6px;"><strong>Compare:</strong> ${escapeHtml(w.compare)}</div>` : ''}
      <div style="font-size: 12px; color: var(--ink-soft);">
        <strong>Examples:</strong>
        <ul style="margin: 6px 0 0 16px; padding: 0;">
          ${(w.examples || []).map(ex => `<li style="margin-bottom: 4px;">${escapeHtml(ex)}</li>`).join('')}
        </ul>
      </div>
    `;
  }
  
  if (progress) {
    progress.textContent = `Card ${flashcardIndex + 1} of ${cat.words.length}`;
  }
  
  if (controls) {
    controls.style.visibility = 'hidden';
  }
}

function toggleFlashcardFlip() {
  const wrapper = document.getElementById('flashcardWrapper');
  if (!wrapper) return;
  
  flashcardFlipped = !flashcardFlipped;
  wrapper.classList.toggle('flipped', flashcardFlipped);
  
  const controls = document.getElementById('fcControls');
  if (controls) {
    controls.style.visibility = flashcardFlipped ? 'visible' : 'hidden';
  }
}

async function handleFlashcardAction(gotIt) {
  const cat = VOCAB_DATA[currentVocabCategory];
  if (!cat) return;
  const w = cat.words[flashcardIndex];
  
  const progress = getVocabProgress();
  const key = vocabKey(currentVocabCategory, w.word);
  
  if (gotIt) {
    if (!progress.read[key]) {
      progress.read[key] = Date.now();
      await saveVocabProgress();
    }
  } else {
    if (progress.read[key]) {
      delete progress.read[key];
      await saveVocabProgress();
    }
  }
  
  flashcardIndex++;
  if (flashcardIndex >= cat.words.length) {
    flashcardIndex = 0;
    toast('Finished this category review! Starting again.');
  }
  
  renderVocabCategoryList();
  updateVocabProgressSummary();
  showVocabFlashcard();
}

// --- Practice Hub Game Logic Router ---
let quizType = 'spelling';

function startQuizMode(type) {
  quizType = type;
  
  const progress = getVocabProgress();
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push({ ...w, catId, catLabel: cat.label, read: !!progress.read[vocabKey(catId, w.word)] });
    }
  }
  const readPool = allWords.filter(w => w.read);
  
  document.getElementById('vocabPracticeContent').innerHTML = `
    <h2>🎯 Select Quiz Length & Pool</h2>
    <p style="margin-bottom: 16px;">Configure your ${type === 'spelling' ? 'Spelling' : 'Multiple Choice'} quiz.</p>
    
    <div style="display:flex; flex-direction:column; gap:10px; margin-bottom: 20px;">
      <button class="tb-text-btn dark" onclick="setupAndStartQuiz(10, 'read')" ${readPool.length < 1 ? 'disabled' : ''}>10 words I've read</button>
      <button class="tb-text-btn dark" onclick="setupAndStartQuiz(20, 'read')" ${readPool.length < 1 ? 'disabled' : ''}>20 words I've read</button>
      <button class="tb-text-btn dark" onclick="setupAndStartQuiz(10, 'all')">10 mixed words (all)</button>
    </div>
    
    <div class="modal-actions">
      <button class="tb-text-btn" onclick="openVocabPractice()">← Back</button>
    </div>
  `;
}

function setupAndStartQuiz(n, pool) {
  const progress = getVocabProgress();
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push({ ...w, catId, catLabel: cat.label, read: !!progress.read[vocabKey(catId, w.word)] });
    }
  }
  const source = (pool === 'read') ? allWords.filter(w => w.read) : allWords;
  if (source.length === 0) { toast('No words available — read some first', true); return; }
  
  const shuffled = [...source].sort(() => Math.random() - 0.5).slice(0, Math.min(n, source.length));
  quizWords = shuffled;
  quizUserAnswers = {};
  
  if (quizType === 'spelling') {
    renderQuiz();
  } else {
    startMCQQuiz();
  }
}

// --- Multiple-Choice Quiz Engine ---
let mcqCurrentIndex = 0;
let mcqScore = 0;
let mcqChoices = [];
let mcqAnswerChecked = false;

function startMCQQuiz() {
  mcqCurrentIndex = 0;
  mcqScore = 0;
  renderMCQQuestion();
}

function renderMCQQuestion() {
  if (mcqCurrentIndex >= quizWords.length) {
    renderMCQFinished();
    return;
  }
  
  mcqAnswerChecked = false;
  const w = quizWords[mcqCurrentIndex];
  
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const item of cat.words) {
      if (item.word !== w.word) {
        allWords.push(item.word);
      }
    }
  }
  
  const distractors = [...new Set(allWords)].sort(() => Math.random() - 0.5).slice(0, 3);
  mcqChoices = [w.word, ...distractors].sort(() => Math.random() - 0.5);
  
  const c = document.getElementById('vocabPracticeContent');
  c.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--line-soft); padding-bottom:8px; margin-bottom:14px;">
      <h3 style="margin:0; font-size:15px; color:var(--accent);">🎯 Multiple Choice Quiz</h3>
      <span style="font-size:12px; color:var(--ink-soft); font-weight:700;">Question ${mcqCurrentIndex + 1} of ${quizWords.length}</span>
    </div>
    
    <div style="margin: 16px 0; background:rgba(0,92,139,0.03); border:1px solid var(--line-soft); padding:16px; border-radius:8px;">
      <div style="font-size:12px; text-transform:uppercase; font-weight:700; color:var(--ink-mute); margin-bottom:6px;">Meaning:</div>
      <div style="font-size:14px; font-weight:600; line-height:1.5; color:var(--ink);">${escapeHtml(w.meaning)}</div>
    </div>
    
    <div class="quiz-choices-grid" id="mcqChoicesGrid">
      ${mcqChoices.map((choice, i) => `
        <button class="quiz-choice-btn" onclick="submitMCQAnswer('${choice.replace(/'/g, "\\'")}', ${i})">${escapeHtml(choice)}</button>
      `).join('')}
    </div>
    
    <div id="mcqFeedback" style="margin-top:16px; min-height:48px;"></div>
    
    <div class="modal-actions" style="margin-top:16px; border-top:1px solid var(--line-soft); padding-top:12px;">
      <span style="font-size:12.5px; color:var(--ink-soft);">Score: <strong>${mcqScore}</strong></span>
      <button class="tb-text-btn" onclick="closeVocabPractice()" style="margin-left:auto;">Quit</button>
      <button class="tb-text-btn dark" id="mcqNextBtn" disabled onclick="nextMCQQuestion()">Next →</button>
    </div>
  `;
}

function submitMCQAnswer(choice, choiceIndex) {
  if (mcqAnswerChecked) return;
  mcqAnswerChecked = true;
  
  const w = quizWords[mcqCurrentIndex];
  const buttons = document.querySelectorAll('#mcqChoicesGrid .quiz-choice-btn');
  const fb = document.getElementById('mcqFeedback');
  const isCorrect = (choice === w.word);
  
  if (isCorrect) {
    mcqScore++;
    buttons[choiceIndex].classList.add('correct');
    fb.innerHTML = `
      <div style="color:#10b981; font-weight:700; font-size:13px; display:flex; align-items:center; gap:6px;">
        <span>✓ Correct!</span>
      </div>
    `;
  } else {
    buttons[choiceIndex].classList.add('incorrect');
    buttons.forEach((btn, idx) => {
      if (mcqChoices[idx] === w.word) {
        btn.classList.add('correct');
      }
    });
    fb.innerHTML = `
      <div style="color:#ef4444; font-weight:700; font-size:13px; display:flex; align-items:center; gap:6px;">
        <span>✗ Incorrect. The correct word is "${escapeHtml(w.word)}".</span>
      </div>
    `;
  }
  
  const nextBtn = document.getElementById('mcqNextBtn');
  if (nextBtn) nextBtn.disabled = false;
}

function nextMCQQuestion() {
  mcqCurrentIndex++;
  renderMCQQuestion();
}

function renderMCQFinished() {
  const c = document.getElementById('vocabPracticeContent');
  
  const progress = getVocabProgress();
  if (!progress.practiceHistory) progress.practiceHistory = [];
  progress.practiceHistory.push({
    date: Date.now(),
    total: quizWords.length,
    correct: mcqScore,
    pct: Math.round(mcqScore / quizWords.length * 100),
    mode: 'mcq'
  });
  if (progress.practiceHistory.length > 50) progress.practiceHistory = progress.practiceHistory.slice(-50);
  saveVocabProgress();
  
  c.innerHTML = `
    <div style="text-align:center; padding:16px 0;">
      <div style="font-size:48px; margin-bottom:12px;">🎉</div>
      <h2>Multiple Choice Quiz Completed!</h2>
      <p style="color:var(--ink-soft); margin-bottom:20px;">You scored <strong>${mcqScore} out of ${quizWords.length}</strong> correct definitions.</p>
      
      <div style="background:var(--bg-list); border:1px solid var(--line-soft); border-radius:8px; padding:14px; display:inline-block; min-width:240px; margin-bottom:24px;">
        <div style="font-size:24px; font-weight:800; color:var(--accent);">${Math.round(mcqScore/quizWords.length*100)}%</div>
        <div style="font-size:12px; color:var(--ink-mute); margin-top:4px;">Accuracy Score</div>
      </div>
      
      <div class="modal-actions" style="justify-content:center; gap:12px;">
        <button class="tb-text-btn" onclick="openVocabPractice()">Practice Hub</button>
        <button class="tb-text-btn dark" onclick="startMCQQuiz()">Try Again</button>
      </div>
    </div>
  `;
}

// --- Synonyms Matching Game Engine ---
let matcherCards = [];
let matcherSelected = null;
let matcherTimer = null;
let matcherTimeLeft = 45;
let matcherScore = 0;
let matcherMatchesCount = 0;

function startSynonymsMatcher() {
  matcherScore = 0;
  matcherMatchesCount = 0;
  matcherTimeLeft = 45;
  matcherSelected = null;
  
  const allWords = [];
  for (const [catId, cat] of Object.entries(VOCAB_DATA)) {
    for (const w of cat.words) {
      allWords.push(w);
    }
  }
  
  if (allWords.length < 6) {
    toast('Not enough vocabulary words to start matching game.', true);
    return;
  }
  
  const selectedWords = [...allWords].sort(() => Math.random() - 0.5).slice(0, 6);
  
  matcherCards = [];
  selectedWords.forEach((w, idx) => {
    matcherCards.push({
      id: `word-${idx}`,
      pairId: idx,
      type: 'word',
      text: w.word,
      matched: false
    });
    
    let shortMeaning = w.meaning;
    if (shortMeaning.length > 40) {
      shortMeaning = shortMeaning.slice(0, 38) + '...';
    }
    
    matcherCards.push({
      id: `mean-${idx}`,
      pairId: idx,
      type: 'meaning',
      text: shortMeaning,
      matched: false
    });
  });
  
  matcherCards.sort(() => Math.random() - 0.5);
  
  if (matcherTimer) clearInterval(matcherTimer);
  
  matcherTimer = setInterval(() => {
    matcherTimeLeft--;
    const timeEl = document.getElementById('matcherTime');
    if (timeEl) timeEl.textContent = `${matcherTimeLeft}s`;
    
    if (matcherTimeLeft <= 0) {
      clearInterval(matcherTimer);
      renderMatcherGameOver();
    }
  }, 1000);
  
  renderMatcherGrid();
}

function renderMatcherGrid() {
  const c = document.getElementById('vocabPracticeContent');
  c.innerHTML = `
    <div style="display:flex; justify-content:space-between; align-items:center; border-bottom:1px solid var(--line-soft); padding-bottom:8px; margin-bottom:14px;">
      <h3 style="margin:0; font-size:15px; color:#10b981;">⚡ Synonyms Matcher Game</h3>
      <div style="display:flex; gap:12px; font-size:12px; font-weight:700;">
        <span>Matches: <strong id="matcherCount" style="color:#10b981;">0/6</strong></span>
        <span>Time Left: <strong id="matcherTime" class="game-time-val">45s</strong></span>
      </div>
    </div>
    
    <p style="font-size:12px; color:var(--ink-soft); margin-top:0;">Match the academic word to its corresponding definition snippet.</p>
    
    <div class="matcher-grid" id="matcherGrid">
      ${matcherCards.map((card, idx) => `
        <div class="matcher-card" id="card-${card.id}" onclick="handleMatcherCardClick('${card.id}', ${idx})">
          ${escapeHtml(card.text)}
        </div>
      `).join('')}
    </div>
    
    <div class="modal-actions" style="margin-top:20px; border-top:1px solid var(--line-soft); padding-top:12px;">
      <button class="tb-text-btn" onclick="quitMatcherGame()">Quit Game</button>
    </div>
  `;
}

function handleMatcherCardClick(cardId, index) {
  const card = matcherCards[index];
  if (card.matched) return;
  
  const el = document.getElementById(`card-${cardId}`);
  if (!el || el.classList.contains('selected') || el.classList.contains('incorrect')) return;
  
  el.classList.add('selected');
  
  if (matcherSelected === null) {
    matcherSelected = { card, index, el };
  } else {
    const first = matcherSelected;
    const second = { card, index, el };
    matcherSelected = null;
    
    if (first.card.pairId === second.card.pairId && first.card.type !== second.card.type) {
      first.card.matched = true;
      second.card.matched = true;
      
      setTimeout(() => {
        first.el.className = 'matcher-card matched';
        second.el.className = 'matcher-card matched';
        
        matcherMatchesCount++;
        const countEl = document.getElementById('matcherCount');
        if (countEl) countEl.textContent = `${matcherMatchesCount}/6`;
        
        if (matcherMatchesCount === 6) {
          clearInterval(matcherTimer);
          renderMatcherSuccess();
        }
      }, 300);
    } else {
      first.el.classList.remove('selected');
      first.el.classList.add('incorrect');
      second.el.classList.remove('selected');
      second.el.classList.add('incorrect');
      
      setTimeout(() => {
        first.el.classList.remove('incorrect');
        second.el.classList.remove('incorrect');
      }, 800);
    }
  }
}

function quitMatcherGame() {
  if (matcherTimer) clearInterval(matcherTimer);
  openVocabPractice();
}

function renderMatcherSuccess() {
  const c = document.getElementById('vocabPracticeContent');
  const scoreGained = 100 + matcherTimeLeft * 10;
  
  const progress = getVocabProgress();
  if (!progress.practiceHistory) progress.practiceHistory = [];
  progress.practiceHistory.push({
    date: Date.now(),
    total: 6,
    correct: 6,
    pct: 100,
    score: scoreGained,
    mode: 'matcher'
  });
  saveVocabProgress();
  
  c.innerHTML = `
    <div style="text-align:center; padding:16px 0;">
      <div style="font-size:48px; margin-bottom:12px;">🏆</div>
      <h2>Superb Matching!</h2>
      <p style="color:var(--ink-soft); margin-bottom:20px;">You cleared the board with <strong>${matcherTimeLeft} seconds</strong> remaining.</p>
      
      <div style="background:var(--bg-list); border:1px solid var(--line-soft); border-radius:8px; padding:14px; display:inline-block; min-width:240px; margin-bottom:24px;">
        <div style="font-size:24px; font-weight:800; color:#10b981;">+${scoreGained} points</div>
        <div style="font-size:12px; color:var(--ink-mute); margin-top:4px;">High Score logged to database</div>
      </div>
      
      <div class="modal-actions" style="justify-content:center; gap:12px;">
        <button class="tb-text-btn" onclick="openVocabPractice()">Practice Hub</button>
        <button class="tb-text-btn dark" onclick="startSynonymsMatcher()" style="background:#10b981; border-color:#10b981;">Play Again</button>
      </div>
    </div>
  `;
}

function renderMatcherGameOver() {
  const c = document.getElementById('vocabPracticeContent');
  c.innerHTML = `
    <div style="text-align:center; padding:16px 0;">
      <div style="font-size:48px; margin-bottom:12px;">⏰</div>
      <h2>Time's Up!</h2>
      <p style="color:var(--ink-soft); margin-bottom:20px;">The timer ran out before you could match all pairs.</p>
      
      <div style="background:var(--bg-list); border:1px solid var(--line-soft); border-radius:8px; padding:14px; display:inline-block; min-width:240px; margin-bottom:24px;">
        <div style="font-size:20px; font-weight:800; color:#ef4444;">Game Over</div>
        <div style="font-size:12px; color:var(--ink-mute); margin-top:4px;">Keep practising to improve speed!</div>
      </div>
      
      <div class="modal-actions" style="justify-content:center; gap:12px;">
        <button class="tb-text-btn" onclick="openVocabPractice()">Practice Hub</button>
        <button class="tb-text-btn dark" onclick="startSynonymsMatcher()">Try Again</button>
      </div>
    </div>
  `;
}

let lastExternalWordData = null;

async function queryExternalWord(word) {
  const resultContainer = document.getElementById('externalWordResult');
  if (!resultContainer) return;
  
  resultContainer.innerHTML = `
    <div style="margin-top: 14px; display: flex; align-items: center; justify-content: center; padding: 20px; background: var(--bg); border: 1px dashed var(--line-soft); border-radius: 12px;">
      <span class="spinner-dark" style="border-color: var(--accent); border-top-color: transparent; width: 18px; height: 18px; margin-right: 8px;"></span>
      <span style="font-size: 13.5px; color: var(--ink-soft);">OpenAI AI is analyzing "${escapeHtml(word)}"...</span>
    </div>
  `;
  
  if (offlineMode) {
    resultContainer.innerHTML = `
      <div style="margin-top: 14px; padding: 14px; background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; color: var(--ink-soft); font-size: 13px;">
        Offline mode enabled. Connect to the internet to query OpenAI AI.
      </div>
    `;
    return;
  }
  
  const prompt = `The student searched for the word "${word}" in an English vocabulary prep app (IELTS/PTE), but it was not found in the database.
Identify if the word is spelled correctly or if it is a typo/misspelling.

Case 1: If the word is spelled correctly (or is a valid English word):
Provide:
1. One general formal meaning (defined in simple, layman-friendly plain English).
2. Part of speech.
3. 2-3 different context-specific meanings.
4. Exactly 5 natural example sentences demonstrating the word in these contexts.

Case 2: If the word seems to be a typo or misspelled:
Provide:
1. A note explaining that the word might be misspelled.
2. A list of 2-4 possible correct spellings/suggestions.
3. For each suggestion, provide its part of speech and a very brief definition.

Return ONLY a valid JSON object matching one of these structures (do not include markdown outside JSON, just output the JSON plain text):

For Case 1 (Valid Word):
{
  "status": "valid",
  "word": "${word}",
  "pos": "noun/verb/etc",
  "meaning": "general meaning here",
  "contexts": [
    { "name": "Academic", "meaning": "meaning here", "examples": ["example 1", "example 2"] },
    { "name": "General", "meaning": "meaning here", "examples": ["example 3", "example 4", "example 5"] }
  ]
}

For Case 2 (Typo/Suggestions):
{
  "status": "typo",
  "suggestions": [
    { "word": "correctWord1", "pos": "noun", "meaning": "brief meaning here" },
    { "word": "correctWord2", "pos": "verb", "meaning": "brief meaning here" }
  ]
}
`;

  try {
    const res = await fetch(API_URL + '/api/openai-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        max_tokens: 1200,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw new Error(`Server returned ${res.status}`);
    const resData = await res.json();
    const text = (resData.content || []).map(c => c.text || '').join('\n').trim();
    
    const data = cleanAndParseJSON(text);
    
    if (data.status === 'valid') {
      lastExternalWordData = data;
      const safeWord = data.word.replace(/'/g, "\\'");
      
      const posVal = (data.pos || '').toLowerCase().trim();
      let posClass = 'pos-noun';
      if (posVal.includes('verb')) posClass = 'pos-verb';
      else if (posVal.includes('adj') || posVal.includes('adjective')) posClass = 'pos-adjective';
      else if (posVal.includes('adv') || posVal.includes('adverb')) posClass = 'pos-adverb';
      
      const posHtml = `<span class="pos-badge ${posClass}">${escapeHtml(data.pos || '')}</span>`;
      
      const contextsHtml = (data.contexts || []).map(ctx => {
        const examplesList = (ctx.examples || []).map(ex => {
          const regex = new RegExp(`\\b(${data.word})\\b`, 'i');
          const bolded = escapeHtml(ex).replace(regex, '<strong>$1</strong>');
          return `<li style="font-size: 13px; color: var(--ink-soft); margin-bottom: 8px; line-height: 1.45; list-style-type: none; position: relative; padding-left: 14px;">
            <span style="position: absolute; left: 0; color: var(--accent);">•</span>
            "${bolded}"
          </li>`;
        }).join('');
        return `
          <div style="background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; padding: 14px; margin-bottom: 12px; text-align: left;">
            <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); font-weight: 700; margin-bottom: 4px;">${escapeHtml(ctx.name)} Context</div>
            <div style="font-size: 13px; color: var(--ink); margin-bottom: 8px;">${escapeHtml(ctx.meaning)}</div>
            <ul style="margin: 0; padding: 0;">${examplesList}</ul>
          </div>
        `;
      }).join('');
      
      resultContainer.innerHTML = `
        <div class="vocab-word-card" id="word-card-external" style="margin-top: 14px; border: 1px solid var(--accent); text-align: left;">
          <div class="vocab-card-top">
            <div class="vocab-word-title" style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
              <span>${escapeHtml(data.word)}</span>
              <div class="vocab-badges" style="display: inline-flex; gap: 4px; align-items: center; vertical-align: middle; margin-left: 4px;">
                ${posHtml}
                <span class="level-badge" style="background: var(--accent); color: #fff;">AI Suggested</span>
              </div>
              <button class="vocab-audio-btn" onclick="speakWord('${safeWord}')" title="Listen to pronunciation">
                <span class="material-symbols-outlined" style="font-size: 18px;">volume_up</span>
              </button>
            </div>
          </div>
          
          <div class="vocab-word-meaning" style="margin-top: 8px; font-size: 13.5px; color: var(--ink-soft); line-height: 1.5; text-align: left;">
            <strong>Definition:</strong> ${escapeHtml(data.meaning || '')}
          </div>
          
          <div style="margin-top: 14px; display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px;">
            <div>
              <div style="font-size:12px; text-transform: uppercase; letter-spacing: 0.1em; color: var(--ink-soft); font-weight: 700; margin-bottom: 10px; text-align: left;">Contextual Meanings &amp; Examples</div>
              ${contextsHtml}
            </div>
            <div class="vocab-try" style="margin: 0; display: flex; flex-direction: column; justify-content: space-between;">
              <div>
                <div class="vocab-try-label" style="text-align: left;">Practice Bench</div>
                <div class="vocab-try-row">
                  <input type="text" placeholder="Write a sentence using '${safeWord}'..." id="try-external" onkeypress="if(event.key==='Enter') checkSentence('external', '${safeWord}')">
                  <button class="vocab-try-check" onclick="checkSentence('external', '${safeWord}')">Check</button>
                  <button class="vocab-try-ai" onclick="aiGradeSentence('external', '${safeWord}', 'external')">🤖 AI Grade</button>
                </div>
              </div>
              <div class="vocab-try-feedback" id="try-fb-external" style="text-align: left;"></div>
            </div>
          </div>
        </div>
      `;
    } else if (data.status === 'typo') {
      const suggestionsHtml = (data.suggestions || []).map(s => {
        const sWord = s.word.replace(/'/g, "\\'");
        return `
          <div style="background: var(--bg); border: 1px solid var(--line-soft); border-radius: 8px; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; gap: 12px;">
            <div>
              <div style="display: flex; gap: 6px; align-items: center; margin-bottom: 4px;">
                <strong style="font-family: var(--serif); font-size: 14px; color: var(--ink);">${escapeHtml(s.word)}</strong>
                <span class="pos-badge pos-noun" style="font-size:12px; padding: 1px 4px;">${escapeHtml(s.pos)}</span>
              </div>
              <div style="font-size: 12px; color: var(--ink-soft);">${escapeHtml(s.meaning)}</div>
            </div>
            <button class="vocab-action-btn" onclick="applyExternalSuggestion('${sWord}')" style="font-size: 12px; padding: 6px 12px; flex-shrink: 0;">
              Use Suggestion
            </button>
          </div>
        `;
      }).join('');
      
      resultContainer.innerHTML = `
        <div style="margin-top: 14px; background: var(--bg-card); border: 1px solid var(--line-soft); border-radius: 12px; padding: 20px; text-align: left;">
          <div style="color: #ea580c; font-weight: 700; font-size: 14px; margin-bottom: 8px; display: flex; align-items: center; gap: 6px;">
            <span class="material-symbols-outlined" style="font-size: 18px;">warning</span>
            <span>Spelling suggestion or typo detected</span>
          </div>
          <p style="font-size: 13px; color: var(--ink-soft); margin-bottom: 14px;">"${escapeHtml(word)}" might be misspelled. Did you mean one of these?</p>
          <div style="display: flex; flex-direction: column; gap: 10px;">
            ${suggestionsHtml}
          </div>
        </div>
      `;
    } else {
      throw new Error("Invalid response status from AI");
    }
  } catch (err) {
    console.error('Failed to load external word details:', err);
    resultContainer.innerHTML = `
      <div style="margin-top: 14px; padding: 14px; background: var(--bg); border: 1px solid #fca5a5; border-radius: 8px; color: #b91c1c; font-size: 13px;">
        AI query failed: ${escapeHtml(err.message)}
      </div>
    `;
  }
}

function applyExternalSuggestion(word) {
  const searchInput = document.getElementById('masterSearch');
  if (searchInput) {
    searchInput.value = word;
    handleMasterSearch(word);
  }
}

window.queryExternalWord = queryExternalWord;
window.applyExternalSuggestion = applyExternalSuggestion;

async function checkUserEmailRequirement() {
  // Email collection is intentionally opt-in from the Account menu so startup
  // never interrupts practice with a browser prompt.
}

function updateUserEmail() {
  const form=document.getElementById('updateEmailForm'),input=document.getElementById('accountEmailInput'),status=document.getElementById('accountEmailStatus');
  if(!form||!input)return;
  form.hidden=!form.hidden;
  if(!form.hidden){input.value=(userProfile?.email&&!userProfile.email.toLowerCase().endsWith('@ptewriting.com'))?userProfile.email:'';status.textContent='';input.focus();}
}
async function submitUserEmailUpdate(ev) {
  ev.preventDefault();
  const form=document.getElementById('updateEmailForm'),input=document.getElementById('accountEmailInput'),status=document.getElementById('accountEmailStatus');
  const emailInput=(input?.value||'').trim();
  if(!emailInput||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailInput)){status.textContent='Enter a valid email address.';return;}
  if(emailInput.toLowerCase().endsWith('@ptewriting.com')){status.textContent='Use your real email address.';return;}
  userProfile.email=emailInput;currentUser.email=emailInput;
  try{localStorage.setItem('pte_preferred_email',emailInput);}catch(_){}
  status.textContent='Saving…';
  const ok=await flushSyncDirect();
  if(!ok){status.textContent='Saved on this device; cloud sync will retry.';return;}
  document.getElementById('userMenuEmail').textContent=emailInput;updateEmailLabels();form.hidden=true;toast('Email address updated ✓');
}

function updateEmailLabels() {
  const e = getCurrent();
  const written = essays.filter(x => essayStatus(x) !== 'empty');
  const emailEl = document.getElementById('emailRecipient');
  if (emailEl && currentUser) {
    if (e && essayStatus(e) !== 'empty') {
      emailEl.textContent = `Sending to ${currentUser.email}`;
    }
  }
  const emailBookEl = document.getElementById('emailBookRecipient');
  if (emailBookEl && currentUser) {
    if (written.length > 0) {
      emailBookEl.textContent = `Sending ${written.length} essays to ${currentUser.email} (~${Math.round(written.length * 3)}s to generate)`;
    }
  }
}

window.updateUserEmail = updateUserEmail;
