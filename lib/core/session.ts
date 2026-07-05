import type { Session } from '@supabase/supabase-js'
import { getSupabaseBrowser } from '@/lib/db/supabase-browser'

let signInInflight: ReturnType<
  ReturnType<typeof getSupabaseBrowser>['auth']['signInAnonymously']
> | null = null

/**
 * Returns the current Supabase session, creating an anonymous one on first
 * visit. The anonymous uid (persisted in localStorage) is the player's
 * identity across refreshes and reconnects — it's what lets a player close
 * their phone mid-game and resume with the same seat and hand.
 */
export async function ensureSession(): Promise<Session> {
  const sb = getSupabaseBrowser()
  const { data } = await sb.auth.getSession() // refreshes the token if expired
  if (data.session) return data.session

  if (!signInInflight) {
    signInInflight = sb.auth.signInAnonymously()
    void signInInflight.finally(() => {
      signInInflight = null
    })
  }
  const { data: anon, error } = await signInInflight
  if (error || !anon.session) {
    throw new Error(
      'Could not start an anonymous session. Is "Anonymous sign-ins" enabled in Supabase Auth settings? (see SETUP.md)',
    )
  }
  return anon.session
}
