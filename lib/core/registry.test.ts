import { describe, expect, it } from 'vitest'
import { getGameDefinition, listGames } from './game-registry'
import type { Player } from './types'

/**
 * Generic conformance checks every registered engine gets for free.
 * When you add a game to the registry, these run against it automatically.
 */

const testPlayers = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `player-${i}`, displayName: `P${i}`, seat: i }))

describe('game registry', () => {
  it('exposes at least one game', () => {
    expect(listGames().length).toBeGreaterThan(0)
  })

  it('throws for unknown game types', () => {
    expect(() => getGameDefinition('poker-9000')).toThrow()
  })

  for (const game of listGames()) {
    describe(`engine conformance: ${game.gameType}`, () => {
      const { engine } = getGameDefinition(game.gameType)
      const players = testPlayers(engine.minPlayers)

      it('declares a sane player range', () => {
        expect(engine.gameType).toBe(game.gameType)
        expect(engine.minPlayers).toBeGreaterThanOrEqual(2)
        expect(engine.maxPlayers).toBeGreaterThanOrEqual(engine.minPlayers)
      })

      it('creates deterministic initial state from a seed', () => {
        const a = engine.createInitialState(players, 'conformance-seed')
        const b = engine.createInitialState(players, 'conformance-seed')
        expect(engine.serializeState(a)).toEqual(engine.serializeState(b))
      })

      it('serializes to JSON-safe data that round-trips', () => {
        const state = engine.createInitialState(players, 'roundtrip-seed')
        const json = JSON.parse(JSON.stringify(engine.serializeState(state)))
        expect(engine.serializeState(engine.deserializeState(json))).toEqual(
          engine.serializeState(state),
        )
      })

      it('starts with no result and a valid turn envelope in every redaction', () => {
        const state = engine.createInitialState(players, 'envelope-seed')
        expect(engine.checkGameOver(state)).toBeNull()
        for (const p of players) {
          const view = engine.redactStateFor(state, p.id)
          expect(
            view.currentPlayerId === null || players.some((pl) => pl.id === view.currentPlayerId),
          ).toBe(true)
        }
      })

      it('gives the current player at least one valid move at the start', () => {
        const state = engine.createInitialState(players, 'moves-seed')
        const current = engine.redactStateFor(state, players[0]!.id).currentPlayerId
        expect(current).not.toBeNull()
        expect(engine.getValidMoves(state, current!).length).toBeGreaterThan(0)
      })
    })
  }
})
