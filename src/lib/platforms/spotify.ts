import { extractSpotifyPlaylistId } from "@/lib/spotify/parse-url";
import {
  fetchSpotifyPlaylist,
  isSpotifyGeneratedPlaylistId,
} from "@/lib/spotify/fetch-playlist";
import { AppError, PublicErrorCode } from "@/lib/http/errors";
import type { PlatformAdapter } from "./types";

export const spotifyAdapter: PlatformAdapter = {
  id: "spotify",
  label: "Spotify",
  available: true,
  async parseAndFetch(url, options) {
    const playlistId = extractSpotifyPlaylistId(url);
    if (!playlistId) {
      throw new AppError(PublicErrorCode.INVALID_REQUEST, 400);
    }
    if (isSpotifyGeneratedPlaylistId(playlistId)) {
      throw new AppError(PublicErrorCode.SPOTIFY_PLAYLIST_BLOCKED, 422);
    }
    if (!options?.accessToken) {
      throw new AppError(PublicErrorCode.SPOTIFY_AUTH_REQUIRED, 401);
    }
    return fetchSpotifyPlaylist(playlistId, options.accessToken);
  },
};
