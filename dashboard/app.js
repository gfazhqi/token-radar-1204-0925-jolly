'use strict';
// Token Launch Radar — the page.
//
// Reads window.RADAR (written by main.ts into ../data.js), renders the ranked board, and recomputes
// every row's implied value on the page from the model's own constants, so it can say whether it
// agrees with board.json. Features: search, a category filter, a watchlist-only toggle, sortable
// columns, a detail drawer with every model input and the farm plan, and an empty state.
(function () {
  var R = window.RADAR || { rows: [], live: [], watchlist_slugs: [], base_multiple: 0.25 };
  var rows = (R.rows || []).slice();
  var BASE = R.base_multiple;
  var UNKNOWN_AGE = 365;
  var WATCH = {};
  (R.watchlist_slugs || []).forEach(function (s) { WATCH[s] = 1; });
  function onWatchlist(slug) { return WATCH[slug] === 1; }

  // --- formatting, matching the shapes in vendor/makefun-board.ts ---
  function usd(n) { return '$' + Math.round(n).toLocaleString('en-US'); }
  function money(n) {
    if (n === null || n === undefined) return 'n/a';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
    return '$' + Math.round(n);
  }
  function pct(v) {
    if (v === null || v === undefined) return 'n/a';
    var r = Math.round(v * 10) / 10;
    if (r === 0) r = 0;
    return (r > 0 ? '+' : '') + r.toFixed(1) + '%';
  }
  function mult(v) { return 'x' + v.toFixed(4); }

  // --- the model, recomputed here from the same constants lib/model.ts states ---
  // implied = round(tvl * base * growth * maturity * chain * scarcity), floored at 1. The multipliers
  // ride on each row at full precision, so the page multiplies exactly what the program multiplied.
  function recompute(row) {
    var raw = row.tvl_usd * BASE * row.growth_multiplier * row.maturity_multiplier * row.chain_multiplier * row.scarcity_multiplier;
    return Math.max(1, Math.round(raw));
  }

  var el = {
    facts: document.getElementById('facts'),
    q: document.getElementById('q'),
    cat: document.getElementById('cat'),
    watchOnly: document.getElementById('watch-only'),
    checksum: document.getElementById('checksum'),
    board: document.getElementById('board'),
    rows: document.getElementById('rows'),
    empty: document.getElementById('empty'),
    live: document.getElementById('live'),
    liveCount: document.getElementById('live-count'),
    drawer: document.getElementById('drawer'),
    drawerBody: document.getElementById('drawer-body'),
    drawerClose: document.getElementById('drawer-close'),
    scrim: document.getElementById('scrim'),
    footAsOf: document.getElementById('foot-asof')
  };

  function h(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = text;
    return n;
  }

  // --- masthead facts ---
  function renderFacts() {
    var facts = [
      ['As of', R.as_of || '—'],
      ['Ranked', R.board_size + ' protocols'],
      ['Watchlist covered', R.watchlist_size],
      ['Found below the floor', R.early_size],
      ['Set aside (token live)', R.live_size]
    ];
    el.facts.textContent = '';
    facts.forEach(function (f) {
      var d = h('li', 'fact');
      d.appendChild(h('span', 'fact__v', String(f[1])));
      d.appendChild(h('span', 'fact__k', f[0]));
      el.facts.appendChild(d);
    });
    el.footAsOf.textContent = R.as_of || '—';
  }

  // --- the reconciliation line: does the page agree with board.json? ---
  function renderChecksum() {
    var mismatch = 0;
    rows.forEach(function (r) { if (recompute(r) !== r.implied_value_usd) mismatch++; });
    el.checksum.className = 'checksum ' + (mismatch === 0 ? 'ok' : 'bad');
    el.checksum.textContent = mismatch === 0
      ? 'All ' + rows.length + ' rows recomputed on this page from the model constants agree with board.json.'
      : mismatch + ' of ' + rows.length + ' rows differ from board.json.';
  }

  // --- category filter options ---
  function renderCategories() {
    var seen = {}, cats = [];
    rows.forEach(function (r) { var c = r.category || 'Uncategorised'; if (!seen[c]) { seen[c] = 1; cats.push(c); } });
    cats.sort();
    cats.forEach(function (c) {
      var o = document.createElement('option');
      o.value = c === 'Uncategorised' ? '' : c;
      o.textContent = c;
      el.cat.appendChild(o);
    });
  }

  // --- sorting ---
  var sortKey = 'rank', sortDir = 1;
  var ASC_DEFAULT = { rank: 1, name: 1, category: 1 };
  function sortValue(r, key) {
    if (key === 'chain_count') return r.chains.length;
    if (key === 'name') return r.name.toLowerCase();
    if (key === 'category') return (r.category || '').toLowerCase();
    if (key === 'change_7d') return r.change_7d === null ? -Infinity : r.change_7d;
    if (key === 'age_days') return r.age_days === null ? -Infinity : r.age_days;
    return r[key];
  }
  function sortRows(list) {
    var out = list.slice();
    out.sort(function (a, b) {
      var x = sortValue(a, sortKey), y = sortValue(b, sortKey);
      if (x < y) return -sortDir;
      if (x > y) return sortDir;
      return a.rank - b.rank;
    });
    return out;
  }

  // --- the table ---
  function renderRows(list) {
    el.rows.textContent = '';
    el.empty.hidden = list.length !== 0;
    list.forEach(function (r) {
      var tr = document.createElement('tr');
      tr.tabIndex = 0;
      tr.setAttribute('role', 'button');
      tr.setAttribute('aria-label', 'Show model detail and farm plan for ' + r.name);
      tr.appendChild(h('td', 'num rank', String(r.rank)));
      var name = h('td', 'name-cell');
      name.appendChild(h('span', 'name', r.name));
      name.appendChild(h('span', 'slug', r.slug));
      name.appendChild(h('span', 'tag ' + (onWatchlist(r.slug) ? 'tag--wl' : 'tag--early'), onWatchlist(r.slug) ? 'watchlist' : 'below floor'));
      tr.appendChild(name);
      tr.appendChild(h('td', 'cat', r.category || 'Uncategorised'));
      tr.appendChild(h('td', 'num', String(r.chains.length)));
      tr.appendChild(h('td', 'num', money(r.tvl_usd)));
      var g = r.change_7d;
      tr.appendChild(h('td', 'num ' + (g === null ? '' : g >= 0 ? 'pos' : 'neg'), pct(g)));
      tr.appendChild(h('td', 'num', r.age_days === null ? 'n/a' : r.age_days + 'd'));
      tr.appendChild(h('td', 'num implied', usd(r.implied_value_usd)));
      tr.addEventListener('click', function () { openDrawer(r); });
      tr.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDrawer(r); }
      });
      el.rows.appendChild(tr);
    });
  }

  // --- the detail drawer: every model input, and the farm plan ---
  function ledgerRow(label, value, opts) {
    opts = opts || {};
    var tr = h('tr', opts.total ? 'total' : (opts.match === false ? 'mismatch' : null));
    tr.appendChild(h('td', 'k', label));
    tr.appendChild(h('td', 'v', value));
    return tr;
  }
  function openDrawer(r) {
    el.drawerBody.textContent = '';
    el.drawerBody.appendChild(h('p', 'drawer__rank',
      'Rank ' + r.rank + ' of ' + R.board_size + ' · ' + (onWatchlist(r.slug) ? 'on the watchlist' : 'found below the floor')));
    el.drawerBody.appendChild(h('h2', 'drawer__name', r.name));
    el.drawerBody.appendChild(h('p', 'drawer__meta',
      r.slug + ' · ' + (r.category || 'Uncategorised') + ' · ' + r.chains.length +
      (r.chains.length === 1 ? ' chain' : ' chains') + ': ' + r.chains.join(', ')));

    el.drawerBody.appendChild(h('div', 'drawer__implied', usd(r.implied_value_usd)));
    el.drawerBody.appendChild(h('p', 'drawer__formula',
      'implied = tvl × base × growth × maturity × chain × scarcity, rounded, floored at $1'));

    var t = h('table', 'ledger');
    t.appendChild(ledgerRow('TVL (tvl_usd)', usd(r.tvl_usd)));
    t.appendChild(ledgerRow('7-day change (change_7d)', pct(r.change_7d)));
    t.appendChild(ledgerRow('Age with no token', r.age_days === null ? 'unknown (model takes ' + UNKNOWN_AGE + ' days)' : r.age_days + ' days'));
    t.appendChild(ledgerRow('base_multiple', 'x' + BASE));
    t.appendChild(ledgerRow('growth_multiplier', mult(r.growth_multiplier)));
    t.appendChild(ledgerRow('maturity_multiplier', mult(r.maturity_multiplier)));
    t.appendChild(ledgerRow('chain_multiplier', mult(r.chain_multiplier)));
    t.appendChild(ledgerRow('scarcity_multiplier', mult(r.scarcity_multiplier)));
    t.appendChild(ledgerRow('board.json implied_value_usd', usd(r.implied_value_usd), { total: true }));
    var mine = recompute(r);
    t.appendChild(ledgerRow('recomputed on this page', usd(mine) + (mine === r.implied_value_usd ? '  ✓ agrees' : '  ✗ differs'), { match: mine === r.implied_value_usd }));
    el.drawerBody.appendChild(t);

    el.drawerBody.appendChild(h('h3', 'drawer__h3', 'Farm plan'));
    var ol = h('ol', 'steps');
    r.farm_steps.forEach(function (s) { ol.appendChild(h('li', null, s)); });
    el.drawerBody.appendChild(ol);

    el.drawer.hidden = false;
    el.scrim.hidden = false;
    el.drawerClose.focus();
  }
  function closeDrawer() { el.drawer.hidden = true; el.scrim.hidden = true; }

  // --- filter + render ---
  function apply() {
    var q = el.q.value.trim().toLowerCase();
    var cat = el.cat.value;
    var wlOnly = el.watchOnly.checked;
    var out = rows.filter(function (r) {
      if (wlOnly && !onWatchlist(r.slug)) return false;
      if (cat && (r.category || '') !== cat) return false;
      if (!q) return true;
      return (r.name + ' ' + r.slug + ' ' + (r.category || '') + ' ' + r.chains.join(' ')).toLowerCase().indexOf(q) !== -1;
    });
    renderRows(sortRows(out));
  }

  // --- sortable headers ---
  function wireSort() {
    var ths = el.board.querySelectorAll('thead th');
    Array.prototype.forEach.call(ths, function (th) {
      th.tabIndex = 0;
      th.setAttribute('role', 'button');
      th.setAttribute('aria-label', 'Sort by ' + th.textContent.trim());
      function doSort() {
        var key = th.getAttribute('data-key');
        if (sortKey === key) sortDir = -sortDir; else { sortKey = key; sortDir = ASC_DEFAULT[key] || -1; }
        Array.prototype.forEach.call(ths, function (t) { t.removeAttribute('aria-sort'); });
        th.setAttribute('aria-sort', sortDir === 1 ? 'ascending' : 'descending');
        apply();
      }
      th.addEventListener('click', doSort);
      th.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doSort(); } });
    });
  }

  // --- the set-aside list ---
  function renderLive() {
    var list = R.live || [];
    el.liveCount.textContent = String(list.length);
    list.forEach(function (p) {
      var li = h('li');
      li.appendChild(h('span', 'live-name', p.name));
      li.appendChild(h('span', 'live-mcap', money(p.mcap_usd || 0) + ' mcap · ' + money(p.tvl_usd) + ' TVL'));
      el.live.appendChild(li);
    });
  }

  renderFacts();
  renderCategories();
  renderChecksum();
  wireSort();
  renderRows(rows.slice());
  renderLive();
  el.q.addEventListener('input', apply);
  el.cat.addEventListener('change', apply);
  el.watchOnly.addEventListener('change', apply);
  el.drawerClose.addEventListener('click', closeDrawer);
  el.scrim.addEventListener('click', closeDrawer);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !el.drawer.hidden) closeDrawer(); });

  // handles for a headless check
  window.__radar = { openDrawer: openDrawer, closeDrawer: closeDrawer, recompute: recompute, rows: rows, apply: apply };
})();
