import { NextResponse } from "next/server";
import { enrichReportStep } from "@/lib/rights/enrich";
import { getSpotifySession } from "@/lib/spotify/session";
import { PublicErrorCode } from "@/lib/http/errors";
import {
  checkRateLimit,
  clientKeyFromRequest,
} from "@/lib/http/rate-limit";
import { isSameOriginRequest } from "@/lib/http/origin";

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  if (!(await isSameOriginRequest(request))) {
    return NextResponse.json(
      { code: PublicErrorCode.INVALID_REQUEST, error: "Forbidden" },
      { status: 403 },
    );
  }

  const clientKey = clientKeyFromRequest(request);
  const limit = checkRateLimit({
    key: `enrich:${clientKey}`,
    limit: 30,
    windowMs: 60_000,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { code: PublicErrorCode.RATE_LIMITED, error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSec) },
      },
    );
  }

  const { id } = await context.params;
  // Prefer user session. Fall back to client-credentials for individual
  // GET /albums/{id} (batch endpoints 403 in Dev Mode; singles work with app token).
  const session = await getSpotifySession();
  let accessToken = session?.accessToken;
  let userAccessToken = Boolean(session?.accessToken);
  if (!accessToken) {
    try {
      const { getSpotifyAccessToken, hasSpotifyCredentials } = await import(
        "@/lib/spotify/client"
      );
      if (hasSpotifyCredentials()) {
        accessToken = await getSpotifyAccessToken();
        userAccessToken = false;
      }
    } catch {
      // MusicBrainz-only enrich still runs without Spotify.
    }
  }

  try {
    const report = await enrichReportStep(id, {
      accessToken,
      userAccessToken,
    });
    if (!report) {
      return NextResponse.json({ error: "Report not found" }, { status: 404 });
    }
    return NextResponse.json(
      {
        id: report.id,
        enrichment: report.enrichment,
        aiTrackCount: report.aiTrackCount,
        economics: {
          aiStreamShare: report.economics.aiStreamShare,
          aiRightsHolderPay: report.economics.aiRightsHolderPay,
          rightsHolderPayTotal: report.economics.rightsHolderPayTotal,
        },
        tracks: report.tracks,
        topArtists: report.topArtists,
        title: report.title,
        sourceFallback: report.sourceFallback,
      },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return NextResponse.json(
      { code: PublicErrorCode.INGEST_FAILED, error: "Enrichment failed" },
      { status: 500 },
    );
  }
}
