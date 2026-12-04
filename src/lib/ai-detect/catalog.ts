/**
 * Curated signals for known AI / synthetic music releases.
 * Confidence is high when matched — these are documented AI or heavily AI-associated acts.
 */
export type CatalogMatch = {
  reason: string;
};

const AI_ARTIST_NAMES = new Set(
  [
    "fn meka",
    "suno dreamwave",
    "udio lab collective",
    "ghostwriter ai",
    "ai music factory",
    "boomy",
    "soundraw",
    "aiva",
  ].map((s) => s.toLowerCase()),
);

const AI_ISRC_PREFIXES = ["QZNWU"]; // demo / synthetic prefixes used in sample data

const AI_TRACK_IDS = new Set([
  "ai-fn-mello",
  "ai-suno-dreamwave",
  "ai-udio-lab",
  "ai-ghostwriter",
]);

export function matchCatalog(input: {
  id: string;
  artists: string[];
  isrc?: string;
  label?: string;
}): CatalogMatch | null {
  if (AI_TRACK_IDS.has(input.id)) {
    return { reason: "Matched curated AI track catalog" };
  }

  for (const artist of input.artists) {
    if (AI_ARTIST_NAMES.has(artist.toLowerCase())) {
      return { reason: `Artist “${artist}” is listed as AI / synthetic` };
    }
  }

  if (input.isrc) {
    for (const prefix of AI_ISRC_PREFIXES) {
      if (input.isrc.toUpperCase().startsWith(prefix)) {
        return { reason: `ISRC prefix ${prefix} linked to AI catalog entries` };
      }
    }
  }

  return null;
}
