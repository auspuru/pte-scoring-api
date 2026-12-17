'use strict';

// Versioned practice calibration. Keep provider evidence immutable.
const LEGACY = 'praat-delivery-v1';
const VERSION='holistic-delivery-v9-4d';
const {V3D,V3C,isHolistic,usesPhonemes}=require('./full-mock/intonation-aggregate');
const tasks = new Set(['ra','rs','rl','di','rts','sgd']);
const functionWords = new Set('a an the and or but as if so at of in to on by for with from that this these those it its is am are was were be been being have has had do did does will would can could i you we he she they my your our their'.split(' '));
const connectors = new Set('and but because whereas while although however therefore then which yet so'.split(' '));
const normalize = word => word.toLowerCase().replace(/[^a-z0-9]/g,'');
const round = n => Math.round(n*100)/100;
const fraction = (values, predicate) => values.filter(predicate).length / values.length;
const median = values => [...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];

// The primary provider may have consumed the entire deadline. In particular,
// the mock window throws after expiry, even when just reading its budget.
function hasTime(start, timeoutMs, remainingTimeout) {
  try {
    const budget=remainingTimeout ? remainingTimeout() : (timeoutMs ?? Infinity)-(Date.now()-start);
    return budget>6000;
  } catch {
    return false;
  }
}

function adjustment(span) {
  if (!Number.isFinite(span) || span < 0 || span > 36) return null;
  if (span < 6) return span < 3 ? -2 : span < 5 ? -1 : 0;
  if (span < 10) return 2*(Math.floor(span)-5);
  return span <= 11 ? 0 : span <= 13 ? -2 : span <= 15 ? -4 : -6;
}

function reward(quality) {
  return quality >= .75 ? 1 : quality >= .65 ? .9 : quality >= .55 ? .75 :
    quality >= .45 ? .5 : quality >= .35 ? .25 : 0;
}

// Punctuation is supportive evidence only. Anchor on word pairs so an omission
// doesn't shift all subsequent boundaries. Optional pauses never count as errors.
function evaluate(words, text, profile, coach) {
  const {span,rows} = profile || {};
  const available = adjustment(span);
  if (available === null || !Array.isArray(rows) || rows.length !== words.length) return null;
  const boundaries = new Set();
  const tokens = text.toLowerCase().match(/[a-z0-9']+[.,!?;:]*/g) || [];
  tokens.slice(1).forEach((token,i)=>{
    if (/[.,!?;:]$/.test(tokens[i])) boundaries.add(normalize(tokens[i])+' '+normalize(token));
  });
  const timeline = words.map(({word,start,end},i)=>({
    key:normalize(word), target:profile.targets?.[i], boundary:profile.boundaries?.[i], start,end, duration:end-start, pitch:rows[i]?.[0], intensity:rows[i]?.[1]
  }));
  const voiced = timeline.filter(w=>Number.isFinite(w.pitch)&&Number.isFinite(w.intensity));
  if (voiced.length < Math.max(3,words.length*.65)) return null;
  const targets = voiced.filter(w=>w.key&&(w.target??!functionWords.has(w.key)));
  if (targets.length < 2) return null;
  const duration = median(voiced.map(w=>w.duration));
  const prominent = w=>w.pitch>=1.2 || w.intensity>=2 || (w.duration>=1.25*duration && w.pitch>=0);
  const hits = targets.filter(prominent).length;
  const emphasis = hits>targets.length/2 && targets.length-hits<=4 ? 1 : hits/targets.length;
  // Missed prominence targets must not incur a second penalty for intensity.
  const intensity = fraction(emphasis===1 ? targets.filter(prominent) : targets,w=>w.intensity>=-2);
  // Only count aligned sentence endings, never commas or optional connectors.
  const aligned=tokens.length===timeline.length && tokens.every((token,i)=>normalize(token)===timeline[i].key);
  let breaks=0, long=0, endings=0, pauses=0, phrasePauses=0;
  for (let i=1;i<timeline.length;i++) {
    const prev=timeline[i-1], next=timeline[i], gap=next.start-prev.end;
    const boundary=next.boundary||boundaries.has(prev.key+' '+next.key)||connectors.has(next.key);
    if (aligned && /[.!?]$/.test(tokens[i-1])) {
      endings++;
      if (gap>=.12 && gap<=1.2) pauses++;
    }
    if (gap>=.12 && gap<=1.2) phrasePauses++;
    if (gap>1.2 || (!boundary && gap>.65 && functionWords.has(prev.key))) {
      breaks++;
      prev.pause='check';
    } else if (aligned && /[.!?]$/.test(tokens[i-1]) && gap<.12) prev.pause='pause';
    if (gap>1.2) long++;
  }
  const allowance = Math.min(2,Math.floor(words.length/6));
  const phrasing = Math.max(0,1-Math.max(0,breaks-allowance)*4/words.length);
  const rhythm = Math.max(0,1-Math.max(0,long-allowance)*6/words.length);
  const changes = voiced.slice(1).map((w,i)=>w.pitch-voiced[i].pitch);
  const extremes = fraction(changes,d=>Math.abs(d)>7);
  const reversals = changes.slice(1).filter((d,i)=>d*changes[i]<0 && Math.abs(d)>4).length;
  const repetitive = changes.length>=7 && reversals/changes.length>.7 && extremes>.4;
  const movement = Math.max(0,1-extremes);
  const quality = .30*emphasis+.25*phrasing+.20*movement+.15*rhythm+.10*intensity;
  // Do not grant most of the available reward for smooth timing alone.
  const emphasisLimit = emphasis===0 ? 0 : emphasis<.25 ? .25 : emphasis<.5 ? .75 : 1;
  const eligibility = repetitive ? 0 : Math.min(reward(quality),emphasisLimit);
  // Require repeated evidence. A short, continuous phrase may need no pause.
  const poorPhrasing = (endings>=3 && pauses===0) || (words.length>=24 && phrasePauses===0) ||
    (breaks>=3 && phrasing<.6);
  const weakDelivery = emphasis<.5 && poorPhrasing;
  // Preserve the neutral 10–11 interval and never stack deductions.
  const bonus = available<=0 ? available : weakDelivery ? -1 : round(available*eligibility);
  if (coach) {
    const flagged=require('./speaking-delivery').pronunciationWordCue;
    const clips=timeline.map((w,i)=>{
      const {word,start,end}=words[i];
      const cue=flagged(words[i])?'sound':!targets.includes(w)?'plain':prominent(w)?'stress':
        emphasis<1?'suggest':'plain';
      return {word,start,end,cue,...(w.pause?{pause:w.pause}:{})};
    });
    const first=cue=>clips.find(c=>c.cue===cue)?.word;
    const gap=clips.findIndex(c=>c.pause==='check');
    const missing=clips.find(c=>c.pause==='pause');
    coach.clips=clips;
    coach.pitch=(repetitive||span>11?
      'Your pitch shifts were large. Try a smaller change on the main idea of each phrase.':
      first('suggest')?'Try bringing out “'+first('suggest')+'” if it carries your main idea.':
      span<5?'Try a gentle rise on a key word and let your voice settle at the end.':
      first('stress')?'You brought out “'+first('stress')+'”. Keep that emphasis conversational.':
      'Replay a phrase and listen for the word that stands out.');
    coach.fluency=gap>=0?'Listen to the break between “'+clips[gap].word+'” and “'+clips[gap+1].word+'”. Try linking them if they belong together.':
      missing?'Try a brief pause after “'+missing.word+'” to separate the next sentence.':
      poorPhrasing?'Pause briefly between complete ideas so listeners can follow the change.':
      'Your phrases flowed without repeated disruptive breaks. Keep related words together.';
    coach.pronunciation=first('sound')?'Replay “'+first('sound')+'” slowly, then practise it in the surrounding phrase.':
      'Replay “'+words[timeline.indexOf(targets[0])].word+'” and listen for each sound in context.';
  }
  return {version:VERSION,span,available,bonus,weakDelivery,quality:round(100*quality),repetitive,
    emphasis:round(emphasis),phrasing:round(phrasing),rhythm:round(rhythm),movement:round(movement),
    intensity:round(intensity),targets:targets.length,hits};
}

// Load at most one local model per server process. Skip busy comparisons
// rather than queuing them ahead of primary assessments.
let measuring=false;
async function shadow(result,question,transcript,words,wav,measure=require('./speaking-praat').measure,required=false) {
  const evidence=result.deliveryEvidence;
  if (measuring && required)throw pendingAnalysis();
  if (measuring || !tasks.has(question?.type) || !evidence?.sufficient || !(evidence.azureRecognizedFraction>=.5) ||
      result.deliveryFailureTraits?.length || result.score_provisional ||
      words.length<Math.max(4,.65*evidence.spokenWords) || words.length>650 ||
      words.some((w,i)=>!w.word || !(w.start>=0&&w.end>w.start) || (i&&w.start<words[i-1].end-.02))) return;
  const traits=['pronunciation','fluency'];
  if (traits.some(k=>!Number.isInteger(result[k]?.score)||!Number.isFinite(result[k].raw)||
      result[k].raw<0||result[k].raw>100||result[k].score_provisional)) return;
  measuring=true;
  try {
    const profile=await measure(wav,words,{profile:true});
    const text=['ra','rs'].includes(question.type)?question.text:transcript;
    const coach={};
    const review=evaluate(words,text||'',profile,coach);
    if (!review) return;
    for (const key of traits) {
      const raw=result[key].raw;
      review[key]={base:raw,proposed:round(Math.max(0,Math.min(100,raw+review.bonus)))};
    }
    evidence.intonationShadow=review;
    result.voiceReview=coach;
  } catch (error) {
    if(required)throw pendingAnalysis();
    // A comparison-only measurement must never invalidate an older assessment.
  } finally {
    measuring=false;
  }
}
// Queue mock measurements so concurrent answers cannot silently lose credit
// just because another answer is being measured.
let queue=Promise.resolve();
function pendingAnalysis(){
  return Object.assign(new Error('Audio analysis could not finish. Retry the saved response.'),{code:'ACOUSTIC_RETRY'});
}
// A repeated pair or longer phrase, or three consecutive copies of one word.
// Keep separate events for timing but require two distinct corroborated phrases.
function repeats(tokens,singleMinimum=3) {
  const events=[];
  for(let i=0;i<tokens.length;){
    let next=i+1;
    for(let n=4;n>=1;n--){
      const phrase=tokens.slice(i,i+n).join(' ');
      let end=i+n;
      while(end+n<=tokens.length && tokens.slice(end,end+n).join(' ')===phrase)end+=n;
      if(end-i < (n===1?singleMinimum:n*2))continue;
      events.push({i,end,phrase});
      next=end;
      break;
    }
    i=next;
  }
  return events;
}

// Align token sequences despite omissions and insertions. Ambiguous repeated
// phrases are only used if their starts align with a second transcript event.
function alignedStarts(primary,secondary){
  const table=Array.from({length:primary.length+1},()=>new Uint16Array(secondary.length+1));
  for(let i=primary.length-1;i>=0;i--){
    for(let j=secondary.length-1;j>=0;j--){
      table[i][j]=primary[i]===secondary[j]?1+table[i+1][j+1]:Math.max(table[i+1][j],table[i][j+1]);
    }
  }
  const positions=new Map();
  let i=0,j=0;
  while(i<primary.length&&j<secondary.length){
    if(primary[i]===secondary[j])positions.set(i++,j++);
    else if(table[i+1][j]>table[i][j+1])i++;
    else j++;
  }
  return positions;
}

function confirmRestarts(result,transcript) {
  const clips=result?.voiceReview?.clips, change=result?.fluency?.intonation;
  if(typeof transcript!=='string'||!transcript||!isHolistic(change?.version)||!Array.isArray(clips)||clips.length<24||
      !result.deliveryEvidence?.intonationShadow?.holistic?.long||change.restart)return;
  const primary=clips.map(c=>normalize(c.word));
  const events=repeats(primary);
  if(events.length<3||primary.length>650)return;
  const tokens=(transcript.toLowerCase().match(/[a-z0-9']+/g)||[]).map(normalize);
  if(!tokens.length||tokens.length>1300)return;
  const secondary=new Map(repeats(tokens).map(e=>[e.i,e.phrase]));
  const aligned=alignedStarts(primary,tokens);
  let matches;
  for(let start=0;start+2<events.length;start++){
    const cluster=events.slice(start).filter(e=>clips[e.end-1].end-clips[events[start].i].start<=10);
    if(cluster.length<3)continue;
    const local=cluster.filter(e=>secondary.get(aligned.get(e.i))===e.phrase);
    if(new Set(local.map(e=>e.phrase)).size>=2){
      matches=local;
      break;
    }
  }
  if(!matches)return;
  for(const {i,end} of matches)for(let j=i;j<end;j++)clips[j].cue='restart';
  const {i,phrase}=matches[0];
  result.voiceReview.fluency='At '+Math.floor(clips[i].start)+'s, listen to the restart on “'+phrase+'”. Pause for a breath, say the phrase once and finish the idea before moving on.';
  // Cap the band once. No further loss when Azure has already scored it lower.
  change.restart=true;
  const calibration=result.deliveryEvidence.intonationShadow.holistic.calibration;
  if(calibration)calibration.repeats=0;
  change.proposed=Math.min(change.proposed,66.4);
  result.deliveryEvidence.intonationShadow.fluency={...change};
}

// Anchor punctuation to nearby matching words. A substitution or deletion
// must not erase unrelated boundaries, or invent a pause across a long gap.
function mapEndings(text,words,endingsAt){
  const tokens=text.toLowerCase().match(/[a-z0-9']+[.,!?;:]*/g)||[];
  if(tokens.length>1300||!tokens.some(t=>/[.!?]$/.test(t)))return;
  const matched=alignedStarts(tokens.map(normalize),words.map(w=>normalize(w.word)));
  let previous;
  for(const [ref,index] of matched){
    if(previous && ref-previous.ref<=3 && index-previous.index<=3){
      for(let j=previous.ref;j<ref;j++){
        if(!/[.!?]$/.test(tokens[j]))continue;
        if(j===previous.ref)endingsAt.add(previous.index+1);
        else if(j===ref-1)endingsAt.add(index);
      }
    }
    previous={ref,index};
  }
}

// Inferred punctuation is a coaching cue only. Never mutate scoring evidence.
function coachBoundaries(words,profile,coach){
  if(!Array.isArray(profile.quiet))return;
  const endingsAt=new Set();
  mapEndings(profile.text||'',words,endingsAt);
  if(endingsAt.size<2)return;
  const used=new Set(),missed=[];
  for(const i of endingsAt){
    const mid=(words[i-1].end+words[i].start)/2;
    const gap=profile.quiet.find(interval=>{
      const [s,e]=interval;
      return !used.has(interval)&&s>=words[0].start&&e<=words.at(-1).end&&
        e-s>=.24&&e-s<=1.2&&s-.18<=mid&&mid<=e+.18;
    });
    if(gap)used.add(gap);
    else missed.push(i);
  }
  if(missed.length>endingsAt.size/2)pauseCue(words,coach,missed[0]);
}

function pauseCue(words,coach,i){
  coach.clips[i-1].pause='pause';
  coach.fluency='Replay “'+words[i-1].word+' '+words[i].word+'”. If the idea changes here, take a short pause before “'+words[i].word+'”.';
}

function phrasing(words,profile,review,coach,type) {
  const span=review.span;
  const long=type!=='rs'&&words.length>=24;
  const targets=words.map((_,i)=>i).filter(i=>profile.targets?.[i]&&typeof profile.loud?.[i]==='boolean');
  const loud=targets.filter(i=>profile.loud[i]).length;
  const breaks=[], missed=[];
  const textWords=(profile.text||'').toLowerCase().match(/[a-z0-9']+[.,!?;:]*/g)||[];
  const alignedText=textWords.length===words.length&&textWords.every((w,i)=>normalize(w)===normalize(words[i].word));
  if(long && Array.isArray(profile.quiet)){
    for(let i=2;i<words.length-1;i++){
      if(!profile.boundaries?.[i]&&!(alignedText&&/[.!?]$/.test(textWords[i-1])))continue;
      const mid=(words[i-1].end+words[i].start)/2;
      const aligned=profile.quiet.some(([s,e])=>e-s>=.24&&e-s<=1.2&&s-.18<=mid&&mid<=e+.18);
      breaks.push(aligned);
      if(!aligned)missed.push(i);
    }
  }
  const eligible=breaks.length>=2&&targets.length>=5;
  const placed=breaks.length>=2&&missed.length<=breaks.length/2;
  const strong=loud>=.25*targets.length;
  const consistent=eligible&&placed&&strong;
  const continuous=long&&Array.isArray(profile.quiet)&&!profile.quiet.some(([s,e])=>
    s>=words[0].start&&e<=words.at(-1).end&&e-s>=.24&&e-s<=1.2);
  if(continuous||(breaks.length>=2&&!placed)){
    // A strong pitch contour cannot compensate for missing idea breaks.
    // Never stack a new deduction on top of an existing pitch penalty.
    review.bonus=Math.min(review.bonus,continuous&&span!==null&&(span<10||span>11)?-1:0);
    if(continuous)coach.fluency='You spoke through this passage without a clear break. Finish one idea, pause briefly and begin the next.';
  }
  const adjustment=(placed&&review.hits>review.targets/2?4:0)+(consistent?4:0)
    -(eligible&&!placed&&!strong?4:0)-(eligible&&Number.isFinite(span)&&span<6&&!strong?2:0);
  review.holistic={span,long,eligible,consistent,loud,targets:targets.length};
  if(usesPhonemes(review.version)&&Array.isArray(profile.quiet)){
    const calibration={breaks:breaks.length,placed:breaks.length-missed.length};
    review.holistic.calibration=calibration;
  }
  if(eligible&&!placed&&missed.length)pauseCue(words,coach,missed[0]);
  else if(long&&!alignedText&&!continuous)coachBoundaries(words,profile,coach);
  if(eligible&&!strong){
    const j=targets.find(i=>!profile.loud[i]&&coach.clips[i].cue==='suggest');
    if(j!=null)coach.pitch='Try a small pitch change and a little more volume on “'+words[j].word+'” if it carries the main idea. Keep the surrounding words lighter.';
  }
  return adjustment;
}

function fallback(words) {
  const flagged=require('./speaking-delivery').pronunciationWordCue;
  const clips=words.filter(w=>w.word&&w.start>=0&&w.end>w.start).slice(0,650)
    .map(({word,start,end,...rest})=>({word,start,end,cue:flagged({word,...rest})?'sound':'plain'}));
  const word=clips.find(c=>c.cue==='sound')?.word||clips.find(c=>!functionWords.has(normalize(c.word)))?.word;
  return {clips,pitch:'There was too little reliable pitch information. Try stressing the main idea naturally.',
    pronunciation:word?'Replay “'+word+'” slowly, then repeat it in the phrase.':'Record a complete phrase and listen for the ending sounds.',
    fluency:'Listen back once. Group related words together and pause between ideas.'};
}

const ideaTasks={
  di:'the comparison or trend',rl:'the main point of the lecture',
  sgd:'the speaker’s viewpoint',rts:'the problem or request'
};
function ideaCredit(ideas){
  if(!ideas)return 0;
  const {targets,hits,strong,breaks,placed}=ideas;
  if(![targets,hits,strong,breaks,placed].every(Number.isInteger)||
    targets<5||breaks<2||hits>targets||strong>hits||placed>breaks)return 0;
  return hits/targets>=.55&&strong/targets>=.25&&placed/breaks>=.5?4:0;
}
function coachIdea(type,ideas,coach,review){
  if(!Number.isInteger(ideas?.example))return;
  const clip=coach.clips?.[ideas.example];
  if(!clip?.word||clip.cue==='sound'||clip.cue==='restart')return;
  // Resolve the clip and sentence from the same observation. Duration and
  // local loudness can identify stress missed by the general pitch check.
  const stressed=ideas.emphasized===true||clip.cue==='stress';
  clip.cue=stressed?'stress':'suggest';
  const topic=ideaTasks[type];
  if(review.repetitive||review.span>11){
    coach.pitch='Your pitch shifts were large. Replay the phrase around “'+clip.word+'” and use a smaller pitch change to convey '+topic+'.';
    return;
  }
  if(review.span===null)return;
  if(stressed&&coach.pitch.startsWith('Try ')&&!coach.pitch.includes('“'+clip.word+'”'))return;
  const tip=stressed?'You brought out':'Try bringing out';
  coach.pitch=tip+' “'+clip.word+'”. Replay the phrase and listen for how clearly it conveys '+topic+'.';
}

// A missing reference phrase alone is not evidence of unclear pronunciation.
// Require weak sounds among the actual words replacing it in that same interval.
function unclearReading(reference,spoken,words){
  if(reference.length<4||reference.length>1300)return false;
  const matches=alignedStarts(reference,spoken);
  matches.set(reference.length,spoken.length);
  let previous=-1,last=-1;
  for(const [ref,index] of matches){
    if(ref-previous>=5&&index-last>=3){
      const gap=words.slice(last+1,index);
      const weak=gap.filter(w=>validScore(w.accuracy)&&w.accuracy<60);
      if(weak.length>=2&&weak.length*2>=gap.length)return true;
    }
    previous=ref;
    last=index;
  }
  return false;
}
const validScore=value=>Number.isFinite(value)&&value>=0&&value<=100;
// Same longest contiguous block recursion and earliest-pair tie break as
// SequenceMatcher(autojunk=False) in the offline replay.
function readingGap(text,words){
  const tokens=value=>String(value||'').toLowerCase().replace(/['’]/g,'').match(/[a-z0-9]+/g)||[];
  const a=tokens(text),b=tokens(words.map(w=>w.word).join(' '));
  if(!b.length||a.length>1300||b.length>1300)return false;
  const stack=[[0,a.length,0,b.length]];
  while(stack.length){
    const [start,end,left,right]=stack.pop();
    if(end-start<4)continue;
    let size=0,x,y;
    const lengths=new Uint16Array(right+1);
    for(let i=start;i<end;i++){
      let previous=0;
      for(let j=left;j<right;j++){
        const next=lengths[j];
        lengths[j]=a[i]===b[j]?previous+1:0;
        previous=next;
        if(lengths[j]>size){
          size=lengths[j];x=i+1-size;y=j+1-size;
        }
      }
    }
    if(!size)return true;
    stack.push([start,x,left,y],[x+size,end,y+size,right]);
  }
  return false;
}

function collectCalibration(record,words,question,profile,result){
  const mean=scores=>scores.length?round(scores.reduce((s,v)=>s+v,0)/scores.length):null;
  const phones=words.map(w=>Array.isArray(w.phonemeScores)?w.phonemeScores:[]);
  const complete=phones.every(row=>row.length && row.every(validScore));
  const spoken=words.map(w=>normalize(w.word));
  const scripted=['ra','rs'].includes(question.type);
  const reference=scripted?String(question.text||'').split(/\s+/).map(normalize).filter(Boolean):[];
  const prompt=' '+reference.join(' ')+' ';
  const events=repeats(spoken,2).filter(({i,end})=>{
    const phrase=spoken.slice(i,end);
    return !phrase.includes('')&&!prompt.includes(' '+phrase.join(' ')+' ');
  });
  const end=words.at(-1).end;
  let start=words[0].start,run=0;
  for(const [a,b] of profile.quiet){
    if(!Number.isFinite(a)||!Number.isFinite(b)||a<start||b>end||b-a<.24)continue;
    run=Math.max(run,a-start);
    start=b;
  }
  Object.assign(record,{
    type:question.type,words:words.length,run:round(Math.max(run,end-start)),
    accuracy:complete?mean(phones.flat()):null,ending:complete?mean(phones.map(row=>row.at(-1))):null,
    pron:result.pronunciation.raw,prosody:result.fluency.raw,
    low:words.every(w=>validScore(w.accuracy))?words.filter(w=>w.accuracy<60).length:null,
    repeats:events.length,unclear:question.type==='ra'&&unclearReading(reference,spoken,words)
  });
}

// Ignore social padding for prominence, retaining every word for playback.
// Scripted tasks must still measure what the question actually asks for.
function deliveryTargets(words,profile,type){
  if(!profile||!Object.hasOwn(ideaTasks,type))return profile;
  const keys=words.map(w=>normalize(w.word));
  let end=keys.length;
  const closings=['thank you very much','thank you so much','thank you','thanks','have a lovely day',
    'have a nice day','good night','goodnight','see you','bye bye','byebye','bye','take care'];
  while(end){
    const ending=closings.find(s=>keys.slice(Math.max(0,end-s.split(' ').length),end).join(' ')===s);
    if(!ending)break;
    end-=ending.split(' ').length;
  }
  const filler=new Set(['um','uh','umm','er','ah','basically','actually','hello','hi','hey']);
  const targets=keys.map((key,i)=>i<end&&!filler.has(key)&&
    !(i<4&&['there','everyone','guys','morning','afternoon'].includes(key)&&filler.has(keys[0]))&&
    (profile.targets?.[i]??!functionWords.has(key)));
  return {...profile,targets};
}

// Require distinct measured silences at tightly linked word pairs. Never
// infer a pause from a transcription gap alone or penalise one hesitation.
function internalPauses(words,profile,text,coach){
  if(!Array.isArray(profile.quiet)||words.length<4)return 0;
  const endings=new Set(),used=new Set(),indices=[];
  mapEndings(text||'',words,endings);
  const joined=new Set('a an the my your our his her their its this these those to of in on at for from with by into without'.split(' '));
  for(let i=1;i<words.length;i++){
    const prev=words[i-1],next=words[i],left=normalize(prev.word),right=normalize(next.word);
    if(!joined.has(left)||!right||left===right||endings.has(i)||profile.boundaries?.[i]||
      connectors.has(right)||/[.!?,;:]$/.test(prev.word))continue;
    const mid=(prev.end+next.start)/2;
    const gap=profile.quiet.find(([s,e])=>Number.isFinite(s)&&Number.isFinite(e)&&
      e-s>=.30&&s>=prev.start&&e<=next.end&&s-.06<=mid&&mid<=e+.06);
    if(!gap||used.has(gap))continue;
    used.add(gap);
    indices.push(i-1);
  }
  if(indices.length<2)return 0;
  const rate=100*indices.length/words.length;
  const penalty=rate>=10?8:rate>=7?6:rate>=5?4:rate>=3?2:0;
  if(penalty){
    for(const i of indices)if(coach.clips[i]&&coach.clips[i].pause!=='restart')coach.clips[i].pause='check';
    const i=indices[0];
    coach.fluency='You stopped inside a phrase. Say “'+words[i].word+' '+words[i+1].word+'” together. Pause when the idea is complete.';
  }
  return penalty;
}

async function assess(result,question,text,words,wav,policy,timeLeft,measure,independent=text) {
  const task=queue.then(async()=>{
    const current=isHolistic(policy);
    const singleReward=policy===VERSION||policy===V3D||policy===V3C;
    const useIdeas=(usesPhonemes(policy)||policy==='holistic-delivery-v3')&&Object.hasOwn(ideaTasks,question?.type);
    let profile;
    if(current&&!timeLeft())throw pendingAnalysis();
    if(current||timeLeft())await shadow(result,question,text,words,wav,async(...args)=>{
      const run=measure||require('./speaking-praat').measure;
      args[2].required=current;
      if(useIdeas){
        const facts=Array.isArray(question.facts)?question.facts:[];
        const source=[...facts,question.text,question.title].filter(v=>typeof v==='string').join(' ');
        args[2].ideas={task:question.type,transcript:String(text||'').slice(0,10000),source:source.slice(0,10000)};
      }
      try{profile=await run(...args);}
      catch(error){
        if(!current||!timeLeft())throw error;
        // Retry only the local analysis, retaining the Azure response.
        profile=await run(...args);
      }
      if(singleReward)profile=deliveryTargets(words,profile,question.type);
      if(!current||!profile||!Object.hasOwn(profile,'replaySpan'))return profile;
      return {...profile,span:profile.replaySpan??profile.span};
    },current);
    const evidence=result.deliveryEvidence;
    let review=evidence?.intonationShadow;
    if(!current){
      if(policy===LEGACY&&review){
        review.version=LEGACY;
        for(const key of ['pronunciation','fluency'])result[key].intonation={version:LEGACY,...review[key]};
      }
      return;
    }
    if(!tasks.has(question?.type)||!evidence?.sufficient||result.score_provisional)return;
    const confirmed=['pronunciation','fluency'].filter(key=>!result.deliveryFailureTraits?.includes(key)&&
      Number.isInteger(result[key]?.score)&&Number.isFinite(result[key].raw)&&!result[key].score_provisional);
    if(!confirmed.length)return;
    let extra=0,idea=0,penalty=0;
    if(review&&profile){
      review.version=policy;
      if(profile.replaySpan===null){
        review.span=null;
        review.bonus=review.available=0;
        result.voiceReview.pitch=fallback(words).pitch;
      }
      const source=['ra','rs'].includes(question.type)?question.text:text;
      extra=phrasing(words,{...profile,text:source},review,result.voiceReview,question.type);
    }else{
      review=evidence.intonationShadow={version:VERSION,span:null,bonus:0};
      result.voiceReview=fallback(words);
    }
    review.version=policy;
    if(useIdeas&&profile?.ideas&&review.holistic){
      idea=ideaCredit(profile.ideas);
      if(!singleReward)extra+=idea;
      coachIdea(question.type,profile.ideas,result.voiceReview,review);
    }
    if(usesPhonemes(policy)){
      const {span,bonus,available,emphasis,repetitive,holistic}=review;
      if(bonus>0 && available>0){
        review.bonus=Math.min(8,2*(Math.floor(span)-4))*(bonus/available);
      }else if(span>=5 && span<6 && bonus===0 && emphasis>=.5 && !repetitive &&
          holistic && (!holistic.eligible||holistic.consistent)){
        review.bonus=2;
      }
      if(question.type==='ra')review.readingGap=readingGap(question.text,words);
    }
    if(singleReward&&review.holistic){
      const h=review.holistic;
      const source=['ra','rs'].includes(question.type)?question.text:text;
      penalty=internalPauses(words,profile,source,result.voiceReview);
      const missed=h.calibration?.breaks>=2&&h.calibration.placed*2<h.calibration.breaks;
      const blocked=penalty||missed||review.repetitive||review.weakDelivery||
        review.span===null||review.span>=10||review.emphasis<.5;
      // One reward per response. A weak boundary pattern or a negative
      // adjustment cannot be cancelled by an unrelated positive cue.
      if(extra<0||review.bonus<0)review.bonus=Math.min(extra,review.bonus);
      else if(blocked)review.bonus=0;
      else review.bonus=Math.min(h.consistent?8:4,Math.max(review.bonus,extra,idea));
      extra=0;
      if(blocked)h.consistent=false;
      if(penalty)h.pausePenalty=penalty;
    }
    for(const key of confirmed){
      const trait=result[key],base=trait.raw;
      const secondary=key==='pronunciation'?trait.accuracy:trait.acousticFluency;
      const blended=Number.isFinite(secondary)&&secondary>=0&&secondary<=100?(base+secondary)/2:base;
      const proposed=round(Math.min(100,Math.max(0,blended+(key==='fluency'&&penalty?Math.min(-penalty,review.bonus):review.bonus)+extra)));
      review[key]={base,blended,proposed};
      trait.intonation={version:policy,...review[key]};
    }
    if(review.holistic?.calibration){
      collectCalibration(review.holistic.calibration,words,question,profile,result);
    }
    confirmRestarts(result,independent);
    // Teaching annotations only. Never use them to calculate a mark.
    const clips=result.voiceReview?.clips;
    if(!clips?.length||clips.length!==words.length)return;
    annotatePractice(clips,question,review,profile);
    const evidenceRow=review.holistic?.calibration;
    if(evidenceRow && review.span!==null) calibrationTips(result.voiceReview,evidenceRow,words,profile.quiet);
  });
  queue=task.catch(()=>{});
  return task;
}
// Keep evidence server-side. These notes and the existing timed clips feed
// the practice review, mock feedback and downloadable booklet.
function calibrationTips(coach,row,words,quiet){
  // A transcript can skip audible material or mishear several nearby sounds.
  // Point to the recording without guessing the missing words or changing marks.
  let gap=null;
  for(let i=1;i<words.length;i++){
    const from=words[i-1].end,to=words[i].start;
    if(to-from<2)continue;
    const silence=quiet.reduce((s,[a,b])=>s+Math.max(0,Math.min(to,b)-Math.max(from,a)),0);
    if(to-from-silence>=1.5 && (!gap || to-from>gap.to-gap.from))gap={from,to};
  }
  if(gap){
    coach.fluency='Replay '+gap.from.toFixed(1)+'–'+gap.to.toFixed(1)+'s. The transcript may have missed part of this phrase. Check the audio first. If the words run together, say them slowly in pairs, then repeat the sentence at a comfortable pace. '+coach.fluency;
  }
  const weak=words.map(w=>w.phonemeScores?.length && w.phonemeScores.every(validScore) &&
    w.phonemeScores.reduce((a,b)=>a+b,0)/w.phonemeScores.length<75);
  const cluster=words.findIndex((w,i)=>i>=3 && w.end-words[i-3].start<=3.5 &&
    weak.slice(i-3,i+1).filter(Boolean).length>=2);
  if(cluster>=0){
    const start=cluster-3;
    for(let i=start;i<=cluster;i++){
      if(weak[i] && coach.clips[i].cue!=='restart')coach.clips[i].cue='sound';
    }
    coach.pronunciation='Replay '+words[start].start.toFixed(1)+'–'+words[cluster].end.toFixed(1)+'s. Check the highlighted sounds together. Say each word once, then join the phrase and record it again. '+coach.pronunciation;
  }
  const weakEnding=row.ending!==null && row.ending<87;
  const weakRepeat=row.type==='rs' && row.accuracy!==null && row.accuracy<85;
  if(weakEnding){
    const index=words.findIndex(w=>w.phonemeScores?.at(-1)<60);
    if(index>=0){
      const clip=coach.clips[index];
      if(clip.cue!=='restart')clip.cue='sound';
      coach.pronunciation+=' Replay “'+clip.word+'”. Say the last sound clearly, then repeat the whole phrase twice.';
    }
  }
  if(row.unclear)coach.pronunciation+=' A few words together were hard to match. Read in short groups, then join them at your normal pace.';
  else if(weakRepeat)coach.pronunciation+=' Listen once, repeat a short group of words clearly, then build up to the whole sentence.';
  if(row.repeats && row.low>0 && row.words>=24){
    const repeated=coach.clips.find(c=>c.repeat);
    if(repeated)coach.fluency+=' Replay “'+repeated.word+'”. If you repeated it by accident, pause and finish the thought once.';
  }
  if(row.run>=9 && row.breaks>=2 && row.placed*4<row.breaks && row.type!=='rs')
    coach.fluency+=' Mark a slash between two ideas. Practise with a short breath at the slash.';
}

// Compare spoken and written forms of the same value without changing scoring tokens.
const smallNumbers='zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const tens='twenty thirty forty fifty sixty seventy eighty ninety'.split(' ');
const numberWords=new Map(smallNumbers.map((word,i)=>[word,i]));
tens.forEach((word,i)=>{
  const base=(i+2)*10;
  numberWords.set(word,base);
  for(let n=1;n<10;n++)numberWords.set(word+'-'+smallNumbers[n],base+n);
});
function practiceNumber(clips,index,direction){
  const token=i=>String(clips[i]?.word||'').toLowerCase().replace(/^[£$€]+|[%,.!?:;]+$/g,'').replace(/[‐‑]/g,'-');
  const word=token(index);
  const pair=direction<0?token(index-1)+'-'+word:word+'-'+token(index+1);
  if(numberWords.has(pair))return {value:numberWords.get(pair),edge:index+direction};
  if(numberWords.has(word))return {value:numberWords.get(word),edge:index};
  if(/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(word))return {value:Number(word.replace(/,/g,'')),edge:index};
}
// A cue suggests a replay. It never establishes a scoring error.
function annotatePractice(clips,question,review,profile){
  const tokens=clips.map(c=>normalize(c.word));
  const scripted=['ra','rs'].includes(question.type);
  const reference=scripted?' '+String(question.text||'').split(/\s+/).map(normalize).join(' ')+' ':'';
  for(const {i,end} of repeats(tokens,usesPhonemes(review.version)?2:3)){
    const phrase=tokens.slice(i,end);
    if(phrase.includes('')||reference.includes(' '+phrase.join(' ')+' '))continue;
    for(let j=i;j<end;j++)if(clips[j].cue!=='restart')clips[j].repeat=true;
  }
  // A correction needs a changed value or a restarted phrase with a new ending.
  // “I mean” and apologies on their own are not evidence of a correction.
  if(!scripted){
    const day=w=>/^(mon|tues|wednes|thurs|fri|satur|sun)day$/.test(w);
    for(let i=1;i<tokens.length-1;i++){
      const after=tokens[i]==='i'&&tokens[i+1]==='mean'?i+2:
        ['sorry','rather','correction'].includes(tokens[i])?i+1:0;
      if(!after||after>=tokens.length)continue;
      const before=tokens[i-1],next=tokens[after];
      const left=practiceNumber(clips,i-1,-1),right=practiceNumber(clips,after,1);
      const numeric=left&&right&&left.value!==right.value;
      const changed=numeric||(day(before)&&day(next)&&before!==next);
      let count=0;
      for(let n=2;n<=4&&i>n&&after+n<tokens.length;n++){
        if(tokens.slice(i-n-1,i-1).every((t,k)=>t&&t===tokens[after+k])&&before!==tokens[after+n])count=n;
      }
      if(!changed&&!count)continue;
      const start=numeric?left.edge:i-1;
      const end=numeric?right.edge:after+count;
      for(let j=start;j<=end;j++)clips[j].repair=true;
    }
  }
  if(!Number.isFinite(review.span)||profile?.rows?.length!==clips.length)return;
  // Check local runs independently of the overall range. Skip gaps and
  // unvoiced words. Give a sharp reversal priority at overlapping edges.
  for(let i=0;i+3<=clips.length;i++){
    for(const size of [5,3]){
      if(i+size>clips.length)continue;
      const peaks=profile.rows.slice(i,i+size).map(row=>row?.[0]);
      if(!peaks.every(Number.isFinite)||clips.slice(i,i+size-1).some((c,j)=>clips[i+j+1].start-c.end>.45))continue;
      if(size===5&&Math.max(...peaks)-Math.min(...peaks)<=2){
        for(let j=i;j<i+size;j++)clips[j].tone??='flat';
      }else if(size===3&&(review.span>11||review.repetitive)&&Math.abs(peaks[1]-peaks[0])>7&&
        Math.abs(peaks[2]-peaks[1])>4&&(peaks[1]-peaks[0])*(peaks[2]-peaks[1])<0){
        for(let j=i;j<i+size;j++)clips[j].tone='swing';
      }
    }
  }
}
function effectiveRaw(trait,policy) {
  const change=trait?.intonation;
  if((!isHolistic(policy)&&policy!==LEGACY)||trait?.manualOverride||change?.version!==policy||
      change.base!==trait.raw||!Number.isFinite(change.proposed)||change.proposed<0||change.proposed>100)return trait?.raw;
  if(policy===LEGACY||change.blended==null)return change.proposed>=trait.raw-6&&change.proposed<=trait.raw+8?change.proposed:trait.raw;
  const other=trait.measure==='prosody'?trait.acousticFluency:trait.accuracy;
  const expected=Number.isFinite(other)&&other>=0&&other<=100?(trait.raw+other)/2:trait.raw;
  return change.blended===expected?change.proposed:trait.raw;
}
module.exports={VERSION,isHolistic,LEGACY,assess,effectiveRaw,hasTime,adjustment,reward,evaluate,shadow,confirmRestarts};
