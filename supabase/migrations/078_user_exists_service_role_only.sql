-- Migration: 078_user_exists_service_role_only
-- Description: Stop anonymous bulk email enumeration through user_exists.
--
-- 071 granted user_exists to anon so the forgot-password screens could say
-- "No account found". Anyone could call the RPC directly, with no captcha or
-- rate limit, and test any list of emails. The same message is now returned
-- by the turnstile-guard "recover" action, only after its captcha check and
-- its per-IP rate limit (5 per 15 minutes) pass. The UX is unchanged.

revoke execute on function public.user_exists(text) from public;
revoke execute on function public.user_exists(text) from anon;
revoke execute on function public.user_exists(text) from authenticated;
grant execute on function public.user_exists(text) to service_role;
