# hermes-hiveswitch

A [Hermes Agent](https://github.com/NousResearch/hermes-agent) plugin for
the [hiveswitch](https://github.com/Franzferdinan51/hiveswitch)
profit-switching miner: agent tools and a sidebar dashboard that show
what each of your rigs' switcher is doing — current
coin, paused state, last decision, active pool, devfee — read through
Hive OS, using **your own** Hive OS API token.

hermes-hiveswitch is a *client* of hiveswitch. The control plane lives
in hiveswitch itself on each rig; this plugin only reads each rig's
switcher state (via the rig-local `http://127.0.0.1:40210/status`
endpoint, reached through a Hive OS exec of a curl command) and renders
it. Ships with no accounts, no fleet data and no credentials — everything
it shows comes from the Hive OS API at runtime, using the token you
provide. It has its **own** settings store and never reads any other
plugin's settings or token.

## What you get

- **Agent tools**:
  - `hiveswitch_fleet` — fleet summary across all farms (rigs detected
    and reachable, coins being mined now, paused count, switches
    pending) plus per-rig switcher state.
  - `hiveswitch_rig` — one rig's shaped switcher state plus its
    plain-text profit ranking.
  - Control tools (gated, see below): `hiveswitch_pause`,
    `hiveswitch_resume`, `hiveswitch_switch`, `hiveswitch_set` — run
    `hs --pause` / `hs --resume` / `hs --switch COIN` / `hs --set k=v`
    via Hive OS exec.
- **`/hiveswitch` slash command** — `status` / `fleet` at a glance.
- **HiveSwitch sidebar page** (`desktop/plugin.js` +
  `dashboard/plugin_api.py`) — a redesigned fleet dashboard with:
  - gradient header, live connection pill, tab counts and last-updated age
  - KPI cards (switcher rigs, reachable, paused, switches pending, coins mining now), a fleet-health bar and "mining now" coin chips
  - searchable rig cards with status filters (reachable/paused/unreachable/online), sorting (status/name/coin/farm), status accent borders, version/devfee badges, active pool + failover count and decision time
  - a per-rig Details panel loaded on demand showing profit ranking, overrides, banned coins, coins tracked, failover pools and last decision time
  - two-step gated controls (pause/resume, switch coin, set key=value) in a dedicated controls deck when allow_control is on
  - a Settings tab with token show/hide/replace/clear, locked or custom API base, refresh interval, auto-refresh toggle, allow_control gate and save feedback

Detection: a worker counts as a hiveswitch rig when its miner name,
custom miner name, or flight-sheet label contains "hiveswitch"
(case-insensitive). Only detected rigs are ever exec'd for status.

## Safety model

- **Read-only by default.** Control actions are refused until you
  enable *Allow control actions* in Settings. Even then, the tools are
  meant to be used at your explicit direction — a well-behaved agent
  asks first. Control arguments (coin, key, value) must match
  `^[A-Za-z0-9._=-]+$` and are rejected otherwise, before any command
  is built.
- **Your token stays yours.** It is stored in
  `<hermes home>/hiveswitch-plugin/settings.json` with `0600`
  permissions (or read from the `HIVESWITCH_API_TOKEN` environment
  variable). The dashboard API only ever reports whether a token is
  set (never any characters of it), and error messages redact it.
  Nothing is sent anywhere except the Hive OS API. The API base is
  locked to `https://api2.hiveos.farm/api/v2`; a custom base is refused
  unless you explicitly opt in with `HIVEOS_ALLOW_CUSTOM_API_BASE=1`
  (advanced, trusted endpoints only) — this prevents the bearer token
  from being sent to an arbitrary host.
- **No wallet tooling.** The plugin never touches wallets or payouts.

## Install

1. Copy the plugin into your Hermes home:

   ```sh
   cp -R hermes_plugin ~/.hermes/plugins/hermes-hiveswitch
   ```

2. Restart Hermes (or reload plugins).

3. Add a personal API token (Hive OS account → Settings →
   Authentication tokens) — on the HiveSwitch page's Settings tab, via
   the plugin config, or by setting `HIVESWITCH_API_TOKEN` in the
   environment.

Requirements: Hermes ≥ 0.21.5, Python 3.10+. The plugin itself uses
only the standard library for API calls (the dashboard backend imports
FastAPI, like other Hermes plugins).

## Notes

- The Hive OS API sits behind Cloudflare, which rejects the default
  Python user-agent; the client sends a browser user-agent.
- Hive exec is asynchronous: the command is queued on the rig and its
  output arrives as a worker message. The status fetch parses the
  switcher JSON out of whatever the exec payload carries, and a rig
  that cannot be reached shows as unreachable rather than failing the
  whole fleet view.
- A rig must be online and running hiveswitch for its status to be
  reachable.

## Development

```sh
python3 -m pytest tests/ -q
python3 -m unittest discover -s tests
```

Tests use fake transports — no network, no real token, no real rigs.

## For agents

Agents working with this plugin should read [AGENTS.md](AGENTS.md) first:
the read-first order for the tools, what the shaped rig state means, and
the never-dos. The full operation guide is the Hermes `hiveswitch` skill
(install it into `~/.hermes/skills/hiveswitch/`).

Reusable, sanitized versions of the skill and the agent instructions —
with placeholders instead of any installation-specific values — live in
[templates/](templates/) if you want to adapt them for your own fleet.

## License

MIT — see [LICENSE](LICENSE).
