import type {
  RightsEconomics,
  TrackRoyaltyBreakdown,
} from "@/lib/rights/types";

export type PlatformId = "spotify" | "apple" | "youtube";

export type AiStatus = "confirmed" | "likely" | "unknown";

export type AiDetection = {
  status: AiStatus;
  confidence: number;
  reason: string;
  layer: "catalog" | "heuristics" | "model" | "none";
};

export type WrappedTrack = {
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
  pLine?: string;
  playCount?: number;
  estimatedStreams: number;
  streamsAreEstimated: boolean;
  ai: AiDetection;
  rightsHolderPay: number;
  spotifyCut: number;
  royalty?: TrackRoyaltyBreakdown;
};

export type WrappedArtist = {
  name: string;
  trackCount: number;
  estimatedStreams: number;
  rightsHolderPay: number;
  aiTrackCount: number;
};

export type EconomicsSummary = {
  totalStreams: number;
  streamsAreEstimated: boolean;
  rightsHolderPayTotal: number;
  humanRightsHolderPay: number;
  aiRightsHolderPay: number;
  spotifyCutTotal: number;
  impliedListenerSpend: number;
  aiStreamShare: number;
  rates: {
    payoutPerStream: number;
    recordingPerStream: number;
    publishingPerStream: number;
    rightsHolderShare: number;
    platformShare: number;
  };
  citations: string[];
  rights?: RightsEconomics;
};

export type ReportEnrichmentStatus = "complete" | "pending";

export type ReportEnrichment = {
  status: ReportEnrichmentStatus;
  pendingTrackIds: string[];
  matchedCount: number;
  unmatchedCount: number;
  pendingCount: number;
  lastBatchAt?: string;
  /** User-visible notice (e.g. playlist → top tracks fallback). */
  notice?: string;
  /** True after Spotify album meta ran with a user access token. */
  spotifyMetaApplied?: boolean;
};

export type WrappedReport = {
  id: string;
  createdAt: string;
  platform: PlatformId;
  sourceUrl?: string;
  title: string;
  year: number;
  totalMinutes?: number;
  tracks: WrappedTrack[];
  topArtists: WrappedArtist[];
  economics: EconomicsSummary;
  aiTrackCount: number;
  methodologyNotes: string[];
  isSample: boolean;
  enrichment?: ReportEnrichment;
  /** Set when a blocked Spotify-generated playlist fell back to top tracks. */
  sourceFallback?: "top_tracks_from_blocked_playlist";
};

export type IngestInput = {
  url?: string;
  platform?: PlatformId;
  totalMinutes?: number;
  playCounts?: Record<string, number>;
  useSample?: boolean;
  /** Use Spotify /me/top/tracks instead of a playlist URL (Wrapped editorial fallback). */
  useTopTracks?: boolean;
};
