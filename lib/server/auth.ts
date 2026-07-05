import 'server-only'
import { ApiError } from '@/lib/core/errors'
import { getSupabaseAuthVerifier } from '@/lib/db/supabase-server'

/**
 * Verified tokens are cached until their JWT expiry so repeat moves in the
 * same warm serverless instance skip the network round trip to Supabase
 * Auth (the single biggest chunk of per-move latency). First sight of any
 * token is still fully verified server-side.
 */
const verifiedTokens = new Map<string, { userId: string; expiresAt: number }>()
const CACHE_MAX = 1000

function jwtExpiryMs(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64').toString())
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

/**
 * Verifies the caller's Supabase JWT (sent as a Bearer token by the client)
 * and returns their auth uid. Anonymous sessions are real authenticated
 * users — the uid is the stable rejoin identity.
 */
export async function requireUser(req: Request): Promise<{ userId: string }> {
  const header = req.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  if (!token) throw new ApiError(401, 'Missing Authorization bearer token')

  const cached = verifiedTokens.get(token)
  if (cached && cached.expiresAt > Date.now() + 5_000) {
    return { userId: cached.userId }
  }

  const { data, error } = await getSupabaseAuthVerifier().auth.getUser(token)
  if (error || !data.user) throw new ApiError(401, 'Invalid or expired session')

  if (verifiedTokens.size >= CACHE_MAX) {
    const oldest = verifiedTokens.keys().next().value
    if (oldest) verifiedTokens.delete(oldest)
  }
  verifiedTokens.set(token, {
    userId: data.user.id,
    expiresAt: jwtExpiryMs(token) ?? Date.now() + 60_000,
  })
  return { userId: data.user.id }
}
