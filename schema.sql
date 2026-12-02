-- ЕТОК: базовая схема Supabase.
-- Выполнять целиком в Supabase Dashboard -> SQL Editor.
-- ВАЖНО: этот SQL не создаёт администратора автоматически.
-- После регистрации владельца назначьте ему role='admin' вручную (инструкция в README).

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (username ~ '^[a-z0-9_]{3,20}$'),
  display_name text,
  avatar_url text,
  bio text check (char_length(coalesce(bio,'')) <= 160),
  role text not null default 'user' check (role in ('user','admin')),
  created_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  caption text not null check (char_length(caption) between 1 and 500),
  media_url text not null,
  media_path text not null,
  media_type text not null check (media_type in ('video','image')),
  status text not null default 'pending' check (status in ('pending','published','rejected','hidden')),
  created_at timestamptz not null default now()
);

create table if not exists public.likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id,user_id)
);

create table if not exists public.comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id,following_id),
  check (follower_id <> following_id)
);

create table if not exists public.stories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  text text check (char_length(coalesce(text,'')) <= 300),
  media_url text,
  media_path text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  check (nullif(trim(coalesce(text,'')), '') is not null or media_url is not null)
);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type text not null check (target_type in ('post','profile','comment')),
  target_id uuid not null,
  reason text not null check (char_length(reason) between 3 and 500),
  status text not null default 'open' check (status in ('open','reviewing','resolved','dismissed')),
  created_at timestamptz not null default now()
);

create index if not exists posts_feed_idx on public.posts(status,created_at desc);
create index if not exists comments_post_idx on public.comments(post_id,created_at);
create index if not exists stories_expiry_idx on public.stories(expires_at);
create index if not exists reports_status_idx on public.reports(status,created_at desc);

-- Создание профиля после регистрации в Supabase Auth.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  desired_username text;
begin
  desired_username := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email,'@',1)));
  desired_username := regexp_replace(desired_username, '[^a-z0-9_]', '_', 'g');
  desired_username := left(desired_username,20);
  if length(desired_username) < 3 then desired_username := 'user_' || left(new.id::text,8); end if;
  insert into public.profiles(id,username,display_name)
  values(new.id, desired_username, coalesce(new.raw_user_meta_data ->> 'display_name', desired_username))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
for each row execute procedure public.handle_new_user();

-- RLS
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.likes enable row level security;
alter table public.comments enable row level security;
alter table public.follows enable row level security;
alter table public.stories enable row level security;
alter table public.reports enable row level security;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = ''
as $$ select exists(select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'admin'); $$;

-- Profiles
create policy "Profiles are readable by authenticated users" on public.profiles
for select to authenticated using (true);
-- Изменение профиля через интерфейс добавляется отдельным этапом; роль нельзя менять клиентским запросом.

-- Posts
create policy "Published posts visible to authenticated users" on public.posts
for select to authenticated using (status = 'published' or user_id = (select auth.uid()) or public.is_admin());
create policy "Users create own pending posts" on public.posts
for insert to authenticated with check (user_id = (select auth.uid()) and status = 'pending');
create policy "Admins moderate posts" on public.posts
for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Likes
create policy "Likes visible to authenticated users" on public.likes
for select to authenticated using (exists(select 1 from public.posts p where p.id=post_id and p.status='published') or user_id=(select auth.uid()) or public.is_admin());
create policy "Users like as themselves" on public.likes
for insert to authenticated with check (user_id=(select auth.uid()) and exists(select 1 from public.posts p where p.id=post_id and p.status='published'));
create policy "Users remove own likes" on public.likes
for delete to authenticated using (user_id=(select auth.uid()));

-- Comments
create policy "Comments visible on published posts" on public.comments
for select to authenticated using (exists(select 1 from public.posts p where p.id=post_id and p.status='published') or user_id=(select auth.uid()) or public.is_admin());
create policy "Users comment as themselves" on public.comments
for insert to authenticated with check (user_id=(select auth.uid()) and exists(select 1 from public.posts p where p.id=post_id and p.status='published'));
create policy "Users delete own comments or admins" on public.comments
for delete to authenticated using (user_id=(select auth.uid()) or public.is_admin());

-- Follows
create policy "Follows readable by authenticated users" on public.follows
for select to authenticated using (true);
create policy "Users follow from own account" on public.follows
for insert to authenticated with check (follower_id=(select auth.uid()) and follower_id<>following_id);
create policy "Users unfollow from own account" on public.follows
for delete to authenticated using (follower_id=(select auth.uid()));

-- Stories
create policy "Active stories visible to authenticated users" on public.stories
for select to authenticated using (expires_at > now() or user_id=(select auth.uid()) or public.is_admin());
create policy "Users create own stories" on public.stories
for insert to authenticated with check (user_id=(select auth.uid()) and expires_at <= now() + interval '25 hours' and expires_at > now());
create policy "Users delete own stories or admins" on public.stories
for delete to authenticated using (user_id=(select auth.uid()) or public.is_admin());

-- Reports: reporter can create and read own; admins can read/update all.
create policy "Users create reports as themselves" on public.reports
for insert to authenticated with check (reporter_id=(select auth.uid()));
create policy "Users and admins read reports" on public.reports
for select to authenticated using (reporter_id=(select auth.uid()) or public.is_admin());
create policy "Admins update reports" on public.reports
for update to authenticated using (public.is_admin()) with check (public.is_admin());

-- Storage: public read for feed media; authenticated users can upload only into their own folder.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('etok-media','etok-media',true,157286400,array['video/mp4','video/webm','video/quicktime','image/jpeg','image/png','image/webp'])
on conflict (id) do update set public=true,file_size_limit=157286400,allowed_mime_types=excluded.allowed_mime_types;

create policy "Public can view etok media" on storage.objects
for select using (bucket_id='etok-media');
create policy "Users upload to own etok folder" on storage.objects
for insert to authenticated with check (bucket_id='etok-media' and (storage.foldername(name))[1]=(select auth.uid())::text);
create policy "Users delete own etok media" on storage.objects
for delete to authenticated using (bucket_id='etok-media' and (storage.foldername(name))[1]=(select auth.uid())::text);
