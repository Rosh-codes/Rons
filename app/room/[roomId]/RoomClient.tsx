'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import { ApiClientError, requestRematch, startGame, submitMove } from '@/lib/core/api-client'
import { getGameDefinition } from '@/lib/core/game-registry'
import { useRoomStore } from '@/lib/core/store'
import { useRoomSync } from '@/lib/core/sync'
import { currentPlayerIdOf } from '@/lib/core/view'
import { Button } from '@/components/shared/Button'
import { GameLayout } from '@/components/shared/GameLayout'
import { Modal } from '@/components/shared/Modal'
import { PlayerAvatar } from '@/components/shared/PlayerAvatar'
import { toast } from '@/components/shared/Toast'

/**
 * Game-blind room shell. It knows about rooms, seats, turns, connection and
 * game-over — never about cards, taps or tiles. The only game-specific
 * thing it touches is the Board component resolved through the registry.
 */

function CenterPanel({ children }: { children: React.ReactNode }) {
  return (
    <div className="pt-safe pb-safe px-safe flex min-h-dvh items-center justify-center">
      <div className="bg-surface-raised shadow-panel w-full max-w-sm rounded-2xl p-6 text-center">
        {children}
      </div>
    </div>
  )
}

function BoardLoading() {
  return (
    <div className="flex flex-1 items-center justify-center py-16">
      <span className="border-accent h-8 w-8 animate-spin rounded-full border-3 border-t-transparent" />
    </div>
  )
}

export function RoomClient({ roomId }: { roomId: string }) {
  useRoomSync(roomId)

  const connection = useRoomStore((s) => s.connection)
  const notMember = useRoomStore((s) => s.notMember)
  const room = useRoomStore((s) => s.room)
  const players = useRoomStore((s) => s.players)
  const myPlayerId = useRoomStore((s) => s.myPlayerId)
  const view = useRoomStore((s) => s.view)
  const presentPlayerIds = useRoomStore((s) => s.presentPlayerIds)
  const moving = useRoomStore((s) => s.moving)
  const setMoving = useRoomStore((s) => s.setMoving)

  const [starting, setStarting] = useState(false)
  const [rematching, setRematching] = useState(false)
  const [resultDismissed, setResultDismissed] = useState(false)

  const gameType = room?.gameType ?? null
  const definition = useMemo(() => {
    if (!gameType) return null
    try {
      return getGameDefinition(gameType)
    } catch {
      return null
    }
  }, [gameType])

  // Lazy per-game board — code-split so a game's UI loads only when played.
  const Board = useMemo(() => {
    if (!definition) return null
    return dynamic(definition.loadBoard, { ssr: false, loading: BoardLoading })
  }, [definition])

  useEffect(() => {
    if (room?.status === 'playing') setResultDismissed(false)
  }, [room?.status])

  const handleMove = useCallback(
    async (move: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> => {
      setMoving(true)
      try {
        await submitMove(roomId, move)
        return { ok: true }
      } catch (err) {
        const message = err instanceof ApiClientError ? err.message : 'Move failed — try again'
        return { ok: false, error: message }
      } finally {
        setMoving(false)
      }
    },
    [roomId, setMoving],
  )

  if (notMember) {
    return (
      <CenterPanel>
        <h1 className="font-display text-ink text-xl font-semibold">Not at this table</h1>
        <p className="text-ink-muted mt-2 text-sm">
          You’re not seated in this room. Ask for the 6-letter code and join from the home page.
        </p>
        <Link href="/" className="mt-5 inline-block">
          <Button variant="secondary">Go home</Button>
        </Link>
      </CenterPanel>
    )
  }

  if (!room) {
    return (
      <CenterPanel>
        <span className="border-accent mx-auto block h-8 w-8 animate-spin rounded-full border-3 border-t-transparent" />
        <p className="text-ink-muted mt-4 text-sm">
          {connection === 'reconnecting' ? 'Reconnecting…' : 'Taking your seat…'}
        </p>
      </CenterPanel>
    )
  }

  const me = players.find((p) => p.id === myPlayerId) ?? null
  const host = players.find((p) => p.seat === 0) ?? null
  const isHost = me !== null && host !== null && me.id === host.id

  // ---- Lobby --------------------------------------------------------------
  if (room.status === 'lobby') {
    const min = definition?.engine.minPlayers ?? 2
    const canStart = players.length >= min
    return (
      <CenterPanel>
        <p className="text-ink-muted text-xs font-semibold tracking-wide uppercase">
          {definition?.displayName ?? room.gameType}
        </p>
        <h1 className="font-display text-ink mt-1 text-xl font-semibold">Waiting for players</h1>

        <button
          type="button"
          className="touch-card border-ink/25 mt-5 w-full rounded-xl border border-dashed py-4"
          onClick={() => {
            void navigator.clipboard?.writeText(room.code).then(
              () => toast('Code copied', 'success'),
              () => toast(room.code, 'info'),
            )
          }}
          aria-label={`room code ${room.code.split('').join(' ')}, tap to copy`}
        >
          <span className="text-ink font-mono text-3xl font-bold tracking-[0.3em]">
            {room.code}
          </span>
          <span className="text-ink-faint mt-1 block text-xs">tap to copy · share this code</span>
        </button>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {players.map((p) => (
            <PlayerAvatar
              key={p.id}
              player={p}
              present={presentPlayerIds.includes(p.id)}
              showName
            />
          ))}
        </div>
        <p className="text-ink-muted mt-3 text-xs">
          {players.length} joined · needs {min} to start
        </p>

        <div className="mt-6">
          {isHost ? (
            <Button
              size="lg"
              className="w-full"
              disabled={!canStart}
              loading={starting}
              onClick={() => {
                setStarting(true)
                startGame(roomId)
                  .catch((err) =>
                    toast(err instanceof Error ? err.message : 'Could not start', 'error'),
                  )
                  .finally(() => setStarting(false))
              }}
            >
              {canStart ? 'Start game' : `Waiting for ${min - players.length} more…`}
            </Button>
          ) : (
            <p className="text-ink-muted animate-pulse-soft text-sm">
              {host?.displayName ?? 'The host'} will start the game
            </p>
          )}
        </div>
      </CenterPanel>
    )
  }

  // ---- Playing / finished ---------------------------------------------------
  const currentPlayerId = room.status === 'playing' ? currentPlayerIdOf(view) : null
  const result = room.result
  const winner =
    result && 'winnerId' in result ? (players.find((p) => p.id === result.winnerId) ?? null) : null

  const playAgain = () => {
    setRematching(true)
    requestRematch(roomId)
      .catch((err) => toast(err instanceof Error ? err.message : 'Rematch failed', 'error'))
      .finally(() => setRematching(false))
  }

  return (
    <GameLayout
      code={room.code}
      players={players}
      currentPlayerId={currentPlayerId}
      myPlayerId={myPlayerId}
      presentPlayerIds={presentPlayerIds}
      connection={connection}
    >
      {Board && me && view !== undefined ? (
        <Board
          roomId={roomId}
          me={me}
          players={players}
          view={view}
          isMyTurn={currentPlayerId !== null && currentPlayerId === myPlayerId}
          submitMove={handleMove}
          moving={moving}
        />
      ) : (
        <BoardLoading />
      )}

      {/* Always-visible actions once the round ends — the modal can be
          dismissed to study the table, but these stay reachable. */}
      {room.status === 'finished' && resultDismissed && (
        <div className="flex gap-2 pt-3 pb-1">
          <Button size="lg" className="flex-1" loading={rematching} onClick={playAgain}>
            Play again
          </Button>
          <Link href="/" className="flex-1">
            <Button size="lg" variant="secondary" className="w-full">
              Back home
            </Button>
          </Link>
        </div>
      )}

      <Modal
        open={room.status === 'finished' && !resultDismissed}
        title={
          winner
            ? winner.id === myPlayerId
              ? 'You won!'
              : `${winner.displayName} wins`
            : 'It’s a draw'
        }
        onClose={() => setResultDismissed(true)}
      >
        <p className="text-ink-muted text-sm">
          {winner
            ? winner.id === myPlayerId
              ? 'Well played. Fancy another round?'
              : 'Close one. Fancy another round?'
            : 'Nobody takes it this time.'}
        </p>
        <div className="mt-5 flex flex-col gap-2">
          <Button size="lg" loading={rematching} onClick={playAgain}>
            Play again
          </Button>
          <div className="flex gap-2">
            <Button variant="ghost" className="flex-1" onClick={() => setResultDismissed(true)}>
              View table
            </Button>
            <Link href="/" className="flex-1">
              <Button variant="ghost" className="w-full">
                Leave
              </Button>
            </Link>
          </div>
        </div>
      </Modal>
    </GameLayout>
  )
}
