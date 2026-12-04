import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReportLive } from "@/components/report-live";
import { Button } from "@/components/ui/button";
import { getReport } from "@/lib/reports/store";

async function ReportContent({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const report = await getReport(id);
  if (!report) notFound();
  return <ReportLive initial={report} />;
}

export default function ReportPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  return (
    <main className="flex flex-1 flex-col">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-6 pt-6">
        <Link
          href="/"
          className="font-[family-name:var(--font-display)] text-sm tracking-[0.18em] text-[var(--accent-warm)] uppercase"
        >
          Unwrapped
        </Link>
        <Button asChild variant="ghost" size="sm">
          <Link href="/">New report</Link>
        </Button>
      </div>
      <Suspense
        fallback={
          <div className="mx-auto w-full max-w-5xl px-6 py-16 text-muted-foreground">
            Loading report…
          </div>
        }
      >
        <ReportContent params={params} />
      </Suspense>
    </main>
  );
}
