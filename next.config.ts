import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  agentRules: false,
  experimental: {
    agentUpgrade: false,
  },
  outputFileTracingIncludes: {
    "/*": ["./generated/prisma/**/*"],
  },
};

export default nextConfig;
