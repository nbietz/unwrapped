import { AppError, PublicErrorCode } from "@/lib/http/errors";

export type SpotifyPlaylistTrack = {
  id: string;
  name: string;
  artists: string[];
  album?: string;
  albumId?: string;
  durationMs: number;
  imageUrl?: string;
  externalUrl?: string;
  isrc?: string;
  label?: string;
  /** Album ℗ line when already known (enrichment re-entry). */
  pLine?: string;
};

export type SpotifyPlaylistResult = {
  id: string;
  name: string;
  externalUrl: string;
  tracks: SpotifyPlaylistTrack[];
};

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

type PlaylistItemsResponse = {
  items: Array<{
    track?: SpotifyApiTrack | null;
    item?: SpotifyApiTrack | null;
  }>;
  next: string | null;
};

/** Hard cap on playlist tracks to bound outbound Spotify / rights / AI work. */
export const MAX_PLAYLIST_TRACKS = 100;

/** Only follow Spotify API pagination links — never attacker-controlled hosts. */
export function isAllowedSpotifyApiUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && u.hostname === "api.spotify.com";
  } catch {
    return false;
  }
}

/**
 * Spotify-generated / editorial playlists (Wrapped Top Songs, Daily Mix, etc.)
 * use IDs starting with 37i9dQZEVX and are often unreadable to third-party apps
 * in Development Mode.
 */
export function isSpotifyGeneratedPlaylistId(playlistId: string): boolean {
  return playlistId.startsWith("37i9dQZEVX");
}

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
 * Fetch playlist metadata + items using a **user** access token.
 * Spotify requires the signed-in user to own or collaborate on the playlist.
 */
export async function fetchSpotifyPlaylist(
  playlistId: string,
  accessToken: string,
): Promise<SpotifyPlaylistResult> {
  if (isSpotifyGeneratedPlaylistId(playlistId)) {
    throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_BLOCKED, 422);
  }

  const playlistRes = await fetch(
    `https://api.spotify.com/v1/playlists/${playlistId}?fields=id,name,external_urls`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    },
  );

  if (!playlistRes.ok) {
    if (playlistRes.status === 401 || playlistRes.status === 403) {
      throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_DENIED, 403);
    }
    if (playlistRes.status === 404) {
      throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_DENIED, 404);
    }
    throw new AppError(PublicErrorCode.INGEST_FAILED, 502);
  }

  const playlist = (await playlistRes.json()) as {
    id: string;
    name: string;
    external_urls?: { spotify?: string };
  };

  const tracks: SpotifyPlaylistTrack[] = [];

  // Prefer /items (current). Fall back to deprecated /tracks if needed.
  const endpoints = [
    `https://api.spotify.com/v1/playlists/${playlistId}/items?limit=50&additional_types=track`,
    `https://api.spotify.com/v1/playlists/${playlistId}/tracks?limit=50&additional_types=track`,
  ];

  let nextUrl: string | null = endpoints[0];
  let usedFallback = false;
  let pageAttempts = 0;

  while (nextUrl) {
    pageAttempts += 1;
    if (pageAttempts > 40) {
      throw new AppError(PublicErrorCode.INGEST_FAILED, 502);
    }
    if (!isAllowedSpotifyApiUrl(nextUrl)) {
      throw new AppError(PublicErrorCode.INGEST_FAILED, 502);
    }

    const pageRes = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });

    if (!pageRes.ok) {
      if (
        !usedFallback &&
        nextUrl.includes("/items") &&
        (pageRes.status === 404 || pageRes.status === 403)
      ) {
        usedFallback = true;
        nextUrl = endpoints[1];
        continue;
      }
      if (pageRes.status === 401 || pageRes.status === 403) {
        throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_DENIED, 403);
      }
      throw new AppError(PublicErrorCode.INGEST_FAILED, 502);
    }

    const page = (await pageRes.json()) as PlaylistItemsResponse;
    for (const entry of page.items ?? []) {
      if (tracks.length >= MAX_PLAYLIST_TRACKS) break;
      const raw = entry.track ?? entry.item ?? null;
      if (!raw) continue;
      const mapped = mapTrack(raw);
      if (mapped) tracks.push(mapped);
    }
    if (tracks.length >= MAX_PLAYLIST_TRACKS) {
      nextUrl = null;
    } else if (page.next && isAllowedSpotifyApiUrl(page.next)) {
      nextUrl = page.next;
    } else {
      nextUrl = null;
    }
  }

  if (tracks.length === 0) {
    throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_EMPTY, 422);
  }

  return {
    id: playlist.id,
    name: playlist.name,
    externalUrl:
      playlist.external_urls?.spotify ??
      `https://open.spotify.com/playlist/${playlist.id}`,
    tracks,
  };
}
