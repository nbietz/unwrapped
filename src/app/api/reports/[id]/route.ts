import { NextResponse } from "next/server";
import { getReport } from "@/lib/reports/store";
import {
  checkRateLimit,
  clientKeyFromRequest,
} from "@/lib/http/rate-limit";

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const clientKey = clientKeyFromRequest(request);
  const limit = checkRateLimit({
    key: `report:${clientKey}`,
    limit: 60,
    windowMs: 60_000,
  });
  if (!limit.allowed) {
    return NextResponse.json(
      { error: "Too many requests" },
      {
        status: 429,
        headers: { "Retry-After": String(limit.retryAfterSec) },
      },
    );
  }

  const { id } = await context.params;
  const report = await getReport(id);
  if (!report) {
    return NextResponse.json({ error: "Report not found" }, { status: 404 });
  }
  return NextResponse.json(report, {
    headers: {
      "Cache-Control": "private, no-store",
    },
  });
}
