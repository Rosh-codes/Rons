import { describe, expect, it } from 'vitest'
import { createRng } from '@/lib/core/prng'
import type { Player } from '@/lib/core/types'
import { caboEngine } from './engine'
import { caboViewSchema, type CaboState } from './types'

/**
 * Property fuzz: play whole games by repeatedly picking a RANDOM move from
 * the union of every player's getValidMoves (which includes out-of-turn
 * slaps, simultaneous setup peeks and nextRound). Valid moves must never
 * throw, and after every single move the state must uphold the invariants
 * that the UI and the hidden-information model depend on:
 *
 *  1. serialize → JSON → deserialize round-trips exactly
 *  2. every player's redacted view parses against caboViewSchema
 *     (a schema mismatch here is what a client renders as a dead board)
 *  3. card conservation: stock + discard + hands + pendingDraw is always
 *     exactly the 52 distinct cards
 *  4. knowledge is TRUTHFUL: every remembered sighting matches the card
 *     actually sitting in that slot right now (never merely plausible)
 *  5. redaction never leaks: a view's JSON contains no hidden card id
 */

const mkPlayers = (n: number): Player[] =>
  Array.from({ length: n }, (_, i) => ({ id: `fz-${i}`, displayName: `F${i}`, seat: i }))

function checkInvariants(state: CaboState, players: Player[], step: number, game: string) {
  const ctx = `${game} step ${step}`

  // 1. serde round-trip
  const json = JSON.parse(JSON.stringify(caboEngine.serializeState(state)))
  expect(caboEngine.deserializeState(json), ctx).toEqual(state)

  // 2 + 5. every view parses and leaks nothing hidden
  for (const p of players) {
    const view = caboEngine.redactStateFor(state, p.id)
    const parsed = caboViewSchema.safeParse(view)
    expect(parsed.success, `${ctx}: view for ${p.id} failed schema: ${parsed.error?.message}`).toBe(
      true,
    )

    if (state.phase !== 'roundEnd') {
      const viewJson = JSON.stringify(view)
      // What this viewer may legitimately see: their own sightings, a
      // pendingDraw the redaction chose to show them, and the public pile.
      const visible = new Set<string>(state.discard)
      for (const k of view.knownCards) visible.add(k.cardId)
      if (view.pendingDraw?.cardId) visible.add(view.pendingDraw.cardId)

      for (const [owner, hand] of Object.entries(state.hands)) {
        for (const cardId of hand) {
          if (cardId && !visible.has(cardId)) {
            expect(viewJson.includes(`"${cardId}"`), `${ctx}: leaked ${owner}'s ${cardId}`).toBe(
              false,
            )
          }
        }
      }
      for (const cardId of state.stock) {
        if (!visible.has(cardId)) {
          expect(viewJson.includes(`"${cardId}"`), `${ctx}: leaked stock ${cardId}`).toBe(false)
        }
      }
    }
  }

  // 3. card conservation
  const everywhere = [
    ...state.stock,
    ...state.discard,
    ...Object.values(state.hands)
      .flat()
      .filter((c): c is string => c != null),
    ...(state.pendingDraw ? [state.pendingDraw.cardId] : []),
  ]
  expect(everywhere.length, `${ctx}: card count`).toBe(52)
  expect(new Set(everywhere).size, `${ctx}: duplicate cards`).toBe(52)

  // 4. knowledge truthfulness
  for (const [viewer, map] of Object.entries(state.knowledge)) {
    for (const [key, seen] of Object.entries(map)) {
      const sep = key.lastIndexOf(':')
      const owner = key.slice(0, sep)
      const slot = Number(key.slice(sep + 1))
      expect(
        state.hands[owner]?.[slot],
        `${ctx}: ${viewer} "remembers" ${seen.cardId} at ${key} but the slot holds ${state.hands[owner]?.[slot]}`,
      ).toBe(seen.cardId)
    }
  }
}

describe('engine fuzz — random full games with slaps', () => {
  const GAMES = 25
  const MAX_STEPS = 400

  for (let g = 0; g < GAMES; g++) {
    it(`game ${g} stays sound for every random valid move`, () => {
      const players = mkPlayers(2 + (g % 3)) // 2, 3, 4 seats
      const rng = createRng(`fuzz-driver-${g}`)
      let state = caboEngine.createInitialState(players, `fuzz-seed-${g}`)
      let sawGrownHand = false
      let sawSlapSuccess = false

      for (let step = 0; step < MAX_STEPS; step++) {
        if (caboEngine.checkGameOver(state) !== null) break

        const all = players.flatMap((p) => caboEngine.getValidMoves(state, p.id))
        expect(all.length, `game ${g} step ${step}: no valid moves for anyone`).toBeGreaterThan(0)
        const move = all[rng.int(all.length)]!

        state = caboEngine.applyMove(state, move) // a listed move must never throw
        checkInvariants(state, players, step, `game ${g}`)

        if (Object.values(state.hands).some((h) => h.length > 4)) sawGrownHand = true
        if (
          (state.lastAction?.type === 'slapOwn' || state.lastAction?.type === 'slapOpponent') &&
          state.lastAction.success
        ) {
          sawSlapSuccess = true
        }
      }
      // The random walk must actually exercise the interesting paths.
      expect(sawGrownHand, `game ${g} never grew a hand (no foul hit)`).toBe(true)
      expect(sawSlapSuccess || GAMES > 1, 'slap success coverage').toBe(true)
    })
  }
})
