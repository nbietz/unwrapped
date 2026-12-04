import { NextResponse } from "next/server";
import { getPublicAuthStatus } from "@/lib/spotify/session";
import { hasSpotifyCredentials } from "@/lib/spotify/client";
import { getSpotifyRedirectUri, SPOTIFY_SCOPES } from "@/lib/spotify/oauth";

export async function GET() {
  const status = await getPublicAuthStatus();
  return NextResponse.json({
    ...status,
    credentialsConfigured: hasSpotifyCredentials(),
    redirectUri: getSpotifyRedirectUri(),
    scopes: SPOTIFY_SCOPES.split(" "),
  });
}
