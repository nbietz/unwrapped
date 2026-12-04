/**
 * Optional The MLC Public Search API client.
 * Auth: POST /oauth/token with username/password (or reuse MLC_API_TOKEN).
 * Skips cleanly when credentials are unset.
 */

type MlcTokenCache = { token: string; expiresAt: number };
let tokenCache: MlcTokenCache | null = null;

export function hasMlcCredentials(): boolean {
  return Boolean(
    process.env.MLC_API_TOKEN ||
      (process.env.MLC_API_USERNAME && process.env.MLC_API_PASSWORD),
  );
}

async function getMlcToken(): Promise<string | null> {
  if (!hasMlcCredentials()) return null;

  if (process.env.MLC_API_TOKEN) {
    return process.env.MLC_API_TOKEN;
  }

  if (tokenCache && Date.now() < tokenCache.expiresAt - 60_000) {
    return tokenCache.token;
  }

  const res = await fetch("https://public-api.themlc.com/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: process.env.MLC_API_USERNAME,
      password: process.env.MLC_API_PASSWORD,
    }),
    cache: "no-store",
  });

  if (!res.ok) {
    // Try alternate field names some MLC clients use.
    const alt = await fetch("https://public-api.themlc.com/oauth/token", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userName: process.env.MLC_API_USERNAME,
        passWord: process.env.MLC_API_PASSWORD,
      }),
      cache: "no-store",
    });
    if (!alt.ok) return null;
    const altData = (await alt.json()) as Record<string, unknown>;
    const token =
      (altData.access_token as string) ||
      (altData.accessToken as string) ||
      (altData.token as string);
    if (!token) return null;
    tokenCache = {
      token,
      expiresAt: Date.now() + Number(altData.expires_in ?? 3600) * 1000,
    };
    return token;
  }

  const data = (await res.json()) as Record<string, unknown>;
  const token =
    (data.access_token as string) ||
    (data.accessToken as string) ||
    (data.token as string);
  if (!token) return null;
  tokenCache = {
    token,
    expiresAt: Date.now() + Number(data.expires_in ?? 3600) * 1000,
  };
  return token;
}

export type MlcPublisherShare = {
  name: string;
  collectionShare: number;
};

export type MlcWorkResult = {
  mlcSongCode?: string;
  writers: Array<{ name: string; ipi?: string; role?: string }>;
  publishers: MlcPublisherShare[];
};

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && !Number.isNaN(Number(value))) {
    return Number(value);
  }
  return undefined;
}

function pickName(obj: Record<string, unknown>): string | undefined {
  for (const key of [
    "name",
    "partyName",
    "publisherName",
    "writerName",
    "fullName",
  ]) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim();
  }
  const first = obj.firstName ?? obj.writerFirstName;
  const last = obj.lastName ?? obj.writerLastName;
  if (typeof first === "string" || typeof last === "string") {
    return [first, last].filter((x) => typeof x === "string" && x).join(" ").trim();
  }
  return undefined;
}

function parseWork(payload: unknown): MlcWorkResult | null {
  if (!payload || typeof payload !== "object") return null;
  const work = payload as Record<string, unknown>;

  const mlcSongCode =
    (work.mlcsongCode as string) ||
    (work.mlcSongCode as string) ||
    (work.songCode as string) ||
    undefined;

  const writersRaw = (work.writers ??
    work.writerList ??
    work.songwriters ??
    []) as unknown[];
  const writers = writersRaw
    .map((w) => {
      if (!w || typeof w !== "object") return null;
      const row = w as Record<string, unknown>;
      const name = pickName(row);
      if (!name) return null;
      return {
        name,
        ipi: (row.ipi as string) || (row.ipiNumber as string) || undefined,
        role: (row.role as string) || (row.writerRole as string) || undefined,
      };
    })
    .filter((w): w is NonNullable<typeof w> => Boolean(w));

  const pubsRaw = (work.publishers ??
    work.publisherList ??
    work.originalPublishers ??
    []) as unknown[];
  const publishers = pubsRaw
    .map((p) => {
      if (!p || typeof p !== "object") return null;
      const row = p as Record<string, unknown>;
      const name = pickName(row);
      const share =
        asNumber(row.collectionShare) ??
        asNumber(row.collectableShare) ??
        asNumber(row.share) ??
        asNumber(row.ownershipShare);
      if (!name || share == null) return null;
      return { name, collectionShare: share };
    })
    .filter((p): p is MlcPublisherShare => Boolean(p));

  if (!writers.length && !publishers.length && !mlcSongCode) return null;
  return { mlcSongCode, writers, publishers };
}

export async function lookupMlcByIsrc(
  isrc: string,
): Promise<MlcWorkResult | null> {
  const token = await getMlcToken();
  if (!token) return null;

  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Try a few body shapes; MLC schema field names vary across docs revisions.
  const bodies = [
    { isrc },
    { isrcNumber: isrc },
    { recordingIsrc: isrc },
    [{ isrc }],
  ];

  let recordings: unknown[] = [];
  for (const body of bodies) {
    const res = await fetch("https://public-api.themlc.com/search/recordings", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      cache: "no-store",
    });
    if (!res.ok) continue;
    const data = await res.json();
    if (Array.isArray(data) && data.length) {
      recordings = data;
      break;
    }
  }
  if (!recordings.length) return null;

  const first = recordings[0] as Record<string, unknown>;
  const songCode =
    (first.mlcsongCode as string) ||
    (first.mlcSongCode as string) ||
    (first.songCode as string) ||
    (first.workId as string) ||
    undefined;

  if (!songCode) {
    // Some responses embed the work directly.
    return parseWork(first);
  }

  const workRes = await fetch(
    `https://public-api.themlc.com/work/id/${encodeURIComponent(songCode)}`,
    { headers, cache: "no-store" },
  );
  if (workRes.ok) {
    const work = await workRes.json();
    const parsed = parseWork(work);
    if (parsed) {
      return { ...parsed, mlcSongCode: parsed.mlcSongCode ?? songCode };
    }
  }

  const worksRes = await fetch("https://public-api.themlc.com/works", {
    method: "POST",
    headers,
    body: JSON.stringify([{ mlcsongCode: songCode }, { songCode }]),
    cache: "no-store",
  });
  if (!worksRes.ok) return { mlcSongCode: songCode, writers: [], publishers: [] };
  const works = (await worksRes.json()) as unknown[];
  const parsed = parseWork(works?.[0]);
  return parsed
    ? { ...parsed, mlcSongCode: parsed.mlcSongCode ?? songCode }
    : { mlcSongCode: songCode, writers: [], publishers: [] };
}
