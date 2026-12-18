import path from "node:path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  ...(process.env.FAMQ_CONTAINER_BUILD ? { output: "standalone" as const, outputFileTracingRoot: path.resolve(process.cwd(), "..") } : {}),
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
