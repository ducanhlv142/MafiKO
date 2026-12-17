-- Keep the existing CAS implementation and its explicit caller checks, but
-- place privileged code outside schemas exposed by the Data API. Existing
-- REST clients continue to call the same invoker-only public RPC signature.
begin;
create schema mafiko_private;
revoke all on schema mafiko_private from public, anon, authenticated, service_role;
grant usage on schema mafiko_private to authenticated;
alter function public.mafiko_write_ledger(bigint,text,text) set schema mafiko_private;
revoke all on function mafiko_private.mafiko_write_ledger(bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function mafiko_private.mafiko_write_ledger(bigint,text,text) to authenticated;
create function public.mafiko_write_ledger(
    expected_revision bigint, expected_digest text, encrypted_envelope text
) returns table(revision bigint,digest text,updated_at timestamptz)
language sql security invoker set search_path = ''
as $$
    select * from mafiko_private.mafiko_write_ledger($1,$2,$3)
$$;
revoke all on function public.mafiko_write_ledger(bigint,text,text) from public, anon, authenticated, service_role;
grant execute on function public.mafiko_write_ledger(bigint,text,text) to authenticated;
-- No privileged application service key is needed. Project admins can still
-- manage the table directly as postgres via normal database administration.
revoke all on table public.mafiko_ledgers from service_role;
commit;
