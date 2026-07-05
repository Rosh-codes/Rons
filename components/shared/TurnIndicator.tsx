import type { PlayerInfo } from '@/lib/core/types'

export interface TurnIndicatorProps {
  players: PlayerInfo[]
  currentPlayerId: string | null
  myPlayerId: string | null
}

/**
 * The one glanceable answer to "is it me?". Accent + soft pulse for your
 * turn; calm muted chip while waiting.
 */
export function TurnIndicator({ players, currentPlayerId, myPlayerId }: TurnIndicatorProps) {
  if (!currentPlayerId) return null
  const isMe = currentPlayerId === myPlayerId
  const current = players.find((p) => p.id === currentPlayerId)

  if (isMe) {
    return (
      <div className="bg-accent text-parchment shadow-panel inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-semibold">
        <span className="animate-pulse-soft bg-parchment inline-block h-2 w-2 rounded-full" />
        Your turn
      </div>
    )
  }
  return (
    <div className="bg-surface-deep text-ink-muted inline-flex items-center gap-2 rounded-full px-4 py-1.5 text-sm font-medium">
      <span className="bg-ink-faint inline-block h-2 w-2 rounded-full" />
      Waiting for {current?.displayName ?? '…'}
    </div>
  )
}
