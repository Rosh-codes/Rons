import { decodeCard, cardPoints, isJokerish, rankValue, type RummyRank } from './cards'

/**
 * Meld rules — pure logic, shared by the server (authoritative validation)
 * and the board (instant client-side feedback). No I/O, no React.
 */

export type MeldKind = 'pure-sequence' | 'sequence' | 'set' | 'invalid'

const FULL_HAND_CAP = 80

/**
 * Pure sequence: 3+ cards, all natural (no printed jokers), one suit,
 * strictly consecutive ranks. A wild-rank card used in its NATURAL position
 * still counts as pure (standard rule). Ace plays low (A-2-3) or high
 * (Q-K-A), never around the corner (K-A-2).
 */
function isPureSequence(ids: string[]): boolean {
  if (ids.length < 3) return false
  const cards = ids.map(decodeCard)
  if (cards.some((c) => c.printed)) return false
  const suit = cards[0]!.suit
  if (cards.some((c) => c.suit !== suit)) return false
  for (const aceValue of [1, 14]) {
    const values = cards
      .map((c) => (c.rank === 'A' ? aceValue : rankValue(c.rank!)))
      .sort((a, b) => a - b)
    const consecutive = values.every((v, i) => i === 0 || v === values[i - 1]! + 1)
    if (consecutive) return true
  }
  return false
}

/**
 * Sequence (jokers allowed): the non-joker cards share a suit and fit in a
 * consecutive window of `ids.length` ranks within bounds, jokers filling
 * the gaps/ends. Treating wild cards as jokers is always safe — a joker can
 * stand for anything, including itself.
 */
function isSequence(ids: string[], wildRank: RummyRank | null): boolean {
  if (ids.length < 3) return false
  const naturals = ids.filter((id) => !isJokerish(id, wildRank)).map(decodeCard)
  if (naturals.length === 0) return true // an all-joker run is a valid sequence
  const suit = naturals[0]!.suit
  if (naturals.some((c) => c.suit !== suit)) return false

  for (const aceValue of [1, 14]) {
    const values = naturals.map((c) => (c.rank === 'A' ? aceValue : rankValue(c.rank!)))
    if (new Set(values).size !== values.length) continue // duplicate rank can't fit one run
    const lo = aceValue === 14 ? 2 : 1
    const hi = aceValue === 14 ? 14 : 13
    const min = Math.min(...values)
    const max = Math.max(...values)
    const n = ids.length
    if (max - min + 1 > n) continue // window too small even with jokers
    // A window of n consecutive ranks containing [min, max] within [lo, hi]:
    const earliest = Math.max(lo, max - n + 1)
    const latest = Math.min(min, hi - n + 1)
    if (earliest <= latest) return true
  }
  return false
}

/**
 * Set: 3–4 cards of one rank in distinct suits; jokers substitute for
 * missing suits. Two copies of the same suit (possible with two decks) are
 * not a valid set.
 */
function isSet(ids: string[], wildRank: RummyRank | null): boolean {
  if (ids.length < 3 || ids.length > 4) return false
  const naturals = ids.filter((id) => !isJokerish(id, wildRank)).map(decodeCard)
  if (naturals.length === 0) return false // all-joker groups are handled as sequences
  const rank = naturals[0]!.rank
  if (naturals.some((c) => c.rank !== rank)) return false
  const suits = new Set(naturals.map((c) => c.suit))
  return suits.size === naturals.length
}

export function classifyMeld(ids: string[], wildRank: RummyRank | null): MeldKind {
  if (isPureSequence(ids)) return 'pure-sequence'
  if (isSequence(ids, wildRank)) return 'sequence'
  if (isSet(ids, wildRank)) return 'set'
  return 'invalid'
}

export interface DeclarationCheck {
  ok: boolean
  reason?: string
  kinds: MeldKind[]
}

/**
 * A winning declaration: the melds partition all 13 cards, every meld is
 * valid, there are at least two sequences and at least one of them is pure.
 */
export function validateDeclaration(
  melds: string[][],
  wildRank: RummyRank | null,
): DeclarationCheck {
  const kinds = melds.map((m) => classifyMeld(m, wildRank))
  const all = melds.flat()
  if (all.length !== 13 || new Set(all).size !== 13) {
    return { ok: false, reason: 'Declaration must use each of your 13 cards exactly once', kinds }
  }
  const bad = kinds.findIndex((k) => k === 'invalid')
  if (bad !== -1) return { ok: false, reason: `Group ${bad + 1} is not a valid run or set`, kinds }
  const sequences = kinds.filter((k) => k === 'sequence' || k === 'pure-sequence').length
  const pure = kinds.filter((k) => k === 'pure-sequence').length
  if (pure < 1) return { ok: false, reason: 'You need at least one pure sequence', kinds }
  if (sequences < 2) return { ok: false, reason: 'You need at least two sequences', kinds }
  return { ok: true, kinds }
}

/**
 * A losing hand's points: the minimum deadwood over every possible
 * arrangement, honoring the sequence requirements — without a pure sequence
 * plus a second sequence, ALL cards count. Capped at 80.
 *
 * Search: candidate melds are subsets of size 3–5 (longer runs decompose
 * into 3–5 runs without changing validity or score). Exact search over the
 * hand bitmask, processing cards lowest-index-first: each card is either
 * left as deadwood or melded with a candidate containing it. 13 cards ->
 * 8k masks; memoized, fast.
 */
interface MeldCandidate {
  mask: number
  seq: boolean
  pure: boolean
}

/**
 * Every valid meld among `ids` as a bitmask, sizes 3–5. Longer runs (6+)
 * always decompose into 3–5 runs without changing validity or score, so
 * this set is complete for both scoring and exact-cover searches.
 */
function enumerateMelds(ids: string[], wildRank: RummyRank | null): MeldCandidate[] {
  const n = ids.length
  const candidates: MeldCandidate[] = []
  const pick = (start: number, chosen: number[]): void => {
    if (chosen.length >= 3) {
      const meld = chosen.map((i) => ids[i]!)
      const kind = classifyMeld(meld, wildRank)
      if (kind !== 'invalid') {
        const mask = chosen.reduce((m, i) => m | (1 << i), 0)
        candidates.push({
          mask,
          seq: kind === 'sequence' || kind === 'pure-sequence',
          pure: kind === 'pure-sequence',
        })
      }
    }
    if (chosen.length === 5) return
    for (let i = start; i < n; i++) {
      chosen.push(i)
      pick(i + 1, chosen)
      chosen.pop()
    }
  }
  pick(0, [])
  return candidates
}

export function scoreHand(ids: string[], wildRank: RummyRank | null): number {
  const n = ids.length
  const points = ids.map((id) => cardPoints(id, wildRank))
  const fullPoints = Math.min(
    points.reduce((a, b) => a + b, 0),
    FULL_HAND_CAP,
  )
  if (n === 0) return 0

  const candidates = enumerateMelds(ids, wildRank)

  // memo key: mask * 6 + pure(0/1)*3 + min(seqCount,2)
  const memo = new Map<number, number>()
  const solve = (mask: number, pure: number, seq: number): number => {
    if (mask === 0) return pure > 0 && seq >= 2 ? 0 : fullPoints
    const key = mask * 6 + pure * 3 + seq
    const hit = memo.get(key)
    if (hit !== undefined) return hit

    const low = mask & -mask
    const lowIdx = 31 - Math.clz32(low)
    // Option 1: leave the lowest remaining card as deadwood.
    let best = addCapped(points[lowIdx]!, solve(mask ^ low, pure, seq))
    // Option 2: meld it.
    for (const c of candidates) {
      if ((c.mask & low) === 0 || (c.mask & mask) !== c.mask) continue
      const v = solve(mask ^ c.mask, pure || c.pure ? 1 : 0, Math.min(2, seq + (c.seq ? 1 : 0)))
      if (v < best) best = v
    }
    memo.set(key, best)
    return best
  }
  // Deadwood accumulates only when the final arrangement qualifies; when it
  // doesn't, solve() bottoms out at fullPoints — adding deadwood on top of
  // that would double-count, so cap every partial sum at fullPoints.
  const addCapped = (a: number, b: number): number => Math.min(a + b, fullPoints)

  return Math.min(solve((1 << n) - 1, 0, 0), fullPoints)
}

/**
 * Finds a winning arrangement of exactly 13 cards — every card in a valid
 * meld, at least two sequences, at least one pure — or null if none exists.
 * This is what lets the UI validate a declaration automatically instead of
 * making the player build groups by hand; the returned melds are submitted
 * as the declaration and re-checked by the server.
 */
export function findWinningArrangement(
  ids: string[],
  wildRank: RummyRank | null,
): string[][] | null {
  const n = ids.length
  if (n !== 13) return null
  const candidates = enumerateMelds(ids, wildRank)

  const failed = new Set<number>() // (mask, pure, seqCapped) states with no cover
  const chosen: MeldCandidate[] = []

  const cover = (mask: number, pure: number, seq: number): boolean => {
    if (mask === 0) return pure > 0 && seq >= 2
    const key = mask * 6 + pure * 3 + seq
    if (failed.has(key)) return false

    const low = mask & -mask
    for (const c of candidates) {
      if ((c.mask & low) === 0 || (c.mask & mask) !== c.mask) continue
      chosen.push(c)
      if (cover(mask ^ c.mask, pure || c.pure ? 1 : 0, Math.min(2, seq + (c.seq ? 1 : 0)))) {
        return true
      }
      chosen.pop()
    }
    failed.add(key)
    return false
  }

  if (!cover((1 << n) - 1, 0, 0)) return null
  return chosen.map((c) => {
    const meld: string[] = []
    for (let i = 0; i < n; i++) if (c.mask & (1 << i)) meld.push(ids[i]!)
    return meld
  })
}
