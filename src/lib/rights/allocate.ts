import type {
  RightsEconomics,
  RightsHolderTotal,
  RightsParty,
  TrackRightsResolution,
  TrackRoyaltyBreakdown,
} from "./types";
import { RIGHTS_RATES, RIGHTS_CITATIONS } from "@/lib/economics/rates";

function normalizeShares(
  entries: Array<{ name: string; share: number; source: RightsParty["source"] }>,
): Array<{ name: string; share: number; source: RightsParty["source"] }> {
  const positive = entries.filter((e) => e.share > 0 && e.name.trim());
  const sum = positive.reduce((s, e) => s + e.share, 0);
  if (!positive.length || sum <= 0) return [];
  return positive.map((e) => ({ ...e, share: e.share / sum }));
}

export function allocateTrackRoyalties(options: {
  streams: number;
  resolution: TrackRightsResolution;
  artists: string[];
}): TrackRoyaltyBreakdown {
  const { streams, resolution, artists } = options;
  const recordingPool = streams * RIGHTS_RATES.recordingPerStream;
  const publishingPool = streams * RIGHTS_RATES.publishingPerStream;
  const parties: RightsParty[] = [];

  const masterName = resolution.masterOwner ?? "Unknown master owner";
  parties.push({
    name: masterName,
    role: "master_owner",
    share: 1,
    amount: recordingPool,
    source: resolution.pLine ? "spotify" : resolution.cacheHit ? "musicbrainz" : "inferred",
    notes: resolution.pLine
      ? `From P-line: ${resolution.pLine}`
      : "Master pool attributed to label / P-line owner when available",
  });

  for (const artist of artists) {
    parties.push({
      name: artist,
      role: "artist_contract",
      share: 0,
      amount: 0,
      source: "inferred",
      notes: "Artist cut depends on contract — not estimated as a dollar amount",
    });
  }

  if (publishingPool > 0) {
    const shareBearingPublishers = resolution.publishers.filter(
      (p) => p.collectionShare != null,
    );
    const canUsePublisherShares =
      shareBearingPublishers.length > 0 &&
      (resolution.publishingSource === "mlc" ||
        resolution.publishingSource === "sample");

    if (canUsePublisherShares) {
      const pubs = normalizeShares(
        shareBearingPublishers.map((p) => ({
          name: p.name,
          share: p.collectionShare as number,
          source:
            resolution.publishingSource === "sample"
              ? ("sample" as const)
              : ("mlc" as const),
        })),
      );
      for (const pub of pubs) {
        parties.push({
          name: pub.name,
          role: "publisher",
          share: pub.share,
          amount: publishingPool * pub.share,
          source: pub.source,
          notes:
            resolution.publishingSource === "mlc"
              ? "US mechanical collectionShare from MLC (normalized to 100%)"
              : "Sample publisher collectionShare (normalized to 100%)",
        });
      }
      for (const writer of resolution.writers) {
        parties.push({
          name: writer,
          role: "writer",
          share: 0,
          amount: 0,
          source: resolution.publishingSource === "sample" ? "sample" : "mlc",
          notes:
            "Writer identified; dollar split uses publisher collectionShare only",
        });
      }
    } else if (resolution.writers.length) {
      const even = 1 / resolution.writers.length;
      const writerSource =
        resolution.publishingSource === "sample"
          ? ("sample" as const)
          : resolution.publishingSource === "credits_fm_even"
            ? ("credits_fm" as const)
            : ("musicbrainz" as const);
      const shareNote =
        resolution.publishingSource === "credits_fm_even"
          ? "Estimate: publishing pool split evenly across Credits.fm writers (no ownership shares in API)"
          : "Estimate: publishing pool split evenly across writers (no collectionShare)";
      for (const writer of resolution.writers) {
        parties.push({
          name: writer,
          role: "writer",
          share: even,
          amount: publishingPool * even,
          source: writerSource,
          notes: shareNote,
        });
      }
      for (const pub of resolution.publishers) {
        parties.push({
          name: pub.name,
          role: "publisher",
          share: 0,
          amount: 0,
          source: writerSource,
          notes:
            writerSource === "credits_fm"
              ? "Publisher from Credits.fm — ownership share unknown (not used for dollar split)"
              : "Publisher name known — no collectionShare; not used for dollar split",
        });
      }
    } else {
      parties.push({
        name: "Unmatched publishing",
        role: "publisher",
        share: 1,
        amount: publishingPool,
        source: "inferred",
        notes: "No writer/publisher data for this ISRC",
      });
    }
  }

  return {
    streams,
    recordingPool,
    publishingPool,
    totalGenerated: recordingPool + publishingPool,
    parties,
    resolution,
  };
}

export function buildRightsEconomics(options: {
  breakdowns: TrackRoyaltyBreakdown[];
  streamsAreEstimated: boolean;
  hasPlayCounts: boolean;
}): RightsEconomics {
  const totals = new Map<string, RightsHolderTotal>();

  for (const b of options.breakdowns) {
    for (const party of b.parties) {
      if (party.role === "artist_contract") continue;
      if (party.amount <= 0 && party.share <= 0) continue;
      const key = `${party.role}:${party.name.toLowerCase()}`;
      const existing = totals.get(key) ?? {
        name: party.name,
        role: party.role,
        amount: 0,
        trackCount: 0,
      };
      existing.amount += party.amount;
      existing.trackCount += 1;
      totals.set(key, existing);
    }
  }

  const recordingTotal = options.breakdowns.reduce(
    (s, b) => s + b.recordingPool,
    0,
  );
  const publishingTotal = options.breakdowns.reduce(
    (s, b) => s + b.publishingPool,
    0,
  );

  let playCountBasis: string;
  if (options.hasPlayCounts && !options.streamsAreEstimated) {
    playCountBasis =
      "Play counts supplied for Top Songs tracks (not Spotify Recently Played’s 50-item cap).";
  } else if (options.hasPlayCounts) {
    playCountBasis =
      "Mix of supplied play counts and rank-weighted estimates from total minutes / playlist order.";
  } else {
    playCountBasis =
      "Stream counts estimated from playlist order and optional total minutes — not observed play counts.";
  }

  return {
    recordingRatePerStream: RIGHTS_RATES.recordingPerStream,
    publishingRatePerStream: RIGHTS_RATES.publishingPerStream,
    rightsHolderShareOfRevenue: RIGHTS_RATES.rightsHolderShareOfRevenue,
    recordingShareOfRights: RIGHTS_RATES.recordingShareOfRights,
    publishingShareOfRights: RIGHTS_RATES.publishingShareOfRights,
    playCountBasis,
    citations: RIGHTS_CITATIONS,
    disclaimer:
      "These figures estimate revenue generated by listening under published averages — not what each party actually received after contracts, advances, or territory rules.",
    totalsByHolder: [...totals.values()].sort((a, b) => b.amount - a.amount),
    recordingTotal,
    publishingTotal,
    generatedTotal: recordingTotal + publishingTotal,
  };
}
