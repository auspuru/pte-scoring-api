(() => {
  'use strict';
  const periods = [
    ['morning', 'Good morning', [
      'Start with one sentence. Give yourself something to improve.',
      'Your first draft has one job. Get the idea onto the page.',
      'Give a difficult question another try with fresh eyes.'
    ]],
    ['afternoon', 'Good afternoon', [
      'Five minutes is enough time to learn one new phrase.',
      'Read it aloud. Your ears may catch what your eyes missed.',
      'Pick one tricky word and make it yours in a sentence.'
    ]],
    ['evening', 'Good evening', [
      'Think of a question you once found difficult. That’s where progress shows.',
      'One thoughtful correction is a good way to end the day.',
      'Try yesterday’s question again. Notice what feels easier.'
    ]],
    ['night', 'Time to unwind', [
      'Leave one small goal for tomorrow, then close the book.',
      'Rest is part of learning, too.',
      'A good night’s sleep can help today’s lessons stick.'
    ]]
  ];
  const catalogue = periods.flatMap(period => period[2]);
  const login = document.querySelector('#loginScreen .daily-quote');
  const home = document.querySelector('#dashboardPane .daily-quote');
  if (!login || !home) return;

  let day, period, index;
  const memory = new Map();
  const owners = new WeakMap();
  function load(key) {
    if (memory.has(key)) return memory.get(key);
    try {
      const stored = JSON.parse(localStorage.getItem(key) || '[]');
      if (Array.isArray(stored)) return stored.filter(q => catalogue.includes(q));
    } catch { /* Storage may be disabled. */ }
    return [];
  }

  function render(card) {
    const [theme, greeting, quotes] = periods[period];
    const isHome = card === home && typeof currentUserId !== 'undefined' && currentUserId;
    const owner = isHome ? canonicalClientUserId(currentUserId) : '';
    const key = owner ? 'pte_' + owner + '_quoteFavourites' : 'ipt_guest_quoteFavourites';
    const score = owner && currentStudyPlan().targetScore;
    const name = owner && (userProfile?.firstName || userProfile?.displayName);
    const first = typeof name === 'string' && !name.includes('@') && name.trim().split(/\s+/)[0];
    const label = greeting + (first ? ', ' + first : '') + (score ? ' · Target PTE ' + score : '');
    const quote = quotes[index];
    const saved = load(key);
    card.dataset.period = theme;
    card.querySelector('strong').textContent = label;
    const line = card.querySelector('blockquote');
    if (line.textContent !== quote) line.textContent = quote;
    const save = card.querySelector('[data-save]');
    save.textContent = saved.includes(quote) ? '♥ Saved' : '♡ Save';
    save.setAttribute('aria-pressed', String(saved.includes(quote)));
    function toggle(text) {
      const list = new Set(load(key));
      if (list.has(text)) list.delete(text);
      else list.add(text);
      memory.delete(key);
      try { localStorage.setItem(key, JSON.stringify([...list])); } catch { memory.set(key, [...list]); }
      render(card);
    }
    save.onclick = () => toggle(quote);
    const details = card.querySelector('details');
    if (owners.get(card) !== owner) details.open = false;
    owners.set(card, owner);
    details.hidden = !saved.length;
    details.querySelector('summary').textContent = 'Favourites (' + saved.length + ')';
    details.querySelector('ul').replaceChildren(...saved.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = 'Remove';
      remove.onclick = () => toggle(text);
      item.append(remove);
      return item;
    }));
  }

  function refresh(force = false) {
    const now = new Date();
    const hour = now.getHours();
    const slot = hour < 5 || hour >= 22 ? 3 : hour < 12 ? 0 : hour < 17 ? 1 : 2;
    const date = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000;
    if (day !== date || period !== slot) {
      day = date;
      period = slot;
      index = date % periods[slot][2].length;
    } else if (!force) return;
    render(login);
    render(home);
  }

  for (const card of [login, home]) {
    card.append(document.querySelector('#dailyQuoteTemplate').content.cloneNode(true));
    card.querySelector('[data-next]').onclick = () => {
      index = (index + 1) % periods[period][2].length;
      refresh(true);
    };
  }
  refresh();
  new MutationObserver(() => render(home)).observe(document.querySelector('#todayPlanTarget'), {childList:true});
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(true); });
  setInterval(refresh, 30000);
})();
