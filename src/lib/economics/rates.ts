/**
 * Published industry averages used for educational estimates — not Spotify invoices.
 * Spotify uses streamshare (pro-rata), not a fixed per-stream rate.
 *
 * Override recording rate with SPOTIFY_RECORDING_RATE_PER_STREAM.
 */

function envRate(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** US recording-side effective rate (Dynamoi, Jan 2026): $0.00443 / stream. */
const DEFAULT_RECORDING_PER_STREAM = 0.00443;

/**
 * Spotify Artists royalties guide: ~2/3 of music revenue to rightsholders,
 * of which ~4/5 recording and ~1/5 publishing.
 * If recording is 80% of the rights pool, publishing ≈ recording / 4.
 */
const DEFAULT_PUBLISHING_FRACTION_OF_RECORDING = 0.25;

export const RIGHTS_RATES = {
  get recordingPerStream() {
    return envRate(
      "SPOTIFY_RECORDING_RATE_PER_STREAM",
      DEFAULT_RECORDING_PER_STREAM,
    );
  },
  get publishingPerStream() {
    const override = envRate("SPOTIFY_PUBLISHING_RATE_PER_STREAM", 0);
    if (override > 0) return override;
    return this.recordingPerStream * DEFAULT_PUBLISHING_FRACTION_OF_RECORDING;
  },
  /** ~two-thirds of Spotify music revenue to rightsholders. */
  rightsHolderShareOfRevenue: 2 / 3,
  /** Of the rights pool: ~80% recording / ~20% publishing. */
  recordingShareOfRights: 0.8,
  publishingShareOfRights: 0.2,
  avgTrackSeconds: 210,
} as const;

/** @deprecated Prefer RIGHTS_RATES — kept for older call sites. */
export const ECONOMICS_RATES = {
  get payoutPerStream() {
    return RIGHTS_RATES.recordingPerStream;
  },
  rightsHolderShare: RIGHTS_RATES.rightsHolderShareOfRevenue,
  platformShare: 1 - RIGHTS_RATES.rightsHolderShareOfRevenue,
  avgTrackSeconds: RIGHTS_RATES.avgTrackSeconds,
} as const;

export const RIGHTS_CITATIONS = [
  "Dynamoi study (Jan 2026) — US recording-side ~$0.00443 per stream (https://dynamoi.com/learn/music-distribution/how-much-spotify-pays-per-stream)",
  "Spotify for Artists Royalties Guide — ~two-thirds of music revenue to rightsholders; ~4/5 recording, ~1/5 publishing (https://artists.spotify.com/royalties-guide)",
];

export const ECONOMICS_CITATIONS = RIGHTS_CITATIONS;

export function spotifyCutFromRightsPay(rightsHolderPay: number): number {
  const share = RIGHTS_RATES.rightsHolderShareOfRevenue;
  return rightsHolderPay * ((1 - share) / share);
}

export function impliedSpendFromRightsPay(rightsHolderPay: number): number {
  return rightsHolderPay / RIGHTS_RATES.rightsHolderShareOfRevenue;
}
