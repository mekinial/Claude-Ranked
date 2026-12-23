-- Run on a scratch database with the migration applied: see README.
\set ON_ERROR_STOP on
set role anon;

create temp table t (name text, token text);
insert into t select n, public.ranked_join(n) from unnest(array['ann','bob','cat']) n;

do $$
declare
  today date := (now() at time zone 'utc')::date;
  ann text := (select token from t where name = 'ann');
  bob text := (select token from t where name = 'bob');
  cat text := (select token from t where name = 'cat');
  dev1 uuid := gen_random_uuid();
  dev2 uuid := gen_random_uuid();
  r record;
  msg text;
begin
  -- ann: a 3-day streak, two computers today. bob: big, long ago. cat: yesterday.
  perform public.ranked_sync(ann, dev1, jsonb_build_array(
    jsonb_build_object('d', today, 'i', 10, 'o', 20, 'r', 30, 'w', 40, 'c', 500),
    jsonb_build_object('d', today - 1, 'i', 1, 'o', 0, 'r', 0, 'w', 0, 'c', 5),
    jsonb_build_object('d', today - 2, 'i', 0, 'o', 0, 'r', 0, 'w', 0, 'c', 0)));
  perform public.ranked_sync(ann, dev2, jsonb_build_array(
    jsonb_build_object('d', today, 'i', 1000, 'o', 0, 'r', 0, 'w', 0, 'c', 7)));
  perform public.ranked_sync(bob, dev1, jsonb_build_array(
    jsonb_build_object('d', today - 200, 'i', 999999, 'o', 0, 'r', 0, 'w', 0, 'c', 1)));
  perform public.ranked_sync(cat, dev1, jsonb_build_array(
    jsonb_build_object('d', today - 1, 'i', 50, 'o', 0, 'r', 0, 'w', 0, 'c', 9000)));

  -- Sending a day again, or less of it, changes nothing.
  perform public.ranked_sync(ann, dev1, jsonb_build_array(
    jsonb_build_object('d', today, 'i', 10, 'o', 5, 'r', 30, 'w', 40, 'c', 500)));

  select * into r from public.ranked_board('day', 'tokens', today, ann);
  assert r.handle = 'ann' and r.tokens = 1100 and r.cost_micros = 507
    and r.streak = 3 and r.active_days = 1 and r.is_me and r.players = 1, r::text;

  select * into r from public.ranked_board('all', 'tokens', today, ann) limit 1;
  assert r.handle = 'bob' and r.players = 3 and not r.is_me and r.streak = 0, r::text;
  select * into r from public.ranked_board('all', 'cost', today) limit 1;
  assert r.handle = 'cat' and not r.is_me and r.streak = 1, r::text;
  select * into r from public.ranked_board('all', 'days', today) limit 1;
  assert r.handle = 'ann' and r.active_days = 3, r::text;

  -- Outside the top, one's own row still comes.
  assert (select string_agg(b.rank || b.handle, ',') from
    public.ranked_board('all', 'tokens', today, cat, 1) b) = '1bob,3cat';

  -- Refusals.
  begin perform public.ranked_join('ANN'); assert false;
  exception when raise_exception then get stacked diagnostics msg = message_text;
    assert msg = 'handle_taken', msg; end;
  begin perform public.ranked_join('a b'); assert false;
  exception when raise_exception then get stacked diagnostics msg = message_text;
    assert msg = 'handle_invalid', msg; end;
  begin perform public.ranked_sync('nope', dev1, '[]'); assert false;
  exception when raise_exception then get stacked diagnostics msg = message_text;
    assert msg = 'token_unknown', msg; end;
  begin perform public.ranked_sync(ann, dev1, jsonb_build_array(
      jsonb_build_object('d', today + 5, 'i', 1))); assert false;
  exception when raise_exception then get stacked diagnostics msg = message_text;
    assert msg = 'days_invalid', msg; end;
  begin perform public.ranked_sync(ann, dev1, jsonb_build_array(
      jsonb_build_object('d', today, 'i', -1))); assert false;
  exception when raise_exception then get stacked diagnostics msg = message_text;
    assert msg = 'days_invalid', msg; end;

  -- The public key reaches no table and not the token lookup.
  begin perform 1 from public.players; assert false;
  exception when insufficient_privilege then null; end;
  begin perform 1 from public.usage_days; assert false;
  exception when insufficient_privilege then null; end;
  begin perform public.ranked_player(ann); assert false;
  exception when insufficient_privilege then null; end;

  perform public.ranked_leave(bob);
  assert (select count(*) from public.ranked_board('all', 'tokens', today)) = 2;
end $$;

reset role;
do $$ begin
  assert (select count(*) from public.usage_days u
          left join public.players p on p.id = u.player_id where p.id is null) = 0;
  assert not exists (select 1 from public.players p join t on t.token = p.token_hash);
end $$;
update public.players set is_hidden = true where handle = 'cat';
do $$ begin
  assert (select count(*) from public.ranked_board('all', 'tokens', current_date)) = 1;
end $$;
\echo leaderboard: all checks passed
