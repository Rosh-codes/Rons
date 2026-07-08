---
name: verify
description: Drive a two-player game end-to-end against the dev server with Playwright to verify game/board changes at the real surface.
---

# Verifying game changes end-to-end

The surface is a multiplayer web flow: two anonymous players in one room,
moves round-tripping through the Next.js API and Supabase (live project —
`.env.local` must exist; realtime + anonymous auth must be enabled there).

## Handle

```bash
npm run dev          # ready in ~2s on :3000, uses .env.local
```

GOTCHA (bites for real): running `npm run build` corrupts `.next` for a
subsequent `next dev` — pages 404, API routes 500, and gameplay looks like
"taps do nothing / crashed". If a build ran since the last dev session:
`rm -rf .next` before `npm run dev`.

Browser automation: the repo has no Playwright dep. Install it in a scratch
dir (NOT the repo) and launch the system Chrome — the cached playwright
chromium build usually mismatches:

```js
// npm i playwright  (scratch dir), then:
const browser = await chromium.launch({ channel: 'chrome', headless: true })
```

Two players = two `browser.newContext()`s (isolated storage ⇒ separate
anonymous Supabase sessions). Use a 390×844 viewport — the UI is designed
mobile-first.

## Driving the shell (any game)

- Home: `getByPlaceholder('e.g. Roshan')` for the name,
  `getByRole('radio', { name: /GameName/ })`, then `Create room`.
  Read the join code from `span.font-mono` on the lobby page; second
  context fills `getByPlaceholder('ABC123')` and `Join room`.
- Host clicks `Start game`.
- Deal animation: `getByRole('status', { name: 'dealing cards' })` —
  click it to skip, wait hidden.
- All play-surface cards are buttons with aria-labels; drive by role+name.
- Game over: shared `role=dialog` with an `h2` of "You won!"/"X wins";
  rematch via its `Play again` button (both players must vote).

## Gotchas

- Near-simultaneous moves from two contexts can lose the version CAS and
  409 ("Another move was applied first") — the app expects a human retry.
  Scripts must wait for each move's UI effect before the other player acts,
  or retry.
- Sounds (howler) are harmless headless; no audio device needed.
- Rooms accumulate in the live Supabase project; that's fine for testing.

## Cabo specifics

Slot buttons: `your card N, …` / `<Name>’s card N, …` (curly apostrophe —
match with regex `.s card N`). There are NO persistent memory indicators
(that's the game); a successful peek relabels the slot `…showing <card>`
for exactly 5s, then it reverts to `…face down`. Empty slots render a
dashed placeholder (no button) but keep their `data-pos="<ownerId>:<slot>"`.
Table positions carry `data-pos` (`stock`, `discard`, `pending`); card
values are readable from the face-up SVG via `[data-pos="…"] svg text`.
Swap/slap movement renders `[data-flight]` overlay cards (~420ms) — start
`waitForSelector` BEFORE triggering the move. Slaps: `Slap!` button arms
tap-a-card mode (own card = self-slap; opponent card then own card =
targeted slap + compensation); toasts: `Match! One card gone.` /
`Missed — you draw a penalty card.` / `Too late — the discard pile
changed`. Setup = tap 2 own cards + `Memorize`. POWERS ARE MANDATORY:
after a power card is discarded there is NO "Skip power" button — scripts
must use the power (detect via instruction text `Tap … to peek/look/two
cards`); the only decline buttons are `Keep as is` (King, post-look) and
`Continue` (power fizzled, no legal target). Fast-forward a game: call
Kaboo every round via the `Call Kaboo` button + its confirm dialog
(~4 rounds to cross 100 pts). Multi-context runs: a headless page never
fires the app's refetch triggers (tab focus/online), so if realtime goes
quiet on one context, `page.reload()` to force a resync.
