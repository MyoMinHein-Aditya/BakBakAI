/* BakBak.ai frontend behaviour.
   No framework. State lives in localStorage until the backend exists.
   Every backend call goes to window.BAKBAK_API (default "/api"). If it fails,
   the page says so and does not pretend the action happened. */
(function () {
  'use strict';

  var KEY = 'bakbak.state.v1';
  var API = window.BAKBAK_API || '/api/v1';
  var CURRENT_USER = null;

  function apiRequest(path, options) {
    var opts = Object.assign({ credentials: 'include' }, options || {});
    opts.headers = Object.assign({ 'Content-Type': 'application/json' }, opts.headers || {});
    return fetch(API + path, opts).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (json) {
        if (res.status === 401) {
          var authErr = new Error('Authentication required');
          authErr.status = 401;
          authErr.code = 'UNAUTHORIZED';
          throw authErr;
        }
        if (!res.ok || !json || json.ok === false) {
          var fieldMsg = '';
          if (json && json.error && Array.isArray(json.error.details) && json.error.details.length > 0 && json.error.details[0] && json.error.details[0].message) {
            fieldMsg = json.error.details[0].message;
          } else if (json && json.error && json.error.details && typeof json.error.details === 'object' && json.error.details.fieldErrors) {
            var feKeys = Object.keys(json.error.details.fieldErrors);
            if (feKeys.length > 0 && Array.isArray(json.error.details.fieldErrors[feKeys[0]]) && json.error.details.fieldErrors[feKeys[0]][0]) {
              fieldMsg = json.error.details.fieldErrors[feKeys[0]][0];
            }
          }
          var msg = fieldMsg || (json && json.error && json.error.message) || ('Request failed (HTTP ' + res.status + ')');
          var err = new Error(msg);
          err.status = res.status;
          err.code = (json && json.error && json.error.code) || 'REQUEST_FAILED';
          err.details = json && json.error && json.error.details;
          throw err;
        }
        return json;
      });
    });
  }

  var LANG_TO_CODE = { Hindi: 'hi-IN', English: 'en-IN', Marathi: 'mr-IN' };

  function ensureActiveEvent() {
    var s = read();
    if (s.eventId) {
      return apiRequest('/events/' + encodeURIComponent(s.eventId), { method: 'GET' })
        .then(function (res) { return res.data; })
        .catch(function () {
          write({ eventId: null });
          return ensureActiveEvent();
        });
    }
    return apiRequest('/events?page=1&limit=1', { method: 'GET' }).then(function (res) {
      if (res.data && res.data.length > 0) {
        write({ eventId: res.data[0].id, eventTitle: res.data[0].title });
        return res.data[0];
      }
      var defaultStart = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      return apiRequest('/events', {
        method: 'POST',
        body: JSON.stringify({
          title: 'My Event Invitation',
          startsAt: defaultStart,
          languageCode: LANG_TO_CODE[s.language] || 'hi-IN',
          scriptTemplate: s.script || DEFAULT_SCRIPT
        })
      }).then(function (created) {
        write({ eventId: created.data.id, eventTitle: created.data.title });
        return created.data;
      });
    });
  }


  var VOICES = ['shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya',
    'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun', 'manan', 'sumit', 'roopa', 'kabir', 'aayan',
    'ashutosh', 'advait', 'anand', 'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay', 'shruti', 'suhani',
    'mohit', 'kavitha', 'rehan', 'soham', 'rupali'];

  var STEPS = [
    { key: 'guests', name: 'Guests', href: 'guests.html' },
    { key: 'voice', name: 'Voice', href: 'voice.html' },
    { key: 'invitation', name: 'Invitation', href: 'invitation.html' },
    { key: 'test', name: 'Test call', href: 'test-call.html' },
    { key: 'launch', name: 'Launch', href: 'launch.html' }
  ];

  var DEFAULT_SCRIPT =
    'नमस्ते {guest_name} जी!\n\n' +
    'मैं {host_name} की ओर से आपको फोन कर रहा हूँ। {host_name} जी आपको {event_name} में सादर आमंत्रित करना चाहते हैं।\n\n' +
    'यह कार्यक्रम {event_date} को {event_time} बजे {venue} पर आयोजित किया जाएगा।\n\n' +
    'हमें बहुत खुशी होगी अगर आप इस खास अवसर पर हमारे साथ शामिल हों।\n\n' +
    'क्या आप इस कार्यक्रम में आ पाएँगे?';

  var SAMPLE = {
    guest_name: 'Rahul',
    host_name: 'Aditya Barde',
    event_name: "Aditya's Birthday Party",
    event_date: '25 दिसंबर',
    event_time: 'शाम 6:30',
    venue: 'होटल ग्रैंड पैलेस'
  };

  var SCRIPT_MAX_LEN = 2000;
  var SUPPORTED_SCRIPT_VARS = ['guest_name', 'host_name', 'event_name', 'event_date', 'event_time', 'venue'];

  /* ---------- state ---------- */
  function read() {
    try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { return {}; }
  }
  function write(patch) {
    var next = Object.assign(read(), patch);
    localStorage.setItem(KEY, JSON.stringify(next));
    return next;
  }
  function doneMap(s) {
    return {
      guests: !!(s.guests && s.guests.valid > 0),
      voice: !!s.voiceConfirmed,
      invitation: !!s.scriptSaved,
      test: !!s.testPassed,
      launch: !!s.launched
    };
  }

  /* ---------- helpers ---------- */
  function $(sel) { return document.querySelector(sel); }
  function esc(t) {
    return String(t).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  function setText(sel, text) { var el = $(sel); if (el) el.textContent = text; }
  function setError(sel, text) { setText(sel, text || ''); }

  /* ---------- shell: sidebar and step bar ---------- */
  function shell(currentIndex) {
    var s = read();
    var d = doneMap(s);
    var doneCount = STEPS.filter(function (st) { return d[st.key]; }).length;

    var steps = STEPS.map(function (st, i) {
      var cls, mark, state, nameCls, stepCls;
      if (d[st.key]) { cls = 'dot-done'; mark = '✓'; state = 'Done'; nameCls = 'step-name'; stepCls = 'step is-done'; }
      else if (i === currentIndex) { cls = 'dot-current'; mark = String(i + 1); state = 'Current'; nameCls = 'step-name'; stepCls = 'step is-current'; }
      else { cls = 'dot-todo'; mark = String(i + 1); state = 'Pending'; nameCls = 'step-name step-name-todo'; stepCls = 'step is-todo'; }
      var stateCls = i === currentIndex && !d[st.key] ? 'step-state step-state-current' : 'step-state';
      var linkCls = i === currentIndex ? 'step-link step-link-current' : 'step-link';
      var ariaCur = i === currentIndex ? ' aria-current="step"' : '';
      var prevDone = i > 0 && d[STEPS[i - 1].key] ? ' rule-done' : '';
      var nextDone = d[st.key] ? ' rule-done' : '';
      var leftLine = i === 0 ? '<span class="rule rule-spacer" aria-hidden="true"></span>' : '<span class="rule' + prevDone + '" aria-hidden="true"></span>';
      var rightLine = i === STEPS.length - 1 ? '<span class="rule rule-spacer" aria-hidden="true"></span>' : '<span class="rule' + nextDone + '" aria-hidden="true"></span>';
      return '<li class="' + stepCls + '"><a class="' + linkCls + '" href="' + st.href + '"' + ariaCur + '>' +
        '<div class="step-track">' + leftLine + '<span class="dot ' + cls + '">' + mark + '</span>' + rightLine + '</div>' +
        '<span class="' + nameCls + '">' + esc(st.name) + '</span>' +
        '<span class="' + stateCls + '">' + state + '</span></a></li>';
    }).join('');

    var pct = Math.round((doneCount / STEPS.length) * 100);
    var stepsHtml = '<section class="card steps-card" aria-label="Setup progress">' +
      '<div class="progress-top"><div class="progress-label">Set up your invitation</div>' +
      '<div class="progress-count">Step ' + (currentIndex + 1) + ' of 5 · ' + doneCount + ' of 5 done</div></div>' +
      '<div class="progress-bar" role="progressbar" aria-valuenow="' + pct + '" aria-valuemin="0" aria-valuemax="100">' +
      '<div class="progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div class="steps-scroll"><ol class="steps">' + steps + '</ol></div></section>';

    var pageKey = document.body.getAttribute('data-page') || '';
    var onDashboard = pageKey === 'dashboard';
    var side = '<aside class="side" style="position:sticky;top:0;height:100vh">' +
      '<a href="dashboard.html" aria-label="BakBak.ai dashboard"><svg class="logo" viewBox="0 0 340 64" role="img" aria-label="BakBak.ai"><g transform="scale(1.3333)"><path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="#111113" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3" fill="#721C2A"/></g><text x="76" y="46" font-family="Crimson Pro, Georgia, serif" font-size="42" font-weight="600" letter-spacing="-0.8" fill="#111113">BakBak<tspan font-family="Instrument Sans, Arial, sans-serif" font-size="23" font-weight="500" fill="#721C2A" dx="2">.ai</tspan></text></svg></a>' +
      '<nav class="nav" aria-label="Main">' +
      '<a href="dashboard.html"' + (onDashboard ? ' aria-current="page"' : '') + '>Dashboard</a>' +
      '<a href="event.html"' + (!onDashboard ? ' aria-current="page"' : '') + '>Events</a>' +
      '<a href="billing.html">Billing</a>' +
      '</nav>' +
      (CURRENT_USER
        ? '<div style="margin-top:auto;padding-top:16px;border-top:1px solid #e5e5e5;font-size:13px">' +
        '<div style="font-weight:600;color:#111113;word-break:break-word">' + esc(CURRENT_USER.name || CURRENT_USER.email) + '</div>' +
        '<div style="color:#666;font-size:12px;word-break:break-word;margin-top:2px">' + esc(CURRENT_USER.email) + '</div>' +
        '<a href="data.html" style="display:block;margin-top:10px;font-size:13px;color:#4a4a4a;font-weight:500">Data &amp; Reset</a>' +
        '<button id="btn-logout" class="btn" type="button" style="margin-top:8px;width:100%">Sign out</button></div>'
        : '') +
      '</aside>';

    var root = $('#shell');
    if (root) {
      root.classList.add('shell');
      root.innerHTML = side + '<main class="main"><div class="content" id="content">' + stepsHtml + '<div id="page-body"></div></div></main>';
      var logoutBtn = $('#btn-logout');
      if (logoutBtn) {
        logoutBtn.addEventListener('click', function () {
          apiRequest('/auth/logout', { method: 'POST' })
            .catch(function () { return null; })
            .then(function () {
              try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
              location.href = '/index.html';
            });
        });
      }
    }
    return s;
  }

  /* Move the page's own markup into the shell, below the step bar. */
  function mountPage(html) {
    var body = $('#page-body');
    if (body) {
      body.innerHTML = html;
      if (window.BakBakUI && window.BakBakUI.enhanceSelects) {
        window.BakBakUI.enhanceSelects(body);
      }
    }
  }

  /* ---------- centralized RSVP result card renderer (no transcript exposed) ---------- */
  function rsvpResultMeta(rsvpStatus) {
    switch (rsvpStatus) {
      case 'ATTENDING': return { label: 'Attending', cls: 'is-attending' };
      case 'NOT_ATTENDING': return { label: 'Not Attending', cls: 'is-not-attending' };
      case 'PENDING': return { label: 'Pending', cls: 'is-pending' };
      case 'UNCLEAR': return { label: 'Unclear', cls: 'is-unclear' };
      default: return null;
    }
  }

  function renderRsvpResultCard(item, options) {
    var opts = options || {};
    var name = esc(item.guestName || 'Guest');
    var showRetry = Boolean(opts.showRetry && item.guestId && (item.status === 'COMPLETED' || item.status === 'FAILED'));
    var retryHtml = showRetry
      ? '<button type="button" class="btn btn-small" data-retry-guest="' + esc(item.guestId) + '">Retry</button>'
      : '';

    var bodyHtml = '';
    if (item.isProcessingTranscript || (!item.isTerminal && item.status !== 'NOT_CALLED' && item.status !== 'FAILED')) {
      bodyHtml = '<p class="tx-empty">Checking final response…</p>';
    } else if (item.status === 'FAILED') {
      // Keep original provider error message unchanged; never invent an RSVP status.
      bodyHtml = '<p class="tx-empty" style="color:var(--accent);font-style:normal">' +
        esc(item.errorMessage || 'Call could not be completed.') + '</p>';
    } else if (item.status === 'COMPLETED') {
      var meta = rsvpResultMeta(item.rsvpStatus) || { label: 'Unclear', cls: 'is-unclear' };
      bodyHtml = '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">' +
        '<span class="rsvp-badge ' + meta.cls + '">' + esc(meta.label) + '</span></div>';
    } else {
      bodyHtml = '<p class="tx-empty">No response recorded.</p>';
    }

    var recordingHtml = '';
    if (item.recordingUrl && item.status === 'COMPLETED') {
      recordingHtml = '<div class="tx-audio">' +
        '<button type="button" class="btn btn-small" data-play-rec="' + esc(item.recordingUrl) + '">Play Recording</button>' +
        '</div>';
    }

    return '<article class="tx-card">' +
      '<div class="tx-head" style="margin-bottom:10px"><h3 class="tx-guest">' + name + '</h3>' + retryHtml + '</div>' +
      bodyHtml +
      recordingHtml +
      '</article>';
  }

  function bindRecordingButtons(container) {
    if (!container) return;
    container.querySelectorAll('[data-play-rec]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var url = btn.getAttribute('data-play-rec');
        if (!url) return;
        var wrap = btn.parentNode;
        if (!wrap || wrap.querySelector('audio')) return;
        var audio = document.createElement('audio');
        audio.controls = true;
        audio.preload = 'none';
        audio.src = url;
        btn.style.display = 'none';
        wrap.appendChild(audio);
        audio.play().catch(function () { /* user can press native play */ });
      });
    });
  }

  function pollCallUntilDone(callJobId, onUpdate, shouldStop) {
    var attempts = 0;
    var maxAttempts = 40;
    return new Promise(function (resolve) {
      function tick() {
        if (shouldStop && shouldStop()) { resolve(null); return; }
        attempts += 1;
        apiRequest('/calls/' + encodeURIComponent(callJobId) + '/sync', { method: 'POST' })
          .then(function (res) {
            var item = res.data;
            if (onUpdate) onUpdate(item);
            if (item.isTerminal && !item.isProcessingTranscript) {
              resolve(item);
              return;
            }
            if (attempts >= maxAttempts) {
              resolve(item);
              return;
            }
            var delay = Math.min(2500 + attempts * 500, 6000);
            setTimeout(tick, delay);
          })
          .catch(function () {
            if (attempts >= maxAttempts) { resolve(null); return; }
            setTimeout(tick, 4000);
          });
      }
      setTimeout(tick, 2000);
    });
  }

  function humanCallStatus(status, isProcessingTranscript) {
    if (isProcessingTranscript) return { label: 'Processing…', cls: 'is-active' };
    switch (status) {
      case 'NOT_CALLED': return { label: 'Not called', cls: '' };
      case 'QUEUED': return { label: 'Queued', cls: 'is-active' };
      case 'INITIATED': return { label: 'Initiating', cls: 'is-active' };
      case 'RINGING': return { label: 'Ringing', cls: 'is-active' };
      case 'ANSWERED': return { label: 'In progress', cls: 'is-active' };
      case 'COMPLETED': return { label: 'Completed', cls: 'is-done' };
      case 'FAILED': return { label: 'Failed', cls: 'is-failed' };
      case 'BUSY': return { label: 'Busy', cls: 'is-failed' };
      case 'NO_ANSWER': return { label: 'No answer', cls: 'is-failed' };
      case 'CANCELLED': return { label: 'Cancelled', cls: '' };
      default: return { label: String(status || 'Pending'), cls: '' };
    }
  }

  /* ---------- guests ---------- */
  function parseGuests(text) {
    var seen = {}, rows = [], invalid = 0, dup = 0;
    var lines = text.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(Boolean);
    lines.forEach(function (line, i) {
      if (i === 0 && /name/i.test(line) && /phone|mobile|number/i.test(line)) return; // header row
      var cols = line.split(',').map(function (c) { return c.trim().replace(/^"|"$/g, ''); });
      var name = cols[0] || '';
      var phone = (cols[1] || '').replace(/[\s-]/g, '');
      if (!/^\+?\d{10,15}$/.test(phone)) { invalid++; return; }
      if (seen[phone]) { dup++; return; }
      seen[phone] = true;
      rows.push({ name: name, phone: phone });
    });
    return { rows: rows, invalid: invalid, duplicates: dup };
  }

  function initGuests() {
    shell(0);
    mountPage(
      '<section class="card" aria-labelledby="g-title"><h2 id="g-title" class="sub">Guest list</h2>' +
      '<p class="hint">Upload a CSV with two columns: name and phone number. Phone numbers must include the country code.</p>' +
      '<div class="drop" id="csv-drop">' +
      '<input id="file" class="drop-input" type="file" accept=".csv,text/csv">' +
      '<label class="drop-trigger" for="file">' +
      '<span class="drop-icon" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></span>' +
      '<span class="drop-copy"><span class="drop-title">Choose CSV File</span><span class="drop-sub">Upload CSV (name, phone) or drag and drop</span></span>' +
      '<span class="btn btn-small drop-cta" aria-hidden="true">Browse</span>' +
      '</label>' +
      '<div class="drop-file" id="csv-file-row">' +
      '<span class="drop-file-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg></span>' +
      '<span class="drop-file-meta"><span class="drop-file-name" id="csv-file-name"></span><span class="drop-file-size" id="csv-file-size"></span></span>' +
      '<span class="drop-file-actions">' +
      '<label class="btn btn-small" for="file">Replace</label>' +
      '<button type="button" class="btn btn-small drop-file-remove" id="file-remove">Remove</button>' +
      '</span>' +
      '</div>' +
      '</div>' +
      '<div class="field" style="margin-top:16px"><label class="label" for="paste">Or paste rows</label>' +
      '<textarea id="paste" class="textarea" placeholder="Name, Phone&#10;Sunita, +919812345678"></textarea></div>' +
      '<p class="error" id="g-error" role="alert"></p>' +
      '<ul class="stats" style="margin-top:16px" aria-live="polite">' +
      '<li class="stat"><span class="stat-k">Valid</span><span class="stat-v" id="g-valid">0</span></li>' +
      '<li class="stat"><span class="stat-k">Invalid numbers</span><span class="stat-v" id="g-invalid">0</span></li>' +
      '<li class="stat"><span class="stat-k">Duplicates</span><span class="stat-v" id="g-dup">0</span></li></ul></section>' +
      '<section class="card" id="guest-calls-section" style="margin-top:16px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<div><h2 class="sub">Individual calls</h2><p class="hint" style="margin-top:4px">Call one guest at a time directly, or run sequentially.</p></div>' +
      '<div class="seq-controls">' +
      '<button type="button" class="btn btn-small btn-primary" id="btn-seq-start" disabled>Start Sequential Calls</button>' +
      '<button type="button" class="btn btn-small" id="btn-seq-pause" style="display:none">Pause</button>' +
      '<button type="button" class="btn btn-small" id="btn-seq-resume" style="display:none">Resume</button>' +
      '<button type="button" class="btn btn-small" id="btn-seq-stop" style="display:none">Stop Queue</button>' +
      '</div></div>' +
      '<div class="guest-table-wrap"><table class="guest-table" aria-label="Imported guests">' +
      '<thead><tr><th>Guest Name</th><th>Phone</th><th>Call Status</th><th>Action</th><th>Result</th></tr></thead>' +
      '<tbody id="guest-calls-body"><tr><td colspan="5" style="color:var(--muted)">Loading guests…</td></tr></tbody>' +
      '</table></div>' +
      '<p class="ok" id="seq-progress" aria-live="polite" style="margin-top:10px;min-height:0"></p>' +
      '<p class="error" id="seq-error" role="alert"></p>' +
      '</section>' +
      '<section id="tx-results-section" style="margin-top:16px;display:none">' +
      '<h2 class="sub" style="margin-bottom:4px">Call Results</h2>' +
      '<div class="tx-list" id="guest-tx-list"></div></section>' +
      '<footer class="foot"><div class="foot-text">Guests <strong id="g-count">0 ready</strong></div>' +
      '<div class="actions"><a class="btn" href="event.html">Back</a>' +
      '<button class="btn btn-primary" id="g-next" disabled>Continue to voice</button></div></footer>'
    );

    var s = read();
    var current = s.guests || { valid: 0, invalid: 0, duplicates: 0, rows: [] };
    function show(result) {
      setText('#g-valid', String(result.valid));
      setText('#g-invalid', String(result.invalid));
      setText('#g-dup', String(result.duplicates));
      setText('#g-count', result.valid + ' ready');
      $('#g-next').disabled = result.valid === 0;
    }
    show(current);

    var activeEventId = null;
    var guestItems = [];
    var seqRunning = false;
    var seqStopRequested = false;

    function renderGuestCallsTable() {
      var tbody = $('#guest-calls-body');
      var seqStartBtn = $('#btn-seq-start');
      var seqStopBtn = $('#btn-seq-stop');
      if (!tbody) return;

      if (seqStartBtn) seqStartBtn.disabled = seqRunning || guestItems.length === 0;
      if (seqStopBtn) seqStopBtn.style.display = seqRunning ? 'inline-flex' : 'none';

      if (guestItems.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" style="color:var(--muted)">No guests imported yet.</td></tr>';
        var txSec = $('#tx-results-section');
        if (txSec) txSec.style.display = 'none';
        return;
      }

      tbody.innerHTML = guestItems.map(function (g) {
        var st = humanCallStatus(g.status, g.isProcessingTranscript);
        var inFlight = !g.isTerminal && g.status !== 'NOT_CALLED' && g.status !== 'FAILED';
        var disableCall = inFlight || seqRunning;
        var btnLabel = g.status === 'NOT_CALLED' ? 'Call' : (inFlight ? 'Calling…' : 'Retry');
        var rsvpMeta = g.status === 'COMPLETED' ? rsvpResultMeta(g.rsvpStatus) : null;
        var resultHint = rsvpMeta
          ? '<span class="rsvp-badge ' + rsvpMeta.cls + '">' + esc(rsvpMeta.label) + '</span>'
          : (g.status === 'FAILED' && g.errorMessage ? esc(g.errorMessage) : '—');
        return '<tr>' +
          '<td><strong>' + esc(g.guestName) + '</strong></td>' +
          '<td>' + esc(g.phoneE164) + '</td>' +
          '<td><span class="call-pill ' + st.cls + '">' + esc(st.label) + '</span></td>' +
          '<td><button type="button" class="btn btn-small" data-call-guest="' + esc(g.guestId) + '"' + (disableCall ? ' disabled' : '') + '>' + btnLabel + '</button></td>' +
          '<td style="max-width:240px;color:var(--body);font-size:13px">' + resultHint + '</td>' +
          '</tr>';
      }).join('');

      tbody.querySelectorAll('[data-call-guest]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var gId = btn.getAttribute('data-call-guest');
          var item = guestItems.find(function (x) { return x.guestId === gId; });
          if (!item || !activeEventId) return;
          triggerSingleGuestCall(item, item.status === 'COMPLETED' || item.status === 'FAILED');
        });
      });

      var withCalls = guestItems.filter(function (g) { return g.status !== 'NOT_CALLED'; });
      var txSection = $('#tx-results-section');
      var txList = $('#guest-tx-list');
      if (txSection && txList) {
        if (withCalls.length === 0) {
          txSection.style.display = 'none';
          txList.innerHTML = '';
        } else {
          txSection.style.display = 'block';
          txList.innerHTML = withCalls.map(function (c) {
            return renderRsvpResultCard(c, { showRetry: !seqRunning });
          }).join('');
          txList.querySelectorAll('[data-retry-guest]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var gId = btn.getAttribute('data-retry-guest');
              var item = guestItems.find(function (x) { return x.guestId === gId; });
              if (!item || !activeEventId) return;
              triggerSingleGuestCall(item, true);
            });
          });
          bindRecordingButtons(txList);
        }
      }
    }

    function upsertGuestItem(updated) {
      if (!updated) return;
      for (var i = 0; i < guestItems.length; i++) {
        if (guestItems[i].guestId === updated.guestId) {
          guestItems[i] = Object.assign({}, guestItems[i], updated);
          renderGuestCallsTable();
          return;
        }
      }
    }

    var seqPollTimer = null;

    function renderSequentialProgress(batch) {
      var el = $('#seq-progress');
      var startBtn = $('#btn-seq-start');
      var pauseBtn = $('#btn-seq-pause');
      var resumeBtn = $('#btn-seq-resume');
      var stopBtn = $('#btn-seq-stop');
      var activeStates = ['CREATED', 'RUNNING', 'WAITING_FOR_CALL', 'PROCESSING_RESULT'];
      if (!batch || batch.status === 'IDLE') {
        seqRunning = false;
        if (el) el.textContent = '';
        if (startBtn) { startBtn.disabled = guestItems.length === 0; startBtn.textContent = 'Start Sequential Calls'; }
        if (pauseBtn) pauseBtn.style.display = 'none';
        if (resumeBtn) resumeBtn.style.display = 'none';
        if (stopBtn) stopBtn.style.display = 'none';
        return;
      }
      var processed = typeof batch.processedGuests === 'number' ? batch.processedGuests : (batch.completedCount + batch.failedCount);
      var remaining = typeof batch.remainingGuests === 'number' ? batch.remainingGuests : Math.max(0, batch.totalGuests - processed);
      var okCount = typeof batch.successfulCalls === 'number' ? batch.successfulCalls : batch.completedCount;
      var failCount = typeof batch.failedCalls === 'number' ? batch.failedCalls : batch.failedCount;
      if (activeStates.indexOf(batch.status) !== -1) {
        seqRunning = true;
        var prefix = batch.stopRequested
          ? 'Stopping after current call…'
          : batch.pauseRequested
            ? 'Pausing after current call…'
            : 'Calling guest ' + batch.currentIndex + ' of ' + batch.totalGuests +
              (batch.currentGuestName ? ' — ' + batch.currentGuestName : '');
        var stats = ' (' + processed + ' processed, ' + remaining + ' remaining, ' + okCount + ' completed, ' + failCount + ' failed)';
        if (el) el.textContent = prefix + stats;
        if (startBtn) { startBtn.disabled = true; startBtn.textContent = 'Running…'; }
        if (pauseBtn) { pauseBtn.style.display = 'inline-flex'; pauseBtn.disabled = Boolean(batch.pauseRequested || batch.stopRequested); }
        if (resumeBtn) resumeBtn.style.display = 'none';
        if (stopBtn) { stopBtn.style.display = 'inline-flex'; stopBtn.disabled = Boolean(batch.stopRequested); }
        return;
      }
      if (batch.status === 'PAUSED') {
        seqRunning = false;
        if (el) el.textContent = 'Queue paused (' + processed + ' of ' + batch.totalGuests + ' processed, ' + remaining + ' remaining).';
        if (startBtn) { startBtn.disabled = true; startBtn.textContent = 'Paused'; }
        if (pauseBtn) pauseBtn.style.display = 'none';
        if (resumeBtn) { resumeBtn.style.display = 'inline-flex'; resumeBtn.disabled = false; }
        if (stopBtn) { stopBtn.style.display = 'inline-flex'; stopBtn.disabled = false; }
        return;
      }
      seqRunning = false;
      if (pauseBtn) pauseBtn.style.display = 'none';
      if (resumeBtn) resumeBtn.style.display = 'none';
      if (stopBtn) stopBtn.style.display = 'none';
      if (startBtn) { startBtn.disabled = guestItems.length === 0; startBtn.textContent = 'Start Sequential Calls'; }
      if (el) {
        if (batch.status === 'COMPLETED') {
          el.textContent = 'Sequential calling completed (' + okCount + ' completed, ' + failCount + ' failed out of ' + batch.totalGuests + ').';
        } else if (batch.status === 'CANCELLED') {
          el.textContent = 'Sequential calling cancelled (' + processed + ' of ' + batch.totalGuests + ' processed).';
        } else if (batch.status === 'FAILED') {
          el.textContent = 'Sequential calling failed' + (batch.lastError ? ': ' + batch.lastError : '.');
        }
      }
    }

    function pollSequentialStatus(eventId) {
      clearTimeout(seqPollTimer);
      if (!eventId) return;
      var activeStates = ['CREATED', 'RUNNING', 'WAITING_FOR_CALL', 'PROCESSING_RESULT'];
      apiRequest('/calls/sequential?eventId=' + encodeURIComponent(eventId), { method: 'GET' })
        .then(function (res) {
          var batch = res.data;
          renderSequentialProgress(batch);
          if (batch && activeStates.indexOf(batch.status) !== -1) {
            apiRequest('/calls/direct?eventId=' + encodeURIComponent(eventId), { method: 'GET' })
              .then(function (gRes) {
                guestItems = gRes.data || [];
                renderGuestCallsTable();
              }).catch(function () { });
            seqPollTimer = setTimeout(function () { pollSequentialStatus(eventId); }, 3000);
          } else {
            apiRequest('/calls/direct?eventId=' + encodeURIComponent(eventId), { method: 'GET' })
              .then(function (gRes) {
                guestItems = gRes.data || [];
                renderGuestCallsTable();
              }).catch(function () { renderGuestCallsTable(); });
          }
        })
        .catch(function () { });
    }

    function loadGuestCalls(eventId) {
      activeEventId = eventId;
      return apiRequest('/calls/direct?eventId=' + encodeURIComponent(eventId), { method: 'GET' })
        .then(function (res) {
          guestItems = res.data || [];
          renderGuestCallsTable();
          // Reconnect to any active backend sequential batch after browser refresh.
          pollSequentialStatus(eventId);
          // Resume polling any standalone in-flight call without re-dialing.
          guestItems.forEach(function (g) {
            if (g.callJobId && !g.isTerminal && g.status !== 'NOT_CALLED') {
              pollCallUntilDone(g.callJobId, upsertGuestItem, function () { return false; });
            }
          });
        }).catch(function () { });
    }

    function triggerSingleGuestCall(item, forceRetry) {
      setError('#seq-error', '');
      upsertGuestItem({ guestId: item.guestId, status: 'INITIATED', isTerminal: false, errorMessage: null });
      return apiRequest('/calls/direct', {
        method: 'POST',
        body: JSON.stringify({ eventId: activeEventId, guestId: item.guestId, forceRetry: Boolean(forceRetry) })
      }).then(function (res) {
        var data = res.data;
        if (data.status === 'FAILED') {
          upsertGuestItem({
            guestId: item.guestId,
            callJobId: data.callJobId,
            status: 'FAILED',
            isTerminal: true,
            errorMessage: data.errorMessage,
            isPermanentError: data.isPermanentError
          });
          if (window.BakBakUI) window.BakBakUI.notify.error(data.errorMessage || 'Call rejected.');
          return data;
        }
        upsertGuestItem({
          guestId: item.guestId,
          callJobId: data.callJobId,
          status: data.status,
          isTerminal: false
        });
        if (window.BakBakUI && !data.duplicate) window.BakBakUI.notify.info('Calling ' + item.guestName + '…');
        return pollCallUntilDone(data.callJobId, upsertGuestItem, function () { return seqStopRequested; });
      }).catch(function (err) {
        upsertGuestItem({ guestId: item.guestId, status: 'FAILED', isTerminal: true, errorMessage: err.message });
        setError('#seq-error', err.message);
        if (window.BakBakUI) window.BakBakUI.notify.error(err.message);
        return null;
      });
    }

    var seqStartBtnEl = $('#btn-seq-start');
    var seqPauseBtnEl = $('#btn-seq-pause');
    var seqResumeBtnEl = $('#btn-seq-resume');
    var seqStopBtnEl = $('#btn-seq-stop');
    if (seqPauseBtnEl) {
      seqPauseBtnEl.addEventListener('click', function () {
        if (!activeEventId) return;
        seqPauseBtnEl.disabled = true;
        apiRequest('/calls/sequential/control', {
          method: 'POST',
          body: JSON.stringify({ eventId: activeEventId, action: 'pause' })
        }).then(function (res) {
          renderSequentialProgress(res.data);
          if (window.BakBakUI) window.BakBakUI.notify.info('Queue pause requested.');
        }).catch(function (err) {
          seqPauseBtnEl.disabled = false;
          setError('#seq-error', err.message);
        });
      });
    }
    if (seqResumeBtnEl) {
      seqResumeBtnEl.addEventListener('click', function () {
        if (!activeEventId) return;
        seqResumeBtnEl.disabled = true;
        apiRequest('/calls/sequential/control', {
          method: 'POST',
          body: JSON.stringify({ eventId: activeEventId, action: 'resume' })
        }).then(function (res) {
          renderSequentialProgress(res.data);
          if (window.BakBakUI) window.BakBakUI.notify.info('Sequential calling resumed.');
          pollSequentialStatus(activeEventId);
        }).catch(function (err) {
          seqResumeBtnEl.disabled = false;
          setError('#seq-error', err.message);
        });
      });
    }
    if (seqStopBtnEl) {
      seqStopBtnEl.addEventListener('click', function () {
        if (!activeEventId) return;
        seqStopBtnEl.disabled = true;
        apiRequest('/calls/sequential/stop', {
          method: 'POST',
          body: JSON.stringify({ eventId: activeEventId })
        }).then(function (res) {
          renderSequentialProgress(res.data);
          if (window.BakBakUI) window.BakBakUI.notify.info('Stopping after current call…');
        }).catch(function (err) {
          seqStopBtnEl.disabled = false;
          setError('#seq-error', err.message);
        });
      });
    }
    if (seqStartBtnEl) {
      seqStartBtnEl.addEventListener('click', function () {
        if (seqRunning || !activeEventId) return;
        setError('#seq-error', '');
        seqStartBtnEl.disabled = true;
        seqStartBtnEl.textContent = 'Starting…';

        apiRequest('/calls/sequential', {
          method: 'POST',
          body: JSON.stringify({ eventId: activeEventId })
        }).then(function (res) {
          var batch = res.data && res.data.batch;
          renderSequentialProgress(batch);
          if (window.BakBakUI) {
            window.BakBakUI.notify.info(
              res.data && res.data.alreadyRunning
                ? 'Sequential calling is already running.'
                : 'Sequential calling started.'
            );
          }
          pollSequentialStatus(activeEventId);
        }).catch(function (err) {
          seqStartBtnEl.disabled = false;
          seqStartBtnEl.textContent = 'Start Sequential Calls';
          setError('#seq-error', err.message);
          if (window.BakBakUI) window.BakBakUI.notify.error(err.message);
        });
      });
    }

    ensureActiveEvent().then(function (ev) {
      return apiRequest('/contacts?eventId=' + encodeURIComponent(ev.id) + '&page=1&limit=1', { method: 'GET' })
        .then(function (res) {
          var total = (res.meta && res.meta.total) || 0;
          if (total > 0) {
            var next = Object.assign({}, current, { valid: total });
            write({ guests: next });
            show(next);
          }
          return loadGuestCalls(ev.id);
        });
    }).catch(function () { });

    function apply(text) {
      var trimmed = String(text || '').trim();
      if (!trimmed) return;
      var firstLine = trimmed.split(/\r?\n/)[0] || '';
      var csvText = (/name/i.test(firstLine) && /phone/i.test(firstLine)) ? trimmed : ('name,phone\n' + trimmed);
      setError('#g-error', '');
      setText('#g-count', 'Importing…');
      ensureActiveEvent().then(function (ev) {
        return apiRequest('/contacts/import', {
          method: 'POST',
          body: JSON.stringify({ eventId: ev.id, csvText: csvText })
        }).then(function (imp) {
          return apiRequest('/contacts?eventId=' + encodeURIComponent(ev.id) + '&page=1&limit=1', { method: 'GET' })
            .then(function (listRes) {
              var totalSaved = (listRes.meta && listRes.meta.total) || imp.data.importedCount || 0;
              var result = {
                valid: totalSaved,
                invalid: imp.data.errorCount || 0,
                duplicates: imp.data.duplicateCount || 0,
                rows: parseGuests(trimmed).rows
              };
              if (totalSaved === 0) {
                setError('#g-error', 'No valid rows imported. Check phone numbers.');
              }
              write({ guests: result });
              show(result);
              loadGuestCalls(ev.id);
            });
        });
      }).catch(function (err) {
        setText('#g-count', current.valid + ' ready');
        setError('#g-error', err.message);
      });
    }

    var drop = $('#csv-drop');
    var fileInput = $('#file');

    function formatFileSize(bytes) {
      if (!bytes && bytes !== 0) return '';
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    }

    function setSelectedFile(file) {
      if (!file) {
        drop.classList.remove('has-file');
        setText('#csv-file-name', '');
        setText('#csv-file-size', '');
        fileInput.value = '';
        return;
      }
      setText('#csv-file-name', file.name);
      setText('#csv-file-size', formatFileSize(file.size));
      drop.classList.add('has-file');
    }

    function handleFile(f) {
      if (!f) return;
      setSelectedFile(f);
      var reader = new FileReader();
      reader.onload = function () { apply(String(reader.result)); };
      reader.readAsText(f);
    }

    fileInput.addEventListener('change', function (e) {
      handleFile(e.target.files[0]);
    });

    $('#file-remove').addEventListener('click', function () {
      setSelectedFile(null);
      setError('#g-error', '');
    });

    ['dragenter', 'dragover'].forEach(function (evtName) {
      drop.addEventListener(evtName, function (e) {
        e.preventDefault();
        drop.classList.add('is-dragover');
      });
    });

    ['dragleave', 'drop'].forEach(function (evtName) {
      drop.addEventListener(evtName, function (e) {
        e.preventDefault();
        drop.classList.remove('is-dragover');
      });
    });

    drop.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) handleFile(files[0]);
    });
    $('#paste').addEventListener('change', function (e) { apply(e.target.value); });
    $('#g-next').addEventListener('click', function () { location.href = 'voice.html'; });
  }

  /* ---------- voice ---------- */
  var VOICE_PACK_LABELS = {
    chhavi_hi_kids: 'Chhavi',
    kunal_hi_kids: 'Kunal',
    ritu: 'Ritu',
    shubh_hi_ecomm: 'Shubh',
    adult_male: 'Shubh',
    male_1: 'Shubh',
    male_2: 'Shubh',
    adult_female: 'Ritu',
    female_1: 'Ritu',
    female_2: 'Ritu',
    child_male: 'Kunal',
    child_female: 'Chhavi'
  };

  function normalizeVoiceId(id) {
    if (id === 'chhavi_hi_kids' || id === 'child_female') return 'chhavi_hi_kids';
    if (id === 'kunal_hi_kids' || id === 'child_male') return 'kunal_hi_kids';
    if (id === 'shubh_hi_ecomm' || id === 'adult_male' || id === 'male_1' || id === 'male_2') return 'shubh_hi_ecomm';
    return 'ritu';
  }

  function voicePackLabel(id) {
    return VOICE_PACK_LABELS[id] || cap(String(id || 'ritu').replace(/_/g, ' '));
  }

  function initVoice() {
    var s = shell(1);
    mountPage(
      '<section class="card" aria-labelledby="l-title"><h2 id="l-title" class="sub">Language</h2>' +
      '<p class="hint">Choose the language your invitation assistant should speak.</p>' +
      '<div class="field" style="margin-top:16px; max-width:320px"><label class="label" for="language">Call language</label>' +
      '<select id="language" class="select"><option>Hindi</option><option>English</option><option>Marathi</option></select></div></section>' +
      '<section class="card" aria-labelledby="v-title"><h2 id="v-title" class="sub">Voice</h2>' +
      '<p class="hint">Choose one voice for every call in this event.</p>' +
      '<div id="voice-packs" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:12px;margin-top:16px"></div></section>' +
      '<p class="error" id="v-error" role="alert"></p>' +
      '<footer class="foot"><div class="foot-text">Selected: <strong id="summary-voice"></strong></div>' +
      '<div class="actions"><a class="btn" href="guests.html">Back</a>' +
      '<button class="btn btn-primary" id="v-next">Continue to invitation</button></div></footer>'
    );

    var selectedPack = normalizeVoiceId(s.voicePack);
    if (s.language) $('#language').value = s.language;

    var defaultPacks = [
      { id: 'chhavi_hi_kids', label: 'Chhavi', category: 'Female / Kids', description: 'Friendly female kids voice for warm family invitations.', available: true },
      { id: 'kunal_hi_kids', label: 'Kunal', category: 'Male / Kids', description: 'Playful male kids voice for family and birthday invitations.', available: true },
      { id: 'ritu', label: 'Ritu', category: 'Female', description: 'Polite, natural adult female voice for event invitations.', available: true },
      { id: 'shubh_hi_ecomm', label: 'Shubh', category: 'Male', description: 'Warm, clear adult male voice for event invitations.', available: true }
    ];

    function refresh() {
      setText('#summary-voice', voicePackLabel(selectedPack) + ' · ' + $('#language').value);
    }

    function renderPacks(packs) {
      var box = $('#voice-packs');
      if (!box) return;
      box.innerHTML = packs.map(function (p) {
        var active = p.id === selectedPack && p.available;
        var border = active ? '2px solid var(--accent)' : '1px solid var(--line)';
        var bg = !p.available ? '#fafafa' : (active ? '#fcf8f9' : '#fff');
        var badge = p.available
          ? (p.category ? '<span class="voice-tag" style="padding:2px 8px;border-radius:999px;background:#f4eff0;color:var(--accent);font-weight:600">' + esc(p.category) + '</span>' : '')
          : '<span class="voice-tag" style="color:var(--muted)">Unavailable</span>';
        return '<button type="button" class="card" data-pack="' + esc(p.id) + '" ' + (!p.available ? 'disabled ' : '') +
          'style="text-align:left;cursor:' + (p.available ? 'pointer' : 'not-allowed') + ';opacity:' + (p.available ? '1' : '0.65') + ';padding:16px;border:' + border + ';background:' + bg + ';display:flex;flex-direction:column;gap:6px">' +
          '<span style="display:flex;align-items:center;justify-content:space-between;gap:8px"><strong style="font-size:15px;color:var(--ink)">' + esc(p.label) + '</strong>' + badge + '</span>' +
          '<span class="hint" style="margin:0;font-size:13px">' + esc(p.unavailableReason || p.description || '') + '</span></button>';
      }).join('');

      box.querySelectorAll('[data-pack]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          if (btn.disabled) return;
          selectedPack = btn.getAttribute('data-pack');
          write({ voicePack: selectedPack, voice: voicePackLabel(selectedPack), voiceConfirmed: false });
          renderPacks(packs);
          refresh();
        });
      });
    }

    renderPacks(defaultPacks);
    refresh();

    var CODE_TO_LANG = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'mr-IN': 'Marathi' };
    apiRequest('/voice-packs', { method: 'GET' }).then(function (res) {
      var loadedPacks = (res.data && Array.isArray(res.data) && res.data.length > 0) ? res.data : defaultPacks;
      renderPacks(loadedPacks);
      return ensureActiveEvent().then(function (ev) {
        if (ev.languageCode && CODE_TO_LANG[ev.languageCode]) {
          $('#language').value = CODE_TO_LANG[ev.languageCode];
        }
        var persistedPack = ev.agent && ev.agent.voicePack;
        if (persistedPack) {
          if (persistedPack === 'adult_male') persistedPack = 'male_1';
          if (persistedPack === 'adult_female') persistedPack = 'female_1';
          var match = loadedPacks.find(function (p) { return p.id === persistedPack && p.available; });
          if (match) {
            selectedPack = persistedPack;
            write({
              voicePack: selectedPack,
              voice: voicePackLabel(selectedPack),
              language: $('#language').value,
              voiceConfirmed: ev.agent.status === 'PROVISIONED'
            });
          }
        }
        renderPacks(loadedPacks);
        refresh();
      });
    }).catch(function () { });

    $('#language').addEventListener('change', function (e) { write({ language: e.target.value }); refresh(); });

    $('#v-next').addEventListener('click', function () {
      var language = $('#language').value;
      var langCode = LANG_TO_CODE[language] || 'hi-IN';
      var btn = $('#v-next');
      setError('#v-error', '');
      btn.disabled = true;
      btn.textContent = 'Saving…';

      ensureActiveEvent().then(function (ev) {
        return apiRequest('/events/' + encodeURIComponent(ev.id), {
          method: 'PATCH',
          body: JSON.stringify({ languageCode: langCode })
        }).then(function () {
          return apiRequest('/events/' + encodeURIComponent(ev.id) + '/agent/provision', {
            method: 'POST',
            body: JSON.stringify({ voicePack: selectedPack })
          });
        });
      }).then(function (provRes) {
        write({
          voicePack: selectedPack,
          voice: voicePackLabel(selectedPack),
          language: language,
          voiceConfirmed: true,
          agentStatus: (provRes.data && provRes.data.agent && provRes.data.agent.status) || 'PENDING'
        });
        location.href = 'invitation.html';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Continue to invitation';
        setError('#v-error', err.message);
      });
    });
  }

  /* ---------- invitation ---------- */
  function validateScriptClient(script) {
    var trimmed = String(script || '').trim();
    if (!trimmed) return 'Invitation message is required.';
    if (trimmed.length > SCRIPT_MAX_LEN) {
      return 'Invitation message exceeds the allowed length (max ' + SCRIPT_MAX_LEN + ' characters).';
    }
    var regex = /\{([^{}]+)\}/g;
    var m;
    while ((m = regex.exec(trimmed)) !== null) {
      var token = m[1].trim();
      if (token && SUPPORTED_SCRIPT_VARS.indexOf(token) === -1) {
        return 'Unsupported variable: {' + token + '}. Use only: ' +
          SUPPORTED_SCRIPT_VARS.map(function (v) { return '{' + v + '}'; }).join(', ') + '.';
      }
    }
    return '';
  }

  function renderPreview(script) {
    var el = $('#preview');
    if (!el) return;
    var trimmed = String(script || '').trim();
    if (!trimmed) {
      el.innerHTML = '<span style="color:var(--muted);font-style:italic">Start typing your invitation message to see a live preview here.</span>';
      return;
    }
    var text = esc(trimmed).replace(/\{([^{}]+)\}/g, function (m, rawKey) {
      var key = String(rawKey || '').trim();
      if (SAMPLE[key] !== undefined) {
        return '<span class="var-highlight">' + esc(SAMPLE[key]) + '</span>';
      }
      return '<span class="var-invalid">' + m + '</span>';
    });
    el.innerHTML = text;
  }

  function initInvitation() {
    var s = shell(2);
    var sched = s.schedule || {};
    mountPage(
      '<div class="inv-workspace" aria-label="Invitation script editor and preview">' +
      '<section class="inv-panel" aria-labelledby="s-title">' +
      '<div class="inv-panel-head">' +
      '<div><h2 id="s-title" class="inv-panel-title">Invitation Script</h2>' +
      '<p class="inv-panel-sub">Write the message your guests will hear.</p></div>' +
      '<span class="inv-counter" id="script-char-count">0 / ' + SCRIPT_MAX_LEN + '</span></div>' +
      '<div class="inv-panel-body">' +
      '<textarea id="script" class="inv-textarea" aria-label="Spoken invitation message" placeholder="Write the invitation message your guests will hear…"></textarea>' +
      '</div>' +
      '<div class="inv-vars-bar">' +
      '<div class="inv-vars-label">Insert Variable</div>' +
      '<div class="chips inv-chips" id="chips"></div>' +
      '<p class="error inv-error" id="s-error" role="alert"></p>' +
      '</div></section>' +
      '<section class="inv-panel inv-panel-preview" aria-label="Live spoken preview">' +
      '<div class="inv-panel-head">' +
      '<div><h2 class="inv-panel-title">Live Preview</h2>' +
      '<p class="inv-panel-sub">Sample values shown for preview only.</p></div>' +
      '<span class="inv-meta-pill"><span id="preview-lang">' + esc(s.language || 'Hindi') + '</span> · <span id="preview-voice">' + esc(voicePackLabel(s.voicePack || s.voice || 'ritu')) + '</span></span></div>' +
      '<div class="inv-preview-scroll"><div class="inv-preview" id="preview"></div></div>' +
      '<div class="inv-preview-foot">Guests hear their own personalized details on the call.</div>' +
      '</section></div>' +
      '<section class="card" aria-labelledby="c-title"><h2 id="c-title" class="sub">Calling schedule</h2>' +
      '<div class="row2"><div class="field"><label class="label" for="when">When to call</label>' +
      '<select id="when" class="select"><option>Today, 10:00 AM – 8:00 PM</option><option>Tomorrow, 10:00 AM – 8:00 PM</option><option>Pick a time</option></select></div>' +
      '<div class="field"><label class="label" for="retry">Reminder if no answer</label>' +
      '<select id="retry" class="select"><option>After 1 day, up to 2 times</option><option>After 2 days, up to 3 times</option><option>No reminders</option></select></div></div>' +
      '<p class="note" style="margin-top:20px">Voice and assistant rules remain separate from this spoken invitation script.</p></section>' +
      '<section class="card" id="wa-preview-card" style="display:none" aria-labelledby="wa-preview-heading">' +
      '<h2 id="wa-preview-heading" class="sub">WhatsApp Invitation Message</h2>' +
      '<p class="hint">Generated for this event template. Dispatched only through your campaign workflow.</p>' +
      '<div class="ev-channel-box" id="wa-preview-box"></div></section>' +
      '<footer class="foot"><div class="foot-text">Script <strong id="script-state">loading…</strong></div>' +
      '<div class="actions"><a class="btn" href="voice.html">Back</a>' +
      '<button class="btn btn-primary" id="s-next">Save &amp; continue to test call</button></div></footer>'
    );

    $('#chips').innerHTML = SUPPORTED_SCRIPT_VARS.map(function (f) {
      return '<button class="chip" type="button" data-token="{' + f + '}">{' + f + '}</button>';
    }).join('');

    var box = $('#script');
    var countEl = $('#script-char-count');
    var stateEl = $('#script-state');
    var saveBtn = $('#s-next');

    function syncEditorMeta(isSaved) {
      var len = box.value.length;
      if (countEl) {
        countEl.textContent = len + ' / ' + SCRIPT_MAX_LEN;
        countEl.style.color = len > SCRIPT_MAX_LEN ? 'var(--accent)' : 'var(--muted)';
      }
      renderPreview(box.value);
      if (stateEl) stateEl.textContent = isSaved ? 'saved' : 'unsaved changes';
    }

    $('#when').value = sched.when || $('#when').options[0].value;
    $('#retry').value = sched.retry || $('#retry').options[0].value;
    if (window.BakBakUI && window.BakBakUI.enhanceSelects) {
      window.BakBakUI.enhanceSelects(document.getElementById('page-body'));
    }

    // Load persisted script from PostgreSQL so system prompts in stale localStorage never win.
    var CODE_TO_LANG = { 'hi-IN': 'Hindi', 'en-IN': 'English', 'mr-IN': 'Marathi' };
    box.value = s.script && s.script.length <= SCRIPT_MAX_LEN ? s.script : DEFAULT_SCRIPT;
    syncEditorMeta(!!s.scriptSaved);

    ensureActiveEvent().then(function (ev) {
      var persisted = ev.scriptTemplate && typeof ev.scriptTemplate === 'string' ? ev.scriptTemplate.trim() : '';
      if (persisted && persisted.length <= SCRIPT_MAX_LEN) {
        box.value = persisted;
        write({ script: persisted, scriptSaved: true });
        syncEditorMeta(true);
      } else if (!persisted) {
        box.value = DEFAULT_SCRIPT;
        syncEditorMeta(false);
      }
      if (ev.languageCode && CODE_TO_LANG[ev.languageCode]) {
        setText('#preview-lang', CODE_TO_LANG[ev.languageCode]);
      }
      if (ev.agent && ev.agent.voicePack) {
        setText('#preview-voice', voicePackLabel(ev.agent.voicePack));
      }
      if (ev.whatsappTemplate && typeof ev.whatsappTemplate === 'string' && ev.whatsappTemplate.trim()) {
        var waCard = $('#wa-preview-card');
        var waBox = $('#wa-preview-box');
        if (waCard && waBox) {
          waBox.textContent = ev.whatsappTemplate.trim();
          waCard.style.display = 'block';
        }
      }
    }).catch(function () {
      syncEditorMeta(false);
    });

    box.addEventListener('input', function () {
      setError('#s-error', '');
      box.classList.remove('is-invalid');
      syncEditorMeta(false);
    });

    $('#chips').addEventListener('click', function (e) {
      var target = e.target.closest ? e.target.closest('[data-token]') : e.target;
      var t = target && target.getAttribute('data-token');
      if (!t) return;
      var start = typeof box.selectionStart === 'number' ? box.selectionStart : box.value.length;
      var end = typeof box.selectionEnd === 'number' ? box.selectionEnd : start;
      box.value = box.value.slice(0, start) + t + box.value.slice(end);
      box.focus();
      var caret = start + t.length;
      if (box.setSelectionRange) box.setSelectionRange(caret, caret);
      setError('#s-error', '');
      box.classList.remove('is-invalid');
      syncEditorMeta(false);
    });

    saveBtn.addEventListener('click', function () {
      var validationErr = validateScriptClient(box.value);
      if (validationErr) {
        setError('#s-error', validationErr);
        box.classList.add('is-invalid');
        box.focus();
        if (window.BakBakUI) window.BakBakUI.notify.error(validationErr);
        return;
      }

      var text = box.value.trim();
      setError('#s-error', '');
      box.classList.remove('is-invalid');
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving…';

      ensureActiveEvent().then(function (ev) {
        // Send ONLY scriptTemplate so voice, language, LLM, STT, and agent rules are untouched.
        return apiRequest('/events/' + encodeURIComponent(ev.id), {
          method: 'PATCH',
          body: JSON.stringify({ scriptTemplate: text })
        });
      }).then(function () {
        write({ script: text, scriptSaved: true, schedule: { when: $('#when').value, retry: $('#retry').value } });
        syncEditorMeta(true);
        if (window.BakBakUI) window.BakBakUI.notify.success('Invitation script saved.');
        location.href = 'test-call.html';
      }).catch(function (err) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save & continue to test call';
        var msg = err && err.message ? err.message : 'Unable to save invitation script.';
        setError('#s-error', msg);
        box.classList.add('is-invalid');
        if (window.BakBakUI) window.BakBakUI.notify.error(msg);
      });
    });
  }

  /* ---------- test call ---------- */
  function initTest() {
    var s = shell(3);
    var checks = s.testChecks || [false, false, false, false];
    var titles = [
      ['Greeting and voice', 'The call opens in the chosen language and voice, with the AI disclosure first.'],
      ['Names and details', 'Your name, the event name, date and time are read correctly.'],
      ['Guest replies', 'Press 1, 2 or 3 and confirm the caller records each answer.'],
      ['Hang up and retry', 'Ending the call early does not leave a guest marked as called.']
    ];
    mountPage(
      '<section class="card" aria-labelledby="p-title"><h2 id="p-title" class="sub">Your phone number</h2>' +
      '<p class="hint">Only test calls go to this number. Guests are not called from here.</p>' +
      '<div class="row-end"><div class="field"><label class="label" for="phone">Phone number for the test</label>' +
      '<input id="phone" class="input" type="tel" inputmode="tel" placeholder="+91 98xxx xxxxx" autocomplete="tel"></div>' +
      '<button class="btn" id="call" type="button">Call me now</button></div>' +
      '<p class="error" id="t-error" role="alert"></p><p class="ok" id="t-status" aria-live="polite"></p>' +
      '<div id="test-tx-wrap" style="margin-top:16px"></div></section>' +
      '<section class="card" aria-labelledby="k-title"><h2 id="k-title" class="sub">What the test checks</h2>' +
      '<p class="hint">Listen to the call, then tick each check you heard.</p>' +
      '<ul class="checks">' + titles.map(function (t, i) {
        return '<li><label class="check-card"><input type="checkbox" data-check="' + i + '"' + (checks[i] ? ' checked' : '') + '>' +
          '<span><span class="check-title" style="display:block">' + esc(t[0]) + '</span><span class="check-desc" style="display:block">' + esc(t[1]) + '</span></span></label></li>';
      }).join('') + '</ul>' +
      '<p class="ok" id="k-count" aria-live="polite"></p></section>' +
      '<footer class="foot"><div class="foot-text">Voice <strong>' + esc(cap(s.voice || 'shubh')) + '</strong> · ' + esc(s.language || 'Hindi') + '</div>' +
      '<div class="actions"><a class="btn" href="invitation.html">Back</a>' +
      '<button class="btn btn-primary" id="k-next" disabled>Continue to launch</button></div></footer>'
    );

    function tally() {
      var boxes = document.querySelectorAll('[data-check]');
      var list = Array.prototype.map.call(boxes, function (b) { return b.checked; });
      var passed = list.filter(Boolean).length;
      setText('#k-count', passed + ' of 4 checks passed');
      $('#k-next').disabled = passed !== 4;
      write({ testChecks: list, testPassed: passed === 4 });
    }
    tally();
    document.querySelectorAll('[data-check]').forEach(function (b) { b.addEventListener('change', tally); });

    $('#call').addEventListener('click', function () {
      var phone = $('#phone').value.replace(/[\s-]/g, '');
      if (!/^\+?\d{10,15}$/.test(phone)) { setError('#t-error', 'Enter your number with the country code.'); return; }
      var btn = $('#call');
      setError('#t-error', '');
      setText('#t-status', 'Starting test call…');
      btn.disabled = true;

      ensureActiveEvent().then(function (ev) {
        var resolvedVoicePack = (ev.agent && ev.agent.voicePack) || s.voicePack || 'female_1';
        if (!resolvedVoicePack) throw new Error('Select and save a voice first on the Voice step.');

        return apiRequest('/contacts', {
          method: 'POST',
          body: JSON.stringify({ eventId: ev.id, name: 'Host Test Call', phone: phone })
        }).then(function (res) {
          return res.data;
        }).catch(function (err) {
          if (err && err.status === 409) {
            return apiRequest('/contacts?eventId=' + encodeURIComponent(ev.id) + '&search=' + encodeURIComponent(phone.slice(-10)) + '&page=1&limit=5', { method: 'GET' })
              .then(function (list) {
                if (list.data && list.data.length > 0) return list.data[0];
                throw err;
              });
          }
          throw err;
        }).then(function (contact) {
          return apiRequest('/calls/direct', {
            method: 'POST',
            body: JSON.stringify({ eventId: ev.id, guestId: contact.id, forceRetry: true })
          }).then(function (callRes) {
            var data = callRes.data;
            if (data.status === 'FAILED') {
              throw new Error(data.errorMessage || 'Test call was rejected.');
            }
            var txWrap = $('#test-tx-wrap');
            if (txWrap) {
              txWrap.innerHTML = renderRsvpResultCard({
                guestId: data.guestId,
                guestName: data.guestName || 'Host Test Call',
                status: data.status,
                isTerminal: false,
                isProcessingTranscript: false,
                rsvpStatus: null,
                recordingUrl: null
              });
            }
            return pollCallUntilDone(data.callJobId, function (updated) {
              if (txWrap) {
                txWrap.innerHTML = renderRsvpResultCard(updated, { showRetry: true });
                txWrap.querySelectorAll('[data-retry-guest]').forEach(function (rBtn) {
                  rBtn.addEventListener('click', function () { $('#call').click(); });
                });
                bindRecordingButtons(txWrap);
              }
            });
          });
        });
      }).then(function (finalItem) {
        btn.disabled = false;
        if (finalItem && finalItem.status === 'FAILED') {
          setText('#t-status', '');
          setError('#t-error', finalItem.errorMessage || 'Test call failed.');
          return;
        }
        setText('#t-status', 'Test call complete. Tick all 4 checks to continue.');
        if (window.BakBakUI) window.BakBakUI.notify.success('Test call completed.');
      }).catch(function (err) {
        btn.disabled = false;
        setText('#t-status', '');
        setError('#t-error', err.message);
        if (window.BakBakUI) window.BakBakUI.notify.error(err.message);
      });
    });
    $('#k-next').addEventListener('click', function () { location.href = 'launch.html'; });
  }

  /* ---------- launch ---------- */
  function initLaunch() {
    var s = shell(4);
    var d = doneMap(s);
    var guests = s.guests ? s.guests.valid : 0;
    var rows = [
      { ok: d.guests, title: 'Guest list imported', desc: guests + ' contacts with valid phone numbers.', href: 'guests.html' },
      { ok: d.voice, title: 'Voice chosen', desc: cap(s.voice || 'shubh') + ' · ' + (s.language || 'Hindi') + '.', href: 'voice.html' },
      { ok: d.invitation, title: 'Invitation script written', desc: 'Greeting and guest replies are set.', href: 'invitation.html' },
      { ok: d.test, title: 'Test call passed', desc: d.test ? 'All four checks ticked.' : 'Tick all four checks on the test call page.', href: 'test-call.html' }
    ];
    var allReady = rows.every(function (r) { return r.ok; });

    mountPage(
      '<section class="card" aria-labelledby="s-title"><h2 id="s-title" class="sub">Summary</h2>' +
      '<ul class="stats" style="margin-top:24px">' +
      '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + guests + ' ready</span></li>' +
      '<li class="stat"><span class="stat-k">Language</span><span class="stat-v">' + esc(s.language || 'Hindi') + '</span></li>' +
      '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + esc(cap(s.voice || 'shubh')) + '</span></li></ul></section>' +
      '<section class="card" aria-labelledby="r-title"><h2 id="r-title" class="sub">Ready to launch</h2>' +
      '<p class="hint">All four steps must be complete before calls can start.</p>' +
      '<ul class="ready">' + rows.map(function (r) {
        return '<li class="ready-item"><span class="badge ' + (r.ok ? 'badge-pass' : '') + '">' + (r.ok ? '✓' : '!') + '</span>' +
          '<div class="ready-text"><div class="ready-title">' + esc(r.title) + '</div><div class="ready-desc">' + esc(r.desc) + '</div></div>' +
          '<a class="ready-link" href="' + r.href + '">' + (r.ok ? 'Edit' : 'Fix') + '</a></li>';
      }).join('') + '</ul>' +
      '<label class="check"><input type="checkbox" id="confirm"><span>I listened to a test call and the script, the name and the replies are correct.</span></label>' +
      '<div class="lock">Calls start only when all four steps are ready and this box is ticked.</div>' +
      '<p class="error" id="l-error" role="alert"></p></section>' +
      '<footer class="foot"><div class="foot-text">Ready to start · <strong>' + guests + ' calls</strong></div>' +
      '<div class="actions"><a class="btn" href="test-call.html">Back</a>' +
      '<button class="btn btn-primary" id="start" disabled>Start calling</button></div></footer>'
    );

    function sync() { $('#start').disabled = !(allReady && $('#confirm').checked); }
    $('#confirm').addEventListener('change', sync);
    sync();

    $('#start').addEventListener('click', function () {
      var btn = $('#start');
      setError('#l-error', '');
      btn.disabled = true;
      btn.textContent = 'Starting…';

      var retryText = (s.schedule && s.schedule.retry) || '';
      var maxRetries = /No reminders/i.test(retryText) ? 1 : (/3 times/i.test(retryText) ? 3 : 2);

      ensureActiveEvent().then(function (ev) {
        var resolvedVoicePack = (ev.agent && ev.agent.voicePack) || s.voicePack;
        if (!resolvedVoicePack) throw new Error('Select and save a voice first on the Voice step.');
        return apiRequest('/campaigns', {
          method: 'POST',
          body: JSON.stringify({
            eventId: ev.id,
            name: (ev.title || 'Event') + ' — Launch',
            maxRetries: maxRetries
          })
        });
      }).then(function (campRes) {
        return apiRequest('/campaigns/' + encodeURIComponent(campRes.data.id) + '/start', { method: 'POST' });
      }).then(function (startRes) {
        write({
          launched: true,
          campaignId: startRes.data.campaign && startRes.data.campaign.id,
          lastJobsCreated: startRes.data.jobsCreated || 0
        });
        if (window.BakBakUI) window.BakBakUI.notify.success('Campaign launched!');
        location.href = 'dashboard.html';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Start calling';
        setError('#l-error', err.message);
        if (window.BakBakUI) window.BakBakUI.notify.error(err.message);
      });
    });
  }

  /* ---------- event overview ---------- */
  function initEvent() {
    var s = shell(0);
    var d = doneMap(s);
    var params = new URLSearchParams(window.location.search);
    var isCreateMode = params.get('mode') === 'create';

    if (isCreateMode && window.BakBakEventTemplates) {
      mountPage('<div id="ev-wizard-root"></div>');
      window.BakBakEventTemplates.mountEventWizard(document.getElementById('ev-wizard-root'), {
        apiRequest: apiRequest,
        onCancel: function () {
          location.href = 'event.html';
        },
        onSaved: function (created) {
          write({
            eventId: created.id,
            eventTitle: created.title,
            script: created.scriptTemplate || DEFAULT_SCRIPT,
            scriptSaved: !!created.scriptTemplate,
            guests: null,
            voiceConfirmed: false,
            testPassed: false,
            launched: false
          });
          location.href = 'event.html?eventId=' + encodeURIComponent(created.id);
        }
      });
      return;
    }

    var next = STEPS.filter(function (st) { return !d[st.key]; })[0];
    var nextHtml = next
      ? '<section class="card"><div class="crumb">Next step</div><h2 class="sub" style="margin-top:8px">' + esc(next.name) + '</h2>' +
      '<p class="hint">Finish this step to unlock the rest.</p><div style="margin-top:16px"><a class="btn btn-primary" href="' + next.href + '">Open ' + esc(next.name) + '</a></div></section>'
      : '<section class="card"><h2 class="sub">Ready</h2><p class="hint">All steps are complete.</p></section>';

    mountPage(
      '<div id="ev-wizard-root" style="display:none"></div>' +
      '<div id="ev-overview-root">' +
      '<section class="card"><div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px">' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap"><h2 class="sub">Your event</h2><span class="ev-type-pill" id="ev-type-badge" style="display:none"></span></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:8px;align-items:center">' +
      '<select id="ev-select" class="select" aria-label="Switch event" style="width:auto;min-width:200px"></select>' +
      '<button class="btn btn-small" id="ev-edit-details" type="button" style="display:none">Edit details</button>' +
      '<button class="btn btn-small btn-primary" id="ev-new" type="button">+ New event</button></div></div>' +
      '<div class="row-end" style="margin-top:16px">' +
      '<div class="field"><label class="label" for="ev-title">Event name</label>' +
      '<input id="ev-title" class="input" type="text" placeholder="Loading event…"></div>' +
      '<button class="btn" id="ev-save" type="button">Save name</button></div>' +
      '<div id="ev-meta-summary" style="display:none;margin-top:14px;padding-top:12px;border-top:1px solid var(--line);font-size:13.5px;color:var(--body);line-height:1.6"></div>' +
      '<div style="display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:12px;margin-top:12px;padding-top:12px;border-top:1px solid var(--line)">' +
      '<span class="hint" style="margin:0">Invitation assistant: <strong id="ev-agent-state">Checking…</strong></span>' +
      '<button class="btn btn-small" id="ev-agent-retry" type="button" style="display:none">Retry setup</button></div>' +
      '<p class="error" id="ev-error" role="alert"></p><p class="ok" id="ev-ok" aria-live="polite"></p></section>' +
      '<ul class="stats">' +
      '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v" id="st-guests">…</span></li>' +
      '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + (d.voice ? esc(voicePackLabel(s.voicePack || s.voice)) : 'Not chosen') + '</span></li>' +
      '<li class="stat"><span class="stat-k">Campaigns</span><span class="stat-v" id="st-campaigns">…</span></li>' +
      '</ul>' + nextHtml +
      '<section class="card" style="margin-top:16px" aria-labelledby="gr-heading">' +
      '<div style="display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap">' +
      '<h2 id="gr-heading" class="sub">Guest Responses</h2>' +
      '<span class="voice-tag" id="gr-total">0 guests</span></div>' +
      '<div class="gr-toolbar">' +
      '<input id="gr-search" class="input gr-search" type="search" placeholder="Search by guest name or phone…" aria-label="Search guest responses">' +
      '<div class="gr-filter"><select id="gr-status" class="select" aria-label="Filter by attendance status">' +
      '<option value="ALL">All statuses</option>' +
      '<option value="ATTENDING">ATTENDING</option>' +
      '<option value="NOT_ATTENDING">NOT_ATTENDING</option>' +
      '<option value="PENDING">PENDING</option>' +
      '<option value="UNCLEAR">UNCLEAR</option>' +
      '<option value="UNREACHABLE">UNREACHABLE</option>' +
      '</select></div></div>' +
      '<div class="gr-table-wrap"><table class="gr-table" aria-label="Guest attendance responses">' +
      '<thead><tr><th>Guest</th><th style="text-align:right">Attendance Status</th></tr></thead>' +
      '<tbody id="gr-body"><tr><td colspan="2" style="color:var(--muted)">Loading guest responses…</td></tr></tbody>' +
      '</table></div>' +
      '<div class="gr-pager"><span id="gr-page-info">Page 1 of 1</span>' +
      '<div class="gr-pager-btns">' +
      '<button type="button" class="btn btn-small" id="gr-prev" disabled>Previous</button>' +
      '<button type="button" class="btn btn-small" id="gr-next" disabled>Next</button>' +
      '</div></div>' +
      '<p class="error" id="rsvp-error" role="alert"></p></section>' +
      '<p class="note">Nothing is called until you run a test call and press Start calling.</p>' +
      '</div>'
    );

    function renderAgentState(agent) {
      var retryBtn = $('#ev-agent-retry');
      if (!agent) {
        setText('#ev-agent-state', 'Pending setup');
        if (retryBtn) retryBtn.style.display = 'inline-flex';
        return;
      }
      if (agent.status === 'PROVISIONED') {
        setText('#ev-agent-state', 'Ready');
        if (retryBtn) retryBtn.style.display = 'none';
      } else if (agent.status === 'FAILED') {
        setText('#ev-agent-state', 'Needs attention');
        if (retryBtn) retryBtn.style.display = 'inline-flex';
        if (agent.lastError) setError('#ev-error', agent.lastError);
      } else {
        setText('#ev-agent-state', 'Setting up…');
        if (retryBtn) retryBtn.style.display = 'none';
      }
    }

    function loadSummary(eventId) {
      return apiRequest('/dashboard/summary?eventId=' + encodeURIComponent(eventId), { method: 'GET' }).then(function (sum) {
        setText('#st-guests', sum.data.totalGuests + ' added');
        setText('#st-campaigns', sum.data.totalCampaigns > 0 ? sum.data.totalCampaigns + ' created' : 'Not started');
        setText('#st-completed-calls', String(sum.data.completedCalls || 0));
        setText('#st-confirmed-rsvps', String(sum.data.confirmedRsvps || 0));
        setText('#st-pending-rsvps', String(sum.data.pendingRsvps || 0));
      });
    }

    function populateEventSwitcher(activeId) {
      apiRequest('/events?page=1&limit=50', { method: 'GET' }).then(function (list) {
        var sel = $('#ev-select');
        if (!sel) return;
        var items = list.data || [];
        sel.innerHTML = items.map(function (item) {
          return '<option value="' + esc(item.id) + '"' + (item.id === activeId ? ' selected' : '') + '>' + esc(item.title) + '</option>';
        }).join('');
        sel.onchange = function () {
          write({ eventId: sel.value, guests: null, voiceConfirmed: false, scriptSaved: false, testPassed: false, launched: false });
          location.href = 'event.html?eventId=' + encodeURIComponent(sel.value);
        };
        if (window.BakBakUI && window.BakBakUI.enhanceSelects) {
          window.BakBakUI.enhanceSelects(sel.parentElement || document);
        }
      }).catch(function () { });
    }

    $('#ev-new').addEventListener('click', function () {
      location.href = 'event.html?mode=create';
    });

    ensureActiveEvent().then(function (ev) {
      $('#ev-title').value = ev.title || '';

      var tpl = window.BakBakEventTemplates && ev.eventType
        ? window.BakBakEventTemplates.getTemplate(ev.eventType)
        : null;
      var typeBadge = $('#ev-type-badge');
      if (typeBadge && tpl) {
        typeBadge.textContent = tpl.name;
        typeBadge.style.display = 'inline-flex';
      }
      var metaEl = $('#ev-meta-summary');
      if (metaEl && (ev.hostName || ev.venue || ev.startsAt)) {
        var metaParts = [];
        if (ev.hostName) metaParts.push('<strong>Host:</strong> ' + esc(ev.hostName));
        if (ev.venue) metaParts.push('<strong>Venue:</strong> ' + esc(ev.venue + (ev.venueAddress ? ', ' + ev.venueAddress : '')));
        if (ev.startsAt) metaParts.push('<strong>Date:</strong> ' + esc(new Date(ev.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })));
        if (ev.contactNumber) metaParts.push('<strong>Contact:</strong> ' + esc(ev.contactNumber));
        metaEl.innerHTML = metaParts.join(' &nbsp;·&nbsp; ');
        metaEl.style.display = 'block';
      }
      var editDetailsBtn = $('#ev-edit-details');
      if (editDetailsBtn && tpl && window.BakBakEventTemplates) {
        editDetailsBtn.style.display = 'inline-flex';
        editDetailsBtn.addEventListener('click', function () {
          $('#ev-overview-root').style.display = 'none';
          var wizRoot = $('#ev-wizard-root');
          wizRoot.style.display = 'block';
          window.BakBakEventTemplates.mountEventWizard(wizRoot, {
            apiRequest: apiRequest,
            existingEvent: ev,
            onCancel: function () {
              wizRoot.style.display = 'none';
              $('#ev-overview-root').style.display = 'block';
            },
            onSaved: function (updated) {
              write({
                eventId: updated.id,
                eventTitle: updated.title,
                script: updated.scriptTemplate || s.script
              });
              location.href = 'event.html?eventId=' + encodeURIComponent(updated.id);
            }
          });
        });
      }

      populateEventSwitcher(ev.id);
      renderAgentState(ev.agent);
      loadSummary(ev.id).catch(function () {
        setText('#st-guests', (s.guests ? s.guests.valid : 0) + ' added');
        setText('#st-campaigns', d.launch ? 'Running' : 'Not started');
      });

      var retryBtn = $('#ev-agent-retry');
      if (retryBtn) {
        retryBtn.addEventListener('click', function () {
          setError('#ev-error', '');
          setText('#ev-ok', 'Setting up invitation assistant…');
          retryBtn.disabled = true;
          apiRequest('/events/' + encodeURIComponent(ev.id) + '/agent/provision', {
            method: 'POST',
            body: JSON.stringify({ voicePack: s.voicePack || 'adult_female' })
          }).then(function (res) {
            retryBtn.disabled = false;
            renderAgentState(res.data && res.data.agent);
            setText('#ev-ok', res.data && res.data.agent && res.data.agent.ready ? 'Invitation assistant is ready.' : '');
          }).catch(function (err) {
            retryBtn.disabled = false;
            setText('#ev-ok', '');
            setError('#ev-error', err.message);
          });
        });
      }

      $('#ev-save').addEventListener('click', function () {
        var title = $('#ev-title').value.trim();
        if (!title) { setError('#ev-error', 'Enter an event name.'); return; }
        setError('#ev-error', '');
        setText('#ev-ok', 'Saving…');
        apiRequest('/events/' + encodeURIComponent(ev.id), {
          method: 'PATCH',
          body: JSON.stringify({ title: title })
        }).then(function (res) {
          write({ eventTitle: res.data.title });
          renderAgentState(res.data.agent);
          populateEventSwitcher(ev.id);
          setText('#ev-ok', 'Saved to database.');
        }).catch(function (err) {
          setText('#ev-ok', '');
          setError('#ev-error', err.message);
        });
      });
      var grState = { page: 1, limit: 25, search: '', status: 'ALL', totalPages: 1 };
      var grSearchTimer = null;

      function badgeClassFor(status) {
        switch (status) {
          case 'ATTENDING': return 'is-attending';
          case 'NOT_ATTENDING': return 'is-not-attending';
          case 'UNCLEAR': return 'is-unclear';
          case 'UNREACHABLE': return 'is-unreachable';
          default: return 'is-pending';
        }
      }

      function loadGuestResponses() {
        var tbody = $('#gr-body');
        if (!tbody) return;
        tbody.innerHTML = '<tr><td colspan="2" style="color:var(--muted)">Loading guest responses…</td></tr>';
        setError('#rsvp-error', '');
        var qs = '?page=' + grState.page +
          '&limit=' + grState.limit +
          '&status=' + encodeURIComponent(grState.status) +
          (grState.search ? '&search=' + encodeURIComponent(grState.search) : '');

        apiRequest('/events/' + encodeURIComponent(ev.id) + '/responses' + qs, { method: 'GET' })
          .then(function (res) {
            var items = res.data || [];
            var meta = res.meta || { page: 1, totalPages: 1, total: items.length };
            grState.page = meta.page || 1;
            grState.totalPages = meta.totalPages || 1;
            setText('#gr-total', meta.total + (meta.total === 1 ? ' guest' : ' guests'));
            setText('#gr-page-info', 'Page ' + grState.page + ' of ' + grState.totalPages);
            var prevBtn = $('#gr-prev');
            var nextBtn = $('#gr-next');
            if (prevBtn) prevBtn.disabled = grState.page <= 1;
            if (nextBtn) nextBtn.disabled = grState.page >= grState.totalPages;

            if (items.length === 0) {
              tbody.innerHTML = '<tr><td colspan="2" style="color:var(--muted)">No matching guest responses found.</td></tr>';
              return;
            }
            tbody.innerHTML = items.map(function (item) {
              return '<tr>' +
                '<td><span class="gr-guest-name">' + esc(item.guestName) + '</span>' +
                '<span class="gr-guest-phone">' + esc(item.phoneMasked) + '</span></td>' +
                '<td style="text-align:right"><span class="rsvp-badge ' + badgeClassFor(item.attendanceStatus) + '">' +
                esc(item.attendanceStatus) + '</span></td>' +
                '</tr>';
            }).join('');
          })
          .catch(function (err) {
            tbody.innerHTML = '<tr><td colspan="2" style="color:var(--accent)">Could not load guest responses.</td></tr>';
            setError('#rsvp-error', err.message);
          });
      }

      var grSearchInput = $('#gr-search');
      if (grSearchInput) {
        grSearchInput.addEventListener('input', function (e) {
          clearTimeout(grSearchTimer);
          var val = e.target.value.trim();
          grSearchTimer = setTimeout(function () {
            grState.search = val;
            grState.page = 1;
            loadGuestResponses();
          }, 250);
        });
      }
      var grStatusSelect = $('#gr-status');
      if (grStatusSelect) {
        grStatusSelect.addEventListener('change', function (e) {
          grState.status = e.target.value || 'ALL';
          grState.page = 1;
          loadGuestResponses();
        });
      }
      var grPrevBtn = $('#gr-prev');
      if (grPrevBtn) {
        grPrevBtn.addEventListener('click', function () {
          if (grState.page > 1) { grState.page -= 1; loadGuestResponses(); }
        });
      }
      var grNextBtn = $('#gr-next');
      if (grNextBtn) {
        grNextBtn.addEventListener('click', function () {
          if (grState.page < grState.totalPages) { grState.page += 1; loadGuestResponses(); }
        });
      }
      loadGuestResponses();
    }).catch(function (err) {
      setError('#ev-error', err.message);
    });
  }

  /* ---------- boot ---------- */
  var pages = {
    event: initEvent,
    guests: initGuests,
    voice: initVoice,
    invitation: initInvitation,
    'test-call': initTest,
    launch: initLaunch
  };

  document.addEventListener('DOMContentLoaded', function () {
    var page = document.body.getAttribute('data-page');
    if (!pages[page]) return;
    var urlEventId = new URLSearchParams(window.location.search).get('eventId');
    if (urlEventId && urlEventId.trim()) {
      write({ eventId: urlEventId.trim() });
    }
    apiRequest('/auth/me', { method: 'GET' })
      .then(function (res) {
        CURRENT_USER = res.data;
        pages[page]();
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          location.href = '/login.html?callbackUrl=' + encodeURIComponent(location.pathname + location.search);
        } else {
          pages[page]();
        }
      });
  });
})();
