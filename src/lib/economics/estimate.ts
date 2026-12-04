import type {
  AiDetection,
  EconomicsSummary,
  WrappedArtist,
  WrappedTrack,
} from "@/lib/types";
import type { SpotifyPlaylistTrack } from "@/lib/spotify/fetch-playlist";
import type { TrackRightsResolution } from "@/lib/rights/types";
import {
  allocateTrackRoyalties,
  buildRightsEconomics,
} from "@/lib/rights/allocate";
import {
  ECONOMICS_CITATIONS,
  ECONOMICS_RATES,
  RIGHTS_RATES,
  impliedSpendFromRightsPay,
  spotifyCutFromRightsPay,
} from "./rates";

function rankWeight(index: number, total: number): number {
  const score = 1 / (index + 1.2);
  let sum = 0;
  for (let i = 0; i < total; i++) sum += 1 / (i + 1.2);
  return score / sum;
}

export function estimateStreams(options: {
  tracks: SpotifyPlaylistTrack[];
  playCounts?: Record<string, number>;
  totalMinutes?: number;
}): {
  streamsById: Map<string, { streams: number; estimated: boolean }>;
  streamsAreEstimated: boolean;
} {
  const { tracks, playCounts, totalMinutes } = options;
  const streamsById = new Map<string, { streams: number; estimated: boolean }>();

  const hasAnyPlayCounts =
    playCounts &&
    tracks.some(
      (t) => typeof playCounts[t.id] === "number" && playCounts[t.id]! > 0,
    );

  if (hasAnyPlayCounts && playCounts) {
    for (const track of tracks) {
      const plays = playCounts[track.id];
      if (typeof plays === "number" && plays > 0) {
        streamsById.set(track.id, { streams: plays, estimated: false });
      }
    }
  }

  const missing = tracks.filter((t) => !streamsById.has(t.id));
  if (missing.length === 0) {
    return { streamsById, streamsAreEstimated: false };
  }

  if (totalMinutes && totalMinutes > 0) {
    const accountedMinutes = tracks
      .filter((t) => streamsById.has(t.id))
      .reduce((sum, t) => {
        const s = streamsById.get(t.id)!.streams;
        return sum + (s * t.durationMs) / 60_000;
      }, 0);
    const remainingMinutes = Math.max(totalMinutes - accountedMinutes, 0);
    const remainingStreams = Math.max(
      Math.round((remainingMinutes * 60) / ECONOMICS_RATES.avgTrackSeconds),
      missing.length,
    );

    missing.forEach((track, index) => {
      const weight = rankWeight(index, missing.length);
      streamsById.set(track.id, {
        streams: Math.max(1, Math.round(remainingStreams * weight)),
        estimated: true,
      });
    });

    return { streamsById, streamsAreEstimated: true };
  }

  const base = 1000;
  tracks.forEach((track, index) => {
    if (streamsById.has(track.id)) return;
    streamsById.set(track.id, {
      streams: Math.max(
        20,
        Math.round(base * rankWeight(index, tracks.length) * tracks.length),
      ),
      estimated: true,
    });
  });

  return { streamsById, streamsAreEstimated: true };
}

export function buildEconomics(options: {
  tracks: SpotifyPlaylistTrack[];
  detections: Map<string, AiDetection>;
  playCounts?: Record<string, number>;
  totalMinutes?: number;
  rightsByTrackId?: Map<string, TrackRightsResolution>;
}): {
  enrichedTracks: WrappedTrack[];
  topArtists: WrappedArtist[];
  economics: EconomicsSummary;
  aiTrackCount: number;
} {
  const { streamsById, streamsAreEstimated } = estimateStreams(options);
  const hasPlayCounts = Boolean(
    options.playCounts &&
      Object.values(options.playCounts).some((n) => typeof n === "number" && n > 0),
  );

  const enrichedTracks: WrappedTrack[] = options.tracks.map((track) => {
    const streamInfo = streamsById.get(track.id) ?? {
      streams: 0,
      estimated: true,
    };
    const ai =
      options.detections.get(track.id) ??
      ({
        status: "unknown",
        confidence: 0.4,
        reason: "No detection result",
        layer: "none",
      } satisfies AiDetection);

    const resolution = options.rightsByTrackId?.get(track.id);
    const royalty = resolution
      ? allocateTrackRoyalties({
          streams: streamInfo.streams,
          resolution,
          artists: track.artists,
        })
      : undefined;

    const rightsHolderPay =
      royalty?.totalGenerated ??
      streamInfo.streams * RIGHTS_RATES.recordingPerStream;
    const spotifyCut = spotifyCutFromRightsPay(rightsHolderPay);

    return {
      id: track.id,
      name: track.name,
      artists: track.artists,
      album: track.album,
      albumId: track.albumId,
      durationMs: track.durationMs,
      imageUrl: track.imageUrl,
      externalUrl: track.externalUrl,
      isrc: resolution?.isrc ?? track.isrc,
      label: resolution?.masterOwner ?? track.label,
      pLine: resolution?.pLine,
      playCount: options.playCounts?.[track.id],
      estimatedStreams: streamInfo.streams,
      streamsAreEstimated: streamInfo.estimated,
      ai,
      rightsHolderPay,
      spotifyCut,
      royalty,
    };
  });

  const aiFlagged = (t: WrappedTrack) =>
    t.ai.status === "confirmed" || t.ai.status === "likely";

  const totalStreams = enrichedTracks.reduce(
    (sum, t) => sum + t.estimatedStreams,
    0,
  );
  const rightsHolderPayTotal = enrichedTracks.reduce(
    (sum, t) => sum + t.rightsHolderPay,
    0,
  );
  const aiRightsHolderPay = enrichedTracks
    .filter(aiFlagged)
    .reduce((sum, t) => sum + t.rightsHolderPay, 0);
  const humanRightsHolderPay = rightsHolderPayTotal - aiRightsHolderPay;
  const spotifyCutTotal = spotifyCutFromRightsPay(rightsHolderPayTotal);
  const aiStreams = enrichedTracks
    .filter(aiFlagged)
    .reduce((sum, t) => sum + t.estimatedStreams, 0);

  const artistMap = new Map<string, WrappedArtist>();
  for (const track of enrichedTracks) {
    for (const name of track.artists) {
      const existing = artistMap.get(name) ?? {
        name,
        trackCount: 0,
        estimatedStreams: 0,
        rightsHolderPay: 0,
        aiTrackCount: 0,
      };
      existing.trackCount += 1;
      existing.estimatedStreams += track.estimatedStreams;
      existing.rightsHolderPay += track.rightsHolderPay;
      if (aiFlagged(track)) existing.aiTrackCount += 1;
      artistMap.set(name, existing);
    }
  }

  const topArtists = [...artistMap.values()]
    .sort((a, b) => b.estimatedStreams - a.estimatedStreams)
    .slice(0, 8);

  const rights = buildRightsEconomics({
    breakdowns: enrichedTracks
      .map((t) => t.royalty)
      .filter((r): r is NonNullable<typeof r> => Boolean(r)),
    streamsAreEstimated,
    hasPlayCounts,
  });

  return {
    enrichedTracks,
    topArtists,
    aiTrackCount: enrichedTracks.filter(aiFlagged).length,
    economics: {
      totalStreams,
      streamsAreEstimated,
      rightsHolderPayTotal,
      humanRightsHolderPay,
      aiRightsHolderPay,
      spotifyCutTotal,
      impliedListenerSpend: impliedSpendFromRightsPay(rightsHolderPayTotal),
      aiStreamShare: totalStreams > 0 ? aiStreams / totalStreams : 0,
      rates: {
        payoutPerStream: RIGHTS_RATES.recordingPerStream,
        recordingPerStream: RIGHTS_RATES.recordingPerStream,
        publishingPerStream: RIGHTS_RATES.publishingPerStream,
        rightsHolderShare: RIGHTS_RATES.rightsHolderShareOfRevenue,
        platformShare: 1 - RIGHTS_RATES.rightsHolderShareOfRevenue,
      },
      citations: [...ECONOMICS_CITATIONS, ...rights.citations.filter((c) => !ECONOMICS_CITATIONS.includes(c))],
      rights,
    },
  };
}
