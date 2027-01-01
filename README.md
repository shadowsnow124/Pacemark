# Pacemark

**Know your pace before you hit the limit.**

A lightweight Chrome / Brave / Edge extension that shows your **Claude.ai usage limits** live in the toolbar: your 5-hour session, your weekly limit, reset countdowns, and a heads-up before you run out.

No copy-pasting and no API keys. It uses the login you already have in your browser.

<p align="center">
  <img src="screenshots/popup.png" width="300" alt="Popup showing session and weekly usage rings">
  &nbsp;&nbsp;
  <img src="screenshots/near-limit.png" width="300" alt="Popup when close to the limit">
</p>

---

## Features

- **Toolbar badge**: your session % at a glance, colored green (under 70%), amber (70–89%) or red (90%+).
- **Session & weekly ring gauges** with live reset countdowns and exact reset times.
- **The pace mark** (where the name comes from): the small dot on each ring shows how far through the window you are. If the colored arc is past the dot, you're using Claude faster than an even pace.
- **Run-out estimate**: "Safe until reset", or roughly when you'll hit 100% at your current rate.
- **Desktop alerts** at 80% and 95%, once per window.
- **Auto-refresh** every 30 s, 1, 5 or 15 min, plus a manual refresh button.
- **Full-page view** (⤢) if you want it bigger.
- **Plan-aware**: only shows the limits your plan actually has (Pro, Max, Team…). Extra-usage credits appear if you have them turned on.
- **Update notice**: tells you when a newer version is on GitHub. Can be turned off in Settings.
- **Multiple accounts**: switch between orgs (e.g. personal + Team) in Settings.
- **Smooth, cheap animations** that only run when values change. They can be turned off, and they respect your OS "reduce motion" setting.

## Install

The extension isn't on the Chrome Web Store, so you load it manually. It takes about a minute.

1. **Download** this repo: click **Code → Download ZIP** and unzip it, or:
   ```bash
   git clone https://github.com/shadowsnow124/pacemark.git
   ```
2. Open your browser's extensions page:
   | Browser | Address |
   |---|---|
   | Chrome | `chrome://extensions` |
   | Brave | `brave://extensions` |
   | Edge | `edge://extensions` |
3. Turn on **Developer mode**.
4. Click **Load unpacked** and select the project folder (the one containing `manifest.json`).
5. Pin **Pacemark** from the puzzle-piece menu.
6. Make sure you're **logged in to [claude.ai](https://claude.ai)** in the same browser profile.

The badge fills in within a few seconds.

### Updating

The popup shows a notice when a newer version is available. To install it:

1. **Get the new files**: run `git pull` in the folder, or download the ZIP again and replace the files in the **same folder**.
2. Open your browser's extensions page and click the **↻ reload** icon on Pacemark's card.

Your settings are kept.

**Publishing a new version** (maintainers): raise `version` in `manifest.json` and push to `main`. Installed copies check once a day and show the notice. Without a higher version number, nobody is notified.

## How it works

The extension asks claude.ai for the same data its own **Settings → Usage** page shows:

| Request | Purpose |
|---|---|
| `GET https://claude.ai/api/organizations` | Find your account/org ID |
| `GET https://claude.ai/api/organizations/<id>/usage` | Session, weekly and extra-usage numbers |

Once a day it also reads the version number from this repo's public [`manifest.json`](https://raw.githubusercontent.com/shadowsnow124/pacemark/main/manifest.json) on GitHub, for the update notice.

A background service worker refreshes your usage on a timer (using `chrome.alarms`), stores the result locally, and updates the badge. The popup reads that stored result, so it opens instantly.

Usage is reported as a **percentage of each limit** with a reset time. Anthropic doesn't publish the token counts behind those percentages, so the extension doesn't show them either.

## Privacy

- Your usage is only ever requested from **claude.ai**. There are no analytics and no tracking.
- The only other request is the daily update check to **GitHub**. It sends no cookies, account details or usage data, though GitHub sees your IP address, as with any web request. Turn it off in Settings → **Check for updates**.
- Your usage data is stored **only in your browser's local extension storage**.
- It never reads your chats. It only requests the usage endpoints above.

### Permissions

| Permission | Why |
|---|---|
| `host_permissions: https://claude.ai/*` | Fetch your usage from claude.ai using your existing login |
| `storage` | Remember the latest usage data and your settings |
| `alarms` | Refresh in the background on a schedule |
| `notifications` | Alerts at 80% and 95% |

## Troubleshooting

| Problem | Fix |
|---|---|
| Badge shows **!** / "Not logged in" | Open claude.ai, sign in, then press refresh in the popup. |
| "returned a web page instead of data" | claude.ai's bot check wants a real visit. Open claude.ai in a tab once, then refresh. |
| Wrong account shown | Settings → **Account** and pick the right org. |
| Numbers look stale | Check the "Updated …" time at the bottom. Press refresh, or lower the refresh interval in Settings. |
| A new limit Anthropic added doesn't appear | It still shows under Settings → **Raw data**. Open an issue so it can get its own label. |

## Project structure

```
├── manifest.json     # MV3 manifest
├── background.js     # Service worker: fetches usage, badge, alerts, scheduling
├── popup.html        # Popup / full-page UI
├── popup.css
├── popup.js          # Rendering: rings, countdowns, settings
├── icons/            # 16, 32, 48, 128 px
└── screenshots/
```

Plain HTML/CSS/JS with no build step and no dependencies.

## Disclaimer

This is an unofficial, community project and is **not affiliated with or endorsed by Anthropic**. It relies on an undocumented endpoint that claude.ai uses internally, which may change or stop working at any time. "Claude" is a trademark of Anthropic.
