import { cookies } from "next/headers";
import {
  exchangeAuthorizationCode,
  fetchSpotifyProfile,
  refreshAccessToken,
} from "./oauth";

const COOKIE_ACCESS = "spotify_access_token";
const COOKIE_REFRESH = "spotify_refresh_token";
const COOKIE_EXPIRES = "spotify_expires_at";
const COOKIE_NAME = "spotify_display_name";
const COOKIE_USER = "spotify_user_id";
const COOKIE_STATE = "spotify_oauth_state";

const cookieBase = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production",
};

export type SpotifySession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  displayName: string | null;
  userId: string | null;
};

export async function setOAuthState(state: string) {
  const jar = await cookies();
  jar.set(COOKIE_STATE, state, { ...cookieBase, maxAge: 600 });
}

export async function consumeOAuthState(
  incoming: string | null,
): Promise<boolean> {
  const jar = await cookies();
  const expected = jar.get(COOKIE_STATE)?.value;
  jar.delete(COOKIE_STATE);
  return Boolean(expected && incoming && expected === incoming);
}

export async function saveSpotifySession(input: {
  accessToken: string;
  refreshToken?: string;
  expiresIn: number;
  displayName?: string | null;
  userId?: string | null;
}) {
  const jar = await cookies();
  const expiresAt = Date.now() + input.expiresIn * 1000;

  jar.set(COOKIE_ACCESS, input.accessToken, {
    ...cookieBase,
    maxAge: 60 * 60 * 24 * 30,
  });
  jar.set(COOKIE_EXPIRES, String(expiresAt), {
    ...cookieBase,
    maxAge: 60 * 60 * 24 * 30,
  });

  if (input.refreshToken) {
    jar.set(COOKIE_REFRESH, input.refreshToken, {
      ...cookieBase,
      maxAge: 60 * 60 * 24 * 180,
    });
  }
  if (input.displayName != null) {
    jar.set(COOKIE_NAME, input.displayName, {
      ...cookieBase,
      maxAge: 60 * 60 * 24 * 180,
    });
  }
  if (input.userId != null) {
    jar.set(COOKIE_USER, input.userId, {
      ...cookieBase,
      maxAge: 60 * 60 * 24 * 180,
    });
  }
}

export async function clearSpotifySession() {
  const jar = await cookies();
  for (const name of [
    COOKIE_ACCESS,
    COOKIE_REFRESH,
    COOKIE_EXPIRES,
    COOKIE_NAME,
    COOKIE_USER,
    COOKIE_STATE,
  ]) {
    // Explicit expire so browsers drop the cookie even if delete is flaky.
    jar.set(name, "", { ...cookieBase, maxAge: 0 });
    jar.delete(name);
  }
}

export async function getSpotifySession(): Promise<SpotifySession | null> {
  const jar = await cookies();
  const accessToken = jar.get(COOKIE_ACCESS)?.value;
  const refreshToken = jar.get(COOKIE_REFRESH)?.value;
  const expiresAtRaw = jar.get(COOKIE_EXPIRES)?.value;
  const displayName = jar.get(COOKIE_NAME)?.value ?? null;
  const userId = jar.get(COOKIE_USER)?.value ?? null;

  if (!accessToken || !expiresAtRaw) {
    return null;
  }

  let expiresAt = Number(expiresAtRaw);
  let token = accessToken;
  let nextRefresh = refreshToken;

  if (Date.now() > expiresAt - 60_000) {
    if (!refreshToken) {
      await clearSpotifySession();
      return null;
    }
    try {
      const refreshed = await refreshAccessToken(refreshToken);
      token = refreshed.access_token;
      expiresAt = Date.now() + refreshed.expires_in * 1000;
      nextRefresh = refreshed.refresh_token ?? refreshToken;
      await saveSpotifySession({
        accessToken: token,
        refreshToken: nextRefresh,
        expiresIn: refreshed.expires_in,
        displayName,
        userId,
      });
    } catch {
      await clearSpotifySession();
      return null;
    }
  }

  return {
    accessToken: token,
    refreshToken: nextRefresh,
    expiresAt,
    displayName,
    userId,
  };
}

export async function completeOAuthLogin(code: string, request?: Request) {
  const tokens = await exchangeAuthorizationCode(code, request);
  const profile = await fetchSpotifyProfile(tokens.access_token);
  await saveSpotifySession({
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    expiresIn: tokens.expires_in,
    displayName: profile.display_name,
    userId: profile.id,
  });
  return profile;
}

export async function getPublicAuthStatus(): Promise<{
  authenticated: boolean;
  displayName: string | null;
  userId: string | null;
}> {
  const session = await getSpotifySession();
  if (!session) {
    return { authenticated: false, displayName: null, userId: null };
  }
  return {
    authenticated: true,
    displayName: session.displayName,
    userId: session.userId,
  };
}
