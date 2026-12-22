/**
 * Sign-in and sign-up pages.
 *
 * The backend (Auth.js v5) supports Google only, so both pages start the same
 * flow and the first sign-in creates the account. No password is collected.
 *
 *   AuthClient  checks the session and starts Google login
 *   AuthPage    draws signin.html or signup.html
 */
(function () {
  'use strict';

  const DEFAULT_API_BASE_URL = '/api/v1';
  const DEFAULT_AUTH_BASE_URL = '/api/auth';
  const DEFAULT_NEXT_PAGE = 'event.html';

  /* Only these pages may be used as the destination after login. */
  const ALLOWED_NEXT_PAGES = [
    'event.html', 'guests.html', 'voice.html', 'invitation.html', 'test-call.html', 'launch.html'
  ];

  const PAGE_COPY = {
    signin: {
      title: 'Welcome back',
      hint: 'Sign in with the Google account you use for BakBak.',
      button: 'Sign in with Google',
      switchText: 'New to BakBak?',
      switchLabel: 'Create an account',
      switchHref: 'signup.html'
    },
    signup: {
      title: 'Create your account',
      hint: 'Sign up with Google. There is no separate password to remember.',
      button: 'Sign up with Google',
      switchText: 'Already have an account?',
      switchLabel: 'Sign in',
      switchHref: 'signin.html'
    }
  };

  class AuthClient {
    constructor(apiBaseUrl, authBaseUrl) {
      this.apiBaseUrl = apiBaseUrl;
      this.authBaseUrl = authBaseUrl;
    }

    async isSignedIn() {
      const response = await fetch(this.apiBaseUrl + '/auth/me', { credentials: 'same-origin' });
      return response.ok;
    }

    /** Auth.js needs a CSRF token and a form POST to start the Google redirect. */
    async startGoogleLogin(callbackUrl) {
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
      try {
        if (await this.authClient.isSignedIn()) {
          window.location.replace(this.nextPage);
        }
      } catch (error) {
        this.showError('Could not reach the BakBak backend. Check that it is running.');
      }
    }

    render() {
      const switchQuery = this.nextPage === DEFAULT_NEXT_PAGE ? '' : '?next=' + this.nextPage;
      this.rootElement.innerHTML =
        '<main class="auth">' +
        '<a href="index.html" aria-label="BakBak.ai home"><img class="auth-logo" src="assets/logo.svg" alt="BakBak.ai"></a>' +
        '<section class="card auth-card" aria-labelledby="auth-title">' +
        '<h1 id="auth-title" class="sub">' + this.copy.title + '</h1>' +
        '<p class="hint">' + this.copy.hint + '</p>' +
        '<button class="btn btn-primary" id="google-login" type="button">' + this.copy.button + '</button>' +
        '<p class="error" id="auth-error" role="alert"></p>' +
        '<p class="hint">' + this.copy.switchText + ' <a class="auth-link" href="' + this.copy.switchHref + switchQuery + '">' +
        this.copy.switchLabel + '</a></p>' +
        '</section></main>';

      this.rootElement.querySelector('#google-login')
        .addEventListener('click', (domEvent) => this.login(domEvent.currentTarget));
    }

    async login(button) {
      button.disabled = true;
      this.showError('');
      try {
        const callbackUrl = new URL(this.nextPage, window.location.href).href;
        await this.authClient.startGoogleLogin(callbackUrl);
      } catch (error) {
        button.disabled = false;
        this.showError('Google sign-in could not start. Check that the backend is running.');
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
