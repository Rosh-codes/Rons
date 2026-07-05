import 'server-only'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

/**
 * Service-role client — bypasses RLS. Server only (`server-only` makes any
 * accidental client import a build error). All game-state writes flow
 * through here after engine validation; clients never write state.
 */
let serviceClient: SupabaseClient<Database> | null = null

export function getSupabaseService(): SupabaseClient<Database> {
  if (serviceClient) return serviceClient
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !serviceKey) {
    throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — see SETUP.md')
  }
  serviceClient = createClient<Database>(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return serviceClient
}

let authClient: SupabaseClient<Database> | null = null

/** Anon-key client used solely to verify caller JWTs (auth.getUser). */
export function getSupabaseAuthVerifier(): SupabaseClient<Database> {
  if (authClient) return authClient
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY — see SETUP.md',
    )
  }
  authClient = createClient<Database>(url, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  return authClient
}
