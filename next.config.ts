import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Disabled for Cloudflare Workers Free + vinext (avoids ISR requiring KV cache).
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
