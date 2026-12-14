---
name: hiveswitch
description: Operate hiveswitch — the profit-switching Hive OS custom miner. Read switcher state via the hs CLI / loopback API / plugin fleet tools, understand its decisions, and control it only on the operator's explicit word.
---

# hiveswitch — operation skill for Hermes agents

For any Hermes agent working with rigs that run hiveswitch. This skill teaches
operation only — it does not authorize installing hiveswitch on any rig, changing
any flight sheet, or changing any wallet.

## What hiveswitch is

- A profit-switching **custom miner for Hive OS**: you add it to a flight sheet
  like any miner; it runs the real miners itself, mines the most profitable of
  your configured coins, and reports the usual stats to Hive OS.
- Source: **Niko-F/hiveswitch** (upstream) or your fork at `<YOUR_REPO>`.
- Install URL (fixed): `https://github.com/<YOUR_REPO>/releases/latest/download/hiveswitch.tar.gz`
- No Hive OS API token is needed on the rig itself.
- On the rig the commands are `hiveswitch` and its short name `hs`.
- Example rig name used below: `<YOUR_RIG_EXAMPLE>`. Operator: `<OPERATOR_NAME>`.

## How it decides

- **Ranking:** coins are ranked by profitability from **WhatToMine** network
  data multiplied by the rig's hashrate for that coin, minus pool fee, miner fee
  and rejected shares, and minus electricity when `power_cost` is set.
- **Learned hashrates:** hiveswitch learns the rig's real hashrate per coin
  while mining it, and **benchmarks** (`hs --bench COIN`, plus automatic
  benchmarks for new coins) measure hashrates for coins not yet mined.
- **Anti-flap (threshold / confirm / hold):** it switches only if the best coin
  leads the current coin by at least `threshold_pct`, that lead holds for
  `confirm_minutes`, and at least `min_hold_minutes` have passed on the current
  coin. Always read the rig's actual values from its state/config.
- **decide() reasons:** every decision cycle records a `last_decision` with
  `{coin, reason, ts}`. Quote that reason when reporting; do not invent one.
- Coins whose WhatToMine data is flagged lagging/stale are skipped until it recovers.

## Reading it

### On the rig — `hs` CLI

| Command | Shows |
|---|---|
| `hs --status` | Full state as JSON (same payload as the loopback `/status`) |
| `hs --profit` | Profit ranking of the configured coins, and day averages for the coin mined |
| `hs --history [COIN]` | Profitability history (default: the coin mined) |
| `hs --report` | One-line status summary |
| `hs --log [LINES]` | Live log tail |
| `hs --bench-status` | Measured hashrate and next benchmark per coin |

### Loopback API — `http://127.0.0.1:40210/status`

Only reachable on the rig itself. GET `/status` returns JSON: `version`,
`coins` (list), `state`, `current` (coin key or `null`), `paused` (bool),
`overrides` (dict, persists across restarts), `banned` (list),
`last_decision` (`{coin, reason, ts}` or `null`), `endpoints` (list),
`pools` (`{coin: {urls, active}}`), `devfee`
(`{pct, period_sec, worker, active, enabled}`), `benchmark`, `tune`.
GET `/profit` on the same port returns the ranking as plain text.

### Fleet level — plugin tools (if the hermes-hiveswitch plugin is installed)

- `hiveswitch_fleet` (read-only) — fleet summary plus per-rig shaped state.
- `hiveswitch_rig` (read-only) — one rig's shaped state plus its `/profit` text.
- Control tools are allow_control-gated and mirror the `hs` controls below.

Read order: `hiveswitch_fleet`, then `hiveswitch_rig`, then per-rig `hs` reads.

## Controlling it — only on the operator's explicit word

State changes happen **only on <OPERATOR_NAME>'s explicit word, one rig at a
time, and are read back after** before you report success.

| Command | Effect |
|---|---|
| `hs --pause` | Pause switching. Mining continues on the current coin. |
| `hs --resume` | Resume switching after a pause. |
| `hs --switch COIN` | Force a switch to COIN now (one-shot). |
| `hs --set KEY=VALUE` | Runtime override, e.g. `threshold_pct`, `confirm_minutes`, `min_hold_minutes`, `power_cost`. |
| `hs --clear-overrides` | Drop every `--set` override. |
| `hs --ban COIN` | Never switch to COIN until unbanned. |
| `hs --unban COIN` | Lift a runtime ban. |

Semantics: **pause holds even a forced switch** until resume (initial start
exempt); **a switch to a banned coin is rejected**; **overrides persist across
restarts**; **force is one-shot** — normal decide() rules resume afterwards.

## Defaults to check on your installation

- Developer fee: check `devfee.enabled` in `/status` and your Extra config
  (`option devfee=on` enables it where the fork/installation supports that
  option). Never enable it without the operator's explicit word.
- Auto-update: check your configuration (`option auto_update=on` or an
  interval enables it). Never enable it without the operator's explicit word,
  and confirm which repository updates track before enabling.

## Hard rules

<YOUR_RULES>

The generic safety floor, which always applies:

- Never change wallets, payout settings, or flight-sheet wallet settings.
- Never move crypto, in any amount, for any reason.
- State changes only on the operator's word.
- Installing hiveswitch on a rig is the operator's decision — this skill does
  not authorize installs or flight-sheet changes.
- Read before you control, read back after you control, one rig at a time.

## Troubleshooting

- **Switcher not detected by the plugin:** the rig's miner / custom-miner /
  flight-sheet name must contain `hiveswitch` (case-insensitive).
- **API unreachable (127.0.0.1:40210):** is the miner actually running? Check
  the log first.
- **State file:** `state.json` in hiveswitch's data directory on the rig;
  overrides, bans and pause state are kept there, which is why they survive restarts.
- **Logs:** `/var/log/miner/custom/hiveswitch.log` on the rig (`hs --log` tails it).
- **Empty fleet in the plugin:** expected until the first rig actually runs a
  flight sheet with hiveswitch — an empty fleet is an honest state, not an error.
