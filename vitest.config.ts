import path from 'node:path'
import { loadEnv } from 'vite'
import { defineConfig } from 'vitest/config'

export default defineConfig(({ mode }) => ({
  test: {
    environment: 'node',
    // Load .env.local etc. so the RLS integration test can reach Supabase.
    env: loadEnv(mode, process.cwd(), ''),
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      '@': path.resolve(__dirname),
    },
  },
}))
