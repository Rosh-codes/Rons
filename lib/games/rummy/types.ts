import { z } from 'zod'
import { RANKS } from './cards'

/**
 * Indian Rummy (13-card): two decks + 4 printed jokers, one turned-up wild
 * indicator, draw/discard turns, declare with ≥2 sequences incl. ≥1 pure.
 */

const cardId = z.string().min(2).max(8)
const rankSchema = z.enum(RANKS)

export const rummyStateSchema = z.object({
  players: z.array(z.object({ id: z.string(), seat: z.number().int() })),
  currentPlayerId: z.string(),
  /** Each turn: draw (stock or discard) then discard — or declare. */
  phase: z.enum(['draw', 'discard']),
  hands: z.record(z.array(cardId)),
  /** Face-down pile; last element is the next card drawn. SECRET. */
  stock: z.array(cardId),
  /** Face-up pile; last element is the top. Public knowledge. */
  discard: z.array(cardId),
  /**
   * The card turned up after the deal (user rule): it sits on the table,
   * its rank is wild for everyone, and it can never be drawn. If it's a
   * printed joker, Aces are wild instead.
   */
  wildIndicatorId: cardId,
  wildRank: rankSchema,
  /** Kept for deterministic stock reshuffles; never leaves the server. */
  seed: z.string(),
  reshuffles: z.number().int().nonnegative(),
  /** Applied moves so far; 0 = untouched fresh deal. Default covers states
   * persisted before this field existed. */
  turnCount: z.number().int().nonnegative().default(0),
  winnerId: z.string().nullable(),
  declaration: z
    .object({ playerId: z.string(), melds: z.array(z.array(cardId)), finishCardId: cardId })
    .nullable(),
  /** Set at game over: winner 0, losers their deadwood (capped 80). */
  scores: z.record(z.number().int()).nullable(),
})
export type RummyState = z.infer<typeof rummyStateSchema>

export const rummyMoveSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('draw'),
    playerId: z.string(),
    from: z.enum(['stock', 'discard']),
  }),
  z.object({ type: z.literal('discard'), playerId: z.string(), cardId }),
  z.object({
    type: z.literal('declare'),
    playerId: z.string(),
    finishCardId: cardId,
    melds: z.array(z.array(cardId)).min(1).max(7),
  }),
])
export type RummyMove = z.infer<typeof rummyMoveSchema>

export const rummyViewSchema = z.object({
  currentPlayerId: z.string().nullable(), // PlayerViewBase envelope
  phase: z.enum(['draw', 'discard']),
  myHand: z.array(cardId),
  players: z.array(
    z.object({ playerId: z.string(), seat: z.number().int(), handCount: z.number().int() }),
  ),
  stockCount: z.number().int(),
  discard: z.array(cardId),
  wildIndicatorId: cardId,
  wildRank: rankSchema,
  /** 0 means nobody has moved yet — the board's cue to play the deal-in. */
  turnCount: z.number().int().nonnegative(),
  winnerId: z.string().nullable(),
  declaration: z
    .object({ playerId: z.string(), melds: z.array(z.array(cardId)), finishCardId: cardId })
    .nullable(),
  scores: z.record(z.number().int()).nullable(),
})
export type RummyView = z.infer<typeof rummyViewSchema>
