import type { SpotifyPlaylistResult, SpotifyPlaylistTrack } from "./fetch-playlist";
import { AppError, PublicErrorCode } from "@/lib/http/errors";

type SpotifyApiTrack = {
  id: string;
  name: string;
  duration_ms: number;
  type?: string;
  external_urls?: { spotify?: string };
  external_ids?: { isrc?: string };
  artists: { name: string }[];
  album?: {
    id?: string;
    name?: string;
    images?: { url: string }[];
    label?: string;
  };
};

function mapTrack(track: SpotifyApiTrack): SpotifyPlaylistTrack | null {
  if (!track?.id || track.type === "episode") return null;
  return {
    id: track.id,
    name: track.name,
    artists: (track.artists ?? []).map((a) => a.name),
    album: track.album?.name,
    albumId: track.album?.id,
    durationMs: track.duration_ms,
    imageUrl: track.album?.images?.[0]?.url,
    externalUrl: track.external_urls?.spotify,
    isrc: track.external_ids?.isrc,
    label: track.album?.label,
  };
}

/**
 * Fallback when Spotify-generated Wrapped playlists aren't readable.
 * Uses medium_term (~6 months) as a Wrapped-adjacent proxy — not calendar-year Wrapped.
 */
export async function fetchUserTopTracks(
  accessToken: string,
  options?: { limit?: number; timeRange?: "short_term" | "medium_term" | "long_term" },
): Promise<SpotifyPlaylistResult> {
  const limit = options?.limit ?? 50;
  const timeRange = options?.timeRange ?? "medium_term";

  const res = await fetch(
    `https://api.spotify.com/v1/me/top/tracks?limit=${limit}&time_range=${timeRange}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    },
  );

  if (!res.ok) {
    throw new AppError(PublicErrorCode.SPOTIFY_TOP_TRACKS_FAILED, 502);
  }

  const data = (await res.json()) as { items?: SpotifyApiTrack[] };
  const tracks = (data.items ?? [])
    .map(mapTrack)
    .filter((t): t is SpotifyPlaylistTrack => Boolean(t));

  if (!tracks.length) {
    throw new AppError(PublicErrorCode.SPOTIFY_TOP_TRACKS_FAILED, 422);
  }

  return {
    id: `me-top-tracks-${timeRange}`,
    name: `Your top tracks (${timeRange.replace("_", " ")})`,
    externalUrl: "https://open.spotify.com/collection/tracks",
    tracks,
  };
}
