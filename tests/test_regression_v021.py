"""Regression tests for v0.2.1 fixes."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin.dashboard import plugin_api  # noqa: E402


class StubClient:
    def worker(self, farm_id, worker_id):
        return {"data": {"id": worker_id, "name": "rig", "farm_id": None,
                         "miner": "hiveswitch"}}

    def fetch_switcher_status(self, farm_id, worker_id):
        return None

    def fetch_switcher_profit(self, farm_id, worker_id):
        return None


def test_dashboard_rig_route_falls_back_to_path_farm_id(monkeypatch):
    monkeypatch.setattr(plugin_api, "_client", lambda: StubClient())
    out = plugin_api.rig(42, 7)
    assert out["rig"]["farm_id"] == 42
