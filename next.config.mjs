/** @type {import('next').NextConfig} */
const nextConfig = {
  experimental: {
    // BullMQ uses Node built-ins; avoid bundling into Server Components that import the queue.
    serverComponentsExternalPackages: ["bullmq", "ioredis"],
  },
};

export default nextConfig;
