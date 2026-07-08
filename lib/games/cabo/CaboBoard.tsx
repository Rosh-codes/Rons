'use client'

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'motion/react'
import type { BoardProps } from '@/lib/core/board-props'
import { playSound, preloadSounds } from '@/lib/sound'
import { Button } from '@/components/shared/Button'
import { PlayingCard, type Suit } from '@/components/shared/Card'
import { CardPowerHint } from '@/components/shared/CardPowerHint'
import { DealAnimation } from '@/components/shared/DealAnimation'
import { Modal } from '@/components/shared/Modal'
import { PlayerAvatar } from '@/components/shared/PlayerAvatar'
import { toast } from '@/components/shared/Toast'
import { decodeCard, powerOf, type CaboPower } from './cards'
import { caboViewSchema, type CaboLastAction, type CaboView } from './types'

/**
 * Cabo board.
 *
 * MEMORY IS THE GAME — the UI must never help. After a card is peeked it
 * flips face-up for exactly 5 seconds, then flips back and is rendered
 * identically to every other face-down card. There is NO persistent marker
 * (no chip, dot, border, or dimming) for a card you've seen. The engine's
 * per-player knowledge still exists in the redacted view (view.knownCards);
 * we read it ONLY to know what value to show during those 5-second flashes.
 *
 * Card movement is shown, not narrated: swaps and slaps animate the involved
 * cards physically sliding between slots (`flights`), face-down, so both
 * players can track WHICH slot went where without any value leaking.
 *
 * Interaction is tap-to-select then tap-to-play, like Rummy: slots are
 * PlayingCard buttons (≥44px), no drag-and-drop anywhere.
 */

const SUIT_NAME: Record<string, Suit> = { S: 'spades', H: 'hearts', D: 'diamonds', C: 'clubs' }
const REVEAL_MS = 5000

const POWER_TEXT: Record<CaboPower, { title: string; effect: string; instruction: string }> = {
  peekOwn: {
    title: 'Peek at your own card',
    effect: 'secretly look at one of your own face-down cards',
    instruction: 'Tap one of your cards to peek at it',
  },
  peekOther: {
    title: 'Peek at an opponent’s card',
    effect: 'secretly look at one card in an opponent’s hand',
    instruction: 'Tap an opponent’s card to peek at it',
  },
  blindSwap: {
    title: 'Blind swap',
    effect: 'swap any two cards between two different players — unseen',
    instruction: 'Tap two cards belonging to two different players',
  },
  king: {
    title: 'Look, then swap',
    effect: 'look at any card on the table, then optionally take it',
    instruction: 'Tap any card to look at it',
  },
}

const slotKey = (ownerId: string, slot: number) => `${ownerId}:${slot}`
const posSel = (key: string) => `[data-pos="${CSS.escape(key)}"]`

interface Box {
  x: number
  y: number
  w: number
  h: number
}
interface Flight {
  key: number
  from: Box
  to: Box
}

function CardById({
  id,
  ...rest
}: { id: string } & Omit<Parameters<typeof PlayingCard>[0], 'rank' | 'suit' | 'faceDown'>) {
  const c = decodeCard(id)
  return <PlayingCard rank={c.rank} suit={SUIT_NAME[c.suit]} {...rest} />
}

export default function CaboBoard({ me, players, view, isMyTurn, submitMove, moving }: BoardProps) {
  // Parse once per server view — `view` is reference-stable between syncs.
  const v: CaboView | null = useMemo(() => {
    const parsed = caboViewSchema.safeParse(view)
    return parsed.success ? parsed.data : null
  }, [view])

  // Known card values — used ONLY to fill in a card's face during its brief
  // reveal flash, never rendered as a standing indicator.
  const knownMap = useMemo(() => {
    const map = new Map<string, string>()
    for (const k of v?.knownCards ?? []) map.set(slotKey(k.ownerId, k.slot), k.cardId)
    return map
  }, [v])

  // ---- local interaction state ---------------------------------------------
  const [picks, setPicks] = useState<number[]>([]) // setup: my 2 chosen slots
  const [swapPick, setSwapPick] = useState<{ ownerId: string; slot: number } | null>(null)
  const [kabooOpen, setKabooOpen] = useState(false)
  const [slapMode, setSlapMode] = useState(false)
  const [slapTarget, setSlapTarget] = useState<{ ownerId: string; slot: number } | null>(null)
  /** Slots briefly flipped face-up after a fresh sighting of mine. */
  const [reveals, setReveals] = useState<Record<string, true>>({})
  const revealTimers = useRef<ReturnType<typeof setTimeout>[]>([])
  useEffect(() => {
    const timers = revealTimers.current
    return () => timers.forEach(clearTimeout)
  }, [])

  const flashReveal = (keys: string[]) => {
    playSound('card-fan', { volume: 0.5 })
    setReveals((prev) => {
      const next = { ...prev }
      for (const k of keys) next[k] = true
      return next
    })
    revealTimers.current.push(
      setTimeout(() => {
        setReveals((prev) => {
          const next = { ...prev }
          for (const k of keys) delete next[k]
          return next
        })
      }, REVEAL_MS),
    )
  }

  // A new round invalidates every piece of local slot state.
  const prevRoundRef = useRef<number | null>(null)
  useEffect(() => {
    if (!v) return
    if (prevRoundRef.current !== null && prevRoundRef.current !== v.round) {
      setReveals({})
      setPicks([])
      setSwapPick(null)
      setKabooOpen(false)
      setSlapMode(false)
      setSlapTarget(null)
    }
    prevRoundRef.current = v.round
  }, [v])

  useEffect(() => {
    // The swap-pick only makes sense while my blind-swap power is pending.
    if (v?.pendingPower?.power !== 'blindSwap') setSwapPick(null)
  }, [v?.pendingPower?.power])

  // If the table moves while slap mode is armed — the pile changed (someone
  // discarded or won the slap race), the slap window closed (Kaboo, round
  // end), or the targeted card vanished — drop out LOUDLY. Without this the
  // armed mode lingers with dead, un-tappable cards and a stale instruction,
  // which reads as a freeze.
  const slapPileRef = useRef(0)
  useEffect(() => {
    if (!slapMode || !v) return
    const pileMoved = v.discard.length !== slapPileRef.current
    const windowClosed =
      v.finished !== null ||
      !['draw', 'action', 'power'].includes(v.phase) ||
      v.discard.length === 0
    const targetGone =
      slapTarget !== null &&
      (v.players.find((p) => p.playerId === slapTarget.ownerId)?.slotFilled ?? [])[
        slapTarget.slot
      ] !== true
    if (pileMoved || windowClosed || targetGone) {
      setSlapMode(false)
      setSlapTarget(null)
      toast(
        windowClosed
          ? 'Slap window closed.'
          : 'Too late — the pile moved. Slap again if it still matches.',
        'info',
      )
    }
  }, [v, slapMode, slapTarget])

  // ---- card-movement animation (swaps + slaps) ------------------------------
  const boardRef = useRef<HTMLDivElement>(null)
  const pendingBoxRef = useRef<DOMRect | null>(null)
  const [flights, setFlights] = useState<Flight[]>([])
  const flightId = useRef(0)
  const prevTurnRef = useRef<number | null>(null)

  // Keep the drawn-card ("pending") position captured while it's on screen, so
  // a swap that consumes it can still animate from where it was.
  useLayoutEffect(() => {
    if (!v?.pendingDraw) return
    const el = boardRef.current?.querySelector(posSel('pending'))
    if (el) pendingBoxRef.current = el.getBoundingClientRect()
  }, [v?.pendingDraw, v?.turnCount])

  useEffect(() => {
    if (!v) return
    const prev = prevTurnRef.current
    prevTurnRef.current = v.turnCount
    // Only animate the single move we just witnessed live; on a fresh deal
    // (turnCount resets to 0) or after missing moves (reconnect), snap
    // without animating.
    if (prev === null || v.turnCount !== prev + 1 || !v.lastAction) return

    const cont = boardRef.current
    if (!cont) return
    const contRect = cont.getBoundingClientRect()
    const box = (key: string): Box | null => {
      const rect =
        key === 'pending'
          ? pendingBoxRef.current
          : (cont.querySelector(posSel(key))?.getBoundingClientRect() ?? null)
      if (!rect) return null
      return {
        x: rect.left - contRect.left,
        y: rect.top - contRect.top,
        w: rect.width,
        h: rect.height,
      }
    }
    const pairs = flightPairs(v.lastAction)
    const next: Flight[] = []
    for (const [fromKey, toKey] of pairs) {
      const from = box(fromKey)
      const to = box(toKey)
      if (from && to) next.push({ key: flightId.current++, from, to })
    }
    if (next.length > 0) {
      playSound('card-draw', { volume: 0.5 })
      setFlights((cur) => [...cur, ...next])
    }
  }, [v, me.id])

  // Toast slap outcomes to the people they concern (fires once per move; a
  // null prev means we just mounted/reconnected — never re-toast old news).
  const prevSlapTurnRef = useRef<number | null>(null)
  useEffect(() => {
    if (!v) return
    const prev = prevSlapTurnRef.current
    prevSlapTurnRef.current = v.turnCount
    if (prev === null || prev === v.turnCount || !v.lastAction) return
    const a = v.lastAction
    const who = (id: string) => players.find((p) => p.id === id)?.displayName ?? 'Someone'
    if (a.type === 'slapOwn' || a.type === 'slapOpponent') {
      if (a.actorId === me.id) {
        toast(
          a.success ? 'Match! One card gone.' : 'Missed — you draw a penalty card.',
          a.success ? 'success' : 'error',
        )
      } else if (a.type === 'slapOpponent' && a.targetOwnerId === me.id && a.success) {
        toast(`${who(a.actorId)} slapped your card — you got one back face-down.`, 'info')
      }
    }
  }, [v, me.id, players])

  // ---- deal-in + table sounds ------------------------------------------------
  const [dealing, setDealing] = useState(false)
  const dealKeyRef = useRef<string | null>(null)
  useEffect(() => {
    preloadSounds(['card-deal', 'card-draw', 'card-place', 'card-fan', 'card-shuffle'])
  }, [])

  useEffect(() => {
    if (!v) return
    const isFreshDeal = v.turnCount === 0 && v.phase === 'setup' && v.finished === null
    const dealKey = `${v.round}|${v.discard[0]}`
    if (isFreshDeal && dealKeyRef.current !== dealKey) {
      dealKeyRef.current = dealKey
      setDealing(true)
    }
  }, [v])

  const prevPilesRef = useRef<{ round: number; discard: number; stock: number } | null>(null)
  useEffect(() => {
    if (!v) return
    const prev = prevPilesRef.current
    prevPilesRef.current = { round: v.round, discard: v.discard.length, stock: v.stockCount }
    if (!prev || prev.round !== v.round || dealing) return
    if (v.discard.length > prev.discard) playSound('card-place')
    else if (v.discard.length < prev.discard || v.stockCount < prev.stock) playSound('card-draw')
  }, [v, dealing])

  const prevPhaseRef = useRef<string | null>(null)
  useEffect(() => {
    if (!v) return
    if (prevPhaseRef.current !== 'roundEnd' && v.phase === 'roundEnd') playSound('card-fan')
    prevPhaseRef.current = v.phase
  }, [v])

  if (!v) {
    return <p className="text-ink-muted p-6 text-center text-sm">Couldn’t read the game state.</p>
  }

  // ---- derived flags -----------------------------------------------------------
  const nameOf = (id: string) => players.find((p) => p.id === id)?.displayName ?? '…'
  const over = v.finished !== null
  const roundOver = v.phase === 'roundEnd'
  const meInfo = v.players.find((p) => p.playerId === me.id)
  const mySlots = meInfo?.slotFilled ?? []
  const myCardCount = mySlots.filter(Boolean).length
  const mySetupDone = meInfo?.setupDone ?? true
  const iNeedSetup = v.phase === 'setup' && !mySetupDone && !over
  const myDraw = v.phase === 'draw' && isMyTurn && !over
  const myAction = v.phase === 'action' && isMyTurn && !over
  const power = v.pendingPower?.power ?? null
  const kingLooked = v.pendingPower?.kingLooked ?? null
  const myPower = v.phase === 'power' && v.pendingPower?.playerId === me.id && !over
  const opponents = players.filter((p) => p.id !== me.id)
  const discardTop = v.discard[v.discard.length - 1] ?? null
  const discardTopRank = discardTop ? decodeCard(discardTop).rank : null
  const drawnPower =
    myAction && v.pendingDraw?.cardId && v.pendingDraw.source === 'stock'
      ? powerOf(v.pendingDraw.cardId)
      : null
  // Slaps: any player, any live phase, whenever a card sits on the discard.
  const canSlap =
    !over && !dealing && ['draw', 'action', 'power'].includes(v.phase) && discardTop !== null
  const stockDrawable = v.stockCount > 0 || v.discard.length > 1
  // Powers are mandatory — the only outs are the King's post-look decline and
  // a power whose last legal target was slapped away (fizzle).
  const handOf = (pid: string) =>
    v.players.find((p) => p.playerId === pid)?.slotFilled.some(Boolean) ?? false
  const myPowerUsable =
    power === 'peekOwn'
      ? handOf(me.id)
      : power === 'peekOther'
        ? v.players.some((p) => p.playerId !== me.id && handOf(p.playerId))
        : power === 'blindSwap'
          ? v.players.filter((p) => handOf(p.playerId)).length >= 2
          : power === 'king'
            ? v.players.some((p) => handOf(p.playerId))
            : false

  const send = (move: Record<string, unknown>) =>
    submitMove(move).then((r) => {
      if (!r.ok && r.error) toast(r.error, 'error')
      return r.ok
    })

  const sendAndReveal = (move: Record<string, unknown>, keys: string[]) =>
    send(move).then((ok) => {
      if (ok) flashReveal(keys)
      return ok
    })

  const submitSetup = () => {
    if (picks.length !== 2) return
    const slots = [...picks].sort((a, b) => a - b)
    void sendAndReveal(
      { type: 'peekSetup', slots },
      slots.map((s) => slotKey(me.id, s)),
    ).then((ok) => {
      if (ok) setPicks([])
    })
  }

  const exitSlap = () => {
    setSlapMode(false)
    setSlapTarget(null)
  }

  const filledAt = (ownerId: string, slot: number) =>
    (v.players.find((p) => p.playerId === ownerId)?.slotFilled ?? [])[slot] === true

  const canTapSlot = (ownerId: string, slot: number): boolean => {
    if (moving || dealing) return false
    if (slapMode) {
      // With a target picked: my cards choose the give, opponent cards
      // re-target. Everything filled stays tappable.
      return canSlap && filledAt(ownerId, slot)
    }
    if (!filledAt(ownerId, slot)) return false
    if (iNeedSetup) return ownerId === me.id
    if (myAction) return ownerId === me.id
    if (myPower) {
      switch (power) {
        case 'peekOwn':
          return ownerId === me.id
        case 'peekOther':
          return ownerId !== me.id
        case 'blindSwap':
          return true
        case 'king':
          return kingLooked === null ? true : ownerId === me.id
      }
    }
    return false
  }

  const onSlotTap = (ownerId: string, slot: number) => {
    if (slapMode) {
      if (slapTarget) {
        if (ownerId === me.id) {
          void send({
            type: 'slapOpponent',
            ownerId: slapTarget.ownerId,
            slot: slapTarget.slot,
            giveSlot: slot,
            pileSize: v.discard.length,
          })
          exitSlap()
        } else if (slapTarget.ownerId === ownerId && slapTarget.slot === slot) {
          setSlapTarget(null) // tap the picked target again to un-pick it
        } else {
          setSlapTarget({ ownerId, slot }) // switch to a different target
        }
        return
      }
      if (ownerId === me.id) {
        void send({ type: 'slapOwn', slot, pileSize: v.discard.length })
        exitSlap()
      } else {
        // Opponent slap needs a compensation card; if I have none, I can't.
        if (myCardCount === 0) {
          toast('You need a card of your own to give in return.', 'info')
          return
        }
        setSlapTarget({ ownerId, slot })
      }
      return
    }

    if (iNeedSetup && ownerId === me.id) {
      setPicks((prev) =>
        prev.includes(slot)
          ? prev.filter((s) => s !== slot)
          : prev.length >= 2
            ? prev
            : [...prev, slot],
      )
      return
    }
    if (myAction && ownerId === me.id) {
      void send({ type: 'swapDrawn', slot })
      return
    }
    if (!myPower) return
    switch (power) {
      case 'peekOwn':
        if (ownerId === me.id) {
          void sendAndReveal({ type: 'powerPeekOwn', slot }, [slotKey(me.id, slot)])
        }
        break
      case 'peekOther':
        if (ownerId !== me.id) {
          void sendAndReveal({ type: 'powerPeekOther', ownerId, slot }, [slotKey(ownerId, slot)])
        }
        break
      case 'blindSwap': {
        if (!swapPick) {
          setSwapPick({ ownerId, slot })
          return
        }
        if (swapPick.ownerId === ownerId) {
          setSwapPick(swapPick.slot === slot ? null : { ownerId, slot })
          return
        }
        void send({ type: 'powerBlindSwap', a: swapPick, b: { ownerId, slot } }).then((ok) => {
          if (ok) setSwapPick(null)
        })
        break
      }
      case 'king':
        if (kingLooked === null) {
          void sendAndReveal({ type: 'powerKingLook', ownerId, slot }, [slotKey(ownerId, slot)])
        } else if (ownerId === me.id) {
          void send({ type: 'powerKingSwap', slot })
        }
        break
    }
  }

  const renderSlot = (ownerId: string, slot: number, filled: boolean, sizeClass: string) => {
    const key = slotKey(ownerId, slot)
    const revealedId = reveals[key] ? (knownMap.get(key) ?? null) : null
    const enabled = canTapSlot(ownerId, slot)
    const selected =
      (iNeedSetup && ownerId === me.id && picks.includes(slot)) ||
      (swapPick !== null && swapPick.ownerId === ownerId && swapPick.slot === slot) ||
      (slapTarget !== null && slapTarget.ownerId === ownerId && slapTarget.slot === slot)
    const whose = ownerId === me.id ? 'your' : `${nameOf(ownerId)}’s`

    if (!filled) {
      return (
        <span key={slot} data-pos={key} className={`relative block ${sizeClass}`}>
          <div className="border-ink/12 aspect-[5/7] w-full rounded-[9%] border-2 border-dashed" />
        </span>
      )
    }
    const c = revealedId ? decodeCard(revealedId) : null
    return (
      <span key={slot} data-pos={key} className={`relative block ${sizeClass}`}>
        <PlayingCard
          faceDown={!revealedId}
          rank={c?.rank}
          suit={c ? SUIT_NAME[c.suit] : undefined}
          backVariant="terracotta"
          selected={selected}
          disabled={!enabled}
          onTap={enabled ? () => onSlotTap(ownerId, slot) : undefined}
          className={`w-full ${enabled ? 'ring-gold ring-2' : ''}`}
          label={`${whose} card ${slot + 1}${revealedId ? `, showing ${revealedId}` : ', face down'}`}
        />
      </span>
    )
  }

  // flex-wrap: foul penalties can grow a hand past 4 cards; wrapping keeps
  // every card a full-size (≥44px) tap target instead of shrinking them.
  const renderHand = (ownerId: string, filledArr: boolean[], sizeClass: string) => (
    <div className="flex flex-wrap justify-center gap-1.5">
      {filledArr.map((f, slot) => renderSlot(ownerId, slot, f, sizeClass))}
    </div>
  )

  // ---- status text -----------------------------------------------------------
  const setupWaitingOn = v.players
    .filter((p) => !p.setupDone)
    .map((p) => (p.playerId === me.id ? 'you' : nameOf(p.playerId)))

  const statusText = slapMode
    ? slapTarget
      ? `Slap: tap one of YOUR cards to give ${nameOf(slapTarget.ownerId)} in return`
      : `Slap! Tap your card that matches the ${discardTopRank ?? ''} on the discard — or an opponent’s card you think matches`
    : over
      ? 'Game over'
      : roundOver
        ? 'Round over — lowest hand takes it'
        : moving
          ? 'Sending…'
          : v.phase === 'setup'
            ? iNeedSetup
              ? picks.length < 2
                ? 'Tap two of your cards to memorize them'
                : 'Tap Memorize to peek at them'
              : `Waiting for ${setupWaitingOn.join(', ')} to memorize…`
            : v.phase === 'draw'
              ? myDraw
                ? 'Draw a card, take the discard — or call Kaboo'
                : `Waiting for ${nameOf(v.currentPlayerId ?? '')}`
              : v.phase === 'action'
                ? myAction
                  ? 'Tap one of your cards to swap it in — or discard it'
                  : `${nameOf(v.currentPlayerId ?? '')} is deciding…`
                : myPower && power
                  ? power === 'king' && kingLooked
                    ? 'Take it: tap one of your cards to give — or keep as is'
                    : POWER_TEXT[power].instruction
                  : `${nameOf(v.pendingPower?.playerId ?? '')} is using a power…`

  // Swaps and slaps are shown by the flight animation, so they carry no text.
  const describeAction = (a: CaboLastAction): string | null => {
    const who = (id: string) => (id === me.id ? 'You' : nameOf(id))
    switch (a.type) {
      case 'setupPeek':
        return `${who(a.actorId)} memorized two cards`
      case 'draw':
        return `${who(a.actorId)} ${a.from === 'stock' ? 'drew from the stock' : 'took the discard'}`
      case 'discardDrawn':
        return `${who(a.actorId)} discarded the drawn ${decodeCard(a.cardId).rank}${a.power ? ' — power!' : ''}`
      case 'peekOwn':
      case 'peekOther':
        return `${who(a.actorId)} peeked at a card`
      case 'kingLook':
        return `${who(a.actorId)} looked at a card`
      case 'skipPower':
        return `${who(a.actorId)} let the power pass`
      case 'kaboo':
        return `${who(a.actorId)} called Kaboo!`
      default:
        return null // swapDrawn / blindSwap / kingSwap / slaps → animation only
    }
  }
  const actionLine = v.lastAction && !over ? describeAction(v.lastAction) : null

  const sortedByRoundScore = v.roundEnd
    ? [...v.players].sort(
        (a, b) =>
          (v.roundEnd!.roundScores[a.playerId] ?? 0) - (v.roundEnd!.roundScores[b.playerId] ?? 0),
      )
    : []

  return (
    <div ref={boardRef} className="relative flex flex-1 flex-col gap-3">
      <AnimatePresence>
        {dealing && (
          <DealAnimation
            playerIds={v.players.map((p) => p.playerId)}
            meId={me.id}
            cardsEach={4}
            onDone={() => setDealing(false)}
          />
        )}
      </AnimatePresence>

      {/* ---- card-movement animation overlay ---- */}
      <div className="pointer-events-none absolute inset-0 z-30 overflow-hidden">
        {flights.map((f) => (
          <motion.div
            key={f.key}
            data-flight
            initial={{ x: f.from.x, y: f.from.y, opacity: 0.96 }}
            animate={{
              x: f.to.x + (f.to.w - f.from.w) / 2,
              y: f.to.y + (f.to.h - f.from.h) / 2,
              opacity: 0.96,
            }}
            transition={{ duration: 0.42, ease: [0.4, 0, 0.2, 1] }}
            onAnimationComplete={() => setFlights((cur) => cur.filter((x) => x.key !== f.key))}
            style={{ position: 'absolute', top: 0, left: 0, width: f.from.w }}
          >
            <PlayingCard
              faceDown
              backVariant="terracotta"
              disabled
              className="shadow-lift w-full"
            />
          </motion.div>
        ))}
      </div>

      {/* ---- opponents ---- */}
      {!roundOver && (
        <div className="flex flex-col gap-2">
          {opponents.map((op) => {
            const info = v.players.find((p) => p.playerId === op.id)
            return (
              <div
                key={op.id}
                className="bg-surface-raised shadow-panel flex items-center gap-2.5 rounded-2xl px-3 py-2"
              >
                <PlayerAvatar player={op} size="sm" isTurn={op.id === v.currentPlayerId} />
                <div className="min-w-0 flex-1">
                  <p className="text-ink truncate text-xs font-semibold">{op.displayName}</p>
                  <p className="text-ink-muted text-[11px] tabular-nums">
                    {info?.totalScore ?? 0} pts
                    {v.phase === 'setup' && (info?.setupDone ? ' · ready' : ' · memorizing…')}
                  </p>
                </div>
                {renderHand(op.id, info?.slotFilled ?? [], 'w-11')}
              </div>
            )
          })}
        </div>
      )}

      {/* ---- the table ---- */}
      {!roundOver && (
        <div className="bg-table shadow-panel rounded-3xl p-4">
          <div className="flex items-start justify-center gap-5">
            <div className="flex flex-col items-center gap-1">
              <span data-pos="stock" className="block w-14">
                {/* The draw pool can run dry after many slap fouls (stock
                    empty, nothing reshufflable) — then only Kaboo remains. */}
                <PlayingCard
                  faceDown
                  backVariant="terracotta"
                  className={`w-full ${myDraw && !moving && stockDrawable ? 'ring-gold ring-2' : ''}`}
                  disabled={!myDraw || moving || !stockDrawable}
                  onTap={
                    myDraw && !moving && stockDrawable
                      ? () => void send({ type: 'draw', from: 'stock' })
                      : undefined
                  }
                  label={`stock, ${v.stockCount} cards, tap to draw`}
                />
              </span>
              <span className="text-parchment/70 text-[11px] font-medium">
                Stock · {v.stockCount}
              </span>
            </div>

            <div className="flex flex-col items-center gap-1">
              <span data-pos="discard" className="block w-14">
                {discardTop ? (
                  <CardById
                    id={discardTop}
                    className={`w-full ${myDraw && !moving ? 'ring-gold ring-2' : ''}`}
                    disabled={!myDraw || moving}
                    onTap={
                      myDraw && !moving
                        ? () => void send({ type: 'draw', from: 'discard' })
                        : undefined
                    }
                    label="discard pile, tap to take the top card"
                  />
                ) : (
                  <div className="border-parchment/30 aspect-[5/7] w-full rounded-lg border-2 border-dashed" />
                )}
              </span>
              <span className="text-parchment/70 text-[11px] font-medium">Discard</span>
            </div>

            {v.pendingDraw && (
              <div className="flex flex-col items-center gap-1">
                <span data-pos="pending" className="block w-14">
                  {v.pendingDraw.cardId ? (
                    <CardById id={v.pendingDraw.cardId} className="w-full" disabled />
                  ) : (
                    <PlayingCard faceDown backVariant="terracotta" className="w-full" disabled />
                  )}
                </span>
                <span className="text-gold text-[11px] font-semibold">
                  {v.pendingDraw.playerId === me.id
                    ? 'Your draw'
                    : `${nameOf(v.pendingDraw.playerId)}’s draw`}
                </span>
              </div>
            )}
          </div>

          <p className="text-parchment/60 mt-3 text-center text-xs font-medium">{statusText}</p>
          {actionLine && (
            <p className="text-parchment/40 mt-1 text-center text-[11px]">{actionLine}</p>
          )}
        </div>
      )}

      {/* ---- power hints ---- */}
      {drawnPower && (
        <CardPowerHint
          badge={decodeCard(v.pendingDraw!.cardId!).rank}
          title={POWER_TEXT[drawnPower].title}
          description={`Discard it to ${POWER_TEXT[drawnPower].effect} — discarding commits you to it. Swap it into your hand to keep it instead.`}
        />
      )}
      {v.phase === 'power' && power && (
        <CardPowerHint
          badge={
            v.lastAction?.type === 'discardDrawn' ? decodeCard(v.lastAction.cardId).rank : undefined
          }
          title={POWER_TEXT[power].title}
          description={
            myPower
              ? power === 'king' && kingLooked
                ? 'Tap one of your cards to swap it for the card you looked at — or keep as is.'
                : POWER_TEXT[power].instruction
              : `${nameOf(v.pendingPower!.playerId)} may ${POWER_TEXT[power].effect}.`
          }
          muted={!myPower}
        />
      )}

      {/* ---- round result ---- */}
      {v.roundEnd && (
        <div className="bg-surface-raised shadow-panel rounded-2xl p-4">
          <h3 className="font-display text-ink text-sm font-semibold">
            Kaboo! {v.roundEnd.callerId === me.id ? 'You' : nameOf(v.roundEnd.callerId)} called it
          </h3>
          <div className="mt-3 space-y-2">
            {sortedByRoundScore.map((p) => (
              <div key={p.playerId} className="flex items-center gap-2">
                <span className="text-ink w-16 shrink-0 truncate text-xs font-semibold">
                  {p.playerId === me.id ? 'You' : nameOf(p.playerId)}
                  {p.playerId === v.roundEnd!.roundWinnerId ? ' 🏆' : ''}
                </span>
                <div className="flex gap-1">
                  {(v.roundEnd!.revealedHands[p.playerId] ?? []).map((id, i) =>
                    id ? (
                      <CardById key={i} id={id} className="w-9" disabled />
                    ) : (
                      <span
                        key={i}
                        className="border-ink/12 aspect-[5/7] w-9 rounded-[9%] border-2 border-dashed"
                      />
                    ),
                  )}
                </div>
                <div className="flex-1" />
                <span className="text-ink text-sm font-semibold tabular-nums">
                  {v.roundEnd!.roundScores[p.playerId] ?? 0}
                </span>
                <span className="text-ink-faint text-[11px] tabular-nums">({p.totalScore})</span>
              </div>
            ))}
          </div>
          <p className="text-ink-muted mt-2 text-[11px]">
            Round points · (game total). First past {v.scoreLimit} ends the game — lowest total
            wins.
          </p>
          {!over && (
            <Button
              size="lg"
              className="mt-3 w-full"
              disabled={moving}
              onClick={() => void send({ type: 'nextRound' })}
            >
              Deal next round
            </Button>
          )}
        </div>
      )}

      <div className="flex-1" />

      {/* ---- my hand ---- */}
      {!roundOver && (
        <div className="flex flex-col gap-2 pb-1">
          <div className="flex items-center gap-2">
            <span className="text-ink-muted text-xs font-semibold tabular-nums">
              You · {meInfo?.totalScore ?? 0} pts
            </span>
            <div className="flex-1" />
            {canSlap &&
              !iNeedSetup &&
              (slapMode ? (
                <Button variant="ghost" size="md" onClick={exitSlap}>
                  Cancel slap
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="md"
                  disabled={moving}
                  onClick={() => {
                    slapPileRef.current = v.discard.length
                    setSlapMode(true)
                  }}
                >
                  Slap!
                </Button>
              ))}
            {!slapMode && iNeedSetup && (
              <Button size="md" disabled={picks.length !== 2 || moving} onClick={submitSetup}>
                Memorize
              </Button>
            )}
            {!slapMode && myDraw && (
              <Button
                variant="secondary"
                size="md"
                disabled={moving}
                onClick={() => setKabooOpen(true)}
              >
                Call Kaboo
              </Button>
            )}
            {!slapMode && myAction && (
              <Button
                variant="secondary"
                size="md"
                disabled={moving}
                onClick={() => void send({ type: 'discardDrawn' })}
              >
                Discard draw
              </Button>
            )}
            {!slapMode &&
              myPower &&
              (power === 'king' && kingLooked ? (
                <Button
                  variant="secondary"
                  size="md"
                  disabled={moving}
                  onClick={() => void send({ type: 'skipPower' })}
                >
                  Keep as is
                </Button>
              ) : !myPowerUsable ? (
                // The power lost its last legal target (slapped away).
                <Button
                  variant="secondary"
                  size="md"
                  disabled={moving}
                  onClick={() => void send({ type: 'skipPower' })}
                >
                  Continue
                </Button>
              ) : null)}
          </div>

          <div className="flex justify-center">
            {renderHand(me.id, mySlots, mySlots.length > 4 ? 'w-14' : 'w-18')}
          </div>
        </div>
      )}

      {/* ---- Kaboo confirmation ---- */}
      <Modal
        open={kabooOpen}
        title="Call Kaboo?"
        onClose={moving ? undefined : () => setKabooOpen(false)}
      >
        <p className="text-ink-muted text-sm">
          This ends the round for everyone, immediately — all hands are revealed and the lowest
          total takes it. No one else gets another turn.
        </p>
        <div className="mt-5 flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={() => setKabooOpen(false)}>
            Keep playing
          </Button>
          <Button
            className="flex-1"
            loading={moving}
            onClick={() =>
              void send({ type: 'kaboo' }).then((ok) => {
                if (ok) setKabooOpen(false)
              })
            }
          >
            Call Kaboo
          </Button>
        </div>
      </Modal>
    </div>
  )
}

/**
 * The pairs of positions a card visibly travels between for a given move.
 * Position keys are the same "<ownerId>:<slot>" strings the slots carry in
 * their data-pos attribute, plus "discard", "stock" and "pending". Measured
 * against the live DOM after the move applied — empty slots still render a
 * placeholder with the same data-pos, so an origin that just emptied is still
 * measurable.
 */
function flightPairs(a: CaboLastAction): Array<[string, string]> {
  const s = slotKey
  switch (a.type) {
    case 'swapDrawn':
      return [
        ['pending', s(a.actorId, a.slot)],
        [s(a.actorId, a.slot), 'discard'],
      ]
    case 'blindSwap':
      return [
        [s(a.a.ownerId, a.a.slot), s(a.b.ownerId, a.b.slot)],
        [s(a.b.ownerId, a.b.slot), s(a.a.ownerId, a.a.slot)],
      ]
    case 'kingSwap':
      return [
        [s(a.looked.ownerId, a.looked.slot), s(a.actorId, a.slot)],
        [s(a.actorId, a.slot), s(a.looked.ownerId, a.looked.slot)],
      ]
    case 'slapOwn':
      if (a.success) return [[s(a.actorId, a.slot), 'discard']]
      return a.penaltySlot != null ? [['stock', s(a.actorId, a.penaltySlot)]] : []
    case 'slapOpponent':
      if (a.success)
        return [
          [s(a.targetOwnerId, a.targetSlot), 'discard'],
          [s(a.actorId, a.giveSlot), s(a.targetOwnerId, a.targetSlot)],
        ]
      return a.penaltySlot != null ? [['stock', s(a.actorId, a.penaltySlot)]] : []
    default:
      return []
  }
}
