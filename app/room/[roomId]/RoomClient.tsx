'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import dynamic from 'next/dynamic'
import {
  ApiClientError,
  requestEndGame,
  requestRematch,
  startGame,
  submitMove,
} from '@/lib/core/api-client'
import { getGameDefinition } from '@/lib/core/game-registry'
import { useRoomStore } from '@/lib/core/store'
import { useRoomSync } from '@/lib/core/sync'
import { currentPlayerIdOf } from '@/lib/core/view'
import { playSound, preloadSounds } from '@/lib/sound'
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
  const setView = useRoomStore((s) => s.setView)

  const [starting, setStarting] = useState(false)
  const [rematching, setRematching] = useState(false)
  const [resultDismissed, setResultDismissed] = useState(false)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [ending, setEnding] = useState(false)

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

  // ---- game-blind sound cues (shared by every game) -----------------------
  useEffect(() => {
    preloadSounds(['your-turn', 'game-win', 'game-lose'])
  }, [])

  const isMyTurnNow =
    room?.status === 'playing' && myPlayerId !== null && currentPlayerIdOf(view) === myPlayerId
  const wasMyTurnRef = useRef(false)
  useEffect(() => {
    if (isMyTurnNow && !wasMyTurnRef.current) playSound('your-turn')
    wasMyTurnRef.current = isMyTurnNow
  }, [isMyTurnNow])

  const prevStatusRef = useRef<string | null>(null)
  useEffect(() => {
    const status = room?.status ?? null
    if (prevStatusRef.current === 'playing' && status === 'finished') {
      const result = room?.result
      const iWon = !!result && 'winnerId' in result && result.winnerId === myPlayerId
      playSound(iWon ? 'game-win' : 'game-lose')
    }
    prevStatusRef.current = status
  }, [room?.status, room?.result, myPlayerId])

  const handleMove = useCallback(
    async (move: Record<string, unknown>): Promise<{ ok: boolean; error?: string }> => {
      setMoving(true)
      try {
        const res = await submitMove(roomId, move)
        // Apply our own view straight from the response — no waiting for
        // the realtime echo (which still updates everyone else).
        if (res.view !== undefined && typeof res.version === 'number') {
          setView(res.view, res.version)
        }
        return { ok: true }
      } catch (err) {
        const message = err instanceof ApiClientError ? err.message : 'Move failed — try again'
        return { ok: false, error: message }
      } finally {
        setMoving(false)
      }
    },
    [roomId, setMoving, setView],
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
      .then((res) => {
        if (!res.started) toast(`Waiting for the others (${res.ready}/${res.total} ready)`, 'info')
      })
      .catch((err) => toast(err instanceof Error ? err.message : 'Rematch failed', 'error'))
      .finally(() => setRematching(false))
  }

  const confirmEndGame = () => {
    setEnding(true)
    requestEndGame(roomId)
      .then(() => setConfirmEnd(false))
      .catch((err) => toast(err instanceof Error ? err.message : 'Could not end the game', 'error'))
      .finally(() => setEnding(false))
  }

  const iVoted = me?.wantsRematch ?? false
  const readyCount = players.filter((p) => p.wantsRematch).length
  const rematchLabel = iVoted
    ? `Waiting for others (${readyCount}/${players.length})`
    : readyCount > 0
      ? `Play again (${readyCount}/${players.length} ready)`
      : 'Play again'

  return (
    <GameLayout
      code={room.code}
      players={players}
      currentPlayerId={currentPlayerId}
      myPlayerId={myPlayerId}
      presentPlayerIds={presentPlayerIds}
      connection={connection}
      actions={
        room.status === 'playing' ? (
          <Button variant="ghost" size="md" onClick={() => setConfirmEnd(true)}>
            End game
          </Button>
        ) : undefined
      }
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
          <Button
            size="lg"
            className="flex-1"
            loading={rematching}
            disabled={iVoted}
            onClick={playAgain}
          >
            {rematchLabel}
          </Button>
          <Link href="/" className="flex-1">
            <Button size="lg" variant="secondary" className="w-full">
              Back home
            </Button>
          </Link>
        </div>
      )}

      {/* End-game confirmation */}
      <Modal
        open={confirmEnd}
        title="End this game?"
        onClose={ending ? undefined : () => setConfirmEnd(false)}
      >
        <p className="text-ink-muted text-sm">
          {players.length === 2
            ? 'This ends the round for everyone — your opponent takes the win.'
            : 'This ends the round for everyone at the table.'}
        </p>
        <div className="mt-5 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setConfirmEnd(false)}>
            Keep playing
          </Button>
          <Button className="flex-1" loading={ending} onClick={confirmEndGame}>
            End game
          </Button>
        </div>
      </Modal>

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
          <Button size="lg" loading={rematching} disabled={iVoted} onClick={playAgain}>
            {rematchLabel}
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
