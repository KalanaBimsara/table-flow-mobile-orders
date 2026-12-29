-- Step 2 of 2: stop anonymous visitors reading every order.
--
-- Apply ONLY after 20261229100000 is live AND the app version that uses its
-- functions is deployed. Before that, /track and the super admin panel still
-- read these tables directly and would show no orders.
--
-- To undo, recreate the policies as they were:
--   CREATE POLICY "Allow public to read orders by order form number"
--     ON public.orders FOR SELECT TO anon USING (true);
--   CREATE POLICY "Allow public to read order_tables"
--     ON public.order_tables FOR SELECT TO anon USING (true);

DROP POLICY IF EXISTS "Allow public to read orders by order form number" ON public.orders;
DROP POLICY IF EXISTS "Allow public to read order_tables" ON public.order_tables;
