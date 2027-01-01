/**
 * 小鲸鱼仪表盘 — Client half.
 *
 * One React panel that can live in three places (picked in its own footer and
 * remembered in localStorage):
 *   left      — a compact live pill beside Settings at the sidebar foot; click
 *               it for a floating panel
 *   right     — a real right-sidebar tab ("小鲸鱼仪表盘")
 *   composer  — a live strip below the conversation composer
 *
 * All numbers come from the host's GET /whale-dashboard/status.
 *
 * @module dsh-whale-dashboard/client
 */
window.__ModuleLoader__.load({
  id: 'dsh-whale-dashboard',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var ReactDOM = require('react-dom')
    var h = React.createElement
    var useState = React.useState
    var useEffect = React.useEffect

    var API = '/whale-dashboard/status'
    var POLL_MS = 1000
    var VIEW_ID = 'dsh-whale-dashboard'
    var TAB_KIND = 'whale-dashboard'
    var TITLE = '小鲸鱼仪表盘'
    var TITLE_SHORT = '小鲸鱼表盘'
    var PLACEMENT_KEY = 'dsh-whale-dashboard.placement.v1'
    var GAUGE_MAX = 120
    var MONO = 'ui-monospace, "SFMono-Regular", Menlo, Consolas, "Liberation Mono", monospace'

    var C = {
      text: 'var(--dsw-alias-label-primary)',
      sub: 'var(--dsw-alias-label-secondary)',
      border: 'var(--dsw-alias-border-l1)',
      border2: 'var(--dsw-alias-border-l2)',
      surface: 'var(--dsw-alias-bg-layer-1)',
      surface2: 'var(--dsw-alias-bg-layer-2)',
      accent: 'var(--dsw-alias-brand-primary)',
      ok: 'var(--dsw-alias-state-success-primary)',
      err: 'var(--dsw-alias-state-error-primary)',
      idle: 'var(--dsw-alias-state-idle-primary)',
    }

    var PLACEMENTS = [
      { key: 'left', label: '左栏底部' },
      { key: 'right', label: '右侧栏' },
      { key: 'composer', label: '输入框下' },
    ]

    // ---- placement store (localStorage + listeners) ------------------------
    function readPlacement() {
      try {
        var v = window.localStorage.getItem(PLACEMENT_KEY)
        if (v === 'left' || v === 'right' || v === 'composer') return v
      } catch (e) {}
      return 'composer'
    }

    var placementState = { value: readPlacement(), listeners: [] }

    function setPlacement(v) {
      if (v !== 'left' && v !== 'right' && v !== 'composer') return
      if (placementState.value === v) return
      placementState.value = v
      try {
        window.localStorage.setItem(PLACEMENT_KEY, v)
      } catch (e) {}
      var list = placementState.listeners.slice()
      for (var i = 0; i < list.length; i++) {
        try {
          list[i](v)
        } catch (e) {}
      }
    }

    function usePlacement() {
      var st = useState(placementState.value)
      useEffect(function () {
        var fn = function (v) {
          st[1](v)
        }
        placementState.listeners.push(fn)
        return function () {
          var i = placementState.listeners.indexOf(fn)
          if (i >= 0) placementState.listeners.splice(i, 1)
        }
      }, [])
      return st[0]
    }

    // ---- data hook ----------------------------------------------------------
    function useDashboard() {
      var dataSt = useState(null)
      var errSt = useState(null)
      var data = dataSt[0]
      var setData = dataSt[1]
      var error = errSt[0]
      var setError = errSt[1]

      useEffect(function () {
        var alive = true
        function pull() {
          fetch(API, { credentials: 'same-origin' })
            .then(function (res) {
              if (!res.ok) throw new Error('HTTP ' + res.status)
              return res.json()
            })
            .then(function (d) {
              if (!alive) return
              setData(d)
              setError(null)
            })
            .catch(function (e) {
              if (!alive) return
              setError(String((e && e.message) || e))
            })
        }
        pull()
        var timer = setInterval(function () {
          if (typeof document !== 'undefined' && document.hidden) return
          pull()
        }, POLL_MS)
        function onVisible() {
          if (typeof document !== 'undefined' && !document.hidden) pull()
        }
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
        return function () {
          alive = false
          clearInterval(timer)
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
        }
      }, [])

      return { data: data, error: error }
    }

    // ---- formatters ---------------------------------------------------------
    function fmtInt(n) {
      var v = Number(n) || 0
      try {
        return Math.round(v).toLocaleString('zh-CN')
      } catch (e) {
        return String(Math.round(v))
      }
    }

    function fmtTokens(n) {
      var v = Number(n) || 0
      if (v >= 1e8) return (v / 1e8).toFixed(2) + '亿'
      if (v >= 1e4) return (v / 1e4).toFixed(1) + '万'
      return fmtInt(v)
    }

    function fmtMs(ms) {
      if (ms == null || !isFinite(Number(ms))) return '--'
      var v = Number(ms)
      if (v < 1000) return Math.round(v) + ' ms'
      return (v / 1000).toFixed(2) + ' s'
    }

    function fmtClock(ts) {
      if (!ts) return ''
      try {
        return new Date(ts).toLocaleTimeString('zh-CN', { hour12: false })
      } catch (e) {
        return ''
      }
    }

    function gaugeValue(state) {
      var d = (state && state.data) || {}
      var active = !!(d.live && d.live.active)
      var src = active ? d.live : d.last
      var max = typeof d.gaugeMax === 'number' && d.gaugeMax > 0 ? d.gaugeMax : GAUGE_MAX
      if (!src) return { speed: null, ttft: null, active: false, estimated: false, src: null, live: null, max: max }
      return {
        speed: typeof src.speed === 'number' ? src.speed : null,
        ttft: typeof src.ttftMs === 'number' ? src.ttftMs : null,
        active: active,
        estimated: !!src.estimated,
        src: src,
        live: d.live || null,
        max: max,
      }
    }

    // ---- gauge --------------------------------------------------------------
    function polar(cx, cy, r, deg) {
      var a = (deg * Math.PI) / 180
      return [cx + r * Math.cos(a), cy + r * Math.sin(a)]
    }

    function SpeedGauge(props) {
      var mini = !!props.mini
      var tiny = !!props.tiny && !mini
      var small = !!props.small && !mini && !tiny
      var speed = props.speed
      var active = !!props.active
      var max = typeof props.max === 'number' && props.max > 0 ? props.max : GAUGE_MAX
      var f = speed == null ? 0 : Math.max(0, Math.min(1, speed / max))
      var start = 150
      var sweep = 240
      var cx = 110
      var cy = 102
      var r = 80
      var startPt = polar(cx, cy, r, start)
      var endPt = polar(cx, cy, r, start + sweep)
      var bg =
        'M ' + startPt[0].toFixed(2) + ' ' + startPt[1].toFixed(2) + ' A ' + r + ' ' + r + ' 0 1 1 ' + endPt[0].toFixed(2) + ' ' + endPt[1].toFixed(2)
      var cur = start + sweep * f
      var curPt = polar(cx, cy, r, cur)
      var prog =
        f > 0.001
          ? 'M ' + startPt[0].toFixed(2) + ' ' + startPt[1].toFixed(2) + ' A ' + r + ' ' + r + ' 0 ' + (sweep * f > 180 ? 1 : 0) + ' 1 ' + curPt[0].toFixed(2) + ' ' + curPt[1].toFixed(2)
          : null
      var needleRot = cur + 90
      var children = []
      children.push(h('circle', { key: 'dial', cx: cx, cy: cy, r: 84, fill: mini ? 'transparent' : C.surface2, opacity: mini ? 0 : 0.55 }))
      children.push(h('path', { key: 'bg', d: bg, fill: 'none', stroke: C.border2, strokeWidth: mini ? 13 : 10, strokeLinecap: 'round', opacity: mini ? 0.7 : 0.55 }))
      if (prog) {
        children.push(
          h('path', {
            key: 'prog',
            d: prog,
            fill: 'none',
            stroke: active ? C.accent : C.sub,
            strokeWidth: mini ? 13 : 10,
            strokeLinecap: 'round',
            style: active ? { filter: 'drop-shadow(0 0 5px ' + C.accent + ')' } : undefined,
          }),
        )
      }
      if (!mini) {
        for (var i = 0; i <= 12; i++) {
          var ang = start + (sweep * i) / 12
          var major = i % 3 === 0
          var p1 = polar(cx, cy, major ? 67 : 72, ang)
          var p2 = polar(cx, cy, 78, ang)
          children.push(
            h('line', {
              key: 't' + i,
              x1: p1[0].toFixed(1),
              y1: p1[1].toFixed(1),
              x2: p2[0].toFixed(1),
              y2: p2[1].toFixed(1),
              stroke: major ? C.sub : C.border2,
              strokeWidth: major ? 2 : 1,
              opacity: major ? 1 : 0.7,
            }),
          )
          if (major && !tiny) {
            var lp = polar(cx, cy, 54, ang)
            children.push(
              h(
                'text',
                {
                  key: 'l' + i,
                  x: lp[0].toFixed(1),
                  y: lp[1].toFixed(1),
                  fill: C.sub,
                  fontSize: small ? 12.5 : 9.5,
                  textAnchor: 'middle',
                  dominantBaseline: 'middle',
                  fontFamily: MONO,
                },
                String(Math.round((max * i) / 12)),
              ),
            )
          }
        }
      }
      children.push(
        h('line', {
          key: 'needle',
          x1: cx,
          y1: cy + 2,
          x2: cx,
          y2: cy - 62,
          stroke: active ? C.accent : C.text,
          strokeWidth: mini ? 5 : tiny ? 7 : 3.2,
          strokeLinecap: 'round',
          transform: 'rotate(' + needleRot.toFixed(2) + ' ' + cx + ' ' + cy + ')',
        }),
      )
      children.push(
        h('circle', {
          key: 'cap',
          cx: cx,
          cy: cy,
          r: mini ? 9 : tiny ? 11 : 7,
          fill: C.surface,
          stroke: active ? C.accent : C.sub,
          strokeWidth: mini ? 4 : tiny ? 5 : 2.4,
        }),
      )
      return h(
        'svg',
        {
          viewBox: '0 0 220 150',
          width: mini ? 46 : tiny ? 104 : small ? 140 : 196,
          height: mini ? 32 : tiny ? 71 : small ? 95 : 134,
          'aria-hidden': true,
          style: { display: 'block', overflow: 'visible', flexShrink: 0, marginBottom: mini ? -4 : 0 },
        },
        children,
      )
    }

    // ---- small pieces -------------------------------------------------------
    function Chip(props) {
      return h(
        'span',
        { style: { display: 'inline-flex', alignItems: 'baseline', gap: 4, whiteSpace: 'nowrap', flexShrink: 0 } },
        h('span', { style: { fontSize: 9, color: C.sub } }, props.label),
        h('span', { style: { fontSize: 11, fontFamily: MONO, fontVariantNumeric: 'tabular-nums', color: C.text } }, props.value),
      )
    }

    function StatCard(props) {
      var compact = !!props.compact
      return h(
        'div',
        {
          title: props.title || undefined,
          style: {
            display: 'flex',
            flexDirection: 'column',
            gap: 1,
            padding: compact ? '5px 8px' : '7px 9px',
            borderRadius: 10,
            border: '1px solid ' + C.border,
            background: C.surface2,
            minWidth: 0,
          },
        },
        h('span', { style: { fontSize: compact ? 9 : 9.5, color: C.sub, letterSpacing: 0.2, whiteSpace: 'nowrap' } }, props.label),
        h(
          'span',
          { style: { display: 'flex', alignItems: 'baseline', gap: 3, minWidth: 0, whiteSpace: 'nowrap' } },
          h('span', { style: { fontSize: compact ? 14.5 : 15.5, fontWeight: 650, fontFamily: MONO, fontVariantNumeric: 'tabular-nums', lineHeight: 1.25, color: C.text, whiteSpace: 'nowrap' } }, props.value),
          props.unit ? h('span', { style: { fontSize: 9.5, color: C.sub } }, props.unit) : null,
        ),
      )
    }

    function planTooltip(p) {
      var lines = [p.name + ' (' + p.provider + ')']
      var models = (p.models || []).slice().sort(function (a, b) {
        return b.tokens - a.tokens
      })
      for (var i = 0; i < models.length; i++) {
        var m = models[i]
        lines.push('  ' + m.model + ' · 调用 ' + fmtInt(m.calls) + ' · 入 ' + fmtTokens(m.inputTokens) + ' / 出 ' + fmtTokens(m.outputTokens) + ' / 缓存 ' + fmtTokens(m.cacheReadTokens) + (m.cost > 0 ? ' · ¥' + m.cost.toFixed(2) : ''))
      }
      return lines.join('\n')
    }

    function PlanRow(props) {
      var p = props.plan
      var compact = !!props.compact
      var pct = props.total > 0 ? Math.max(1, Math.round((p.tokens / props.total) * 100)) : 0
      var models = (p.models || []).slice().sort(function (a, b) {
        return b.tokens - a.tokens
      })
      var modelText = ''
      if (models.length > 0) {
        modelText = models[0].model
        if (models.length > 1) modelText += ' +' + (models.length - 1)
      } else {
        modelText = '今日未用'
      }
      if (compact) {
        // Narrow left-sidebar panel: one line per plan keeps the block short.
        return h(
          'div',
          { title: planTooltip(p), style: { display: 'flex', alignItems: 'baseline', gap: 6, minWidth: 0 } },
          h('span', { style: { fontSize: 10.5, fontWeight: 600, flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.name),
          h('span', { style: { fontSize: 9, color: C.sub, flex: '0 0 auto', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } }, '调用 ' + fmtInt(p.calls)),
          h('span', { style: { fontSize: 10.5, fontFamily: MONO, fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' } }, fmtTokens(p.tokens)),
        )
      }
      return h(
        'div',
        { title: planTooltip(p), style: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', gap: 8, minWidth: 0 } },
          h('span', { style: { fontSize: compact ? 11 : 11.5, fontWeight: 600, flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, p.name),
          h('span', { style: { fontSize: compact ? 11 : 11.5, fontFamily: MONO, fontVariantNumeric: 'tabular-nums', flex: '0 0 auto' } }, fmtTokens(p.tokens)),
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, fontSize: compact ? 9 : 9.5, color: C.sub } },
          h('span', { style: { flex: '1 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontFamily: MONO } }, modelText),
          h('span', { style: { flex: '0 0 auto', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' } }, '调用 ' + fmtInt(p.calls) + ' · ¥' + (Number(p.cost) || 0).toFixed(2)),
        ),
        h(
          'div',
          { style: { height: 3, borderRadius: 2, background: C.border, overflow: 'hidden' } },
          h('div', { style: { height: '100%', width: pct + '%', background: C.accent, opacity: 0.75, borderRadius: 2 } }),
        ),
      )
    }

    function PlacementPicker(props) {
      var narrow = !!(props && props.narrow)
      var placement = usePlacement()
      return h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: narrow ? 5 : 6,
            flexWrap: 'wrap',
            paddingTop: narrow ? 6 : 8,
            borderTop: '1px solid ' + C.border,
          },
        },
        narrow ? null : h('span', { style: { fontSize: 10, color: C.sub, marginRight: 2 } }, '显示位置'),
        PLACEMENTS.map(function (opt) {
          var sel = placement === opt.key
          return h(
            'button',
            {
              key: opt.key,
              type: 'button',
              'aria-pressed': sel,
              onClick: function () {
                setPlacement(opt.key)
              },
              style: {
                fontSize: narrow ? 10.5 : 11,
                padding: narrow ? '4px 8px' : '5px 10px',
                minHeight: narrow ? 24 : 26,
                borderRadius: 7,
                border: '1px solid ' + (sel ? C.accent : C.border),
                background: sel ? C.surface2 : 'transparent',
                color: sel ? C.text : C.sub,
                cursor: 'pointer',
                fontFamily: 'inherit',
                lineHeight: 1.2,
                boxSizing: 'border-box',
              },
            },
            opt.label,
          )
        }),
      )
    }

    function HeaderMark() {
      return h(
        'svg',
        { width: 16, height: 16, viewBox: '0 0 24 24', 'aria-hidden': true, style: { flexShrink: 0 } },
        h('path', { d: 'M4.5 15.5 A 8 8 0 1 1 19.5 15.5', fill: 'none', stroke: C.accent, strokeWidth: 2.2, strokeLinecap: 'round' }),
        h('line', { x1: 12, y1: 13.5, x2: 15.6, y2: 9.2, stroke: C.text, strokeWidth: 2, strokeLinecap: 'round' }),
        h('circle', { cx: 12, cy: 13.5, r: 1.8, fill: C.text }),
      )
    }

    // ---- fuel gauge (plan quota / balance) ----------------------------------
    var FUEL_KEY = 'dsh-whale-dashboard.fuelPlan.v1'

    function readFuelPlan() {
      try {
        return window.localStorage.getItem(FUEL_KEY) || ''
      } catch (e) {
        return ''
      }
    }

    function saveFuelPlan(v) {
      try {
        if (v) window.localStorage.setItem(FUEL_KEY, v)
        else window.localStorage.removeItem(FUEL_KEY)
      } catch (e) {}
    }

    var fuelSelState = { value: readFuelPlan(), listeners: [] }

    function setFuelSelPersisted(v) {
      fuelSelState.value = v || ''
      saveFuelPlan(fuelSelState.value)
      var list = fuelSelState.listeners.slice()
      for (var i = 0; i < list.length; i++) {
        try {
          list[i](fuelSelState.value)
        } catch (e) {}
      }
    }

    function useFuelSelection() {
      var st = useState(fuelSelState.value)
      useEffect(function () {
        var fn = function (v) {
          st[1](v)
        }
        fuelSelState.listeners.push(fn)
        return function () {
          var i = fuelSelState.listeners.indexOf(fn)
          if (i >= 0) fuelSelState.listeners.splice(i, 1)
        }
      }, [])
      return [st[0], setFuelSelPersisted]
    }

    function pickFuel(fuel, selected) {
      var plans = (fuel && fuel.plans) || []
      if (selected) {
        for (var i = 0; i < plans.length; i++) if (plans[i].provider === selected) return plans[i]
      }
      var def = fuel && fuel.defaultProvider
      if (def) {
        for (var j = 0; j < plans.length; j++) if (plans[j].provider === def) return plans[j]
      }
      return plans.length > 0 ? plans[0] : null
    }

    function fuelReadout(p) {
      if (!p) return { big: '--', unit: '', sub: '' }
      if (p.kind === 'credits') {
        if (p.ok && typeof p.remainingFraction === 'number') {
          var frac = Math.max(0, Math.min(1, p.remainingFraction))
          return {
            big: (frac * 100).toFixed(1) + '%',
            unit: '剩余',
            sub: '剩 ' + fmtTokens(p.remainingCredits) + ' / ' + fmtTokens(p.totalCredits) + ' Credits',
          }
        }
        return { big: '--', unit: p.loading ? '读取中' : '不可用', sub: p.error || '' }
      }
      if (p.kind === 'balance') return { big: '¥' + (Number(p.balance) || 0).toFixed(2), unit: '余额', sub: '按量计费' }
      if (p.kind === 'local') return { big: '本地', unit: '不限量', sub: 'Ollama 本地模型' }
      return { big: '--', unit: '无余额数据', sub: p.error || '' }
    }

    var INLINE_VALUE_STYLE = {
      fontFamily: MONO,
      fontWeight: 600,
      fontSize: 10,
      color: C.text,
      fontVariantNumeric: 'tabular-nums',
    }

    var FUEL_BTN_STYLE = {
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      width: 20,
      height: 20,
      padding: 0,
      borderRadius: 6,
      border: '1px solid ' + C.border,
      background: 'transparent',
      color: C.text,
      cursor: 'pointer',
      fontSize: 13,
      lineHeight: 1,
      fontFamily: 'inherit',
    }

    function FuelGauge(props) {
      var tiny = !!props.tiny
      var known = typeof props.fraction === 'number' && isFinite(props.fraction)
      var f = known ? Math.max(0, Math.min(1, props.fraction)) : 0
      var start = 180
      var sweep = 180
      var cx = 110
      var cy = 102
      var r = 80
      var sp = polar(cx, cy, r, start)
      var ep = polar(cx, cy, r, start + sweep)
      var bg = 'M ' + sp[0].toFixed(2) + ' ' + sp[1].toFixed(2) + ' A ' + r + ' ' + r + ' 0 0 1 ' + ep[0].toFixed(2) + ' ' + ep[1].toFixed(2)
      var cur = start + sweep * f
      var cp = polar(cx, cy, r, cur)
      var prog = known && f > 0.001 ? 'M ' + sp[0].toFixed(2) + ' ' + sp[1].toFixed(2) + ' A ' + r + ' ' + r + ' 0 0 1 ' + cp[0].toFixed(2) + ' ' + cp[1].toFixed(2) : null
      var low = known && f < 0.2
      var fuelColor = low ? C.warn : C.accent
      var children = []
      children.push(h('circle', { key: 'dial', cx: cx, cy: cy, r: 84, fill: tiny ? 'transparent' : C.surface2, opacity: tiny ? 0 : 0.55 }))
      children.push(h('path', { key: 'bg', d: bg, fill: 'none', stroke: C.border2, strokeWidth: 10, strokeLinecap: 'round', opacity: 0.7 }))
      if (prog) children.push(h('path', { key: 'prog', d: prog, fill: 'none', stroke: fuelColor, strokeWidth: 10, strokeLinecap: 'round', style: low ? undefined : { filter: 'drop-shadow(0 0 4px ' + C.accent + ')' } }))
      if (!tiny) {
        for (var i = 0; i <= 4; i++) {
          var ang = start + (sweep * i) / 4
          var p1 = polar(cx, cy, 68, ang)
          var p2 = polar(cx, cy, 78, ang)
          children.push(h('line', { key: 't' + i, x1: p1[0].toFixed(1), y1: p1[1].toFixed(1), x2: p2[0].toFixed(1), y2: p2[1].toFixed(1), stroke: C.sub, strokeWidth: i % 2 === 0 ? 2 : 1, opacity: 0.9 }))
        }
        var lpE = polar(cx, cy, 55, 180)
        var lpH = polar(cx, cy, 55, 270)
        var lpF = polar(cx, cy, 55, 360)
        children.push(h('text', { key: 'e', x: lpE[0].toFixed(1), y: lpE[1].toFixed(1), fill: C.sub, fontSize: 13, fontFamily: MONO, textAnchor: 'middle', dominantBaseline: 'middle' }, 'E'))
        children.push(h('text', { key: 'h', x: lpH[0].toFixed(1), y: lpH[1].toFixed(1), fill: C.sub, fontSize: 10, fontFamily: MONO, textAnchor: 'middle', dominantBaseline: 'middle' }, '½'))
        children.push(h('text', { key: 'f', x: lpF[0].toFixed(1), y: lpF[1].toFixed(1), fill: C.sub, fontSize: 13, fontFamily: MONO, textAnchor: 'middle', dominantBaseline: 'middle' }, 'F'))
      }
      if (known) {
        children.push(
          h('line', {
            key: 'needle',
            x1: cx,
            y1: cy + 2,
            x2: cx,
            y2: cy - 62,
            stroke: low ? C.warn : C.text,
            strokeWidth: tiny ? 7 : 3.2,
            strokeLinecap: 'round',
            transform: 'rotate(' + (cur + 90).toFixed(2) + ' ' + cx + ' ' + cy + ')',
          }),
        )
      }
      children.push(h('circle', { key: 'cap', cx: cx, cy: cy, r: tiny ? 11 : 7, fill: C.surface, stroke: known ? fuelColor : C.sub, strokeWidth: tiny ? 5 : 2.4 }))
      return h(
        'svg',
        {
          viewBox: '0 0 220 150',
          width: tiny ? 104 : 140,
          height: tiny ? 71 : 95,
          'aria-hidden': true,
          style: { display: 'block', overflow: 'visible', flexShrink: 0, marginBottom: 0 },
        },
        children,
      )
    }

    // ---- full dashboard (pure, takes a useDashboard() state) ----------------
    function DashboardPanel(props) {
      var state = props.state || {}
      var narrow = !!props.narrow
      var data = state.data
      var error = state.error
      var g = gaugeValue(state)
      var d = data || {}
      var today = d.today || { calls: 0, tokens: 0, cost: 0, plans: [] }
      var plans = today.plans || []
      var has = !!data
      // Fuel gauge: default follows the provider actually in use; arrows switch.
      var fuelPair = useFuelSelection()
      var fuelSel = fuelPair[0]
      var setFuelSel = fuelPair[1]
      var fuel = d.fuel || { plans: [] }
      var fuelPlans = fuel.plans || []
      var chosenFuel = pickFuel(fuel, fuelSel)
      var fr = fuelReadout(chosenFuel)
      var fuelFrac = chosenFuel && chosenFuel.kind === 'credits' && chosenFuel.ok ? chosenFuel.remainingFraction : null
      function cycleFuel(delta) {
        if (fuelPlans.length < 2) return
        var idx = 0
        for (var fi = 0; fi < fuelPlans.length; fi++) if (chosenFuel && fuelPlans[fi].provider === chosenFuel.provider) idx = fi
        var next = fuelPlans[(idx + delta + fuelPlans.length) % fuelPlans.length]
        setFuelSel(next.provider)
      }
      var src = g.src
      var statusText = g.active ? (g.ttft == null ? '等待首字' : '生成中') : g.speed == null ? '空闲' : '空闲 · 上次'
      var modelLine = src && src.model ? (src.provider ? src.provider + ' / ' : '') + src.model : '还没有模型调用'
      var speedText = g.speed == null ? '--' : (g.estimated ? '≈' : '') + g.speed.toFixed(1)
      var callsText = has ? fmtInt(today.calls) : '--'
      var tokensText = has ? fmtTokens(today.tokens) : '--'
      var costText = has ? '¥' + (Number(today.cost) || 0).toFixed(2) : '--'
      var liveBadge = g.active
        ? h(
            'span',
            {
              style: {
                fontSize: 8.5,
                fontWeight: 700,
                letterSpacing: 0.6,
                padding: '1px 5px',
                borderRadius: 4,
                color: C.accent,
                border: '1px solid ' + C.accent,
                lineHeight: 1.3,
              },
            },
            'LIVE',
          )
        : null
      var badge = h(
        'span',
        { style: { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 10, color: g.active ? C.ok : C.sub, whiteSpace: 'nowrap' } },
        h('span', {
          style: {
            width: 6,
            height: 6,
            borderRadius: '50%',
            background: g.active ? C.ok : C.idle,
            boxShadow: g.active ? '0 0 6px ' + C.ok : 'none',
          },
        }),
        statusText,
      )

      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: narrow ? 4 : 10, color: C.text, fontSize: 12, lineHeight: 1.35, fontFamily: 'inherit' } },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 } },
          h(HeaderMark),
          h('span', { style: { fontSize: 11.5, fontWeight: 650, letterSpacing: 0.4, whiteSpace: 'nowrap' } }, TITLE),
          liveBadge,
          badge,
        ),
        error ? h('div', { style: { fontSize: 10.5, color: C.err } }, '读数失败：' + error) : null,
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: narrow ? 5 : 8, minWidth: 0 } },
          h(
            'div',
            { style: { display: 'flex', gap: narrow ? 4 : 10, alignItems: 'flex-start', justifyContent: 'center', minWidth: 0 } },
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flex: narrow ? '1 1 0' : '0 0 auto', minWidth: 0 } },
              h(SpeedGauge, { speed: g.speed, active: g.active, max: g.max, tiny: narrow, small: !narrow }),
              h(
                'div',
                { style: { display: 'flex', alignItems: 'baseline', gap: 4, fontFamily: MONO }, title: g.active ? '本次请求的输出速度' + (g.estimated ? '（生成中，按已输出字符估算）' : '') : '上一次请求的输出速度' },
                h('span', { style: { fontSize: narrow ? 18 : 22, fontWeight: 700, lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: g.speed == null ? C.sub : C.text } }, speedText),
                h('span', { style: { fontSize: 9.5, color: C.sub } }, g.estimated && g.active ? 'tok/s 估' : 'tok/s'),
              ),
              narrow ? null : h('div', { title: modelLine, style: { fontSize: 8.5, color: C.sub, maxWidth: 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, modelLine),
            ),
            h(
              'div',
              { style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, flex: narrow ? '1 1 0' : '0 0 auto', minWidth: 0 } },
              h(FuelGauge, { fraction: fuelFrac, tiny: narrow }),
              h(
                'div',
                {
                  style: { display: 'flex', alignItems: 'baseline', gap: 4, fontFamily: MONO },
                  title: chosenFuel ? chosenFuel.name + (chosenFuel.error ? ' · ' + chosenFuel.error : '') : '暂无套餐',
                },
                h('span', { style: { fontSize: narrow ? 18 : 22, fontWeight: 700, lineHeight: 1, fontVariantNumeric: 'tabular-nums', color: C.text } }, fr.big),
                h('span', { style: { fontSize: 9, color: C.sub, whiteSpace: 'nowrap' } }, fr.unit),
              ),
              h('div', { title: fr.sub || (chosenFuel ? chosenFuel.name : ''), style: { fontSize: 8.5, color: C.sub, maxWidth: narrow ? 108 : 150, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' } }, fr.sub || (chosenFuel ? chosenFuel.name : '暂无套餐')),
            ),
          ),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', justifyContent: 'center', flexWrap: 'wrap', gap: 4, fontSize: narrow ? 9 : 10, color: C.sub, minWidth: 0 } },
            h('span', { style: { whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: narrow ? 156 : 230, minWidth: 0 } }, '油量 · ' + (chosenFuel ? chosenFuel.name : '暂无套餐')),
            h('button', { type: 'button', title: '上一个套餐', onClick: function () { cycleFuel(-1) }, style: FUEL_BTN_STYLE }, '‹'),
            h('button', { type: 'button', title: '下一个套餐', onClick: function () { cycleFuel(1) }, style: FUEL_BTN_STYLE }, '›'),
          ),
          narrow
            ? h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 10, rowGap: 2, fontSize: 9.5, color: C.sub, lineHeight: 1.3 } },
                h('span', { title: '首字节 TTFT（实测流式首片）' }, 'TTFT ', h('b', { style: INLINE_VALUE_STYLE }, fmtMs(g.ttft))),
                h('span', { title: '今日调用次数' }, '调用 ', h('b', { style: INLINE_VALUE_STYLE }, callsText)),
                h('span', { title: '今日 Token（含缓存读写）' }, 'Token ', h('b', { style: INLINE_VALUE_STYLE }, tokensText)),
                h('span', { title: '今日花费（账本口径，¥0.00 多为套餐内流量）' }, '花费 ', h('b', { style: INLINE_VALUE_STYLE }, costText)),
              )
            : h(
                'div',
                { style: { width: '100%', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 } },
                h(StatCard, {
                  label: '首字节 TTFT',
                  value: fmtMs(g.ttft),
                  title:
                    (g.active ? '本次请求' : '上一次请求') +
                    '的首字节时间（实测流式首片）' +
                    (g.active ? '；顶部状态显示本次' : '；顶部状态显示空闲 · 上次'),
                }),
                h(StatCard, { label: '今日调用', value: callsText, unit: has ? '次' : '' }),
                h(StatCard, {
                  label: '今日 Token',
                  value: tokensText,
                  title: '今日 Token 含缓存读写：入 ' + fmtInt(today.inputTokens) + ' · 出 ' + fmtInt(today.outputTokens) + ' · 缓存读 ' + fmtInt(today.cacheReadTokens),
                }),
                h(StatCard, { label: '今日花费', value: costText, title: '来自 DSH 本地用量账本；套餐内流量通常记为 ¥0.00' }),
              ),
        ),
        h(
          'div',
          { style: { display: 'flex', flexDirection: 'column', gap: narrow ? 3 : 7 } },
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 10, color: C.sub } },
            h('span', null, '各套餐消耗 · 今日'),
            plans.length > 0 ? h('span', null, plans.length + ' 个渠道') : null,
          ),
          plans.length === 0
            ? h('div', { style: { fontSize: 11, color: C.sub, padding: '4px 0' } }, data ? '今天还没有模型调用' : '读取中…')
            : plans.map(function (p) {
                return h(PlanRow, { key: p.provider, plan: p, total: today.tokens, compact: narrow })
              }),
        ),
        h(PlacementPicker, { narrow: narrow }),
        data && !narrow
          ? h(
              'div',
              { style: { display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 6, fontSize: 10, color: C.sub } },
              h('span', null, 'TTFT 实测 · 生成中速度估算 · Token 含缓存 · ¥0.00 多为套餐内流量'),
              h('span', null, '更新 ' + fmtClock(data.updatedAt)),
            )
          : null,
      )
    }

    // ---- composer dock strip ------------------------------------------------
    function ComposerWidget() {
      var placement = usePlacement()
      var openSt = useState(false)
      var live = useDashboard()
      var fuelPair = useFuelSelection()
      if (placement !== 'composer') return null
      var open = openSt[0]
      var setOpen = openSt[1]
      var g = gaugeValue(live)
      var d = live.data || {}
      var has = !!live.data
      var today = d.today || {}
      var fuelChosen = pickFuel(d.fuel || { plans: [] }, fuelPair[0])
      var fuelText = fuelChosen && fuelChosen.kind === 'credits' && fuelChosen.ok ? (Math.max(0, Math.min(1, fuelChosen.remainingFraction)) * 100).toFixed(0) + '%' : fuelReadout(fuelChosen).big
      var speedText = g.speed == null ? '--' : (g.estimated ? '≈' : '') + g.speed.toFixed(1)
      var stateText = g.active ? (g.ttft == null ? '等待首字' : g.estimated ? '生成中 · 估' : '生成中') : g.speed == null ? '空闲' : '空闲 · 上次'
      var kids = []
      kids.push(h(SpeedGauge, { key: 'g', speed: g.speed, active: g.active, mini: true, max: g.max }))
      if (open) {
        // Expanded: the panel below repeats the readings, so the strip becomes a header only.
        kids.push(h('span', { key: 't', style: { fontSize: 11.5, fontWeight: 650, letterSpacing: 0.4, whiteSpace: 'nowrap' } }, TITLE))
        kids.push(h('span', { key: 's', style: { fontSize: 9.5, color: g.active ? C.ok : C.sub, whiteSpace: 'nowrap' } }, g.active ? 'LIVE' : '空闲'))
        kids.push(h('span', { key: 'c', style: { marginLeft: 'auto', color: C.sub, fontSize: 10.5, flexShrink: 0 } }, '收起 ▴'))
      } else {
        kids.push(
          h(
            'span',
            { key: 'v', style: { fontFamily: MONO, fontWeight: 700, fontSize: 13, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } },
            speedText,
            h('span', { style: { fontWeight: 400, fontSize: 9.5, color: C.sub } }, ' tok/s'),
          ),
        )
        kids.push(h('span', { key: 'st', style: { fontSize: 9.5, color: g.active ? C.ok : C.sub, whiteSpace: 'nowrap' } }, stateText))
        kids.push(h(Chip, { key: 'ttft', label: 'TTFT', value: fmtMs(g.ttft) }))
        kids.push(h(Chip, { key: 'fuel', label: '油量', value: fuelText }))
        kids.push(h(Chip, { key: 'calls', label: '调用', value: has ? fmtInt(today.calls) : '--' }))
        kids.push(h(Chip, { key: 'tok', label: 'Token', value: has ? fmtTokens(today.tokens) : '--' }))
        kids.push(h(Chip, { key: 'cost', label: '花费', value: has ? '¥' + (Number(today.cost) || 0).toFixed(2) : '--' }))
        kids.push(h('span', { key: 'x', style: { marginLeft: 'auto', color: C.sub, fontSize: 10.5, flexShrink: 0 } }, '展开 ▾'))
      }
      var btn = h(
        'button',
        {
          type: 'button',
          onClick: function () {
            setOpen(!open)
          },
          title: open ? '收起 ' + TITLE : '点击展开 ' + TITLE,
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            width: '100%',
            padding: '4px 12px',
            borderRadius: 12,
            border: '1px solid ' + C.border,
            background: C.surface,
            color: C.text,
            cursor: 'pointer',
            fontFamily: 'inherit',
            fontSize: 11,
            textAlign: 'left',
            boxSizing: 'border-box',
            lineHeight: 1.3,
          },
        },
        kids,
      )
      return h(
        'div',
        { style: { display: 'flex', flexDirection: 'column', gap: 6, width: '100%', boxSizing: 'border-box' } },
        btn,
        open
          ? h(
              'div',
              {
                style: {
                  padding: 12,
                  borderRadius: 14,
                  border: '1px solid ' + C.border,
                  background: 'var(--dsw-alias-bg-overlay)',
                  backdropFilter: 'blur(18px)',
                  WebkitBackdropFilter: 'blur(18px)',
                  boxSizing: 'border-box',
                  maxHeight: '55vh',
                  overflowY: 'auto',
                },
              },
              h(DashboardPanel, { state: live }),
            )
          : null,
      )
    }

    // ---- sidebar foot pill + floating panel ---------------------------------
    function SidebarFooterWidget(props) {
      var placement = usePlacement()
      var openSt = useState(false)
      var live = useDashboard()
      if (placement !== 'left') return null
      var wide = !!(props && props.wide)
      var open = openSt[0]
      var setOpen = openSt[1]
      var g = gaugeValue(live)

      // Expanded sidebar: a persistent inline panel docked at the left sidebar
      // foot (the slot's container is a full-width flex row above Settings).
      if (wide) {
        return h(
          'div',
          { style: { flex: '1 1 0%', minWidth: 0, boxSizing: 'border-box', padding: '2px 6px 6px' } },
          h(
            'div',
            {
              role: 'region',
              'aria-label': TITLE,
              style: {
                padding: 10,
                borderRadius: 12,
                border: '1px solid ' + C.border,
                background: 'var(--dsw-alias-bg-overlay)',
                backdropFilter: 'blur(18px)',
                WebkitBackdropFilter: 'blur(18px)',
                color: C.text,
                boxSizing: 'border-box',
                maxHeight: '29vh',
                overflowY: 'auto',
              },
            },
            h(DashboardPanel, { state: live, narrow: true }),
          ),
        )
      }

      var btn = h(
        'button',
        {
          type: 'button',
          title: TITLE,
          onClick: function () {
            setOpen(!open)
          },
          style: {
            display: 'inline-flex',
            alignItems: 'center',
            gap: 5,
            height: 28,
            padding: wide ? '0 8px' : '0 5px',
            border: 'none',
            borderRadius: 8,
            background: 'transparent',
            color: C.sub,
            cursor: 'pointer',
            fontSize: 10.5,
            fontFamily: 'inherit',
            whiteSpace: 'nowrap',
            lineHeight: 1,
          },
        },
        h(SpeedGauge, { speed: g.speed, active: g.active, mini: true, max: g.max }),
        wide
          ? h(
              'span',
              { style: { fontVariantNumeric: 'tabular-nums', color: g.active ? C.text : C.sub } },
              g.speed == null ? '仪表盘' : (g.estimated ? '≈' : '') + g.speed.toFixed(0) + ' tok/s',
            )
          : null,
      )
      var panel = null
      if (open && typeof document !== 'undefined') {
        panel = ReactDOM.createPortal(
          h(
            React.Fragment,
            null,
            h('div', {
              onClick: function () {
                setOpen(false)
              },
              style: { position: 'fixed', inset: 0, zIndex: 9980, background: 'transparent' },
            }),
            h(
              'div',
              {
                role: 'dialog',
                'aria-label': TITLE,
                style: {
                  position: 'fixed',
                  left: 12,
                  bottom: 60,
                  zIndex: 9981,
                  width: 380,
                  maxWidth: 'calc(100vw - 24px)',
                  maxHeight: '75vh',
                  overflowY: 'auto',
                  padding: 12,
                  boxSizing: 'border-box',
                  borderRadius: 16,
                  border: '1px solid ' + C.border,
                  background: 'var(--dsw-alias-bg-overlay)',
                  backdropFilter: 'blur(18px)',
                  WebkitBackdropFilter: 'blur(18px)',
                  color: C.text,
                  boxShadow: '0 10px 40px rgba(0,0,0,0.35)',
                },
              },
              h(DashboardPanel, { state: live }),
            ),
          ),
          document.body,
        )
      }
      return h(React.Fragment, null, btn, panel)
    }

    // ---- right-sidebar tab --------------------------------------------------
    function RightTabBody(props) {
      var placement = usePlacement()
      var live = useDashboard()
      var info = null
      try {
        info = props && typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      } catch (e) {
        info = null
      }
      var tab = info && info.tab
      useEffect(
        function () {
          if (placement !== 'right' && tab && tab.actions && typeof tab.actions.close === 'function') {
            try {
              tab.actions.close()
            } catch (e) {}
          }
        },
        [placement],
      )
      if (placement !== 'right') return null
      return h(
        'div',
        { style: { height: '100%', overflowY: 'auto', padding: 10, boxSizing: 'border-box', color: C.text } },
        h(
          'div',
          {
            style: {
              padding: 12,
              borderRadius: 14,
              border: '1px solid ' + C.border,
              background: 'var(--dsw-alias-bg-overlay)',
              backdropFilter: 'blur(18px)',
              WebkitBackdropFilter: 'blur(18px)',
              boxSizing: 'border-box',
            },
          },
          h(DashboardPanel, { state: live }),
        ),
      )
    }

    // ---- invisible opener: when placement is right, open our tab ------------
    var pluginCtx = null

    function RightOpener(props) {
      var placement = usePlacement()
      var sid = props && props.sessionId
      useEffect(
        function () {
          if (placement !== 'right' || !sid || !pluginCtx) return
          try {
            var sr = null
            try {
              if (typeof pluginCtx.get === 'function') sr = pluginCtx.get('sidebarRight')
            } catch (e) {}
            if (!sr) sr = pluginCtx.sidebarRight
            if (sr && typeof sr.openTabIn === 'function') sr.openTabIn(sid, TAB_KIND, { openMode: 'foreground' })
          } catch (e) {}
        },
        [placement, sid],
      )
      return null
    }

    // ---- plugin body --------------------------------------------------------
    function apply(ctx) {
      pluginCtx = ctx

      function service(name) {
        try {
          if (typeof ctx.get === 'function') {
            var s = ctx.get(name)
            if (s) return s
          }
        } catch (e) {}
        return ctx[name]
      }

      // Right-sidebar tab type ("小鲸鱼仪表盘").
      var tabs = service('sidebarRightTabs')
      if (tabs && typeof tabs.register === 'function') {
        ctx.effect(function () {
          return tabs.register({
            id: VIEW_ID,
            kind: TAB_KIND,
            title: function () {
              return TITLE_SHORT
            },
          })
        }, 'whale-dashboard: right tab type')

        ctx.slots.inject('sidebar.right.pane.tab', function () {
          return ctx.slots.register({ name: 'sidebar.right.pane.tab', key: VIEW_ID }, RightTabBody)
        })
      }

      // Closing the right tab by hand should not leave the dashboard orphaned:
      // it falls back to the composer strip (programmatic close during a
      // placement switch sees the new placement and is ignored).
      var sright = service('sidebarRight')
      if (sright && typeof sright.registerCloseHandler === 'function') {
        try {
          ctx.effect(function () {
            return sright.registerCloseHandler(TAB_KIND, function () {
              if (placementState.value === 'right') setPlacement('composer')
            })
          }, 'whale-dashboard: right tab close handler')
        } catch (e) {}
      }

      // Composer dock: strip + invisible opener.
      ctx.slots.inject('conversation.composer.dock', function () {
        return ctx.slots.register({ name: 'conversation.composer.dock', id: 'whale-dashboard-composer', order: 92 }, ComposerWidget)
      })
      ctx.slots.inject('conversation.composer.dock', function () {
        return ctx.slots.register({ name: 'conversation.composer.dock', id: 'whale-dashboard-opener', order: 93 }, RightOpener)
      })

      // Left sidebar foot: compact pill beside Settings.
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register({ name: 'sidebar.footer.action', id: 'whale-dashboard-pill', order: 40 }, SidebarFooterWidget)
      })
    }

    module.exports.name = 'whale-dashboard-client'
    module.exports.inject = ['slots']
    module.exports.apply = apply
    return module.exports
  },
})
