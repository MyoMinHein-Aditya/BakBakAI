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
  const RSVP_STATUSES = ['PENDING', 'CONFIRMED', 'DECLINED', 'MAYBE', 'CALLBACK_REQUESTED', 'UNCLEAR'];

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
    'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
    'हम {{event}} में आपको आमंत्रित करना चाहते हैं। ' +
    'यह {{date}} को {{time}} बजे होगा। क्या आप आ पाएँगे?';


  /**
   * Ready-made agents. The host only adds guests, date and time, and venue; the script,
   * language and voice come from here. Scripts use the same placeholders as any other.
   */
  const EVENT_TEMPLATES = [
    {
      id: 'kitty-party',
      title: 'Kitty Party',
      blurb: 'A friendly invite for your kitty group: games, food and good company.',
      voice: 'priya',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} ने आपको अपनी किटी पार्टी में आमंत्रित किया है। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगी। अनेक बातें, खेल और स्वादिष्ट भोजन होगा। ' +
        'क्या आप आ पाएँगी? और कितने लोग आएँगे?'
    },
    {
      id: 'griha-pravesh',
      title: 'Housewarming (Griha Pravesh)',
      blurb: 'Invites family and friends to the puja and meal at your new home.',
      voice: 'amit',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} के नए घर का गृह प्रवेश है, और वे चाहते हैं कि आप परिवार सहित पूजा और भोजन में शामिल हों। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} पर होगा। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'family-get-together',
      title: 'Family Get-together',
      blurb: 'Brings relatives together for a warm family meet-up.',
      voice: 'ritu',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} ने पूरे परिवार का एक पारिवारिक मिलन रखा है, और सब आपसे मिलने के लिए अत्यंत उत्सुक हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप आ पाएँगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'college-reunion',
      title: 'College Reunion',
      blurb: 'Gets old college friends back in one room.',
      voice: 'rahul',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        'महाविद्यालय के पुराने मित्र फिर से मिल रहे हैं, और {{host}} आपको पुनर्मिलन में आमंत्रित कर रहे हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। पुरानी स्मृतियाँ ताज़ा करने का अवसर है। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'school-reunion',
      title: 'School Reunion',
      blurb: 'Calls back childhood classmates for a school-days reunion.',
      voice: 'kavya',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        'विद्यालय के दिनों के सभी मित्र फिर से मिल रहे हैं, और {{host}} आपको पुनर्मिलन समारोह में आमंत्रित कर रहे हैं। ' +
        'यह {{date}} को {{time}} बजे, {{venue}} में होगा। बचपन की स्मृतियाँ बाँटने का सुंदर अवसर है। ' +
        'क्या आप आ पाएँगे? और कितने लोग आएँगे?'
    },
    {
      id: 'wedding',
      title: 'Wedding (विवाह)',
      blurb: 'A respectful invitation to a wedding ceremony.',
      voice: 'shreya',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} के परिवार में शुभ विवाह का आयोजन है, और वे आपको सपरिवार आशीर्वाद देने के लिए सादर आमंत्रित करते हैं। यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार सकेंगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'birthday',
      title: 'Birthday (जन्मदिन)',
      blurb: 'A cheerful invitation to a birthday celebration.',
      voice: 'neha',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} ने जन्मदिन के उत्सव में आपको स्नेहपूर्वक बुलाया है। यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार सकेंगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'katha',
      title: 'Puja or Katha (पूजा)',
      blurb: 'Invites guests to a puja, katha or kirtan with prasad.',
      voice: 'aditya',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} के यहाँ पूजा और कथा का आयोजन है, जिसके बाद प्रसाद की व्यवस्था रहेगी। यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार सकेंगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'retirement',
      title: 'Retirement (सेवानिवृत्ति)',
      blurb: 'A farewell and felicitation gathering.',
      voice: 'anand',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} ने सेवानिवृत्ति सम्मान समारोह में आपकी उपस्थिति का निवेदन किया है। यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार सकेंगे? और आपके साथ कितने लोग आएँगे?'
    },
    {
      id: 'business',
      title: 'Meeting or Opening (बैठक)',
      blurb: 'A formal invitation for a meeting, seminar or opening.',
      voice: 'rahul',
      script:
        'नमस्ते {{name}} जी! मैं {{host}} की ओर से बात करने वाला सहायक हूँ। ' +
        '{{host}} आपको {{event}} में सादर आमंत्रित करते हैं। यह {{date}} को {{time}} बजे, {{venue}} में होगा। ' +
        'क्या आप पधार सकेंगे? और आपके साथ कितने लोग आएँगे?'
    }
  ];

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
    { title: 'Introduction', description: 'The call starts by saying it is an assistant speaking on behalf of the host.' },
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

  /** ISO time to the value a datetime-local input expects, in the browser's time zone. */
  function toLocalInputValue(isoText) {
    const date = new Date(isoText);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }

  function languageLabel(languageCode) {
    const option = LANGUAGE_OPTIONS.find((item) => item.code === languageCode);
    return option ? option.label : languageCode;
  }

  /** Sample clips are named after the Sarvam speaker, for example assets/voices/shubh.mp4. */
  function sampleFileName(voice) {
    return String(voice.speakerId || voice.name).toLowerCase();
  }

  function withCsvHeaderRow(csvText) {
    const firstLine = csvText.split(/\r?\n/)[0].toLowerCase();
    const hasHeaderRow = firstLine.includes('name') && firstLine.includes('phone');
    return hasHeaderRow ? csvText : 'name,phone\n' + csvText;
  }

  /** The backend reports validation problems as { fieldErrors: { field: [message] } }. Shows the first one. */
  function firstFieldMessage(details) {
    const fieldErrors = details && details.fieldErrors;
    if (!fieldErrors || typeof fieldErrors !== 'object') {
      return null;
    }
    const fieldName = Object.keys(fieldErrors).find((key) => Array.isArray(fieldErrors[key]) && fieldErrors[key].length);
    return fieldName ? fieldName + ': ' + fieldErrors[fieldName][0] : null;
  }

  function emptyEventState() {
    return {
      eventId: null,
      eventTitle: null,
      eventStartsAt: null,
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
    };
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

  const VIEW_AS_KEY = 'bakbak.viewAs.v1';

  /** The user a super admin is currently looking at, kept for this browser tab only. */
  function readViewAs() {
    try {
      return JSON.parse(window.sessionStorage.getItem(VIEW_AS_KEY) || 'null');
    } catch (error) {
      return null;
    }
  }

  function writeViewAs(user) {
    if (user) {
      window.sessionStorage.setItem(VIEW_AS_KEY, JSON.stringify(user));
    } else {
      window.sessionStorage.removeItem(VIEW_AS_KEY);
    }
  }

  class PageShell {
    constructor(progress, currentStepIndex, navKey) {
      this.navKey = navKey;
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
        (this.currentStepIndex === null ? '' : this.stepBarMarkup()) +
        '<p class="error" id="page-error" role="alert"></p>' +
        '<p class="ok" id="page-status" aria-live="polite"></p>' +
        '<div id="page-body"></div></div></main>';
      return document.getElementById('page-body');
    }

    sidebarMarkup() {
      return '<aside class="side">' +
        '<a href="dashboard.html" aria-label="BakBak.ai dashboard">' + SIDEBAR_LOGO_MARKUP + '</a>' +
        '<nav class="nav" aria-label="Main">' +
        this.navLinkMarkup('home', 'dashboard.html', 'Home') +
        this.navLinkMarkup('events', 'events.html', 'Events') +
        this.navLinkMarkup('results', 'results.html', 'Results') +
        this.navLinkMarkup('extractions', 'extractions.html', 'Extractions') +
        '</nav>' +
        '<button class="theme-toggle" type="button" data-theme-toggle></button>' +
        '<button class="btn btn-small sign-out" id="sign-out" type="button" hidden>Sign out</button>' +
        '</aside>';
    }

    navLinkMarkup(key, href, label) {
      const current = key === this.navKey ? ' aria-current="page"' : '';
      return '<a href="' + href + '"' + current + '>' + label + '</a>';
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
      const viewAs = readViewAs();
      if (viewAs && !path.startsWith('/admin') && path !== '/auth/me') {
        requestOptions.headers['X-View-As-User'] = viewAs.id;
      }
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
          firstFieldMessage(errorInfo.details) || errorInfo.message || 'Request failed with status ' + response.status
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

    delete(path) {
      return this.request('DELETE', path);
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
     * @param {number} stepIndex  index into WORKFLOW_STEPS, or null for no step bar
     * @param {boolean} requiresEvent  whether the page needs an event created first
     */
    constructor(context, stepIndex, requiresEvent) {
      this.store = context.store;
      this.api = context.api;
      this.stepIndex = stepIndex;
      this.requiresEvent = requiresEvent;
      this.state = this.store.read();
      this.progress = new WorkflowProgress(this.state);
      this.navKey = 'events';
      this.body = null;
    }

    async init() {
      this.body = new PageShell(this.progress, this.stepIndex, this.navKey).render();
      if (!this.body) {
        return;
      }
      try {
        const currentUser = await this.api.getCurrentUser();
        if (!currentUser) {
          this.body.innerHTML = this.signInMarkup();
          return;
        }
        this.currentUser = currentUser;
        if (currentUser.isSuperAdmin && !readViewAs() && this.navKey !== 'admin') {
          window.location.replace('admin.html');
          return;
        }
        this.enableSignOut();
        await this.decorateSidebar(currentUser);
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

    /** Adds the wallet balance, and the Admin link for super admins, to the sidebar. */
    async decorateSidebar(currentUser) {
      const nav = document.querySelector('.side .nav');
      const signOutButton = document.getElementById('sign-out');
      const viewAs = readViewAs();
      if (currentUser.isSuperAdmin && !viewAs) {
        /* A super admin sees only the Admin page until they open a user. */
        if (nav) {
          nav.innerHTML = new PageShell(this.progress, null, this.navKey).navLinkMarkup('admin', 'admin.html', 'Admin');
        }
        return;
      }
      if (currentUser.isSuperAdmin && viewAs) {
        const content = document.querySelector('.main .content');
        if (content) {
          content.insertAdjacentHTML('afterbegin',
            '<section class="card" style="border-color:var(--accent)"><strong>Viewing as ' + escapeHtml(viewAs.name || 'this user') +
            '</strong> <span class="hint">Everything you do here happens in their account.</span> ' +
            '<a class="btn btn-small" id="back-to-admin" href="admin.html" style="margin-left:12px">Back to admin</a></section>');
        }
        if (nav) {
          nav.insertAdjacentHTML('beforeend', new PageShell(this.progress, null, this.navKey).navLinkMarkup('admin', 'admin.html', 'Admin'));
        }
      }
      try {
        const wallet = (await this.api.get('/wallet')).data;
        if (signOutButton) {
          signOutButton.insertAdjacentHTML('beforebegin',
            '<div class="wallet-chip" title="Each call costs ' + formatRupees(wallet.callPricePaise) + ' including GST">' +
            '<span class="hint">Balance</span><strong>' + formatRupees(wallet.balancePaise) + '</strong>' +
            '<span class="hint">' + (wallet.minutesRemaining === null ? '' : wallet.minutesRemaining + ' min of calls left') + '</span></div>');
        }
      } catch (walletError) {
        /* The balance is a convenience; the page still works without it. */
      }
    }

    /** Shows the sidebar sign-out button. Signing out also clears this browser's saved progress. */
    enableSignOut() {
      const signOutButton = document.getElementById('sign-out');
      signOutButton.hidden = false;
      signOutButton.addEventListener('click', () => {
        this.runBusy(signOutButton, async () => {
          await this.api.post('/auth/logout');
          writeViewAs(null);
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
        '<p class="hint">You will come back to this page after signing in.</p>' +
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
      this.showMessage('#page-error', '#page-status', message);
    }

    showStatus(message) {
      this.showMessage('#page-status', '#page-error', message);
    }

    /** The message lines belong to the shell, so they are looked up outside the page body. */
    showMessage(selector, otherSelector, message) {
      const element = document.querySelector(selector);
      if (!element) {
        return;
      }
      document.querySelector(otherSelector).textContent = '';
      element.textContent = message || '';
      if (message) {
        element.scrollIntoView({ block: 'nearest' });
      }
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
      this.agent = null;
      this.chooseCustom = false;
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

    templatePickerMarkup() {
      const cards = EVENT_TEMPLATES.map((item) =>
        '<button class="tpl-card" type="button" data-template="' + item.id + '">' +
        '<strong>' + escapeHtml(item.title) + '</strong><span>' + escapeHtml(item.blurb) + '</span></button>'
      ).join('');
      return '<section class="card" aria-labelledby="new-event-title">' +
        '<h2 id="new-event-title" class="sub">What are you celebrating?</h2>' +
        '<p class="hint">Pick a ready-made agent. It already knows what to say. You only add your guests, the date and time, and the venue.</p>' +
        '<div class="tpl-grid">' + cards +
        '<button class="tpl-card tpl-custom" type="button" data-template="custom"><strong>Something else</strong>' +
        '<span>Write your own invitation for any other event.</span></button></div></section>';
    }

    createEventMarkup() {
      if (!this.agent && !this.chooseCustom) {
        return this.templatePickerMarkup();
      }
      const languageOptions = LANGUAGE_OPTIONS
        .map((option) => '<option value="' + option.code + '">' + option.label + '</option>')
        .join('');
      const isTemplate = Boolean(this.agent);
      const title = isTemplate ? this.agent.title : '';

      return '<section class="card" aria-labelledby="new-event-title">' +
        '<div class="crumb">' + (isTemplate ? 'Ready-made agent' : 'Custom event') + '</div>' +
        '<h2 id="new-event-title" class="sub" style="margin-top:8px">' + (isTemplate ? escapeHtml(title) : 'Create an event') + '</h2>' +
        '<p class="hint">' + (isTemplate
          ? 'The invitation is written for you. Set when and where it happens, then add your guests next.'
          : 'Name the event and set when it happens. You can change the script later.') + '</p>' +
        '<form id="event-form" style="margin-top:24px">' +
        (isTemplate
          ? '<input id="event-title" type="hidden" value="' + escapeHtml(title) + '">'
          : '<div class="field"><label class="label" for="event-title">Event name</label>' +
            '<input id="event-title" class="input" required maxlength="200" placeholder="Family dinner"></div>') +
        '<div class="row2" style="margin-top:16px">' +
        '<div class="field"><label class="label" for="event-starts">Date and time</label>' +
        '<input id="event-starts" class="input" type="datetime-local" required></div>' +
        '<div class="field"><label class="label" for="event-venue">Venue</label>' +
        '<input id="event-venue" class="input" maxlength="200" placeholder="The house"' + (isTemplate ? ' required' : '') + '></div></div>' +
        (isTemplate
          ? '<input id="event-language" type="hidden" value="hi-IN">'
          : '<div class="field" style="margin-top:16px; max-width:320px">' +
            '<label class="label" for="event-language">Call language</label>' +
            '<select id="event-language" class="select">' + languageOptions + '</select></div>') +
        '<div class="actions" style="margin-top:24px"><button class="btn" id="change-type" type="button">Change event type</button>' +
        '<button class="btn btn-primary" type="submit">Create event</button></div>' +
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
        '</section>' + this.editEventMarkup() +
        '<ul class="stats">' +
        '<li class="stat"><span class="stat-k">Guests</span><span class="stat-v">' + this.guestTotal + ' on this event</span></li>' +
        '<li class="stat"><span class="stat-k">Voice</span><span class="stat-v">' + escapeHtml(voiceLabel) + '</span></li>' +
        '<li class="stat"><span class="stat-k">Campaign</span><span class="stat-v">' + campaignLabel + '</span></li>' +
        '</ul>' + nextStepMarkup +
        '<p class="note">Nothing is called until you start a campaign on the launch step.</p>';
    }

    editEventMarkup() {
      return '<section class="card"><h2 class="sub">Event details</h2>' +
        '<form id="event-edit" class="inline-form">' +
        '<input class="input" id="edit-title" aria-label="Event name" required maxlength="200" value="' + escapeHtml(this.event.title) + '">' +
        '<input class="input" id="edit-venue" aria-label="Venue" maxlength="200" placeholder="Venue" value="' + escapeHtml(this.event.venue || '') + '">' +
        '<input class="input" id="edit-starts" aria-label="Date and time" type="datetime-local" required value="' + toLocalInputValue(this.event.startsAt) + '">' +
        '<button class="btn" type="submit">Save changes</button></form></section>';
    }

    async updateEvent() {
      const envelope = await this.api.patch('/events/' + encodeURIComponent(this.state.eventId), {
        title: this.select('#edit-title').value.trim(),
        venue: this.select('#edit-venue').value.trim() || null,
        startsAt: new Date(this.select('#edit-starts').value).toISOString()
      });
      this.event = envelope.data;
      this.saveState({ eventTitle: this.event.title, eventStartsAt: this.event.startsAt });
      this.render();
      this.showStatus('Event saved.');
    }

    bindEvents() {
      this.body.querySelectorAll('[data-template]').forEach((card) => {
        card.addEventListener('click', () => {
          const id = card.getAttribute('data-template');
          this.agent = EVENT_TEMPLATES.find((item) => item.id === id) || null;
          this.chooseCustom = id === 'custom';
          this.render();
        });
      });
      const changeType = this.select('#change-type');
      if (changeType) {
        changeType.addEventListener('click', () => {
          this.agent = null;
          this.chooseCustom = false;
          this.render();
        });
      }

      const editForm = this.select('#event-edit');
      if (editForm) {
        editForm.addEventListener('submit', (domEvent) => {
          domEvent.preventDefault();
          this.runBusy(editForm.querySelector('button'), () => this.updateEvent());
        });
      }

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
        scriptTemplate: this.agent ? this.agent.script : DEFAULT_INVITATION_SCRIPT
      });

      this.resetWorkflowProgress();
      this.saveState({
        eventId: envelope.data.id,
        eventTitle: envelope.data.title,
        eventStartsAt: envelope.data.startsAt,
        languageCode: languageCode
      });
      if (this.agent) {
        this.saveState({ script: this.agent.script, scriptSaved: true });
        await this.assignTemplateVoice(envelope.data.id, languageCode);
      }
      window.location.href = 'guests.html';
    }

    /**
     * Gives a ready-made agent its voice so the host does not have to choose one. If this
     * fails the event still exists and the Voice step simply stays open for a manual pick.
     */
    async assignTemplateVoice(eventId, languageCode) {
      try {
        const wanted = this.agent.voice;
        let voices = await this.api.listVoices(languageCode);
        let voice = voices.find((item) => String(item.name).toLowerCase() === wanted || item.speakerId === wanted);
        if (!voice) {
          voice = (await this.api.post('/voices', {
            name: capitalize(wanted),
            provider: VOICE_PROFILE_PROVIDER,
            providerVoiceId: wanted,
            languageCode: languageCode
          })).data;
        }
        await this.api.patch('/events/' + encodeURIComponent(eventId), { defaultVoiceProfileId: voice.id, languageCode: languageCode });
        this.saveState({ voiceProfileId: voice.id, voiceName: voice.name, voiceConfirmed: true });
      } catch (error) {
        this.saveState({ voiceConfirmed: false });
      }
    }

    /** Clears per-event progress so a new event starts from step one. */
    resetWorkflowProgress() {
      this.saveState(emptyEventState());
    }
  }

  class GuestImportPage extends WorkflowPage {
    constructor(context) {
      super(context, 0, true);
      this.guestTotal = 0;
    }

    async load() {
      const envelope = await this.api.get('/contacts?eventId=' + encodeURIComponent(this.state.eventId) + '&limit=100');
      this.guests = envelope.data;
      this.guestTotal = envelope.meta ? envelope.meta.total : envelope.data.length;
      this.saveState({ guestCount: this.guestTotal });
    }

    guestTableMarkup() {
      const rows = this.guests.map((guest) =>
        '<tr data-guest-id="' + escapeHtml(guest.id) + '">' +
        '<td><input class="input" data-field="name" aria-label="Guest name" value="' + escapeHtml(guest.name || '') + '"></td>' +
        '<td><input class="input" data-field="phone" aria-label="Phone number" value="' + escapeHtml(guest.phoneE164) + '"></td>' +
        '<td><button class="btn btn-small" type="button" data-action="save">Save</button> ' +
        '<button class="btn btn-small" type="button" data-action="remove">Remove</button></td></tr>'
      ).join('');
      const more = this.guestTotal > this.guests.length
        ? '<p class="hint">Showing the first ' + this.guests.length + ' of ' + this.guestTotal + '.</p>'
        : '';
      return '<section class="card" aria-labelledby="guest-table-title">' +
        '<h2 id="guest-table-title" class="sub">Guests on this event</h2>' +
        '<form id="guest-add" class="inline-form"><input class="input" id="add-name" placeholder="Name" aria-label="New guest name">' +
        '<input class="input" id="add-phone" placeholder="Phone" aria-label="New guest phone" required>' +
        '<button class="btn" type="submit">Add guest</button></form>' +
        (rows ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th></th></tr></thead><tbody id="guest-rows">' + rows + '</tbody></table></div>' : '<p class="hint">No guests yet.</p>') +
        more + '</section>';
    }

    async refreshGuests(message) {
      await this.load();
      this.render();
      this.showStatus(message);
    }

    async addGuest() {
      const name = this.select('#add-name').value.trim();
      await this.api.post('/contacts', {
        eventId: this.state.eventId,
        name: name || undefined,
        phone: this.select('#add-phone').value.trim()
      });
      await this.refreshGuests('Guest added.');
    }

    async changeGuest(button) {
      const row = button.closest('tr');
      const path = '/contacts/' + encodeURIComponent(row.getAttribute('data-guest-id'));
      if (button.getAttribute('data-action') === 'save') {
        const name = row.querySelector('[data-field="name"]').value.trim();
        await this.api.patch(path, { name: name || null, phone: row.querySelector('[data-field="phone"]').value.trim() });
        await this.refreshGuests('Guest saved.');
      } else if (window.confirm('Remove this guest from the event?')) {
        await this.api.delete(path);
        await this.refreshGuests('Guest removed.');
      }
    }

    bindGuestTable() {
      this.select('#guest-add').addEventListener('submit', (domEvent) => {
        domEvent.preventDefault();
        this.runBusy(domEvent.target.querySelector('button'), () => this.addGuest());
      });
      const rows = this.select('#guest-rows');
      if (rows) {
        rows.addEventListener('click', (domEvent) => {
          const button = domEvent.target.closest('button');
          if (button) {
            this.runBusy(button, () => this.changeGuest(button));
          }
        });
      }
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
        '</section>' + this.guestTableMarkup() +
        '<footer class="foot"><div class="foot-text">Guests <strong id="guest-ready-label">' + this.guestTotal + ' on this event</strong></div>' +
        '<div class="actions"><a class="btn" href="event.html">Back</a>' +
        '<button class="btn btn-primary" id="guest-next" type="button"' + (this.guestTotal === 0 ? ' disabled' : '') + '>Continue to voice</button></div></footer>';
    }

    bindEvents() {
      this.bindGuestTable();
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

      /* Reloading redraws the page, including the guest table and the totals. */
      await this.load();
      this.render();
      this.setText('#guest-imported', String(result.importedCount));
      this.setText('#guest-duplicates', String(result.duplicateCount));
      this.setText('#guest-errors', String(result.errorCount));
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
      const missingCount = this.missingSpeakers().length;
      const emptyMarkup = missingCount === 0
        ? ''
        : (hasVoices ? '' : '<p class="hint" style="margin-top:16px">No voices for this language yet.</p>') +
          '<div style="margin-top:16px"><button class="btn" id="add-voices" type="button">Add ' + missingCount + ' Sarvam voices</button></div>';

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

    missingSpeakers() {
      const existingIds = new Set(this.voices.map((voice) => voice.speakerId));
      const existingNames = new Set(this.voices.map((voice) => String(voice.name).toLowerCase()));
      return SARVAM_SPEAKER_NAMES.filter((speakerName) =>
        !existingIds.has(speakerName) && !existingNames.has(speakerName)
      );
    }

    /** Creates one CUSTOM voice profile per Sarvam speaker that the event does not have yet. */
    async addSarvamVoices() {
      const missingSpeakers = this.missingSpeakers();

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
        '<div><label class="label" for="script-sample">Start from a sample</label>' +
        '<select id="script-sample" class="select" style="margin:8px 0 16px"><option value="">Choose a sample…</option>' +
        EVENT_TEMPLATES.map((item) => '<option value="' + item.id + '">' + escapeHtml(item.title) + '</option>').join('') +
        '</select><label class="label" for="script-input">Message</label>' +
        '<textarea id="script-input" class="textarea" maxlength="4000" style="margin-top:8px">' + escapeHtml(scriptText) + '</textarea>' +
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
        '<p class="note" style="margin-top:24px">Calls start by saying the caller is an assistant speaking on behalf of the host.</p>' +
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
      this.select('#script-sample').addEventListener('change', (domEvent) => {
        const sample = EVENT_TEMPLATES.find((item) => item.id === domEvent.target.value);
        if (!sample) {
          return;
        }
        this.select('#script-input').value = sample.script;
        this.renderPreview(sample.script);
        this.setText('#script-state', 'not saved');
      });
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
        return '<span style="color:var(--accent-text);font-weight:600">' + escapeHtml(values[tokenName]) + '</span>';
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
        '<p class="hint">We ring this number with your script and chosen voice. It is a real call and is billed like any other.</p>' +
        '<div class="row-end" style="margin-top:16px"><div class="field">' +
        '<label class="label" for="test-phone">Your phone number</label>' +
        '<input id="test-phone" class="input" type="tel" inputmode="tel" placeholder="+91 98xxx xxxxx" autocomplete="tel">' +
        '</div><button class="btn btn-primary" id="call-me-now" type="button">Call me now</button></div>' +
        '<p class="note" id="test-call-result" style="margin-top:12px" aria-live="polite"></p></section>' +
        '<section class="card" aria-labelledby="checks-title">' +
        '<h2 id="checks-title" class="sub">What the test checks</h2>' +
        '<p class="hint">Tick each check you heard on the call.</p>' +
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
      this.select('#call-me-now').addEventListener('click', (domEvent) => {
        this.runBusy(domEvent.currentTarget, () => this.callMe());
      });
    }

    async callMe() {
      const phone = this.select('#test-phone').value.trim();
      if (!phone) {
        this.showError('Enter your phone number first.');
        return;
      }
      this.setText('#test-call-result', 'Placing the call…');
      try {
        const result = (await this.api.post('/events/' + encodeURIComponent(this.state.eventId) + '/test-call', {
          phone: phone,
          script: this.state.script || DEFAULT_INVITATION_SCRIPT,
          voiceProfileId: this.state.voiceProfileId || null
        })).data;
        this.setText('#test-call-result', result.live
          ? 'Calling now. Your phone should ring in a few seconds.'
          : 'Demo mode: no real call was placed.');
      } catch (error) {
        this.setText('#test-call-result', '');
        throw error;
      }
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
        '<div class="lock">This calls up to five guests. When a live call provider is set up, these are real, billed calls.</div>' +
        '</section>' +
        '<footer class="foot"><div class="foot-text">Ready to start · <strong>' + this.guestTotal + ' guests</strong></div>' +
        '<div class="actions"><a class="btn" href="test-call.html">Back</a>' +
        '<button class="btn btn-primary" id="start-calling" type="button" disabled>Start calling</button></div></footer>';
    }

    launchedMarkup() {
      return '<section class="card" aria-labelledby="launched-title">' +
        '<h2 id="launched-title" class="sub">Calling started</h2>' +
        '<p class="hint">Campaign ' + escapeHtml(this.state.campaignId || '') + ' ran in ' +
        escapeHtml(this.state.lastRunMode || 'demo') + ' mode and created ' + Number(this.state.lastRunJobs || 0) +
        ' call jobs.</p>' +
        '<div class="actions" style="margin-top:16px"><a class="btn btn-primary" href="results.html">See calls and replies</a>' +
        '<a class="btn" href="event.html">Back to event</a></div></section>';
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

      const campaignPayload = {
        voiceProfileId: this.state.voiceProfileId,
        name: (this.state.eventTitle || 'Event') + ' invitations',
        scriptTemplate: this.state.script,
        maxRetries: schedule.maxRetries || 2
      };
      if (schedule.scheduledStartLocal) {
        campaignPayload.scheduledStartAt = new Date(schedule.scheduledStartLocal).toISOString();
      }

      if (campaignId) {
        /* The backend only edits DRAFT or PAUSED campaigns. A scheduled one is started as it is. */
        const path = '/campaigns/' + encodeURIComponent(campaignId);
        const existing = (await this.api.get(path)).data;
        if (existing.status === 'DRAFT' || existing.status === 'PAUSED') {
          await this.api.patch(path, campaignPayload);
        }
      } else {
        campaignPayload.eventId = this.state.eventId;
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

  class EventListPage extends WorkflowPage {
    constructor(context) {
      super(context, null, false);
      this.events = [];
    }

    async load() {
      this.events = (await this.api.get('/events?limit=100')).data;
    }

    template() {
      const rows = this.events.map((item) =>
        '<tr data-event-id="' + escapeHtml(item.id) + '">' +
        '<td><strong>' + escapeHtml(item.title) + '</strong></td>' +
        '<td>' + escapeHtml(formatDateTime(item.startsAt)) + '</td>' +
        '<td>' + escapeHtml(item.status) + '</td>' +
        '<td><button class="btn btn-small" type="button" data-action="open">Open</button> ' +
        '<button class="btn btn-small" type="button" data-action="delete">Delete</button></td></tr>'
      ).join('');
      return '<section class="card" aria-labelledby="events-title">' +
        '<h2 id="events-title" class="sub">Your events</h2>' +
        (rows ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Starts</th><th>Status</th><th></th></tr></thead><tbody id="event-rows">' + rows + '</tbody></table></div>' : '<p class="hint">No events yet.</p>') +
        '<div style="margin-top:16px"><button class="btn btn-primary" id="create-event" type="button">Create an event</button></div></section>';
    }

    bindEvents() {
      this.select('#create-event').addEventListener('click', () => {
        this.saveState(emptyEventState());
        window.location.href = 'event.html';
      });
      const rows = this.select('#event-rows');
      if (rows) {
        rows.addEventListener('click', (domEvent) => {
          const button = domEvent.target.closest('button');
          if (!button) {
            return;
          }
          const eventId = button.closest('tr').getAttribute('data-event-id');
          this.runBusy(button, () => button.getAttribute('data-action') === 'open'
            ? this.openEvent(eventId)
            : this.deleteEvent(eventId));
        });
      }
    }

    /** Rebuilds this browser's progress for an event from what the backend has saved. */
    async openEvent(eventId) {
      const query = encodeURIComponent(eventId);
      const item = (await this.api.get('/events/' + query)).data;
      const guestTotal = await this.api.fetchGuestTotal(eventId);
      const campaigns = (await this.api.get('/campaigns?eventId=' + query + '&limit=1')).data;
      const campaign = campaigns[0] || null;
      const voice = item.defaultVoiceProfileId
        ? (await this.api.get('/voices/' + encodeURIComponent(item.defaultVoiceProfileId))).data
        : null;
      const launched = Boolean(campaign && campaign.status !== 'DRAFT');

      this.saveState(Object.assign(emptyEventState(), {
        eventId: item.id,
        eventTitle: item.title,
        eventStartsAt: item.startsAt,
        languageCode: item.languageCode || DEFAULT_LANGUAGE_CODE,
        guestCount: guestTotal,
        voiceProfileId: voice ? voice.id : null,
        voiceName: voice ? voice.name : null,
        voiceConfirmed: Boolean(voice),
        script: item.scriptTemplate,
        scriptSaved: Boolean(campaign),
        testPassed: launched,
        campaignId: campaign ? campaign.id : null,
        launched: launched
      }));
      window.location.href = 'event.html';
    }

    async deleteEvent(eventId) {
      if (!window.confirm('Delete this event? It is removed from your list.')) {
        return;
      }
      await this.api.delete('/events/' + encodeURIComponent(eventId));
      if (this.state.eventId === eventId) {
        this.saveState(emptyEventState());
      }
      await this.load();
      this.render();
    }
  }

  class DashboardPage extends EventListPage {
    constructor(context) {
      super(context);
      this.navKey = 'home';
      this.summary = {};
      this.wallet = null;
    }

    async load() {
      const [summary, events] = await Promise.all([
        this.api.get('/dashboard/summary'),
        this.api.get('/events?limit=5')
      ]);
      this.summary = summary.data || {};
      this.events = events.data || [];
      try {
        this.wallet = (await this.api.get('/wallet')).data;
      } catch (error) {
        this.wallet = null;
      }
    }

    statMarkup(label, value, hint) {
      return '<li class="stat"><span class="stat-k">' + label + '</span><span class="stat-v dash-num">' + Number(value || 0) + '</span>' +
        (hint ? '<span class="hint" style="margin:0">' + hint + '</span>' : '') + '</li>';
    }

    repliesMarkup() {
      const yes = Number(this.summary.confirmedRsvps || 0);
      const no = Number(this.summary.declinedRsvps || 0);
      const wait = Number(this.summary.pendingRsvps || 0);
      const total = yes + no + wait;
      const share = (count) => (total ? (count / total) * 100 : 0).toFixed(1) + '%';
      return '<section class="card"><h2 class="sub">Replies so far</h2>' +
        (total
          ? '<div class="dash-bar" role="img" aria-label="' + yes + ' coming, ' + no + ' not coming, ' + wait + ' waiting">' +
            '<i class="dash-yes" style="width:' + share(yes) + '"></i><i class="dash-no" style="width:' + share(no) + '"></i><i class="dash-wait" style="width:' + share(wait) + '"></i></div>' +
            '<ul class="dash-legend"><li><i class="dash-yes"></i>Coming ' + yes + '</li><li><i class="dash-no"></i>Not coming ' + no + '</li><li><i class="dash-wait"></i>Waiting ' + wait + '</li></ul>'
          : '<p class="hint">No replies yet. They show up here as your guests answer the call.</p>') +
        '</section>';
    }

    walletMarkup() {
      if (!this.wallet) {
        return '';
      }
      return '<section class="card"><h2 class="sub">Your balance</h2>' +
        '<p class="dash-balance">' + formatRupees(this.wallet.balancePaise) + '</p>' +
        '<p class="hint">' + (this.wallet.minutesRemaining === null ? '' : 'About ' + this.wallet.minutesRemaining + ' minutes of calls left. ') +
        'Calls cost ' + formatRupees(this.wallet.callPricePaise) + ' per minute, GST included.</p></section>';
    }

    eventsMarkup() {
      const rows = this.events.map((item) =>
        '<tr data-event-id="' + escapeHtml(item.id) + '"><td><strong>' + escapeHtml(item.title) + '</strong></td>' +
        '<td>' + escapeHtml(formatDateTime(item.startsAt)) + '</td><td>' + escapeHtml(item.status) + '</td>' +
        '<td><button class="btn btn-small" type="button" data-action="open">Open</button></td></tr>').join('');
      return '<section class="card"><h2 class="sub">Recent events</h2>' +
        (rows
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Starts</th><th>Status</th><th></th></tr></thead><tbody id="event-rows">' + rows + '</tbody></table></div>'
          : '<p class="hint">You have no events yet. Create your first one to start inviting guests.</p>') +
        '<div style="margin-top:16px;display:flex;gap:12px;flex-wrap:wrap"><button class="btn btn-primary" id="create-event" type="button">Create an event</button>' +
        '<a class="btn" href="events.html">All events</a></div></section>';
    }

    template() {
      const s = this.summary;
      const viewAs = readViewAs();
      const shown = viewAs ? viewAs.name : (this.currentUser && this.currentUser.name);
      const name = shown ? ', ' + escapeHtml(String(shown).split(' ')[0]) : '';
      return '<section class="card"><h1 class="title" style="font-size:32px;line-height:40px">Welcome back' + name + '</h1>' +
        '<p class="meta">Here is where your invitations stand.</p></section>' +
        '<ul class="stats dash-stats">' +
        this.statMarkup('Events', s.totalEvents) + this.statMarkup('Guests', s.totalGuests) +
        this.statMarkup('Calls made', s.totalCalls, Number(s.completedCalls || 0) + ' answered, ' + Number(s.failedCalls || 0) + ' failed') +
        this.statMarkup('Coming', s.confirmedRsvps) + this.statMarkup('Not coming', s.declinedRsvps) + this.statMarkup('Waiting', s.pendingRsvps) +
        '</ul>' + this.repliesMarkup() + this.walletMarkup() + this.eventsMarkup();
    }
  }

  class ResultsPage extends WorkflowPage {
    constructor(context) {
      super(context, null, true);
      this.navKey = 'results';
    }

    async load() {
      const query = 'eventId=' + encodeURIComponent(this.state.eventId) + '&limit=100';
      const [summary, campaigns, calls, rsvps] = await Promise.all([
        this.api.get('/dashboard/summary'),
        this.api.get('/campaigns?' + query),
        this.api.get('/calls?' + query),
        this.api.get('/rsvps?' + query)
      ]);
      this.summary = summary.data;
      this.campaigns = campaigns.data;
      this.calls = calls.data;
      this.rsvps = rsvps.data;
    }

    totalsMarkup() {
      const totals = [
        ['Events', this.summary.totalEvents],
        ['Calls', this.summary.totalCalls],
        ['Completed', this.summary.completedCalls],
        ['Failed', this.summary.failedCalls],
        ['Coming', this.summary.confirmedRsvps],
        ['Not coming', this.summary.declinedRsvps],
        ['Pending', this.summary.pendingRsvps]
      ];
      return '<section class="card"><h2 class="sub">All your events</h2><ul class="stats" style="margin-top:16px">' +
        totals.map((total) => '<li class="stat"><span class="stat-k">' + total[0] + '</span><span class="stat-v">' + Number(total[1] || 0) + '</span></li>').join('') +
        '</ul></section>';
    }

    tableMarkup(title, headings, rows, emptyText) {
      return '<section class="card"><h2 class="sub">' + title + '</h2>' +
        (rows.length
          ? '<div class="table-wrap"><table class="table"><thead><tr>' + headings.map((heading) => '<th>' + heading + '</th>').join('') +
            '</tr></thead><tbody>' + rows.join('') + '</tbody></table></div>'
          : '<p class="hint">' + emptyText + '</p>') +
        '</section>';
    }

    campaignRow(campaign) {
      const actionsByStatus = { ACTIVE: ['pause', 'cancel'], PAUSED: ['resume', 'cancel'], DRAFT: ['cancel'], SCHEDULED: ['cancel'] };
      const buttons = (actionsByStatus[campaign.status] || [])
        .map((action) => '<button class="btn btn-small" type="button" data-campaign-id="' + escapeHtml(campaign.id) + '" data-action="' + action + '">' + capitalize(action) + '</button>')
        .join(' ');
      return '<tr><td>' + escapeHtml(campaign.name) + '</td><td>' + escapeHtml(campaign.status) + '</td><td>' + buttons + '</td></tr>';
    }

    /* Why the latest attempt failed, as reported by the call provider. Empty when nothing failed. */
    failureMarkup(call) {
      const attempt = (call.attempts || [])[0];
      if (!attempt || !attempt.errorMessage) {
        return '';
      }
      return '<br><span class="hint" style="color:var(--danger)">' + escapeHtml(capitalize(attempt.provider)) + ': ' +
        escapeHtml(attempt.errorMessage) + ' (' + escapeHtml(attempt.errorCode || 'no code') + ')</span>';
    }

    callRow(call) {
      return '<tr><td>' + escapeHtml(call.guest.name || 'Guest') + '</td><td>' + escapeHtml(call.guest.phoneE164) + '</td>' +
        '<td>' + escapeHtml(call.status) + this.failureMarkup(call) + '</td><td>' + Number(call.attemptCount) + '</td>' +
        '<td><button class="btn btn-small" type="button" data-call-id="' + escapeHtml(call.id) + '">Transcript</button></td></tr>';
    }

    rsvpRow(rsvp) {
      const options = RSVP_STATUSES
        .map((status) => '<option value="' + status + '"' + (status === rsvp.status ? ' selected' : '') + '>' + status + '</option>')
        .join('');
      const guest = rsvp.guest || {};
      return '<tr data-rsvp-id="' + escapeHtml(rsvp.id) + '"><td>' + escapeHtml(guest.name || guest.phoneE164 || 'Guest') + '</td>' +
        '<td><select class="select" aria-label="Reply">' + options + '</select></td>' +
        '<td><input class="input input-count" type="number" min="1" max="50" aria-label="People coming" value="' + escapeHtml(rsvp.headcount || '') + '"></td>' +
        '<td>' + (rsvp.needsManualReview ? 'Needs review' : 'Reviewed') + '</td>' +
        '<td><button class="btn btn-small" type="button">Save</button></td></tr>';
    }

    template() {
      return '<section class="card"><div class="crumb">Results for</div><h2 class="sub" style="margin-top:8px">' +
        escapeHtml(this.state.eventTitle || 'This event') + '</h2>' +
        '<p class="hint">' + (this.calls.some((call) => (call.attempts || []).some((attempt) => attempt.provider !== 'demo'))
          ? 'These results include calls sent to a live provider.'
          : 'Calls are demo simulations. No real calls have been placed.') + '</p></section>' +
        this.tableMarkup('Campaigns', ['Name', 'Status', ''], this.campaigns.map((item) => this.campaignRow(item)), 'No campaign yet.') +
        this.tableMarkup('Replies', ['Guest', 'Reply', 'People', 'Review', ''], this.rsvps.map((item) => this.rsvpRow(item)), 'No replies yet.') +
        this.tableMarkup('Calls', ['Guest', 'Phone', 'Status', 'Attempts', ''], this.calls.map((item) => this.callRow(item)), 'No calls yet.') +
        '<section class="card" id="transcript" hidden></section>' +
        this.totalsMarkup();
    }

    bindEvents() {
      this.body.onclick = (domEvent) => {
        const button = domEvent.target.closest('button');
        if (!button) {
          return;
        }
        if (button.hasAttribute('data-campaign-id')) {
          this.runBusy(button, () => this.controlCampaign(button.getAttribute('data-campaign-id'), button.getAttribute('data-action')));
        } else if (button.hasAttribute('data-call-id')) {
          this.runBusy(button, () => this.showTranscript(button.getAttribute('data-call-id')));
        } else {
          this.runBusy(button, () => this.saveReply(button.closest('tr')));
        }
      };
    }

    async reload(message) {
      await this.load();
      this.render();
      this.showStatus(message);
    }

    async controlCampaign(campaignId, action) {
      if (action === 'cancel' && !window.confirm('Cancel this campaign? Queued calls will not be made.')) {
        return;
      }
      await this.api.post('/campaigns/' + encodeURIComponent(campaignId) + '/' + action);
      await this.reload('Campaign updated.');
    }

    async saveReply(row) {
      const headcount = row.querySelector('input').value;
      const payload = { status: row.querySelector('select').value };
      if (headcount) {
        payload.partySize = Number(headcount);
      }
      await this.api.patch('/rsvps/' + encodeURIComponent(row.getAttribute('data-rsvp-id')), payload);
      await this.reload('Reply saved.');
    }

    async showTranscript(callId) {
      const call = (await this.api.get('/calls/' + encodeURIComponent(callId))).data;
      const lines = call.attempts.map((attempt) =>
        '<p class="hint">Attempt ' + Number(attempt.attemptNo) + ' (' + escapeHtml(attempt.status) + '): ' +
        escapeHtml(attempt.transcript ? attempt.transcript.rawText : 'No transcript.') + '</p>'
      );
      const panel = this.select('#transcript');
      panel.innerHTML = '<h2 class="sub">' + escapeHtml(call.guest.name || 'Guest') + '</h2>' + (lines.join('') || '<p class="hint">No attempts yet.</p>');
      panel.hidden = false;
      panel.scrollIntoView({ behavior: 'smooth' });
    }
  }

  class ExtractionsPage extends WorkflowPage {
    constructor(context) {
      super(context, null, true);
      this.navKey = 'extractions';
    }

    async load() {
      this.rows = (await this.api.get('/extractions')).data;
    }

    comingLabel(item) {
      const answer = (item.coming || '').toLowerCase();
      const labels = { yes: 'Yes, coming', no: 'No, not coming', maybe: 'Maybe', callback: 'Wants a call back' };
      if (labels[answer]) {
        return labels[answer];
      }
      const ended = { NO_ANSWER: 'No answer', BUSY: 'Busy', FAILED: 'Call failed', CANCELLED: 'Cancelled' };
      return ended[item.callStatus] || 'Waiting for the call';
    }

    row(item) {
      const answers = item.extractions.length
        ? item.extractions.map((answer) =>
          '<div><strong>' + escapeHtml(answer.name.replace(/_/g, ' ')) + ':</strong> ' + escapeHtml(answer.value === null ? '-' : answer.value) +
          (answer.confidence === null ? '' : ' <span class="hint">(' + Math.round(answer.confidence * 100) + '%)</span>') + '</div>').join('')
        : '<span class="hint">Not extracted yet</span>';
      const when = new Date(item.callDate).toLocaleString();
      return '<tr><td>' + escapeHtml(item.guestName || 'Guest') + '</td><td>' + escapeHtml(item.guestPhone) + '</td>' +
        '<td>' + escapeHtml(item.eventTitle) + '</td><td>' + escapeHtml(item.callStatus) + '<br><span class="hint">' + escapeHtml(when) + '</span></td>' +
        '<td><strong>' + escapeHtml(this.comingLabel(item)) + '</strong></td>' +
        '<td>' + (item.people === null ? '-' : Number(item.people)) + '</td>' +
        '<td>' + answers + '</td>' +
        '<td>' + (item.transcript ? '<details><summary>Show</summary><p class="hint">' + escapeHtml(item.transcript) + '</p></details>' : '<span class="hint">None</span>') + '</td></tr>';
    }

    template() {
      return '<section class="card"><h2 class="sub">Extractions from Bolna calls</h2>' +
        '<p class="hint">Everything Bolna pulled out of each call. Answers appear a few minutes after a call ends. <button class="btn btn-small" type="button" id="refresh">Refresh</button></p></section>' +
        '<section class="card">' + (this.rows.length
          ? '<div class="table-wrap"><table class="table"><thead><tr><th>Name</th><th>Phone</th><th>Event</th><th>Call</th><th>Coming?</th><th>People</th><th>All extractions</th><th>Transcript</th></tr></thead><tbody>' +
            this.rows.map((item) => this.row(item)).join('') + '</tbody></table></div>'
          : '<p class="hint">No Bolna calls yet.</p>') + '</section>';
    }

    bindEvents() {
      this.body.onclick = (domEvent) => {
        const button = domEvent.target.closest('#refresh');
        if (button) {
          this.runBusy(button, async () => {
            await this.load();
            this.render();
          });
        }
      };
    }
  }

  /* ------------------------------------------------------------------ */
  /* App                                                                 */
  /* ------------------------------------------------------------------ */

  /** Paise to a rupee string, for example 600 becomes "Rs 6.00". */
  function formatRupees(paise) {
    return 'Rs ' + (Number(paise) / 100).toFixed(2);
  }

  class AdminPage extends WorkflowPage {
    constructor(context) {
      super(context, null, false);
      this.navKey = 'admin';
      writeViewAs(null);
    }

    async load() {
      if (!this.currentUser.isSuperAdmin) {
        this.overview = null;
        return;
      }
      this.overview = (await this.api.get('/admin/users')).data;
    }

    userRow(user) {
      const low = user.balancePaise < this.overview.callPricePaise;
      const who = escapeHtml(user.name || '(no name)') + '<br><span class="hint">' + escapeHtml(user.email || user.phone || '') + '</span>';
      return '<tr data-user="' + escapeHtml(user.userId) + '"><td>' + who + (user.role === 'ADMIN' ? ' <span class="hint">admin</span>' : '') + '</td>' +
        '<td><strong' + (low ? ' style="color:var(--danger)"' : '') + '>' + formatRupees(user.balancePaise) + '</strong>' + (low ? '<br><span class="hint">Out of minutes</span>' : '') + '</td>' +
        '<td>' + user.callsCharged + '</td><td>' + formatRupees(user.totalSpentPaise) + '</td><td>' + formatRupees(user.totalToppedUpPaise) + '</td>' +
        '<td>' + user.eventCount + '</td>' +
        '<td>' + (user.lastCallAt ? escapeHtml(new Date(user.lastCallAt).toLocaleDateString()) : '-') + '</td>' +
        '<td><form class="inline-form wallet-form" data-user="' + escapeHtml(user.userId) + '" style="margin:0;flex-wrap:nowrap">' +
        '<input class="input" name="amount" type="number" step="0.01" placeholder="Rs, use - to remove" aria-label="Amount in rupees" required>' +
        '<button class="btn btn-small btn-primary" type="submit">Apply</button></form></td>' +
        '<td><button class="btn btn-small" type="button" data-open-user="' + escapeHtml(user.userId) + '" data-user-name="' + escapeHtml(user.name || user.email || 'User') + '">Open account</button></td></tr>';
    }

    template() {
      if (!this.overview) {
        return '<section class="card"><h2 class="sub">Super admin only</h2><p class="hint">Your account does not have access to this page.</p></section>';
      }
      const totals = this.overview.totals;
      return '<section class="card"><h2 class="sub">Super admin</h2>' +
        '<p class="hint">Everyone using BakBak. Pay as you go: ' + formatRupees(this.overview.callPricePaise) +
        ' per minute of call, GST included, billed when each call ends. Add credit to a user with the amount box; a negative amount removes credit.</p>' +
        '<ul class="stats" style="margin-top:16px">' +
        '<li class="stat"><span class="stat-k">Users</span><span class="stat-v">' + totals.users + '</span></li>' +
        '<li class="stat"><span class="stat-k">Balance held by users</span><span class="stat-v">' + formatRupees(totals.balancePaise) + '</span></li>' +
        '<li class="stat"><span class="stat-k">Calls billed / revenue</span><span class="stat-v">' + totals.callsCharged + ' / ' + formatRupees(totals.spentPaise) + '</span></li></ul></section>' +
        '<section class="card"><div class="table-wrap"><table class="table"><thead><tr><th>User</th><th>Balance</th><th>Calls</th><th>Spent</th><th>Added</th><th>Events</th><th>Last call</th><th>Add credit</th><th></th></tr></thead><tbody>' +
        this.overview.users.map((user) => this.userRow(user)).join('') + '</tbody></table></div></section>';
    }

    bindEvents() {
      this.body.onclick = (domEvent) => {
        const button = domEvent.target.closest('[data-open-user]');
        if (!button) {
          return;
        }
        writeViewAs({ id: button.getAttribute('data-open-user'), name: button.getAttribute('data-user-name') });
        this.saveState(emptyEventState());
        window.location.href = 'dashboard.html';
      };
      this.body.onsubmit = (domEvent) => {
        const form = domEvent.target.closest('.wallet-form');
        if (!form) {
          return;
        }
        domEvent.preventDefault();
        const rupees = Number(form.elements.amount.value);
        if (!Number.isFinite(rupees) || rupees === 0) {
          this.showError('Enter an amount in rupees, not zero.');
          return;
        }
        const label = (rupees > 0 ? 'Add ' : 'Remove ') + formatRupees(Math.abs(rupees) * 100) + ' for this user?';
        if (!window.confirm(label)) {
          return;
        }
        this.runBusy(form.querySelector('button'), async () => {
          await this.api.post('/admin/users/' + encodeURIComponent(form.dataset.user) + '/wallet', { amountRupees: rupees });
          await this.load();
          this.render();
          this.showStatus('Wallet updated.');
        });
      };
    }
  }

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
      launch: LaunchPage,
      dashboard: DashboardPage,
      events: EventListPage,
      results: ResultsPage,
      extractions: ExtractionsPage,
      admin: AdminPage
    }).start();
  });
})();
