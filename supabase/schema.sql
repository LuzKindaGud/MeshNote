create table if not exists public.sync_mailbox (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null,
  auth_token_hash text not null default '',
  sender_id text not null,
  iv text not null,
  ciphertext text not null,
  created_at timestamptz not null default now()
);

alter table public.sync_mailbox
  add column if not exists auth_token_hash text not null default '';

create index if not exists idx_sync_mailbox_room_created
  on public.sync_mailbox (room_hash, created_at asc);

create index if not exists idx_sync_mailbox_room_auth_created
  on public.sync_mailbox (room_hash, auth_token_hash, created_at asc);

alter table public.sync_mailbox enable row level security;

-- Drop legacy wide-open anon policies
drop policy if exists "Allow anon select mailbox" on public.sync_mailbox;
drop policy if exists "Allow anon insert mailbox" on public.sync_mailbox;
drop policy if exists "Allow anon delete mailbox" on public.sync_mailbox;

-- Revoke all direct table access so clients must use scoped SECURITY DEFINER RPCs
revoke all on table public.sync_mailbox from anon, authenticated;

create or replace function public.mailbox_push(
  p_room_hash text,
  p_auth_token text,
  p_sender_id text,
  p_iv text,
  p_ciphertext text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token_hash text;
  v_pending_count integer;
  v_row_id uuid;
begin
  if p_room_hash is null or char_length(p_room_hash) <> 64 then
    raise exception 'Invalid room_hash';
  end if;
  if p_auth_token is null or char_length(p_auth_token) <> 64 then
    raise exception 'Invalid auth_token';
  end if;
  if p_sender_id is null or char_length(p_sender_id) < 1 or char_length(p_sender_id) > 128 then
    raise exception 'Invalid sender_id';
  end if;
  if p_iv is null or char_length(p_iv) < 1 or char_length(p_iv) > 64 then
    raise exception 'Invalid iv';
  end if;
  if p_ciphertext is null or char_length(p_ciphertext) < 1 or char_length(p_ciphertext) > 500000 then
    raise exception 'Invalid ciphertext';
  end if;

  v_token_hash := encode(sha256(convert_to(p_auth_token, 'UTF8')), 'hex');

  -- Purge expired rows for this authenticated room (7-day TTL)
  delete from public.sync_mailbox
  where room_hash = p_room_hash
    and auth_token_hash = v_token_hash
    and created_at < now() - interval '7 days';

  select count(*)::integer
    into v_pending_count
  from public.sync_mailbox
  where room_hash = p_room_hash
    and auth_token_hash = v_token_hash;

  if v_pending_count >= 100 then
    raise exception 'Mailbox quota exceeded (max 100 pending rows per room)';
  end if;

  insert into public.sync_mailbox (
    room_hash,
    auth_token_hash,
    sender_id,
    iv,
    ciphertext
  )
  values (
    p_room_hash,
    v_token_hash,
    p_sender_id,
    p_iv,
    p_ciphertext
  )
  returning id into v_row_id;

  return v_row_id;
end;
$$;

create or replace function public.mailbox_pull(
  p_room_hash text,
  p_auth_token text,
  p_receiver_id text
)
returns table (
  id uuid,
  sender_id text,
  iv text,
  ciphertext text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token_hash text;
begin
  if p_room_hash is null or char_length(p_room_hash) <> 64 then
    raise exception 'Invalid room_hash';
  end if;
  if p_auth_token is null or char_length(p_auth_token) <> 64 then
    raise exception 'Invalid auth_token';
  end if;
  if p_receiver_id is null or char_length(p_receiver_id) < 1 or char_length(p_receiver_id) > 128 then
    raise exception 'Invalid receiver_id';
  end if;

  v_token_hash := encode(sha256(convert_to(p_auth_token, 'UTF8')), 'hex');

  return query
  select m.id, m.sender_id, m.iv, m.ciphertext, m.created_at
  from public.sync_mailbox m
  where m.room_hash = p_room_hash
    and m.auth_token_hash = v_token_hash
    and m.sender_id <> p_receiver_id
    and m.created_at > now() - interval '7 days'
  order by m.created_at asc
  limit 100;
end;
$$;

create or replace function public.mailbox_ack_delete(
  p_room_hash text,
  p_auth_token text,
  p_row_ids uuid[]
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token_hash text;
  v_deleted integer;
begin
  if p_room_hash is null or char_length(p_room_hash) <> 64 then
    raise exception 'Invalid room_hash';
  end if;
  if p_auth_token is null or char_length(p_auth_token) <> 64 then
    raise exception 'Invalid auth_token';
  end if;
  if coalesce(array_length(p_row_ids, 1), 0) > 100 then
    raise exception 'Too many row_ids (max 100)';
  end if;
  if coalesce(array_length(p_row_ids, 1), 0) = 0 then
    return 0;
  end if;

  v_token_hash := encode(sha256(convert_to(p_auth_token, 'UTF8')), 'hex');

  delete from public.sync_mailbox
  where id = any(p_row_ids)
    and room_hash = p_room_hash
    and auth_token_hash = v_token_hash;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.mailbox_push(text, text, text, text, text) from public;
revoke execute on function public.mailbox_pull(text, text, text) from public;
revoke execute on function public.mailbox_ack_delete(text, text, uuid[]) from public;

grant usage on schema public to anon;
grant execute on function public.mailbox_push(text, text, text, text, text) to anon;
grant execute on function public.mailbox_pull(text, text, text) to anon;
grant execute on function public.mailbox_ack_delete(text, text, uuid[]) to anon;
