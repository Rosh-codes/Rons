import path from 'node:path'
import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Engines and core are plain TS; nothing exotic needed here.
  reactStrictMode: true,
  // A stray lockfile above this repo otherwise makes Next mis-infer the root.
  outputFileTracingRoot: path.join(__dirname),
}

export default nextConfig
