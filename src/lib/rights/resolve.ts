import { readIsrcCache, writeIsrcCache } from "./cache";
import {
  DEFAULT_CREDITS_FM_LOOKUPS,
  lookupCreditsFmByIsrc,
  needsCreditsFmLookup,
} from "./credits-fm";
import { lookupByIsrc } from "./musicbrainz";
import { hasMlcCredentials, lookupMlcByIsrc } from "./mlc";
import { SAMPLE_RIGHTS_BY_TRACK_ID } from "./sample";
import {
  DEFAULT_SPOTIFY_ALBUM_FETCHES,
  DEFAULT_SPOTIFY_TRACK_FETCHES,
  enrichSpotifyRightsMeta,
  masterOwnerFromMeta,
  masterOwnerFromPLine,
  type SpotifyRightsMeta,
} from "./spotify-meta";
import type { TrackRightsResolution } from "./types";
import type { SpotifyPlaylistTrack } from "@/lib/spotify/fetch-playlist";

/**
 * Workers Free: ~50 external subrequests/request.
 * Default batch size for MusicBrainz/MLC lookups per request.
 * Spotify album meta uses individual GET /albums/{id} (Dev Mode removed batch).
 * Credits.fm is a separate small batch after MB leaves publishing unmatched.
 */
export const DEFAULT_RIGHTS_LOOKUP_BATCH = Number(
  process.env.MAX_NETWORK_RIGHTS_LOOKUPS ?? "3",
);

function localOnlyResolution(
  track: SpotifyPlaylistTrack,
  meta: SpotifyRightsMeta | undefined,
  extraNotes: string[] = [],
  pending = false,
): TrackRightsResolution {
  const pLine = meta?.pLine ?? track.pLine;
  const masterOwner = masterOwnerFromMeta(meta, track.label);
  return {
    isrc: meta?.isrc ?? track.isrc,
    masterOwner,
    pLine,
    iswcs: [],
    writers: [],
    publishers: [],
    publishingSource: "none",
    cacheHit: false,
    matchStatus: pending ? "pending" : masterOwner ? "matched" : "unmatched",
    notes: extraNotes,
  };
}

export type ResolveRightsResult = {
  results: Map<string, TrackRightsResolution>;
  pendingTrackIds: string[];
  lookupsUsed: number;
  creditsFmLookupsUsed: number;
  spotifyMetaApplied: boolean;
  spotifyWarnings: string[];
  albumsRemaining: number;
  /** Spotify album/track fields to persist onto WrappedTrack (albumId, etc.). */
  trackMeta: Map<
    string,
    { albumId?: string; pLine?: string; label?: string; isrc?: string }
  >;
};

async function resolveOneNetwork(
  track: SpotifyPlaylistTrack,
  isrc: string,
  meta: SpotifyRightsMeta | undefined,
): Promise<TrackRightsResolution> {
  const notes: string[] = [];
  const pLine = meta?.pLine ?? track.pLine;
  const resolution: TrackRightsResolution = {
    isrc,
    pLine,
    masterOwner: masterOwnerFromMeta(meta, track.label),
    iswcs: [],
    writers: [],
    publishers: [],
    publishingSource: "none",
    cacheHit: false,
    matchStatus: "unmatched",
    notes,
  };

  try {
    const mb = await lookupByIsrc(isrc);
    if (!mb) {
      notes.push("MusicBrainz: ISRC not found");
    } else {
      resolution.musicBrainzRecordingId = mb.recordingId;
      resolution.iswcs = mb.iswcs;
      resolution.writers = mb.writers;
      if (!resolution.masterOwner && mb.pLineLabels.length) {
        resolution.masterOwner = mb.pLineLabels.join(" / ");
      }
      if (mb.publishers.length) {
        resolution.publishers = mb.publishers.map((name) => ({ name }));
      }
    }
  } catch (err) {
    notes.push(
      `MusicBrainz error: ${err instanceof Error ? err.message : "unknown"}`,
    );
  }

  if (hasMlcCredentials()) {
    try {
      const mlc = await lookupMlcByIsrc(isrc);
      if (mlc) {
        resolution.mlcSongCode = mlc.mlcSongCode;
        if (mlc.writers.length) {
          resolution.writers = mlc.writers.map((w) => w.name);
        }
        if (mlc.publishers.length) {
          resolution.publishers = mlc.publishers.map((p) => ({
            name: p.name,
            collectionShare: p.collectionShare,
          }));
          resolution.publishingSource = "mlc";
        }
      } else {
        notes.push("MLC: no recording/work match for ISRC");
      }
    } catch (err) {
      notes.push(
        `MLC error: ${err instanceof Error ? err.message : "unknown"}`,
      );
    }
  }

  if (resolution.publishingSource !== "mlc") {
    if (resolution.writers.length) {
      resolution.publishingSource = "musicbrainz_even";
      notes.push(
        "Publishing split evenly across MusicBrainz writers (no MLC collectionShare)",
      );
    } else {
      resolution.publishingSource = "none";
    }
  }

  // Credits.fm is applied in a separate Free-tier pass (applyCreditsFmPass)
  // so MB multi-request work and Credits.fm 1-req lookups share the budget cleanly.

  const matched =
    resolution.publishingSource !== "none" || Boolean(resolution.masterOwner);
  resolution.matchStatus = matched ? "matched" : "unmatched";
  resolution.notes = notes;
  await writeIsrcCache(isrc, resolution);
  return resolution;
}

function applyCreditsResult(
  resolution: TrackRightsResolution,
  credits: Awaited<ReturnType<typeof lookupCreditsFmByIsrc>>,
): TrackRightsResolution {
  const notes = [...(resolution.notes ?? [])].filter(
    (n) => !n.startsWith("Credits.fm"),
  );

  if (credits.empty || !credits.writers.length) {
    notes.push("Credits.fm: no songwriters for ISRC");
    const matched =
      resolution.publishingSource !== "none" || Boolean(resolution.masterOwner);
    return {
      ...resolution,
      matchStatus: matched ? "matched" : "unmatched",
      notes,
    };
  }

  const writers = credits.writers.map((w) => w.name);
  const publishers = credits.publishers.map((p) => ({ name: p.name }));
  const writerDetail = credits.writers
    .map((w) => {
      const bits = [w.name];
      if (w.role) bits.push(w.role);
      if (w.ipi) bits.push(`IPI ${w.ipi}`);
      return bits.join(" · ");
    })
    .join("; ");

  notes.push(
    `Credits.fm writers: ${writerDetail}`,
    "Publishing split evenly across Credits.fm writers (ownership shares unknown)",
  );

  const next: TrackRightsResolution = {
    ...resolution,
    writers,
    publishers,
    publishingSource: "credits_fm_even",
    iswcs: credits.iswc
      ? [...new Set([...(resolution.iswcs ?? []), credits.iswc])]
      : resolution.iswcs,
    mlcSongCode: resolution.mlcSongCode ?? credits.mlcSongCode,
    matchStatus: "matched",
    notes,
    cacheHit: false,
  };
  return next;
}

/**
 * Second-pass publishing: Credits.fm for tracks still unmatched after MB/MLC.
 * Caps lookups per invocation for Workers Free (+ optional CREDITS_FM_API_KEY).
 */
async function applyCreditsFmPass(
  results: Map<string, TrackRightsResolution>,
  pendingTrackIds: string[],
  maxLookups: number,
): Promise<{ lookupsUsed: number; pendingTrackIds: string[] }> {
  let used = 0;
  const pending = [...pendingTrackIds];

  for (const [trackId, resolution] of results) {
    if (!needsCreditsFmLookup(resolution)) continue;
    const isrc = resolution.isrc?.toUpperCase();
    if (!isrc) continue;

    if (used >= maxLookups) {
      if (!pending.includes(trackId)) pending.push(trackId);
      results.set(trackId, {
        ...resolution,
        matchStatus: "pending",
        notes: [
          ...(resolution.notes ?? []).filter(
            (n) => !n.includes("Credits.fm queued"),
          ),
          "Credits.fm queued — enriching in follow-up batches",
        ],
      });
      continue;
    }

    used += 1;
    try {
      const credits = await lookupCreditsFmByIsrc(isrc);
      const next = applyCreditsResult(resolution, credits);
      results.set(trackId, next);
      await writeIsrcCache(isrc, { ...next, cacheHit: false });
      // Drop from pending if Credits.fm finished (hit or definitive miss).
      const idx = pending.indexOf(trackId);
      if (idx >= 0 && next.matchStatus !== "pending") {
        pending.splice(idx, 1);
      }
    } catch (err) {
      const rateLimited =
        Boolean((err as { rateLimited?: boolean })?.rateLimited) ||
        (err instanceof Error && err.message.includes("rate limited"));
      const notes = [
        ...(resolution.notes ?? []).filter(
          (n) => !n.startsWith("Credits.fm"),
        ),
        rateLimited
          ? "Credits.fm rate limited — enriching in follow-up batches"
          : `Credits.fm error: ${err instanceof Error ? err.message : "unknown"}`,
      ];
      results.set(trackId, {
        ...resolution,
        matchStatus: rateLimited ? "pending" : resolution.matchStatus,
        notes,
      });
      if (rateLimited && !pending.includes(trackId)) {
        pending.push(trackId);
      }
      // Stop further Credits.fm calls this request when rate limited.
      if (rateLimited) break;
    }
  }

  return { lookupsUsed: used, pendingTrackIds: [...new Set(pending)] };
}

function mergeCacheWithSpotify(
  cached: TrackRightsResolution,
  meta: SpotifyRightsMeta | undefined,
  track: SpotifyPlaylistTrack,
): TrackRightsResolution {
  const pLine = meta?.pLine ?? cached.pLine ?? track.pLine;
  const masterOwner =
    cached.masterOwner ??
    masterOwnerFromMeta(meta, track.label) ??
    masterOwnerFromPLine(pLine);
  const publishingSource = cached.publishingSource;
  const matched =
    publishingSource !== "none" || Boolean(masterOwner);
  return {
    ...cached,
    isrc: cached.isrc ?? meta?.isrc ?? track.isrc,
    pLine,
    masterOwner,
    cacheHit: true,
    matchStatus: matched ? "matched" : "unmatched",
  };
}

export async function resolveTrackRights(options: {
  tracks: SpotifyPlaylistTrack[];
  accessToken?: string;
  useSample?: boolean;
  /** Max MusicBrainz/MLC lookups this call (cache hits free). */
  maxNetworkLookups?: number;
  /** Max Credits.fm ISRC lookups this call (after MB leaves publishing unmatched). */
  maxCreditsFmLookups?: number;
  /** Max Spotify GET /albums/{id} network calls this request (Free). */
  maxAlbumFetches?: number;
  /** Max Spotify GET /tracks/{id} calls when albumId/ISRC missing. */
  maxTrackFetches?: number;
  /** If set, only attempt network for these track ids (enrichment batch). */
  onlyTrackIds?: string[];
  /** When true, skip Spotify album meta (already enriched). */
  skipSpotifyMeta?: boolean;
  /** True when accessToken is a user OAuth token (enables market=from_token). */
  userAccessToken?: boolean;
}): Promise<ResolveRightsResult> {
  const {
    tracks,
    accessToken,
    useSample,
    maxNetworkLookups = DEFAULT_RIGHTS_LOOKUP_BATCH,
    maxCreditsFmLookups = DEFAULT_CREDITS_FM_LOOKUPS,
    maxAlbumFetches = DEFAULT_SPOTIFY_ALBUM_FETCHES,
    maxTrackFetches = DEFAULT_SPOTIFY_TRACK_FETCHES,
    onlyTrackIds,
    skipSpotifyMeta,
    userAccessToken,
  } = options;
  const results = new Map<string, TrackRightsResolution>();
  const pendingTrackIds: string[] = [];
  let spotifyWarnings: string[] = [];
  let albumsRemaining = 0;

  if (useSample) {
    for (const track of tracks) {
      const fixture = SAMPLE_RIGHTS_BY_TRACK_ID[track.id];
      results.set(
        track.id,
        fixture
          ? { ...fixture, matchStatus: "matched" as const }
          : {
              isrc: track.isrc,
              masterOwner: track.label,
              iswcs: [],
              writers: track.artists,
              publishers: [],
              publishingSource: "musicbrainz_even",
              cacheHit: false,
              matchStatus: "matched",
              notes: ["Fallback sample rights (no fixture)"],
            },
      );
    }
    return {
      results,
      pendingTrackIds: [],
      lookupsUsed: 0,
      creditsFmLookupsUsed: 0,
      spotifyMetaApplied: true,
      spotifyWarnings: [],
      albumsRemaining: 0,
      trackMeta: new Map(),
    };
  }

  let spotifyMeta = new Map<string, SpotifyRightsMeta>();
  let spotifyMetaApplied = false;
  let pendingAlbumIds = new Set<string>();
  if (!skipSpotifyMeta && accessToken) {
    const preferAlbumIds = (onlyTrackIds ?? tracks.map((t) => t.id))
      .map((id) => tracks.find((t) => t.id === id)?.albumId)
      .filter((id): id is string => Boolean(id));
    const metaResult = await enrichSpotifyRightsMeta(tracks, accessToken, {
      maxAlbumFetches,
      maxTrackFetches,
      preferAlbumIds,
      useUserMarket: Boolean(userAccessToken),
    });
    spotifyMeta = metaResult.meta;
    spotifyWarnings = metaResult.warnings;
    albumsRemaining = metaResult.albumsRemaining;
    pendingAlbumIds = new Set(metaResult.pendingAlbumIds);
    spotifyMetaApplied = true;
  }

  // Apply Spotify meta onto working track copies.
  const enrichedTracks = tracks.map((track) => {
    const meta = spotifyMeta.get(track.id);
    return {
      ...track,
      isrc: meta?.isrc ?? track.isrc,
      label: meta?.label ?? track.label,
      albumId: meta?.albumId ?? track.albumId,
      pLine: meta?.pLine ?? track.pLine,
    };
  });

  let networkLookups = 0;
  const only = onlyTrackIds ? new Set(onlyTrackIds) : null;

  for (const track of enrichedTracks) {
    const meta = spotifyMeta.get(track.id) ?? {
      isrc: track.isrc,
      label: track.label,
      albumId: track.albumId,
      pLine: track.pLine,
    };
    const isrc = (meta.isrc ?? track.isrc)?.toUpperCase();

    if (only && !only.has(track.id)) {
      continue;
    }

    if (!isrc) {
      results.set(
        track.id,
        localOnlyResolution(track, meta, [
          "No ISRC available — publishing parties unresolved",
        ]),
      );
      continue;
    }

    const cached = await readIsrcCache(isrc);
    if (cached) {
      const merged = mergeCacheWithSpotify(cached, meta, track);
      results.set(track.id, merged);
      // Persist Spotify master onto a previously empty cache row.
      if (!cached.masterOwner && merged.masterOwner) {
        await writeIsrcCache(isrc, { ...merged, cacheHit: false });
      }
      // Still queue MB/MLC if publishing is empty and we never got a definitive
      // MB miss (errors / budget / never-attempted can retry).
      const notes = (cached.notes ?? []).join(" ");
      const mbMiss = notes.includes("MusicBrainz: ISRC not found");
      const mbAttempted =
        mbMiss ||
        notes.includes("MusicBrainz error") ||
        notes.includes("Publishing split evenly") ||
        notes.includes("MLC:") ||
        Boolean(cached.musicBrainzRecordingId) ||
        (cached.writers?.length ?? 0) > 0;
      const needsMb =
        merged.publishingSource === "none" &&
        !mbMiss &&
        (!mbAttempted ||
          notes.includes("budget reached") ||
          notes.includes("enriching in follow-up") ||
          notes.includes("MusicBrainz error") ||
          cached.matchStatus === "pending");
      if (needsMb) {
        if (networkLookups < maxNetworkLookups) {
          networkLookups += 1;
          const resolution = await resolveOneNetwork(track, isrc, meta);
          results.set(track.id, resolution);
        } else {
          pendingTrackIds.push(track.id);
          results.set(track.id, {
            ...merged,
            matchStatus: "pending",
            notes: [
              ...(merged.notes ?? []),
              "Publishing match queued — enriching in follow-up batches",
            ],
          });
        }
      } else if (needsCreditsFmLookup(merged)) {
        // MB done (or miss) but Credits.fm not yet tried — keep pending for
        // the Credits.fm pass below / follow-up enrich polls.
        if (!pendingTrackIds.includes(track.id)) {
          pendingTrackIds.push(track.id);
        }
      }
      continue;
    }

    if (networkLookups >= maxNetworkLookups) {
      pendingTrackIds.push(track.id);
      results.set(
        track.id,
        localOnlyResolution(
          track,
          meta,
          ["Rights matching queued — enriching in follow-up batches"],
          true,
        ),
      );
      continue;
    }

    networkLookups += 1;
    const resolution = await resolveOneNetwork(track, isrc, meta);
    results.set(track.id, resolution);
  }

  // Keep tracks pending when their album meta is still deferred (Free cap) or
  // when we have no user token to call Spotify album endpoints.
  for (const track of enrichedTracks) {
    if (only && !only.has(track.id)) continue;
    const existing = results.get(track.id);
    if (existing?.masterOwner) continue;
    const albumId = spotifyMeta.get(track.id)?.albumId ?? track.albumId;

    if (albumId && pendingAlbumIds.has(albumId)) {
      if (!pendingTrackIds.includes(track.id)) {
        pendingTrackIds.push(track.id);
      }
      if (existing) {
        results.set(track.id, {
          ...existing,
          matchStatus: "pending",
          notes: [
            ...(existing.notes ?? []).filter(
              (n) => !n.includes("album meta deferred"),
            ),
            "Spotify album meta deferred — enriching in follow-up batches",
          ],
        });
      }
      continue;
    }

    // Album was looked up (or not needed) but yielded no master signal.
    if (
      spotifyMetaApplied &&
      albumId &&
      !pendingAlbumIds.has(albumId) &&
      existing &&
      !(spotifyMeta.get(track.id)?.pLine || spotifyMeta.get(track.id)?.label)
    ) {
      const notes = existing.notes ?? [];
      if (!notes.some((n) => n.includes("Spotify album: no P-line"))) {
        results.set(track.id, {
          ...existing,
          notes: [...notes, "Spotify album: no P-line/label (Dev Mode)"],
        });
      }
    }

    if (!spotifyMetaApplied && accessToken === undefined) {
      if (!pendingTrackIds.includes(track.id)) {
        pendingTrackIds.push(track.id);
      }
      if (existing) {
        results.set(track.id, {
          ...existing,
          matchStatus: "pending",
          notes: [
            ...(existing.notes ?? []),
            "Waiting for Spotify album meta (user session)",
          ],
        });
      }
    }
  }

  // Credits.fm second pass: fill publishing when MB/MLC left it unmatched.
  const creditsPass = await applyCreditsFmPass(
    results,
    pendingTrackIds,
    maxCreditsFmLookups,
  );

  const trackMeta = new Map<
    string,
    { albumId?: string; pLine?: string; label?: string; isrc?: string }
  >();
  for (const track of enrichedTracks) {
    const meta = spotifyMeta.get(track.id);
    trackMeta.set(track.id, {
      albumId: meta?.albumId ?? track.albumId,
      pLine: meta?.pLine ?? track.pLine,
      label: meta?.label ?? track.label,
      isrc: meta?.isrc ?? track.isrc,
    });
  }

  return {
    results,
    pendingTrackIds: [...new Set(creditsPass.pendingTrackIds)],
    lookupsUsed: networkLookups,
    creditsFmLookupsUsed: creditsPass.lookupsUsed,
    spotifyMetaApplied,
    spotifyWarnings,
    albumsRemaining,
    trackMeta,
  };
}
