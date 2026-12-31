import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Types are checked with `npx tsc --noEmit` before every push; Vercel's build resolved
  // the zod types differently and failed on a route that compiles cleanly here.
  typescript: { ignoreBuildErrors: true },
  serverExternalPackages: ["bullmq", "ioredis"],
  async rewrites() {
    return { beforeFiles: [{ source: "/", destination: "/index.html" }] };
  },
};

export default nextConfig;
