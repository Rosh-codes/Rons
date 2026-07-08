import { z } from 'zod'

/**
 * Cabo: four face-down cards each, memory-driven, lowest hand wins when
 * someone calls "Kaboo".
 *
 * The defining modeling decision (unlike every game here so far): a player
 * does NOT see their own hand. The authoritative `hands` never leave the
 * server; what any player currently knows lives in `knowledge` — a
 * per-viewer map of slot -> last-seen card — and redactStateFor ships each
 * viewer only their own map. Peeks, power cards and public swaps mutate
 * `knowledge`; nothing else ever reveals a card.
 *
 * Hands are modeled as a fixed array of SLOTS, each holding a cardId or null
 * (an empty hole). A slot's INDEX is its stable, public identity — it never
 * shifts — so knowledge keyed by slot survives cards being removed
 * (discard-matching) or a hand growing (foul penalty draws). Only the deal
 * guarantees exactly 4 filled slots; slap play makes hands vary in size.
 */

const cardId = z.string().regex(/^(?:A|[2-9]|10|J|Q|K)[SHDC]$/)

/** A hand position. Index 0..3 at deal; grows past 3 as foul penalties append. */
const slotIndex = z.number().int().min(0)
const slotRef = z.object({ ownerId: z.string(), slot: slotIndex })
export type SlotRef = z.infer<typeof slotRef>

const powerSchema = z.enum(['peekOwn', 'peekOther', 'blindSwap', 'king'])

/**
 * One remembered sighting; keyed in `knowledge` by "<ownerId>:<slot>".
 * `seenAtTurn` (this round's move counter) lets the UI show staleness.
 */
const knownCardSchema = z.object({ cardId, seenAtTurn: z.number().int().nonnegative() })
export type KnownCard = z.infer<typeof knownCardSchema>

/** viewerId -> "<ownerId>:<slot>" -> what that viewer last saw there. */
const knowledgeSchema = z.record(z.record(knownCardSchema))
export type Knowledge = z.infer<typeof knowledgeSchema>

/**
 * Public record of the last applied move, for table narration, the swap/slap
 * animations, and so every client can track public card movement. Card
 * values appear ONLY for cards that landed face-up on the discard pile —
 * slots and player ids otherwise. Deliberately, a setup peek does not record
 * WHICH slots were peeked.
 */
export const caboLastActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('setupPeek'), actorId: z.string() }),
  z.object({ type: z.literal('draw'), actorId: z.string(), from: z.enum(['stock', 'discard']) }),
  z.object({
    type: z.literal('discardDrawn'),
    actorId: z.string(),
    cardId,
    power: powerSchema.nullable(),
  }),
  z.object({ type: z.literal('swapDrawn'), actorId: z.string(), slot: slotIndex }),
  z.object({ type: z.literal('peekOwn'), actorId: z.string(), slot: slotIndex }),
  z.object({
    type: z.literal('peekOther'),
    actorId: z.string(),
    ownerId: z.string(),
    slot: slotIndex,
  }),
  z.object({ type: z.literal('blindSwap'), actorId: z.string(), a: slotRef, b: slotRef }),
  z.object({
    type: z.literal('kingLook'),
    actorId: z.string(),
    ownerId: z.string(),
    slot: slotIndex,
  }),
  z.object({ type: z.literal('kingSwap'), actorId: z.string(), slot: slotIndex, looked: slotRef }),
  z.object({
    type: z.literal('slapOwn'),
    actorId: z.string(),
    slot: slotIndex,
    success: z.boolean(),
    /** Where a foul's penalty card landed (append index); null on success. */
    penaltySlot: slotIndex.nullable(),
  }),
  z.object({
    type: z.literal('slapOpponent'),
    actorId: z.string(),
    targetOwnerId: z.string(),
    targetSlot: slotIndex,
    giveSlot: slotIndex,
    success: z.boolean(),
    penaltySlot: slotIndex.nullable(),
  }),
  z.object({ type: z.literal('skipPower'), actorId: z.string() }),
  z.object({ type: z.literal('kaboo'), actorId: z.string() }),
])
export type CaboLastAction = z.infer<typeof caboLastActionSchema>

/**
 * Game end threshold. There is no per-room config plumbing yet, so this is
 * the one knob; it is copied into state at deal time (state.scoreLimit), so
 * future room-level configuration only needs to pass a different value into
 * createInitialState — no schema change.
 */
export const DEFAULT_SCORE_LIMIT = 100

// ---- authoritative state ---------------------------------------------------

/** A hand: fixed-position slots, each a card id or null (empty hole). */
const handSchema = z.array(cardId.nullable())

export const caboStateSchema = z.object({
  players: z.array(z.object({ id: z.string(), seat: z.number().int() })),
  currentPlayerId: z.string(),
  /**
   * setup    — everyone privately peeks 2 of their own 4 cards (simultaneous)
   * draw     — current player draws, takes the discard, or calls Kaboo
   * action   — drawn card in hand: discard it or swap it into a slot
   * power    — a discarded power card awaits its (optional) use
   * roundEnd — hands revealed, scores tallied; next round or game over
   */
  phase: z.enum(['setup', 'draw', 'action', 'power', 'roundEnd']),
  round: z.number().int().positive(),
  /** SECRET. Never leaves the server unredacted. Exactly 4 filled at deal. */
  hands: z.record(handSchema),
  /** Face-down pile; last element is the next card drawn. SECRET. */
  stock: z.array(cardId),
  /** Face-up pile; last element is the top. Public knowledge. */
  discard: z.array(cardId),
  /** The card the current player just drew and hasn't resolved yet. */
  pendingDraw: z.object({ cardId, source: z.enum(['stock', 'discard']) }).nullable(),
  pendingPower: z
    .object({
      playerId: z.string(),
      power: powerSchema,
      /** King is two-stage: set after the look, cleared by swap/skip. */
      kingLooked: slotRef.nullable(),
    })
    .nullable(),
  knowledge: knowledgeSchema,
  setupDone: z.record(z.boolean()),
  /** Applied moves THIS ROUND; 0 = untouched fresh deal (the deal-in cue). */
  turnCount: z.number().int().nonnegative(),
  /** Kept for deterministic deals/reshuffles; never leaves the server. */
  seed: z.string(),
  reshuffles: z.number().int().nonnegative(),
  scoreLimit: z.number().int().positive(),
  /** Cumulative across finished rounds. */
  totalScores: z.record(z.number().int().nonnegative()),
  roundResult: z
    .object({
      callerId: z.string(),
      roundScores: z.record(z.number().int().nonnegative()),
      roundWinnerId: z.string(),
    })
    .nullable(),
  /** Set once totals cross scoreLimit. winnerId null = tied lowest = draw. */
  finished: z.object({ winnerId: z.string().nullable() }).nullable(),
  lastAction: caboLastActionSchema.nullable(),
})
export type CaboState = z.infer<typeof caboStateSchema>

// ---- moves -------------------------------------------------------------------

export const caboMoveSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('peekSetup'),
    playerId: z.string(),
    slots: z.tuple([slotIndex, slotIndex]),
  }),
  z.object({ type: z.literal('draw'), playerId: z.string(), from: z.enum(['stock', 'discard']) }),
  z.object({ type: z.literal('kaboo'), playerId: z.string() }),
  z.object({ type: z.literal('discardDrawn'), playerId: z.string() }),
  z.object({ type: z.literal('swapDrawn'), playerId: z.string(), slot: slotIndex }),
  z.object({ type: z.literal('powerPeekOwn'), playerId: z.string(), slot: slotIndex }),
  z.object({
    type: z.literal('powerPeekOther'),
    playerId: z.string(),
    ownerId: z.string(),
    slot: slotIndex,
  }),
  z.object({ type: z.literal('powerBlindSwap'), playerId: z.string(), a: slotRef, b: slotRef }),
  z.object({
    type: z.literal('powerKingLook'),
    playerId: z.string(),
    ownerId: z.string(),
    slot: slotIndex,
  }),
  z.object({ type: z.literal('powerKingSwap'), playerId: z.string(), slot: slotIndex }),
  z.object({ type: z.literal('skipPower'), playerId: z.string() }),
  z.object({ type: z.literal('nextRound'), playerId: z.string() }),
  // ---- out-of-turn discard-matching ("slap"). Any player, any live phase. ----
  // `pileSize` is the discard length the slapper SAW — the identifier of the
  // pile "moment" they are targeting. If the pile changed before the move is
  // applied (someone else slapped or discarded first), the engine rejects the
  // move as "too late" instead of unfairly judging it against the new top.
  // Truly simultaneous writes are additionally serialized by commit_move's
  // version CAS, so a slap can never be applied against stale state.
  z.object({
    type: z.literal('slapOwn'),
    playerId: z.string(),
    slot: slotIndex,
    pileSize: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('slapOpponent'),
    playerId: z.string(),
    ownerId: z.string(),
    slot: slotIndex,
    /** The slapper's own card given face-down as compensation if correct. */
    giveSlot: slotIndex,
    pileSize: z.number().int().nonnegative(),
  }),
])
export type CaboMove = z.infer<typeof caboMoveSchema>

// ---- redacted per-player view --------------------------------------------------

export const caboViewSchema = z.object({
  currentPlayerId: z.string().nullable(), // PlayerViewBase envelope
  phase: z.enum(['setup', 'draw', 'action', 'power', 'roundEnd']),
  round: z.number().int().positive(),
  /** This round's move counter; 0 = fresh deal (the board's deal-in cue). */
  turnCount: z.number().int().nonnegative(),
  players: z.array(
    z.object({
      playerId: z.string(),
      seat: z.number().int(),
      setupDone: z.boolean(),
      totalScore: z.number().int().nonnegative(),
      /** Public hand SHAPE: which slots hold a card. Values stay hidden. */
      slotFilled: z.array(z.boolean()),
    }),
  ),
  /**
   * Everything THIS viewer currently knows about specific slots — their own
   * and others'. This is the only channel through which any hidden card
   * value reaches a client.
   */
  knownCards: z.array(
    z.object({
      ownerId: z.string(),
      slot: slotIndex,
      cardId,
      seenAtTurn: z.number().int().nonnegative(),
    }),
  ),
  stockCount: z.number().int().nonnegative(),
  discard: z.array(cardId),
  /** cardId is null unless the draw is the viewer's own or came off the (public) discard. */
  pendingDraw: z
    .object({
      playerId: z.string(),
      cardId: cardId.nullable(),
      source: z.enum(['stock', 'discard']),
    })
    .nullable(),
  pendingPower: z
    .object({ playerId: z.string(), power: powerSchema, kingLooked: slotRef.nullable() })
    .nullable(),
  lastAction: caboLastActionSchema.nullable(),
  scoreLimit: z.number().int().positive(),
  /** Public once the round ends: full reveal plus this round's tallies. */
  roundEnd: z
    .object({
      callerId: z.string(),
      roundScores: z.record(z.number().int().nonnegative()),
      roundWinnerId: z.string(),
      revealedHands: z.record(handSchema),
    })
    .nullable(),
  finished: z.object({ winnerId: z.string().nullable() }).nullable(),
})
export type CaboView = z.infer<typeof caboViewSchema>
