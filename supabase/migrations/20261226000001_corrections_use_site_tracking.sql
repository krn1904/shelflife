-- Correcting a closed delivery follows the site's own tracking setting, not only the catalogue's.
--
-- A site can date a product the catalogue checks by eye. The function read only the catalogue,
-- so it left that stock alone: correcting 6 to 5 kept 6 on the expiry board.
-- Only the v_mode lookup changes; the rest is as in 20261006000001_delivery_corrections.sql.

create or replace function public.correct_delivery_line(
  p_line_id uuid,
  p_qty_docketed integer,
  p_qty_received integer,
  p_batches jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line public.delivery_lines%rowtype;
  v_delivery public.deliveries%rowtype;
  v_mode public.tracking_mode;
  v_batch public.stock_batches%rowtype;
  v_wanted jsonb;
  v_qty integer;
  v_date date;
  v_used integer;
  v_remaining integer;
  v_dated integer := 0;
  v_before jsonb;
begin
  select * into v_line from public.delivery_lines where id = p_line_id for update;
  if not found then
    raise exception 'that line no longer exists' using errcode = 'no_data_found';
  end if;
  select * into v_delivery from public.deliveries where id = v_line.delivery_id for update;

  -- Lock the organisation so an archive cannot land in the middle of the correction.
  if (select status from public.orgs where id = v_delivery.org_id for update) is distinct from 'active'::public.org_status then
    raise exception 'organisation is archived or missing' using errcode = 'check_violation';
  end if;
  if not public.can_correct_site(v_delivery.site_id) then
    raise exception 'not permitted to correct this delivery' using errcode = 'insufficient_privilege';
  end if;
  if v_delivery.status <> 'closed' then
    raise exception 'staff are still receiving this delivery' using errcode = 'check_violation';
  end if;

  if p_qty_docketed is null or p_qty_received is null
     or p_qty_docketed not between 0 and 9999 or p_qty_received not between 0 and 9999 then
    raise exception 'quantities must be between 0 and 9999' using errcode = 'check_violation';
  end if;
  if p_batches is null or jsonb_typeof(p_batches) <> 'array' then
    raise exception 'batches must be a JSON array' using errcode = 'invalid_parameter_value';
  end if;

  -- The site's own tracking setting wins over the catalogue's. Stock still on the expiry board
  -- keeps its dates whatever the setting says now, so the count and the board stay together.
  select case
    when exists (select 1 from public.stock_batches b where b.delivery_line_id = v_line.id and b.status = 'active')
      then 'batch'
    else coalesce(sp.tracking_mode_override, p.tracking_mode)
  end into v_mode
  from public.products p
  left join public.site_products sp on sp.product_id = p.id and sp.site_id = v_delivery.site_id
  where p.id = v_line.product_id;
  if v_mode <> 'batch' and jsonb_array_length(p_batches) > 0 then
    raise exception 'this product is not tracked by expiry date' using errcode = 'check_violation';
  end if;

  for v_wanted in select * from jsonb_array_elements(p_batches) loop
    v_qty := (v_wanted->>'qty')::integer;
    v_date := (v_wanted->>'expiry_date')::date;
    if v_qty is null or v_qty <= 0 or v_date is null then
      raise exception 'every date needs a quantity above 0' using errcode = 'check_violation';
    end if;
    if v_wanted->>'id' is not null and not exists (
      select 1 from public.stock_batches
      where id = (v_wanted->>'id')::uuid and delivery_line_id = v_line.id
    ) then
      raise exception 'that stock is not from this line' using errcode = 'check_violation';
    end if;
    v_dated := v_dated + v_qty;
  end loop;
  if v_dated > p_qty_received then
    raise exception 'the dates add up to % but only % arrived', v_dated, p_qty_received
      using errcode = 'check_violation';
  end if;

  select jsonb_build_object(
    'qty_docketed', v_line.qty_docketed,
    'qty_received', v_line.qty_received,
    'batches', coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'expiry_date', b.expiry_date, 'qty', b.qty_received)), '[]'::jsonb)
  ) into v_before
  from public.stock_batches b where b.delivery_line_id = v_line.id;

  -- Existing stock: updated when listed, removed when not. A product no longer dated keeps
  -- the batches it had, already off the board (review_docket_product closed them out).
  for v_batch in
    select * from public.stock_batches
    where delivery_line_id = v_line.id and v_mode = 'batch'
    order by id for update
  loop
    select elem into v_wanted
    from jsonb_array_elements(p_batches) elem
    where (elem->>'id')::uuid = v_batch.id;

    v_used := v_batch.qty_received - v_batch.qty_remaining;

    if v_wanted is null then
      if v_used > 0 or exists (select 1 from public.waste_events where batch_id = v_batch.id) then
        raise exception '% of the stock dated % has already left the shelf, so it cannot be removed',
          v_used, v_batch.expiry_date using errcode = 'check_violation';
      end if;
      delete from public.stock_batches where id = v_batch.id;
      continue;
    end if;

    v_qty := (v_wanted->>'qty')::integer;
    v_date := (v_wanted->>'expiry_date')::date;
    if v_qty < v_used then
      raise exception '% of the stock dated % has already left the shelf', v_used, v_batch.expiry_date
        using errcode = 'check_violation';
    end if;

    -- Pulled or sold through means staff said the shelf is empty: it stays empty whatever the count.
    v_remaining := case when v_batch.status = 'active' then v_qty - v_used else 0 end;

    if v_qty <> v_batch.qty_received or v_date is distinct from v_batch.expiry_date then
      update public.stock_batches
      set qty_received = v_qty,
          qty_remaining = v_remaining,
          expiry_date = v_date,
          expiry_source = case when v_date is distinct from v_batch.expiry_date
                               then 'manual'::public.expiry_source else expiry_source end,
          status = v_batch.status
      where id = v_batch.id;
      -- The open reminder was planned from the old figures; tonight's run plans it afresh.
      delete from public.expiry_actions where batch_id = v_batch.id and state = 'open';
    end if;
  end loop;

  -- New dates. created_at is the arrival day the expiry engine counts from, so it is the
  -- delivery's, not today's.
  insert into public.stock_batches
    (org_id, site_id, product_id, delivery_line_id, expiry_date, expiry_source,
     qty_received, qty_remaining, created_at)
  select v_delivery.org_id, v_delivery.site_id, v_line.product_id, v_line.id,
         (elem->>'expiry_date')::date, 'manual', (elem->>'qty')::integer, (elem->>'qty')::integer,
         coalesce(v_delivery.closed_at, v_delivery.created_at)
  from jsonb_array_elements(p_batches) elem
  where elem->>'id' is null;

  if p_qty_docketed = 0 and p_qty_received = 0 then
    if exists (select 1 from public.stock_batches where delivery_line_id = v_line.id) then
      raise exception 'stock from this line has already left the shelf, so the line stays'
        using errcode = 'check_violation';
    end if;
    delete from public.delivery_lines where id = v_line.id;
  else
    update public.delivery_lines
    set staff_qty_docketed = coalesce(staff_qty_docketed, qty_docketed),
        staff_qty_received = coalesce(staff_qty_received, qty_received),
        qty_docketed = p_qty_docketed,
        qty_received = p_qty_received,
        corrected_at = now(),
        corrected_by = (select auth.uid())
    where id = v_line.id;
  end if;

  insert into public.audit_log (actor_id, action, org_id, site_id, subject_type, subject_id, detail)
  values ((select auth.uid()), 'delivery.line_corrected', v_delivery.org_id, v_delivery.site_id,
          'delivery_line', v_line.id,
          jsonb_build_object(
            'delivery_id', v_delivery.id,
            'product_id', v_line.product_id,
            'before', v_before,
            'after', jsonb_build_object('qty_docketed', p_qty_docketed, 'qty_received', p_qty_received,
                                        'batches', p_batches)));

  return v_delivery.id;
end;
$$;
