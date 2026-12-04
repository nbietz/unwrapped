import { readCreditsCache, writeCreditsCache } from "./cache";

const BASE = "https://api.credits.fm/v1";

/** Free-tier Credits.fm lookups per Worker invocation (1 subrequest each). */
export const DEFAULT_CREDITS_FM_LOOKUPS = Number(
  process.env.MAX_CREDITS_FM_LOOKUPS ?? "3",
);

export type CreditsFmWriter = {
  name: string;
  ipi?: string;
  role?: string;
};

export type CreditsFmPublisher = {
  name: string;
  ipi?: string;
  role?: string;
};

export type CreditsFmResult = {
  isrc: string;
  iswc?: string;
  mlcSongCode?: string;
  writers: CreditsFmWriter[];
  publishers: CreditsFmPublisher[];
  /** True when the API returned 404 / empty songwriters (negative cache). */
  empty: boolean;
  rateLimited?: boolean;
};

type CreditsFmApiResponse = {
  isrc?: string;
  iswc?: string | null;
  mlc_song_code?: string | null;
  songwriters?: Array<{
    name?: string;
    ipi?: string | null;
    role?: string | null;
    publishers?: Array<{
      name?: string;
      ipi?: string | null;
      role?: string | null;
    }>;
  }>;
  error?: string;
};

function titleCaseName(name: string): string {
  return name
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

function parsePayload(isrc: string, data: CreditsFmApiResponse): CreditsFmResult {
  const writers: CreditsFmWriter[] = [];
  const publishers: CreditsFmPublisher[] = [];
  const seenPubs = new Set<string>();

  for (const sw of data.songwriters ?? []) {
    const name = sw.name?.trim();
    if (!name) continue;
    writers.push({
      name: titleCaseName(name),
      ipi: sw.ipi ?? undefined,
      role: sw.role ?? undefined,
    });
    for (const pub of sw.publishers ?? []) {
      const pubName = pub.name?.trim();
      if (!pubName) continue;
      const key = pubName.toUpperCase();
      if (seenPubs.has(key)) continue;
      seenPubs.add(key);
      publishers.push({
        name: titleCaseName(pubName),
        ipi: pub.ipi ?? undefined,
        role: pub.role ?? undefined,
      });
    }
  }

  return {
    isrc,
    iswc: data.iswc ?? undefined,
    mlcSongCode: data.mlc_song_code ?? undefined,
    writers,
    publishers,
    empty: writers.length === 0,
  };
}

/**
 * Per-ISRC Credits.fm lookup. Prefer single GET over batch — batch often
 * returns empty songwriter arrays. Optional CREDITS_FM_API_KEY via x-api-key
 * raises the rate limit from 15/min to 300/min.
 */
export async function lookupCreditsFmByIsrc(
  isrc: string,
): Promise<CreditsFmResult> {
  const key = isrc.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!key) {
    return { isrc, writers: [], publishers: [], empty: true };
  }

  const cached = await readCreditsCache(key);
  if (cached) return cached;

  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent":
      process.env.CREDITS_FM_USER_AGENT ??
      "Unwrapped/1.0 (https://unwrapped.nbietz.workers.dev; unwrapped-rights@nbietz.dev)",
  };
  const apiKey = process.env.CREDITS_FM_API_KEY?.trim();
  if (apiKey) headers["x-api-key"] = apiKey;

  let res: Response;
  try {
    res = await fetch(`${BASE}/isrc/${encodeURIComponent(key)}`, {
      headers,
      cache: "no-store",
    });
  } catch (err) {
    throw new Error(
      `Credits.fm network error: ${err instanceof Error ? err.message : "unknown"}`,
    );
  }

  if (res.status === 404) {
    const empty: CreditsFmResult = {
      isrc: key,
      writers: [],
      publishers: [],
      empty: true,
    };
    await writeCreditsCache(key, empty);
    return empty;
  }

  if (res.status === 429) {
    const retryAfter = res.headers.get("Retry-After");
    throw Object.assign(
      new Error(
        `Credits.fm rate limited${retryAfter ? ` (retry after ${retryAfter}s)` : ""}`,
      ),
      { rateLimited: true as const },
    );
  }

  if (!res.ok) {
    throw new Error(`Credits.fm ISRC lookup failed (${res.status})`);
  }

  const data = (await res.json()) as CreditsFmApiResponse;
  const parsed = parsePayload(key, data);
  await writeCreditsCache(key, parsed);
  return parsed;
}

export function creditsFmAttempted(notes: string[] | undefined): boolean {
  const joined = (notes ?? []).join(" ");
  return (
    joined.includes("Credits.fm:") ||
    joined.includes("Credits.fm error") ||
    joined.includes("Credits.fm rate limited")
  );
}

export function needsCreditsFmLookup(
  resolution: {
    publishingSource?: string;
    writers?: string[];
    notes?: string[];
  },
): boolean {
  if (resolution.publishingSource && resolution.publishingSource !== "none") {
    return false;
  }
  if ((resolution.writers?.length ?? 0) > 0) return false;
  return !creditsFmAttempted(resolution.notes);
}
