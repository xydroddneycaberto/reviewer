-- Phase 3: material metadata, extracted text, and the private Storage bucket.
alter table public.study_materials
  add column if not exists original_name text,
  add column if not exists extract_status text not null default 'pending' check (extract_status in ('pending','done','failed')),
  add column if not exists extract_error text,
  add column if not exists section_count int not null default 0;
create table public.extracted_content (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  material_id uuid not null references public.study_materials(id) on delete cascade,
  position int not null, section_ref text not null, content text not null
);
create index on public.extracted_content(material_id, position);
create index on public.extracted_content(user_id);
alter table public.extracted_content enable row level security;
create policy "owner all" on public.extracted_content for all using (user_id = auth.uid()) with check (user_id = auth.uid());
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values ('materials','materials',false,20971520,
  array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','application/vnd.openxmlformats-officedocument.presentationml.presentation','text/plain','text/csv','image/png','image/jpeg','image/webp'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- Files live under <user id>/..., so each user can only touch their own folder.
create policy "materials own read" on storage.objects for select using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own insert" on storage.objects for insert with check (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own update" on storage.objects for update using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "materials own delete" on storage.objects for delete using (bucket_id = 'materials' and (storage.foldername(name))[1] = auth.uid()::text);
