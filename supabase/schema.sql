create table if not exists public.sync_mailbox (
  id uuid primary key default gen_random_uuid(),
  room_hash text not null,
  sender_id text not null,
  iv text not null,
  ciphertext text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_sync_mailbox_room_created
  on public.sync_mailbox (room_hash, created_at asc);

alter table public.sync_mailbox enable row level security;

grant usage on schema public to anon;
grant select, insert, delete on public.sync_mailbox to anon;

create policy "Allow anon select mailbox" on public.sync_mailbox
  for select to anon using (char_length(room_hash) = 64);

create policy "Allow anon insert mailbox" on public.sync_mailbox
  for insert to anon with check (
    char_length(room_hash) = 64
    and char_length(ciphertext) <= 500000
    and char_length(iv) <= 64
  );

create policy "Allow anon delete mailbox" on public.sync_mailbox
  for delete to anon using (char_length(room_hash) = 64);
