import { describe, expect, it } from 'vitest'
import { IllegalMoveError } from '@/lib/core/errors'
import type { Player } from '@/lib/core/types'
import { cardValue } from './cards'
import { caboEngine } from './engine'
import type { CaboState } from './types'

const players: Player[] = [
  { id: 'p-anu', displayName: 'Anu', seat: 0 },
  { id: 'p-bela', displayName: 'Bela', seat: 1 },
  { id: 'p-chir', displayName: 'Chirag', seat: 2 },
]

const deal = (seed = 'cabo-seed') => caboEngine.createInitialState(players, seed)

/** Everyone peeks slots 0 and 1; leaves the game in phase 'draw', Anu to act. */
function doneSetup(state: CaboState): CaboState {
  for (const p of state.players) {
    state = caboEngine.applyMove(state, { type: 'peekSetup', playerId: p.id, slots: [0, 1] })
  }
  return state
}

/**
 * Exchange two card ids across every zone (hands/stock/discard) so tests can
 * plant a chosen card in a chosen place without breaking deck invariants.
 * Only used before any knowledge exists.
 */
function exchangeCards(state: CaboState, a: string, b: string): CaboState {
  if (a === b) return state
  const swap = <T extends string | null>(arr: readonly T[]) =>
    arr.map((c) => (c === a ? (b as T) : c === b ? (a as T) : c))
  return {
    ...state,
    stock: swap(state.stock),
    discard: swap(state.discard),
    hands: Object.fromEntries(Object.entries(state.hands).map(([id, h]) => [id, swap(h)])),
  }
}

const withStockTop = (state: CaboState, cardId: string) =>
  exchangeCards(state, state.stock[state.stock.length - 1]!, cardId)

const withDiscardTop = (state: CaboState, cardId: string) =>
  exchangeCards(state, state.discard[state.discard.length - 1]!, cardId)

const withHandCard = (state: CaboState, playerId: string, slot: number, cardId: string) =>
  exchangeCards(state, state.hands[playerId]![slot]!, cardId)

/** Deal, plant a stock top, then run everyone's setup peeks. */
function readyState(stockTop?: string, seed = 'cabo-seed'): CaboState {
  let s = deal(seed)
  if (stockTop) s = withStockTop(s, stockTop)
  return doneSetup(s)
}

const known = (state: CaboState, viewerId: string, ownerId: string, slot: number) =>
  state.knowledge[viewerId]?.[`${ownerId}:${slot}`]

const filledCount = (state: CaboState, playerId: string) =>
  state.hands[playerId]!.filter((c) => c != null).length

describe('initial deal', () => {
  it('is deterministic, deals 4 face-down cards each, and opens the discard', () => {
    const a = deal('x')
    expect(a).toEqual(caboEngine.createInitialState(players, 'x'))
    for (const p of players) {
      expect(a.hands[p.id]).toHaveLength(4)
      expect(filledCount(a, p.id)).toBe(4)
    }
    expect(a.discard).toHaveLength(1)
    expect(a.stock).toHaveLength(52 - 4 * 3 - 1)
    expect(a.phase).toBe('setup')
    expect(a.turnCount).toBe(0)
    expect(a.knowledge).toEqual({})
    expect(a.totalScores).toEqual({ 'p-anu': 0, 'p-bela': 0, 'p-chir': 0 })
  })

  it('uses all 52 distinct cards exactly once', () => {
    const state = deal()
    const everywhere = [...state.stock, ...state.discard, ...Object.values(state.hands).flat()]
    expect(everywhere).toHaveLength(52)
    expect(new Set(everywhere).size).toBe(52)
  })
})

describe('setup peeks', () => {
  it('records exactly two sightings of the player’s own true cards', () => {
    const state = deal()
    const next = caboEngine.applyMove(state, {
      type: 'peekSetup',
      playerId: 'p-bela',
      slots: [1, 3],
    })
    expect(known(next, 'p-bela', 'p-bela', 1)?.cardId).toBe(state.hands['p-bela']![1])
    expect(known(next, 'p-bela', 'p-bela', 3)?.cardId).toBe(state.hands['p-bela']![3])
    expect(Object.keys(next.knowledge['p-bela']!)).toHaveLength(2)
    expect(next.knowledge['p-anu']).toBeUndefined()
    expect(next.setupDone['p-bela']).toBe(true)
  })

  it('is simultaneous: any un-peeked player may act regardless of the envelope', () => {
    const state = deal()
    expect(state.currentPlayerId).toBe('p-anu')
    const next = caboEngine.applyMove(state, {
      type: 'peekSetup',
      playerId: 'p-chir',
      slots: [0, 2],
    })
    expect(next.phase).toBe('setup')
    expect(next.currentPlayerId).toBe('p-anu') // still lowest-seat un-peeked
  })

  it('rejects duplicate slots, double peeks, and drawing during setup', () => {
    const state = deal()
    expect(() =>
      caboEngine.applyMove(state, { type: 'peekSetup', playerId: 'p-anu', slots: [2, 2] }),
    ).toThrow(IllegalMoveError)
    const peeked = caboEngine.applyMove(state, {
      type: 'peekSetup',
      playerId: 'p-anu',
      slots: [0, 1],
    })
    expect(() =>
      caboEngine.applyMove(peeked, { type: 'peekSetup', playerId: 'p-anu', slots: [2, 3] }),
    ).toThrow(IllegalMoveError)
    expect(() =>
      caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' }),
    ).toThrow(IllegalMoveError)
  })

  it('opens play with the round starter once everyone has peeked', () => {
    const state = doneSetup(deal())
    expect(state.phase).toBe('draw')
    expect(state.currentPlayerId).toBe('p-anu') // round 1 → seat 0
  })
})

describe('draw, discard, swap', () => {
  it('draws from the stock into a pending card, then discarding rotates the turn', () => {
    let state = readyState('2S') // 2 has no power
    const stockTop = state.stock[state.stock.length - 1]!
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(state.phase).toBe('action')
    expect(state.pendingDraw).toEqual({ cardId: stockTop, source: 'stock' })
    expect(() =>
      caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' }),
    ).toThrow(IllegalMoveError)

    state = caboEngine.applyMove(state, { type: 'discardDrawn', playerId: 'p-anu' })
    expect(state.discard[state.discard.length - 1]).toBe('2S')
    expect(state.pendingDraw).toBeNull()
    expect(state.phase).toBe('draw')
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('swapping the drawn card in discards the outgoing card and updates knowledge', () => {
    let state = readyState('2S')
    // Bela (somehow) knows Anu's slot 2 — plant that memory.
    state = {
      ...state,
      knowledge: {
        ...state.knowledge,
        'p-bela': {
          ...state.knowledge['p-bela']!,
          'p-anu:2': { cardId: state.hands['p-anu']![2]!, seenAtTurn: 1 },
        },
      },
    }
    const outgoing = state.hands['p-anu']![2]!
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    state = caboEngine.applyMove(state, { type: 'swapDrawn', playerId: 'p-anu', slot: 2 })

    expect(state.hands['p-anu']![2]).toBe('2S')
    expect(state.discard[state.discard.length - 1]).toBe(outgoing)
    // Anu saw the card they placed; Bela's stale memory of that slot is gone.
    expect(known(state, 'p-anu', 'p-anu', 2)?.cardId).toBe('2S')
    expect(known(state, 'p-bela', 'p-anu', 2)).toBeUndefined()
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('swapping in the (public) top discard becomes common knowledge', () => {
    let state = readyState()
    const top = state.discard[state.discard.length - 1]!
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'discard' })
    state = caboEngine.applyMove(state, { type: 'swapDrawn', playerId: 'p-anu', slot: 0 })
    for (const p of players) expect(known(state, p.id, 'p-anu', 0)?.cardId).toBe(top)
  })

  it('rejects out-of-turn draws and drawing from an empty discard', () => {
    const state = readyState()
    expect(() =>
      caboEngine.applyMove(state, { type: 'draw', playerId: 'p-bela', from: 'stock' }),
    ).toThrow(IllegalMoveError)
    const empty = { ...state, discard: [] }
    expect(() =>
      caboEngine.applyMove(empty, { type: 'draw', playerId: 'p-anu', from: 'discard' }),
    ).toThrow(IllegalMoveError)
  })

  it('reshuffles the discard (minus its top) deterministically when the stock runs dry', () => {
    const base = readyState()
    const state: CaboState = { ...base, stock: [], discard: ['2S', '3S', '4S', '5S'] }
    const next = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(next.reshuffles).toBe(1)
    expect(next.discard).toEqual(['5S'])
    expect([...next.stock, next.pendingDraw!.cardId].sort()).toEqual(['2S', '3S', '4S'])
    const again = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(again.stock).toEqual(next.stock)
  })
})

describe('power cards', () => {
  const drawAndDiscard = (state: CaboState, playerId = 'p-anu') => {
    state = caboEngine.applyMove(state, { type: 'draw', playerId, from: 'stock' })
    return caboEngine.applyMove(state, { type: 'discardDrawn', playerId })
  }

  it('7/8 → peek one of your own cards', () => {
    let state = drawAndDiscard(readyState('7H'))
    expect(state.phase).toBe('power')
    expect(state.pendingPower).toEqual({ playerId: 'p-anu', power: 'peekOwn', kingLooked: null })
    expect(() =>
      caboEngine.applyMove(state, {
        type: 'powerPeekOther',
        playerId: 'p-anu',
        ownerId: 'p-bela',
        slot: 0,
      }),
    ).toThrow(IllegalMoveError)

    state = caboEngine.applyMove(state, { type: 'powerPeekOwn', playerId: 'p-anu', slot: 2 })
    expect(known(state, 'p-anu', 'p-anu', 2)?.cardId).toBe(state.hands['p-anu']![2])
    expect(state.phase).toBe('draw')
    expect(state.currentPlayerId).toBe('p-bela')
    expect(state.pendingPower).toBeNull()
  })

  it('9/10 → peek an opponent’s card (never your own)', () => {
    let state = drawAndDiscard(readyState('9C'))
    expect(state.pendingPower?.power).toBe('peekOther')
    expect(() =>
      caboEngine.applyMove(state, {
        type: 'powerPeekOther',
        playerId: 'p-anu',
        ownerId: 'p-anu',
        slot: 1,
      }),
    ).toThrow(IllegalMoveError)
    state = caboEngine.applyMove(state, {
      type: 'powerPeekOther',
      playerId: 'p-anu',
      ownerId: 'p-bela',
      slot: 3,
    })
    expect(known(state, 'p-anu', 'p-bela', 3)?.cardId).toBe(state.hands['p-bela']![3])
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('J/Q → blind swap: cards trade places and memory follows the cards', () => {
    let state = drawAndDiscard(readyState('JS'))
    expect(state.pendingPower?.power).toBe('blindSwap')
    const anuCard = state.hands['p-anu']![0]!
    const belaCard = state.hands['p-bela']![1]!
    state = caboEngine.applyMove(state, {
      type: 'powerBlindSwap',
      playerId: 'p-anu',
      a: { ownerId: 'p-anu', slot: 0 },
      b: { ownerId: 'p-bela', slot: 1 },
    })
    expect(state.hands['p-anu']![0]).toBe(belaCard)
    expect(state.hands['p-bela']![1]).toBe(anuCard)
    // Neither owner knows the card that arrived (the blind part)…
    expect(known(state, 'p-anu', 'p-anu', 0)).toBeUndefined()
    expect(known(state, 'p-bela', 'p-bela', 1)).toBeUndefined()
    // …but both watched their old card travel, so memory followed it.
    expect(known(state, 'p-anu', 'p-bela', 1)?.cardId).toBe(anuCard)
    expect(known(state, 'p-bela', 'p-anu', 0)?.cardId).toBe(belaCard)
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('blind swap requires two different players', () => {
    const state = drawAndDiscard(readyState('QD'))
    expect(() =>
      caboEngine.applyMove(state, {
        type: 'powerBlindSwap',
        playerId: 'p-anu',
        a: { ownerId: 'p-bela', slot: 0 },
        b: { ownerId: 'p-bela', slot: 1 },
      }),
    ).toThrow(IllegalMoveError)
  })

  it('King → look anywhere, then optionally take the card into your hand', () => {
    let state = drawAndDiscard(readyState('KD'))
    expect(state.pendingPower?.power).toBe('king')
    expect(() =>
      caboEngine.applyMove(state, { type: 'powerKingSwap', playerId: 'p-anu', slot: 0 }),
    ).toThrow(IllegalMoveError)

    const looked = state.hands['p-chir']![2]!
    state = caboEngine.applyMove(state, {
      type: 'powerKingLook',
      playerId: 'p-anu',
      ownerId: 'p-chir',
      slot: 2,
    })
    expect(state.phase).toBe('power') // still Anu's power — decision pending
    expect(known(state, 'p-anu', 'p-chir', 2)?.cardId).toBe(looked)

    const given = state.hands['p-anu']![3]!
    state = caboEngine.applyMove(state, { type: 'powerKingSwap', playerId: 'p-anu', slot: 3 })
    expect(state.hands['p-anu']![3]).toBe(looked)
    expect(state.hands['p-chir']![2]).toBe(given)
    // The king-player's sighting followed the card they took.
    expect(known(state, 'p-anu', 'p-anu', 3)?.cardId).toBe(looked)
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('King look can be declined; the peeked knowledge is kept', () => {
    let state = drawAndDiscard(readyState('KD'))
    state = caboEngine.applyMove(state, {
      type: 'powerKingLook',
      playerId: 'p-anu',
      ownerId: 'p-bela',
      slot: 0,
    })
    state = caboEngine.applyMove(state, { type: 'skipPower', playerId: 'p-anu' })
    expect(state.phase).toBe('draw')
    expect(state.currentPlayerId).toBe('p-bela')
    expect(known(state, 'p-anu', 'p-bela', 0)).toBeDefined()
  })

  it('powers are MANDATORY: a usable power cannot be skipped', () => {
    const state = drawAndDiscard(readyState('7H'))
    expect(() => caboEngine.applyMove(state, { type: 'skipPower', playerId: 'p-anu' })).toThrow(
      /must be used/,
    )
    // And the moves list never even offers the skip.
    const moves = caboEngine.getValidMoves(state, 'p-anu')
    expect(moves.some((m) => m.type === 'skipPower')).toBe(false)
    expect(moves.some((m) => m.type === 'powerPeekOwn')).toBe(true)
  })

  it('a power with no legal target fizzles into a plain discard', () => {
    // A 9 (peek an opponent) drawn when every opponent hand is empty.
    let state = readyState('9C')
    state = {
      ...state,
      hands: {
        ...state.hands,
        'p-bela': [null, null, null, null],
        'p-chir': [null, null, null, null],
      },
    }
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    state = caboEngine.applyMove(state, { type: 'discardDrawn', playerId: 'p-anu' })
    expect(state.phase).toBe('draw') // no power phase — straight to the next turn
    expect(state.pendingPower).toBeNull()
    expect(state.currentPlayerId).toBe('p-bela')
    expect(state.lastAction).toMatchObject({ type: 'discardDrawn', power: null })
  })

  it('a pending power that loses its last target becomes skippable (and only then)', () => {
    let state = drawAndDiscard(readyState('9C')) // peekOther pending for Anu
    expect(() => caboEngine.applyMove(state, { type: 'skipPower', playerId: 'p-anu' })).toThrow(
      /must be used/,
    )
    // Both opponents' hands empty out mid-decision (as slaps could do).
    state = {
      ...state,
      hands: {
        ...state.hands,
        'p-bela': [null, null, null, null],
        'p-chir': [null, null, null, null],
      },
    }
    expect(caboEngine.getValidMoves(state, 'p-anu').some((m) => m.type === 'skipPower')).toBe(true)
    const next = caboEngine.applyMove(state, { type: 'skipPower', playerId: 'p-anu' })
    expect(next.phase).toBe('draw')
    expect(next.currentPlayerId).toBe('p-bela')
  })

  it('does NOT trigger when the power card is swapped into a hand', () => {
    let state = readyState('7H')
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    state = caboEngine.applyMove(state, { type: 'swapDrawn', playerId: 'p-anu', slot: 0 })
    expect(state.phase).toBe('draw')
    expect(state.pendingPower).toBeNull()
  })

  it('does NOT trigger when the taken top discard is thrown straight back', () => {
    let state = doneSetup(withDiscardTop(deal(), 'JS'))
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'discard' })
    state = caboEngine.applyMove(state, { type: 'discardDrawn', playerId: 'p-anu' })
    expect(state.phase).toBe('draw')
    expect(state.pendingPower).toBeNull()
    expect(state.currentPlayerId).toBe('p-bela')
  })
})

describe('discard-matching (slap)', () => {
  /**
   * Rigged table: discard top 7H. Anu's slot 2 holds 7S (a match), slot 0
   * holds QD (no match). Bela's slot 3 holds 7D (a match), slot 0 holds KC
   * (no match). Chirag's slot 1 holds 7C (a match). Phase 'draw', Anu's turn.
   */
  function slapState(): CaboState {
    let s = deal('slap-seed')
    s = withDiscardTop(s, '7H')
    s = withHandCard(s, 'p-anu', 2, '7S')
    s = withHandCard(s, 'p-anu', 0, 'QD')
    s = withHandCard(s, 'p-bela', 3, '7D')
    s = withHandCard(s, 'p-bela', 0, 'KC')
    s = withHandCard(s, 'p-chir', 1, '7C')
    return doneSetup(s)
  }
  const pile = (s: CaboState) => s.discard.length

  it('correct self-slap works OUT OF TURN: the card leaves for free, turn state untouched', () => {
    let state = slapState()
    // Plant a third-party memory of the slapped slot to prove it gets cleared.
    state = {
      ...state,
      knowledge: {
        ...state.knowledge,
        'p-anu': { ...state.knowledge['p-anu']!, 'p-bela:3': { cardId: '7D', seenAtTurn: 1 } },
      },
    }
    // It is ANU's turn; BELA slaps her own matching 7D.
    const next = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 3,
      pileSize: pile(state),
    })
    expect(next.hands['p-bela']![3]).toBeNull()
    expect(filledCount(next, 'p-bela')).toBe(3)
    expect(next.discard[next.discard.length - 1]).toBe('7D')
    // No penalty, no turn disruption.
    expect(next.phase).toBe('draw')
    expect(next.currentPlayerId).toBe('p-anu')
    expect(next.stock).toHaveLength(state.stock.length)
    // The card is public on the pile now — memories of that slot are gone.
    expect(known(next, 'p-anu', 'p-bela', 3)).toBeUndefined()
    expect(known(next, 'p-bela', 'p-bela', 3)).toBeUndefined()
    expect(next.lastAction).toEqual({
      type: 'slapOwn',
      actorId: 'p-bela',
      slot: 3,
      success: true,
      penaltySlot: null,
    })
  })

  it('incorrect self-slap is a foul: one unseen penalty card is appended', () => {
    const state = slapState()
    const next = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 0, // KC — not a 7
      pileSize: pile(state),
    })
    // Hand grew by one appended slot; the wrongly-slapped card stays put.
    expect(next.hands['p-bela']).toHaveLength(5)
    expect(next.hands['p-bela']![0]).toBe('KC')
    expect(next.hands['p-bela']![4]).toBe(state.stock[state.stock.length - 1])
    expect(filledCount(next, 'p-bela')).toBe(5)
    expect(next.stock).toHaveLength(state.stock.length - 1)
    // Pile untouched; turn untouched.
    expect(next.discard).toEqual(state.discard)
    expect(next.currentPlayerId).toBe('p-anu')
    // The penalty card is drawn face-down: NOBODY learns it — not even Bela.
    for (const p of players) expect(known(next, p.id, 'p-bela', 4)).toBeUndefined()
    expect(next.lastAction).toMatchObject({ type: 'slapOwn', success: false, penaltySlot: 4 })
  })

  it('correct opponent-slap: their card hits the pile, your chosen card replaces it face-down', () => {
    let state = slapState()
    // Anu knows her own slot 2 (setup-style plant) to prove the receiver's
    // memory of the slapped slot is wiped, not transferred.
    state = {
      ...state,
      knowledge: {
        ...state.knowledge,
        'p-anu': { ...state.knowledge['p-anu']!, 'p-anu:2': { cardId: '7S', seenAtTurn: 1 } },
      },
    }
    const belaGives = state.hands['p-bela']![1]! // Bela peeked slot 1 in setup
    const next = caboEngine.applyMove(state, {
      type: 'slapOpponent',
      playerId: 'p-bela',
      ownerId: 'p-anu',
      slot: 2, // Anu's 7S — matches
      giveSlot: 1,
      pileSize: pile(state),
    })
    expect(next.discard[next.discard.length - 1]).toBe('7S')
    // Compensation: Bela's slot 1 card moved into Anu's slot 2, face-down.
    expect(next.hands['p-anu']![2]).toBe(belaGives)
    expect(next.hands['p-bela']![1]).toBeNull()
    expect(filledCount(next, 'p-anu')).toBe(4)
    expect(filledCount(next, 'p-bela')).toBe(3)
    // Bela still knows the card she gave (memory follows it into Anu's slot);
    // Anu does NOT know her new face-down card.
    expect(known(next, 'p-bela', 'p-anu', 2)?.cardId).toBe(belaGives)
    expect(known(next, 'p-anu', 'p-anu', 2)).toBeUndefined()
    expect(next.lastAction).toMatchObject({
      type: 'slapOpponent',
      actorId: 'p-bela',
      targetOwnerId: 'p-anu',
      targetSlot: 2,
      giveSlot: 1,
      success: true,
    })
  })

  it('incorrect opponent-slap is a foul on the slapper; the target’s hand is untouched', () => {
    const state = slapState()
    const next = caboEngine.applyMove(state, {
      type: 'slapOpponent',
      playerId: 'p-bela',
      ownerId: 'p-anu',
      slot: 0, // QD — not a 7
      giveSlot: 1,
      pileSize: pile(state),
    })
    expect(next.hands['p-anu']).toEqual(state.hands['p-anu'])
    expect(next.hands['p-bela']).toHaveLength(5) // penalty appended
    expect(next.hands['p-bela']![1]).not.toBeNull() // give card stays put
    expect(next.discard).toEqual(state.discard)
    expect(next.lastAction).toMatchObject({ type: 'slapOpponent', success: false, penaltySlot: 4 })
  })

  it('two near-simultaneous slaps: the first applies, the second is "too late" — never a foul', () => {
    const state = slapState()
    const n = pile(state)
    // Both players built their slap against the same pile moment.
    const belaSlap = { type: 'slapOwn' as const, playerId: 'p-bela', slot: 3, pileSize: n }
    const chirSlap = { type: 'slapOwn' as const, playerId: 'p-chir', slot: 1, pileSize: n }

    // Either COULD win — order of arrival is the only decider.
    expect(caboEngine.applyMove(state, chirSlap).discard.at(-1)).toBe('7C')

    // Bela's arrives first and succeeds; the pile has moved on.
    const afterBela = caboEngine.applyMove(state, belaSlap)
    expect(afterBela.discard.at(-1)).toBe('7D')
    // Chirag's stale attempt is rejected outright — even though his 7C would
    // still match the new top by rank — and costs him nothing (no foul).
    expect(() => caboEngine.applyMove(afterBela, chirSlap)).toThrow(/too late/i)
    // A fresh attempt against the NEW pile moment is a new, legal slap.
    const retry = caboEngine.applyMove(afterBela, { ...chirSlap, pileSize: pile(afterBela) })
    expect(retry.discard.at(-1)).toBe('7C')
  })

  it('rejects slapping an empty slot, giving from an empty slot, and slapping outside play', () => {
    const state = slapState()
    const afterSelf = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 3,
      pileSize: pile(state),
    })
    expect(() =>
      caboEngine.applyMove(afterSelf, {
        type: 'slapOwn',
        playerId: 'p-bela',
        slot: 3, // now empty
        pileSize: pile(afterSelf),
      }),
    ).toThrow(IllegalMoveError)
    expect(() =>
      caboEngine.applyMove(afterSelf, {
        type: 'slapOpponent',
        playerId: 'p-bela',
        ownerId: 'p-anu',
        slot: 2,
        giveSlot: 3, // empty — no compensation card there
        pileSize: pile(afterSelf),
      }),
    ).toThrow(IllegalMoveError)

    // Not during setup…
    const setup = withDiscardTop(deal('slap-seed'), '7H')
    expect(() =>
      caboEngine.applyMove(setup, {
        type: 'slapOwn',
        playerId: 'p-bela',
        slot: 0,
        pileSize: setup.discard.length,
      }),
    ).toThrow(IllegalMoveError)
    // …and not after Kaboo.
    const ended = caboEngine.applyMove(slapState(), { type: 'kaboo', playerId: 'p-anu' })
    expect(() =>
      caboEngine.applyMove(ended, {
        type: 'slapOwn',
        playerId: 'p-bela',
        slot: 3,
        pileSize: ended.discard.length,
      }),
    ).toThrow(IllegalMoveError)
  })

  it('a King take is refused if the looked-at card was slapped away mid-decision', () => {
    // Anu discards a King (top of pile is now KD) and looks at Bela's KC.
    // Bela self-slaps that same KC — a rank match with the pile — before Anu
    // decides. The slot is now empty, so the take must be refused.
    let state = drawAndDiscardKing(slapState())
    state = caboEngine.applyMove(state, {
      type: 'powerKingLook',
      playerId: 'p-anu',
      ownerId: 'p-bela',
      slot: 0, // Bela's KC
    })
    state = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 0,
      pileSize: pile(state),
    })
    expect(state.hands['p-bela']![0]).toBeNull()
    expect(() =>
      caboEngine.applyMove(state, { type: 'powerKingSwap', playerId: 'p-anu', slot: 0 }),
    ).toThrow(/gone/)
    // Skipping is still fine — the power just fizzles.
    const skipped = caboEngine.applyMove(state, { type: 'skipPower', playerId: 'p-anu' })
    expect(skipped.phase).toBe('draw')
  })

  function drawAndDiscardKing(s: CaboState): CaboState {
    s = withStockTop(s, 'KD')
    s = caboEngine.applyMove(s, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    return caboEngine.applyMove(s, { type: 'discardDrawn', playerId: 'p-anu' })
  }
})

describe('Kaboo, rounds, and game over', () => {
  it('ends the round immediately: reveal, sum with A=1…K=13, lowest wins', () => {
    const state = readyState()
    const next = caboEngine.applyMove(state, { type: 'kaboo', playerId: 'p-anu' })
    expect(next.phase).toBe('roundEnd')
    expect(next.roundResult?.callerId).toBe('p-anu')
    for (const p of players) {
      const expected = state.hands[p.id]!.reduce((s, c) => s + (c ? cardValue(c) : 0), 0)
      expect(next.roundResult?.roundScores[p.id]).toBe(expected)
      expect(next.totalScores[p.id]).toBe(expected)
    }
    const winner = next.roundResult!.roundWinnerId
    const winnerScore = next.roundResult!.roundScores[winner]!
    for (const p of players) {
      expect(winnerScore).toBeLessThanOrEqual(next.roundResult!.roundScores[p.id]!)
    }
    expect(caboEngine.checkGameOver(next)).toBeNull()
  })

  it('a slapped-empty slot scores zero at Kaboo', () => {
    let state = deal('slap-seed')
    state = withDiscardTop(state, '7H')
    state = withHandCard(state, 'p-bela', 3, '7D')
    state = doneSetup(state)
    const before = state.hands['p-bela']!.reduce((s, c) => s + (c ? cardValue(c) : 0), 0)
    state = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 3,
      pileSize: state.discard.length,
    })
    const next = caboEngine.applyMove(state, { type: 'kaboo', playerId: 'p-anu' })
    expect(next.roundResult?.roundScores['p-bela']).toBe(before - cardValue('7D'))
  })

  it('only the current player may call Kaboo, and only instead of drawing', () => {
    const state = readyState()
    expect(() => caboEngine.applyMove(state, { type: 'kaboo', playerId: 'p-bela' })).toThrow(
      IllegalMoveError,
    )
    const drawn = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(() => caboEngine.applyMove(drawn, { type: 'kaboo', playerId: 'p-anu' })).toThrow(
      IllegalMoveError,
    )
  })

  it('deals the next round fresh: new hands, wiped knowledge, rotated starter', () => {
    let state = caboEngine.applyMove(readyState(), { type: 'kaboo', playerId: 'p-anu' })
    state = caboEngine.applyMove(state, { type: 'nextRound', playerId: 'p-chir' })
    expect(state.round).toBe(2)
    expect(state.phase).toBe('setup')
    expect(state.turnCount).toBe(0)
    expect(state.knowledge).toEqual({})
    expect(state.roundResult).toBeNull()
    for (const p of players) {
      expect(state.setupDone[p.id]).toBe(false)
      expect(filledCount(state, p.id)).toBe(4)
    }
    expect(
      new Set([...state.stock, ...state.discard, ...Object.values(state.hands).flat()]).size,
    ).toBe(52)

    const playing = doneSetup(state)
    expect(playing.currentPlayerId).toBe('p-bela') // round 2 → seat 1 starts
  })

  it('finishes the game when a total crosses the limit; lowest cumulative total wins', () => {
    const state: CaboState = {
      ...readyState(),
      totalScores: { 'p-anu': 0, 'p-bela': 96, 'p-chir': 96 },
    }
    const next = caboEngine.applyMove(state, { type: 'kaboo', playerId: 'p-anu' })
    expect(next.finished).toEqual({ winnerId: 'p-anu' })
    expect(caboEngine.checkGameOver(next)).toEqual({ winnerId: 'p-anu' })
    expect(caboEngine.redactStateFor(next, 'p-bela').currentPlayerId).toBeNull()
    expect(() => caboEngine.applyMove(next, { type: 'nextRound', playerId: 'p-anu' })).toThrow(
      IllegalMoveError,
    )
  })

  it('declares a draw when the lowest cumulative total is tied', () => {
    const two: Player[] = [players[0]!, players[1]!]
    let state = caboEngine.createInitialState(two, 'tie-seed')
    for (const p of two) {
      state = caboEngine.applyMove(state, { type: 'peekSetup', playerId: p.id, slots: [0, 1] })
    }
    state = {
      ...state,
      hands: { 'p-anu': ['AS', '2S', '3S', '4S'], 'p-bela': ['AH', '2H', '3H', '4H'] },
      totalScores: { 'p-anu': 95, 'p-bela': 95 },
    }
    const next = caboEngine.applyMove(state, { type: 'kaboo', playerId: 'p-anu' })
    expect(next.finished).toEqual({ winnerId: null })
    expect(caboEngine.checkGameOver(next)).toEqual({ draw: true })
  })
})

describe('redaction — hidden information', () => {
  it('hides a player’s OWN un-peeked cards, not just opponents’ hands', () => {
    const state = caboEngine.applyMove(deal(), {
      type: 'peekSetup',
      playerId: 'p-anu',
      slots: [0, 1],
    })
    const view = caboEngine.redactStateFor(state, 'p-anu')
    const json = JSON.stringify(view)

    expect(view.knownCards).toHaveLength(2)
    expect(view.knownCards.map((k) => `${k.ownerId}:${k.slot}`)).toEqual(['p-anu:0', 'p-anu:1'])
    expect(json).not.toContain(`"${state.hands['p-anu']![2]}"`)
    expect(json).not.toContain(`"${state.hands['p-anu']![3]}"`)
  })

  it('never leaks opponents’ hands, the stock, the seed, or other players’ memories', () => {
    let state = readyState()
    state = {
      ...state,
      knowledge: {
        ...state.knowledge,
        'p-bela': {
          ...state.knowledge['p-bela']!,
          'p-chir:2': { cardId: state.hands['p-chir']![2]!, seenAtTurn: 3 },
        },
      },
    }
    const view = caboEngine.redactStateFor(state, 'p-anu')
    const json = JSON.stringify(view)

    for (const p of ['p-bela', 'p-chir']) {
      for (const cardId of state.hands[p]!) {
        if (cardId) expect(json).not.toContain(`"${cardId}"`)
      }
    }
    for (const cardId of state.stock) expect(json).not.toContain(`"${cardId}"`)
    expect(json).not.toContain(state.seed)
    expect(json).not.toContain('"stock"')
    expect(view.knownCards.every((k) => k.ownerId === 'p-anu')).toBe(true)
  })

  it('publishes hand SHAPE (slot filled or empty) but never values', () => {
    let state = deal('slap-seed')
    state = withDiscardTop(state, '7H')
    state = withHandCard(state, 'p-bela', 3, '7D')
    state = doneSetup(state)
    state = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 3,
      pileSize: state.discard.length,
    })
    const view = caboEngine.redactStateFor(state, 'p-anu')
    const bela = view.players.find((p) => p.playerId === 'p-bela')!
    expect(bela.slotFilled).toEqual([true, true, true, false])
  })

  it('keeps a stock draw secret from others but shows a taken discard to everyone', () => {
    let state = readyState()
    const discardTop = state.discard[state.discard.length - 1]!
    const fromStock = caboEngine.applyMove(state, {
      type: 'draw',
      playerId: 'p-anu',
      from: 'stock',
    })
    expect(caboEngine.redactStateFor(fromStock, 'p-anu').pendingDraw?.cardId).toBe(
      fromStock.pendingDraw!.cardId,
    )
    expect(caboEngine.redactStateFor(fromStock, 'p-bela').pendingDraw?.cardId).toBeNull()

    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'discard' })
    expect(caboEngine.redactStateFor(state, 'p-bela').pendingDraw?.cardId).toBe(discardTop)
  })

  it('reveals all hands and tallies at round end', () => {
    const before = readyState()
    const state = caboEngine.applyMove(before, { type: 'kaboo', playerId: 'p-anu' })
    const view = caboEngine.redactStateFor(state, 'p-chir')
    expect(view.roundEnd?.revealedHands).toEqual(before.hands)
    expect(view.roundEnd?.roundScores).toEqual(state.roundResult?.roundScores)
  })

  it('valid-move lists never contain card ids (no leak channel via moves)', () => {
    let state = readyState('7H')
    const hidden = [
      ...state.stock,
      ...Object.values(state.hands)
        .flat()
        .filter((c): c is string => c != null),
    ]
    const check = (s: CaboState) => {
      for (const p of players) {
        const json = JSON.stringify(caboEngine.getValidMoves(s, p.id))
        for (const cardId of hidden) expect(json).not.toContain(`"${cardId}"`)
      }
    }
    check(state)
    state = caboEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    check(state)
    state = caboEngine.applyMove(state, { type: 'discardDrawn', playerId: 'p-anu' })
    check(state) // power phase (slap moves included in all three)
  })
})

describe('serialize / deserialize', () => {
  it('round-trips exactly (including empty slots) and rejects malformed state', () => {
    let state = deal('slap-seed')
    state = withDiscardTop(state, '7H')
    state = withHandCard(state, 'p-bela', 3, '7D')
    state = doneSetup(state)
    state = caboEngine.applyMove(state, {
      type: 'slapOwn',
      playerId: 'p-bela',
      slot: 3,
      pileSize: state.discard.length,
    })
    const json = JSON.parse(JSON.stringify(caboEngine.serializeState(state)))
    expect(caboEngine.deserializeState(json)).toEqual(state)
    expect(() => caboEngine.deserializeState({ garbage: 1 })).toThrow()
    expect(() => caboEngine.deserializeState(null)).toThrow()
  })
})
