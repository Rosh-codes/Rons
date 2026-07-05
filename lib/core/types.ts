/**
 * Core, game-blind types. Nothing in this file (or anywhere in lib/core)
 * may reference a concrete game. Games depend on core; never the reverse.
 */

/** A seated participant in a room, as the engine sees them. */
export interface Player {
  /** players.id (uuid) — stable across reconnects; the engine keys state by this. */
  id: string
  displayName: string
  /** 0-based seat index; also the base turn order. */
  seat: number
}

export type GameResult = { winnerId: string } | { draw: true }

/**
 * Every redacted per-player view must carry this envelope so the shell can
 * render turn state without understanding the game. `null` means "no one's
 * turn" (game over). Everything else in the view is game-specific.
 */
export interface PlayerViewBase {
  currentPlayerId: string | null
}

/**
 * Moves arrive from the network; the server stamps `playerId` with the
 * authenticated caller's player id before handing it to the engine, so
 * engines can trust it. Clients cannot act as someone else.
 */
export interface MoveEnvelope {
  playerId: string
}

/**
 * The single seam between core and games. Implementations must be pure:
 * no I/O, no React, no Supabase, no Date.now/Math.random — all randomness
 * derives from `seed` so the server can reproduce any deal.
 */
export interface GameEngine<
  State,
  Move extends MoveEnvelope,
  View extends PlayerViewBase = PlayerViewBase,
> {
  readonly gameType: string
  readonly minPlayers: number
  readonly maxPlayers: number

  /** Deterministic given `seed`. The client never sees the seed. */
  createInitialState(players: Player[], seed: string): State
  getValidMoves(state: State, playerId: string): Move[]
  /** Pure; throws IllegalMoveError on any invalid or out-of-turn move. */
  applyMove(state: State, move: Move): State
  checkGameOver(state: State): GameResult | null
  /** Strips everything `playerId` is not allowed to know. */
  redactStateFor(state: State, playerId: string): View
  /** JSONB-safe plain data. */
  serializeState(state: State): unknown
  /** Zod-validated; throws on malformed input. */
  deserializeState(json: unknown): State
}

/**
 * Type-erased engine used by the core/server plumbing, which manipulates
 * states and moves as opaque values. The registry is the only place that
 * performs this erasure.
 */
export type AnyGameEngine = GameEngine<unknown, MoveEnvelope, PlayerViewBase>

export type RoomStatus = 'lobby' | 'playing' | 'finished'

/** Public roster info the client shell works with (never private state). */
export interface PlayerInfo {
  id: string
  displayName: string
  seat: number
  connected: boolean
  /** Voted to re-deal after game over; rematch starts when all have. */
  wantsRematch: boolean
}

export interface RoomInfo {
  id: string
  code: string
  gameType: string
  status: RoomStatus
  currentTurn: number | null
  result: GameResult | null
}
