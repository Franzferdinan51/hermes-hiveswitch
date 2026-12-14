/**
 * hermes-hiveswitch — desktop page for the Hermes app.
 *
 * Phase 1 placeholder: the full HiveSwitch page (fleet view, per-rig
 * switcher state, settings) lands in phase 2. The backend routes it
 * will consume already exist in ../dashboard/plugin_api.py
 * (/fleet, /rig/{farm}/{worker}, /settings, /control/{action}).
 *
 * Install (later, with the real page): copy this file to
 *   <hermes home>/desktop-plugins/hermes-hiveswitch/plugin.js
 * then run "Reload desktop plugins" from ⌘K in the desktop app.
 */

export const PLUGIN_ID = 'hermes-hiveswitch'

export function register() {
  // Intentionally empty in phase 1 — see the header comment above.
}
