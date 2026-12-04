import type { PlatformId } from "@/lib/types";
import type { SpotifyPlaylistResult } from "@/lib/spotify/fetch-playlist";

export type PlatformFetchOptions = {
  accessToken?: string;
};

export type PlatformAdapter = {
  id: PlatformId;
  label: string;
  available: boolean;
  parseAndFetch: (
    url: string,
    options?: PlatformFetchOptions,
  ) => Promise<SpotifyPlaylistResult>;
};
