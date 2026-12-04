'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { exact } = require('../speaking-scoring');

const MIME = { '.wav':'audio/wav', '.webm':'audio/webm', '.mp4':'audio/mp4', '.mp3':'audio/mpeg' };
const CATEGORIES = ['correct','dropped','swapped','other'];

async function validateManifest(file) {
  const rows = JSON.parse(await fs.readFile(file, 'utf8'));
  if (!Array.isArray(rows) || !rows.length) throw Error('Supply a nonempty JSON array of teacher-marked cases.');
  const ids = new Set();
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
  }
  return { cases:rows.length };
}

async function main([manifest, mode, ...extra]) {
  if (!manifest || (mode && mode!=='--validate-only') || extra.length) {
    throw Error('Usage: node scripts/compare-speaking-rs-content.js <manifest.json> [--validate-only]');
  }
  return validateManifest(manifest);
}

main(process.argv.slice(2)).then(
  result=>console.log(JSON.stringify(result,null,2)),
  error=>{ console.error(error.message); process.exitCode=1; }
);
