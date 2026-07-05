import type { Player } from './types'

/**
 * Generic rotating turn order for N players. Engines own *when* a turn
 * ends (a Rummy turn is draw+discard; Dominoes may pass) — core only
 * provides the rotation math so no game re-implements it differently.
 */

/** Next seat index in clockwise rotation. `step` supports skip-style games. */
export function nextSeat(currentSeat: number, playerCount: number, step = 1): number {
  if (playerCount <= 0) throw new Error('playerCount must be positive')
  return (((currentSeat + step) % playerCount) + playerCount) % playerCount
}

/** Players sorted by seat — the canonical turn order. */
export function bySeat<P extends Pick<Player, 'seat'>>(players: readonly P[]): P[] {
  return [...players].sort((a, b) => a.seat - b.seat)
}

/** The player whose seat follows `currentPlayerId`'s seat, in seat order. */
export function nextPlayerAfter<P extends Pick<Player, 'seat' | 'id'>>(
  players: readonly P[],
  currentPlayerId: string,
  step = 1,
): P {
  const ordered = bySeat(players)
  const idx = ordered.findIndex((p) => p.id === currentPlayerId)
  if (idx === -1) throw new Error(`player ${currentPlayerId} not found in turn order`)
  const next = ordered[nextSeat(idx, ordered.length, step)]
  if (!next) throw new Error('turn rotation produced no player')
  return next
}
