/**
 * BakBak.ai frontend.
 *
 * Plain ES2017 classes, no framework and no build step.
 * Talks to the backend in /api/v1 (see frontend/README.md).
 *
 * Structure:
 *   EventStateStore     saved progress in localStorage
 *   WorkflowProgress    which of the five steps are done
 *   PageShell           sidebar and five-step bar
 *   ApiError            an error envelope or HTTP failure from the backend
 *   BakbakApiClient     calls /api/v1 and unwraps the { ok, data, meta } envelope
 *   WorkflowPage        base class: sign-in check, loading, rendering, messages
 *   EventOverviewPage   event.html: create an event, then show its summary
 *   GuestImportPage     guests.html: CSV import into the event
 *   VoicePickerPage     voice.html: language and Sarvam voice profiles
 *   InvitationPage      invitation.html: script template and schedule
 *   TestCallPage        test-call.html: listening checks
 *   LaunchPage          launch.html: create a campaign and start it
 *   BakbakFrontendApp   maps each page to its class and starts it
 */
(function () {
  'use strict';

  const STORAGE_KEY = 'bakbak.state.v1';
  const DEFAULT_API_BASE_URL = '/api/v1';
  const DEFAULT_TIMEZONE = 'Asia/Kolkata';
  const DEFAULT_LANGUAGE_CODE = 'hi-IN';
  const VOICE_SAMPLE_FOLDER = 'assets/voices/';
  const VOICE_PROFILE_PROVIDER = 'sarvam';
  const VOICE_LIST_LIMIT = 100;

  const SARVAM_SPEAKER_NAMES = [
    'shubh', 'aditya', 'ritu', 'priya', 'neha', 'rahul', 'pooja', 'rohan', 'simran', 'kavya',
    'amit', 'dev', 'ishita', 'shreya', 'ratan', 'varun', 'manan', 'sumit', 'roopa', 'kabir',
    'aayan', 'ashutosh', 'advait', 'anand', 'tanya', 'tarun', 'sunny', 'mani', 'gokul', 'vijay',
    'shruti', 'suhani', 'mohit', 'kavitha', 'rehan', 'soham', 'rupali'
  ];

  const LANGUAGE_OPTIONS = [
    { code: 'hi-IN', label: 'Hindi' },
    { code: 'en-IN', label: 'English' },
    { code: 'mr-IN', label: 'Marathi' }
  ];

  const RETRY_OPTIONS = [1, 2, 3];

  const WORKFLOW_STEPS = [
    { key: 'guests', label: 'Guests', href: 'guests.html' },
    { key: 'voice', label: 'Voice', href: 'voice.html' },
    { key: 'invitation', label: 'Invitation', href: 'invitation.html' },
    { key: 'test', label: 'Test call', href: 'test-call.html' },
    { key: 'launch', label: 'Launch', href: 'launch.html' }
  ];

  /* Placeholders the script can use. The backend fills them in before a call. */
  const SCRIPT_TOKEN_NAMES = ['name', 'host', 'event', 'date', 'time', 'venue'];

  const DEFAULT_INVITATION_SCRIPT =
    'नमस्ते {{name}} जी! मैं {{host}} की ओर से बोल रहा हूँ। ' +
    'हम {{event}} में आपको आमंत्रित करना चाहते हैं। ' +
    'यह {{date}} को {{time}} बजे होगा। क्या आप आ पाएँगे?';

  const PREVIEW_SAMPLE_VALUES = {
    name: 'Sunita',
    host: 'Aditya',
    event: 'Family dinner',
    date: '28 दिसंबर',
    time: '7:30 PM',
    venue: 'the house'
  };

  const TEST_CHECK_ITEMS = [
    { title: 'Greeting and voice', description: 'The sample opens in the chosen language and voice.' },
    { title: 'Names and details', description: 'The guest name, event, date and time are read correctly.' },
    { title: 'AI disclosure', description: 'The call says it is made by an AI assistant before anything else.' },
    { title: 'Script wording', description: 'The wording matches the script you wrote.' }
  ];

  const PLAY_ICON_MARKUP =
    '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' +
    '<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/></svg>';

  const SIDEBAR_LOGO_MARKUP =
    '<svg class="logo" viewBox="0 0 340 64" role="img" aria-label="BakBak.ai">' +
    '<g transform="scale(1.3333)"><path d="M12 38C12 38 14 14 24 10C31 7 35 13 31 19C27 25 18 24 18 24C18 24 30 23 34 30C38 37 30 42 22 39" stroke="#111113" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" fill="none"/><circle cx="12" cy="38" r="3" fill="#721C2A"/></g>' +
    '<text x="76" y="46" font-family="Crimson Pro, Georgia, serif" font-size="42" font-weight="600" letter-spacing="-0.8" fill="#111113">BakBak' +
    '<tspan font-family="Instrument Sans, Arial, sans-serif" font-size="23" font-weight="500" fill="#721C2A" dx="2">.ai</tspan></text></svg>';

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                       */
  /* ------------------------------------------------------------------ */

  function escapeHtml(rawText) {
    return String(rawText).replace(/[&<>"']/g, function (character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  }

  function capitalize(text) {
    if (!text) {
      return '';
    }
    return text.charAt(0).toUpperCase() + text.slice(1);
  }

  function formatDateTime(isoText) {
    if (!isoText) {
      return 'Date not set';
    }
    return new Date(isoText).toLocaleString('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: DEFAULT_TIMEZONE
    });
  }

  function languageLabel(languageCode) {
    const option = LANGUAGE_OPTIONS.find((item) => item.code === languageCode);
    return option ? option.label : languageCode;
  }

  /** Sample clips are named after the Sarvam speaker, for example assets/voices/shubh.mp4. */
  function sampleFileName(voice) {
    return String(voice.providerVoiceId || voice.name).toLowerCase();
  }

  function withCsvHeaderRow(csvText) {
    const firstLine = csvText.split(/\r?\n/)[0].toLowerCase();
    const hasHeaderRow = firstLine.includes('name') && firstLine.includes('phone');
    return hasHeaderRow ? csvText : 'name,phone\n' + csvText;
  }

  /* ------------------------------------------------------------------ */
  /* State                                                               */
  /* ------------------------------------------------------------------ */

  class EventStateStore {
    constructor(storage, storageKey) {
      this.storage = storage;
      this.storageKey = storageKey;
    }

    read() {
      try {
        return JSON.parse(this.storage.getItem(this.storageKey)) || {};
      } catch (error) {
        return {};
      }
    }

    clear() {
      this.storage.removeItem(this.storageKey);
    }

    update(changes) {
      const mergedState = Object.assign(this.read(), changes);
      this.storage.setItem(this.storageKey, JSON.stringify(mergedState));
      return mergedState;
    }
  }

  class WorkflowProgress {
    constructor(state) {
      this.state = state;
    }

    isStepDone(stepKey) {
      switch (stepKey) {
        case 'guests':
          return Number(this.state.guestCount) > 0;
        case 'voice':
          return Boolean(this.state.voiceConfirmed && this.state.voiceProfileId);
        case 'invitation':
          return Boolean(this.state.scriptSaved);
        case 'test':
          return Boolean(this.state.testPassed);
        case 'launch':
          return Boolean(this.state.launched);
        default:
          return false;
      }
    }

    get completedStepCount() {
      return WORKFLOW_STEPS.filter((step) => this.isStepDone(step.key)).length;
    }

    get nextIncompleteStep() {
      return WORKFLOW_STEPS.find((step) => !this.isStepDone(step.key)) || null;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Shell: sidebar and step bar                                         */
  /* ------------------------------------------------------------------ */

  class PageShell {
    constructor(progress, currentStepIndex) {
      this.progress = progress;
      this.currentStepIndex = currentStepIndex;
    }

    /** Draws the shell into #shell and returns the element that holds page content. */
    render() {
      const shellElement = document.getElementById('shell');
      if (!shellElement) {
        return null;
      }
      shellElement.classList.add('shell');
      shellElement.innerHTML =
        this.sidebarMarkup() +
        '<main class="main"><div class="content">' +
        this.stepBarMarkup() +
        '<p class="error" id="page-error" role="alert"></p>' +
        '<p class="ok" id="page-status" aria-live="polite"></p>' +
        '<div id="page-body"></div></div></main>';
      return document.getElementById('page-body');
    }

    sidebarMarkup() {
      return '<aside class="side">' +
        '<a href="index.html" aria-label="BakBak.ai home">' + SIDEBAR_LOGO_MARKUP + '</a>' +
        '<nav class="nav" aria-label="Main">' +
        '<a href="index.html">Home</a>' +
        '<a href="event.html" aria-current="page">Events</a>' +
        '</nav>' +
        '<button class="btn btn-small sign-out" id="sign-out" type="button" hidden>Sign out</button>' +
        '</aside>';
    }

    stepBarMarkup() {
      const stepItems = WORKFLOW_STEPS
        .map((step, index) => this.stepItemMarkup(step, index))
        .join('');

      return '<section class="card steps-card" aria-label="Setup progress">' +
        '<div class="progress-top">' +
        '<div class="progress-label">Set up your invitation</div>' +
        '<div class="progress-count">Step ' + (this.currentStepIndex + 1) + ' of 5 · ' +
        this.progress.completedStepCount + ' done</div></div>' +
        '<ol class="steps">' + stepItems + '</ol></section>';
    }

    stepItemMarkup(step, index) {
      const isDone = this.progress.isStepDone(step.key);
      const isCurrent = index === this.currentStepIndex && !isDone;
      const isLast = index === WORKFLOW_STEPS.length - 1;

      let dotClass = 'dot-todo';
      let dotMark = String(index + 1);
      let stateText = 'Not started';
      let stateClass = 'step-state';
      let nameClass = 'step-name step-name-todo';

      if (isDone) {
        dotClass = 'dot-done';
        dotMark = '✓';
        stateText = 'Done';
        nameClass = 'step-name';
      } else if (isCurrent) {
        dotClass = 'dot-current';
        stateText = 'Current step';
        stateClass = 'step-state step-state-current';
        nameClass = 'step-name';
      }

      const ruleMarkup = isLast ? '' : '<span class="rule"></span>';

      return '<li class="step">' +
        '<div class="step-track"><span class="dot ' + dotClass + '">' + dotMark + '</span>' + ruleMarkup + '</div>' +
        '<div class="' + nameClass + '">' + escapeHtml(step.label) + '</div>' +
        '<div class="' + stateClass + '">' + stateText + '</div></li>';
    }
  }

  /* ------------------------------------------------------------------ */
  /* API                                                                 */
  /* ------------------------------------------------------------------ */

  class ApiError extends Error {
    constructor(status, code, message) {
      super(message);
      this.name = 'ApiError';
      this.status = status;
      this.code = code;
    }
  }

  class BakbakApiClient {
    constructor(baseUrl) {
      this.baseUrl = baseUrl;
    }

    /** Sends one request and returns the { ok, data, meta } envelope, or throws ApiError. */
    async request(method, path, body) {
      const requestOptions = { method: method, credentials: 'same-origin', headers: {} };
      if (body !== undefined) {
        requestOptions.headers['Content-Type'] = 'application/json';
        requestOptions.body = JSON.stringify(body);
      }

      let response;
      try {
        response = await fetch(this.baseUrl + path, requestOptions);
      } catch (networkError) {
        throw new ApiError(0, 'NETWORK_ERROR', 'Could not reach the BakBak backend. Check that it is running.');
      }

      const envelope = await response.json().catch(() => null);
      if (!response.ok || !envelope || envelope.ok !== true) {
        const errorInfo = (envelope && envelope.error) || {};
        throw new ApiError(
          response.status,
          errorInfo.code || 'REQUEST_FAILED',
          errorInfo.message || 'Request failed with status ' + response.status
        );
      }
      return envelope;
    }

    get(path) {
      return this.request('GET', path);
    }

    post(path, body) {
      return this.request('POST', path, body === undefined ? {} : body);
    }

    patch(path, body) {
      return this.request('PATCH', path, body);
    }

    /** Returns the signed-in user, or null when the session is missing or expired. */
    async getCurrentUser() {
      try {
        const envelope = await this.get('/auth/me');
        return envelope.data;
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          return null;
        }
        throw error;
      }
    }

    async fetchGuestTotal(eventId) {
      const envelope = await this.get('/contacts?eventId=' + encodeURIComponent(eventId) + '&limit=1');
      return envelope.meta ? envelope.meta.total : envelope.data.length;
    }

    async listVoices(languageCode) {
      const envelope = await this.get(
        '/voices?languageCode=' + encodeURIComponent(languageCode) + '&limit=' + VOICE_LIST_LIMIT
      );
      return envelope.data;
    }
  }

  /* ------------------------------------------------------------------ */
  /* Pages                                                               */
  /* ------------------------------------------------------------------ */

  class WorkflowPage {
    /**
     * @param {object} context  shared store and api client
     * @param {number} stepIndex  index into WORKFLOW_STEPS for the step bar
     * @param {boolean} requiresEvent  whether the page needs an event created first
     */
    constructor(context, stepIndex, requiresEvent) {
      this.store = context.store;
      this.api = context.api;
      this.stepIndex = stepIndex;
      this.requiresEvent = requiresEvent;
      this.state = this.store.read();
      this.progress = new WorkflowProgress(this.state);
      this.body = null;
    }

    async init() {
      this.body = new PageShell(this.progress, this.stepIndex).render();
      if (!this.body) {
        return;
      }
      try {
        const currentUser = await this.api.getCurrentUser();
        if (!currentUser) {
          this.body.innerHTML = this.signInMarkup();
          return;
        }
        this.enableSignOut();
        if (this.requiresEvent && !this.state.eventId) {
          this.body.innerHTML = this.noEventMarkup();
          return;
        }
        await this.load();
        this.render();
      } catch (error) {
        this.showError(error.message);
      }
    }

    /** Shows the sidebar sign-out button. Signing out also clears this browser's saved progress. */
    enableSignOut() {
      const signOutButton = document.getElementById('sign-out');
      signOutButton.hidden = false;
      signOutButton.addEventListener('click', () => {
        this.runBusy(signOutButton, async () => {
          await this.api.post('/auth/logout');
          this.store.clear();
          window.location.href = 'signin.html';
        });
      });
    }

    /** Draws the page template and attaches its listeners. */
    render() {
      this.body.innerHTML = this.template();
      this.bindEvents();
    }

    /** Subclasses fetch the data they need here. */
    async load() {}

    /** Subclasses return their markup. */
    template() {
      return '';
    }

    /** Subclasses attach their event listeners here. */
    bindEvents() {}

    signInMarkup() {
      const currentPage = window.location.pathname.split('/').pop();
      return '<section class="card" aria-labelledby="sign-in-title">' +
        '<h2 id="sign-in-title" class="sub">Sign in to continue</h2>' +
        '<p class="hint">BakBak uses your Google account. You will come back to this page afterwards.</p>' +
        '<div style="margin-top:16px"><a class="btn btn-primary" href="signin.html?next=' + encodeURIComponent(currentPage) + '">Sign in</a></div>' +
        '</section>';
    }

    noEventMarkup() {
      return '<section class="card" aria-labelledby="no-event-title">' +
        '<h2 id="no-event-title" class="sub">Create your event first</h2>' +
        '<p class="hint">Guests, voice and invitations all belong to one event.</p>' +
        '<div style="margin-top:16px"><a class="btn btn-primary" href="event.html">Go to event</a></div>' +
        '</section>';
    }

    select(selector) {
      return this.body.querySelector(selector);
    }

    setText(selector, text) {
      const element = this.select(selector);
      if (element) {
        element.textContent = text;
      }
    }

    showError(message) {
      this.setText('#page-status', '');
      this.setText('#page-error', message || '');
    }

    showStatus(message) {
      this.setText('#page-error', '');
      this.setText('#page-status', message || '');
    }

    saveState(changes) {
      this.state = this.store.update(changes);
      this.progress = new WorkflowProgress(this.state);
      return this.state;
    }

    /** Disables the button while the task runs, and shows any error the task throws. */
    async runBusy(button, task) {
      button.disabled = true;
      try {
        await task();
      } catch (error) {
        this.showError(error.message);
      } finally {
        button.disabled = false;
      }
    }
  }

  class EventOverviewPage extends WorkflowPage {
    constructor(context) {
      super(context, 0, false);
      this.event = null;
      this.guestTotal = 0;
    }

    async load() {
      if (!this.state.eventId) {
        return;
      }
      const envelope = await this.api.get('/events/' + encodeURIComponent(this.state.eventId));
      this.event = envelope.data;
      this.guestTotal = await this.api.fetchGuestTotal(this.state.eventId);
      this.saveState({ guestCount: this.guestTotal });
    }

    template() {
      if (!this.state.eventId || !this.event) {
        return this.createEventMarkup();
      }
      return this.eventSummaryMarkup();
    }

    createEventMarkup() {
      const languageOptions = LANGUAGE_OPTIONS
        .map((option) => '<option value="' + option.code + '">' + option.label + '</option>')
        .join('');

      return '<section class="card" aria-labelledby="new-event-title">' +
        '<h2 id="new-event-title" class="sub">Create an event</h2>' +
        '<p class="hint">Name the event and set when it happens. You can change the script later.</p>' +
        '<form id="event-form" style="margin-top:24px">' +
        '<div class="field"><label class="label" for="event-title">Event name</label>' +
        '<input id="event-title" class="input" required maxlength="200" placeholder="Family dinner"></div>' +
        '<div class="row2" style="margin-top:16px">' +
        '<div class="field"><label class="label" for="event-starts">Date and time</label>' +
        '<input id="event-starts" class="input" type="datetime-local" required></div>' +
        '<div class="field"><label class="label" for="event-venue">Venue</label>' +
        '<input id="event-venue" class="input" maxlength="200" placeholder="The house"></div></div>' +
        '<div class="field" style="margin-top:16px; max-width:320px">' +
        '<label class="label" for="event-language">Call language</label>' +
        '<select id="event-language" class="select">' + languageOptions + '</select></div>' +
        '<div class="actions" style="margin-top:24px"><button class="btn btn-primary" type="submit">Create event</button></div>' +
        '</form></section>';
    }

    eventSummaryMarkup() {
      const voiceLabel = this.state.voiceName ? capitalize(this.state.voiceName) : 'Not chosen';
      const campaignLabel = this.state.launched ? 'Demo run started' : 'Not started';
      const nextStep = this.progress.nextIncompleteStep;

      const nextStepMarkup = nextStep
        ? '<section class="card"><div class="crumb">Next step</div>' +
          '<h2 class="sub" style="margin-top:8px">' + escapeHtml(nextStep.label) + '</h2>' +
          '<p class="hint">Finish this step to unlock the rest.</p>' +
          '<div style="margin-top:16px"><a class="btn btn-primary" href="' + nextStep.href + '">Open ' +
          escapeHtml(nextStep.label) + '</a></div></section>'
        : '<section class="card"><h2 class="sub">Ready</h2><p class="hint">All steps are complete.</p></section>';

      return '<section class="card"><div class="crumb">Event</div>' +
        '<h2 class="sub" style="margin-top:8px">' + escapeHtml(this.event.title) + '</h2>' +
        '<p class="hint">' + escapeHtml(formatDateTime(this.event.startsAt)) + '</p>' +
        '<div style="margin-top:16px"><button class="btn" id="new-event" type="button">Create another event</button></div>' +
        '</section>' +
        '<ul class="stats">' +
        '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + this.guestTotal + ' on this event</span></li>' +
        '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + escapeHtml(voiceLabel) + '</span></li>' +
        '<li class="stat"><span class="stat-k">Campaign</span><span class="stat-v">' + campaignLabel + '</span></li>' +
        '</ul>' + nextStepMarkup +
        '<p class="note">Nothing is called until you start a campaign on the launch step.</p>';
    }

    bindEvents() {
      const eventForm = this.select('#event-form');
      if (eventForm) {
        eventForm.addEventListener('submit', (domEvent) => {
          domEvent.preventDefault();
          this.runBusy(eventForm.querySelector('button'), () => this.createEvent());
        });
      }

      const newEventButton = this.select('#new-event');
      if (newEventButton) {
        newEventButton.addEventListener('click', () => {
          this.saveState({ eventId: null, eventTitle: null, eventStartsAt: null });
          this.resetWorkflowProgress();
          window.location.reload();
        });
      }
    }

    async createEvent() {
      const startsLocal = this.select('#event-starts').value;
      const languageCode = this.select('#event-language').value;
      const envelope = await this.api.post('/events', {
        title: this.select('#event-title').value.trim(),
        startsAt: new Date(startsLocal).toISOString(),
        venue: this.select('#event-venue').value.trim() || undefined,
        timezone: DEFAULT_TIMEZONE,
        languageCode: languageCode,
        scriptTemplate: DEFAULT_INVITATION_SCRIPT
      });

      this.resetWorkflowProgress();
      this.saveState({
        eventId: envelope.data.id,
        eventTitle: envelope.data.title,
        eventStartsAt: envelope.data.startsAt,
        languageCode: languageCode
      });
      window.location.href = 'guests.html';
    }

    /** Clears per-event progress so a new event starts from step one. */
    resetWorkflowProgress() {
      this.saveState({
        guestCount: 0,
        voiceProfileId: null,
        voiceName: null,
        voiceConfirmed: false,
        script: null,
        scriptSaved: false,
        schedule: null,
        testChecks: null,
        testPassed: false,
        campaignId: null,
        launched: false,
        lastRunMode: null,
        lastRunJobs: 0
      });
    }
  }

  class GuestImportPage extends WorkflowPage {
    constructor(context) {
      super(context, 0, true);
      this.guestTotal = 0;
    }

    async load() {
      this.guestTotal = await this.api.fetchGuestTotal(this.state.eventId);
      this.saveState({ guestCount: this.guestTotal });
    }

    template() {
      return '<section class="card" aria-labelledby="guest-list-title">' +
        '<h2 id="guest-list-title" class="sub">Guest list</h2>' +
        '<p class="hint">Upload a CSV with two columns, name and phone. Use the country code, or a 10-digit Indian number.</p>' +
        '<div class="field" style="margin-top:24px"><label class="label" for="guest-file">CSV file</label>' +
        '<input id="guest-file" class="input" type="file" accept=".csv,text/csv"></div>' +
        '<div class="field" style="margin-top:16px"><label class="label" for="guest-paste">Or paste rows</label>' +
        '<textarea id="guest-paste" class="textarea" placeholder="Name,Phone&#10;Asha,9876543210"></textarea></div>' +
        '<div class="actions" style="margin-top:16px"><button class="btn" id="guest-import" type="button">Import guests</button></div>' +
        '<ul class="stats" style="margin-top:16px" aria-live="polite">' +
        '<li class="stat"><span class="stat-k">On this event</span><span class="stat-v" id="guest-total">' + this.guestTotal + '</span></li>' +
        '<li class="stat"><span class="stat-k">Imported now</span><span class="stat-v" id="guest-imported">0</span></li>' +
        '<li class="stat"><span class="stat-k">Duplicates</span><span class="stat-v" id="guest-duplicates">0</span></li>' +
        '<li class="stat"><span class="stat-k">Rows with errors</span><span class="stat-v" id="guest-errors">0</span></li>' +
        '</ul>' +
        '<div class="note" id="guest-error-list" style="margin-top:16px"></div>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Guests <strong id="guest-ready-label">' + this.guestTotal + ' on this event</strong></div>' +
        '<div class="actions"><a class="btn" href="event.html">Back</a>' +
        '<button class="btn btn-primary" id="guest-next" type="button"' + (this.guestTotal === 0 ? ' disabled' : '') + '>Continue to voice</button></div></footer>';
    }

    bindEvents() {
      this.select('#guest-file').addEventListener('change', (domEvent) => {
        this.readSelectedFile(domEvent.target.files[0]);
      });
      this.select('#guest-import').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.importGuests());
      });
      this.select('#guest-next').addEventListener('click', () => {
        window.location.href = 'voice.html';
      });
    }

    readSelectedFile(file) {
      if (!file) {
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        this.select('#guest-paste').value = String(reader.result);
      };
      reader.readAsText(file);
    }

    async importGuests() {
      const pastedText = this.select('#guest-paste').value.trim();
      if (!pastedText) {
        this.showError('Choose a CSV file or paste rows first.');
        return;
      }

      const envelope = await this.api.post('/contacts/import', {
        eventId: this.state.eventId,
        csvText: withCsvHeaderRow(pastedText)
      });
      const result = envelope.data;

      this.guestTotal = await this.api.fetchGuestTotal(this.state.eventId);
      this.saveState({ guestCount: this.guestTotal });

      this.setText('#guest-total', String(this.guestTotal));
      this.setText('#guest-ready-label', this.guestTotal + ' on this event');
      this.setText('#guest-imported', String(result.importedCount));
      this.setText('#guest-duplicates', String(result.duplicateCount));
      this.setText('#guest-errors', String(result.errorCount));
      this.select('#guest-next').disabled = this.guestTotal === 0;
      this.renderImportErrors(result.errors || []);
      this.showStatus('Imported ' + result.importedCount + ' guests.');
    }

    renderImportErrors(errors) {
      const errorList = this.select('#guest-error-list');
      const visibleErrors = errors.slice(0, 10).map((error) =>
        'Row ' + escapeHtml(error.row) + ': ' + escapeHtml(error.reason)
      );
      if (errors.length > visibleErrors.length) {
        visibleErrors.push('…and ' + (errors.length - visibleErrors.length) + ' more');
      }
      errorList.innerHTML = visibleErrors.join('<br>');
    }
  }

  class VoicePickerPage extends WorkflowPage {
    constructor(context) {
      super(context, 1, true);
      this.audioPlayer = new Audio();
      this.voices = [];
    }

    languageCode() {
      return this.state.languageCode || DEFAULT_LANGUAGE_CODE;
    }

    async load() {
      this.voices = await this.api.listVoices(this.languageCode());
    }

    async reloadVoices() {
      await this.load();
      this.render();
    }

    template() {
      const hasVoices = this.voices.length > 0;
      const languageOptions = LANGUAGE_OPTIONS
        .map((option) => '<option value="' + option.code + '"' + (option.code === this.languageCode() ? ' selected' : '') + '>' + option.label + '</option>')
        .join('');
      const voiceOptions = this.voices
        .map((voice) => '<option value="' + escapeHtml(voice.id) + '">' + escapeHtml(capitalize(voice.name)) + '</option>')
        .join('');
      const emptyMarkup = hasVoices
        ? ''
        : '<p class="hint" style="margin-top:16px">No voices for this language yet.</p>' +
          '<div style="margin-top:16px"><button class="btn" id="add-voices" type="button">Add the 37 Sarvam voices</button></div>';

      return '<section class="card" aria-labelledby="language-title">' +
        '<h2 id="language-title" class="sub">Language</h2>' +
        '<p class="hint">Sample clips are in Hindi only. English and Marathi need their own samples before they can be previewed.</p>' +
        '<div class="field" style="margin-top:16px; max-width:320px">' +
        '<label class="label" for="language-select">Call language</label>' +
        '<select id="language-select" class="select">' + languageOptions + '</select></div></section>' +
        '<section class="card" aria-labelledby="voice-title">' +
        '<h2 id="voice-title" class="sub">Voice</h2>' +
        '<p class="hint">Choose one voice for every call in this event. Press play to hear a sample.</p>' +
        emptyMarkup +
        '<div class="field" style="margin-top:16px; max-width:320px">' +
        '<label class="label" for="voice-select">Sarvam voice</label>' +
        '<select id="voice-select" class="select"' + (hasVoices ? '' : ' disabled') + '>' + voiceOptions + '</select></div>' +
        '<div class="voice-row"><div>' +
        '<div class="voice-name" id="voice-name"></div>' +
        '<div class="voice-tag">Sarvam Bulbul v3</div></div>' +
        '<div class="play-wrap"><span class="voice-tag">Play sample</span>' +
        '<button class="play" id="play-sample" type="button" aria-label="Play sample voice"' + (hasVoices ? '' : ' disabled') + '>' +
        PLAY_ICON_MARKUP + '</button></div></div></section>' +
        '<footer class="foot"><div class="foot-text">Selected: <strong id="voice-summary"></strong></div>' +
        '<div class="actions"><a class="btn" href="guests.html">Back</a>' +
        '<button class="btn btn-primary" id="voice-next" type="button"' + (hasVoices ? '' : ' disabled') + '>Continue to invitation</button></div></footer>';
    }

    bindEvents() {
      const voiceSelect = this.select('#voice-select');
      if (this.voices.length > 0) {
        const savedVoice = this.voices.find((voice) => voice.id === this.state.voiceProfileId);
        voiceSelect.value = savedVoice ? savedVoice.id : this.voices[0].id;
      }
      this.refreshSelection();

      this.select('#language-select').addEventListener('change', (domEvent) => {
        this.runBusy(domEvent.target, () => this.changeLanguage(domEvent.target.value));
      });
      voiceSelect.addEventListener('change', () => {
        this.audioPlayer.pause();
        this.refreshSelection();
      });
      this.select('#play-sample').addEventListener('click', () => this.playSample());

      const addVoicesButton = this.select('#add-voices');
      if (addVoicesButton) {
        addVoicesButton.addEventListener('click', (domEvent) => {
          this.runBusy(domEvent.currentTarget, () => this.addSarvamVoices());
        });
      }

      this.select('#voice-next').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.confirmVoice());
      });
    }

    selectedVoice() {
      const selectedId = this.select('#voice-select').value;
      return this.voices.find((voice) => voice.id === selectedId) || null;
    }

    refreshSelection() {
      const voice = this.selectedVoice();
      this.setText('#voice-name', voice ? capitalize(voice.name) : 'No voice yet');
      this.setText(
        '#voice-summary',
        voice ? capitalize(voice.name) + ' · ' + languageLabel(this.languageCode()) : 'None'
      );
    }

    playSample() {
      const voice = this.selectedVoice();
      if (!voice) {
        return;
      }
      this.audioPlayer.pause();
      this.audioPlayer.src = VOICE_SAMPLE_FOLDER + sampleFileName(voice) + '.mp4';
      this.audioPlayer.play().catch(() => {
        this.showError('Could not play the sample for ' + capitalize(voice.name) + '.');
      });
    }

    async changeLanguage(languageCode) {
      this.saveState({ languageCode: languageCode, voiceProfileId: null, voiceName: null, voiceConfirmed: false });
      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), { languageCode: languageCode });
      await this.reloadVoices();
    }

    /** Creates one CUSTOM voice profile per Sarvam speaker that the event does not have yet. */
    async addSarvamVoices() {
      const existingProviderIds = new Set(this.voices.map((voice) => voice.providerVoiceId).filter(Boolean));
      const existingNames = new Set(this.voices.map((voice) => String(voice.name).toLowerCase()));
      const missingSpeakers = SARVAM_SPEAKER_NAMES.filter((speakerName) =>
        !existingProviderIds.has(speakerName) && !existingNames.has(speakerName)
      );

      for (let index = 0; index < missingSpeakers.length; index += 1) {
        const speakerName = missingSpeakers[index];
        this.showStatus('Adding voice ' + (index + 1) + ' of ' + missingSpeakers.length + '…');
        await this.api.post('/voices', {
          name: capitalize(speakerName),
          provider: VOICE_PROFILE_PROVIDER,
          providerVoiceId: speakerName,
          languageCode: this.languageCode()
        });
      }

      await this.reloadVoices();
      this.showStatus('Sarvam voices are ready.');
    }

    async confirmVoice() {
      const voice = this.selectedVoice();
      if (!voice) {
        this.showError('Add the Sarvam voices first, then choose one.');
        return;
      }

      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), {
        defaultVoiceProfileId: voice.id,
        languageCode: this.languageCode()
      });
      this.saveState({
        voiceProfileId: voice.id,
        voiceName: voice.name,
        voiceConfirmed: true
      });
      window.location.href = 'invitation.html';
    }
  }

  class InvitationPage extends WorkflowPage {
    constructor(context) {
      super(context, 2, true);
    }

    template() {
      const savedSchedule = this.state.schedule || {};
      const scriptText = this.state.script || DEFAULT_INVITATION_SCRIPT;
      const chipMarkup = SCRIPT_TOKEN_NAMES
        .map((tokenName) => '<button class="chip" type="button" data-token="{{' + tokenName + '}}">{{' + tokenName + '}}</button>')
        .join('');
      const selectedRetries = savedSchedule.maxRetries || 2;
      const retryOptions = RETRY_OPTIONS
        .map((count) => '<option value="' + count + '"' + (count === selectedRetries ? ' selected' : '') + '>' +
          count + (count === 1 ? ' retry' : ' retries') + '</option>')
        .join('');

      return '<section class="card" aria-labelledby="script-title">' +
        '<h2 id="script-title" class="sub">Invitation script</h2>' +
        '<p class="hint">Write the greeting. Use the buttons to add details that change for each guest.</p>' +
        '<div class="row2" style="margin-top:24px; grid-template-columns:minmax(0,1fr) 320px">' +
        '<div><label class="label" for="script-input">Message</label>' +
        '<textarea id="script-input" class="textarea" style="margin-top:8px">' + escapeHtml(scriptText) + '</textarea>' +
        '<div class="chips" id="field-chips">' + chipMarkup + '</div></div>' +
        '<div class="phone" aria-label="Preview of the call">' +
        '<div class="bubble-tag">Preview · <span id="preview-voice">' + escapeHtml(capitalize(this.state.voiceName || '')) + '</span></div>' +
        '<div class="bubble" id="script-preview"></div>' +
        '<div class="bubble-tag">Sample values. Each guest hears their own name.</div></div></div></section>' +
        '<section class="card" aria-labelledby="schedule-title">' +
        '<h2 id="schedule-title" class="sub">Calling schedule</h2>' +
        '<div class="row2">' +
        '<div class="field"><label class="label" for="schedule-start">Start calling at</label>' +
        '<input id="schedule-start" class="input" type="datetime-local" value="' + escapeHtml(savedSchedule.scheduledStartLocal || '') + '">' +
        '<span class="hint">Leave empty to start as soon as you launch.</span></div>' +
        '<div class="field"><label class="label" for="retry-count">Retries if no answer</label>' +
        '<select id="retry-count" class="select">' + retryOptions + '</select></div></div>' +
        '<p class="note" style="margin-top:24px">Calls start with a line that says the call is made by an AI assistant. This line cannot be removed.</p>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Script <strong id="script-state">' + (this.state.scriptSaved ? 'saved' : 'not saved') + '</strong></div>' +
        '<div class="actions"><a class="btn" href="voice.html">Back</a>' +
        '<button class="btn btn-primary" id="script-next" type="button">Continue to test call</button></div></footer>';
    }

    bindEvents() {
      this.renderPreview(this.select('#script-input').value);

      this.select('#script-input').addEventListener('input', (domEvent) => {
        this.renderPreview(domEvent.target.value);
        this.setText('#script-state', 'not saved');
      });
      this.select('#field-chips').addEventListener('click', (domEvent) => this.insertToken(domEvent));
      this.select('#script-next').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.saveScript());
      });
    }

    insertToken(domEvent) {
      const tokenText = domEvent.target.getAttribute('data-token');
      if (!tokenText) {
        return;
      }
      const scriptInput = this.select('#script-input');
      const caretPosition = scriptInput.selectionStart || scriptInput.value.length;
      scriptInput.value = scriptInput.value.slice(0, caretPosition) + tokenText + scriptInput.value.slice(caretPosition);
      scriptInput.focus();
      this.renderPreview(scriptInput.value);
      this.setText('#script-state', 'not saved');
    }

    previewValues() {
      return Object.assign({}, PREVIEW_SAMPLE_VALUES, {
        event: this.state.eventTitle || PREVIEW_SAMPLE_VALUES.event
      });
    }

    renderPreview(scriptText) {
      const previewElement = this.select('#script-preview');
      if (!previewElement) {
        return;
      }
      const values = this.previewValues();
      previewElement.innerHTML = escapeHtml(scriptText).replace(/\{\{(\w+)\}\}/g, (match, tokenName) => {
        if (values[tokenName] === undefined) {
          return match;
        }
        return '<span style="color:#721C2A;font-weight:600">' + escapeHtml(values[tokenName]) + '</span>';
      });
    }

    async saveScript() {
      const scriptText = this.select('#script-input').value.trim();
      if (!scriptText) {
        this.showError('Write the greeting before you continue.');
        return;
      }

      await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), { scriptTemplate: scriptText });
      this.saveState({
        script: scriptText,
        scriptSaved: true,
        schedule: {
          scheduledStartLocal: this.select('#schedule-start').value,
          maxRetries: Number(this.select('#retry-count').value)
        }
      });
      window.location.href = 'test-call.html';
    }
  }

  class TestCallPage extends WorkflowPage {
    constructor(context) {
      super(context, 3, true);
    }

    template() {
      const checkedStates = this.state.testChecks || TEST_CHECK_ITEMS.map(() => false);
      const checkMarkup = TEST_CHECK_ITEMS
        .map((checkItem, index) => {
          const isChecked = checkedStates[index] ? ' checked' : '';
          return '<li><label class="check-card">' +
            '<input type="checkbox" data-check-index="' + index + '"' + isChecked + '>' +
            '<span><span class="check-title" style="display:block">' + escapeHtml(checkItem.title) + '</span>' +
            '<span class="check-desc" style="display:block">' + escapeHtml(checkItem.description) + '</span></span>' +
            '</label></li>';
        })
        .join('');

      return '<section class="card" aria-labelledby="phone-title">' +
        '<h2 id="phone-title" class="sub">Test call</h2>' +
        '<p class="hint">The backend has no test-call endpoint yet, so this step cannot place a call. Listen to the sample on the voice step, then tick each check below.</p>' +
        '<div class="row-end" style="margin-top:16px"><div class="field">' +
        '<label class="label" for="test-phone">Phone number for the test</label>' +
        '<input id="test-phone" class="input" type="tel" inputmode="tel" placeholder="+91 98xxx xxxxx" autocomplete="tel" disabled>' +
        '</div><button class="btn" id="call-me-now" type="button" disabled>Call me now</button></div>' +
        '<p class="note" style="margin-top:12px">Not connected yet.</p></section>' +
        '<section class="card" aria-labelledby="checks-title">' +
        '<h2 id="checks-title" class="sub">What the test checks</h2>' +
        '<p class="hint">Tick each check you heard in the sample.</p>' +
        '<ul class="checks">' + checkMarkup + '</ul>' +
        '<p class="ok" id="checks-count" aria-live="polite"></p></section>' +
        '<footer class="foot"><div class="foot-text">Voice <strong>' +
        escapeHtml(capitalize(this.state.voiceName || 'not chosen')) + '</strong> · ' +
        escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</div>' +
        '<div class="actions"><a class="btn" href="invitation.html">Back</a>' +
        '<button class="btn btn-primary" id="continue-to-launch" type="button" disabled>Continue to launch</button></div></footer>';
    }

    bindEvents() {
      this.tallyChecks();
      this.body.querySelectorAll('[data-check-index]').forEach((checkbox) => {
        checkbox.addEventListener('change', () => this.tallyChecks());
      });
      this.select('#continue-to-launch').addEventListener('click', () => {
        window.location.href = 'launch.html';
      });
    }

    tallyChecks() {
      const checkboxes = Array.from(this.body.querySelectorAll('[data-check-index]'));
      const checkStates = checkboxes.map((checkbox) => checkbox.checked);
      const passedCount = checkStates.filter(Boolean).length;
      const allPassed = passedCount === TEST_CHECK_ITEMS.length;

      this.setText('#checks-count', passedCount + ' of ' + TEST_CHECK_ITEMS.length + ' checks ticked');
      this.select('#continue-to-launch').disabled = !allPassed;
      this.saveState({ testChecks: checkStates, testPassed: allPassed });
    }
  }

  class LaunchPage extends WorkflowPage {
    constructor(context) {
      super(context, 4, true);
      this.guestTotal = 0;
    }

    async load() {
      this.guestTotal = await this.api.fetchGuestTotal(this.state.eventId);
      this.saveState({ guestCount: this.guestTotal });
    }

    readinessRows() {
      return [
        {
          isReady: this.guestTotal > 0,
          title: 'Guest list imported',
          description: this.guestTotal + ' guests on this event.',
          href: 'guests.html'
        },
        {
          isReady: this.progress.isStepDone('voice'),
          title: 'Voice chosen',
          description: this.state.voiceName
            ? capitalize(this.state.voiceName) + ' · ' + languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE) + '.'
            : 'No voice chosen yet.',
          href: 'voice.html'
        },
        {
          isReady: this.progress.isStepDone('invitation'),
          title: 'Invitation script saved',
          description: 'The greeting and calling schedule are set.',
          href: 'invitation.html'
        },
        {
          isReady: this.progress.isStepDone('test'),
          title: 'Test checks ticked',
          description: this.progress.isStepDone('test')
            ? 'All four checks are ticked.'
            : 'Tick all four checks on the test call page.',
          href: 'test-call.html'
        }
      ];
    }

    allStepsReady() {
      return this.readinessRows().every((row) => row.isReady);
    }

    template() {
      if (this.state.launched) {
        return this.launchedMarkup();
      }

      const readinessMarkup = this.readinessRows()
        .map((row) => {
          const badgeClass = row.isReady ? 'badge badge-pass' : 'badge';
          const badgeMark = row.isReady ? '✓' : '!';
          const linkText = row.isReady ? 'Edit' : 'Fix';
          return '<li class="ready-item"><span class="' + badgeClass + '">' + badgeMark + '</span>' +
            '<div class="ready-text"><div class="ready-title">' + escapeHtml(row.title) + '</div>' +
            '<div class="ready-desc">' + escapeHtml(row.description) + '</div></div>' +
            '<a class="ready-link" href="' + row.href + '">' + linkText + '</a></li>';
        })
        .join('');

      return '<section class="card" aria-labelledby="summary-title">' +
        '<h2 id="summary-title" class="sub">Summary</h2>' +
        '<ul class="stats" style="margin-top:24px">' +
        '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + this.guestTotal + '</span></li>' +
        '<li class="stat"><span class="stat-k">Language</span><span class="stat-v">' +
        escapeHtml(languageLabel(this.state.languageCode || DEFAULT_LANGUAGE_CODE)) + '</span></li>' +
        '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' +
        escapeHtml(capitalize(this.state.voiceName || 'Not chosen')) + '</span></li></ul></section>' +
        '<section class="card" aria-labelledby="readiness-title">' +
        '<h2 id="readiness-title" class="sub">Ready to launch</h2>' +
        '<p class="hint">All four steps must be complete before you start.</p>' +
        '<ul class="ready">' + readinessMarkup + '</ul>' +
        '<label class="check"><input type="checkbox" id="confirm-launch">' +
        '<span>I checked the voice, the script and the guest list.</span></label>' +
        '<div class="lock">This starts a demo run. The backend simulates up to five guests and places no real calls.</div>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Ready to start · <strong>' + this.guestTotal + ' guests</strong></div>' +
        '<div class="actions"><a class="btn" href="test-call.html">Back</a>' +
        '<button class="btn btn-primary" id="start-calling" type="button" disabled>Start demo run</button></div></footer>';
    }

    launchedMarkup() {
      return '<section class="card" aria-labelledby="launched-title">' +
        '<h2 id="launched-title" class="sub">Demo run started</h2>' +
        '<p class="hint">Campaign ' + escapeHtml(this.state.campaignId || '') + ' ran in ' +
        escapeHtml(this.state.lastRunMode || 'demo') + ' mode and created ' + Number(this.state.lastRunJobs || 0) +
        ' call jobs. No real calls were placed.</p>' +
        '<div style="margin-top:16px"><a class="btn" href="event.html">Back to event</a></div></section>';
    }

    bindEvents() {
      const confirmBox = this.select('#confirm-launch');
      if (!confirmBox) {
        return;
      }
      confirmBox.addEventListener('change', () => this.syncStartButton());
      this.syncStartButton();
      this.select('#start-calling').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.startCampaign());
      });
    }

    syncStartButton() {
      const isConfirmed = this.select('#confirm-launch').checked;
      this.select('#start-calling').disabled = !(this.allStepsReady() && isConfirmed);
    }

    /** Creates the campaign once, then starts it. A retry reuses the campaign it already created. */
    async startCampaign() {
      const schedule = this.state.schedule || {};
      let campaignId = this.state.campaignId;

      if (!campaignId) {
        const campaignPayload = {
          eventId: this.state.eventId,
          voiceProfileId: this.state.voiceProfileId,
          name: (this.state.eventTitle || 'Event') + ' invitations',
          scriptTemplate: this.state.script,
          maxRetries: schedule.maxRetries || 2
        };
        if (schedule.scheduledStartLocal) {
          campaignPayload.scheduledStartAt = new Date(schedule.scheduledStartLocal).toISOString();
        }
        const createdEnvelope = await this.api.post('/campaigns', campaignPayload);
        campaignId = createdEnvelope.data.id;
        this.saveState({ campaignId: campaignId });
      }

      const startedEnvelope = await this.api.post('/campaigns/' + encodeURIComponent(campaignId) + '/start', {});
      this.saveState({
        launched: true,
        lastRunMode: startedEnvelope.data.mode,
        lastRunJobs: startedEnvelope.data.jobsCreated
      });
      this.render();
    }
  }

  /* ------------------------------------------------------------------ */
  /* App                                                                 */
  /* ------------------------------------------------------------------ */

  class BakbakFrontendApp {
    constructor(pageClassesByName) {
      this.pageClassesByName = pageClassesByName;
      this.context = {
        store: new EventStateStore(window.localStorage, STORAGE_KEY),
        api: new BakbakApiClient(window.BAKBAK_API_BASE || DEFAULT_API_BASE_URL)
      };
    }

    start() {
      const pageName = document.body.getAttribute('data-page');
      const PageClass = this.pageClassesByName[pageName];
      if (PageClass) {
        new PageClass(this.context).init();
      }
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    new BakbakFrontendApp({
      event: EventOverviewPage,
      guests: GuestImportPage,
      voice: VoicePickerPage,
      invitation: InvitationPage,
      'test-call': TestCallPage,
      launch: LaunchPage
    }).start();
  });
})();
