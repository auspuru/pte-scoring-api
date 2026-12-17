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
    if(type==='di'&&original==='Four people are sitting together at a cafe table. They are smiling and facing one another.'){
      return 'The photograph shows <strong>four people</strong> sitting around a table in a café. They are facing one another, so the focus of the picture is the group and the way they interact. Their <strong>smiles</strong> suggest that they are enjoying the conversation. Overall, the scene conveys a relaxed, friendly atmosphere.'+guidance(true,type);
    }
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

  const wordPattern = /^[a-z]+(?:['’–-][a-z]+)*$/i;
  const referencePlayers = new WeakMap();

  function wordReference(word) {
    if (typeof word !== 'string' || word.length > 60 || !wordPattern.test(word)) return '';
    const text = escapeHtml(word);
    return '<div class="speaking-word-reference" data-speaking-word="'+text+'">'
      + '<button type="button" class="portal-button speaking-word-play" data-speaking-accent="en-US" aria-label="Play '+text+' in American English">▶ '+text+'</button>'
      + '<span class="speaking-word-status" role="status"></span></div>';
  }

  function stopWordReference(root) {
    referencePlayers.get(root)?.stop();
    referencePlayers.delete(root);
  }

  function playWordReference(root, button) {
    const panel = button.closest('[data-speaking-word]');
    const word = panel?.dataset.speakingWord;
    const status=panel?.querySelector('[role="status"]');
    if(!status||!word||!wordPattern.test(word))return;
    stopWordReference(root);
    for(const player of root.querySelectorAll('audio'))player.pause();
    const view=button.ownerDocument.defaultView;
    const stop=view.playModelAudio({word},status,button);
    referencePlayers.set(root,{stop});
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

  // Only use teaching cues already visible in the student's answer review.
  function voicePatterns(review,type){
      const clips=Array.isArray(review.clips)?review.clips:[];
      const patterns=[];
      const add=(title,step)=>patterns.push([title,step]);
      const restart=clips.find(c=>c.cue==='restart');
      const sound=clips.find(c=>c.cue==='sound');
      const pause=clips.find(c=>c.pause==='pause');
      const check=clips.find(c=>c.pause==='check');
      if(restart)add('Reduce restarts',review.fluency);
      else if(clips.some(c=>c.repeat||c.repair))add('Reduce restarts','Check the highlighted words. Say the final idea once.');
      if(clips.some(c=>c.tone==='flat'))add('Vary your tone','Choose one key word and give it a gentle lift.');
      if(type!=='rs'&&pause)add('Separate your ideas','Replay the phrase ending in “'+pause.word+'”. If the idea ends there, pause briefly before continuing.');
      else if(type!=='rs'&&/^You spoke through|^Pause briefly between/.test(review.fluency))add('Separate your ideas',review.fluency);
      if(check)add('Link related words','Listen to the break after “'+check.word+'”. Say the whole phrase in one breath if the words belong together.');
      if(sound)add('Check pronunciation','Replay “'+sound.word+'” slowly. Say it clearly on its own, then repeat the whole phrase.');
      if(/^Your pitch shifts were large/.test(review.pitch))add('Use smaller pitch changes',review.pitch);
      else if(/^Try (bringing out|a gentle rise|a small pitch change)/.test(review.pitch))add('Emphasise key words',review.pitch);
      return patterns;
  }

  function voicePriorities(rows){
    const groups=new Map();
    for(const {label,review,type} of rows){
      if(!review)continue;
      const add=(title,step)=>{
        if(!groups.has(title))groups.set(title,new Map());
        groups.get(title).set(label,step);
      };
      for(const [title,step] of voicePatterns(focusReview(review,type),type))add(title,step);
    }
    const top=[...groups].filter(([,examples])=>examples.size>=2)
      .sort((a,b)=>b[1].size-a[1].size).slice(0,3);
    if(!top.length)return '';
    return '<section class="fm-card sm-practice-step"><h3>'+
      (top.length===3?'Your top 3 improvement priorities':'Your speaking priorities')+
      '</h3><p>Start with the first pattern. Open Answers to replay the example, then record the phrase again.</p><ol>'+
      top.map(([title,examples])=>{
        const [label,step]=examples.entries().next().value;
        return '<li><strong>'+title+'</strong> · '+examples.size+' responses<p>'+escapeHtml(label)+' — '+escapeHtml(step)+'</p></li>';
      }).join('')+'</ol><p><strong>Your next session</strong> · Choose two answers from the first pattern. Replay each phrase and record it twice. Tomorrow, try the same skill on a new question and compare the recordings without reading along.</p></section>';
  }

  const drills = new Map([
    ['ra', ['Read Aloud','Mark the end of each thought in the passage. Read the exact words twice, keeping small words light.','Can you hear where each thought ends without looking at the text?']],
    ['rs', ['Repeat Sentence','Listen once for the action and the final detail. Echo the original words and rhythm in one smooth attempt. A short sentence may need no internal pause.','Did you keep the ending and the original word order?']],
    ['di', ['Describe Image','Choose two features. Give each its own sentence. Keep a figure with its unit and bring out what changes or differs.','Could someone describe the contrast without seeing the image?']],
    ['rl', ['Retell Lecture','State the main point in one sentence. Take a breath, then explain a supporting example in your own words.','Can you tell which idea the example supports?']],
    ['sgd', ['Summarise Group Discussion','Give each speaker a separate thought. Let your voice settle before switching speakers and bring out where their views differ or agree.','Can a listener tell who said what?']],
    ['rts', ['Respond to a Situation','Speak directly to the person. Explain the situation, then give your request or response in a separate sentence. Match your tone to the relationship.','Would the listener know what to do next?']]
  ]);

  function practicePlan(review,type,clips){
    const drill=drills.get(type);
    if(!drill)return '';
    const [task,exercise,check]=drill;
    const strong=clips.find(c=>c.cue==='stress');
    const [first]=voicePatterns(review,type);
    const pause=type==='rs'?-1:clips.findIndex((c,i)=>c.pause==='pause'&&i+1<clips.length);
    const target=pause>=0?pause:clips.findIndex(c=>c.cue==='suggest');
    const excerpt=target<0?[]:clips.slice(Math.max(0,target-5),target+7);
    const model=excerpt.map(c=>{
      const word=escapeHtml(c.word);
      const stress=c.cue==='suggest'||c.cue==='stress';
      return (stress?'<strong>'+word+'</strong>':word)+(c===clips[pause]?' /':'');
    }).join(' ');
    return '<section class="sm-practice-step"><h5>Your '+task+' practice plan</h5>'+
      (strong?'<p><strong>Keep doing this</strong> · You brought out “'+escapeHtml(strong.word)+'”. Listen for that contrast in your next attempt.</p>':'')+
      (first?'<p><strong>Start here</strong> · '+first[0]+' — '+escapeHtml(first[1])+'</p>':'')+
      (model?'<p>Try this part of your transcript</p><blockquote style="overflow-wrap:anywhere">'+model+'</blockquote><p>'+
        (pause>=0?'Pause at / only if the thought ends there. ':'')+
        (excerpt.some(c=>c.cue==='stress'||c.cue==='suggest')?'Give a bold word a little more time or volume if it carries the meaning. Keep nearby words light.':'')+'</p>':'')+
      '<p><strong>Record twice</strong> · '+exercise+' On the second take, change just one thing and keep a comfortable pace.</p>'+
      '<p><strong>Listen without the transcript</strong> · '+check+'</p></section>';
  }
  // Word-level flags do not identify a particular mispronounced sound.
  // Use checked word families only. Unknown spellings get a neutral drill.
  const soundDrills=new Map();
  for(const [words,exercise] of [
    ['phone phones photo photos photograph photography physics physical phrase phrases find five first four food files figure figures','Five fine fish swim fast.'],
    ['write writes writing written wrong wrist wrap road red rain rainfall research researchers rise rose right reading rate rates','Red lorry, yellow lorry.'],
    ['this that these those they their them then there though the than therefore','These days they do that together.'],
    ['think thinks thinking thought three thin third through thousand thirty theory thank thanks','Three thin thieves think.'],
    ['she ship ships share shares show shows shown should sugar sure','She sells shiny shells.'],
    ['sydney south small six seven city cities sentence situation said students study science','Six small snakes slide.'],
    ['light left large lecture library low lower lowest','Little lambs leap lightly.'],
    ['water we wear was were work working one once world word words','We wear warm wool.'],
    ['very view views voice value visitors','Vera visits five villages.'],
    ['paper people price prices public please percent population picture','Peter Piper picked peppers.'],
    ['book blue because big between both bought','Big blue boats bob.'],
    ['ten two time today twenty table topic','Ten tiny turtles turn.'],
    ['day days data different digital describe discussion','Dan digs deep ditches.']
  ])for(const word of words.split(' '))soundDrills.set(word,exercise);
  function articulation(word){
    const key=String(word).toLowerCase().replace(/^[“‘"']+|[”’"'.!?,:;]+$/g,'');
    const twist=soundDrills.get(key);
    if(!twist)return 'Clap once for each syllable of “'+word+'”. Say the word slowly, then repeat the whole phrase twice.';
    return 'Try this tongue twister twice, slowly. “'+twist+'” Now say the highlighted word and its whole phrase. Keep your jaw relaxed.';
  }
  const fixes={
    restart:['Repeated phrase','Say the highlighted part once and keep going.','Take a breath. Say the whole thought twice without starting over.'],
    repeat:['Check this repetition','Listen back. If you repeated this by mistake, say it once.','Plan the next few words silently. Record the sentence again in one go.'],
    repair:['Possible self-correction','If you changed your words here, practise the final version.','Think first, then say the corrected idea once. Keep going after small slips.'],
    flat:['Little pitch change','Let one important word stand out.','Say “I need the BLUE one.” Then say “I NEED the blue one.” Try the same change in your phrase.'],
    swing:['Large pitch changes','Your voice goes up and down sharply here. Try a smaller change.','Say it as if talking to a friend. Stress just one word. Record again and compare.'],
    sound:['Check this word','Listen to the word. Say each part slowly and finish the last sound.',''],
    pause:['Try a short pause','If the idea ends at /, pause there.','Say one thought, take a small breath, then start the next. Try twice.'],
    check:['Check this break','If the words belong together, say them without a break.','Say the two words together three times. Now say the whole sentence.'],
    suggest:['Bring out a key word','If this word carries your main idea, make it slightly longer or louder.','Say the phrase twice. On the second try, keep the other words softer.']
  };
  function phraseDrills(review,type){
    const clips=Array.isArray(review?.clips)?review.clips:[];
    const groups=[];
    for(const [key,[title,fix,exercise]] of Object.entries(fixes)){
      if(type==='rs'&&key==='pause')continue;
      const ranges=[];
      const matches=c=>c.cue===key||c.pause===key||c.tone===key||
        (key==='repeat'&&c.repeat===true)||(key==='repair'&&c.repair===true);
      for(let i=0;i<clips.length;i++){
        if(!matches(clips[i]))continue;
        let last=i;
        if(['flat','swing','repeat','restart','repair'].includes(key))
          while(last+1<clips.length&&matches(clips[last+1])&&last-i<11&&clips[last+1].start-clips[last].end<.5)last++;
        const left=Math.max(0,i-2),right=Math.min(clips.length,last+4);
        const chunk=clips.slice(left,right);
        const parts=chunk.map((c,j)=>({word:c.word,hit:j+left>=i&&j+left<=last}));
        ranges.push({start:chunk[0].start,end:chunk.at(-1).end,parts,word:clips[i].word});
        i=last;
      }
      if(key==='sound'){
        const byDrill=new Map();
        for(const range of ranges){
          const drill=articulation(range.word);
          if(!byDrill.has(drill))byDrill.set(drill,[]);
          byDrill.get(drill).push(range);
        }
        for(const [exercise,examples] of byDrill)groups.push({key,title,fix,exercise,ranges:examples});
      }else if(ranges.length){
        const hint=key==='suggest'&&ideaHints.get(type);
        groups.push(hint?{key,title:hint[1],fix:hint[2],exercise:hint[3],ranges}:{key,title,fix,exercise,ranges});
      }
    }
    return groups;
  }

  function drillCards(review,playerId,type){
    const cards=phraseDrills(review,type).map(({key,title,fix,exercise,ranges})=>{
      const examples=ranges.map(({start,end,parts})=>{
        const words=parts.map(({word,hit})=>hit?'<mark><strong>'+escapeHtml(word)+'</strong></mark>'+(key==='pause'?' /':''):escapeHtml(word));
        return '<p>'+replayLink(playerId,start,end)+' “'+words.join(' ')+'”</p>';
      });
      return '<section style="overflow-wrap:anywhere"><h5>'+title+'</h5>'+examples[0]+
        '<p><strong>Fix</strong> · '+fix+'</p><p><strong>Quick drill</strong> · '+escapeHtml(exercise)+'</p>'+
        (examples.length>1?'<details><summary>More places to check ('+(examples.length-1)+')</summary>'+examples.slice(1).join('')+'</details>':'')+'</section>';
    });
    return cards.length?'<h5>Practise these phrases</h5>'+cards.join(''):'';
  }
  // Display hints only. Never change recorded observations or delivery scores.
  const lightWords=new Set(('i me my mine us we he him his her she its myself yourself themselves ourselves yours any all same another everyone anyone someone something some each own too really so not out up down back now again further rather accordingly uh um yeah okay well a an and or but so as the to of in at on by it its is am are was were be been being do did does can could may might will would should must shall have has had for from into over under after before between through about with without within during then therefore however moreover furthermore also thus hence consequently because while although unless until when where how why what which who whose whom that this these those there here their they them you your our his her she some many more most such very only just often even other each both already still every well certain particularly required given shows showing image information detailed').split(' '));
  const cleanWord=w=>String(w||'').toLowerCase().replace(/[’‘]/g,"'").replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu,'');
  // Only rank measured, under-emphasised words. Topic patterns guide coaching,
  // never grading or whether the student's answer is factually correct.
  const ideaHints=new Map([
    ['di',[/^(?:\d.*|highest|lowest|largest|smallest|rose|fell|increased|decreased|declined|doubled|peaked|stable|above|below|behind|beside|foreground|background|left|right|centre|center|holding|facing)$/,
      'Bring out a key detail or comparison','Choose one figure, change or visible feature that helps the listener picture the image.','Say the detail together with what it describes. Keep the introduction light.']],
    ['rl',[/^(?:causes?|caused|leads?|led|results?|affects?|effects?|reduces?|reduced|increases?|increased|prevents?|improves?|improved|benefits?|risks?|findings?|consequences?)$/,
      'Make the main point stand out','Give the key idea or its result a little more time.','Retell one point and its result in one breath. Stress the result once.']],
    ['sgd',[/^(?:agree[sd]?|disagree[sd]?|support(?:s|ed)?|oppose[sd]?|prefer(?:s|red)?|suggest(?:s|ed)?|concerns?|worries|argue[sd]?|propose[sd]?|compromise)$/,
      'Make the speakers’ views clear','Bring out the opinion or concern that makes this speaker’s view distinct.','Compare two views. Stress the word that changes the meaning in each.']],
    ['rts',[/^(?:refund|replace|replacement|repair|return|extend|extension|reschedule|change|confirm|cancel|rebook|arrange|send|provide|borrow|request|permission|deadline|tomorrow|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday)$/,
      'Make the request clear','Give the action, solution or deadline a little more weight.','Say the request twice. Keep the polite opening light and let the action stand out.']]
  ]);
  const framing=new Set('excuse ago hi hey dear madam sir mr mrs let doing appreciate mind helping point around approximately first second third properly differently ones go get got taking say please okay yes hello hi please thanks thank dear sir madam sorry really actually basically firstly secondly finally overall conclusion conclude according talk talking said says saying tell told speaker speakers person discussion discuss discussed discussing group lecture lecturer student students professor topic chart graph bar pie line table diagram picture photo photograph map represents illustrates depicts provides gives different things thing something regarding related presented mentioned mention going want like need know see seen looking look very much good morning uh um yeah'.split(' '));
  function emphasisTargets(clips,limit=3,type){
    const hint=ideaHints.get(type);
    const ranked=[];
    const selected=new Set(),seen=new Set();
    let phrase=[],previous=-2;
    const hits=clips.filter(c=>c.cue==='stress').length;
    const misses=clips.filter(c=>c.cue==='suggest'&&!lightWords.has(cleanWord(c.word))).length;
    if(hits>misses&&misses<=4)return selected;
    function finish(){
      if(!phrase.some(i=>clips[i].cue==='stress')){
        // Prefer figures and contrasts, otherwise the last meaningful word.
        const candidates=phrase.filter(i=>{
          const c=clips[i],w=cleanWord(c.word);
          return (!hint||(!framing.has(w)&&!['repair','repeat'].includes(c.tone)))&&
            c.cue==='suggest'&&!c.repeat&&!c.repair&&w&&!lightWords.has(w)&&!seen.has(w)&&i-previous>1;
        });
        if(hint&&candidates.length){
          const priority=candidates.find(i=>hint[0].test(cleanWord(clips[i].word)));
          ranked.push({index:priority??candidates.at(-1),priority:priority!==undefined});
        }
        const pick=hint?undefined:candidates.find(i=>/\d|^(highest|lowest|rose|fell|increased|decreased|declined|doubled)$/i.test(cleanWord(clips[i].word)))??candidates.at(-1);
        if(pick!==undefined&&selected.size<limit){
          selected.add(pick);seen.add(cleanWord(clips[pick].word));previous=pick;
        }
      }
      phrase=[];
    }
    clips.forEach((c,i)=>{
      if(phrase.length>=4&&/^(after|before|because|while|whereas|when|then|but|therefore)$/.test(cleanWord(c.word)))finish();
      phrase.push(i);
      if(/[.,?!;:]$/.test(c.word)||c.pause==='pause'||clips[i+1]?.start-c.end>=.4||phrase.length>=9)finish();
    });
    finish();
    for(const {index} of ranked.sort((a,b)=>Number(b.priority)-Number(a.priority))){
      if(selected.size>=limit)break;
      const word=cleanWord(clips[index].word);
      if(seen.has(word)||[...selected].some(i=>Math.abs(i-index)<=1))continue;
      seen.add(word);
      selected.add(index);
    }
    return selected;
  }
  function focusReview(review,type){
    if(!Array.isArray(review?.clips)||!review.clips.some(c=>c.cue==='suggest'))return review;
    const selected=emphasisTargets(review.clips,3,type);
    const clips=review.clips.map((c,i)=>c.cue==='suggest'&&!selected.has(i)?{...c,cue:'plain'}:c);
    let pitch=review.pitch;
    if(/^Try (bringing out|a small pitch change)/.test(pitch)){
      const first=clips.find(c=>c.cue==='suggest');
      pitch=first?'Try bringing out “'+first.word+'” if it carries your main idea.':'Keep the rhythm natural. One clear stress in a phrase can be enough.';
    }
    return {...review,clips,pitch};
  }
  // A wide overall range alone cannot locate a mistake. Use the timed
  // observation for the phrase and offer a practice example, not a verdict.
  function wordSteps(review,playerId,type,pitchOnly){
    const clips=review.clips;
    const steps=[];
    const boundary=i=>i<0||i>=clips.length-1||/[.!?]$/.test(clips[i].word)||
      clips[i+1].start-clips[i].end>.65;
    for(const key of ['swing','sound','repair','repeat','restart','flat','suggest','check','pause']){
      if(type==='rs'&&key==='pause')continue;
      if(pitchOnly&&key!==pitchOnly)continue;
      const match=c=>c.tone===key||c.cue===key||c.pause===key||c[key]===true;
      const i=clips.findIndex((c,j)=>match(c)&&(!['pause','check'].includes(key)||j+1<clips.length));
      if(i<0)continue;
      let left=i,right=i;
      while(left>0&&left>i-2&&!boundary(left-1))left--;
      while(right<i+4&&!boundary(right))right++;
      if(['pause','check'].includes(key)&&right===i)right++;
      const phrase=clips.slice(left,right+1);
      const eligible=c=>!lightWords.has(cleanWord(c.word))&&!framing.has(cleanWord(c.word))&&
        !c.repeat&&!c.repair&&!['sound','restart'].includes(c.cue)&&cleanWord(c.word).length>1;
      const anchor=phrase.find(c=>eligible(c)&&c.cue==='suggest')||
        phrase.find(c=>eligible(c)&&c.cue==='stress')||phrase.find(eligible);
      const lift=anchor?'“'+anchor.word+'”':'one important word';
      const word=clips[i].word;
      let action=fixes[key][1];
      if(key==='swing')action='Your voice went up and down quickly here. Say the phrase again in your normal speaking voice. Give '+lift+' a little more time and keep the other words steady.';
      if(key==='flat')action='These words sounded level. Lift your voice slightly on '+lift+', then let it settle. Keep the rest of the phrase relaxed.';
      if(key==='sound')action='Listen to “'+word+'”. Say it slowly, then put it back into this phrase. Check that you can hear the ending.';
      if(key==='suggest')action='Try saying “'+word+'” a little more slowly. '+(ideaHints.get(type)?.[2]||'Keep the words around it light.');
      if(key==='pause')action='If the thought ends after “'+word+'”, take a short breath there. Otherwise keep going.';
      if(key==='check'&&clips[i+1])action='If “'+word+' '+clips[i+1].word+'” belongs together, say both words in one go. Then repeat the phrase.';
      if(pitchOnly)return 'Listen to “'+phrase.map(c=>c.word).join(' ')+'”. '+action;
      const text=phrase.map(c=>match(c)?'<mark>'+escapeHtml(c.word)+'</mark>':escapeHtml(c.word)).join(' ');
      const link=safePlayerId(playerId)?replayLink(playerId,clips[left].start,clips[right].end,'▶ Hear phrase'):'';
      steps.push('<li><div><strong>'+text+'</strong> '+link+'</div>'+escapeHtml(action)+'</li>');
      if(steps.length===3)break;
    }
    return steps.length?'<div class="wr-steps"><strong>Try this on your next recording</strong><ol>'+steps.join('')+'</ol></div>':'';
  }
  async function showPitch(engine,blob,target,{compact=false,voiceReview,type}={}){
    if(!engine.review)return engine.show(blob,target,{compact});
    const result=await engine.review(blob);
    if(!target.isConnected)return;
    const span=result?.semitones;
    if(!Number.isFinite(span)){
      target.textContent='We could not measure your pitch. Replay the recording and check that your voice is clear.';
      return;
    }
    const example=pitchExample(voiceReview,span,type);
    const fallback=span>10?'Your voice covered a wide range. Replay one sentence. If several words sound equally strong, say it again with a smaller rise on just one key word.':
      span<5?'Your voice stayed fairly level. Say one sentence twice. On the second try, lift your voice slightly on the most important word.':
      'Your voice is within the practice range. Replay one sentence and check whether you can hear the main point without reading along.';
    target.textContent='Pitch variation: about '+span.toFixed(1)+' semitones · Practice target 5–10 semitones. '+(example||fallback);
  }
  function pitchExample(review,semitones,type){
    if(!Number.isFinite(semitones)||!Array.isArray(review?.clips))return '';
    const tone=semitones>10?'swing':semitones<5?'flat':null;
    return tone?wordSteps(focusReview(review,type),null,type,tone):'';
  }
  function voiceReview(review,playerId,type) {
    if(!review)return '';
    review=focusReview(review,type);
    const advice='<section class="speaking-voice-review"><h4>Pitch and intonation</h4><p>'+escapeHtml(review.pitch)+'</p>'+
      '<p><strong>Pronunciation</strong> · '+escapeHtml(review.pronunciation)+'</p>'+
      '<p><strong>Oral fluency</strong> · '+escapeHtml(review.fluency)+'</p>';
    if(!Array.isArray(review.clips)||!review.clips.length)return advice+practicePlan(review,type,[])+'</section>';
    const styles={stress:['#d7f6e4','Emphasised'],suggest:['#ffe8ba','Try emphasis'],
      sound:['#ffdcdc','Check pronunciation'],pause:['#dcecff','Suggested pause'],check:['#ffebd2','Check break']};
    if(review.clips.some(c=>c.cue==='restart'||c.pause==='restart'))styles.restart=['#e9ddff','Check restart'];
    for(const key of ['flat','swing','repeat','repair']){
      if(review.clips.some(c=>c.tone===key||c[key]===true))styles[key]=[key==='flat'?'#e1e6ff':'#ffdfca',fixes[key][0]];
    }
    const markers={pause:'/',check:'⚠',restart:'↺'};
    const used=new Set();
    const tag=(key,text)=>{
      if(!Object.hasOwn(styles,key))return text;
      used.add(key);
      const [color,title]=styles[key];
      return '<span class="wr-mark" style="--wr:'+color+'" title="'+escapeHtml(title)+'">'+text+'</span>';
    };
    let playable=false;
    const transcript=review.clips.map(({word,start,end,cue,pause,tone,repeat,repair})=>{
      const canPlay=safePlayerId(playerId)&&validRange(start,end);
      playable ||= canPlay;
      const link=canPlay?replayLink(playerId,start,end,word):escapeHtml(word);
      const marker=Object.hasOwn(markers,pause)?tag(pause,markers[pause]):'';
      return '<span class="wr-unit">'+tag(tone,tag(repair?'repair':repeat?'repeat':cue,link))+marker+'</span>';
    }).join(' ');
    const legend=Object.keys(styles).filter(k=>used.has(k)).map(k=>
      '<span><b style="background:'+styles[k][0]+'">'+(markers[k]||'')+'</b>'+escapeHtml(styles[k][1])+'</span>').join('');
    return advice+drillCards(review,playerId,type)+practicePlan(review,type,review.clips)+
      '<details class="wr-review"><summary>Review your words and pauses</summary>'+
      wordSteps(review,playerId,type)+'<div class="wr-legend">'+legend+'</div><div class="wr-passage">'+transcript+'</div>'+
      (playable?'<div class="wr-hint">Select a word to replay it in your recording.</div>':'')+
      '</details></section>';
  }

  function deliveryFeedback(label,trait,{playerId,type}={}) {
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
        +(cues.length?cues.map(show).join(''):'<p>'+escapeHtml(step)+'</p>'):'')+voiceReview(trait?.voiceReview,playerId,type);
  }

  // Read only the saved alignment. A speech recogniser difference is not
  // proof of a pronunciation error or an additional score deduction.
  function phraseCheck(question,changes,transcript) {
    if (!Array.isArray(changes) || !changes.length || !['ra','rs'].includes(question.type)) return '';
    const reference=question.reference || question.text;
    if (typeof reference!=='string') return '';
    const tokens=text=>Array.from(text.matchAll(/[\p{L}\p{N}]+(?:['’‘][\p{L}]+)*/gu),
      m=>({start:m.index,end:m.index+m[0].length,key:m[0].toLowerCase().replace(/[’‘]/g,"'")}));
    const words=tokens(reference);
    const spoken=tokens(transcript).filter(w=>question.type!=='rs'||!['um','uh','erm','hmm'].includes(w.key));
    let index=0,first=-1,last=-1,heardAt=0,heardEnd=0;
    const actual=[];
    for (const change of changes) {
      if (!['correct','replacement','omission','insertion'].includes(change?.kind)) return '';
      if (change.kind!=='correct' && first<0) {
        first=index;
        heardAt=actual.length;
        heardEnd=heardAt+(change.kind==='omission'?0:1);
        last=index+(change.kind==='insertion'?0:1);
      }
      if (change.kind!=='insertion' && (!words[index] || words[index++].key!==change.expected)) return '';
      if (change.kind!=='omission') actual.push(change.actual);
    }
    if (index!==words.length || !index || first<0 || !actual.length) return '';
    // RS can omit leading and trailing filler from the stored comparison.
    if (question.type==='ra' && actual.length!==spoken.length) return '';
    const offset=spoken.findIndex((_,i)=>actual.every((word,j)=>typeof word==='string' && word===spoken[i+j]?.key));
    if (offset<0) return '';
    const heard=transcript.slice(spoken[offset+Math.max(0,heardAt-3)].start,
      spoken[offset+Math.min(actual.length,heardEnd+3)-1].end);
    const start=words[Math.max(0,first-3)].start, end=words[Math.min(index,last+3)-1].end;
    const phrase=last===first?escapeHtml(reference.slice(start,end)):
      escapeHtml(reference.slice(start,words[first].start))+'<mark>'+escapeHtml(reference.slice(words[first].start,words[first].end))+'</mark>'+
      escapeHtml(reference.slice(words[first].end,end));
    return '<h4>Practise this phrase</h4><p><strong>Reference</strong> '+phrase+'</p>'+
      '<p><strong>Your transcript</strong> '+escapeHtml(heard)+'</p>'+
      '<p>Check this part against your recording. If the transcript is accurate, repeat the phrase, then try the whole sentence.</p>';
  }

  function responseEvidence(question,content,transcript) {
    if (!question || !Number.isFinite(content?.total) || content.score_provisional || content.needs_semantic_review ||
        content.scoringMode==='local' || typeof transcript!=='string' || !transcript.trim()) return '';
    const check=phraseCheck(question,content.changes,transcript);
    if (check) return check;
    const quote=typeof content.quote==='string'?content.quote.trim():'';
    if (!quote) return '';
    const start=transcript.indexOf(quote);
    if (start<0) return '';
    const left=transcript.slice(0,start).match(/(?:\S+\s+){1,5}$/)?.[0]||'';
    const right=transcript.slice(start+quote.length).match(/^(?:\s+\S+){1,5}/)?.[0]||'';
    const prompt={
      di:'Compare the highlighted description with the image. Check the labels and the direction of any comparison.',
      rl:'Check whether the highlighted words explain how this detail relates to the main point of the lecture.',
      sgd:'Check who made this point and how it connects to another speaker’s view.',
      rts:'Check whether these words make your purpose clear to the person you are addressing.'
    }[question.type];
    return '<h4>From your transcript</h4><blockquote>'+escapeHtml(left)+'<mark>'+escapeHtml(quote)+'</mark>'+escapeHtml(right)+'</blockquote>'+
      '<p>'+escapeHtml(prompt||'Check the highlighted wording against your recording before revising it.')+'</p>';
  }

  return {responseEvidence,showPitch,pitchExample,emphasisTargets,focusReview,phraseDrills,drills,voicePatterns,voiceReview,voicePriorities,preferredVoice,render,supports,stressCue,imageFeedback,contentMark,deliveryMark,deliveryFeedback,replayLink,bindReplay};

});
