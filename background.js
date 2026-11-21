// Pacemark — background service worker.
// Fetches usage from claude.ai with your existing login cookies, stores it, and updates the badge.
// No state is kept in variables: everything lives in chrome.storage.

const BASE = 'https://claude.ai';
const ALARM = 'refresh-usage';
const DEFAULTS = { intervalMin: 1, notify: true, alertAt: [80, 95], badgeKey: 'five_hour' };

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
  if (res.status === 401 || res.status === 403) {
    const e = new Error('Not logged in to claude.ai — open claude.ai and sign in.');
    e.code = 'auth'; throw e;
  }
  if (!res.ok) throw new Error(`claude.ai answered ${res.status}${body?.error?.message ? ': ' + body.error.message : ''}`);
  if (body === null) {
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

async function refresh() {
  const { orgId: wanted } = await chrome.storage.local.get('orgId');
  try {
    const orgsRaw = await getJson('/api/organizations');
    const orgs = (Array.isArray(orgsRaw) ? orgsRaw : []).map(o => ({
      uuid: o.uuid, name: o.name, capabilities: o.capabilities || [], rate_limit_tier: o.rate_limit_tier ?? null,
    }));
    const org = pickOrg(orgs, wanted);
    if (!org) throw new Error('No Claude organization found on this account.');
    const usage = await getJson(`/api/organizations/${org.uuid}/usage`);
    const state = { usage, orgs, orgId: org.uuid, fetchedAt: Date.now(), error: null };
    await chrome.storage.local.set({ state });
    await updateBadge(usage);
    await maybeNotify(usage);
    return state;
  } catch (err) {
    const { state: prev = {} } = await chrome.storage.local.get('state');
    const state = { ...prev, error: { message: err.message, code: err.code || 'other', at: Date.now() } };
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

// One alert per threshold per window (keyed by the window's reset time).
async function maybeNotify(usage) {
  const { notify, alertAt } = await getSettings();
  if (!notify) return;
  const { sent = {} } = await chrome.storage.local.get('sent');
  let changed = false;
  for (const [k, v] of Object.entries(usage || {})) {
    if (!v || typeof v !== 'object' || v.utilization == null) continue;
    for (const t of alertAt) {
      const id = `${k}|${t}|${v.resets_at || ''}`;
      if (v.utilization >= t && !sent[id]) {
        sent[id] = Date.now(); changed = true;
        const name = k === 'five_hour' ? 'Session (5h)' : k === 'seven_day' ? 'Weekly' : k.replace(/_/g, ' ');
        const when = v.resets_at ? new Date(v.resets_at).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : 'unknown';
        try {
          await chrome.notifications.create(id, {
            type: 'basic', iconUrl: 'icons/icon-128.png',
            title: `Claude ${name} limit at ${Math.round(v.utilization)}%`,
            message: `Resets ${when}.`,
          });
        } catch (e) { console.warn('notification failed', e); }
      }
    }
  }
  if (changed) {
    const weekAgo = Date.now() - 8 * 864e5;
    for (const [id, at] of Object.entries(sent)) if (at < weekAgo) delete sent[id];
    await chrome.storage.local.set({ sent });
  }
}

async function ensureAlarm() {
  const { intervalMin } = await getSettings();
  await chrome.alarms.clear(ALARM);
  await chrome.alarms.create(ALARM, { periodInMinutes: Math.max(0.5, intervalMin), delayInMinutes: 0.1 });
}

chrome.runtime.onInstalled.addListener(async () => { await ensureAlarm(); await refresh(); });
chrome.runtime.onStartup.addListener(async () => { await ensureAlarm(); await refresh(); });
chrome.alarms.onAlarm.addListener(async (a) => { if (a.name === ALARM) await refresh(); });

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'refresh') sendResponse({ ok: true, state: await refresh() });
      else if (msg?.type === 'setOrg') { await chrome.storage.local.set({ orgId: msg.orgId }); sendResponse({ ok: true, state: await refresh() }); }
      else if (msg?.type === 'setSettings') {
        const cur = await getSettings();
        await chrome.storage.local.set({ settings: { ...cur, ...msg.settings } });
        await ensureAlarm();
        const { state } = await chrome.storage.local.get('state');
        if (state?.usage) await updateBadge(state.usage);
        sendResponse({ ok: true });
      } else sendResponse({ ok: false, error: 'unknown message' });
    } catch (e) { sendResponse({ ok: false, error: e.message }); }
  })();
  return true;
});
