'use client'

import { useState } from 'react'
import type { BoardProps } from '@/lib/core/board-props'
import { Button } from '@/components/shared/Button'
import { PlayingCard, type Rank } from '@/components/shared/Card'
import { Hand } from '@/components/shared/Hand'
import { seatColor } from '@/components/shared/PlayerAvatar'
import { useTap } from '@/components/shared/useTap'
import { toast } from '@/components/shared/Toast'
import { dummyViewSchema, type DummyView } from './types'

/**
 * Board for "Tap Race". Everything game-specific lives here; the shell
 * passes an opaque `view` which we validate against our own schema.
 * Demonstrates the select-then-play interaction: tap your boost card to
 * lift it, then tap the table to play it.
 */

function ProgressTrack({ taps, target, color }: { taps: number; target: number; color: string }) {
  return (
    <div className="flex flex-1 gap-1" aria-label={`${taps} of ${target} taps`}>
      {Array.from({ length: target }, (_, i) => (
        <span
          key={i}
          className="h-2.5 flex-1 rounded-full transition-colors duration-200"
          style={{ backgroundColor: i < taps ? color : 'rgba(42,36,28,0.12)' }}
        />
      ))}
    </div>
  )
}

export default function DummyBoard({
  me,
  players,
  view,
  isMyTurn,
  submitMove,
  moving,
}: BoardProps) {
  const [selected, setSelected] = useState<string | null>(null)

  const parsed = dummyViewSchema.safeParse(view)

  const playTap = useTap(() => {
    if (selected === 'boost') {
      setSelected(null)
      void submitMove({ type: 'boost' }).then((r) => {
        if (!r.ok && r.error) toast(r.error, 'error')
      })
    }
  }, !isMyTurn || moving)

  if (!parsed.success) {
    return <p className="text-ink-muted p-6 text-center text-sm">Couldn’t read the game state.</p>
  }
  const v: DummyView = parsed.data
  const nameOf = (id: string) => players.find((p) => p.id === id)?.displayName ?? '…'
  const boostPlayable = isMyTurn && !moving && !v.myBoost.used && v.winnerId === null
  const boostSelected = selected === 'boost'

  return (
    <div className="flex flex-1 flex-col gap-4">
      {/* The table: scoreboard + boost-play target zone */}
      <div
        {...playTap}
        className={`touch-card bg-table shadow-panel flex flex-col gap-4 rounded-3xl p-5 transition-all duration-200 ${
          boostSelected ? 'ring-gold cursor-pointer ring-4' : ''
        }`}
      >
        {v.players.map((p) => {
          const isViewTurn = p.playerId === v.currentPlayerId
          return (
            <div key={p.playerId} className="flex items-center gap-3">
              <span
                className={`text-parchment/90 w-16 shrink-0 truncate text-xs font-semibold ${
                  isViewTurn ? '' : 'opacity-60'
                }`}
              >
                {p.playerId === me.id ? 'You' : nameOf(p.playerId)}
              </span>
              <ProgressTrack
                taps={Math.min(p.taps, v.target)}
                target={v.target}
                color={p.playerId === me.id ? '#e8b64c' : seatColor(p.seat)}
              />
              <span className="text-parchment w-8 text-right text-xs font-bold tabular-nums">
                {p.taps}
              </span>
              {/* opponents' boost: face-down until played — that's the hidden info */}
              <PlayingCard
                className="w-7"
                faceDown={!p.boostUsed}
                rank={
                  (p.boostValue !== null ? String(p.boostValue) : undefined) as Rank | undefined
                }
                suit="spades"
                disabled
                label={
                  p.boostUsed
                    ? `boost ${p.boostValue} (played)`
                    : `${nameOf(p.playerId)}'s hidden boost`
                }
              />
            </div>
          )
        })}
        <p
          className={`text-center text-xs font-medium transition-opacity ${
            boostSelected ? 'text-gold opacity-100' : 'text-parchment/50 opacity-80'
          }`}
        >
          {boostSelected
            ? 'Tap the table to play your boost'
            : `First to ${v.target} wins · one secret boost each`}
        </p>
      </div>

      <div className="flex-1" />

      {/* My controls: big tap button + my one-card hand */}
      <div className="flex items-end justify-between gap-4 pb-2">
        <div className="flex flex-1 flex-col items-stretch gap-1">
          <Button
            size="lg"
            className="w-full"
            disabled={!isMyTurn || v.winnerId !== null}
            loading={moving}
            onClick={() => {
              setSelected(null)
              void submitMove({ type: 'tap' }).then((r) => {
                if (!r.ok && r.error) toast(r.error, 'error')
              })
            }}
          >
            Tap +1
          </Button>
          <span className="text-ink-faint text-center text-[11px]">
            {isMyTurn ? 'Make a move' : 'Hang tight'}
          </span>
        </div>
        <div className="flex flex-col items-center gap-1">
          <Hand
            items={v.myBoost.used ? [] : [{ key: 'boost', value: v.myBoost.value }]}
            getKey={(c) => c.key}
            selectedKeys={selected ? [selected] : []}
            onToggleKey={(k) => setSelected(selected === k ? null : k)}
            disabled={!boostPlayable}
            cardWidth="clamp(64px, 18vw, 80px)"
            className="px-0 pt-4 pb-0"
            renderItem={(c, { selected: sel }) => (
              <PlayingCard
                rank={String(c.value) as Rank}
                suit="spades"
                selected={sel}
                disabled={!boostPlayable}
                className="w-full"
                label={`your boost card, worth ${c.value} taps`}
              />
            )}
          />
          <span className="text-ink-faint text-center text-[11px]">
            {v.myBoost.used ? 'Boost spent' : 'Your secret boost'}
          </span>
        </div>
      </div>
    </div>
  )
}
