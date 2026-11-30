/**
 * v1.17.0 Story 6.3 (AC5, DW-15-013) — KU-67.6: `secure` cookie wg HOSTA,
 * niezależnie od `NODE_ENV`.
 *
 * Mutant „powrót do `NODE_ENV === 'production'`” (w helperze, w `cookies.ts`
 * albo w `middleware.ts`) czerwieni przypadki hosta spoza localhost przy
 * `NODE_ENV=development` i skan źródeł.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  hostnameFromHostHeader,
  shouldUseSecureCookie,
  shouldUseSecureCookieForHeaders
} from '@/lib/http/cookie-secure';

const requestHeaders = new Map<string, string>();
const set = vi.fn();

vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => undefined, set }),
  headers: async () => ({ get: (name: string) => requestHeaders.get(name.toLowerCase()) ?? null })
}));

vi.mock('@/lib/sdk/locale-interceptor', () => ({
  resolveStorefrontLocale: vi.fn(async () => 'pl')
}));

const { setAuthToken, setCartId, setCompletedCartId } = await import('../cookies');

const ORIGINAL_NODE_ENV = process.env.NODE_ENV;

function setNodeEnv(value: string) {
  (process.env as Record<string, string | undefined>).NODE_ENV = value;
}

beforeEach(() => {
  requestHeaders.clear();
  set.mockClear();
});

afterEach(() => {
  setNodeEnv(ORIGINAL_NODE_ENV ?? 'test');
});

describe('reguła secure wg hosta (helper)', () => {
  it.each([
    ['localhost', false],
    ['127.0.0.1', false],
    ['::1', false],
    ['staging.example.com', true],
    ['192.168.1.20', true],
    ['', true],
    [null, true]
  ])('host %p ⇒ secure=%p', (host, expected) => {
    expect(shouldUseSecureCookie(host as string | null)).toBe(expected);
  });

  it('parsuje nagłówek Host z portem, IPv6 w nawiasach i listą X-Forwarded-Host', () => {
    expect(hostnameFromHostHeader('localhost:8000')).toBe('localhost');
    expect(hostnameFromHostHeader('[::1]:8000')).toBe('::1');
    expect(hostnameFromHostHeader('shop.example.com, proxy.internal')).toBe('shop.example.com');
  });

  it('X-Forwarded-Host (tunel) ma pierwszeństwo przed Host', () => {
    const headers = new Map([
      ['x-forwarded-host', 'tunnel.example.dev'],
      ['host', 'localhost:8000']
    ]);
    expect(shouldUseSecureCookieForHeaders({ get: name => headers.get(name) ?? null })).toBe(true);
  });

  it('KU-67.6: host spoza localhost przy NODE_ENV=development ⇒ secure', () => {
    setNodeEnv('development');
    const headers = new Map([['host', 'preview.example.com']]);
    expect(shouldUseSecureCookieForHeaders({ get: name => headers.get(name) ?? null })).toBe(true);
  });

  it.each(['localhost:8000', '127.0.0.1', '[::1]:9000'])(
    'produkcja za lokalnym reverse proxy (Host %p) ⇒ ZAWSZE secure',
    host => {
      setNodeEnv('production');
      const headers = new Map([['host', host], ['x-forwarded-host', host]]);
      expect(shouldUseSecureCookieForHeaders({ get: name => headers.get(name) ?? null })).toBe(true);
      expect(shouldUseSecureCookie('localhost')).toBe(true);
    }
  );

  it('localhost poza produkcją (NODE_ENV=development) ⇒ bez secure (lokalny dev po HTTP)', () => {
    setNodeEnv('development');
    const headers = new Map([['host', 'localhost:8000']]);
    expect(shouldUseSecureCookieForHeaders({ get: name => headers.get(name) ?? null })).toBe(false);
  });
});

describe('cookies.ts — dowód koszyka i tokeny (KU-67.6)', () => {
  it('host staging przy NODE_ENV=development ⇒ `_medusa_cart_id`, `_medusa_jwt`, `_gp_completed_cart` z secure=true', async () => {
    setNodeEnv('development');
    requestHeaders.set('host', 'staging.example.com');
    await setCartId('cart_1');
    await setAuthToken('jwt_1');
    await setCompletedCartId('cart_1');
    const secureByName = new Map(
      set.mock.calls
        .filter(call => typeof call[2] === 'object' && call[2] && 'secure' in call[2])
        .map(call => [call[0], (call[2] as { secure?: boolean }).secure])
    );
    expect(secureByName.get('_medusa_cart_id')).toBe(true);
    expect(secureByName.get('_medusa_jwt')).toBe(true);
    expect(secureByName.get('_gp_completed_cart')).toBe(true);
  });

  it('NODE_ENV=production i Host localhost (lokalny proxy) ⇒ `_medusa_cart_id`, `_medusa_jwt` z secure=true', async () => {
    setNodeEnv('production');
    requestHeaders.set('host', '127.0.0.1:8000');
    await setCartId('cart_1');
    await setAuthToken('jwt_1');
    for (const name of ['_medusa_cart_id', '_medusa_jwt']) {
      const call = set.mock.calls.find(entry => entry[0] === name);
      expect((call?.[2] as { secure?: boolean }).secure).toBe(true);
    }
  });

  it('localhost przy NODE_ENV=development ⇒ secure=false', async () => {
    setNodeEnv('development');
    requestHeaders.set('host', 'localhost:8000');
    await setCartId('cart_1');
    const call = set.mock.calls.find(entry => entry[0] === '_medusa_cart_id');
    expect((call?.[2] as { secure?: boolean }).secure).toBe(false);
  });
});

describe('middleware.ts i cookies.ts — brak reguły NODE_ENV w `secure` (KU-67.6)', () => {
  for (const rel of ['../../../middleware.ts', '../cookies.ts']) {
    it(`${rel}: każde \`secure:\` idzie przez regułę hosta`, () => {
      const src = readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');
      const secureLines = src.split('\n').filter(line => /\bsecure:/.test(line));
      expect(secureLines.length).toBeGreaterThan(0);
      for (const line of secureLines) {
        expect(line).not.toMatch(/NODE_ENV/);
        expect(line).toMatch(/resolveCookieSecure\(\)|shouldUseSecureCookieForHeaders\(/);
      }
    });
  }
});

describe('middleware.ts — wykonanie na realnym kształcie żądania (KU-67.6)', () => {
  it('host spoza localhost, NODE_ENV=development ⇒ `_gp_lang` z Secure; localhost ⇒ bez Secure', async () => {
    setNodeEnv('development');
    const { NextRequest } = await import('next/server');
    const { middleware } = await import('../../../middleware');

    const remote = await middleware(
      new NextRequest('http://preview.example.com/', { headers: { host: 'preview.example.com' } })
    );
    const remoteCookie = remote.headers.get('set-cookie') ?? '';
    expect(remoteCookie).toMatch(/_gp_lang=/);
    expect(remoteCookie).toMatch(/;\s*Secure/i);

    const local = await middleware(
      new NextRequest('http://localhost:8000/', { headers: { host: 'localhost:8000' } })
    );
    const localCookie = local.headers.get('set-cookie') ?? '';
    expect(localCookie).toMatch(/_gp_lang=/);
    expect(localCookie).not.toMatch(/;\s*Secure/i);
  });

  it('NODE_ENV=production, Host 127.0.0.1 (proxy_pass bez Host) ⇒ `_gp_lang` z Secure', async () => {
    setNodeEnv('production');
    const { NextRequest } = await import('next/server');
    const { middleware } = await import('../../../middleware');
    const proxied = await middleware(
      new NextRequest('http://127.0.0.1:8000/', { headers: { host: '127.0.0.1:8000' } })
    );
    const cookie = proxied.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(/_gp_lang=/);
    expect(cookie).toMatch(/;\s*Secure/i);
  });
});
