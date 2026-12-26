import type { NextConfig } from "next";

// Vinext also reads this file for the Cloudflare build, so Node settings apply
// only on Vercel or when ZAKUPAI_TARGET=node is set explicitly.
const node = Boolean(process.env.VERCEL) || process.env.ZAKUPAI_TARGET === "node";

const nextConfig: NextConfig = node
  ? {
      env: { ZAKUPAI_TARGET: "node" },
      serverExternalPackages: ["@libsql/client"],
      turbopack: {
        resolveAlias: {
          "cloudflare:workers": "./platform/node/workers.ts",
          "cloudflare:sockets": "./platform/node/sockets.ts",
        },
      },
    }
  : {};

export default nextConfig;
