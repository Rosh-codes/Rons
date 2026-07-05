import { IllegalMoveError } from '@/lib/core/errors'
import { createRng } from '@/lib/core/prng'
import { bySeat, nextPlayerAfter } from '@/lib/core/turn'
import type { GameEngine, GameResult, Player } from '@/lib/core/types'
import { buildDeck, decodeCard, ensureNaturalWildIndicator, type RummyRank } from './cards'
import { scoreHand, validateDeclaration } from './melds'
import {
  rummyMoveSchema,
  rummyStateSchema,
  type RummyMove,
  type RummyState,
  type RummyView,
} from './types'

const HAND_SIZE = 13

/** Pure engine — all randomness flows from the seed; no I/O, no React. */
export const rummyEngine: GameEngine<RummyState, RummyMove, RummyView> = {
  gameType: 'rummy',
  minPlayers: 2,
  maxPlayers: 6,

  createInitialState(players: Player[], seed: string): RummyState {
    const ordered = bySeat(players)
    const first = ordered[0]
    if (!first) throw new Error('createInitialState requires at least one player')

    const rng = createRng(seed)
    const deck = rng.shuffle(buildDeck())

    const hands: RummyState['hands'] = {}
    let cursor = 0
    for (const p of ordered) {
      hands[p.id] = deck.slice(cursor, cursor + HAND_SIZE)
      cursor += HAND_SIZE
    }

    // One card is turned onto the table as the wild indicator — it can never
    // be drawn — and the NEXT card opens the discard pile. The indicator
    // must be a natural card (never a printed joker).
    const indicatorIndex = cursor
    ensureNaturalWildIndicator(deck, indicatorIndex)
    const wildIndicatorId = deck[indicatorIndex]!
    const openerId = deck[indicatorIndex + 1]!
    const wildRank: RummyRank = decodeCard(wildIndicatorId).rank!

    return {
      players: ordered.map((p) => ({ id: p.id, seat: p.seat })),
      currentPlayerId: first.id,
      phase: 'draw',
      hands,
      stock: deck.slice(indicatorIndex + 2),
      discard: [openerId],
      wildIndicatorId,
      wildRank,
      seed,
      reshuffles: 0,
      turnCount: 0,
      winnerId: null,
      declaration: null,
      scores: null,
    }
  },

  getValidMoves(state: RummyState, playerId: string): RummyMove[] {
    // Declarations are parameterized by an exponential meld space, so they
    // are validated on submission rather than enumerated here.
    if (state.winnerId !== null || state.currentPlayerId !== playerId) return []
    if (state.phase === 'draw') {
      const moves: RummyMove[] = [{ type: 'draw', playerId, from: 'stock' }]
      if (state.discard.length > 0) moves.push({ type: 'draw', playerId, from: 'discard' })
      return moves
    }
    return (state.hands[playerId] ?? []).map((cardId) => ({ type: 'discard', playerId, cardId }))
  },

  applyMove(state: RummyState, move: RummyMove): RummyState {
    const parsed = rummyMoveSchema.safeParse(move)
    if (!parsed.success) throw new IllegalMoveError('Malformed move')
    const m = parsed.data

    if (state.winnerId !== null) throw new IllegalMoveError('The game is over')
    if (state.currentPlayerId !== m.playerId) throw new IllegalMoveError('Not your turn')
    const hand = state.hands[m.playerId]
    if (!hand) throw new IllegalMoveError('Unknown player')

    switch (m.type) {
      case 'draw': {
        if (state.phase !== 'draw') throw new IllegalMoveError('You already drew — discard a card')

        if (m.from === 'discard') {
          const top = state.discard[state.discard.length - 1]
          if (!top) throw new IllegalMoveError('The discard pile is empty')
          return {
            ...state,
            phase: 'discard',
            hands: { ...state.hands, [m.playerId]: [...hand, top] },
            discard: state.discard.slice(0, -1),
            turnCount: state.turnCount + 1,
          }
        }

        let stock = state.stock
        let discard = state.discard
        let reshuffles = state.reshuffles
        if (stock.length === 0) {
          // Stock exhausted: shuffle the discard pile (minus its top card)
          // back in, deterministically from the seed.
          if (discard.length <= 1) throw new IllegalMoveError('No cards left to draw')
          const rng = createRng(`${state.seed}:reshuffle:${reshuffles}`)
          stock = rng.shuffle(discard.slice(0, -1))
          discard = discard.slice(-1)
          reshuffles += 1
        }
        const drawn = stock[stock.length - 1]!
        return {
          ...state,
          phase: 'discard',
          hands: { ...state.hands, [m.playerId]: [...hand, drawn] },
          stock: stock.slice(0, -1),
          discard,
          reshuffles,
          turnCount: state.turnCount + 1,
        }
      }

      case 'discard': {
        if (state.phase !== 'discard') throw new IllegalMoveError('Draw a card first')
        const idx = hand.indexOf(m.cardId)
        if (idx === -1) throw new IllegalMoveError('That card is not in your hand')
        return {
          ...state,
          phase: 'draw',
          hands: { ...state.hands, [m.playerId]: hand.filter((_, i) => i !== idx) },
          discard: [...state.discard, m.cardId],
          currentPlayerId: nextPlayerAfter(state.players, m.playerId).id,
          turnCount: state.turnCount + 1,
        }
      }

      case 'declare': {
        if (state.phase !== 'discard') throw new IllegalMoveError('Draw a card first')
        if (!hand.includes(m.finishCardId)) {
          throw new IllegalMoveError('The finish card is not in your hand')
        }
        const remaining = hand.filter((id) => id !== m.finishCardId)
        // Handle duplicate ids defensively: finishCardId removed once.
        if (remaining.length === hand.length) throw new IllegalMoveError('Invalid finish card')

        const meldCards = m.melds.flat()
        const remainingSet = new Set(remaining)
        if (
          meldCards.length !== remaining.length ||
          new Set(meldCards).size !== meldCards.length ||
          !meldCards.every((id) => remainingSet.has(id))
        ) {
          throw new IllegalMoveError('Declaration must use exactly your remaining 13 cards')
        }
        const check = validateDeclaration(m.melds, state.wildRank)
        if (!check.ok) throw new IllegalMoveError(check.reason ?? 'Invalid declaration')

        // Winner scores 0; every other hand scores its minimum deadwood.
        const scores: Record<string, number> = {}
        for (const p of state.players) {
          scores[p.id] =
            p.id === m.playerId ? 0 : scoreHand(state.hands[p.id] ?? [], state.wildRank)
        }

        return {
          ...state,
          winnerId: m.playerId,
          declaration: { playerId: m.playerId, melds: m.melds, finishCardId: m.finishCardId },
          scores,
          hands: { ...state.hands, [m.playerId]: remaining },
          discard: [...state.discard, m.finishCardId],
          turnCount: state.turnCount + 1,
        }
      }
    }
  },

  checkGameOver(state: RummyState): GameResult | null {
    return state.winnerId !== null ? { winnerId: state.winnerId } : null
  },

  redactStateFor(state: RummyState, playerId: string): RummyView {
    const myHand = state.hands[playerId]
    if (!myHand) throw new Error(`redactStateFor: unknown player ${playerId}`)
    return {
      currentPlayerId: state.winnerId !== null ? null : state.currentPlayerId,
      phase: state.phase,
      myHand: [...myHand],
      // Opponents' hands: counts only. Card ids never cross this line.
      players: state.players.map((p) => ({
        playerId: p.id,
        seat: p.seat,
        handCount: state.hands[p.id]?.length ?? 0,
      })),
      stockCount: state.stock.length,
      discard: [...state.discard], // table-public: everyone saw these fall
      wildIndicatorId: state.wildIndicatorId,
      wildRank: state.wildRank,
      turnCount: state.turnCount,
      winnerId: state.winnerId,
      declaration: state.declaration, // public once the round ends
      scores: state.scores,
    }
  },

  serializeState(state: RummyState): unknown {
    return state
  },

  deserializeState(json: unknown): RummyState {
    return rummyStateSchema.parse(json)
  },
}
