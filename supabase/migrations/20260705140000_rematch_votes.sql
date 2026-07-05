-- Rematch is consensual: each player votes, the round only re-deals when
-- every seat has voted. Votes live on players (already member-readable and
-- in the realtime publication, so "2/3 ready" updates live for everyone).
-- Writes still go through the server only.

alter table public.players
  add column wants_rematch boolean not null default false;
