-- Stops people giving themselves a role.
--
-- Before this, a visitor could become admin in two ways:
--   1. handle_new_user() copied `role` from the sign-up metadata, which is
--      chosen by whoever sends the sign-up request.
--   2. The profiles INSERT/UPDATE policies limit the row but not the columns,
--      so a signed-in user could set their own role or can_view_all_orders.
--
-- DEPLOY ORDER: publish the app version that sets staff roles through
-- super_admin_update_profile() first, then apply this. With the older app,
-- staff accounts made in the super admin panel would stay `customer`.
--
-- Existing accounts are not changed.

-- 1. Every new account starts as customer, whatever the sign-up metadata says.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, name, email, role)
  VALUES (
    new.id,
    COALESCE(
      NULLIF(new.raw_user_meta_data->>'name', ''),
      NULLIF(trim(concat_ws(' ', new.raw_user_meta_data->>'first_name', new.raw_user_meta_data->>'last_name')), '')
    ),
    new.email,
    'customer'
  )
  ON CONFLICT (id) DO UPDATE SET
    name = COALESCE(excluded.name, public.profiles.name),
    email = excluded.email;
  RETURN new;
END;
$$;

-- 2. Only an admin can set role or can_view_all_orders through the API.
--
-- SECURITY INVOKER on purpose: current_user must be the role that runs the
-- statement. Direct API calls run as anon or authenticated. The SECURITY
-- DEFINER functions (handle_new_user, super_admin_update_profile), the service
-- role and the SQL editor run as other roles and are let through.
-- auth.uid() is no use for spotting the super admin panel: right after it
-- creates an account, its browser is signed in as that new user.
CREATE OR REPLACE FUNCTION public.guard_profile_privileges()
RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = ''
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN new;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF new.role IS NOT DISTINCT FROM 'customer'::public.user_role
       AND NOT new.can_view_all_orders THEN
      RETURN new;
    END IF;
  ELSIF new.role IS NOT DISTINCT FROM old.role
        AND new.can_view_all_orders IS NOT DISTINCT FROM old.can_view_all_orders THEN
    RETURN new;
  END IF;

  IF current_user = 'authenticated' AND public.get_current_user_role() = 'admin' THEN
    RETURN new;
  END IF;

  RAISE EXCEPTION 'Only an admin can change role or can_view_all_orders'
    USING ERRCODE = '42501';
END;
$$;

REVOKE EXECUTE ON FUNCTION public.guard_profile_privileges() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS guard_profile_privileges ON public.profiles;
CREATE TRIGGER guard_profile_privileges
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profile_privileges();
