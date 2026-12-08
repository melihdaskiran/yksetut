begin;

do $migration$
declare
  definition text := pg_get_functiondef('public._etut_require_admin()'::regprocedure);
  mfa_gate constant text := $gate$
  if (auth.jwt() ->> 'aal') is distinct from 'aal2' or not exists (
    select 1
    from auth.mfa_factors as factor
    where factor.user_id = caller_id and factor.factor_type = 'totp' and factor.status = 'verified'
  ) then
    raise exception 'etut_admin_mfa_required';
  end if;
$gate$;
begin
  if strpos(definition, 'if not public.etut_is_admin() then') = 0 or strpos(definition, mfa_gate) = 0 then
    raise exception 'Apply the ETÜT administrator MFA migration before chat moderation';
  end if;
end;
$migration$;

create table public.etut_chat_report_reviews (
  message_id uuid primary key references public.etut_chat_messages(id) on delete cascade,
  decision text not null check (decision in ('violation', 'no_action')),
  reviewer_id uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz not null default clock_timestamp()
);

alter table public.etut_chat_report_reviews enable row level security;
revoke all on public.etut_chat_report_reviews from public, anon, authenticated;

create index etut_chat_messages_moderation_order_idx on public.etut_chat_messages(created_at desc, id desc);

create function public.etut_admin_list_chat_reports(
  p_status text,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public._etut_require_admin();

  if p_status is null or p_status not in ('pending', 'reviewed')
    or (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'etut_invalid_report_cursor';
  end if;

  return (
    with candidates as materialized (
      select message.id, message.created_at, review.decision, review.reviewed_at
      from public.etut_chat_messages as message
      left join public.etut_chat_report_reviews as review on review.message_id = message.id
      where (p_status = 'pending') = (review.message_id is null)
        and exists (
          select 1 from public.etut_chat_reports as report where report.message_id = message.id
        )
        and (message.created_at, message.id) <= (
          coalesce(p_before_created_at, 'infinity'::timestamptz),
          coalesce(p_before_id, 'ffffffff-ffff-ffff-ffff-ffffffffffff'::uuid)
        )
        and (message.created_at, message.id) is distinct from (p_before_created_at, p_before_id)
      order by message.created_at desc, message.id desc
      limit 21
    ), page as (
      select * from candidates order by created_at desc, id desc limit 20
    )
    select jsonb_build_object(
      'reports', coalesce((
        select jsonb_agg(jsonb_build_object(
          'messageId', item.id,
          'message', message.body,
          'sentAt', item.created_at,
          'roomName', room.name,
          'senderLabel', public._etut_chat_label(message.sender_id),
          'reporterCount', (
            select count(*) from public.etut_chat_reports as report where report.message_id = item.id
          ),
          'review', case when item.decision is not null then jsonb_build_object(
            'decision', item.decision, 'reviewedAt', item.reviewed_at
          ) else null end
        ) order by item.created_at desc, item.id desc)
        from page as item
        join public.etut_chat_messages as message on message.id = item.id
        join public.etut_rooms as room on room.id = message.room_id
      ), '[]'::jsonb),
      'nextCursor', case when (select count(*) from candidates) > 20 then (
        select jsonb_build_object('createdAt', created_at, 'id', id)
        from page order by created_at, id limit 1
      ) else null end
    )
  );
end;
$$;

create function public.etut_admin_review_chat_report(p_message_id uuid, p_decision text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  administrator uuid := public._etut_require_admin();
  saved_review public.etut_chat_report_reviews%rowtype;
begin
  if p_decision is null or p_decision not in ('violation', 'no_action') then
    raise exception 'etut_invalid_report_review';
  end if;

  insert into public.etut_chat_report_reviews (message_id, decision, reviewer_id)
  select p_message_id, p_decision, administrator
  where exists (
    select 1 from public.etut_chat_reports as report where report.message_id = p_message_id
  )
  on conflict (message_id) do nothing
  returning * into saved_review;

  if not found then
    -- Keep the first decision and its audit fields on repeated or concurrent requests.
    select review.* into saved_review
    from public.etut_chat_report_reviews as review
    where review.message_id = p_message_id and exists (
      select 1 from public.etut_chat_reports as report where report.message_id = p_message_id
    );
    if not found then
      raise exception 'etut_message_not_found';
    end if;
  end if;

  return jsonb_build_object('decision', saved_review.decision, 'reviewedAt', saved_review.reviewed_at);
end;
$$;

revoke all on function public.etut_admin_list_chat_reports(text, timestamptz, uuid),
  public.etut_admin_review_chat_report(uuid, text)
from public, anon, authenticated;

grant execute on function public.etut_admin_list_chat_reports(text, timestamptz, uuid),
  public.etut_admin_review_chat_report(uuid, text)
to authenticated;

commit;
