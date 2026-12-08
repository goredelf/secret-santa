-- Run this ONCE, after schema.sql. Edit the three values first.
-- The organizer code is hashed before it is stored. Pick a long one (4 or more random words).
-- The page asks for it at  your-site/#/host

insert into public.event (title, budget, admin_hash)
values (
  'secret santa',                                          -- title
  '$25 limit',                                             -- budget line shown on the join page, or null
  extensions.crypt('CHANGE THIS TO A LONG PASSPHRASE', extensions.gen_salt('bf'))
)
on conflict (id) do update
  set title = excluded.title,
      budget = excluded.budget,
      admin_hash = excluded.admin_hash;
