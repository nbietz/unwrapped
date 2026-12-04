import { detectAiTracks } from "@/lib/ai-detect";
import { buildEconomics } from "@/lib/economics/estimate";
import { getPlatform } from "@/lib/platforms";
import {
  DEFAULT_RIGHTS_LOOKUP_BATCH,
  resolveTrackRights,
} from "@/lib/rights/resolve";
import { enrichmentSummaryFromResolve } from "@/lib/rights/enrich";
import { saveReport } from "@/lib/reports/store";
import {
  SAMPLE_PLAY_COUNTS,
  SAMPLE_PLAYLIST,
  SAMPLE_TOTAL_MINUTES,
} from "@/lib/sample/wrapped";
import { hasSpotifyCredentials } from "@/lib/spotify/client";
import { fetchUserTopTracks } from "@/lib/spotify/top-tracks";
import type { IngestInput, WrappedReport } from "@/lib/types";
import {
  MAX_PLAYLIST_TRACKS,
  type SpotifyPlaylistResult,
} from "@/lib/spotify/fetch-playlist";
import { AppError, PublicErrorCode } from "@/lib/http/errors";

function capTracks(playlist: SpotifyPlaylistResult): SpotifyPlaylistResult {
  if (playlist.tracks.length <= MAX_PLAYLIST_TRACKS) return playlist;
  return {
    ...playlist,
    tracks: playlist.tracks.slice(0, MAX_PLAYLIST_TRACKS),
  };
}

function inferYear(name: string): number {
  const match = name.match(/20\d{2}/);
  return match ? Number(match[0]) : new Date().getFullYear();
}

function isBlockedPlaylistError(error: unknown): boolean {
  if (error instanceof AppError) {
    return error.code === PublicErrorCode.SPOTIFY_PLAYLIST_BLOCKED;
  }
  const raw = error instanceof Error ? error.message : String(error);
  return (
    raw.includes("SPOTIFY_PLAYLIST_BLOCKED") || raw.includes("37i9dQZEVX")
  );
}

export async function ingestWrapped(
  input: IngestInput & { accessToken?: string },
): Promise<WrappedReport> {
  const platform = getPlatform(input.platform ?? "spotify");

  if (!platform.available && !input.useSample && !input.useTopTracks) {
    throw new AppError(PublicErrorCode.NOT_SUPPORTED, 400);
  }

  let playlist: SpotifyPlaylistResult;
  let sourceUrl: string | undefined;
  let isSample = false;
  let playCounts = input.playCounts;
  let totalMinutes = input.totalMinutes;
  let sourceFallback: WrappedReport["sourceFallback"];
  let enrichmentNotice: string | undefined;

  if (input.useSample) {
    playlist = SAMPLE_PLAYLIST;
    isSample = true;
    playCounts = playCounts ?? SAMPLE_PLAY_COUNTS;
    totalMinutes = totalMinutes ?? SAMPLE_TOTAL_MINUTES;
    sourceUrl = SAMPLE_PLAYLIST.externalUrl;
  } else if (input.useTopTracks) {
    if (!hasSpotifyCredentials()) {
      throw new AppError(PublicErrorCode.SPOTIFY_CONFIG, 500);
    }
    if (!input.accessToken) {
      throw new AppError(PublicErrorCode.SPOTIFY_AUTH_REQUIRED, 401);
    }
    playlist = await fetchUserTopTracks(input.accessToken);
    sourceUrl = playlist.externalUrl;
  } else if (input.url) {
    if (platform.id === "spotify" && !hasSpotifyCredentials()) {
      throw new AppError(PublicErrorCode.SPOTIFY_CONFIG, 500);
    }
    if (platform.id === "spotify" && !input.accessToken) {
      throw new AppError(PublicErrorCode.SPOTIFY_AUTH_REQUIRED, 401);
    }
    try {
      playlist = await platform.parseAndFetch(input.url, {
        accessToken: input.accessToken,
      });
      sourceUrl = input.url;
    } catch (error) {
      // Auto-fallback: blocked Spotify-generated playlists → top tracks.
      if (isBlockedPlaylistError(error) && input.accessToken) {
        playlist = await fetchUserTopTracks(input.accessToken);
        sourceUrl = playlist.externalUrl;
        sourceFallback = "top_tracks_from_blocked_playlist";
        enrichmentNotice =
          "That Spotify-generated playlist can’t be read by apps, so this report uses your top tracks instead.";
      } else {
        throw error;
      }
    }
  } else {
    playlist = SAMPLE_PLAYLIST;
    isSample = true;
    playCounts = playCounts ?? SAMPLE_PLAY_COUNTS;
    totalMinutes = totalMinutes ?? SAMPLE_TOTAL_MINUTES;
    sourceUrl = SAMPLE_PLAYLIST.externalUrl;
  }

  playlist = capTracks(playlist);

  const detections = await detectAiTracks(playlist.tracks);

  // Free tier: individual GET /albums/{id} (Dev Mode removed batch /albums?ids=
  // which 403'd). Prefer user token; fall back to client-credentials for album
  // P-lines (singles work with app tokens; batch did not).
  let spotifyToken = isSample ? undefined : input.accessToken;
  let userAccessToken = Boolean(spotifyToken);
  if (!isSample && !spotifyToken) {
    try {
      const { getSpotifyAccessToken, hasSpotifyCredentials } = await import(
        "@/lib/spotify/client"
      );
      if (hasSpotifyCredentials()) {
        spotifyToken = await getSpotifyAccessToken();
        userAccessToken = false;
      }
    } catch {
      // Continue without Spotify album meta.
    }
  }

  const {
    results: rightsByTrackId,
    pendingTrackIds,
    spotifyMetaApplied,
  } = await resolveTrackRights({
    tracks: playlist.tracks,
    accessToken: spotifyToken,
    useSample: isSample,
    maxNetworkLookups: isSample ? 0 : DEFAULT_RIGHTS_LOOKUP_BATCH,
    userAccessToken,
  });

  // Ensure tracks without a master stay pending so the UI shows in-progress
  // and enrich can retry Spotify album meta while the user session is alive.
  const pending = new Set(pendingTrackIds);
  if (!isSample) {
    for (const [id, res] of rightsByTrackId) {
      if (!res.masterOwner && (res.isrc || res.matchStatus === "pending")) {
        pending.add(id);
        if (res.matchStatus !== "pending" && res.matchStatus !== "matched") {
          rightsByTrackId.set(id, {
            ...res,
            matchStatus: "pending",
            notes: [
              ...(res.notes ?? []),
              "Master owner pending Spotify album meta / enrich",
            ],
          });
        }
      }
    }
  }

  const { enrichedTracks, topArtists, economics, aiTrackCount } =
    buildEconomics({
      tracks: playlist.tracks,
      detections,
      playCounts,
      totalMinutes,
      rightsByTrackId,
    });

  const enrichment = isSample
    ? enrichmentSummaryFromResolve(rightsByTrackId, [], undefined, true)
    : enrichmentSummaryFromResolve(
        rightsByTrackId,
        [...pending],
        enrichmentNotice,
        spotifyMetaApplied,
      );

  return saveReport({
    platform: platform.id,
    sourceUrl,
    title: playlist.name,
    year: inferYear(playlist.name),
    totalMinutes,
    tracks: enrichedTracks,
    topArtists,
    economics,
    aiTrackCount,
    isSample,
    sourceFallback,
    enrichment,
    methodologyNotes: [
      "Wrapped story share links are not a public API — this report uses your Top Songs playlist, top tracks, and optional minutes / play counts.",
      "Live playlist tracks require Spotify Authorization Code login; you must own or collaborate on the playlist.",
      "Spotify-generated playlists (IDs starting with 37i9dQZEVX) fall back to your top tracks when connected.",
      "“Use my top tracks” calls /me/top/tracks (medium_term) as a Wrapped-adjacent proxy — not calendar-year Wrapped.",
      "On Cloudflare Workers Free, Spotify album P-lines and MusicBrainz/MLC/Credits.fm matching run in small D1-cached batches so the report fills in progressively.",
      "Publishing credits partly from Credits.fm (CC BY 4.0), sourced from The MLC and MusicBrainz — https://credits.fm",
      "Reports are stored in Cloudflare D1 with a 7-day TTL.",
      "Recording rate defaults to US $0.00443/stream (Dynamoi Jan 2026); publishing ≈ 1/4 of that from Spotify’s ~80/20 split.",
      "Master share goes to the P-line / label owner. Artist take-home depends on contract and is never shown as a dollar amount.",
      "Royalty figures estimate revenue generated — not what each party actually received.",
    ],
  });
}
