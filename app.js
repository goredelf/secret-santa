// app.js: what the page does. Talks to the database only through window.api (see api.js).
// Studio Library ingredients used: rise (headline), stagger (panel items), like burst (join),
// check draw (success), scramble (reveal), hold to confirm (start over), skeleton (loading),
// pointer parallax (hat), underline grow (links).

(() => {
  const $ = (sel, root = document) => root.querySelector(sel);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const panel = $('#panel');
  const hat = $('#hat');
  const scene = $('.scene');
  const slipsG = $('#slips');
  const countEl = $('#hat-count');
  const captionEl = $('#scene-caption');
  const SVG = 'http://www.w3.org/2000/svg';

  const state = { status: null, statusError: false, shown: 0, admin: '', showPairs: false, risen: false };

  // Safe element builder. Text goes in as text, never as HTML, so a guest
  // typing <script> as their name cannot break the page.
  function h(tag, props = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    el.append(...kids.flat().filter((x) => x != null && x !== false));
    return el;
  }
  function s(tag, attrs = {}) {
    const el = document.createElementNS(SVG, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    return el;
  }
  const em = (t) => h('em', {}, t);

  // ---------- the hat ----------
  // x offset, rotation, height for the slips that stick out of the hat
  const SLOTS = [[-50, -24, 46], [-26, -12, 52], [0, -3, 56], [24, 9, 50], [48, 20, 44], [-8, 6, 40], [34, -16, 38]];

  function renderHat(count, from = 0) {
    slipsG.replaceChildren();
    const n = Math.min(count, SLOTS.length);
    for (let i = 0; i < n; i++) {
      const [x, r, ht] = SLOTS[i];
      const g = s('g', { transform: `translate(${160 + x} 100) rotate(${r})` });
      const inner = s('g');
      if (i >= from && !reduceMotion) {
        inner.setAttribute('class', 'drop');
        inner.style.animationDelay = `${(i - from) * 130}ms`;
      }
      inner.append(
        s('rect', { x: -15, y: -ht, width: 30, height: ht, rx: 3, class: 'slip' }),
        s('path', { d: `M15 ${-ht + 10} L5 ${-ht + 10} L15 ${-ht} Z`, class: 'slip-corner' }),
        s('path', { d: `M-9 ${-ht + 16} H3 M-9 ${-ht + 23} H-1`, class: 'slip-ink' })
      );
      g.append(inner);
      slipsG.append(g);
    }
    if (String(count) !== countEl.textContent) {
      countEl.textContent = count;
      if (!reduceMotion) {
        countEl.classList.remove('pop');
        void countEl.getBoundingClientRect();
        countEl.classList.add('pop');
      }
    }
    captionEl.textContent = count === 1 ? 'slip in the hat' : 'slips in the hat';
    state.shown = n;
  }

  function shake() {
    if (reduceMotion) return Promise.resolve();
    hat.classList.remove('shake');
    void hat.getBoundingClientRect();
    hat.classList.add('shake');
    return new Promise((r) => setTimeout(r, 620));
  }

  // Like burst: little paper bits pop out of the hat.
  function burst() {
    if (reduceMotion) return;
    const sr = scene.getBoundingClientRect();
    const hr = hat.getBoundingClientRect();
    const ox = hr.left - sr.left + hr.width / 2;
    const oy = hr.top - sr.top + hr.height * 0.28;
    const colors = ['var(--teal)', 'var(--sand)', 'var(--teal-deep)', 'var(--paper)'];
    for (let i = 0; i < 10; i++) {
      const bit = h('span', { class: 'bit', 'aria-hidden': 'true' });
      bit.style.cssText = `left:${ox}px;top:${oy}px;background:${colors[i % colors.length]}`;
      scene.append(bit);
      const a = (-90 + (Math.random() - 0.5) * 140) * (Math.PI / 180);
      const d = 70 + Math.random() * 70;
      bit.animate(
        [
          { transform: 'translate(-50%,-50%) scale(.4) rotate(0)', opacity: 1 },
          { transform: `translate(calc(-50% + ${Math.cos(a) * d}px), calc(-50% + ${Math.sin(a) * d}px)) scale(1) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: 0.55 },
          { transform: `translate(calc(-50% + ${Math.cos(a) * d * 1.1}px), calc(-50% + ${Math.sin(a) * d + 40}px)) scale(.9) rotate(${Math.random() * 540}deg)`, opacity: 0 },
        ],
        { duration: 900 + Math.random() * 300, easing: 'cubic-bezier(.22,1,.36,1)' }
      ).onfinish = () => bit.remove();
    }
  }

  // Pointer parallax: the hat leans a little toward the pointer.
  if (!reduceMotion && matchMedia('(pointer: fine)').matches) {
    scene.addEventListener('pointermove', (e) => {
      const r = scene.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width - 0.5;
      const y = (e.clientY - r.top) / r.height - 0.5;
      hat.style.setProperty('--px', `${x * 14}px`);
      hat.style.setProperty('--py', `${y * 8}px`);
      hat.style.setProperty('--pr', `${x * 4}deg`);
    });
    scene.addEventListener('pointerleave', () => {
      ['--px', '--py', '--pr'].forEach((v) => hat.style.removeProperty(v));
    });
  }

  // ---------- status ----------
  async function refreshStatus() {
    try {
      const st = await api.status();
      state.statusError = false;
      if (!st) { state.status = null; return; }
      const grew = !state.status || st.count !== state.status.count;
      state.status = st;
      if (grew) renderHat(st.count, state.shown);
    } catch (e) {
      if (!state.status) state.statusError = true; // keep the old status if one poll fails
    }
  }

  // ---------- effects for the panel ----------
  // Character rise: headline letters rise in, staggered 40 ms. Hero only, once.
  function riseText(root) {
    root.setAttribute('aria-label', root.innerText.replace(/\s+/g, ' ').trim());
    let c = 0;
    const walk = (node) => {
      [...node.childNodes].forEach((n) => {
        if (n.nodeType === 3) {
          const frag = document.createDocumentFragment();
          n.textContent.split(/(\s+)/).forEach((tok) => {
            if (!tok) return;
            if (/^\s+$/.test(tok)) { frag.append(' '); return; }
            const w = h('span', { class: 'w', 'aria-hidden': 'true' });
            [...tok].forEach((chr) => w.append(h('span', { class: 'ch', style: `--c:${c++}` }, chr)));
            frag.append(w);
          });
          n.replaceWith(frag);
        } else if (n.nodeType === 1 && n.tagName !== 'BR') walk(n);
      });
    };
    walk(root);
  }

  // Scramble: letters cycle then lock in left to right.
  function scramble(el, text) {
    if (reduceMotion) { el.textContent = text; return; }
    const pool = 'abcdefghijklmnopqrstuvwxyz';
    const chars = [...text];
    let frame = 0;
    const id = setInterval(() => {
      frame += 1;
      const lock = Math.floor(frame / 3);
      el.textContent = chars.map((ch, i) => (i < lock || ch === ' ' ? ch : pool[Math.floor(Math.random() * 26)])).join('');
      if (lock >= chars.length) clearInterval(id);
    }, 30);
  }

  // Check draw: circle draws, then the tick.
  function checkMark() {
    return s('svg', { viewBox: '0 0 64 64', width: 64, height: 64, class: 'check', 'aria-hidden': 'true' });
  }
  function buildCheck() {
    const svg = checkMark();
    svg.append(s('circle', { cx: 32, cy: 32, r: 28, pathLength: 1 }), s('path', { d: 'M20 33 l8 8 l16 -17', pathLength: 1 }));
    return svg;
  }

  // Hold to confirm: a destructive action needs a 1.6 s hold. Release early and the fill snaps back.
  function holdButton(label, onConfirm) {
    let t = null;
    const btn = h('button', { class: 'btn small ghost hold', type: 'button', title: 'Press and hold to confirm' }, h('span', {}, label));
    const start = () => {
      if (t) return;
      btn.classList.add('holding');
      t = setTimeout(() => { t = null; btn.classList.remove('holding'); onConfirm(); }, 1600);
    };
    const stop = () => {
      if (!t) return;
      clearTimeout(t); t = null; btn.classList.remove('holding');
    };
    btn.addEventListener('pointerdown', start);
    ['pointerup', 'pointerleave', 'pointercancel', 'blur', 'keyup'].forEach((ev) => btn.addEventListener(ev, stop));
    btn.addEventListener('keydown', (e) => {
      if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) { e.preventDefault(); start(); }
    });
    return btn;
  }

  // ---------- views ----------
  // Stagger: items arrive 70 ms apart, rising 16 px. Only when the view changes.
  function setPanel(wide, ...nodes) {
    const key = nodes[0] ? nodes[0].tagName + (nodes[0].textContent || '').slice(0, 30) : '';
    const fresh = key !== panel.dataset.key;
    panel.dataset.key = key;
    panel.classList.toggle('wide', !!wide);
    panel.replaceChildren(...nodes);
    const h1 = $('h1', panel);
    const rising = h1 && !state.risen && !reduceMotion;
    if (rising) { riseText(h1); state.risen = true; }
    if (!fresh || reduceMotion) return;
    const items = [...panel.children, ...($('form', panel) ? $('form', panel).children : [])].filter((el) => el !== h1 || !rising);
    items.forEach((el, i) => { el.classList.add('in'); el.style.setProperty('--i', rising ? i + 3 : i); });
  }

  const msgEl = () => $('#msg');
  function say(text) { const m = msgEl(); if (m) m.textContent = text || ''; }
  function busy(btn, on, label) { btn.disabled = on; if (label) btn.textContent = on ? label : btn.dataset.label; }

  function viewLoading() {
    setPanel(false,
      h('div', { class: 'sk', style: 'height:3.2rem;width:80%' }),
      h('div', { class: 'sk', style: 'height:3.2rem;width:55%;margin-top:10px' }),
      h('div', { class: 'sk', style: 'height:3.4rem;margin-top:32px' }),
      h('div', { class: 'sk', style: 'height:5.5rem;margin-top:16px' }),
      h('div', { class: 'sk', style: 'height:3.4rem;margin-top:16px' }));
  }

  function viewOffline() {
    setPanel(false,
      h('h1', {}, 'cannot reach', h('br'), 'the ', em('hat'), '.'),
      h('p', { class: 'lede' }, 'Check your connection, then try again.'),
      h('button', { class: 'btn', type: 'button', onclick: async () => { viewLoading(); await refreshStatus(); route(); } }, 'try again'));
  }

  function viewNotReady() {
    setPanel(false,
      h('h1', {}, 'almost', h('br'), em('ready'), '.'),
      h('p', { class: 'lede' }, 'The organizer has not finished setting this up yet. Try again in a bit.'));
  }

  function viewJoin() {
    if (state.statusError) return viewOffline();
    const st = state.status;
    if (!st) return viewNotReady();
    if (st.drawn) {
      return setPanel(false,
        h('h1', {}, 'the names', h('br'), 'are ', em('drawn'), '.'),
        h('p', { class: 'lede' }, 'Joining has closed. If you are already in, go find your person.'),
        h('a', { class: 'btn', href: '#/reveal' }, 'find my person'));
    }
    if (st.joining_open === false) {
      return setPanel(false,
        h('h1', {}, 'joining is', h('br'), em('closed'), '.'),
        h('p', { class: 'lede' }, 'The organizer has closed joining. Names get drawn soon, then you can find your person.'),
        h('a', { class: 'btn', href: '#/reveal' }, 'find my person'));
    }
    const form = h('form', { novalidate: true, onsubmit: onJoin },
      h('label', {}, 'your name',
        h('input', { name: 'name', maxlength: 40, autocomplete: 'given-name', required: true })),
      h('label', {}, h('span', {}, 'something you would like ', h('span', { class: 'opt' }, 'optional')),
        h('textarea', { name: 'wish', maxlength: 500, rows: 3 })),
      h('label', {}, h('span', {}, 'secret pin ', h('span', { class: 'opt' }, '4 to 8 digits')),
        h('input', { name: 'pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'off', required: true })),
      h('p', { class: 'hint' }, 'You need your name and pin to find your person later. Nobody else can see your pin.'),
      h('button', { class: 'btn', type: 'submit', 'data-label': 'drop it in' }, 'drop it in'),
      h('p', { class: 'msg', id: 'msg', role: 'alert' }));
    setPanel(false,
      h('h1', {}, 'put your name', h('br'), 'in the ', em('hat'), '.'),
      h('p', { class: 'lede' }, st.budget || ''),
      form,
      h('a', { class: 'alt', href: '#/reveal' }, 'already in? find your person'));
    $('input[name=name]').focus({ preventScroll: true });
  }

  async function onJoin(e) {
    e.preventDefault();
    const f = e.currentTarget;
    const name = f.name.value.trim();
    const pin = f.pin.value;
    if (!name) return say('add your name');
    if (!/^[0-9]{4,8}$/.test(pin)) return say('pin must be 4 to 8 digits');
    const btn = $('button', f);
    busy(btn, true, 'dropping...');
    say('');
    try {
      const res = await api.join(name, f.wish.value, pin);
      const prev = state.shown;
      state.status = { ...state.status, count: res.count };
      renderHat(res.count, prev);
      burst();
      setPanel(false,
        buildCheck(),
        h('h1', {}, 'you are ', em('in'), '.'),
        h('p', { class: 'lede' }, 'Your slip is in the hat. When the organizer draws the names, come back and use your name and pin.'),
        h('a', { class: 'btn', href: '#/reveal' }, 'find my person'),
        h('br'),
        h('button', { class: 'btn ghost small', type: 'button', style: 'margin-top:16px', onclick: viewJoin }, 'add another name'));
    } catch (err) {
      say(err.message);
      busy(btn, false, true);
    }
  }

  function viewReveal() {
    if (state.statusError) return viewOffline();
    const form = h('form', { novalidate: true, onsubmit: onReveal },
      h('label', {}, 'your name',
        h('input', { name: 'name', maxlength: 40, autocomplete: 'given-name', required: true })),
      h('label', {}, 'your pin',
        h('input', { name: 'pin', type: 'password', inputmode: 'numeric', pattern: '[0-9]*', maxlength: 8, autocomplete: 'off', required: true })),
      h('button', { class: 'btn', type: 'submit', 'data-label': 'pull my slip' }, 'pull my slip'),
      h('p', { class: 'msg', id: 'msg', role: 'alert' }));
    setPanel(false,
      h('h1', {}, 'find your', h('br'), em('person'), '.'),
      h('p', { class: 'lede' }, state.status && !state.status.drawn ? 'The names have not been drawn yet. Check back soon.' : ''),
      form,
      h('a', { class: 'alt', href: '#/' }, 'new here? join'));
    $('input[name=name]').focus({ preventScroll: true });
  }

  async function onReveal(e) {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('button', f);
    busy(btn, true, 'pulling...');
    say('');
    try {
      const [res] = await Promise.all([api.reveal(f.name.value, f.pin.value), shake()]);
      if (!res.ok) { say(res.error); busy(btn, false, true); return; }
      const nameEl = h('span', { 'aria-hidden': 'true' }, ' ');
      const card = h('div', { class: 'slip-card', tabindex: '-1' },
        h('p', { class: 'kicker' }, 'your person is'),
        h('p', { class: 'who' }, h('span', { class: 'sr' }, res.person), nameEl),
        res.wishlist ? h('p', { class: 'wish-label' }, 'they would like') : null,
        res.wishlist ? h('p', { class: 'wish' }, res.wishlist) : null);
      setPanel(false, card,
        h('button', { class: 'btn ghost', type: 'button', onclick: viewReveal }, 'hide this'),
        h('p', { class: 'hint', style: 'margin-top:16px' }, 'Keep it secret. Hide this before anyone looks over your shoulder.'));
      card.focus({ preventScroll: true });
      setTimeout(() => scramble(nameEl, res.person), reduceMotion ? 0 : 350);
    } catch (err) {
      say(err.message);
      busy(btn, false, true);
    }
  }

  // ---------- organizer ----------
  function viewHostLogin(error) {
    const form = h('form', { novalidate: true, onsubmit: onHostLogin },
      h('label', {}, 'organizer code',
        h('input', { name: 'code', type: 'password', autocomplete: 'off', required: true })),
      h('button', { class: 'btn', type: 'submit', 'data-label': 'open' }, 'open'),
      h('p', { class: 'msg', id: 'msg', role: 'alert' }, error || ''));
    setPanel(false, h('h1', {}, em('organizer'), '.'), h('p', { class: 'lede' }, api.live ? '' : 'Demo code: demo'), form, h('a', { class: 'alt', href: '#/' }, 'back to the hat'));
    $('input[name=code]').focus({ preventScroll: true });
  }

  async function onHostLogin(e) {
    e.preventDefault();
    const f = e.currentTarget;
    const btn = $('button', f);
    busy(btn, true, 'checking...');
    state.admin = f.code.value;
    try {
      await viewHost();
    } catch (err) {
      state.admin = '';
      say(err.message);
      busy(btn, false, true);
    }
  }

  async function viewHost() {
    const rep = await api.report(state.admin, state.showPairs);
    const guests = rep.guests || [];
    const seen = guests.filter((g) => g.viewed).length;

    const act = async (fn, okFirst) => {
      if (okFirst && !confirm(okFirst)) return;
      try { await fn(); await refreshStatus(); await viewHost(); }
      catch (err) { say(err.message); }
    };

    // Two steps: press "draw names", then confirm with the guest list in front of you.
    const drawBtn = h('button', {
      class: 'btn small',
      disabled: guests.length < 3,
      title: guests.length < 3 ? 'Need at least 3 guests' : '',
      onclick: () => {
        const box = h('div', { class: 'confirm' },
          h('p', { class: 'confirm-text' }, `Draw names for ${guests.length} people? Joining closes and everyone can then find their person.`),
          h('p', { class: 'confirm-names' }, guests.map((g) => g.name).join(', ')),
          h('button', { class: 'btn small', onclick: () => act(async () => { await shake(); await api.draw(state.admin); }) }, 'yes, draw now'),
          h('button', { class: 'btn small ghost', onclick: () => box.replaceWith(drawBtn) }, 'cancel'));
        drawBtn.replaceWith(box);
        $('button', box).focus();
      },
    }, 'draw names');

    const toolbar = h('div', { class: 'toolbar' },
      rep.drawn
        ? holdButton('hold to start over', () => act(() => api.reset(state.admin)))
        : drawBtn,
      !rep.drawn ? h('button', { class: 'btn small ghost', onclick: () => act(() => api.setJoining(state.admin, rep.joining_open === false)) }, rep.joining_open === false ? 'reopen joining' : 'close joining') : null,
      h('button', { class: 'btn small ghost', onclick: () => downloadCsv(guests) }, 'download csv'),
      rep.drawn ? h('label', { class: 'check-row' },
        h('input', { type: 'checkbox', checked: state.showPairs, onchange: (ev) => { state.showPairs = ev.target.checked; viewHost().catch((er) => say(er.message)); } }),
        'show who has who (spoils it)') : null);

    const rows = guests.map((g) => h('tr', {},
      h('td', {}, g.name),
      state.showPairs ? h('td', {}, g.gives_to || '') : null,
      h('td', {}, g.locked ? h('span', { class: 'pill locked' }, 'locked') : h('span', { class: g.viewed ? 'pill seen' : 'pill' }, g.viewed ? 'has seen' : (rep.drawn ? 'waiting' : 'in'))),
      h('td', {},
        g.locked ? h('button', { class: 'btn small ghost', onclick: () => act(() => api.unlock(state.admin, g.name)) }, 'unlock') : null,
        !rep.drawn ? h('button', { class: 'btn small ghost', onclick: () => act(() => api.remove(state.admin, g.name), `Remove ${g.name} from the hat?`) }, 'remove') : null)));

    const table = guests.length
      ? h('table', { class: 'ledger' },
          h('thead', {}, h('tr', {}, h('th', {}, 'name'), state.showPairs ? h('th', {}, 'buys for') : null, h('th', {}, 'status'), h('th', {}))),
          h('tbody', {}, rows))
      : h('div', { class: 'empty' }, h('p', {}, 'The hat is empty.'), h('p', { class: 'hint' }, 'Share the invite link below. Names show up here as people join.'));

    setPanel(true,
      h('h1', {}, em('organizer'), '.'),
      h('p', { class: 'stats' }, `${guests.length} in the hat` + (rep.drawn ? `, ${seen} of ${guests.length} have seen their match` : (rep.joining_open === false ? ', joining is closed' : ', joining is open'))),
      toolbar,
      h('p', { class: 'msg', id: 'msg', role: 'alert' }),
      table,
      h('p', { class: 'invite' }, 'Invite link: ', h('strong', {}, location.href.split('#')[0])));
  }

  function downloadCsv(guests) {
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const cols = ['name', 'wishlist', 'joined', 'viewed', ...(state.showPairs ? ['gives_to'] : [])];
    const lines = [cols.join(','), ...guests.map((g) => cols.map((c) => esc(g[c])).join(','))];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = h('a', { href: url, download: 'secret-santa.csv' });
    document.body.append(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
  }

  // ---------- routing ----------
  function route() {
    const view = location.hash.replace(/^#\/?/, '');
    if (view === 'host') return viewHostLogin();
    if (view === 'reveal') return viewReveal();
    return viewJoin();
  }

  async function init() {
    if (!api.live) $('#demo-bar').hidden = false;
    renderHat(0, 0);
    viewLoading();
    await refreshStatus();
    route();
    addEventListener('hashchange', async () => { await refreshStatus(); route(); });
    // check the count every 20 seconds so the hat fills up live
    setInterval(() => { if (!document.hidden) refreshStatus(); }, 20000);
  }
  init();
})();
