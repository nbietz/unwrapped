import { buildEconomics } from "@/lib/economics/estimate";
import { getReport, saveReport } from "@/lib/reports/store";
import {
  DEFAULT_RIGHTS_LOOKUP_BATCH,
  resolveTrackRights,
} from "@/lib/rights/resolve";
import type { TrackRightsResolution } from "@/lib/rights/types";
import type { AiDetection, WrappedReport, WrappedTrack } from "@/lib/types";
import type { SpotifyPlaylistTrack } from "@/lib/spotify/fetch-playlist";

function toPlaylistTrack(track: WrappedTrack): SpotifyPlaylistTrack {
  return {
    id: track.id,
    name: track.name,
    artists: track.artists,
    album: track.album,
    albumId: track.albumId,
    durationMs: track.durationMs,
    imageUrl: track.imageUrl,
    externalUrl: track.externalUrl,
    isrc: track.isrc ?? track.royalty?.resolution.isrc,
    label: track.label,
    pLine: track.pLine ?? track.royalty?.resolution.pLine,
  };
}

function detectionsFromReport(
  tracks: WrappedTrack[],
): Map<string, AiDetection> {
  return new Map(tracks.map((t) => [t.id, t.ai]));
}

function playCountsFromReport(
  tracks: WrappedTrack[],
): Record<string, number> | undefined {
  const counts: Record<string, number> = {};
  let any = false;
  for (const t of tracks) {
    if (typeof t.playCount === "number") {
      counts[t.id] = t.playCount;
      any = true;
    }
  }
  return any ? counts : undefined;
}

function summarizeEnrichment(
  rightsByTrackId: Map<string, TrackRightsResolution>,
  pendingTrackIds: string[],
  notice?: string,
  spotifyMetaApplied?: boolean,
): NonNullable<WrappedReport["enrichment"]> {
  let matchedCount = 0;
  let unmatchedCount = 0;
  for (const [id, r] of rightsByTrackId) {
    if (pendingTrackIds.includes(id)) continue;
    if (r.matchStatus === "matched" || r.publishingSource !== "none") {
      matchedCount += 1;
    } else if (r.masterOwner) {
      matchedCount += 1;
    } else {
      unmatchedCount += 1;
    }
  }
  const pendingCount = pendingTrackIds.length;
  return {
    status: pendingCount > 0 ? "pending" : "complete",
    pendingTrackIds,
    matchedCount,
    unmatchedCount,
    pendingCount,
    lastBatchAt: new Date().toISOString(),
    notice,
    spotifyMetaApplied,
  };
}

function rightsMapFromTracks(
  tracks: WrappedTrack[],
): Map<string, TrackRightsResolution> {
  const map = new Map<string, TrackRightsResolution>();
  for (const t of tracks) {
    if (t.royalty?.resolution) {
      map.set(t.id, t.royalty.resolution);
    }
  }
  return map;
}

/**
 * Tracks that still need work:
 * - matchStatus pending
 * - no master owner yet (Spotify album meta still needed)
 * - publishing empty and never got a definitive MB miss (budget/error)
 */
export function bootstrapPendingTrackIds(report: WrappedReport): string[] {
  return report.tracks
    .filter((t) => {
      const res = t.royalty?.resolution;
      if (res?.matchStatus === "sample") return false;
      if (res?.matchStatus === "pending") return true;

      const isrc = t.isrc ?? res?.isrc;
      const hasMaster = Boolean(
        res?.masterOwner || t.pLine || t.label,
      );
      const notes = (res?.notes ?? []).join(" ");
      const albumLookedUpEmpty = notes.includes("Spotify album: no P-line");

      // Retry tracks missing masters until Spotify album meta has run (or
      // definitively returned empty copyrights under Dev Mode).
      if (!hasMaster && (isrc || t.albumId) && !albumLookedUpEmpty) {
        return true;
      }

      if (!isrc) return false;
      if (res?.publishingSource && res.publishingSource !== "none") {
        return false;
      }

      const creditsDone =
        notes.includes("Credits.fm: no songwriters") ||
        notes.includes("Credits.fm: ISRC not found");
      const creditsPending =
        notes.includes("Credits.fm queued") ||
        notes.includes("Credits.fm rate limited");
      const creditsAttempted =
        creditsDone ||
        creditsPending ||
        notes.includes("Credits.fm writers:") ||
        notes.includes("Credits.fm error");

      if (notes.includes("MusicBrainz: ISRC not found") && !creditsAttempted) {
        // MB miss — still try Credits.fm.
        return true;
      }
      if (creditsPending) return true;
      if (creditsDone) return false;

      if (
        notes.includes("budget reached") ||
        notes.includes("local metadata only") ||
        notes.includes("enriching in follow-up") ||
        notes.includes("Waiting for Spotify") ||
        notes.includes("album meta deferred") ||
        notes.includes("MusicBrainz error")
      ) {
        return true;
      }
      // Master filled from Spotify but publishing never attempted — keep pending
      // so Free batches can run MusicBrainz/MLC/Credits.fm.
      if (hasMaster && res?.publishingSource === "none" && !notes.includes("MLC:")) {
        const writers = res.writers?.length ?? 0;
        if (!res.musicBrainzRecordingId && writers === 0 && !creditsAttempted) {
          return true;
        }
        if (writers === 0 && !creditsAttempted) return true;
        // MB/MLC/Credits ran without publishers — done for publishing.
        return false;
      }
      // No notes / incomplete attempt
      if (!res || res.publishingSource === "none") {
        return !creditsDone;
      }
      return false;
    })
    .map((t) => t.id);
}

export function reportNeedsEnrichment(report: WrappedReport): boolean {
  if (report.isSample) return false;
  if (report.enrichment?.status === "pending") return true;
  return bootstrapPendingTrackIds(report).length > 0;
}

/**
 * Run one Free-tier enrichment batch against an existing report.
 * Safe to call repeatedly until enrichment.status === "complete".
 */
export async function enrichReportStep(
  reportId: string,
  options?: {
    accessToken?: string;
    batchSize?: number;
    userAccessToken?: boolean;
  },
): Promise<WrappedReport | null> {
  const report = await getReport(reportId);
  if (!report) return null;
  if (report.isSample) return report;

  let pending = report.enrichment?.pendingTrackIds ?? [];
  if (!pending.length) {
    pending = bootstrapPendingTrackIds(report);
  }

  if (!pending.length) {
    if (report.enrichment?.status === "complete") return report;
    const rights = rightsMapFromTracks(report.tracks);
    return saveReport({
      ...report,
      enrichment: summarizeEnrichment(
        rights,
        [],
        report.enrichment?.notice,
        report.enrichment?.spotifyMetaApplied ?? true,
      ),
    });
  }

  const batchSize = options?.batchSize ?? DEFAULT_RIGHTS_LOOKUP_BATCH;
  // Prefer tracks missing masters first (Spotify meta), then the rest.
  const missingMaster = pending.filter((id) => {
    const t = report.tracks.find((x) => x.id === id);
    const res = t?.royalty?.resolution;
    return !res?.masterOwner && !t?.label && !t?.pLine;
  });
  const ordered = [
    ...missingMaster,
    ...pending.filter((id) => !missingMaster.includes(id)),
  ];
  const batchIds = ordered.slice(0, Math.max(batchSize, missingMaster.length ? 50 : batchSize));
  // Cap Spotify+MB work: if many missing masters, take up to 50 for meta-only
  // pass but still only spend maxNetworkLookups on MB.
  const playlistTracks = report.tracks.map(toPlaylistTrack);

  const needsMeta =
    Boolean(options?.accessToken) &&
    batchIds.some((id) => {
      const t = report.tracks.find((x) => x.id === id);
      const res = t?.royalty?.resolution;
      return (
        (!res?.masterOwner && !t?.label && !t?.pLine) ||
        // Older reports may lack albumId — recover via GET /tracks/{id}.
        !t?.albumId
      );
    });

  const {
    results: batchResults,
    pendingTrackIds: stillPendingInBatch,
    spotifyMetaApplied,
    albumsRemaining,
    trackMeta,
  } = await resolveTrackRights({
      tracks: playlistTracks,
      accessToken: options?.accessToken,
      maxNetworkLookups: batchSize,
      // Credits.fm after MB: small Free-tier batch (D1 credits_cache).
      maxCreditsFmLookups: 3,
      // Prefer filling masters via individual /albums/{id} (Dev Mode).
      maxAlbumFetches: needsMeta ? 8 : 0,
      maxTrackFetches: needsMeta ? 8 : 0,
      onlyTrackIds: batchIds,
      // Refresh Spotify meta when masters/albumIds are missing.
      skipSpotifyMeta: !needsMeta,
      userAccessToken: options?.userAccessToken,
    });

  const merged = rightsMapFromTracks(report.tracks);
  for (const [id, resolution] of batchResults) {
    merged.set(id, resolution);
  }

  // Persist albumId / P-line recovered from Spotify onto playlist tracks.
  const playlistWithMeta = playlistTracks.map((t) => {
    const meta = trackMeta.get(t.id);
    if (!meta) return t;
    return {
      ...t,
      albumId: meta.albumId ?? t.albumId,
      pLine: meta.pLine ?? t.pLine,
      label: meta.label ?? t.label,
      isrc: meta.isrc ?? t.isrc,
    };
  });

  // Rebuild pending from remaining work after this batch.
  const remainingFromQueue = [
    ...stillPendingInBatch,
    ...pending.filter((id) => !batchIds.includes(id)),
  ];

  // Persist intermediate report so bootstrap can see new masters.
  const detections = detectionsFromReport(report.tracks);
  const { enrichedTracks, topArtists, economics, aiTrackCount } =
    buildEconomics({
      tracks: playlistWithMeta.map((t) => {
        const res = merged.get(t.id);
        return {
          ...t,
          isrc: res?.isrc ?? t.isrc,
          label: res?.masterOwner ?? t.label,
          pLine: res?.pLine ?? t.pLine,
        };
      }),
      detections,
      playCounts: playCountsFromReport(report.tracks),
      totalMinutes: report.totalMinutes,
      rightsByTrackId: merged,
    });

  // Preserve albumId on enriched tracks (including newly fetched ones).
  const tracksWithAlbum = enrichedTracks.map((t) => {
    const prev = report.tracks.find((p) => p.id === t.id);
    const meta = trackMeta.get(t.id);
    return {
      ...t,
      albumId: meta?.albumId ?? prev?.albumId ?? t.albumId,
    };
  });

  const methodologyNotes = (report.methodologyNotes ?? []).filter(
    (note) =>
      !note.includes("III.13") && !note.includes("Developer Policy §"),
  );

  // Recompute pending against the new track state (masters may now be filled).
  const draftReport: WrappedReport = {
    ...report,
    tracks: tracksWithAlbum,
    enrichment: {
      status: "pending",
      pendingTrackIds: remainingFromQueue,
      matchedCount: 0,
      unmatchedCount: 0,
      pendingCount: remainingFromQueue.length,
      spotifyMetaApplied:
        spotifyMetaApplied || report.enrichment?.spotifyMetaApplied,
    },
  };
  const pendingTrackIds = [
    ...new Set([
      ...stillPendingInBatch,
      ...bootstrapPendingTrackIds(draftReport).filter(
        (id) => !batchIds.includes(id) || stillPendingInBatch.includes(id),
      ),
    ]),
  ];

  // Tracks still missing masters stay pending while album fetches remain, or
  // when meta couldn't run (no user token). Empty Spotify copyrights are final.
  for (const id of batchIds) {
    const res = merged.get(id);
    const track = tracksWithAlbum.find((t) => t.id === id);
    const hasMaster = Boolean(res?.masterOwner || track?.label || track?.pLine);
    const notes = (res?.notes ?? []).join(" ");
    const albumDone = notes.includes("Spotify album: no P-line");
    if (!hasMaster && !pendingTrackIds.includes(id) && !albumDone) {
      if (albumsRemaining > 0 && options?.accessToken && needsMeta) {
        pendingTrackIds.push(id);
      } else if (
        options?.accessToken &&
        needsMeta &&
        notes.includes("album meta deferred")
      ) {
        pendingTrackIds.push(id);
      }
    }
  }

  return saveReport({
    ...report,
    tracks: tracksWithAlbum,
    topArtists,
    economics,
    aiTrackCount,
    methodologyNotes,
    enrichment: summarizeEnrichment(
      merged,
      [...new Set(pendingTrackIds)],
      report.enrichment?.notice,
      spotifyMetaApplied || report.enrichment?.spotifyMetaApplied,
    ),
  });
}

export function enrichmentSummaryFromResolve(
  results: Map<string, TrackRightsResolution>,
  pendingTrackIds: string[],
  notice?: string,
  spotifyMetaApplied?: boolean,
): NonNullable<WrappedReport["enrichment"]> {
  return summarizeEnrichment(
    results,
    pendingTrackIds,
    notice,
    spotifyMetaApplied,
  );
}
