import type { TrackRightsResolution } from "./types";
import { getDb } from "@/lib/cloudflare/db";

function safeIsrc(isrc: string): string {
  return isrc.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function safeAlbumId(albumId: string): string {
  return albumId.replace(/[^A-Za-z0-9]/g, "");
}

export type AlbumCachePayload = {
  pLine?: string;
  cLine?: string;
  label?: string;
  lookedUp?: boolean;
};

export async function readIsrcCache(
  isrc: string,
): Promise<TrackRightsResolution | null> {
  const key = safeIsrc(isrc);
  if (!key) return null;

  try {
    const db = await getDb();
    const row = await db
      .prepare(`SELECT payload FROM isrc_cache WHERE isrc = ?`)
      .bind(key)
      .first<{ payload: string }>();
    if (!row?.payload) return null;
    const parsed = JSON.parse(row.payload) as TrackRightsResolution;
    return { ...parsed, cacheHit: true };
  } catch {
    return null;
  }
}

export async function writeIsrcCache(
  isrc: string,
  value: TrackRightsResolution,
): Promise<void> {
  const key = safeIsrc(isrc);
  if (!key) return;

  try {
    const db = await getDb();
    const toStore = { ...value, cacheHit: false };
    await db
      .prepare(
        `INSERT INTO isrc_cache (isrc, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(isrc) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at`,
      )
      .bind(key, JSON.stringify(toStore), new Date().toISOString())
      .run();
  } catch {
    // Cache is best-effort — Free ingest may skip rights network path entirely.
  }
}

export async function readAlbumCache(
  albumId: string,
): Promise<AlbumCachePayload | null> {
  const key = safeAlbumId(albumId);
  if (!key) return null;

  try {
    const db = await getDb();
    const row = await db
      .prepare(`SELECT payload FROM album_cache WHERE album_id = ?`)
      .bind(key)
      .first<{ payload: string }>();
    if (!row?.payload) return null;
    return JSON.parse(row.payload) as AlbumCachePayload;
  } catch {
    return null;
  }
}

export async function writeAlbumCache(
  albumId: string,
  value: AlbumCachePayload,
): Promise<void> {
  const key = safeAlbumId(albumId);
  if (!key) return;

  try {
    const db = await getDb();
    await db
      .prepare(
        `INSERT INTO album_cache (album_id, payload, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(album_id) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at`,
      )
      .bind(key, JSON.stringify(value), new Date().toISOString())
      .run();
  } catch {
    // Best-effort — table may not exist until migration 0002 is applied.
  }
}

/** Credits.fm ISRC lookup cache (including negatives). Default TTL 7 days. */
export const CREDITS_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type CreditsCachePayload = {
  isrc: string;
  iswc?: string;
  mlcSongCode?: string;
  writers: Array<{ name: string; ipi?: string; role?: string }>;
  publishers: Array<{ name: string; ipi?: string; role?: string }>;
  empty: boolean;
};

export async function readCreditsCache(
  isrc: string,
): Promise<CreditsCachePayload | null> {
  const key = safeIsrc(isrc);
  if (!key) return null;

  try {
    const db = await getDb();
    const row = await db
      .prepare(
        `SELECT payload, expires_at FROM credits_cache WHERE isrc = ?`,
      )
      .bind(key)
      .first<{ payload: string; expires_at: number }>();
    if (!row?.payload) return null;
    if (Number(row.expires_at) < Date.now()) {
      await db
        .prepare(`DELETE FROM credits_cache WHERE isrc = ?`)
        .bind(key)
        .run();
      return null;
    }
    return JSON.parse(row.payload) as CreditsCachePayload;
  } catch {
    return null;
  }
}

export async function writeCreditsCache(
  isrc: string,
  value: CreditsCachePayload,
  ttlMs = CREDITS_CACHE_TTL_MS,
): Promise<void> {
  const key = safeIsrc(isrc);
  if (!key) return;

  try {
    const db = await getDb();
    const now = Date.now();
    await db
      .prepare(
        `INSERT INTO credits_cache (isrc, payload, updated_at, expires_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(isrc) DO UPDATE SET
           payload = excluded.payload,
           updated_at = excluded.updated_at,
           expires_at = excluded.expires_at`,
      )
      .bind(
        key,
        JSON.stringify(value),
        new Date(now).toISOString(),
        now + ttlMs,
      )
      .run();
  } catch {
    // Best-effort — table may not exist until migration 0003 is applied.
  }
}
