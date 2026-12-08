# Secret Santa: names in a hat

A small site where guests join with a name, wish list and PIN, the organizer draws, and each guest reveals their match. Built so you can learn how websites store data and reuse the pattern.

## How storage works (the 4 pieces)

| Piece | In this project | Job |
| --- | --- | --- |
| Page | `index.html`, `style.css`, `app.js` | What people see and click. Holds no data. |
| Messenger | `api.js` | One `fetch()` per action. The only file that talks to the database. |
| Database | Supabase (Postgres) | Keeps data permanently. Lives on a server, not in the browser. |
| Rules | `supabase/schema.sql` | Decides what the page is allowed to do. |

Flow: guest clicks "drop it in" → `app.js` calls `api.join()` → `api.js` sends `POST /rest/v1/rpc/join_event` → Supabase runs the SQL function → row saved → count comes back → hat fills.

## Why functions and not open tables

The Supabase key in `config.js` is visible to anyone who views the page source. That is normal and safe only if the database refuses everything by default.

- Both tables have Row Level Security on and no policies. The public key can read or write nothing directly.
- The page can only call 8 small functions. Each does one job and checks its own rules.
- PINs and the organizer code are stored hashed (`crypt`), never as plain text.
- Matches never leave the database except to the right guest with the right PIN.

Rule of thumb for any future site: lock the tables first, then open only what the page needs.

## Setup (about 15 minutes)

1. Make a free project at supabase.com. Pick a region near you. Save the database password somewhere.
2. Open **SQL Editor > New query**. Paste all of `supabase/schema.sql`. Click Run.
3. New query. Open `supabase/setup-event.sql`, change the title, budget and the organizer code. Run it.
4. Open **Project Settings > API**. Copy the Project URL and the publishable key (older projects call it `anon`) into `config.js`.
   Never paste the `secret` or `service_role` key into the site.
5. Double-click `index.html` to test, or drop the folder on Netlify Drop or Cloudflare Pages to get a link.
6. Join as a test guest. Open **Table Editor > guests** in Supabase. Your row is there. That is the permanent storage.

Until step 4 is done, the site runs in demo mode (data stays in your own browser only).

## Using it

- Share the site link with guests.
- Organizer page: `your-link/#/host`, enter the organizer code.
- To add another couple, run in SQL Editor: `insert into public.exclusions values ('name1', 'name2');` (lowercase).
- **close joining** stops new people joining without drawing. **reopen joining** undoes it. Nobody already in has to redo anything.
- Draw needs at least 3 guests. Pairings are hidden from you unless you tick "show who has who".
- A guest who fails their PIN 5 times is locked. Press "unlock" next to their name.
- "Start over" erases the draw. "Download csv" exports the guest list.

## Reports in Supabase

Run these in **SQL Editor** any time. The dashboard sees everything, unlike the page.

```sql
-- who has joined, and who has looked at their match
select name, created_at, viewed_at is not null as has_seen, failed_attempts
from guests order by created_at;

-- who is still waiting to look
select name from guests where viewed_at is null;

-- the full pairing list (spoils the surprise)
select g.name as giver, t.name as gives_to
from guests g join guests t on t.id = g.giving_to;
```

## Lessons baked into the code

- `api.js`: one `fetch()` is a database call. Demo mode shows why `localStorage` cannot be shared.
- `schema.sql`: `check_admin` is not exposed to the page. Grants are closed first, then opened one function at a time.
- `reveal_match` returns an error instead of raising one. A raised exception rolls back everything, including the failed-attempt counter.
- `app.js` `h()` helper: guest text is inserted as text, never HTML, so a guest cannot inject script into the page.

## Known limits

- Not tested against a live Supabase project yet. Demo mode and the UI were tested in a browser. Do step 6 above as your first check.
- Anyone who guesses the organizer code can draw. Each wrong guess is delayed one second, and 10 wrong tries lock the organizer page for 15 minutes. A stranger could also lock you out for 15 minutes on purpose. To unlock sooner, run in SQL Editor: update public.event set admin_fails = 0, admin_locked_until = null where id = 1;
- Exclusions (couples who must not match) live in the `exclusions` table, edited in SQL. Brie and Dakota are set. The draw reshuffles until no excluded pair are neighbours, so too many exclusions can make a draw impossible.
- Guest names are visible to anyone who guesses them (the lock message confirms a name exists).
- Free Supabase projects pause after about a week with no use. Open the dashboard to wake it.

## Exercises (to make it yours)

1. Add a `table` called `messages` so guests can leave anonymous notes to their person.
2. Add a `suggested_budget` field to the join form and store it.
3. Add a form on the organizer page that inserts into `exclusions` through a new function.
