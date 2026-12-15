"""Regression tests for v0.2.2 fixes."""

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin import client  # noqa: E402


def test_settings_file_edit_is_picked_up(tmp_path, monkeypatch):
    p = tmp_path / "settings.json"
    p.write_text('{"poll_seconds": 31}')
    monkeypatch.setenv("HIVESWITCH_PLUGIN_SETTINGS", str(p))
    monkeypatch.delenv("HIVESWITCH_API_TOKEN", raising=False)
    client._settings_cache = None
    assert client.load_settings()["poll_seconds"] == 31
    p.write_text('{"poll_seconds": 59}')
    os.utime(p, ns=(p.stat().st_atime_ns, p.stat().st_mtime_ns + 1_000_000_000))
    assert client.load_settings()["poll_seconds"] == 59


def test_public_settings_reports_effective_api_base(monkeypatch):
    monkeypatch.delenv("HIVEOS_ALLOW_CUSTOM_API_BASE", raising=False)
    monkeypatch.delenv("HIVESWITCH_API_TOKEN", raising=False)
    out = client.public_settings({"api_token": "t", "api_base": "https://custom.example.com/api",
                                  "poll_seconds": 30, "allow_control": False})
    assert out["api_base"] == client.DEFAULT_API_BASE
