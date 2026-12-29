import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/integrations/supabase/client';

type NewUser = {
  firstName: string;
  lastName: string;
  email: string;
  password: string;
  role: 'customer' | 'manager' | 'admin' | 'delivery';
};

/**
 * Creates an account from the super admin panel.
 *
 * This goes through an edge function instead of `supabase.auth.signUp`, so it
 * works with public sign-up turned off and does not sign this browser in as
 * the new user. The function checks the super admin session token.
 */
export async function createUserAsSuperAdmin(user: NewUser): Promise<void> {
  const { error } = await supabase.functions.invoke('super-admin-create-user', {
    body: {
      email: user.email,
      password: user.password,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      sessionToken: localStorage.getItem('super_admin_session'),
    },
  });

  if (error instanceof FunctionsHttpError) {
    // error.message only says "non-2xx status code"; the reason is in the body.
    const body = await error.context.json().catch(() => null);
    throw new Error(body?.error || 'Failed to create user');
  }
  if (error) throw error;
}
