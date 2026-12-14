# Agent templates for hiveswitch

Reusable, sanitized agent material for the hiveswitch profit-switching miner
(upstream: Niko-F/hiveswitch) and the hermes-hiveswitch plugin. No
installation-specific values are baked in — fill in the placeholders first.

## What's here

- `hiveswitch-skill/SKILL.md` — a Hermes skill that teaches an agent what
  hiveswitch is, how it decides, how to read it (`hs` CLI, loopback
  `/status` API, plugin fleet tools), how to control it safely, and how to
  troubleshoot it.
- `AGENTS.md` — short agent instructions for working with the plugin's tools:
  the read-first order and the never-dos.

## Installing the skill

Copy the `hiveswitch-skill/` folder into your Hermes skills folder
(`~/.hermes/skills/hiveswitch/`, so the file lands at
`~/.hermes/skills/hiveswitch/SKILL.md`). No gateway restart is needed for the
skill to be picked up on a new session in most setups; check your Hermes
version's skill docs if it does not appear.

## Placeholders to fill in

- `<YOUR_REPO>` — your hiveswitch repository, e.g. `you/hiveswitch`
  (upstream is Niko-F/hiveswitch).
- `<YOUR_RIG_EXAMPLE>` — an example rig name from your own fleet, or a
  clearly invented one.
- `<OPERATOR_NAME>` — who operates the fleet and whose word authorizes
  state changes.
- `<YOUR_RULES>` — your own hard rules, in addition to the generic safety
  floor already in both files (never change wallets, never move crypto,
  state changes only on the operator's word).
