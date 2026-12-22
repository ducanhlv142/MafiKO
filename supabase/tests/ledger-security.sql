-- Run as database admin in disposable test DB, after applying migration.
\set ON_ERROR_STOP on
-- Real SQL permission checks with simulated verified JWT claims.
create function public.test_envelope(marker text) returns text language sql immutable as $$
select jsonb_build_object('app','MafiKO-ProtectedBackup','version',1,'kdf','PBKDF2-SHA256','iterations',600000,'cipher','AES-256-GCM','salt','AAAAAAAAAAAAAAAAAAAAAA==','iv','AAAAAAAAAAAAAAAA','ciphertext',repeat(marker,24))::text
$$;
do $$
begin
    if has_table_privilege('anon','public.mafiko_ledgers','select') or has_function_privilege('anon','public.mafiko_write_ledger(bigint,text,text)','execute') then raise exception 'anon grant'; end if;
    if (select prosecdef from pg_proc where oid='public.mafiko_write_ledger(bigint,text,text)'::regprocedure) then raise exception 'public definer'; end if;
    if not (select prosecdef from pg_proc where oid='mafiko_private.mafiko_write_ledger(bigint,text,text)'::regprocedure) then raise exception 'private CAS privilege'; end if;
    if has_schema_privilege('anon','mafiko_private','usage') or has_function_privilege('anon','mafiko_private.mafiko_write_ledger(bigint,text,text)','execute') then raise exception 'private anon grant'; end if;
    if has_function_privilege('service_role','public.mafiko_write_ledger(bigint,text,text)','execute') then raise exception 'service RPC grant'; end if;
    if has_table_privilege('authenticated','public.mafiko_ledgers','insert') or has_table_privilege('authenticated','public.mafiko_ledgers','update') or has_table_privilege('authenticated','public.mafiko_ledgers','delete') then raise exception 'direct write grant'; end if;
end $$;
set role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"is_anonymous":false}',false);
do $$
declare m record; d text;
begin
    if (select count(*) from public.mafiko_ledgers) <> 0 then raise exception 'not empty'; end if;
    select * into m from public.mafiko_write_ledger(0,'',public.test_envelope('A'));
    if m.revision <> 1 or m.digest is distinct from encode(sha256(convert_to(public.test_envelope('A'),'UTF8')),'hex') then raise exception 'bad initialize'; end if;
    d:=m.digest;
    begin perform public.mafiko_write_ledger(0,'',public.test_envelope('B')); raise exception 'overwrite'; exception when sqlstate 'PT409' then null; end;
    begin perform public.mafiko_write_ledger(1,repeat('0',64),public.test_envelope('B')); raise exception 'bad digest accepted'; exception when sqlstate 'PT409' then null; end;
    begin perform public.mafiko_write_ledger(1,d,'{"app":"MafiKO","accounts":[]}'); raise exception 'plaintext accepted'; exception when invalid_parameter_value then null; end;
    begin perform public.mafiko_write_ledger(1,d,repeat('A',4194305)); raise exception 'oversize accepted'; exception when invalid_parameter_value then null; end;
    begin update public.mafiko_ledgers set revision=99; raise exception 'direct update'; exception when insufficient_privilege then null; end;
    select * into m from public.mafiko_write_ledger(1,d,public.test_envelope('B'));
    if m.revision<>2 then raise exception 'bad revision'; end if;
    begin perform public.mafiko_write_ledger(1,d,public.test_envelope('C')); raise exception 'stale accepted'; exception when sqlstate 'PT409' then null; end;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
do $$
begin
    if (select count(*) from public.mafiko_ledgers)<>0 then raise exception 'cross owner read'; end if;
    begin perform public.mafiko_write_ledger(2,encode(sha256(convert_to(public.test_envelope('B'),'UTF8')),'hex'),public.test_envelope('C')); raise exception 'cross owner write'; exception when sqlstate 'PT409' then null; end;
    perform public.mafiko_write_ledger(0,'',public.test_envelope('C'));
    if (select count(*) from public.mafiko_ledgers)<>1 or (select revision from public.mafiko_ledgers)<>1 then raise exception 'owner isolation'; end if;
end $$;
select set_config('request.jwt.claims','{"is_anonymous":true}',false);
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>0 then raise exception 'anonymous identity read'; end if;
    begin perform public.mafiko_write_ledger(0,'',public.test_envelope('A')); raise exception 'anonymous identity write'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{}',false);
select set_config('request.jwt.claim.sub','',false);
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>0 then raise exception 'null identity read'; end if;
    begin perform public.mafiko_write_ledger(0,'',public.test_envelope('A')); raise exception 'null identity write'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>2 then raise exception 'lost rows'; end if;
    if (select revision from public.mafiko_ledgers where owner_id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')<>2 then raise exception 'lost revision'; end if;
end $$;
\echo PostgreSQL RLS and CAS smoke PASS

-- MFA opt-in: unverified factor does not block AAL1. Verified factor blocks AAL1,
-- missing AAL, direct private RPC and public RPC. AAL2 keeps owner isolation.
insert into auth.mfa_factors values ('cccccccc-cccc-4ccc-8ccc-cccccccccccc','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa','unverified');
set role authenticated;
select set_config('request.jwt.claim.sub','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',false);
select set_config('request.jwt.claims','{"aal":"aal1"}',false);
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>1 then raise exception 'unverified factor blocked'; end if;
end $$;
reset role;
update auth.mfa_factors set status='verified';
set role authenticated;
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>0 then raise exception 'AAL1 read bypass'; end if;
    begin perform public.mafiko_write_ledger(0,'',public.test_envelope('A')); raise exception 'AAL1 public RPC bypass'; exception when insufficient_privilege then null; end;
    begin perform mafiko_private.mafiko_write_ledger(0,'',public.test_envelope('A')); raise exception 'AAL1 private RPC bypass'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{}',false);
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>0 then raise exception 'missing AAL bypass'; end if;
    begin perform public.mafiko_write_ledger(0,'',public.test_envelope('A')); raise exception 'missing AAL write'; exception when insufficient_privilege then null; end;
end $$;
select set_config('request.jwt.claims','{"aal":"aal2"}',false);
do $$ declare m record; begin
    if (select count(*) from public.mafiko_ledgers)<>1 then raise exception 'AAL2 read blocked'; end if;
    select * into m from public.mafiko_write_ledger(2, (select digest from public.mafiko_ledgers),public.test_envelope('D'));
    if m.revision<>3 then raise exception 'AAL2 write blocked'; end if;
end $$;
select set_config('request.jwt.claim.sub','bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',false);
select set_config('request.jwt.claims','{"aal":"aal1"}',false);
do $$ begin
    if (select count(*) from public.mafiko_ledgers)<>1 or (select revision from public.mafiko_ledgers)<>1 then raise exception 'non-enrolled user blocked or owner bypass'; end if;
end $$;
reset role;
\echo PostgreSQL cloud MFA enforcement PASS
