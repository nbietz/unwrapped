import { NextResponse } from "next/server";
import { z } from "zod";
import { ingestWrapped } from "@/lib/ingest";
import { getSpotifySession } from "@/lib/spotify/session";
import {
  PublicErrorCode,
  toPublicError,
} from "@/lib/http/errors";
import {
  checkRateLimit,
  clientKeyFromRequest,
} from "@/lib/http/rate-limit";
import { isSameOriginRequest } from "@/lib/http/origin";

const bodySchema = z.object({
  url: z.string().url().optional().or(z.literal("")),
  platform: z.enum(["spotify", "apple", "youtube"]).optional(),
  totalMinutes: z.number().positive().optional(),
  playCounts: z.record(z.string(), z.number().nonnegative()).optional(),
  useSample: z.boolean().optional(),
  useTopTracks: z.boolean().optional(),
});

export async function POST(request: Request) {
  if (!(await isSameOriginRequest(request))) {
    return NextResponse.json(
      { code: PublicErrorCode.INVALID_REQUEST, error: "Forbidden" },
      { status: 403 },
    );
  }

  const clientKey = clientKeyFromRequest(request);
  const limit = checkRateLimit({
    key: `ingest:${clientKey}`,
    limit: 8,
    windowMs: 60_000,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      {
        code: PublicErrorCode.RATE_LIMITED,
        error:
          "Too many requests. Please wait a moment and try again.",
      },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSec) },
      },
    );
  }

  try {
    const json = await request.json();
    const parsed = bodySchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json(
        {
          code: PublicErrorCode.INVALID_REQUEST,
          error: "Invalid request.",
        },
        { status: 400 },
      );
    }

    const {
      url,
      platform,
      totalMinutes,
      playCounts,
      useSample,
      useTopTracks,
    } = parsed.data;

    if (!useSample && !useTopTracks && !url) {
      return NextResponse.json(
        {
          code: PublicErrorCode.INVALID_REQUEST,
          error:
            "Provide a Spotify playlist URL, use your top tracks, or try the sample.",
        },
        { status: 400 },
      );
    }

    const needsAuth = !useSample;
    const session = needsAuth ? await getSpotifySession() : null;

    if (needsAuth && !session?.accessToken) {
      return NextResponse.json(
        {
          code: PublicErrorCode.SPOTIFY_AUTH_REQUIRED,
          error:
            "Connect Spotify first, then analyze a playlist you own — or use your top tracks.",
        },
        { status: 401 },
      );
    }

    const report = await ingestWrapped({
      url: url || undefined,
      platform,
      totalMinutes,
      playCounts,
      useSample,
      useTopTracks,
      accessToken: session?.accessToken,
    });

    // Do not return the full report payload — share page loads by unguessable id.
    return NextResponse.json({
      id: report.id,
      url: `/w/${report.id}`,
    });
  } catch (error) {
    const pub = toPublicError(error);
    return NextResponse.json(
      { code: pub.code, error: pub.error },
      { status: pub.status },
    );
  }
}
