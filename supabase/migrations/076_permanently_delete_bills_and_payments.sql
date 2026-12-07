-- Older mobile and web builds delete bills by marking them inactive.
create function public.delete_deactivated_bill()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  delete from public.bills where id = new.id;
  return null;
end;
$$;

create trigger delete_deactivated_bill
after update of is_active on public.bills
for each row
when (old.is_active and not new.is_active)
execute function public.delete_deactivated_bill();

-- Lock the bill before the occurrence to match the recurrence engine.
create or replace function public.delete_occurrence_transaction(
  p_occurrence_id uuid,
  p_anchor_action text,
  p_custom_anchor date
) returns void
language plpgsql
security definer set search_path = ''
as $$
declare
  v_occ public.bill_occurrences%rowtype;
  v_bill public.bills%rowtype;
  v_new_anchor date;
  v_prev_paid_at timestamptz;
begin
  select b.* into v_bill
  from public.bills b
  join public.bill_occurrences bo on bo.bill_id = b.id
  where bo.id = p_occurrence_id
  for update of b;

  if not found then
    return;
  end if;

  if not public.is_household_editor(v_bill.household_id) then
    raise exception 'Not authorized to delete this transaction';
  end if;

  select * into v_occ
  from public.bill_occurrences
  where id = p_occurrence_id and bill_id = v_bill.id
  for update;

  if not found then
    return;
  end if;
  if v_occ.deleted_at is not null or v_occ.state <> 'paid' then
    raise exception 'Occurrence not found or not paid';
  end if;

  if v_bill.behavior_type in ('prepaid_validity', 'wallet_balance') then
    if p_anchor_action = 'revert' then
      select paid_at into v_prev_paid_at
      from public.bill_occurrences
      where bill_id = v_bill.id and state = 'paid'
        and deleted_at is null and id <> p_occurrence_id
      order by cycle_start desc
      limit 1;

      v_new_anchor := least(
        current_date,
        greatest(
          v_bill.created_at::date,
          coalesce(
            (v_prev_paid_at at time zone 'UTC')::date,
            (v_occ.paid_at at time zone 'UTC')::date,
            v_bill.created_at::date
          )
        )
      );
    elsif p_anchor_action = 'custom' and p_custom_anchor is not null then
      if p_custom_anchor < v_bill.created_at::date then
        raise exception 'Custom anchor date must be on or after bill creation date (%)', v_bill.created_at::date;
      end if;
      if p_custom_anchor > current_date then
        raise exception 'Custom anchor date cannot be in the future';
      end if;
      v_new_anchor := p_custom_anchor;
    end if;

    if v_new_anchor is not null then
      update public.bills
      set anchor_date = v_new_anchor, updated_at = now()
      where id = v_bill.id;
    end if;
  end if;

  -- Cascades remove this payment's queued reminders. The rebuild can create
  -- a fresh unpaid occurrence with its own ID when the cycle is still due.
  delete from public.bill_occurrences where id = p_occurrence_id;
  perform public.generate_next_occurrence(v_bill.id, true);
end;
$$;

-- Bills only become inactive through Delete Bill. Deleted paid rows are
-- payment history. The recurrence engine also soft-deletes unpaid rows.
delete from public.bills where not is_active;
delete from public.bill_occurrences where deleted_at is not null and state = 'paid';

-- A cycle rebuilt by the old payment deletion RPC could revive the row
-- as unpaid while leaving the old transaction fields attached.
update public.bill_occurrences
set paid_at = null, paid_amount = null, payment_notes = null, receipt_path = null
where state in ('upcoming', 'generated', 'expected_payment', 'due_today', 'overdue')
  and (paid_at is not null or paid_amount is not null or payment_notes is not null or receipt_path is not null);
