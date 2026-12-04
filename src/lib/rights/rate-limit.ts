/** Simple global min-interval gate (MusicBrainz asks ≤ 1 req/sec). */
let lastAt = 0;

export async function waitForSlot(minIntervalMs = 1100): Promise<void> {
  const now = Date.now();
  const wait = Math.max(0, lastAt + minIntervalMs - now);
  if (wait > 0) {
    await new Promise((r) => setTimeout(r, wait));
  }
  lastAt = Date.now();
}
