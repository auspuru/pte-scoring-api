'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');

const pageSize = 50;
const limits = { task: 80, questionId: 180, title: 300, context: 300, message: 2000 };
const maxId = 9223372036854775807n;

function parseReport(body) {
  const report = {};
  for (const [key, limit] of Object.entries(limits)) {
    const field = body?.[key] ?? '';
    if (typeof field !== 'string' || field.length > limit || field.includes('\0')) return null;
    const value = field.trim();
    if (!value && (key === 'task' || key === 'questionId' || key === 'message')) return null;
    report[key] = value;
  }
  return report;
}

function validCursor(value) {
  return typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) && BigInt(value) <= maxId;
}

function createFileStore(directory) {
  return {
    async save(report) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      // Publish complete files atomically and without overwriting concurrent submissions.
      while (true) {
        const id = String(BigInt(Date.now()) * 1000000n + BigInt(randomInt(1000000)));
        const target = path.join(directory, id + '.json');
        const temporary = target + '.' + randomUUID() + '.tmp';
        try {
          await fs.writeFile(temporary, JSON.stringify({ ...report, id, created_at: new Date().toISOString() }), {
            mode: 0o600
          });
          await fs.link(temporary, target);
          return;
        } catch (error) {
          if (error.code !== 'EEXIST') throw error;
        } finally {
          await fs.rm(temporary, { force: true });
        }
      }
    },
    async list(before) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const ids = (await fs.readdir(directory))
        .filter(filename => filename.endsWith('.json'))
        .map(filename => filename.slice(0, -5))
        .filter(id => validCursor(id) && (before === null || BigInt(id) < BigInt(before)))
        .sort((a, b) => a.length === b.length ? b.localeCompare(a) : b.length - a.length)
        .slice(0, pageSize + 1);
      return await Promise.all(ids.map(async id => JSON.parse(await fs.readFile(path.join(directory, id + '.json'), 'utf8'))));
    }
  };
}

function createPostgresStore(pool) {
  return {
    async save(report) {
      await pool.query(
        'INSERT INTO question_reports (username, task, question_id, title, context, message) VALUES ($1,$2,$3,$4,$5,$6)',
        [report.username, report.task, report.question_id, report.title, report.context, report.message]
      );
    },
    async list(before) {
      const { rows } = await pool.query(
        `SELECT id::text AS id, username, task, question_id, title, context, message, created_at
         FROM question_reports
         WHERE ($1::bigint IS NULL OR question_reports.id < $1)
         ORDER BY question_reports.id DESC LIMIT $2`,
        [before, pageSize + 1]
      );
      return rows;
    }
  };
}

function installQuestionReports(app, { pool, directory, verifyToken, requireAdmin, rateLimit }) {
  const store = pool ? createPostgresStore(pool) : createFileStore(directory);
  const authorize = (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    // The portal's shared API middleware checks current account and session state.
    const username = verifyToken(req.get('x-session-token') || '');
    if (!username) return res.status(401).json({ error: 'Please sign in to report a question.' });
    req.questionReportUser = username;
    next();
  };
  const middleware = [authorize];
  if (rateLimit) middleware.push(rateLimit({
    windowMs: 60 * 1000,
    max: 12,
    keyGenerator: req => req.questionReportUser,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many reports. Please try again shortly.' }
  }));
  app.post('/api/question-reports', ...middleware, async (req, res) => {
    const report = parseReport(req.body);
    if (!report) return res.status(400).json({ error: 'Enter a question and a message of up to 2,000 characters.' });
    try {
      await store.save({
        username: req.questionReportUser,
        task: report.task,
        question_id: report.questionId,
        title: report.title,
        context: report.context,
        message: report.message
      });
      res.status(201).json({ success: true });
    } catch {
      res.status(503).json({ error: 'Your report could not be sent. Please try again.' });
    }
  });
  app.get('/api/admin/question-reports', requireAdmin, async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const before = req.query.before ?? null;
    if (before !== null && !validCursor(before)) return res.status(400).json({ error: 'Invalid report cursor.' });
    try {
      const rows = await store.list(before);
      const reports = rows.slice(0, pageSize);
      res.json({ reports, nextBefore: rows.length > pageSize ? reports.at(-1).id : null });
    } catch {
      res.status(503).json({ error: 'Question reports could not be loaded. Please try again.' });
    }
  });
}

module.exports = { installQuestionReports };
