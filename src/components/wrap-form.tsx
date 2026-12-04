"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  Loader2Icon,
  LogOutIcon,
  SparklesIcon,
  TrendingUpIcon,
  UserIcon,
} from "lucide-react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { sameOriginInit } from "@/lib/http/client-fetch";

type AuthStatus = {
  authenticated: boolean;
  displayName: string | null;
  userId: string | null;
  credentialsConfigured: boolean;
};

function oauthMessages(spotify: string | null, reason: string | null) {
  if (spotify === "connected") {
    return {
      notice:
        "Spotify connected. Paste a playlist you own, or use your top tracks.",
      error: null as string | null,
    };
  }
  if (spotify === "denied") {
    return {
      notice: null as string | null,
      error: "Spotify authorization was denied.",
    };
  }
  if (spotify === "error") {
    const hint =
      reason === "token_exchange_failed"
        ? "Token exchange failed — confirm the redirect URI matches this site in the Spotify developer dashboard."
        : `Spotify login failed (${reason ?? "unknown"}).`;
    return {
      notice: null as string | null,
      error: hint,
    };
  }
  return { notice: null as string | null, error: null as string | null };
}

export function WrapForm() {
  const router = useRouter();
  const [spotifyParam, setSpotifyParam] = useState<string | null>(null);
  const [reasonParam, setReasonParam] = useState<string | null>(null);
  const oauth = oauthMessages(spotifyParam, reasonParam);

  const [url, setUrl] = useState("");
  const [totalMinutes, setTotalMinutes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [pending, startTransition] = useTransition();

  const shownNotice = notice ?? oauth.notice;
  const shownError = error ?? oauth.error;

  // Read OAuth flash params without useSearchParams (avoids Suspense “Loading form…”).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const spotify = params.get("spotify");
    const reason = params.get("reason");
    if (spotify) {
      setSpotifyParam(spotify);
      setReasonParam(reason);
      router.replace("/", { scroll: false });
    }
  }, [router]);

  async function refreshAuth() {
    const res = await fetch(
      "/api/auth/status",
      sameOriginInit({ cache: "no-store" }),
    );
    if (!res.ok) return;
    const data = (await res.json()) as AuthStatus;
    setAuth(data);
  }

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch(
        "/api/auth/status",
        sameOriginInit({ cache: "no-store" }),
      );
      if (!res.ok || cancelled) return;
      const data = (await res.json()) as AuthStatus;
      if (!cancelled) setAuth(data);
    })();
    return () => {
      cancelled = true;
    };
  }, [spotifyParam]);

  async function logout() {
    const res = await fetch(
      "/api/auth/logout",
      sameOriginInit({ method: "POST" }),
    );
    if (!res.ok) {
      setError("Could not disconnect. Refresh and try again.");
      return;
    }
    setAuth({
      authenticated: false,
      displayName: null,
      userId: null,
      credentialsConfigured: auth?.credentialsConfigured ?? true,
    });
    setNotice("Disconnected from Spotify.");
    setError(null);
  }

  async function submit(mode: "url" | "sample" | "topTracks") {
    setError(null);
    setNotice(null);
    const minutes = totalMinutes.trim() ? Number(totalMinutes) : undefined;

    if (totalMinutes.trim() && (!minutes || minutes <= 0)) {
      setError("Total minutes must be a positive number.");
      return;
    }

    if (mode !== "sample" && !auth?.authenticated) {
      setError("Connect Spotify first to analyze your listening.");
      return;
    }

    const res = await fetch(
      "/api/ingest",
      sameOriginInit({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: mode === "url" ? url.trim() : undefined,
          useSample: mode === "sample",
          useTopTracks: mode === "topTracks",
          platform: "spotify",
          totalMinutes: minutes,
        }),
      }),
    );

    const data = (await res.json()) as {
      error?: string;
      code?: string;
      url?: string;
    };
    if (!res.ok) {
      setError(data.error ?? "Something went wrong");
      if (data.code === "SPOTIFY_AUTH_REQUIRED") {
        void refreshAuth();
      }
      if (data.code === "SPOTIFY_PLAYLIST_BLOCKED") {
        setNotice(
          "That playlist can’t be read by apps. If you’re connected, try again — we’ll fall back to your top tracks automatically.",
        );
      }
      return;
    }

    startTransition(() => {
      if (data.url) router.push(data.url);
    });
  }

  return (
    <form
      className="flex w-full flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        void submit("url");
      }}
    >
      <div className="flex flex-col gap-3 rounded-xl border border-border/50 bg-background/40 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Spotify account</p>
            <p className="text-sm text-muted-foreground">
              {auth?.authenticated
                ? `Signed in as ${auth.displayName ?? auth.userId ?? "Spotify user"}`
                : "Required for live playlists and top tracks"}
            </p>
          </div>
          {auth?.authenticated ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void logout()}
            >
              <LogOutIcon data-icon="inline-start" />
              Disconnect
            </Button>
          ) : (
            <Button type="button" size="sm" asChild>
              <a href="/api/auth/login">
                <UserIcon data-icon="inline-start" />
                Connect Spotify
              </a>
            </Button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="wrapped-url">Spotify playlist URL (you must own it)</Label>
        <Input
          id="wrapped-url"
          type="url"
          inputMode="url"
          placeholder="https://open.spotify.com/playlist/…"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          disabled={pending}
        />
        <p className="text-sm text-muted-foreground">
          Spotify-generated Top Songs links (IDs starting with{" "}
          <code className="text-xs">37i9dQZEVX</code>) can&apos;t be read by
          apps — when you&apos;re connected we automatically fall back to your
          top tracks.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="minutes">Total minutes listened (optional)</Label>
        <Input
          id="minutes"
          type="number"
          min={1}
          placeholder="e.g. 48720"
          value={totalMinutes}
          onChange={(e) => setTotalMinutes(e.target.value)}
          disabled={pending}
        />
        <p className="text-sm text-muted-foreground">
          Improves royalty estimates when play counts are not available.
        </p>
      </div>

      {shownNotice ? (
        <Alert>
          <AlertTitle>Ready</AlertTitle>
          <AlertDescription>{shownNotice}</AlertDescription>
        </Alert>
      ) : null}

      {shownError ? (
        <Alert variant="destructive">
          <AlertTitle>Could not build report</AlertTitle>
          <AlertDescription>{shownError}</AlertDescription>
        </Alert>
      ) : null}

      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Button
          type="submit"
          disabled={pending || !url.trim() || !auth?.authenticated}
          className="sm:flex-1"
        >
          {pending ? (
            <Loader2Icon data-icon="inline-start" className="animate-spin" />
          ) : null}
          Analyze playlist
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={pending || !auth?.authenticated}
          className="sm:flex-1"
          onClick={() => void submit("topTracks")}
        >
          <TrendingUpIcon data-icon="inline-start" />
          Use my top tracks
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          className="sm:flex-1"
          onClick={() => void submit("sample")}
        >
          <SparklesIcon data-icon="inline-start" />
          Try sample Wrapped
        </Button>
      </div>
    </form>
  );
}
