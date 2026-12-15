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
    return detail || 'Control is disabled — enable “Allow control actions” in the Settings tab first.'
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
  return 'Something went wrong talking to Hive OS. Try Refresh — if it keeps happening, check the Settings tab.'
}

function updatedLabel(date) {
  try {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })
  } catch (_) {
    return date.toLocaleTimeString()
  }
}

function fmtAgo(date, now) {
  if (!date) return ''
  const secs = Math.max(0, Math.round(((now || Date.now()) - date.getTime()) / 1000))
  if (secs < 5) return 'just now'
  if (secs < 60) return `${secs}s ago`
  const mins = Math.floor(secs / 60)
  if (mins < 60) return `${mins}m ago`
  const hrs = Math.floor(mins / 60)
  return `${hrs}h ago`
}

function fmtDecisionTime(ld, now) {
  if (!ld || !ld.ts) return null
  const ms = Number(ld.ts) * 1000
  if (!Number.isFinite(ms)) return null
  try {
    const d = new Date(ms)
    return `${fmtAgo(d, now)} · ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
  } catch (_) {
    return null
  }
}

function lastDecisionLine(rig) {
  const ld = rig && rig.last_decision
  if (!ld) return null
  const when = fmtDecisionTime(ld, Date.now())
  const text = ld.reason ? String(ld.reason) : ld.coin ? `Last decision: ${ld.coin}` : null
  if (!text) return null
  return when ? `${text} · ${when}` : text
}

function poolList(rig) {
  const pool = rig && rig.active_pool
  if (!pool) return []
  if (Array.isArray(pool)) return pool.filter(Boolean).map(String)
  return [String(pool)]
}

// ---------------------------------------------------------------------------
// Icons (inline SVG, currentColor)
// ---------------------------------------------------------------------------

const ICON_SHAPES = {
  swap: [
    ['path', { d: 'M7 4 3 8l4 4' }],
    ['path', { d: 'M3 8h14' }],
    ['path', { d: 'M17 20l4-4-4-4' }],
    ['path', { d: 'M21 16H7' }]
  ],
  chevron: [['path', { d: 'M9 6l6 6-6 6' }]],
  play: [['path', { d: 'M8 5v14l11-7z' }]],
  pause: [['path', { d: 'M9 5v14' }], ['path', { d: 'M15 5v14' }]],
  refresh: [
    ['path', { d: 'M21 12a9 9 0 1 1-2.64-6.36' }],
    ['path', { d: 'M21 3v6h-6' }]
  ],
  settings: [
    ['path', { d: 'M4 6h16' }],
    ['circle', { cx: 8, cy: 6, r: 2 }],
    ['path', { d: 'M4 12h16' }],
    ['circle', { cx: 16, cy: 12, r: 2 }],
    ['path', { d: 'M4 18h16' }],
    ['circle', { cx: 10, cy: 18, r: 2 }]
  ],
  search: [
    ['circle', { cx: 11, cy: 11, r: 7 }],
    ['path', { d: 'M21 21l-4.3-4.3' }]
  ],
  check: [['path', { d: 'M5 13l4 4L19 7' }]],
  x: [['path', { d: 'M6 6l12 12' }], ['path', { d: 'M18 6L6 18' }]],
  alert: [
    ['path', { d: 'M12 9v4' }],
    ['path', { d: 'M12 17h.01' }],
    ['path', { d: 'M10.29 3.86 2.09 18.06A2 2 0 0 0 3.8 21h16.4a2 2 0 0 0 1.71-2.94L13.71 3.86a2 2 0 0 0-3.42 0z' }]
  ],
  zap: [['path', { d: 'M13 2 3 14h7l-1 8 10-12h-7l1-8z' }]],
  server: [
    ['rect', { x: 3, y: 4, width: 18, height: 7, rx: 2 }],
    ['rect', { x: 3, y: 13, width: 18, height: 7, rx: 2 }],
    ['path', { d: 'M7 7.5h.01' }],
    ['path', { d: 'M7 16.5h.01' }]
  ],
  layers: [
    ['path', { d: 'M12 2l9 5-9 5-9-5 9-5z' }],
    ['path', { d: 'M3 12l9 5 9-5' }],
    ['path', { d: 'M3 17l9 5 9-5' }]
  ],
  clock: [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    ['path', { d: 'M12 7v5l3 2' }]
  ],
  coin: [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    ['path', { d: 'M12 7v10' }],
    ['path', { d: 'M9 9.5h4.2a2 2 0 0 1 0 4H9' }],
    ['path', { d: 'M9 14h5.5' }]
  ],
  shield: [
    ['path', { d: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3z' }],
    ['path', { d: 'M9 12l2 2 4-4' }]
  ],
  terminal: [
    ['rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }],
    ['path', { d: 'M7 10l2 2-2 2' }],
    ['path', { d: 'M12 14h4' }]
  ],
  info: [
    ['circle', { cx: 12, cy: 12, r: 9 }],
    ['path', { d: 'M12 11v5' }],
    ['path', { d: 'M12 8h.01' }]
  ]
}

function Icon({ name, className }) {
  const shapes = ICON_SHAPES[name] || []
  return jsxs('svg', {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    className,
    'aria-hidden': true,
    children: shapes.map(([tag, props], i) => jsx(tag, { ...props, key: i }))
  })
}

// ---------------------------------------------------------------------------
// Styles (same visual family as the other Hermes desktop plugins)
// ---------------------------------------------------------------------------

const pageCls = 'flex h-full flex-col gap-4 overflow-y-auto p-5'
const cardCls = 'flex flex-col gap-2.5 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4 shadow-sm'
const statCardCls = 'flex flex-col gap-1.5 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-4 shadow-sm transition'
const sectionTitleCls = 'text-[11px] font-semibold uppercase tracking-[0.14em] opacity-60'
const btnCls =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.05] px-3 py-1.5 text-[13px] font-medium transition hover:bg-white/[0.1] disabled:opacity-50'
const btnSmCls =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.05] px-2.5 py-1.5 text-[12px] font-medium transition hover:bg-white/[0.1] disabled:opacity-50'
const primaryBtnCls =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-indigo-500/85 px-3 py-1.5 text-[13px] font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50'
const dangerBtnCls =
  'inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-500/15 px-3 py-1.5 text-[13px] font-medium text-red-300 transition hover:bg-red-500/25 disabled:opacity-50'
const inputCls =
  'w-full rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-[13px] outline-none transition placeholder:opacity-40 focus:border-indigo-400/60 disabled:opacity-50'
const selectCls =
  'rounded-lg border border-white/[0.08] bg-white/[0.04] px-3 py-2 text-[13px] outline-none transition focus:border-indigo-400/60'
const cardRowCls = 'flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-white/[0.03] p-3 shadow-sm'
const tabCls = active =>
  cn(
    'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium transition',
    active ? 'bg-white/[0.12] text-white shadow-sm' : 'opacity-60 hover:bg-white/[0.05] hover:opacity-100'
  )
const badgeBase = 'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium'
const badgeOk = cn(badgeBase, 'bg-emerald-500/15 text-emerald-300')
const badgeOff = cn(badgeBase, 'bg-white/[0.07] opacity-70')
const badgeWarn = cn(badgeBase, 'bg-amber-500/15 text-amber-300')
const badgeBad = cn(badgeBase, 'bg-red-500/15 text-red-300')
const badgeInfo = cn(badgeBase, 'bg-indigo-500/15 text-indigo-300')
const chipCls = 'inline-flex items-center gap-1 rounded-md bg-white/[0.05] px-2 py-1 text-[11px] font-medium'

const ACCENTS = {
  emerald: { iconBg: 'bg-emerald-500/15 text-emerald-300', bar: 'bg-emerald-400' },
  sky: { iconBg: 'bg-sky-500/15 text-sky-300', bar: 'bg-sky-400' },
  violet: { iconBg: 'bg-violet-500/15 text-violet-300', bar: 'bg-violet-400' },
  indigo: { iconBg: 'bg-indigo-500/15 text-indigo-300', bar: 'bg-indigo-400' },
  amber: { iconBg: 'bg-amber-500/15 text-amber-300', bar: 'bg-amber-400' },
  red: { iconBg: 'bg-red-500/15 text-red-300', bar: 'bg-red-400' }
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

function StatCard({ label, value, sub, accent = 'indigo', icon = 'layers', onClick }) {
  const a = ACCENTS[accent] || ACCENTS.indigo
  const clickable = typeof onClick === 'function'
  const body = [
    jsxs('div', {
      className: 'flex items-center justify-between gap-2',
      children: [
        jsx('div', { className: sectionTitleCls, children: label }),
        jsx('span', { className: cn('flex h-7 w-7 items-center justify-center rounded-lg', a.iconBg), children: jsx(Icon, { name: icon, className: 'h-3.5 w-3.5' }) })
      ]
    }),
    jsx('div', { className: 'text-2xl font-semibold leading-none tracking-tight', children: value }),
    sub ? jsx('div', { className: 'truncate text-xs opacity-60', title: typeof sub === 'string' ? sub : undefined, children: sub }) : null
  ]
  if (clickable) {
    return jsxs('button', {
      type: 'button',
      onClick,
      className: cn(statCardCls, 'cursor-pointer text-left hover:border-white/[0.1] hover:bg-white/[0.045] focus:outline-none focus-visible:border-indigo-400/60'),
      children: body
    })
  }
  return jsxs('div', { className: statCardCls, children: body })
}

function HealthBar({ rigs }) {
  const total = rigs.length
  if (!total) return null
  const reachable = rigs.filter(r => r.reachable)
  const healthy = reachable.filter(r => !r.paused).length
  const paused = reachable.filter(r => r.paused).length
  const unreachable = total - reachable.length
  const pct = n => `${Math.round((n / total) * 100)}%`
  return jsxs('div', {
    className: cardCls,
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center justify-between gap-2',
        children: [
          jsx('div', { className: 'text-sm font-semibold', children: 'Fleet health' }),
          jsxs('div', {
            className: 'flex flex-wrap items-center gap-3 text-xs',
            children: [
              jsxs('span', { className: 'inline-flex items-center gap-1.5', children: [jsx('span', { className: 'h-2 w-2 rounded-full bg-emerald-400' }), `Healthy ${healthy}`] }),
              jsxs('span', { className: 'inline-flex items-center gap-1.5', children: [jsx('span', { className: 'h-2 w-2 rounded-full bg-amber-400' }), `Paused ${paused}`] }),
              jsxs('span', { className: 'inline-flex items-center gap-1.5', children: [jsx('span', { className: 'h-2 w-2 rounded-full bg-red-400' }), `Unreachable ${unreachable}`] })
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'flex h-2 w-full overflow-hidden rounded-full bg-white/[0.06]',
        children: [
          healthy ? jsx('div', { className: 'h-full bg-emerald-400/80 transition-all', style: { width: pct(healthy) } }) : null,
          paused ? jsx('div', { className: 'h-full bg-amber-400/80 transition-all', style: { width: pct(paused) } }) : null,
          unreachable ? jsx('div', { className: 'h-full bg-red-400/70 transition-all', style: { width: pct(unreachable) } }) : null
        ]
      })
    ]
  })
}

function EmptyState({ icon, title, hint, action }) {
  return jsxs('div', {
    className: cn(cardCls, 'items-center gap-3 px-6 py-10 text-center'),
    children: [
      jsx('span', {
        className: 'flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-400/90 to-indigo-500/90 text-white shadow-lg shadow-indigo-500/20',
        children: jsx(Icon, { name: icon || 'info', className: 'h-6 w-6' })
      }),
      jsx('div', { className: 'text-base font-semibold', children: title }),
      hint ? jsx('div', { className: 'max-w-lg text-[13px] opacity-70', children: hint }) : null,
      action || null
    ]
  })
}

// One rig card. Control buttons render only when allow_control is on, and
// every control action is two-step: the first click arms "Confirm ...?",
// the second click sends. Arming auto-expires after a few seconds.
function RigCard({ rig, controls, now, onChanged }) {
  const [expanded, setExpanded] = useState(false)
  const [showControls, setShowControls] = useState(false)
  const [details, setDetails] = useState(null)
  const [detailsErr, setDetailsErr] = useState('')
  const [detailsLoading, setDetailsLoading] = useState(false)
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

  const arm = what => {
    setArmed(what)
    if (armTimer.current) clearTimeout(armTimer.current)
    armTimer.current = setTimeout(() => setArmed(null), 4000)
  }

  const loadDetails = useCallback(async () => {
    setDetailsLoading(true)
    setDetailsErr('')
    try {
      const d = await rest(`/rig/${encodeURIComponent(rig.farm_id)}/${encodeURIComponent(rig.worker_id)}`)
      setDetails(d || null)
    } catch (e) {
      setDetailsErr(friendlyError(e))
    } finally {
      setDetailsLoading(false)
    }
  }, [rig.farm_id, rig.worker_id])

  const toggleDetails = async () => {
    const next = !expanded
    setExpanded(next)
    if (next && !details) await loadDetails()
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
      setMsg(action === 'pause' ? 'Pause sent.' : action === 'resume' ? 'Resume sent.' : action === 'switch' ? `Switch to ${extra && extra.coin ? extra.coin : ''} sent.` : 'Setting sent.')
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
  const pools = poolList(rig)
  const poolUrl = pools[0] || null
  const o = details && details.rig ? details.rig : null
  const overrides = o && o.overrides && typeof o.overrides === 'object' ? Object.entries(o.overrides) : []
  const banned = o && Array.isArray(o.banned) ? o.banned : []
  const detailCoins = o ? (o.coins_count || 0) : 0

  let accent = 'border-l-emerald-400/60'
  if (!rig.reachable) accent = 'border-l-red-400/70'
  else if (rig.paused) accent = 'border-l-amber-400/70'
  else if (!rig.online) accent = 'border-l-zinc-500/50 opacity-80'

  const controlsBlock = controls && rig.reachable && showControls
    ? jsxs('div', {
        className: 'flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-black/10 p-3',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-2',
            children: [
              jsx(Icon, { name: 'shield', className: 'h-3.5 w-3.5 opacity-60' }),
              jsx('span', { className: sectionTitleCls, children: 'Controls' }),
              jsx('span', { className: cn(badgeWarn, 'ml-auto'), children: 'two-step confirm' })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap items-center gap-2',
            children: [
              jsx('button', {
                type: 'button',
                className: armed === pauseAction ? dangerBtnCls : btnCls,
                disabled: busy,
                onClick: () => runControl(pauseAction, {}),
                children: [
                  jsx(Icon, { name: rig.paused ? 'play' : 'pause', className: 'h-3.5 w-3.5' }),
                  armed === pauseAction ? `Confirm ${pauseAction}?` : pauseLabel
                ]
              }),
              jsx('span', { className: 'flex-1' }),
              jsx(Icon, { name: 'terminal', className: 'h-4 w-4 opacity-40' })
            ]
          }),
          jsxs('div', {
            className: 'flex flex-wrap gap-2',
            children: [
              jsx('input', {
                className: inputCls + ' min-w-[120px] flex-1', type: 'text', value: coin,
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
                className: inputCls + ' min-w-[110px] flex-1', type: 'text', value: keyArg,
                'aria-label': `Setting key for ${rig.worker_name || rig.worker_id}`,
                placeholder: 'Key',
                onChange: e => { setKeyArg(e.target.value); setArmed(null) }
              }),
              jsx('input', {
                className: inputCls + ' min-w-[110px] flex-1', type: 'text', value: valueArg,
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
                className: cn('text-xs', msg.startsWith('Failed') ? 'text-red-300' : 'text-emerald-300'),
                children: msg
              })
            : null
        ]
      })
    : null

  const detailsBlock = expanded
    ? jsxs('div', {
        className: 'flex flex-col gap-2.5 rounded-xl border border-white/[0.06] bg-black/10 p-3',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-2',
            children: [
              jsxs('div', {
                className: 'flex items-center gap-1.5',
                children: [
                  jsx(Icon, { name: 'info', className: 'h-3.5 w-3.5 opacity-60' }),
                  jsx('span', { className: sectionTitleCls, children: 'Switcher details' })
                ]
              }),
              jsx('span', { className: 'flex-1' }),
              jsx('button', {
                type: 'button', className: btnSmCls, disabled: detailsLoading,
                onClick: loadDetails,
                children: [
                  jsx(Icon, { name: 'refresh', className: cn('h-3 w-3', detailsLoading && 'animate-spin') }),
                  'Reload'
                ]
              })
            ]
          }),
          detailsErr
            ? jsxs('div', {
                className: 'flex flex-wrap items-center gap-2 text-[13px] text-red-300',
                children: [
                  jsx(Icon, { name: 'alert', className: 'h-4 w-4 shrink-0' }),
                  jsx('span', { className: 'flex-1', children: detailsErr }),
                  jsx('button', { type: 'button', className: btnSmCls, onClick: loadDetails, children: 'Retry' })
                ]
              })
            : null,
          detailsLoading && !details
            ? jsxs('div', {
                className: 'flex flex-col gap-2',
                children: [0, 1].map(i => jsx('div', { key: i, className: 'h-3 rounded bg-white/[0.06]', style: { width: i ? '60%' : '80%' } }))
              })
            : null,
          o && !detailsErr
            ? jsxs('div', {
                className: 'flex flex-col gap-2',
                children: [
                  jsxs('div', {
                    className: 'flex flex-wrap gap-1.5',
                    children: [
                      o.version ? jsx('span', { className: cn(chipCls, 'font-mono'), children: `v${o.version}` }) : null,
                      jsx('span', { className: chipCls, children: `coins tracked: ${detailCoins}` }),
                      o.devfee_enabled === true ? jsx('span', { className: cn(badgeOk), children: 'dev fee on' }) : o.devfee_enabled === false ? jsx('span', { className: cn(badgeOff), children: 'dev fee off' }) : null,
                      o.last_decision && o.last_decision.coin ? jsx('span', { className: cn(badgeInfo), children: `last ${o.last_decision.coin}` }) : null
                    ]
                  }),
                  (pools.length > 1 || (o.active_pool && Array.isArray(o.active_pool) && o.active_pool.length > 1))
                    ? jsxs('div', {
                        className: 'flex flex-col gap-1 text-xs',
                        children: [
                          jsx('div', { className: sectionTitleCls, children: 'Pools / failover' }),
                          ...(Array.isArray(o.active_pool) ? o.active_pool : pools).filter(Boolean).map((p, i) =>
                            jsx('div', { className: 'truncate font-mono text-[11px] opacity-75', title: String(p), children: `${i + 1}. ${p}` })
                          )
                        ]
                      })
                    : null,
                  overrides.length
                    ? jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx('div', { className: sectionTitleCls, children: 'Overrides' }),
                          jsxs('div', {
                            className: 'flex flex-wrap gap-1.5',
                            children: overrides.map(([k, v]) => jsx('span', { key: k, className: cn(chipCls, 'font-mono'), children: `${k}=${v}` }))
                          })
                        ]
                      })
                    : null,
                  banned.length
                    ? jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx('div', { className: sectionTitleCls, children: 'Banned coins' }),
                          jsxs('div', {
                            className: 'flex flex-wrap gap-1.5',
                            children: banned.map((b, i) => jsx('span', { key: i, className: badgeBad, children: String(b) }))
                          })
                        ]
                      })
                    : null,
                  details && details.profit
                    ? jsxs('div', {
                        className: 'flex flex-col gap-1',
                        children: [
                          jsx('div', { className: sectionTitleCls, children: 'Profit ranking' }),
                          jsx('pre', {
                            className: 'max-h-56 overflow-auto whitespace-pre-wrap rounded-lg bg-black/25 p-2.5 font-mono text-[11px] leading-relaxed opacity-85',
                            children: String(details.profit)
                          })
                        ]
                      })
                    : null
                ]
              })
            : !detailsLoading && !detailsErr
              ? jsx('div', { className: 'text-[13px] opacity-60', children: 'No extra switcher details reported.' })
              : null
        ]
      })
    : null

  return jsxs('div', {
    className: cn(cardCls, 'gap-3 border-l-2 hover:border-white/[0.1] hover:bg-white/[0.04]', accent),
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsxs('div', {
            className: 'flex min-w-0 items-center gap-2',
            children: [
              jsxs('span', {
                className: cn('inline-flex items-center gap-1.5', rig.online ? 'text-emerald-300' : 'text-zinc-400'),
                title: rig.online ? 'Worker online' : 'Worker offline',
                children: [
                  jsx('span', { className: cn('h-1.5 w-1.5 rounded-full', rig.online ? 'bg-emerald-400' : 'bg-zinc-400', rig.online && 'shadow-[0_0_0_3px_rgba(52,211,153,0.12)]') }),
                  jsx('span', { className: 'text-sm font-semibold text-white', children: rig.worker_name || `worker ${rig.worker_id}` })
                ]
              }),
              rig.farm_name
                ? jsx('span', { className: 'truncate text-xs opacity-55', children: rig.farm_name })
                : null
            ]
          }),
          jsxs('div', {
            className: 'ml-auto flex flex-wrap items-center gap-1.5',
            children: [
              rig.paused ? jsx('span', { className: badgeWarn, children: 'PAUSED' }) : null,
              !rig.reachable ? jsx('span', { className: badgeBad, children: 'UNREACHABLE' }) : null,
              rig.version ? jsx('span', { className: cn(chipCls, 'font-mono'), children: `v${rig.version}` }) : null
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'flex flex-wrap items-end gap-x-4 gap-y-1.5',
        children: [
          jsxs('div', {
            className: 'flex items-baseline gap-2',
            children: [
              jsx('span', { className: 'text-3xl font-semibold leading-none tracking-tight', children: rig.current_coin || '—' }),
              rig.devfee_enabled === true
                ? jsx('span', { className: badgeOff, children: 'dev fee on' })
                : rig.devfee_enabled === false
                  ? jsx('span', { className: badgeOff, children: 'dev fee off' })
                  : null
            ]
          }),
          jsx('span', { className: 'text-xs opacity-50', children: rig.reachable ? 'mining now' : (rig.online ? 'switcher unreachable' : 'worker offline') })
        ]
      }),
      !rig.reachable
        ? jsxs('div', {
            className: 'flex items-center gap-1.5 text-[13px] text-red-300',
            children: [
              jsx(Icon, { name: 'alert', className: 'h-3.5 w-3.5 shrink-0' }),
              jsx('span', { children: rig.online ? 'Switcher status unreachable — is hiveswitch running on this rig?' : 'Worker is offline; no switcher status.' })
            ]
          })
        : null,
      decision
        ? jsxs('div', {
            className: 'flex items-start gap-1.5 text-[13px] opacity-80',
            children: [
              jsx(Icon, { name: 'clock', className: 'mt-0.5 h-3.5 w-3.5 shrink-0 opacity-50' }),
              jsx('span', { children: decision })
            ]
          })
        : null,
      poolUrl
        ? jsxs('div', {
            className: 'flex flex-wrap items-center gap-1.5 text-xs',
            children: [
              jsx(Icon, { name: 'layers', className: 'h-3.5 w-3.5 opacity-45' }),
              jsx('span', { className: 'truncate font-mono text-[11px] opacity-65', title: poolUrl, children: poolUrl }),
              pools.length > 1 ? jsx('span', { className: badgeOff, children: `+${pools.length - 1} failover` }) : null
            ]
          })
        : null,
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-2',
        children: [
          jsxs('button', {
            type: 'button',
            className: cn(
              'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
              expanded ? 'bg-white/[0.09] text-white' : 'opacity-65 hover:bg-white/[0.06] hover:opacity-100'
            ),
            'aria-expanded': expanded,
            onClick: toggleDetails,
            children: [
              jsx(Icon, { name: 'chevron', className: cn('h-3.5 w-3.5 transition-transform', expanded && 'rotate-90') }),
              expanded ? 'Hide details' : 'Details'
            ]
          }),
          controls && rig.reachable
            ? jsxs('button', {
                type: 'button',
                className: cn(
                  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition',
                  showControls ? 'bg-white/[0.09] text-white' : 'opacity-65 hover:bg-white/[0.06] hover:opacity-100'
                ),
                'aria-expanded': showControls,
                onClick: () => setShowControls(v => !v),
                children: [
                  jsx(Icon, { name: 'shield', className: 'h-3.5 w-3.5' }),
                  showControls ? 'Hide controls' : 'Controls'
                ]
              })
            : null
        ]
      }),
      detailsBlock,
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
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [stale, setStale] = useState(false)
  const [settings, setSettings] = useState(null)
  const [tokenInput, setTokenInput] = useState('')
  const [showToken, setShowToken] = useState(false)
  const [settingsBusy, setSettingsBusy] = useState(false)
  const [settingsMsg, setSettingsMsg] = useState('')
  const [clearArm, setClearArm] = useState(false)
  const [search, setSearch] = useState('')
  const [filterStatus, setFilterStatus] = useState('all')
  const [sortBy, setSortBy] = useState('status')
  const timer = useRef(null)
  const clearTimer = useRef(null)
  const loadReqRef = useRef(0)

  const load = useCallback(async fresh => {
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
      setNowTick(Date.now())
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
    const t = setInterval(() => setNowTick(Date.now()), 15000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    if (timer.current) clearInterval(timer.current)
    const secs = (status && status.poll_seconds) || 30
    if (status && status.configured && status.auto_refresh !== false) {
      timer.current = setInterval(() => load(false), secs * 1000)
    }
    return () => {
      if (timer.current) clearInterval(timer.current)
    }
  }, [status, load])

  useEffect(() => {
    if (tab === 'settings') {
      setSettingsMsg('')
      setClearArm(false)
      rest('/settings')
        .then(d => setSettings(d))
        .catch(e => setSettingsMsg(`Failed: ${friendlyError(e)}`))
    }
  }, [tab])

  useEffect(() => () => {
    if (clearTimer.current) clearTimeout(clearTimer.current)
  }, [])

  const saveSettings = async () => {
    if (!settings) return
    setSettingsBusy(true)
    setSettingsMsg('')
    try {
      const body = {
        poll_seconds: Number(settings.poll_seconds) || 30,
        auto_refresh: !!settings.auto_refresh,
        allow_control: !!settings.allow_control
      }
      if (settings.custom_api_base_allowed) body.api_base = settings.api_base || ''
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

  const clearToken = async () => {
    if (!clearArm) {
      setClearArm(true)
      if (clearTimer.current) clearTimeout(clearTimer.current)
      clearTimer.current = setTimeout(() => setClearArm(false), 4000)
      return
    }
    if (clearTimer.current) clearTimeout(clearTimer.current)
    setClearArm(false)
    setSettingsBusy(true)
    setSettingsMsg('')
    try {
      const saved = await post('/settings', { api_token: '__clear__' })
      setSettings(saved)
      setTokenInput('')
      setSettingsMsg('Token cleared.')
      load(false)
    } catch (e) {
      setSettingsMsg(`Failed: ${friendlyError(e)}`)
    } finally {
      setSettingsBusy(false)
    }
  }

  const configured = !!(status && status.configured)
  const allowControl = !!(status && status.allow_control)
  const rigsTotal = summary ? (summary.rigs_total || 0) : 0
  const rigsReachable = summary ? (summary.rigs_reachable || 0) : 0
  const pausedCount = summary ? (summary.paused_count || 0) : 0
  const switchesPending = summary ? (summary.switches_pending || 0) : 0
  const miningNow = (summary && summary.mining_now) || {}

  const connState = !status || !configured
    ? { label: 'Not configured', dot: 'bg-zinc-400', cls: 'bg-white/[0.06] text-zinc-300' }
    : error
      ? { label: 'Connection error', dot: 'bg-red-400', cls: 'bg-red-500/10 text-red-300' }
      : { label: 'Live', dot: 'bg-emerald-400', cls: 'bg-emerald-500/10 text-emerald-300' }

  const tabs = [
    { id: 'fleet', label: 'Fleet', icon: 'server', count: summary && summary.rigs_total ? summary.rigs_total : null },
    { id: 'settings', label: 'Settings', icon: 'settings' }
  ]

  const filteredRigs = rigs
    .filter(r => {
      const hay = `${r.worker_name || ''} ${r.farm_name || ''} ${r.current_coin || ''}`.toLowerCase()
      if (search.trim() && !hay.includes(search.trim().toLowerCase())) return false
      if (filterStatus === 'reachable' && !r.reachable) return false
      if (filterStatus === 'unreachable' && r.reachable) return false
      if (filterStatus === 'paused' && !r.paused) return false
      if (filterStatus === 'online' && !r.online) return false
      return true
    })
    .sort((a, b) => {
      const rank = r => (r.reachable ? (r.paused ? 1 : 2) : 0)
      if (sortBy === 'name') return String(a.worker_name || '').localeCompare(String(b.worker_name || ''))
      if (sortBy === 'coin') return String(a.current_coin || '~').localeCompare(String(b.current_coin || '~'))
      if (sortBy === 'farm') return String(a.farm_name || '').localeCompare(String(b.farm_name || '')) || String(a.worker_name || '').localeCompare(String(b.worker_name || ''))
      return rank(a) - rank(b) || String(a.worker_name || '').localeCompare(String(b.worker_name || ''))
    })

  const header = jsxs('div', {
    className: 'relative shrink-0 overflow-hidden rounded-2xl border border-white/[0.07] bg-gradient-to-br from-violet-500/[0.16] via-white/[0.04] to-sky-500/[0.09] p-4',
    children: [
      jsxs('div', {
        className: 'flex flex-wrap items-center gap-3',
        children: [
          jsxs('div', {
            className: 'flex items-center gap-3',
            children: [
              jsx('span', {
                className: 'flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-violet-400/90 to-indigo-500/90 text-white shadow-lg shadow-indigo-500/20',
                children: jsx(Icon, { name: 'swap', className: 'h-5 w-5' })
              }),
              jsxs('div', {
                className: 'flex flex-col',
                children: [
                  jsx('span', { className: 'text-base font-semibold leading-tight', children: 'HiveSwitch' }),
                  jsx('span', { className: 'text-[10px] font-medium uppercase tracking-[0.18em] opacity-50', children: 'Profit-switching fleet' })
                ]
              })
            ]
          }),
          jsxs('span', {
            className: cn('inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium', connState.cls),
            children: [
              jsx('span', { className: cn('h-1.5 w-1.5 rounded-full', connState.dot, (configured && !error) && 'animate-pulse') }),
              connState.label
            ]
          }),
          jsx('span', { className: 'flex-1' }),
          updatedAt
            ? jsx('span', {
                className: stale ? 'text-xs text-amber-300' : 'text-xs opacity-50',
                title: updatedAt.toLocaleString(),
                children: stale ? `Updated ${fmtAgo(updatedAt, nowTick)} — stale` : `Updated ${updatedLabel(updatedAt)}`
              })
            : null,
          jsx('button', {
            type: 'button', className: btnCls, disabled: refreshing || loading,
            onClick: async () => {
              setRefreshing(true)
              try { await load(true) } finally { setRefreshing(false) }
            },
            title: 'Force a fresh hiveswitch read from every rig',
            children: [
              jsx(Icon, { name: 'refresh', className: cn('h-3.5 w-3.5', (refreshing || loading) && 'animate-spin') }),
              refreshing ? 'Refreshing…' : 'Refresh'
            ]
          })
        ]
      }),
      jsxs('div', {
        className: 'mt-3 flex flex-wrap items-center gap-1 rounded-xl bg-black/10 p-1',
        role: 'tablist',
        'aria-label': 'HiveSwitch sections',
        children: tabs.map(t =>
          jsxs('button', {
            key: t.id, type: 'button', role: 'tab', 'aria-selected': tab === t.id,
            className: cn(tabCls(tab === t.id), 'gap-2'),
            onClick: () => setTab(t.id),
            children: [
              jsx(Icon, { name: t.icon, className: 'h-3.5 w-3.5 opacity-70' }),
              t.label,
              t.count ? jsx('span', { className: 'rounded-md bg-white/[0.08] px-1.5 py-0.5 text-[10px] font-semibold tabular-nums', children: String(t.count) }) : null
            ]
          })
        )
      })
    ]
  })

  let body
  if (tab === 'settings') {
    body = settings
      ? jsxs('div', {
          className: 'flex max-w-xl flex-col gap-4',
          children: [
            jsxs('div', {
              className: cardCls,
              children: [
                jsxs('div', {
                  className: 'flex items-center gap-2',
                  children: [
                    jsx('span', { className: 'flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-300', children: jsx(Icon, { name: 'shield', className: 'h-3.5 w-3.5' }) }),
                    jsx('div', { className: sectionTitleCls, children: 'Hive OS API access' })
                  ]
                }),
                jsxs('label', {
                  htmlFor: 'hiveswitch-api-token', className: 'flex items-center gap-2 text-[13px] font-medium',
                  children: [
                    'Hive OS API token',
                    settings.api_token_set
                      ? jsxs('span', { className: badgeOk, children: [jsx(Icon, { name: 'check', className: 'h-3 w-3' }), 'Token set'] })
                      : jsx('span', { className: badgeOff, children: 'No token' })
                  ]
                }),
                jsxs('div', {
                  className: 'flex flex-wrap gap-2',
                  children: [
                    jsx('input', {
                      id: 'hiveswitch-api-token',
                      className: inputCls + ' min-w-[200px] flex-1', type: showToken ? 'text' : 'password', value: tokenInput,
                      placeholder: settings.api_token_set
                        ? 'Token set — paste a new one to replace'
                        : 'Paste your Hive OS API token',
                      autoComplete: 'off',
                      onChange: e => setTokenInput(e.target.value)
                    }),
                    jsx('button', {
                      type: 'button', className: btnCls, onClick: () => setShowToken(v => !v),
                      children: showToken ? 'Hide' : 'Show'
                    })
                  ]
                }),
                settings.api_token_set
                  ? jsxs('div', {
                      className: 'flex flex-wrap items-center gap-2 text-xs opacity-60',
                      children: [
                        jsx('span', { className: 'flex-1', children: 'A token is saved. Paste a new one only to replace it; leaving this field empty keeps the saved token.' }),
                        jsx('button', {
                          type: 'button',
                          className: clearArm ? dangerBtnCls : cn(btnSmCls, 'text-red-300'),
                          disabled: settingsBusy,
                          onClick: clearToken,
                          children: [
                            jsx(Icon, { name: 'x', className: 'h-3 w-3' }),
                            clearArm ? 'Confirm clear token?' : 'Clear token'
                          ]
                        })
                      ]
                    })
                  : null,
                jsxs('div', {
                  className: 'flex flex-col gap-1 border-t border-white/[0.06] pt-3',
                  children: [
                    jsxs('label', {
                      htmlFor: 'hiveswitch-api-base', className: 'flex items-center gap-2 text-[13px] font-medium',
                      children: [
                        'API base URL',
                        settings.custom_api_base_allowed
                          ? jsx('span', { className: badgeWarn, children: 'custom base enabled' })
                          : jsx('span', { className: badgeOff, children: 'locked' })
                      ]
                    }),
                    jsx('input', {
                      id: 'hiveswitch-api-base',
                      className: cn(inputCls, 'font-mono text-xs'),
                      type: 'text',
                      value: settings.api_base || '',
                      disabled: !settings.custom_api_base_allowed,
                      onChange: e => setSettings({ ...settings, api_base: e.target.value })
                    }),
                    jsx('div', {
                      className: 'text-xs opacity-60',
                      children: settings.custom_api_base_allowed
                        ? 'Custom API base is enabled by HIVEOS_ALLOW_CUSTOM_API_BASE=1. Only point this at a trusted https endpoint.'
                        : 'Locked to https://api2.hiveos.farm/api/v2. Set HIVEOS_ALLOW_CUSTOM_API_BASE=1 in the environment only for a trusted custom endpoint.'
                    })
                  ]
                }),
                jsx('div', {
                  className: 'text-xs opacity-60',
                  children: 'The token is stored only in this plugin’s own settings file (0600) and is never shown back.'
                })
              ]
            }),
            jsxs('div', {
              className: cardCls,
              children: [
                jsxs('div', {
                  className: 'flex items-center gap-2',
                  children: [
                    jsx('span', { className: 'flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-300', children: jsx(Icon, { name: 'clock', className: 'h-3.5 w-3.5' }) }),
                    jsx('div', { className: sectionTitleCls, children: 'Refresh & control' })
                  ]
                }),
                jsx('label', { htmlFor: 'hiveswitch-poll-seconds', className: 'text-[13px] font-medium', children: 'Fleet refresh interval (seconds)' }),
                jsx('input', {
                  id: 'hiveswitch-poll-seconds',
                  className: inputCls, type: 'number', min: 5, max: 60, step: 1, value: settings.poll_seconds,
                  onChange: e => setSettings({ ...settings, poll_seconds: e.target.value })
                }),
                jsxs('label', {
                  htmlFor: 'hiveswitch-auto-refresh',
                  className: 'mt-1 flex cursor-pointer items-center gap-2 text-[13px]',
                  children: [
                    jsx('input', {
                      id: 'hiveswitch-auto-refresh',
                      type: 'checkbox', checked: settings.auto_refresh !== false,
                      onChange: e => setSettings({ ...settings, auto_refresh: e.target.checked })
                    }),
                    'Auto-refresh fleet in the background'
                  ]
                }),
                jsx('div', {
                  className: 'text-xs opacity-60',
                  children: 'When off, fleet data only updates when you press Refresh.'
                }),
                jsxs('div', {
                  className: 'mt-2 flex flex-col gap-1 rounded-xl border border-amber-500/15 bg-amber-500/[0.06] p-3',
                  children: [
                    jsxs('label', {
                      htmlFor: 'hiveswitch-allow-control',
                      className: 'flex cursor-pointer items-center gap-2 text-[13px] font-medium',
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
                      className: 'text-xs opacity-65',
                      children: 'Control actions are off by default. Turning this on lets the dashboard buttons and agent tools run hiveswitch commands via Hive OS exec. Leave it off for read-only monitoring.'
                    })
                  ]
                })
              ]
            }),
            jsxs('div', {
              className: 'flex flex-wrap items-center gap-2',
              children: [
                jsx('button', {
                  type: 'button', className: primaryBtnCls, disabled: settingsBusy, onClick: saveSettings,
                  children: [
                    jsx(Icon, { name: 'check', className: 'h-3.5 w-3.5' }),
                    settingsBusy ? 'Saving…' : 'Save settings'
                  ]
                }),
                jsx('button', {
                  type: 'button', className: btnCls, disabled: refreshing || loading,
                  onClick: async () => {
                    setRefreshing(true)
                    try { await load(true) } finally { setRefreshing(false) }
                  },
                  children: [
                    jsx(Icon, { name: 'refresh', className: cn('h-3.5 w-3.5', (refreshing || loading) && 'animate-spin') }),
                    'Refresh fleet'
                  ]
                })
              ]
            }),
            settingsMsg
              ? jsx('div', {
                  className: cn('text-[13px]', settingsMsg.startsWith('Failed') ? 'text-red-300' : settingsMsg.startsWith('Settings saved') || settingsMsg.startsWith('Token cleared') ? 'text-emerald-300' : 'opacity-80'),
                  children: settingsMsg
                })
              : null
          ]
        })
      : jsx('div', { className: 'text-sm opacity-60', children: settingsMsg || 'Loading settings…' })
  } else if (loading && !status) {
    body = jsxs('div', {
      className: 'flex flex-col gap-4',
      children: [
        jsx('div', {
          className: 'grid grid-cols-2 gap-3 lg:grid-cols-5',
          children: [0, 1, 2, 3, 4].map(i =>
            jsxs('div', {
              key: i, className: 'animate-pulse rounded-2xl border border-white/[0.05] bg-white/[0.03] p-4',
              children: [
                jsx('div', { className: 'mb-3 h-3 w-1/3 rounded bg-white/[0.08]' }),
                jsx('div', { className: 'h-6 w-2/3 rounded bg-white/[0.07]' })
              ]
            })
          )
        }),
        [0, 1, 2].map(i =>
          jsxs('div', {
            key: i, className: 'animate-pulse rounded-2xl border border-white/[0.05] bg-white/[0.03] p-4',
            children: [
              jsx('div', { className: 'mb-2 h-4 w-1/3 rounded bg-white/[0.08]' }),
              jsx('div', { className: 'mb-2 h-3 w-2/3 rounded bg-white/[0.06]' }),
              jsx('div', { className: 'h-3 w-1/2 rounded bg-white/[0.06]' })
            ]
          })
        )
      ]
    })
  } else if (status && !status.configured) {
    body = jsx(EmptyState, {
      icon: 'shield',
      title: 'Connect HiveSwitch to Hive OS',
      hint: 'Add a Hive OS API token to read each rig’s switcher status. The token is stored in this plugin’s own settings file and never shown back.',
      action: jsxs('button', {
        type: 'button', className: primaryBtnCls, onClick: () => setTab('settings'),
        children: [jsx(Icon, { name: 'settings', className: 'h-3.5 w-3.5' }), 'Open Settings']
      })
    })
  } else {
    const clearFilters = () => { setSearch(''); setFilterStatus('all') }
    const hasFilters = search.trim() || filterStatus !== 'all'
    body = jsxs('div', {
      className: 'flex flex-col gap-4',
      children: [
        jsx('div', {
          className: 'grid grid-cols-2 gap-3 lg:grid-cols-5',
          children: [
            jsx(StatCard, {
              label: 'Switcher rigs', value: String(rigsTotal), accent: 'indigo', icon: 'server',
              sub: rigsTotal ? `${rigs.length} currently reported` : undefined
            }),
            jsx(StatCard, {
              label: 'Reachable', value: String(rigsReachable), accent: 'emerald', icon: 'zap',
              sub: rigsTotal ? `${Math.round((rigsReachable / Math.max(1, rigsTotal)) * 100)}% of switcher rigs` : undefined,
              onClick: () => { setFilterStatus('reachable'); setTab('fleet') }
            }),
            jsx(StatCard, {
              label: 'Paused', value: String(pausedCount), accent: pausedCount ? 'amber' : 'emerald', icon: 'pause',
              sub: pausedCount ? 'switcher paused' : 'none paused',
              onClick: () => { setFilterStatus('paused'); setTab('fleet') }
            }),
            jsx(StatCard, {
              label: 'Switches pending', value: String(switchesPending), accent: switchesPending ? 'amber' : 'sky', icon: 'swap',
              sub: switchesPending ? 'decision differs from current coin' : 'all caught up'
            }),
            jsx(StatCard, {
              label: 'Coins mining now', value: String(Object.keys(miningNow).length), accent: 'violet', icon: 'coin',
              sub: Object.keys(miningNow).length ? Object.entries(miningNow).map(([c, n]) => `${c}×${n}`).slice(0, 3).join(', ') : 'no coin reported'
            })
          ]
        }),
        jsx(HealthBar, { rigs }),
        Object.keys(miningNow).length
          ? jsxs('div', {
              className: cardRowCls,
              children: [
                jsx(Icon, { name: 'coin', className: 'h-4 w-4 opacity-50' }),
                jsx('div', { className: sectionTitleCls, children: 'Mining now' }),
                ...Object.entries(miningNow).sort((a, b) => String(a[0]).localeCompare(String(b[0]))).map(([coinName, n]) =>
                  jsxs('span', {
                    key: coinName,
                    className: cn(badgeInfo, 'gap-1.5 py-1'),
                    children: [
                      jsx('span', { className: 'font-semibold', children: coinName }),
                      jsx('span', { className: 'rounded bg-indigo-400/20 px-1 text-[10px] tabular-nums', children: `×${n}` })
                    ]
                  })
                )
              ]
            })
          : null,
        rigsTotal === 0 && !loading && summary
          ? jsx(EmptyState, {
              icon: 'swap',
              title: 'No hiveswitch rigs detected yet',
              hint: 'Rigs appear here once a flight sheet with a hiveswitch miner is applied and the switcher is running.'
            })
          : null,
        rigs.length > 0
          ? jsxs('div', {
              className: cn(cardCls, 'gap-3 p-3'),
              children: [
                jsxs('div', {
                  className: 'flex flex-wrap items-center gap-2',
                  children: [
                    jsxs('div', {
                      className: 'relative min-w-[180px] flex-1',
                      children: [
                        jsx(Icon, { name: 'search', className: 'pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-40' }),
                        jsx('input', {
                          className: inputCls + ' pl-8', type: 'text', value: search,
                          placeholder: 'Filter rigs by name, farm, or coin…', 'aria-label': 'Search rigs',
                          onChange: e => setSearch(e.target.value)
                        })
                      ]
                    }),
                    jsxs('select', {
                      className: selectCls, value: filterStatus, 'aria-label': 'Filter rigs by status',
                      onChange: e => setFilterStatus(e.target.value),
                      children: [
                        jsx('option', { value: 'all', children: 'All rigs' }),
                        jsx('option', { value: 'reachable', children: 'Reachable' }),
                        jsx('option', { value: 'paused', children: 'Paused' }),
                        jsx('option', { value: 'unreachable', children: 'Unreachable' }),
                        jsx('option', { value: 'online', children: 'Online' })
                      ]
                    }),
                    jsxs('select', {
                      className: selectCls, value: sortBy, 'aria-label': 'Sort rigs',
                      onChange: e => setSortBy(e.target.value),
                      children: [
                        jsx('option', { value: 'status', children: 'Sort: Status' }),
                        jsx('option', { value: 'name', children: 'Sort: Name' }),
                        jsx('option', { value: 'coin', children: 'Sort: Coin' }),
                        jsx('option', { value: 'farm', children: 'Sort: Farm' })
                      ]
                    }),
                    hasFilters
                      ? jsx('button', {
                          type: 'button', className: btnSmCls, onClick: clearFilters,
                          children: 'Clear filters'
                        })
                      : null
                  ]
                }),
                jsx('div', {
                  className: 'text-xs opacity-55',
                  children: `Showing ${filteredRigs.length} of ${rigs.length} switcher rig${rigs.length === 1 ? '' : 's'}${allowControl ? ' · control enabled' : ' · read-only'}`
                })
              ]
            })
          : null,
        ...(rigs.length
          ? (filteredRigs.length
              ? filteredRigs.map(rig =>
                  jsx(RigCard, {
                    key: `${rig.farm_id}:${rig.worker_id}`,
                    rig, controls: allowControl, now: nowTick,
                    onChanged: () => load(true)
                  })
                )
              : [jsx(EmptyState, {
                  key: 'none', icon: 'search',
                  title: 'No rigs match this filter',
                  hint: 'Try clearing the search or status filter.',
                  action: jsx('button', { type: 'button', className: btnCls, onClick: clearFilters, children: 'Clear filters' })
                })])
          : [])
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
            className: 'flex shrink-0 flex-wrap items-center gap-2 rounded-xl border border-red-500/20 bg-red-500/10 p-3 text-[13px] text-red-200',
            children: [
              jsx(Icon, { name: 'alert', className: 'h-4 w-4 shrink-0' }),
              jsx('span', { className: 'flex-1', children: error }),
              jsx('button', { type: 'button', className: btnSmCls, onClick: () => load(true), children: [jsx(Icon, { name: 'refresh', className: 'h-3.5 w-3.5' }), 'Retry'] }),
              jsx('button', { type: 'button', className: btnSmCls, onClick: () => setError(''), children: 'Dismiss' })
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
        data: { path: '/hiveswitch', label: 'HiveSwitch', codicon: 'zap' }
      })
    } catch (e) {
      console.error('hermes-hiveswitch: nav registration failed', e)
    }
  }
}
