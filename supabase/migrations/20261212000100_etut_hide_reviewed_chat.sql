begin;

create or replace function public.etut_get_chat(p_room_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  room_round public.etut_room_rounds;
  messages jsonb := '[]'::jsonb;
  blocked_users jsonb;
begin
  perform public._etut_session_room(p_room_id, false);
  room_round := public._etut_latest_round(p_room_id);

  if public._etut_break_open(room_round, clock_timestamp()) then
    select coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', message.id,
          'senderId', message.sender_id,
          'senderLabel', public._etut_chat_label(message.sender_id),
          'body', message.body,
          'createdAt', message.created_at
        ) order by message.created_at, message.id
      ),
      '[]'::jsonb
    ) into messages
    from (
      select candidate.id, candidate.sender_id, candidate.body, candidate.created_at
      from public.etut_chat_messages as candidate
      where candidate.room_id = p_room_id and candidate.round_number = room_round.round_number
        and not exists (
          select 1 from public.etut_chat_report_reviews as review
          where review.message_id = candidate.id and review.decision = 'violation'
        )
        and not exists (
          select 1 from public.etut_chat_blocks as block
          where (block.blocker_id = caller_id and block.blocked_id = candidate.sender_id)
            or (block.blocker_id = candidate.sender_id and block.blocked_id = caller_id)
        )
      order by candidate.created_at desc, candidate.id desc
      limit 100
    ) as message;
  end if;

  select coalesce(
    jsonb_agg(jsonb_build_object('id', block.blocked_id, 'label', public._etut_chat_label(block.blocked_id))
      order by block.blocked_id),
    '[]'::jsonb
  ) into blocked_users
  from public.etut_chat_blocks as block
  where block.blocker_id = caller_id;

  return jsonb_build_object('messages', messages, 'blockedUsers', blocked_users);
end;
$$;

create function public._etut_notify_chat_violation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.etut_rooms as room
  set updated_at = clock_timestamp()
  from public.etut_chat_messages as message
  where message.id = new.message_id and room.id = message.room_id;
  return new;
end;
$$;

-- Wake existing room subscribers when the first decision hides a message.
create trigger etut_notify_chat_violation
after insert on public.etut_chat_report_reviews
for each row when (new.decision = 'violation')
execute function public._etut_notify_chat_violation();

revoke all on function public._etut_notify_chat_violation()
from public, anon, authenticated;

commit;
