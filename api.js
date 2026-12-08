// api.js: the only file that talks to the database.
// Everything else in the site calls window.api.something() and never cares where data lives.

(() => {
  const cfg = window.SANTA_CONFIG || {};
  const live = Boolean(cfg.url && cfg.key);

  // ---- REAL MODE: call Supabase ------------------------------------------------
  // LESSON: Supabase turns every database function into a URL:
  //   POST  https://<project>.supabase.co/rest/v1/rpc/<function_name>
  // The body is JSON with the function's arguments. The header "apikey" says who is asking.
  // That is all "using a database from a website" is: one fetch() call.
  async function rpc(fn, args = {}) {
    const res = await fetch(`${cfg.url.replace(/\/$/, '')}/rest/v1/rpc/${fn}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: cfg.key },
      body: JSON.stringify(args),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error((body && body.message) || `request failed (${res.status})`);
    return body;
  }

  // ---- DEMO MODE: same calls, saved in this browser only ------------------------
  // LESSON: localStorage lives inside ONE browser on ONE device. Your friends cannot see it,
  // and you cannot see theirs. That is why a shared site needs a real database.
  const KEY = 'santa-demo';
  const load = () =>
    JSON.parse(localStorage.getItem(KEY) || 'null') || {
      event: { title: 'secret santa', budget: '$25 limit', drawn: false, open: true, admin: 'demo' },
      guests: [],
    };
  const save = (db) => localStorage.setItem(KEY, JSON.stringify(db));
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  const demo = {
    event_status() {
      const { event, guests } = load();
      return { title: event.title, budget: event.budget, drawn: event.drawn, joining_open: event.open !== false, count: guests.length };
    },
    join_event({ p_name, p_wishlist, p_pin }) {
      const db = load();
      const name = String(p_name || '').trim();
      if (db.event.drawn) throw new Error('names are already drawn');
      if (db.event.open === false) throw new Error('joining is closed');
      if (name.length < 1 || name.length > 40) throw new Error('name needs 1 to 40 characters');
      if (!/^[0-9]{4,8}$/.test(p_pin || '')) throw new Error('pin must be 4 to 8 digits');
      if (db.guests.some((g) => same(g.name, name))) throw new Error('that name is taken, add a last initial');
      db.guests.push({
        name, wishlist: String(p_wishlist || '').trim() || null, pin: p_pin,
        giving_to: null, failed: 0, viewed: false, joined: new Date().toISOString(),
      });
      save(db);
      return { count: db.guests.length };
    },
    reveal_match({ p_name, p_pin }) {
      const db = load();
      if (!db.event.drawn) return { ok: false, error: 'names are not drawn yet' };
      const g = db.guests.find((x) => same(x.name, p_name));
      if (!g) return { ok: false, error: 'wrong name or pin' };
      if (g.failed >= 5) return { ok: false, error: 'too many tries, ask the organizer to unlock you' };
      if (g.pin !== p_pin) { g.failed += 1; save(db); return { ok: false, error: 'wrong name or pin' }; }
      g.failed = 0; g.viewed = true; save(db);
      const t = db.guests.find((x) => x.name === g.giving_to);
      return { ok: true, person: t.name, wishlist: t.wishlist };
    },
    host_report({ p_admin, p_show_pairs }) {
      const db = adminOnly(p_admin);
      return {
        drawn: db.event.drawn,
        joining_open: db.event.open !== false,
        guests: db.guests.map((g) => ({
          name: g.name, wishlist: g.wishlist, joined: g.joined, viewed: g.viewed,
          locked: g.failed >= 5, gives_to: p_show_pairs ? g.giving_to : null,
        })),
      };
    },
    set_joining({ p_admin, p_open }) {
      const db = adminOnly(p_admin);
      db.event.open = !!p_open; save(db);
      return { joining_open: db.event.open };
    },
    draw_names({ p_admin }) {
      const db = adminOnly(p_admin);
      if (db.event.drawn) throw new Error('already drawn, start over first');
      if (db.guests.length < 3) throw new Error('need at least 3 guests');
      const order = [...db.guests].sort(() => Math.random() - 0.5);
      order.forEach((g, i) => { g.giving_to = order[(i + 1) % order.length].name; });
      db.event.drawn = true; save(db);
      return { drawn: true, count: order.length };
    },
    reset_draw({ p_admin }) {
      const db = adminOnly(p_admin);
      db.guests.forEach((g) => { g.giving_to = null; g.viewed = false; g.failed = 0; });
      db.event.drawn = false; save(db);
      return { drawn: false };
    },
    unlock_guest({ p_admin, p_name }) {
      const db = adminOnly(p_admin);
      db.guests.filter((g) => same(g.name, p_name)).forEach((g) => { g.failed = 0; });
      save(db); return { ok: true };
    },
    remove_guest({ p_admin, p_name }) {
      const db = adminOnly(p_admin);
      if (db.event.drawn) throw new Error('start over before removing guests');
      db.guests = db.guests.filter((g) => !same(g.name, p_name));
      save(db); return { ok: true };
    },
  };

  function adminOnly(code) {
    const db = load();
    if (code !== db.event.admin) throw new Error('wrong organizer code');
    return db;
  }

  async function demoRpc(fn, args = {}) {
    await wait(250); // pretend the network takes a moment
    return demo[fn](args);
  }

  // LESSON: a function that raises an exception rolls back everything it did, so the
  // organizer functions RETURN {error: "..."} instead. That lets the database remember
  // failed code attempts. This wrapper turns that back into a normal JavaScript error.
  const raw = live ? rpc : demoRpc;
  async function call(fn, args) {
    const res = await raw(fn, args);
    if (res && typeof res === 'object' && res.error && res.ok === undefined) throw new Error(res.error);
    return res;
  }

  window.api = {
    live,
    status: () => call('event_status'),
    join: (name, wish, pin) => call('join_event', { p_name: name, p_wishlist: wish, p_pin: pin }),
    reveal: (name, pin) => call('reveal_match', { p_name: name, p_pin: pin }),
    report: (admin, showPairs) => call('host_report', { p_admin: admin, p_show_pairs: !!showPairs }),
    setJoining: (admin, open) => call('set_joining', { p_admin: admin, p_open: !!open }),
    draw: (admin) => call('draw_names', { p_admin: admin }),
    reset: (admin) => call('reset_draw', { p_admin: admin }),
    unlock: (admin, name) => call('unlock_guest', { p_admin: admin, p_name: name }),
    remove: (admin, name) => call('remove_guest', { p_admin: admin, p_name: name }),
  };
})();
