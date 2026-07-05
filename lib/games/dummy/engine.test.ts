import { describe, expect, it } from 'vitest'
import { IllegalMoveError } from '@/lib/core/errors'
import type { Player } from '@/lib/core/types'
import { dummyEngine } from './engine'
import { TAP_TARGET, type DummyState } from './types'

const players: Player[] = [
  { id: 'p-anu', displayName: 'Anu', seat: 0 },
  { id: 'p-bela', displayName: 'Bela', seat: 1 },
  { id: 'p-chir', displayName: 'Chirag', seat: 2 },
]

const deal = (seed = 'seed-1') => dummyEngine.createInitialState(players, seed)

describe('initial deal', () => {
  it('is deterministic for the same seed', () => {
    expect(deal('abc')).toEqual(dummyEngine.createInitialState(players, 'abc'))
  })

  it('starts everyone at zero with a secret boost of 2–4, seat 0 to act', () => {
    const state = deal()
    expect(state.currentPlayerId).toBe('p-anu')
    expect(state.target).toBe(TAP_TARGET)
    for (const p of players) {
      expect(state.taps[p.id]).toBe(0)
      const boost = state.boosts[p.id]!
      expect(boost.used).toBe(false)
      expect(boost.value).toBeGreaterThanOrEqual(2)
      expect(boost.value).toBeLessThanOrEqual(4)
    }
    expect(state.winnerId).toBeNull()
  })
})

describe('valid-move generation', () => {
  it('offers tap+boost to the current player, nothing to others', () => {
    const state = deal()
    expect(dummyEngine.getValidMoves(state, 'p-anu').map((m) => m.type)).toEqual(['tap', 'boost'])
    expect(dummyEngine.getValidMoves(state, 'p-bela')).toEqual([])
  })

  it('drops boost once spent, and everything once the game is over', () => {
    let state = deal()
    state = dummyEngine.applyMove(state, { type: 'boost', playerId: 'p-anu' })
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-bela' })
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-chir' })
    expect(dummyEngine.getValidMoves(state, 'p-anu').map((m) => m.type)).toEqual(['tap'])

    const done: DummyState = { ...state, winnerId: 'p-anu' }
    expect(dummyEngine.getValidMoves(done, 'p-anu')).toEqual([])
  })
})

describe('applying moves', () => {
  it('tap adds one and rotates the turn across all N players', () => {
    let state = deal()
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-anu' })
    expect(state.taps['p-anu']).toBe(1)
    expect(state.currentPlayerId).toBe('p-bela')
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-bela' })
    expect(state.currentPlayerId).toBe('p-chir')
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-chir' })
    expect(state.currentPlayerId).toBe('p-anu') // wrapped
  })

  it('boost adds its secret value and is single-use', () => {
    let state = deal()
    const value = state.boosts['p-anu']!.value
    state = dummyEngine.applyMove(state, { type: 'boost', playerId: 'p-anu' })
    expect(state.taps['p-anu']).toBe(value)
    expect(state.boosts['p-anu']!.used).toBe(true)
  })

  it('is pure — the input state is never mutated', () => {
    const state = deal()
    const snapshot = structuredClone(state)
    dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-anu' })
    expect(state).toEqual(snapshot)
  })
})

describe('illegal moves', () => {
  it('rejects out-of-turn moves', () => {
    expect(() => dummyEngine.applyMove(deal(), { type: 'tap', playerId: 'p-bela' })).toThrow(
      IllegalMoveError,
    )
  })

  it('rejects a second boost', () => {
    let state = deal()
    state = dummyEngine.applyMove(state, { type: 'boost', playerId: 'p-anu' })
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-bela' })
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-chir' })
    expect(() => dummyEngine.applyMove(state, { type: 'boost', playerId: 'p-anu' })).toThrow(
      IllegalMoveError,
    )
  })

  it('rejects malformed moves and moves after game over', () => {
    const state = deal()
    expect(() =>
      dummyEngine.applyMove(state, { type: 'nuke', playerId: 'p-anu' } as never),
    ).toThrow(IllegalMoveError)

    const done: DummyState = { ...state, winnerId: 'p-bela' }
    expect(() => dummyEngine.applyMove(done, { type: 'tap', playerId: 'p-anu' })).toThrow(
      IllegalMoveError,
    )
  })
})

describe('game over', () => {
  it('detects the winner when the target is reached', () => {
    let state = deal()
    expect(dummyEngine.checkGameOver(state)).toBeNull()
    // Fast-forward: Anu one tap from the target, then she taps.
    state = { ...state, taps: { ...state.taps, 'p-anu': TAP_TARGET - 1 } }
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-anu' })
    expect(dummyEngine.checkGameOver(state)).toEqual({ winnerId: 'p-anu' })
  })
})

describe('redaction — the hidden-information contract', () => {
  it("never exposes another player's unused boost value", () => {
    const state = deal()
    const viewForAnu = dummyEngine.redactStateFor(state, 'p-anu')
    for (const p of viewForAnu.players) {
      if (p.playerId === 'p-anu') {
        expect(p.boostValue).toBe(state.boosts['p-anu']!.value)
      } else {
        expect(p.boostValue).toBeNull()
        expect(p.boostUsed).toBe(false)
      }
    }
    expect(viewForAnu.myBoost).toEqual(state.boosts['p-anu'])
    // Belt and braces: the serialized view must not contain the secret keyed anywhere.
    expect(JSON.stringify(viewForAnu)).not.toContain('"boosts"')
  })

  it('reveals a boost to the table only after it is played', () => {
    let state = deal()
    const belaValue = state.boosts['p-bela']!.value
    state = dummyEngine.applyMove(state, { type: 'tap', playerId: 'p-anu' })
    state = dummyEngine.applyMove(state, { type: 'boost', playerId: 'p-bela' })
    const viewForAnu = dummyEngine.redactStateFor(state, 'p-anu')
    const bela = viewForAnu.players.find((p) => p.playerId === 'p-bela')!
    expect(bela.boostUsed).toBe(true)
    expect(bela.boostValue).toBe(belaValue)
  })

  it('reports no current player once the game is over', () => {
    const done: DummyState = { ...deal(), winnerId: 'p-anu' }
    expect(dummyEngine.redactStateFor(done, 'p-bela').currentPlayerId).toBeNull()
  })
})

describe('serialize / deserialize', () => {
  it('round-trips through JSON exactly', () => {
    const state = deal()
    const json = JSON.parse(JSON.stringify(dummyEngine.serializeState(state)))
    expect(dummyEngine.deserializeState(json)).toEqual(state)
  })

  it('rejects malformed state at the boundary', () => {
    expect(() => dummyEngine.deserializeState({ nonsense: true })).toThrow()
    expect(() => dummyEngine.deserializeState(null)).toThrow()
  })
})
