// Bharosa Hisaab - Stage 2: logins, customers, opening balances, items, report, flags, change log.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { T } from './i18n.js';

const app = document.getElementById('app');
const configured = !SUPABASE_URL.startsWith('PASTE') && !SUPABASE_ANON_KEY.startsWith('PASTE');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } }
};

const S = {
  lang: store.get('bh-lang') === 'ur' ? 'ur' : 'en',
  session: null, me: null, biz: null, notLinked: false,
  view: 'customers', stack: [],
  customers: [], items: [], members: [], cust: null, entries: [], flags: [], openFlags: [], log: [],
  q: '', form: null, sheet: null, toast: '', busy: false, loading: false, loadErr: '', loginErr: '', csv: ''
};

// ---------- helpers ----------
const t = (k, v) => { let s = T[S.lang][k] ?? T.en[k] ?? k; if (v) for (const x in v) s = s.replace('{' + x + '}', v[x]); return s; };
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nm = o => !o ? '' : (S.lang === 'ur' ? (o.name_ur || o.name_en) : (o.name_en || o.name_ur)) || '';
const num = v => { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return Number.isFinite(n) ? n : NaN; };
const fmt = n => Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const money = n => S.lang === 'ur' ? fmt(n) + ' روپے' : 'Rs ' + fmt(n);
const todayPK = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
const fdate = d => {
  if (!d) return '';
  const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number);
  const a = Date.UTC(y, m - 1, dd), b = Date.parse(todayPK() + 'T00:00:00Z');
  const diff = Math.round((b - a) / 864e5);
  if (diff === 0) return t('today'); if (diff === 1) return t('yesterday');
  return new Date(a).toLocaleDateString(S.lang === 'ur' ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const ftime = ts => new Date(ts).toLocaleString(S.lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const isOwner = () => S.me?.role === 'owner';
const memberName = id => S.members.find(m => m.user_id === id)?.display_name || '—';
const errText = e => {
  const m = (e?.message || '') + ' ' + (e?.code || '');
  if (/one_opening_per_customer/.test(m)) return t('errDupOpening');
  if (/row-level security|42501|permission/.test(m)) return t('errDenied');
  return t('errGeneric');
};
function toast(msg) { S.toast = msg; render(); clearTimeout(toast.h); toast.h = setTimeout(() => { S.toast = ''; render(); }, 2600); }

const I = {
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3.2-6 6.5-6s6 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2 .6 3.3 2.6 3.5 6"/>',
  box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
  doc: '<path d="M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h7"/>',
  dots: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>'
};
const ic = (k, s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;

// ---------- data ----------
async function loadMe() {
  const { data, error } = await sb.from('members')
    .select('business_id, role, display_name, businesses(name_en, name_ur, address_en, address_ur)')
    .eq('user_id', S.session.user.id);
  if (error) { S.loadErr = [error.code, error.message, error.hint].filter(Boolean).join(' | '); return; }
  S.loadErr = '';
  if (!data.length) { S.notLinked = true; S.me = null; return; }
  S.notLinked = false; S.me = data[0]; S.biz = data[0].businesses;
  await Promise.all([loadCustomers(), loadMembers(), loadItems(), isOwner() ? loadOpenFlags() : null]);
}
async function safeLoadMe() {
  try { await loadMe(); } catch (e) { S.loadErr = String(e?.message || e); }
}
async function loadCustomers() {
  const { data, error } = await sb.from('customer_balances').select('*').eq('business_id', S.me.business_id).eq('active', true);
  if (error) return toast(errText(error));
  S.customers = data.sort((a, b) => nm(a).localeCompare(nm(b)));
}
async function loadMembers() {
  const { data } = await sb.from('members').select('user_id, display_name, role').eq('business_id', S.me.business_id);
  S.members = data || [];
}
async function loadItems() {
  const { data, error } = await sb.from('items').select('*').eq('business_id', S.me.business_id).eq('active', true);
  if (error) return toast(errText(error));
  S.items = data.sort((a, b) => nm(a).localeCompare(nm(b)));
}
async function loadEntries(cid) {
  const [e, f] = await Promise.all([
    sb.from('ledger_entries').select('*').eq('customer_id', cid).order('entry_date').order('created_at'),
    sb.from('flags').select('*').eq('business_id', S.me.business_id).is('resolved_at', null)
  ]);
  if (e.error) return toast(errText(e.error));
  S.entries = e.data; S.flags = f.data || [];
}
async function loadOpenFlags() {
  const { data } = await sb.from('flags').select('*, ledger_entries(kind, amount, entry_date, customer_id)').eq('business_id', S.me.business_id).is('resolved_at', null).order('created_at', { ascending: false });
  S.openFlags = data || [];
}
async function loadLog() {
  const { data, error } = await sb.from('audit_log').select('*').eq('business_id', S.me.business_id).order('changed_at', { ascending: false }).limit(200);
  if (error) return toast(errText(error));
  S.log = data;
}

// ---------- navigation ----------
async function go(view, opts = {}) {
  if (!opts.tab) S.stack.push(S.view); else S.stack = [];
  S.view = view; S.sheet = null; S.form = opts.form || null;
  if (opts.cust) S.cust = opts.cust;
  S.loading = true; render();
  if (view === 'cust') await loadEntries(S.cust);
  if (view === 'flags') await loadOpenFlags();
  if (view === 'log') await loadLog();
  if (view === 'customers' || view === 'report') await loadCustomers();
  S.loading = false; render();
}
function back() { S.view = S.stack.pop() || 'customers'; S.form = null; render(); }

// ---------- views ----------
function vLogin() {
  return `<div class="login"><h1>${t('app')}</h1><p class="d">${esc(nm({ name_en: 'Arslan Traders', name_ur: 'ارسلان ٹریڈرز' }))}</p>
  <form id="loginForm"><label for="em">${t('email')}</label><input id="em" type="email" autocomplete="username" required value="${esc(S.loginEmail || '')}">
  <label for="pw">${t('password')}</label><input id="pw" type="password" autocomplete="current-password" required>
  <div class="err">${esc(S.loginErr)}</div>
  <button class="btn full" style="margin-top:14px" ${S.busy ? 'disabled' : ''}>${S.busy ? t('signingIn') : t('signIn')}</button></form>
  <div class="pills" style="margin-top:20px">${langPills()}</div></div>`;
}
const langPills = () => `<button data-lang="en" aria-pressed="${S.lang === 'en'}">English</button><button data-lang="ur" aria-pressed="${S.lang === 'ur'}">اردو</button>`;

function custRows() {
  const q = S.q.trim().toLowerCase();
  const list = S.customers.filter(c => !q || (c.name_en || '').toLowerCase().includes(q) || (c.name_ur || '').includes(q) || (c.phone || '').includes(q));
  if (!list.length) return `<div class="empty">—</div>`;
  return list.map(c => `<button class="row" data-cust="${esc(c.customer_id)}"><span class="m"><span class="n">${esc(nm(c))}</span><br><span class="d">${c.opening_date ? '' : `<span class="chip y">${t('noOpening')}</span>`}${esc(c.phone || '')}</span></span><span class="amt">${money(c.balance)}</span></button>`).join('');
}
function vCustomers() {
  const total = S.customers.reduce((a, c) => a + Number(c.balance), 0);
  return `<div class="sum"><div><div class="k">${t('totalBalance')}</div><div class="v">${money(total)}</div></div><div class="k">${t('nCustomers', { n: S.customers.length })}</div></div>
  <input id="q" type="search" style="margin-top:12px" placeholder="${t('search')}" aria-label="${t('search')}" value="${esc(S.q)}">
  <div id="clist">${custRows()}</div>
  <button class="btn full" style="margin-top:14px" data-act="newcust">${t('addCustomer')}</button>`;
}
function vCust() {
  const c = S.customers.find(x => x.customer_id === S.cust); if (!c) return `<div class="empty">${t('loading')}</div>`;
  const live = S.entries.filter(e => !e.deleted);
  const hasOpening = live.some(e => e.kind === 'opening');
  let bal = 0;
  const rows = S.entries.map(e => {
    if (!e.deleted) bal += e.kind === 'payment' ? -e.amount : e.kind === 'sale' ? e.amount - e.cash_paid : Number(e.amount);
    const fl = S.flags.some(f => f.entry_id === e.id);
    return `<button class="row" data-entry="${esc(e.id)}"><span class="m"><span class="n">${t(e.kind)}</span><br><span class="d">${fdate(e.entry_date)}${e.note ? ' · ' + esc(e.note) : ''} ${e.deleted ? `<span class="chip r">${t('deleted')}</span>` : ''} ${fl ? `<span class="chip y">${t('flag')}</span>` : ''}</span></span><span><span class="amt ${e.deleted ? 'd' : ''}" style="${e.deleted ? 'text-decoration:line-through' : ''}">${money(e.amount)}</span><br><span class="d amt">${t('balance')} ${money(bal)}</span></span></button>`;
  }).reverse().join('');
  return `<div class="sum"><div><div class="k">${t('balance')}</div><div class="v">${money(c.balance)}</div></div><div class="k">${esc(c.phone || '')}</div></div>
  <div class="btns">${hasOpening ? '' : `<button class="btn" data-act="opening">${t('addOpening')}</button>`}${isOwner() ? `<button class="btn o" data-act="editcust">${t('editCustomer')}</button>` : ''}</div>
  <h3>${t('entries')}</h3>${rows || `<div class="empty">${t('noEntries')}</div>`}`;
}
function vCustForm() {
  const f = S.form;
  return `<form id="custForm"><label for="fn">${t('nameEn')}</label><input id="fn" name="name_en" value="${esc(f.name_en)}" autocomplete="off">
  <label for="fu">${t('nameUr')}</label><input id="fu" name="name_ur" dir="rtl" value="${esc(f.name_ur)}" autocomplete="off">
  <label for="fp">${t('phone')}</label><input id="fp" name="phone" inputmode="tel" value="${esc(f.phone)}" placeholder="03xx xxxxxxx">
  ${f.id ? '' : `<label for="fo">${t('openingAmt')}</label><input id="fo" name="opening" inputmode="decimal" value="${esc(f.opening)}">
  <label for="fd">${t('openingDate')}</label><input id="fd" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">`}
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div>
  ${f.id && isOwner() ? `<button type="button" class="btn o full" style="margin-top:10px" data-act="deactivate">${t('deactivate')}</button>` : ''}</form>`;
}
function vOpeningForm() {
  const f = S.form;
  return `<form id="openForm"><h2>${esc(nm(S.customers.find(x => x.customer_id === S.cust)))}</h2>
  <label for="oa">${t('openingAmt')}</label><input id="oa" name="opening" inputmode="decimal" value="${esc(f.opening)}">
  <label for="od">${t('openingDate')}</label><input id="od" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function vItems() {
  const rows = S.items.map(i => `<button class="row" data-item="${esc(i.id)}" ${isOwner() ? '' : 'style="cursor:default"'}><span class="m n">${esc(nm(i))}</span><span class="d">${t(i.unit)}</span></button>`).join('');
  return `${rows || `<div class="empty">${t('noItems')}</div>`}<button class="btn full" style="margin-top:14px" data-act="newitem">${t('addItem')}</button>`;
}
function vItemForm() {
  const f = S.form;
  return `<form id="itemForm"><label for="in">${t('nameEn')}</label><input id="in" name="name_en" value="${esc(f.name_en)}">
  <label for="iu">${t('nameUr')}</label><input id="iu" name="name_ur" dir="rtl" value="${esc(f.name_ur)}">
  <label for="un">${t('unit')}</label><select id="un" name="unit">${['peti', 'bori', 'dozen', 'kg', 'other'].map(u => `<option value="${u}" ${f.unit === u ? 'selected' : ''}>${t(u)}</option>`).join('')}</select>
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function vReport() {
  const withO = S.customers.filter(c => c.opening_date).sort((a, b) => nm(a).localeCompare(nm(b)));
  const without = S.customers.filter(c => !c.opening_date);
  const total = withO.reduce((a, c) => a + Number(c.opening), 0);
  return `<h2>${t('reportTitle')}</h2><p class="d">${t('reportLead')}</p>
  <div class="scroll"><table class="tbl"><thead><tr><th>${t('customers')}</th><th>${t('editDate')}</th><th class="num">${t('opening')}</th></tr></thead>
  <tbody>${withO.map(c => `<tr><td>${esc(nm(c))}</td><td>${fdate(c.opening_date)}</td><td class="num">${fmt(c.opening)}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td>${t('total')} (${withO.length})</td><td></td><td class="num">${fmt(total)}</td></tr></tfoot></table></div>
  ${without.length ? `<h3>${t('withoutOpening')} (${without.length})</h3>${without.map(c => `<div class="log">${esc(nm(c))}</div>`).join('')}` : ''}
  <button class="btn o full" style="margin-top:14px" data-act="csv">${t('copyCsv')}</button>
  ${S.csv ? `<p class="d">${t('copyFail')}</p><pre class="csv">${esc(S.csv)}</pre>` : ''}`;
}
function vMore() {
  return `<div class="card"><p>${t('signedInAs', { name: esc(S.me.display_name), role: t(S.me.role) })}</p><p>${esc(nm(S.biz))}</p></div>
  <label>${t('language')}</label><div class="pills">${langPills()}</div>
  ${isOwner() ? `<button class="row" data-go="flags" style="margin-top:12px"><span class="m n">${t('flags')}</span><span class="chip ${S.openFlags.length ? 'y' : ''}">${S.openFlags.length}</span></button>
  <button class="row" data-go="log"><span class="m n">${t('log')}</span></button>` : ''}
  <button class="btn o full" style="margin-top:20px" data-act="signout">${t('signOut')}</button>`;
}
function vFlags() {
  if (!S.openFlags.length) return `<div class="empty">${t('noFlags')}</div>`;
  return S.openFlags.map(f => { const e = f.ledger_entries || {}; const c = S.customers.find(x => x.customer_id === e.customer_id);
    return `<div class="row" style="cursor:default"><span class="m"><span class="n">${esc(nm(c))} · ${t(e.kind)} ${money(e.amount)}</span><br><span class="d">${esc(f.note || '')} · ${esc(memberName(f.created_by))} · ${ftime(f.created_at)}</span></span><span style="display:grid;gap:6px"><button class="btn o" data-open="${esc(e.customer_id)}">${t('entry')}</button><button class="btn" data-resolve="${esc(f.id)}">${t('resolve')}</button></span></div>`; }).join('');
}
function logLine(l) {
  const verb = l.action === 'INSERT' ? t('added') : l.action === 'DELETE' ? t('removed') : t('changed');
  const o = l.old_data || {}, n = l.new_data || {}, r = Object.keys(n).length ? n : o;
  const label = nm(r) || (r.kind ? t(r.kind) + ' ' + money(r.amount) : '') || '';
  const skip = ['created_at', 'updated_at'];
  const diffs = l.action === 'UPDATE' ? Object.keys(n).filter(k => !skip.includes(k) && JSON.stringify(n[k]) !== JSON.stringify(o[k])).map(k => `${esc(k)}: ${esc(o[k] ?? '—')} → ${esc(n[k] ?? '—')}`).join('; ') : '';
  return `<div class="log"><b>${t('t_' + l.table_name)}</b> ${verb}: ${esc(label)}${diffs ? '<br>' + diffs : ''}<br><span class="d">${ftime(l.changed_at)} · ${esc(memberName(l.changed_by))}</span></div>`;
}
const vLog = () => S.log.length ? S.log.map(logLine).join('') : `<div class="empty">${t('noLog')}</div>`;

function sheet() {
  if (!S.sheet) return '';
  const e = S.entries.find(x => x.id === S.sheet.entry); if (!e) return '';
  const body = isOwner() && !e.deleted
    ? `<form id="entryForm"><label for="ea">${t('editAmount')}</label><input id="ea" name="amount" inputmode="decimal" value="${esc(e.amount)}">
      <label for="ed">${t('editDate')}</label><input id="ed" name="date" type="date" value="${esc(e.entry_date)}" max="${todayPK()}">
      <div class="err" id="eerr"></div>
      <div class="btns"><button type="button" class="btn r" data-act="delentry">${t('del')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('saveChange')}</button></div></form>`
    : e.deleted ? `<p class="d">${t('deleted')}${e.note ? ': ' + esc(e.note) : ''}</p>`
    : `<p class="d">${t('ownerOnly')}</p><form id="flagForm"><label for="fnote">${t('flagNote')}</label><input id="fnote" name="note" autocomplete="off"><button class="btn full" style="margin-top:12px" ${S.busy ? 'disabled' : ''}>${ic('flag', 18)}${t('flag')}</button></form>`;
  return `<div class="shade" data-act="close"><div class="sheet" role="dialog" aria-modal="true"><h4>${t(e.kind)} · ${fdate(e.entry_date)}</h4><div class="amt" style="text-align:start;font-size:22px">${money(e.amount)}</div>${body}</div></div>`;
}

const TITLES = { customers: 'customers', items: 'items', report: 'report', more: 'more', flags: 'flags', log: 'log', custform: 'addCustomer', openingform: 'addOpening', itemform: 'addItem' };
function render() {
  app.dir = S.lang === 'ur' ? 'rtl' : 'ltr'; app.lang = S.lang; document.documentElement.lang = S.lang;
  if (!configured) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><h2>${t('setupTitle')}</h2><p>${t('setupText')}</p></div>`; return; }
  if (!S.session) { app.innerHTML = vLogin(); return; }
  if (S.notLinked) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><p>${t('notLinked')}</p><button class="btn o" data-act="signout">${t('signOut')}</button></div>`; return; }
  if (!S.me && S.loadErr) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><p>${t('loadFail')}</p><pre class="csv">${esc(S.loadErr)}</pre><div class="btns"><button class="btn" data-act="retry">${t('retry')}</button><button class="btn o" data-act="signout">${t('signOut')}</button></div></div>`; return; }
  if (!S.me) { app.innerHTML = `<p class="boot">${t('loading')}</p>`; return; }
  const v = S.view, deep = S.stack.length > 0;
  let title = v === 'cust' ? esc(nm(S.customers.find(x => x.customer_id === S.cust))) : v === 'customers' ? esc(nm(S.biz)) : t(TITLES[v]);
  if (v === 'custform' && S.form?.id) title = t('editCustomer');
  if (v === 'itemform' && S.form?.id) title = t('editItem');
  const views = { customers: vCustomers, cust: vCust, custform: vCustForm, openingform: vOpeningForm, items: vItems, itemform: vItemForm, report: vReport, more: vMore, flags: vFlags, log: vLog };
  const tabs = [['customers', 'users'], ['items', 'box'], ['report', 'doc'], ['more', 'dots']];
  const cur = ['customers', 'items', 'report', 'more'].includes(v) ? v : '';
  app.innerHTML = `<header class="bar">${deep ? `<button class="ib" data-act="back" aria-label="${t('back')}"><span class="flip">${ic('back')}</span></button>` : ''}<h1>${title}</h1><span class="rc">${t(S.me.role)}</span></header>
  <main class="scr">${S.loading && v !== 'custform' ? `<div class="empty">${t('loading')}</div>` : views[v]()}</main>
  <nav class="nav">${tabs.map(([k, i]) => `<button data-tab="${k}" ${cur === k ? 'aria-current="page"' : ''}>${ic(i)}${t(k)}</button>`).join('')}</nav>
  ${sheet()}${S.toast ? `<div class="toast" role="status">${esc(S.toast)}</div>` : ''}`;
}

// ---------- actions ----------
async function saveCustomer(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null, phone: f.phone.replace(/[^\d+]/g, '') || null };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  const op = f.id ? null : (f.opening === '' ? null : num(f.opening));
  if (op !== null && !(op >= 0)) { f.err = t('errAmount'); return render(); }
  if (op !== null && !f.date) { f.err = t('errDate'); return render(); }
  S.busy = true; render();
  let res;
  if (f.id) res = await sb.from('customers').update(row).eq('id', f.id).select().single();
  else res = await sb.from('customers').insert({ ...row, business_id: S.me.business_id }).select().single();
  if (!res.error && op !== null) {
    const r2 = await sb.from('ledger_entries').insert({ business_id: S.me.business_id, customer_id: res.data.id, kind: 'opening', amount: op, entry_date: f.date });
    if (r2.error) res = r2;
  }
  S.busy = false;
  if (res.error) { f.err = errText(res.error); return render(); }
  await loadCustomers(); toast(t('saved'));
  S.stack = ['customers']; S.view = 'cust'; S.cust = f.id || res.data.id; S.form = null;
  await loadEntries(S.cust); render();
}
async function saveOpening(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const op = num(f.opening);
  if (!(op >= 0) || f.opening === '') { f.err = t('errAmount'); return render(); }
  if (!f.date) { f.err = t('errDate'); return render(); }
  S.busy = true; render();
  const { error } = await sb.from('ledger_entries').insert({ business_id: S.me.business_id, customer_id: S.cust, kind: 'opening', amount: op, entry_date: f.date });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await loadCustomers(); toast(t('saved')); S.view = 'cust'; S.stack = ['customers']; S.form = null; await loadEntries(S.cust); render();
}
async function saveItem(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null, unit: f.unit };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  S.busy = true; render();
  const res = f.id ? await sb.from('items').update(row).eq('id', f.id) : await sb.from('items').insert({ ...row, business_id: S.me.business_id });
  S.busy = false;
  if (res.error) { f.err = errText(res.error); return render(); }
  await loadItems(); toast(t('saved')); S.view = 'items'; S.stack = []; S.form = null; render();
}
async function saveEntry(fd) {
  const e = S.entries.find(x => x.id === S.sheet.entry);
  const amount = num(fd.get('amount')), date = fd.get('date');
  const msg = document.getElementById('eerr');
  if (!(amount >= 0)) { msg.textContent = t('errAmount'); return; }
  if (!date) { msg.textContent = t('errDate'); return; }
  const { error } = await sb.from('ledger_entries').update({ amount, entry_date: date }).eq('id', e.id);
  if (error) { msg.textContent = errText(error); return; }
  await afterEntryChange(e.id);
}
async function deleteEntry() {
  const e = S.entries.find(x => x.id === S.sheet.entry);
  const { error } = await sb.from('ledger_entries').update({ deleted: true }).eq('id', e.id);
  if (error) { document.getElementById('eerr').textContent = errText(error); return; }
  await afterEntryChange(e.id);
}
async function afterEntryChange(entryId) {
  // a corrected entry closes any open flag on it
  const open = S.flags.filter(f => f.entry_id === entryId);
  for (const f of open) await sb.from('flags').update({ resolved_at: new Date().toISOString(), resolved_by: S.session.user.id }).eq('id', f.id);
  S.sheet = null; await Promise.all([loadCustomers(), loadEntries(S.cust), loadOpenFlags()]); toast(t('saved'));
}
async function flagEntry(fd) {
  const { error } = await sb.from('flags').insert({ business_id: S.me.business_id, entry_id: S.sheet.entry, note: String(fd.get('note') || '').trim() || null });
  if (error) return toast(errText(error));
  S.sheet = null; await loadEntries(S.cust); toast(t('flagged'));
}
async function copyCsv() {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = S.customers.filter(c => c.opening_date).sort((a, b) => nm(a).localeCompare(nm(b)));
  const total = rows.reduce((a, c) => a + Number(c.opening), 0);
  const csv = ['Customer (English),Customer (Urdu),Phone,Date,Opening balance', ...rows.map(c => [c.name_en, c.name_ur, c.phone, c.opening_date, c.opening].map(q).join(',')), ['Total', '', '', '', total].map(q).join(',')].join('\n');
  try { await navigator.clipboard.writeText(csv); S.csv = ''; toast(t('copied')); } catch { S.csv = csv; render(); }
}

// ---------- events ----------
app.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act],[data-tab],[data-cust],[data-entry],[data-item],[data-go],[data-lang],[data-resolve],[data-open]'); if (!el) return;
  const d = el.dataset;
  if (d.act === 'close' && ev.target !== el) return;
  if (d.lang) { S.lang = d.lang; store.set('bh-lang', d.lang); return render(); }
  if (d.tab) return go(d.tab, { tab: true });
  if (d.cust) return go('cust', { cust: d.cust });
  if (d.open) { S.stack = ['customers']; S.view = 'cust'; S.cust = d.open; await loadEntries(d.open); return render(); }
  if (d.entry) { S.sheet = { entry: d.entry }; return render(); }
  if (d.item) { if (!isOwner()) return; const i = S.items.find(x => x.id === d.item); return go('itemform', { form: { id: i.id, name_en: i.name_en || '', name_ur: i.name_ur || '', unit: i.unit } }); }
  if (d.go) return go(d.go);
  if (d.resolve) { await sb.from('flags').update({ resolved_at: new Date().toISOString(), resolved_by: S.session.user.id }).eq('id', d.resolve); await loadOpenFlags(); toast(t('saved')); return; }
  switch (d.act) {
    case 'back': return back();
    case 'close': S.sheet = null; return render();
    case 'newcust': return go('custform', { form: { name_en: '', name_ur: '', phone: '', opening: '', date: todayPK() } });
    case 'editcust': { const c = S.customers.find(x => x.customer_id === S.cust); return go('custform', { form: { id: c.customer_id, name_en: c.name_en || '', name_ur: c.name_ur || '', phone: c.phone || '' } }); }
    case 'opening': return go('openingform', { form: { opening: '', date: todayPK() } });
    case 'newitem': return go('itemform', { form: { name_en: '', name_ur: '', unit: 'peti' } });
    case 'deactivate': { const { error } = await sb.from('customers').update({ active: false }).eq('id', S.form.id); if (error) return toast(errText(error)); await loadCustomers(); toast(t('saved')); return go('customers', { tab: true }); }
    case 'delentry': return deleteEntry();
    case 'csv': return copyCsv();
    case 'retry': S.loadErr = ''; render(); await safeLoadMe(); return render();
    case 'signout': await sb.auth.signOut(); S.session = null; S.me = null; S.notLinked = false; S.view = 'customers'; S.stack = []; return render();
  }
});
app.addEventListener('submit', async ev => {
  ev.preventDefault();
  const fd = new FormData(ev.target);
  switch (ev.target.id) {
    case 'loginForm': {
      const pw = document.getElementById('pw')?.value || '';
      S.loginEmail = document.getElementById('em')?.value || ''; S.busy = true; S.loginErr = ''; render();
      const { data, error } = await sb.auth.signInWithPassword({ email: S.loginEmail, password: pw });
      S.busy = false;
      if (error) { S.loginErr = t('badLogin'); return render(); }
      S.session = data.session; render(); await safeLoadMe(); return render();
    }
    case 'custForm': return saveCustomer(fd);
    case 'openForm': return saveOpening(fd);
    case 'itemForm': return saveItem(fd);
    case 'entryForm': return saveEntry(fd);
    case 'flagForm': return flagEntry(fd);
  }
});
app.addEventListener('input', ev => {
  if (ev.target.id === 'q') { S.q = ev.target.value; const l = document.getElementById('clist'); if (l) l.innerHTML = custRows(); }
});

// ---------- start ----------
(async () => {
  render();
  if (!configured) return;
  const { data } = await sb.auth.getSession();
  S.session = data.session;
  sb.auth.onAuthStateChange((_e, s) => { if (!s && S.session) { S.session = null; S.me = null; render(); } });
  if (S.session) await safeLoadMe();
  render();
})();
