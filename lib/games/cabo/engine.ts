import { IllegalMoveError } from '@/lib/core/errors'
import { createRng } from '@/lib/core/prng'
import { bySeat, nextPlayerAfter } from '@/lib/core/turn'
import type { GameEngine, GameResult, Player } from '@/lib/core/types'
import { buildDeck, cardValue, decodeCard, powerOf, type CaboPower } from './cards'
import {
  caboMoveSchema,
  caboStateSchema,
  DEFAULT_SCORE_LIMIT,
  type CaboMove,
  type CaboState,
  type CaboView,
  type Knowledge,
  type SlotRef,
} from './types'

const HAND_SIZE = 4

// Slaps (discard-matching) are out-of-turn and may only happen while the round
// is actually being played — not while everyone is still peeking (setup) and
// not after Kaboo (roundEnd).
const SLAP_PHASES: ReadonlyArray<CaboState['phase']> = ['draw', 'action', 'power']

/** A hand slot holds a card here (not empty, in range). */
function filled(hand: readonly (string | null)[], slot: number): boolean {
  return slot >= 0 && slot < hand.length && hand[slot] != null
}

// ---- knowledge bookkeeping --------------------------------------------------
//
// `knowledge` is viewer -> "<ownerId>:<slot>" -> last sighting. The rules for
// keeping it truthful (never merely plausible) are:
//
//  * A private peek adds an entry for the peeking viewer only.
//  * When a slot receives a card nobody was shown (a stock draw swapped in, or
//    a foul-penalty card), every viewer forgets that slot — then, for a normal
//    stock draw, the actor alone re-learns it, since they saw the card in
//    their hand before placing it. A penalty card is drawn face-down and
//    unseen, so NOBODY (not even the drawer) learns it.
//  * When two slots publicly EXCHANGE their hidden cards (J/Q blind swap,
//    King swap, opponent-slap compensation), every viewer's memory FOLLOWS
//    the card it refers to: the swap itself is visible at the table, so anyone
//    can track where a card they once saw physically went. This is exactly
//    what makes a blind swap blind — the new owners gain no knowledge of what
//    arrived (their old entry moves away with the card), unless they had
//    already peeked that specific incoming card earlier, in which case they
//    legitimately still know it.
//  * A card sent to the (face-up) discard is forgotten by everyone: it has
//    left every hand and its value is now public on the pile.

const slotKey = (ownerId: string, slot: number) => `${ownerId}:${slot}`

function learn(
  k: Knowledge,
  viewerId: string,
  ownerId: string,
  slot: number,
  cardId: string,
  turn: number,
): Knowledge {
  return {
    ...k,
    [viewerId]: { ...(k[viewerId] ?? {}), [slotKey(ownerId, slot)]: { cardId, seenAtTurn: turn } },
  }
}

/** A slot's content changed to something nobody was shown: everyone forgets it. */
function forgetSlotForAll(k: Knowledge, ownerId: string, slot: number): Knowledge {
  const key = slotKey(ownerId, slot)
  const out: Knowledge = {}
  for (const [viewerId, map] of Object.entries(k)) {
    if (key in map) {
      const { [key]: _dropped, ...rest } = map
      out[viewerId] = rest
    } else {
      out[viewerId] = map
    }
  }
  return out
}

/** Two slots exchanged cards in public view: every viewer's memory follows the cards. */
function swapSlotKnowledge(k: Knowledge, a: SlotRef, b: SlotRef): Knowledge {
  const keyA = slotKey(a.ownerId, a.slot)
  const keyB = slotKey(b.ownerId, b.slot)
  if (keyA === keyB) return k
  const out: Knowledge = {}
  for (const [viewerId, map] of Object.entries(k)) {
    const atA = map[keyA]
    const atB = map[keyB]
    if (!atA && !atB) {
      out[viewerId] = map
      continue
    }
    const { [keyA]: _a, [keyB]: _b, ...rest } = map
    if (atB) rest[keyA] = atB
    if (atA) rest[keyB] = atA
    out[viewerId] = rest
  }
  return out
}

/** One card moved (not swapped) from `from` to `to`: memory follows it, `to` is overwritten. */
function moveSlotKnowledge(k: Knowledge, from: SlotRef, to: SlotRef): Knowledge {
  const fromKey = slotKey(from.ownerId, from.slot)
  const toKey = slotKey(to.ownerId, to.slot)
  if (fromKey === toKey) return k
  const out: Knowledge = {}
  for (const [viewerId, map] of Object.entries(k)) {
    const atFrom = map[fromKey]
    if (!(fromKey in map) && !(toKey in map)) {
      out[viewerId] = map
      continue
    }
    const { [fromKey]: _f, [toKey]: _t, ...rest } = map
    if (atFrom) rest[toKey] = atFrom
    out[viewerId] = rest
  }
  return out
}

// ---- deal / turn helpers ------------------------------------------------------

function dealRound(playerIds: readonly string[], seed: string, round: number) {
  const rng = createRng(`${seed}:round:${round}`)
  const deck = rng.shuffle(buildDeck())
  const hands: Record<string, (string | null)[]> = {}
  let cursor = 0
  for (const id of playerIds) {
    hands[id] = deck.slice(cursor, cursor + HAND_SIZE)
    cursor += HAND_SIZE
  }
  // One card opens the discard pile so "take the discard" exists from turn one.
  return { hands, discard: [deck[cursor]!], stock: deck.slice(cursor + 1) }
}

/** Round r's opening player rotates by seat so nobody always goes first. */
function starterFor(players: CaboState['players'], round: number): string {
  const ordered = bySeat(players)
  return ordered[(round - 1) % ordered.length]!.id
}

/**
 * The setup phase is simultaneous — every un-peeked player may act — but the
 * game-blind shell needs ONE currentPlayerId for its turn envelope. Point it
 * at the lowest-seat player still to peek; the board tells the others.
 */
function setupEnvelopePlayer(players: CaboState['players'], setupDone: Record<string, boolean>) {
  const pending = bySeat(players).find((p) => !setupDone[p.id])
  return (pending ?? bySeat(players)[0]!).id
}

/** Resolve the current player's turn and hand play to the next seat. */
function endTurn(state: CaboState, actorId: string) {
  return {
    phase: 'draw' as const,
    currentPlayerId: nextPlayerAfter(state.players, actorId).id,
    pendingDraw: null,
    pendingPower: null,
  }
}

function swapCards(hands: CaboState['hands'], a: SlotRef, b: SlotRef): CaboState['hands'] {
  const cardA = hands[a.ownerId]![a.slot]!
  const cardB = hands[b.ownerId]![b.slot]!
  const next = { ...hands, [a.ownerId]: [...hands[a.ownerId]!] }
  if (b.ownerId !== a.ownerId) next[b.ownerId] = [...hands[b.ownerId]!]
  next[a.ownerId]![a.slot] = cardB
  next[b.ownerId]![b.slot] = cardA
  return next
}

/**
 * Pull the top card off the stock for a penalty draw, reshuffling the discard
 * (minus its face-up top) back in deterministically if the stock is dry.
 * Returns null only when there are genuinely no cards left to draw.
 */
function drawOne(state: CaboState): {
  cardId: string
  stock: string[]
  discard: string[]
  reshuffles: number
} | null {
  let stock = state.stock
  let discard = state.discard
  let reshuffles = state.reshuffles
  if (stock.length === 0) {
    if (discard.length <= 1) return null
    const rng = createRng(`${state.seed}:round:${state.round}:reshuffle:${reshuffles}`)
    stock = rng.shuffle(discard.slice(0, -1))
    discard = discard.slice(-1)
    reshuffles += 1
  }
  return { cardId: stock[stock.length - 1]!, stock: stock.slice(0, -1), discard, reshuffles }
}

function requirePower(state: CaboState, playerId: string, power: CaboPower) {
  if (state.phase !== 'power' || !state.pendingPower) {
    throw new IllegalMoveError('No power is waiting to be used')
  }
  if (state.pendingPower.playerId !== playerId) throw new IllegalMoveError('Not your power')
  if (state.pendingPower.power !== power) {
    throw new IllegalMoveError('That is not what this power card does')
  }
  return state.pendingPower
}

/**
 * Whether a triggered power has ANY legal target right now. Powers are
 * MANDATORY (discarding the card commits you to using it — the opt-out is
 * swapping it into your hand instead), so this matters twice: a power with
 * no target FIZZLES at discard time instead of trapping the game in a
 * phase with no legal move, and one whose last target gets slapped away
 * mid-decision becomes skippable again. Empty hands are real: slaps can
 * remove every card a player holds.
 */
function powerUsable(state: CaboState, power: CaboPower, playerId: string): boolean {
  const hasCards = (id: string) => (state.hands[id] ?? []).some((c) => c != null)
  switch (power) {
    case 'peekOwn':
      return hasCards(playerId)
    case 'peekOther':
      return state.players.some((p) => p.id !== playerId && hasCards(p.id))
    case 'blindSwap':
      return state.players.filter((p) => hasCards(p.id)).length >= 2
    case 'king':
      return state.players.some((p) => hasCards(p.id))
  }
}

/**
 * The current top-of-discard card a slap must match, or throw.
 *
 * `pileSize` is the pile length the slapper saw. A mismatch means the pile
 * moved between the slapper's screen and this move being applied (someone
 * discarded, or another slap won the race) — reject as "too late" rather
 * than judging their attempt against a top card they never aimed at (which
 * could turn a perfectly-timed slap into an unfair foul).
 */
function slapTop(state: CaboState, pileSize: number): string {
  if (!SLAP_PHASES.includes(state.phase)) {
    throw new IllegalMoveError('You can only slap during play')
  }
  const top = state.discard[state.discard.length - 1]
  if (!top) throw new IllegalMoveError('There is no card on the discard to match')
  if (state.discard.length !== pileSize) {
    throw new IllegalMoveError('Too late — the discard pile changed')
  }
  return top
}

const sameRank = (a: string, b: string) => decodeCard(a).rank === decodeCard(b).rank

/** Slap moves are the same for the queried player regardless of whose turn it is. */
function slapMovesFor(state: CaboState, playerId: string): CaboMove[] {
  if (!SLAP_PHASES.includes(state.phase) || state.discard.length === 0) return []
  const hand = state.hands[playerId]
  if (!hand) return []
  const pileSize = state.discard.length
  const moves: CaboMove[] = []
  hand.forEach((c, slot) => {
    if (c != null) moves.push({ type: 'slapOwn', playerId, slot, pileSize })
  })
  const giveSlots = hand.flatMap((c, i) => (c != null ? [i] : []))
  for (const p of state.players) {
    if (p.id === playerId) continue
    const opp = state.hands[p.id]
    if (!opp) continue
    opp.forEach((c, slot) => {
      if (c == null) return
      for (const giveSlot of giveSlots) {
        moves.push({ type: 'slapOpponent', playerId, ownerId: p.id, slot, giveSlot, pileSize })
      }
    })
  }
  return moves
}

/** Pure engine — all randomness flows from the seed; no I/O, no React. */
export const caboEngine: GameEngine<CaboState, CaboMove, CaboView> = {
  gameType: 'cabo',
  minPlayers: 2,
  maxPlayers: 4,

  createInitialState(players: Player[], seed: string): CaboState {
    const ordered = bySeat(players)
    if (ordered.length === 0) throw new Error('createInitialState requires at least one player')

    const { hands, stock, discard } = dealRound(
      ordered.map((p) => p.id),
      seed,
      1,
    )
    const setupDone: Record<string, boolean> = {}
    const totalScores: Record<string, number> = {}
    for (const p of ordered) {
      setupDone[p.id] = false
      totalScores[p.id] = 0
    }

    return {
      players: ordered.map((p) => ({ id: p.id, seat: p.seat })),
      currentPlayerId: setupEnvelopePlayer(ordered, setupDone),
      phase: 'setup',
      round: 1,
      hands,
      stock,
      discard,
      pendingDraw: null,
      pendingPower: null,
      knowledge: {},
      setupDone,
      turnCount: 0,
      seed,
      reshuffles: 0,
      scoreLimit: DEFAULT_SCORE_LIMIT,
      totalScores,
      roundResult: null,
      finished: null,
      lastAction: null,
    }
  },

  // NOTE: moves are described by slot indices and player ids ONLY — never by
  // card ids — so even this list could be shipped to a client without
  // leaking what any hidden card is.
  getValidMoves(state: CaboState, playerId: string): CaboMove[] {
    if (state.finished !== null || !state.hands[playerId]) return []
    const hand = state.hands[playerId]!
    const filledSlots = hand.flatMap((c, i) => (c != null ? [i] : []))

    switch (state.phase) {
      case 'setup': {
        if (state.setupDone[playerId]) return []
        const moves: CaboMove[] = []
        for (let i = 0; i < filledSlots.length; i++) {
          for (let j = i + 1; j < filledSlots.length; j++) {
            moves.push({ type: 'peekSetup', playerId, slots: [filledSlots[i]!, filledSlots[j]!] })
          }
        }
        return moves
      }
      case 'roundEnd':
        // Anyone may deal the next round — see applyMove for why.
        return [{ type: 'nextRound', playerId }]
      case 'draw': {
        const moves: CaboMove[] = slapMovesFor(state, playerId)
        if (state.currentPlayerId === playerId) {
          // The stock draw pool can genuinely run dry when repeated slap
          // fouls drain the deck into hands (stock empty AND nothing left to
          // reshuffle). Kaboo below is always available, so the game never
          // deadlocks.
          if (state.stock.length > 0 || state.discard.length > 1) {
            moves.push({ type: 'draw', playerId, from: 'stock' })
          }
          if (state.discard.length > 0) moves.push({ type: 'draw', playerId, from: 'discard' })
          moves.push({ type: 'kaboo', playerId })
        }
        return moves
      }
      case 'action': {
        const moves: CaboMove[] = slapMovesFor(state, playerId)
        if (state.currentPlayerId === playerId) {
          moves.push({ type: 'discardDrawn', playerId })
          for (const slot of filledSlots) moves.push({ type: 'swapDrawn', playerId, slot })
        }
        return moves
      }
      case 'power': {
        const moves: CaboMove[] = slapMovesFor(state, playerId)
        const pp = state.pendingPower
        if (!pp || pp.playerId !== playerId) return moves
        // Mandatory powers: declining is only offered for the King's
        // post-look decision, or when the power lost its last legal target.
        if (
          (pp.power === 'king' && pp.kingLooked !== null) ||
          !powerUsable(state, pp.power, playerId)
        ) {
          moves.push({ type: 'skipPower', playerId })
        }
        switch (pp.power) {
          case 'peekOwn':
            for (const slot of filledSlots) moves.push({ type: 'powerPeekOwn', playerId, slot })
            break
          case 'peekOther':
            for (const p of state.players) {
              if (p.id === playerId) continue
              ;(state.hands[p.id] ?? []).forEach((c, slot) => {
                if (c != null) moves.push({ type: 'powerPeekOther', playerId, ownerId: p.id, slot })
              })
            }
            break
          case 'blindSwap':
            for (const pa of state.players) {
              for (const pb of state.players) {
                if (pa.seat >= pb.seat) continue // unordered pairs, distinct owners
                ;(state.hands[pa.id] ?? []).forEach((ca, sa) => {
                  if (ca == null) return
                  ;(state.hands[pb.id] ?? []).forEach((cb, sb) => {
                    if (cb == null) return
                    moves.push({
                      type: 'powerBlindSwap',
                      playerId,
                      a: { ownerId: pa.id, slot: sa },
                      b: { ownerId: pb.id, slot: sb },
                    })
                  })
                })
              }
            }
            break
          case 'king':
            if (pp.kingLooked === null) {
              for (const p of state.players) {
                ;(state.hands[p.id] ?? []).forEach((c, slot) => {
                  if (c != null)
                    moves.push({ type: 'powerKingLook', playerId, ownerId: p.id, slot })
                })
              }
            } else if (filled(state.hands[pp.kingLooked.ownerId] ?? [], pp.kingLooked.slot)) {
              // The take is only possible while the looked-at card is still
              // there — a slap can remove it mid-decision (skip covers that).
              for (const slot of filledSlots) moves.push({ type: 'powerKingSwap', playerId, slot })
            }
            break
        }
        return moves
      }
    }
  },

  applyMove(state: CaboState, move: CaboMove): CaboState {
    const parsed = caboMoveSchema.safeParse(move)
    if (!parsed.success) throw new IllegalMoveError('Malformed move')
    const m = parsed.data

    if (state.finished !== null) throw new IllegalMoveError('The game is over')
    const hand = state.hands[m.playerId]
    if (!hand) throw new IllegalMoveError('Unknown player')

    const t = state.turnCount + 1 // stamp for any sighting this move creates

    /** Guard for strictly turn-ordered moves (setup, slaps and nextRound are not). */
    const requireTurn = () => {
      if (state.currentPlayerId !== m.playerId) throw new IllegalMoveError('Not your turn')
    }

    switch (m.type) {
      case 'peekSetup': {
        if (state.phase !== 'setup') throw new IllegalMoveError('The peeking phase is over')
        // Setup is simultaneous: any player who hasn't peeked may act, no
        // matter whom the turn envelope currently points at.
        if (state.setupDone[m.playerId]) throw new IllegalMoveError('You already peeked')
        const [s1, s2] = m.slots
        if (s1 === s2) throw new IllegalMoveError('Pick two different cards')
        if (!filled(hand, s1) || !filled(hand, s2)) throw new IllegalMoveError('No such card')

        let knowledge = learn(state.knowledge, m.playerId, m.playerId, s1, hand[s1]!, t)
        knowledge = learn(knowledge, m.playerId, m.playerId, s2, hand[s2]!, t)
        const setupDone = { ...state.setupDone, [m.playerId]: true }
        const allDone = state.players.every((p) => setupDone[p.id])
        return {
          ...state,
          knowledge,
          setupDone,
          phase: allDone ? 'draw' : 'setup',
          currentPlayerId: allDone
            ? starterFor(state.players, state.round)
            : setupEnvelopePlayer(state.players, setupDone),
          turnCount: t,
          lastAction: { type: 'setupPeek', actorId: m.playerId },
        }
      }

      case 'draw': {
        if (state.phase !== 'draw') throw new IllegalMoveError('You cannot draw right now')
        requireTurn()

        if (m.from === 'discard') {
          const top = state.discard[state.discard.length - 1]
          if (!top) throw new IllegalMoveError('The discard pile is empty')
          return {
            ...state,
            phase: 'action',
            pendingDraw: { cardId: top, source: 'discard' },
            discard: state.discard.slice(0, -1),
            turnCount: t,
            lastAction: { type: 'draw', actorId: m.playerId, from: 'discard' },
          }
        }

        const drawn = drawOne(state)
        if (!drawn) throw new IllegalMoveError('No cards left to draw')
        return {
          ...state,
          phase: 'action',
          pendingDraw: { cardId: drawn.cardId, source: 'stock' },
          stock: drawn.stock,
          discard: drawn.discard,
          reshuffles: drawn.reshuffles,
          turnCount: t,
          lastAction: { type: 'draw', actorId: m.playerId, from: 'stock' },
        }
      }

      case 'kaboo': {
        if (state.phase !== 'draw') {
          throw new IllegalMoveError('Kaboo can only be called instead of drawing')
        }
        requireTurn()

        const roundScores: Record<string, number> = {}
        const totalScores: Record<string, number> = {}
        for (const p of state.players) {
          roundScores[p.id] = state.hands[p.id]!.reduce((sum, c) => sum + (c ? cardValue(c) : 0), 0)
          totalScores[p.id] = (state.totalScores[p.id] ?? 0) + roundScores[p.id]!
        }
        // Round winner: lowest hand total; ties go to the lower seat (only
        // used for display — cumulative score is what decides the game).
        const roundWinnerId = bySeat(state.players).reduce((best, p) =>
          roundScores[p.id]! < roundScores[best.id]! ? p : best,
        ).id

        let finished: CaboState['finished'] = null
        if (state.players.some((p) => totalScores[p.id]! >= state.scoreLimit)) {
          const totals = state.players.map((p) => totalScores[p.id]!)
          const lowest = Math.min(...totals)
          const winners = state.players.filter((p) => totalScores[p.id] === lowest)
          finished = { winnerId: winners.length === 1 ? winners[0]!.id : null }
        }

        return {
          ...state,
          phase: 'roundEnd',
          roundResult: { callerId: m.playerId, roundScores, roundWinnerId },
          totalScores,
          finished,
          // Envelope for the interlude; redaction nulls it once finished.
          currentPlayerId: starterFor(state.players, state.round + 1),
          turnCount: t,
          lastAction: { type: 'kaboo', actorId: m.playerId },
        }
      }

      case 'discardDrawn': {
        if (state.phase !== 'action' || !state.pendingDraw) {
          throw new IllegalMoveError('You have no drawn card to discard')
        }
        requireTurn()
        const pd = state.pendingDraw
        // A power only triggers if it can actually be used — otherwise it
        // fizzles into a plain discard (recorded as power: null) so the game
        // never enters a phase with no legal move.
        const rawPower = pd.source === 'stock' ? powerOf(pd.cardId) : null
        const power = rawPower && powerUsable(state, rawPower, m.playerId) ? rawPower : null
        const base = {
          ...state,
          discard: [...state.discard, pd.cardId],
          turnCount: t,
          lastAction: {
            type: 'discardDrawn' as const,
            actorId: m.playerId,
            cardId: pd.cardId,
            power,
          },
        }
        if (power) {
          return {
            ...base,
            phase: 'power',
            pendingDraw: null,
            pendingPower: { playerId: m.playerId, power, kingLooked: null },
          }
        }
        return { ...base, ...endTurn(state, m.playerId) }
      }

      case 'swapDrawn': {
        if (state.phase !== 'action' || !state.pendingDraw) {
          throw new IllegalMoveError('You have no drawn card to swap in')
        }
        requireTurn()
        // Must replace an actual card — you can't "swap" into an empty slot,
        // since then nothing would go to the discard for your turn.
        if (!filled(hand, m.slot)) throw new IllegalMoveError('No card in that slot to replace')
        const pd = state.pendingDraw
        const outgoing = hand[m.slot]!
        const nextHand = hand.map((c, i) => (i === m.slot ? pd.cardId : c))

        // The outgoing card lands face-up on the pile, so nobody needs (or
        // keeps) memory of it in this slot. The incoming card: only the
        // actor saw it — unless it was the public top discard, which the
        // whole table watched go in.
        let knowledge = forgetSlotForAll(state.knowledge, m.playerId, m.slot)
        if (pd.source === 'discard') {
          for (const p of state.players) {
            knowledge = learn(knowledge, p.id, m.playerId, m.slot, pd.cardId, t)
          }
        } else {
          knowledge = learn(knowledge, m.playerId, m.playerId, m.slot, pd.cardId, t)
        }

        return {
          ...state,
          hands: { ...state.hands, [m.playerId]: nextHand },
          discard: [...state.discard, outgoing],
          knowledge,
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: { type: 'swapDrawn', actorId: m.playerId, slot: m.slot },
        }
      }

      case 'powerPeekOwn': {
        requirePower(state, m.playerId, 'peekOwn')
        if (!filled(hand, m.slot)) throw new IllegalMoveError('No card in that slot')
        return {
          ...state,
          knowledge: learn(state.knowledge, m.playerId, m.playerId, m.slot, hand[m.slot]!, t),
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: { type: 'peekOwn', actorId: m.playerId, slot: m.slot },
        }
      }

      case 'powerPeekOther': {
        requirePower(state, m.playerId, 'peekOther')
        if (m.ownerId === m.playerId) {
          throw new IllegalMoveError('This power peeks at an opponent’s card')
        }
        const target = state.hands[m.ownerId]
        if (!target) throw new IllegalMoveError('Unknown opponent')
        if (!filled(target, m.slot)) throw new IllegalMoveError('No card in that slot')
        return {
          ...state,
          knowledge: learn(state.knowledge, m.playerId, m.ownerId, m.slot, target[m.slot]!, t),
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: { type: 'peekOther', actorId: m.playerId, ownerId: m.ownerId, slot: m.slot },
        }
      }

      case 'powerBlindSwap': {
        requirePower(state, m.playerId, 'blindSwap')
        if (!state.hands[m.a.ownerId] || !state.hands[m.b.ownerId]) {
          throw new IllegalMoveError('Unknown player in swap')
        }
        if (m.a.ownerId === m.b.ownerId) {
          throw new IllegalMoveError('Swap between two different players')
        }
        if (
          !filled(state.hands[m.a.ownerId]!, m.a.slot) ||
          !filled(state.hands[m.b.ownerId]!, m.b.slot)
        ) {
          throw new IllegalMoveError('Both slots must hold a card')
        }
        return {
          ...state,
          hands: swapCards(state.hands, m.a, m.b),
          knowledge: swapSlotKnowledge(state.knowledge, m.a, m.b),
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: { type: 'blindSwap', actorId: m.playerId, a: m.a, b: m.b },
        }
      }

      case 'powerKingLook': {
        const pp = requirePower(state, m.playerId, 'king')
        if (pp.kingLooked !== null) throw new IllegalMoveError('You already looked at a card')
        const target = state.hands[m.ownerId]
        if (!target) throw new IllegalMoveError('Unknown player')
        if (!filled(target, m.slot)) throw new IllegalMoveError('No card in that slot')
        return {
          ...state,
          knowledge: learn(state.knowledge, m.playerId, m.ownerId, m.slot, target[m.slot]!, t),
          pendingPower: { ...pp, kingLooked: { ownerId: m.ownerId, slot: m.slot } },
          turnCount: t,
          lastAction: { type: 'kingLook', actorId: m.playerId, ownerId: m.ownerId, slot: m.slot },
        }
      }

      case 'powerKingSwap': {
        const pp = requirePower(state, m.playerId, 'king')
        if (pp.kingLooked === null) throw new IllegalMoveError('Look at a card first')
        if (!filled(hand, m.slot)) throw new IllegalMoveError('No card in that slot to give')
        // A slap may have removed the looked-at card while the king player
        // was deciding — the take is no longer possible.
        if (!filled(state.hands[pp.kingLooked.ownerId] ?? [], pp.kingLooked.slot)) {
          throw new IllegalMoveError('That card is gone — it was slapped away')
        }
        const mine: SlotRef = { ownerId: m.playerId, slot: m.slot }
        return {
          ...state,
          hands: swapCards(state.hands, mine, pp.kingLooked),
          // Memory follows the cards — the looked-at sighting created by
          // powerKingLook travels into the king-player's own slot, so they
          // now correctly know the card they took.
          knowledge: swapSlotKnowledge(state.knowledge, mine, pp.kingLooked),
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: {
            type: 'kingSwap',
            actorId: m.playerId,
            slot: m.slot,
            looked: pp.kingLooked,
          },
        }
      }

      case 'skipPower': {
        if (state.phase !== 'power' || !state.pendingPower) {
          throw new IllegalMoveError('No power to skip')
        }
        if (state.pendingPower.playerId !== m.playerId) throw new IllegalMoveError('Not your power')
        // Powers are mandatory. Declining is legal in exactly two cases:
        //  * the King's second stage — "look, then OPTIONALLY take" is the
        //    power's own rule, so keeping everything as-is is a valid use;
        //  * the pending power lost its last legal target mid-decision
        //    (a slap emptied the relevant hand) — it fizzles.
        const pp = state.pendingPower
        const kingDecline = pp.power === 'king' && pp.kingLooked !== null
        if (!kingDecline && powerUsable(state, pp.power, m.playerId)) {
          throw new IllegalMoveError('This power must be used — pick a target')
        }
        return {
          ...state,
          ...endTurn(state, m.playerId),
          turnCount: t,
          lastAction: { type: 'skipPower', actorId: m.playerId },
        }
      }

      // ---- out-of-turn discard-matching -------------------------------------
      // These NEVER touch currentPlayerId / phase / pendingDraw / pendingPower:
      // a slap resolves alongside whoever's turn is in progress. Server-side
      // optimistic concurrency (commit_move's version CAS) is what makes two
      // near-simultaneous slaps deterministic — the first to commit wins and
      // any later one racing the same pile is rejected with a 409, never
      // applied to stale state. See engine.test.ts for the simulation.

      case 'slapOwn': {
        const top = slapTop(state, m.pileSize)
        if (!filled(hand, m.slot)) throw new IllegalMoveError('No card in that slot to slap')
        const card = hand[m.slot]!

        if (sameRank(card, top)) {
          // Correct: the matched card leaves the hand for the discard, free.
          return {
            ...state,
            hands: { ...state.hands, [m.playerId]: hand.map((c, i) => (i === m.slot ? null : c)) },
            discard: [...state.discard, card],
            knowledge: forgetSlotForAll(state.knowledge, m.playerId, m.slot),
            turnCount: t,
            lastAction: {
              type: 'slapOwn',
              actorId: m.playerId,
              slot: m.slot,
              success: true,
              penaltySlot: null,
            },
          }
        }
        // Foul: draw one face-down penalty card (unseen by everyone).
        const drawn = drawOne(state)
        const penaltySlot = drawn ? hand.length : null
        return {
          ...state,
          hands: drawn ? { ...state.hands, [m.playerId]: [...hand, drawn.cardId] } : state.hands,
          stock: drawn ? drawn.stock : state.stock,
          discard: drawn ? drawn.discard : state.discard,
          reshuffles: drawn ? drawn.reshuffles : state.reshuffles,
          turnCount: t,
          lastAction: {
            type: 'slapOwn',
            actorId: m.playerId,
            slot: m.slot,
            success: false,
            penaltySlot,
          },
        }
      }

      case 'slapOpponent': {
        const top = slapTop(state, m.pileSize)
        if (m.ownerId === m.playerId)
          throw new IllegalMoveError('Use a self-slap for your own card')
        const opp = state.hands[m.ownerId]
        if (!opp) throw new IllegalMoveError('Unknown opponent')
        if (!filled(opp, m.slot)) throw new IllegalMoveError('No card in that opponent slot')
        // You must hold a card to give as compensation before you may slap one
        // of an opponent's cards.
        if (!filled(hand, m.giveSlot))
          throw new IllegalMoveError('Choose one of your cards to give')
        const targetCard = opp[m.slot]!

        if (sameRank(targetCard, top)) {
          // Correct: opponent's matched card -> discard; your chosen card ->
          // that now-empty slot, face-down (your compensation).
          const giveCard = hand[m.giveSlot]!
          const nextOpp = opp.map((c, i) => (i === m.slot ? giveCard : c))
          const nextMine = hand.map((c, i) => (i === m.giveSlot ? null : c))
          let knowledge = forgetSlotForAll(state.knowledge, m.ownerId, m.slot)
          knowledge = moveSlotKnowledge(
            knowledge,
            { ownerId: m.playerId, slot: m.giveSlot },
            { ownerId: m.ownerId, slot: m.slot },
          )
          return {
            ...state,
            hands: { ...state.hands, [m.ownerId]: nextOpp, [m.playerId]: nextMine },
            discard: [...state.discard, targetCard],
            knowledge,
            turnCount: t,
            lastAction: {
              type: 'slapOpponent',
              actorId: m.playerId,
              targetOwnerId: m.ownerId,
              targetSlot: m.slot,
              giveSlot: m.giveSlot,
              success: true,
              penaltySlot: null,
            },
          }
        }
        // Foul: opponent's card is untouched (you guessed wrong, and never see
        // it); you draw one face-down penalty card. Your give card stays put.
        const drawn = drawOne(state)
        const penaltySlot = drawn ? hand.length : null
        return {
          ...state,
          hands: drawn ? { ...state.hands, [m.playerId]: [...hand, drawn.cardId] } : state.hands,
          stock: drawn ? drawn.stock : state.stock,
          discard: drawn ? drawn.discard : state.discard,
          reshuffles: drawn ? drawn.reshuffles : state.reshuffles,
          turnCount: t,
          lastAction: {
            type: 'slapOpponent',
            actorId: m.playerId,
            targetOwnerId: m.ownerId,
            targetSlot: m.slot,
            giveSlot: m.giveSlot,
            success: false,
            penaltySlot,
          },
        }
      }

      case 'nextRound': {
        if (state.phase !== 'roundEnd') throw new IllegalMoveError('The round is still going')
        // ANY seated player may deal the next round so the table never
        // stalls waiting on one person; simultaneous taps are serialized by
        // the version CAS upstream (the loser gets a clean 409).
        const round = state.round + 1
        const { hands, stock, discard } = dealRound(
          bySeat(state.players).map((p) => p.id),
          state.seed,
          round,
        )
        const setupDone: Record<string, boolean> = {}
        for (const p of state.players) setupDone[p.id] = false
        return {
          ...state,
          round,
          hands,
          stock,
          discard,
          pendingDraw: null,
          pendingPower: null,
          knowledge: {},
          setupDone,
          phase: 'setup',
          currentPlayerId: setupEnvelopePlayer(state.players, setupDone),
          turnCount: 0, // fresh deal — re-arms the board's deal-in cue
          reshuffles: 0,
          roundResult: null,
          lastAction: null,
        }
      }
    }
  },

  checkGameOver(state: CaboState): GameResult | null {
    if (state.finished === null) return null
    return state.finished.winnerId !== null ? { winnerId: state.finished.winnerId } : { draw: true }
  },

  redactStateFor(state: CaboState, playerId: string): CaboView {
    if (!state.hands[playerId]) throw new Error(`redactStateFor: unknown player ${playerId}`)

    // Only THIS viewer's sightings — including of their own hand. Un-peeked
    // cards in a player's own hand are exactly as secret as an opponent's.
    const knownCards = Object.entries(state.knowledge[playerId] ?? {})
      .map(([key, seen]) => {
        const sep = key.lastIndexOf(':')
        return {
          ownerId: key.slice(0, sep),
          slot: Number(key.slice(sep + 1)),
          cardId: seen.cardId,
          seenAtTurn: seen.seenAtTurn,
        }
      })
      .sort((a, b) => (a.ownerId === b.ownerId ? a.slot - b.slot : a.ownerId < b.ownerId ? -1 : 1))

    return {
      currentPlayerId: state.finished !== null ? null : state.currentPlayerId,
      phase: state.phase,
      round: state.round,
      turnCount: state.turnCount,
      players: state.players.map((p) => ({
        playerId: p.id,
        seat: p.seat,
        setupDone: state.setupDone[p.id] ?? false,
        totalScore: state.totalScores[p.id] ?? 0,
        // Public hand shape only — which slots hold a card, never the values.
        slotFilled: (state.hands[p.id] ?? []).map((c) => c != null),
      })),
      knownCards,
      stockCount: state.stock.length,
      discard: [...state.discard], // table-public: everyone saw these fall
      pendingDraw: state.pendingDraw
        ? {
            playerId: state.currentPlayerId,
            source: state.pendingDraw.source,
            // A stock draw is the drawer's secret; a taken discard was public.
            cardId:
              state.currentPlayerId === playerId || state.pendingDraw.source === 'discard'
                ? state.pendingDraw.cardId
                : null,
          }
        : null,
      pendingPower: state.pendingPower ? { ...state.pendingPower } : null,
      lastAction: state.lastAction,
      scoreLimit: state.scoreLimit,
      roundEnd:
        state.phase === 'roundEnd' && state.roundResult
          ? {
              ...state.roundResult,
              roundScores: { ...state.roundResult.roundScores },
              revealedHands: Object.fromEntries(
                state.players.map((p) => [p.id, [...state.hands[p.id]!]]),
              ),
            }
          : null,
      finished: state.finished,
    }
  },

  serializeState(state: CaboState): unknown {
    return state
  },

  deserializeState(json: unknown): CaboState {
    return caboStateSchema.parse(json)
  },
}
