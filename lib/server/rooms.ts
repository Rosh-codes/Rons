import 'server-only'
import { ZodError } from 'zod'
import { ApiError, IllegalMoveError } from '@/lib/core/errors'
import { getGameDefinition } from '@/lib/core/game-registry'
import type { AnyGameEngine, GameResult, Player } from '@/lib/core/types'
import type { Database, Json } from '@/lib/db/database.types'
import { getSupabaseService } from '@/lib/db/supabase-server'

/**
 * Game-blind room service. Everything here is driven purely through the
 * GameEngine interface — if you're tempted to branch on a game type in this
 * file, the engine seam is wrong; fix it there instead.
 */

type PlayerRow = Database['public']['Tables']['players']['Row']
type RoomRow = Database['public']['Tables']['rooms']['Row']

// Unambiguous alphabet (no 0/O/1/I/L) for join codes read aloud across a room.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
const CODE_LENGTH = 6

function generateCode(): string {
  const bytes = new Uint8Array(CODE_LENGTH)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join('')
}

function toCorePlayers(rows: PlayerRow[]): Player[] {
  return rows
    .slice()
    .sort((a, b) => a.seat - b.seat)
    .map((r) => ({ id: r.id, displayName: r.display_name, seat: r.seat }))
}

/** Log the real Supabase error server-side, return a client-safe ApiError. */
function dbError(context: string, error: unknown): ApiError {
  console.error(`[rooms] ${context}`, error)
  return new ApiError(500, `Failed to ${context}`)
}

async function loadRoom(roomId: string): Promise<RoomRow> {
  const { data, error } = await getSupabaseService()
    .from('rooms')
    .select('*')
    .eq('id', roomId)
    .maybeSingle()
  if (error) throw dbError('load room', error)
  if (!data) throw new ApiError(404, 'Room not found')
  return data
}

async function loadPlayers(roomId: string): Promise<PlayerRow[]> {
  const { data, error } = await getSupabaseService()
    .from('players')
    .select('*')
    .eq('room_id', roomId)
    .order('seat')
  if (error) throw dbError('load players', error)
  return data
}

function requireMember(players: PlayerRow[], userId: string): PlayerRow {
  const me = players.find((p) => p.user_id === userId)
  if (!me) throw new ApiError(403, 'You are not a player in this room')
  return me
}

/**
 * Atomically commits a new engine state: redacts a view per player, CASes
 * the authoritative row, updates the room's turn/status — all inside the
 * commit_move Postgres function so a crash can't leave views out of sync
 * with the authoritative state.
 */
async function commitState(opts: {
  engine: AnyGameEngine
  roomId: string
  state: unknown
  seed: string
  players: PlayerRow[]
  expectedVersion: number | null
  result: GameResult | null
}): Promise<{ version: number; views: Record<string, unknown> }> {
  const { engine, roomId, state, seed, players, expectedVersion, result } = opts

  const views: Record<string, unknown> = {}
  let currentPlayerId: string | null = null
  for (const p of players) {
    const view = engine.redactStateFor(state, p.id)
    views[p.id] = view
    currentPlayerId = view.currentPlayerId
  }
  const currentTurn = players.find((p) => p.id === currentPlayerId)?.seat ?? null

  const { data: newVersion, error } = await getSupabaseService().rpc('commit_move', {
    p_room_id: roomId,
    p_expected_version: expectedVersion,
    p_state: engine.serializeState(state) as Json,
    p_seed: seed,
    p_views: views as Json,
    p_current_turn: currentTurn,
    p_status: result ? 'finished' : 'playing',
    p_result: (result ?? null) as Json,
  })
  if (error) {
    console.error('[rooms] commit_move failed', error)
    throw new ApiError(500, 'Failed to commit move')
  }
  if (newVersion === null) {
    throw new ApiError(409, 'Another move was applied first — refresh and try again')
  }
  return { version: newVersion, views }
}

export async function createRoom(opts: {
  userId: string
  gameType: string
  displayName: string
}): Promise<{ roomId: string; code: string }> {
  const { userId, gameType, displayName } = opts
  try {
    getGameDefinition(gameType)
  } catch {
    throw new ApiError(400, 'Unknown game type')
  }

  const svc = getSupabaseService()
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = generateCode()
    const { data: room, error } = await svc
      .from('rooms')
      .insert({ code, game_type: gameType })
      .select()
      .single()
    if (error) {
      if (error.code === '23505') continue // code collision — regenerate
      throw dbError('create room', error)
    }
    const { error: playerError } = await svc
      .from('players')
      .insert({ room_id: room.id, user_id: userId, display_name: displayName, seat: 0 })
    if (playerError) throw dbError('seat host', playerError)
    return { roomId: room.id, code: room.code }
  }
  throw new ApiError(500, 'Could not allocate a room code')
}

export async function joinRoom(opts: {
  userId: string
  code: string
  displayName: string
}): Promise<{ roomId: string; rejoined: boolean }> {
  const { userId, code, displayName } = opts
  const svc = getSupabaseService()

  const { data: room, error } = await svc
    .from('rooms')
    .select('*')
    .eq('code', code.toUpperCase())
    .maybeSingle()
  if (error) throw dbError('look up room', error)
  if (!room) throw new ApiError(404, 'No room with that code')

  const players = await loadPlayers(room.id)
  const existing = players.find((p) => p.user_id === userId)
  if (existing) {
    // Rejoin: identity is the anonymous auth uid, so returning players keep
    // their seat, name, and (via player_states) their hand.
    await svc
      .from('players')
      .update({ connected: true, last_seen: new Date().toISOString() })
      .eq('id', existing.id)
    return { roomId: room.id, rejoined: true }
  }

  if (room.status !== 'lobby') throw new ApiError(409, 'This game has already started')
  const { engine } = getGameDefinition(room.game_type)
  if (players.length >= engine.maxPlayers) throw new ApiError(409, 'Room is full')

  // Seat race (two joins at once) is caught by the unique(room_id, seat)
  // constraint; retry with a fresh seat number.
  for (let attempt = 0; attempt < 3; attempt++) {
    const seats = await loadPlayers(room.id)
    if (seats.length >= engine.maxPlayers) throw new ApiError(409, 'Room is full')
    const nextSeat = seats.reduce((max, p) => Math.max(max, p.seat), -1) + 1
    const { error: insertError } = await svc
      .from('players')
      .insert({ room_id: room.id, user_id: userId, display_name: displayName, seat: nextSeat })
    if (!insertError) return { roomId: room.id, rejoined: false }
    if (insertError.code !== '23505') throw dbError('join room', insertError)
  }
  throw new ApiError(409, 'Could not grab a seat — try again')
}

export async function startGame(opts: { userId: string; roomId: string }): Promise<void> {
  const room = await loadRoom(opts.roomId)
  if (room.status !== 'lobby') throw new ApiError(409, 'Game already started')

  const players = await loadPlayers(room.id)
  const me = requireMember(players, opts.userId)
  if (me.seat !== 0) throw new ApiError(403, 'Only the host can start the game')

  const { engine } = getGameDefinition(room.game_type)
  if (players.length < engine.minPlayers) {
    throw new ApiError(409, `Need at least ${engine.minPlayers} players`)
  }
  if (players.length > engine.maxPlayers) {
    throw new ApiError(409, `At most ${engine.maxPlayers} players`)
  }

  const seed = crypto.randomUUID()
  const state = engine.createInitialState(toCorePlayers(players), seed)
  await commitState({
    engine,
    roomId: room.id,
    state,
    seed,
    players,
    expectedVersion: null,
    result: null,
  })
}

export async function applyPlayerMove(opts: {
  userId: string
  roomId: string
  move: Record<string, unknown>
}): Promise<{ view: unknown; version: number }> {
  // One parallel round trip for everything the move needs; validity is
  // checked after. Keeps per-move latency down — moves are the hot path.
  const [room, players, gsRes] = await Promise.all([
    loadRoom(opts.roomId),
    loadPlayers(opts.roomId),
    getSupabaseService()
      .from('game_states')
      .select('state, seed, version')
      .eq('room_id', opts.roomId)
      .maybeSingle(),
  ])
  if (room.status !== 'playing') throw new ApiError(409, 'Game is not in progress')
  const me = requireMember(players, opts.userId)
  const { engine } = getGameDefinition(room.game_type)
  const gs = gsRes.data
  if (gsRes.error || !gs) {
    throw dbError('load game state', gsRes.error ?? new Error('missing game_states row'))
  }

  const state = engine.deserializeState(gs.state)
  // Stamp the authenticated player id — the client-sent value is ignored,
  // so nobody can move on someone else's behalf.
  const move = { ...opts.move, playerId: me.id }

  let nextState: unknown
  try {
    nextState = engine.applyMove(state, move)
  } catch (err) {
    if (err instanceof IllegalMoveError || err instanceof ZodError) {
      throw new ApiError(422, err instanceof IllegalMoveError ? err.message : 'Malformed move')
    }
    throw err
  }

  const { version, views } = await commitState({
    engine,
    roomId: room.id,
    state: nextState,
    seed: gs.seed,
    players,
    expectedVersion: gs.version,
    result: engine.checkGameOver(nextState),
  })

  // The caller gets their new view in the response and renders immediately;
  // everyone else gets theirs over realtime.
  return { view: views[me.id], version }
}

/**
 * Consensual rematch: each call records the caller's vote; the deck is only
 * re-dealt once EVERY seat has voted (the roster updates live, so waiting
 * players see "2/3 ready"). Two simultaneous final votes can both trigger
 * the re-deal — the commit is an idempotent upsert, so last write wins and
 * everyone converges on one fresh game.
 */
export async function rematch(opts: {
  userId: string
  roomId: string
}): Promise<{ started: boolean; ready: number; total: number }> {
  const room = await loadRoom(opts.roomId)
  if (room.status !== 'finished') throw new ApiError(409, 'Game is still in progress')

  const players = await loadPlayers(room.id)
  const me = requireMember(players, opts.userId)

  const svc = getSupabaseService()
  if (!me.wants_rematch) {
    const { error } = await svc.from('players').update({ wants_rematch: true }).eq('id', me.id)
    if (error) throw dbError('record rematch vote', error)
    me.wants_rematch = true
  }

  const ready = players.filter((p) => p.wants_rematch).length
  if (ready < players.length) {
    return { started: false, ready, total: players.length }
  }

  const { engine } = getGameDefinition(room.game_type)
  const seed = crypto.randomUUID()
  const state = engine.createInitialState(toCorePlayers(players), seed)
  await commitState({
    engine,
    roomId: room.id,
    state,
    seed,
    players,
    expectedVersion: null,
    result: null,
  })
  await svc.from('players').update({ wants_rematch: false }).eq('room_id', room.id)
  return { started: true, ready, total: players.length }
}

/**
 * Ends a game in progress (resign/abandon). Game-blind by design: no engine
 * involvement — with two players the opponent wins; with more, the round is
 * recorded as a draw (per-player forfeit continuation is future work).
 */
export async function endGame(opts: { userId: string; roomId: string }): Promise<void> {
  const room = await loadRoom(opts.roomId)
  if (room.status !== 'playing') throw new ApiError(409, 'Game is not in progress')

  const players = await loadPlayers(room.id)
  const me = requireMember(players, opts.userId)

  const others = players.filter((p) => p.id !== me.id)
  const result: GameResult = others.length === 1 ? { winnerId: others[0]!.id } : { draw: true }

  const { error } = await getSupabaseService()
    .from('rooms')
    .update({ status: 'finished', result: result as Json, current_turn: null })
    .eq('id', room.id)
    .eq('status', 'playing') // no-op if a concurrent move already finished it
  if (error) throw dbError('end game', error)
}
