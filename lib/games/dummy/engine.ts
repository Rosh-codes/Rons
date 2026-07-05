import { IllegalMoveError } from '@/lib/core/errors'
import { createRng } from '@/lib/core/prng'
import { nextPlayerAfter, bySeat } from '@/lib/core/turn'
import type { GameEngine, GameResult, Player } from '@/lib/core/types'
import {
  TAP_TARGET,
  dummyMoveSchema,
  dummyStateSchema,
  type DummyMove,
  type DummyState,
  type DummyView,
} from './types'

/**
 * Pure engine — no React, no Supabase, no I/O, no ambient randomness.
 * Everything the server plumbing does flows through this interface.
 */
export const dummyEngine: GameEngine<DummyState, DummyMove, DummyView> = {
  gameType: 'dummy',
  minPlayers: 2,
  maxPlayers: 6,

  createInitialState(players: Player[], seed: string): DummyState {
    const rng = createRng(seed)
    const ordered = bySeat(players)
    const first = ordered[0]
    if (!first) throw new Error('createInitialState requires at least one player')

    const taps: DummyState['taps'] = {}
    const boosts: DummyState['boosts'] = {}
    for (const p of ordered) {
      taps[p.id] = 0
      boosts[p.id] = { value: 2 + rng.int(3), used: false } // secret 2–4
    }
    return {
      players: ordered.map((p) => ({ id: p.id, seat: p.seat })),
      currentPlayerId: first.id,
      target: TAP_TARGET,
      taps,
      boosts,
      winnerId: null,
    }
  },

  getValidMoves(state: DummyState, playerId: string): DummyMove[] {
    if (state.winnerId !== null || state.currentPlayerId !== playerId) return []
    const moves: DummyMove[] = [{ type: 'tap', playerId }]
    if (state.boosts[playerId] && !state.boosts[playerId].used) {
      moves.push({ type: 'boost', playerId })
    }
    return moves
  },

  applyMove(state: DummyState, move: DummyMove): DummyState {
    // Boundary validation: the move arrived over the network.
    const parsed = dummyMoveSchema.safeParse(move)
    if (!parsed.success) throw new IllegalMoveError('Malformed move')
    const m = parsed.data

    if (state.winnerId !== null) throw new IllegalMoveError('The game is over')
    if (state.currentPlayerId !== m.playerId) throw new IllegalMoveError('Not your turn')

    const boost = state.boosts[m.playerId]
    const current = state.taps[m.playerId]
    if (boost === undefined || current === undefined) {
      throw new IllegalMoveError('Unknown player')
    }

    let gained: number
    let boosts = state.boosts
    if (m.type === 'tap') {
      gained = 1
    } else {
      if (boost.used) throw new IllegalMoveError('Boost already spent')
      gained = boost.value
      boosts = { ...state.boosts, [m.playerId]: { ...boost, used: true } }
    }

    const total = current + gained
    const won = total >= state.target
    return {
      ...state,
      taps: { ...state.taps, [m.playerId]: total },
      boosts,
      winnerId: won ? m.playerId : null,
      currentPlayerId: won ? m.playerId : nextPlayerAfter(state.players, m.playerId).id,
    }
  },

  checkGameOver(state: DummyState): GameResult | null {
    return state.winnerId !== null ? { winnerId: state.winnerId } : null
  },

  redactStateFor(state: DummyState, playerId: string): DummyView {
    const myBoost = state.boosts[playerId]
    if (!myBoost) throw new Error(`redactStateFor: unknown player ${playerId}`)
    return {
      currentPlayerId: state.winnerId !== null ? null : state.currentPlayerId,
      target: state.target,
      players: state.players.map((p) => {
        const boost = state.boosts[p.id]
        return {
          playerId: p.id,
          seat: p.seat,
          taps: state.taps[p.id] ?? 0,
          boostUsed: boost?.used ?? false,
          // The one secret in this game: a boost's value is visible only to
          // its owner — until it's played, when it becomes table-public.
          boostValue: p.id === playerId || boost?.used ? (boost?.value ?? null) : null,
        }
      }),
      myBoost: { ...myBoost },
      winnerId: state.winnerId,
    }
  },

  serializeState(state: DummyState): unknown {
    return state // already plain JSON data
  },

  deserializeState(json: unknown): DummyState {
    return dummyStateSchema.parse(json)
  },
}
