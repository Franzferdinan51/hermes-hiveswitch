"""Backend routes for the hermes-hiveswitch desktop page, mounted by Hermes
at ``/api/plugins/hermes-hiveswitch/``.

The desktop plugin.js calls these via ctx.rest. Everything is a thin
wrapper over the plugin's HiveClient; the fleet route carries a short
TTL cache so the dashboard's polling stays gentle on the API.
"""

# No ``from __future__ import annotations``: pydantic models must resolve
# their field types however this file is imported.
import threading
import time
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

# This module may be loaded as a package submodule, as a top-level file
# by the host, or standalone in tests, so try each import shape.
try:
    from hermes_plugin import client as _client_mod  # noqa: E402
except Exception:  # pragma: no cover - host/standalone load shapes
    try:
        from .. import client as _client_mod  # noqa: E402
    except Exception:  # pragma: no cover
        import importlib.util as _ilu

        _spec = _ilu.spec_from_file_location(
            "hermes_hiveswitch_client",
            Path(__file__).resolve().parent.parent / "client.py")
        _mod = _ilu.module_from_spec(_spec)
        _spec.loader.exec_module(_mod)
        _client_mod = _mod

router = APIRouter()

# ---------------------------------------------------------------------------
# Short TTL cache for the read routes (dashboard polls; the API is shared)
# ---------------------------------------------------------------------------

_cache: dict = {}
_cache_lock = threading.Lock()


def _gen():
    fn = getattr(_client_mod, "get_settings_generation", None)
    return fn() if callable(fn) else 0


def _cache_get(name: str):
    generation = _gen()
    key = f"{generation}:{name}"
    with _cache_lock:
        hit = _cache.get(key)
    if hit is None:
        return None
    # Recheck the generation before returning: if settings changed
    # mid-request, this hit belongs to the previous generation.
    if _gen() != generation:
        return None
    ts, data = hit
    settings = _client_mod.load_settings()
    ttl = settings.get("poll_seconds") or 30
    if time.monotonic() - ts > float(ttl):
        return None
    if _gen() != generation:
        return None
    return data


def _cache_put(name: str, data, generation=None) -> None:
    gen = _gen() if generation is None else generation
    if gen != _gen():
        return
    with _cache_lock:
        _cache[f"{gen}:{name}"] = (time.monotonic(), data)


def _cache_clear() -> None:
    with _cache_lock:
        _cache.clear()


def _client():
    return _client_mod.HiveClient()


def _call(fn):
    try:
        return fn(_client())
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        detail = str(exc)
        try:
            token = str(_client_mod.load_settings().get("api_token") or "")
        except Exception:
            token = ""
        if token:
            detail = detail.replace(token, "[REDACTED]")
        raise HTTPException(status_code=502, detail=detail)


def _data(payload):
    if isinstance(payload, dict) and "data" in payload:
        return payload["data"]
    return payload


def _cached(name: str, fresh: int, fn):
    generation = _gen()
    if not fresh:
        hit = _cache_get(name)
        if hit is not None:
            return hit
    result = _call(fn)
    if generation == _gen():
        _cache_put(name, result, generation=generation)
    return result


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@router.get("/status")
def status() -> dict:
    s = _client_mod.public_settings()
    return {
        "configured": s["api_token_set"],
        "api_base": s["api_base"],
        "poll_seconds": s["poll_seconds"],
        "auto_refresh": s.get("auto_refresh", True),
        "allow_control": s["allow_control"],
        "custom_api_base_allowed": s.get("custom_api_base_allowed", False),
    }


@router.get("/fleet")
def fleet(fresh: int = 0) -> dict:
    def go(c):
        shaped, summary = c.get_fleet()
        return {"summary": summary, "rigs": shaped}
    return _cached("fleet", fresh, go)


@router.get("/rig/{farm_id}/{worker_id}")
def rig(farm_id: int, worker_id: int) -> dict:
    def go(c):
        data = _data(c.worker(farm_id, worker_id))
        if not isinstance(data, dict):
            raise HTTPException(status_code=502, detail="unexpected API response shape: expected a worker object")
        w = dict(data)
        if w.get("farm_id") is None:
            w["farm_id"] = farm_id
        status_json = None
        profit = None
        if _client_mod.is_hiveswitch_worker(w):
            status_json = c.fetch_switcher_status(farm_id, worker_id)
            profit = c.fetch_switcher_profit(farm_id, worker_id)
        return {"rig": _client_mod.shape_switcher(w, status_json), "profit": profit}
    return _call(go)


class SettingsBody(BaseModel):
    api_token: Optional[str] = None
    api_base: Optional[str] = None
    poll_seconds: Optional[int] = None
    auto_refresh: Optional[bool] = None
    allow_control: Optional[bool] = None


@router.get("/settings")
def get_settings() -> dict:
    return _client_mod.public_settings()


@router.post("/settings")
def post_settings(body: SettingsBody) -> dict:
    values = {k: v for k, v in body.model_dump().items() if v is not None}
    try:
        saved = _client_mod.save_settings(values)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    _cache_clear()
    return _client_mod.public_settings(saved)


def _require_control_route() -> None:
    if not _client_mod.load_settings().get("allow_control"):
        raise HTTPException(
            status_code=403,
            detail="control is disabled — enable 'Allow control actions' "
                   "in the HiveSwitch plugin Settings first")


class ControlBody(BaseModel):
    farm_id: Optional[int] = None
    worker_id: Optional[int] = None
    coin: Optional[str] = None
    key: Optional[str] = None
    value: Optional[str] = None


_CONTROL_ACTIONS = ("pause", "resume", "switch", "set")


@router.post("/control/{action}")
def control(action: str, body: ControlBody) -> dict:
    if action not in _CONTROL_ACTIONS:
        raise HTTPException(status_code=404, detail=f"unknown control action: {action}")
    _require_control_route()
    # Same shell-injection guard as the tools, applied before any exec.
    try:
        if action == "switch":
            _client_mod.validate_control_arg(body.coin, "coin")
        elif action == "set":
            _client_mod.validate_control_arg(body.key, "key")
            _client_mod.validate_control_arg(body.value, "value")
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if body.farm_id is None or body.worker_id is None:
        raise HTTPException(status_code=400, detail="farm_id and worker_id are required")
    result = _call(lambda c: c.control(body.farm_id, body.worker_id, action,
                                        coin=body.coin, key=body.key,
                                        value=body.value))
    _cache_clear()
    return {"result": result}
