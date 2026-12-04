import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import { ShareButton } from "@/components/share-button";
import {
  formatMinutes,
  formatMoney,
  formatNumber,
  formatPercent,
} from "@/lib/format";
import type { AiStatus, WrappedReport, WrappedTrack } from "@/lib/types";
import type { RightsPartyRole } from "@/lib/rights/types";

function aiBadge(status: AiStatus, pending: boolean) {
  if (pending && status === "unknown") {
    return <Badge variant="outline">AI check pending</Badge>;
  }
  if (status === "confirmed") {
    return <Badge variant="destructive">AI-generated</Badge>;
  }
  if (status === "likely") {
    return <Badge variant="secondary">Likely AI</Badge>;
  }
  return <Badge variant="outline">Human / unverified</Badge>;
}

function roleLabel(role: RightsPartyRole): string {
  switch (role) {
    case "master_owner":
      return "Master";
    case "publisher":
      return "Publisher";
    case "writer":
      return "Writer";
    case "artist_contract":
      return "Artist (contract)";
  }
}

function trackMatchStatus(
  track: WrappedTrack,
  pendingIds: Set<string>,
  fillingMasters: boolean,
) {
  const hasMaster = Boolean(
    track.royalty?.resolution.masterOwner || track.pLine || track.label,
  );
  if (pendingIds.has(track.id)) return "pending" as const;
  const status = track.royalty?.resolution.matchStatus;
  if (status === "pending") return "pending" as const;
  // While the report is still filling masters, don't label unknowns as final.
  if (!hasMaster && fillingMasters) return "pending" as const;
  if (status === "matched" || status === "sample") return status;
  const src = track.royalty?.resolution.publishingSource;
  if (src === "sample") return "sample" as const;
  if (src && src !== "none") return "matched" as const;
  if (hasMaster) return "matched" as const;
  if (status === "unmatched") return "unmatched" as const;
  return "unmatched" as const;
}

function publishingSourceBadge(
  track: WrappedTrack,
  pendingIds: Set<string>,
  fillingMasters: boolean,
) {
  const match = trackMatchStatus(track, pendingIds, fillingMasters);
  if (match === "pending") {
    return <Badge variant="secondary">Matching in progress</Badge>;
  }
  const src = track.royalty?.resolution.publishingSource;
  if (src === "mlc") return <Badge variant="secondary">MLC shares</Badge>;
  if (src === "musicbrainz_even")
    return <Badge variant="outline">MusicBrainz · even split</Badge>;
  if (src === "credits_fm_even")
    return <Badge variant="outline">Credits.fm · even split</Badge>;
  if (src === "sample") return <Badge variant="outline">Sample rights</Badge>;
  if (match === "matched") {
    return <Badge variant="outline">Master matched</Badge>;
  }
  return <Badge variant="outline">Publishing unmatched</Badge>;
}

function masterLabel(
  track: WrappedTrack,
  pendingIds: Set<string>,
  fillingMasters: boolean,
) {
  const match = trackMatchStatus(track, pendingIds, fillingMasters);
  if (match === "pending") return "Matching rights…";
  return (
    track.royalty?.resolution.masterOwner ||
    track.pLine ||
    track.label ||
    "Unknown master owner"
  );
}

export function ReportView({ report }: { report: WrappedReport }) {
  const { economics } = report;
  const rights = economics.rights;
  const diverted = economics.aiRightsHolderPay;
  const enrichment = report.enrichment;
  const pendingIds = new Set(enrichment?.pendingTrackIds ?? []);
  const missingMasters = report.tracks.filter((t) => {
    const res = t.royalty?.resolution;
    return !res?.masterOwner && !t.pLine && !t.label;
  }).length;
  // Show in-progress while pending OR while many masters are still unknown
  // (client keeps polling enrich with the user Spotify session).
  const mastersStillFilling =
    !report.isSample &&
    missingMasters > 0 &&
    missingMasters >= Math.ceil(report.tracks.length * 0.25);
  const showMatching =
    !report.isSample &&
    (enrichment?.status === "pending" ||
      pendingIds.size > 0 ||
      mastersStillFilling);
  const unmatchedHeavy =
    !showMatching &&
    (enrichment?.unmatchedCount ?? 0) > 0 &&
    report.aiTrackCount === 0 &&
    !report.isSample;

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-12 px-6 py-10 md:py-16">
      <header className="flex flex-col gap-6 animate-in fade-in duration-700">
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-[family-name:var(--font-display)] text-sm tracking-[0.2em] text-[var(--accent-warm)] uppercase">
            Unwrapped
          </p>
          {report.isSample ? <Badge variant="outline">Sample data</Badge> : null}
          <Badge variant="outline">{report.platform}</Badge>
          {showMatching ? (
            <Badge variant="secondary">Rights matching…</Badge>
          ) : null}
        </div>
        {enrichment?.notice ? (
          <p className="rounded-xl border border-border/60 bg-[var(--panel)] px-4 py-3 text-sm text-muted-foreground">
            {enrichment.notice}
          </p>
        ) : null}
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <h1 className="font-[family-name:var(--font-display)] text-4xl leading-tight tracking-tight text-balance md:text-5xl">
              {report.title}
            </h1>
            <p className="mt-3 text-lg text-muted-foreground">
              {showMatching ? (
                <>
                  Matching rights for{" "}
                  {enrichment?.pendingCount ||
                    pendingIds.size ||
                    missingMasters}{" "}
                  of {report.tracks.length} tracks
                  {enrichment
                    ? ` · ${enrichment.matchedCount} matched so far`
                    : ""}
                  . AI share updates as catalog matches land —{" "}
                  {report.aiTrackCount} flagged so far.
                </>
              ) : unmatchedHeavy ? (
                <>
                  {report.aiTrackCount} of {report.tracks.length} tracks flagged
                  as AI. Many tracks are still unmatched in rights databases, so
                  treat a low AI share as incomplete rather than definitive.
                </>
              ) : (
                <>
                  {report.aiTrackCount} of {report.tracks.length} top tracks
                  flagged as AI — an estimated {formatMoney(diverted)} of
                  generated rights-holder revenue steered toward AI catalog.
                </>
              )}
            </p>
          </div>
          <ShareButton path={`/w/${report.id}`} />
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 animate-in fade-in slide-in-from-bottom-2 duration-700">
        <Stat
          label="Minutes listened"
          value={formatMinutes(report.totalMinutes)}
        />
        <Stat
          label="Estimated streams"
          value={formatNumber(economics.totalStreams)}
          hint={
            economics.streamsAreEstimated
              ? "Rank-weighted estimate"
              : "From play counts"
          }
        />
        <Stat
          label="Generated (rights)"
          value={formatMoney(rights?.generatedTotal ?? economics.rightsHolderPayTotal)}
          hint={`Rec ${formatMoney(economics.rates.recordingPerStream)} + pub ~${formatMoney(economics.rates.publishingPerStream)} /stream`}
        />
        <Stat
          label="Spotify’s cut"
          value={formatMoney(economics.spotifyCutTotal)}
          hint="~1/3 of implied music revenue"
        />
      </section>

      {rights ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-[var(--panel)] p-6 md:p-8">
          <div className="flex flex-col gap-2">
            <h2 className="font-[family-name:var(--font-display)] text-2xl">
              Rights-holder breakdown
            </h2>
            <p className="text-muted-foreground">{rights.disclaimer}</p>
            <p className="text-sm text-muted-foreground">{rights.playCountBasis}</p>
            {showMatching ? (
              <p className="text-sm text-[var(--accent-warm)]">
                Master owners come from Spotify album metadata; publishing
                parties fill in via MusicBrainz/MLC in small Free-tier batches
                (cached in D1).
              </p>
            ) : null}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <Stat
              label="Recording pool"
              value={formatMoney(rights.recordingTotal)}
              hint="Master / P-line owners"
            />
            <Stat
              label="Publishing pool"
              value={formatMoney(rights.publishingTotal)}
              hint="Writers / publishers"
            />
            <Stat
              label="AI stream share"
              value={
                showMatching || unmatchedHeavy
                  ? "—"
                  : formatPercent(economics.aiStreamShare)
              }
              hint={
                showMatching
                  ? "Waiting on rights matches"
                  : unmatchedHeavy
                    ? "Incomplete — many unmatched"
                    : undefined
              }
            />
          </div>
          <Separator />
          <ul className="flex flex-col gap-3">
            {rights.totalsByHolder.slice(0, 12).map((holder) => (
              <li
                key={`${holder.role}-${holder.name}`}
                className="flex items-center justify-between gap-3 border-b border-border/40 pb-3 last:border-0"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{holder.name}</p>
                    <Badge variant="outline">{roleLabel(holder.role)}</Badge>
                  </div>
                  <p className="text-sm text-muted-foreground">
                    {holder.trackCount} track{holder.trackCount === 1 ? "" : "s"}
                  </p>
                </div>
                <p className="tabular-nums">{formatMoney(holder.amount)}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="grid gap-8 lg:grid-cols-[1.2fr_0.8fr]">
        <div className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-[var(--panel)] p-6 md:p-8">
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Where the money went
          </h2>
          <p className="text-muted-foreground">
            Recording rate ~{formatMoney(economics.rates.recordingPerStream)}
            /stream (Dynamoi US); publishing ~{formatMoney(economics.rates.publishingPerStream)}
            /stream from Spotify’s ~80/20 rights split. Estimates only.
          </p>
          <div className="mt-2 flex flex-col gap-3">
            <MoneyBar
              label="Human catalog (rights holders)"
              amount={economics.humanRightsHolderPay}
              total={economics.rightsHolderPayTotal + economics.spotifyCutTotal}
              tone="human"
            />
            <MoneyBar
              label="AI-flagged catalog (rights holders)"
              amount={economics.aiRightsHolderPay}
              total={economics.rightsHolderPayTotal + economics.spotifyCutTotal}
              tone="ai"
            />
            <MoneyBar
              label="Spotify platform cut"
              amount={economics.spotifyCutTotal}
              total={economics.rightsHolderPayTotal + economics.spotifyCutTotal}
              tone="platform"
            />
          </div>
          <Separator className="my-2" />
          <p className="text-sm text-muted-foreground">
            Implied listening spend: {formatMoney(economics.impliedListenerSpend)}.
            {showMatching || unmatchedHeavy
              ? " AI diversion updates once rights matching finishes — don’t treat 0% as definitive yet."
              : ` AI diversion in the royalty pool: ${formatMoney(diverted)}.`}
          </p>
        </div>

        <div className="flex flex-col gap-4 rounded-2xl border border-border/60 bg-[var(--panel)] p-6 md:p-8">
          <h2 className="font-[family-name:var(--font-display)] text-2xl">
            Top artists
          </h2>
          <ul className="flex flex-col gap-3">
            {report.topArtists.map((artist, index) => (
              <li
                key={artist.name}
                className="flex items-center justify-between gap-3 border-b border-border/40 pb-3 last:border-0"
              >
                <div>
                  <p className="font-medium">
                    <span className="mr-2 text-muted-foreground">
                      {index + 1}.
                    </span>
                    {artist.name}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {formatNumber(artist.estimatedStreams)} streams · artist cut
                    depends on contract
                  </p>
                </div>
                {artist.aiTrackCount > 0 ? (
                  <Badge variant="destructive">AI in set</Badge>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="flex flex-col gap-4">
        <h2 className="font-[family-name:var(--font-display)] text-2xl">
          Top tracks
        </h2>
        <ul className="flex flex-col gap-4">
          {report.tracks.map((track, index) => (
            <li
              key={track.id}
              className="flex flex-col gap-3 rounded-xl border border-border/50 bg-[var(--panel)] px-4 py-4"
              style={{ animationDelay: `${index * 40}ms` }}
            >
              <div className="grid gap-3 md:grid-cols-[auto_1fr_auto] md:items-start">
                <span className="text-sm text-muted-foreground tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate font-medium">{track.name}</p>
                    {aiBadge(
                      track.ai.status,
                      pendingIds.has(track.id) || showMatching,
                    )}
                    {publishingSourceBadge(track, pendingIds, showMatching)}
                  </div>
                  <p className="truncate text-sm text-muted-foreground">
                    {track.artists.join(", ")}
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {masterLabel(track, pendingIds, showMatching)}
                    {track.isrc ? ` · ISRC ${track.isrc}` : ""}
                  </p>
                </div>
                <div className="text-left text-sm md:text-right">
                  <p className="tabular-nums">
                    {formatNumber(track.estimatedStreams)} streams
                    {track.streamsAreEstimated ? "*" : ""}
                  </p>
                  <p className="text-muted-foreground tabular-nums">
                    {formatMoney(track.rightsHolderPay)} generated
                  </p>
                </div>
              </div>

              {track.royalty && !pendingIds.has(track.id) ? (
                <div className="border-t border-border/40 pt-3">
                  <div className="mb-2 flex flex-wrap gap-3 text-xs text-muted-foreground">
                    <span>
                      Recording {formatMoney(track.royalty.recordingPool)}
                    </span>
                    <span>
                      Publishing {formatMoney(track.royalty.publishingPool)}
                    </span>
                  </div>
                  <ul className="flex flex-col gap-1.5">
                    {track.royalty.parties
                      .filter(
                        (p) =>
                          p.role !== "artist_contract" &&
                          (p.amount > 0 ||
                            p.notes?.includes("depends on contract")),
                      )
                      .map((party) => (
                        <li
                          key={`${track.id}-${party.role}-${party.name}`}
                          className="flex items-center justify-between gap-3 text-sm"
                        >
                          <span className="min-w-0 truncate">
                            <span className="text-muted-foreground">
                              {roleLabel(party.role)} ·{" "}
                            </span>
                            {party.name}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-foreground">
                            {party.amount > 0
                              ? formatMoney(party.amount)
                              : "n/a"}
                          </span>
                        </li>
                      ))}
                    {track.royalty.parties
                      .filter((p) => p.role === "artist_contract")
                      .slice(0, 2)
                      .map((party) => (
                        <li
                          key={`${track.id}-artist-${party.name}`}
                          className="text-xs text-muted-foreground"
                        >
                          Artist {party.name}: depends on contract (not estimated)
                        </li>
                      ))}
                  </ul>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
        {economics.streamsAreEstimated ? (
          <p className="text-sm text-muted-foreground">
            * Stream counts estimated from playlist order and optional minutes.
          </p>
        ) : null}
      </section>

      <section className="rounded-2xl border border-border/60 bg-[var(--panel)] p-6 md:p-8">
        <h2 className="font-[family-name:var(--font-display)] text-xl">
          Methodology
        </h2>
        <ul className="mt-4 flex flex-col gap-2 text-sm text-muted-foreground">
          {report.methodologyNotes
            .filter(
              (note) =>
                !note.includes("III.13") &&
                !note.includes("Developer Policy §"),
            )
            .map((note) => (
              <li key={note}>• {note}</li>
            ))}
          {economics.citations.map((cite) => (
            <li key={cite}>• Source: {cite}</li>
          ))}
        </ul>
        <p className="mt-6 text-xs text-muted-foreground">
          Powered by Spotify
        </p>
        <p className="mt-2 text-xs text-muted-foreground">
          Publishing credits partly from{" "}
          <a
            href="https://credits.fm"
            className="underline underline-offset-2 hover:text-foreground"
            target="_blank"
            rel="noreferrer"
          >
            Credits.fm
          </a>{" "}
          (CC BY 4.0), sourced from The MLC and MusicBrainz.
        </p>
      </section>
    </div>
  );
}

function Stat({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-border/60 bg-[var(--panel)] p-5">
      <p className="text-xs tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className="mt-2 font-[family-name:var(--font-display)] text-3xl tracking-tight">
        {value}
      </p>
      {hint ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function MoneyBar({
  label,
  amount,
  total,
  tone,
}: {
  label: string;
  amount: number;
  total: number;
  tone: "human" | "ai" | "platform";
}) {
  const pct = total > 0 ? (amount / total) * 100 : 0;
  const color =
    tone === "human"
      ? "bg-[var(--accent-human)]"
      : tone === "ai"
        ? "bg-[var(--accent-ai)]"
        : "bg-[var(--accent-platform)]";

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="tabular-nums text-muted-foreground">
          {formatMoney(amount)}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full transition-all duration-700 ${color}`}
          style={{ width: `${Math.max(pct, amount > 0 ? 2 : 0)}%` }}
        />
      </div>
    </div>
  );
}
