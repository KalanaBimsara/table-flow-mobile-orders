import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.3";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// The roles the super admin panel offers for a new account.
const ALLOWED_ROLES = ['customer', 'manager', 'admin', 'delivery'];

const isText = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '';

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const { email, password, firstName, lastName, role, sessionToken } = await req.json();

    if (![email, password, firstName, lastName, role, sessionToken].every(isText)) {
      throw new Error('Missing required fields');
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
      { auth: { autoRefreshToken: false, persistSession: false } }
    );

    // Verify super admin session
    const { data: sessionData, error: sessionError } = await supabaseAdmin
      .rpc('super_admin_get_session', { p_session_token: sessionToken });

    if (sessionError || !sessionData || sessionData.length === 0) {
      throw new Error('Invalid or expired session');
    }

    const newEmail = email.trim();
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(newEmail)) {
      throw new Error('Invalid email address');
    }
    if (password.length < 6) {
      throw new Error('Password must be at least 6 characters');
    }
    if (!ALLOWED_ROLES.includes(role)) {
      throw new Error('Invalid role');
    }

    // Confirmed so the user can log in immediately. A database trigger creates
    // the profile from this; the role is set separately below.
    const first = firstName.trim();
    const last = lastName.trim();
    const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
      email: newEmail,
      password,
      email_confirm: true,
      user_metadata: { name: `${first} ${last}`, first_name: first, last_name: last },
    });

    if (createError) throw createError;

    // Sets the role on the profile and in the user metadata, which the app reads.
    const { error: roleError } = await supabaseAdmin.rpc('super_admin_update_profile', {
      p_session_token: sessionToken,
      p_user_id: created.user.id,
      p_role: role,
    });

    if (roleError) {
      console.error('Role error:', roleError);
      // Don't leave a half-made account behind: it would block a retry with the
      // same email. This only removes the account created just above.
      const { error: undoError } = await supabaseAdmin.auth.admin.deleteUser(created.user.id);
      if (undoError) {
        console.error('Undo error:', undoError);
        throw new Error('User created as a customer, but setting the role failed. Set it under System Users.');
      }
      throw new Error('Could not set the role, so the user was not created. Please try again.');
    }

    return new Response(
      JSON.stringify({ success: true, userId: created.user.id }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 200 }
    );
  } catch (error) {
    return new Response(
      JSON.stringify({ error: (error as Error).message }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});
