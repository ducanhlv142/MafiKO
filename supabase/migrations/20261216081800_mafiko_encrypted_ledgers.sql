-- Module 28C: opt-in encrypted snapshot transport, not a finance command engine.
begin;
create table public.mafiko_ledgers (
    owner_id uuid primary key references auth.users(id) on delete cascade,
    revision bigint not null check (revision between 1 and 9007199254740991),
    envelope text not null check (octet_length(envelope) between 1 and 4194304),
    digest text not null check (digest ~ '^[a-f0-9]{64}$'),
    updated_at timestamptz not null default now()
);
alter table public.mafiko_ledgers enable row level security;
revoke all on table public.mafiko_ledgers from public, anon, authenticated;
grant select on table public.mafiko_ledgers to authenticated;
create policy mafiko_read_own on public.mafiko_ledgers for select to authenticated
using (owner_id = (select auth.uid()) and coalesce((select auth.jwt())->>'is_anonymous','false') <> 'true');

-- No client table writes. The only mutation RPC derives its owner from the
-- verified request identity and compares both revision and ciphertext digest.
create function public.mafiko_write_ledger(
    expected_revision bigint, expected_digest text, encrypted_envelope text
) returns table(revision bigint,digest text,updated_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
    caller uuid := auth.uid();
    e jsonb;
    h text;
begin
    if caller is null or coalesce(auth.jwt()->>'is_anonymous','false') = 'true' then
        raise exception using errcode='42501', message='ACCOUNT_REQUIRED';
    end if;
    if expected_revision is null or expected_revision < 0 or expected_revision >= 9007199254740991
       or expected_digest is null
       or (expected_revision = 0 and expected_digest <> '')
       or (expected_revision > 0 and expected_digest !~ '^[a-f0-9]{64}$') then
        raise exception using errcode='22023', message='INVALID_REVISION';
    end if;
    if encrypted_envelope is null or octet_length(encrypted_envelope) not between 1 and 4194304 then
        raise exception using errcode='22023', message='ENVELOPE_SIZE';
    end if;
    begin
        e := encrypted_envelope::jsonb;
    exception when invalid_text_representation then
        raise exception using errcode='22023', message='ENVELOPE_INVALID';
    end;
    if jsonb_typeof(e) is distinct from 'object' then
        raise exception using errcode='22023', message='ENVELOPE_INVALID';
    end if;
    if (select count(*) from jsonb_object_keys(e)) <> 8
       or not (e ?& array['app','version','kdf','iterations','cipher','salt','iv','ciphertext'])
       or e->'app' is distinct from '"MafiKO-ProtectedBackup"'::jsonb
       or e->'version' is distinct from '1'::jsonb
       or e->'kdf' is distinct from '"PBKDF2-SHA256"'::jsonb
       or e->'iterations' is distinct from '600000'::jsonb
       or e->'cipher' is distinct from '"AES-256-GCM"'::jsonb
       or jsonb_typeof(e->'salt') is distinct from 'string'
       or jsonb_typeof(e->'iv') is distinct from 'string'
       or jsonb_typeof(e->'ciphertext') is distinct from 'string'
       or e->>'salt' !~ '^[A-Za-z0-9+/]{22}==$'
       or e->>'iv' !~ '^[A-Za-z0-9+/]{16}$'
       or length(e->>'ciphertext') < 24
       or length(e->>'ciphertext') % 4 <> 0
       or e->>'ciphertext' !~ '^[A-Za-z0-9+/]+={0,2}$' then
        raise exception using errcode='22023', message='ENVELOPE_INVALID';
    end if;
    h := encode(sha256(convert_to(encrypted_envelope,'UTF8')),'hex');
    if expected_revision = 0 then
        return query insert into public.mafiko_ledgers as l(owner_id,revision,envelope,digest,updated_at)
            values(caller,1,encrypted_envelope,h,clock_timestamp())
            on conflict(owner_id) do nothing
            returning l.revision,l.digest,l.updated_at;
    else
        return query update public.mafiko_ledgers as l
            set revision=l.revision+1,envelope=encrypted_envelope,digest=h,updated_at=clock_timestamp()
            where l.owner_id=caller and l.revision=expected_revision and l.digest=expected_digest
            returning l.revision,l.digest,l.updated_at;
    end if;
    if not found then
        raise exception using errcode='PT409', message='LEDGER_CONFLICT';
    end if;
end;
$$;
revoke all on function public.mafiko_write_ledger(bigint,text,text) from public, anon, authenticated;
grant execute on function public.mafiko_write_ledger(bigint,text,text) to authenticated;
commit;
