/**
 * 小鲸鱼仪表盘 — Host half.
 *
 * Watches every streaming model call through the `llm/stream` waterfall to
 * measure time-to-first-token and output speed live, and folds the local
 * dsh-usage ledger into today's per-plan token/cost rows. Everything is served
 * read-only on GET /whale-dashboard/status for the browser half.
 *
 * @module dsh-whale-dashboard
 */
import { readFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const name = 'whale-dashboard'

/** The web server is the only hard dependency; llm is read optionally. */
export const inject = ['webServer']

/** Minimum full-scale reading of the speedometer, tokens per second. */
const GAUGE_MAX = 120

/** Nice full-scale stops; each divides by four into whole-number tick labels. */
const GAUGE_CAPS = [120, 240, 480, 960, 1200, 2400]

/** Ceiling for reported output speed; faster bursts still read 2400 tok/s. */
const SPEED_CEILING = 2400

function niceGaugeMax(topSpeed) {
  for (const cap of GAUGE_CAPS) if (topSpeed <= cap) return cap
  return GAUGE_CAPS[GAUGE_CAPS.length - 1]
}

/** Tokens per second over the generation window, bounded to the gauge ceiling. */
function measureSpeed(tokens, genMs) {
  if (!(genMs > 0)) return null
  const raw = tokens / (genMs / 1000)
  return Number.isFinite(raw) ? Math.min(SPEED_CEILING, raw) : null
}

/** Bailian Token Plan personal allowance; Credits, not tokens. */
const TOKEN_PLAN_TOTAL_CREDITS = 45000
/** CLI reads the provider console; refresh at most once a minute. */
const QUOTA_TTL_MS = 60_000
/** dsh-usage overview (current provider + balances) is refreshed every 5 s. */
const OVERVIEW_TTL_MS = 5_000

/** Find the `bl` CLI (Bailian console reader) without relying on Electron's PATH. */
function resolveBl() {
  const env = process.env
  const out = []
  if (env.TOKENPLAN_BL_PATH) out.push(env.TOKENPLAN_BL_PATH)
  const sep = process.platform === 'win32' ? ';' : ':'
  const exts = process.platform === 'win32' ? ['.cmd', '.exe', '.bat'] : ['']
  for (const dir of String(env.PATH || env.Path || '').split(sep)) {
    if (!dir) continue
    for (const ext of exts) out.push(join(dir, 'bl' + ext))
  }
  if (env.USERPROFILE) out.push(join(env.USERPROFILE, 'AppData', 'Local', 'Programs', 'nodejs', 'bl.cmd'))
  if (env.APPDATA) out.push(join(env.APPDATA, 'npm', 'bl.cmd'))
  if (env.HOME) {
    out.push(join(env.HOME, '.local', 'bin', 'bl'))
    out.push(join(env.HOME, 'bin', 'bl'))
  }
  for (const candidate of out) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      // Keep scanning.
    }
  }
  return undefined
}

/** Last parseable JSON line from CLI stdout (a warning banner may precede it). */
function parseLastJsonLine(text) {
  const lines = String(text || '').split(/\r?\n/)
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim()
    if (line === '' || (line[0] !== '{' && line[0] !== '[')) continue
    try {
      const parsed = JSON.parse(line)
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      // Not the payload line.
    }
  }
  // Pretty-printed multi-line JSON (what `bl` actually prints).
  const start = String(text || '').indexOf('{')
  if (start >= 0) {
    try {
      const parsed = JSON.parse(String(text || '').slice(start))
      if (parsed && typeof parsed === 'object') return parsed
    } catch {
      // Not JSON.
    }
  }
  return undefined
}

/** Run `bl usage token-plan --output json` and parse the raw body. */
function runBlQuota(blPath) {
  return new Promise((resolve) => {
    const args = ['usage', 'token-plan', '--output', 'json', '--timeout', '15']
    const quoted = /\s/.test(blPath) ? `"${blPath}"` : blPath
    const cmdline = `${quoted} ${args.join(' ')}`
    let child
    try {
      child = process.platform === 'win32'
        ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', cmdline], { windowsHide: true })
        : spawn(blPath, args, { windowsHide: true })
    } catch (error) {
      resolve({ ok: false, kind: 'spawn', error: String(error && error.message || error) })
      return
    }
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => {
      try { child.kill() } catch {}
      resolve({ ok: false, kind: 'timeout', error: '套餐额度查询超时' })
    }, 20_000)
    child.stdout.on('data', (d) => { stdout += String(d) })
    child.stderr.on('data', (d) => { stderr += String(d) })
    child.on('error', (error) => {
      clearTimeout(timer)
      resolve({ ok: false, kind: 'spawn', error: String(error && error.message || error) })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      const body = parseLastJsonLine(stdout)
      if (body && Number.isFinite(Number(body.per1MonthPercentage))) resolve({ ok: true, body })
      else resolve({ ok: false, kind: 'shape', error: 'bl 没有返回套餐额度（' + (String(stderr || stdout).trim().slice(0, 120) || ('exit ' + code)) + '）' })
    })
  })
}

/** Days of providers kept in the plan list even when today's usage is zero. */
const PLAN_LOOKBACK_DAYS = 7

function localDateKey(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Rough token estimate: CJK glyphs ~0.65 tok, ASCII ~0.25 tok. */
function estimateTokens(text) {
  let n = 0
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    const wide = (c >= 0x2e80 && c <= 0x9fff) || (c >= 0xf900 && c <= 0xfaff) || (c >= 0xff00 && c <= 0xffef)
    n += wide ? 0.65 : 0.25
  }
  return n
}

/** Read a numeric field defensively. */
function num(v) {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

export function apply(ctx) {
  const dshHome = (process.env.DSH_HOME && process.env.DSH_HOME.trim()) || join(homedir(), '.dsh')
  const ledgerPath = join(dshHome, 'dsh-usage', 'usage-ledger.json')

  let seq = 0
  /** @type {Map<number, any>} */
  const active = new Map()
  /** Most recently finished stream summary. */
  let last = null
  /** Recent finished speeds; drives the adaptive speedometer full-scale. */
  const recentSpeeds = []

  // ---- 套餐余量（fuel gauge data） ------------------------------------------
  let quotaState = { at: 0, ok: false, kind: 'loading', loading: true, error: '读取中', totalCredits: TOKEN_PLAN_TOTAL_CREDITS }
  let quotaInflight = null

  function refreshQuota() {
    if (quotaInflight) return quotaInflight
    const blPath = resolveBl()
    if (!blPath) {
      quotaState = { at: Date.now(), ok: false, kind: 'missing', error: '没找到 bl 命令', totalCredits: TOKEN_PLAN_TOTAL_CREDITS, updatedAt: Date.now() }
      return Promise.resolve(quotaState)
    }
    quotaInflight = runBlQuota(blPath).then((result) => {
      if (!result || result.ok !== true) {
        quotaState = {
          at: Date.now(), ok: false, kind: (result && result.kind) || 'unknown',
          error: (result && result.error) || '套餐额度读取失败',
          totalCredits: TOKEN_PLAN_TOTAL_CREDITS, updatedAt: Date.now(),
        }
        return quotaState
      }
      const body = result.body || {}
      const usedFraction = Math.max(0, Math.min(1, Number(body.per1MonthPercentage) || 0))
      const total = TOKEN_PLAN_TOTAL_CREDITS
      const resetMs = Number(body.per1MonthResetTime)
      quotaState = {
        at: Date.now(), ok: true, kind: 'credits', source: 'bl usage token-plan',
        usedFraction, remainingFraction: 1 - usedFraction,
        remainingCredits: Math.max(0, total * (1 - usedFraction)),
        usedCredits: total * usedFraction, totalCredits: total,
        resetAt: Number.isFinite(resetMs) && resetMs > 0 ? resetMs : null,
        updatedAt: Date.now(),
      }
      return quotaState
    }).catch((error) => {
      quotaState = {
        at: Date.now(), ok: false, kind: 'host',
        error: String(error && error.message || error),
        totalCredits: TOKEN_PLAN_TOTAL_CREDITS, updatedAt: Date.now(),
      }
      return quotaState
    }).finally(() => { quotaInflight = null })
    return quotaInflight
  }

  function quotaNow() {
    if (!quotaState.updatedAt || Date.now() - quotaState.updatedAt > QUOTA_TTL_MS) refreshQuota()
    return quotaState
  }

  // dsh-usage's loopback overview gives the provider currently in use and balances.
  let overviewCache = { at: 0, port: null, data: null }

  async function getOverview(port) {
    if (!port) return null
    if (overviewCache.port === port && Date.now() - overviewCache.at < OVERVIEW_TTL_MS) return overviewCache.data
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/dsh-usage/overview`, { signal: AbortSignal.timeout(2500) })
      if (res.ok) {
        const data = await res.json()
        overviewCache = { at: Date.now(), port, data }
        return data
      }
    } catch {
      // dsh-usage is optional; the fuel list still has the ledger providers.
    }
    return overviewCache.port === port ? overviewCache.data : null
  }

  function buildFuel(todayPlans, overview, live, lastSummary) {
    const ovProviders = {}
    for (const p of (overview && overview.providers) || []) ovProviders[p.provider] = p
    const base = []
    const seen = new Set()
    for (const p of todayPlans) {
      if (!p || !p.provider || seen.has(p.provider)) continue
      seen.add(p.provider)
      base.push({ provider: p.provider, name: (ovProviders[p.provider] && ovProviders[p.provider].displayName) || p.name || p.provider })
    }
    const current = overview && overview.current && overview.current.provider
    if (current && !seen.has(current)) {
      seen.add(current)
      base.unshift({ provider: current, name: (ovProviders[current] && ovProviders[current].displayName) || current })
    }
    const quota = quotaNow()
    const plans = base.map((b) => {
      const provider = b.provider
      const name = b.name
      if (/^qwen-token-plan/.test(provider)) {
        if (!quota.updatedAt) return { provider, name, kind: 'credits', ok: false, loading: true, error: '读取中…', unit: 'Credits', totalCredits: quota.totalCredits }
        if (quota.ok) {
          return {
            provider, name, kind: 'credits', ok: true,
            remainingFraction: quota.remainingFraction, usedFraction: quota.usedFraction,
            remainingCredits: quota.remainingCredits, totalCredits: quota.totalCredits,
            resetAt: quota.resetAt, updatedAt: quota.updatedAt, unit: 'Credits', source: quota.source,
          }
        }
        return { provider, name, kind: 'credits', ok: false, error: quota.error || '套餐额度读取失败', unit: 'Credits', totalCredits: quota.totalCredits }
      }
      if (/^ollama/.test(provider)) return { provider, name, kind: 'local', ok: true, remainingFraction: 1 }
      const ov = ovProviders[provider]
      if (ov && ov.balance && ov.balance.totalBalance != null) {
        const bal = Number(ov.balance.totalBalance)
        if (Number.isFinite(bal)) return { provider, name, kind: 'balance', ok: true, balance: bal, currency: ov.balance.currency || 'CNY' }
      }
      return { provider, name, kind: 'none', ok: false, error: '该套餐暂无余额接口' }
    })
    const defaultProvider = (live && live.provider) || (lastSummary && lastSummary.provider) || current || (plans[0] && plans[0].provider) || null
    return { defaultProvider, plans, updatedAt: Date.now() }
  }

  /** Latest non-zero provider-reported output tokens, or null. */
  function officialOutput(a) {
    const u = a.usage
    if (!u) return null
    const v = num(u.outputTokens)
    return v > 0 ? v : null
  }

  function tokensOf(a) {
    const off = officialOutput(a)
    return off !== null ? off : Math.max(0, Math.round(a.estTokens))
  }

  function finish(a) {
    a.endedAt = Date.now()
    const off = officialOutput(a)
    const tokens = tokensOf(a)
    const genMs = a.firstTokenAt ? Math.max(1, (a.lastDeltaAt || a.endedAt) - a.firstTokenAt) : 0
    const ttftMs = a.firstTokenAt ? Math.max(0, a.firstTokenAt - a.startedAt) : null
    last = {
      provider: a.provider,
      model: a.model,
      startedAt: a.startedAt,
      endedAt: a.endedAt,
      totalMs: a.endedAt - a.startedAt,
      ttftMs,
      speed: measureSpeed(tokens, genMs),
      outputTokens: tokens,
      estimated: off === null,
      ok: !a.error,
      error: a.error || null,
    }
    if (typeof last.speed === 'number' && Number.isFinite(last.speed)) {
      recentSpeeds.push(last.speed)
      if (recentSpeeds.length > 20) recentSpeeds.shift()
    }
    active.delete(a.id)
  }

  // Wrap every model stream: observe chunks without changing them.
  ctx.on('llm/stream', function (options, next) {
    const startedAt = Date.now()
    const a = {
      id: ++seq,
      provider: String(options && options.provider || ''),
      model: String(options && options.model || ''),
      startedAt,
      firstTokenAt: null,
      lastDeltaAt: null,
      estTokens: 0,
      usage: null,
      error: null,
    }
    active.set(a.id, a)
    let inner
    try {
      inner = next()
    } catch (error) {
      a.error = String(error && error.message || error)
      finish(a)
      throw error
    }
    return (async function* () {
      try {
        for await (const chunk of inner) {
          const t = Date.now()
          if (chunk && typeof chunk === 'object') {
            if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') {
              if (a.firstTokenAt === null) a.firstTokenAt = t
              a.estTokens += estimateTokens(String(chunk.text || ''))
              a.lastDeltaAt = t
            } else if (chunk.type === 'tool-call-delta') {
              if (a.firstTokenAt === null) a.firstTokenAt = t
              a.estTokens += estimateTokens(String(chunk.argumentsDelta || ''))
              a.lastDeltaAt = t
            } else if (chunk.type === 'usage' && chunk.usage) {
              a.usage = chunk.usage
            }
          }
          yield chunk
        }
      } catch (error) {
        a.error = String(error && error.message || error)
        throw error
      } finally {
        finish(a)
      }
    })()
  })

  // ---- usage ledger -------------------------------------------------------
  let ledgerCache = { mtimeMs: -1, data: null }

  async function readLedger() {
    try {
      const st = await stat(ledgerPath)
      if (st.mtimeMs !== ledgerCache.mtimeMs || ledgerCache.data === null) {
        const raw = await readFile(ledgerPath, 'utf8')
        ledgerCache = { mtimeMs: st.mtimeMs, data: JSON.parse(raw) }
      }
      return ledgerCache.data
    } catch {
      return null
    }
  }

  function providerNames() {
    const out = {}
    try {
      const llm = ctx.get('llm')
      if (llm && typeof llm.listProviders === 'function') {
        const list = llm.listProviders()
        if (Array.isArray(list)) {
          for (const p of list) {
            if (p && p.id) out[String(p.id)] = String(p.name || p.id)
          }
        }
      }
    } catch {
      // Provider directory is optional here.
    }
    return out
  }

  function buildToday(ledger, names) {
    const todayKey = localDateKey()
    const days = (ledger && ledger.days) || {}
    const day = days[todayKey] || {}
    const lookbackKeys = Object.keys(days).sort().slice(-PLAN_LOOKBACK_DAYS)

    /** @type {Map<string, any>} */
    const plans = new Map()
    const ensure = (provider) => {
      let p = plans.get(provider)
      if (!p) {
        p = {
          provider,
          name: names[provider] || provider,
          calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, tokens: 0, cost: 0,
          models: [],
        }
        plans.set(provider, p)
      }
      return p
    }

    // Providers seen in the last few days stay listed with zero usage today.
    for (const key of lookbackKeys) {
      for (const provider of Object.keys(days[key] || {})) ensure(provider)
    }

    const totals = { calls: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, tokens: 0, cost: 0 }
    for (const [provider, models] of Object.entries(day)) {
      const p = ensure(provider)
      for (const [model, v] of Object.entries(models || {})) {
        if (!v || typeof v !== 'object') continue
        const calls = num(v.calls)
        const input = num(v.inputTokens)
        const output = num(v.outputTokens)
        const cacheRead = num(v.cacheReadTokens)
        const cacheWrite = num(v.cacheWriteTokens)
        const cost = num(v.cost)
        const tokens = input + output + cacheRead + cacheWrite
        p.models.push({ model, calls, inputTokens: input, outputTokens: output, cacheReadTokens: cacheRead, tokens, cost })
        p.calls += calls
        p.inputTokens += input
        p.outputTokens += output
        p.cacheReadTokens += cacheRead
        p.tokens += tokens
        p.cost += cost
        totals.calls += calls
        totals.inputTokens += input
        totals.outputTokens += output
        totals.cacheReadTokens += cacheRead
        totals.tokens += tokens
        totals.cost += cost
      }
    }

    const planList = [...plans.values()]
      .sort((a, b) => b.tokens - a.tokens || a.name.localeCompare(b.name))

    return { date: todayKey, ...totals, plans: planList }
  }

  function liveSnapshot() {
    if (active.size === 0) return null
    let a = null
    for (const item of active.values()) if (!a || item.id > a.id) a = item
    const now = Date.now()
    const genMs = a.firstTokenAt ? Math.max(1, (a.lastDeltaAt || now) - a.firstTokenAt) : 0
    const tokens = tokensOf(a)
    const off = officialOutput(a)
    return {
      active: true,
      provider: a.provider,
      model: a.model,
      startedAt: a.startedAt,
      elapsedMs: now - a.startedAt,
      ttftMs: a.firstTokenAt ? Math.max(0, a.firstTokenAt - a.startedAt) : null,
      speed: measureSpeed(tokens, genMs),
      outputTokens: tokens,
      estimated: off === null,
      activeCount: active.size,
    }
  }

  function sendJson(res, status, payload) {
    try {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
      res.end(JSON.stringify(payload))
    } catch {
      // Client hung up.
    }
  }

  async function snapshot(port) {
    const names = providerNames()
    const ledger = await readLedger()
    const overview = await getOverview(port)
    const live = liveSnapshot()
    let topSpeed = 0
    for (const s of recentSpeeds) if (s > topSpeed) topSpeed = s
    if (last && typeof last.speed === 'number' && last.speed > topSpeed) topSpeed = last.speed
    if (live && typeof live.speed === 'number' && live.speed > topSpeed) topSpeed = live.speed
    // Full-scale grows with the busy traffic and never drops below 120 tok/s.
    const gaugeMax = niceGaugeMax(topSpeed)
    const today = buildToday(ledger, names)
    return {
      ok: true,
      gaugeMax,
      now: Date.now(),
      live,
      last,
      today,
      fuel: buildFuel(today.plans, overview, live, last),
      ledger: ledger ? 'ok' : 'missing',
      updatedAt: Date.now(),
    }
  }

  ctx.effect(function* () {
    yield ctx.webServer.register({
      kind: 'prefix',
      path: '/whale-dashboard',
      handler: (req, res) => {
        const path = String(req.url || '').split('?')[0].replace(/\/+$/, '')
        if (req.method !== 'GET' && req.method !== 'HEAD') {
          sendJson(res, 405, { ok: false, error: 'read-only endpoint' })
          return
        }
        if (path === '/whale-dashboard/status') {
          const host = String((req.headers && req.headers.host) || '')
          const m = /^(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)$/.exec(host)
          snapshot(m ? m[1] : null)
            .then((payload) => sendJson(res, 200, payload))
            .catch((error) => sendJson(res, 500, { ok: false, error: String(error && error.message || error) }))
          return
        }
        sendJson(res, 404, { ok: false, error: 'unknown endpoint' })
      },
    }, 'whale-dashboard routes')
  }, 'whale-dashboard: http routes')

  // Warm the provider console reading; failures surface as a fuel error state.
  refreshQuota()
}
