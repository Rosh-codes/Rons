'use client'

import { useTap } from './useTap'

/**
 * Generic SVG domino tile (double-six pip layouts drawn here, public
 * domain). Width/height come from the parent via className; the aspect
 * ratio follows the orientation.
 */

export interface DominoTileProps {
  /** 0–6 */
  top: number
  /** 0–6 */
  bottom: number
  orientation?: 'vertical' | 'horizontal'
  faceDown?: boolean
  selected?: boolean
  disabled?: boolean
  onTap?: () => void
  className?: string
  label?: string
}

// Dot positions per value on a 120x120 half, dice-style.
const DOT: Record<number, ReadonlyArray<readonly [number, number]>> = {
  0: [],
  1: [[60, 60]],
  2: [
    [36, 36],
    [84, 84],
  ],
  3: [
    [36, 36],
    [60, 60],
    [84, 84],
  ],
  4: [
    [36, 36],
    [84, 36],
    [36, 84],
    [84, 84],
  ],
  5: [
    [36, 36],
    [84, 36],
    [60, 60],
    [36, 84],
    [84, 84],
  ],
  6: [
    [36, 36],
    [84, 36],
    [36, 60],
    [84, 60],
    [36, 84],
    [84, 84],
  ],
}

function Half({ value, dx, dy }: { value: number; dx: number; dy: number }) {
  const dots = DOT[value] ?? []
  return (
    <g transform={`translate(${dx} ${dy})`}>
      {dots.map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={10} fill="#2a241c" />
      ))}
    </g>
  )
}

export function DominoTile({
  top,
  bottom,
  orientation = 'vertical',
  faceDown = false,
  selected = false,
  disabled = false,
  onTap,
  className = '',
  label,
}: DominoTileProps) {
  const tap = useTap(onTap, disabled)
  const vertical = orientation === 'vertical'
  const w = vertical ? 120 : 240
  const h = vertical ? 240 : 120

  const ariaLabel = label ?? (faceDown ? 'face-down domino' : `domino ${top}-${bottom}`)

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={selected}
      disabled={disabled && !selected}
      {...tap}
      className={`touch-card focus-visible:ring-accent relative block rounded-[10px] transition-transform duration-150 ease-out focus-visible:ring-2 focus-visible:outline-none ${
        vertical ? 'aspect-[1/2]' : 'aspect-[2/1]'
      } ${selected ? 'shadow-lift -translate-y-2' : 'shadow-card'} ${
        onTap && !disabled ? 'cursor-pointer' : ''
      } ${className}`}
    >
      <svg viewBox={`0 0 ${w} ${h}`} className="block h-full w-full" aria-hidden="true">
        <rect
          x={2}
          y={2}
          width={w - 4}
          height={h - 4}
          rx={12}
          fill={faceDown ? '#33604f' : '#fbf7ec'}
          stroke={faceDown ? '#264c3d' : 'rgba(42,36,28,0.2)'}
          strokeWidth={2}
        />
        {faceDown ? (
          <circle cx={w / 2} cy={h / 2} r={8} fill="#c9a24b" opacity={0.9} />
        ) : (
          <>
            {vertical ? (
              <line
                x1={16}
                y1={120}
                x2={104}
                y2={120}
                stroke="rgba(42,36,28,0.25)"
                strokeWidth={3}
              />
            ) : (
              <line
                x1={120}
                y1={16}
                x2={120}
                y2={104}
                stroke="rgba(42,36,28,0.25)"
                strokeWidth={3}
              />
            )}
            <circle cx={w / 2} cy={h / 2} r={5} fill="#c9a24b" />
            <Half value={top} dx={0} dy={0} />
            <Half value={bottom} dx={vertical ? 0 : 120} dy={vertical ? 120 : 0} />
          </>
        )}
      </svg>
    </button>
  )
}
