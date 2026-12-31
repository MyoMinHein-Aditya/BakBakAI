import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth', () => ({
  default: () => ({
    handlers: { GET: vi.fn(), POST: vi.fn() },
    auth: vi.fn(),
    signIn: vi.fn(),
    signOut: vi.fn()
  })
}));

vi.mock('next-auth/providers/google', () => ({
  default: (options: Record<string, unknown>) => ({
    id: 'google',
    name: 'Google',
    type: 'oidc',
    options
  })
}));

vi.mock('@/lib/prisma', () => ({
  prisma: {}
}));

import * as envModule from '@/config/env';
import { buildAuthConfig } from '@/modules/auth/auth.config';

function makeServerEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: 'test',
    NEXT_PUBLIC_APP_URL: 'http://localhost:3000',
    LOG_LEVEL: 'info',
    AUTH_SECRET: 'super-secret-auth-key-at-least-32-chars-long',
    SARVAM_BASE_URL: 'https://api.sarvam.ai',
    VOICE_PROVIDER: 'demo',
    CALL_PRICE_PAISE: 600,
    BOLNA_BASE_URL: 'https://api.bolna.ai',
    BOLNA_LLM_MODEL: 'gpt-5.4-mini',
    BOLNA_TELEPHONY_PROVIDER: 'plivo',
    BOLNA_TELEPHONY_ENABLED: false,
    ...overrides
  } as unknown as ReturnType<typeof envModule.getServerEnv>;
}

describe('BUG-01: Google OAuth provider configuration', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('omits Google provider when AUTH_GOOGLE_ID or AUTH_GOOGLE_SECRET is missing or placeholder', () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(makeServerEnv({
      AUTH_GOOGLE_ID: undefined,
      AUTH_GOOGLE_SECRET: undefined
    }));
    expect(buildAuthConfig().providers).toHaveLength(0);

    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(makeServerEnv({
      AUTH_GOOGLE_ID: '   ',
      AUTH_GOOGLE_SECRET: 'valid-secret'
    }));
    expect(buildAuthConfig().providers).toHaveLength(0);

    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(makeServerEnv({
      AUTH_GOOGLE_ID: 'replace-with-google-client-id',
      AUTH_GOOGLE_SECRET: 'valid-secret'
    }));
    expect(buildAuthConfig().providers).toHaveLength(0);

    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(makeServerEnv({
      AUTH_GOOGLE_ID: 'valid-client-id',
      AUTH_GOOGLE_SECRET: 'replace-with-google-secret'
    }));
    expect(buildAuthConfig().providers).toHaveLength(0);
  });

  it('includes Google provider when both AUTH_GOOGLE_ID and AUTH_GOOGLE_SECRET are valid', () => {
    vi.spyOn(envModule, 'getServerEnv').mockReturnValue(makeServerEnv({
      AUTH_GOOGLE_ID: 'google-client-id-123',
      AUTH_GOOGLE_SECRET: 'google-client-secret-xyz'
    }));
    const config = buildAuthConfig();
    expect(config.providers).toHaveLength(1);
  });
});

function loadAuthScript(options: {
  search?: string;
  fetchImpl?: (url: string) => Promise<{ ok: boolean; json: () => Promise<unknown> }>;
}) {
  const authJsPath = path.resolve(process.cwd(), 'public/js/auth.js');
  const source = fs.readFileSync(authJsPath, 'utf8');

  let errorText = '';
  const storage = new Map<string, string>([['bakbak.state.v1', '{"eventId":"ev-1"}']]);
  let domLoadedHandler: (() => void) | null = null;

  const googleBtn = {
    disabled: false,
    addEventListener: vi.fn()
  };
  const errorEl = {
    get textContent() {
      return errorText;
    },
    set textContent(v: string) {
      errorText = v;
    }
  };
  const rootElement = {
    innerHTML: '',
    querySelector: (selector: string) => {
      if (selector === '#auth-error') return errorEl;
      if (selector === '#google-login') return googleBtn;
      if (selector === '#account-form' || selector === '.auth-reveal') {
        return { addEventListener: vi.fn() };
      }
      return null;
    }
  };

  const sandbox = {
    window: {
      location: {
        search: options.search || '',
        href: 'http://localhost:3000/signin' + (options.search || ''),
        replace: vi.fn()
      },
      localStorage: {
        removeItem: vi.fn((k: string) => storage.delete(k)),
        getItem: (k: string) => storage.get(k) ?? null
      }
    },
    document: {
      body: { getAttribute: () => 'signin', appendChild: vi.fn() },
      getElementById: (id: string) => (id === 'auth' ? rootElement : null),
      createElement: () => ({ method: '', action: '', appendChild: vi.fn(), submit: vi.fn() }),
      addEventListener: (evt: string, cb: () => void) => {
        if (evt === 'DOMContentLoaded') domLoadedHandler = cb;
      }
    },
    fetch: options.fetchImpl ?? vi.fn(async () => ({ ok: false, json: async () => ({}) })),
    URL,
    URLSearchParams,
    FormData: class {}
  };

  vm.runInNewContext(source, sandbox);
  (domLoadedHandler as (() => void) | null)?.();

  return {
    sandbox,
    googleBtn,
    getErrorText: () => errorText,
    storage
  };
}

describe('BUG-01, BUG-02, BUG-04: public/js/auth.js behavior', () => {
  it('BUG-02: maps AccessDenied and OAuth error codes to clean messages without exposing raw codes', () => {
    const accessDenied = loadAuthScript({ search: '?error=AccessDenied' });
    expect(accessDenied.getErrorText()).toBe('Google sign-in was cancelled or denied. Please try again.');

    const invalidCreds = loadAuthScript({ search: '?error=InvalidCredentials' });
    expect(invalidCreds.getErrorText()).toBe('Invalid username or password.');

    const configErr = loadAuthScript({ search: '?error=Configuration' });
    expect(configErr.getErrorText()).toBe('Google sign-in is not configured right now. Please sign in with email and password.');

    const callbackErr = loadAuthScript({ search: '?error=OAuthCallbackError' });
    expect(callbackErr.getErrorText()).toBe('Google sign-in could not be completed. Please try again.');
    expect(callbackErr.getErrorText()).not.toContain('OAuthCallbackError');
  });

  it('BUG-04: allows /extractions and extractions in ALLOWED_NEXT_PAGES and clears localStorage before Google login', () => {
    const authJs = fs.readFileSync(path.resolve(process.cwd(), 'public/js/auth.js'), 'utf8');
    expect(authJs).toContain("'/extractions'");
    expect(authJs).toContain("'extractions'");

    const withNext = loadAuthScript({ search: '?next=%2Fextractions' });
    expect(withNext.sandbox.window.location.search).toBe('?next=%2Fextractions');

    const clickCall = withNext.googleBtn.addEventListener.mock.calls.find(([evt]) => evt === 'click');
    expect(clickCall).toBeDefined();
  });

  it('BUG-01 & BUG-04: login() clears SAVED_PROGRESS_KEY and surfaces clean error when google provider is unavailable', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/auth/me')) return { ok: false, json: async () => null };
      if (url.endsWith('/providers')) return { ok: true, json: async () => ({}) };
      return { ok: false, json: async () => ({}) };
    });

    const ctx = loadAuthScript({ fetchImpl: fetchMock });
    const clickHandler = ctx.googleBtn.addEventListener.mock.calls.find(([evt]) => evt === 'click')?.[1] as
      | ((e: { currentTarget: typeof ctx.googleBtn }) => Promise<void>)
      | undefined;

    expect(clickHandler).toBeDefined();
    await clickHandler!({ currentTarget: ctx.googleBtn });

    expect(ctx.sandbox.window.localStorage.removeItem).toHaveBeenCalledWith('bakbak.state.v1');
    expect(ctx.getErrorText()).toBe(
      'Google sign-in is not configured on this server. Please sign in with email and password.'
    );
    expect(ctx.googleBtn.disabled).toBe(false);
  });
});

describe('BUG-05 & BUG-06: app.js submit button selector and extractions.html ui-helpers', () => {
  it('BUG-05: EventOverviewPage disables button[type="submit"] on #event-form submit', () => {
    const appJs = fs.readFileSync(path.resolve(process.cwd(), 'public/js/app.js'), 'utf8');
    expect(appJs).toContain("this.runBusy(eventForm.querySelector('button[type=\"submit\"]'), () => this.createEvent());");
  });

  it('BUG-06: public/extractions.html loads js/ui-helpers.js before js/app.js', () => {
    const html = fs.readFileSync(path.resolve(process.cwd(), 'public/extractions.html'), 'utf8');
    const helpersIdx = html.indexOf('<script src="js/ui-helpers.js"></script>');
    const appIdx = html.indexOf('<script src="js/app.js"></script>');
    expect(helpersIdx).toBeGreaterThan(-1);
    expect(appIdx).toBeGreaterThan(helpersIdx);
  });
});
