(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SpeakingSample = factory();
})(typeof globalThis === 'undefined' ? this : globalThis, function () {
  'use strict';

  const boilerplate = /^The given image provides (?:the )?(?:detailed )?information about ([^.]+)\.\s+/i;
  const focus = /\b(?:highest|lowest|largest|smallest|more than|less than|rather than|compared with|in contrast|whereas|while|followed by|increased|decreased|rose|fell|peaked|declined|remained stable|doubled|twice|first|next|finally|from|to)\b|\b\d+(?:[.,]\d+)*(?:\s?(?:%|percent\b|per cent\b))?/gi;
  const priority = /^(?:first|next)$/i;
  const examples = new Map([
    ['The chart compares average rainfall in inches in four cities. New York has the highest rainfall at 47.25 inches, followed by Dallas at 33.70. Honolulu records 22.02 inches, while Phoenix has the lowest at 7.66.',
      ['Average rainfall varies widely across the four cities. ', ['New York', ' leads at ', '47.25 inches'], ', followed by Dallas at 33.70. Honolulu is lower at 22.02, while ', ['Phoenix', ' trails at just ', '7.66 inches'], '. So the biggest contrast is between New York and Phoenix.']],
    ['The illustration contrasts correct and incorrect hand positions at a keyboard. The correct examples show straighter wrists, while the wrong examples show wrists bent upward or sideways.',
      ['The illustration compares two ways of placing your hands at a keyboard. The correct examples keep the ', ['wrists straighter'], ', while the incorrect examples show them ', ['bent upward or sideways'], '. The main difference is the ', ['angle of the wrist'], '.']]
  ]);

  const spokenExamples = new Map([
  [
    "The lecture recommends an evidence-based approach to reducing cafeteria food waste. Staff should distinguish preparation waste from plate waste and collect data over several weeks. Better forecasting can reduce overproduction, while smaller serving options may help customers waste less. Any redistribution must remain safe. The speaker concludes that targeted trials, clear communication and follow-up measurements are needed to identify changes that work over time.",
    [
      "The lecture explains how to reduce cafeteria food waste. Staff should ",
      "measure waste first",
      " because food lost during preparation and food left on plates need different solutions. ",
      "Better forecasting",
      " can cut overproduction, while ",
      "smaller portions",
      " can reduce plate waste. Staff can run a small trial and ",
      "measure again",
      " to see whether it works. Any surplus they redistribute still has to meet food safety requirements."
    ]
  ],
  [
    "The three students discuss extending library opening hours. Maya supports later access because students with jobs or noisy accommodation need a quiet place to study. Ben agrees there may be demand, but questions the cost of keeping the whole building open. He suggests a smaller area with controlled access, clear rules and a six-week trial. Clara adds that safe travel is equally important, since the last bus leaves before midnight, and proposes checking shuttle options and accessibility. Maya accepts the smaller-area idea because she mainly needs a desk and internet, not a borrowing service. The discussion therefore moves from a general request for longer hours towards a more practical proposal: survey students, trial a limited study space and consider transport before expanding the service.",
    [
      "The students discuss whether the library should ",
      "stay open later",
      ". Maya wants a quiet place to study after work. Ben understands the need but worries about cost, so he proposes a ",
      "smaller study area with card access",
      " and a six-week trial. Maya accepts that because she mainly needs a desk and internet. Clara adds that later opening only helps if students can ",
      "get home safely",
      ", so she suggests checking shuttle options and accessibility. Their ideas point to one proposal: ",
      "survey demand",
      ", trial a smaller space, and plan transport before expanding."
    ]
  ],
  [
    "Excuse me, could I ask about the feedback on my assignment? You mentioned that my argument needs stronger evidence, and I would like to understand how to improve it. Is there a particular claim that needs more support, or should I use a different type of source? If you have time, could we look at one paragraph together? Otherwise, I would be happy to bring it to your next consultation session.",
    [
      "Excuse me, could I ask about the feedback on my assignment? You said my argument needs ",
      "stronger evidence",
      ". Could you show me ",
      "which claim needs more support",
      ", or suggest the type of source I should look for? If you have a moment, could we ",
      "look at one paragraph together",
      "? If you’re busy, I can bring it to your ",
      "next consultation",
      "."
    ]
  ]
]);
  const tips = {
    di:'Link the main pattern to a useful comparison or detail.',
    rl:'Connect the main idea to a reason, example or result.',
    sgd:'Link the speakers’ views by showing where they agree, differ or build on each other.',
    rts:'Make your request clear, explain why it matters and suggest a next step.'
  };
  const cues = {
    rl:/\b(?:because|as a result|therefore|for example|which means|leads? to|helps? reduce|can prevent|before|after|rather than|whereas|while)\b/gi,
    sgd:/\b(?:agrees?|agreed|disagrees?|supports?|suggests?|proposes?|worries|concern|in contrast|on the other hand|whereas|while|because|instead|compromise)\b/gi,
    rts:/\b(?:could you [^,.?!]{3,40}|would you [^,.?!]{3,40}|I need [^,.?!]{3,40}|I can [^,.?!]{3,36}|could we [^,.?!]{3,36}|if you [^,.?!]{3,30})/gi
  };
  const supports = type => Object.hasOwn(tips, type);

  function guidance(highlighted, type) {
    return ' <small>' + (highlighted ? 'Stress the bold words lightly. ' : '') +
      tips[type] + ' Pause briefly between ideas.</small>';
  }

  function render(sample, escape, type = 'di') {
    const original = String(sample ?? '').trim();
    if (!supports(type) || !original) return escape(sample);
    const spokenExample = spokenExamples.get(original);
    if (spokenExample) return spokenExample.map((part,index) => index % 2 ? '<strong>' + escape(part) + '</strong>' : escape(part)).join('') + guidance(true, type);
    const example = type === 'di' && examples.get(original.replace(boilerplate, ''));
    if (example) return example.map(part => Array.isArray(part)
      ? part.map((word, index) => index % 2 ? escape(word) : '<strong>' + escape(word) + '</strong>').join('')
      : escape(part)).join('') + guidance(true, type);
    const spoken = type === 'di' ? original.replace(boilerplate, 'The image shows $1. ') : original;
    if (!spoken) return escape(sample);
    // Use the original character offsets, including decimal points in chart values.
    const candidates = [...spoken.matchAll(cues[type] || focus)].filter(match => !/^(from|to)$/i.test(match[0]));
    const selected = candidates.filter(match => !priority.test(match[0])).slice(0, 8);
    const highlights = selected.length ? selected : candidates.slice(0, 3);
    let end = 0;
    let html = '';
    for (const match of highlights) {
      html += escape(spoken.slice(end, match.index)) + '<strong>' + escape(match[0]) + '</strong>';
      end = match.index + match[0].length;
    }
    html += escape(spoken.slice(end));
    return html + guidance(highlights.length > 0, type);
  }

  const weakStress = /\b(?:flat(?:tened)?(?: delivery| intonation| pitch| stress| emphasis)|(?:weak|missing|little|less|insufficient|reduced|no|lacked|needed more)\s+(?:word |sentence |clear )?(?:stress|emphasis|prominence)|(?:stress|emphasis|prominence)\s+(?:was |is )?(?:weak|missing|reduced|flat)|(?:too flat|fell flat|not stressed|not emphasised|not emphasized|did not stand out|did not emphasise|did not emphasize))\b/i;

  function stressCue(evidence, escape) {
    for (const entry of evidence || []) {
      // Full Mock already publishes timestamped evidence as a formatted string.
      const match = typeof entry === 'string' && entry.match(/^Score impact · (\d+(?:\.\d+)?)–\d+(?:\.\d+)?s · “([^”]+)” · (.+)$/);
      const row = match ? {kind:'score-impact',start:Number(match[1]),phrase:match[2],observation:match[3]} : entry;
      if (row?.kind !== 'score-impact' || !Number.isFinite(row.start) || row.start < 0 ||
          typeof row.phrase !== 'string' || !row.phrase.trim() || /\[.*?\]/.test(row.phrase)) continue;
      const comment = [row.observation, row.impact].filter(Boolean).join(' ');
      if (!weakStress.test(comment)) continue;
      const mentioned = [...comment.matchAll(/“([^”]+)”|"([^"]+)"/g)]
        .map(parts => parts[1] || parts[2])
        .find(words => row.phrase.toLowerCase().includes(words.toLowerCase()));
      return '<p><strong>Words to emphasise</strong> · ' + escape(row.start.toFixed(1)) +
        ' seconds. Try a little more stress ' + (mentioned ? 'on ' : 'on the key words in ') +
        '“<strong>' + escape(mentioned || row.phrase) + '</strong>”.</p>';
    }
    return '';
  }

  function imageFeedback(value, escape) {
    const strength = value.strength;
    return (strength ? '<h5>What worked</h5><blockquote>“' + escape(strength.quote) + '”</blockquote><p>' + escape(strength.why) + '</p>' : '')
      + value.changes.map(change => '<h5>Try saying</h5><blockquote>“' + escape(change.quote) + '”</blockquote><p>' + escape(change.rewrite) + '</p><p>' + escape(change.why) + '</p>').join('')
      + '<h5>Try next</h5><p>' + escape(value.nextTry) + '</p>'
      + (value.tip ? '<p>' + escape(value.tip) + '</p>' : '')
      + '<details><summary>Your improved response</summary><p>' + escape(value.revisedResponse) + '</p></details>';
  }

  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const safePlayerId = value => typeof value === 'string' && /^[a-z][a-z0-9_-]*$/i.test(value);
  const validRange = (start,end) => Number.isFinite(start) && Number.isFinite(end) && start>=0 && end>start && end<=130;

  function replayLink(playerId,start,end,label) {
    if (!validRange(start,end)) return '';
    const time=start.toFixed(2)+'–'+end.toFixed(2)+'s';
    return safePlayerId(playerId)
      ? '<a href="#'+playerId+'" data-speaking-replay="'+playerId+'" data-start="'+start+'" data-end="'+end+'">'+escapeHtml(label||'Replay '+time)+'</a>'
      : '<strong>'+time+'</strong>';
  }

  const boundPlayers=new WeakSet(), activeClips=new WeakMap(), replayRequests=new WeakMap();
  function waitForMedia(audio,eventName) {
    return new Promise((resolve,reject)=>{
      let timer;
      const done=error=>{
        clearTimeout(timer);audio.removeEventListener(eventName,ready);audio.removeEventListener('error',failed);
        error?reject(error):resolve();
      };
      const ready=()=>done(),failed=()=>done(Error('Recording could not be loaded'));
      audio.addEventListener(eventName,ready);audio.addEventListener('error',failed);
      timer=setTimeout(()=>done(Error('Recording seek timed out')),8000);
    });
  }
  function preferredVoice(voices,locale) {
    const key = locale.toLowerCase().replace('_','-');
    const matches = voices.filter(v => v.lang.toLowerCase().replace('_','-') === key);
    // Keep offline speech local. Voice quality metadata varies by platform.
    const local = matches.filter(v => v.localService);
    const pool = local.length ? local : matches;
    return pool.find(v => /\b(premium|enhanced|natural|neural)\b/i.test(v.name))
      || pool.find(v => !/\b(compact|espeak|basic)\b/i.test(v.name))
      || pool[0];
  }

  const accentNames = {
    'en-US':'American English', 'en-AU':'Australian English', 'en-GB':'British English',
    'en-CA':'Canadian English', 'en-IN':'Indian English', 'en-ZA':'South African English',
    'en-NZ':'New Zealand English', 'en-IE':'Irish English', 'en-NG':'Nigerian English',
    'en-KE':'Kenyan English', 'en-HK':'Hong Kong English', 'en-SG':'Singapore English'
  };
  const scheduleClips = {'en-US':'us', 'en-AU':'au', 'en-GB':'uk'};
  const wordPattern = /^[a-z]+(?:['’–-][a-z]+)*$/i;
  const referencePlayers = new WeakMap();

  function wordReference(word) {
    if (typeof word !== 'string' || word.length > 60 || !wordPattern.test(word)) return '';
    const text = escapeHtml(word);
    const recorded = word.toLowerCase() === 'schedule';
    return '<div class="speaking-word-reference" data-speaking-word="'+text+'">'
      + '<button type="button" class="portal-button speaking-word-play" data-speaking-accent="en-US" aria-label="Play '+text+' in American English">▶ '+text+'</button>'
      + '<span class="speaking-word-status" role="status"></span>'
      + '<details class="speaking-accent-options"><summary>Compare English accents</summary>'
      + '<label>English accent <select aria-label="English accent for '+text+'">'
      + Object.entries(accentNames).map(([locale,label]) => '<option value="'+locale+'">'+label+'</option>').join('')
      + '</select></label> <button type="button" class="portal-button" data-speaking-accent="selected">Listen</button>'
      + '<p>For words without a recording, playback uses an English voice available on your device.</p>'
      + (recorded?'<details><summary>Recording credits</summary><p>Wikimedia Commons recordings. American English by Dvortygirl (CC BY-SA 3.0), Australian English by Commander Keane (CC BY-SA 4.0), and British English by Soundguys (CC BY-SA 4.0).</p></details>':'')
      + '</details></div>';
  }

  function stopWordReference(root) {
    referencePlayers.get(root)?.stop();
    referencePlayers.delete(root);
  }

  function playWordReference(root, button) {
    const panel = button.closest('[data-speaking-word]');
    const word = panel?.dataset.speakingWord;
    const locale = button.dataset.speakingAccent === 'selected'
      ? panel?.querySelector('select')?.value : button.dataset.speakingAccent;
    const status = panel?.querySelector('[role="status"]');
    if (!status || !word || word.length > 60 || !wordPattern.test(word) || !Object.hasOwn(accentNames,locale)) return;
    const view = root.ownerDocument.defaultView;
    const synthesizer = view?.speechSynthesis;
    const name = accentNames[locale];
    const file = word.toLowerCase() === 'schedule' && scheduleClips[locale];
    stopWordReference(root);
    replayRequests.delete(root);
    for (const audio of root.querySelectorAll('audio')) if (audio.paused === false) audio.pause();
    let active = true;
    const ready = () => { if (active && status.isConnected) status.textContent = 'Playing '+name+(file?'.':' device voice.'); };
    const ended = () => { if (active) status.textContent = ''; };
    const failed = () => { if (active) status.textContent = name+' audio is unavailable for this word on this device.'; };
    if (file && view?.Audio) {
      const audio = new view.Audio('/pronunciation-audio/schedule-'+file+'.ogg');
      referencePlayers.set(root,{stop(){ active = false; audio.pause(); status.textContent=''; }});
      audio.addEventListener('ended',ended,{once:true});
      audio.play().then(ready,failed);
      return;
    }
    const voices = synthesizer?.getVoices().filter(voice => voice.lang.replace('_','-').toLowerCase() === locale.toLowerCase()) || [];
    const voice = ['en-IN','en-ZA'].includes(locale) ? preferredVoice(voices,locale) : voices.find(item => item.localService) || voices[0];
    if (!voice || !view.SpeechSynthesisUtterance) { failed(); return; }
    const utterance = new view.SpeechSynthesisUtterance(word);
    utterance.lang = locale;
    utterance.voice = voice;
    utterance.onstart = ready;
    utterance.onend = ended;
    utterance.onerror = failed;
    referencePlayers.set(root,{stop(){ active = false; synthesizer.cancel(); status.textContent=''; }});
    status.textContent = 'Loading '+name+' device voice…';
    synthesizer.speak(utterance);
  }

  function bindReplay(root,{resolveAudio}={}) {
    if (!root?.addEventListener || boundPlayers.has(root)) return;
    boundPlayers.add(root);
    root.addEventListener('click',async event=>{
      const word=event.target.closest?.('button[data-speaking-accent]');
      if (word && root.contains(word)) { playWordReference(root,word); return; }
      const link=event.target.closest?.('a[data-speaking-replay]');
      if (!link || !root.contains(link)) return;
      event.preventDefault();
      stopWordReference(root);
      const playerId=link.dataset.speakingReplay,start=Number(link.dataset.start),end=Number(link.dataset.end);
      if (!safePlayerId(playerId)||!validRange(start,end)) return;
      const container=root.querySelector('#'+playerId),ticket={};
      replayRequests.set(root,ticket);
      let audio,finish;
      const current=()=>replayRequests.get(root)===ticket&&link.isConnected&&audio?.isConnected&&root.contains(audio)&&root.querySelector('#'+playerId)?.contains(audio);
      try {
        audio=container?.querySelector('audio');
        if (!audio&&resolveAudio) audio=await resolveAudio(playerId);
        if (!current()) return;
        activeClips.get(audio)?.();
        if(audio.paused===false)audio.pause();
        if(typeof audio.readyState==='number'&&audio.readyState<1)await waitForMedia(audio,'loadedmetadata');
        if(!current())return;
        if(Number.isFinite(audio.duration)&&start>=audio.duration)return;
        // Very short word timings can omit audible consonants. Add a small
        // amount of context, without moving the displayed evidence timestamp.
        const short=end-start<.35;
        const clipStart=short?Math.max(0,start-.2):start;
        const clipEnd=Math.min(short?end+.25:end,Number.isFinite(audio.duration)?audio.duration:Infinity);
        audio.currentTime=clipStart;
        if(audio.seeking)await waitForMedia(audio,'seeked');
        if(!current())return;
        finish=()=>{
          audio.removeEventListener('pause',finish);audio.removeEventListener('timeupdate',stopAtEnd);
          if(activeClips.get(audio)===finish)activeClips.delete(audio);
        };
        const stopAtEnd=()=>{if(audio.currentTime>=clipEnd){finish();audio.pause();}};
        audio.addEventListener('pause',finish);
        audio.addEventListener('timeupdate',stopAtEnd);
        activeClips.set(audio,finish);
        await audio.play();
      } catch {
        if(finish&&activeClips.get(audio)===finish)finish();
        if(replayRequests.get(root)===ticket&&link.isConnected)root.querySelector('#'+playerId)?.scrollIntoView?.({block:'nearest'});
      }
    });
  }

  function contentMark(score, maximum) {
    const valid=Number.isFinite(score)&&Number.isFinite(maximum)&&maximum>0&&score>=0&&score<=maximum;
    return {score:valid?Math.round(score/maximum*60)/10:null,maximum:6};
  }

  function deliveryMark(trait) {
    return trait?.score90===undefined ? trait : {...trait,score:trait.score90,maximum:90,descriptor:undefined};
  }

  function deliveryFeedback(label,trait,{playerId}={}) {
    const evidence=Array.isArray(trait?.evidence)?trait.evidence:[];
    const strength=evidence.find(row=>row?.kind==='strength');
    const issues=evidence.filter(row=>row?.kind==='score-impact');
    const cues=evidence.filter(row=>row?.kind==='practice-cue').slice(0,3);
    const show=row=>{
      const word = label==='Pronunciation' && row.kind==='practice-cue' && wordReference(row.phrase);
      return '<div class="speaking-feedback-evidence">'+replayLink(playerId,row.start,row.end)
        +(word || (row.phrase?' <mark>'+escapeHtml(row.phrase)+'</mark>':''))
        +(row.observation||row.impact?' <span>'+escapeHtml([row.observation,row.impact].filter(Boolean).join(' '))+'</span>':'')+'</div>';
    };
    const displayed=deliveryMark(trait);
    const mark=displayed?.reason||displayed?.descriptor;
    const step=trait?.coaching||trait?.nextStep;
    const low=Number.isFinite(displayed?.score)&&displayed.score<(displayed.maximum??5);
    return '<h4>'+escapeHtml(label)+'</h4>'
      +(strength?'<h5>What worked</h5>'+show(strength)+(trait.reason&&!issues.length?'<p>'+escapeHtml(trait.reason)+'</p>':''):'')
      +(issues.length?'<h5>Where you lost marks</h5>'+(mark?'<p>'+escapeHtml(mark)+'</p>':'')+issues.map(show).join('')+stressCue(evidence,escapeHtml)
        :!strength&&mark?'<h5>About this mark</h5><p>'+escapeHtml(mark)+'</p>':'')
      +(cues.length||step?'<h5>'+(low?'What to practise next':'Optional practice')+'</h5>'
        +(cues.length?cues.map(show).join(''):'<p>'+escapeHtml(step)+'</p>'):'');
  }

  return {preferredVoice,render,supports,stressCue,imageFeedback,contentMark,deliveryMark,deliveryFeedback,replayLink,bindReplay};

});
