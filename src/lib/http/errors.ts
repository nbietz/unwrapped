/** Safe, user-facing error codes — never include upstream bodies or stacks. */
export const PublicErrorCode = {
  INVALID_REQUEST: "INVALID_REQUEST",
  RATE_LIMITED: "RATE_LIMITED",
  SPOTIFY_AUTH_REQUIRED: "SPOTIFY_AUTH_REQUIRED",
  SPOTIFY_CONFIG: "SPOTIFY_CONFIG",
  SPOTIFY_PLAYLIST_BLOCKED: "SPOTIFY_PLAYLIST_BLOCKED",
  SPOTIFY_PLAYLIST_DENIED: "SPOTIFY_PLAYLIST_DENIED",
  SPOTIFY_PLAYLIST_EMPTY: "SPOTIFY_PLAYLIST_EMPTY",
  SPOTIFY_TOP_TRACKS_FAILED: "SPOTIFY_TOP_TRACKS_FAILED",
  INGEST_FAILED: "INGEST_FAILED",
  NOT_SUPPORTED: "NOT_SUPPORTED",
} as const;

export type PublicErrorCode =
  (typeof PublicErrorCode)[keyof typeof PublicErrorCode];

const MESSAGES: Record<PublicErrorCode, string> = {
  INVALID_REQUEST: "Invalid request.",
  RATE_LIMITED: "Too many requests. Please wait a moment and try again.",
  SPOTIFY_AUTH_REQUIRED:
    "Connect Spotify first, then analyze a playlist you own — or use your top tracks.",
  SPOTIFY_CONFIG:
    "Spotify isn’t configured on this server. Try sample Wrapped, or ask the admin to add credentials.",
  SPOTIFY_PLAYLIST_BLOCKED:
    "Spotify-generated playlists (IDs starting with 37i9dQZEVX, including many Top Songs links) often can’t be read by third-party apps in Development Mode. Use “Use my top tracks”, or copy the songs into a playlist you own and paste that link.",
  SPOTIFY_PLAYLIST_DENIED:
    "Spotify denied access to that playlist. Connect Spotify and use a playlist you own, or try “Use my top tracks”.",
  SPOTIFY_PLAYLIST_EMPTY:
    "That playlist loaded but had no tracks. Confirm it isn’t empty, or try “Use my top tracks”.",
  SPOTIFY_TOP_TRACKS_FAILED:
    "Couldn’t load your Spotify top tracks. Reconnect Spotify and grant top-track access, then try again.",
  INGEST_FAILED: "Couldn’t build that report. Please try again.",
  NOT_SUPPORTED: "That platform isn’t supported yet.",
};

export class AppError extends Error {
  code: PublicErrorCode;
  status: number;

  constructor(code: PublicErrorCode, status = 400) {
    super(MESSAGES[code]);
    this.code = code;
    this.status = status;
  }
}

export function toPublicError(error: unknown): {
  code: PublicErrorCode;
  error: string;
  status: number;
} {
  if (error instanceof AppError) {
    return { code: error.code, error: error.message, status: error.status };
  }

  const raw = error instanceof Error ? error.message : "";

  if (raw.includes("SPOTIFY_PLAYLIST_BLOCKED") || raw.includes("37i9dQZEVX")) {
    return {
      code: PublicErrorCode.SPOTIFY_PLAYLIST_BLOCKED,
      error: MESSAGES.SPOTIFY_PLAYLIST_BLOCKED,
      status: 422,
    };
  }
  if (raw.includes("Connect Spotify") || raw.includes("SPOTIFY_AUTH")) {
    return {
      code: PublicErrorCode.SPOTIFY_AUTH_REQUIRED,
      error: MESSAGES.SPOTIFY_AUTH_REQUIRED,
      status: 401,
    };
  }
  if (raw.includes("credentials are not configured")) {
    return {
      code: PublicErrorCode.SPOTIFY_CONFIG,
      error: MESSAGES.SPOTIFY_CONFIG,
      status: 500,
    };
  }
  if (raw.includes("denied playlist") || raw.includes("403")) {
    return {
      code: PublicErrorCode.SPOTIFY_PLAYLIST_DENIED,
      error: MESSAGES.SPOTIFY_PLAYLIST_DENIED,
      status: 403,
    };
  }
  if (raw.includes("no tracks")) {
    return {
      code: PublicErrorCode.SPOTIFY_PLAYLIST_EMPTY,
      error: MESSAGES.SPOTIFY_PLAYLIST_EMPTY,
      status: 422,
    };
  }
  if (raw.includes("not supported")) {
    return {
      code: PublicErrorCode.NOT_SUPPORTED,
      error: MESSAGES.NOT_SUPPORTED,
      status: 400,
    };
  }

  return {
    code: PublicErrorCode.INGEST_FAILED,
    error: MESSAGES.INGEST_FAILED,
    status: 400,
  };
}
