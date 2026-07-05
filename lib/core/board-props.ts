import type { PlayerInfo } from './types'

/**
 * The props contract every game Board component receives from the
 * game-blind room shell. `view` is the engine's redacted state for *this*
 * player — the board Zod-parses it with its own game schema; core never
 * inspects it beyond the PlayerViewBase envelope.
 */
export interface BoardProps {
  roomId: string
  /** This client's player (always a member — the shell guarantees it). */
  me: PlayerInfo
  /** Full public roster, seat-ordered. */
  players: PlayerInfo[]
  /** Redacted view for `me`, straight from the server. Never contains other hands. */
  view: unknown
  /** Convenience: envelope.currentPlayerId === me.id */
  isMyTurn: boolean
  /** POSTs the move for server-side validation. Resolves ok:false with a message on rejection. */
  submitMove: (move: Record<string, unknown>) => Promise<{ ok: boolean; error?: string }>
  /** True while a move is in flight — boards should disable inputs. */
  moving: boolean
}
