'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence } from 'motion/react'
import type { BoardProps } from '@/lib/core/board-props'
import { playSound, preloadSounds } from '@/lib/sound'
import { Button } from '@/components/shared/Button'
import { PlayingCard, type Rank, type Suit } from '@/components/shared/Card'
import { DealAnimation } from '@/components/shared/DealAnimation'
import { SortableHand } from '@/components/shared/SortableHand'
import { toast } from '@/components/shared/Toast'
import { decodeCard, rankValue, SUITS, type RummyRank } from './cards'
import { findWinningArrangement } from './melds'
import { rummyViewSchema, type RummyView } from './types'

/**
 * Indian Rummy board.
 *
 * Hand UX (UNO-style): one fanned row with every card visible, drag to
 * rearrange freely — arrangement is personal and local. No manual grouping:
 * the board continuously solves your hand with the engine's own
 * findWinningArrangement, so "Declare" lights up exactly when a winning
 * show (≥2 sequences, ≥1 pure, everything melded) exists, and submits the
 * solved melds. The server re-validates regardless.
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

/** Suit-then-rank, printed jokers last — the default tidy arrangement. */
function sortHand(ids: readonly string[]): string[] {
  const suitIndex = (s: string | null) => (s ? SUITS.indexOf(s as (typeof SUITS)[number]) : 99)
  return [...ids].sort((a, b) => {
    const ca = decodeCard(a)
    const cb = decodeCard(b)
    if (ca.printed !== cb.printed) return ca.printed ? 1 : -1
    if (ca.suit !== cb.suit) return suitIndex(ca.suit) - suitIndex(cb.suit)
    return rankValue(ca.rank ?? 'A') - rankValue(cb.rank ?? 'A')
  })
}

export default function RummyBoard({
  me,
  players,
  view,
  isMyTurn,
  submitMove,
  moving,
}: BoardProps) {
  // Parse once per server view — `view` is reference-stable between syncs.
  // Re-parsing every render would mint new array identities and re-fire the
  // reconcile effect below in a loop.
  const v: RummyView | null = useMemo(() => {
    const parsed = rummyViewSchema.safeParse(view)
    return parsed.success ? parsed.data : null
  }, [view])
  const myHand = useMemo(() => v?.myHand ?? [], [v])

  // Local, personal arrangement of my cards. Server order is irrelevant;
  // draws append on the right (briefly highlighted), departed cards drop out.
  const [order, setOrder] = useState<string[]>([])
  const [selected, setSelected] = useState<string | null>(null)
  const [justDrawn, setJustDrawn] = useState<string | null>(null)
  const prevHandRef = useRef<string[]>([])

  // ---- deal-in effect + card sounds ---------------------------------------
  const [dealing, setDealing] = useState(false)
  const dealKeyRef = useRef<string | null>(null)
  const prevDiscardLenRef = useRef<number | null>(null)

  useEffect(() => {
    preloadSounds(['card-deal', 'card-draw', 'card-place', 'card-fan', 'card-shuffle'])
  }, [])

  useEffect(() => {
    if (!v) return
    // A fresh deal: nobody has moved yet. turnCount comes from the engine,
    // so a mid-game position that merely LOOKS initial (e.g. the opener was
    // picked up and a card thrown back) can never re-trigger the deal-in.
    const isFreshDeal = v.turnCount === 0 && v.winnerId === null
    const dealKey = `${v.wildIndicatorId}|${v.discard[0]}`
    if (isFreshDeal && dealKeyRef.current !== dealKey) {
      dealKeyRef.current = dealKey
      prevDiscardLenRef.current = v.discard.length
      setDealing(true)
    }
  }, [v])

  useEffect(() => {
    // Table sounds for everyone: a growing discard pile is a card being
    // thrown; a shrinking one is someone picking it up.
    const len = v?.discard.length ?? null
    const prev = prevDiscardLenRef.current
    prevDiscardLenRef.current = len
    if (len === null || prev === null || dealing) return
    if (len > prev) playSound('card-place')
    else if (len < prev) playSound('card-draw')
  }, [v?.discard.length, v, dealing])

  useEffect(() => {
    // My own draw from the stock (discard pickups are covered above).
    if (myHand.length === 14 && prevHandRef.current.length === 13 && !dealing) {
      playSound('card-draw')
    }
    // (prevHandRef itself is maintained by the hand-reconcile effect below.)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myHand])

  useEffect(() => {
    const prevSet = new Set(prevHandRef.current)
    const freshFromServer = myHand.filter((id) => !prevSet.has(id))
    prevHandRef.current = [...myHand]
    if (myHand.length === 14 && freshFromServer.length === 1) {
      setJustDrawn(freshFromServer[0]!)
    } else if (myHand.length !== 14) {
      setJustDrawn(null)
    }

    setOrder((prev) => {
      const inHand = new Set(myHand)
      const kept = prev.filter((id) => inHand.has(id))
      const keptSet = new Set(kept)
      const fresh = myHand.filter((id) => !keptSet.has(id))
      if (kept.length === 0) return sortHand(myHand)
      // Bail out with the same reference when nothing changed, so this
      // effect can never feed its own re-render.
      if (fresh.length === 0 && kept.length === prev.length) return prev
      return [...kept, ...fresh]
    })
    setSelected((prev) => (prev && myHand.includes(prev) ? prev : null))
  }, [myHand])

  // Auto-declare: is there a finish card whose remaining 13 form a winning
  // show? Prefer the selected card as the throw-away.
  const declareInfo = useMemo(() => {
    if (!v || v.winnerId !== null || v.phase !== 'discard' || !isMyTurn || myHand.length !== 14) {
      return null
    }
    const tryOrder =
      selected && myHand.includes(selected)
        ? [selected, ...myHand.filter((id) => id !== selected)]
        : myHand
    for (const finish of tryOrder) {
      const melds = findWinningArrangement(
        myHand.filter((id) => id !== finish),
        v.wildRank,
      )
      if (melds) return { finishCardId: finish, melds }
    }
    return null
  }, [v, isMyTurn, myHand, selected])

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

  const discardSelected = () => {
    if (!selected) return
    const cardId = selected
    setSelected(null)
    void send({ type: 'discard', cardId })
  }

  /** Drag-up gesture from the hand: throw that card onto the discard pile. */
  const throwCard = (cardId: string) => {
    if (myDiscard) {
      setSelected(null)
      void send({ type: 'discard', cardId })
    } else if (myDraw) {
      toast('Draw a card first', 'info')
    } else if (!over && !moving) {
      toast('Not your turn', 'info')
    }
  }

  const declare = () => {
    if (!declareInfo) return
    setSelected(null)
    void send({ type: 'declare', ...declareInfo })
  }

  return (
    <div className="relative flex flex-1 flex-col gap-3">
      <AnimatePresence>
        {dealing && (
          <DealAnimation
            playerIds={v.players.map((p) => p.playerId)}
            meId={me.id}
            cardsEach={13}
            onDone={() => setDealing(false)}
          />
        )}
      </AnimatePresence>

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
                className={`w-14 ${myDraw || (myDiscard && selected) ? 'ring-gold ring-2' : ''}`}
                disabled={!(myDraw || (myDiscard && selected))}
                onTap={
                  myDraw
                    ? () => void send({ type: 'draw', from: 'discard' })
                    : myDiscard && selected
                      ? discardSelected
                      : undefined
                }
                label={myDraw ? 'discard pile, tap to pick up' : 'discard pile'}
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
                  ? selected
                    ? 'Tap the discard pile (or Discard) to throw it'
                    : 'Drag a card up here to discard it'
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

      {/* ---- my hand ---- */}
      {!over && (
        <div className="flex flex-col gap-2 pb-1">
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="md" onClick={() => setOrder(sortHand(order))}>
              Sort
            </Button>
            {declareInfo && (
              <span className="text-table animate-pulse-soft text-xs font-semibold">
                Winning hand!
              </span>
            )}
            <div className="flex-1" />
            <Button
              variant="secondary"
              size="md"
              disabled={!myDiscard || !selected}
              onClick={discardSelected}
            >
              Discard
            </Button>
            <Button size="md" disabled={!declareInfo || moving} onClick={declare}>
              Declare
            </Button>
          </div>

          <SortableHand
            cards={order}
            selectedKey={selected}
            onTapCard={(id) => setSelected((prev) => (prev === id ? null : id))}
            onReorder={setOrder}
            onThrow={throwCard}
            selectDisabled={moving}
            renderCard={(id, { selected: sel }) => (
              <span className={id === justDrawn ? 'ring-gold block rounded-[9%] ring-2' : 'block'}>
                <CardById id={id} wildRank={v.wildRank} selected={sel} className="w-full" />
              </span>
            )}
          />
        </div>
      )}
    </div>
  )
}
