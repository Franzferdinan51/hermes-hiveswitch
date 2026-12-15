"""Hive OS API client + plugin settings for the hermes-hiveswitch plugin.

Stdlib only. This plugin is a CLIENT of the hiveswitch profit-switching
miner: the control plane lives in hiveswitch itself on each rig. This
client reads each detected rig's switcher state through Hive OS by
exec'ing a curl to the rig-local hiveswitch status endpoint
(``http://127.0.0.1:40210/status``, port 40210 on the rig itself) and
shapes the result for the tools and the dashboard.

Settings live in this plugin's OWN JSON file under the Hermes home
(``<hermes_home>/hiveswitch-plugin/settings.json``, mode 0600). This
plugin never reads, copies, or references any other plugin's settings
or token.

    {
      "api_token": "...",          // or set HIVESWITCH_API_TOKEN instead
      "api_base": "https://api2.hiveos.farm/api/v2",
      "poll_seconds": 30,
      "auto_refresh": true,        // dashboard background polling
      "allow_control": false       // gates pause/resume/switch/set
    }

The token is never returned to the dashboard frontend; the settings
route reports only whether one is set. All error messages are curated
and the token is redacted everywhere.
"""

from __future__ import annotations

import json
import os
import re
import threading
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any, Optional

DEFAULT_API_BASE = "https://api2.hiveos.farm/api/v2"

# The Hive OS API sits behind Cloudflare, which rejects the default
# Python user-agent with a 403 HTML page. A browser UA is required.
_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36"
)

STATUS_CMD = "curl -s --noproxy '*' --max-time 8 http://127.0.0.1:40210/status"
PROFIT_CMD = "curl -s --noproxy '*' --max-time 8 http://127.0.0.1:40210/profit"

# Shell-injection guard for control arguments (coin / key / value).
# Used with fullmatch() so a trailing newline cannot slip past "$".
_SAFE_ARG_RE = re.compile(r"[A-Za-z0-9._=-]+")

_lock = threading.RLock()
_settings_cache: Optional[dict] = None
_settings_cache_path: Optional[Path] = None
_settings_cache_sig: Optional[tuple] = None
_settings_generation = 0


def _settings_sig(path: Path, env_token: str) -> tuple:
    try:
        st = path.stat()
        mtime, size = st.st_mtime_ns, st.st_size
    except OSError:
        mtime, size = None, None
    return (str(path), mtime, size, env_token)


def get_settings_generation() -> int:
    with _lock:
        return _settings_generation


def validate_api_base(value) -> str:
    """Validate an API base URL so the bearer token can never be sent to
    an arbitrary host. https only, no credentials/query/fragment, and the
    host must be api2.hiveos.farm unless HIVEOS_ALLOW_CUSTOM_API_BASE=1."""
    raw = str(value or DEFAULT_API_BASE).strip()
    if not raw:
        raw = DEFAULT_API_BASE
    parsed = urllib.parse.urlparse(raw)
    if parsed.scheme != "https":
        raise ValueError("api_base must use https")
    if parsed.username or parsed.password:
        raise ValueError("api_base must not contain credentials")
    if parsed.query:
        raise ValueError("api_base must not contain a query string")
    if parsed.fragment:
        raise ValueError("api_base must not contain a fragment")
    host = (parsed.hostname or "").lower()
    if not host:
        raise ValueError("api_base must contain a host")
    if host != "api2.hiveos.farm" and os.environ.get("HIVEOS_ALLOW_CUSTOM_API_BASE") != "1":
        raise ValueError(
            "api_base host must be api2.hiveos.farm (set "
            "HIVEOS_ALLOW_CUSTOM_API_BASE=1 only for a trusted custom endpoint)")
    return raw.rstrip("/")


def effective_api_base(settings=None) -> str:
    """The API base actually used. Locked to DEFAULT_API_BASE unless the
    HIVEOS_ALLOW_CUSTOM_API_BASE=1 env opt-in is set, in which case a
    validated custom base from settings is honoured. Accepts a settings
    dict, a base string, or None."""
    if os.environ.get("HIVEOS_ALLOW_CUSTOM_API_BASE") != "1":
        return DEFAULT_API_BASE
    raw = None
    if isinstance(settings, dict):
        raw = settings.get("api_base")
    elif isinstance(settings, str):
        raw = settings
    return validate_api_base(raw or DEFAULT_API_BASE)


def redact_token(text, token) -> str:
    text = str(text)
    if token:
        text = text.replace(str(token), "[REDACTED]")
    return text


def validate_control_arg(value, what="value") -> str:
    """Reject control arguments that could break out of the exec command."""
    text = str(value or "")
    if not _SAFE_ARG_RE.fullmatch(text):
        raise ValueError(
            "%s must match [A-Za-z0-9._=-]+ (got %r)" % (what, text[:40]))
    return text


# --------------------------------------------------------------------------
# Settings
# --------------------------------------------------------------------------

def hermes_home() -> Path:
    """Hermes home: HERMES_HOME env if set, else the host helper, else
    ~/.hermes."""
    env = os.environ.get("HERMES_HOME")
    if env:
        return Path(env)
    try:
        from hermes_constants import get_hermes_home

        return Path(get_hermes_home())
    except Exception:
        pass
    return Path.home() / ".hermes"


def settings_path() -> Path:
    override = os.environ.get("HIVESWITCH_PLUGIN_SETTINGS")
    if override:
        return Path(override)
    return hermes_home() / "hiveswitch-plugin" / "settings.json"


def default_settings() -> dict:
    return {
        "api_token": "",
        "api_base": DEFAULT_API_BASE,
        "poll_seconds": 30,
        "auto_refresh": True,
        "allow_control": False,
    }


def _load_settings_unlocked() -> dict:
    """Cache/file load assuming _lock is held. The whole read and the
    cache publish happen under the lock, so a concurrent save cannot be
    overwritten in the cache by an older read. The cache is validated
    against the settings file's mtime/size and the env token value, so an
    externally edited file is picked up."""
    global _settings_cache, _settings_cache_path, _settings_cache_sig
    path = settings_path()
    env_token = os.environ.get("HIVESWITCH_API_TOKEN", "").strip()
    sig = _settings_sig(path, env_token)
    if (_settings_cache is not None and _settings_cache_path == path
            and _settings_cache_sig == sig):
        return dict(_settings_cache)
    data = default_settings()
    try:
        raw = json.loads(path.read_text())
        if isinstance(raw, dict):
            for key in data:
                if key in raw:
                    data[key] = raw[key]
    except Exception:
        pass
    if env_token:
        data["api_token"] = env_token
    _settings_cache = dict(data)
    _settings_cache_path = path
    _settings_cache_sig = sig
    return dict(data)


def load_settings() -> dict:
    with _lock:
        return _load_settings_unlocked()


def save_settings(values: dict) -> dict:
    """Merge + persist settings. An empty api_token keeps the stored one;
    the literal string "__clear__" removes it. The full read/merge/write/
    cache-publish sequence runs under _lock, so concurrent saves cannot
    merge from the same stale snapshot and lose one caller's changes."""
    global _settings_cache, _settings_cache_path, _settings_cache_sig, _settings_generation
    with _lock:
        current = _load_settings_unlocked()
        for key in ("api_base", "poll_seconds", "auto_refresh", "allow_control"):
            if key in values and values[key] is not None:
                current[key] = values[key]
        if "api_token" in values and values["api_token"] is not None:
            token = str(values["api_token"])
            if token == "__clear__":
                current["api_token"] = ""
            elif token.strip():
                current["api_token"] = token.strip()
        current["api_base"] = validate_api_base(current.get("api_base"))
        try:
            current["poll_seconds"] = max(5, min(600, int(current.get("poll_seconds") or 30)))
        except Exception:
            current["poll_seconds"] = 30
        current["auto_refresh"] = bool(current.get("auto_refresh", True))
        current["allow_control"] = bool(current.get("allow_control"))
        path = settings_path()
        path.parent.mkdir(parents=True, exist_ok=True)
        os.chmod(path.parent, 0o700)
        payload = json.dumps(current, indent=2)
        # mkstemp creates the temp file 0600 in the same directory; write it,
        # then atomically replace. Permission failures raise to the caller.
        import tempfile

        fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=".settings.json.", suffix=".tmp")
        tmp_path = Path(tmp_name)
        try:
            with os.fdopen(fd, "w") as fh:
                fh.write(payload)
            os.replace(tmp_path, path)
            os.chmod(path, 0o600)
        except BaseException:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
            raise
        _settings_cache = dict(current)
        _settings_cache_path = path
        env_token = os.environ.get("HIVESWITCH_API_TOKEN", "").strip()
        _settings_cache_sig = _settings_sig(path, env_token)
        _settings_generation += 1
        return current


def public_settings(settings: Optional[dict] = None) -> dict:
    """Settings as the frontend may see them: token masked to set only."""
    s = settings or load_settings()
    token = str(s.get("api_token") or "")
    return {
        "api_token_set": bool(token),
        "api_base": effective_api_base(s),
        "poll_seconds": s.get("poll_seconds", 30),
        "auto_refresh": bool(s.get("auto_refresh", True)),
        "allow_control": bool(s.get("allow_control")),
        "custom_api_base_allowed": os.environ.get("HIVEOS_ALLOW_CUSTOM_API_BASE") == "1",
    }


# --------------------------------------------------------------------------
# API client
# --------------------------------------------------------------------------

class HiveError(RuntimeError):
    pass


class HiveClient:
    def __init__(self, settings: Optional[dict] = None, opener=None):
        self.settings = settings or load_settings()
        self._opener = opener or urllib.request.build_opener(_NoRedirect())

    # -- transport ------------------------------------------------------
    def _call(self, method: str, path: str, body: Optional[dict] = None) -> Any:
        token = str(self.settings.get("api_token") or "").strip()
        if not token:
            raise HiveError(
                "no Hive API token set — add one in the HiveSwitch plugin "
                "Settings (Hive OS account settings > Authentication tokens) "
                "or set HIVESWITCH_API_TOKEN")
        try:
            base = effective_api_base(self.settings)
        except ValueError as exc:
            raise HiveError(redact_token(str(exc), token)) from None
        data = json.dumps(body).encode() if body is not None else None
        req = urllib.request.Request(
            base + path,
            data=data,
            method=method,
            headers={
                "Authorization": f"Bearer {token}",
                "User-Agent": _USER_AGENT,
                "Content-Type": "application/json",
            },
        )
        try:
            with self._opener.open(req, timeout=30) as resp:
                raw = resp.read().decode() or "{}"
        except urllib.error.HTTPError as exc:
            detail = ""
            try:
                detail = exc.read().decode(errors="replace")[:300]
            except Exception:
                pass
            if exc.code == 401:
                raise HiveError(
                    "Hive OS rejected the API token (401) — it may have "
                    "been rotated or revoked; create a fresh token in your "
                    "Hive OS account settings and update the plugin settings")
            if exc.code == 403 and "<html" in detail.lower():
                raise HiveError(
                    "Hive OS API returned a Cloudflare 403 — usually "
                    "transient; try again in a moment")
            raise HiveError(redact_token(
                f"Hive OS API error: HTTP {exc.code}", token))
        except urllib.error.URLError as exc:
            raise HiveError(redact_token(
                f"could not reach the Hive OS API: {exc.reason}", token))
        try:
            return json.loads(raw)
        except Exception:
            raise HiveError("Hive OS API returned a non-JSON response")

    # -- reads ----------------------------------------------------------
    def farms(self) -> Any:
        return self._call("GET", "/farms")

    def list_farms(self) -> Any:
        return self.farms()

    def workers(self, farm_id) -> Any:
        return self._call("GET", f"/farms/{farm_id}/workers")

    def list_workers(self, farm_id) -> Any:
        return self.workers(farm_id)

    def worker(self, farm_id, worker_id) -> Any:
        return self._call("GET", f"/farms/{farm_id}/workers/{worker_id}")

    def all_workers(self) -> list:
        """[(farm_dict, worker_dict), ...] across every farm (raw dicts)."""
        farms_data = _unwrap(self.farms())
        if not isinstance(farms_data, list):
            raise HiveError("unexpected API response shape: expected a list of farms")
        pairs = []
        for farm in farms_data:
            if not isinstance(farm, dict) or farm.get("id") is None:
                continue
            workers_data = _unwrap(self.workers(farm.get("id")))
            if not isinstance(workers_data, list):
                raise HiveError("unexpected API response shape: expected a list of workers")
            for w in workers_data:
                if isinstance(w, dict):
                    pairs.append((farm, w))
        return pairs

    # -- exec / control -------------------------------------------------
    def _require_control(self) -> None:
        # Re-check the CURRENT policy at the exec boundary, not the
        # construction-time snapshot: a retained client must stop being
        # able to exec as soon as control is turned off.
        if not load_settings().get("allow_control"):
            raise HiveError(
                "control is disabled — enable 'Allow control actions' "
                "in the HiveSwitch plugin Settings first")

    def command(self, farm_id, worker_id, command: str, data: Optional[dict] = None) -> Any:
        """POST a Hive worker command. Mirrors the reference client:
        POST /farms/{farm}/workers/{worker}/command with
        {"command": ..., "data": {...}}. Gated by allow_control."""
        self._require_control()
        body: dict = {"command": command}
        if data:
            body["data"] = data
        return self._call("POST", f"/farms/{farm_id}/workers/{worker_id}/command", body)

    def exec_worker(self, farm_id, worker_id, cmd: str) -> Any:
        """Run a shell command on a worker via Hive exec (control-gated).
        Returns the parsed API payload; exec output itself arrives as a
        Hive worker message, so callers parse defensively."""
        return self.command(farm_id, worker_id, "exec", {"cmd": cmd})

    # Reference-client alias.
    def exec(self, farm_id, worker_id, cmd: str) -> Any:
        return self.exec_worker(farm_id, worker_id, cmd)

    def _exec_readonly(self, farm_id, worker_id, cmd: str) -> Any:
        """Exec for read-only monitoring fetches (the rig-local /status
        curl). Deliberately NOT allow_control-gated: reading switcher
        state is the plugin's baseline read-only function. Control
        actions still go through exec_worker()/command() and their gate."""
        body: dict = {"command": "exec", "data": {"cmd": cmd}}
        return self._call("POST", f"/farms/{farm_id}/workers/{worker_id}/command", body)

    # -- hiveswitch reads -----------------------------------------------
    def fetch_switcher_status(self, farm_id, worker_id, exec_fn=None):
        fn = exec_fn or self._exec_readonly
        return fetch_switcher_status(farm_id, worker_id, exec_fn=fn)

    def fetch_switcher_profit(self, farm_id, worker_id, exec_fn=None):
        fn = exec_fn or self._exec_readonly
        return fetch_switcher_profit(farm_id, worker_id, exec_fn=fn)

    def control(self, farm_id, worker_id, action: str, coin=None, key=None, value=None) -> Any:
        """pause/resume/switch/set via Hive exec of the rig CLI. Validates
        arguments, checks allow_control (in command()), never execs otherwise."""
        self._require_control()
        if action == "pause":
            cmd = "hs --pause"
        elif action == "resume":
            cmd = "hs --resume"
        elif action == "switch":
            cmd = "hs --switch " + validate_control_arg(coin, "coin")
        elif action == "set":
            cmd = "hs --set %s=%s" % (
                validate_control_arg(key, "key"),
                validate_control_arg(value, "value"))
        else:
            raise HiveError(f"unknown hiveswitch control action: {action}")
        return self.exec_worker(farm_id, worker_id, cmd)

    def get_fleet(self, exec_fn=None):
        """(shaped_list, summary) for detected rigs only. Non-detected
        workers are excluded and never exec'd. A rig whose status fetch
        fails shapes as unreachable; the fleet call still succeeds."""
        fn = exec_fn or self._exec_readonly
        shaped = []
        for farm, worker in self.all_workers():
            if not is_hiveswitch_worker(worker):
                continue
            w = dict(worker)
            if w.get("farm_id") is None:
                w["farm_id"] = farm.get("id")
            if not w.get("farm_name") and farm.get("name"):
                w["farm_name"] = farm.get("name")
            farm_id = w.get("farm_id") or farm.get("id")
            worker_id = w.get("id")
            status = None
            if worker_id is not None:
                status = fetch_switcher_status(farm_id, worker_id, exec_fn=fn)
            shaped.append(shape_switcher(w, status))
        return shaped, fleet_summary(shaped)


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _unwrap(payload):
    if isinstance(payload, dict) and "data" in payload:
        return payload["data"]
    return payload


# --------------------------------------------------------------------------
# Detection + switcher fetching/shaping
# --------------------------------------------------------------------------

_TOP_MINER_KEYS = ("miner", "miner_name", "miner_alt", "custom_miner",
                   "custom_miner_name", "custom_miner_alt", "flight_sheet_name",
                   "flight_sheet_label", "fs_name")
_FS_IDENTITY_KEYS = ("name", "label", "title")
_FS_ITEM_KEYS = ("miner", "miner_alt", "name")
_MINER_ENTRY_KEYS = ("miner", "miner_name", "miner_alt", "name")


def _collect_identity_scalars(container, keys, out):
    if isinstance(container, dict):
        for key in keys:
            value = container.get(key)
            if isinstance(value, str):
                out.append(value)


def _collect_miner_entry_strings(value, out):
    """Collect miner identity scalars from miners_summary/miners_stats
    entries, which may be a dict, a list of dicts, or a dict grouping
    lists of entry dicts under keys such as "hashrates". Only the
    identity keys of those entries are read; nested free text inside
    an entry is ignored."""
    if isinstance(value, dict):
        _collect_identity_scalars(value, _MINER_ENTRY_KEYS, out)
        for item in value.values():
            if isinstance(item, (list, tuple)):
                for entry in item:
                    _collect_identity_scalars(entry, _MINER_ENTRY_KEYS, out)
    elif isinstance(value, (list, tuple)):
        for entry in value:
            _collect_identity_scalars(entry, _MINER_ENTRY_KEYS, out)


def _miner_hint_strings(worker) -> list:
    """Identified miner/flight-sheet identity strings only: top-level
    miner fields, the flight sheet's name/label/title and its items'
    miner fields, and per-miner entries in miners_summary/miners_stats.
    Generic stats, miner_config free text, pool URLs, and any other
    nested text are deliberately NOT scanned, so an unrelated mention
    of "hiveswitch" there cannot falsely detect a rig."""
    if not isinstance(worker, dict):
        return []
    out = []
    _collect_identity_scalars(worker, _TOP_MINER_KEYS, out)
    flight_sheet = worker.get("flight_sheet")
    if isinstance(flight_sheet, dict):
        _collect_identity_scalars(flight_sheet, _FS_IDENTITY_KEYS, out)
        items = flight_sheet.get("items")
        if isinstance(items, (list, tuple)):
            for item in items:
                _collect_identity_scalars(item, _FS_ITEM_KEYS, out)
    for key in ("miners_summary", "miners_stats"):
        _collect_miner_entry_strings(worker.get(key), out)
    return out


def is_hiveswitch_worker(worker) -> bool:
    """True when the worker's miner name, custom miner name, or
    flight-sheet label contains "hiveswitch" (case-insensitive)."""
    return any("hiveswitch" in s.lower() for s in _miner_hint_strings(worker))


# Keys whose values may carry exec stdout inside an exec payload.
_TEXT_KEYS = ("result", "message", "payload", "output", "stdout", "data", "text", "cmd_result")


def _payload_texts(payload, out=None):
    if out is None:
        out = []
    if isinstance(payload, str):
        out.append(payload)
    elif isinstance(payload, dict):
        for key in _TEXT_KEYS:
            if key in payload:
                _payload_texts(payload[key], out)
        # Also walk any other string values (defensive; payloads vary).
        for key, value in payload.items():
            if key not in _TEXT_KEYS and isinstance(value, str):
                out.append(value)
    elif isinstance(payload, (list, tuple)):
        for item in payload:
            _payload_texts(item, out)
    return out


def _looks_like_status(obj) -> bool:
    return isinstance(obj, dict) and any(
        k in obj for k in ("version", "current", "coins", "pools", "paused"))


def parse_status_payload(payload):
    """Find the hiveswitch /status JSON inside an exec payload. The
    payload may be the status dict itself, a dict with a result/message
    field carrying stdout text, or raw stdout text. Returns the status
    dict or None. Never raises."""
    try:
        if _looks_like_status(payload):
            return payload
        texts = _payload_texts(payload)
        if isinstance(payload, dict):
            texts.append(json.dumps(payload))
        for text in texts:
            if not text:
                continue
            try:
                parsed = json.loads(text)
            except Exception:
                parsed = None
            if _looks_like_status(parsed):
                return parsed
            # Stdout may carry log lines around the JSON; scan for the
            # first {...} object that parses and looks like /status.
            start = text.find("{")
            while start != -1:
                try:
                    obj, _end = json.JSONDecoder().raw_decode(text[start:])
                except Exception:
                    obj = None
                if _looks_like_status(obj):
                    return obj
                start = text.find("{", start + 1)
        return None
    except Exception:
        return None


def parse_profit_payload(payload):
    """Extract plain-text profit output from an exec payload, or None."""
    try:
        if isinstance(payload, str):
            return payload or None
        texts = [t for t in _payload_texts(payload) if t]
        return texts[0] if texts else None
    except Exception:
        return None


def fetch_switcher_status(farm_id, worker_id, exec_fn=None):
    """Exec the rig-local /status curl and parse the JSON. exec_fn is
    injectable for tests: exec_fn(farm_id, worker_id, command) -> payload.
    Any failure/timeout/non-JSON returns None (rig unreachable); never
    raises. Callers must only call this for detected rigs."""
    if exec_fn is None:
        return None
    try:
        payload = exec_fn(farm_id, worker_id, STATUS_CMD)
    except Exception:
        return None
    return parse_status_payload(payload)


def fetch_switcher_profit(farm_id, worker_id, exec_fn=None):
    """Exec the rig-local /profit curl and return the text (or None)."""
    if exec_fn is None:
        return None
    try:
        payload = exec_fn(farm_id, worker_id, PROFIT_CMD)
    except Exception:
        return None
    return parse_profit_payload(payload)


def _worker_online(worker) -> bool:
    stats = worker.get("stats") if isinstance(worker, dict) else None
    if isinstance(stats, dict) and "online" in stats:
        return bool(stats.get("online"))
    return bool(worker.get("online")) if isinstance(worker, dict) else False


def shape_switcher(worker, status_json=None) -> dict:
    """Compact, stable view of one rig's hiveswitch state for tools and
    the dashboard. `status_json` is the parsed /status payload, or None
    when the rig is unreachable (never exec'd or fetch failed)."""
    if not isinstance(worker, dict):
        worker = {}
    status = status_json if isinstance(status_json, dict) else None
    reachable = status is not None

    farm_id = worker.get("farm_id")
    farm_name = worker.get("farm_name")
    farm_obj = worker.get("farm")
    if isinstance(farm_obj, dict):
        if farm_id is None:
            farm_id = farm_obj.get("id")
        if not farm_name:
            farm_name = farm_obj.get("name")

    current_coin = status.get("current") if reachable else None

    # active_pool choice: the urls list of the current coin's active pool
    # entry (status pools: {coin: {urls, active}}). The full list is kept
    # so the dashboard can show failover order; None when the current
    # coin has no active pool entry.
    active_pool = None
    if reachable and current_coin:
        pools = status.get("pools")
        entry = pools.get(current_coin) if isinstance(pools, dict) else None
        if isinstance(entry, dict) and entry.get("active"):
            urls = entry.get("urls")
            active_pool = list(urls) if isinstance(urls, list) else urls

    last_decision = None
    if reachable:
        ld = status.get("last_decision")
        if isinstance(ld, dict):
            last_decision = {
                "coin": ld.get("coin"),
                "reason": ld.get("reason"),
                "ts": ld.get("ts"),
            }

    devfee = status.get("devfee") if reachable else None
    devfee_enabled = devfee.get("enabled") if isinstance(devfee, dict) else None
    if devfee_enabled is not None:
        devfee_enabled = bool(devfee_enabled)

    coins = status.get("coins") if reachable else None
    overrides = status.get("overrides") if reachable else None
    banned = status.get("banned") if reachable else None

    return {
        "worker_id": worker.get("id"),
        "worker_name": worker.get("name"),
        "farm_id": farm_id,
        "farm_name": farm_name,
        "online": _worker_online(worker),
        "detected": is_hiveswitch_worker(worker),
        "reachable": reachable,
        "version": status.get("version") if reachable else None,
        "current_coin": current_coin,
        "paused": bool(status.get("paused")) if reachable else False,
        "last_decision": last_decision,
        "overrides": dict(overrides) if isinstance(overrides, dict) else {},
        "banned": list(banned) if isinstance(banned, list) else [],
        "devfee_enabled": devfee_enabled,
        "coins_count": len(coins) if isinstance(coins, list) else 0,
        "active_pool": active_pool,
    }


def fleet_summary(shaped_list) -> dict:
    """Roll up shaped rigs: detected/reachable counts, a current-coin
    histogram over reachable rigs, paused count, and switches pending
    (last decision names a coin other than the one now mining)."""
    rigs = [r for r in (shaped_list or []) if isinstance(r, dict)]
    mining_now = {}
    pending = 0
    for r in rigs:
        if r.get("reachable") and r.get("current_coin"):
            mining_now[r["current_coin"]] = mining_now.get(r["current_coin"], 0) + 1
        ld = r.get("last_decision")
        decided = ld.get("coin") if isinstance(ld, dict) else None
        if decided and decided != r.get("current_coin"):
            pending += 1
    return {
        "rigs_total": sum(1 for r in rigs if r.get("detected")),
        "rigs_reachable": sum(1 for r in rigs if r.get("reachable")),
        "mining_now": mining_now,
        "paused_count": sum(1 for r in rigs if r.get("paused")),
        "switches_pending": pending,
    }


def get_fleet(exec_fn=None, client_obj=None):
    """Module-level convenience: (shaped_list, summary) via a HiveClient
    (built from settings when not supplied). Prefer HiveClient.get_fleet
    when you already hold a client."""
    c = client_obj or HiveClient()
    return c.get_fleet(exec_fn=exec_fn)
