begin;

create table public.etut_room_tracks (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references public.etut_rooms(id) on delete cascade,
  queue_position bigint generated always as identity,
  provider text not null,
  media_id text not null,
  title text not null check (char_length(title) between 1 and 80),
  unique (room_id, id),
  unique (room_id, provider, media_id),
  check (
    (provider = 'youtube' and media_id collate pg_catalog."C" ~ '^[A-Za-z0-9_-]{11}$')
    or (provider = 'spotify' and media_id collate pg_catalog."C" ~ '^[A-Za-z0-9]{22}$')
  )
);

create table public.etut_room_playback (
  room_id uuid primary key,
  track_id uuid not null,
  started_at timestamptz not null,
  foreign key (room_id, track_id) references public.etut_room_tracks(room_id, id) on delete cascade
);

alter table public.etut_room_tracks enable row level security;
alter table public.etut_room_playback enable row level security;

revoke all on public.etut_room_tracks, public.etut_room_playback from public, anon, authenticated;
revoke all on sequence public.etut_room_tracks_queue_position_seq from public, anon, authenticated;

create function public._etut_require_music_host(p_room_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if (public._etut_session_room(p_room_id, true)).owner_id <> auth.uid() then
    raise exception 'etut_music_host_required';
  end if;
end;
$$;

create function public.etut_get_playlist(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._etut_session_room(p_room_id, false);

  return (
    select jsonb_build_object(
      'tracks', coalesce(playlist.tracks, '[]'::jsonb),
      'selectedId', playback.track_id,
      'startedAt', floor(extract(epoch from playback.started_at) * 1000)::bigint,
      'serverNow', floor(extract(epoch from clock_timestamp()) * 1000)::bigint
    )
    from (
      select jsonb_agg(
        jsonb_build_object('id', track.id, 'provider', track.provider, 'mediaId', track.media_id, 'title', track.title)
        order by track.queue_position
      ) as tracks
      from public.etut_room_tracks as track
      where track.room_id = p_room_id
    ) as playlist
    left join public.etut_room_playback as playback on playback.room_id = p_room_id
  );
end;
$$;

create function public.etut_add_track(p_room_id uuid, p_provider text, p_media_id text, p_title text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- Match the Unicode whitespace removed by the client when trimming titles.
  track_title text := btrim(
    p_title,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680' ||
    U&'\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'
  );
begin
  perform public._etut_session_room(p_room_id, true);

  if not coalesce(
    char_length(track_title) between 1 and 80
    and (
      (p_provider = 'youtube' and p_media_id collate pg_catalog."C" ~ '^[A-Za-z0-9_-]{11}$')
      or (p_provider = 'spotify' and p_media_id collate pg_catalog."C" ~ '^[A-Za-z0-9]{22}$')
    ),
    false
  ) then
    raise exception 'etut_invalid_track';
  end if;

  if exists (
    select 1 from public.etut_room_tracks as track
    where track.room_id = p_room_id and track.provider = p_provider and track.media_id = p_media_id
  ) then
    return;
  end if;

  if (select count(*) from public.etut_room_tracks as track where track.room_id = p_room_id) >= 12 then
    raise exception 'etut_playlist_full';
  end if;

  insert into public.etut_room_tracks(room_id, provider, media_id, title)
  values (p_room_id, p_provider, p_media_id, track_title);

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
end;
$$;

create function public.etut_select_track(p_room_id uuid, p_track_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._etut_require_music_host(p_room_id);

  if p_track_id is null then
    delete from public.etut_room_playback as playback where playback.room_id = p_room_id;
    if not found then
      return;
    end if;
  else
    if not exists (
      select 1 from public.etut_room_tracks as track
      where track.room_id = p_room_id and track.id = p_track_id
    ) then
      raise exception 'etut_track_not_found';
    end if;

    insert into public.etut_room_playback(room_id, track_id, started_at)
    values (p_room_id, p_track_id, clock_timestamp())
    on conflict (room_id) do update
    set track_id = excluded.track_id, started_at = excluded.started_at;
  end if;

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
end;
$$;

create function public.etut_remove_track(p_room_id uuid, p_track_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public._etut_require_music_host(p_room_id);

  delete from public.etut_room_tracks as track where track.room_id = p_room_id and track.id = p_track_id;
  if not found then
    raise exception 'etut_track_not_found';
  end if;

  update public.etut_rooms set updated_at = clock_timestamp() where id = p_room_id;
end;
$$;

revoke all on function
  public._etut_require_music_host(uuid),
  public.etut_get_playlist(uuid),
  public.etut_add_track(uuid, text, text, text),
  public.etut_select_track(uuid, uuid),
  public.etut_remove_track(uuid, uuid)
from public, anon, authenticated;

grant execute on function
  public.etut_get_playlist(uuid),
  public.etut_add_track(uuid, text, text, text),
  public.etut_select_track(uuid, uuid),
  public.etut_remove_track(uuid, uuid)
to authenticated;

commit;
