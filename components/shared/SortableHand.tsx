'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  horizontalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useTap } from './useTap'

/**
 * UNO-style hand: ONE fanned row, every card always on screen (the overlap
 * tightens as the hand grows — no horizontal scrolling), drag anywhere to
 * reorder (dnd-kit, transform-based and smooth), tap to select/deselect.
 *
 * Hit-testing stays deliberate: each card owns a non-overlapping "slice"
 * of the row as its hit target, ascending z-index keeps the exposed strip
 * of every card tappable, and drags only start after 8px of movement so a
 * tap never turns into an accidental reorder (and vice versa).
 */

export interface SortableHandProps {
  /** Ordered card keys — the parent owns the order. */
  cards: readonly string[]
  renderCard: (
    key: string,
    opts: { selected: boolean; dragging: boolean; width: number },
  ) => ReactNode
  onReorder: (next: string[]) => void
  selectedKey: string | null
  onTapCard: (key: string) => void
  /** Disables tap-selection only; reordering stays available while waiting. */
  selectDisabled?: boolean
  /**
   * Fling gesture: dragging a card well above the hand (instead of along
   * it) "throws" it to the table — e.g. discarding in a card game. Only
   * fires when provided; reorders need horizontal motion anyway.
   */
  onThrow?: (key: string) => void
  className?: string
}

/** Upward drag distance (px) that turns a reorder into a throw. */
const THROW_THRESHOLD_PX = 72

const LIFT_HEADROOM = 18
const CARD_RATIO = 7 / 5

function SortableCard({
  id,
  index,
  sliceWidth,
  cardWidth,
  selected,
  selectDisabled,
  onTapCard,
  children,
}: {
  id: string
  index: number
  sliceWidth: number
  cardWidth: number
  selected: boolean
  selectDisabled: boolean
  onTapCard: (key: string) => void
  children: ReactNode
}) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id,
  })
  const tap = useTap(() => onTapCard(id), selectDisabled)

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      onPointerDown={(e) => {
        listeners?.onPointerDown?.(e)
        tap.onPointerDown(e)
      }}
      onPointerUp={tap.onPointerUp}
      onPointerCancel={tap.onPointerCancel}
      onClick={tap.onClick}
      role="option"
      aria-selected={selected}
      className="touch-card relative shrink-0 focus-visible:outline-none"
      style={{
        width: sliceWidth,
        height: cardWidth * CARD_RATIO + LIFT_HEADROOM,
        zIndex: isDragging ? 60 : index + 1,
        transform: CSS.Translate.toString(transform),
        // Animate slice-width changes too: when a draw grows the hand from
        // 13 to 14, every card re-fans smoothly instead of snapping.
        transition: [transition, 'width 200ms ease'].filter(Boolean).join(', '),
        touchAction: 'none', // the hand never scrolls; drags own the gesture
      }}
    >
      <div
        className="absolute bottom-0 left-0 transition-transform duration-150 ease-out"
        style={{
          width: cardWidth,
          transform: selected ? 'translateY(-14px)' : undefined,
          opacity: isDragging ? 0.35 : 1,
        }}
      >
        {children}
      </div>
    </div>
  )
}

export function SortableHand({
  cards,
  renderCard,
  onReorder,
  selectedKey,
  onTapCard,
  selectDisabled = false,
  onThrow,
  className = '',
}: SortableHandProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(343)
  const [activeId, setActiveId] = useState<string | null>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const observer = new ResizeObserver((entries) => {
      const w = Math.round(entries[0]?.contentRect.width ?? 0)
      // Quantize and ignore sub-pixel noise so layout math can't oscillate.
      if (w > 0) setWidth((prev) => (Math.abs(prev - w) < 1 ? prev : w))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const n = cards.length
  const { cardWidth, sliceWidth } = useMemo(() => {
    const cardWidth = Math.round(Math.min(84, Math.max(56, width * 0.22)))
    const sliceWidth = n > 1 ? Math.min(cardWidth * 0.7, (width - cardWidth) / (n - 1)) : cardWidth
    return { cardWidth, sliceWidth }
  }, [width, n])

  // 8px activation: below it a press is a tap (select), above it a drag.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  const handleDragStart = (event: DragStartEvent) => setActiveId(String(event.active.id))
  const handleDragEnd = (event: DragEndEvent) => {
    setActiveId(null)
    const { active, over, delta } = event
    if (onThrow && delta.y < -THROW_THRESHOLD_PX) {
      onThrow(String(active.id))
      return
    }
    if (!over || active.id === over.id) return
    const from = cards.indexOf(String(active.id))
    const to = cards.indexOf(String(over.id))
    if (from !== -1 && to !== -1) onReorder(arrayMove([...cards], from, to))
  }

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDragCancel={() => setActiveId(null)}
    >
      <div
        ref={containerRef}
        role="listbox"
        aria-label="your hand"
        className={`flex w-full items-end ${className}`}
      >
        <SortableContext items={[...cards]} strategy={horizontalListSortingStrategy}>
          {cards.map((id, index) => (
            <SortableCard
              key={id}
              id={id}
              index={index}
              sliceWidth={sliceWidth}
              cardWidth={cardWidth}
              selected={id === selectedKey}
              selectDisabled={selectDisabled}
              onTapCard={onTapCard}
            >
              {renderCard(id, { selected: id === selectedKey, dragging: false, width: cardWidth })}
            </SortableCard>
          ))}
        </SortableContext>
        {/* Reserves room for the last card's art overhang. Must be CONTENT,
            not container padding: with border-box sizing, padding shrinks
            the content box that the ResizeObserver measures, creating a
            measure -> pad -> re-measure feedback loop (visible as the hand
            shaking, worst at 14 cards where the math alternated between
            two fixed points). */}
        <div
          aria-hidden
          className="shrink-0"
          style={{ width: Math.max(0, cardWidth - sliceWidth) }}
        />
      </div>
      {/* No drop animation: after a throw, flying the ghost back into the
          hand right before the server removes the card reads as a glitch. */}
      <DragOverlay dropAnimation={null}>
        {activeId ? (
          <div style={{ width: cardWidth }} className="rotate-3">
            {renderCard(activeId, { selected: false, dragging: true, width: cardWidth })}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  )
}
