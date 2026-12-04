/** Minimal typing until `cf workers types` generates `.cloudflare/types`. */
declare module "cloudflare:workers" {
  interface D1PreparedStatement {
    bind(...values: unknown[]): D1PreparedStatement;
    first<T = unknown>(): Promise<T | null>;
    run(): Promise<unknown>;
    all<T = unknown>(): Promise<{ results: T[] }>;
  }

  interface D1Database {
    prepare(query: string): D1PreparedStatement;
  }

  export const env: {
    DB: D1Database;
    ASSETS?: unknown;
  };
}
