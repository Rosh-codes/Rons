# Rons

A calm, mobile-first digital tabletop for multiplayer turn-based games. Games are **plugins**: the rooms/turns/sync/UI shell is entirely game-blind, and each game plugs in through one pure-function engine interface plus one Board component.

**Status: Phase 2+** — core plumbing proven with _Tap Race_, **Indian Rummy** live as the first real plugin (UNO-style sortable hand, solver-assisted declare, consent-based rematch), and **Cabo** as the second (memory game — players don't even see their own hand; engine-tracked per-player knowledge). Dominoes (Phase 3) comes next, without touching the core.

First-time setup: see **[SETUP.md](SETUP.md)**.

## Stack

Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind CSS 4 · Supabase (Postgres + Realtime + anonymous Auth + RLS) · Zustand · Zod · Vitest. Deploys to Vercel; no custom WebSocket server.

## Architecture

### The seam: `GameEngine`

Every game implements one interface ([lib/core/types.ts](lib/core/types.ts)) of **pure functions** — no React, no Supabase, no I/O, no ambient randomness:

```
createInitialState(players, seed)  deterministic deal (seeded PRNG, server-reproducible)
getValidMoves(state, playerId)
applyMove(state, move)             throws IllegalMoveError on anything invalid
checkGameOver(state)               { winnerId } | { draw } | null
redactStateFor(state, playerId)    strips everything this player may not know
serializeState / deserializeState  JSONB-safe, Zod-validated at the boundary
```

[lib/core/game-registry.ts](lib/core/game-registry.ts) is **the only file** that maps a `gameType` string to an implementation. Nothing else — not the room service, not the shell, not the API routes — ever branches on a game type.

### Server-authoritative moves

Clients send _moves_, never states. `POST /api/rooms/[id]/move` verifies the caller's anonymous JWT, stamps their `playerId` into the move (spoof-proof), runs the engine, then commits atomically via one Postgres function (`commit_move`): a version CAS on the authoritative state (concurrent moves → 409), fresh redacted views for every player, and the room's turn/status — all in one transaction.

### Hidden information, enforced twice

1. **Engine layer** — `redactStateFor` produces a per-player view; the server materializes one row per player in `player_states`.
2. **Database layer** — RLS: `player_states` readable only where `user_id = auth.uid()`; the authoritative `game_states` table (full state + seed) has RLS enabled and **zero policies** — no client can read it, ever. Realtime postgres-changes respect RLS per subscriber, so the wrong hand can't even ride a websocket frame.

`npm run test:rls` proves all of it against the live project (SELECT, forged writes, RPC, and Realtime delivery).

### Sync & reconnect

One realtime channel per room (`rooms` + `players` + own `player_states` rows, plus channel presence for online dots). Events carry payloads, but the client treats them as pokes with data: on every (re)subscribe, tab-foreground, or network-online it refetches state through RLS-guarded selects, so a phone that slept through ten moves snaps to current truth. Identity survives because the anonymous session lives in localStorage — reopening the room URL rejoins the same seat with the same hand.

### Layout

```
app/                     pages + API route handlers (thin; parse → auth → service)
lib/core/                game-blind: types, turn math, PRNG, registry, sync, store, session
lib/server/              game-blind: auth verify, room service (create/join/start/move/rematch)
lib/db/                  supabase clients (browser anon / server service-role) + schema types
lib/games/dummy/         Tap Race: engine.ts, types.ts (Zod), DummyBoard.tsx
components/shared/       Card, DominoTile, Hand, PlayerAvatar, TurnIndicator, GameLayout, …
supabase/migrations/     schema, RLS, commit_move, realtime publication
tests/                   RLS integration proof
```

### Mobile interaction model

Designed at 375px first. Tap-to-select then tap-to-play everywhere — no drag-and-drop. `100dvh` only (never `100vh`), safe-area insets respected, `overflow-x: clip` at the root. Cards size with `clamp()`. The shared [Hand](components/shared/Hand.tsx) guarantees ≥44px exposed strips on overlapped cards with explicit z-index hit-testing, and all play-surface taps use `pointerdown`/`pointerup` with a move threshold (`touch-action: manipulation`, no 300ms delay, scrolling never misfires as a play).

## How to add a new game

The whole point of the codebase. You touch **three files in your game's folder plus one registry entry** — and nothing in `lib/core`, `lib/server`, `app/`, or the database.

1. **Create `lib/games/<yourgame>/types.ts`** — Zod schemas for your `State`, `Move`, and redacted `View`:
   - `Move` must include `playerId` (the server stamps it with the authenticated player's id — trust it).
   - `View` must include `currentPlayerId: string | null` (the envelope the shell uses for the turn indicator; `null` = game over).

2. **Create `lib/games/<yourgame>/engine.ts`** — implement `GameEngine<State, Move, View>`:
   - Pure functions only. All randomness through `createRng(seed)` from [lib/core/prng.ts](lib/core/prng.ts); turn rotation via [lib/core/turn.ts](lib/core/turn.ts). Your engine owns _when_ a turn passes (multi-step turns like draw-then-discard are just moves that don't rotate `currentPlayerId`).
   - `applyMove` Zod-parses the incoming move and throws `IllegalMoveError` for anything invalid.
   - `redactStateFor` is your hidden-information boundary — return only what that player may see. Assume the return value is delivered verbatim to that player's device.
   - Declare `minPlayers` / `maxPlayers`; the core handles any N.

3. **Create `lib/games/<yourgame>/YourBoard.tsx`** — a client component taking [BoardProps](lib/core/board-props.ts) as its **default export**. Zod-parse the opaque `view` with your own schema, render with the shared primitives (`PlayingCard`, `DominoTile`, `Hand`, …), and call `submitMove({...})` — the server validates everything, so the board never needs defensive rule logic.

4. **Register it** in [lib/core/game-registry.ts](lib/core/game-registry.ts):

   ```ts
   [yourEngine.gameType]: {
     engine: erase(yourEngine),
     displayName: 'Your Game',
     tagline: 'One line for the lobby.',
     loadBoard: () => import('@/lib/games/yourgame/YourBoard'),
   },
   ```

5. **Write engine tests** next to it (deal determinism, legal/illegal moves, game over, redaction, serde round-trip — mirror [lib/games/dummy/engine.test.ts](lib/games/dummy/engine.test.ts)). The registry conformance suite in [lib/core/registry.test.ts](lib/core/registry.test.ts) picks your game up automatically.

That's it — lobby listing, room creation, seating, turn indicator, realtime sync, redaction plumbing, reconnect, game-over and rematch all work for your game with zero core changes. **If a game seems to need a core change, stop and treat it as a bug in the seam** — fix the interface, don't leak rules upward.

## Credits

Joker card art uses the “Jester hat” icon from [game-icons.net](https://game-icons.net) (Lorc/Delapouite et al., [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/)), via [react-icons](https://react-icons.github.io/react-icons/). All other card and tile art is drawn in this repo (public domain shapes).

Sound effects in `/public/sounds` come from [kenney.nl](https://kenney.nl)’s “Casino Audio” and “Interface Sounds” packs (CC0 / public domain — thanks, Kenney!), converted to MP3. Playback via [howler.js](https://howlerjs.com); the shared manager lives in [lib/sound](lib/sound/index.ts) so future games (Dominoes: the pack has dice sounds ready) reuse the same system.

## Scripts

| Command                                                       | What                                                        |
| ------------------------------------------------------------- | ----------------------------------------------------------- |
| `npm run dev`                                                 | dev server                                                  |
| `npm test`                                                    | unit tests (engines, turn math, registry conformance)       |
| `npm run test:rls`                                            | hidden-information proof against your live Supabase project |
| `npm run typecheck` / `npm run lint` / `npm run format:check` | quality gates                                               |
| `npm run build`                                               | production build                                            |
