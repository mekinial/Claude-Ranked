-- Claude Ranked's leaderboard. The plugin holds only the public key, so the
-- tables are closed and everything goes through the four functions below.

create table public.players (
  id uuid primary key default gen_random_uuid(),
  handle text not null check (handle ~ '^[A-Za-z0-9_-]{2,20}$'),
  -- The secret itself is never stored.
  token_hash text not null unique,
  -- Set by hand to take an entry off the board (cheating, an offensive name).
  is_hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index players_handle_key on public.players (lower(handle));
create index players_created_at_idx on public.players (created_at);

create table public.usage_days (
  player_id uuid not null references public.players (id) on delete cascade,
  -- One person's computers are added up, and never overwrite each other.
  device uuid not null,
  day date not null,
  input_tokens bigint not null default 0,
  output_tokens bigint not null default 0,
  cache_read_tokens bigint not null default 0,
  cache_write_tokens bigint not null default 0,
  cost_micros bigint not null default 0,
  primary key (player_id, device, day)
);
create index usage_days_day_idx on public.usage_days (day);

alter table public.players enable row level security;
alter table public.usage_days enable row level security;
revoke all on public.players, public.usage_days from public, anon, authenticated;

create function public.ranked_join(p_handle text)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  if p_handle is null or p_handle !~ '^[A-Za-z0-9_-]{2,20}$' then
    raise exception 'handle_invalid' using errcode = 'P0001';
  end if;
  -- A brake on scripted sign-ups that needs no record of who is calling.
  if (select count(*) from public.players
      where created_at > now() - interval '1 minute') >= 30 then
    raise exception 'busy' using errcode = 'P0001';
  end if;
  insert into public.players (handle, token_hash)
  values (p_handle, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'));
  return v_token;
exception when unique_violation then
  raise exception 'handle_taken' using errcode = 'P0001';
end $$;

-- Whose token it is, or an error.
create function public.ranked_player(p_token text)
returns public.players
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_player public.players;
begin
  select * into v_player from public.players
  where token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  if not found then
    raise exception 'token_unknown' using errcode = 'P0001';
  end if;
  return v_player;
end $$;

-- p_days: [{"d": "2026-12-23", "i": 1, "o": 1, "r": 1, "w": 1, "c": 1}, ...], each the
-- device's whole total for that day. Sending a day again never adds to it.
create function public.ranked_sync(p_token text, p_device uuid, p_days jsonb)
returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_player public.players := public.ranked_player(p_token);
begin
  if p_days is null or jsonb_typeof(p_days) <> 'array' or jsonb_array_length(p_days) > 400 then
    raise exception 'days_invalid' using errcode = 'P0001';
  end if;
  if (select count(distinct device) from public.usage_days
      where player_id = v_player.id and device <> p_device) >= 50 then
    raise exception 'too_many_devices' using errcode = 'P0001';
  end if;
  -- Usage is reported by the person's own machine and can't be verified. These
  -- bounds only stop broken or absurd numbers.
  if exists (
    select 1 from jsonb_to_recordset(p_days)
      as x(d date, i bigint, o bigint, r bigint, w bigint, c bigint)
    where x.d is null
      or x.d < date '2025-01-01'
      or x.d > (now() at time zone 'utc')::date + 1
      or least(x.i, x.o, x.r, x.w, x.c) < 0
      or greatest(x.i, x.o, x.r, x.w) > 50000000000
      or x.c > 100000000000
  ) then
    raise exception 'days_invalid' using errcode = 'P0001';
  end if;

  insert into public.usage_days as u
    (player_id, device, day, input_tokens, output_tokens,
     cache_read_tokens, cache_write_tokens, cost_micros)
  select v_player.id, p_device, x.d, max(coalesce(x.i, 0)), max(coalesce(x.o, 0)),
    max(coalesce(x.r, 0)), max(coalesce(x.w, 0)), max(coalesce(x.c, 0))
  from jsonb_to_recordset(p_days)
    as x(d date, i bigint, o bigint, r bigint, w bigint, c bigint)
  group by x.d
  -- A reinstall can know less of a day than was sent before it.
  on conflict (player_id, device, day) do update set
    input_tokens = greatest(u.input_tokens, excluded.input_tokens),
    output_tokens = greatest(u.output_tokens, excluded.output_tokens),
    cache_read_tokens = greatest(u.cache_read_tokens, excluded.cache_read_tokens),
    cache_write_tokens = greatest(u.cache_write_tokens, excluded.cache_write_tokens),
    cost_micros = greatest(u.cost_micros, excluded.cost_micros);
  return v_player.handle;
end $$;

create function public.ranked_leave(p_token text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_player public.players := public.ranked_player(p_token);
begin
  delete from public.players where id = v_player.id;
end $$;

-- The top of the board, and the caller's own row wherever it stands. p_today is
-- the caller's date: everyone's 23 December is compared, whatever the time zone.
create function public.ranked_board(
  p_period text, p_metric text, p_today date,
  p_token text default null, p_limit int default 10)
returns table (
  rank bigint, handle text, tokens bigint, cost_micros bigint,
  active_days bigint, streak bigint, is_me boolean, players bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_utc date := (now() at time zone 'utc')::date;
  v_today date := least(greatest(coalesce(p_today, v_utc), v_utc - 1), v_utc + 1);
  v_from date;
  v_hash text := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
begin
  v_from := case p_period
    when 'day' then v_today
    when 'week' then date_trunc('week', v_today)::date
    when 'month' then date_trunc('month', v_today)::date
    when 'all' then date '2000-01-01'
  end;
  if v_from is null or p_metric is null or p_metric not in ('tokens', 'cost', 'days') then
    raise exception 'board_invalid' using errcode = 'P0001';
  end if;

  return query
  with days as (
    select u.player_id, u.day,
      sum(u.input_tokens + u.output_tokens
        + u.cache_read_tokens + u.cache_write_tokens)::bigint as tokens,
      sum(u.cost_micros)::bigint as cost
    from public.usage_days u
    where u.day <= v_today
    group by u.player_id, u.day
  ),
  -- Days in a row share a value of `run`.
  runs as (
    select d.player_id, d.day,
      d.day - (row_number() over (partition by d.player_id order by d.day))::int as run
    from days d
  ),
  streaks as (
    select r.player_id, count(*) as streak
    from runs r group by r.player_id, r.run
    having max(r.day) >= v_today - 1
  ),
  -- A run ending yesterday and one starting today would be one run, so there is
  -- at most one row of `streaks` per player.
  totals as (
    select p.handle, p.token_hash = v_hash as is_me,
      sum(d.tokens)::bigint as tokens, sum(d.cost)::bigint as cost,
      count(*) as active_days, coalesce(max(s.streak), 0) as streak
    from days d
    join public.players p on p.id = d.player_id and not p.is_hidden
    left join streaks s on s.player_id = d.player_id
    where d.day >= v_from
    group by p.id
  ),
  ranked as (
    select t.*,
      count(*) over () as players,
      rank() over (order by
        case p_metric
          when 'tokens' then t.tokens
          when 'cost' then t.cost
          else t.active_days
        end desc,
        case when p_metric = 'days' then t.streak else 0 end desc) as place
    from totals t
  ),
  listed as (
    select r.*, row_number() over (order by r.place, lower(r.handle)) as line
    from ranked r
  )
  select l.place, l.handle, l.tokens, l.cost, l.active_days, l.streak, l.is_me, l.players
  from listed l
  where l.line <= least(greatest(coalesce(p_limit, 10), 1), 100) or l.is_me
  order by l.line;
end $$;

revoke execute on function
  public.ranked_join(text),
  public.ranked_player(text),
  public.ranked_sync(text, uuid, jsonb),
  public.ranked_leave(text),
  public.ranked_board(text, text, date, text, int)
from public, anon, authenticated;
grant execute on function
  public.ranked_join(text),
  public.ranked_sync(text, uuid, jsonb),
  public.ranked_leave(text),
  public.ranked_board(text, text, date, text, int)
to anon;
