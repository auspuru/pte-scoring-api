(function (root, factory) {
  const vocabulary = factory();
  if (typeof module === 'object' && module.exports) module.exports = vocabulary;
  else {
    const setting = new URLSearchParams(root.location.search).get('practiceVocabulary');
    if (setting !== '0') vocabulary.install(root);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const clips = {
    irrigation: { file: 'irrigation-kokoro.mp3' },
    benefits: { file: 'benefits.mp3' },
    species: { file: 'species.mp3' },
    yield: {
      file: 'yield-human.mp3',
      author: 'Dvortygirl',
      source: 'https://commons.wikimedia.org/wiki/File:En-us-yield.ogg',
      license: 'https://creativecommons.org/licenses/by-sa/3.0/'
    }
  };
  const passages = {
    reading: [
      {
        id: 'pte:RFIB_016',
        revision: "Corporate social responsibility (CSR) refers to a company's commitment to operate in a manner that benefits not only shareholders but also employees, communities, and the environment. Proponents argue that businesses with strong CSR programmes enjoy greater customer loyalty and attract higher-quality employees who value [[1]] work. Sceptics counter that CSR is largely cosmetic — a marketing tool that allows corporations to appear ethical while [[2]] the pursuit of profit. The debate ultimately centres on whether a company's [[3]] extend beyond the legal minimum to encompass [[4]] social goods.",
        word: 'benefits', part: 'verb',
        context: 'operate in a manner that benefits not only shareholders but also employees',
        meaning: 'Helps or has a positive effect on someone. Here, the company operates in a way that helps its shareholders and others.'
      },
      {
        id: 'pte:RFIB_043',
        revision: "Prolonged drought threatens food security by reducing crop yields and reducing the availability of water for irrigation. Regions [[1]] on rain-fed agriculture are particularly vulnerable, as even a single season of poor rainfall can deplete food reserves and trigger price spikes that affect the poorest communities most severely. Climate change is expected to increase the frequency and [[2]] of droughts in many regions, making adaptation strategies — including drought-resistant crop varieties and water-harvesting technologies — increasingly [[3]].",
        word: 'irrigation', part: 'noun',
        context: 'reducing the availability of water for irrigation',
        meaning: 'Supplying water to crops so they can grow. During a drought, farmers have less water available for this.'
      },
      {
        id: 'pte:RFIB_045',
        revision: "Fresh water constitutes only about three percent of the earth's total water supply, and most of that is locked in glaciers or underground aquifers. Over two billion people already live in countries experiencing water [[1]], and demand is projected to exceed supply by more than forty percent by 2030. Agriculture accounts for roughly seventy percent of global fresh water use, making improvements in irrigation [[2]] central to any meaningful solution. Without major changes in how water is managed, [[3]] between agricultural, industrial, and domestic users will intensify.",
        word: 'irrigation', part: 'noun',
        context: 'making improvements in irrigation',
        meaning: 'The process of supplying water to crops. Here, improving the way farms water crops can help address water scarcity.'
      }
    ],
    swt: [
      {
        id: 4,
        revision: "Rigorous scientific inquiry demands systematic adherence to empirical protocols that ensure validity, reliability, and reproducibility of research outcomes (Popper, 1959; Kuhn, 1962). Firstly, researchers must formulate precise research questions grounded in comprehensive literature reviews, identifying gaps in existing knowledge frameworks and articulating testable hypotheses with operationalizable variables. Secondly, study designs must incorporate appropriate control groups, randomization techniques, and statistical power calculations to minimize confounding variables and selection biases that could compromise internal validity. Furthermore, data collection procedures should employ standardized instruments with established psychometric properties, ensuring inter-rater reliability and construct validity across diverse populations and contexts (Cronbach, 1951). Consequently, peer review processes—whether double-blind or open—serve as critical mechanisms for methodological transparency, enabling the identification of analytical errors, replication of findings, and progressive refinement of theoretical frameworks. Investigations adhering to these standards yield credible evidence that advances disciplinary knowledge and informs evidence-based practice in applied domains. Research quality also depends on transparent data management and clear documentation of analytical decisions. Researchers should record how samples were selected, how missing information was handled and which procedures were changed after data collection began. Sharing methods, limitations and appropriate materials makes later scrutiny more meaningful, while replication by independent teams can reveal whether an apparent finding is robust or dependent on one dataset, setting or analytical choice.",
        word: 'yield', part: 'verb',
        context: 'these standards yield credible evidence',
        meaning: 'Produce a result. Here, research that follows the stated standards produces evidence that can be trusted.'
      },
      {
        id: 18,
        revision: "Living off-grid can be a rewarding and fulfilling experience, offering a number of benefits, including reduced environmental impact, greater self-reliance, improved health, reduced cost of living, and greater freedom and flexibility. Off-grid homes typically produce their own energy and water, which reduces their reliance on fossil fuels and other resources. This can help to reduce your carbon footprint and protect the environment. When you live off-grid, you are responsible for meeting your own basic needs, such as generating your own electricity and water, growing your own food, and maintaining your home. This can teach you valuable skills and help you to become more self-sufficient. Living off-grid often involves spending more time outdoors and eating fresh, healthy food, which can lead to a number of health benefits, such as improved cardiovascular health, reduced stress levels, and increased energy levels. Additionally, off-grid homes typically have lower utility bills than traditional homes, and many people who live off-grid choose to grow their own food, which can further reduce their cost of living. Finally, living off-grid gives you the freedom to live where you want and how you want, and you are not bound by the constraints of public utilities or infrastructure. Additionally, living off-grid can give you the flexibility to work from home or to pursue other activities that are difficult to do when living in a traditional community. While living off-grid is not without its challenges, it requires careful planning and preparation, the benefits can be significant. If you are considering living off-grid, there are a number of resources available to help you get started.",
        word: 'benefits', part: 'plural noun',
        context: 'benefits, including reduced environmental impact',
        meaning: 'Advantages of living off-grid. The passage includes using fewer resources and being more self-reliant.'
      },
      {
        id: 20,
        revision: "In 1837, at the age of 28, Darwin wrote \"Species Change\" in one of his notebooks, which was the earliest record of his evolutionary ideas. Prior to this, he had sailed around the world for 5 years on the HMS Beagle, observing numerous signs that species were not fixed in South America, Oceania, and other places. After returning to England, he wrote \"cuidado\" (meaning \"be careful\" in Spanish) in another notebook, realizing that the theory of evolution was a radical and dangerous view, and that there was insufficient evidence to make it public at that time.\n\nOver the next 20 years, Darwin continuously accumulated a vast amount of data and first presented his views to a small circle of scientists. It was not until 1859, when \"On the Origin of Species\" was published, that his ideas became accessible to the general readership, causing a great sensation. The first edition of 1,250 copies sold out on the day of publication, and the circulation reached 4,250 copies within a year, receiving both praise from the scientific community and fierce criticism from the religious community and conservative forces.\n\nTo this day, \"On the Origin of Species\" remains one of the most important works in human history, and one of the few works that still has scientific value more than 150 years after its publication. Darwin was well aware that his work was only the beginning. He wrote in the book: \"In the distant future, I see open fields for far more important research.\"",
        word: 'species', part: 'plural noun',
        context: 'observing numerous signs that species were not fixed',
        meaning: 'Groups of living things of the same kind. Darwin observed signs that these groups can change over time.'
      }
    ]
  };

  const sourceSelectors = {
    reading: [
      '#readingPane:not([hidden]) .reading-individual-layout .reading-passage',
      '#readingPane:not([hidden]) .reading-results-view[data-review-session] .reading-original-question p',
      '#readingPane:not([hidden]) .reading-individual-layout .reading-reorder-vocabulary[open] [data-vocabulary-paragraph]'
    ].join(', '),
    swt: [
      '#swtPane:not([hidden]) #swtPracticeScreen.active #passageBody:not(.swt-highlight-source)',
      '#swtPane:not([hidden]) #swtResultsScreen.active #annotatedPassage'
    ].join(', ')
  };
  const controlSelector = 'button, a, input, select, textarea, [contenteditable], [role="button"]';

  const normalizeSource = text => text.replace(/\s+/gu, ' ').trim()
    .replace(/\s*(\[\[\d+\]\])\s*/g, '$1');
  const normalizeSwtSource = text => text.replace(/\s+/gu, ' ').trim();

  function passageWords(text) {
    return [...text.matchAll(/\[\[\d+\]\]|\[Blank \d+\]|\p{N}+(?:[.,]\p{N}+)+|[\p{L}\p{M}\p{N}]+(?:[’'-][\p{L}\p{M}\p{N}]+)*/gu)]
      .filter(match => !match[0].startsWith('['));
  }

  const paragraphId = (id, key) => id + '/' + encodeURIComponent(key);

  function readingLanguage(value) {
    const code = value.trim();
    if (!code || code.length > 32) return null;
    try {
      const [language] = Intl.getCanonicalLocales(code);
      if (language === 'zh') return 'zh-Hans';
      const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
      return names.of(new Intl.Locale(language).language) ? language : null;
    } catch {
      return null;
    }
  }

  function translationLanguages() {
    const names = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
    const languages = new Map([
      ['zh-Hans', 'Mandarin Chinese (Simplified)'],
      ['zh-Hant', 'Chinese (Traditional)'],
      ['yue', 'Cantonese'],
      ['fil', 'Filipino']
    ]);
    for (const first of 'abcdefghijklmnopqrstuvwxyz') {
      for (const second of 'abcdefghijklmnopqrstuvwxyz') {
        const code = first + second;
        if (code === 'en' || code === 'zh' || new Intl.Locale(code).language !== code) continue;
        const name = names.of(code);
        if (name) languages.set(code, name);
      }
    }
    return [...languages].sort(([, a], [, b]) => a.localeCompare(b, 'en'));
  }

  const languageSearchText = value => value.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

  function readingDefinitions(data, id, revision) {
    const entries = data?.[id]?.[revision];
    if (!Array.isArray(entries)) return [];
    const words = passageWords(revision);
    if (words.length !== entries.length || !entries.every(entry => entry?.meaning)) return [];
    return words.map(([word], position) => ({ ...entries[position], id, word, position }));
  }

  function findWords(source, task, id, rendered = source) {
    const entry = passages[task]?.find(item => String(item.id) === String(id));
    if (!entry || normalizeSource(entry.revision) !== normalizeSource(source)) return [];
    const contextStart = rendered.indexOf(entry.context);
    if (contextStart < 0 || rendered.indexOf(entry.context, contextStart + 1) >= 0) return [];
    return [{ ...entry, start: contextStart + entry.context.indexOf(entry.word) }];
  }

  function sourceText(block, task) {
    if (task === 'swt') {
      if (block.id === 'passageBody') return [...block.children].map(paragraph => paragraph.textContent).join('\n\n');
      return block.textContent;
    }
    const source = block.cloneNode(true);
    for (const blank of source.querySelectorAll('select[data-answer], button[data-blank]')) {
      const index = Number(blank.dataset.answer ?? blank.dataset.blank);
      blank.replaceWith('[[' + (index + 1) + ']]');
    }
    source.querySelectorAll('button[data-clear]').forEach(button => button.remove());
    return source.textContent.replace(/\[Blank (\d+)\]/g, '[[$1]]');
  }

  function install(env, { swtPilot = true } = {}) {
    const doc = env.document;
    const roots = { reading: doc.getElementById('readingPane') };
    if (swtPilot) roots.swt = doc.getElementById('swtPane');
    const controls = new WeakMap();
    let current, readingData, readingRequest, preference, inlineLanguage, cardLanguage;
    const languageSaves = new Map();
    const preferenceUrl = '/api/reading/vocabulary/preference';

    function node(tag, text) {
      const element = doc.createElement(tag);
      if (text) element.textContent = text;
      return element;
    }

    function vocabularyToken() {
      if (typeof sessionToken === 'string' && sessionToken) return sessionToken;
      try {
        const token = env.sessionStorage?.getItem('pte_impersonate_token');
        if (token) return token;
      } catch { /* session storage can be unavailable */ }
      return env.getAuthStorageValue?.('pte_session_token') || '';
    }

    function languageKey() {
      const owner = typeof currentUserId === 'string' ? currentUserId : '';
      return owner ? 'ipt-reading-vocabulary-language:' + owner : '';
    }

    function browserLanguage(key) {
      try {
        return key && readingLanguage(env.localStorage.getItem(key) || '') || 'en';
      } catch {
        return 'en';
      }
    }

    function currentPreference(token = vocabularyToken()) {
      const key = languageKey();
      if (preference?.token !== token || preference.key !== key) {
        preference = { token, key, language: browserLanguage(key), loaded: false, revision: 0 };
      }
      return preference;
    }

    function isCurrentPreference(state) {
      return preference === state && vocabularyToken() === state.token && languageKey() === state.key;
    }

    function loadPreference(state) {
      if (state.loaded || !state.token || !env.fetch) return Promise.resolve(state.language);
      if (state.loading) return state.loading;
      const revision = state.revision;
      state.loading = (async () => {
        try {
          const response = await env.fetch(preferenceUrl, {
            headers: { 'x-session-token': state.token },
            cache: 'no-store',
            signal: env.AbortSignal?.timeout?.(5000)
          });
          if (!response.ok) return state.language;
          const { language } = await response.json();
          if (isCurrentPreference(state) && state.revision === revision) {
            const saved = typeof language === 'string' && readingLanguage(language);
            if (saved) state.language = saved;
            if (saved || language === null) state.loaded = true;
          }
        } catch {
          // The previous browser choice or English stays available.
        } finally {
          state.loading = null;
        }
        return state.language;
      })();
      return state.loading;
    }

    function savePreference(state, language) {
      const revision = ++state.revision;
      state.language = language;
      state.loaded = true;
      const previous = languageSaves.get(state.key);
      const save = (async () => {
        await previous;
        if (!isCurrentPreference(state) || state.revision !== revision || !state.token || !env.fetch) return false;
        try {
          const response = await env.fetch(preferenceUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-session-token': state.token },
            body: JSON.stringify({ language }),
            signal: env.AbortSignal?.timeout?.(10000)
          });
          if (!response.ok) return false;
          const result = await response.json();
          const saved = typeof result.language === 'string' && readingLanguage(result.language);
          if (!saved) return false;
          if (isCurrentPreference(state) && state.revision === revision) {
            state.language = saved;
            try { env.localStorage.setItem(state.key, saved); }
            catch { /* The authoritative preference is already saved to the account. */ }
          }
          return true;
        } catch {
          return false;
        }
      })();
      languageSaves.set(state.key, save);
      void save.then(() => {
        if (languageSaves.get(state.key) === save) languageSaves.delete(state.key);
      });
      return save;
    }

    function bindLanguageSettings() {
      const tabs = doc.getElementById('readingLanguageTabs');
      const form = doc.getElementById('readingLanguageForm');
      const modal = doc.getElementById('userMenuModal');
      if (!tabs || !form || !modal) return;
      const buttons = [...tabs.querySelectorAll('[role="tab"]')];
      const input = doc.getElementById('readingVocabularyLanguage');
      const custom = doc.getElementById('readingVocabularyCustomLanguage');
      const code = doc.getElementById('readingVocabularyLanguageCode');
      const matches = doc.getElementById('readingVocabularyLanguageMatches');
      const status = doc.getElementById('readingVocabularyLanguageStatus');
      if (buttons.length !== 2 || !input?.options || !custom || !code || !matches || !status) return;
      const languages = translationLanguages();
      const languageNames = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
      const options = new Set([...input.options].map(option => option.value));
      const toolbar = node('div');
      toolbar.className = 'reading-inline-language';
      const inline = input.cloneNode(true);
      inline.id = 'readingInlineVocabularyLanguage';
      inline.removeAttribute('aria-describedby');
      const label = node('label', 'Vocabulary language');
      label.htmlFor = inline.id;
      const announcement = node('span');
      announcement.setAttribute('role', 'status');
      toolbar.append(label, inline, announcement);
      let inlinePreference, returnFocus, reopenWord;
      function showSelection(select, language) {
        let savedOption = select.querySelector('[data-saved-language]');
        if (!options.has(language)) {
          if (!savedOption) {
            savedOption = node('option');
            savedOption.dataset.savedLanguage = '';
            select.prepend(savedOption);
          }
          savedOption.value = language;
          savedOption.textContent = languages.find(([value]) => value === language)?.[1] || languageNames.of(language) || language;
        } else {
          savedOption?.remove();
        }
        select.value = language;
      }
      const showInline = language => showSelection(inline, language);
      function openCustomLanguage(focusTarget) {
        returnFocus = focusTarget;
        focusTarget.focus({ preventScroll: true });
        doc.getElementById('userBadge').click();
        buttons[1].click();
        input.value = 'other';
        editing();
        code.value = '';
        updateCustom();
      }
      cardLanguage = (panel, opened) => {
        const row = node('div');
        row.className = 'practice-vocabulary-language';
        const select = input.cloneNode(true);
        select.id = 'practiceVocabularyCardLanguage';
        select.removeAttribute('aria-describedby');
        const label = node('label');
        label.htmlFor = select.id;
        const gear = node('span', '⚙️');
        gear.setAttribute('aria-hidden', 'true');
        label.append(gear, ' Change language');
        const notice = node('span');
        notice.setAttribute('role', 'status');
        row.append(label, select, notice);
        panel.querySelector('.practice-vocabulary-heading').after(row);
        const updateSelection = language => showSelection(select, language);
        updateSelection(currentPreference().language);
        select.addEventListener('change', async event => {
          event.stopPropagation();
          const state = currentPreference();
          const language = select.value;
          if (language === 'other') {
            const { word, entry, block, task } = opened;
            close();
            reopenWord = () => open(word, entry, block, task, { autoplay: false, focusLanguage: true });
            openCustomLanguage(word);
            return;
          }
          showInline(language);
          announcement.textContent = '';
          notice.textContent = 'Saving language…';
          const save = savePreference(state, language);
          const revision = state.revision;
          opened.refresh();
          const saved = await save;
          if (current !== opened || !isCurrentPreference(state) || state.revision !== revision) return;
          updateSelection(state.language);
          notice.textContent = saved ? 'Language saved.' : 'This language is active in this tab only.';
          positionReadingPopup();
        });
        return { select, updateSelection };
      };
      inlineLanguage = anchor => {
        if (!anchor) {
          toolbar.remove();
          return;
        }
        if (toolbar.nextElementSibling !== anchor) {
          anchor.before(toolbar);
          announcement.textContent = '';
        }
        const state = currentPreference();
        if (state === inlinePreference) return;
        inlinePreference = state;
        showInline(state.language);
        void loadPreference(state).then(language => {
          if (isCurrentPreference(state)) showInline(language);
        });
      };
      inline.addEventListener('change', async event => {
        event.stopPropagation();
        const state = currentPreference();
        const language = inline.value;
        if (language === 'other') {
          showInline(state.language);
          openCustomLanguage(inline);
          return;
        }
        announcement.textContent = 'Saving language…';
        if (current) close();
        const save = savePreference(state, language);
        const revision = state.revision;
        const saved = await save;
        if (!isCurrentPreference(state) || state.revision !== revision) return;
        showInline(state.language);
        announcement.textContent = saved ? 'Language saved.'
          : 'This language is active in this tab only.';
      });
      let view = 0;
      function filterLanguages() {
        const query = languageSearchText(code.value);
        const found = languages.filter(([value, name]) =>
          languageSearchText(name).includes(query) || value.toLowerCase() === query);
        const customCode = readingLanguage(code.value);
        const customName = customCode && languageNames.of(customCode);
        if (customName && !found.some(([value]) => value === customCode)) found.unshift([customCode, customName]);
        const placeholder = node('option', found.length ? 'Choose a language' : 'No matching languages');
        placeholder.value = '';
        matches.replaceChildren(placeholder, ...found.map(([value, name]) => {
          const option = node('option', name);
          option.value = value;
          return option;
        }));
        const exact = found.find(([value, name]) =>
          value === customCode || languageSearchText(name) === query);
        matches.value = exact?.[0] || '';
      }
      function updateCustom() {
        custom.hidden = input.value !== 'other';
        code.disabled = custom.hidden;
        matches.disabled = custom.hidden;
        if (!custom.hidden) filterLanguages();
      }
      function showLanguage(language) {
        input.value = options.has(language) ? language : 'other';
        code.value = input.value === 'other' ? (languages.find(([value]) => value === language)?.[1] || language) : '';
        updateCustom();
      }
      function editing() {
        view++;
        status.textContent = '';
      }
      input.addEventListener('change', () => {
        editing();
        updateCustom();
      });
      code.addEventListener('input', () => {
        editing();
        filterLanguages();
      });
      matches.addEventListener('change', editing);
      function selectTab(button) {
        const shown = ++view;
        for (const tab of buttons) {
          const selected = tab === button;
          tab.setAttribute('aria-selected', String(selected));
          tab.tabIndex = selected ? 0 : -1;
          doc.getElementById(tab.getAttribute('aria-controls')).hidden = !selected;
        }
        if (button === buttons[1]) {
          const state = currentPreference();
          showLanguage(state.language);
          status.textContent = '';
          void loadPreference(state).then(language => {
            if (shown === view && modal.classList.contains('show') && isCurrentPreference(state)) showLanguage(language);
          });
        }
      }
      tabs.addEventListener('click', event => {
        if (buttons.includes(event.target)) selectTab(event.target);
      });
      tabs.addEventListener('keydown', event => {
        const index = buttons.indexOf(event.target);
        if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        const next = buttons[event.key === 'Home' ? 0 : event.key === 'End' ? 1 : 1 - index];
        selectTab(next);
        next.focus();
      });
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const language = readingLanguage(input.value === 'other' ? matches.value || code.value : input.value);
        if (!language) {
          status.textContent = 'Choose a matching language or enter its full name.';
          code.focus();
          return;
        }
        const shown = ++view;
        const state = currentPreference();
        showLanguage(language);
        showInline(language);
        status.textContent = 'Saving language…';
        if (current) close();
        const saved = await savePreference(state, language);
        if (isCurrentPreference(state)) showInline(state.language);
        if (shown !== view || !modal.classList.contains('show') || !isCurrentPreference(state)) return;
        showLanguage(state.language);
        status.textContent = saved ? 'Language saved to your account.'
          : 'Could not save to your account. This language is active in this tab only.';
      });
      const observer = new env.MutationObserver(() => {
        if (!modal.classList.contains('show')) {
          selectTab(buttons[0]);
          const reopen = reopenWord;
          reopenWord = null;
          if (returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
          returnFocus = null;
          if (reopen) env.requestAnimationFrame(reopen);
        } else if (returnFocus) {
          env.requestAnimationFrame(() => {
            if (modal.classList.contains('show') && !code.disabled) code.focus();
          });
        }
      });
      observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
      tabs.hidden = false;
    }

    function close(restoreFocus = false) {
      if (!current) return;
      const { audio, panel, word, request, speech } = current;
      current = null;
      request?.abort();
      audio?.pause();
      if (speech) env.speechSynthesis.cancel();
      panel.remove();
      word.setAttribute('aria-expanded', 'false');
      word.removeAttribute('aria-controls');
      if (restoreFocus && word.isConnected) word.focus({ preventScroll: true });
    }

    function positionReadingPopup() {
      if (!current?.panel.classList.contains('practice-vocabulary-popup')) return;
      const { panel, word } = current;
      const viewport = env.visualViewport;
      const left = viewport?.offsetLeft ?? 0;
      const top = viewport?.offsetTop ?? 0;
      const width = viewport?.width ?? env.innerWidth;
      const bottom = top + (viewport?.height ?? env.innerHeight);
      const anchor = word.getBoundingClientRect();
      if (anchor.bottom <= top || anchor.top >= bottom ||
          anchor.right <= left || anchor.left >= left + width) {
        close();
        return;
      }
      const gap = 8;
      const popupWidth = Math.min(320, width - gap * 2);
      const above = anchor.top - top - gap * 2;
      const below = bottom - anchor.bottom - gap * 2;
      panel.style.width = popupWidth + 'px';
      panel.style.maxHeight = Math.max(above, below) + 'px';
      const height = panel.getBoundingClientRect().height;
      const placeBelow = below >= height || below >= above;
      panel.style.left = Math.max(left + gap, Math.min(
        anchor.left + (anchor.width - popupWidth) / 2, left + width - popupWidth - gap
      )) + 'px';
      panel.style.top = (placeBelow ? anchor.bottom + gap : anchor.top - gap - height) + 'px';
    }

    function available(block, task) {
      return block.isConnected && block.matches(sourceSelectors[task]) &&
        !block.closest('[hidden], fieldset[disabled]') && !env.PortalExamMode?.isActive?.() &&
        !(task === 'swt' && typeof swtPracticeMode !== 'undefined' && swtPracticeMode === 'highlight');
    }

    function questionId(task) {
      const hash = env.location.hash.slice(1);
      const query = hash.indexOf('?');
      const path = query < 0 ? hash : hash.slice(0, query);
      if (task === 'swt' ? path !== '/swt' : !path.startsWith('/reading-') || path === '/reading-mcsa') return null;
      const id = query < 0 ? null : new URLSearchParams(hash.slice(query + 1)).get('question');
      if (task === 'swt' && doc.querySelector('#swtPracticeScreen.active') &&
        typeof currentPassageId !== 'undefined' && typeof swtPassageAt === 'function') {
        const passage = swtPassageAt(currentPassageId);
        if (passage?.id != null) return String(passage.id);
      }
      return id;
    }

    function blockId(block, task) {
      const id = questionId(task);
      return id && block.dataset.vocabularyParagraph
        ? paragraphId(id, block.dataset.vocabularyParagraph) : id;
    }

    function wordsIn(block, task) {
      const id = questionId(task);
      if (!id || !available(block, task)) return [];
      return findWords(sourceText(block, task), task, id, block.textContent);
    }

    function extendedWords(block, id) {
      return readingDefinitions(readingData, id, readingRevision(block, id));
    }

    function swtRevision(block) {
      return normalizeSwtSource(sourceText(block, 'swt'));
    }

    function swtWords(block, id) {
      if (!id || !/^\d+$/u.test(id)) return [];
      const revision = swtRevision(block);
      const [curated] = findWords(revision, 'swt', id);
      return passageWords(revision).map(({ 0: word, index }, position) => {
        const entry = { id, word, position, revision };
        return index === curated?.start
          ? { ...entry, part: curated.part, meaning: curated.meaning, audio: curated.word } : entry;
      });
    }

    function matchesEntry(block, task, entry) {
      if (entry.position == null) return wordsIn(block, task).some(candidate => candidate.id === entry.id);
      if (entry.id !== blockId(block, task)) return false;
      if (task === 'swt') return entry.revision === swtRevision(block);
      return extendedWords(block, entry.id)[entry.position]?.meaning === entry.meaning;
    }

    function readingRevision(block, id) {
      const source = sourceText(block, 'reading');
      const revisions = readingData?.[id];
      if (!revisions) return;
      // Saved feedback adds padding around its printable blank labels.
      const review = block.closest('.reading-original-question');
      return review ? Object.keys(revisions).find(text =>
        text.replace(/\[\[\d+\]\]/g, ' $& ') === source) : source;
    }

    function readingPronunciation(panel, entry) {
      const synth = env.speechSynthesis;
      if (!synth?.getVoices || !env.SpeechSynthesisUtterance) return;
      const play = node('button', 'Hear pronunciation');
      play.className = 'portal-button';
      play.type = 'button';
      const status = node('p');
      status.setAttribute('role', 'status');
      play.addEventListener('click', () => {
        if (current?.panel !== panel) return;
        const voices = synth.getVoices().filter(voice => voice.localService && /^en\b/i.test(voice.lang));
        const voice = voices.find(voice => voice.lang.toLowerCase() === 'en-au')
          || voices.find(voice => voice.lang.toLowerCase() === 'en-gb') || voices[0];
        if (!voice) {
          status.textContent = 'No English pronunciation voice is available in this browser.';
          positionReadingPopup();
          return;
        }
        const speech = new env.SpeechSynthesisUtterance(entry.phrase || entry.word);
        speech.voice = voice;
        speech.lang = voice.lang;
        speech.onerror = event => {
          if (current?.speech !== speech || event.error === 'canceled' || event.error === 'interrupted') return;
          status.textContent = 'Pronunciation could not play.';
          positionReadingPopup();
        };
        if (current.speech) synth.cancel();
        current.speech = speech;
        status.textContent = '';
        synth.speak(speech);
        positionReadingPopup();
      });
      panel.append(play, status);
    }

    function generalMeanings(data, language) {
      const senses = Array.isArray(data?.senses)
        ? data.senses.filter(sense => typeof sense?.meaning === 'string' && sense.meaning.trim()) : [];
      const grammar = typeof data?.grammar === 'string' ? data.grammar.trim() : '';
      if (!senses.length && !grammar) return null;
      const disclosure = node('details');
      disclosure.className = 'reading-vocabulary-senses';
      disclosure.append(node('summary', 'Other meanings and grammar'));
      const contents = node('div');
      contents.lang = language;
      contents.dir = 'auto';
      if (grammar) contents.append(node('p', grammar));
      const list = node('ol');
      for (const sense of senses) {
        const item = node('li', sense.meaning);
        item.dir = 'auto';
        if (typeof sense.example === 'string' && sense.example) {
          const example = node('p', sense.example);
          example.className = 'reading-vocabulary-example';
          item.append(example);
        }
        list.append(item);
      }
      if (senses.length) contents.append(list);
      disclosure.append(contents);
      disclosure.addEventListener('toggle', positionReadingPopup);
      return disclosure;
    }

    async function loadVocabularyDetails(opened, heading, definition, details) {
      const { request, entry, block, task } = opened;
      const id = questionId(task);
      const revision = task === 'swt' ? entry.revision : readingRevision(block, entry.id);
      const token = vocabularyToken();
      if (!id || !revision || !token || !env.fetch) return;
      const state = currentPreference(token);
      const stillCurrent = () => current === opened && opened.request === request && available(block, task) && questionId(task) === id
        && isCurrentPreference(state);
      const segment = block.dataset.vocabularyParagraph;
      details.querySelectorAll('[data-vocabulary-translation]').forEach(element => element.remove());
      const loading = node('p', 'Loading vocabulary details…');
      loading.dataset.vocabularyTranslation = '';
      loading.setAttribute('role', 'status');
      details.append(loading);
      positionReadingPopup();
      if (!stillCurrent()) return;
      const language = await loadPreference(state);
      if (stillCurrent()) opened.languageControl?.updateSelection(language);
      const stillOpen = () => stillCurrent() && state.language === language;
      if (!stillOpen()) return;
      try {
        const response = await env.fetch('/api/' + task + '/vocabulary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-session-token': token },
          body: JSON.stringify({ id, revision, position: entry.position, language, segment }),
          signal: request.signal
        });
        if (!response.ok) throw Error('Vocabulary details unavailable');
        const data = await response.json();
        if (!stillOpen()) return;
        const english = generalMeanings(data, 'en');
        const context = typeof data.context === 'string' ? data.context.trim() : '';
        if (!english && !context) throw Error('Vocabulary definition unavailable');
        const term = typeof data.phrase === 'string' && data.phrase || typeof data.headword === 'string' && data.headword;
        if (term) heading.querySelector('strong').textContent = term;
        if (context) definition.textContent = context;
        loading.remove();
        if (english && !details.querySelector('.reading-vocabulary-senses')) details.append(english);
        if (data.translation) {
          const section = node('section');
          section.dataset.vocabularyTranslation = '';
          section.append(node('strong', 'Translation'));
          if (typeof data.translation.context === 'string' && data.translation.context.trim()) {
            const text = node('p', data.translation.context);
            text.lang = language;
            text.dir = 'auto';
            section.append(text);
          }
          const translation = generalMeanings(data.translation, language);
          if (translation) section.append(translation);
          const synonyms = Array.isArray(data.translation.synonyms)
            ? data.translation.synonyms.filter(term => typeof term === 'string' && term.trim()) : [];
          if (synonyms.length) {
            const list = node('p');
            list.append(node('strong', 'Synonyms'), ' ');
            for (const [index, term] of synonyms.entries()) {
              const word = node('bdi', term.trim());
              word.lang = language;
              word.dir = 'auto';
              if (index) list.append(', ');
              list.append(word);
            }
            section.append(list);
          }
          if (section.children.length > 1) details.append(section);
        }
        if (data.translationUnavailable === true) {
          const status = node('p', 'Translation is currently unavailable.');
          status.dataset.vocabularyTranslation = '';
          status.setAttribute('role', 'status');
          details.append(status);
        }
      } catch {
        if (request.signal.aborted || !stillOpen()) return;
        loading.textContent = entry.meaning || definition.textContent
          ? 'Additional vocabulary details are unavailable.' : 'Meaning unavailable. Try again shortly.';
      } finally {
        if (stillOpen()) positionReadingPopup();
      }
    }

    function open(word, entry, block, task, { autoplay = true, focusLanguage = false } = {}) {
      if (!available(block, task) || !matchesEntry(block, task, entry)) return;
      if (current?.word === word) {
        close(true);
        return;
      }
      close();
      const panel = node('section');
      panel.id = 'practice-vocabulary-meaning';
      panel.className = 'practice-vocabulary-card';
      panel.setAttribute('aria-label', 'Meaning in context');
      const heading = node('p');
      heading.className = 'practice-vocabulary-heading';
      heading.append(node('strong', entry.phrase || entry.word));
      if (entry.part) heading.append(doc.createTextNode(' · ' + entry.part));
      const definition = node('p', entry.meaning);
      const details = node('div');
      details.className = 'reading-vocabulary-details';
      let audio, showAudioError;
      panel.append(heading);
      if (task === 'reading' || entry.position != null) {
        const contextual = node('div');
        contextual.className = 'reading-vocabulary-context';
        contextual.append(node('strong', 'In this sentence'), definition);
        panel.append(contextual);
        if (entry.position != null) panel.append(details);
      } else {
        panel.append(definition);
      }
      if (entry.audio) {
        const clip = clips[entry.audio];
        audio = node('audio');
        audio.controls = true;
        audio.preload = 'none';
        audio.src = '/assets/contextual-vocabulary/' + clip.file;
        audio.setAttribute('aria-label', 'Pronunciation of ' + entry.audio);
        const credit = node('p');
        credit.className = 'practice-vocabulary-credit';
        if (clip.author) {
          const source = node('a', 'Human recording by ' + clip.author);
          source.href = clip.source;
          const license = node('a', 'CC BY-SA 3.0');
          license.href = clip.license;
          license.rel = 'license';
          credit.append(source, ' · ', license, ' · Converted to MP3');
        } else {
          credit.textContent = 'Kokoro · American English';
        }
        const status = node('p');
        status.setAttribute('role', 'status');
        showAudioError = () => {
          if (current?.panel === panel) status.textContent = 'Pronunciation audio could not play.';
        };
        audio.addEventListener('error', showAudioError);
        panel.append(audio, credit, status);
      } else if (task === 'reading' || entry.position != null) {
        readingPronunciation(panel, entry);
      }
      const dismiss = node('button', 'Close');
      dismiss.type = 'button';
      dismiss.className = 'portal-button';
      dismiss.addEventListener('click', () => close(true));
      panel.addEventListener('keydown', event => {
        if (event.key === 'Escape') {
          event.stopPropagation();
          close(true);
        }
      });
      panel.append(dismiss);
      panel.tabIndex = -1;
      if (task === 'reading' || entry.position != null) {
        panel.classList.add('practice-vocabulary-popup');
        if (typeof panel.showPopover === 'function') {
          panel.setAttribute('popover', 'manual');
          block.insertAdjacentElement('afterend', panel);
          panel.showPopover();
        } else {
          doc.body.append(panel);
        }
      } else {
        block.insertAdjacentElement('afterend', panel);
      }
      word.setAttribute('aria-expanded', 'true');
      word.setAttribute('aria-controls', panel.id);
      const opened = { audio, block, panel, task, word, entry };
      current = opened;
      if (entry.position != null) {
        opened.refresh = () => {
          opened.request?.abort();
          opened.request = new env.AbortController();
          void loadVocabularyDetails(opened, heading, definition, details);
        };
        opened.languageControl = cardLanguage?.(panel, opened);
      }
      if (task === 'reading' || entry.position != null) {
        positionReadingPopup();
        if (!panel.isConnected) return;
        (focusLanguage && opened.languageControl?.select || panel).focus({ preventScroll: true });
      } else {
        panel.focus();
      }
      if (autoplay) audio?.play().catch(showAudioError);
      opened.refresh?.();
    }

    function wordButton(entry, block, task) {
      const button = node('button');
      button.type = 'button';
      button.className = 'practice-vocabulary-word';
      button.setAttribute('aria-label', entry.word + (entry.audio ? ', meaning and pronunciation' : ', meaning'));
      button.setAttribute('aria-expanded', 'false');
      controls.set(button, { entry, block, task });
      return button;
    }

    function wrap(text, start, entry, block, task) {
      const remainder = text.splitText(start);
      remainder.splitText(entry.word.length);
      const button = wordButton(entry, block, task);
      button.textContent = remainder.data;
      remainder.replaceWith(button);
    }

    function decorateSwtReview(block, words) {
      const matches = passageWords(block.textContent);
      if (matches.length !== words.length || matches.some(([word], i) => word !== words[i].word)) return;
      const walker = doc.createTreeWalker(block, env.NodeFilter.SHOW_TEXT);
      const nodes = [];
      let offset = 0;
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.length) continue;
        nodes.push({ text, start: offset, end: offset + text.length });
        offset += text.length;
      }
      // Evidence highlights can end inside a hyphenated word. Wrap the full
      // occurrence while retaining the original highlighted text fragments.
      for (let i = matches.length - 1; i >= 0; i--) {
        const start = matches[i].index;
        const end = start + words[i].word.length;
        const first = nodes.find(item => item.start <= start && start < item.end);
        const last = nodes.find(item => item.start < end && end <= item.end);
        if (!first || !last || first.text.parentElement?.closest(controlSelector) ||
            last.text.parentElement?.closest(controlSelector)) continue;
        if (first === last) {
          wrap(first.text, start - first.start, words[i], block, 'swt');
          continue;
        }
        const range = doc.createRange();
        range.setStart(first.text, start - first.start);
        range.setEnd(last.text, end - last.start);
        const button = wordButton(words[i], block, 'swt');
        button.append(range.extractContents());
        range.insertNode(button);
      }
    }

    function decoratePositions(block, words, task) {
      for (const word of block.querySelectorAll('.practice-vocabulary-word')) {
        if (controls.get(word)?.entry.position == null) word.replaceWith(word.textContent);
      }
      if (task === 'swt') block.normalize();
      const walker = doc.createTreeWalker(block, env.NodeFilter.SHOW_TEXT);
      const occurrences = [];
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const control = text.parentElement.closest(controlSelector);
        if (control && !control.matches('.practice-vocabulary-word')) continue;
        for (const match of passageWords(text.data)) occurrences.push({ text, start: match.index, word: match[0], control });
      }
      if (occurrences.length !== words.length || occurrences.some((item, i) => item.word !== words[i].word)) {
        if (task === 'swt' && block.id === 'annotatedPassage') decorateSwtReview(block, words);
        return;
      }
      const previous = task === 'reading' ? wordsIn(block, task)[0] : null;
      for (let i = words.length - 1; i >= 0; i--) {
        const { text, start, control } = occurrences[i];
        if (control) continue;
        const entry = words[i];
        const audio = previous?.word === entry.word ? previous.word : entry.audio;
        wrap(text, start, { ...entry, audio }, block, task);
      }
    }

    function decorate(block, task) {
      if (!available(block, task)) return;
      const id = blockId(block, task);
      const extended = task === 'swt' ? swtWords(block, id) : extendedWords(block, id);
      if (extended?.length) {
        decoratePositions(block, extended, task);
        return;
      }
      block.querySelectorAll('.practice-vocabulary-word').forEach(word => {
        if (controls.get(word)?.entry.position != null) word.replaceWith(word.textContent);
      });
      const words = task === 'reading' && readingData?.[questionId(task)] ? [] : wordsIn(block, task);
      if (!words.length) {
        block.querySelectorAll('.practice-vocabulary-word').forEach(word => word.replaceWith(word.textContent));
        return;
      }
      const walker = doc.createTreeWalker(block, env.NodeFilter.SHOW_TEXT);
      const nodes = [];
      let offset = 0;
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        nodes.push({ text, start: offset, end: offset + text.length });
        offset += text.length;
      }
      for (const entry of words) {
        const end = entry.start + entry.word.length;
        const match = nodes.find(item => item.start <= entry.start && item.end >= end);
        if (!match || match.text.parentElement.closest(controlSelector)) continue;
        wrap(match.text, entry.start - match.start, { ...entry, audio: entry.word }, block, task);
      }
    }

    function activateWord(event) {
      const button = event.target.closest('.practice-vocabulary-word');
      const target = controls.get(button);
      if (target) open(button, target.entry, target.block, target.task);
    }

    function addReorderVocabulary(board, id) {
      if (!board || !readingData || board.nextElementSibling?.matches('.reading-reorder-vocabulary')) return;
      const paragraphs = [...board.querySelectorAll('button[data-paragraph]')];
      if (!paragraphs.length || !paragraphs.every(paragraph =>
        readingDefinitions(readingData, paragraphId(id, paragraph.dataset.paragraph), paragraph.textContent).length)) return;
      const details = node('details');
      details.className = 'reading-reorder-vocabulary';
      details.append(node('summary', 'Word meanings'));
      for (const paragraph of paragraphs) {
        const copy = node('p', paragraph.textContent);
        copy.dataset.vocabularyParagraph = paragraph.dataset.paragraph;
        details.append(copy);
      }
      details.addEventListener('click', event => {
        event.stopPropagation();
        activateWord(event);
      });
      details.addEventListener('toggle', () => update('reading'));
      board.after(details);
    }

    function update(task) {
      if (current) {
        const { word, block, task, entry } = current;
        if (!word.isConnected || !available(block, task) || !matchesEntry(block, task, entry)) close();
      }
      const id = questionId(task);
      const board = task === 'reading' && id && !env.PortalExamMode?.isActive?.() && roots.reading?.querySelector(
        '.reading-individual-layout fieldset:not([disabled]) .reading-exam-reorder'
      );
      const reorder = board && !board.closest('[hidden]') ? board : null;
      addReorderVocabulary(reorder, id);
      const blocks = [...(roots[task]?.querySelectorAll(sourceSelectors[task]) ?? [])];
      if (task === 'reading' && !readingRequest && env.fetch && id &&
          (reorder || blocks.some(block => available(block, task)))) {
        readingRequest = env.fetch('/reading-vocabulary-pilot.json')
          .then(response => response.ok ? response.json() : null)
          .then(data => {
            readingData = data;
            update('reading');
          })
          .catch(() => {});
      }
      blocks.forEach(block => decorate(block, task));
      if (task === 'reading') {
        const passage = blocks.find(block =>
          block.matches('.reading-individual-layout .reading-passage') && available(block, task) &&
          block.querySelector('.practice-vocabulary-word'));
        const reorderAnchor = reorder?.nextElementSibling?.matches('.reading-reorder-vocabulary') ? reorder : null;
        inlineLanguage?.((passage || reorderAnchor)?.closest('fieldset'));
      }
    }

    bindLanguageSettings();
    for (const [task, container] of Object.entries(roots)) {
      if (!container) continue;
      const observer = new env.MutationObserver(records => {
        const changed = records.some(record => {
          if (record.type === 'attributes') return record.target === container || record.target.matches('.swt-sub-screen, #passageBody');
          const element = record.target.nodeType === 1 ? record.target : record.target.parentElement;
          if (task === 'swt') {
            const passageBlocks = '#passageBody, #annotatedPassage';
            return element?.closest(passageBlocks) || [...record.addedNodes, ...record.removedNodes].some(item =>
              item.nodeType === 1 && (item.matches(passageBlocks) || item.querySelector(passageBlocks)));
          }
          return element?.closest(sourceSelectors[task]) ||
            [...record.addedNodes, ...record.removedNodes].some(item => item.nodeType === 1);
        });
        if (changed) update(task);
      });
      observer.observe(container, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
      container.addEventListener('click', activateWord);
      update(task);
    }
    env.addEventListener('hashchange', () => Object.keys(roots).forEach(update));
    env.addEventListener('scroll', positionReadingPopup, { capture: true, passive: true });
    env.addEventListener('resize', positionReadingPopup);
    env.visualViewport?.addEventListener('scroll', positionReadingPopup);
    env.visualViewport?.addEventListener('resize', positionReadingPopup);
    env.addEventListener('pagehide', () => close());
    doc.addEventListener('visibilitychange', () => { if (doc.hidden) close(); });
  }

  return { findWords, install, paragraphId, passageWords, passages, readingDefinitions };
});
