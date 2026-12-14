"""Client, settings, detection, shaping and fleet tests.

unittest style (also runs under pytest). No network: fake openers serve
canned JSON and exec transports are recording stubs. Fixtures are
hand-built hiveswitch /status payloads with invented rig names only.
"""

import json
import os
import stat
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin import client  # noqa: E402


# -- fixtures -------------------------------------------------------------

STATUS_MINING = {
    "version": "1.2.0",
    "coins": [{"coin": "NEB"}, {"coin": "PRL"}, {"coin": "XMR"}],
    "state": {"current": "NEB"},
    "current": "NEB",
    "paused": False,
    "overrides": {"threshold_pct": 5},
    "banned": [],
    "last_decision": {"coin": "NEB", "reason": "stayed: most profitable", "ts": 1700000000},
    "endpoints": ["/status", "/profit"],
    "pools": {
        "NEB": {"urls": ["stratum+tcp://pool-a.example:1234"], "active": True},
        "PRL": {"urls": ["stratum+tcp://pool-b.example:5678"], "active": False},
    },
    "devfee": {"pct": 1.0, "period_sec": 3600, "worker": "dev", "active": False, "enabled": False},
    "benchmark": None,
    "tune": None,
}

STATUS_PAUSED = {
    "version": "1.2.0",
    "coins": [{"coin": "NEB"}, {"coin": "PRL"}],
    "state": {"current": "PRL"},
    "current": "PRL",
    "paused": True,
    "overrides": {},
    "banned": ["XMR"],
    "last_decision": {"coin": "NEB", "reason": "NEB +12% vs PRL, confirming", "ts": 1700000100},
    "endpoints": ["/status", "/profit"],
    "pools": {"PRL": {"urls": ["stratum+tcp://pool-b.example:5678"], "active": True}},
    "devfee": {"pct": 1.0, "period_sec": 3600, "worker": "dev", "active": True, "enabled": True},
    "benchmark": None,
    "tune": None,
}

WORKER_HIVE = {
    "id": 11, "farm_id": 1, "name": "test-rig-1",
    "stats": {"online": True},
    "miner": "hiveswitch",
    "flight_sheet": {"id": 5, "name": "hs-sheet",
                     "items": [{"coin": "NEB", "miner": "custom",
                                "miner_alt": "hiveswitch v1.2.0"}]},
}

WORKER_PAUSED = {
    "id": 12, "farm_id": 1, "name": "test-rig-2",
    "stats": {"online": True},
    "custom_miner_name": "HiveSwitch",
}

WORKER_UNREACHABLE = {
    "id": 13, "farm_id": 1, "name": "test-rig-3",
    "stats": {"online": False},
    "miners_summary": {"hashrates": [{"miner": "HIVESWITCH", "hash": 1}]},
}

WORKER_PLAIN = {
    "id": 14, "farm_id": 1, "name": "test-rig-4",
    "stats": {"online": True},
    "miner": "srbminer",
    "flight_sheet": {"id": 6, "name": "plain-sheet",
                     "items": [{"coin": "NEB", "miner": "srbminer",
                                "miner_alt": "SRBMiner-Multi 2.6.9"}]},
}

FARM = {"id": 1, "name": "test-farm"}


class FakeResponse:
    def __init__(self, payload):
        self._raw = json.dumps(payload).encode()

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class DispatchOpener:
    """Serves /farms and /farms/1/workers by URL suffix. No network."""

    def __init__(self, farms_payload, workers_payload):
        self.farms_payload = farms_payload
        self.workers_payload = workers_payload
        self.requests = []

    def open(self, req, timeout=None):
        self.requests.append(req)
        if req.full_url.endswith("/farms/1/workers"):
            return FakeResponse(self.workers_payload)
        if req.full_url.endswith("/farms"):
            return FakeResponse(self.farms_payload)
        return FakeResponse({})


class RecordingExec:
    """Stub exec transport: records every call, replies per worker id."""

    def __init__(self, replies):
        self.replies = replies  # worker_id -> payload, or Exception to raise
        self.calls = []

    def __call__(self, farm_id, worker_id, command):
        self.calls.append((farm_id, worker_id, command))
        reply = self.replies.get(worker_id)
        if isinstance(reply, Exception):
            raise reply
        return reply


def make_client(workers):
    settings = client.default_settings()
    settings["api_token"] = "test-token-1234"
    opener = DispatchOpener({"data": [FARM]}, {"data": workers})
    return client.HiveClient(settings=settings, opener=opener)


class BaseCase(unittest.TestCase):
    def setUp(self):
        self._saved_env = {k: os.environ.get(k) for k in (
            "HERMES_HOME", "HIVESWITCH_API_TOKEN", "HIVEOS_ALLOW_CUSTOM_API_BASE",
            "HIVESWITCH_PLUGIN_SETTINGS")}
        self.tmp = tempfile.TemporaryDirectory()
        os.environ["HERMES_HOME"] = self.tmp.name
        for k in ("HIVESWITCH_API_TOKEN", "HIVEOS_ALLOW_CUSTOM_API_BASE",
                  "HIVESWITCH_PLUGIN_SETTINGS"):
            os.environ.pop(k, None)
        client._settings_cache = None
        client._settings_cache_path = None

    def tearDown(self):
        client._settings_cache = None
        client._settings_cache_path = None
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()


class DetectionTests(BaseCase):
    def test_positive_miner_name(self):
        self.assertTrue(client.is_hiveswitch_worker({"miner": "hiveswitch"}))

    def test_positive_custom_and_flight_sheet_fields(self):
        self.assertTrue(client.is_hiveswitch_worker({"custom_miner_name": "hiveswitch-custom"}))
        self.assertTrue(client.is_hiveswitch_worker(
            {"flight_sheet": {"items": [{"miner_alt": "hiveswitch v1.2.0"}]}}))
        self.assertTrue(client.is_hiveswitch_worker(
            {"miners_summary": {"hashrates": [{"miner": "hiveswitch"}]}}))

    def test_case_insensitive(self):
        self.assertTrue(client.is_hiveswitch_worker({"miner": "HiveSwitch"}))
        self.assertTrue(client.is_hiveswitch_worker({"miner": "HIVESWITCH"}))

    def test_negative_plain_srbminer(self):
        self.assertFalse(client.is_hiveswitch_worker(WORKER_PLAIN))
        self.assertFalse(client.is_hiveswitch_worker(
            {"miner": "srbminer", "miner_alt": "SRBMiner-Multi"}))
        self.assertFalse(client.is_hiveswitch_worker({}))
        self.assertFalse(client.is_hiveswitch_worker(None))

    def test_negative_unrelated_nested_text_mentioning_hiveswitch(self):
        # A plain SRBMiner rig whose stats/config free text mentions
        # hiveswitch must NOT be detected (P2-3 regression).
        worker = {
            "id": 15, "farm_id": 1, "name": "test-rig-5",
            "miner": "srbminer",
            "custom_miner_name": "SRBMiner-Multi",
            "custom_miner": "custom",
            "miner_config": {"note": "not hiveswitch, just a pool note",
                             "args": ["--pool", "hiveswitch.example:1234"]},
            "stats": {"online": True, "note": "hiveswitch mentioned here"},
            "flight_sheet": {"id": 7, "name": "plain-sheet",
                             "items": [{"coin": "NEB", "miner": "srbminer",
                                        "miner_alt": "SRBMiner-Multi",
                                        "pool": "hiveswitch.example:1234",
                                        "comment": "hiveswitch"}]},
            "miners_summary": [{"miner": "srbminer", "note": "hiveswitch"}],
            "miners_stats": {"hashrates": [{"miner_name": "SRBMiner-Multi",
                                            "extra": "hiveswitch"}]},
        }
        self.assertFalse(client.is_hiveswitch_worker(worker))


class ShapingTests(BaseCase):
    def test_mining_rig_exact_fields(self):
        shaped = client.shape_switcher(WORKER_HIVE, STATUS_MINING)
        self.assertEqual(shaped, {
            "worker_id": 11,
            "worker_name": "test-rig-1",
            "farm_id": 1,
            "farm_name": None,
            "online": True,
            "detected": True,
            "reachable": True,
            "version": "1.2.0",
            "current_coin": "NEB",
            "paused": False,
            "last_decision": {"coin": "NEB", "reason": "stayed: most profitable", "ts": 1700000000},
            "overrides": {"threshold_pct": 5},
            "banned": [],
            "devfee_enabled": False,
            "coins_count": 3,
            "active_pool": ["stratum+tcp://pool-a.example:1234"],
        })

    def test_paused_rig_fields(self):
        shaped = client.shape_switcher(WORKER_PAUSED, STATUS_PAUSED)
        self.assertTrue(shaped["reachable"])
        self.assertTrue(shaped["paused"])
        self.assertEqual(shaped["current_coin"], "PRL")
        self.assertEqual(shaped["last_decision"]["coin"], "NEB")
        self.assertEqual(shaped["banned"], ["XMR"])
        self.assertTrue(shaped["devfee_enabled"])
        self.assertEqual(shaped["coins_count"], 2)
        self.assertEqual(shaped["active_pool"], ["stratum+tcp://pool-b.example:5678"])

    def test_unreachable_rig_exact_fields(self):
        shaped = client.shape_switcher(WORKER_UNREACHABLE, None)
        self.assertEqual(shaped, {
            "worker_id": 13,
            "worker_name": "test-rig-3",
            "farm_id": 1,
            "farm_name": None,
            "online": False,
            "detected": True,
            "reachable": False,
            "version": None,
            "current_coin": None,
            "paused": False,
            "last_decision": None,
            "overrides": {},
            "banned": [],
            "devfee_enabled": None,
            "coins_count": 0,
            "active_pool": None,
        })


class FleetTests(BaseCase):
    def test_fleet_summary_math(self):
        rigs = [
            client.shape_switcher(WORKER_HIVE, STATUS_MINING),
            client.shape_switcher(WORKER_PAUSED, STATUS_PAUSED),
            client.shape_switcher(WORKER_UNREACHABLE, None),
        ]
        summary = client.fleet_summary(rigs)
        self.assertEqual(summary, {
            "rigs_total": 3,
            "rigs_reachable": 2,
            "mining_now": {"NEB": 1, "PRL": 1},
            "paused_count": 1,
            # Paused rig's last decision names NEB while current is PRL.
            "switches_pending": 1,
        })

    def test_get_fleet_excludes_plain_and_never_execs_it(self):
        workers = [WORKER_HIVE, WORKER_PAUSED, WORKER_UNREACHABLE, WORKER_PLAIN]
        c = make_client(workers)
        exec_stub = RecordingExec({
            11: {"result": json.dumps(STATUS_MINING)},
            12: "some log line\n" + json.dumps(STATUS_PAUSED) + "\ntrailing",
            13: RuntimeError("exec timed out"),
        })
        shaped, summary = c.get_fleet(exec_fn=exec_stub)
        self.assertEqual([r["worker_id"] for r in shaped], [11, 12, 13])
        execd_workers = [call[1] for call in exec_stub.calls]
        self.assertNotIn(14, execd_workers)
        self.assertEqual(sorted(execd_workers), [11, 12, 13])
        for _farm, _wid, cmd in exec_stub.calls:
            self.assertIn("http://127.0.0.1:40210/status", cmd)
        self.assertEqual(summary["rigs_total"], 3)
        self.assertEqual(summary["rigs_reachable"], 2)
        self.assertEqual(summary["mining_now"], {"NEB": 1, "PRL": 1})
        # The unreachable rig still shapes, as unreachable.
        self.assertFalse(shaped[2]["reachable"])

    def test_exec_garbage_payload_is_unreachable_and_fleet_succeeds(self):
        c = make_client([WORKER_HIVE])
        exec_stub = RecordingExec({11: {"result": "not json at all {{{"}})
        shaped, summary = c.get_fleet(exec_fn=exec_stub)
        self.assertEqual(len(shaped), 1)
        self.assertFalse(shaped[0]["reachable"])
        self.assertEqual(summary["rigs_reachable"], 0)

    def test_fetch_profit_extracts_text_and_failure_is_none(self):
        exec_stub = RecordingExec({11: {"message": "NEB 1.00/day\nPRL 0.90/day"}})
        text = client.fetch_switcher_profit(1, 11, exec_fn=exec_stub)
        self.assertIn("NEB", text)
        self.assertIn("40210/profit", exec_stub.calls[0][2])
        bad = RecordingExec({11: RuntimeError("boom")})
        self.assertIsNone(client.fetch_switcher_profit(1, 11, exec_fn=bad))
        self.assertIsNone(client.fetch_switcher_status(1, 11, exec_fn=bad))


class SettingsTests(BaseCase):
    def test_round_trip_and_path(self):
        expected = Path(self.tmp.name) / "hiveswitch-plugin" / "settings.json"
        self.assertEqual(client.settings_path(), expected)
        client.save_settings({"api_token": "secret-token-abcd", "poll_seconds": 45})
        loaded = client.load_settings()
        self.assertEqual(loaded["api_token"], "secret-token-abcd")
        self.assertEqual(loaded["poll_seconds"], 45)
        pub = client.public_settings(loaded)
        self.assertTrue(pub["api_token_set"])
        self.assertNotIn("secret-token-abcd", json.dumps(pub))

    def test_file_mode_0600_and_dir_0700(self):
        client.save_settings({"api_token": "perm-token-1234"})
        path = client.settings_path()
        self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(path.parent.stat().st_mode), 0o700)

    def test_empty_token_keeps_existing_and_clear_removes(self):
        client.save_settings({"api_token": "keep-me-9999"})
        client.save_settings({"api_token": ""})
        self.assertEqual(client.load_settings()["api_token"], "keep-me-9999")
        client.save_settings({"api_token": "__clear__"})
        self.assertEqual(client.load_settings()["api_token"], "")


class ApiBaseLockTests(BaseCase):
    def test_custom_base_refused_without_env(self):
        with self.assertRaises(ValueError):
            client.validate_api_base("https://evil.example.com/api")
        with self.assertRaises(ValueError):
            client.validate_api_base("http://api2.hiveos.farm/api/v2")
        # effective_api_base ignores a custom stored base entirely.
        self.assertEqual(
            client.effective_api_base({"api_base": "https://evil.example.com/api"}),
            client.DEFAULT_API_BASE)
        with self.assertRaises(ValueError):
            client.save_settings({"api_base": "https://evil.example.com/api"})

    def test_custom_base_allowed_with_env_opt_in(self):
        os.environ["HIVEOS_ALLOW_CUSTOM_API_BASE"] = "1"
        self.assertEqual(
            client.validate_api_base("https://staging.example.com/api"),
            "https://staging.example.com/api")
        self.assertEqual(
            client.effective_api_base({"api_base": "https://staging.example.com/api"}),
            "https://staging.example.com/api")
        # credentials/query still rejected even with opt-in
        with self.assertRaises(ValueError):
            client.validate_api_base("https://u:p@staging.example.com/api")


class ControlArgAndStaleGateTests(BaseCase):
    def test_validate_control_arg_rejects_trailing_newline(self):
        with self.assertRaises(ValueError):
            client.validate_control_arg("NEB\n")
        with self.assertRaises(ValueError):
            client.validate_control_arg("NEB\nPRL")
        self.assertEqual(client.validate_control_arg("NEB"), "NEB")

    def test_stale_client_cannot_control_after_disable(self):
        client.save_settings({"api_token": "test-token-1234",
                              "allow_control": True})
        opener = DispatchOpener({"data": [FARM]}, {"data": []})
        snapshot = client.load_settings()
        self.assertTrue(snapshot.get("allow_control"))
        c = client.HiveClient(settings=snapshot, opener=opener)
        client.save_settings({"allow_control": False})
        with self.assertRaises(client.HiveError) as ctx:
            c.control(1, 11, "pause")
        self.assertIn("control is disabled", str(ctx.exception))
        self.assertEqual(opener.requests, [])
        # command() is gated the same way at the exec boundary.
        with self.assertRaises(client.HiveError):
            c.command(1, 11, "exec", {"cmd": "hs --pause"})
        self.assertEqual(opener.requests, [])


class RedactionTests(BaseCase):
    def test_token_never_in_error_text(self):
        import io
        import urllib.error

        class BoomResponse:
            def read(self):
                return b"upstream secret body test-token-1234"

            def __enter__(self):
                return self

            def __exit__(self, *a):
                return False

        class BoomOpener:
            def open(self, req, timeout=None):
                raise urllib.error.HTTPError(
                    req.full_url + "?tok=test-token-1234", 500, "Boom",
                    hdrs=None, fp=io.BytesIO(b"boom test-token-1234"))

        settings = client.default_settings()
        settings["api_token"] = "test-token-1234"
        c = client.HiveClient(settings=settings, opener=BoomOpener())
        with self.assertRaises(client.HiveError) as ctx:
            c.farms()
        msg = str(ctx.exception)
        self.assertNotIn("test-token-1234", msg)
        self.assertNotIn("secret body", msg)
        self.assertIn("500", msg)

    def test_missing_token_message(self):
        c = client.HiveClient(settings=client.default_settings(),
                              opener=DispatchOpener({}, {}))
        with self.assertRaises(client.HiveError) as ctx:
            c.farms()
        self.assertIn("no Hive API token set", str(ctx.exception))
        self.assertIn("HiveSwitch plugin Settings", str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
