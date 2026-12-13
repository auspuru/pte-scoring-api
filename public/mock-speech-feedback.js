(function (root) {
  'use strict';

  const rate = 8000;
  const frameSize = 400;
  const hopSize = 200;
  const minimumLag = Math.floor(rate / 550);
  const maximumLag = Math.ceil(rate / 75);
  const maximumSeconds = 130;

  function percentile(sorted, fraction) {
    return sorted[Math.round((sorted.length - 1) * fraction)];
  }

  const cycle = new Float32Array(frameSize);
  const correlations = new Float32Array(maximumLag + 1);

  // The live analyser and the saved-audio worker both use 50 ms frames at 8 kHz.
  function pitchFrame(samples, start = 0, levels = null) {
    if (start + frameSize > samples.length) return null;
    let mean = 0, energy = 0;
    for (let i = 0; i < frameSize; i++) mean += samples[start + i] / frameSize;
    for (let i = 0; i < frameSize; i++) {
      cycle[i] = samples[start + i] - mean;
      energy += cycle[i] ** 2;
    }
    const rms = Math.sqrt(energy / frameSize);
    if (!Number.isFinite(rms) || rms < .006) return null;
    let strongest = .82;
    for (let lag = minimumLag; lag <= maximumLag; lag++) {
      let cross = 0, left = 0, right = 0;
      for (let i = 0; i < frameSize - maximumLag; i++) {
        const a = cycle[i], b = cycle[i + lag];
        cross += a * b;
        left += a * a;
        right += b * b;
      }
      correlations[lag] = cross / Math.sqrt(left * right);
      strongest = Math.max(strongest, correlations[lag] || 0);
    }
    // The first credible peak avoids measuring a multiple of the period.
    for (let lag = minimumLag + 1; lag < maximumLag; lag++) {
      const peak = correlations[lag];
      if (!Number.isFinite(peak) || peak < Math.max(.82, strongest * .94) || peak < correlations[lag - 1] || peak < correlations[lag + 1]) continue;
      const curve = correlations[lag - 1] - 2 * peak + correlations[lag + 1];
      const shift = curve ? (correlations[lag - 1] - correlations[lag + 1]) / (2 * curve) : 0;
      const frequency = rate / (lag + shift);
      if (!Number.isFinite(frequency)) continue;
      if (levels) levels.push(rms);
      return frequency;
    }
    return null;
  }

  function pitchVariation(samples, frames) {
    if (samples.length > rate * maximumSeconds) return null;
    const pitches = [], levels = [];
    for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
      const frequency = pitchFrame(samples, start, levels);
      if (frequency !== null) pitches.push(frequency);
      if (frames) {
        let energy = 0;
        for (let i=0;i<frameSize;i++) energy += samples[start+i] ** 2;
        frames.push({t:(start+frameSize/2)/rate, hz:frequency,
          db:10*Math.log10(Math.max(1e-10,energy/frameSize))});
      }
    }
    // Require two seconds of voiced frames and reject steady background tones.
    if (pitches.length * hopSize < rate * 2) return null;
    levels.sort((a, b) => a - b);
    if (percentile(levels, .9) < 1.4 * percentile(levels, .1)) return null;
    pitches.sort((a, b) => a - b);
    const semitones = Math.round(120 * Math.log2(percentile(pitches, .95) / percentile(pitches, .05))) / 10;
    return { semitones, limitedVariation: semitones < 5 };
  }

  function analyse(samples) {
    if (!samples.length || samples.length > rate * maximumSeconds) return null;
    const frames=[];
    const summary=pitchVariation(samples, frames);
    const baseline=percentile(frames.map(f=>f.hz).filter(Boolean).sort((a,b)=>a-b),.5);
    for (const frame of frames) {
      frame.st=frame.hz ? 12*Math.log2(frame.hz/baseline) : null;
      delete frame.hz;
    }
    return {duration:samples.length/rate,frames,semitones:null,...summary};
  }

  function pitchSummary(result, compact) {
    if (!Number.isFinite(result?.semitones)) return compact ? 'Pitch variation unavailable' : 'Intonation feedback is unavailable for this recording.';
    const range = 'Pitch variation: about ' + result.semitones.toFixed(1) + ' semitones';
    const guidance = result.limitedVariation ? 'Try stressing the key words naturally.'
      : result.semitones > 10 ? 'A wider range can be natural. Let the meaning guide your emphasis.'
      : 'Within the practice range.';
    return range + ' · Practice target 5–10 semitones. ' + guidance;
  }

  function azureSummary(scores) {
    if (!scores) return '';
    const values = [['Pronunciation accuracy', scores.accuracy], ['Fluency', scores.fluency], ['Prosody', scores.prosody]]
      .filter(([, score]) => Number.isFinite(score) && score >= 0 && score <= 100)
      .map(([label, score]) => label + ' ' + score + '/100');
    if (scores.monotone === true) values.push('Monotone detected');
    if (scores.monotone === false) values.push('Monotone not detected');
    return values.join(' · ');
  }

  if (typeof module === 'object' && module.exports) {
    module.exports = { analyse, pitchVariation, pitchFrame, pitchSummary, azureSummary };
  } else if (!root.document) {
    root.onmessage = ({ data }) => root.postMessage(analyse(data));
  } else {
    const workerUrl = root.document.currentScript.src;
    const measurements = new WeakMap();

    async function measure(blob) {
      const Context = root.OfflineAudioContext || root.webkitOfflineAudioContext;
      if (!Context || !root.Worker || !blob.size || blob.size > 12 * 1024 * 1024) return null;
      const context = new Context(1, 1, rate);
      const audio = await context.decodeAudioData(await blob.arrayBuffer());
      if (audio.duration > maximumSeconds) return null;
      const samples = audio.getChannelData(0).slice();
      return new Promise(resolve => {
        const worker = new root.Worker(workerUrl);
        const timeout = root.setTimeout(() => finish(null), 12000);
        function finish(value) {
          root.clearTimeout(timeout);
          worker.terminate();
          resolve(value);
        }
        worker.onmessage = event => finish(event.data);
        worker.onerror = () => finish(null);
        worker.postMessage(samples, [samples.buffer]);
      });
    }

    function review(blob) {
      if (!measurements.has(blob)) measurements.set(blob, measure(blob).catch(() => null));
      return measurements.get(blob);
    }

    async function show(blob, target, { compact = false } = {}) {
      const result = await review(blob);
      if (!target.isConnected) return;
      target.textContent = pitchSummary(result, compact);
    }

    root.MockSpeechFeedback = { show, review, pitchFrame, azureSummary };
  }
}(typeof self === 'undefined' ? globalThis : self));
