import { supabase } from '@/integrations/supabase/client';
import type { Database } from '@/integrations/supabase/types';

type Role = Database['public']['Enums']['user_role'];

/**
 * Sets a user's role from the super admin panel.
 *
 * New accounts always start as `customer`: the database ignores any role sent
 * with the sign-up request. The role is assigned here instead, by a database
 * function that checks the super admin session token.
 */
export async function assignUserRole(userId: string, role: Role): Promise<void> {
  const { error } = await supabase.rpc('super_admin_update_profile', {
    p_session_token: localStorage.getItem('super_admin_session') ?? '',
    p_user_id: userId,
    p_role: role,
  });
  if (error) throw error;
}
