"""Regression tests for v0.2.0 fixes."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin import client, tools  # noqa: E402


def test_get_fleet_uses_farm_id_when_worker_farm_id_is_null():
    c = client.HiveClient(settings={"api_token": "t"})
    worker = {"id": 7, "name": "rig", "farm_id": None,
              "miner": "hiveswitch", "stats": {"online": True}}
    c.all_workers = lambda: [({"id": 42, "name": "farm-a"}, worker)]
    seen = []

    def exec_fn(farm_id, worker_id, cmd):
        seen.append((farm_id, worker_id))
        return None

    shaped, _ = c.get_fleet(exec_fn=exec_fn)
    assert shaped[0]["farm_id"] == 42
    assert seen == [(42, 7)]


def test_rig_tool_falls_back_when_worker_farm_id_is_null(monkeypatch):
    seen = []

    class StubClient:
        def worker(self, farm_id, worker_id):
            return {"data": {"id": worker_id, "name": "rig", "farm_id": None,
                             "miner": "hiveswitch"}}

        def fetch_switcher_status(self, farm_id, worker_id):
            seen.append(farm_id)
            return None

        def fetch_switcher_profit(self, farm_id, worker_id):
            return None

    monkeypatch.setattr(client, "HiveClient", lambda *a, **k: StubClient())
    out = tools.rig({"farm_id": 42, "worker_id": 7})
    assert "error" not in out
    assert seen == [42]
