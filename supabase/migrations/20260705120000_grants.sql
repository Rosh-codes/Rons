-- ============================================================================
-- Explicit table privileges.
--
-- Newer Supabase projects no longer grant table access to the API roles by
-- default (older projects auto-granted ALL to anon/authenticated/
-- service_role via default privileges). RLS and GRANTs are two separate
-- gates: RLS decides WHICH ROWS a role may see, GRANTs decide whether the
-- role may touch the table at all. Without these grants every query —
-- including service-role writes — fails with "permission denied".
--
-- The model stays exactly as designed:
--   * authenticated  → SELECT only, on the three RLS-guarded tables.
--                      (Players sign in anonymously, but anonymous sessions
--                      run as the `authenticated` role. The `anon` role gets
--                      nothing at all.)
--   * service_role   → full access; it is the only writer, used exclusively
--                      by server route handlers after engine validation.
--   * game_states    → NO grant to authenticated: clients are locked out by
--                      missing privileges AND by RLS-with-no-policies.
-- ============================================================================

grant usage on schema public to authenticated, service_role;

grant select on public.rooms, public.players, public.player_states to authenticated;

grant select, insert, update, delete
  on public.rooms, public.players, public.game_states, public.player_states
  to service_role;
