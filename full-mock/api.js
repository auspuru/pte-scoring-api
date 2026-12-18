'use strict';
const express = require('express');
const path = require('node:path');
const fs = require('node:fs/promises');
const { loadPaper, registeredPapers, digest, assertReleased } = require('./paper');
const { createStore, fail } = require('./store');
const session = require('./session');
const reports = require('./report');
const { createReviewer, limit:limitImageFeedback } = require('../mock-image-feedback');

function installFullMock(app, { pool, directory, verifyToken, getAccount, canPreview = ({ account }) => account.role === 'admin', now = Date.now, paper = loadPaper(), papers = registeredPapers({ activeOnly: true }), sectionTransitions = true, assessment, requireAdmin, deliveryReassessment = {}, variant = 'full', legacyAttempts, imageFeedbackModel } = {}) {
  if (!['full','listening'].includes(variant)) throw Error('Unsupported mock engine.');
  const listening = variant === 'listening';
  const selectedPapers = new Map(papers.map(value => [value.id, value]));
  selectedPapers.set(paper.id, paper);
  const store = createStore({ pool, directory,namespace:listening?'listening_mock':'full_mock' }), router = express.Router();
  const assessor = assessment ? require('./assessment').createEngine({ store, now, paper, ...(listening?{papers}:{}), ...assessment }) : null;
  const reviewImageFeedback = createReviewer(imageFeedbackModel);
  let sweep, deliveryReview;
  const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(error => res.status(error.status || 503).json({ error: error.status ? error.message : 'This action could not finish. Your saved responses are retained; retry when connected.' }));
  if (requireAdmin && assessor) {
    const support = require('./exclusions').createSupport({ store, now, validate:assessor.validate });
    const admin = express.Router();
    admin.use(requireAdmin, (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
    admin.get('/:username/attempts', wrap(async(req,res)=>{if(!await getAccount(req.params.username))throw fail('Account not found.',404);res.json({owner:req.params.username,attempts:(await store.list(req.params.username)).filter(s=>s.status==='submitted').map(s=>({id:s.id,submittedAt:s.submittedAt,paperId:s.paperId,paperVersion:s.paperVersion}))});}));
    admin.get('/:username/:id/scoring', wrap(async (req, res) => res.json(await support.inspect(req.params.username, req.params.id))));
    admin.post('/:username/:id/scoring/review', wrap(async(req,res)=>{await assessor.review(req.params.username,req.params.id,req.body||{});res.json(await support.inspect(req.params.username,req.params.id));}));
    // Listening shares the instructor ledger, not the Full Mock repair tools.
    if (!listening) {
      admin.get('/:username/:id/scoring/recordings/:questionId/:segment', wrap(async(req,res)=>{
        const {username,id,questionId,segment}=req.params;
        const record=await store.get(username,id);
        if(!record||record.state.status!=='submitted')throw fail('Submitted attempt not found.',404);
        const candidate=record.paper.questions.find(row=>row.id===questionId);
        if(!candidate)throw fail('Review item not found.',404);
        const {response}=reports.reviewItem(record.paper,record.state,candidate.question.id);
        const audio=await reports.recordingBytes(username,id,response,segment,store.getChunk);
        res.set('X-Content-Type-Options','nosniff').type(audio.mime).send(audio.bytes);
      }));
      admin.post('/:username/:id/scoring/retry-unavailable', wrap(async(req,res)=>{
        await assessor.retryUnavailable(req.params.username,req.params.id,req.body||{});
        res.json(await support.inspect(req.params.username,req.params.id));
      }));
      admin.post('/:username/:id/scoring/exclude-audio', wrap(async (req, res) => res.json(await support.exclude(req.params.username, req.params.id, req.body))));
      admin.post('/:username/:id/scoring/exclude-delivery', wrap(async (req, res) => res.json(await support.excludeDelivery(req.params.username, req.params.id, req.body))));
      deliveryReview = require('./delivery-reassessment').create({assessContent:assessor.prepareContent,recoverDelivery:assessor.recoverDelivery,
        reassessCurrent:assessor.reassessCurrent,currentSnapshotFor:assessor.snapshotFor,...deliveryReassessment, store, now, validate:assessor.validate});
      admin.get('/:username/:id/scoring/delivery', wrap(async(req,res)=>res.json(await deliveryReview.inspect(req.params.username,req.params.id))));
      admin.post('/:username/:id/scoring/delivery/send', wrap(async(req,res)=>res.json(await deliveryReview.send(req.params.username,req.params.id,req.body||{}))));
      admin.post('/:username/:id/scoring/delivery/publish', wrap(async(req,res)=>res.json(await deliveryReview.publish(req.params.username,req.params.id,req.body||{}))));
      admin.post('/:username/:id/scoring/delivery/discard', wrap(async(req,res)=>res.json(await deliveryReview.discard(req.params.username,req.params.id,req.body||{}))));
    }
    app.use(listening?'/api/admin/listening-mocks':'/api/admin/full-mocks', admin);
  }
  router.use(wrap(async (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin' });
    const token = req.headers['x-session-token'] || '', uid = verifyToken(token), account = uid && await getAccount(uid);
    if (!account || account.blocked) throw fail('Please sign in to your practice account.', 401);
    req.fullMock = { uid, preview: !!await canPreview({ account, token, uid, req }) };
    if (req.is('application/json') && JSON.stringify(req.body || {}).length > 20000) throw fail('This request is too large.', 413);
    next();
  }));
  router.use(require('express-rate-limit')({ windowMs: 60000, max: 360, keyGenerator: req => req.fullMock.uid,
    standardHeaders: true, legacyHeaders: false, message: { error: 'Please wait briefly before retrying.' } }));
  function available(context, selected = paper) { if (context.preview) return true; try { assertReleased(selected); return true; } catch { return false; } }
  async function settle(record, uid) {
    if (assessor && record.state.status === 'submitted') {
      try {
        record.state = await assessor.finalizeDeadline(uid, record.state.id, record);
        if (record.state.assessment?.status === 'not-requested') record.state = await assessor.request(uid, record.state.id);
        else if (['needs-attention','complete'].includes(record.state.assessment?.status)) record.state = await assessor.wakeMedia(uid, record.state.id) || record.state;
      } catch (error) { if (error.status !== 409) throw error; record.state.assessment = { ...record.state.assessment, displayStatus: 'version-mismatch' }; }
    }
    return record;
  }
  async function read(uid, id, context, { forHistory = false } = {}) {
    const record = await store.get(uid, id);
    if (!record && forHistory) return null;
    if (!record) throw fail('Attempt not found.', 404);
    if (context && record.state.preview && !context.preview) throw fail('This draft attempt is restricted to authorised preview users.', 403);
    const { state } = record, { snapshot, snapshotHash } = state.assessment || {};
    const verified = digest(record.paper) === state.paperHash;
    // Never wake or publish a mismatched record. Keep the other saved reports
    // accessible without swallowing operational errors or relaxing detail checks.
    if (forHistory && (!verified || (state.status === 'submitted' &&
        (snapshot ? snapshot.paperHash !== state.paperHash || digest(snapshot) !== snapshotHash : listening || !!snapshotHash)))) {
      return { state, unverified: true };
    }
    if (!verified) throw fail('The saved paper could not be verified. Your responses are retained.', 503);
    if (state.status === 'active') record.state = await store.update(uid, id, saved => session.reconcile(saved, record.paper, now()));
    return settle(record, uid);
  }
  const view = record => session.present(record.state, record.paper, now());
  async function change(req, transform, { controlling = true } = {}) {
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock);
    record.state = await store.update(req.fullMock.uid, req.params.id, state => {
      session.reconcile(state, record.paper, now());
      if (controlling) session.control(state, req.headers['x-full-mock-control'], now());
      transform(state, record.paper); return state;
    });
    return settle(record, req.fullMock.uid);
  }
  router.get('/catalog', wrap(async (req, res) => {
    const visible = [...selectedPapers.values()].filter(value => available(req.fullMock, value));
    res.json({ available: visible.length > 0, preview: visible.some(value => value.status !== 'released'),
      papers: visible.map(value => ({ id: value.id, version: value.version, title: value.title, questionCount: value.questions.length, taskTypeCount: new Set(value.questions.map(c=>c.question.type)).size, ...(value.estimatedMinutes?{minutes:value.estimatedMinutes}:{}),preview: value.status !== 'released' })) });
  }));
  // Poll only the saved submission. Never reconcile clocks or wake assessment here.
  if (listening) router.get('/attempts/:id/summary', wrap(async (req, res) => {
    const record = await store.get(req.fullMock.uid, req.params.id);
    if (!record || record.state.status !== 'submitted' || (record.state.preview && !req.fullMock.preview))
      throw fail('Submitted attempt not found.', 404);
    if (digest(record.paper) !== record.state.paperHash) throw fail('Saved paper could not be verified.', 503);
    if (assessor) record.state = await assessor.finalizeDeadline(req.fullMock.uid, req.params.id, record);
    res.json(reports.summary(record.paper, record.state, now()));
  }));
  router.get('/attempts', wrap(async (req, res) => {
    const saved = (await store.list(req.fullMock.uid)).filter(state => !state.preview || req.fullMock.preview).sort((a, b) => b.createdAt - a.createdAt);
    const rows = [];
    for (const state of saved) {
      const record = await read(req.fullMock.uid, state.id, req.fullMock, {forHistory:true});
      if (!record) continue;
      if (record.unverified) {
        const { id, title, createdAt, submittedAt, status, responses, paperId } = record.state;
        rows.push({ id, title, createdAt, submittedAt, status, ...(listening ? {module:'listening'} : {}),
          durationSeconds:Math.max(0, Math.round(((submittedAt || now()) - createdAt) / 1000)),
          ...(status === 'active' ? {completedCount:responses.slice(1).filter(row=>row?.sealed).length,
            expectedCount:selectedPapers.get(paperId)?.questions.length ?? '–'} : {}),
          ready:false, assessmentStatus:require('../mock-result-review').held(record.state) ? 'awaiting-instructor' : 'version-mismatch' });
        continue;
      }
      rows.push(reports.summary(record.paper, record.state, now()));
    }
    res.json(rows);
  }));
  if(listening)router.get('/legacy-attempts',wrap(async(req,res)=>res.json(legacyAttempts?await legacyAttempts(req.fullMock.uid):[])));
  router.post('/attempts', wrap(async (req, res) => {
    const selected = selectedPapers.get(req.body?.paperId);
    if (!selected) throw fail('Unknown full mock.', 400);
    if (!available(req.fullMock, selected)) throw fail('This full mock is not available for student attempts yet.', 403);
    if (req.body?.checks?.microphone !== true || req.body?.checks?.playback !== true) throw fail('Complete the microphone and playback checks first.', 400);
    const make = (id, at) => {
      const state = session.create(id, selected, at, { preview: selected.status !== 'released' && req.fullMock.preview, assessmentSnapshot: assessor?.snapshotFor(selected), sectionTransitions, allQuestions:true });
      if (state.assessment) state.assessment.deadlinePolicy = require('./exclusions').DEADLINE_VERSION;
      return state;
    };
    let record = await store.create(req.fullMock.uid, req.body.id, selected, make, now());
    record = await read(req.fullMock.uid, record.state.id, req.fullMock);
    if (record.state.status === 'submitted' && record.state.id !== req.body.id) record = await store.create(req.fullMock.uid, req.body.id, selected, make, now());
    res.json(view(record));
  }));
  router.get('/attempts/:id', wrap(async (req, res) => res.json(view(await read(req.fullMock.uid, req.params.id, req.fullMock)))));
  router.post('/attempts/:id/pause', wrap(async(req,res)=>res.json(view(await change(req,(state,savedPaper)=>session.pause(state,savedPaper,now(),req.body||{}))))));
  router.post('/attempts/:id/resume', wrap(async(req,res)=>res.json(view(await change(req,(state)=>session.resume(state,now(),req.body?.pauseId),{controlling:false})))));
  router.post('/attempts/:id/begin-section', wrap(async (req, res) => res.json(view(await change(req, (state, savedPaper) => session.beginSection(state, savedPaper, req.body?.transitionId, now()))))));
  router.post('/attempts/:id/assessment', wrap(async (req, res) => {
    if (!assessor) throw fail('Assessment is not enabled.', 503);
    await read(req.fullMock.uid, req.params.id, req.fullMock);
    const state = await assessor.request(req.fullMock.uid, req.params.id, { retry: req.body?.retry === true });
    res.status(202).json({ id: state.id, status: state.assessment.status });
  }));
  router.get('/attempts/:id/results', wrap(async (req, res) => {
    await read(req.fullMock.uid, req.params.id, req.fullMock);
    if (!assessor) throw fail('Assessment is not enabled.', 503);
    res.json(await assessor.results(req.fullMock.uid, req.params.id));
  }));
  router.get('/attempts/:id/report', wrap(async (req, res) => {
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock);
    res.json(reports.buildReport(record.paper, record.state, now()));
  }));
  if (!listening) router.post('/attempts/:id/review/:questionId/image-feedback', limitImageFeedback(req=>req.fullMock.uid), wrap(async (req, res) => {
    const record = await store.get(req.fullMock.uid, req.params.id);
    if (!record) throw fail('Attempt not found.', 404);
    if (record.state.preview && !req.fullMock.preview) throw fail('This draft attempt is restricted to authorised preview users.', 403);
    const {question, transcript} = reports.imageFeedbackInput(record.paper, record.state, req.params.questionId);
    const coaching = await reviewImageFeedback(req.fullMock.uid, record.state.id, question.id, question, transcript);
    if (!coaching) throw fail('Image feedback could not be completed. Try again later.', 503);
    res.json({coaching});
  }));
  router.get('/attempts/:id/review/:questionId/media/:asset', wrap(async (req, res) => {
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock);
    const { candidate } = reports.reviewItem(record.paper, record.state, req.params.questionId);
    const descriptor = candidate.audio?.entry.audioSha256 === req.params.asset ? candidate.audio : candidate.image?.sha256 === req.params.asset ? candidate.image : candidate.displayImage?.sha256 === req.params.asset ? candidate.displayImage : null;
    const asset = descriptor && record.paper.assets.find(value => value.path === descriptor.path && value.sha256 === req.params.asset);
    if (!asset) throw fail('Review media not found.', 404);
    const bytes = await fs.readFile(path.join(__dirname, '..', asset.path));
    if (require('./store').hash(bytes) !== asset.sha256) throw fail('Review media failed verification.', 503);
    res.type(asset.mime).send(bytes);
  }));
  router.get('/attempts/:id/review/:questionId/recordings/:segment', wrap(async (req, res) => {
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock);
    const { response } = reports.reviewItem(record.paper, record.state, req.params.questionId);
    const audio = await reports.recordingBytes(req.fullMock.uid, req.params.id, response, req.params.segment, store.getChunk);
    res.type(audio.mime).send(audio.bytes);
  }));
  router.post('/attempts/:id/claim', wrap(async (req, res) => res.json(view(await change(req, state => session.claim(state, req.body || {}, now()), { controlling: false })))));
  router.post('/attempts/:id/pulse', wrap(async (req, res) => res.json(view(await change(req, () => {})))));
  router.post('/attempts/:id/draft', wrap(async (req, res) => res.json(view(await change(req, (state, savedPaper) => session.saveDraft(state, savedPaper, req.body || {}))))));
  router.post('/attempts/:id/next', wrap(async (req, res) => res.json(view(await change(req, (state, savedPaper) => session.next(state, savedPaper, req.body || {}, now()))))));
  router.post('/attempts/:id/recover', wrap(async (req, res) => res.json(view(await change(req, (state, savedPaper) => session.recover(state, savedPaper, req.body || {}, now()), { controlling: false })))));
  router.post('/attempts/:id/segments', wrap(async (req, res) => res.json(view(await change(req, (state, savedPaper) => {
    const response = state.responses.find(value => value.token === req.body?.itemToken);
    if (response?.permit?.id !== req.body?.segmentId || response.permit.token !== req.body.segmentToken) session.control(state, req.headers['x-full-mock-control'], now());
    if (state.assessment?.deadlinePublication && response && !response.segments.some(segment => segment.id === req.body?.segmentId)) {
      const candidate = savedPaper.questions[state.responses.indexOf(response) - 1];
      if (candidate && state.assessment.exclusions?.[candidate.id]?.reason !== 'deadline-skipped' && response.reason !== 'skipped')
        throw fail('This recording was already assessed. The final report is saved.',409);
    }
    session.openSegment(state, savedPaper, req.body || {}, now());
  }, { controlling: false })))));
  router.post('/attempts/:id/end', wrap(async (req, res) => {
    if (req.body?.confirm !== true) throw fail('Confirm final submission.', 400);
    res.json(view(await change(req, (state, savedPaper) => session.end(state, savedPaper, now()))));
  }));
  router.put('/attempts/:id/segments/:segment/:sequence', express.raw({ type: ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/mpeg'], limit: '512kb' }), wrap(async (req, res) => {
    const sequence = Number(req.params.sequence), bytes = req.body, token = req.headers['x-full-mock-item'], secret = req.headers['x-full-mock-segment'];
    if (!Buffer.isBuffer(bytes) || !bytes.length || !Number.isInteger(sequence) || sequence < 0 || sequence > 255) throw fail('Invalid recording chunk.', 400);
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock);
    const { segment } = session.findSegment(record.state, token, req.params.segment, secret, now());
    const mime = req.get('Content-Type').split(';')[0]; if (segment.mime !== mime) throw fail('Recording format changed.', 400);
    if (segment.finished && !segment.chunks[sequence]) throw fail('This recording is already finalised.');
    const { hash } = require('./store'), metadata = { sha256: hash(bytes), bytes: bytes.length, stored: false };
    // Reserve quota before writing bytes. A failed write remains pending and an
    // identical retry can finish it; simultaneous uploads cannot bypass limits.
    await store.update(req.fullMock.uid, req.params.id, state => { session.registerChunk(state, token, req.params.segment, secret, sequence, metadata, now()); return state; });
    await store.putChunk(req.fullMock.uid, req.params.id, req.params.segment, sequence, mime, bytes);
    record.state = await store.update(req.fullMock.uid, req.params.id, state => { const { segment: saved } = session.findSegment(state, token, req.params.segment, secret, now()); saved.chunks[sequence].stored = true; return state; });
    await settle(record,req.fullMock.uid);
    res.json({ saved: true, ...metadata, stored: true });
  }));
  router.post('/attempts/:id/segments/:segment/finish', wrap(async (req, res) => res.json(view(await change(req, state => session.finishSegment(state, req.body.itemToken, req.params.segment, req.body.segmentToken, req.body.chunks, now()), { controlling: false })))));
  router.post('/attempts/:id/events', wrap(async (req, res) => {
    const allowed = ['tab-hidden', 'window-blur', 'media-failure', 'microphone-interrupted', 'recording-resumed', 'local-storage-failure',
      'fullscreen-exit', 'fullscreen-required', 'external-paste-blocked', 'external-drop-blocked'];
    if (!allowed.includes(req.body?.reason)) throw fail('Invalid event.', 400);
    await change(req, state => { if (state.events.length < 500) state.events.push({ reason: req.body.reason, receivedAt: now(), index: state.index }); }, { controlling: false });
    res.json({ saved: true });
  }));
  router.get('/attempts/:id/media/:asset', wrap(async (req, res) => {
    const record = await read(req.fullMock.uid, req.params.id, req.fullMock), state = record.state;
    if (state.status !== 'active') throw fail('Question media is not available.', 404);
    const candidate = session.item(record.paper, state.index);
    const descriptor = candidate.audio?.entry.audioSha256 === req.params.asset ? candidate.audio : candidate.image?.sha256 === req.params.asset ? candidate.image : candidate.displayImage?.sha256 === req.params.asset ? candidate.displayImage : null;
    if (!descriptor || descriptor === candidate.audio && now() >= state.current.promptEndsAt) throw fail('Question media is not available.', 404);
    const asset = record.paper.assets.find(value => value.path === descriptor.path && value.sha256 === req.params.asset);
    if (!asset) throw fail('Question media is not available.', 404);
    const bytes = await fs.readFile(path.join(__dirname, '..', asset.path));
    const { hash } = require('./store'); if (hash(bytes) !== asset.sha256) throw fail('Question media failed verification.', 503);
    res.type(asset.mime).send(bytes);
  }));
  router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error.status || 503).json({ error: error.status === 413 ? 'This recording chunk is too large.' : 'This request could not be read. Retry the saved action.' });
  });
  app.use(listening?'/api/listening-mocks':'/api/full-mocks', router);
  async function reconcileAll() {
    for (const value of await store.active(now())) { try { await read(value.uid, value.id); } catch { /* A transient failure retains the existing attempt. */ } }
  }
  function start() { assessor?.start(); if (!sweep) { const tick=()=>Promise.allSettled([reconcileAll(),deliveryReview?.recover()]);sweep = setInterval(tick, 10000); sweep.unref?.();deliveryReview?.recover().catch(()=>{}); } }
  function stop() { clearInterval(sweep); sweep = null; return assessor?.stop(); }
  return { store, assessor, start, stop, reconcileAll };
}
module.exports = { installFullMock };
