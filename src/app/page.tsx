import { WrapForm } from "@/components/wrap-form";

export default function HomePage() {
  return (
    <main className="relative flex flex-1 flex-col">
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -top-24 right-[-10%] size-[28rem] rounded-full bg-[var(--accent-warm)]/10 blur-3xl" />
        <div className="absolute bottom-0 left-[-5%] size-[22rem] rounded-full bg-[var(--accent-human)]/10 blur-3xl" />
      </div>

      <section className="relative mx-auto flex w-full max-w-6xl flex-1 flex-col justify-center gap-10 px-6 py-16 md:py-24 lg:grid lg:grid-cols-[1.05fr_0.95fr] lg:items-center lg:gap-16">
        <div className="flex flex-col gap-6 animate-in fade-in slide-in-from-left-2 duration-700">
          <p className="font-[family-name:var(--font-display)] text-sm tracking-[0.22em] text-[var(--accent-warm)] uppercase">
            Unwrapped
          </p>
          <h1 className="max-w-xl font-[family-name:var(--font-display)] text-5xl leading-[1.05] tracking-tight text-balance md:text-6xl">
            See which Wrapped hits are AI — and where the money went.
          </h1>
          <p className="max-w-lg text-lg text-muted-foreground text-pretty">
            Connect Spotify, paste your Top Songs playlist, and get AI flags
            plus estimated rights-holder payouts versus Spotify’s cut.
          </p>
        </div>

        <div className="rounded-3xl border border-border/60 bg-[var(--panel)] p-6 shadow-[0_30px_80px_rgb(0_0_0_/0.35)] backdrop-blur-sm md:p-8 animate-in fade-in slide-in-from-right-2 duration-700">
          <WrapForm />
          <p className="mt-6 text-xs leading-relaxed text-muted-foreground">
            Live playlists need Spotify login (you must own the playlist). Sample
            Wrapped works without signing in. Royalty numbers are educational
            estimates.
          </p>
          <p className="mt-3 text-xs text-muted-foreground">Powered by Spotify</p>
        </div>
      </section>
    </main>
  );
}
