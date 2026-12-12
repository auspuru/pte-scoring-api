'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { loadPaper, registeredPapers } = require('../../full-mock/paper');
const session = require('../../full-mock/session');
const { createStore } = require('../../full-mock/store');
const { createEngine: createAssessmentEngine } = require('../../full-mock/assessment');
const adapters = require('../../full-mock/adapters');

const paper = loadPaper();
const papers = registeredPapers();
// Engines in this suite share the same validated, immutable paper catalogue.
const createEngine = options => createAssessmentEngine({ paper, papers, ...options });
const full = q => adapters.result(q, adapters.maxima(q));
async function fixture(t, options = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'full-mock-assessment-')), store = createStore({ directory });
  const id = randomUUID(), engines = [];
  await store.create('alice', id, paper, (key, at) => session.create(key, paper, at, { preview:true }), 1000);
  await store.update('alice', id, state => { session.end(state, paper, 1000); return state; });
  const engine = createEngine({ store, adapters:{ assess:async q => full(q) }, ...options }); engines.push(engine);
  t.after(async () => { for (const item of engines) { item.stop(); await item.drain(); } await fs.rm(directory, { recursive:true, force:true, maxRetries:3, retryDelay:10 }); });
  return { id, store, engine, engines, directory, state:async () => (await store.get('alice', id)).state };
}

module.exports = { paper, createEngine, full, fixture };
