(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SpeakingReferenceAudio = api;
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const assetRoot = '/assets/speaking-reference/kokoro-af-heart-v1';
  // The audio was generated from these exact texts. A question revision needs
  // a matching asset before it can offer this reference.
  const pilot = {
    'ra-1': {
      type: 'ra',
      text: 'Urban parks provide more than attractive places to relax. Trees offer shade, absorb rainwater and create habitats for wildlife. However, these benefits depend on thoughtful planning and regular maintenance. By choosing suitable plants and involving local residents, cities can develop green spaces that remain useful and welcoming throughout the year.'
    },
    'rs-1': {
      type: 'rs',
      text: 'The university library will remain open until midnight during the examination period.'
    }
  };
  const words = text => [...text.matchAll(/[\p{L}\p{N}]+(?:[’'][\p{L}\p{N}]+)*/gu)];
  const normalized = word => word.toLowerCase().replaceAll('’', "'");
  const knownWords = new Set(Object.values(pilot).flatMap(entry => words(entry.text).map(([word]) => normalized(word))));
  const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  function reference(question) {
    const id = question?.id;
    if (!Object.hasOwn(pilot, id)) return null;
    const entry = pilot[id];
    const text = question.text || question.reference;
    return question.type === entry.type && text === entry.text ? entry : null;
  }

  function renderWords(question) {
    const entry = reference(question);
    if (!entry) return escape(question?.text || question?.reference);
    let cursor = 0;
    let html = '';
    for (const match of words(entry.text)) {
      const [word] = match;
      html += escape(entry.text.slice(cursor, match.index));
      html += wordButton(word);
      cursor = match.index + word.length;
    }
    return html + escape(entry.text.slice(cursor));
  }

  function wordButton(word) {
    return '<button type="button" class="speaking-pronunciation-word" data-speaking-action="pronounce-word" data-word="' + escape(normalized(word)) + '" aria-label="Hear ' + escape(word) + '" aria-pressed="false">' + escape(word) + '</button>';
  }

  function renderWord(question, word) {
    return reference(question) && knownWords.has(normalized(word)) ? wordButton(word) : escape(word);
  }

  function renderStatus(question) {
    return reference(question)
      ? '<p id="speaking-pronunciation-status" class="speaking-pronunciation-status" role="status"></p>'
      : '';
  }

  function renderModel(question) {
    const entry = reference(question);
    if (!entry) return '';
    return '<section id="speaking-reference-model" class="speaking-reference-model"><h4>Kokoro reference · American English</h4>'
      + '<audio id="speaking-reference-player" controls preload="none" aria-label="Hear the full Kokoro reference" src="' + assetRoot + '/references/' + question.id + '.mp3"></audio>'
      + renderStatus(question) + '</section>';
  }

  function createPlayer(env) {
    let active;
    let selected;
    function stop({ clearSelection = true } = {}) {
      active?.pause();
      active = null;
      if (clearSelection) {
        selected?.setAttribute('aria-pressed', 'false');
        selected = null;
      }
    }
    async function play(button, host) {
      const word = button?.dataset.word;
      if (!knownWords.has(word)) return;
      stop();
      selected = button;
      selected.setAttribute('aria-pressed', 'true');
      const status = env.document.getElementById('speaking-pronunciation-status');
      if (status) status.textContent = '';
      for (const player of host?.querySelectorAll?.('audio') || []) player.pause();
      const next = new env.Audio(assetRoot + '/words/' + encodeURIComponent(word) + '.mp3');
      active = next;
      function failed() {
        if (active !== next) return;
        stop({ clearSelection: false });
        if (status) status.textContent = 'Word audio could not play. Choose the word again to retry.';
      }
      next.onerror = failed;
      try {
        await next.play();
      } catch {
        failed();
      }
    }
    return { play, stop };
  }

  return { reference, renderWord, renderWords, renderModel, createPlayer };
});
