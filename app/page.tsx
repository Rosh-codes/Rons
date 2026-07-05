'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { createRoom, joinRoom } from '@/lib/core/api-client'
import { listGames } from '@/lib/core/game-registry'
import { Button } from '@/components/shared/Button'
import { toast } from '@/components/shared/Toast'

const games = listGames()

export default function HomePage() {
  const router = useRouter()
  const [name, setName] = useState('')
  const [gameType, setGameType] = useState(games[0]?.gameType ?? '')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'create' | 'join' | null>(null)

  useEffect(() => {
    setName(localStorage.getItem('baithak-name') ?? '')
  }, [])

  function rememberName(): string | null {
    const trimmed = name.trim()
    if (!trimmed) {
      toast('Pick a name first', 'error')
      return null
    }
    localStorage.setItem('baithak-name', trimmed)
    return trimmed
  }

  async function onCreate() {
    const displayName = rememberName()
    if (!displayName || !gameType) return
    setBusy('create')
    try {
      const { roomId } = await createRoom({ gameType, displayName })
      router.push(`/room/${roomId}`)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the room', 'error')
      setBusy(null)
    }
  }

  async function onJoin() {
    const displayName = rememberName()
    if (!displayName) return
    if (code.trim().length < 4) {
      toast('Enter the room code', 'error')
      return
    }
    setBusy('join')
    try {
      const { roomId } = await joinRoom({ code: code.trim().toUpperCase(), displayName })
      router.push(`/room/${roomId}`)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not join the room', 'error')
      setBusy(null)
    }
  }

  const inputClass =
    'min-h-12 w-full rounded-xl border border-ink/15 bg-surface-raised px-4 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30'

  return (
    <div className="pt-safe pb-safe px-safe mx-auto flex min-h-dvh w-full max-w-md flex-col">
      <header className="pt-14 pb-10 text-center">
        <h1 className="font-display text-ink text-5xl font-semibold tracking-tight">Baithak</h1>
        <p className="text-ink-muted mt-2 text-sm">
          A calm table for turn-based games with friends.
        </p>
      </header>

      <main className="flex flex-col gap-6">
        <label className="flex flex-col gap-1.5">
          <span className="text-ink-muted text-xs font-semibold tracking-wide uppercase">
            Your name
          </span>
          <input
            className={inputClass}
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. Roshan"
            maxLength={24}
            autoComplete="nickname"
          />
        </label>

        <section className="bg-surface-raised shadow-panel flex flex-col gap-4 rounded-2xl p-5">
          <h2 className="font-display text-ink text-lg font-semibold">Start a table</h2>
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="choose a game">
            {games.map((g) => (
              <button
                key={g.gameType}
                type="button"
                role="radio"
                aria-checked={gameType === g.gameType}
                onClick={() => setGameType(g.gameType)}
                className={`touch-card rounded-xl border p-3.5 text-left transition-colors ${
                  gameType === g.gameType
                    ? 'border-accent bg-accent-soft/50'
                    : 'border-ink/10 hover:border-ink/25'
                }`}
              >
                <span className="text-ink block text-sm font-semibold">{g.displayName}</span>
                <span className="text-ink-muted mt-0.5 block text-xs">
                  {g.tagline} · {g.minPlayers}–{g.maxPlayers} players
                </span>
              </button>
            ))}
          </div>
          <Button size="lg" onClick={onCreate} loading={busy === 'create'} disabled={busy !== null}>
            Create room
          </Button>
        </section>

        <section className="bg-surface-raised shadow-panel flex flex-col gap-4 rounded-2xl p-5">
          <h2 className="font-display text-ink text-lg font-semibold">Join with a code</h2>
          <input
            className={`${inputClass} text-center font-mono text-xl tracking-[0.35em] uppercase`}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={8}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
          />
          <Button
            size="lg"
            variant="secondary"
            onClick={onJoin}
            loading={busy === 'join'}
            disabled={busy !== null}
          >
            Join room
          </Button>
        </section>
      </main>

      <footer className="text-ink-faint mt-auto pt-10 pb-4 text-center text-xs">
        Rooms are shared with a 6-letter code. No account needed.
      </footer>
    </div>
  )
}
