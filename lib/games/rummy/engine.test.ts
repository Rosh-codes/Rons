import { describe, expect, it } from 'vitest'
import { IllegalMoveError } from '@/lib/core/errors'
import type { Player } from '@/lib/core/types'
import { decodeCard, ensureNaturalWildIndicator } from './cards'
import { rummyEngine } from './engine'
import type { RummyState } from './types'

const players: Player[] = [
  { id: 'p-anu', displayName: 'Anu', seat: 0 },
  { id: 'p-bela', displayName: 'Bela', seat: 1 },
  { id: 'p-chir', displayName: 'Chirag', seat: 2 },
]

const deal = (seed = 'rummy-seed') => rummyEngine.createInitialState(players, seed)

describe('initial deal', () => {
  it('is deterministic and deals 13 cards to each of N players', () => {
    const a = deal('x')
    expect(a).toEqual(rummyEngine.createInitialState(players, 'x'))
    for (const p of players) expect(a.hands[p.id]).toHaveLength(13)
    // 108 = 3*13 hands + indicator + open discard + stock
    expect(a.stock).toHaveLength(108 - 39 - 2)
    expect(a.discard).toHaveLength(1)
    expect(a.phase).toBe('draw')
    expect(a.currentPlayerId).toBe('p-anu')
  })

  it('turns up a natural wild indicator that is out of play and sets the wild rank', () => {
    const state = deal()
    const everywhere = [...state.stock, ...state.discard, ...Object.values(state.hands).flat()]
    expect(everywhere).not.toContain(state.wildIndicatorId)
    expect(everywhere).toHaveLength(107) // all cards minus the indicator
    const indicator = decodeCard(state.wildIndicatorId)
    expect(indicator.printed).toBe(false)
    expect(state.wildRank).toBe(indicator.rank)
  })

  it('never uses a printed joker as the wild indicator', () => {
    for (let i = 0; i < 200; i++) {
      const state = deal(`wild-indicator-${i}`)
      expect(decodeCard(state.wildIndicatorId).printed).toBe(false)
    }
  })
})

describe('ensureNaturalWildIndicator', () => {
  it('swaps a printed joker out of the indicator slot with the next natural card', () => {
    const deck = ['JOK.0', 'JOK.1', '7H.0', '8S.1']
    ensureNaturalWildIndicator(deck, 0)
    expect(deck[0]).toBe('7H.0')
    expect(deck[2]).toBe('JOK.0')
    expect(deck).toHaveLength(4)
  })

  it('leaves a natural indicator untouched', () => {
    const deck = ['9D.1', 'JOK.0', '8S.1']
    ensureNaturalWildIndicator(deck, 0)
    expect(deck).toEqual(['9D.1', 'JOK.0', '8S.1'])
  })
})

describe('draw and discard', () => {
  it('draws from the stock, then requires a discard, then rotates the turn', () => {
    let state = deal()
    expect(state.turnCount).toBe(0) // fresh deal — the client's deal-in cue
    const stockTop = state.stock[state.stock.length - 1]!
    state = rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(state.turnCount).toBe(1) // every applied move bumps it
    expect(state.hands['p-anu']).toHaveLength(14)
    expect(state.hands['p-anu']).toContain(stockTop)
    expect(state.phase).toBe('discard')

    expect(() =>
      rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' }),
    ).toThrow(IllegalMoveError)

    const throwaway = state.hands['p-anu']![0]!
    state = rummyEngine.applyMove(state, { type: 'discard', playerId: 'p-anu', cardId: throwaway })
    expect(state.hands['p-anu']).toHaveLength(13)
    expect(state.discard[state.discard.length - 1]).toBe(throwaway)
    expect(state.phase).toBe('draw')
    expect(state.currentPlayerId).toBe('p-bela')
  })

  it('draws the top of the discard pile', () => {
    let state = deal()
    const top = state.discard[state.discard.length - 1]!
    state = rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'discard' })
    expect(state.hands['p-anu']).toContain(top)
    expect(state.discard).toHaveLength(0)
  })

  it('rejects out-of-turn moves, discarding before drawing, and unknown cards', () => {
    const state = deal()
    expect(() =>
      rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-bela', from: 'stock' }),
    ).toThrow(IllegalMoveError)
    expect(() =>
      rummyEngine.applyMove(state, { type: 'discard', playerId: 'p-anu', cardId: 'AS.0' }),
    ).toThrow(IllegalMoveError)
    const drawn = rummyEngine.applyMove(state, {
      type: 'draw',
      playerId: 'p-anu',
      from: 'stock',
    })
    expect(() =>
      rummyEngine.applyMove(drawn, { type: 'discard', playerId: 'p-anu', cardId: 'not-a-card' }),
    ).toThrow(IllegalMoveError)
  })

  it('reshuffles the discard pile (minus its top) when the stock runs dry', () => {
    const base = deal()
    const state: RummyState = {
      ...base,
      stock: [],
      discard: ['2S.0', '3S.0', '4S.0', '5S.0'],
    }
    const next = rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(next.reshuffles).toBe(1)
    expect(next.discard).toEqual(['5S.0']) // old top stays
    // drawn card + remaining stock = the reshuffled bottom three
    const drawn = next.hands['p-anu']![13]!
    expect([...next.stock, drawn].sort()).toEqual(['2S.0', '3S.0', '4S.0'])
    // deterministic: same state -> same shuffle
    const again = rummyEngine.applyMove(state, { type: 'draw', playerId: 'p-anu', from: 'stock' })
    expect(again.stock).toEqual(next.stock)
  })
})

// A hand-crafted winning position (wild rank 9): pure A-2-3-4S, 5-6H+joker,
// KKK, QQ+wild, and an 8D to throw as the finish card.
const winning14 = [
  'AS.0',
  '2S.0',
  '3S.0',
  '4S.0',
  '5H.0',
  '6H.0',
  'JOK.0',
  'KS.0',
  'KH.0',
  'KD.0',
  'QS.0',
  'QH.0',
  '9C.0',
  '8D.0',
]
const winningMelds = [
  ['AS.0', '2S.0', '3S.0', '4S.0'],
  ['5H.0', '6H.0', 'JOK.0'],
  ['KS.0', 'KH.0', 'KD.0'],
  ['QS.0', 'QH.0', '9C.0'],
]

function riggedState(): RummyState {
  const base = deal()
  return {
    ...base,
    wildIndicatorId: '9D.1',
    wildRank: '9',
    phase: 'discard',
    hands: {
      ...base.hands,
      'p-anu': winning14,
      // Bela: pure run + second run, deadwood KH.1(10) 2H.1(2) 3D.1(3) AC.1(10) 8C.1(8) 4H.1(4) 10S.1(10)
      'p-bela': [
        '4C.0',
        '5C.0',
        '6C.0',
        '10D.0',
        'JD.0',
        'QD.0',
        'KH.1',
        '2H.1',
        '3D.1',
        'AC.1',
        '8C.1',
        '4H.1',
        '10S.1',
      ],
    },
  }
}

describe('declaring', () => {
  it('accepts a valid declaration, crowns the winner, and scores the losers', () => {
    const state = rummyEngine.applyMove(riggedState(), {
      type: 'declare',
      playerId: 'p-anu',
      finishCardId: '8D.0',
      melds: winningMelds,
    })
    expect(state.winnerId).toBe('p-anu')
    expect(rummyEngine.checkGameOver(state)).toEqual({ winnerId: 'p-anu' })
    expect(state.discard[state.discard.length - 1]).toBe('8D.0')
    expect(state.scores!['p-anu']).toBe(0)
    expect(state.scores!['p-bela']).toBe(10 + 2 + 3 + 10 + 8 + 4 + 10)
    expect(state.scores!['p-chir']).toBeGreaterThanOrEqual(0)
    expect(state.scores!['p-chir']).toBeLessThanOrEqual(80)
  })

  it('rejects declarations without a pure sequence', () => {
    const base = riggedState()
    // Two joker-assisted runs + two sets: every group valid, none pure.
    const noPure14 = [
      'AS.0',
      '2S.0',
      'JOK.0',
      '3H.0',
      '4H.0',
      '9C.0',
      'KS.0',
      'KH.0',
      'KD.0',
      'QS.0',
      'QH.0',
      'QD.0',
      'QC.0',
      '8D.0',
    ]
    const state: RummyState = { ...base, hands: { ...base.hands, 'p-anu': noPure14 } }
    expect(() =>
      rummyEngine.applyMove(state, {
        type: 'declare',
        playerId: 'p-anu',
        finishCardId: '8D.0',
        melds: [
          ['AS.0', '2S.0', 'JOK.0'],
          ['3H.0', '4H.0', '9C.0'],
          ['KS.0', 'KH.0', 'KD.0'],
          ['QS.0', 'QH.0', 'QD.0', 'QC.0'],
        ],
      }),
    ).toThrow(/pure sequence/)
  })

  it('rejects declarations that do not cover exactly the remaining 13 cards', () => {
    const state = riggedState()
    expect(() =>
      rummyEngine.applyMove(state, {
        type: 'declare',
        playerId: 'p-anu',
        finishCardId: '8D.0',
        melds: winningMelds.slice(0, 3),
      }),
    ).toThrow(IllegalMoveError)
    expect(() =>
      rummyEngine.applyMove(state, {
        type: 'declare',
        playerId: 'p-anu',
        finishCardId: 'AS.0', // finish card inside a meld
        melds: winningMelds,
      }),
    ).toThrow(IllegalMoveError)
  })

  it('rejects moves after the game is over', () => {
    const done = rummyEngine.applyMove(riggedState(), {
      type: 'declare',
      playerId: 'p-anu',
      finishCardId: '8D.0',
      melds: winningMelds,
    })
    expect(() =>
      rummyEngine.applyMove(done, { type: 'draw', playerId: 'p-bela', from: 'stock' }),
    ).toThrow(IllegalMoveError)
  })
})

describe('redaction — hidden information', () => {
  it('never leaks other hands, the stock contents, or the seed', () => {
    const state = deal()
    const view = rummyEngine.redactStateFor(state, 'p-anu')
    const json = JSON.stringify(view)

    for (const cardId of state.hands['p-bela']!) expect(json).not.toContain(cardId)
    for (const cardId of state.hands['p-chir']!) expect(json).not.toContain(cardId)
    for (const cardId of state.stock) expect(json).not.toContain(cardId)
    expect(json).not.toContain(state.seed)
    expect(json).not.toContain('"stock"')

    expect(view.myHand).toEqual(state.hands['p-anu'])
    expect(view.stockCount).toBe(state.stock.length)
    expect(view.players.find((p) => p.playerId === 'p-bela')!.handCount).toBe(13)
    expect(view.wildRank).toBe(state.wildRank)
  })

  it('publishes the declaration and scores to everyone once the round ends', () => {
    const done = rummyEngine.applyMove(riggedState(), {
      type: 'declare',
      playerId: 'p-anu',
      finishCardId: '8D.0',
      melds: winningMelds,
    })
    const view = rummyEngine.redactStateFor(done, 'p-bela')
    expect(view.currentPlayerId).toBeNull()
    expect(view.declaration?.playerId).toBe('p-anu')
    expect(view.scores).toEqual(done.scores)
  })
})

describe('serialize / deserialize', () => {
  it('round-trips exactly and rejects malformed state', () => {
    const state = deal()
    const json = JSON.parse(JSON.stringify(rummyEngine.serializeState(state)))
    expect(rummyEngine.deserializeState(json)).toEqual(state)
    expect(() => rummyEngine.deserializeState({ garbage: 1 })).toThrow()
  })
})

describe('six players (max table)', () => {
  const six: Player[] = Array.from({ length: 6 }, (_, i) => ({
    id: `p-${i}`,
    displayName: `P${i}`,
    seat: i,
  }))

  it('deals 13 cards each with a healthy stock and rotates a full lap', () => {
    let state = rummyEngine.createInitialState(six, 'six-seed')
    for (const p of six) expect(state.hands[p.id]).toHaveLength(13)
    // 108 = 6×13 hands + wild indicator + open discard + stock
    expect(state.stock).toHaveLength(108 - 78 - 2)

    for (const p of six) {
      expect(state.currentPlayerId).toBe(p.id)
      state = rummyEngine.applyMove(state, { type: 'draw', playerId: p.id, from: 'stock' })
      const drawn = state.hands[p.id]![13]!
      state = rummyEngine.applyMove(state, { type: 'discard', playerId: p.id, cardId: drawn })
    }
    expect(state.currentPlayerId).toBe('p-0') // back to seat 0 after a full lap
  })

  it('survives stock exhaustion and reshuffles without losing or duplicating cards', () => {
    let state = rummyEngine.createInitialState(six, 'six-drain')
    let guard = 0
    while (state.reshuffles === 0 && guard++ < 300) {
      const p = state.currentPlayerId
      state = rummyEngine.applyMove(state, { type: 'draw', playerId: p, from: 'stock' })
      state = rummyEngine.applyMove(state, {
        type: 'discard',
        playerId: p,
        cardId: state.hands[p]![13]!,
      })
    }
    expect(state.reshuffles).toBe(1)
    const everywhere = [...state.stock, ...state.discard, ...Object.values(state.hands).flat()]
    expect(everywhere).toHaveLength(107) // all cards minus the wild indicator
    expect(new Set(everywhere).size).toBe(107)
    expect(everywhere).not.toContain(state.wildIndicatorId)
  })
})
