/**
 * hermes-hiveswitch — desktop page for the Hermes app.
 *
 * Install: copy this file to
 *   <hermes home>/desktop-plugins/hermes-hiveswitch/plugin.js
 * then run "Reload desktop plugins" from ⌘K in the desktop app.
 * (Folder name must equal the plugin id: hermes-hiveswitch.)
 *
 * Contributes a full page at /hiveswitch plus a sidebar nav row.
 * Data comes from the plugin's own Python backend
 * (hermes_plugin/dashboard/plugin_api.py) via ctx.rest, which already
 * prefixes the plugin mount — so every path below is bare. The backend
 * talks to the Hive OS API with the token from the plugin's settings;
 * the token itself never reaches this page.
 *
 * Plain ESM, loaded uncompiled — UI is jsx() calls, not JSX syntax.
 * Only @hermes/plugin-sdk and react imports resolve.
 */

import { host, ROUTES_AREA, SIDEBAR_NAV_AREA } from '@hermes/plugin-sdk'
import { useCallback, useEffect, useRef, useState } from 'react'
import { jsx, jsxs } from 'react/jsx-runtime'

const cn = (...parts) => parts.filter(Boolean).join(' ')

const ID = 'hermes-hiveswitch'
export const PLUGIN_ID = ID
let CTX = null

function rest(path, opts) {
  return CTX.rest(path, opts)
}

// ctx.rest already prefixes the mount; post passes the body object through.
function post(path, body) {
  return rest(path, { method: 'POST', body })
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function friendlyError(e) {
  let text = String((e && e.message) || e)
  const prefix = "Error invoking remote method 'hermes:api': Error:"
  if (text.startsWith(prefix)) text = text.slice(prefix.length).trimStart()
  const statusMatch = text.match(/^(\d{3}):/)
  const status = statusMatch ? Number(statusMatch[1]) : null
  // Pull a FastAPI detail (a string, or a validation-error array) out of
  // the body when there is one.
  let detail = null
  try {
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start >= 0 && end > start) {
      const obj = JSON.parse(text.slice(start, end + 1))
      if (obj && 'detail' in obj) {
        if (typeof obj.detail === 'string') detail = obj.detail
        else if (Array.isArray(obj.detail)) {
          detail = obj.detail.map(d => (d && d.msg) || '').filter(Boolean).join(', ')
        }
      }
    }
  } catch (_) {}
  const hay = detail || text
  if (hay.includes('no Hive API token set') || hay.includes('no Hive OS API token configured')) {
    return 'No Hive OS API token set — add one in the Settings tab.'
  }
  if (status === 403 || hay.includes('control is disabled') || hay.includes('control actions are disabled')) {
    return detail || 'Control is disabled \u2014 enable \u201cAllow control actions\u201d in the Settings tab first.'
  }
  if (hay.includes('Failed to fetch') || hay.includes('NetworkError') || hay.includes('ECONNREFUSED')) {
    return 'Cannot reach the plugin backend. Is the Hermes gateway running?'
  }
  if (status === 404) {
    return 'The plugin backend did not recognise that request (404). Try Reload desktop plugins from the command palette.'
  }
  // Messages written by this plugin's own backend/client are already
  // plain-language and safe to show verbatim. Anything else (raw
  // upstream or framework text) falls through to a generic line, so no
  // raw error dump can reach the page.
  if (detail && (
    detail.startsWith('Hive OS') ||
    detail.startsWith('no Hive API token set') ||
    detail.startsWith('could not reach the Hive OS API') ||
    detail.startsWith('control is disabled') ||
    detail.startsWith('unexpected API response shape') ||
    detail.startsWith('api_base must') ||
    detail.includes('must match [A-Za-z0-9') ||
    detail.startsWith('farm_id and worker_id are required') ||
    detail.startsWith('unknown control action')
  )) {
    return detail
  }
  if (detail) return detail
  return 'Something went wrong talking to Hive OS. Try Refresh \u2014 if it keeps happening, check the Settings tab.'
}

function lastDecisionLine(rig) {
  const ld = rig && rig.last_decision
  if (!ld) return null
  if (ld.reason) return String(ld.reason)
  if (ld.coin) return `Last decision: ${ld.coin}`
  return null
}

function updatedLabel(date) {
  try {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  } catch (_) {
    return date.toLocaleTimeString()
  }
}

function firstPoolUrl(rig) {
  const pool = rig && rig.active_pool
  if (!pool) return null
  if (Array.isArray(pool)) return pool.filter(Boolean)[0] || null
  return String(pool)
}

// ---------------------------------------------------------------------------
// Styles (same visual family as the other Hermes desktop plugins)
// ---------------------------------------------------------------------------

const pageCls = 'flex h-full flex-col gap-4 overflow-y-auto p-5'
const cardCls = 'flex flex-col gap-2.5 rounded-2xl border border-transparent bg-white/[0.03] p-4 shadow-sm'
const statCardCls = 'flex flex-col gap-1 rounded-2xl border border-transparent bg-white/[0.03] p-4 shadow-sm'
const sectionTitleCls = 'text-[11px] font-semibold uppercase tracking-[0.14em] opacity-60'
const btnCls =
  'inline-flex items-center gap-1.5 rounded-lg bg-white/[0.06] px-3 py-1.5 text-[13px] font-medium transition hover:bg-white/[0.1] disabled:opacity-50'
const primaryBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg bg-indigo-500/80 px-3 py-1.5 text-[13px] font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50'
const dangerBtnCls =
  'inline-flex items-center gap-1.5 rounded-lg bg-red-500/15 px-3 py-1.5 text-[13px] font-medium text-red-300 transition hover:bg-red-500/25 disabled:opacity-50'
const inputCls =
  'w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-[13px] outline-none transition focus:border-indigo-400/60'
const tabCls = active =>
  cn(
    'rounded-lg px-3 py-1.5 text-[13px] font-medium transition',
    active ? 'bg-white/[0.1]' : 'opacity-60 hover:bg-white/[0.05] hover:opacity-100'
  )
const badgeBase = 'inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium'
const badgeOk = cn(badgeBase, 'bg-emerald-500/15 text-emerald-300')
const badgeOff = cn(badgeBase, 'bg-white/[0.07] opacity-70')
const badgeWarn = cn(badgeBase, 'bg-amber-500/15 text-amber-300')

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function StatCard({ label, value, sub }) {
  return jsxs('div', {
    className: statCardCls,
    children: [
      jsx('div', { className: sectionTitleCls, children: label }),
      jsx('div', { className: 'text-xl font-semibold leading-none', children: value }),
      sub ? jsx('div', { className: 'text-xs opacity-60', children: sub }) : null
    ]
  })
}

// One rig card. Control buttons render only when allow_control is on, and
// every control action is two-step: the first click arms "Confirm ...?",
// the second click sends. Arming auto-expires after a few seconds.
function RigCard({ rig, controls, onChanged }) {
  const [coin, setCoin] = useState('')
  const [keyArg, setKeyArg] = useState('')
  const [valueArg, setValueArg] = useState('')
  const [armed, setArmed] = useState(null)
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const armTimer = useRef(null)

  useEffect(() => () => {
    if (armTimer.current) clearTimeout(armTimer.current)
  }, [])

  const arm = (what) => {
    setArmed(what)
    if (armTimer.current) clearTimeout(armTimer.current)
    armTimer.current = setTimeout(() => setArmed(null), 4000)
  }

  const runControl = async (action, extra) => {
    if (armed !== action) {
      arm(action)
      return
    }
    if (armTimer.current) clearTimeout(armTimer.current)
    setArmed(null)
    setBusy(true)
    setMsg('')
    try {
      const body = { farm_id: rig.farm_id, worker_id: rig.worker_id, ...extra }
      await post(`/control/${action}`, body)
      setMsg(action === 'pause' ? 'Pause sent.' : action === 'resume' ? 'Resume sent.' : 'Sent.')
      if (onChanged) onChanged()
    } catch (e) {
      setMsg(`Failed: ${friendlyError(e)}`)
    } finally {
      setBusy(false)
    }
  }

  const pauseAction = rig.paused ? 'resume' : 'pause'
  const pauseLabel = rig.paused ? 'Resume' : 'Pause'
  const decision = lastDecisionLine(rig)
  const poolUrl = firstPoolUrl(rig)

  const controlsBlock = controls
    ? jsxs('div', {
        className: 'flex flex-col gap-2 pt-1',
        children: [
          jsxs('div', {
            className: 'flex flex-wrap gap-2',
            children: [
              jsx('button', {
                type: 'button',
                className: armed === pauseAction ? dangerBtnCls : btnCls,
                disabled: busy,
                onClick: () => runControl(pauseAction, {}),
                children: armed === pauseAction ? `Confirm ${pauseAction}?` : pauseLabel
              })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap gap-2',
            children: [
              jsx('input', {
                className: inputCls + ' max-w-[160px]', type: 'text', value: coin,
                'aria-label': `Coin to switch to on ${rig.worker_name || rig.worker_id}`,
                placeholder: 'Coin (e.g. NEB)',
                onChange: e => { setCoin(e.target.value); setArmed(null) }
              }),
              jsx('button', {
                type: 'button',
                className: armed === 'switch' ? dangerBtnCls : btnCls,
                disabled: busy || !coin.trim(),
                onClick: () => runControl('switch', { coin: coin.trim() }),
                children: armed === 'switch' ? 'Confirm switch?' : 'Switch'
              })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap gap-2',
            children: [
              jsx('input', {
                className: inputCls + ' max-w-[160px]', type: 'text', value: keyArg,
                'aria-label': `Setting key for ${rig.worker_name || rig.worker_id}`,
                placeholder: 'Key',
                onChange: e => { setKeyArg(e.target.value); setArmed(null) }
              }),
              jsx('input', {
                className: inputCls + ' max-w-[160px]', type: 'text', value: valueArg,
                'aria-label': `Setting value for ${rig.worker_name || rig.worker_id}`,
                placeholder: 'Value',
                onChange: e => { setValueArg(e.target.value); setArmed(null) }
              }),
              jsx('button', {
                type: 'button',
                className: armed === 'set' ? dangerBtnCls : btnCls,
                disabled: busy || !keyArg.trim() || !valueArg.trim(),
                onClick: () => runControl('set', { key: keyArg.trim(), value: valueArg.trim() }),
                children: armed === 'set' ? 'Confirm set?' : 'Set'
              })
            ]
          }),
          msg
            ? jsx('div', {
                className: cn('text-xs opacity-80', msg.startsWith('Failed') && 'text-red-300'),
                children: msg
              })
            : null
        ]
      })
    : null

  return jsxs('div', {
    className: cardCls,
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsx('span', {
            className: `h-2.5 w-2.5 rounded-full ${rig.online ? 'bg-emerald-500' : 'bg-zinc-500'}`,
            title: rig.online ? 'Online' : 'Offline'
          }),
          jsx('span', {
            className: 'text-sm font-semibold',
            children: rig.worker_name || `worker ${rig.worker_id}`
          }),
          rig.farm_name
            ? jsx('span', { className: 'text-xs opacity-60', children: rig.farm_name })
            : null,
          rig.paused ? jsx('span', { className: badgeWarn, children: 'PAUSED' }) : null
        ]
      }),
      jsxs('div', {
        className: 'flex flex-wrap items-baseline gap-x-4 gap-y-1',
        children: [
          jsx('span', {
            className: 'text-2xl font-semibold leading-none',
            children: rig.current_coin || '—'
          }),
          rig.version
            ? jsx('span', { className: 'text-xs opacity-60', children: `hiveswitch ${rig.version}` })
            : null
        ]
      }),
      !rig.reachable
        ? jsx('div', { className: 'text-[13px] text-red-300', children: 'switcher unreachable' })
        : null,
      decision
        ? jsx('div', { className: 'text-[13px] opacity-80', children: decision })
        : null,
      jsxs('div', {
        className: 'flex flex-wrap gap-x-4 gap-y-1 text-[13px] opacity-80',
        children: [
          rig.devfee_enabled === true
            ? jsx('span', { children: 'dev fee: on' })
            : rig.devfee_enabled === false
              ? jsx('span', { children: 'dev fee: off' })
              : null,
          poolUrl
            ? jsx('span', { className: 'opacity-70', children: poolUrl })
            : null
        ]
      }),
      controlsBlock
    ]
  })
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

function HiveSwitchPage() {
  const [tab, setTab] = useState('fleet')
  const [status, setStatus] = useState(null)
  const [summary, setSummary] = useState(null)
  const [rigs, setRigs] = useState([])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [updatedAt, setUpdatedAt] = useState(null)
  const [stale, setStale] = useState(false)
  const [settings, setSettings] = useState(null)
  const [tokenInput, setTokenInput] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsMsg, setSettingsMsg] = useState('')
  const timer = useRef(null)
  const loadReqRef = useRef(0)

  const load = useCallback(async (fresh) => {
    const reqId = ++loadReqRef.current
    const isLatest = () => loadReqRef.current === reqId
    try {
      const st = await rest('/status')
      if (!isLatest()) return
      setStatus(st)
      if (!st.configured) {
        // No token: the fleet call would only error. Stay graceful and
        // let the Fleet tab show the "add one in Settings" notice.
        setSummary(null)
        setRigs([])
        setError('')
        setStale(false)
        setUpdatedAt(null)
        return
      }
      const f = await rest(`/fleet${fresh ? '?fresh=1' : ''}`)
      if (!isLatest()) return
      setSummary(f.summary || null)
      setRigs(f.rigs || [])
      setUpdatedAt(new Date())
      setStale(false)
      setError('')
    } catch (e) {
      if (!isLatest()) return
      setError(friendlyError(e))
      // Any fleet already on screen is now old: keep showing it, but
      // mark it stale and keep its real updatedAt timestamp.
      setStale(true)
    } finally {
      if (isLatest()) setLoading(false)
    }
  }, [])

  useEffect(() => {
    load(false)
  }, [load])

  useEffect(() => {
    if (timer.current) clearInterval(timer.current)
    const secs = (status && status.poll_seconds) || 30
    if (status && status.configured) {
      timer.current = setInterval(() => load(false), secs * 1000)
    }
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [status, load])

  useEffect(() => {
    if (tab === 'settings') {
      setSettingsMsg('')
      rest('/settings')
        .then(d => setSettings(d))
        .catch(e => setSettingsMsg(`Failed: ${friendlyError(e)}`))
    }
  }, [tab])

  const saveSettings = async () => {
    if (!settings) return
    setSettingsBusy(true)
    setSettingsMsg('')
    try {
      const body = {
        poll_seconds: Number(settings.poll_seconds) || 30,
        allow_control: !!settings.allow_control
      }
      // Empty token field keeps the stored token: omit api_token entirely.
      if (tokenInput.trim()) body.api_token = tokenInput.trim()
      const saved = await post('/settings', body)
      setSettings(saved)
      setTokenInput('')
      setSettingsMsg('Settings saved.')
      try {
        host.notify({ kind: 'info', message: 'HiveSwitch settings saved' })
      } catch (_) {}
      load(true)
    } catch (e) {
      setSettingsMsg(`Failed: ${friendlyError(e)}`)
    } finally {
      setSettingsBusy(false)
    }
  }

  const configured = !!(status && status.configured)
  const allowControl = !!(status && status.allow_control)
  const rigsTotal = summary ? (summary.rigs_total || 0) : 0
  const switchesPending = summary ? (summary.switches_pending || 0) : 0

  const header = jsxs('div', {
    className: 'flex flex-wrap items-center gap-2',
    children: [
      jsx('span', {
        className: `h-2.5 w-2.5 rounded-full ${!status || !configured ? 'bg-zinc-500' : error ? 'bg-red-500' : 'bg-emerald-500'}`,
        title: !status || !configured ? 'Not configured' : error ? 'Connection error' : 'Connected'
      }),
      jsx('div', { className: 'mr-2 text-lg font-semibold', children: 'HiveSwitch' }),
      [['fleet', 'Fleet'], ['settings', 'Settings']].map(([t, label]) =>
        jsx('button', {
          key: t, type: 'button', role: 'tab', 'aria-selected': tab === t, className: tabCls(tab === t),
          onClick: () => setTab(t),
          children: label
        })
      ),
      jsx('span', { className: 'flex-1' }),
      updatedAt
        ? jsx('span', {
            className: stale ? 'text-xs text-amber-300' : 'text-xs opacity-50',
            title: updatedAt.toLocaleString(),
            children: stale
              ? `Updated ${updatedLabel(updatedAt)} \u2014 stale`
              : `Updated ${updatedLabel(updatedAt)}`
          })
        : null,
      jsx('button', {
        type: 'button', className: btnCls, disabled: refreshing || loading,
        onClick: async () => {
          setRefreshing(true)
          try { await load(true) } finally { setRefreshing(false) }
        },
        children: refreshing ? 'Refreshing…' : 'Refresh'
      })
    ]
  })

  let body
  if (tab === 'settings') {
    body = settings
      ? jsxs('div', {
          className: cardCls + ' max-w-xl',
          children: [
            jsx('div', { className: sectionTitleCls, children: 'Hive OS API access' }),
            jsxs('label', {
              htmlFor: 'hiveswitch-api-token', className: 'flex items-center gap-2 text-[13px] font-medium',
              children: [
                'Hive API token',
                settings.api_token_set ? jsx('span', { className: badgeOk, children: 'Token set' }) : null
              ]
            }),
            jsxs('div', {
              className: 'flex gap-2',
              children: [
                jsx('input', {
                  id: 'hiveswitch-api-token',
                  className: inputCls, type: showToken ? 'text' : 'password', value: tokenInput,
                  placeholder: settings.api_token_set
                    ? 'token set — paste a new one to replace'
                    : 'no token set — paste your Hive OS API token',
                  onChange: e => setTokenInput(e.target.value)
                }),
                jsx('button', {
                  type: 'button', className: btnCls, onClick: () => setShowToken(v => !v),
                  children: showToken ? 'Hide' : 'Show'
                })
              ]
            }),
            settings.api_token_set
              ? jsx('div', { className: 'text-xs opacity-60', children: 'A token is saved. Paste a new one only to replace it; leaving this field empty keeps the saved token.' })
              : null,
            jsx('label', { htmlFor: 'hiveswitch-poll-seconds', className: 'text-[13px] font-medium', children: 'Fleet refresh (seconds)' }),
            jsx('input', {
              id: 'hiveswitch-poll-seconds',
              className: inputCls, type: 'number', value: settings.poll_seconds,
              onChange: e => setSettings({ ...settings, poll_seconds: e.target.value })
            }),
            jsxs('label', {
              htmlFor: 'hiveswitch-allow-control',
              className: 'flex items-center gap-2 text-[13px]',
              children: [
                jsx('input', {
                  id: 'hiveswitch-allow-control',
                  type: 'checkbox', checked: !!settings.allow_control,
                  onChange: e => setSettings({ ...settings, allow_control: e.target.checked })
                }),
                'Allow control actions (pause, resume, switch, set)'
              ]
            }),
            jsx('div', {
              className: 'text-xs opacity-60',
              children:
                'Control actions are off by default. Turning this on lets the dashboard buttons change rig state — leave it off for read-only monitoring.'
            }),
            jsxs('div', {
              className: 'flex flex-wrap gap-2 pt-1',
              children: [
                jsx('button', { type: 'button', className: primaryBtnCls, disabled: settingsBusy, onClick: saveSettings, children: settingsBusy ? 'Saving…' : 'Save settings' })
              ]
            }),
            settingsMsg
              ? jsx('div', {
                  className: cn('text-[13px] opacity-80', settingsMsg.startsWith('Failed') && 'text-red-300', settingsMsg.startsWith('Settings saved') && 'text-emerald-300'),
                  children: settingsMsg
                })
              : null,
            jsx('div', {
              className: 'text-xs opacity-60',
              children: 'The token is stored in this plugin\u2019s own settings file (0600) and never shown back.'
            })
          ]
        })
      : jsx('div', { className: 'text-sm opacity-60', children: settingsMsg || 'Loading settings…' })
  } else if (loading && !status) {
    body = jsxs('div', {
      className: 'flex flex-col gap-3',
      children: [0, 1, 2].map(i =>
        jsx('div', {
          key: i, className: 'animate-pulse rounded-2xl bg-white/[0.04] p-4',
          children: jsxs('div', {
            className: 'flex flex-col gap-2',
            children: [
              jsx('div', { className: 'h-4 w-1/3 rounded bg-white/[0.08]' }),
              jsx('div', { className: 'h-3 w-2/3 rounded bg-white/[0.06]' })
            ]
          })
        })
      )
    })
  } else if (status && !status.configured) {
    body = jsxs('div', {
      className: cardCls,
      children: [
        jsx('div', { className: 'text-sm font-semibold', children: 'No API token yet' }),
        jsx('div', {
          className: 'text-[13px] opacity-80',
          children: 'No Hive OS API token set — add one in the Settings tab.'
        }),
        jsx('button', {
          type: 'button', className: primaryBtnCls,
          onClick: () => setTab('settings'),
          children: 'Open Settings'
        })
      ]
    })
  } else {
    body = jsxs('div', {
      className: 'flex flex-col gap-4',
      children: [
        jsxs('div', {
          className: 'grid grid-cols-2 gap-3 lg:grid-cols-4',
          children: [
            jsx(StatCard, { label: 'Switcher rigs', value: String(rigsTotal) }),
            jsx(StatCard, { label: 'Reachable', value: String(summary ? (summary.rigs_reachable || 0) : 0) }),
            jsx(StatCard, { label: 'Paused', value: String(summary ? (summary.paused_count || 0) : 0) }),
            switchesPending > 0
              ? jsx(StatCard, { label: 'Switches pending', value: String(switchesPending) })
              : null
          ]
        }),
        rigsTotal === 0 && !loading && summary
          ? jsx('div', {
              className: cardCls,
              children: jsx('div', {
                className: 'text-sm opacity-70',
                children: "No hiveswitch rigs yet — the switcher isn't running on any rig. It'll show up here once a flight sheet with hiveswitch is applied."
              })
            })
          : null,
        ...rigs.map(rig =>
          jsx(RigCard, {
            key: `${rig.farm_id}:${rig.worker_id}`,
            rig, controls: allowControl,
            onChanged: () => load(true)
          })
        )
      ]
    })
  }

  return jsxs('div', {
    className: pageCls,
    children: [
      header,
      error
        ? jsxs('div', {
            role: 'alert',
            className: 'flex flex-wrap items-center gap-2 rounded-xl bg-red-500/10 p-3 text-[13px] text-red-200',
            children: [
              jsx('span', { className: 'flex-1', children: error }),
              jsx('button', { type: 'button', className: btnCls, onClick: () => load(true), children: 'Retry' }),
              jsx('button', { type: 'button', className: btnCls, onClick: () => setError(''), children: 'Dismiss' })
            ]
          })
        : null,
      body
    ]
  })
}

export default {
  id: ID,
  name: 'HiveSwitch',
  register(ctx) {
    CTX = ctx
    try {
      ctx.register({
        id: 'page',
        area: ROUTES_AREA,
        data: { path: '/hiveswitch' },
        render: () => jsx(HiveSwitchPage, {})
      })
    } catch (e) {
      console.error('hermes-hiveswitch: page registration failed', e)
    }
    try {
      ctx.register({
        id: 'nav',
        area: SIDEBAR_NAV_AREA,
        data: { path: '/hiveswitch', label: 'HiveSwitch', codicon: 'server' }
      })
    } catch (e) {
      console.error('hermes-hiveswitch: nav registration failed', e)
    }
  }
}
