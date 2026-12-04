import type { AiDetection } from "@/lib/types";
import { matchCatalog } from "./catalog";
import { matchHeuristics } from "./heuristics";
import { isSafeExternalHttpsUrl } from "./safe-url";

export type DetectableTrack = {
  id: string;
  name: string;
  artists: string[];
  album?: string;
  isrc?: string;
  label?: string;
  previewUrl?: string;
};

async function detectViaOptionalApi(
  track: DetectableTrack,
): Promise<AiDetection | null> {
  const apiKey = process.env.AI_MUSIC_DETECT_API_KEY;
  const endpoint = process.env.AI_MUSIC_DETECT_API_URL;
  if (!apiKey || !endpoint) return null;
  if (!isSafeExternalHttpsUrl(endpoint)) return null;

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-API-Key": apiKey,
      },
      body: JSON.stringify({
        spotifyTrackId: track.id,
        audioUrl: track.previewUrl,
      }),
      cache: "no-store",
    });

    if (!res.ok) return null;

    const data = (await res.json()) as {
      result?: {
        probability_ai_generated?: number;
        prediction?: string;
      };
      probability_ai_generated?: number;
      prediction?: string;
    };

    const probability =
      data.result?.probability_ai_generated ??
      data.probability_ai_generated ??
      0;
    const prediction =
      data.result?.prediction ?? data.prediction ?? "Unknown";

    if (probability >= 60) {
      return {
        status: probability >= 85 ? "confirmed" : "likely",
        confidence: Math.min(probability / 100, 0.99),
        reason: `Audio model: ${prediction} (${Math.round(probability)}% AI)`,
        layer: "model",
      };
    }
  } catch {
    // Optional layer — failures fall through to unknown.
  }

  return null;
}

export async function detectAiTrack(
  track: DetectableTrack,
): Promise<AiDetection> {
  const catalog = matchCatalog(track);
  if (catalog) {
    return {
      status: "confirmed",
      confidence: 0.95,
      reason: catalog.reason,
      layer: "catalog",
    };
  }

  const heuristic = matchHeuristics(track);
  if (heuristic) {
    return {
      status: "likely",
      confidence: heuristic.confidence,
      reason: heuristic.reason,
      layer: "heuristics",
    };
  }

  const model = await detectViaOptionalApi(track);
  if (model) return model;

  return {
    status: "unknown",
    confidence: 0.4,
    reason: "No AI signals found (absence of a flag is not proof of human authorship)",
    layer: "none",
  };
}

const AI_DETECT_CONCURRENCY = 4;

async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;

  async function worker() {
    while (next < items.length) {
      const i = next;
      next += 1;
      results[i] = await fn(items[i]!);
    }
  }

  const workers = Array.from(
    { length: Math.min(concurrency, Math.max(items.length, 1)) },
    () => worker(),
  );
  await Promise.all(workers);
  return results;
}

export async function detectAiTracks(
  tracks: DetectableTrack[],
): Promise<Map<string, AiDetection>> {
  // Bound parallel optional AI HTTP calls — catalog/heuristics are sync-fast.
  const entries = await mapPool(tracks, AI_DETECT_CONCURRENCY, async (track) => {
    return [track.id, await detectAiTrack(track)] as const;
  });
  return new Map(entries);
}
