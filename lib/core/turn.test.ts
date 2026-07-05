import { describe, expect, it } from 'vitest'
import { bySeat, nextPlayerAfter, nextSeat } from './turn'

describe('nextSeat', () => {
  it('rotates through N players and wraps', () => {
    expect(nextSeat(0, 4)).toBe(1)
    expect(nextSeat(3, 4)).toBe(0)
    expect(nextSeat(1, 2)).toBe(0)
  })

  it('supports multi-step and negative steps', () => {
    expect(nextSeat(0, 4, 2)).toBe(2)
    expect(nextSeat(0, 4, -1)).toBe(3)
  })

  it('rejects empty tables', () => {
    expect(() => nextSeat(0, 0)).toThrow()
  })
})

describe('nextPlayerAfter', () => {
  const players = [
    { id: 'c', seat: 2 },
    { id: 'a', seat: 0 },
    { id: 'b', seat: 1 },
  ]

  it('orders by seat regardless of array order', () => {
    expect(bySeat(players).map((p) => p.id)).toEqual(['a', 'b', 'c'])
  })

  it('rotates a -> b -> c -> a', () => {
    expect(nextPlayerAfter(players, 'a').id).toBe('b')
    expect(nextPlayerAfter(players, 'b').id).toBe('c')
    expect(nextPlayerAfter(players, 'c').id).toBe('a')
  })

  it('throws for unknown players', () => {
    expect(() => nextPlayerAfter(players, 'zz')).toThrow()
  })
})
