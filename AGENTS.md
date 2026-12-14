# AGENTS.md — working with the hermes-hiveswitch plugin

Instructions for any agent using the hermes-hiveswitch plugin tools in this
repository.

## Read-first order

1. `hiveswitch_fleet` — the whole fleet in one call: which rigs are detected,
   reachable, paused, what each is mining, and each rig's last decision.
2. `hiveswitch_rig` — one rig in detail, including its `/profit` ranking text.
3. Only if you are on the rig itself: `hs --status`, `hs --profit`,
   `hs --history`, `hs --report` and the loopback API at
   `http://127.0.0.1:40210/status`.

Do not guess a rig's coin, pause state, or decision reason — read it.
The full operation guide is the Hermes `hiveswitch` skill
(`~/.hermes/skills/hiveswitch/SKILL.md`).

## What the shaped state means

- `detected` — the rig's miner/flight-sheet name contains "hiveswitch".
- `reachable` — the plugin could read the rig's `/status`. Unreachable means
  the switcher is not answering (usually not running), not that the rig is down.
- `current_coin`, `paused`, `last_decision {coin, reason, ts}`, `overrides`,
  `banned`, `devfee_enabled`, `active_pool` — exactly as the rig reports them.
- An empty fleet is an honest state until the first rig runs hiveswitch.

## The never-dos

- Never change wallets, payout settings, or flight-sheet wallet settings.
- Never move crypto.
- Never enable the dev fee or auto-update without Duckets' explicit word.
- Never install hiveswitch, apply a flight sheet, or change a rig's miner —
  rig deployment is gated on Duckets.
- Never use a control tool just because `allow_control` is on — control
  requires Duckets' explicit word for that rig and that action.

## If Duckets does order a control action

One rig at a time. Use the matching control tool
(`hiveswitch_pause`, `hiveswitch_resume`, `hiveswitch_switch`,
`hiveswitch_set`) or the rig's `hs` equivalent, then read the rig back and
report the verified state, including any rejection (a switch to a banned
coin is rejected; a paused rig holds even a forced switch until resume).
