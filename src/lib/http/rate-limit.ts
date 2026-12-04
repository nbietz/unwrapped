import { sha256HexSyncFallback } from "./web-crypto";

type Bucket = { timestamps: number[] };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 5_000;

/**
 * Simple in-memory sliding-window limiter (per isolate on Workers Free).
 * Evicts oldest keys when the map grows too large; resets on cold start.
 */
export function checkRateLimit(options: {
  key: string;
  limit: number;
  windowMs: number;
}): { allowed: boolean; retryAfterSec: number } {
  const now = Date.now();

  if (buckets.size > MAX_BUCKETS) {
    const drop = Math.floor(buckets.size / 2);
    let i = 0;
    for (const key of buckets.keys()) {
      buckets.delete(key);
      i += 1;
      if (i >= drop) break;
    }
  }

  const bucket = buckets.get(options.key) ?? { timestamps: [] };
  bucket.timestamps = bucket.timestamps.filter(
    (t) => now - t < options.windowMs,
  );

  if (bucket.timestamps.length >= options.limit) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSec = Math.max(
      1,
      Math.ceil((oldest + options.windowMs - now) / 1000),
    );
    buckets.set(options.key, bucket);
    return { allowed: false, retryAfterSec };
  }

  bucket.timestamps.push(now);
  buckets.set(options.key, bucket);
  return { allowed: true, retryAfterSec: 0 };
}

export function clientKeyFromRequest(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  const raw =
    (forwarded ? forwarded.split(",")[0]?.trim() : null) ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown";
  return sha256HexSyncFallback(raw).slice(0, 24);
}
