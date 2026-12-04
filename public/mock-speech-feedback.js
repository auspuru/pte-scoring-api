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

  function pitchVariation(samples) {
    if (samples.length > rate * maximumSeconds) return null;
    const pitches = [], levels = [];
    const cycle = new Float32Array(frameSize);
    const correlations = new Float32Array(maximumLag + 1);
    for (let start = 0; start + frameSize <= samples.length; start += hopSize) {
      let mean = 0, energy = 0;
      for (let i = 0; i < frameSize; i++) mean += samples[start + i] / frameSize;
      for (let i = 0; i < frameSize; i++) {
        cycle[i] = samples[start + i] - mean;
        energy += cycle[i] ** 2;
      }
      const rms = Math.sqrt(energy / frameSize);
      if (rms < .006) continue;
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
        if (peak < Math.max(.82, strongest * .94) || peak < correlations[lag - 1] || peak < correlations[lag + 1]) continue;
        const curve = correlations[lag - 1] - 2 * peak + correlations[lag + 1];
        const shift = curve ? (correlations[lag - 1] - correlations[lag + 1]) / (2 * curve) : 0;
        pitches.push(rate / (lag + shift));
        levels.push(rms);
        break;
      }
    }
    // Require two seconds of voiced frames and reject steady background tones.
    if (pitches.length * hopSize < rate * 2) return null;
    levels.sort((a, b) => a - b);
    if (percentile(levels, .9) < 1.4 * percentile(levels, .1)) return null;
    pitches.sort((a, b) => a - b);
    const semitones = 12 * Math.log2(percentile(pitches, .9) / percentile(pitches, .1));
    return { semitones: Math.round(semitones * 10) / 10, limitedVariation: semitones < 2.5 };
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
    module.exports = { pitchVariation, azureSummary };
  } else if (!root.document) {
    root.onmessage = ({ data }) => root.postMessage(pitchVariation(data));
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

    async function show(blob, target, { compact = false } = {}) {
      if (!measurements.has(blob)) measurements.set(blob, measure(blob).catch(() => null));
      const result = await measurements.get(blob);
      if (!target.isConnected) return;
      if (compact) {
        target.textContent = !result ? 'Pitch variation unavailable' : result.limitedVariation
          ? 'Possible monotone delivery' : 'Pitch variation detected';
        return;
      }
      target.textContent = !result ? 'Intonation feedback is unavailable for this recording.' : result.limitedVariation
        ? 'Possible monotonous speech. Pitch varied by about ' + result.semitones + ' semitones. Try stressing key words and letting your pitch rise or fall naturally.'
        : 'Pitch variation detected. Your voice varied by about ' + result.semitones + ' semitones.';
    }

    root.MockSpeechFeedback = { show, azureSummary };
  }
}(typeof self === 'undefined' ? globalThis : self));
