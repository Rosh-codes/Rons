import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types'

let client: SupabaseClient<Database> | null = null

/**
 * Lazy singleton so importing this module never throws at build time
 * (env vars are only required when the client is actually used).
 * Uses the anon key — every read this client makes is RLS-guarded.
 */
export function getSupabaseBrowser(): SupabaseClient<Database> {
  if (client) return client
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) {
    throw new Error(
      'Missing NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_ANON_KEY — see SETUP.md',
    )
  }
  client = createClient<Database>(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      // Anonymous sessions in localStorage are the player's rejoin identity.
      storageKey: 'baithak-auth',
    },
  })
  return client
}
