export type HeuristicMatch = {
  reason: string;
  confidence: number;
};

const ARTIST_PATTERNS = [
  /\bsuno\b/i,
  /\budio\b/i,
  /\bai[\s-]?generated\b/i,
  /\bai[\s-]?music\b/i,
  /\bghostwriter\b/i,
  /\bboomy\b/i,
  /\baiva\b/i,
  /\bsoundraw\b/i,
];

const LABEL_PATTERNS = [
  /\bsuno\b/i,
  /\budio\b/i,
  /\bai music\b/i,
  /\bgenerated\b/i,
  /\bsynthetic\b/i,
  /\bdistrokid ai\b/i,
];

export function matchHeuristics(input: {
  artists: string[];
  name: string;
  album?: string;
  label?: string;
}): HeuristicMatch | null {
  const haystacks = [
    ...input.artists,
    input.name,
    input.album ?? "",
    input.label ?? "",
  ];

  for (const artist of input.artists) {
    for (const pattern of ARTIST_PATTERNS) {
      if (pattern.test(artist)) {
        return {
          reason: `Artist name matches AI tooling pattern (${pattern.source})`,
          confidence: 0.72,
        };
      }
    }
  }

  for (const pattern of LABEL_PATTERNS) {
    if (input.label && pattern.test(input.label)) {
      return {
        reason: `Label/distributor metadata suggests AI release (${input.label})`,
        confidence: 0.68,
      };
    }
  }

  for (const text of haystacks) {
    if (/\b(made with suno|made with udio|suno\.ai|udio\.com)\b/i.test(text)) {
      return {
        reason: "Metadata explicitly references an AI music generator",
        confidence: 0.8,
      };
    }
  }

  return null;
}
