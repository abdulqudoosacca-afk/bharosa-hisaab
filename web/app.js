// Bharosa Hisaab - Stage 3: home with overdue list, lots, bills, payments, ledgers, WhatsApp statement + voice note.
// Stage 2 parts (logins, customers, opening balances, items, report, flags, change log) are kept.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { T } from './i18n.js';

const app = document.getElementById('app');
const configured = !SUPABASE_URL.startsWith('PASTE') && !SUPABASE_ANON_KEY.startsWith('PASTE');
const sb = configured ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;
const UNITS = ['peti', 'bori', 'dozen', 'kg', 'other'];
const METHODS = ['cash', 'bank', 'jazzcash', 'easypaisa'];

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage unavailable */ } }
};

const S = {
  lang: store.get('bh-lang') === 'ur' ? 'ur' : 'en',
  session: null, me: null, biz: null, notLinked: false,
  view: 'home', stack: [],
  customers: [], overdue: {}, items: [], sources: [], lots: [], lotSales: {}, members: [], todayEntries: [], voice: null,
  expCats: [], expenses: [], expToday: 0, expPeriod: 'today',
  cust: null, entries: [], lines: [], credits: [], flags: [], openFlags: [], log: [],
  q: '', form: null, sheet: null, toast: '', busy: false, loading: false, loadErr: '', loginErr: '', csv: '', loginEmail: ''
};

// ---------- helpers ----------
const tl = (lang, k, v) => { let s = T[lang][k] ?? T.en[k] ?? k; if (v) for (const x in v) s = s.replace('{' + x + '}', v[x]); return s; };
const t = (k, v) => tl(S.lang, k, v);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nmL = (lang, o) => !o ? '' : (lang === 'ur' ? (o.name_ur || o.name_en) : (o.name_en || o.name_ur)) || '';
const nm = o => nmL(S.lang, o);
const num = v => { const n = Number(String(v ?? '').replace(/[^\d.]/g, '')); return String(v ?? '').trim() === '' ? NaN : (Number.isFinite(n) ? n : NaN); };
const fmt = n => Number(n || 0).toLocaleString('en-PK', { maximumFractionDigits: 2 });
const moneyL = (lang, n) => lang === 'ur' ? fmt(n) + ' روپے' : 'Rs ' + fmt(n);
const money = n => moneyL(S.lang, n);
const todayPK = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Karachi' }).format(new Date());
const dayDiff = d => { const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number); return Math.round((Date.parse(todayPK() + 'T00:00:00Z') - Date.UTC(y, m - 1, dd)) / 864e5); };
const fdateL = (lang, d) => {
  if (!d) return '';
  const diff = dayDiff(d);
  if (diff === 0) return tl(lang, 'today'); if (diff === 1) return tl(lang, 'yesterday');
  const [y, m, dd] = String(d).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, dd)).toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};
const fdate = d => fdateL(S.lang, d);
const ftime = ts => new Date(ts).toLocaleString(S.lang === 'ur' ? 'ur-PK' : 'en-GB', { timeZone: 'Asia/Karachi', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const daysTxt = n => n === 1 ? t('day1') : t('days', { n });
const isOwner = () => S.me?.role === 'owner';
const memberName = id => S.members.find(m => m.user_id === id)?.display_name || '—';
const cust = id => S.customers.find(c => c.customer_id === id);
const lotById = id => S.lots.find(l => l.id === id);
const itemById = id => S.items.find(i => i.id === id);
const srcById = id => S.sources.find(s => s.id === id);
const catById = id => S.expCats.find(c => c.id === id);
const lotLabel = l => !l ? '' : `${nm(itemById(l.item_id))} · ${nm(srcById(l.source_id))} · ${t('lotNo', { n: l.lot_no })} · ${fdate(l.arrived_on)}`;
const waPhone = p => { const d = String(p || '').replace(/\D/g, ''); if (/^0\d{10}$/.test(d)) return '92' + d.slice(1); if (/^3\d{9}$/.test(d)) return '92' + d; return d; };
const errText = e => {
  const m = (e?.message || '') + ' ' + (e?.code || '');
  if (/one_opening_per_customer/.test(m)) return t('errDupOpening');
  if (/before today/.test(m)) return t('errBackdate');
  if (/more than the payment/.test(m)) return t('errPicks');
  if (/cash_not_above_total/.test(m)) return t('errCash');
  if (/row-level security|42501|permission|Not allowed/.test(m)) return t('errDenied');
  return t('errGeneric');
};
// ---------- animations: screens slide, panels rise, saved tick, button press (CSS) ----------
let navDir = 'tab', lastView = null, pendingAnim = null, lastSheet = null, animCls = '', animStart = 0;
function tick() {
  const el = document.createElement('div'); el.className = 'tick';
  el.innerHTML = '<div><svg width="64" height="64" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>';
  document.body.appendChild(el); setTimeout(() => el.remove(), 1000);
}
function closeSheet() {
  const sh = app.querySelector('.shade');
  if (!sh) { S.sheet = null; return render(); }
  sh.classList.remove('anim'); sh.classList.add('closing');
  setTimeout(() => { S.sheet = null; render(); }, 180);
}
function animate() {
  if (S.view !== lastView) { pendingAnim = lastView === null ? null : navDir; lastView = S.view; navDir = 'fwd'; }
  const showingLoading = S.loading && !['custform', 'bill', 'pay', 'lotform'].includes(S.view);
  const sc = app.querySelector('.scr');
  if (sc && pendingAnim && !showingLoading) {
    animCls = pendingAnim === 'back' ? 'in-back' : pendingAnim === 'tab' ? 'in-tab' : 'in-fwd'; animStart = performance.now(); pendingAnim = null;
    sc.classList.add(animCls);
  } else if (sc && animCls && !showingLoading && performance.now() - animStart < 260) {
    // a refresh while the slide is still running: carry on from where it was instead of jumping
    sc.style.animationDelay = -(performance.now() - animStart) + 'ms'; sc.classList.add(animCls);
  }
  const sk = S.sheet ? JSON.stringify([S.sheet.k, S.sheet.entry, S.sheet.c, S.sheet.lot]) : null, sh = app.querySelector('.shade');
  if (sh && sk !== lastSheet) sh.classList.add('anim');
  lastSheet = sk;
}
function toast(msg) { if (String(msg).startsWith(t('saved')) || msg === t('flagged')) tick(); S.toast = msg; render(); clearTimeout(toast.h); toast.h = setTimeout(() => { S.toast = ''; render(); }, 2600); }

const I = {
  home: '<path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.5-4 3.2-6 6.5-6s6 2 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2 .6 3.3 2.6 3.5 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', box: '<path d="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8"/>',
  dots: '<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>',
  back: '<path d="M15 5l-7 7 7 7"/>', flag: '<path d="M5 21V4h11l-2 4 2 4H5"/>',
  wa: '<path d="M4 20l1.3-4A8 8 0 1 1 8 18.7z"/><path d="M9 9.5c.3 2.3 2.2 4.2 4.5 4.5l1.2-1.3 2 1-.4 1.6c-3.7.4-8.1-4-7.7-7.7L10.2 7l1 2z"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>'
};
const ic = (k, s = 22) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${I[k]}</svg>`;

// ---------- data ----------
const B = () => S.me.business_id;
async function loadMe() {
  const { data, error } = await sb.from('members')
    .select('business_id, role, display_name, businesses(name_en, name_ur, address_en, address_ur)')
    .eq('user_id', S.session.user.id);
  if (error) { S.loadErr = [error.code, error.message, error.hint].filter(Boolean).join(' | '); return; }
  S.loadErr = '';
  if (!data.length) { S.notLinked = true; S.me = null; return; }
  S.notLinked = false; S.me = data[0]; S.biz = data[0].businesses;
  await Promise.all([loadCustomers(), loadMembers(), loadItems(), loadSources(), loadLots(), loadVoice(), loadExpCats(), loadToday(), isOwner() ? loadOpenFlags() : null]);
}
async function safeLoadMe() { try { await loadMe(); } catch (e) { S.loadErr = String(e?.message || e); } if (S.me) { await restoreDraft(); guard(); } }

// ---------- keep half-filled forms safe (a phone call or the Back button can reload the page) ----------
const FORM_VIEWS = ['custform', 'openingform', 'bill', 'pay', 'lotform', 'sourceform', 'itemform', 'expform', 'expcatform'];
const draftKey = () => 'bh-draft-' + (S.session?.user?.id || '');
const hasContent = f => !!f && (['customer', 'amount', 'name_en', 'name_ur', 'phone', 'opening', 'qty', 'source_id', 'item_id', 'city', 'cash', 'category_id', 'note']
  .some(k => String(f[k] ?? '').trim() !== '') || (f.lines || []).some(l => l.lot_id || String(l.amount ?? '').trim() !== ''));
function saveDraft() {
  if (!S.me) return;
  if (FORM_VIEWS.includes(S.view) && hasContent(S.form)) {
    const { open, err, ...form } = S.form;
    store.set(draftKey(), JSON.stringify({ at: Date.now(), view: S.view, form, cust: S.cust, stack: S.stack.map(x => ({ view: x.view, form: x.form ? { ...x.form, open: undefined, err: undefined } : null })) }));
  } else { try { localStorage.removeItem(draftKey()); } catch { /* storage unavailable */ } }
}
async function restoreDraft() {
  let d = null; try { d = JSON.parse(store.get(draftKey()) || 'null'); } catch { d = null; }
  if (!d || !FORM_VIEWS.includes(d.view) || Date.now() - d.at > 24 * 3600e3) return;
  S.view = d.view; S.form = { ...d.form, err: '' }; S.cust = d.cust; S.stack = d.stack || []; navDir = 'tab';
  if (S.view === 'pay' && S.form.customer) { S.form.picks ||= {}; await loadPayCredits(); }
  if (S.view === 'cust' && S.cust) await loadEntries(S.cust);
  S.toast = t('draftRestored'); clearTimeout(toast.h); toast.h = setTimeout(() => { S.toast = ''; render(); }, 3000);
}
// The phone's Back button moves back inside the app instead of leaving it
let exitArmed = false;
function guard() { try { if (!history.state?.bh) history.pushState({ bh: 1 }, ''); } catch { /* history unavailable */ } }
window.addEventListener('popstate', () => {
  if (!S.me) return;
  const again = () => { try { history.pushState({ bh: 1 }, ''); } catch { /* history unavailable */ } };
  if (S.sheet) { closeSheet(); return again(); }
  if (S.stack.length) { back(); return again(); }
  if (S.view !== 'home') { go('home', { tab: true }); return again(); }
  if (!exitArmed) { exitArmed = true; toast(t('backExit')); setTimeout(() => { exitArmed = false; again(); }, 2500); }
});
async function loadCustomers() {
  const [c, o] = await Promise.all([
    sb.from('customer_balances').select('*').eq('business_id', B()).eq('active', true),
    sb.rpc('customer_overdue', { b: B() })
  ]);
  if (c.error) return toast(errText(c.error));
  S.customers = c.data.sort((a, b) => nm(a).localeCompare(nm(b)));
  S.overdue = {}; for (const r of o.data || []) S.overdue[r.customer_id] = r;
  const { data } = await sb.from('customers').select('id, lang').eq('business_id', B());
  for (const r of data || []) { const x = cust(r.id); if (x) x.lang = r.lang; }
}
async function loadMembers() { const { data } = await sb.from('members').select('user_id, display_name, role').eq('business_id', B()); S.members = data || []; }
async function loadItems() { const { data } = await sb.from('items').select('*').eq('business_id', B()).eq('active', true); S.items = (data || []).sort((a, b) => nm(a).localeCompare(nm(b))); }
async function loadSources() { const { data } = await sb.from('sources').select('*').eq('business_id', B()).eq('active', true); S.sources = (data || []).sort((a, b) => nm(a).localeCompare(nm(b))); }
async function loadLots() {
  const since = new Date(Date.parse(todayPK() + 'T00:00:00Z') - 30 * 864e5).toISOString().slice(0, 10);
  const [l, s] = await Promise.all([
    sb.from('lots').select('*').eq('business_id', B()).eq('deleted', false).gte('arrived_on', since).order('lot_no', { ascending: false }),
    sb.from('lot_sales').select('*').eq('business_id', B())
  ]);
  S.lots = l.data || []; S.lotSales = {}; for (const r of s.data || []) S.lotSales[r.lot_id] = r;
}
async function loadVoice() { const { data } = await sb.from('voice_notes').select('*').eq('business_id', B()); S.voice = data?.[0] || null; S.voiceFile = null; }
async function loadToday() {
  const { data } = await sb.from('ledger_entries').select('kind, amount, cash_paid, customer_id').eq('business_id', B()).eq('entry_date', todayPK()).eq('deleted', false);
  S.todayEntries = data || [];
  if (isOwner()) { const r = await sb.from('expenses').select('amount').eq('business_id', B()).eq('spent_on', todayPK()).eq('deleted', false); S.expToday = (r.data || []).reduce((a, e) => a + Number(e.amount), 0); }
}
// ---------- expenses: the munshi only enters; the owner sees, edits and reports ----------
async function loadExpCats() {
  const { data } = await sb.from('expense_categories').select('*').eq('business_id', B()).eq('active', true);
  S.expCats = (data || []).sort((a, b) => a.sort - b.sort || nm(a).localeCompare(nm(b)));
}
function expRange() {
  const t0 = todayPK(); if (S.expPeriod === 'today') return [t0, t0];
  let [y, m] = t0.split('-').map(Number);
  if (S.expPeriod === 'last') { m -= 1; if (!m) { m = 12; y -= 1; } }
  const first = `${y}-${String(m).padStart(2, '0')}-01`;
  return [first, S.expPeriod === 'month' ? t0 : new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)];
}
async function loadExpenses() {
  const [a, b] = expRange();
  const { data, error } = await sb.from('expenses').select('*').eq('business_id', B()).eq('deleted', false).gte('spent_on', a).lte('spent_on', b).order('spent_on', { ascending: false }).order('created_at', { ascending: false });
  if (error) return toast(errText(error));
  S.expenses = data || [];
  const missing = [...new Set(S.expenses.map(e => e.lot_id).filter(id => id && !lotById(id)))];
  if (missing.length) { const r = await sb.from('lots').select('*').in('id', missing); S.lots.push(...(r.data || [])); }
}
async function loadEntries(cid) {
  const [e, f, c] = await Promise.all([
    sb.from('ledger_entries').select('*').eq('customer_id', cid).order('entry_date').order('created_at'),
    sb.from('flags').select('*').eq('business_id', B()).is('resolved_at', null),
    sb.rpc('customer_credits', { c: cid })
  ]);
  if (e.error) return toast(errText(e.error));
  S.entries = e.data; S.flags = f.data || []; S.credits = c.data || [];
  const ids = S.entries.filter(x => x.kind === 'sale').map(x => x.id);
  S.lines = [];
  if (ids.length) { const { data } = await sb.from('bill_lines').select('*').in('bill_id', ids); S.lines = data || []; }
  // lots older than 30 days referenced by these bills
  const missing = [...new Set(S.lines.map(l => l.lot_id).filter(id => !lotById(id)))];
  if (missing.length) { const { data } = await sb.from('lots').select('*').in('id', missing); S.lots.push(...(data || [])); }
}
async function loadOpenFlags() {
  const { data } = await sb.from('flags').select('*, ledger_entries(kind, amount, entry_date, customer_id, bill_no)').eq('business_id', B()).is('resolved_at', null).order('created_at', { ascending: false });
  S.openFlags = data || [];
}
async function loadLog() {
  const { data, error } = await sb.from('audit_log').select('*').eq('business_id', B()).order('changed_at', { ascending: false }).limit(200);
  if (error) return toast(errText(error));
  S.log = data;
}
async function refreshAll() { await Promise.all([loadCustomers(), loadToday(), loadLots()]); }

// ---------- navigation ----------
async function go(view, opts = {}) {
  navDir = opts.tab ? 'tab' : 'fwd';
  if (opts.tab) S.stack = []; else S.stack.push({ view: S.view, form: S.form });
  S.view = view; S.sheet = null; S.form = opts.form || null; S.csv = '';
  if (opts.cust) S.cust = opts.cust;
  S.loading = true; render();
  if (view === 'cust') await loadEntries(S.cust);
  if (view === 'flags') await loadOpenFlags();
  if (view === 'log') await loadLog();
  if (['home', 'customers', 'report'].includes(view)) await Promise.all([loadCustomers(), loadToday()]);
  if (view === 'lots') await loadLots();
  if (view === 'expenses') await Promise.all([loadExpCats(), loadExpenses()]);
  if (view === 'expform' || view === 'expcatform') await loadExpCats();
  if (view === 'pay' && S.form?.customer) await loadPayCredits();
  S.loading = false; render();
}
function back() {
  navDir = 'back';
  const p = S.stack.pop(); S.view = p?.view || 'home'; S.form = p?.form || null; S.sheet = null; render();
  if (S.view === 'cust') loadEntries(S.cust).then(render);
  if (['home', 'customers'].includes(S.view)) Promise.all([loadCustomers(), loadToday()]).then(render);
  if (S.view === 'lots') loadLots().then(render);
  if (S.view === 'expenses') Promise.all([loadExpenses(), loadToday()]).then(render);
}

// ---------- views ----------
const langPills = () => `<button type="button" data-lang="en" aria-pressed="${S.lang === 'en'}">English</button><button type="button" data-lang="ur" aria-pressed="${S.lang === 'ur'}">اردو</button>`;
function vLogin() {
  return `<div class="login"><h1>${t('app')}</h1>
  <form id="loginForm"><label for="em">${t('email')}</label><input id="em" type="email" autocomplete="username" required value="${esc(S.loginEmail)}">
  <label for="pw">${t('password')}</label><input id="pw" type="password" autocomplete="current-password" required>
  <div class="err">${esc(S.loginErr)}</div>
  <button class="btn full" style="margin-top:14px" ${S.busy ? 'disabled' : ''}>${S.busy ? t('signingIn') : t('signIn')}</button></form>
  <div class="pills" style="margin-top:20px">${langPills()}</div></div>`;
}
const odOf = id => S.overdue[id] || { overdue: 0, oldest_due: null };
function chip(c) {
  const o = odOf(c.customer_id);
  if (Number(o.overdue) > 0) return `<span class="chip r">${t('overdue')} · ${daysTxt(dayDiff(o.oldest_due))}</span>`;
  if (Number(c.balance) > 0) return `<span class="chip y">${t('dueTomorrow')}</span>`;
  if (Number(c.balance) < 0) return `<span class="chip g">${t('advance')}</span>`;
  return `<span class="chip g">${t('clear')}</span>`;
}
function vHome() {
  const od = S.customers.map(c => ({ c, o: odOf(c.customer_id) })).filter(x => Number(x.o.overdue) > 0).sort((a, b) => b.o.overdue - a.o.overdue);
  const odSum = od.reduce((a, x) => a + Number(x.o.overdue), 0);
  const te = S.todayEntries;
  const sales = te.filter(e => e.kind === 'sale').reduce((a, e) => a + Number(e.amount), 0);
  const got = te.filter(e => e.kind === 'payment').reduce((a, e) => a + Number(e.amount), 0);
  const cashIn = te.filter(e => e.kind === 'sale').reduce((a, e) => a + Number(e.cash_paid), 0) + got;
  const cred = te.filter(e => e.kind === 'sale').reduce((a, e) => a + Number(e.amount) - Number(e.cash_paid), 0);
  const outst = S.customers.reduce((a, c) => a + Math.max(0, Number(c.balance)), 0);
  const pct = got + odSum ? Math.round(got / (got + odSum) * 100) : 100;
  return `<div class="hero"><div class="k">${t('toCollect')}</div><div class="v">${money(odSum)}</div><div class="k">${t('odFrom', { n: od.length })}</div>
   <div class="meter"><i style="width:${pct}%"></i></div><div class="k">${t('collectedToday')}: ${money(got)}</div></div>
  ${isOwner() && S.openFlags.length ? `<button class="flagbar" data-go="flags">${ic('flag', 18)}<span>${t('flags')}: ${S.openFlags.length}</span></button>` : ''}
  <div class="g2"><div class="st"><div class="k">${t('salesToday')}</div><div class="v">${money(sales)}</div></div><div class="st"><div class="k">${t('cashToday')}</div><div class="v">${money(cashIn)}</div></div>
  <div class="st"><div class="k">${t('creditToday')}</div><div class="v">${money(cred)}</div></div><div class="st"><div class="k">${t('outstanding')}</div><div class="v">${money(outst)}</div></div>
  ${isOwner() ? `<div class="st" data-go="expenses" role="button" tabindex="0" style="cursor:pointer"><div class="k">${t('expToday')}</div><div class="v">${money(S.expToday)}</div></div>` : ''}</div>
  <h3>${t('odList')}</h3>
  ${od.length ? od.map(x => `<div class="row" data-cust="${esc(x.c.customer_id)}"><span class="m"><span class="n">${esc(nm(x.c))}</span><br><span class="d">${daysTxt(dayDiff(x.o.oldest_due))}</span></span><span class="amt red">${money(x.o.overdue)}</span><button class="wa" data-wa="${esc(x.c.customer_id)}" aria-label="${t('sendWA')}">${ic('wa', 20)}</button></div>`).join('') : `<div class="empty">${t('noOverdue')}</div>`}
  <div class="btns"><button class="btn" data-act="newpay">${t('recvPay')}</button><button class="btn o" data-act="newlot">${t('newLot')}</button></div>
  <button class="btn o full" style="margin-top:10px" data-act="newexp">${t('addExpense')}</button>`;
}
function custRows() {
  const q = S.q.trim().toLowerCase();
  const list = S.customers.filter(c => !q || (c.name_en || '').toLowerCase().includes(q) || (c.name_ur || '').includes(q) || (c.phone || '').includes(q))
    .sort((a, b) => odOf(b.customer_id).overdue - odOf(a.customer_id).overdue || nm(a).localeCompare(nm(b)));
  if (!list.length) return `<div class="empty">—</div>`;
  return list.map(c => `<button class="row" data-cust="${esc(c.customer_id)}"><span class="m"><span class="n">${esc(nm(c))}</span><br><span class="d">${chip(c)} ${c.opening_date ? '' : `<span class="chip y">${t('noOpening')}</span>`}</span></span><span class="amt ${Number(odOf(c.customer_id).overdue) > 0 ? 'red' : ''}">${money(c.balance)}</span></button>`).join('');
}
function vCustomers() {
  const total = S.customers.reduce((a, c) => a + Number(c.balance), 0);
  return `<div class="sum"><div><div class="k">${t('totalBalance')}</div><div class="v">${money(total)}</div></div><div class="k">${t('nCustomers', { n: S.customers.length })}</div></div>
  <input id="q" type="search" style="margin-top:12px" placeholder="${t('search')}" aria-label="${t('search')}" value="${esc(S.q)}">
  <div id="clist">${custRows()}</div>
  <button class="btn full" style="margin-top:14px" data-act="newcust">${t('addCustomer')}</button>`;
}
const billLines = id => S.lines.filter(l => l.bill_id === id);
const linesTxt = (lang, id) => billLines(id).map(l => { const L = lotById(l.lot_id); return `${nmL(lang, itemById(L?.item_id))}${l.qty ? ' ' + fmt(l.qty) + ' ' + tl(lang, l.unit) : ''}`; }).join(lang === 'ur' ? '، ' : ', ');
function entryLabel(e) {
  if (e.kind === 'sale') return `${t('billNo', { n: e.bill_no })}: ${esc(linesTxt(S.lang, e.id))}`;
  if (e.kind === 'payment') return `${t('payment')} · ${t(e.method || 'cash')}`;
  return t('opening');
}
function vCust() {
  const c = cust(S.cust); if (!c) return `<div class="empty">${t('loading')}</div>`;
  const o = odOf(c.customer_id);
  const hasOpening = S.entries.some(e => e.kind === 'opening' && !e.deleted);
  let bal = 0;
  const rows = S.entries.map(e => {
    let delta = 0, sub = fdate(e.entry_date);
    if (e.kind === 'opening') delta = Number(e.amount);
    if (e.kind === 'sale') { delta = Number(e.amount) - Number(e.cash_paid); sub += ` · ${t('total')} ${money(e.amount)}${Number(e.cash_paid) ? ' · ' + t('cashPaid') + ' ' + money(e.cash_paid) : ''}`; }
    if (e.kind === 'payment') delta = -Number(e.amount);
    if (!e.deleted) bal += delta;
    const cr = S.credits.find(x => x.entry_id === e.id);
    const openTxt = cr && !e.deleted && Number(cr.remaining) > 0 && e.kind !== 'payment' ? ` · <span class="chip ${dayDiff(e.entry_date) > 0 ? 'r' : 'y'}">${t('open')} ${money(cr.remaining)}</span>` : '';
    const fl = S.flags.some(f => f.entry_id === e.id);
    return `<button class="row" data-entry="${esc(e.id)}"><span class="m"><span class="n">${entryLabel(e)}</span><br><span class="d">${sub}${openTxt}${e.deleted ? ` <span class="chip r">${t('deleted')}</span>` : ''}${fl ? ` <span class="chip y">${t('flag')}</span>` : ''}</span></span><span><span class="amt ${e.kind === 'payment' ? 'grn' : ''}" style="${e.deleted ? 'text-decoration:line-through;opacity:.6' : ''}">${e.kind === 'payment' ? '−' : ''}${money(Math.abs(delta))}</span><br><span class="d amt">${t('balance')} ${money(bal)}</span></span></button>`;
  }).reverse().join('');
  return `<div class="sum"><div><div class="k">${t('balance')}</div><div class="v">${money(c.balance)}</div>${Number(o.overdue) > 0 ? `<div class="k">${t('overdue')}: ${money(o.overdue)} · ${daysTxt(dayDiff(o.oldest_due))}</div>` : ''}</div><div class="k">${esc(c.phone || '')}</div></div>
  <div class="btns"><button class="btn w" data-wa="${esc(c.customer_id)}">${ic('wa', 18)}${t('sendWA')}</button><button class="btn" data-act="newpay" data-c="${esc(c.customer_id)}">${t('recvPay')}</button>
  <button class="btn o" data-act="newbill" data-c="${esc(c.customer_id)}">${t('newBill')}</button>${hasOpening ? (isOwner() ? `<button class="btn o" data-act="editcust">${t('editCustomer')}</button>` : '') : `<button class="btn o" data-act="opening">${t('addOpening')}</button>`}</div>
  ${!hasOpening && isOwner() ? `<button class="btn o full" style="margin-top:10px" data-act="editcust">${t('editCustomer')}</button>` : ''}
  <h3>${t('entries')}</h3>${rows || `<div class="empty">${t('noEntries')}</div>`}`;
}
function vCustForm() {
  const f = S.form;
  return `<form id="custForm"><label for="fn">${t('nameEn')}</label><input id="fn" name="name_en" value="${esc(f.name_en)}" autocomplete="off">
  <label for="fu">${t('nameUr')}</label><input id="fu" name="name_ur" dir="rtl" value="${esc(f.name_ur)}" autocomplete="off">
  <label for="fp">${t('phone')}</label><input id="fp" name="phone" inputmode="tel" value="${esc(f.phone)}" placeholder="03xx xxxxxxx">
  <label for="fl">${t('stmtLang')}</label><select id="fl" name="lang"><option value="ur" ${f.lang !== 'en' ? 'selected' : ''}>${t('urdu')}</option><option value="en" ${f.lang === 'en' ? 'selected' : ''}>${t('english')}</option></select>
  ${f.id ? '' : `<label for="fo">${t('openingAmt')}</label><input id="fo" name="opening" inputmode="decimal" value="${esc(f.opening)}">
  <label for="fd">${t('openingDate')}</label><input id="fd" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">`}
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div>
  ${f.id && isOwner() ? `<button type="button" class="btn o full" style="margin-top:10px" data-act="deactivate">${t('deactivate')}</button>` : ''}</form>`;
}
function vOpeningForm() {
  const f = S.form;
  return `<form id="openForm"><h2>${esc(nm(cust(S.cust)))}</h2>
  <label for="oa">${t('openingAmt')}</label><input id="oa" name="opening" inputmode="decimal" value="${esc(f.opening)}">
  <label for="od">${t('openingDate')}</label><input id="od" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function lotOptions(sel) {
  const byItem = {};
  for (const l of S.lots) (byItem[l.item_id] ||= []).push(l);
  return Object.entries(byItem).map(([iid, ls]) => `<optgroup label="${esc(nm(itemById(iid)))}">${ls.map(l => `<option value="${l.id}" ${sel === l.id ? 'selected' : ''}>${esc(nm(srcById(l.source_id)))} · ${t('lotNo', { n: l.lot_no })} · ${fdate(l.arrived_on)}</option>`).join('')}</optgroup>`).join('');
}
function vBill() {
  const f = S.form;
  if (!S.lots.length) return `<div class="empty">${t('errNoLots')}</div><button class="btn full" data-act="newlot">${t('newLot')}</button>`;
  return `<form id="billForm"><label for="bc">${t('customer')}</label><select id="bc" data-bf="customer"><option value="">${t('choose')}</option><option value="walkin" ${f.customer === 'walkin' ? 'selected' : ''}>${t('walkin')}</option>${S.customers.map(c => `<option value="${c.customer_id}" ${f.customer === c.customer_id ? 'selected' : ''}>${esc(nm(c))}</option>`).join('')}</select>
  ${isOwner() ? `<label for="bd">${t('date')}</label><input id="bd" type="date" data-bf="date" value="${esc(f.date)}" max="${todayPK()}">` : ''}
  ${f.lines.map((l, i) => `<div class="line"><label for="bl${i}">${t('lot')}</label><select id="bl${i}" data-li="${i}" data-k="lot_id"><option value="">${t('chooseLot')}</option>${lotOptions(l.lot_id)}</select>
   <div class="g3"><div><label for="bq${i}">${t('qty')}</label><input id="bq${i}" inputmode="decimal" data-li="${i}" data-k="qty" value="${esc(l.qty)}"></div>
   <div><label for="bu${i}">${t('unit')}</label><select id="bu${i}" data-li="${i}" data-k="unit">${UNITS.map(u => `<option value="${u}" ${l.unit === u ? 'selected' : ''}>${t(u)}</option>`).join('')}</select></div>
   <div><label for="ba${i}">${t('amount')}</label><input id="ba${i}" inputmode="decimal" data-li="${i}" data-k="amount" value="${esc(l.amount)}"></div></div></div>`).join('')}
  <button type="button" class="btn o full" style="margin-top:10px" data-act="addline">${t('addLine')}</button>
  <label for="bcash">${t('cashPaid')}</label><input id="bcash" inputmode="decimal" data-bf="cash" value="${esc(f.cash)}" ${f.customer === 'walkin' ? 'disabled' : ''}>
  <div class="tot"><div><span>${t('total')}</span><b id="tt"></b></div><div><span>${t('cashPaid')}</span><b id="tp"></b></div><div><span>${t('credit')}</span><b id="tc" class="red"></b></div></div>
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function billTotals() {
  const f = S.form; if (!f || S.view !== 'bill') return;
  const tot = f.lines.reduce((a, l) => a + (num(l.amount) || 0), 0);
  const cash = f.customer === 'walkin' ? tot : (num(f.cash) || 0);
  const q = id => document.getElementById(id); if (!q('tt')) return;
  q('tt').textContent = money(tot); q('tp').textContent = money(cash); q('tc').textContent = money(Math.max(0, tot - cash));
}
async function loadPayCredits() {
  const { data } = await sb.rpc('customer_credits', { c: S.form.customer });
  S.form.open = (data || []).filter(x => x.kind === 'sale' && Number(x.remaining) > 0);
}
function vPay() {
  const f = S.form;
  const open = f.open || [];
  return `<form id="payForm"><label for="pc">${t('customer')}</label><select id="pc" data-pf="customer"><option value="">${t('choose')}</option>${S.customers.map(c => `<option value="${c.customer_id}" ${f.customer === c.customer_id ? 'selected' : ''}>${esc(nm(c))} · ${money(c.balance)}</option>`).join('')}</select>
  <label for="pa">${t('amount')}</label><input id="pa" inputmode="decimal" data-pf="amount" value="${esc(f.amount)}">
  <label>${t('method')}</label><div class="pills">${METHODS.map(m => `<button type="button" data-m="${m}" aria-pressed="${f.method === m}">${t(m)}</button>`).join('')}</div>
  ${isOwner() ? `<label for="pd">${t('date')}</label><input id="pd" type="date" data-pf="date" value="${esc(f.date)}" max="${todayPK()}">` : ''}
  ${open.length ? `<h3>${t('settleAgainst')}</h3><p class="d">${t('settleHint')}</p>${open.map(b => { const p = f.picks[b.entry_id]; return `<div class="pick"><label class="chk"><input type="checkbox" data-pick="${b.entry_id}" ${p ? 'checked' : ''}> ${t('billNo', { n: b.bill_no })} · ${fdate(b.entry_date)} · ${t('open')} ${money(b.remaining)}</label>${p ? `<input inputmode="decimal" data-pickamt="${b.entry_id}" value="${esc(p.amount)}" aria-label="${t('amount')}">` : ''}</div>`; }).join('')}` : ''}
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function vLots() {
  const r = l => { const s = S.lotSales[l.id] || {}; return `<button class="row" data-lot="${esc(l.id)}" ${isOwner() ? '' : 'style="cursor:default"'}><span class="m"><span class="n">${esc(nm(itemById(l.item_id)))}${l.qty ? ' · ' + fmt(l.qty) + ' ' + t(l.unit) : ''}</span><br><span class="d">${esc(nm(srcById(l.source_id)))} · ${t('lotNo', { n: l.lot_no })} · ${fdate(l.arrived_on)}</span></span><span><span class="d">${t('soldSoFar')}</span><br><span class="amt">${money(s.sold_amount || 0)}</span></span></button>`; };
  const a = S.lots.filter(l => l.arrived_on === todayPK()), b = S.lots.filter(l => l.arrived_on !== todayPK());
  return `<div class="btns"><button class="btn" data-act="newlot">${t('newLot')}</button><button class="btn o" data-go="sources">${t('sources')}</button></div>
  <h3>${t('lotsToday')}</h3>${a.map(r).join('') || `<div class="empty">${t('noLots')}</div>`}${b.length ? `<h3>${t('lotsEarlier')}</h3>${b.map(r).join('')}` : ''}`;
}
function vLotForm() {
  const f = S.form;
  if (!S.sources.length) return `<div class="empty">${t('noSources')}</div><button class="btn full" data-act="newsource">${t('addSource')}</button>`;
  return `<form id="lotForm"><label for="ls">${t('source')}</label><select id="ls" name="source_id" data-lf="source_id"><option value="">${t('choose')}</option>${S.sources.map(s => `<option value="${s.id}" ${f.source_id === s.id ? 'selected' : ''}>${esc(nm(s))} (${t(s.kind)}${s.city ? ', ' + esc(s.city) : ''})</option>`).join('')}</select>
  <button type="button" class="linkbtn" data-act="newsource">${t('addSource')}</button>
  <label for="li">${t('item')}</label><select id="li" name="item_id" data-lf="item_id"><option value="">${t('choose')}</option>${S.items.map(i => `<option value="${i.id}" ${f.item_id === i.id ? 'selected' : ''}>${esc(nm(i))}</option>`).join('')}</select>
  <button type="button" class="linkbtn" data-act="newitem">${t('addItem')}</button>
  <div class="g3"><div><label for="lq">${t('qty')}</label><input id="lq" name="qty" data-lf="qty" inputmode="decimal" value="${esc(f.qty)}"></div>
  <div><label for="lu">${t('unit')}</label><select id="lu" name="unit" data-lf="unit">${UNITS.map(u => `<option value="${u}" ${f.unit === u ? 'selected' : ''}>${t(u)}</option>`).join('')}</select></div></div>
  ${isOwner() ? `<label for="ld">${t('date')}</label><input id="ld" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">` : ''}
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function vSources() {
  return `${S.sources.map(s => `<button class="row" data-source="${esc(s.id)}" ${isOwner() ? '' : 'style="cursor:default"'}><span class="m"><span class="n">${esc(nm(s))}</span><br><span class="d">${t(s.kind)}${s.city ? ' · ' + esc(s.city) : ''}${s.phone ? ' · ' + esc(s.phone) : ''}</span></span></button>`).join('') || `<div class="empty">${t('noSources')}</div>`}
  <button class="btn full" style="margin-top:14px" data-act="newsource">${t('addSource')}</button>`;
}
function vSourceForm() {
  const f = S.form;
  return `<form id="sourceForm"><label for="sn">${t('nameEn')}</label><input id="sn" name="name_en" value="${esc(f.name_en)}" autocomplete="off">
  <label for="su">${t('nameUr')}</label><input id="su" name="name_ur" dir="rtl" value="${esc(f.name_ur)}" autocomplete="off">
  <label for="sk">${t('kind')}</label><select id="sk" name="kind"><option value="supplier" ${f.kind === 'supplier' ? 'selected' : ''}>${t('supplier')}</option><option value="farmer" ${f.kind === 'farmer' ? 'selected' : ''}>${t('farmer')}</option></select>
  <label for="sc">${t('city')}</label><input id="sc" name="city" value="${esc(f.city)}">
  <label for="sp">${t('phone')}</label><input id="sp" name="phone" inputmode="tel" value="${esc(f.phone)}">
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
  <label for="un">${t('unit')}</label><select id="un" name="unit">${UNITS.map(u => `<option value="${u}" ${f.unit === u ? 'selected' : ''}>${t(u)}</option>`).join('')}</select>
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
function vExpenses() {
  const by = {}; for (const e of S.expenses) by[e.category_id] = (by[e.category_id] || 0) + Number(e.amount);
  const total = S.expenses.reduce((a, e) => a + Number(e.amount), 0);
  const onLots = S.expenses.filter(e => e.lot_id).reduce((a, e) => a + Number(e.amount), 0);
  const cats = Object.keys(by).sort((a, b) => (catById(a)?.sort ?? 999) - (catById(b)?.sort ?? 999));
  const per = [['today', t('today')], ['month', t('thisMonth')], ['last', t('lastMonth')]];
  return `<div class="pills">${per.map(([k, l]) => `<button type="button" data-per="${k}" aria-pressed="${S.expPeriod === k}">${l}</button>`).join('')}</div>
  <div class="sum" style="margin-top:12px"><div><div class="k">${t('total')}</div><div class="v">${money(total)}</div></div>${onLots ? `<div class="k">${t('onLots')}: ${money(onLots)}</div>` : ''}</div>
  ${cats.length ? `<div class="scroll" style="margin-top:12px"><table class="tbl"><thead><tr><th>${t('category')}</th><th class="num">${t('amount')}</th></tr></thead>
  <tbody>${cats.map(c => `<tr><td>${esc(nm(catById(c)) || '—')}</td><td class="num">${fmt(by[c])}</td></tr>`).join('')}</tbody>
  <tfoot><tr><td>${t('total')}</td><td class="num">${fmt(total)}</td></tr></tfoot></table></div>
  <h3>${t('entries')}</h3>${S.expenses.map(e => `<button class="row" data-exp="${esc(e.id)}"><span class="m"><span class="n">${esc(nm(catById(e.category_id)) || '—')}</span><br><span class="d">${fdate(e.spent_on)}${e.lot_id ? ' · ' + esc(lotLabel(lotById(e.lot_id))) : ''}${e.note ? ' · ' + esc(e.note) : ''} · ${esc(memberName(e.created_by))}</span></span><span class="amt">${money(e.amount)}</span></button>`).join('')}`
  : `<div class="empty">${t('noExpenses')}</div>`}
  <div class="btns"><button class="btn" data-act="newexp">${t('addExpense')}</button><button class="btn o" data-act="newexpcat">${t('addCategory')}</button></div>`;
}
function vExpForm() {
  const f = S.form, c = catById(f.category_id);
  return `<form id="expForm"><label for="xc">${t('category')}</label><select id="xc" name="category_id" data-xf="category_id"><option value="">${t('choose')}</option>${S.expCats.map(k => `<option value="${k.id}" ${f.category_id === k.id ? 'selected' : ''}>${esc(nm(k))}</option>`).join('')}</select>
  ${isOwner() ? `<button type="button" class="linkbtn" data-act="newexpcat">${t('addCategory')}</button>` : ''}
  <label for="xa">${t('amount')}</label><input id="xa" name="amount" inputmode="decimal" value="${esc(f.amount)}">
  ${c?.allows_lot ? `<label for="xl">${t('chargeLot')}</label><select id="xl" name="lot_id"><option value="">${t('noLot')}</option>${lotOptions(f.lot_id)}</select>` : ''}
  <label for="xn">${t('note')}</label><input id="xn" name="note" value="${esc(f.note)}" autocomplete="off">
  ${isOwner() ? `<label for="xd">${t('date')}</label><input id="xd" name="date" type="date" value="${esc(f.date)}" max="${todayPK()}">` : ''}
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div>
  ${f.id ? `<button type="button" class="btn r full" style="margin-top:10px" data-act="delexp">${t('delExp')}</button>` : ''}</form>`;
}
function vExpCatForm() {
  const f = S.form;
  return `<form id="expCatForm"><label for="kn">${t('nameEn')}</label><input id="kn" name="name_en" value="${esc(f.name_en)}" autocomplete="off">
  <label for="ku">${t('nameUr')}</label><input id="ku" name="name_ur" dir="rtl" value="${esc(f.name_ur)}" autocomplete="off">
  <div class="err">${esc(f.err || '')}</div>
  <div class="btns"><button type="button" class="btn o" data-act="back">${t('cancel')}</button><button class="btn" ${S.busy ? 'disabled' : ''}>${t('save')}</button></div></form>`;
}
function vVoice() {
  const v = S.voice, r = S.rec || {};
  return `<p class="d">${t('voiceTxt')}</p>
  ${v ? `<div class="card"><p>${t('recordedOn', { d: fdate(String(v.recorded_at).slice(0, 10)) })}${v.seconds ? ' · 0:' + String(v.seconds).padStart(2, '0') : ''}</p>${S.voiceUrl ? `<audio controls src="${S.voiceUrl}" style="width:100%"></audio>` : ''}</div>` : `<div class="empty">${t('noVoice')}</div>`}
  ${isOwner() ? (r.on ? `<div class="card"><div class="recdot"></div><p style="text-align:center">${t('recording')} <b id="rsec">0:00</b></p><button class="btn r full" data-act="recstop">${t('stop')}</button></div>`
    : r.blobUrl ? `<div class="card"><audio controls src="${r.blobUrl}" style="width:100%"></audio><div class="btns"><button class="btn o" data-act="recstart">${t('rerecord')}</button><button class="btn" data-act="recsave" ${S.busy ? 'disabled' : ''}>${t('saveVoice')}</button></div></div>`
    : `<button class="btn full" style="margin-top:12px" data-act="recstart">${ic('mic', 18)}${v ? t('rerecord') : t('record')}</button>`) : ''}
  <div class="err">${esc(r.err || '')}</div>`;
}
function vMore() {
  const link = (k, label, extra = '') => `<button class="row" data-go="${k}"><span class="m n">${label}</span>${extra}</button>`;
  return `<div class="card"><p>${t('signedInAs', { name: esc(S.me.display_name), role: t(S.me.role) })}</p><p>${esc(nm(S.biz))}</p></div>
  <label>${t('language')}</label><div class="pills">${langPills()}</div>
  <div style="margin-top:12px">${link('customers', t('customers'))}${link('items', t('items'))}${link('sources', t('sources'))}${link('voice', t('voice'))}${link('report', t('reportTitle'))}
  ${isOwner() ? link('expenses', t('expenses')) : `<button class="row" data-act="newexp"><span class="m n">${t('addExpense')}</span></button>`}
  ${isOwner() ? link('flags', t('flags'), `<span class="chip ${S.openFlags.length ? 'y' : ''}">${S.openFlags.length}</span>`) + link('log', t('log')) : ''}</div>
  <button class="btn o full" style="margin-top:20px" data-act="signout">${t('signOut')}</button>`;
}
function vFlags() {
  if (!S.openFlags.length) return `<div class="empty">${t('noFlags')}</div>`;
  return S.openFlags.map(f => { const e = f.ledger_entries || {}; const c = cust(e.customer_id);
    return `<div class="row" style="cursor:default"><span class="m"><span class="n">${esc(nm(c))} · ${e.kind === 'sale' ? t('billNo', { n: e.bill_no }) : t(e.kind)} ${money(e.amount)}</span><br><span class="d">${esc(f.note || '')} · ${esc(memberName(f.created_by))} · ${ftime(f.created_at)}</span></span><span style="display:grid;gap:6px"><button class="btn o" data-open="${esc(e.customer_id)}">${t('entry')}</button><button class="btn" data-resolve="${esc(f.id)}">${t('resolve')}</button></span></div>`; }).join('');
}
function logLine(l) {
  const verb = l.action === 'INSERT' ? t('added') : l.action === 'DELETE' ? t('removed') : t('changed');
  const o = l.old_data || {}, n = l.new_data || {}, r = Object.keys(n).length ? n : o;
  const label = nm(r) || (r.kind ? (r.kind === 'sale' ? t('billNo', { n: r.bill_no }) : t(r.kind)) + ' ' + money(r.amount) : '') || (r.amount ? money(r.amount) : '') || (r.lot_no ? t('lotNo', { n: r.lot_no }) : '');
  const skip = ['created_at', 'updated_at', 'recorded_at'];
  const diffs = l.action === 'UPDATE' ? Object.keys(n).filter(k => !skip.includes(k) && JSON.stringify(n[k]) !== JSON.stringify(o[k])).map(k => `${esc(k)}: ${esc(o[k] ?? '—')} → ${esc(n[k] ?? '—')}`).join('; ') : '';
  return `<div class="log"><b>${t('t_' + l.table_name)}</b> ${verb}: ${esc(label)}${diffs ? '<br>' + diffs : ''}<br><span class="d">${ftime(l.changed_at)} · ${esc(memberName(l.changed_by))}</span></div>`;
}
const vLog = () => S.log.length ? S.log.map(logLine).join('') : `<div class="empty">${t('noLog')}</div>`;

// ---------- sheets ----------
function waMessage(cid) {
  const c = cust(cid), lang = c?.lang === 'en' ? 'en' : 'ur', o = odOf(cid);
  return (async () => {
    const { data: bills } = await sb.from('ledger_entries').select('id, bill_no, entry_date, amount').eq('customer_id', cid).eq('kind', 'sale').eq('deleted', false).order('entry_date', { ascending: false }).order('created_at', { ascending: false }).limit(3);
    const ids = (bills || []).map(b => b.id);
    if (ids.length) { const { data } = await sb.from('bill_lines').select('*').in('bill_id', ids); for (const l of data || []) if (!S.lines.some(x => x.id === l.id)) S.lines.push(l); }
    const missing = [...new Set(S.lines.filter(l => ids.includes(l.bill_id)).map(l => l.lot_id).filter(id => !lotById(id)))];
    if (missing.length) { const { data } = await sb.from('lots').select('*').in('id', missing); S.lots.push(...(data || [])); }
    const billTxt = (bills || []).map(b => `• ${tl(lang, 'billNo', { n: b.bill_no })} · ${fdateL(lang, b.entry_date)}: ${linesTxt(lang, b.id)} = ${moneyL(lang, b.amount)}`).join('\n');
    return [tl(lang, 'msgHead', { name: nmL(lang, c) }),
      tl(lang, 'msgBal', { biz: nmL(lang, S.biz), date: new Date(todayPK() + 'T00:00:00Z').toLocaleDateString(lang === 'ur' ? 'ur-PK' : 'en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }), bal: moneyL(lang, c.balance) }),
      Number(o.overdue) > 0 ? tl(lang, 'msgOd', { od: moneyL(lang, o.overdue) }) : '',
      billTxt ? tl(lang, 'msgBills') + '\n' + billTxt : '',
      tl(lang, 'msgEnd'), nmL(lang, S.biz)].filter(Boolean).join('\n');
  })();
}
async function voiceFile() {
  if (!S.voice) return null;
  if (S.voiceFile) return S.voiceFile;
  const { data, error } = await sb.storage.from('voice').download(S.voice.path);
  if (error) return null;
  const ext = S.voice.path.split('.').pop();
  S.voiceFile = new File([data], `reminder.${ext}`, { type: S.voice.mime });
  return S.voiceFile;
}
function sheet() {
  const s = S.sheet; if (!s) return '';
  let h = '';
  if (s.k === 'wa') {
    const c = cust(s.c);
    const canFiles = !!(navigator.canShare && S.voiceFile && navigator.canShare({ files: [S.voiceFile] }));
    h = `<h4>${esc(nm(c))}</h4>${s.msg == null ? `<p class="d">${t('loading')}</p>` : `<div class="chat"><div class="bub" dir="${c?.lang === 'en' ? 'ltr' : 'rtl'}">${esc(s.msg)}</div>${S.voice ? `<div class="vn">${ic('mic', 16)}<i></i></div>` : ''}</div>
     ${S.voice && canFiles ? `<button class="btn w full" style="margin-top:12px" data-act="sendboth">${ic('wa', 18)}${t('sendBoth')}</button>` : ''}
     <div class="btns"><a class="btn ${S.voice && canFiles ? 'o' : 'w'}" href="https://wa.me/${waPhone(c?.phone)}?text=${encodeURIComponent(s.msg)}" target="_blank" rel="noopener">${t('sendText')}</a>
     ${S.voice ? `<button class="btn o" data-act="sendvoice">${t('sendVoice')}</button>` : `<button class="btn o" data-act="copymsg">${t('copyText')}</button>`}</div>
     ${!S.voice ? `<p class="small">${t('noVoice')}</p>` : !canFiles ? `<p class="small">${t('noShare')}</p>` : ''}`}`;
  }
  if (s.k === 'entry') {
    const e = S.entries.find(x => x.id === s.entry); if (!e) return '';
    const head = `<h4>${e.kind === 'sale' ? t('billNo', { n: e.bill_no }) : t(e.kind)} · ${fdate(e.entry_date)}</h4><div class="amt" style="text-align:start;font-size:22px">${money(e.amount)}</div>`;
    let body;
    if (e.deleted) body = `<p class="d">${t('deleted')}</p>`;
    else if (!isOwner()) body = `<p class="d">${t('ownerOnly')}</p><form id="flagForm"><label for="fnote">${t('flagNote')}</label><input id="fnote" name="note" autocomplete="off"><button class="btn full" style="margin-top:12px" ${S.busy ? 'disabled' : ''}>${ic('flag', 18)}${t('flag')}</button></form>`;
    else if (e.kind === 'sale') body = `<form id="billEditForm"><label>${t('lineTotals')}</label>${billLines(e.id).map(l => { const L = lotById(l.lot_id); return `<label for="el${l.id}" style="font-weight:600">${esc(nm(itemById(L?.item_id)))} · ${esc(nm(srcById(L?.source_id)))}</label><input id="el${l.id}" name="line_${l.id}" inputmode="decimal" value="${esc(l.amount)}">`; }).join('')}
      <label for="ec">${t('cashPaid')}</label><input id="ec" name="cash" inputmode="decimal" value="${esc(e.cash_paid)}" ${e.customer_id ? '' : 'disabled'}>
      <label for="ed">${t('date')}</label><input id="ed" name="date" type="date" value="${esc(e.entry_date)}" max="${todayPK()}">
      <div class="err" id="eerr"></div><div class="btns"><button type="button" class="btn r" data-act="delentry">${t('del')}</button><button class="btn">${t('saveChange')}</button></div></form>`;
    else body = `<form id="entryForm"><label for="ea">${t('editAmount')}</label><input id="ea" name="amount" inputmode="decimal" value="${esc(e.amount)}">
      ${e.kind === 'payment' ? `<label for="em2">${t('method')}</label><select id="em2" name="method">${METHODS.map(m => `<option value="${m}" ${e.method === m ? 'selected' : ''}>${t(m)}</option>`).join('')}</select>` : ''}
      <label for="ed">${t('date')}</label><input id="ed" name="date" type="date" value="${esc(e.entry_date)}" max="${todayPK()}">
      <div class="err" id="eerr"></div><div class="btns"><button type="button" class="btn r" data-act="delentry">${t('del')}</button><button class="btn">${t('saveChange')}</button></div></form>`;
    h = head + body;
  }
  if (s.k === 'lot') {
    const l = lotById(s.lot); if (!l) return '';
    h = `<h4>${esc(nm(itemById(l.item_id)))} · ${t('lotNo', { n: l.lot_no })}</h4><p class="d">${esc(nm(srcById(l.source_id)))} · ${fdate(l.arrived_on)}</p>
     <form id="lotEditForm"><label for="lq2">${t('qty')}</label><input id="lq2" name="qty" inputmode="decimal" value="${esc(l.qty ?? '')}">
     ${s.exps == null ? `<p class="d">${t('loading')}</p>` : s.exps.length ? `<h3>${t('lotExpenses')}</h3>${s.exps.map(e => `<div class="log">${esc(nm(catById(e.category_id)))} · ${fdate(e.spent_on)}${e.note ? ' · ' + esc(e.note) : ''}<b style="float:inline-end">${money(e.amount)}</b></div>`).join('')}<div class="log"><b>${t('total')}</b><b style="float:inline-end">${money(s.exps.reduce((a, e) => a + Number(e.amount), 0))}</b></div>` : ''}
     <div class="err" id="eerr"></div><div class="btns"><button type="button" class="btn r" data-act="dellot">${t('delLot')}</button><button class="btn">${t('saveChange')}</button></div></form>`;
  }
  return `<div class="shade" data-act="close"><div class="sheet" role="dialog" aria-modal="true">${h}</div></div>`;
}

const TITLES = { home: 'home', customers: 'customers', items: 'items', report: 'report', more: 'moreMenu', flags: 'flags', log: 'log', custform: 'addCustomer', openingform: 'addOpening', itemform: 'addItem', bill: 'newBill', pay: 'recvPay', lots: 'lots', lotform: 'newLot', sources: 'sources', sourceform: 'addSource', voice: 'voice', expenses: 'expenses', expform: 'addExpense', expcatform: 'addCategory' };
function render() {
  app.dir = S.lang === 'ur' ? 'rtl' : 'ltr'; app.lang = S.lang; document.documentElement.lang = S.lang;
  if (!configured) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><h2>${t('setupTitle')}</h2><p>${t('setupText')}</p></div>`; return; }
  if (!S.session) { app.innerHTML = vLogin(); return; }
  if (S.notLinked) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><p>${t('notLinked')}</p><button class="btn o" data-act="signout">${t('signOut')}</button></div>`; return; }
  if (!S.me && S.loadErr) { app.innerHTML = `<div class="login"><h1>${t('app')}</h1><p>${t('loadFail')}</p><pre class="csv">${esc(S.loadErr)}</pre><div class="btns"><button class="btn" data-act="retry">${t('retry')}</button><button class="btn o" data-act="signout">${t('signOut')}</button></div></div>`; return; }
  if (!S.me) { app.innerHTML = `<p class="boot">${t('loading')}</p>`; return; }
  const v = S.view, deep = S.stack.length > 0;
  let title = v === 'cust' ? esc(nm(cust(S.cust))) : v === 'home' ? esc(nm(S.biz)) : t(TITLES[v]);
  if (v === 'custform' && S.form?.id) title = t('editCustomer');
  if (v === 'itemform' && S.form?.id) title = t('editItem');
  if (v === 'sourceform' && S.form?.id) title = t('editSource');
  if (v === 'expform' && S.form?.id) title = t('editExpense');
  const views = { home: vHome, customers: vCustomers, cust: vCust, custform: vCustForm, openingform: vOpeningForm, bill: vBill, pay: vPay, lots: vLots, lotform: vLotForm, sources: vSources, sourceform: vSourceForm, items: vItems, itemform: vItemForm, report: vReport, voice: vVoice, expenses: vExpenses, expform: vExpForm, expcatform: vExpCatForm, more: vMore, flags: vFlags, log: vLog };
  const tabs = [['home', 'home', 'home'], ['customers', 'users', 'customers'], ['bill', 'plus', 'newBill'], ['lots', 'box', 'lots'], ['more', 'dots', 'moreMenu']];
  const cur = ['home', 'customers', 'bill', 'lots', 'more'].includes(v) ? v : '';
  app.innerHTML = `<header class="bar">${deep ? `<button class="ib" data-act="back" aria-label="${t('back')}"><span class="flip">${ic('back')}</span></button>` : ''}<h1>${title}</h1><span class="rc">${t(S.me.role)}</span></header>
  <main class="scr">${S.loading && !['custform', 'bill', 'pay', 'lotform', 'expform'].includes(v) ? `<div class="empty">${t('loading')}</div>` : views[v]()}</main>
  <nav class="nav">${tabs.map(([k, i, l]) => `<button data-tab="${k}" class="${k === 'bill' ? 'plus' : ''}" ${cur === k ? 'aria-current="page"' : ''}>${k === 'bill' ? `<span>${ic(i, 26)}</span>` : ic(i)}${t(l)}</button>`).join('')}</nav>
  ${sheet()}${S.toast ? `<div class="toast" role="status">${esc(S.toast)}</div>` : ''}`;
  billTotals();
  animate();
  saveDraft();
}

// ---------- actions ----------
const newBillForm = c => ({ customer: c || '', date: todayPK(), cash: '', lines: [{ lot_id: '', qty: '', unit: 'peti', amount: '' }] });
const newPayForm = c => ({ customer: c || '', amount: '', method: 'cash', date: todayPK(), picks: {}, open: [] });
async function saveBill() {
  const f = S.form;
  if (!f.customer) { f.err = t('errCust'); return render(); }
  const lines = f.lines.filter(l => l.lot_id || String(l.amount).trim());
  if (!lines.length || lines.some(l => !l.lot_id || !(num(l.amount) > 0))) { f.err = t('errLines'); return render(); }
  const total = lines.reduce((a, l) => a + num(l.amount), 0);
  const cash = f.customer === 'walkin' ? total : (String(f.cash).trim() === '' ? 0 : num(f.cash));
  if (!(cash >= 0) || cash > total) { f.err = t('errCash'); return render(); }
  S.busy = true; render();
  const { data, error } = await sb.rpc('create_bill', { p_business: B(), p_customer: f.customer === 'walkin' ? null : f.customer, p_date: isOwner() ? f.date : null, p_cash: cash,
    p_lines: lines.map(l => ({ lot_id: l.lot_id, qty: num(l.qty) > 0 ? num(l.qty) : null, unit: l.unit, amount: num(l.amount) })) });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await refreshAll(); toast(t('saved') + ' · ' + money(total));
  if (f.customer === 'walkin') { S.form = newBillForm(''); S.stack = []; S.view = 'bill'; return render(); }
  S.stack = [{ view: 'home' }]; S.view = 'cust'; S.cust = f.customer; S.form = null; await loadEntries(S.cust); render();
  return data;
}
async function savePayment() {
  const f = S.form;
  if (!f.customer) { f.err = t('errCust'); return render(); }
  const amt = num(f.amount);
  if (!(amt > 0)) { f.err = t('errAmt'); return render(); }
  const picks = Object.entries(f.picks).map(([bill_id, p]) => ({ bill_id, amount: num(p.amount) })).filter(p => p.amount > 0);
  if (picks.reduce((a, p) => a + p.amount, 0) > amt) { f.err = t('errPicks'); return render(); }
  S.busy = true; render();
  const { error } = await sb.rpc('record_payment', { p_business: B(), p_customer: f.customer, p_date: isOwner() ? f.date : null, p_amount: amt, p_method: f.method, p_picks: picks });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await refreshAll(); toast(t('saved') + ' · ' + money(amt));
  S.stack = [{ view: 'home' }]; S.view = 'cust'; S.cust = f.customer; S.form = null; await loadEntries(S.cust); render();
}
async function saveCustomer(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null, phone: f.phone.replace(/[^\d+]/g, '') || null, lang: f.lang === 'en' ? 'en' : 'ur' };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  const op = f.id || String(f.opening ?? '').trim() === '' ? null : num(f.opening);
  if (op !== null && !(op >= 0)) { f.err = t('errAmount'); return render(); }
  if (op !== null && !f.date) { f.err = t('errDate'); return render(); }
  S.busy = true; render();
  let res = f.id ? await sb.from('customers').update(row).eq('id', f.id).select().single() : await sb.from('customers').insert({ ...row, business_id: B() }).select().single();
  if (!res.error && op !== null) { const r2 = await sb.from('ledger_entries').insert({ business_id: B(), customer_id: res.data.id, kind: 'opening', amount: op, entry_date: f.date }); if (r2.error) res = r2; }
  S.busy = false;
  if (res.error) { f.err = errText(res.error); return render(); }
  await loadCustomers(); toast(t('saved'));
  S.stack = [{ view: 'customers' }]; S.view = 'cust'; S.cust = f.id || res.data.id; S.form = null; await loadEntries(S.cust); render();
}
async function saveOpening(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const op = num(f.opening);
  if (!(op >= 0)) { f.err = t('errAmount'); return render(); }
  if (!f.date) { f.err = t('errDate'); return render(); }
  S.busy = true; render();
  const { error } = await sb.from('ledger_entries').insert({ business_id: B(), customer_id: S.cust, kind: 'opening', amount: op, entry_date: f.date });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await loadCustomers(); toast(t('saved')); S.view = 'cust'; S.stack = [{ view: 'customers' }]; S.form = null; await loadEntries(S.cust); render();
}
async function saveItem(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null, unit: f.unit };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  S.busy = true; render();
  const res = f.id ? await sb.from('items').update(row).eq('id', f.id) : await sb.from('items').insert({ ...row, business_id: B() });
  S.busy = false;
  if (res.error) { f.err = errText(res.error); return render(); }
  await loadItems(); toast(t('saved')); back();
}
async function saveSource(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null, kind: f.kind, city: f.city.trim() || null, phone: f.phone.replace(/[^\d+]/g, '') || null };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  S.busy = true; render();
  const res = f.id ? await sb.from('sources').update(row).eq('id', f.id) : await sb.from('sources').insert({ ...row, business_id: B() });
  S.busy = false;
  if (res.error) { f.err = errText(res.error); return render(); }
  await loadSources(); toast(t('saved')); back();
}
async function saveLot(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const qty = num(f.qty);
  if (!f.source_id || !f.item_id || !(qty > 0)) { f.err = t('errLot'); return render(); }
  S.busy = true; render();
  const { error } = await sb.from('lots').insert({ business_id: B(), source_id: f.source_id, item_id: f.item_id, qty, unit: f.unit, ...(isOwner() && f.date ? { arrived_on: f.date } : {}) });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await loadLots(); toast(t('saved')); back();
}
const newExpForm = () => ({ category_id: '', amount: '', lot_id: '', note: '', date: todayPK() });
async function saveExpense(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const c = catById(f.category_id), amt = num(f.amount);
  if (!c) { f.err = t('errCat'); return render(); }
  if (!(amt > 0)) { f.err = t('errAmt'); return render(); }
  if (isOwner() && !f.date) { f.err = t('errDate'); return render(); }
  const row = { category_id: c.id, amount: amt, lot_id: c.allows_lot && f.lot_id ? f.lot_id : null, note: String(f.note || '').trim() || null, ...(isOwner() ? { spent_on: f.date } : {}) };
  S.busy = true; render();
  // the munshi cannot read expenses, so nothing is read back after saving
  const { error } = f.id ? await sb.from('expenses').update(row).eq('id', f.id) : await sb.from('expenses').insert({ ...row, business_id: B() });
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  toast(t('saved') + ' · ' + money(amt));
  if (isOwner()) await Promise.all([loadToday(), S.stack.some(x => x.view === 'expenses') ? loadExpenses() : null]);
  back();
}
async function deleteExpense() {
  const { error } = await sb.from('expenses').update({ deleted: true }).eq('id', S.form.id);
  if (error) { S.form.err = errText(error); return render(); }
  await Promise.all([loadToday(), loadExpenses()]); toast(t('saved')); back();
}
async function saveExpCat(fd) {
  const f = S.form; Object.assign(f, Object.fromEntries(fd));
  const row = { business_id: B(), name_en: f.name_en.trim() || null, name_ur: f.name_ur.trim() || null };
  if (!row.name_en && !row.name_ur) { f.err = t('errName'); return render(); }
  S.busy = true; render();
  const { error } = await sb.from('expense_categories').insert(row);
  S.busy = false;
  if (error) { f.err = errText(error); return render(); }
  await loadExpCats(); toast(t('saved')); back();
}
async function afterEntryChange(entryId) {
  for (const f of S.flags.filter(x => x.entry_id === entryId)) await sb.from('flags').update({ resolved_at: new Date().toISOString(), resolved_by: S.session.user.id }).eq('id', f.id);
  S.sheet = null; await Promise.all([refreshAll(), loadEntries(S.cust), isOwner() ? loadOpenFlags() : null]); toast(t('saved'));
}
async function saveEntry(fd) {
  const e = S.entries.find(x => x.id === S.sheet.entry), msg = document.getElementById('eerr');
  const amount = num(fd.get('amount')), date = fd.get('date');
  if (!(amount >= 0)) { msg.textContent = t('errAmount'); return; }
  if (!date) { msg.textContent = t('errDate'); return; }
  const row = { amount, entry_date: date }; if (e.kind === 'payment') row.method = fd.get('method');
  const { error } = await sb.from('ledger_entries').update(row).eq('id', e.id);
  if (error) { msg.textContent = errText(error); return; }
  await afterEntryChange(e.id);
}
async function saveBillEdit(fd) {
  const e = S.entries.find(x => x.id === S.sheet.entry), msg = document.getElementById('eerr');
  const changes = billLines(e.id).map(l => ({ l, v: num(fd.get('line_' + l.id)) }));
  if (changes.some(c => !(c.v > 0))) { msg.textContent = t('errLines'); return; }
  const newTotal = changes.reduce((a, c) => a + c.v, 0);
  const cash = e.customer_id ? num(fd.get('cash')) : newTotal;
  if (!(cash >= 0) || cash > newTotal) { msg.textContent = t('errCash'); return; }
  const date = fd.get('date'); if (!date) { msg.textContent = t('errDate'); return; }
  // lower the cash first when it shrinks, so the total never drops below the cash paid mid-way
  if (cash < Number(e.cash_paid)) { const r = await sb.from('ledger_entries').update({ cash_paid: cash }).eq('id', e.id); if (r.error) { msg.textContent = errText(r.error); return; } }
  for (const c of changes) if (c.v !== Number(c.l.amount)) { const r = await sb.from('bill_lines').update({ amount: c.v }).eq('id', c.l.id); if (r.error) { msg.textContent = errText(r.error); return; } }
  const r = await sb.from('ledger_entries').update({ cash_paid: cash, entry_date: date }).eq('id', e.id);
  if (r.error) { msg.textContent = errText(r.error); return; }
  await afterEntryChange(e.id);
}
async function deleteEntry() {
  const e = S.entries.find(x => x.id === S.sheet.entry);
  const { error } = await sb.from('ledger_entries').update({ deleted: true }).eq('id', e.id);
  if (error) { document.getElementById('eerr').textContent = errText(error); return; }
  await afterEntryChange(e.id);
}
async function flagEntry(fd) {
  const { error } = await sb.from('flags').insert({ business_id: B(), entry_id: S.sheet.entry, note: String(fd.get('note') || '').trim() || null });
  if (error) return toast(errText(error));
  S.sheet = null; await loadEntries(S.cust); toast(t('flagged'));
}
async function saveLotEdit(fd) {
  const qty = num(fd.get('qty'));
  if (!(qty > 0)) { document.getElementById('eerr').textContent = t('errLot'); return; }
  const { error } = await sb.from('lots').update({ qty }).eq('id', S.sheet.lot);
  if (error) { document.getElementById('eerr').textContent = errText(error); return; }
  S.sheet = null; await loadLots(); toast(t('saved'));
}
async function copyCsv() {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = S.customers.filter(c => c.opening_date).sort((a, b) => nm(a).localeCompare(nm(b)));
  const total = rows.reduce((a, c) => a + Number(c.opening), 0);
  const csv = ['Customer (English),Customer (Urdu),Phone,Date,Opening balance', ...rows.map(c => [c.name_en, c.name_ur, c.phone, c.opening_date, c.opening].map(q).join(',')), ['Total', '', '', '', total].map(q).join(',')].join('\n');
  try { await navigator.clipboard.writeText(csv); S.csv = ''; toast(t('copied')); } catch { S.csv = csv; render(); }
}
async function openWA(cid) {
  S.sheet = { k: 'wa', c: cid, msg: null }; render();
  const [msg] = await Promise.all([waMessage(cid), voiceFile()]);
  if (S.sheet?.k === 'wa' && S.sheet.c === cid) { S.sheet.msg = msg; render(); }
}
async function share(withText) {
  const f = await voiceFile(); if (!f) return toast(t('noVoice'));
  try { await navigator.share(withText ? { files: [f], text: S.sheet.msg } : { files: [f] }); }
  catch (e) { if (e?.name !== 'AbortError') toast(t('noShare')); }
}
// voice recording (owner)
async function recStart() {
  S.rec = { err: '' };
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const mime = ['audio/mp4', 'audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm'].find(m => window.MediaRecorder?.isTypeSupported?.(m)) || '';
    const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks = []; mr.ondataavailable = e => e.data.size && chunks.push(e.data);
    mr.onstop = () => { stream.getTracks().forEach(tr => tr.stop()); const type = (mr.mimeType || mime || 'audio/webm').split(';')[0]; S.rec.blob = new Blob(chunks, { type }); S.rec.blobUrl = URL.createObjectURL(S.rec.blob); S.rec.on = false; render(); };
    S.rec = { on: true, mr, started: Date.now(), err: '' }; mr.start(); render();
    S.rec.timer = setInterval(() => { const el = document.getElementById('rsec'); const s = Math.round((Date.now() - S.rec.started) / 1000); if (el) el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); if (s >= 60) recStop(); }, 500);
  } catch { S.rec = { err: t('micDenied') }; render(); }
}
function recStop() { if (!S.rec?.mr) return; clearInterval(S.rec.timer); S.rec.seconds = Math.round((Date.now() - S.rec.started) / 1000); S.rec.mr.stop(); }
async function recSave() {
  const r = S.rec; if (!r?.blob) return;
  const type = r.blob.type || 'audio/webm', ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm';
  const path = `${B()}/reminder.${ext}`;
  S.busy = true; render();
  const up = await sb.storage.from('voice').upload(path, r.blob, { upsert: true, contentType: type });
  if (up.error) { S.busy = false; r.err = errText(up.error); return render(); }
  const row = { business_id: B(), path, mime: type, seconds: r.seconds || null, recorded_at: new Date().toISOString(), recorded_by: S.session.user.id };
  const res = S.voice ? await sb.from('voice_notes').update(row).eq('business_id', B()) : await sb.from('voice_notes').insert(row);
  S.busy = false;
  if (res.error) { r.err = errText(res.error); return render(); }
  S.rec = null; await loadVoice(); await showVoice(); toast(t('saved'));
}
async function showVoice() { const f = await voiceFile(); S.voiceUrl = f ? URL.createObjectURL(f) : ''; render(); }

// ---------- events ----------
app.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act],[data-tab],[data-cust],[data-entry],[data-item],[data-source],[data-lot],[data-go],[data-lang],[data-resolve],[data-open],[data-wa],[data-m],[data-per],[data-exp]'); if (!el) return;
  const d = el.dataset;
  if (d.act === 'close' && ev.target !== el) return;
  if (d.wa) { ev.stopPropagation(); return openWA(d.wa); }
  if (d.lang) { S.lang = d.lang; store.set('bh-lang', d.lang); return render(); }
  if (d.m) { S.form.method = d.m; return render(); }
  if (d.per) { S.expPeriod = d.per; render(); await loadExpenses(); return render(); }
  if (d.exp) { const e = S.expenses.find(x => x.id === d.exp); if (!e) return; return go('expform', { form: { id: e.id, category_id: e.category_id, amount: String(Number(e.amount)), lot_id: e.lot_id || '', note: e.note || '', date: e.spent_on } }); }
  if (d.tab) { if (d.tab === 'bill') return go('bill', { tab: true, form: newBillForm('') }); return go(d.tab, { tab: true }); }
  if (d.cust) return go('cust', { cust: d.cust });
  if (d.open) { S.stack = [{ view: 'home' }]; S.view = 'cust'; S.cust = d.open; await loadEntries(d.open); return render(); }
  if (d.entry) { S.sheet = { k: 'entry', entry: d.entry }; return render(); }
  if (d.lot) {
    if (!isOwner()) return; S.sheet = { k: 'lot', lot: d.lot, exps: null }; render();
    const { data } = await sb.from('expenses').select('*').eq('lot_id', d.lot).eq('deleted', false).order('spent_on');
    if (S.sheet?.k === 'lot' && S.sheet.lot === d.lot) { S.sheet.exps = data || []; render(); }
    return;
  }
  if (d.item) { if (!isOwner()) return; const i = itemById(d.item); return go('itemform', { form: { id: i.id, name_en: i.name_en || '', name_ur: i.name_ur || '', unit: i.unit } }); }
  if (d.source) { if (!isOwner()) return; const s = srcById(d.source); return go('sourceform', { form: { id: s.id, name_en: s.name_en || '', name_ur: s.name_ur || '', kind: s.kind, city: s.city || '', phone: s.phone || '' } }); }
  if (d.go) { if (d.go === 'voice') { await go('voice'); return showVoice(); } return go(d.go); }
  if (d.resolve) { await sb.from('flags').update({ resolved_at: new Date().toISOString(), resolved_by: S.session.user.id }).eq('id', d.resolve); await loadOpenFlags(); toast(t('saved')); return; }
  switch (d.act) {
    case 'back': return back();
    case 'close': return closeSheet();
    case 'retry': S.loadErr = ''; render(); await safeLoadMe(); return render();
    case 'newcust': return go('custform', { form: { name_en: '', name_ur: '', phone: '', lang: 'ur', opening: '', date: todayPK() } });
    case 'editcust': { const c = cust(S.cust); return go('custform', { form: { id: c.customer_id, name_en: c.name_en || '', name_ur: c.name_ur || '', phone: c.phone || '', lang: c.lang || 'ur' } }); }
    case 'opening': return go('openingform', { form: { opening: '', date: todayPK() } });
    case 'newitem': return go('itemform', { form: { name_en: '', name_ur: '', unit: 'peti' } });
    case 'newsource': return go('sourceform', { form: { name_en: '', name_ur: '', kind: 'supplier', city: '', phone: '' } });
    case 'newlot': return go('lotform', { form: { source_id: '', item_id: '', qty: '', unit: 'peti', date: todayPK() } });
    case 'newbill': return go('bill', { form: newBillForm(d.c || '') });
    case 'newpay': return go('pay', { form: newPayForm(d.c || '') });
    case 'newexp': return go('expform', { form: newExpForm() });
    case 'newexpcat': return go('expcatform', { form: { name_en: '', name_ur: '' } });
    case 'delexp': return deleteExpense();
    case 'addline': S.form.lines.push({ lot_id: '', qty: '', unit: 'peti', amount: '' }); return render();
    case 'deactivate': { const { error } = await sb.from('customers').update({ active: false }).eq('id', S.form.id); if (error) return toast(errText(error)); await loadCustomers(); toast(t('saved')); return go('customers', { tab: true }); }
    case 'delentry': return deleteEntry();
    case 'dellot': { const { error } = await sb.from('lots').update({ deleted: true }).eq('id', S.sheet.lot); if (error) { document.getElementById('eerr').textContent = errText(error); return; } S.sheet = null; await loadLots(); return toast(t('saved')); }
    case 'csv': return copyCsv();
    case 'sendboth': return share(true);
    case 'sendvoice': return share(false);
    case 'copymsg': try { await navigator.clipboard.writeText(S.sheet.msg); toast(t('copied')); } catch { toast(t('copyFail')); } return;
    case 'recstart': return recStart();
    case 'recstop': return recStop();
    case 'recsave': return recSave();
    case 'signout': try { localStorage.removeItem(draftKey()); } catch { /* storage unavailable */ } await sb.auth.signOut(); S.session = null; S.me = null; S.notLinked = false; S.view = 'home'; S.stack = []; return render();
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
    case 'sourceForm': return saveSource(fd);
    case 'lotForm': return saveLot(fd);
    case 'billForm': return saveBill();
    case 'payForm': return savePayment();
    case 'entryForm': return saveEntry(fd);
    case 'billEditForm': return saveBillEdit(fd);
    case 'lotEditForm': return saveLotEdit(fd);
    case 'flagForm': return flagEntry(fd);
    case 'expForm': return saveExpense(fd);
    case 'expCatForm': return saveExpCat(fd);
  }
});
app.addEventListener('input', ev => {
  const el = ev.target, d = el.dataset;
  if (S.form && el.name && el.closest('form') && el.type !== 'password' && el.type !== 'file') { S.form[el.name] = el.value; queueMicrotask(saveDraft); }
  else if (S.form) queueMicrotask(saveDraft);
  if (el.id === 'q') { S.q = el.value; const l = document.getElementById('clist'); if (l) l.innerHTML = custRows(); return; }
  if (!S.form) return;
  if (d.li !== undefined && el.tagName === 'INPUT') { S.form.lines[+d.li][d.k] = el.value; return billTotals(); }
  if (d.bf && el.tagName === 'INPUT') { S.form[d.bf] = el.value; return billTotals(); }
  if (d.pf && el.tagName === 'INPUT') { S.form[d.pf] = el.value; return; }
  if (d.pickamt) { S.form.picks[d.pickamt].amount = el.value; return; }
  if (d.lf && el.tagName === 'INPUT') S.form[d.lf] = el.value;
});
app.addEventListener('change', async ev => {
  const el = ev.target, d = el.dataset;
  if (S.form && el.name && el.closest('form') && el.tagName === 'SELECT') S.form[el.name] = el.value;
  queueMicrotask(saveDraft);
  if (!S.form) return;
  if (d.xf === 'category_id') { S.form.category_id = el.value; if (!catById(el.value)?.allows_lot) S.form.lot_id = ''; S.form.err = ''; return render(); }
  if (d.li !== undefined && el.tagName === 'SELECT') {
    const L = S.form.lines[+d.li]; L[d.k] = el.value;
    if (d.k === 'lot_id') { const lot = lotById(el.value); if (lot) L.unit = lot.unit; }
    S.form.err = ''; return render();
  }
  if (d.bf && el.tagName === 'SELECT') { S.form[d.bf] = el.value; if (el.value === 'walkin') S.form.cash = ''; S.form.err = ''; return render(); }
  if (d.pf === 'customer') { S.form.customer = el.value; S.form.picks = {}; S.form.open = []; S.form.err = ''; if (el.value) await loadPayCredits(); return render(); }
  if (d.pick) {
    const b = (S.form.open || []).find(x => x.entry_id === d.pick);
    if (el.checked) S.form.picks[d.pick] = { amount: String(Number(b?.remaining || 0)) }; else delete S.form.picks[d.pick];
    return render();
  }
  if (d.lf) {
    S.form[d.lf] = el.value;
    if (d.lf === 'item_id') { const it = itemById(el.value); if (it) { S.form.unit = it.unit; const u = document.getElementById('lu'); if (u) u.value = it.unit; } }
  }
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
