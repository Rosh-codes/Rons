import type { PlayerInfo } from '@/lib/core/types'

/** Muted, distinct seat colors — order matters, keep them stable. */
const SEAT_COLORS = ['#b3502e', '#33604f', '#4f5d9e', '#a4761f', '#7d4a66', '#3e7c8a']

export function seatColor(seat: number): string {
  return SEAT_COLORS[seat % SEAT_COLORS.length] ?? SEAT_COLORS[0]!
}

function initials(name: string): string {
  const parts = name.trim().split(/\s+/)
  const first = parts[0]?.[0] ?? '?'
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : ''
  return (first + second).toUpperCase()
}

export interface PlayerAvatarProps {
  player: PlayerInfo
  /** Highlight ring when it's this player's turn. */
  isTurn?: boolean
  /** Presence dot (realtime channel presence). */
  present?: boolean
  size?: 'sm' | 'md'
  showName?: boolean
}

export function PlayerAvatar({
  player,
  isTurn = false,
  present,
  size = 'md',
  showName = false,
}: PlayerAvatarProps) {
  const px = size === 'sm' ? 'h-9 w-9 text-xs' : 'h-11 w-11 text-sm'
  return (
    <div className="flex min-w-0 flex-col items-center gap-1">
      <div className="relative">
        <div
          className={`${px} text-parchment flex items-center justify-center rounded-full font-semibold transition-shadow ${
            isTurn ? 'ring-accent shadow-lift ring-offset-surface ring-2 ring-offset-2' : ''
          }`}
          style={{ backgroundColor: seatColor(player.seat) }}
          aria-label={player.displayName}
        >
          {initials(player.displayName)}
        </div>
        {present !== undefined && (
          <span
            aria-label={present ? 'online' : 'offline'}
            className={`border-surface absolute -right-0.5 -bottom-0.5 h-3 w-3 rounded-full border-2 ${
              present ? 'bg-[#4d8a4f]' : 'bg-ink-faint'
            }`}
          />
        )}
      </div>
      {showName && (
        <span className="text-ink-muted max-w-16 truncate text-[11px] leading-tight">
          {player.displayName}
        </span>
      )}
    </div>
  )
}
