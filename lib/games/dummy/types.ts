import { z } from 'zod'

/**
 * "Tap Race" — deliberately trivial, but it exercises every seam:
 * seeded deal (secret boost values), turn rotation, server validation,
 * hidden information (your boost value is private until played), redaction,
 * game over, and rematch.
 */

export const TAP_TARGET = 10

// ---- authoritative state -------------------------------------------------

export const dummyStateSchema = z.object({
  players: z.array(z.object({ id: z.string(), seat: z.number().int() })),
  currentPlayerId: z.string(),
  target: z.number().int().positive(),
  /** playerId -> tap count */
  taps: z.record(z.number().int().nonnegative()),
  /** playerId -> secret boost card. Value is HIDDEN until used. */
  boosts: z.record(z.object({ value: z.number().int(), used: z.boolean() })),
  winnerId: z.string().nullable(),
})
export type DummyState = z.infer<typeof dummyStateSchema>

// ---- moves ----------------------------------------------------------------

export const dummyMoveSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('tap'), playerId: z.string() }),
  z.object({ type: z.literal('boost'), playerId: z.string() }),
])
export type DummyMove = z.infer<typeof dummyMoveSchema>

// ---- redacted per-player view ----------------------------------------------

export const dummyViewSchema = z.object({
  currentPlayerId: z.string().nullable(), // PlayerViewBase envelope
  target: z.number().int(),
  players: z.array(
    z.object({
      playerId: z.string(),
      seat: z.number().int(),
      taps: z.number().int(),
      boostUsed: z.boolean(),
      /** Revealed only once played (like a card hitting the table). */
      boostValue: z.number().int().nullable(),
    }),
  ),
  /** Only ever the viewer's own boost. */
  myBoost: z.object({ value: z.number().int(), used: z.boolean() }),
  winnerId: z.string().nullable(),
})
export type DummyView = z.infer<typeof dummyViewSchema>
