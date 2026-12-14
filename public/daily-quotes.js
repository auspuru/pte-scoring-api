(() => {
  'use strict';
  const periods = [
    ['morning', 'Good morning', [
      'Imagine calling someone you love and saying, “I got the score.” That’s why you’re here.',
      'You can start before you feel brave. Sometimes courage comes halfway through the first sentence.',
      'Yesterday’s score has no say in what you can learn today.',
      'Somewhere in your future is a conversation in English that feels effortless. You’re building it now.',
      'You already know how to do hard things. You’re learning to do them in another language.',
      'The first time you tried, you had a dream. Today you have experience, too.',
      'You’ve had mornings when you doubted yourself before. Look how far you came anyway.'
    ]],
    ['afternoon', 'Good afternoon', [
      'A difficult mock test can shake your confidence. It can’t take away what you’ve learned.',
      'You’re allowed to be proud of how far you’ve come while you’re still aiming higher.',
      'Your accent tells a story. You’ve found your voice in more than one language.',
      'That moment when you hear a mistake and correct it yourself? That’s progress you can hear.',
      'Someone else reaching their goal today leaves just as much room for you to reach yours.',
      'A pause, a stumble, a forgotten word. You can still finish strong.',
      'Every word you use without thinking was once a word you had to learn.'
    ]],
    ['evening', 'Good evening', [
      'After a long day, you still made time for your dream. Give yourself credit for that.',
      'One day, the story of how you got there will include evenings like this.',
      'Maybe nobody saw how hard you tried today. You did. Let that count.',
      'Think of the first recording you were nervous to make. Now think of all the times you pressed record again.',
      'The score you want matters. So does the courage it took to come back after the one you got.',
      'Some wins are quiet. Tonight, yours might be believing in yourself enough to try again.',
      'Behind that target score is a life you can picture. Tonight you made time for it.'
    ]],
    ['night', 'Time to unwind', [
      'You can put the day down now. Your dream will still be there in the morning.',
      'A hard day deserves a kind ending. You’re still learning, and you’re still in this.',
      'You’ve come too far to let one tired evening tell you what you’re capable of.',
      'Even on a day when your score stood still, you may have found the courage to speak up.',
      'You deserve the same kindness you’d give a friend who was trying this hard.',
      'Close your eyes and picture the smile on your face when you say, “I did it.”',
      'You can rest tonight and still be ambitious. Both belong in the life you’re building.'
    ]]
  ];
  // Favourites are stored as text. Keep retired lines available only to their original savers.
  const catalogue = new Set([
    ...periods.flatMap(period => period[2]),
    'Start with one sentence. Give yourself something to improve.',
    'Your first draft has one job. Get the idea onto the page.',
    'Give a difficult question another try with fresh eyes.',
    'Five minutes is enough time to learn one new phrase.',
    'Read it aloud. Your ears may catch what your eyes missed.',
    'Pick one tricky word and make it yours in a sentence.',
    'Think of a question you once found difficult. That’s where progress shows.',
    'One thoughtful correction is a good way to end the day.',
    'Try yesterday’s question again. Notice what feels easier.',
    'Leave one small goal for tomorrow, then close the book.',
    'Rest is part of learning, too.',
    'A good night’s sleep can help today’s lessons stick.'
  ]);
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
      if (Array.isArray(stored)) return stored.filter(q => catalogue.has(q));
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
