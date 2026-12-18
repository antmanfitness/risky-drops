/* Risky Drops v5 (Dec 17 2026). Tabs: Products · Monitors · Orders (bought) · Settings.
   Read-only links; never buys, carts or pays. No sales / profit UI (rd.listings + rd.sales stay in the database, just not shown). */
(() => {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => /^https?:\/\//i.test(u || '') ? u : '';
  const etFmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const etDay = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric' });
  const et = (iso) => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? String(iso) : etFmt.format(d) + ' ET'; };
  const money = (n) => (n === null || n === undefined || n === '' || !isFinite(+n)) ? '' : '$' + (+n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const NTFY_TOPIC = 'antman-iphone-80f30bef';
  const PRIORITY = ['Best Buy', 'Walmart', 'Apple', 'Target'];
  const LABEL = { in_stock: 'In stock', sold_out: 'Sold out', paused: 'Paused', blocked: 'Blocked', error: "Couldn't check", unknown: 'Unknown', starting: 'Starting', running: 'Running', scheduled: 'Scheduled' };
  const TONE = { in_stock: 'ok', sold_out: 'bad', paused: '', blocked: 'warn', error: 'warn', unknown: '', starting: 'info', running: 'info', scheduled: 'info' };
  const pill = (st, text) => '<span class="pill ' + (TONE[st] || '') + '">' + esc(text || LABEL[st] || st || 'Unknown') + '</span>';

  const toast = (t) => { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(toast._t); toast._t = setTimeout(() => (el.hidden = true), 2800); };

  // ---------- auth: same flow as before (?key= owner link saved on the device, or an admin login session) ----------
  const CFG = window.RD_CONFIG || null;
  const QS = new URLSearchParams(location.search);
  let SESSION = null; try { SESSION = JSON.parse(localStorage.getItem('rd-session') || 'null'); } catch (e) { SESSION = null; }
  const MODE = (() => {
    if (!CFG) return 'admin';
    const k = QS.get('key');
    if (k) { localStorage.setItem('rd-key', k); localStorage.removeItem('rd-session'); SESSION = null; return 'admin'; }
    if (QS.has('login')) return 'login';
    if (SESSION && SESSION.token && SESSION.role === 'friend') return 'friend';
    if (SESSION && SESSION.token && SESSION.role === 'admin') return 'admin';
    if (localStorage.getItem('rd-key')) return 'admin';
    return 'login';
  })();
  const KEY = (() => {
    if (!CFG || MODE !== 'admin') return null;
    if (QS.get('key')) return QS.get('key');
    if (SESSION && SESSION.role === 'admin') return SESSION.token;
    return localStorage.getItem('rd-key');
  })();

  async function rpc(fn, args) {
    const r = await fetch(CFG.supabaseUrl + '/rest/v1/rpc/' + fn, { method: 'POST', cache: 'no-store',
      headers: { apikey: CFG.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify(args || {}) });
    const txt = await r.text();
    let j = null; try { j = txt ? JSON.parse(txt) : null; } catch (e) { j = null; }
    if (!r.ok) {
      const m = j && j.message;
      const err = new Error(m === 'forbidden' ? 'Access key missing or wrong' : (m || ('HTTP ' + r.status)));
      err.code = j && j.code; err.status = r.status;
      throw err;
    }
    return j;
  }
  async function localJson(path, body) {
    const opt = body === undefined ? { credentials: 'same-origin' } :
      { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-RD': '1' }, body: JSON.stringify(body) };
    const r = await fetch(path, opt);
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));
    return j;
  }

  const S = { tab: 'products', msub: 'monitors', status: null, alerts: [], syncedAt: null, members: [], orders: null, ordersErr: null, loadErr: null, loaded: false };

  async function loadAll() {
    try {
      if (CFG) {
        const d = await rpc('rd_get', { p_key: KEY });
        S.status = d.status || { items: [] }; S.alerts = d.alerts || []; S.syncedAt = d.synced_at || null;
      } else {
        const [st, al] = await Promise.all([localJson('/api/status'), localJson('/api/alerts')]);
        S.status = st || { items: [] }; S.alerts = (al && al.alerts) || []; S.syncedAt = null;
      }
      S.loadErr = null;
    } catch (e) { S.loadErr = e.message || String(e); }
    S.loaded = true;
    if (CFG && KEY && !S.members.length) {
      try { const d = await rpc('rd_app_data', { p_key: KEY }); S.members = (d && d.members) || []; } catch (e) { /* members optional */ }
    }
    render();
  }
  async function loadOrders() {
    if (!CFG) { S.orders = S.orders || []; S.ordersErr = 'Orders Bought sync needs the hosted app link.'; render(); return; }
    try { S.orders = (await rpc('rd_orders_bought', { p_key: KEY })) || []; S.ordersErr = null; }
    catch (e) {
      S.orders = S.orders || [];
      S.ordersErr = (e.code === 'PGRST202' || /rd_orders_bought/.test(e.message)) ? 'Orders Bought is not set up in the database yet.' : ('Could not load orders: ' + e.message);
    }
    render();
  }

  async function command(action, payload) {
    if (!CFG) {
      if (action === 'add') return localJson('/api/items', payload);
      if (['pause', 'resume', 'delete'].includes(action)) return localJson('/api/items/' + encodeURIComponent(payload.id) + '/' + action, {});
      if (action === 'test_notify') return localJson('/api/test-notify', {});
      throw new Error('Not supported locally');
    }
    const c = await rpc('rd_command', { p_key: KEY, p_action: action, p_payload: payload || {} });
    toast('Sent to the box. Applying within about 30 seconds…');
    for (let i = 0; i < 40; i++) {
      await new Promise((res) => setTimeout(res, 3000));
      const st = await rpc('rd_command_status', { p_key: KEY, p_id: c.id });
      if (st && st.state === 'done') return st.result || {};
      if (st && st.state === 'failed') throw new Error((st.result && st.result.error) || 'The box could not apply that');
    }
    throw new Error('The box has not picked this up yet. It will apply it when it reconnects.');
  }

  // ---------- helpers ----------
  const items = () => (S.status && S.status.items) || [];
  const hvItem = () => items().find((i) => i.id === 'homeview');
  function syncAge() {
    if (!CFG) return S.status && S.status.generated ? 'Updated ' + et(S.status.generated) : '';
    if (!S.syncedAt) return '';
    const m = Math.round((Date.now() - new Date(S.syncedAt)) / 60000);
    return 'Synced ' + et(S.syncedAt) + (m > 20 ? ' · box sync looks stale' : '');
  }
  const staleSync = () => CFG && S.syncedAt && (Date.now() - new Date(S.syncedAt)) / 60000 > 20;
  function hvLinks(hv) {
    const ids = { bestbuy: { 'Space Gray': '6648270', Silver: '6648269', Starlight: '6648272', 'Rose Pink': '6688396' },
      walmart: { Silver: '21136409827', 'Space Gray': '21136409321', Starlight: '21178702011', 'Rose Pink': '21181261633' },
      target: { Silver: '94480780', 'Space Gray': '85979026', Starlight: '85979031', 'Rose Pink': '94480785' } };
    const parts = { Silver: 'MDH14LL/A', 'Space Gray': 'MDH24LL/A', Starlight: 'MDH34LL/A', 'Rose Pink': 'MDH44LL/A' };
    return [
      ['Best Buy', 'https://www.bestbuy.com/site/searchpage.jsp?st=apple+homeview'],
      ['Walmart', 'https://www.walmart.com/search?q=apple+homeview'],
      ['Apple', 'https://www.apple.com/shop/product/' + parts['Space Gray']],
      ['Target', 'https://www.target.com/s?searchTerm=apple+homeview'],
    ].map(([n, u]) => '<a href="' + u + '" target="_blank" rel="noopener">' + n + ' ↗</a>').join('') +
      '<span hidden>' + esc(JSON.stringify(ids)) + '</span>';
  }
  const CD = { in_stock: 'ok', sold_out: 'bad', blocked: 'warn', error: 'warn' };
  function hvStores(hv, compact) {
    const stores = (hv && hv.stores) || [];
    if (!stores.length) return '<p class="hint">HomeView status not in the latest sync yet.</p>';
    return '<div class="stores">' + stores.map((s, i) => '<div class="store"><div class="sh"><b>' + esc(s.store) + '</b><span class="rk">#' + (i + 1) + '</span></div>' +
      '<div class="dots">' + (s.colors || []).map((c) => '<span class="cdot ' + (CD[c.status] || '') + '" title="' + esc(c.detail || '') + '"><i></i>' + esc(c.color) + (c.price ? ' ' + esc(c.price) : '') + '</span>').join('') + '</div>' +
      (compact ? '' : '<div class="stime">' + esc(LABEL[s.status] || s.status) + (s.time_et ? ' · ' + esc(s.time_et) : '') + '</div>') + '</div>').join('') + '</div>';
  }
  function hvOverall(hv) {
    if (!hv || !hv.stores) return 'unknown';
    if (hv.stores.some((s) => s.status === 'in_stock')) return 'in_stock';
    return 'sold_out';
  }
  const initials = (n) => String(n || '?').replace(/[^A-Za-z0-9 ]/g, '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  function retailerLinks(it) {
    const u = safeUrl(it.link);
    return u ? '<div class="links"><a href="' + esc(u) + '" target="_blank" rel="noopener">Open product ↗</a></div>' : '';
  }

  // ---------- Products ----------
  function renderProducts() {
    const el = $('#s-products');
    const its = items();
    const hv = hvItem();
    const live = its.filter((i) => i.status === 'in_stock').length;
    let h = '';
    if (S.loadErr) h += '<div class="banner">Could not load: ' + esc(S.loadErr) + '</div>';
    if (staleSync()) h += '<div class="banner">The box hasn\'t synced since ' + esc(et(S.syncedAt)) + '. Statuses below may be out of date; restock pings still come from the watchers directly.</div>';
    h += '<div class="hero"><div class="stat"><b>' + its.length + '</b><span>Tracked products</span></div><div class="stat"><b>' + live + '</b><span>In stock now</span></div>' +
      '<button class="btn primary" id="add-prod" style="flex:1.2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Add Product</button></div>';
    if (hv) {
      const o = hvOverall(hv.homeview);
      h += '<div class="card"><div class="prod-head"><div class="prod-ico">HV</div><div class="grow"><div class="prod-name">Apple HomeView · all 4 colors</div>' +
        '<div class="prod-sub">Space Gray · Silver · Starlight · Rose Pink</div></div><div style="text-align:right"><div class="price">$299</div>' + pill(o) + '</div></div>' +
        hvStores(hv.homeview, false) +
        '<div class="links">' + hvLinks() + '</div>' +
        '<p class="hint">Priority ' + PRIORITY.join(' › ') + ' · NY stores skipped' + (hv.last_check ? ' · last pass ' + esc(et(hv.last_check)) : '') + '</p></div>';
    }
    const rest = its.filter((i) => i.id !== 'homeview');
    if (rest.length) h += '<div class="sec-title"><h2>Other products</h2></div>';
    h += rest.map((it) => '<div class="card"><div class="prod-head"><div class="prod-ico">' + esc(initials(it.retailer || it.name)) + '</div><div class="grow"><div class="prod-name">' + esc(it.name) + '</div>' +
      '<div class="prod-sub">' + esc(it.sub || '') + '</div></div><div style="text-align:right">' + (it.price ? '<div class="price">' + esc(it.price) + '</div>' : '') + pill(it.status) + '</div></div>' +
      (it.detail ? '<p class="hint" style="color:#c7cdd8">' + esc(it.detail) + '</p>' : '') +
      '<p class="hint">' + (it.last_check ? 'Last checked ' + esc(et(it.last_check)) : 'Not checked yet') + '</p>' + retailerLinks(it) + '</div>').join('');
    if (!its.length && S.loaded && !S.loadErr) h += '<div class="card empty"><b>No products yet</b>Tap Add Product and paste a product link.</div>';
    el.innerHTML = h;
  }

  // ---------- Monitors ----------
  function alertCard(a) {
    const where = [a.store, [a.city, a.state].filter(Boolean).join(', '), a.zip].filter(Boolean).join(' · ');
    const price = (String(a.detail || '').match(/\$\s?\d[\d,]*(?:\.\d\d)?/) || [])[0] || '';
    const link = safeUrl(a.link);
    const ny = String(a.state || '').toUpperCase() === 'NY';
    return '<div class="card alert"><div class="row between"><div class="t grow">' + esc(a.title || a.item || 'Restock') + '</div>' + (price ? '<div class="price">' + esc(price.replace(/\s/g, '')) + '</div>' : '') + '</div>' +
      '<div class="where">' + esc(where || 'Location not listed') + (ny ? ' <span class="pill warn plain">NY</span>' : '') + '</div>' +
      (a.detail ? '<div class="meta">' + esc(a.detail) + '</div>' : '') +
      '<div class="meta"><span>' + esc(a.time_et || et(a.ts)) + '</span>' + (a.source ? '<span>' + esc(a.source) + '</span>' : '') + '</div>' +
      (link ? '<div class="links"><a href="' + esc(link) + '" target="_blank" rel="noopener">Open buy page ↗</a>' + (safeUrl(a.store_link) ? '<a href="' + esc(safeUrl(a.store_link)) + '" target="_blank" rel="noopener">Store page ↗</a>' : '') + '</div>' : '') + '</div>';
  }
  function renderAlerts() {
    const list = S.alerts.slice().sort((a, b) => String(b.ts || '').localeCompare(String(a.ts || ''))).slice(0, 80);
    if (!list.length) return '<div class="card empty"><b>No alerts yet</b>Restock pings show up here.</div>';
    let h = '', day = '';
    for (const a of list) {
      const d = a.ts ? etDay.format(new Date(a.ts)) : '';
      if (d !== day) { day = d; h += '<div class="day">' + esc(d) + '</div>'; }
      h += alertCard(a);
    }
    return h;
  }
  function unseen() {
    let seen = ''; try { seen = localStorage.getItem('rd-seen') || ''; } catch (e) {}
    return S.alerts.filter((a) => a.ts && a.ts > seen && a.kind !== 'test').length;
  }
  function renderMonitors() {
    const el = $('#s-monitors');
    const n = unseen();
    let h = '<div class="seg" role="tablist"><button data-msub="monitors" class="' + (S.msub === 'monitors' ? 'on' : '') + '">Monitors</button><button data-msub="alerts" class="' + (S.msub === 'alerts' ? 'on' : '') + '">Alerts' + (n ? ' · ' + n + ' new' : '') + '</button></div>';
    if (S.msub === 'alerts') { el.innerHTML = h + renderAlerts(); return; }
    h += '<button class="btn primary block" id="add-prod2"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Add Product via link</button>';
    if (staleSync()) h += '<div class="banner">Box sync last updated ' + esc(et(S.syncedAt)) + '. Monitor health below is from that sync.</div>';
    const its = items().slice().sort((a, b) => (a.id === 'homeview' ? -1 : b.id === 'homeview' ? 1 : 0));
    h += its.map((it) => {
      const hl = it.health || {};
      const blocked = it.status === 'blocked' || hl.status === 'blocked';
      let x = '<div class="card mon"><div class="mh"><div class="grow"><div class="prod-name">' + esc(it.name) + '</div><div class="prod-sub">' + esc(it.sub || '') + '</div></div>' + pill(it.paused ? 'paused' : it.status) + '</div>';
      if (it.id === 'homeview') {
        x += '<div style="margin-top:10px" class="prio">' + PRIORITY.map((p, i) => '<span class="p">' + (i + 1) + '. ' + p + '</span>' + (i < 3 ? '<span class="ar">›</span>' : '')).join('') + '</div>';
        x += hvStores(it.homeview, false);
      }
      if (it.detail && it.id !== 'homeview') x += '<div class="detail">' + esc(it.detail) + '</div>';
      x += '<div class="meta"><span>' + (it.alive ? 'Running' : (it.paused ? 'Stopped (paused)' : 'Not running')) + '</span>' +
        '<span>' + (it.last_check ? 'Last checked ' + esc(et(it.last_check)) : 'No check yet') + '</span>' +
        (it.stale ? '<span style="color:var(--warn)">Stale</span>' : '') +
        (blocked ? '<span style="color:var(--warn)">Blocked' + (hl.http_status ? ' (HTTP ' + esc(hl.http_status) + ')' : '') + '</span>' : '') + '</div>';
      const prot = it.protected || it.id === 'homeview';
      x += '<div class="actions">';
      if (it.can_pause) x += '<button class="btn sm" data-cmd="' + (it.paused ? 'resume' : 'pause') + '" data-id="' + esc(it.id) + '">' + (it.paused ? 'Resume' : 'Pause') + '</button>';
      if (!it.builtin) x += '<button class="btn sm" data-cmd="retry" data-id="' + esc(it.id) + '">Check now</button>';
      if (safeUrl(it.link)) x += '<a class="btn sm" href="' + esc(safeUrl(it.link)) + '" target="_blank" rel="noopener">Open ↗</a>';
      if (!prot) x += '<button class="btn sm danger" data-cmd="delete" data-id="' + esc(it.id) + '" data-name="' + esc(it.name) + '">Delete</button>';
      x += '</div></div>';
      return x;
    }).join('');
    if (!its.length && S.loaded) h += '<div class="card empty"><b>No monitors</b></div>';
    el.innerHTML = h;
  }

  // ---------- Orders bought ----------
  const OSTATUS = { ordered: ['Ordered', 'info'], ready_for_pickup: ['Ready for pickup', 'warn'], shipped: ['Shipped', 'info'], delivered: ['Delivered', 'ok'], picked_up: ['Picked up', 'ok'], returned: ['Returned', ''], cancelled: ['Cancelled', 'bad'] };
  const RETAILERS = ['Best Buy', 'Walmart', 'Apple', 'Target', 'Amazon', "Sam's Club", 'Costco', 'Other'];
  function renderOrders() {
    const el = $('#s-orders');
    let h = '<div class="row"><button class="info-pill grow" id="email-info"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg><span>Email order tracking · how it works</span></button>' +
      '<button class="btn primary" id="add-order"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>Log Order</button></div>';
    if (S.ordersErr) h += '<div class="banner">' + esc(S.ordersErr) + '</div>';
    const os = S.orders;
    if (os === null) h += '<div class="card empty">Loading orders…</div>';
    else if (!os.length) h += '<div class="card empty"><b>No orders logged yet</b>Tap Log Order, or open your quick-add link from an order email.</div>';
    else {
      const open = os.filter((o) => !['delivered', 'picked_up', 'returned', 'cancelled'].includes(o.status)).length;
      h += '<div class="hero"><div class="stat"><b>' + os.length + '</b><span>Orders bought</span></div><div class="stat"><b>' + open + '</b><span>Still on the way / pickup</span></div></div>';
      h += os.map((o) => {
        const [lab, tone] = OSTATUS[o.status] || [o.status, ''];
        const url = safeUrl(o.tracking_url) || safeUrl(o.order_url);
        return '<div class="card order" data-order="' + esc(o.id) + '"><div class="oh"><div class="grow"><div class="oi">' + esc(o.item || 'Order') + '</div><div class="prod-sub">' + esc(o.retailer) + (o.order_date ? ' · ' + esc(o.order_date) : '') + '</div></div><span class="pill ' + tone + '">' + esc(lab) + '</span></div>' +
          '<dl class="kv"><dt>Order #</dt><dd>' + esc(o.order_number) + '</dd><dt>Qty</dt><dd>' + esc(o.qty ?? '') + '</dd>' +
          (o.unit_paid != null ? '<dt>Unit paid</dt><dd>' + money(o.unit_paid) + '</dd>' : '') + (o.total_paid != null ? '<dt>Total paid</dt><dd>' + money(o.total_paid) + '</dd>' : '') +
          (o.pickup_store ? '<dt>Pickup store</dt><dd>' + esc(o.pickup_store) + '</dd>' : '') + (o.location ? '<dt>Location</dt><dd>' + esc(o.location) + '</dd>' : '') +
          '<dt>Source</dt><dd>' + esc(o.source === 'email' ? 'Email sync' : o.source === 'link' ? 'Quick-add link' : 'Manual') + '</dd></dl>' +
          (o.notes ? '<p class="hint">' + esc(o.notes) + '</p>' : '') +
          '<div class="actions">' + (url ? '<a class="btn sm" href="' + esc(url) + '" target="_blank" rel="noopener">' + (safeUrl(o.tracking_url) ? 'Tracking ↗' : 'Order ↗') + '</a>' : '') +
          '<button class="btn sm" data-edit-order="' + esc(o.id) + '">Edit</button></div></div>';
      }).join('');
    }
    el.innerHTML = h;
  }

  // ---------- Settings ----------
  function renderSettings() {
    const el = $('#s-settings');
    let who = ''; try { who = localStorage.getItem('rd-member') || ''; } catch (e) {}
    const mem = S.members.length ? S.members : [{ id: '', name: 'Krishna' }];
    el.innerHTML = '<div class="card"><h3>Who\'s using this?</h3><label>Member<select id="member-pick">' + mem.map((m) => '<option value="' + esc(m.id) + '"' + (String(m.id) === who ? ' selected' : '') + '>' + esc(m.name) + '</option>').join('') + '</select></label></div>' +
      '<div class="card"><h3>Phone alerts (ntfy)</h3><div class="set-row"><div><div class="lbl">Topic</div><div class="sub">' + NTFY_TOPIC + '</div></div><button class="btn sm" id="copy-topic">Copy</button></div>' +
      '<div class="actions"><button class="btn" id="test-ping">Send test ping</button><a class="btn" href="https://ntfy.sh/' + NTFY_TOPIC + '" target="_blank" rel="noopener">Open topic ↗</a></div><p class="msg" id="ping-msg"></p></div>' +
      '<div class="card"><h3>Store priority</h3><div class="prio" style="margin-top:10px">' + PRIORITY.map((p, i) => '<span class="p">' + (i + 1) + '. ' + p + '</span>' + (i < 3 ? '<span class="ar">›</span>' : '')).join('') + '</div><p class="hint">Best Buy and Walmart first because of tax exemption.</p>' +
      '<div class="set-row"><div><div class="lbl">Skip NY stores</div><div class="sub">Avoids NY sales tax and tolls</div></div><span class="pill ok">Active</span></div></div>' +
      '<div class="card"><h3>Email order sync</h3><p class="hint">Order confirmations sent to <b>antmanfitness@gmail.com</b> can be synced into Orders Bought. Stores that email a different address (for example Target): auto-forward those order emails to antmanfitness@gmail.com, or log the order with the quick-add link.</p>' +
      '<div class="actions"><button class="btn sm" id="copy-quick">Copy quick-add link</button><button class="btn sm" id="email-info2">Details</button></div></div>' +
      '<div class="card"><div class="set-row"><div><div class="lbl">Data sync</div><div class="sub">' + esc(syncAge() || 'Local') + '</div></div></div>' +
      '<div class="set-row"><div><div class="lbl">App version</div><div class="sub">Risky Drops v5 · Dec 17 2026</div></div>' + (SESSION || (CFG && localStorage.getItem('rd-key')) ? '<button class="btn sm" id="signout">Sign out</button>' : '') + '</div></div>';
  }

  function render() {
    if (!S.loaded) return;
    renderProducts(); renderMonitors(); renderOrders(); renderSettings();
    const n = unseen(); const b = $('#alert-badge'); b.hidden = !n; b.textContent = n > 99 ? '99+' : String(n);
    $('#top-sub').textContent = syncAge();
  }

  // ---------- tabs + hash routing (incl. #orders/add?store=..&item=..&url=..) ----------
  const TITLES = { products: 'Products', monitors: 'Monitors', orders: 'Orders Bought', settings: 'Settings' };
  function show(tab, keepHash) {
    if (!TITLES[tab]) tab = 'products';
    S.tab = tab;
    ['products', 'monitors', 'orders', 'settings'].forEach((t) => ($('#s-' + t).hidden = t !== tab));
    $$('.dock button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
    $('#top-title').textContent = TITLES[tab];
    if (tab === 'monitors' && S.msub === 'alerts') markSeen();
    if (tab === 'orders' && S.orders === null) loadOrders();
    if (!keepHash && history.replaceState) history.replaceState(null, '', location.pathname + location.search + '#' + tab);
    window.scrollTo(0, 0);
  }
  function markSeen() { try { localStorage.setItem('rd-seen', new Date().toISOString()); } catch (e) {} }
  function parseHash() {
    const raw = location.hash.replace(/^#/, '');
    const qi = raw.indexOf('?');
    const path = (qi >= 0 ? raw.slice(0, qi) : raw).split('/');
    const q = new URLSearchParams(qi >= 0 ? raw.slice(qi + 1) : '');
    return { tab: path[0] || 'products', sub: path[1] || '', q };
  }
  function routeHash() {
    const r = parseHash();
    if (r.tab === 'orders' && r.sub === 'add') { show('orders', true); openOrderSheet(null, Object.fromEntries(r.q.entries()), 'link'); return; }
    if (r.tab === 'monitors' && r.sub === 'alerts') S.msub = 'alerts';
    if (r.tab === 'products' && r.sub === 'add') { show('products', true); openAddProduct(); return; }
    show(r.tab);
    render();
  }

  // ---------- sheets ----------
  function openSheet(title, body) { $('#sheet-title').textContent = title; $('#sheet-body').innerHTML = body; $('#sheet').hidden = false; $('#sheet-bg').hidden = false; }
  function closeSheet() { $('#sheet').hidden = true; $('#sheet-bg').hidden = true; if (/^#(orders|products)\/add/.test(location.hash) && history.replaceState) history.replaceState(null, '', location.pathname + location.search + '#' + S.tab); }

  // Add product via link: detect retailer + id in the UI
  function detect(raw) {
    let t = String(raw || '').trim();
    if (!t) return null;
    if (/^[A-Z0-9]{4,6}\d?[A-Z]{1,2}\/[A-Z]$/i.test(t)) return { retailer: 'Apple', id: t.toUpperCase(), kind: 'Apple part' };
    if (!/^https?:\/\//i.test(t) && /^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(t)) t = 'https://' + t;
    let u; try { u = new URL(t); } catch (e) { return { error: 'That doesn\'t look like a link' }; }
    const host = u.hostname.toLowerCase();
    const is = (d) => host === d || host.endsWith('.' + d);
    const full = u.href;
    let retailer = host.replace(/^www\./, ''), id = null, m;
    if (is('apple.com')) { retailer = 'Apple'; m = full.match(/\/shop\/product\/([a-z0-9]{4,6}\d?[a-z]{1,2})\/([a-z])/i); if (m) id = (m[1] + '/' + m[2]).toUpperCase(); }
    else if (is('bestbuy.com')) { retailer = 'Best Buy'; m = full.match(/\/sku\/(\d{6,8})/i) || full.match(/[?&]skuId=(\d{6,8})/i) || full.match(/\/(\d{7})\.p\b/) || full.match(/\/([A-Z0-9]{10})(?:[/?#]|$)/); if (m) id = m[1]; }
    else if (is('walmart.com')) { retailer = 'Walmart'; m = full.match(/\/ip\/(?:[^/?#]+\/)?(\d{6,14})(?:[/?#]|$)/) || full.match(/[?&](?:itemId|id)=(\d{6,14})/); if (m) id = m[1]; }
    else if (is('amazon.com')) { retailer = 'Amazon'; m = full.match(/\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?#]|$)/) || full.match(/[?&]asin=([A-Z0-9]{10})/); if (m) id = m[1]; }
    else if (is('target.com')) { retailer = 'Target'; m = full.match(/\/A-(\d{6,10})/) || full.match(/[?&]tcin=(\d{6,10})/); if (m) id = m[1]; }
    else if (is('samsclub.com')) retailer = "Sam's Club";
    else if (is('costco.com')) retailer = 'Costco';
    return { retailer, id, url: full };
  }
  function openAddProduct() {
    openSheet('Add Product', '<form id="ap-form" autocomplete="off"><label>Product link<input name="url" inputmode="url" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste an Apple, Best Buy, Walmart, Amazon or Target link" required></label>' +
      '<div class="detect" id="ap-detect"></div><div class="grid2"><label>Name (optional)<input name="name" maxlength="80" placeholder="e.g. HomeView Space Gray"></label><label>Retail price (optional)<input name="price" inputmode="decimal" maxlength="12" placeholder="$299"></label></div>' +
      '<label>ZIP codes to check (optional)<input name="zips" inputmode="numeric" placeholder="08872"></label>' +
      '<p class="hint">Alerts only. Risky never adds to cart or buys. Walmart and Target links are saved, but those sites often block automated checks from the box, so they may show as Blocked.</p>' +
      '<div class="actions"><button class="btn primary grow" type="submit">Start watching</button><button class="btn" type="button" data-close>Cancel</button></div><p class="msg" id="ap-msg"></p></form>');
    const f = $('#ap-form');
    f.url.addEventListener('input', () => {
      const d = detect(f.url.value); const box = $('#ap-detect');
      if (!d) { box.innerHTML = ''; return; }
      if (d.error) { box.innerHTML = '<span class="pill warn plain">' + esc(d.error) + '</span>'; return; }
      box.innerHTML = '<span class="pill acc plain">' + esc(d.retailer) + '</span>' + (d.id ? '<span class="pill plain">' + esc(d.kind || 'ID') + ' ' + esc(d.id) + '</span>' : '<span class="pill plain">No product ID found in link</span>');
    });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; $('#ap-msg').textContent = 'Sending…';
      try {
        await command('add', { target: f.url.value.trim(), name: f.name.value.trim(), price: f.price.value.trim(), zips: f.zips.value.trim() });
        closeSheet(); toast('Product added'); await loadAll();
      } catch (err) { $('#ap-msg').className = 'msg err'; $('#ap-msg').textContent = err.message; btn.disabled = false; }
    });
    setTimeout(() => f.url.focus(), 150);
  }

  function retailerFromUrl(u) {
    const d = detect(u); return d && !d.error ? d.retailer : '';
  }
  function orderFromUrl(u) {
    const s = String(u || '');
    const m = s.match(/\b(BBY\d{2}-\d{9,})\b/i) || s.match(/\b(\d{3}-\d{7}-\d{7})\b/) || s.match(/order(?:Number|Id|_id|-id)?[=/:]\s*([A-Z0-9-]{6,})/i) || s.match(/\b(W\d{9,})\b/);
    return m ? m[1] : '';
  }
  function openOrderSheet(o, pre, source) {
    pre = pre || {};
    const v = (k, fb) => esc(o ? (o[k] ?? '') : (pre[k] ?? fb ?? ''));
    const ret = o ? o.retailer : (pre.store || pre.retailer || (pre.url ? retailerFromUrl(pre.url) : ''));
    const num = o ? o.order_number : (pre.order || pre.order_number || orderFromUrl(pre.url));
    const known = RETAILERS.includes(ret) ? ret : (ret ? 'Other' : 'Best Buy');
    openSheet(o ? 'Edit order' : 'Log Order Bought', '<form id="of-form" autocomplete="off">' +
      (pre.url && !o ? '<label>Order link<input name="url" value="' + esc(pre.url) + '" inputmode="url" autocapitalize="off"></label>' : '') +
      '<div class="grid2"><label>Store<select name="retailer">' + RETAILERS.map((r) => '<option' + (r === known ? ' selected' : '') + '>' + esc(r) + '</option>').join('') + '</select></label>' +
      '<label>Order #<input name="order_number" value="' + esc(num || '') + '" autocapitalize="characters" required></label></div>' +
      '<label id="other-ret-wrap"' + (known === 'Other' ? '' : ' hidden') + '>Store name<input name="retailer_other" value="' + esc(known === 'Other' ? ret : '') + '"></label>' +
      '<label>Item<input name="item" value="' + v('item') + '" required></label>' +
      '<div class="grid2"><label>Qty<input name="qty" type="number" min="0" step="1" value="' + (o ? esc(o.qty) : esc(pre.qty || 1)) + '"></label><label>Order date<input name="order_date" type="date" value="' + v('order_date', pre.date) + '"></label></div>' +
      '<div class="grid2"><label>Unit paid<input name="unit_paid" inputmode="decimal" value="' + v('unit_paid') + '" placeholder="$"></label><label>Total paid<input name="total_paid" inputmode="decimal" value="' + v('total_paid', pre.total) + '" placeholder="$"></label></div>' +
      '<label>Status<select name="status">' + Object.entries(OSTATUS).map(([k, x]) => '<option value="' + k + '"' + ((o ? o.status : (pre.status || 'ordered')) === k ? ' selected' : '') + '>' + x[0] + '</option>').join('') + '</select></label>' +
      '<div class="grid2"><label>Pickup store<input name="pickup_store" value="' + v('pickup_store') + '" placeholder="e.g. Best Buy Woodbridge"></label><label>City, State ZIP<input name="location" value="' + v('location') + '"></label></div>' +
      '<label>Order / tracking link<input name="order_url" inputmode="url" autocapitalize="off" value="' + (o ? esc(o.order_url || '') : esc(pre.url || '')) + '"></label>' +
      '<label>Notes<input name="notes" value="' + v('notes') + '"></label>' +
      '<div class="actions"><button class="btn primary grow" type="submit">Save order</button>' + (o ? '<button class="btn danger" type="button" id="of-del">Delete</button>' : '') + '<button class="btn" type="button" data-close>Cancel</button></div><p class="msg" id="of-msg"></p></form>');
    const f = $('#of-form');
    f.retailer.addEventListener('change', () => ($('#other-ret-wrap').hidden = f.retailer.value !== 'Other'));
    if (f.url) f.url.addEventListener('change', () => { const r = retailerFromUrl(f.url.value); if (r && RETAILERS.includes(r)) f.retailer.value = r; const n = orderFromUrl(f.url.value); if (n && !f.order_number.value) f.order_number.value = n; if (!f.order_url.value) f.order_url.value = f.url.value; });
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      const btn = f.querySelector('[type=submit]'); btn.disabled = true; $('#of-msg').textContent = 'Saving…';
      const numClean = (x) => { const s = String(x || '').replace(/[$,\s]/g, ''); return s === '' ? null : s; };
      const retailer = f.retailer.value === 'Other' ? (f.retailer_other.value.trim() || 'Other') : f.retailer.value;
      const body = { retailer, order_number: f.order_number.value.trim(), item: f.item.value.trim(), qty: f.qty.value || 1, order_date: f.order_date.value || null,
        unit_paid: numClean(f.unit_paid.value), total_paid: numClean(f.total_paid.value), status: f.status.value, pickup_store: f.pickup_store.value.trim(), location: f.location.value.trim(),
        order_url: f.order_url.value.trim(), notes: f.notes.value.trim(), source: o ? o.source : (source || 'manual') };
      if (o) body.id = o.id;
      try { await rpc('rd_order_bought_save', { p_key: KEY, p_order: body }); closeSheet(); toast('Order saved'); await loadOrders(); }
      catch (err) { $('#of-msg').className = 'msg err'; $('#of-msg').textContent = err.message; btn.disabled = false; }
    });
    const del = $('#of-del');
    if (del) del.addEventListener('click', async () => {
      if (!confirm('Delete this order from Orders Bought?')) return;
      try { await rpc('rd_order_bought_delete', { p_key: KEY, p_id: o.id }); closeSheet(); toast('Order deleted'); await loadOrders(); } catch (err) { toast(err.message); }
    });
  }
  function quickAddLink() {
    return location.origin + location.pathname + location.search + '#orders/add?store=&item=&order=&url=';
  }
  function openEmailInfo() {
    openSheet('Email order tracking', '<p>Orders Bought only lists things you <b>bought</b>. There are three ways in:</p>' +
      '<p><b>1. Email sync.</b> Order confirmations that land in <b>antmanfitness@gmail.com</b> (Best Buy, Apple, Walmart, Amazon, Target…) can be synced into this list, matched on store + order number so nothing doubles up.</p>' +
      '<p><b>2. Other email addresses.</b> If a store sends order emails somewhere else (for example Target), set that inbox to auto-forward order emails to <b>antmanfitness@gmail.com</b>.</p>' +
      '<p><b>3. Quick-add link.</b> Open a link like<br><code>#orders/add?store=Best%20Buy&amp;item=...&amp;order=...&amp;url=...</code><br>and the Log Order form opens pre-filled. Save it as a bookmark or share it to yourself.</p>' +
      '<div class="actions"><button class="btn" id="copy-quick2">Copy quick-add link</button><button class="btn" type="button" data-close>Done</button></div>');
  }
  async function copyText(t, ok) { try { await navigator.clipboard.writeText(t); toast(ok); } catch (e) { prompt('Copy:', t); } }

  // ---------- events ----------
  document.addEventListener('click', async (e) => {
    const t = e.target.closest('button, a');
    if (!t) return;
    if (t.dataset.tab) { if (t.dataset.tab === 'monitors') S.msub = S.msub || 'monitors'; show(t.dataset.tab); render(); return; }
    if (t.dataset.msub) { S.msub = t.dataset.msub; if (S.msub === 'alerts') markSeen(); render(); return; }
    if (t.hasAttribute('data-close')) { closeSheet(); return; }
    if (t.id === 'add-prod' || t.id === 'add-prod2') { openAddProduct(); return; }
    if (t.id === 'add-order') { openOrderSheet(null, {}, 'manual'); return; }
    if (t.dataset.editOrder) { const o = (S.orders || []).find((x) => String(x.id) === t.dataset.editOrder); if (o) openOrderSheet(o); return; }
    if (t.id === 'email-info' || t.id === 'email-info2') { openEmailInfo(); return; }
    if (t.id === 'copy-quick' || t.id === 'copy-quick2') { copyText(quickAddLink(), 'Quick-add link copied'); return; }
    if (t.id === 'copy-topic') { copyText(NTFY_TOPIC, 'Topic copied'); return; }
    if (t.id === 'member-pick') return;
    if (t.id === 'test-ping') {
      t.disabled = true; $('#ping-msg').textContent = 'Sending…';
      try { await command('test_notify', {}); $('#ping-msg').textContent = 'Test ping sent to ' + NTFY_TOPIC; } catch (err) { $('#ping-msg').textContent = 'Failed: ' + err.message; }
      t.disabled = false; return;
    }
    if (t.id === 'signout') { localStorage.removeItem('rd-session'); localStorage.removeItem('rd-key'); location.replace(location.pathname); return; }
    if (t.dataset.cmd) {
      const a = t.dataset.cmd;
      if (a === 'delete' && !confirm('Delete monitor "' + t.dataset.name + '"? Alert history is kept.')) return;
      t.disabled = true;
      try { await command(a, { id: t.dataset.id }); toast(a === 'delete' ? 'Deleted' : 'Done'); await loadAll(); } catch (err) { toast(err.message); t.disabled = false; }
    }
  });
  document.addEventListener('change', (e) => { if (e.target.id === 'member-pick') { try { localStorage.setItem('rd-member', e.target.value); } catch (x) {} toast('Saved'); } });
  $('#sheet-bg').addEventListener('click', closeSheet);
  $('#refresh').addEventListener('click', async () => { const b = $('#refresh'); b.classList.add('spin'); await loadAll(); if (S.tab === 'orders') await loadOrders(); b.classList.remove('spin'); });
  window.addEventListener('hashchange', routeHash);

  // ---------- boot ----------
  async function boot() {
    if (MODE === 'login' || MODE === 'friend' || (CFG && MODE === 'admin' && !KEY)) {
      $('#boot').classList.add('gone');
      $('#login').hidden = false;
      if (MODE === 'friend') $('#login-note').textContent = 'This dashboard is for the owner. Open your owner link with ?key=.';
      try { const m = sessionStorage.getItem('rd-login-msg'); if (m) { $('#login-msg').textContent = m; sessionStorage.removeItem('rd-login-msg'); } } catch (e) {}
      return;
    }
    $('#app').hidden = false;
    routeHash();
    await loadAll();
    if (S.tab === 'orders') await loadOrders();
    $('#boot').classList.add('gone');
    setInterval(() => { if (!document.hidden) loadAll(); }, 60000);
  }
  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await rpc('rd_login', { p_username: f.username.value.trim(), p_pass: f.password.value });
      localStorage.setItem('rd-session', JSON.stringify({ token: r.token, role: r.role, name: r.name, username: r.username, member_id: r.member_id }));
      if (r.role === 'admin') localStorage.removeItem('rd-key');
      location.replace(location.pathname + location.hash);
    } catch (err) { $('#login-msg').className = 'msg err'; $('#login-msg').textContent = err.message || 'Sign in failed'; }
  });
  boot();
})();
