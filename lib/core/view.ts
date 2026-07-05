import { z } from 'zod'

/**
 * The only part of a redacted view the game-blind shell reads: whose turn
 * it is. Everything else in the view belongs to the game's Board.
 */
const viewEnvelopeSchema = z.object({ currentPlayerId: z.string().nullable() })

export function currentPlayerIdOf(view: unknown): string | null {
  const parsed = viewEnvelopeSchema.safeParse(view)
  return parsed.success ? parsed.data.currentPlayerId : null
}
