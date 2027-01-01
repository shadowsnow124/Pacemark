// Pacemark — background service worker.
// Fetches usage from claude.ai with your existing login cookies, stores it, and updates the badge.
// No state is kept in variables: everything lives in chrome.storage.

const BASE = 'https://claude.ai';
const ALARM = 'refresh-usage';
const DEFAULTS = { intervalMin: 1, notify: true, alertAt: [80, 95], badgeKey: 'five_hour', updates: true };
const VERSION_URL = 'https://raw.githubusercontent.com/shadowsnow124/pacemark/main/manifest.json';

async function getSettings() {
  const { settings = {} } = await chrome.storage.local.get('settings');
  return { ...DEFAULTS, ...settings };
}

async function getJson(path) {
  const res = await fetch(BASE + path, {
    credentials: 'include',
    headers: { accept: 'application/json' },
    cache: 'no-store',
  });
  const text = await res.text();
  let body = null;
  try { body = JSON.parse(text); } catch { /* HTML page, e.g. Cloudflare check */ }
  // A 403 with a web page instead of JSON is claude.ai's bot check, not a login problem.
  const challenged = body === null && (res.ok || res.status === 403);
  if (!challenged && (res.status === 401 || res.status === 403)) {
    const e = new Error('Not logged in to claude.ai — open claude.ai and sign in.');
    e.code = 'auth'; throw e;
  }
  if (res.status === 429) {
    const wait = Math.min(3600, Number(res.headers.get('retry-after')) || 300);
    const e = new Error(`claude.ai is limiting requests — trying again in about ${Math.ceil(wait / 60)} min.`);
    e.retryAt = Date.now() + wait * 1e3; throw e;
  }
  if (!res.ok && !challenged) throw new Error(`claude.ai answered ${res.status}${body?.error?.message ? ': ' + body.error.message : ''}`);
  if (challenged) {
    const e = new Error('claude.ai returned a web page instead of data — open claude.ai in a tab once, then refresh.');
    e.code = 'challenge'; throw e;
  }
  return body;
}

function pickOrg(orgs, wanted) {
  if (!Array.isArray(orgs) || !orgs.length) return null;
  if (wanted) { const o = orgs.find(x => x.uuid === wanted); if (o) return o; }
  const chat = orgs.find(o => Array.isArray(o.capabilities) && o.capabilities.includes('chat'));
  return chat || orgs[0];
}

// `auto` refreshes (timer, popup opening) hold off while claude.ai is limiting requests.
async function refresh({ auto = false } = {}) {
  if (auto) {
    const { state } = await chrome.storage.local.get('state');
    if (state?.error?.retryAt > Date.now()) return state;
  }
  const { orgId: wanted } = await chrome.storage.local.get('orgId');
  // If the account is switched while we wait for claude.ai, our answer is for the wrong one.
  const switched = async () => (await chrome.storage.local.get('orgId')).orgId !== wanted;
  try {
    const orgsRaw = await getJson('/api/organizations');
    const orgs = (Array.isArray(orgsRaw) ? orgsRaw : []).map(o => ({
      uuid: o.uuid, name: o.name, capabilities: o.capabilities || [], rate_limit_tier: o.rate_limit_tier ?? null,
    }));
    const org = pickOrg(orgs, wanted);
    if (!org) throw new Error('No Claude organization found on this account.');
    const usage = await getJson(`/api/organizations/${org.uuid}/usage`);
    if (await switched()) return refresh();
    const state = { usage, orgs, orgId: org.uuid, fetchedAt: Date.now(), error: null };
    await chrome.storage.local.set({ state });
    await updateBadge(usage);
    await maybeNotify(usage, org.uuid);
    return state;
  } catch (err) {
    if (await switched()) return refresh();
    const { state: prev = {} } = await chrome.storage.local.get('state');
    const state = { ...prev, error: { message: err.message, code: err.code || 'other', at: Date.now(), retryAt: err.retryAt ?? null } };
    await chrome.storage.local.set({ state });
    await chrome.action.setBadgeText({ text: '!' });
    await chrome.action.setBadgeBackgroundColor({ color: '#6b6a64' });
    await chrome.action.setTitle({ title: 'Pacemark — ' + err.message });
    return state;
  }
}

function colorFor(p) { return p >= 90 ? '#e05a4f' : p >= 70 ? '#d9a33a' : '#3f9e6e'; }

async function updateBadge(usage) {
  const { badgeKey } = await getSettings();
  const lim = usage?.[badgeKey] || usage?.five_hour || usage?.seven_day;
  if (!lim || lim.utilization == null) { await chrome.action.setBadgeText({ text: '' }); return; }
  const u = Math.round(Number(lim.utilization));
  await chrome.action.setBadgeText({ text: u >= 100 ? 'MAX' : `${u}%`.slice(0, 4) });
  await chrome.action.setBadgeBackgroundColor({ color: colorFor(u) });
  if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ color: '#ffffff' });
  const parts = [];
  for (const [k, v] of Object.entries(usage)) {
    if (v && typeof v === 'object' && 'utilization' in v) parts.push(`${k}: ${Math.round(v.utilization)}%`);
  }
  await chrome.action.setTitle({ title: 'Pacemark\n' + parts.join('\n') });
}

// One alert per threshold per window. claude.ai's reset times can shift by fractions of a second
// between requests, so two times within half an hour of each other count as the same window.
const SAME_WINDOW_MS = 30 * 60e3;

async function maybeNotify(usage, orgId) {
  const { notify, alertAt } = await getSettings();
  if (!notify) return;
  const { sent: saved = {} } = await chrome.storage.local.get('sent');
  // Versions up to 1.1.0 stored plain timestamps here; drop those.
  const sent = Object.fromEntries(Object.entries(saved).filter(([, s]) => s && typeof s === 'object'));
  for (const [k, v] of Object.entries(usage || {})) {
    if (!v || typeof v !== 'object' || v.utilization == null) continue;
    const reset = v.resets_at ? new Date(v.resets_at).getTime() : null;
    let crossed = null; // highest threshold newly reached, so one jump gives one alert
    for (const t of alertAt) {
      const id = `${orgId}|${k}|${t}`;
      if (v.utilization < t) {
        if (reset === null) delete sent[id]; // no window to tell apart, so re-arm once it drops
        continue;
      }
      const prev = sent[id];
      const same = prev && (prev.reset === null || reset === null
        ? prev.reset === reset
        : Math.abs(prev.reset - reset) < SAME_WINDOW_MS);
      if (same) continue;
      sent[id] = { reset };
      if (crossed === null || t > crossed) crossed = t;
    }
    if (crossed === null) continue;
    const name = k === 'five_hour' ? 'Session (5h)' : k === 'seven_day' ? 'Weekly' : k.replace(/_/g, ' ');
    const when = v.resets_at ? new Date(v.resets_at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'unknown';
    try {
      await chrome.notifications.create(`${orgId}|${k}|${crossed}`, {
        type: 'basic', iconUrl: 'icons/icon-128.png',
        title: `Claude ${name} limit at ${Math.round(v.utilization)}%`,
        message: `Resets ${when}.`,
      });
    } catch (e) { console.warn('notification failed', e); }
  }
  await chrome.storage.local.set({ sent });
}

// Once a day, read the version number in the public GitHub repo. Nothing is sent, and the popup
// compares it with the installed version. After a failure, try again in an hour.
async function checkUpdate() {
  const { updates } = await getSettings();
  if (!updates) return;
  const { update = {} } = await chrome.storage.local.get('update');
  if (Date.now() - (update.checkedAt || 0) < (update.failed ? 36e5 : 864e5)) return;
  let latest = null;
  try {
    const res = await fetch(VERSION_URL, { credentials: 'omit', cache: 'no-store' });
    const version = res.ok ? (await res.json()).version : null;
    if (/^\d+(\.\d+)*$/.test(version)) latest = version;
  } catch { /* offline or blocked */ }
  await chrome.storage.local.set({ update: { latest: latest ?? update.latest ?? null, checkedAt: Date.now(), failed: !latest } });
}

async function ensureAlarm() {
  const { intervalMin } = await getSettings();
  await chrome.alarms.clear(ALARM);
  await chrome.alarms.create(ALARM, { periodInMinutes: Math.max(0.5, intervalMin), delayInMinutes: 0.1 });
}

chrome.runtime.onInstalled.addListener(async () => { await ensureAlarm(); await refresh(); });
chrome.runtime.onStartup.addListener(async () => { await ensureAlarm(); await refresh(); });
chrome.alarms.onAlarm.addListener(async (a) => { if (a.name === ALARM) { await refresh({ auto: true }); await checkUpdate(); } });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'refresh') sendResponse({ ok: true, state: await refresh({ auto: !!msg.auto }) });
      else if (msg?.type === 'setOrg') { await chrome.storage.local.set({ orgId: msg.orgId }); sendResponse({ ok: true, state: await refresh() }); }
      else if (msg?.type === 'setSettings') {
        const cur = await getSettings();
        await chrome.storage.local.set({ settings: { ...cur, ...msg.settings } });
        await ensureAlarm();
        const { state } = await chrome.storage.local.get('state');
        if (state?.usage && !state.error) await updateBadge(state.usage);
        sendResponse({ ok: true });
        await checkUpdate();
      } else sendResponse({ ok: false, error: 'unknown message' });
    } catch (e) { sendResponse({ ok: false, error: e.message }); }
  })();
  return true;
});
