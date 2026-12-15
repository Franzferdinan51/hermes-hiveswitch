"""Tool handlers for the hermes-hiveswitch Hermes plugin.

Every handler is a thin wrapper over client.HiveClient and returns a
string (JSON for structured results). Handlers never raise into the
agent loop: errors come back as ``error: ...`` text the model can
relay to the user, and a missing token comes back as a clear message
rather than an exception.

Control handlers (pause/resume/switch/set) check allow_control and
validate arguments BEFORE any exec is built or sent; when control is
off they return a clear "control is disabled" message and never exec.
"""

from __future__ import annotations

import json

from . import client as _client_mod


def _redact(text) -> str:
    try:
        token = str(_client_mod.load_settings().get("api_token") or "")
    except Exception:
        token = ""
    return str(text).replace(token, "[REDACTED]") if token else str(text)


def _run(fn) -> str:
    try:
        result = fn(_client_mod.HiveClient())
        return _redact(json.dumps(result, indent=2, default=str))
    except Exception as exc:  # noqa: BLE001 - surface as tool text
        return f"error: {_redact(exc)}"


def _data(payload):
    if isinstance(payload, dict) and "data" in payload:
        return payload["data"]
    return payload


def fleet(args) -> str:
    def go(c):
        shaped, summary = c.get_fleet()
        return {"summary": summary, "rigs": shaped}
    return _run(go)


def fleet_text(args=None) -> str:
    """Compact human text for the /hiveswitch slash command."""
    def go(c):
        shaped, summary = c.get_fleet()
        lines = [
            "hiveswitch fleet: %d rig(s), %d reachable, %d paused, "
            "%d switch(es) pending" % (
                summary["rigs_total"], summary["rigs_reachable"],
                summary["paused_count"], summary["switches_pending"])
        ]
        mining = summary.get("mining_now") or {}
        if mining:
            lines.append("mining now: " + ", ".join(
                "%s x%d" % (coin, mining[coin]) for coin in sorted(mining)))
        for r in shaped:
            if not r.get("reachable"):
                lines.append("%s: unreachable" % (r.get("worker_name") or r.get("worker_id")))
            else:
                lines.append("%s: %s%s (hiveswitch %s)" % (
                    r.get("worker_name") or r.get("worker_id"),
                    r.get("current_coin") or "—",
                    " [paused]" if r.get("paused") else "",
                    r.get("version") or "?"))
        return "\n".join(lines)
    try:
        return _redact(go(_client_mod.HiveClient()))
    except Exception as exc:  # noqa: BLE001 - surface as tool text
        return f"error: {_redact(exc)}"


def rig(args) -> str:
    farm_id = args.get("farm_id")
    worker_id = args.get("worker_id")

    def go(c):
        data = _data(c.worker(farm_id, worker_id))
        if not isinstance(data, dict):
            raise _client_mod.HiveError("unexpected API response shape: expected a worker object")
        w = dict(data)
        if w.get("farm_id") is None:
            w["farm_id"] = farm_id
        status = None
        profit = None
        if _client_mod.is_hiveswitch_worker(w):
            status = c.fetch_switcher_status(farm_id, worker_id)
            profit = c.fetch_switcher_profit(farm_id, worker_id)
        return {"rig": _client_mod.shape_switcher(w, status), "profit": profit}
    return _run(go)


def _control_gate():
    """Return an error string when control is off, else None. Checked
    before any command is built so a gated call never execs."""
    try:
        if not _client_mod.load_settings().get("allow_control"):
            return ("control is disabled — enable 'Allow control actions' "
                    "in the HiveSwitch plugin Settings first")
    except Exception as exc:  # noqa: BLE001
        return f"error: {_redact(exc)}"
    return None


def _control(args, action):
    gated = _control_gate()
    if gated:
        return gated
    # Validate arguments before building/sending any command.
    try:
        if action == "switch":
            _client_mod.validate_control_arg(args.get("coin"), "coin")
        elif action == "set":
            _client_mod.validate_control_arg(args.get("key"), "key")
            _client_mod.validate_control_arg(args.get("value"), "value")
    except ValueError as exc:
        return f"error: {_redact(exc)}"

    def go(c):
        return c.control(args.get("farm_id"), args.get("worker_id"), action,
                         coin=args.get("coin"), key=args.get("key"),
                         value=args.get("value"))
    return _run(go)


def pause(args) -> str:
    return _control(args, "pause")


def resume(args) -> str:
    return _control(args, "resume")


def switch(args) -> str:
    return _control(args, "switch")


def set_value(args) -> str:
    return _control(args, "set")


HANDLERS = {
    "hiveswitch_fleet": fleet,
    "hiveswitch_rig": rig,
    "hiveswitch_pause": pause,
    "hiveswitch_resume": resume,
    "hiveswitch_switch": switch,
    "hiveswitch_set": set_value,
}
