import { hasSpotifyCredentials } from "./client";
import { randomHex, sha256HexSyncFallback } from "@/lib/http/web-crypto";

export const SPOTIFY_SCOPES = [
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-top-read",
].join(" ");

const LOCAL_DEFAULT_REDIRECT =
  "http://127.0.0.1:3456/api/auth/callback";

/** Cursor-hosted app (kept for dual-host allowlist during cutover). */
const GROK_BOT_REDIRECT =
  "https://olive-valley-368c.apps.grok.bot/api/auth/callback";

function isLocalHost(host: string): boolean {
  const h = host.toLowerCase();
  return (
    h.startsWith("127.0.0.1") ||
    h.startsWith("localhost") ||
    h.startsWith("[::1]")
  );
}

function isWorkersDevHost(host: string): boolean {
  const bare = host.toLowerCase().split(":")[0] ?? "";
  return bare.endsWith(".workers.dev");
}

function allowedRedirectUris(): string[] {
  const fromEnv = process.env.SPOTIFY_REDIRECT_URI?.trim();
  const uris = [LOCAL_DEFAULT_REDIRECT, GROK_BOT_REDIRECT];
  if (fromEnv) uris.push(fromEnv);
  return [...new Set(uris)];
}

function redirectForHost(host: string): string | null {
  const normalized = host.toLowerCase().split(":")[0] ?? host;
  const full = host.toLowerCase();

  // Dynamic workers.dev host — always derive from request host.
  if (isWorkersDevHost(full) || isWorkersDevHost(normalized)) {
    return `https://${normalized}/api/auth/callback`;
  }

  for (const uri of allowedRedirectUris()) {
    try {
      const u = new URL(uri);
      if (
        u.hostname.toLowerCase() === normalized ||
        u.host.toLowerCase() === full
      ) {
        return `${u.protocol}//${u.host}/api/auth/callback`;
      }
    } catch {
      // skip invalid
    }
  }
  return null;
}

/**
 * Resolve the OAuth redirect URI for this request from an allowlist only.
 * workers.dev hosts are derived from the request host; never trust arbitrary
 * client X-Forwarded-Host unless it matches allowlist / workers.dev.
 */
export function getSpotifyRedirectUri(request?: Request): string {
  if (request) {
    const candidates: string[] = [];
    try {
      candidates.push(new URL(request.url).host);
    } catch {
      // ignore
    }
    const forwardedHost = request.headers
      .get("x-forwarded-host")
      ?.split(",")[0]
      ?.trim();
    if (forwardedHost) {
      const n = forwardedHost.toLowerCase();
      if (
        isWorkersDevHost(n) ||
        allowedRedirectUris().some((uri) => {
          try {
            return new URL(uri).host.toLowerCase() === n;
          } catch {
            return false;
          }
        })
      ) {
        candidates.push(forwardedHost);
      }
    }

    for (const host of candidates) {
      const matched = redirectForHost(host);
      if (matched) return matched;
    }

    const primary = candidates[0];
    if (primary && isLocalHost(primary)) {
      return process.env.SPOTIFY_REDIRECT_URI?.trim() || LOCAL_DEFAULT_REDIRECT;
    }
  }

  if (process.env.NODE_ENV === "production") {
    const envUri = process.env.SPOTIFY_REDIRECT_URI?.trim();
    if (envUri) {
      try {
        if (!isLocalHost(new URL(envUri).host)) return envUri;
      } catch {
        // ignore
      }
    }
    return GROK_BOT_REDIRECT;
  }

  return process.env.SPOTIFY_REDIRECT_URI?.trim() || LOCAL_DEFAULT_REDIRECT;
}

export function createOAuthState(): string {
  return randomHex(16);
}

export function buildAuthorizeUrl(state: string, request?: Request): string {
  if (!hasSpotifyCredentials()) {
    throw new Error("Missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET");
  }

  const params = new URLSearchParams({
    response_type: "code",
    client_id: process.env.SPOTIFY_CLIENT_ID!,
    scope: SPOTIFY_SCOPES,
    redirect_uri: getSpotifyRedirectUri(request),
    state,
    show_dialog: "false",
  });

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

type TokenResponse = {
  access_token: string;
  token_type: string;
  scope?: string;
  expires_in: number;
  refresh_token?: string;
};

function basicAuthHeader(id: string, secret: string): string {
  const raw = `${id}:${secret}`;
  // btoa is available in Workers and modern Node.
  return `Basic ${btoa(raw)}`;
}

async function tokenRequest(body: URLSearchParams): Promise<TokenResponse> {
  if (!hasSpotifyCredentials()) {
    throw new Error("Missing SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET");
  }

  const res = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: {
      Authorization: basicAuthHeader(
        process.env.SPOTIFY_CLIENT_ID!,
        process.env.SPOTIFY_CLIENT_SECRET!,
      ),
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
    cache: "no-store",
  });

  if (!res.ok) {
    throw new Error(`Spotify token exchange failed (${res.status})`);
  }

  return (await res.json()) as TokenResponse;
}

export async function exchangeAuthorizationCode(
  code: string,
  request?: Request,
): Promise<TokenResponse> {
  return tokenRequest(
    new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: getSpotifyRedirectUri(request),
    }),
  );
}

export async function refreshAccessToken(
  refreshToken: string,
): Promise<TokenResponse> {
  return tokenRequest(
    new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
    }),
  );
}

export async function fetchSpotifyProfile(accessToken: string): Promise<{
  id: string;
  display_name: string | null;
}> {
  const res = await fetch("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Failed to load Spotify profile (${res.status})`);
  }
  const data = (await res.json()) as {
    id: string;
    display_name: string | null;
  };
  return data;
}

/** Stable fingerprint for logs — never the raw token. */
export function tokenFingerprint(token: string): string {
  return sha256HexSyncFallback(token).slice(0, 8);
}
