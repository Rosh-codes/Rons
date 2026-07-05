'use client'

import { useEffect, useRef, useState } from 'react'
import { motion } from 'motion/react'
import { playSound } from '@/lib/sound'
import { PlayingCard } from './Card'

/**
 * Purely presentational deal-in: a pile in the middle flicks one face-down
 * card per player per round toward their seat, with sound ticks. The real
 * deal already happened on the server — this never touches game state, so
 * any card game can reuse it. Tap anywhere to skip.
 */

export interface DealAnimationProps {
  /** Seat-ordered player ids. */
  playerIds: readonly string[]
  /** Which player is this client — their cards fly to the bottom. */
  meId: string
  cardsEach: number
  onDone: () => void
}

interface Flight {
  key: number
  dx: number
  dy: number
  rotate: number
}

export function DealAnimation({ playerIds, meId, cardsEach, onDone }: DealAnimationProps) {
  const arenaRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef(false)
  const [flights, setFlights] = useState<Flight[]>([])
  const [round, setRound] = useState(0)

  const finish = () => {
    if (doneRef.current) return
    doneRef.current = true
    onDone()
  }

  useEffect(() => {
    playSound('card-shuffle')

    const total = playerIds.length * cardsEach
    // Real-dealer pacing: ~170ms per card at a 2-player table, gently
    // compressing for bigger tables so the whole thing stays around 4–5s
    // (tap to skip is always there).
    const interval = Math.min(170, Math.max(60, 5200 / total))
    const others = playerIds.filter((id) => id !== meId)

    let step = 0
    const timer = setInterval(() => {
      if (step >= total) {
        clearInterval(timer)
        playSound('card-fan')
        setTimeout(finish, 420)
        return
      }
      const playerId = playerIds[step % playerIds.length]!
      const rect = arenaRef.current?.getBoundingClientRect()
      const w = rect?.width ?? 360
      const h = rect?.height ?? 480
      let dx: number
      let dy: number
      if (playerId === meId) {
        dx = (Math.random() - 0.5) * 24
        dy = h * 0.38
      } else {
        const i = others.indexOf(playerId)
        dx = w * ((i + 1) / (others.length + 1) - 0.5) * 0.85
        dy = -h * 0.38
      }
      const key = step
      setFlights((prev) => [
        ...prev.slice(-12),
        { key, dx, dy, rotate: (Math.random() - 0.5) * 40 },
      ])
      setRound(Math.floor(step / playerIds.length) + 1)
      playSound('card-deal', { volume: 0.5 })
      step += 1
    }, interval)

    return () => clearInterval(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <motion.div
      ref={arenaRef}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.25 } }}
      className="touch-card bg-ink/30 absolute inset-0 z-30 overflow-hidden rounded-3xl backdrop-blur-[3px]"
      onPointerUp={finish}
      role="status"
      aria-label="dealing cards"
    >
      {/* the pile */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
        {[-3, 2, 0].map((deg, i) => (
          <div
            key={i}
            className={i === 0 ? '' : 'absolute inset-0'}
            style={{ rotate: `${deg}deg` }}
          >
            <PlayingCard faceDown disabled className="w-16" />
          </div>
        ))}
      </div>

      {/* cards in flight — they stay opaque for most of the path and only
          melt away on arrival, which reads as landing on the pile */}
      {flights.map((f) => (
        <motion.div
          key={f.key}
          initial={{ x: 0, y: 0, rotate: 0, opacity: 1, scale: 1 }}
          animate={{
            x: f.dx,
            y: f.dy,
            rotate: f.rotate,
            opacity: [1, 1, 1, 0],
            scale: 0.8,
          }}
          transition={{ duration: 0.6, ease: [0.22, 0.72, 0.35, 1] }}
          onAnimationComplete={() => setFlights((prev) => prev.filter((p) => p.key !== f.key))}
          className="pointer-events-none absolute top-1/2 left-1/2 -mt-8 -ml-6"
        >
          <PlayingCard faceDown disabled className="w-12" />
        </motion.div>
      ))}

      <p className="text-parchment/90 absolute right-0 bottom-6 left-0 text-center text-xs font-medium">
        Dealing {Math.min(round, cardsEach)}/{cardsEach} · tap to skip
      </p>
    </motion.div>
  )
}
