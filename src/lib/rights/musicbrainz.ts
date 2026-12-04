import { waitForSlot } from "./rate-limit";

const USER_AGENT =
  process.env.MUSICBRAINZ_USER_AGENT ??
  "Unwrapped/1.0 (https://unwrapped.nbietz.workers.dev; unwrapped-rights@nbietz.dev)";

export type MusicBrainzWorkInfo = {
  recordingId: string;
  recordingTitle?: string;
  workId?: string;
  workTitle?: string;
  iswcs: string[];
  writers: string[];
  publishers: string[];
  pLineLabels: string[];
};

async function mbFetch(url: string): Promise<Response> {
  let last: Response | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    await waitForSlot(1100 + attempt * 400);
    last = await fetch(url, {
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json",
      },
      cache: "no-store",
    });
    if (last.status !== 503 && last.status !== 429) return last;
  }
  return last!;
}

export async function lookupByIsrc(
  isrc: string,
): Promise<MusicBrainzWorkInfo | null> {
  const isrcRes = await mbFetch(
    `https://musicbrainz.org/ws/2/isrc/${encodeURIComponent(isrc)}?fmt=json`,
  );
  if (isrcRes.status === 404) return null;
  if (!isrcRes.ok) {
    throw new Error(`MusicBrainz ISRC lookup failed (${isrcRes.status})`);
  }

  const isrcData = (await isrcRes.json()) as {
    recordings?: Array<{ id: string; title?: string }>;
  };
  const recording = isrcData.recordings?.[0];
  if (!recording?.id) return null;

  const recRes = await mbFetch(
    `https://musicbrainz.org/ws/2/recording/${recording.id}?inc=work-rels+artist-rels+label-rels&fmt=json`,
  );
  if (!recRes.ok) {
    throw new Error(`MusicBrainz recording lookup failed (${recRes.status})`);
  }
  const rec = (await recRes.json()) as {
    title?: string;
    relations?: Array<{
      type?: string;
      "target-type"?: string;
      work?: { id: string; title?: string };
      artist?: { name?: string };
      label?: { name?: string };
    }>;
  };

  const pLineLabels = (rec.relations ?? [])
    .filter(
      (r) =>
        r["target-type"] === "label" &&
        (r.type === "phonographic copyright" || r.type === "copyright"),
    )
    .map((r) => r.label?.name)
    .filter((n): n is string => Boolean(n));

  const workRel = (rec.relations ?? []).find(
    (r) => r["target-type"] === "work" && r.work?.id,
  );
  if (!workRel?.work?.id) {
    return {
      recordingId: recording.id,
      recordingTitle: recording.title ?? rec.title,
      iswcs: [],
      writers: [],
      publishers: [],
      pLineLabels,
    };
  }

  const workRes = await mbFetch(
    `https://musicbrainz.org/ws/2/work/${workRel.work.id}?inc=artist-rels+label-rels&fmt=json`,
  );
  if (!workRes.ok) {
    throw new Error(`MusicBrainz work lookup failed (${workRes.status})`);
  }
  const work = (await workRes.json()) as {
    title?: string;
    iswcs?: string[];
    relations?: Array<{
      type?: string;
      artist?: { name?: string };
      label?: { name?: string };
    }>;
  };

  const writers = [
    ...new Set(
      (work.relations ?? [])
        .filter((r) => r.artist?.name && (r.type === "writer" || r.type === "composer" || r.type === "lyricist" || r.type === "composer-in-lyrics"))
        .map((r) => r.artist!.name!),
    ),
  ];

  const publishers = [
    ...new Set(
      (work.relations ?? [])
        .filter((r) => r.label?.name && (r.type === "publishing" || r.type === "publisher"))
        .map((r) => r.label!.name!),
    ),
  ];

  return {
    recordingId: recording.id,
    recordingTitle: recording.title ?? rec.title,
    workId: workRel.work.id,
    workTitle: work.title ?? workRel.work.title,
    iswcs: work.iswcs ?? [],
    writers,
    publishers,
    pLineLabels,
  };
}
