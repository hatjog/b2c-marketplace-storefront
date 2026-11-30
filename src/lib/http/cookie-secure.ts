/**
 * v1.17.0 Story 6.3 (AC5, AD-67, DW-15-013, KU-67.6) — JEDNA reguła `secure`
 * dla wszystkich cookie storefrontu (dowód koszyka, koszyk, token, wynik
 * powrotu płatności, język, region).
 *
 * Do tej story każde miejsce miało `secure: process.env.NODE_ENV === 'production'`,
 * więc staging/podgląd po HTTP (build nie-produkcyjny na prawdziwym hoście)
 * wysyłał dowód koszyka i token plaintextem. Reguła zależy teraz od HOSTA
 * żądania, nie od `NODE_ENV`: `secure` jest wyłączone WYŁĄCZNIE dla
 * `{localhost, 127.0.0.1, ::1}` (lokalny dev po HTTP). Host nieznany albo
 * nieczytelny ⇒ `secure` (fail-secure). LAN po HTTP nie jest wspieranym
 * trybem — dostęp spoza localhost idzie przez tunel HTTPS.
 *
 * Runda fix 2 (checkpoint PO): build PRODUKCYJNY (`NODE_ENV=production`)
 * ZAWSZE daje `secure`, niezależnie od hosta — lokalny reverse proxy
 * (`proxy_pass` bez przekazania `Host`) podaje `127.0.0.1`/`localhost` i nie
 * może zdjąć `Secure` z `_medusa_jwt`/`_medusa_cart_id` na produkcji. Wyjątek
 * localhost działa wyłącznie poza produkcją (lokalny `next dev` po HTTP).
 *
 * Moduł jest CZYSTY (bez `next/headers`), żeby regułę dało się zmierzyć
 * wykonaniem w `cookies.ts` (server actions) i w `middleware.ts` (edge).
 */

export const INSECURE_COOKIE_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '::1']);

/** Wyciąga nazwę hosta z wartości nagłówka `Host`/`X-Forwarded-Host` (z portem, IPv6 w nawiasach). */
export function hostnameFromHostHeader(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  // `X-Forwarded-Host` bywa listą — liczy się pierwszy (najbliższy klientowi) element.
  const first = raw.split(',')[0]?.trim().toLowerCase() ?? '';
  if (!first) return null;
  if (first.startsWith('[')) {
    const end = first.indexOf(']');
    return end > 1 ? first.slice(1, end) : null;
  }
  // Goły adres IPv6 bez nawiasów (np. `::1`) — więcej niż jeden dwukropek.
  if ((first.match(/:/g) ?? []).length > 1) return first;
  const host = first.split(':')[0];
  return host || null;
}

/** `true`, gdy cookie MUSI mieć `secure` — zawsze na produkcji; poza nią host spoza zbioru lokalnego. */
export function shouldUseSecureCookie(hostname: string | null | undefined): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  if (typeof hostname !== 'string' || hostname.trim() === '') return true;
  return !INSECURE_COOKIE_HOSTS.has(hostname.trim().toLowerCase());
}

type HeaderReader = { get: (name: string) => string | null };

/** Reguła na nagłówkach żądania: `x-forwarded-host` (tunel/proxy) przed `host`. */
export function shouldUseSecureCookieForHeaders(headers: HeaderReader): boolean {
  const host =
    hostnameFromHostHeader(headers.get('x-forwarded-host')) ??
    hostnameFromHostHeader(headers.get('host'));
  return shouldUseSecureCookie(host);
}
