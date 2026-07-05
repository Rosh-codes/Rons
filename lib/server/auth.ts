import 'server-only'
import { ApiError } from '@/lib/core/errors'
import { getSupabaseAuthVerifier } from '@/lib/db/supabase-server'

/**
 * Verifies the caller's Supabase JWT (sent as a Bearer token by the client)
 * and returns their auth uid. Anonymous sessions are real authenticated
 * users — the uid is the stable rejoin identity.
 */
export async function requireUser(req: Request): Promise<{ userId: string }> {
  const header = req.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  if (!token) throw new ApiError(401, 'Missing Authorization bearer token')
  const { data, error } = await getSupabaseAuthVerifier().auth.getUser(token)
  if (error || !data.user) throw new ApiError(401, 'Invalid or expired session')
  return { userId: data.user.id }
}
