export type RightsPartyRole =
  | "master_owner"
  | "writer"
  | "publisher"
  | "artist_contract";

export type RightsParty = {
  name: string;
  role: RightsPartyRole;
  /** Share of the relevant pool (0–1), after normalization where applicable. */
  share: number;
  amount: number;
  source:
    | "spotify"
    | "musicbrainz"
    | "mlc"
    | "credits_fm"
    | "sample"
    | "inferred";
  notes?: string;
};

export type PublishingSource =
  | "mlc"
  | "musicbrainz_even"
  | "credits_fm_even"
  | "none"
  | "sample";

/** Progressive Free-tier matching state for a single track. */
export type RightsMatchStatus = "pending" | "matched" | "unmatched" | "sample";

export type TrackRightsResolution = {
  isrc?: string;
  masterOwner?: string;
  pLine?: string;
  iswcs: string[];
  writers: string[];
  publishers: Array<{ name: string; collectionShare?: number }>;
  publishingSource: PublishingSource;
  musicBrainzRecordingId?: string;
  mlcSongCode?: string;
  cacheHit: boolean;
  matchStatus?: RightsMatchStatus;
  notes: string[];
};

export type TrackRoyaltyBreakdown = {
  streams: number;
  recordingPool: number;
  publishingPool: number;
  totalGenerated: number;
  parties: RightsParty[];
  resolution: TrackRightsResolution;
};

export type RightsHolderTotal = {
  name: string;
  role: RightsPartyRole;
  amount: number;
  trackCount: number;
};

export type RightsEconomics = {
  recordingRatePerStream: number;
  publishingRatePerStream: number;
  rightsHolderShareOfRevenue: number;
  recordingShareOfRights: number;
  publishingShareOfRights: number;
  playCountBasis: string;
  citations: string[];
  disclaimer: string;
  totalsByHolder: RightsHolderTotal[];
  recordingTotal: number;
  publishingTotal: number;
  generatedTotal: number;
};
