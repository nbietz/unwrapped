/** Browser helper: attach CSRF double-submit header for same-origin POSTs. */

export function readCsrfToken(): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(/(?:^|; )unwrapped_csrf=([^;]*)/);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export function sameOriginInit(extra?: RequestInit): RequestInit {
  const csrf = readCsrfToken();
  const headers = new Headers(extra?.headers);
  if (csrf) headers.set("x-csrf-token", csrf);
  return {
    ...extra,
    credentials: "same-origin",
    headers,
  };
}
