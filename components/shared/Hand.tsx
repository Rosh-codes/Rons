'use client'

import type { ReactNode } from 'react'
import { useTap } from './useTap'

/**
 * Fanned, overlapping, horizontally scrollable hand with mobile hit-testing
 * done deliberately:
 *
 *  - Tap-to-select (never drag): Hand owns the tap wrappers; tapping a card
 *    lifts it, tapping again deselects. Playing it is the *parent's* job
 *    (tap a target zone), matching the select-then-play interaction model.
 *  - Each wrapper gets an explicit ascending z-index, so the exposed strip
 *    of a covered card is tappable and the fully-visible card wins any
 *    contested hit — including while a neighbor is lifted (lift keeps its
 *    original z-index on purpose).
 *  - The exposed strip is never narrower than 44px (the negative-margin
 *    overlap is capped against a 44px floor), and the whole strip is the
 *    hit target, not just the artwork.
 *  - Overflow scrolls horizontally (`touch-action: pan-x`); useTap's move
 *    threshold means a scroll gesture over a card never selects it.
 */

export interface HandProps<T> {
  items: readonly T[]
  getKey: (item: T) => string
  renderItem: (item: T, opts: { selected: boolean }) => ReactNode
  /** Multi-select: tapped keys toggle in and out (single-select = pass 0–1). */
  selectedKeys: readonly string[]
  onToggleKey: (key: string) => void
  /** Disable selection (e.g. not your turn / move in flight). */
  disabled?: boolean
  /** CSS width of one card, e.g. 'clamp(64px, 22vw, 96px)'. */
  cardWidth?: string
  className?: string
}

function HandSlot({
  index,
  selected,
  disabled,
  onTap,
  cardWidth,
  isFirst,
  children,
}: {
  index: number
  selected: boolean
  disabled: boolean
  onTap: () => void
  cardWidth: string
  isFirst: boolean
  children: ReactNode
}) {
  const tap = useTap(onTap, disabled)
  return (
    <div
      role="option"
      aria-selected={selected}
      {...tap}
      className="touch-card relative shrink-0 transition-transform duration-150 ease-out"
      style={{
        width: cardWidth,
        zIndex: index + 1,
        // Overlap, but never expose a strip narrower than 44px.
        marginLeft: isFirst ? undefined : `calc(-1 * max(0px, ${cardWidth} - 44px))`,
        transform: selected ? 'translateY(-12px)' : undefined,
        touchAction: 'pan-x',
      }}
    >
      {children}
    </div>
  )
}

export function Hand<T>({
  items,
  getKey,
  renderItem,
  selectedKeys,
  onToggleKey,
  disabled = false,
  cardWidth = 'clamp(64px, 22vw, 96px)',
  className = '',
}: HandProps<T>) {
  return (
    <div
      role="listbox"
      aria-label="your hand"
      aria-multiselectable="true"
      className={`flex overflow-x-auto overflow-y-visible px-4 pt-4 pb-1 ${className}`}
      style={{ touchAction: 'pan-x' }}
    >
      {items.map((item, index) => {
        const key = getKey(item)
        const selected = selectedKeys.includes(key)
        return (
          <HandSlot
            key={key}
            index={index}
            selected={selected}
            disabled={disabled}
            cardWidth={cardWidth}
            isFirst={index === 0}
            onTap={() => onToggleKey(key)}
          >
            {renderItem(item, { selected })}
          </HandSlot>
        )
      })}
    </div>
  )
}
