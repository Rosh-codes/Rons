'use client'

import { useRef } from 'react'
import type { PointerEvent, MouseEvent } from 'react'

const MOVE_TOLERANCE_PX = 12
const MAX_TAP_MS = 600

/**
 * Tap detection via pointerdown/pointerup instead of click — the click
 * event on mobile is where ghost taps and scroll-then-fire misclicks come
 * from. A tap only counts if the pointer barely moved and released quickly,
 * so dragging a scrollable hand never plays a card. onClick is kept solely
 * for keyboard activation (detail === 0).
 */
export function useTap(onTap: (() => void) | undefined, disabled = false) {
  const start = useRef<{ x: number; y: number; t: number; id: number } | null>(null)

  return {
    onPointerDown: (e: PointerEvent) => {
      start.current = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId }
    },
    onPointerUp: (e: PointerEvent) => {
      const s = start.current
      start.current = null
      if (!s || s.id !== e.pointerId || disabled || !onTap) return
      const moved = Math.hypot(e.clientX - s.x, e.clientY - s.y)
      if (moved <= MOVE_TOLERANCE_PX && performance.now() - s.t <= MAX_TAP_MS) onTap()
    },
    onPointerCancel: () => {
      start.current = null
    },
    onClick: (e: MouseEvent) => {
      if (e.detail === 0 && !disabled && onTap) onTap() // keyboard only
    },
  }
}
