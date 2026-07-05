import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/lib/db/database.types'

/**
 * THE hidden-information proof: player A, using a real anonymous session
 * against the real Supabase project, must be unable to obtain player B's
 * private view — via SELECT, via write forgery, via RPC, or via Realtime.
 *
 * Run with: npm run test:rls   (requires .env.local and pushed migrations;
 * "Anonymous sign-ins" must be enabled in Supabase Auth settings.)
 */

const url = process.env.NEXT_PUBLIC_SUPABASE_URL
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const enabled = Boolean(process.env.RUN_RLS_TESTS && url && anonKey && serviceKey)

type Client = SupabaseClient<Database>

const A_SECRET = 'secret-hand-of-A'
const B_SECRET = 'secret-hand-of-B'

describe.skipIf(!enabled)('RLS hidden-information guarantees', () => {
  let svc: Client
  let clientA: Client
  let clientB: Client
  let roomId: string
  let playerAId: string
  let playerBId: string

  beforeAll(async () => {
    svc = createClient<Database>(url!, serviceKey!, { auth: { persistSession: false } })
    clientA = createClient<Database>(url!, anonKey!, { auth: { persistSession: false } })
    clientB = createClient<Database>(url!, anonKey!, { auth: { persistSession: false } })

    const [a, b] = await Promise.all([
      clientA.auth.signInAnonymously(),
      clientB.auth.signInAnonymously(),
    ])
    if (!a.data.user || !b.data.user) {
      throw new Error('Anonymous sign-in failed — enable it in Supabase Auth settings')
    }

    const code = 'T' + Math.random().toString(36).slice(2, 7).toUpperCase()
    const { data: room, error: roomErr } = await svc
      .from('rooms')
      .insert({ code, game_type: 'dummy', status: 'playing' })
      .select()
      .single()
    if (roomErr || !room) throw roomErr ?? new Error('room insert failed')
    roomId = room.id

    const { data: seated, error: seatErr } = await svc
      .from('players')
      .insert([
        { room_id: roomId, user_id: a.data.user.id, display_name: 'A', seat: 0 },
        { room_id: roomId, user_id: b.data.user.id, display_name: 'B', seat: 1 },
      ])
      .select()
    if (seatErr || !seated) throw seatErr ?? new Error('players insert failed')
    playerAId = seated.find((p) => p.seat === 0)!.id
    playerBId = seated.find((p) => p.seat === 1)!.id

    const { error: gsErr } = await svc.from('game_states').insert({
      room_id: roomId,
      state: { fullSecretState: true, aSecret: A_SECRET, bSecret: B_SECRET },
      seed: 'rls-test-seed',
      version: 1,
    })
    if (gsErr) throw gsErr

    const { error: psErr } = await svc.from('player_states').insert([
      {
        room_id: roomId,
        player_id: playerAId,
        user_id: a.data.user.id,
        view: { hand: A_SECRET },
        version: 1,
      },
      {
        room_id: roomId,
        player_id: playerBId,
        user_id: b.data.user.id,
        view: { hand: B_SECRET },
        version: 1,
      },
    ])
    if (psErr) throw psErr
  })

  afterAll(async () => {
    if (svc && roomId) await svc.from('rooms').delete().eq('id', roomId) // cascades
    await Promise.all([clientA?.auth.signOut(), clientB?.auth.signOut()])
  })

  it('lets a player read their OWN view', async () => {
    const { data, error } = await clientA
      .from('player_states')
      .select('view, player_id')
      .eq('room_id', roomId)
    expect(error).toBeNull()
    expect(data).toHaveLength(1)
    expect(data![0]!.player_id).toBe(playerAId)
    expect(JSON.stringify(data![0]!.view)).toContain(A_SECRET)
  })

  it("returns NOTHING when A queries B's view directly", async () => {
    const { data } = await clientA.from('player_states').select('view').eq('player_id', playerBId)
    expect(data).toEqual([])
  })

  it('hides the authoritative game_states table (and the seed) from every client', async () => {
    // Two acceptable lockouts: "permission denied" (no table GRANT for the
    // authenticated role — the current setup) or an empty result (RLS with
    // no policies). Either way, zero rows may come back.
    const [a, b] = await Promise.all([
      clientA.from('game_states').select('*'),
      clientB.from('game_states').select('*'),
    ])
    expect(a.data ?? []).toEqual([])
    expect(b.data ?? []).toEqual([])
  })

  it('rejects client writes to game state and views', async () => {
    const { error: insertErr } = await clientA.from('game_states').insert({
      room_id: roomId,
      state: { forged: true },
      seed: 'forged',
    })
    expect(insertErr).not.toBeNull()

    // UPDATE under RLS with no policy silently affects 0 rows — verify B's
    // view is untouched afterwards.
    await clientA
      .from('player_states')
      .update({ view: { hand: 'forged' } })
      .eq('room_id', roomId)
    const { data: bView } = await svc
      .from('player_states')
      .select('view')
      .eq('player_id', playerBId)
      .single()
    expect(JSON.stringify(bView!.view)).toContain(B_SECRET)
  })

  it('refuses commit_move RPC from clients', async () => {
    const { error } = await clientA.rpc('commit_move', {
      p_room_id: roomId,
      p_expected_version: 1,
      p_state: { forged: true },
      p_seed: 'forged',
      p_views: {},
      p_current_turn: 0,
      p_status: 'playing',
      p_result: null,
    })
    expect(error).not.toBeNull()
  })

  it("never delivers B's view to A over Realtime, while A's own updates arrive", async () => {
    const received: Array<Record<string, unknown>> = []

    const { data: session } = await clientA.auth.getSession()
    await clientA.realtime.setAuth(session.session!.access_token)

    const channel = clientA.channel(`rls-test:${roomId}`)
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('subscribe timeout')), 15_000)
      channel
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'player_states', filter: `room_id=eq.${roomId}` },
          (payload) => received.push(payload.new as Record<string, unknown>),
        )
        .subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            clearTimeout(timer)
            resolve()
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            clearTimeout(timer)
            reject(new Error(`channel status ${status}`))
          }
        })
    })

    // Update B's private view — A must hear silence.
    await svc
      .from('player_states')
      .update({ view: { hand: B_SECRET, nonce: Date.now() }, version: 2 })
      .eq('player_id', playerBId)
    await new Promise((r) => setTimeout(r, 3000))
    expect(received).toEqual([])

    // Sanity check the subscription is actually live: A's own row update arrives.
    await svc
      .from('player_states')
      .update({ view: { hand: A_SECRET, nonce: Date.now() }, version: 3 })
      .eq('player_id', playerAId)
    await new Promise<void>((resolve, reject) => {
      const started = Date.now()
      const poll = setInterval(() => {
        if (received.length > 0) {
          clearInterval(poll)
          resolve()
        } else if (Date.now() - started > 10_000) {
          clearInterval(poll)
          reject(new Error("A's own realtime event never arrived"))
        }
      }, 100)
    })

    expect(received).toHaveLength(1)
    expect(received[0]!.player_id).toBe(playerAId)
    expect(JSON.stringify(received)).not.toContain(B_SECRET)

    await clientA.removeChannel(channel)
  })
})
