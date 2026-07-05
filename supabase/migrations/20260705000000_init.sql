-- ============================================================================
-- Baithak — initial schema.
--
-- Security model (read this before touching policies):
--   * Clients hold ANON-key sessions (anonymous auth). Everything they can
--     read is decided here, by RLS. Clients can write NOTHING — every write
--     goes through Next.js route handlers using the service role, after the
--     game engine has validated the move.
--   * The authoritative full game state (game_states) has RLS enabled and
--     ZERO policies: no client can ever read it. Each player instead gets a
--     per-player REDACTED view row in player_states, readable only by its
--     owner. Realtime pushes each player exactly their own view — hidden
--     information never leaves the server un-redacted.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.rooms (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,                      -- short join code, e.g. 'KX7M2R'
  game_type     text not null,                             -- registry key; core never branches on it
  status        text not null default 'lobby'
                check (status in ('lobby', 'playing', 'finished')),
  current_turn  integer,                                   -- seat index; denormalized from engine state for observability
  result        jsonb,                                     -- GameResult once finished
  created_at    timestamptz not null default now()
);

create table public.players (
  id            uuid primary key default gen_random_uuid(),
  room_id       uuid not null references public.rooms (id) on delete cascade,
  user_id       uuid not null,                             -- auth.uid() of the anonymous session (rejoin identity)
  display_name  text not null,
  seat          integer not null,                          -- 0-based; seat 0 = host
  connected     boolean not null default true,
  last_seen     timestamptz not null default now(),
  created_at    timestamptz not null default now(),
  unique (room_id, user_id),
  unique (room_id, seat)
);

-- Authoritative state. Service-role only; the seed stays here for audit
-- (deterministic deals can be replayed) and must never reach a client.
create table public.game_states (
  room_id       uuid primary key references public.rooms (id) on delete cascade,
  state         jsonb not null,
  seed          text not null,
  version       integer not null default 1,                -- optimistic-concurrency guard for moves
  updated_at    timestamptz not null default now()
);

-- Per-player redacted views, materialized by the server on every move.
-- This is the ONLY game state a client can read, and only their own row.
create table public.player_states (
  room_id       uuid not null references public.rooms (id) on delete cascade,
  player_id     uuid not null references public.players (id) on delete cascade,
  user_id       uuid not null,                             -- owner; RLS keys off this
  view          jsonb not null,
  version       integer not null,                          -- matches game_states.version it was derived from
  updated_at    timestamptz not null default now(),
  primary key (room_id, player_id)
);

create index players_room_idx on public.players (room_id);
create index players_user_idx on public.players (user_id);
create index player_states_user_idx on public.player_states (user_id);

-- ---------------------------------------------------------------------------
-- Row-Level Security
-- ---------------------------------------------------------------------------

alter table public.rooms         enable row level security;
alter table public.players       enable row level security;
alter table public.game_states   enable row level security;
alter table public.player_states enable row level security;

-- Membership check. SECURITY DEFINER so the players lookup inside it is not
-- itself subject to the players RLS policy (which would recurse).
create function public.is_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.players
    where room_id = p_room_id and user_id = auth.uid()
  );
$$;

revoke all on function public.is_room_member(uuid) from public;
grant execute on function public.is_room_member(uuid) to authenticated;

-- Rooms: members can read their room (status/turn/result). No client writes.
create policy rooms_member_select on public.rooms
  for select to authenticated
  using (public.is_room_member(id));

-- Players: members can read the roster of their room. No client writes.
create policy players_member_select on public.players
  for select to authenticated
  using (public.is_room_member(room_id));

-- Player states: a player reads ONLY their own redacted view. Deliberately a
-- bare uid comparison (no function call) — this is the hidden-information
-- boundary and also the hot path for Realtime's per-subscriber RLS checks.
create policy player_states_owner_select on public.player_states
  for select to authenticated
  using (user_id = (select auth.uid()));

-- game_states: RLS enabled, NO policies. Nobody but the service role can
-- touch the authoritative state or the seed. Do not "fix" this by adding a
-- policy.

-- ---------------------------------------------------------------------------
-- Transactional move commit
-- ---------------------------------------------------------------------------
-- The engine runs in Node (route handler); this function is only the atomic
-- multi-table commit: CAS on game_states.version, refresh every player's
-- redacted view, update room turn/status. Returns the new version, or NULL
-- if the expected version didn't match (concurrent move -> caller sends 409).
--
-- p_expected_version NULL means "start/rematch": upsert state uncondition-
-- ally and bump the version past any previous game in this room.

create function public.commit_move(
  p_room_id uuid,
  p_expected_version integer,
  p_state jsonb,
  p_seed text,
  p_views jsonb,              -- object: { "<player_id>": <redacted view>, ... }
  p_current_turn integer,
  p_status text,
  p_result jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_new_version integer;
  v_pid text;
begin
  if p_expected_version is null then
    insert into public.game_states as gs (room_id, state, seed, version)
    values (p_room_id, p_state, p_seed, 1)
    on conflict (room_id) do update
      set state = excluded.state,
          seed = excluded.seed,
          version = gs.version + 1,
          updated_at = now()
    returning version into v_new_version;
  else
    update public.game_states
      set state = p_state, version = version + 1, updated_at = now()
      where room_id = p_room_id and version = p_expected_version
      returning version into v_new_version;
    if v_new_version is null then
      return null; -- stale version: a concurrent move won the race
    end if;
  end if;

  for v_pid in select jsonb_object_keys(p_views) loop
    insert into public.player_states (room_id, player_id, user_id, view, version)
    select p_room_id, pl.id, pl.user_id, p_views -> v_pid, v_new_version
      from public.players pl
      where pl.id = v_pid::uuid and pl.room_id = p_room_id
    on conflict (room_id, player_id) do update
      set view = excluded.view, version = excluded.version, updated_at = now();
  end loop;

  update public.rooms
    set current_turn = p_current_turn, status = p_status, result = p_result
    where id = p_room_id;

  return v_new_version;
end;
$$;

-- CRITICAL: functions default to EXECUTE for public — a client could
-- otherwise forge state via RPC. Only the service role may call this.
revoke all on function public.commit_move(uuid, integer, jsonb, text, jsonb, integer, text, jsonb) from public;
revoke all on function public.commit_move(uuid, integer, jsonb, text, jsonb, integer, text, jsonb) from anon, authenticated;
grant execute on function public.commit_move(uuid, integer, jsonb, text, jsonb, integer, text, jsonb) to service_role;

-- ---------------------------------------------------------------------------
-- Realtime
-- ---------------------------------------------------------------------------
-- Tables are NOT replicated by default — forgetting this is the classic
-- "sync silently does nothing" trap. game_states is deliberately EXCLUDED:
-- even though RLS already hides it, the authoritative state should never
-- ride the replication stream to clients.
--
-- Postgres-changes subscriptions check RLS per subscriber (WALRUS), so a
-- player subscribed to player_states for a room only ever receives their
-- own rows. tests/rls.integration.test.ts proves this.

alter publication supabase_realtime add table public.rooms;
alter publication supabase_realtime add table public.players;
alter publication supabase_realtime add table public.player_states;
