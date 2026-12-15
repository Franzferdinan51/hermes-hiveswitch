"""Regression tests for v0.3.0 settings/dashboard additions."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from hermes_plugin import client  # noqa: E402
from hermes_plugin.dashboard import plugin_api  # noqa: E402


def _settings_file(tmp_path, monkeypatch):
    p = tmp_path / "settings.json"
    monkeypatch.setenv("HIVESWITCH_PLUGIN_SETTINGS", str(p))
    monkeypatch.delenv("HIVESWITCH_API_TOKEN", raising=False)
    monkeypatch.delenv("HIVEOS_ALLOW_CUSTOM_API_BASE", raising=False)
    client._settings_cache = None
    return p


def test_auto_refresh_defaults_on_and_persists(tmp_path, monkeypatch):
    _settings_file(tmp_path, monkeypatch)
    assert client.load_settings()["auto_refresh"] is True
    saved = client.save_settings({"auto_refresh": False})
    assert saved["auto_refresh"] is False
    assert client.load_settings()["auto_refresh"] is False
    assert client.public_settings()["auto_refresh"] is False
    saved = client.save_settings({"auto_refresh": True})
    assert saved["auto_refresh"] is True


def test_custom_api_base_allowed_is_reported(tmp_path, monkeypatch):
    _settings_file(tmp_path, monkeypatch)
    assert client.public_settings()["custom_api_base_allowed"] is False
    monkeypatch.setenv("HIVEOS_ALLOW_CUSTOM_API_BASE", "1")
    assert client.public_settings()["custom_api_base_allowed"] is True


def test_dashboard_status_reports_new_settings(monkeypatch):
    monkeypatch.setattr(plugin_api._client_mod, "public_settings", lambda: {
        "api_token_set": True,
        "api_base": client.DEFAULT_API_BASE,
        "poll_seconds": 30,
        "auto_refresh": False,
        "allow_control": False,
        "custom_api_base_allowed": True,
    })
    out = plugin_api.status()
    assert out["auto_refresh"] is False
    assert out["custom_api_base_allowed"] is True
    assert out["configured"] is True


def test_dashboard_post_settings_persists_auto_refresh(tmp_path, monkeypatch):
    _settings_file(tmp_path, monkeypatch)
    body = plugin_api.SettingsBody(poll_seconds=45, auto_refresh=False, allow_control=False)
    out = plugin_api.post_settings(body)
    assert out["auto_refresh"] is False
    assert out["poll_seconds"] == 45
    client._settings_cache = None
    assert client.load_settings()["auto_refresh"] is False
