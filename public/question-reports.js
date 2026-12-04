(function () {
  'use strict';

  const escape = value => String(value).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);

  function button(task, questionId, title = '', context = 'Practice') {
    if (!task || questionId == null || questionId === '') return '';
    return '<button type="button" class="portal-button question-report-button" data-question-report' +
      ' data-report-task="' + escape(task) + '" data-report-id="' + escape(questionId) +
      '" data-report-title="' + escape(String(title ?? '').slice(0, 300)) + '" data-report-context="' + escape(String(context).slice(0, 300)) +
      '">Report question</button>';
  }

  function token() {
    if (typeof sessionToken === 'string' && sessionToken) return sessionToken;
    try {
      return sessionStorage.getItem('pte_session_token') ||
        localStorage.getItem('pte_session_token') || '';
    } catch { return ''; }
  }

  document.addEventListener('click', event => {
    const trigger = event.target.closest?.('[data-question-report]');
    if (!trigger) return;
    event.preventDefault();
    event.stopPropagation();
    if (document.querySelector('.question-report-dialog[open]')) return;

    const { reportTask: task, reportId: questionId, reportTitle: title, reportContext: context } = trigger.dataset;
    const owner = token();
    const dialog = document.createElement('dialog');
    dialog.className = 'question-report-dialog';
    dialog.setAttribute('aria-labelledby', 'question-report-heading');
    dialog.innerHTML = '<form><h2 id="question-report-heading">Report question</h2><p data-report-title></p>' +
      '<label for="question-report-message">What would you like to ask or flag?</label>' +
      '<textarea id="question-report-message" rows="5" maxlength="2000" required autofocus></textarea>' +
      '<p role="status" aria-live="polite"></p><div class="question-report-actions">' +
      '<button type="button" class="portal-button" data-report-close>Cancel</button>' +
      '<button type="submit" class="portal-button primary">Send to admin</button></div></form>';
    dialog.querySelector('[data-report-title]').textContent = title || task;
    const form = dialog.querySelector('form');
    const message = dialog.querySelector('textarea');
    const submit = dialog.querySelector('[type="submit"]');
    const close = dialog.querySelector('[data-report-close]');
    const status = dialog.querySelector('[role="status"]');
    const timed = trigger.closest('.portal-exam-surface');
    if (timed) {
      const note = document.createElement('p');
      note.textContent = 'The mock timer continues while this form is open.';
      status.before(note);
    }
    (timed || document.body).append(dialog);
    // Keep report editing separate from question navigation and answer shortcuts.
    for (const type of ['keydown', 'input', 'change']) {
      dialog.addEventListener(type, event => event.stopPropagation());
    }
    close.addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      dialog.remove();
      if (trigger.isConnected) trigger.focus({ preventScroll: true });
    }, { once: true });
    form.addEventListener('submit', async event => {
      event.preventDefault();
      event.stopPropagation();
      if (submit.disabled) return;
      if (!owner || owner !== token()) {
        status.textContent = 'Sign in again to send your report.';
        return;
      }
      const text = message.value.trim();
      if (!text) {
        status.textContent = 'Enter a question or describe the issue.';
        message.focus();
        return;
      }
      submit.disabled = true;
      message.readOnly = true;
      status.textContent = 'Sending report…';
      try {
        const response = await fetch('/api/question-reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Session-Token': owner },
          body: JSON.stringify({ task, questionId, title, context, message: text })
        });
        if (!response.ok) {
          const result = await response.json().catch(() => ({}));
          throw new Error(result.error || 'Could not send your report. Please try again.');
        }
        status.textContent = 'Your report was sent to the admin.';
        submit.hidden = true;
        close.textContent = 'Done';
        close.focus();
      } catch (error) {
        status.textContent = error.message;
        message.readOnly = false;
        submit.disabled = false;
      }
    });
    dialog.showModal();
  }, true);

  window.QuestionReports = { button };
})();
