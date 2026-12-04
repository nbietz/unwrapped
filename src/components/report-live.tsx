"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ReportView } from "@/components/report-view";
import { sameOriginInit } from "@/lib/http/client-fetch";
import type { WrappedReport } from "@/lib/types";

type EnrichPayload = Pick<
  WrappedReport,
  | "tracks"
  | "topArtists"
  | "aiTrackCount"
  | "enrichment"
  | "sourceFallback"
  | "title"
> & {
  economics: Pick<
    WrappedReport["economics"],
    "aiStreamShare" | "aiRightsHolderPay" | "rightsHolderPayTotal"
  > &
    Partial<WrappedReport["economics"]>;
};

function clientNeedsEnrichment(report: WrappedReport): boolean {
  if (report.isSample) return false;
  if (report.enrichment?.status === "pending") return true;
  if ((report.enrichment?.pendingCount ?? 0) > 0) return true;
  // Stuck "complete" reports with unknown masters still need Spotify meta.
  return report.tracks.some((t) => {
    const res = t.royalty?.resolution;
    const hasMaster = Boolean(res?.masterOwner || t.pLine || t.label);
    return !hasMaster && Boolean(t.isrc || res?.isrc || t.albumId);
  });
}

export function ReportLive({ initial }: { initial: WrappedReport }) {
  const [report, setReport] = useState(initial);
  const inflight = useRef(false);
  const idleRounds = useRef(0);

  const tick = useCallback(async () => {
    if (inflight.current) return;
    if (!clientNeedsEnrichment(report)) return;
    inflight.current = true;
    try {
      const res = await fetch(
        `/api/reports/${report.id}/enrich`,
        sameOriginInit({ method: "POST" }),
      );
      if (!res.ok) return;
      const data = (await res.json()) as EnrichPayload;
      const prevMatched = report.enrichment?.matchedCount ?? 0;
      const nextMatched = data.enrichment?.matchedCount ?? prevMatched;

      setReport((prev) => ({
        ...prev,
        tracks: data.tracks ?? prev.tracks,
        topArtists: data.topArtists ?? prev.topArtists,
        aiTrackCount: data.aiTrackCount ?? prev.aiTrackCount,
        enrichment: data.enrichment ?? prev.enrichment,
        sourceFallback: data.sourceFallback ?? prev.sourceFallback,
        title: data.title ?? prev.title,
        economics: {
          ...prev.economics,
          ...data.economics,
          aiStreamShare:
            data.economics?.aiStreamShare ?? prev.economics.aiStreamShare,
          aiRightsHolderPay:
            data.economics?.aiRightsHolderPay ??
            prev.economics.aiRightsHolderPay,
          rightsHolderPayTotal:
            data.economics?.rightsHolderPayTotal ??
            prev.economics.rightsHolderPayTotal,
        },
      }));

      if (nextMatched === prevMatched && data.enrichment?.status === "complete") {
        idleRounds.current += 1;
      } else {
        idleRounds.current = 0;
      }

      const full = await fetch(`/api/reports/${report.id}`, {
        cache: "no-store",
      });
      if (full.ok) {
        const body = (await full.json()) as WrappedReport;
        setReport(body);
      }
    } finally {
      inflight.current = false;
    }
  }, [report, report.id]);

  const needsWork = clientNeedsEnrichment(report);

  useEffect(() => {
    if (!needsWork) return;
    // Stop hammering after several no-progress complete rounds (e.g. logged out,
    // Spotify meta impossible).
    if (idleRounds.current >= 12) return;
    void tick();
    const id = window.setInterval(() => {
      void tick();
    }, 2500);
    return () => window.clearInterval(id);
  }, [needsWork, tick]);

  return <ReportView report={report} />;
}
