import { nanoid } from "nanoid";
import type { WrappedReport } from "@/lib/types";
import { getDb } from "@/lib/cloudflare/db";

const ID_PATTERN = /^[A-Za-z0-9_-]{16,48}$/;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;

function assertSafeId(id: string): string {
  if (!ID_PATTERN.test(id)) {
    throw new Error("Invalid report id");
  }
  return id;
}

export async function saveReport(
  report: Omit<WrappedReport, "id" | "createdAt"> & {
    id?: string;
    createdAt?: string;
  },
): Promise<WrappedReport> {
  const id = assertSafeId(report.id ?? nanoid(21));
  const full: WrappedReport = {
    ...report,
    id,
    createdAt: report.createdAt ?? new Date().toISOString(),
  };
  const expiresAt = Date.now() + TTL_MS;
  const db = await getDb();

  await db
    .prepare(
      `INSERT INTO reports (id, created_at, expires_at, payload)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         created_at = excluded.created_at,
         expires_at = excluded.expires_at,
         payload = excluded.payload`,
    )
    .bind(full.id, full.createdAt, expiresAt, JSON.stringify(full))
    .run();

  return full;
}

export async function getReport(id: string): Promise<WrappedReport | null> {
  let safeId: string;
  try {
    safeId = assertSafeId(id);
  } catch {
    return null;
  }

  const db = await getDb();
  const row = await db
    .prepare(
      `SELECT payload, expires_at AS expiresAt FROM reports WHERE id = ?`,
    )
    .bind(safeId)
    .first<{ payload: string; expiresAt: number }>();

  if (!row) return null;

  if (row.expiresAt <= Date.now()) {
    await db.prepare(`DELETE FROM reports WHERE id = ?`).bind(safeId).run();
    return null;
  }

  try {
    return JSON.parse(row.payload) as WrappedReport;
  } catch {
    return null;
  }
}
