import { assertCsrfToken } from "./csrf";

const KNOWN_APP_HOSTS = new Set([
  "olive-valley-368c.apps.grok.bot",
  "127.0.0.1:3456",
  "localhost:3456",
  "127.0.0.1:3001",
  "localhost:3001",
]);

/** Match any *.workers.dev host for this Worker (set after first deploy too). */
function isWorkersDevHost(host: string): boolean {
  const bare = host.toLowerCase().split(":")[0] ?? "";
  return bare.endsWith(".workers.dev");
}

function normalizeHost(host: string): string {
  return host.trim().toLowerCase();
}

/** Hosts that may legitimately serve this app for this request. */
export function trustedRequestHosts(request: Request): Set<string> {
  const hosts = new Set<string>(KNOWN_APP_HOSTS);

  const host = request.headers.get("host");
  if (host) {
    const n = normalizeHost(host);
    hosts.add(n);
    if (isWorkersDevHost(n)) hosts.add(n);
  }

  const forwarded = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  if (forwarded) {
    const n = normalizeHost(forwarded);
    if (
      KNOWN_APP_HOSTS.has(n) ||
      KNOWN_APP_HOSTS.has(n.split(":")[0]!) ||
      isWorkersDevHost(n)
    ) {
      hosts.add(n);
    }
  }

  try {
    hosts.add(normalizeHost(new URL(request.url).host));
  } catch {
    // ignore
  }

  return hosts;
}

function hostAllowed(candidateHost: string, trusted: Set<string>): boolean {
  const n = normalizeHost(candidateHost);
  if (trusted.has(n)) return true;
  if (isWorkersDevHost(n)) return true;
  const bare = n.split(":")[0]!;
  for (const t of trusted) {
    if (t === n || t.split(":")[0] === bare) return true;
  }
  return false;
}

/**
 * CSRF-safe check for state-changing requests from our own pages.
 * Requires a double-submit CSRF cookie+header; Origin alone is never enough.
 */
export async function isSameOriginRequest(request: Request): Promise<boolean> {
  if (!(await assertCsrfToken(request))) return false;

  const site = request.headers.get("sec-fetch-site");
  if (site === "cross-site") return false;

  const trusted = trustedRequestHosts(request);
  const origin = request.headers.get("origin");
  if (origin) {
    try {
      if (!hostAllowed(new URL(origin).host, trusted)) return false;
    } catch {
      return false;
    }
  } else {
    const referer = request.headers.get("referer");
    if (!referer) return false;
    try {
      if (!hostAllowed(new URL(referer).host, trusted)) return false;
    } catch {
      return false;
    }
  }

  return true;
}
