'use client'

import { useEffect, useMemo, useState } from 'react'
import type { BoardProps } from '@/lib/core/board-props'
import { Button } from '@/components/shared/Button'
import { PlayingCard, type Rank, type Suit } from '@/components/shared/Card'
import { Hand } from '@/components/shared/Hand'
import { toast } from '@/components/shared/Toast'
import { decodeCard, rankValue, SUITS, type RummyRank } from './cards'
import { classifyMeld, validateDeclaration, type MeldKind } from './melds'
import { rummyViewSchema, type RummyView } from './types'

/**
 * Indian Rummy board. All rules feedback here reuses the ENGINE's pure
 * meld logic (classifyMeld / validateDeclaration) — the board never
 * re-implements a rule, and the server re-validates everything anyway.
 *
 * Interaction model (tap-to-select, no drag):
 *   - tap cards to select; "Group" stacks the selection into its own meld
 *   - your draw phase: tap the stock or the discard pile to draw
 *   - your discard phase: select exactly one card, tap the discard pile
 *     to throw it — or tap "Declare" to finish with it.
 */

const SUIT_NAME: Record<string, Suit> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }

function CardById({
  id,
  wildRank,
  ...rest
}: {
  id: string
  wildRank: RummyRank | null
} & Omit<Parameters<typeof PlayingCard>[0], 'rank' | 'suit' | 'joker'>) {
  const c = decodeCard(id)
  const wild = !c.printed && c.rank === wildRank
  return (
    <span className="relative block">
      <PlayingCard
        rank={(c.rank ?? undefined) as Rank | undefined}
        suit={c.suit ? SUIT_NAME[c.suit] : undefined}
        joker={c.printed}
        {...rest}
      />
      {wild && (
        <span
          aria-label="wild card"
          className="bg-gold border-parchment shadow-card absolute -top-1 -right-1 z-10 h-3 w-3 rounded-full border"
        />
      )}
    </span>
  )
}

const MELD_BADGE: Record<MeldKind, { label: string; className: string }> = {
  'pure-sequence': { label: 'PURE RUN', className: 'bg-table text-parchment' },
  sequence: { label: 'RUN', className: 'bg-table/70 text-parchment' },
  set: { label: 'SET', className: 'bg-accent/80 text-parchment' },
  invalid: { label: '—', className: 'bg-ink/10 text-ink-muted' },
}

function sortIntoSuitGroups(ids: string[]): string[][] {
  const groups: string[][] = []
  for (const suit of SUITS) {
    const g = ids
      .filter((id) => decodeCard(id).suit === suit)
      .sort((a, b) => rankValue(decodeCard(a).rank!) - rankValue(decodeCard(b).rank!))
    if (g.length > 0) groups.push(g)
  }
  const jokers = ids.filter((id) => decodeCard(id).printed)
  if (jokers.length > 0) groups.push(jokers)
  return groups.length > 0 ? groups : [[]]
}

export default function RummyBoard({
  me,
  players,
  view,
  isMyTurn,
  submitMove,
  moving,
}: BoardProps) {
  const parsed = rummyViewSchema.safeParse(view)
  const v: RummyView | null = parsed.success ? parsed.data : null
  const myHand = useMemo(() => v?.myHand ?? [], [v?.myHand])

  // Local arrangement: a partition of my hand into groups. Server order is
  // meaningless; arranging is client-side and survives re-renders. New
  // cards (draws) arrive as their own group so they're easy to spot.
  const [groups, setGroups] = useState<string[][]>([])
  const [selected, setSelected] = useState<string[]>([])

  useEffect(() => {
    setGroups((prev) => {
      const inHand = new Set(myHand)
      const kept = prev.map((g) => g.filter((id) => inHand.has(id))).filter((g) => g.length > 0)
      const seen = new Set(kept.flat())
      const fresh = myHand.filter((id) => !seen.has(id))
      if (kept.length === 0) return sortIntoSuitGroups(fresh)
      return fresh.length > 0 ? [...kept, fresh] : kept
    })
    setSelected((prev) => prev.filter((id) => myHand.includes(id)))
  }, [myHand])

  if (!v) {
    return <p className="text-ink-muted p-6 text-center text-sm">Couldn’t read the game state.</p>
  }

  const nameOf = (id: string) => players.find((p) => p.id === id)?.displayName ?? '…'
  const over = v.winnerId !== null
  const myDraw = isMyTurn && !moving && v.phase === 'draw' && !over
  const myDiscard = isMyTurn && !moving && v.phase === 'discard' && !over
  const discardTop = v.discard[v.discard.length - 1] ?? null

  const send = (move: Record<string, unknown>) =>
    submitMove(move).then((r) => {
      if (!r.ok && r.error) toast(r.error, 'error')
    })

  const toggle = (id: string) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))

  const groupSelection = () => {
    if (selected.length === 0) return
    setGroups((prev) => {
      const sel = new Set(selected)
      const kept = prev.map((g) => g.filter((id) => !sel.has(id))).filter((g) => g.length > 0)
      return [...kept, [...selected]]
    })
    setSelected([])
  }

  // Declaration readiness: exactly one selected card is the finish card;
  // the remaining groups must form a winning arrangement.
  const finishCandidate = myDiscard && selected.length === 1 ? selected[0]! : null
  const declarationCheck = finishCandidate
    ? validateDeclaration(
        groups.map((g) => g.filter((id) => id !== finishCandidate)).filter((g) => g.length > 0),
        v.wildRank,
      )
    : null

  return (
    <div className="flex flex-1 flex-col gap-3">
      {/* ---- the table ---- */}
      <div className="bg-table shadow-panel rounded-3xl p-4">
        <div className="flex items-start justify-center gap-5">
          <div className="flex flex-col items-center gap-1">
            <PlayingCard
              faceDown
              className={`w-14 ${myDraw ? 'ring-gold ring-2' : ''}`}
              disabled={!myDraw}
              onTap={myDraw ? () => void send({ type: 'draw', from: 'stock' }) : undefined}
              label={`stock, ${v.stockCount} cards, tap to draw`}
            />
            <span className="text-parchment/70 text-[11px] font-medium">
              Stock · {v.stockCount}
            </span>
          </div>

          <div className="flex flex-col items-center gap-1">
            {discardTop ? (
              <CardById
                id={discardTop}
                wildRank={v.wildRank}
                className={`w-14 ${myDraw || (myDiscard && selected.length === 1) ? 'ring-gold ring-2' : ''}`}
                disabled={!(myDraw || (myDiscard && selected.length === 1))}
                onTap={
                  myDraw
                    ? () => void send({ type: 'draw', from: 'discard' })
                    : myDiscard && selected.length === 1
                      ? () => {
                          const cardId = selected[0]!
                          setSelected([])
                          void send({ type: 'discard', cardId })
                        }
                      : undefined
                }
              />
            ) : (
              <div className="border-parchment/30 aspect-[5/7] w-14 rounded-lg border-2 border-dashed" />
            )}
            <span className="text-parchment/70 text-[11px] font-medium">Discard</span>
          </div>

          <div className="flex flex-col items-center gap-1">
            <CardById id={v.wildIndicatorId} wildRank={null} className="w-14" disabled />
            <span className="text-gold text-[11px] font-semibold tracking-wide">
              WILD · {v.wildRank}
            </span>
          </div>
        </div>

        <p className="text-parchment/60 mt-3 text-center text-xs font-medium">
          {over
            ? `${v.winnerId === me.id ? 'You' : nameOf(v.winnerId!)} won the round`
            : moving
              ? 'Sending…'
              : myDraw
                ? 'Draw from the stock or pick up the discard'
                : myDiscard
                  ? selected.length === 1
                    ? 'Tap the discard pile to throw it — or declare'
                    : 'Select a card to discard, or arrange your groups'
                  : `Waiting for ${nameOf(v.currentPlayerId ?? '')}`}
        </p>
      </div>

      {/* ---- round result ---- */}
      {over && v.declaration && (
        <div className="bg-surface-raised shadow-panel rounded-2xl p-4">
          <h3 className="font-display text-ink text-sm font-semibold">
            {nameOf(v.declaration.playerId)}’s show
          </h3>
          <div className="mt-2 flex flex-wrap gap-3">
            {v.declaration.melds.map((meld, i) => (
              <div key={i} className="flex">
                {meld.map((id, j) => (
                  <span key={id} className={j === 0 ? '' : '-ml-4'} style={{ zIndex: j }}>
                    <CardById id={id} wildRank={v.wildRank} className="w-9" disabled />
                  </span>
                ))}
              </div>
            ))}
          </div>
          {v.scores && (
            <dl className="mt-3 space-y-1">
              {[...players]
                .sort((a, b) => (v.scores![a.id] ?? 0) - (v.scores![b.id] ?? 0))
                .map((p) => (
                  <div key={p.id} className="flex justify-between text-sm">
                    <dt className="text-ink-muted">
                      {p.id === me.id ? 'You' : p.displayName}
                      {p.id === v.winnerId ? ' 🏆' : ''}
                    </dt>
                    <dd className="text-ink font-semibold tabular-nums">
                      {v.scores![p.id] ?? 0} pts
                    </dd>
                  </div>
                ))}
            </dl>
          )}
        </div>
      )}

      <div className="flex-1" />

      {/* ---- my hand, arranged in groups ---- */}
      {!over && (
        <div className="flex flex-col gap-1 pb-1">
          <div className="flex flex-wrap items-end gap-x-1 gap-y-2">
            {groups.map((group, gi) => {
              const kind = classifyMeld(group, v.wildRank)
              const badge = MELD_BADGE[kind]
              return (
                <div key={gi} className="flex min-w-0 flex-col items-start">
                  <span
                    className={`ml-4 rounded-t-md px-1.5 py-0.5 text-[9px] font-bold tracking-wider ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                  <Hand
                    items={group}
                    getKey={(id) => id}
                    selectedKeys={selected}
                    onToggleKey={toggle}
                    disabled={moving}
                    cardWidth="clamp(52px, 15vw, 72px)"
                    className="px-1 pt-3 pb-0"
                    renderItem={(id, { selected: sel }) => (
                      <CardById id={id} wildRank={v.wildRank} selected={sel} className="w-full" />
                    )}
                  />
                </div>
              )
            })}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="md"
              onClick={() => {
                setGroups(sortIntoSuitGroups(myHand))
                setSelected([])
              }}
            >
              Sort
            </Button>
            <Button
              variant="secondary"
              size="md"
              disabled={selected.length === 0 || moving}
              onClick={groupSelection}
            >
              Group{selected.length > 1 ? ` (${selected.length})` : ''}
            </Button>
            <div className="flex-1" />
            <Button
              size="md"
              disabled={!declarationCheck?.ok || moving}
              onClick={() => {
                const finishCardId = finishCandidate!
                const melds = groups
                  .map((g) => g.filter((id) => id !== finishCardId))
                  .filter((g) => g.length > 0)
                setSelected([])
                void send({ type: 'declare', finishCardId, melds })
              }}
            >
              Declare
            </Button>
          </div>
          {myDiscard && finishCandidate && !declarationCheck?.ok && (
            <p className="text-ink-faint px-1 text-right text-[11px]">
              {declarationCheck?.reason ?? ''}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
