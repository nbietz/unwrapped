import { NextResponse } from "next/server";
import {
  buildAuthorizeUrl,
  createOAuthState,
} from "@/lib/spotify/oauth";
import { setOAuthState } from "@/lib/spotify/session";
import { hasSpotifyCredentials } from "@/lib/spotify/client";
import { toPublicError, PublicErrorCode } from "@/lib/http/errors";

export async function GET(request: Request) {
  try {
    if (!hasSpotifyCredentials()) {
      return NextResponse.json(
        {
          code: PublicErrorCode.SPOTIFY_CONFIG,
          error:
            "Spotify isn’t configured on this server. Try sample Wrapped, or ask the admin to add credentials.",
        },
        { status: 500 },
      );
    }
    const state = createOAuthState();
    await setOAuthState(state);
    const url = buildAuthorizeUrl(state, request);
    return NextResponse.redirect(url);
  } catch (error) {
    const pub = toPublicError(error);
    return NextResponse.json(
      { code: pub.code, error: pub.error },
      { status: pub.status },
    );
  }
}
