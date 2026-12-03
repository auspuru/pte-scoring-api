'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { grade, SINGLE_REVIEW_VERSION, SINGLE_REVIEW_V2 } = require('../speaking-pearson-content');
const { exact, tokens } = require('../speaking-scoring');

const MIME = { '.wav':'audio/wav', '.webm':'audio/webm', '.mp4':'audio/mp4', '.mp3':'audio/mpeg' };
const VERSIONS = [SINGLE_REVIEW_VERSION, SINGLE_REVIEW_V2];
const CATEGORIES = ['correct','dropped','swapped','other'];
const RUNS = 3;
const sha256 = value => createHash('sha256').update(value).digest('hex');

async function validateManifest(file) {
  const rows = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!Array.isArray(rows) || !rows.length) throw Error('Supply a nonempty JSON array of teacher-marked cases.');
  const ids = new Set(), cases = [];
  for (const [index, row] of rows.entries()) {
    if (!row || !/^[a-zA-Z0-9_-]{1,60}$/.test(row.id ?? '') || ids.has(row.id) ||
        typeof row.audio !== 'string' || !Object.hasOwn(MIME, path.extname(row.audio).toLowerCase()) ||
        typeof row.target !== 'string' || !row.target.trim() || typeof row.title !== 'string' ||
        typeof row.spoken !== 'string' ||
        !Number.isInteger(row.teacherContent) || row.teacherContent < 0 || row.teacherContent > 3 ||
        !CATEGORIES.includes(row.category)) {
      throw Error(`Invalid or duplicate case at row ${index + 1}.`);
    }
    // The teacher's verbatim words must produce the teacher's mark under the server's own rule.
    const expected = exact({ type:'rs', text:row.target }, row.spoken).total;
    if (expected !== row.teacherContent) {
      throw Error(`Case ${row.id}: teacherContent is ${row.teacherContent} but the spoken words score ${expected}.`);
    }
    ids.add(row.id);
    const audio = path.resolve(path.dirname(file), row.audio);
    const bytes = await fs.readFile(audio).catch(() => null);
    if (!bytes?.length) throw Error(`Missing or empty recording for case ${row.id}.`);
    cases.push({ ...row, audio, mime:MIME[path.extname(audio).toLowerCase()], recordingHash:sha256(bytes) });
  }
  return cases;
}

// Target words the model reported that the teacher did not hear.
function addedTargetWords(target, spoken, heard) {
  const count = (words, word) => words.filter(item => item === word).length;
  const t = tokens(target), s = tokens(spoken), h = tokens(heard);
  return [...new Set(t)].flatMap(word => {
    const extra = Math.min(count(h,word),count(t,word)) - Math.min(count(s,word),count(t,word));
    return Array(Math.max(0,extra)).fill(word);
  });
}

async function assessOnce(item, question, recording, version) {
  try {
    const result = await grade(question, recording, { singleReview:version });
    if (!result) return { error:'unverified' };
    if (result.version !== version) {
      throw Object.assign(Error(`Asked for ${version} but received ${result.version}.`), { fatal:true });
    }
    const target = question.text;
    return {
      mark:result.total,
      transcript:result.transcript,
      addedTargetWords:addedTargetWords(target, item.spoken, result.transcript),
      // Also catches a swapped order being put back.
      moreInOrder:exact(question, result.transcript).matched > exact(question, item.spoken).matched
    };
  } catch (error) {
    if (error.fatal || [401,403,404].includes(error.status)) throw error;
    return { error:String(error.status || error.code || error.message).slice(0,120) };
  }
}

function summarize(rows, version) {
  const runs = rows.flatMap(row => row.runs[version].map(run => ({ ...run, teacher:row.teacherContent })));
  const scored = runs.filter(run => Number.isInteger(run.mark));
  return {
    assessed:scored.length,
    unavailable:runs.length-scored.length,
    exact:scored.filter(run=>run.mark===run.teacher).length,
    overmarked:scored.filter(run=>run.mark>run.teacher).length,
    undermarked:scored.filter(run=>run.mark<run.teacher).length,
    addedTargetWords:scored.filter(run=>run.addedTargetWords.length).length,
    moreInOrder:scored.filter(run=>run.moreInOrder).length,
    unstableCases:rows.filter(row=>new Set(row.runs[version].map(run=>run.mark ?? 'none')).size>1).length
  };
}

async function main([manifest, mode, ...extra]) {
  if (!manifest || (mode && mode!=='--validate-only') || extra.length) {
    throw Error('Usage: node scripts/compare-speaking-rs-content.js <manifest.json> [--validate-only]');
  }
  if (VERSIONS.some(version => typeof version !== 'string') || new Set(VERSIONS).size !== VERSIONS.length) {
    throw Error('speaking-pearson-content must export two different single-review versions.');
  }
  const cases = await validateManifest(manifest);
  if (mode) return { cases:cases.length };
  if (!process.env.OPENAI_API_KEY) throw Error('OPENAI_API_KEY is required to run the approved recording comparison.');

  const rows = [];
  for (const item of cases) {
    const { id, audio, mime, recordingHash, title, target, spoken, teacherContent, category } = item;
    const bytes = await fs.readFile(audio).catch(() => null);
    if (!bytes || sha256(bytes)!==recordingHash) throw Error(`The recording changed after validation for case ${id}.`);
    const question = { type:'rs', title, text:target };
    const recording = { mime, hash:recordingHash, data:bytes.toString('base64') };
    const runs = Object.fromEntries(VERSIONS.map(version => [version, []]));
    for (let run = 0; run < RUNS; run++) {
      // Alternate the order so neither version always goes first.
      for (const version of run % 2 ? [...VERSIONS].reverse() : VERSIONS) {
        runs[version].push(await assessOnce(item, question, recording, version));
      }
    }
    rows.push({ id, category, teacherContent, spoken, runs });
    console.error(`done ${rows.length}/${cases.length} ${id}`);
  }
  const complete = rows.filter(row => VERSIONS.every(version => row.runs[version].every(run => Number.isInteger(run.mark))));
  const table = subset => Object.fromEntries(VERSIONS.map(version => [version, summarize(subset, version)]));
  return {
    cases:rows.length,
    runsPerVersion:RUNS,
    all:table(rows),
    paired:table(complete),
    byCategory:Object.fromEntries(CATEGORIES.map(category => [category, table(rows.filter(row => row.category===category))])),
    rows
  };
}

main(process.argv.slice(2)).then(
  result=>console.log(JSON.stringify(result,null,2)),
  error=>{ console.error(error.message); process.exitCode=1; }
);
