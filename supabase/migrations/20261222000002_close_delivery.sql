-- Closing a delivery writes its lines, its stock and its status together.
--
-- The app used to do this in separate requests. When a later one failed, the stock already
-- written stayed, and closing again added it a second time.

-- p_lines:   [{ product_id, qty_docketed, qty_received, unit_cost }], one per product.
-- p_batches: [{ product_id, expiry_date, expiry_source, qty }], for the products in p_lines.
-- Security invoker, so the caller's own row level security decides what they may close.
create or replace function public.close_delivery(
  p_delivery_id uuid,
  p_docket_number text,
  p_lines jsonb,
  p_batches jsonb
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_delivery public.deliveries%rowtype;
begin
  -- Locked, so a second tap waits here and then finds the delivery closed.
  select * into v_delivery from public.deliveries where id = p_delivery_id for update;
  if not found then
    raise exception 'delivery not found' using errcode = 'no_data_found';
  end if;
  if v_delivery.status = 'closed' then
    raise exception 'delivery is already closed' using errcode = 'object_not_in_prerequisite_state';
  end if;

  delete from public.delivery_lines where delivery_id = v_delivery.id;

  insert into public.delivery_lines (org_id, delivery_id, product_id, qty_docketed, qty_received, unit_cost)
  select v_delivery.org_id, v_delivery.id, l.product_id, l.qty_docketed, l.qty_received, l.unit_cost
  from jsonb_to_recordset(p_lines)
    as l(product_id uuid, qty_docketed integer, qty_received integer, unit_cost numeric);

  insert into public.stock_batches
    (org_id, site_id, product_id, delivery_line_id, expiry_date, expiry_source, qty_received, qty_remaining)
  select v_delivery.org_id, v_delivery.site_id, b.product_id, l.id, b.expiry_date, b.expiry_source, b.qty, b.qty
  from jsonb_to_recordset(p_batches)
    as b(product_id uuid, expiry_date date, expiry_source public.expiry_source, qty integer)
  join public.delivery_lines l on l.delivery_id = v_delivery.id and l.product_id = b.product_id;

  update public.deliveries
  set status = 'closed', docket_number = p_docket_number, closed_at = now()
  where id = v_delivery.id;
end;
$$;

revoke execute on function public.close_delivery(uuid, text, jsonb, jsonb) from public, anon;
grant execute on function public.close_delivery(uuid, text, jsonb, jsonb) to authenticated;
