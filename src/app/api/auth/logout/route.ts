import { NextResponse } from "next/server";
import { clearSpotifySession } from "@/lib/spotify/session";
import { isSameOriginRequest } from "@/lib/http/origin";

/** POST-only logout — CSRF-safe via same-origin Origin/Referer check. */
export async function POST(request: Request) {
  if (!(await isSameOriginRequest(request))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  await clearSpotifySession();
  return NextResponse.json({ ok: true });
}
