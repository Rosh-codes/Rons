# Baithak — first-time setup

Cloud-project workflow (no local Docker). Takes ~10 minutes.

## 1. Create a Supabase project

1. Go to [supabase.com/dashboard](https://supabase.com/dashboard) → **New project**.
2. Pick any name/region, set a database password (you'll need it for `db push`), wait for the project to provision.

## 2. Enable anonymous sign-ins (easy to miss!)

Dashboard → **Authentication → Sign In / Providers** → enable **Anonymous sign-ins**.

Players don't create accounts; an anonymous Supabase session is their identity, which is what makes rejoin-after-disconnect work. If you skip this, the app fails on load with "Could not start an anonymous session".

## 3. Copy your keys into `.env.local`

```bash
cp .env.example .env.local
```

From Dashboard → **Project Settings → API** (older UI) or **API Keys** (newer UI):

| `.env.local` variable           | Dashboard name                                                    | Exposed to browser?                           |
| ------------------------------- | ----------------------------------------------------------------- | --------------------------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`      | Project URL                                                       | Yes                                           |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `anon` `public` key (aka **publishable** key, `sb_publishable_…`) | Yes — RLS guards everything it can do         |
| `SUPABASE_SERVICE_ROLE_KEY`     | `service_role` key (aka **secret** key, `sb_secret_…`)            | **NO. Server only.** It bypasses RLS entirely |

The service key is read only inside API route handlers ([lib/db/supabase-server.ts](lib/db/supabase-server.ts) imports `server-only`, so the build breaks if client code ever touches it).

## 4. Run the migrations

Install the [Supabase CLI](https://supabase.com/docs/guides/cli) if needed (`brew install supabase/tap/supabase`), then from the repo root:

```bash
supabase login
supabase link --project-ref YOUR-PROJECT-REF   # ref is in your project's URL
supabase db push
```

This applies `supabase/migrations/…_init.sql`: tables, RLS policies, the `commit_move` function, **and adds the tables to the `supabase_realtime` publication** (realtime is off per-table by default — the migration handles it; don't skip it and add tables by hand).

## 5. Run the app

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## 6. Verify multiplayer + reconnect (two browser sessions)

1. **Window A** (normal): enter a name → _Start a table_ → _Tap Race_ → **Create room**.
2. Copy the 6-letter code (tap it).
3. **Window B** (incognito/another browser — must not share localStorage): enter a different name → **Join with a code**.
4. Both windows show the lobby roster live. In A, hit **Start game**.
5. Alternate taps; watch progress sync instantly in both windows. Play the boost card: tap the card (it lifts), then tap the table. Note the opponent's boost stays **face-down** for you until they play it — that's the hidden-information path working.
6. **Reconnect test:** mid-game, close window B entirely. Reopen the same room URL (or re-join with the code) in a fresh incognito window of the _same_ browser profile — B resumes with the correct score, hand, and turn indicator.
7. Finish the game → both see the result → **Play again** restarts with a fresh secret boost.

## 7. Verify the security model

Automated proof that player A cannot obtain player B's private state (SELECT, forged writes, RPC, or Realtime):

```bash
npm run test:rls
```

(Uses `.env.local`; requires steps 2 & 4.)

Manual spot-check, if you want to see it with your own eyes: while a game is running, open devtools in window A → Network → the `player_states` fetch: the response contains only A's own row. Any client query against the authoritative `game_states` table is refused outright (permission denied).

## Troubleshooting

- **"Could not start an anonymous session"** → step 2 skipped.
- **500 "Failed to create room" (or any API 500) right after setup** → most likely `permission denied for table rooms`: newer Supabase projects grant the API roles **no table privileges by default**, so RLS policies alone aren't enough. The `…_grants.sql` migration fixes this — make sure `supabase db push` applied **all** migrations (`supabase migration list` shows local vs remote). The real database error is logged by the dev server console, so check there first.
- **Moves apply only after refresh / no live sync** → migrations not pushed (realtime publication missing), or your Supabase project pauses on free-tier inactivity — open the dashboard to wake it.
- **`Missing NEXT_PUBLIC_SUPABASE_URL…`** → `.env.local` absent or dev server not restarted after editing it.
- **Dev-only weirdness: API routes suddenly 404/500 with `__webpack_modules__[moduleId] is not a function`** → stale `.next` cache (often after mixing `npm run build` and `npm run dev`). Stop the server, `rm -rf .next`, restart.
