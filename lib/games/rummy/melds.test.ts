import { describe, expect, it } from 'vitest'
import { classifyMeld, findWinningArrangement, scoreHand, validateDeclaration } from './melds'

// wild rank '9' in most tests below — so every 9 acts as a joker.
const WILD = '9' as const

describe('pure sequences', () => {
  it('accepts consecutive same-suit runs', () => {
    expect(classifyMeld(['5S.0', '6S.0', '7S.0'], WILD)).toBe('pure-sequence')
    expect(classifyMeld(['7H.0', '5H.0', '6H.0'], WILD)).toBe('pure-sequence') // order-free
  })

  it('plays the ace low and high, but never around the corner', () => {
    expect(classifyMeld(['AS.0', '2S.0', '3S.0'], WILD)).toBe('pure-sequence')
    expect(classifyMeld(['QS.0', 'KS.0', 'AS.0'], WILD)).toBe('pure-sequence')
    expect(classifyMeld(['KS.0', 'AS.0', '2S.0'], WILD)).toBe('invalid')
  })

  it('a wild card used in its natural spot keeps the sequence pure', () => {
    expect(classifyMeld(['8H.0', '9H.0', '10H.0'], WILD)).toBe('pure-sequence')
  })

  it('rejects mixed suits, gaps, duplicates, and printed jokers', () => {
    expect(classifyMeld(['5S.0', '6H.0', '7S.0'], WILD)).not.toBe('pure-sequence')
    expect(classifyMeld(['5S.0', '7S.0', '8S.0'], WILD)).not.toBe('pure-sequence')
    expect(classifyMeld(['5S.0', '5S.1', '6S.0'], WILD)).not.toBe('pure-sequence')
    expect(classifyMeld(['5S.0', '6S.0', 'JOK.0'], WILD)).not.toBe('pure-sequence')
  })
})

describe('sequences with jokers', () => {
  it('fills a gap with a printed joker or a wild card', () => {
    expect(classifyMeld(['4H.0', '6H.0', 'JOK.0'], WILD)).toBe('sequence')
    expect(classifyMeld(['4H.0', '6H.0', '9S.0'], WILD)).toBe('sequence')
  })

  it('extends ends within rank bounds', () => {
    expect(classifyMeld(['QH.0', 'KH.0', 'JOK.0'], WILD)).toBe('sequence') // J or A
    expect(classifyMeld(['AH.0', '2H.0', 'JOK.0'], WILD)).toBe('sequence')
    // A-2 + two jokers can only go up (3-4 side or K side via ace-high? A2 low only)
    expect(classifyMeld(['AH.0', '2H.0', 'JOK.0', 'JOK.1'], WILD)).toBe('sequence')
  })

  it('rejects impossible windows and duplicate ranks', () => {
    expect(classifyMeld(['2H.0', '7H.0', 'JOK.0'], WILD)).toBe('invalid') // gap too wide
    expect(classifyMeld(['4H.0', '4H.1', 'JOK.0'], WILD)).not.toBe('sequence')
  })

  it('treats an all-joker group as a sequence', () => {
    expect(classifyMeld(['JOK.0', 'JOK.1', '9S.0'], WILD)).toBe('sequence')
  })
})

describe('sets', () => {
  it('accepts 3–4 of a rank in distinct suits, jokers substituting', () => {
    expect(classifyMeld(['7S.0', '7H.0', '7D.0'], WILD)).toBe('set')
    expect(classifyMeld(['7S.0', '7H.0', '7D.0', '7C.0'], WILD)).toBe('set')
    expect(classifyMeld(['7S.0', '7H.0', 'JOK.0'], WILD)).toBe('set')
  })

  it('rejects duplicate suits, wrong sizes, and mixed ranks', () => {
    expect(classifyMeld(['7S.0', '7S.1', '7H.0'], WILD)).toBe('invalid')
    expect(classifyMeld(['7S.0', '7H.0'], WILD)).toBe('invalid')
    expect(classifyMeld(['7S.0', '7H.0', '7D.0', '7C.0', 'JOK.0'], WILD)).toBe('invalid')
    expect(classifyMeld(['7S.0', '8H.0', '7D.0'], WILD)).toBe('invalid')
  })
})

describe('validateDeclaration', () => {
  const pure4 = ['AS.0', '2S.0', '3S.0', '4S.0']
  const seqJoker = ['5H.0', '6H.0', 'JOK.0']
  const setK = ['KS.0', 'KH.0', 'KD.0']
  const setQ = ['QS.0', 'QH.0', '9C.0'] // wild as joker

  it('accepts a hand with two sequences (one pure) and sets', () => {
    const check = validateDeclaration([pure4, seqJoker, setK, setQ], WILD)
    expect(check).toMatchObject({ ok: true })
  })

  it('requires a pure sequence', () => {
    const impure = ['AS.0', '2S.0', 'JOK.1', '4S.0']
    const check = validateDeclaration([impure, seqJoker, setK, setQ], WILD)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/pure sequence/)
  })

  it('requires a second sequence', () => {
    const check = validateDeclaration([pure4, ['5H.0', '5S.0', '5D.0'], setK, setQ], WILD)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/two sequences/)
  })

  it('requires exactly 13 distinct cards', () => {
    expect(validateDeclaration([pure4, seqJoker, setK], WILD).ok).toBe(false) // 10 cards
    expect(validateDeclaration([pure4, seqJoker, setK, ['QS.0', 'QS.0', '9C.0']], WILD).ok).toBe(
      false,
    )
  })

  it('rejects any invalid group', () => {
    const check = validateDeclaration([pure4, seqJoker, setK, ['QS.0', 'JH.0', '2D.0']], WILD)
    expect(check.ok).toBe(false)
    expect(check.reason).toMatch(/Group 4/)
  })
})

describe('scoreHand (losing hands)', () => {
  it('scores a fully melded hand as 0', () => {
    const hand = [
      'AS.0',
      '2S.0',
      '3S.0',
      '4S.0',
      '5H.0',
      '6H.0',
      'JOK.0',
      'KS.0',
      'KH.0',
      'KD.0',
      'QS.0',
      'QH.0',
      '9C.0',
    ]
    expect(scoreHand(hand, WILD)).toBe(0)
  })

  it('counts only deadwood when the hand qualifies', () => {
    const hand = [
      '4C.0',
      '5C.0',
      '6C.0', // pure
      '10D.0',
      'JD.0',
      'QD.0', // second sequence
      'KH.1',
      '2H.0',
      '5S.0',
      '7S.0',
      'AC.1',
      '3D.0',
      '8C.0', // deadwood, nothing meldable
    ]
    // 10 + 2 + 5 + 7 + 10 + 3 + 8 = 45
    expect(scoreHand(hand, WILD)).toBe(45)
  })

  it('finds better arrangements than the obvious one (uses a wild to bridge)', () => {
    const hand = [
      '4C.0',
      '5C.0',
      '6C.0', // pure
      '10D.0',
      'JD.0',
      'QD.0', // second sequence
      '5S.0',
      '7S.0',
      '9S.0', // wild 9 bridges 5S-[6S]-7S -> third sequence
      'KH.1',
      '2H.0',
      'AC.1',
      '3D.0', // true deadwood: 10 + 2 + 10 + 3
    ]
    expect(scoreHand(hand, WILD)).toBe(25)
  })

  it('counts the full hand without a pure sequence, capped at 80', () => {
    // Sets galore, but ranks spaced so no suit can form a run: without two
    // sequences (one pure) the whole hand counts.
    const hand = [
      'AS.0',
      'AH.0',
      'AD.0',
      'JS.0',
      'JH.0',
      'JD.0',
      '8S.0',
      '8H.0',
      '8D.0',
      '5S.0',
      '5H.0',
      '5D.0',
      '5C.0',
    ]
    expect(scoreHand(hand, WILD)).toBe(80) // 104 capped
  })

  it('never counts jokers as deadwood', () => {
    const hand = ['JOK.0', 'JOK.1', '9S.0', '2H.0'] // no qualifying melds -> full count
    expect(scoreHand(hand, WILD)).toBe(2)
  })
})

describe('findWinningArrangement (auto-declare)', () => {
  it('finds a valid arrangement for a winning 13 and it passes validation', () => {
    const winning = [
      'AS.0',
      '2S.0',
      '3S.0',
      '4S.0',
      '5H.0',
      '6H.0',
      'JOK.0',
      'KS.0',
      'KH.0',
      'KD.0',
      'QS.0',
      'QH.0',
      '9C.0',
    ]
    // Shuffle the input order — arrangement must not depend on it.
    const shuffled = [...winning].reverse()
    const melds = findWinningArrangement(shuffled, WILD)
    expect(melds).not.toBeNull()
    expect(validateDeclaration(melds!, WILD).ok).toBe(true)
    expect(melds!.flat().sort()).toEqual([...winning].sort())
  })

  it('solves hands that need a wild used as a bridge', () => {
    const winning = [
      '4C.0',
      '5C.0',
      '6C.0',
      '10D.0',
      'JD.0',
      'QD.0',
      '5S.0',
      '7S.0',
      '9S.0', // wild bridges 5S-[6S]-7S
      '8H.0',
      '8D.0',
      '8C.0',
      '8S.0',
    ]
    const melds = findWinningArrangement(winning, WILD)
    expect(melds).not.toBeNull()
    expect(validateDeclaration(melds!, WILD).ok).toBe(true)
  })

  it('returns null when the sequence requirements cannot be met', () => {
    // Fully meldable into sets — but no second sequence is possible.
    const setsOnly = [
      'AS.0',
      'AH.0',
      'AD.0',
      'JS.0',
      'JH.0',
      'JD.0',
      '8S.0',
      '8H.0',
      '8D.0',
      '5S.0',
      '5H.0',
      '5D.0',
      '5C.0',
    ]
    expect(findWinningArrangement(setsOnly, WILD)).toBeNull()
  })

  it('returns null for near-misses and wrong sizes', () => {
    const oneShort = [
      'AS.0',
      '2S.0',
      '3S.0',
      '4S.0',
      '5H.0',
      '6H.0',
      'JOK.0',
      'KS.0',
      'KH.0',
      'KD.0',
      'QS.0',
      'QH.0',
      '2D.0', // 2D breaks the last set
    ]
    expect(findWinningArrangement(oneShort, WILD)).toBeNull()
    expect(findWinningArrangement(oneShort.slice(0, 12), WILD)).toBeNull()
  })
})
