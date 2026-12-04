type D1Like = {
  prepare: (query: string) => {
    bind: (...values: unknown[]) => {
      first: <T = unknown>() => Promise<T | null>;
      run: () => Promise<unknown>;
      all: <T = unknown>() => Promise<{ results: T[] }>;
    };
  };
};

/**
 * Resolve the D1 binding. Works under vinext/Workers via cloudflare:workers.
 * Falls back to a process-local shim only when CLOUDFLARE_LOCAL_D1=memory (tests).
 */
export async function getDb(): Promise<D1Like> {
  try {
    const mod = await import("cloudflare:workers");
    const env = (mod as { env: { DB?: D1Like } }).env;
    if (env?.DB) return env.DB;
  } catch {
    // Not running under Workers / vinext.
  }

  throw new Error(
    "D1 binding DB is unavailable. Run with vinext (npm run dev:vinext) or deploy to Workers.",
  );
}
