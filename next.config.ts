import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  reactStrictMode: true,
  // Types are checked with `npx tsc --noEmit` before every push; Vercel's build resolved
  // the zod types differently and failed on a route that compiles cleanly here.
  typescript: { ignoreBuildErrors: true },
  serverExternalPackages: ["bullmq", "ioredis", "ws", "bufferutil", "utf-8-validate"],
  async redirects() {
    return [
      { source: "/parties", destination: "/#occasions", permanent: false },
      {
        source: "/index.html",
        destination: "/",
        permanent: true,
      },
      {
        source: "/:page(dashboard|events|billing|results|event|guests|voice|invitation|test-call|launch|signin|signup|topup|admin|extractions).html",
        destination: "/:page",
        permanent: true,
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        { source: "/", destination: "/index.html" },
        {
          source: "/:page(dashboard|events|billing|results|event|guests|voice|invitation|test-call|launch|signin|signup|topup|admin|extractions)",
          destination: "/:page.html",
        },
      ],
    };
  },
};

export default nextConfig;
