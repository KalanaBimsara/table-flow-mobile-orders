import { supabase } from '@/integrations/supabase/client';

// The super admin panel has no Supabase Auth login, so it reaches the database as
// an anonymous visitor and can't read `orders` directly. These go through database
// functions that check its session token first.
const sessionToken = () => localStorage.getItem('super_admin_session') ?? '';

/** All orders, as a query that can be filtered, sorted and paged like a table. */
export const superAdminOrders = () =>
  supabase.rpc('super_admin_list_orders', { p_session_token: sessionToken() });

const CHUNK_SIZE = 500; // under the API's 1000-row response limit

/** Units (sum of item quantities) per order id. Orders with no items are absent. */
export async function fetchSuperAdminOrderUnits(orderIds: string[]): Promise<Map<string, number>> {
  const chunks: string[][] = [];
  for (let i = 0; i < orderIds.length; i += CHUNK_SIZE) chunks.push(orderIds.slice(i, i + CHUNK_SIZE));

  const results = await Promise.all(
    chunks.map(ids =>
      supabase.rpc('super_admin_order_units', { p_session_token: sessionToken(), p_order_ids: ids })
    )
  );
  const units = new Map<string, number>();
  for (const { data, error } of results) {
    if (error) throw error;
    for (const row of data) units.set(row.order_id, row.units);
  }
  return units;
}
