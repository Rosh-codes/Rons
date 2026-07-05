import type { ReactNode } from 'react'
import type { PlayerInfo } from '@/lib/core/types'
import type { ConnectionState } from '@/lib/core/store'
import { MuteButton } from './MuteButton'
import { PlayerAvatar } from './PlayerAvatar'
import { TurnIndicator } from './TurnIndicator'

/**
 * Game-blind shell chrome: room code, roster with turn/presence, connection
 * state, and a main play surface. Boards render inside `children` and never
 * duplicate this chrome.
 */
export interface GameLayoutProps {
  code: string
  players: PlayerInfo[]
  currentPlayerId: string | null
  myPlayerId: string | null
  presentPlayerIds: string[]
  connection: ConnectionState
  /** Room-level controls (e.g. end game) rendered in the header. */
  actions?: ReactNode
  children: ReactNode
}

export function GameLayout({
  code,
  players,
  currentPlayerId,
  myPlayerId,
  presentPlayerIds,
  connection,
  actions,
  children,
}: GameLayoutProps) {
  return (
    <div className="pt-safe px-safe flex min-h-dvh flex-col">
      <header className="mx-auto w-full max-w-lg pt-3">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-baseline gap-2">
            <span className="font-display text-ink text-lg font-semibold">Rons</span>
            <span className="text-ink-faint text-xs font-medium tracking-widest">{code}</span>
          </div>
          <div className="flex items-center gap-1">
            {connection !== 'live' && (
              <span className="text-ink-muted bg-surface-deep animate-pulse-soft rounded-full px-3 py-1 text-xs font-medium">
                {connection === 'connecting' ? 'Connecting…' : 'Reconnecting…'}
              </span>
            )}
            {actions}
            <MuteButton />
          </div>
        </div>
        <div className="mt-3 flex items-center justify-between gap-3">
          <div className="flex gap-2 overflow-x-auto" style={{ touchAction: 'pan-x' }}>
            {players.map((p) => (
              <PlayerAvatar
                key={p.id}
                player={p}
                size="sm"
                isTurn={p.id === currentPlayerId}
                present={presentPlayerIds.includes(p.id)}
                showName
              />
            ))}
          </div>
          <TurnIndicator
            players={players}
            currentPlayerId={currentPlayerId}
            myPlayerId={myPlayerId}
          />
        </div>
      </header>
      <main className="pb-safe mx-auto flex w-full max-w-lg flex-1 flex-col pt-4">{children}</main>
    </div>
  )
}
