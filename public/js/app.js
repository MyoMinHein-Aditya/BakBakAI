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
          var msg = (json && json.error && json.error.message) || ('Request failed (HTTP ' + res.status + ')');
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

  
  var DEFAULT_SCRIPTS = {
    Hindi: 'नमस्ते {guest_name} जी! मैं {host_name} की ओर से बोल रहा हूँ। हम {event_name} में आपको आमंत्रित करना चाहते हैं। यह {event_date} को {event_time} बजे होगा। क्या आप आ पाएँगे?',
    English: 'Hello {guest_name}! I am calling on behalf of {host_name}. You are invited to {event_name} on {event_date} at {event_time} at {venue}. Will you be able to join us?',
    Marathi: 'नमस्कार {guest_name}! मी {host_name} यांच्या वतीने बोलत आहे. आम्ही तुम्हाला {event_name} साठी आमंत्रित करत आहोत. हा कार्यक्रम {event_date} रोजी {event_time} वाजता {venue} येथे आहे. आपण येऊ शकाल का?'
  };
  var DEFAULT_SCRIPT = DEFAULT_SCRIPTS.Hindi;

  var SAMPLE = { guest_name: 'Sunita', host_name: 'Aditya', event_name: 'Family dinner', event_date: '28 दिसंबर', event_time: '7:30', venue: 'the house' };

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
      var cls, mark, state, nameCls;
      if (d[st.key]) { cls = 'dot-done'; mark = '✓'; state = 'Done'; nameCls = 'step-name'; }
      else if (i === currentIndex) { cls = 'dot-current'; mark = String(i + 1); state = 'Current step'; nameCls = 'step-name'; }
      else { cls = 'dot-todo'; mark = String(i + 1); state = 'Not started'; nameCls = 'step-name step-name-todo'; }
      var stateCls = i === currentIndex && !d[st.key] ? 'step-state step-state-current' : 'step-state';
      var last = i === STEPS.length - 1 ? '' : '<span class="rule"></span>';
      return '<li class="step"><div class="step-track"><span class="dot ' + cls + '">' + mark + '</span>' + last + '</div>' +
        '<div class="' + nameCls + '">' + esc(st.name) + '</div><div class="' + stateCls + '">' + state + '</div></li>';
    }).join('');

    var stepsHtml = '<section class="card steps-card" aria-label="Setup progress">' +
      '<div class="progress-top"><div class="progress-label">Set up your invitation</div>' +
      '<div class="progress-count">Step ' + (currentIndex + 1) + ' of 5 · ' + doneCount + ' done</div></div>' +
      '<ol class="steps">' + steps + '</ol></section>';

    var side = '<aside class="side" style="position:sticky;top:0;height:100vh">' +
      '<a href="index.html" aria-label="BakBak.ai home"><svg class="logo" viewBox="0 0 340 64" role="img" aria-label="BakBak.ai"><g transform="scale(1.3333)"><path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="#111113" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3" fill="#721C2A"/></g><text x="76" y="46" font-family="Crimson Pro, Georgia, serif" font-size="42" font-weight="600" letter-spacing="-0.8" fill="#111113">BakBak<tspan font-family="Instrument Sans, Arial, sans-serif" font-size="23" font-weight="500" fill="#721C2A" dx="2">.ai</tspan></text></svg></a>' +
      '<nav class="nav" aria-label="Main">' +
      '<a href="index.html">Home</a>' +
      '<a href="event.html" aria-current="page">Events</a>' +
      '</nav>' +
      (CURRENT_USER
        ? '<div style="margin-top:auto;padding-top:16px;border-top:1px solid #e5e5e5;font-size:13px">' +
        '<div style="font-weight:600;color:#111113;word-break:break-word">' + esc(CURRENT_USER.name || CURRENT_USER.email) + '</div>' +
        '<div style="color:#666;font-size:12px;word-break:break-word;margin-top:2px">' + esc(CURRENT_USER.email) + '</div>' +
        '<button id="btn-logout" class="btn" type="button" style="margin-top:10px;width:100%">Sign out</button></div>'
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
              localStorage.removeItem(KEY);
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
    if (body) body.innerHTML = html;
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
      '<div class="drop"><label class="label" for="file">CSV file</label><input id="file" class="input" type="file" accept=".csv,text/csv"></div>' +
      '<div class="field" style="margin-top:16px"><label class="label" for="paste">Or paste rows</label>' +
      '<textarea id="paste" class="textarea" placeholder="Name, Phone&#10;Sunita, +919812345678"></textarea></div>' +
      '<p class="error" id="g-error" role="alert"></p>' +
      '<ul class="stats" style="margin-top:16px" aria-live="polite">' +
      '<li class="stat"><span class="stat-k">Valid</span><span class="stat-v" id="g-valid">0</span></li>' +
      '<li class="stat"><span class="stat-k">Invalid numbers</span><span class="stat-v" id="g-invalid">0</span></li>' +
      '<li class="stat"><span class="stat-k">Duplicates</span><span class="stat-v" id="g-dup">0</span></li></ul></section>' +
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

    ensureActiveEvent().then(function (ev) {
      return apiRequest('/contacts?eventId=' + encodeURIComponent(ev.id) + '&page=1&limit=1', { method: 'GET' });
    }).then(function (res) {
      var total = (res.meta && res.meta.total) || 0;
      if (total > 0) {
        var next = Object.assign({}, current, { valid: total });
        write({ guests: next });
        show(next);
      }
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
            });
        });
      }).catch(function (err) {
        setText('#g-count', current.valid + ' ready');
        setError('#g-error', err.message);
      });
    }

    $('#file').addEventListener('change', function (e) {
      var f = e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () { apply(String(reader.result)); };
      reader.readAsText(f);
    });
    $('#paste').addEventListener('change', function (e) { apply(e.target.value); });
    $('#g-next').addEventListener('click', function () { location.href = 'voice.html'; });
  }

  /* ---------- voice ---------- */
  function initVoice() {
    var s = shell(1);
    mountPage(
      '<section class="card" aria-labelledby="l-title"><h2 id="l-title" class="sub">Language</h2>' +
      '<p class="hint">Sample clips are in Hindi. Other languages will use the same voices once they are added.</p>' +
      '<div class="field" style="margin-top:16px; max-width:320px"><label class="label" for="language">Call language</label>' +
      '<select id="language" class="select"><option>Hindi</option><option>English</option><option>Marathi</option></select></div></section>' +
      '<section class="card" aria-labelledby="v-title"><h2 id="v-title" class="sub">Voice</h2>' +
      '<p class="hint">Choose one voice for every call in this event. Press play to hear a sample.</p>' +
      '<div class="field" style="margin-top:16px; max-width:320px"><label class="label" for="speaker">Sarvam voice</label>' +
      '<select id="speaker" class="select"></select></div>' +
      '<div class="voice-row"><div><div class="voice-name" id="voice-name"></div><div class="voice-tag">Sarvam Bulbul v3</div></div>' +
      '<div class="play-wrap"><span class="voice-tag">Play sample</span>' +
      '<button class="play" id="play" type="button" aria-label="Play sample voice"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg></button></div></div>' +
      '<p class="hint" style="margin-top:16px">Bulbul v3 has 37 voices.</p></section>' +
      '<p class="error" id="v-error" role="alert"></p>' +
      '<footer class="foot"><div class="foot-text">Selected: <strong id="summary-voice"></strong></div>' +
      '<div class="actions"><a class="btn" href="guests.html">Back</a>' +
      '<button class="btn btn-primary" id="v-next">Continue to invitation</button></div></footer>'
    );

    var sel = $('#speaker');
    VOICES.forEach(function (v) {
      var o = document.createElement('option');
      o.value = v;
      o.textContent = cap(v) + (v === 'shubh' ? ' (default)' : '');
      sel.appendChild(o);
    });
    sel.value = s.voice || 'shubh';
    if (s.language) $('#language').value = s.language;

    var audio = new Audio();
    function refresh() {
      setText('#voice-name', cap(sel.value));
      setText('#summary-voice', cap(sel.value) + ' · ' + $('#language').value);
    }
    refresh();

    sel.addEventListener('change', function () {
      audio.pause();
      write({ voice: sel.value, voiceConfirmed: false });
      refresh();
    });
    $('#language').addEventListener('change', function (e) { write({ language: e.target.value }); refresh(); });
    $('#play').addEventListener('click', function () {
      audio.pause();
      audio.src = 'assets/voices/' + sel.value + '.mp4';
      audio.play().catch(function () { setError('#v-error', 'Could not play the sample. Check the file in assets/voices.'); });
    });
    $('#v-next').addEventListener('click', function () {
      var voiceSlug = sel.value;
      var language = $('#language').value;
      var langCode = LANG_TO_CODE[language] || 'hi-IN';
      var btn = $('#v-next');
      setError('#v-error', '');
      btn.disabled = true;
      btn.textContent = 'Saving…';

      apiRequest('/voices?page=1&limit=100', { method: 'GET' }).then(function (res) {
        var existing = (res.data || []).find(function (v) {
          return (v.speakerId === voiceSlug || v.providerVoiceId === voiceSlug) && v.languageCode === langCode;
        });
        if (existing) return existing;
        return apiRequest('/voices', {
          method: 'POST',
          body: JSON.stringify({
            name: cap(voiceSlug),
            languageCode: langCode,
            providerVoiceId: voiceSlug,
            sampleAudioUrl: '/assets/voices/' + voiceSlug + '.mp4'
          })
        }).then(function (created) { return created.data; });
      }).then(function (voiceProfile) {
        return ensureActiveEvent().then(function (ev) {
          return apiRequest('/events/' + encodeURIComponent(ev.id), {
            method: 'PATCH',
            body: JSON.stringify({ languageCode: langCode, voiceProfileId: voiceProfile.id })
          }).then(function () { return voiceProfile; });
        });
      }).then(function (voiceProfile) {
        write({ voice: voiceSlug, voiceProfileId: voiceProfile.id, language: language, voiceConfirmed: true });
        location.href = 'invitation.html';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Continue to invitation';
        setError('#v-error', err.message);
      });
    });
  }

  /* ---------- invitation ---------- */
  function renderPreview(script) {
    var text = esc(script).replace(/\{(\w+)\}/g, function (m, key) {
      return SAMPLE[key] !== undefined ? '<span style="color:#721C2A;font-weight:600">' + esc(SAMPLE[key]) + '</span>' : m;
    });
    var el = $('#preview');
    if (el) el.innerHTML = text;
  }

  function initInvitation() {
    var s = shell(2);
    var sched = s.schedule || {};
    mountPage(
      '<section class="card" aria-labelledby="s-title"><h2 id="s-title" class="sub">Invitation script</h2>' +
      '<p class="hint">Start with the greeting. Use the fields to add details that change for each guest.</p>' +
      '<div class="row2" style="margin-top:24px; grid-template-columns:minmax(0,1fr) 320px">' +
      '<div><label class="label" for="script">Message</label>' +
      '<textarea id="script" class="textarea" style="margin-top:8px"></textarea>' +
      '<div class="chips" id="chips"></div></div>' +
      '<div class="phone" aria-label="Preview of the call"><div class="bubble-tag">Preview · ' + esc(s.language || 'Hindi') + ' · <span id="preview-voice"></span></div>' +
      '<div class="bubble" id="preview"></div><div class="bubble-tag">Sample values. Guests hear their own names.</div></div></div></section>' +
      '<section class="card" aria-labelledby="c-title"><h2 id="c-title" class="sub">Calling schedule</h2>' +
      '<div class="row2"><div class="field"><label class="label" for="when">When to call</label>' +
      '<select id="when" class="select"><option>Today, 10:00 AM – 8:00 PM</option><option>Tomorrow, 10:00 AM – 8:00 PM</option><option>Pick a time</option></select></div>' +
      '<div class="field"><label class="label" for="retry">Reminder if no answer</label>' +
      '<select id="retry" class="select"><option>After 1 day, up to 2 times</option><option>After 2 days, up to 3 times</option><option>No reminders</option></select></div></div>' +
      '<p class="note" style="margin-top:24px">Calls start with a line that says the call is made by an AI assistant. This line cannot be removed.</p></section>' +
      '<p class="error" id="s-error" role="alert"></p>' +
      '<footer class="foot"><div class="foot-text">Script <strong id="script-state">not saved</strong></div>' +
      '<div class="actions"><a class="btn" href="voice.html">Back</a>' +
      '<button class="btn btn-primary" id="s-next">Continue to test call</button></div></footer>'
    );

    var fields = ['guest_name', 'host_name', 'event_name', 'event_date', 'event_time', 'venue'];
    $('#chips').innerHTML = fields.map(function (f) {
      return '<button class="chip" type="button" data-token="{' + f + '}">{' + f + '}</button>';
    }).join('');

    $('#script').value = s.script || DEFAULT_SCRIPTS[s.language] || DEFAULT_SCRIPT;
    $('#when').value = sched.when || $('#when').options[0].value;
    $('#retry').value = sched.retry || $('#retry').options[0].value;
    setText('#preview-voice', cap(s.voice || 'shubh'));
    renderPreview($('#script').value);

    $('#script').addEventListener('input', function (e) { renderPreview(e.target.value); setText('#script-state', 'not saved'); });
    $('#chips').addEventListener('click', function (e) {
      var t = e.target.getAttribute('data-token');
      if (!t) return;
      var box = $('#script');
      var start = box.selectionStart || box.value.length;
      box.value = box.value.slice(0, start) + t + box.value.slice(start);
      box.focus();
      renderPreview(box.value);
      setText('#script-state', 'not saved');
    });
    $('#s-next').addEventListener('click', function () {
      var text = $('#script').value.trim();
      if (!text) { setError('#s-error', 'Write the greeting before you continue.'); return; }
      var btn = $('#s-next');
      setError('#s-error', '');
      btn.disabled = true;
      btn.textContent = 'Saving…';

      ensureActiveEvent().then(function (ev) {
        return apiRequest('/events/' + encodeURIComponent(ev.id), {
          method: 'PATCH',
          body: JSON.stringify({
            scriptTemplate: text,
            languageCode: LANG_TO_CODE[s.language] || 'hi-IN'
          })
        });
      }).then(function () {
        write({ script: text, scriptSaved: true, schedule: { when: $('#when').value, retry: $('#retry').value } });
        setText('#script-state', 'saved');
        location.href = 'test-call.html';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Continue to test call';
        setError('#s-error', err.message);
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
      '<p class="error" id="t-error" role="alert"></p><p class="ok" id="t-status" aria-live="polite"></p></section>' +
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
        var voiceProfileId = s.voiceProfileId || ev.voiceProfileId;
        if (!voiceProfileId) throw new Error('Select and save a voice first on the Voice step.');

        return apiRequest('/contacts', {
          method: 'POST',
          body: JSON.stringify({ eventId: ev.id, name: (CURRENT_USER && CURRENT_USER.name) ? CURRENT_USER.name + ' (Test)' : 'Host Test Call', phone: phone })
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
          return apiRequest('/campaigns', {
            method: 'POST',
            body: JSON.stringify({
              eventId: ev.id,
              voiceProfileId: voiceProfileId,
              name: 'Test Call (' + phone + ')',
              guestIds: [contact.id]
            })
          });
        }).then(function (campRes) {
          return apiRequest('/campaigns/' + encodeURIComponent(campRes.data.id) + '/start', { method: 'POST' });
        });
      }).then(function (startRes) {
        btn.disabled = false;
        setText('#t-status', 'Test call started (' + (startRes.data.mode || 'DEMO_SIMULATION') + ', ' + startRes.data.jobsCreated + ' job). Tick all 4 checks to continue.');
      }).catch(function (err) {
        btn.disabled = false;
        setText('#t-status', '');
        setError('#t-error', err.message);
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
      var maxRetries = /No reminders/i.test(retryText) ? 0 : (/3 times/i.test(retryText) ? 3 : 2);

      ensureActiveEvent().then(function (ev) {
        var voiceProfileId = s.voiceProfileId || ev.voiceProfileId;
        if (!voiceProfileId) throw new Error('Voice profile missing. Go back to Voice and save.');
        return apiRequest('/campaigns', {
          method: 'POST',
          body: JSON.stringify({
            eventId: ev.id,
            voiceProfileId: voiceProfileId,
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
        location.href = 'event.html';
      }).catch(function (err) {
        btn.disabled = false;
        btn.textContent = 'Start calling';
        setError('#l-error', err.message);
      });
    });
  }

  /* ---------- event overview ---------- */
  function initEvent() {
    var s = shell(0);
    var d = doneMap(s);
    var next = STEPS.filter(function (st) { return !d[st.key]; })[0];
    var nextHtml = next
      ? '<section class="card"><div class="crumb">Next step</div><h2 class="sub" style="margin-top:8px">' + esc(next.name) + '</h2>' +
      '<p class="hint">Finish this step to unlock the rest.</p><div style="margin-top:16px"><a class="btn btn-primary" href="' + next.href + '">Open ' + esc(next.name) + '</a></div></section>'
      : '<section class="card"><h2 class="sub">Ready</h2><p class="hint">All steps are complete.</p></section>';

    mountPage(
      '<section class="card"><h2 class="sub">Event details</h2>' +
      '<div class="row-end" style="margin-top:12px">' +
      '<div class="field"><label class="label" for="ev-title">Event name</label>' +
      '<input id="ev-title" class="input" type="text" placeholder="Loading event…"></div>' +
      '<button class="btn" id="ev-save" type="button">Save name</button></div>' +
      '<p class="error" id="ev-error" role="alert"></p><p class="ok" id="ev-ok" aria-live="polite"></p></section>' +
      '<ul class="stats">' +
      '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v" id="st-guests">…</span></li>' +
      '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + (d.voice ? esc(cap(s.voice)) : 'Not chosen') + '</span></li>' +
      '<li class="stat"><span class="stat-k">Campaigns</span><span class="stat-v" id="st-campaigns">…</span></li>' +
      '</ul>' + nextHtml +
      '<section class="card" style="margin-top:16px"><h2 class="sub">Calls &amp; RSVPs</h2>' +
      '<ul class="stats" style="margin-top:12px">' +
      '<li class="stat"><span class="stat-k">Completed calls</span><span class="stat-v" id="st-completed-calls">…</span></li>' +
      '<li class="stat"><span class="stat-k">Confirmed RSVPs</span><span class="stat-v" id="st-confirmed-rsvps">…</span></li>' +
      '<li class="stat"><span class="stat-k">Pending RSVPs</span><span class="stat-v" id="st-pending-rsvps">…</span></li></ul>' +
      '<div id="rsvp-list" style="margin-top:16px"></div>' +
      '<p class="error" id="rsvp-error" role="alert"></p></section>' +
      '<p class="note">Nothing is called until you run a test call and press Start calling.</p>'
    );

    ensureActiveEvent().then(function (ev) {
      $('#ev-title').value = ev.title || '';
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
          setText('#ev-ok', 'Saved to database.');
        }).catch(function (err) {
          setText('#ev-ok', '');
          setError('#ev-error', err.message);
        });
      });
      var RSVP_OPTIONS = ['CONFIRMED', 'DECLINED', 'MAYBE', 'CALLBACK_REQUESTED', 'UNCLEAR', 'PENDING'];
      function loadRsvps() {
        apiRequest('/rsvps?eventId=' + encodeURIComponent(ev.id) + '&page=1&limit=20', { method: 'GET' }).then(function (res) {
          var items = res.data || [];
          var box = $('#rsvp-list');
          if (!box) return;
          if (items.length === 0) {
            box.innerHTML = '<p class="hint">No RSVPs yet. Launch a campaign to generate call &amp; RSVP records.</p>';
            return;
          }
          box.innerHTML = items.map(function (r) {
            var guestLabel = (r.guest && r.guest.name ? r.guest.name : 'Guest') + (r.guest && r.guest.phoneE164 ? ' · ' + r.guest.phoneE164 : '');
            var opts = RSVP_OPTIONS.map(function (st) {
              return '<option value="' + st + '"' + (r.status === st ? ' selected' : '') + '>' + st + '</option>';
            }).join('');
            return '<div style="display:flex;gap:12px;align-items:center;justify-content:space-between;padding:10px 0;border-top:1px solid #e5e5e5">' +
              '<div><strong>' + esc(guestLabel) + '</strong><div class="hint" style="margin:0">' + esc(r.status) + '</div></div>' +
              '<div style="display:flex;gap:8px;align-items:center">' +
              '<select class="select" data-rsvp-select="' + esc(r.id) + '" style="width:auto">' + opts + '</select>' +
              '<button class="btn" type="button" data-rsvp-save="' + esc(r.id) + '">Update</button></div></div>';
          }).join('');

          box.querySelectorAll('[data-rsvp-save]').forEach(function (btn) {
            btn.addEventListener('click', function () {
              var id = btn.getAttribute('data-rsvp-save');
              var sel = box.querySelector('[data-rsvp-select="' + id + '"]');
              setError('#rsvp-error', '');
              btn.disabled = true;
              apiRequest('/rsvps/' + encodeURIComponent(id), {
                method: 'PATCH',
                body: JSON.stringify({ status: sel.value })
              }).then(function () {
                return apiRequest('/dashboard/summary', { method: 'GET' });
              }).then(function (sum) {
                setText('#st-completed-calls', String(sum.data.completedCalls || 0));
                setText('#st-confirmed-rsvps', String(sum.data.confirmedRsvps || 0));
                setText('#st-pending-rsvps', String(sum.data.pendingRsvps || 0));
                loadRsvps();
              }).catch(function (err) {
                btn.disabled = false;
                setError('#rsvp-error', err.message);
              });
            });
          });
        }).catch(function (err) { setError('#rsvp-error', err.message); });
      }
      loadRsvps();
    }).catch(function (err) {
      setError('#ev-error', err.message);
    });

    apiRequest('/dashboard/summary', { method: 'GET' }).then(function (res) {
      setText('#st-guests', res.data.totalGuests + ' added');
      setText('#st-campaigns', res.data.totalCampaigns > 0 ? res.data.totalCampaigns + ' created' : 'Not started');
      setText('#st-completed-calls', String(res.data.completedCalls || 0));
      setText('#st-confirmed-rsvps', String(res.data.confirmedRsvps || 0));
      setText('#st-pending-rsvps', String(res.data.pendingRsvps || 0));
    })
    .catch(function () {
      setText('#st-guests', (s.guests ? s.guests.valid : 0) + ' added');
      setText('#st-campaigns', d.launch ? 'Running' : 'Not started');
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
    apiRequest('/auth/me', { method: 'GET' })
      .then(function (res) {
        CURRENT_USER = res.data;
        var currentId = (CURRENT_USER && (CURRENT_USER.userId || CURRENT_USER.id)) || null;
        var prevState = read();
        if (currentId && prevState.userId !== currentId) {
          localStorage.removeItem(KEY);
          write({ userId: currentId });
        }
        pages[page]();
      })
      .catch(function (err) {
        if (err && err.status === 401) {
          location.href = '/login.html';
        } else {
          pages[page]();
        }
      });
  });
})();
