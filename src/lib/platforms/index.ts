import type { PlatformId } from "@/lib/types";
import { spotifyAdapter } from "./spotify";
import type { PlatformAdapter } from "./types";

const stub = (id: PlatformId, label: string): PlatformAdapter => ({
  id,
  label,
  available: false,
  async parseAndFetch() {
    throw new Error(
      `${label} Wrapped ingest is coming soon. Start with Spotify.`,
    );
  },
});

export const platforms: Record<PlatformId, PlatformAdapter> = {
  spotify: spotifyAdapter,
  apple: stub("apple", "Apple Music"),
  youtube: stub("youtube", "YouTube Music"),
};

export function getPlatform(id: PlatformId = "spotify"): PlatformAdapter {
  return platforms[id] ?? platforms.spotify;
}
