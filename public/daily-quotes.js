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
      'You’ve had mornings when you doubted yourself before. Look how far you came anyway.',
      'The day you finally feel ready may begin exactly like this one.',
      'Your dream was worth the first try. It’s worth this one too.',
      'The alarm went off and you chose yourself. That’s a strong start.',
      'There’s a first day for everything, even believing you can do it.',
      'You get to bring everything you’ve learned into this fresh start.',
      'A little nervous? That’s how plenty of brave mornings begin.',
      'One day you’ll walk into a room you once only imagined studying in.',
      'Before the world asks anything of you, you’ve made time for your future.',
      'The voice in your headphones belongs to someone who keeps trying. I’m rooting for them.',
      'There’s room in this morning for a lovely surprise about what you can do.',
      'You once dreamed of the skills you woke up with today.',
      'It takes guts to be a beginner again. Give yourself some credit.',
      'Even a shaky “I’ll try” can change the course of a year.',
      'Your next opportunity might begin with a word you’re still learning to say.',
      'A fresh start can happen on an ordinary morning with a cup of tea.',
      'Picture your name on that offer letter. Let yourself want it.',
      'The first person who needs to believe in your next attempt is allowed to feel nervous.',
      'You can miss a week and still make today count.',
      'One morning you’ll realise English is the language you just made a joke in.',
      'Today you get another chance to surprise yourself.',
      'There’s a whole life on the other side of the application you’re working towards.',
      'You’re building the courage to raise your hand in a room full of strangers.',
      'You chose a goal big enough to change your plans. That takes imagination.',
      'The best thing about a new attempt is that you know more going in.',
      'One day you might be the person a nervous new student asks for advice.',
      'Starting again is a skill. You’re getting good at it.',
      'You can be scared of the microphone and still have something wonderful to say.',
      'There’s no age limit on the thrill of discovering what you can do.',
      'That quiet promise you made to yourself has brought you all the way here.',
      'You have a say in how this story goes. You’re here this morning.',
      'Think of the people who light up when you tell them your plans. They see something in you.',
      'Your future classmates haven’t met you yet. Imagine what you’ll teach each other.',
      'A dream feels different the morning you start making time for it.',
      'You’re allowed to be excited about an exam you’re also nervous about.',
      'A slow start leaves plenty of day for a breakthrough.',
      'If you’ve been waiting for a sign that you can begin again, here it is.',
      'There was a time when even reading this in English would have felt like a victory.',
      'The courage you find this morning can travel with you into the exam room.',
      'You woke up with a goal that still matters to you. That’s a good reason to begin.',
      'A year from now, this ordinary morning might mean a great deal to you.',
      'You can carry a little doubt and a lot of determination at the same time.',
      'Some dreams begin with a packed suitcase. Others begin at a kitchen table like this.',
      'Your ideas deserve to be heard in every language you choose to speak.'
    ]],
    ['afternoon', 'Good afternoon', [
      'A difficult mock test can shake your confidence. It can’t take away what you’ve learned.',
      'You’re allowed to be proud of how far you’ve come while you’re still aiming higher.',
      'Your accent tells a story. You’ve found your voice in more than one language.',
      'That moment when you hear a mistake and correct it yourself? That’s progress you can hear.',
      'Someone else reaching their goal today leaves just as much room for you to reach yours.',
      'A pause, a stumble, a forgotten word. You can still finish strong.',
      'Every word you use without thinking was once a word you had to learn.',
      'One wrong answer can’t erase the hundred things you’ve learned along the way.',
      'There’s a special kind of confidence in getting stuck and finding your own way out.',
      'A few points short can hurt. You’re allowed to feel that and still believe in your goal.',
      'That word came to you a little quicker today. Somewhere, practice paid off.',
      'You’re learning to think on your feet in another language. That’s an incredible skill.',
      'A rough start to the day can still lead to a brilliant afternoon.',
      'You have more to offer than a score report could ever fit on one page.',
      'You can lose your place in a sentence without losing your chance.',
      'Three tries ago you wanted to give up. Now you’re curious about the answer.',
      'Even fluent speakers sometimes stop and say, “Let me try that again.”',
      'Remember when every word in that paragraph needed a translation? Look at you now.',
      'You can admire someone else’s English and feel proud of your own.',
      'The seconds after a mistake are yours. You still get to choose what happens next.',
      'One of the bravest sounds in a classroom is “Could you explain that again?”',
      'A ten-minute break between shifts can hold a surprisingly big dream.',
      'Every time you find another way to say it, your English gets a little more flexible.',
      'Your knowledge can grow for weeks before the numbers catch up.',
      'Even your favourite song in English used to sound like a blur. Now you sing along.',
      'Somewhere between “I know this word” and “I just used it” is a lot of quiet work.',
      'You deserve to take up space in the conversation, even while you’re finding the words.',
      'A difficult question is a small part of a much bigger story about you.',
      'You don’t have to beat your best score today to be getting better.',
      'The person who wrote that first essay would love to see what you can write now.',
      'There’s real strength in asking for help with something you care about.',
      'Your mind is making connections across languages. Give it time to amaze you.',
      'A busy day and a big ambition can share the same lunch break.',
      'Catching the main idea even when you miss a word is a victory worth noticing.',
      'It takes courage to listen to your own recording. It takes curiosity to play it twice.',
      'Today’s toughest question might be the one you explain to a friend next week.',
      'The timer measures seconds. It can’t measure how much courage it took to begin.',
      'When you keep speaking after a stumble, you learn something a perfect take can’t teach.',
      'Some progress sounds like a shorter silence before your answer.',
      'Your point of view is worth sharing, even if you’re still working on the grammar.',
      'It’s okay to need more time than you planned. The goal is still yours.',
      'You’ve figured out difficult things before. That experience belongs to you here, too.',
      'A score can stay the same while your fear of the test gets smaller.',
      'The first time you understand the whole recording, all those replays make sense.',
      'You can change your approach without giving up on your dream.',
      'A little confidence often arrives disguised as “Hang on, I know this one.”',
      'The most useful mistake of your week might be the one you just made.',
      'One tough section is allowed to stay behind you when the next one starts.',
      'The right word will sometimes come late. Be proud that you kept the conversation going.',
      'Being willing to sound imperfect gives your voice room to grow.'
    ]],
    ['evening', 'Good evening', [
      'After a long day, you still made time for your dream. Give yourself credit for that.',
      'One day, the story of how you got there will include evenings like this.',
      'Maybe nobody saw how hard you tried today. You did. Let that count.',
      'Think of the first recording you were nervous to make. Now think of all the times you pressed record again.',
      'The score you want matters. So does the courage it took to come back after the one you got.',
      'Some wins are quiet. Tonight, yours might be believing in yourself enough to try again.',
      'Behind that target score is a life you can picture. Tonight you made time for it.',
      'The work you did after work deserves a little applause.',
      'You could have left this dream for another day. You made room for it tonight.',
      'Some evenings, getting as far as this screen takes real determination.',
      'The people who believe in you would be proud to see you here tonight.',
      'Today you gave your future a little of your time. That’s a generous thing to do.',
      'It’s a good feeling when something that used to scare you starts to feel familiar.',
      'A long shift can leave you tired and still leave your ambition very much alive.',
      'There’s a kind of pride that comes from keeping a promise nobody else heard you make.',
      'The day you get that result, you’ll remember what it took to keep going.',
      'Even if today went sideways, you get to decide how it ends.',
      'That first conversation you finish without rehearsing will be worth a lot of evenings like this.',
      'You’ve been carrying responsibilities other people never see. Your effort deserves recognition.',
      'Some of the biggest changes in a life happen quietly after dinner.',
      'You’re giving someone a reason to believe they can go back to studying too.',
      'Imagine telling your younger self what you’re brave enough to attempt now.',
      'One day you’ll tell someone, “I struggled with that too,” and they’ll feel less alone.',
      'A missed target can hurt for a while. Your reasons for trying can last much longer.',
      'The courage to look at feedback is easy to overlook. You deserve credit for it.',
      'There’s a difference between where you are and where you started. You made that difference.',
      'It’s possible to feel disappointed in a result and deeply proud of your effort.',
      'Today you found words for an idea that used to stay in your head.',
      'A few quiet minutes at this desk can mean a lot when the whole day belonged to everyone else.',
      'If you learned one thing that made you smile today, that’s worth remembering.',
      'You’re allowed to celebrate the halfway point. You worked to get here.',
      'The version of you who first booked the test would be glad you kept going.',
      'Tonight’s little victory might be a sentence you finally said the way you meant it.',
      'You know how much it took to come back. That makes you the best person to cheer yourself on.',
      'The work behind a confident voice often happens in an empty room.',
      'Imagine the relief of sending that message home. “I did it.”',
      'Your last attempt taught you things you get to keep for the next one.',
      'A steady voice in the exam room can begin as a nervous whisper at home.',
      'You found time in a crowded day for something that matters. That’s commitment.',
      'A goal can feel far away until you look back at how much ground you’ve covered.',
      'You’ve earned the right to say, “That was hard, and I’m proud of myself.”',
      'There’s courage in opening the results. There’s hope in opening this page again.',
      'Some days you build skill. Other days you find out how determined you are.',
      'Your family might see a laptop open after dinner. You see a future taking shape.',
      'You didn’t know how you’d fit it all in today. Somehow, here you are.',
      'Another evening, another reason to trust yourself when you say, “I’ll keep going.”',
      'You’re becoming someone who can walk into a test room and recognise the challenge.',
      'That look of surprise when you get it right on the first try? You earned it.',
      'Evening is a good time to remember how many firsts you’ve already had.',
      'It’s your dream, and you’re still choosing it. That means something.'
    ]],
    ['night', 'Time to unwind', [
      'You can put the day down now. Your dream will still be there in the morning.',
      'A hard day deserves a kind ending. You’re still learning, and you’re still in this.',
      'You’ve come too far to let one tired evening tell you what you’re capable of.',
      'Even on a day when your score stood still, you may have found the courage to speak up.',
      'You deserve the same kindness you’d give a friend who was trying this hard.',
      'Close your eyes and picture the smile on your face when you say, “I did it.”',
      'You can rest tonight and still be ambitious. Both belong in the life you’re building.',
      'You can leave a question unanswered tonight and wake up curious tomorrow.',
      'It’s hard to see your own progress when you’re tired. Give it another look in the morning.',
      'Your worth was never waiting for a score to arrive.',
      'A little sleep can put a difficult paragraph back into perspective.',
      'It’s okay to end the day proud of how you handled a setback.',
      'You have permission to feel hopeful before you have proof.',
      'There’s more to you than the hardest five minutes of today’s test.',
      'Your next attempt gets the benefit of everything you learned tonight.',
      'You’ve been brave in ways a results page will never show.',
      'The life you’re working towards has room for peaceful nights too.',
      'You’re still the person who dared to dream this big, even on the nights you feel small.',
      'Tomorrow you’ll know a little more than you did when you woke up today.',
      'You can stop for the night without breaking the promise you made to yourself.',
      'Some answers come more easily after you’ve given your mind a chance to rest.',
      'The person you’re becoming deserves your patience tonight.',
      'A late start in life can still lead to a future you love.',
      'You can miss home and feel excited about where you’re going at the same time.',
      'A score you’re waiting for can’t change the work you’ve already done.',
      'It took courage to try something you couldn’t be sure of. Sleep proud of that.',
      'One day this exam will be a memory you share with someone just starting out.',
      'Tonight, let the last voice you hear be the one that says, “I’m on your side.”',
      'A tired mind can make a small setback feel enormous. Morning may tell a gentler story.',
      'You don’t owe the clock another hour to prove that you care.',
      'There’s still time to become the person you pictured when you began.',
      'Every page you struggled through has taught you something about staying with a challenge.',
      'Even if you need another attempt, all that practice comes with you.',
      'You’ve given today what you could. Tomorrow gets a rested version of you.',
      'That feeling of relief after a hard exam is worth imagining tonight.',
      'You can be a work in progress and someone worth looking up to.',
      'Tonight’s silence is a good place to hear how far your own voice has come.',
      'The people who love you will still be glad to hear your voice, whatever the result.',
      'A dream can survive a bad day, a missed deadline and a change of plan.',
      'You did something today that once felt out of reach. Let that sink in.',
      'You can set down the worry for a few hours. Your plans will keep.',
      'You’re allowed to fall asleep thinking about what went right.',
      'Learning a language takes thousands of small acts of courage. You added to them today.',
      'The evening ends. The things you learned stay with you.',
      'Some nights the bravest thing you can say is “I’ll try again tomorrow.”',
      'There’s no deadline for feeling proud of yourself. Tonight is a good time.',
      'You’ve made it through every anxious night before an exam so far. You can handle this one.',
      'A quiet mind is a gift you can give yourself before a big day.',
      'That dream of yours deserves a well-rested person to chase it.',
      'Whatever tomorrow’s score says, you’ll still have choices, people who care and a way forward.'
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
