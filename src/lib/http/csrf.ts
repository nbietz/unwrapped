import { randomHex, sha256Hex } from "./web-crypto";

export const CSRF_COOKIE = "unwrapped_csrf";
export const CSRF_HEADER = "x-csrf-token";

export function createCsrfToken(): string {
  return randomHex(24);
}

export function readCookieValue(
  cookieHeader: string | null,
  name: string,
): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const [rawKey, ...rest] = part.trim().split("=");
    if (rawKey === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return rest.join("=");
      }
    }
  }
  return null;
}

/**
 * Double-submit CSRF: require header token === cookie token.
 * SameSite=Lax cookies are not sent on cross-site POSTs, so forging Origin alone fails.
 */
export async function assertCsrfToken(request: Request): Promise<boolean> {
  const cookieToken = readCookieValue(
    request.headers.get("cookie"),
    CSRF_COOKIE,
  );
  const headerToken = request.headers.get(CSRF_HEADER);
  if (!cookieToken || !headerToken) return false;
  if (cookieToken.length < 16 || headerToken.length < 16) return false;

  const a = await sha256Hex(cookieToken);
  const b = await sha256Hex(headerToken);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
