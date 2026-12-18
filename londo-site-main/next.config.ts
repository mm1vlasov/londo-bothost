import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.FAMQ_CONTAINER_BUILD ? { output: "standalone" as const, outputFileTracingRoot: path.resolve(process.cwd(), "..") } : {}),
  async headers() {
    return [{
      source: "/servers/:file*",
      headers: [{ key: "Cache-Control", value: "public, max-age=86400" }],
    }];
  },
  images: {
    remotePatterns: [
      {
        hostname: "cdn.discordapp.com",
        protocol: "https",
      },
    ],
  },
};

export default nextConfig;
