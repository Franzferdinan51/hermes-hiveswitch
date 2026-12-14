"""Tool handler + registration tests with a stubbed HiveClient.

No network: the stub client records control calls instead of exec'ing.
"""

import json
import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin import client, tools  # noqa: E402
from test_client import STATUS_MINING, WORKER_HIVE  # noqa: E402


class StubClient:
    """Records control() calls; serves one hiveswitch worker."""

    instances = []

    def __init__(self, *a, **k):
        self.control_calls = []
        self.exec_calls = []
        StubClient.instances.append(self)

    def get_fleet(self, exec_fn=None):
        shaped = client.shape_switcher(WORKER_HIVE, STATUS_MINING)
        return [shaped], client.fleet_summary([shaped])

    def worker(self, farm_id, worker_id):
        return {"data": dict(WORKER_HIVE)}

    def fetch_switcher_status(self, farm_id, worker_id, exec_fn=None):
        return STATUS_MINING

    def fetch_switcher_profit(self, farm_id, worker_id, exec_fn=None):
        return "NEB 1.00/day"

    def control(self, farm_id, worker_id, action, coin=None, key=None, value=None):
        self.control_calls.append((farm_id, worker_id, action, coin, key, value))
        return {"command": "exec", "queued": True}


class FakeResponse:
    def __init__(self, payload):
        self._raw = json.dumps(payload).encode()

    def read(self):
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class CaptureOpener:
    def __init__(self):
        self.requests = []

    def open(self, req, timeout=None):
        self.requests.append(req)
        return FakeResponse({"data": {"id": 1}})


class ToolsBase(unittest.TestCase):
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
        self._real_client_cls = client.HiveClient
        StubClient.instances = []
        client.HiveClient = StubClient

    def tearDown(self):
        client.HiveClient = self._real_client_cls
        client._settings_cache = None
        client._settings_cache_path = None
        for k, v in self._saved_env.items():
            if v is None:
                os.environ.pop(k, None)
            else:
                os.environ[k] = v
        self.tmp.cleanup()

    def total_control_calls(self):
        return sum(len(s.control_calls) for s in StubClient.instances)


class ControlGateTests(ToolsBase):
    def test_all_control_tools_gated_off_by_default(self):
        # allow_control defaults to False; no stub client should be built
        # for control, and zero exec/control calls must happen.
        for fn, args in (
            (tools.pause, {"farm_id": 1, "worker_id": 11}),
            (tools.resume, {"farm_id": 1, "worker_id": 11}),
            (tools.switch, {"farm_id": 1, "worker_id": 11, "coin": "NEB"}),
            (tools.set_value, {"farm_id": 1, "worker_id": 11, "key": "threshold_pct", "value": "5"}),
        ):
            out = fn(args)
            self.assertIn("control is disabled", out)
        self.assertEqual(self.total_control_calls(), 0)
        self.assertEqual(StubClient.instances, [])

    def test_validation_rejects_shell_injection_before_exec(self):
        client.save_settings({"allow_control": True})
        out = tools.switch({"farm_id": 1, "worker_id": 11, "coin": "NEB; rm -rf /"})
        self.assertTrue(out.startswith("error:"), out)
        out = tools.set_value({"farm_id": 1, "worker_id": 11,
                               "key": "threshold_pct", "value": "5; reboot"})
        self.assertTrue(out.startswith("error:"), out)
        self.assertEqual(self.total_control_calls(), 0)

    def test_control_runs_when_enabled(self):
        client.save_settings({"allow_control": True})
        out = tools.switch({"farm_id": 1, "worker_id": 11, "coin": "PRL"})
        self.assertIn('"queued": true', out)
        self.assertEqual(self.total_control_calls(), 1)
        call = StubClient.instances[-1].control_calls[0]
        self.assertEqual(call, (1, 11, "switch", "PRL", None, None))


class ReadToolTests(ToolsBase):
    def test_fleet_tool_json(self):
        out = json.loads(tools.fleet({}))
        self.assertEqual(out["summary"]["mining_now"], {"NEB": 1})
        self.assertEqual(out["rigs"][0]["current_coin"], "NEB")

    def test_rig_tool_includes_profit(self):
        out = json.loads(tools.rig({"farm_id": 1, "worker_id": 11}))
        self.assertEqual(out["rig"]["worker_name"], "test-rig-1")
        self.assertEqual(out["profit"], "NEB 1.00/day")

    def test_missing_token_is_honest_message_not_raise(self):
        client.HiveClient = self._real_client_cls
        out = tools.fleet({})
        self.assertTrue(out.startswith("error:"), out)
        self.assertIn("no Hive API token set", out)
        self.assertIn("HiveSwitch plugin Settings", out)


class ClientControlCommandTests(ToolsBase):
    """The real HiveClient.control builds the exact hs CLI via exec.
    Inherits ToolsBase for a temp HERMES_HOME: the exec-time gate reads
    current settings, so _client persists allow_control via save_settings."""

    def setUp(self):
        super().setUp()
        client.HiveClient = self._real_client_cls

    def _client(self, allow):
        client.save_settings({"api_token": "test-token-1234",
                              "allow_control": allow})
        settings = client.load_settings()
        return client.HiveClient(settings=settings, opener=CaptureOpener())

    def test_switch_builds_hs_switch_exec(self):
        c = self._client(True)
        c.control(1, 11, "switch", coin="NEB")
        req = c._opener.requests[-1]
        self.assertTrue(req.full_url.endswith("/farms/1/workers/11/command"))
        body = json.loads(req.data.decode())
        self.assertEqual(body, {"command": "exec", "data": {"cmd": "hs --switch NEB"}})

    def test_pause_resume_set_commands(self):
        c = self._client(True)
        c.control(1, 11, "pause")
        c.control(1, 11, "resume")
        c.control(1, 11, "set", key="threshold_pct", value="5")
        cmds = [json.loads(r.data.decode())["data"]["cmd"] for r in c._opener.requests]
        self.assertEqual(cmds, ["hs --pause", "hs --resume", "hs --set threshold_pct=5"])

    def test_client_gate_blocks_before_any_request(self):
        c = self._client(False)
        with self.assertRaises(client.HiveError):
            c.control(1, 11, "pause")
        self.assertEqual(c._opener.requests, [])


class RegisterTests(ToolsBase):
    def test_register_wires_tools_and_command_and_seeds_token_only(self):
        import hermes_plugin

        class FakeCtx:
            def __init__(self):
                self.tools = {}
                self.commands = {}

            def register_tool(self, name=None, toolset=None, schema=None,
                              handler=None, description=None):
                self.tools[name] = (toolset, handler)

            def register_command(self, name, handler, description=None, args_hint=None):
                self.commands[name] = handler

            def get_config(self, name=None):
                return {"hermes-hiveswitch": {
                    "api_token": "seeded-token-4321",
                    "poll_seconds": "45",
                    "allow_control": True,
                }}

        ctx = FakeCtx()
        hermes_plugin.register(ctx)
        self.assertEqual(sorted(ctx.tools), [
            "hiveswitch_fleet", "hiveswitch_pause", "hiveswitch_resume",
            "hiveswitch_rig", "hiveswitch_set", "hiveswitch_switch"])
        for toolset, _handler in ctx.tools.values():
            self.assertEqual(toolset, "hermes-hiveswitch")
        self.assertIn("hiveswitch", ctx.commands)
        # First-run seeding: token + poll seeded, allow_control NOT synced.
        loaded = client.load_settings()
        self.assertEqual(loaded["api_token"], "seeded-token-4321")
        self.assertFalse(loaded["allow_control"])
        # Slash command: unknown subcommand -> usage line.
        self.assertIn("usage:", ctx.commands["hiveswitch"]("bogus"))


class PluginApiImportTests(unittest.TestCase):
    def test_plugin_api_imports_when_fastapi_present(self):
        try:
            import fastapi  # noqa: F401
            import pydantic  # noqa: F401
        except Exception:
            self.skipTest("fastapi/pydantic not installed in this environment")
        sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "hermes_plugin" / "dashboard"))
        import plugin_api  # noqa: E402
        routes = {r.path for r in plugin_api.router.routes}
        self.assertIn("/fleet", routes)
        self.assertIn("/rig/{farm_id}/{worker_id}", routes)
        self.assertIn("/settings", routes)
        self.assertIn("/control/{action}", routes)


if __name__ == "__main__":
    unittest.main()
