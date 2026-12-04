import type { SpotifyPlaylistTrack } from "@/lib/spotify/fetch-playlist";
import { readAlbumCache, writeAlbumCache } from "./cache";

export type SpotifyRightsMeta = {
  isrc?: string;
  pLine?: string;
  cLine?: string;
  albumId?: string;
  label?: string;
};

export type SpotifyMetaResult = {
  meta: Map<string, SpotifyRightsMeta>;
  /** Non-fatal issues (e.g. HTTP failures) for diagnostics. */
  warnings: string[];
  /** Albums successfully fetched (or served from D1) this call. */
  albumsFetched: number;
  /** Distinct albums that still need a network lookup. */
  albumsRemaining: number;
  /** Album ids not yet resolved this call (still need follow-up enrich). */
  pendingAlbumIds: string[];
};

function extractPLine(
  copyrights?: Array<{ text?: string; type?: string }>,
): { pLine?: string; cLine?: string } {
  if (!copyrights?.length) return {};
  const p = copyrights.find((c) => c.type === "P");
  const c = copyrights.find((c) => c.type === "C");
  return {
    pLine: p?.text,
    cLine: c?.text,
  };
}

/** Strip leading ℗/© markers and year prefixes for a cleaner master-owner name. */
export function masterOwnerFromPLine(pLine?: string): string | undefined {
  if (!pLine) return undefined;
  return (
    pLine
      .replace(/^[℗©]\s*/u, "")
      .replace(/^\(P\)\s*/i, "")
      .replace(/^(?:19|20)\d{2}\s+/u, "")
      .trim() || undefined
  );
}

export function masterOwnerFromMeta(
  meta?: SpotifyRightsMeta,
  fallbackLabel?: string,
): string | undefined {
  if (!meta) return fallbackLabel;
  return (
    masterOwnerFromPLine(meta.pLine) ??
    meta.label ??
    fallbackLabel
  );
}

/**
 * Spotify Development Mode (Feb 2026+) removed batch `GET /albums?ids=` and
 * `GET /tracks?ids=` (they return 403). Use single-resource endpoints instead.
 * The Album `label` field was also removed in Dev Mode — prefer copyrights.
 *
 * Workers Free: cap network album fetches per request; D1 album_cache fills
 * the rest across enrich polls.
 */
export const DEFAULT_SPOTIFY_ALBUM_FETCHES = Number(
  process.env.MAX_SPOTIFY_ALBUM_FETCHES ?? "8",
);

export const DEFAULT_SPOTIFY_TRACK_FETCHES = Number(
  process.env.MAX_SPOTIFY_TRACK_FETCHES ?? "3",
);

type AlbumPayload = {
  pLine?: string;
  cLine?: string;
  label?: string;
  lookedUp: true;
};

function albumUrl(albumId: string, market?: string): string {
  const base = `https://api.spotify.com/v1/albums/${encodeURIComponent(albumId)}`;
  // market=from_token only works with a user access token; omit for app tokens.
  if (market) return `${base}?market=${encodeURIComponent(market)}`;
  return base;
}

function trackUrl(trackId: string, market?: string): string {
  const base = `https://api.spotify.com/v1/tracks/${encodeURIComponent(trackId)}`;
  if (market) return `${base}?market=${encodeURIComponent(market)}`;
  return base;
}

async function fetchAlbumOnce(
  albumId: string,
  accessToken: string,
  market?: string,
): Promise<{ ok: boolean; meta?: AlbumPayload; status?: number }> {
  const cached = await readAlbumCache(albumId);
  if (cached) {
    return { ok: true, meta: { ...cached, lookedUp: true } };
  }

  try {
    const res = await fetch(albumUrl(albumId, market), {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as {
      id?: string;
      label?: string;
      copyrights?: Array<{ text?: string; type?: string }>;
    };
    const lines = extractPLine(data.copyrights);
    const meta: AlbumPayload = {
      ...lines,
      // Dev Mode removed `label` — keep if Extended Quota still returns it.
      label: data.label,
      lookedUp: true,
    };
    await writeAlbumCache(albumId, meta);
    return { ok: true, meta };
  } catch {
    return { ok: false };
  }
}

async function fetchTrackOnce(
  trackId: string,
  accessToken: string,
  market?: string,
): Promise<{
  ok: boolean;
  isrc?: string;
  albumId?: string;
  status?: number;
}> {
  try {
    const res = await fetch(trackUrl(trackId, market), {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = (await res.json()) as {
      id?: string;
      external_ids?: { isrc?: string };
      album?: { id?: string };
    };
    return {
      ok: true,
      isrc: data.external_ids?.isrc,
      albumId: data.album?.id,
    };
  } catch {
    return { ok: false };
  }
}

/**
 * Enrich tracks with ISRC + album P-line / label using Spotify single-resource
 * endpoints (Dev Mode compatible). Caps network fetches for Workers Free.
 */
export async function enrichSpotifyRightsMeta(
  tracks: SpotifyPlaylistTrack[],
  accessToken: string,
  options?: {
    maxAlbumFetches?: number;
    maxTrackFetches?: number;
    /** Prefer these album ids when budgeting network fetches. */
    preferAlbumIds?: string[];
    /**
     * Use `from_token` only with a user OAuth token. App (client-credentials)
     * tokens must omit market or Spotify returns 400.
     */
    useUserMarket?: boolean;
  },
): Promise<SpotifyMetaResult> {
  const out = new Map<string, SpotifyRightsMeta>();
  const warnings: string[] = [];
  const maxAlbumFetches =
    options?.maxAlbumFetches ?? DEFAULT_SPOTIFY_ALBUM_FETCHES;
  const maxTrackFetches =
    options?.maxTrackFetches ?? DEFAULT_SPOTIFY_TRACK_FETCHES;
  const market = options?.useUserMarket ? "from_token" : undefined;

  for (const track of tracks) {
    out.set(track.id, {
      isrc: track.isrc,
      label: track.label,
      albumId: track.albumId,
      pLine: track.pLine,
    });
  }

  // Fill missing albumId / ISRC via individual track fetches (not batch).
  const needTrackFetch = tracks
    .filter((t) => !t.isrc || !t.albumId)
    .map((t) => t.id);
  let trackFetches = 0;
  for (const trackId of needTrackFetch) {
    if (trackFetches >= maxTrackFetches) break;
    trackFetches += 1;
    const result = await fetchTrackOnce(trackId, accessToken, market);
    if (!result.ok) {
      warnings.push(
        `Spotify /tracks/${trackId} failed (${result.status ?? "network"})`,
      );
      continue;
    }
    const prev = out.get(trackId) ?? {};
    out.set(trackId, {
      ...prev,
      isrc: result.isrc ?? prev.isrc,
      albumId: result.albumId ?? prev.albumId,
    });
  }
  if (needTrackFetch.length > trackFetches) {
    warnings.push(
      `Spotify track meta deferred: ${needTrackFetch.length - trackFetches} remaining (Free cap ${maxTrackFetches}/request)`,
    );
  }

  // Resolve album P-lines for tracks still missing master signals.
  const albumIdsNeeded = new Set<string>();
  for (const [trackId, meta] of out) {
    const albumId = meta.albumId;
    if (!albumId) continue;
    if (meta.pLine || meta.label) continue;
    // Only queue albums for tracks that still need a master.
    const track = tracks.find((t) => t.id === trackId);
    if (track?.pLine || track?.label) continue;
    albumIdsNeeded.add(albumId);
  }

  // Warm from D1 first (no subrequests).
  const albumMeta = new Map<string, AlbumPayload>();
  const needNetwork: string[] = [];
  for (const albumId of albumIdsNeeded) {
    const cached = await readAlbumCache(albumId);
    if (cached) {
      albumMeta.set(albumId, { ...cached, lookedUp: true });
    } else {
      needNetwork.push(albumId);
    }
  }

  // Prefer albums for the caller's priority list (missing-master batch).
  const prefer = new Set(options?.preferAlbumIds ?? []);
  needNetwork.sort((a, b) => {
    const ap = prefer.has(a) ? 0 : 1;
    const bp = prefer.has(b) ? 0 : 1;
    return ap - bp;
  });

  let albumsFetched = albumMeta.size;
  const toFetch = needNetwork.slice(0, Math.max(0, maxAlbumFetches));
  const pendingAlbumIds = needNetwork.slice(toFetch.length);
  const albumsRemaining = pendingAlbumIds.length;

  // Sequential fetches stay kinder to Free CPU; still few enough for latency.
  for (const albumId of toFetch) {
    const result = await fetchAlbumOnce(albumId, accessToken, market);
    if (!result.ok || !result.meta) {
      warnings.push(
        `Spotify /albums/${albumId} failed (${result.status ?? "network"})`,
      );
      // Cache a negative lookup so we don't burn Free budget forever.
      if (result.status === 404 || result.status === 403) {
        const empty: AlbumPayload = { lookedUp: true };
        await writeAlbumCache(albumId, empty);
        albumMeta.set(albumId, empty);
        albumsFetched += 1;
      } else {
        // Transient failure — retry on a later enrich poll.
        pendingAlbumIds.push(albumId);
      }
      continue;
    }
    albumMeta.set(albumId, result.meta);
    albumsFetched += 1;
  }

  for (const [trackId, meta] of out) {
    if (!meta.albumId) continue;
    const album = albumMeta.get(meta.albumId);
    if (!album) continue;
    out.set(trackId, {
      ...meta,
      pLine: album.pLine ?? meta.pLine,
      cLine: album.cLine ?? meta.cLine,
      label: album.label ?? meta.label,
    });
  }

  const withMasterSignal = [...out.values()].filter(
    (m) => m.label || m.pLine,
  ).length;
  if (tracks.length && withMasterSignal === 0 && toFetch.length > 0) {
    warnings.push(
      "Spotify album meta returned no P-lines — Dev Mode removed album.label; copyrights may also be empty for these releases",
    );
  }
  if (albumsRemaining > 0 || pendingAlbumIds.length > albumsRemaining) {
    warnings.push(
      `Spotify album meta deferred: ${pendingAlbumIds.length} albums remaining (Free cap ${maxAlbumFetches}/request)`,
    );
  }

  return {
    meta: out,
    warnings,
    albumsFetched,
    albumsRemaining: pendingAlbumIds.length,
    pendingAlbumIds: [...new Set(pendingAlbumIds)],
  };
}
