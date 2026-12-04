import { NextResponse } from "next/server";
import { getSpotifyRedirectUri } from "@/lib/spotify/oauth";
import {
  completeOAuthLogin,
  consumeOAuthState,
} from "@/lib/spotify/session";

/** Safe allowlist of oauth result codes — never put stack/API bodies in the query. */
const SAFE_REASONS = new Set([
  "invalid_state",
  "missing_code",
  "token_exchange_failed",
  "access_denied",
]);

function redirectHome(request: Request, query: Record<string, string>) {
  // Stay on the same host that handled the callback (no open redirect).
  const configured = new URL(getSpotifyRedirectUri(request));
  const url = new URL("/", `${configured.protocol}//${configured.host}`);
  for (const [key, value] of Object.entries(query)) {
    url.searchParams.set(key, value);
  }
  return NextResponse.redirect(url);
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const error = searchParams.get("error");
  const code = searchParams.get("code");
  const state = searchParams.get("state");

  if (error) {
    const reason = SAFE_REASONS.has(error) ? error : "access_denied";
    return redirectHome(request, { spotify: "denied", reason });
  }

  const stateOk = await consumeOAuthState(state);
  if (!stateOk) {
    return redirectHome(request, { spotify: "error", reason: "invalid_state" });
  }

  if (!code) {
    return redirectHome(request, { spotify: "error", reason: "missing_code" });
  }

  try {
    await completeOAuthLogin(code, request);
    return redirectHome(request, { spotify: "connected" });
  } catch {
    return redirectHome(request, {
      spotify: "error",
      reason: "token_exchange_failed",
    });
  }
}
