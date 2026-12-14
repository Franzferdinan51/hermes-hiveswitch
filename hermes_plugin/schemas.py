"""Tool schemas for the hermes-hiveswitch Hermes plugin — what the model sees.

Names are hiveswitch_-prefixed to avoid collisions with other plugins.
Read tools are always available; the control tools (pause, resume,
switch, set) additionally require the plugin's allow_control setting.
"""


def _schema(name, description, properties, required=()):
    return {
        "name": name,
        "description": description,
        "parameters": {
            "type": "object",
            "properties": properties,
            "required": list(required),
        },
    }


_INT = {"type": "integer"}
_STR = {"type": "string"}

FLEET = _schema(
    "hiveswitch_fleet",
    "Fleet-wide hiveswitch summary across ALL farms: per-rig switcher "
    "state (current coin, paused, last decision, active pool, devfee) "
    "for every rig running the hiveswitch profit-switching miner, plus "
    "totals (rigs detected/reachable, coins being mined now, paused "
    "rigs, switches pending). Use this for 'what is my fleet mining / "
    "is the switcher working' questions. Read-only.",
    {})

RIG = _schema(
    "hiveswitch_rig",
    "One rig's hiveswitch state: shaped switcher status (version, "
    "current coin, paused, last decision, overrides, banned coins, "
    "devfee, coin count, active pool) plus the rig's plain-text profit "
    "ranking. Read-only.",
    {"farm_id": _INT, "worker_id": _INT},
    required=("farm_id", "worker_id"))

PAUSE = _schema(
    "hiveswitch_pause",
    "Pause the hiveswitch profit switcher on one rig (hs --pause). "
    "CONTROL ACTION: requires allow_control and the user's explicit "
    "direction.",
    {"farm_id": _INT, "worker_id": _INT},
    required=("farm_id", "worker_id"))

RESUME = _schema(
    "hiveswitch_resume",
    "Resume the hiveswitch profit switcher on one rig (hs --resume). "
    "CONTROL ACTION: requires allow_control and the user's explicit "
    "direction.",
    {"farm_id": _INT, "worker_id": _INT},
    required=("farm_id", "worker_id"))

SWITCH = _schema(
    "hiveswitch_switch",
    "Force hiveswitch to switch one rig to a specific coin "
    "(hs --switch COIN). CONTROL ACTION: requires allow_control and "
    "the user's explicit direction.",
    {"farm_id": _INT, "worker_id": _INT, "coin": _STR},
    required=("farm_id", "worker_id", "coin"))

SET = _schema(
    "hiveswitch_set",
    "Set one hiveswitch option on one rig (hs --set key=value). "
    "CONTROL ACTION: requires allow_control and the user's explicit "
    "direction.",
    {"farm_id": _INT, "worker_id": _INT, "key": _STR, "value": _STR},
    required=("farm_id", "worker_id", "key", "value"))

ALL = [FLEET, RIG, PAUSE, RESUME, SWITCH, SET]
