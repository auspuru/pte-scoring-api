(function () {
  'use strict';

  const list = document.getElementById('questionReportsList');
  const status = document.getElementById('questionReportsStatus');
  const refresh = document.getElementById('questionReportsRefresh');
  const more = document.getElementById('questionReportsMore');
  const submittedTime = new Intl.DateTimeFormat('en-AU', {
    timeZone: 'Australia/Brisbane',
    dateStyle: 'medium',
    timeStyle: 'short'
  });
  let nextBefore = null;

  function render(report) {
    const article = document.createElement('article');
    const title = document.createElement('h3');
    title.textContent = report.title || report.question_id;
    const metadata = document.createElement('p');
    metadata.className = 'question-report-metadata';
    metadata.textContent = [
      report.username,
      report.task,
      report.question_id,
      report.context,
      submittedTime.format(new Date(report.created_at))
    ].filter(Boolean).join(' · ');
    const message = document.createElement('p');
    message.className = 'question-report-message';
    message.textContent = report.message;
    article.append(title, metadata, message);
    return article;
  }

  async function load(before = null) {
    if (refresh.disabled) return;
    refresh.disabled = true;
    more.disabled = true;
    status.textContent = 'Loading question reports…';
    try {
      const url = new URL('/api/admin/question-reports', window.location.origin);
      if (before !== null) url.searchParams.set('before', before);
      const response = await fetch(url, {
        cache: 'no-store',
        headers: { 'x-admin-key': adminKey },
        signal: AbortSignal.timeout(25000)
      });
      if (!response.ok) throw new Error('Unable to load question reports.');
      const data = await response.json();
      const reports = data.reports.map(render);
      if (before === null) list.replaceChildren();
      list.append(...reports);
      nextBefore = data.nextBefore ?? null;
      more.hidden = nextBefore === null;
      status.textContent = list.childElementCount ? '' : 'No question reports yet.';
    } catch {
      status.textContent = 'Unable to load question reports. Try again.';
    } finally {
      refresh.disabled = false;
      more.disabled = false;
    }
  }

  refresh.addEventListener('click', () => load());
  more.addEventListener('click', () => load(nextBefore));
  window.AdminQuestionReports = { load };
})();
