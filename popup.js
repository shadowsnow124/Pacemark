// Popup / full-page view. Builds the DOM once per layout, then only updates values.
// The 1 s tick touches countdown text only, so animations are never restarted.

const NAMES = {
  five_hour: ['Session', 5 * 3600e3],
  seven_day: ['Weekly', 7 * 864e5],
  seven_day_opus: ['Weekly · Opus', 7 * 864e5],
  seven_day_sonnet: ['Weekly · Sonnet', 7 * 864e5],
  seven_day_fable: ['Weekly · Fable', 7 * 864e5],
  seven_day_oauth_apps: ['Weekly · OAuth apps', 7 * 864e5],
  seven_day_cowork: ['Weekly · Cowork', 7 * 864e5],
};
const MAIN = ['five_hour', 'seven_day'];
const R = 48, C = 2 * Math.PI * R;
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
if (new URLSearchParams(location.search).has('full')) document.body.classList.add('full');

let state = null, layoutSig = '', orgSig = '', animOn = true, intervalMin = 1;
const shown = {}; // last displayed numbers, for count-up

const nameOf = k => NAMES[k]?.[0] || k.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
const windowOf = k => NAMES[k]?.[1] ?? (/five|hour/.test(k) ? 5 * 3600e3 : /seven|week/.test(k) ? 7 * 864e5 : null);
const level = u => u >= 90 ? 'var(--bad)' : u >= 70 ? 'var(--warn)' : 'var(--ok)';
const isLimit = v => v && typeof v === 'object' && 'utilization' in v;
function dur(ms) {
  const s = Math.floor(ms / 1e3), d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
  return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}
const countdown = (ms, prefix) => ms <= 0 ? 'resetting…' : prefix + dur(ms);
const at = d => d.toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' });
const atShort = d => d.toDateString() === new Date().toDateString() ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : at(d);

function analyse(k, v, now = Date.now()) {
  const u = Math.max(0, Number(v.utilization) || 0);
  const reset = v.resets_at ? new Date(v.resets_at) : null, W = windowOf(k);
  const left = reset ? reset - now : null;
  let elapsed = null, insight = ['Waiting for usage', 'var(--muted)'];
  if (reset && W) {
    elapsed = Math.min(1, Math.max(0, 1 - left / W));
    const used = W - left;
    if (u >= 100) insight = ['Limit reached', 'var(--bad)'];
    else if (u === 0) insight = ['Unused', 'var(--muted)'];
    // Early on, small numbers say little about pace, but high ones already matter.
    else if (elapsed < 0.15 && u < 25) insight = ['Just started', 'var(--muted)'];
    else {
      const to100 = (100 - u) / (u / used);
      insight = to100 < left ? [`Out ~${atShort(new Date(now + to100))}`, u >= 70 ? 'var(--bad)' : 'var(--warn)'] : ['Safe until reset', 'var(--ok)'];
    }
  }
  return { u, reset, left, elapsed, insight };
}

/* ---------- layout (built once per set of keys) ---------- */
function gaugeHTML(k) {
  return `<div class="gauge enter" data-k="${k}">
    <div class="ring-wrap">
      <div class="glow"></div>
      <svg viewBox="0 0 120 120">
        <circle class="trk" cx="60" cy="60" r="${R}"/>
        <circle class="fill" cx="60" cy="60" r="${R}" stroke-dasharray="${C}" stroke-dashoffset="${C}"/>
        <g class="marker"><circle cx="118" cy="60" r="2.6"/></g>
      </svg>
      <div class="center"><div class="pct"><span class="num">0</span><small>%</small></div><div class="left"></div></div>
    </div>
    <div class="gname">${esc(nameOf(k))}</div>
    <div class="cd"></div>
    <div class="resetat"></div>
    <div class="insight"><i></i><span></span></div>
  </div>`;
}
function limHTML(k) {
  return `<div class="lim" data-k="${k}"><div class="lrow"><b>${esc(nameOf(k))}</b><span class="v">0%</span></div>
    <div class="bar"><i></i></div><div class="meta"></div></div>`;
}

function build(usage) {
  const keys = Object.keys(usage);
  const main = MAIN.filter(k => isLimit(usage[k]));
  const others = keys.filter(k => !MAIN.includes(k) && k !== 'extra_usage' && isLimit(usage[k]) && !('is_enabled' in usage[k]));
  const ex = usage.extra_usage;
  const sig = main.join() + '|' + others.join() + '|' + (ex ? (ex.is_enabled ? 'on' : 'off') : '-');
  if (sig === layoutSig) return;
  layoutSig = sig;
  $('skeleton').hidden = true;
  $('gauges').innerHTML = main.map(gaugeHTML).join('');
  $('gauges').style.gridTemplateColumns = main.length === 1 ? '1fr' : '';
  $('others').innerHTML = others.map(limHTML).join('');
  $('extra').innerHTML = !ex ? '' : ex.is_enabled
    ? `<div class="lim" data-k="extra_usage"><div class="lrow"><b>Extra usage</b><span class="v">0%</span></div><div class="bar"><i></i></div><div class="meta"></div></div>`
    : `<div class="off-line"><span>Extra usage</span><span>Off</span></div>`;
  [...document.querySelectorAll('.gauge')].forEach((g, i) => { g.style.animationDelay = `${i * 70}ms`; });
  for (const k in shown) delete shown[k];
}

/* ---------- values ---------- */
function countTo(el, key, to) {
  const from = shown[key] ?? 0; shown[key] = to;
  if (!animOn || reduceMotion || from === to) { el.textContent = Math.round(to); return; }
  const t0 = performance.now(), D = 800;
  const step = t => {
    const p = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.round(from + (to - from) * e);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function applyValues() {
  const usage = state?.usage; if (!usage) return;
  const now = Date.now();
  for (const g of document.querySelectorAll('.gauge')) {
    const k = g.dataset.k, v = usage[k]; if (!isLimit(v)) continue;
    const a = analyse(k, v, now), c = level(a.u);
    g.style.setProperty('--c', c);
    g.querySelector('.fill').style.strokeDashoffset = C * (1 - Math.min(100, a.u) / 100);
    g.querySelector('.marker').style.transform = a.elapsed == null ? 'scale(0)' : `rotate(${a.elapsed * 360}deg)`;
    g.classList.toggle('hot', a.u >= 90);
    countTo(g.querySelector('.num'), k, a.u);
    g.querySelector('.left').textContent = `${Math.max(0, 100 - Math.round(a.u))}% left`;
    g.querySelector('.resetat').textContent = a.reset ? `resets ${at(a.reset)}` : '';
    const ins = g.querySelector('.insight'); ins.style.setProperty('--ic', a.insight[1]); ins.querySelector('span').textContent = a.insight[0];
  }
  for (const el of document.querySelectorAll('.lim')) {
    const k = el.dataset.k, v = usage[k];
    if (k === 'extra_usage') {
      const u = v.utilization != null ? Number(v.utilization) : (v.monthly_limit ? 100 * v.used_credits / v.monthly_limit : 0);
      el.style.setProperty('--c', level(u));
      el.querySelector('.v').textContent = `${u.toFixed(u % 1 ? 1 : 0)}%`;
      el.querySelector('.bar i').style.transform = `scaleX(${Math.min(100, u) / 100})`;
      el.querySelector('.meta').textContent = v.monthly_limit != null ? `${v.used_credits ?? 0} of ${v.monthly_limit} monthly credits used` : '';
      continue;
    }
    if (!isLimit(v)) continue;
    const a = analyse(k, v, now);
    el.style.setProperty('--c', level(a.u));
    el.querySelector('.v').textContent = `${Math.round(a.u)}%`;
    el.querySelector('.bar i').style.transform = `scaleX(${Math.min(100, a.u) / 100})`;
  }
  tick();
}

// every second: text only
function tick() {
  const stale = !state?.fetchedAt || Date.now() - state.fetchedAt > Math.max(180e3, intervalMin * 2.5 * 60e3);
  $('live').classList.toggle('stale', stale || !!state?.error);
  $('liveText').textContent = state?.error ? 'offline' : !state?.fetchedAt ? 'loading' : stale ? 'stale' : 'live';
  const usage = state?.usage; if (!usage) return;
  const now = Date.now();
  for (const g of document.querySelectorAll('.gauge')) {
    const v = usage[g.dataset.k];
    g.querySelector('.cd').textContent = v?.resets_at ? countdown(new Date(v.resets_at) - now, 'in ') : '';
  }
  for (const el of document.querySelectorAll('.lim')) {
    if (el.dataset.k === 'extra_usage') continue; // its line shows credits, not a countdown
    const v = usage[el.dataset.k];
    el.querySelector('.meta').textContent = v?.resets_at ? countdown(new Date(v.resets_at) - now, 'resets in ') : '';
  }
  if (state.fetchedAt) {
    const s = Math.round((now - state.fetchedAt) / 1e3);
    $('updated').textContent = `Updated ${s < 5 ? 'just now' : s < 60 ? s + 's ago' : Math.round(s / 60) + 'm ago'}`;
  }
}

function render() {
  const err = $('err');
  if (state?.error) {
    err.hidden = false;
    err.innerHTML = esc(state.error.message) + (state.error.code !== 'other' ? ' <a href="https://claude.ai" target="_blank">Open claude.ai</a>' : '');
  } else err.hidden = true;
  fillOrgs();
  if (!state?.usage) { $('skeleton').hidden = !!state?.error; tick(); return; }
  const org = state.orgs?.find(o => o.uuid === state.orgId);
  const caps = (org?.capabilities || []).join(' ');
  const plan = /ultra/.test(caps) ? 'Ultra' : /max/.test(caps) ? 'Max' : /pro/.test(caps) ? 'Pro' : /enterprise/.test(caps) ? 'Enterprise' : /team|raven/.test(caps) ? 'Team' : '';
  $('plan').hidden = !plan; $('plan').textContent = plan;
  build(state.usage);
  // two frames so a freshly built ring starts from empty, then animates
  requestAnimationFrame(() => requestAnimationFrame(applyValues));
  if ($('rawBox').open) renderRaw();
}

// Compares dotted versions as numbers, so 1.10 is newer than 1.9.
function isNewer(a, b) {
  const x = a.split('.').map(Number), y = b.split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d) return d > 0;
  }
  return false;
}
async function renderUpdate() {
  const { update } = await chrome.storage.local.get('update');
  showUpdate(update?.latest);
}
function showUpdate(latest) {
  $('latest').textContent = latest || '';
  $('update').hidden = !$('updates').checked || !latest || !isNewer(latest, chrome.runtime.getManifest().version);
}

function renderRaw() {
  const flat = [];
  (function walk(o, p) { for (const [k, v] of Object.entries(o || {})) { const path = p ? p + '.' + k : k; if (v && typeof v === 'object' && Object.keys(v).length) walk(v, path); else flat.push([path, v]); } })(state?.usage, '');
  $('rawTable').innerHTML = flat.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="v">${esc(v === null ? 'null' : typeof v === 'object' ? JSON.stringify(v) : v)}</td></tr>`).join('');
}

/* ---------- settings ---------- */
async function loadSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  $('badgeKey').value = settings.badgeKey || 'five_hour';
  $('interval').value = String(settings.intervalMin ?? 1);
  $('notify').checked = settings.notify ?? true;
  $('updates').checked = settings.updates ?? true;
  animOn = settings.anim ?? true;
  $('anim').checked = animOn;
  document.body.classList.toggle('no-anim', !animOn);
  intervalMin = Number($('interval').value) || 1;
}
// Called on every render, but only touches the menu when the accounts change, so an open menu isn't disturbed.
function fillOrgs() {
  const orgs = state?.orgs || [];
  const sig = JSON.stringify([orgs.map(o => [o.uuid, o.name]), state?.orgId, state?.error?.at]);
  if (sig === orgSig) return;
  orgSig = sig;
  $('org').innerHTML = orgs.map(o => `<option value="${esc(o.uuid)}">${esc(o.name || o.uuid)}</option>`).join('') || '<option>—</option>';
  if (state?.orgId) $('org').value = state.orgId;
}
async function saveSettings() {
  animOn = $('anim').checked;
  intervalMin = Number($('interval').value) || 1;
  document.body.classList.toggle('no-anim', !animOn);
  await chrome.runtime.sendMessage({ type: 'setSettings', settings: {
    badgeKey: $('badgeKey').value, intervalMin: Number($('interval').value), notify: $('notify').checked, anim: animOn, updates: $('updates').checked,
  } });
  await renderUpdate();
}

async function refresh(auto = false) {
  $('refresh').classList.add('spin');
  try {
    const r = await chrome.runtime.sendMessage({ type: 'refresh', auto });
    if (r?.state) state = r.state;
  } catch (e) { state = { ...(state || {}), error: { message: e.message, code: 'other' } }; }
  $('refresh').classList.remove('spin');
  render();
}

function togglePanel(open) {
  const p = $('panel');
  if (open) { p.classList.add('show'); requestAnimationFrame(() => requestAnimationFrame(() => p.classList.add('open'))); }
  else { p.classList.remove('open'); setTimeout(() => { if (!p.classList.contains('open')) p.classList.remove('show'); }, 360); }
  $('panel').setAttribute('aria-hidden', String(!open));
}

$('refresh').addEventListener('click', () => refresh());
$('full').addEventListener('click', async () => { await chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?full=1') }); window.close(); });
$('gear').addEventListener('click', () => togglePanel(true));
$('close').addEventListener('click', () => togglePanel(false));
document.addEventListener('keydown', e => { if (e.key === 'Escape') togglePanel(false); });
['badgeKey', 'interval', 'notify', 'anim', 'updates'].forEach(id => $(id).addEventListener('change', saveSettings));
$('org').addEventListener('change', async () => {
  layoutSig = '';
  const r = await chrome.runtime.sendMessage({ type: 'setOrg', orgId: $('org').value });
  if (r?.state) { state = r.state; render(); }
});
$('rawBox').addEventListener('toggle', () => { if ($('rawBox').open) renderRaw(); });
chrome.storage.onChanged.addListener((ch, area) => {
  if (area !== 'local') return;
  if (ch.state) { state = ch.state.newValue; render(); }
  if (ch.update) showUpdate(ch.update.newValue?.latest);
});

(async () => {
  const stored = await chrome.storage.local.get('state');
  state = stored.state || null;
  await loadSettings();
  render();
  await renderUpdate();
  if (!state || Date.now() - (state.fetchedAt || 0) > 30e3) await refresh(true);
  setInterval(tick, 1000);
})();
