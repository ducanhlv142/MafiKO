-- Dedicated EMPTY test project only. Synthetic auth/ledger rows are rolled back; no real data.
do $test$
declare
    a uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    b uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    factor uuid := 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    ea text := jsonb_build_object('app','MafiKO-ProtectedBackup','version',1,'kdf','PBKDF2-SHA256','iterations',600000,'cipher','AES-256-GCM','salt','AAAAAAAAAAAAAAAAAAAAAA==','iv','AAAAAAAAAAAAAAAA','ciphertext',repeat('A',24))::text;
    eb text := jsonb_build_object('app','MafiKO-ProtectedBackup','version',1,'kdf','PBKDF2-SHA256','iterations',600000,'cipher','AES-256-GCM','salt','AAAAAAAAAAAAAAAAAAAAAA==','iv','AAAAAAAAAAAAAAAA','ciphertext',repeat('B',24))::text;
    m record;
    d text;
begin
    begin
        if exists(select 1 from auth.users) or exists(select 1 from auth.mfa_factors) or exists(select 1 from auth.sessions) or exists(select 1 from public.mafiko_ledgers) then raise exception 'Test project must be empty'; end if;
        insert into auth.users(id) values (a),(b);
        execute 'set local role authenticated';
        if current_user <> 'authenticated' then raise exception 'Role was not switched'; end if;
        perform set_config('request.jwt.claim.sub',a::text,true);
        perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false)::text,true);
        select * into m from public.mafiko_write_ledger(0,'',ea);
        if m.revision<>1 or m.digest<>encode(sha256(convert_to(ea,'UTF8')),'hex') then raise exception 'Initialize test failed'; end if;
        d:=m.digest;
        begin perform public.mafiko_write_ledger(0,'',eb); raise exception 'overwrite allowed'; exception when sqlstate 'PT409' then null; end;
        begin perform public.mafiko_write_ledger(1,repeat('0',64),eb); raise exception 'stale digest accepted'; exception when sqlstate 'PT409' then null; end;
        begin perform public.mafiko_write_ledger(1,d,'{"app":"MafiKO"}'); raise exception 'plaintext accepted'; exception when invalid_parameter_value then null; end;
        begin update public.mafiko_ledgers set revision=99; raise exception 'direct update allowed'; exception when insufficient_privilege then null; end;
        select * into m from public.mafiko_write_ledger(1,d,eb);
        if m.revision<>2 then raise exception 'CAS update failed'; end if;
        perform set_config('request.jwt.claim.sub',b::text,true);
        perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false)::text,true);
        if exists(select 1 from public.mafiko_ledgers) then raise exception 'cross-owner read allowed'; end if;
        begin perform public.mafiko_write_ledger(2,m.digest,ea); raise exception 'cross-owner update allowed'; exception when sqlstate 'PT409' then null; end;
        perform public.mafiko_write_ledger(0,'',ea);
        if (select count(*) from public.mafiko_ledgers)<>1 then raise exception 'ownership failed'; end if;
        perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',true)::text,true);
        if exists(select 1 from public.mafiko_ledgers) then raise exception 'anonymous read allowed'; end if;
        begin perform public.mafiko_write_ledger(0,'',ea); raise exception 'anonymous write allowed'; exception when insufficient_privilege then null; end;
        execute 'reset role';
        if (select count(*) from public.mafiko_ledgers)<>2 then raise exception 'rows missing'; end if;
        -- Hosted schema has real factor_type and required timestamps. This
        -- inert row is only for policy predicates, never an actual TOTP enrollment.
        insert into auth.mfa_factors(id,user_id,factor_type,status,created_at,updated_at)
            values(factor,a,'totp','unverified',now(),now());
        execute 'set local role authenticated';
        perform set_config('request.jwt.claim.sub',a::text,true);
        perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false,'aal','aal1')::text,true);
        if (select count(*) from public.mafiko_ledgers)<>1 then raise exception 'Unverified factor blocked AAL1'; end if;
        execute 'reset role';
        update auth.mfa_factors set status='verified',updated_at=now() where id=factor;
        execute 'set local role authenticated';
        if exists(select 1 from public.mafiko_ledgers) then raise exception 'AAL1 read bypass'; end if;
        begin perform public.mafiko_write_ledger(2,(select digest from public.mafiko_ledgers),ea); raise exception 'AAL1 write bypass'; exception when insufficient_privilege then null; end;
        begin perform mafiko_private.mafiko_write_ledger(0,'',ea); raise exception 'AAL1 private RPC bypass'; exception when insufficient_privilege then null; end;
        perform set_config('request.jwt.claims',jsonb_build_object('sub',a,'role','authenticated','is_anonymous',false,'aal','aal2')::text,true);
        if (select count(*) from public.mafiko_ledgers)<>1 then raise exception 'AAL2 read failed'; end if;
        select * into m from public.mafiko_write_ledger(2,(select digest from public.mafiko_ledgers),ea);
        if m.revision<>3 then raise exception 'AAL2 CAS failed'; end if;
        perform set_config('request.jwt.claim.sub',b::text,true);
        perform set_config('request.jwt.claims',jsonb_build_object('sub',b,'role','authenticated','is_anonymous',false,'aal','aal1')::text,true);
        if (select count(*) from public.mafiko_ledgers)<>1 or (select revision from public.mafiko_ledgers)<>1 then raise exception 'MFA owner isolation failed'; end if;
        execute 'reset role';
        raise exception using errcode='MZ001',message='Synthetic checks passed; rollback test data';
    exception when sqlstate 'MZ001' then
        raise notice 'Synthetic RLS, CAS, owner, payload, grants and MFA AAL tests passed; rolled back';
    end;
    if exists(select 1 from auth.users) or exists(select 1 from auth.mfa_factors) or exists(select 1 from auth.sessions) or exists(select 1 from public.mafiko_ledgers) then raise exception 'Synthetic rows were not rolled back'; end if;
end $test$;
