import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "unwrapped",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-04",
    observability: {
      enabled: true,
      traces: {
        enabled: true,
      },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      DB: bindings.d1({
        name: "wrapped-reports",
        id: "55b10bf8-fca7-46d8-a020-7ac6a230d519",
      }),
      SPOTIFY_CLIENT_ID: bindings.secret(),
      SPOTIFY_CLIENT_SECRET: bindings.secret(),
      SPOTIFY_REDIRECT_URI: bindings.secret(),
      // Free tier: small MB/MLC + Credits.fm batches; client polls /api/reports/:id/enrich.
      MAX_NETWORK_RIGHTS_LOOKUPS: bindings.text("3"),
      MAX_CREDITS_FM_LOOKUPS: bindings.text("3"),
    },
  }),
});
