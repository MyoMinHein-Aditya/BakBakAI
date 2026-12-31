/**
 * Sign-in and sign-up pages.
 *
 * Accounts use name, phone, email and password, or Google. Both end in the same
 * backend session cookie.
 *
 *   AuthClient  checks the session, registers, signs in and starts Google login
 *   AuthPage    draws signin.html or signup.html
 */
(function () {
  'use strict';

  const DEFAULT_API_BASE_URL = '/api/v1';
  const DEFAULT_AUTH_BASE_URL = '/api/auth';
  const DEFAULT_NEXT_PAGE = '/dashboard';
  /* Saved workflow progress belongs to whoever was signed in before. */
  const SAVED_PROGRESS_KEY = 'bakbak.state.v1';

  const SIGN_UP_FIELDS = [
    { name: 'name', label: 'Your name', type: 'text', autocomplete: 'name', maxlength: 100 },
    { name: 'phone', label: 'Phone number', type: 'tel', autocomplete: 'tel', maxlength: 20, placeholder: '98765 43210' },
    { name: 'email', label: 'Email', type: 'email', autocomplete: 'email', maxlength: 254 },
    { name: 'password', label: 'Password', type: 'password', autocomplete: 'new-password', minlength: 8, maxlength: 128, help: 'At least 8 characters' }
  ];

  const SIGN_IN_FIELDS = [
    { name: 'identifier', label: 'Email or phone number', type: 'text', autocomplete: 'username', maxlength: 254 },
    { name: 'password', label: 'Password', type: 'password', autocomplete: 'current-password', maxlength: 128 }
  ];

  /* Only these pages may be used as the destination after login. */
  const ALLOWED_NEXT_PAGES = [
    '/event', '/guests', '/voice', '/invitation', '/test-call', '/launch',
    '/events', '/results', '/extractions', '/dashboard', '/billing', '/admin',
    'event', 'guests', 'voice', 'invitation', 'test-call', 'launch',
    'events', 'results', 'extractions', 'dashboard', 'billing', 'admin'
  ];

  const GOOGLE_ICON_MARKUP =
    '<svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">' +
    '<path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.2l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z"/>' +
    '<path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z"/>' +
    '<path fill="#FBBC05" d="M10.5 28.7a14.5 14.5 0 0 1 0-9.4l-7.9-6.1a24 24 0 0 0 0 21.6l7.9-6.1z"/>' +
    '<path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.900 6.100C6.5 42.6 14.600 48 24 48z"/></svg>';

  const PAGE_COPY = {
    signin: {
      title: 'Welcome back',
      hint: 'Sign in to see your events, guests and replies.',
      endpoint: '/auth/login',
      fields: SIGN_IN_FIELDS,
      submit: 'Sign in',
      button: 'Sign in with Google',
      switchText: 'New to BakBak?',
      switchLabel: 'Create an account',
      switchHref: '/signup'
    },
    signup: {
      title: 'Create your account',
      hint: 'Invite your guests by phone.',
      endpoint: '/auth/register',
      fields: SIGN_UP_FIELDS,
      submit: 'Create account',
      button: 'Sign up with Google',
      switchText: 'Already have an account?',
      switchLabel: 'Sign in',
      switchHref: '/signin'
    }
  };

  /** An error whose message is meant to be shown to the person signing in. */
  class AccountError extends Error {}

  class AuthClient {
    constructor(apiBaseUrl, authBaseUrl) {
      this.apiBaseUrl = apiBaseUrl;
      this.authBaseUrl = authBaseUrl;
    }

    async isSignedIn() {
      const response = await fetch(this.apiBaseUrl + '/auth/me', { credentials: 'same-origin' });
      if (!response.ok) return false;
      const envelope = await response.json().catch(() => null);
      const user = envelope && envelope.data;
      if (user && (user.isSuperAdmin || String(user.role || '').toUpperCase() === 'ADMIN')) {
        return false;
      }
      return true;
    }

    /** Registers or signs in. The backend replies with the session cookie. */
    async submitAccount(endpoint, values) {
      const response = await fetch(this.apiBaseUrl + endpoint, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values)
      });
      const envelope = await response.json().catch(() => null);
      if (!response.ok || !envelope || !envelope.ok) {
        throw new AccountError((envelope && envelope.error && envelope.error.message) || 'Something went wrong. Try again.');
      }
    }

    /** Auth.js needs a CSRF token and a form POST to start the Google redirect. */
    async startGoogleLogin(callbackUrl) {
      const providersResponse = await fetch(this.authBaseUrl + '/providers', { credentials: 'same-origin' });
      const providers = providersResponse.ok ? await providersResponse.json().catch(() => null) : null;
      if (!providers || !providers.google) {
        throw new AccountError('Google sign-in is not configured on this server. Please sign in with email and password.');
      }
      const response = await fetch(this.authBaseUrl + '/csrf', { credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error('csrf request failed');
      }
      const { csrfToken } = await response.json();
      this.submitForm(this.authBaseUrl + '/signin/google', { csrfToken: csrfToken, callbackUrl: callbackUrl });
    }

    submitForm(actionUrl, fields) {
      const form = document.createElement('form');
      form.method = 'POST';
      form.action = actionUrl;
      Object.keys(fields).forEach((fieldName) => {
        const input = document.createElement('input');
        input.type = 'hidden';
        input.name = fieldName;
        input.value = fields[fieldName];
        form.appendChild(input);
      });
      document.body.appendChild(form);
      form.submit();
    }
  }

  class AuthPage {
    constructor(rootElement, copy, authClient) {
      this.rootElement = rootElement;
      this.copy = copy;
      this.authClient = authClient;
      this.nextPage = this.readNextPage();
    }

    readNextPage() {
      const requestedPage = new URLSearchParams(window.location.search).get('next');
      return ALLOWED_NEXT_PAGES.includes(requestedPage) ? requestedPage : DEFAULT_NEXT_PAGE;
    }

    async init() {
      this.render();
      const authError = new URLSearchParams(window.location.search).get('error');
      this.pendingGoogleLink = authError === 'OAuthAccountNotLinked';
      if (authError) {
        this.showAuthQueryError(authError);
      }
      try {
        if (await this.authClient.isSignedIn()) {
          window.location.replace(this.nextPage);
        }
      } catch (error) {
        this.showError('Could not reach the BakBak backend. Check that it is running.');
      }
    }

    showAuthQueryError(code) {
      if (code === 'OAuthAccountNotLinked') {
        this.showError(
          'An account with this email already exists using email & password. Sign in with your password below to verify your identity and link Google sign-in.'
        );
        return;
      }
      if (code === 'InvalidCredentials') {
        this.showError('Invalid username or password.');
        return;
      }
      if (code === 'AccessDenied') {
        this.showError('Google sign-in was cancelled or denied. Please try again.');
        return;
      }
      if (code === 'Configuration') {
        this.showError('Google sign-in is not configured right now. Please sign in with email and password.');
        return;
      }
      if (code === 'OAuthCallbackError' || code === 'OAuthSignin' || code === 'Verification') {
        this.showError('Google sign-in could not be completed. Please try again.');
        return;
      }
      this.showError('Sign-in could not be completed. Please try again.');
    }

    render() {
      this.rootElement.innerHTML =
        '<div class="auth">' +
        '<header class="auth-top">' +
        '<a href="/" aria-label="BakBak.ai home"><img class="auth-logo" src="assets/logo.svg" alt="BakBak.ai"></a>' +
        '<div class="auth-top-actions"><button class="theme-toggle" type="button" data-theme-toggle aria-label="Switch between light and dark mode"></button>' +
        '<a class="auth-home" href="/">Back to home</a></div></header>' +
        '<main class="auth-main">' + this.formMarkup() + this.previewMarkup() + '</main></div>';

      this.rootElement.querySelector('#account-form')
        .addEventListener('submit', (domEvent) => {
          domEvent.preventDefault();
          this.submit(domEvent.currentTarget);
        });
      this.rootElement.querySelector('.auth-reveal')
        .addEventListener('click', (domEvent) => this.togglePassword(domEvent.currentTarget));
      this.rootElement.querySelector('#google-login')
        .addEventListener('click', (domEvent) => this.login(domEvent.currentTarget));
    }

    formMarkup() {
      const switchQuery = this.nextPage === DEFAULT_NEXT_PAGE ? '' : '?next=' + this.nextPage;
      return '<section class="auth-form" aria-labelledby="auth-title">' +
        '<h1 id="auth-title" class="auth-title">' + this.copy.title + '</h1>' +
        '<p class="auth-lead">' + this.copy.hint + '</p>' +
        '<form id="account-form" class="auth-fields">' +
        this.copy.fields.map((field) => this.fieldMarkup(field)).join('') +
        '<p class="error" id="auth-error" role="alert"></p>' +
        '<button class="auth-submit" type="submit">' + this.copy.submit + '</button></form>' +
        '<div class="auth-divider"><span>or</span></div>' +
        '<button class="auth-google" id="google-login" type="button">' + GOOGLE_ICON_MARKUP +
        '<span>' + this.copy.button + '</span></button>' +
        '<p class="auth-switch">' + this.copy.switchText + ' <a class="auth-link" href="' + this.copy.switchHref + switchQuery + '">' +
        this.copy.switchLabel + '</a></p></section>';
    }

    fieldMarkup(field) {
      const attributes = ['autocomplete', 'maxlength', 'minlength', 'placeholder']
        .filter((key) => field[key])
        .map((key) => ' ' + key + '="' + field[key] + '"')
        .join('');
      const input = '<input class="auth-input" id="auth-' + field.name + '" name="' + field.name +
        '" type="' + field.type + '" required' + attributes + '>';
      return '<div class="auth-field"><label for="auth-' + field.name + '">' + field.label + '</label>' +
        (field.type === 'password'
          ? '<div class="auth-password">' + input + '<button class="auth-reveal" type="button" aria-pressed="false">Show</button></div>'
          : input) +
        (field.help ? '<span class="auth-help">' + field.help + '</span>' : '') +
        '</div>';
    }

    togglePassword(button) {
      const input = this.rootElement.querySelector('#auth-password');
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      button.textContent = isHidden ? 'Hide' : 'Show';
      button.setAttribute('aria-pressed', String(isHidden));
    }

    async submit(form) {
      const button = form.querySelector('.auth-submit');
      button.disabled = true;
      this.showError('');
      try {
        await this.authClient.submitAccount(this.copy.endpoint, Object.fromEntries(new FormData(form)));
        window.localStorage.removeItem(SAVED_PROGRESS_KEY);
        if (this.pendingGoogleLink) {
          const callbackUrl = new URL(this.nextPage, window.location.href).href;
          await this.authClient.startGoogleLogin(callbackUrl);
          return;
        }
        window.location.replace(this.nextPage);
      } catch (error) {
        button.disabled = false;
        this.showError(error instanceof AccountError ? error.message : 'Could not reach the BakBak backend. Check that it is running.');
      }
    }

    /** Static virtual smartphone preview matching the Web Call phone design (no mic, WS, or API calls). */
    previewMarkup() {
      return '<aside class="auth-preview" aria-label="Sample invitation call">' +
        '<div class="vp-bezel vp-bezel-preview">' +
        '<div class="vp-screen">' +
        '<div class="vp-island" aria-hidden="true"></div>' +
        '<div class="vp-header">' +
        '<div class="vp-brand">BakBak.ai — Voice Call</div>' +
        '<h3 class="vp-guest">Sunita Ji</h3>' +
        '<div class="vp-status"><span class="vp-dot" style="background:#22c55e"></span><span>Sample Preview</span></div>' +
        '<div class="vp-timer">00:18</div>' +
        '</div>' +
        '<div class="vp-center">' +
        '<div style="display:flex;flex-direction:column;align-items:center;gap:8px">' +
        '<div class="vp-avatar-wrap">' +
        '<div class="vp-avatar-ring"></div>' +
        '<div class="vp-avatar-circle">AI</div>' +
        '</div>' +
        '<div><div class="vp-agent-name">BakBak Assistant</div><div class="vp-agent-meta">Hindi · Natural Voice</div></div>' +
        '</div>' +
        '<div class="vp-transcript-card">' +
        '<div class="vp-transcript-list" style="display:flex;max-height:none;border-top:none">' +
        '<div class="vp-msg-ai" lang="hi">नमस्ते सुनीता जी! मैं BakBak की एआई सहायक बोल रही हूँ। क्या आप हमारे family dinner में आ पाएँगी?</div>' +
        '<div class="vp-msg-user" lang="hi">हाँ, ज़रूर आऊँगी।</div>' +
        '</div></div></div>' +
        '<div class="vp-controls" aria-hidden="true">' +
        '<div class="vp-ctrl-col"><span class="vp-ctrl-btn"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg></span><span class="vp-ctrl-label">Mute</span></div>' +
        '<div class="vp-ctrl-col"><span class="vp-end-btn" style="width:54px;height:54px"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91"/><line x1="23" y1="1" x2="1" y2="23"/></svg></span><span class="vp-ctrl-label" style="color:light-dark(#b91c1c, #f0929f);font-weight:600">End</span></div>' +
        '</div>' +
        '</div></div></aside>';
    }

    async login(button) {
      button.disabled = true;
      this.showError('');
      try {
        window.localStorage.removeItem(SAVED_PROGRESS_KEY);
        const callbackUrl = new URL(this.nextPage, window.location.href).href;
        await this.authClient.startGoogleLogin(callbackUrl);
      } catch (error) {
        button.disabled = false;
        this.showError(error instanceof AccountError ? error.message : 'Google sign-in could not start. Check that the backend is running.');
      }
    }

    showError(message) {
      this.rootElement.querySelector('#auth-error').textContent = message;
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const rootElement = document.getElementById('auth');
    const copy = PAGE_COPY[document.body.getAttribute('data-page')];
    if (!rootElement || !copy) {
      return;
    }
    const authClient = new AuthClient(
      window.BAKBAK_API_BASE || DEFAULT_API_BASE_URL,
      window.BAKBAK_AUTH_BASE || DEFAULT_AUTH_BASE_URL
    );
    new AuthPage(rootElement, copy, authClient).init();
  });
})();
