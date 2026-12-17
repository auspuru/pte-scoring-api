'use strict';
const { TASKS } = require('../full-mock/blueprint');

// Only expose aggregate counts and clock estimates. No question content or order.
function preparation(paper) {
  const sections = new Map();
  const intro = paper.skipIntroduction !== true;
  for (const { question: q, audio } of paper.questions) {
    const task = TASKS.find(item => item.type === q.type);
    const key = task.section === 'speaking-writing' ? (['swt','essay'].includes(q.type) ? 'writing' : 'speaking') : task.section;
    if (!sections.has(key)) {
      const name = paper.sections?.[key]?.title || ({
        speaking: 'Speaking', writing: 'Writing', reading: 'Reading', listening: 'Listening'
      })[key];
      const seconds = key === 'reading' ? paper.clockPolicy.readingSeconds
        : key === 'listening' ? paper.clockPolicy.listeningAfterSstSeconds
        : intro && key === 'speaking' ? paper.introduction.preparationSeconds + paper.introduction.responseSeconds : 0;
      sections.set(key, { name, seconds, items: {} });
    }
    const part = sections.get(key);
    part.items[task.label] = (part.items[task.label] || 0) + 1;
    if (task.section === 'speaking-writing') {
      part.seconds += q.seconds + (q.preparation || 0) + (q.startCueMs || 0) / 1000;
      if (audio) part.seconds += (q.playbackDelaySeconds || 0) + audio.entry.seconds;
    } else if (q.type === 'sst') part.seconds += q.seconds; // Includes playback.
  }
  return { intro, sections: [...sections.values()].map(part => ({ ...part, seconds: Math.ceil(part.seconds) })) };
}

const fs = require('node:fs');
const path = require('node:path');
function build() {
  const profiles = [], papers = {};
  for (const source of ['full-mock','listening-skill']) {
    const directory = path.resolve(__dirname,'../content',source,'papers');
    for (const file of fs.readdirSync(directory).sort().filter(name => /\.v\d+\.json$/.test(name))) {
      const paper = JSON.parse(fs.readFileSync(path.join(directory,file),'utf8'));
      const { intro, sections } = preparation(paper);
      const profile = JSON.stringify({ intro, sections: sections.map(({ name, items }) => ({ name, items })) });
      if (!profiles.includes(profile)) profiles.push(profile);
      const seconds = sections.map(part => part.seconds);
      if (!seconds.every(t => Number.isFinite(t) && t > 0)) throw Error('Invalid time in ' + file);
      papers[paper.id + '@' + paper.version] = [profiles.indexOf(profile), ...seconds];
    }
  }
  return '  const prepProfiles = ' + JSON.stringify(profiles.map(v => JSON.parse(v)),null,2) +
    ';\n  const prepPapers = {\n' + Object.entries(papers).map(([id, data]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(data)).join(',\n') + '\n  };';
}
if (require.main === module) {
  const file = path.resolve(__dirname,'../public/full-mock-client.js');
  const client = fs.readFileSync(file,'utf8');
  fs.writeFileSync(file,client.replace(/  const prepProfiles = [\s\S]*?\n  \/\/ End generated/,build()+'\n  // End generated'));
}
module.exports = {build};
