# Changelog

## 0.3.0 — 2026-12-14

- Redesigned the HiveSwitch sidebar page: gradient header with connection
  status, tab counts and last-updated age; KPI cards (switcher rigs,
  reachable, paused, switches pending, coins mining now); fleet-health
  bar and "mining now" coin chips; loading skeletons and empty states.
- New rig tools: search/filter (all/reachable/paused/unreachable/online),
  sort by status/name/coin/farm, and a per-rig Details panel that reads
  `/rig/{farm}/{worker}` on demand for profit ranking, overrides, banned
  coins, coins tracked, failover pools and last decision time.
- Rig cards now show status accent borders, online/offline state, version
  and devfee badges, active pool + failover count, decision time, and a
  two-step-confirm controls deck when allow_control is on.
- Settings: new persisted `auto_refresh` toggle (default on), editable
  API base when `HIVEOS_ALLOW_CUSTOM_API_BASE=1` (read-only locked
  otherwise), Clear token action with confirmation, refresh interval
  bounds, and clearer save feedback.
- Dashboard `/status` and `public_settings()` expose `auto_refresh` and
  `custom_api_base_allowed`; settings route accepts `auto_refresh`.
- Sidebar nav icon changed to `zap`.

## 0.2.2 — 2026-12-14

- Settings cache validates the settings file's mtime/size and the
  `HIVESWITCH_API_TOKEN` env value, so an externally edited file or env
  change is picked up instead of serving stale settings.
- `public_settings` reports the effective API base actually used (locked
  to the default unless the custom-base env opt-in is set) rather than a
  stored custom value that is being ignored.

## 0.2.1 — 2026-12-14

- The dashboard rig route now falls back to the path farm id when a
  worker payload carries an explicit null `farm_id` (previously the rig
  card sent `farm_id: null` to `/control/{action}` and got a 400).

## 0.2.0 — 2026-12-14

- Fleet/rig shaping fall back to the farm id when a worker payload
  carries an explicit null `farm_id` (previously execs were sent to
  `/farms/None/...` and failed).
- Docs: README, package docstring and dashboard API docstring updated to
  reflect the shipped sidebar page (fleet cards, settings, gated
  two-step controls); CHANGELOG backfilled for the desktop page.
- Removed unused `typing.Any` import in the dashboard API.

## 0.1.0 — 2026-12-14

First release (phase 1: plugin package + tests; the desktop page lands
in phase 2).

- Hive OS client (stdlib only) with its own settings store
  (`<hermes home>/hiveswitch-plugin/settings.json`, mode 0600, atomic
  writes), curated token-redacted errors, and a locked API base
  (`HIVEOS_ALLOW_CUSTOM_API_BASE=1` opt-in for trusted custom endpoints).
- hiveswitch rig detection from miner / custom-miner / flight-sheet
  fields, switcher status and profit fetching via Hive exec to the
  rig-local `127.0.0.1:40210` endpoints, and fleet shaping/summary.
- Agent tools: `hiveswitch_fleet`, `hiveswitch_rig`, and the
  allow-control-gated control tools `hiveswitch_pause`,
  `hiveswitch_resume`, `hiveswitch_switch`, `hiveswitch_set`
  (arguments validated against `^[A-Za-z0-9._=-]+$` before any exec).
- `/hiveswitch` slash command (`status|fleet`).
- Dashboard backend routes (`GET /fleet` with a TTL cache,
  `GET /rig/{farm}/{worker}`, `GET|POST /settings`,
  `POST /control/{action}`); desktop page is a placeholder for now.
