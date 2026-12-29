-- Step 1 of 2: functions that replace anonymous reads of orders and order_tables.
--
-- Two parts of the app reach the database as `anon`: the public tracking page
-- (/track) and the super admin panel, which has its own session token instead of
-- a Supabase Auth login. Both read the tables through "anyone can read every
-- row" policies. These functions give each of them only what it needs.
--
-- This file only adds functions, so it is safe to apply before the updated app is
-- deployed. The open policies are dropped in 20261229110000, AFTER that deploy.

-- -----------------------------------------------------------------------------
-- Public tracking page
-- -----------------------------------------------------------------------------
-- Order form numbers are sequential, so assume anyone can look up any order.
-- Returned: only what the page shows. Left out: address, phone and WhatsApp
-- numbers, notes, sales person and internal ids. The customer name is shortened
-- to "Kamal P." style, enough for the customer to recognise their own order.
--
-- Returns NULL when there is no such order. `queue` is NULL unless it is pending.
CREATE OR REPLACE FUNCTION public.get_order_tracking(p_order_form_number text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT jsonb_build_object(
    'order_form_number', o.order_form_number,
    'status', o.status,
    'created_at', o.created_at,
    'delivery_date', o.delivery_date,
    'price', o.price,
    'customer_name', (
      SELECT string_agg(
               CASE WHEN w.n = 1 THEN w.word ELSE upper(left(w.word, 1)) || '.' END,
               ' ' ORDER BY w.n)
      FROM regexp_split_to_table(btrim(o.customer_name), '\s+') WITH ORDINALITY AS w(word, n)
      -- Some names have a phone number typed in after them.
      WHERE w.n = 1 OR w.word ~ '^[^0-9+]'
    ),
    'items', COALESCE((
      SELECT jsonb_agg(
               jsonb_build_object(
                 'size', t.size,
                 'colour', t.colour,
                 'quantity', t.quantity,
                 'price', t.price)
               ORDER BY t.created_at, t.id)
      FROM public.order_tables t
      WHERE t.order_id = o.id
    ), '[]'::jsonb),
    'queue', CASE WHEN o.status = 'pending' THEN (
      -- units_ahead includes this order's own units, as the page always did.
      SELECT jsonb_build_object(
        'position', count(*) FILTER (WHERE (p.created_at, p.id) <= (o.created_at, o.id)),
        'total', count(*),
        'units_ahead', COALESCE(sum(p.units) FILTER (WHERE (p.created_at, p.id) <= (o.created_at, o.id)), 0),
        'total_units', COALESCE(sum(p.units), 0))
      FROM (
        SELECT q.id, q.created_at,
               (SELECT COALESCE(sum(qt.quantity), 0)
                  FROM public.order_tables qt
                 WHERE qt.order_id = q.id) AS units
        FROM public.orders q
        WHERE q.status = 'pending'
      ) p
    ) END
  )
  FROM public.orders o
  WHERE o.order_form_number = btrim(p_order_form_number);
$$;

REVOKE EXECUTE ON FUNCTION public.get_order_tracking(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_order_tracking(text) TO anon, authenticated;

-- -----------------------------------------------------------------------------
-- Super admin panel
-- -----------------------------------------------------------------------------
-- Same pattern as super_admin_list_profiles: callable by anon, but it raises an
-- error unless the session token is valid.
CREATE OR REPLACE FUNCTION public.super_admin_list_orders(p_session_token text)
RETURNS SETOF public.orders
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.super_admin_get_session(p_session_token)) THEN
    RAISE EXCEPTION 'Invalid or expired super admin session' USING ERRCODE = '28000';
  END IF;
  RETURN QUERY SELECT * FROM public.orders;
END;
$$;

-- Units (sum of order_tables.quantity) per order. Orders with no items are absent.
CREATE OR REPLACE FUNCTION public.super_admin_order_units(p_session_token text, p_order_ids uuid[])
RETURNS TABLE(order_id uuid, units bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.super_admin_get_session(p_session_token)) THEN
    RAISE EXCEPTION 'Invalid or expired super admin session' USING ERRCODE = '28000';
  END IF;
  RETURN QUERY
    SELECT t.order_id, sum(t.quantity)
    FROM public.order_tables t
    WHERE t.order_id = ANY (p_order_ids)
    GROUP BY t.order_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.super_admin_list_orders(text) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION public.super_admin_order_units(text, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.super_admin_list_orders(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.super_admin_order_units(text, uuid[]) TO anon, authenticated;
