create table public.daily_reminder_deliveries (
  id uuid primary key default gen_random_uuid(),
  reminder_date date not null,
  user_id uuid not null references public.profiles(id) on delete cascade,
  channel text not null check (channel in ('push', 'email')),
  status text not null default 'claimed' check (status in ('claimed', 'sent', 'skipped', 'failed')),
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint daily_reminder_recipient_key unique (reminder_date, user_id, channel)
);

alter table public.daily_reminder_deliveries enable row level security;
revoke all on public.daily_reminder_deliveries from public, anon, authenticated;
grant select, update, delete on public.daily_reminder_deliveries to service_role;

alter table public.notification_log add column daily_reminder_id uuid
  references public.daily_reminder_deliveries(id) on delete set null;

-- Honor sends already made by the old dispatcher on the cutover day.
insert into public.daily_reminder_deliveries (reminder_date, user_id, channel, status, finished_at)
select (now() at time zone 'Asia/Kolkata')::date, nl.user_id, nl.channel, 'sent', max(nl.created_at)
from public.notification_log nl
where nl.user_id is not null and nl.status = 'sent' and nl.channel in ('push', 'email')
  and nl.created_at >= (date_trunc('day', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata')
group by nl.user_id, nl.channel
on conflict (reminder_date, user_id, channel) do nothing;

-- The ledger and each outgoing message use the same eligibility rules.
-- For recurring bills with several open cycles, show the oldest relevant one.
create function public.daily_reminder_items(
  p_day date,
  p_user_id uuid default null,
  p_channel text default null
) returns table (
  user_id uuid, channel text, email text, bill_id uuid,
  bill_name text, amount text, due_date date, status text
)
language sql stable
security definer set search_path = ''
as $$
  select distinct on (np.user_id, ch.name, b.id)
    np.user_id,
    ch.name,
    case when ch.name = 'email' then p.email end,
    b.id,
    b.title,
    case when b.amount_expected is not null then b.amount_expected::text || ' ' || b.currency end,
    coalesce(bo.due_date, bo.expected_payment_date, bo.generation_date),
    case
      when bo.due_date < p_day then 'overdue'
      when bo.due_date = p_day then 'due_today'
      when bo.expected_payment_date = p_day then 'expected_payment'
      when bo.generation_date = p_day then 'generated'
      else 'upcoming'
    end
  from public.bill_notification_preferences np
  join public.bills b on b.id = np.bill_id and b.is_active
  join public.bill_occurrences bo on bo.bill_id = b.id and bo.deleted_at is null
    and bo.state in ('upcoming', 'generated', 'expected_payment', 'due_today', 'overdue')
  join public.household_members hm on hm.household_id = b.household_id
    and hm.user_id = np.user_id and hm.status = 'active' and hm.role in ('admin', 'super_admin')
  join public.profiles p on p.id = np.user_id
  cross join lateral (
    values
      ('push', np.push_enabled and exists (
        select 1 from public.push_tokens pt where pt.user_id = np.user_id
      )),
      ('email', np.email_enabled and p.email_notifications_enabled and nullif(btrim(p.email), '') is not null)
  ) as ch(name, enabled)
  where ch.enabled
    and (p_user_id is null or np.user_id = p_user_id)
    and (p_channel is null or ch.name = p_channel)
    and exists (
      select 1
      from public.bill_reminder_rules r
      where r.bill_id = b.id and r.enabled and r.channel in ('both', ch.name)
        and (
          bo.due_date <= p_day
          or (case r.anchor
            when 'generation' then bo.generation_date
            when 'expected_payment' then bo.expected_payment_date
            else bo.due_date
          end) + r.offset_days = p_day
        )
    )
  order by np.user_id, ch.name, b.id, bo.due_date asc nulls last, bo.cycle_start, bo.id;
$$;

create function public.claim_daily_reminders()
returns table (id uuid, reminder_date date, user_id uuid, channel text)
language plpgsql
security definer set search_path = ''
as $$
declare
  v_local_now timestamp := now() at time zone 'Asia/Kolkata';
begin
  if v_local_now::time < time '09:00' then
    return;
  end if;

  -- The unique key also guards against overlapping dispatcher executions.
  return query
  insert into public.daily_reminder_deliveries as delivery (reminder_date, user_id, channel)
  select distinct v_local_now::date, item.user_id, item.channel
  from public.daily_reminder_items(v_local_now::date) item
  where not exists (
    select 1 from public.daily_reminder_deliveries d
    where d.reminder_date = v_local_now::date and d.user_id = item.user_id and d.channel = item.channel
  )
  order by item.user_id, item.channel
  limit 20
  on conflict on constraint daily_reminder_recipient_key do nothing
  returning delivery.id, delivery.reminder_date, delivery.user_id, delivery.channel;
end;
$$;

revoke all on function public.daily_reminder_items(date, uuid, text) from public, anon, authenticated;
revoke all on function public.claim_daily_reminders() from public, anon, authenticated;
grant execute on function public.daily_reminder_items(date, uuid, text) to service_role;
grant execute on function public.claim_daily_reminders() to service_role;

-- Keep the five-minute dispatcher schedule for failed invocations and
-- overflow. Retire the old rule-by-rule producer and disable old consumers.
select cron.unschedule(jobid) from cron.job where jobname = 'reminder-materializer';

update public.scheduled_reminders set status = 'cancelled' where status = 'pending';

create or replace function public.claim_pending_reminders()
returns table (
  id uuid, occurrence_id uuid, rule_id uuid, scheduled_for timestamptz,
  channel text, bill_id uuid, user_id uuid
)
language sql stable
security definer set search_path = ''
as $$
  select null::uuid, null::uuid, null::uuid, null::timestamptz,
    null::text, null::uuid, null::uuid
  where false;
$$;
