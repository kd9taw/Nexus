// What the shell's navigation looks like on the page, read in real Chrome: one expression the shell's probes
// share (shell-probe.mjs, laptopfit-probe.mjs), so "navigation never scrolls" means one thing everywhere.
//
// It answers, for the page as it stands (nothing scrolled, nothing opened):
//   · every AREA button and every SECTION button of the area on screen: is it wholly inside the window, and the
//     topmost thing at its centre (so it can be pressed where it is drawn)?
//   · do the global bar, its second row or either nav scroll, or clip (an `overflow` that is not `visible`, or more
//     content than box)? Does the page scroll sideways? Does anything in either bar run past either edge of the
//     window (a control there cannot be reached, and nothing scrolls to bring it back)?
//   · how many lines do the bar and the row take, how tall are they (in the app's own px), and what is the bar's fit
//     level (shell/useBarFit)?
//   · are the things that never leave the bar on screen: the callsign, the TX lamp, CAT, the clock?
//   · the Dashboard switch (drawn beside a cockpit): is it the bar's own, in the bar's line, on screen and on top?
// Null before the app has published this window's size (a layout it never paints).
export const NAV = `(() => {
  const d = document.documentElement
  const bar = document.querySelector('header.shell-bar')
  if (!bar || !d.getAttribute('data-viewport')) return null
  const z = parseFloat(getComputedStyle(d).getPropertyValue('--ui-zoom')) || 1
  const vwE = parseFloat(d.style.getPropertyValue('--vw-eff')), vhE = parseFloat(d.style.getPropertyValue('--vh-eff'))
  if (!Number.isFinite(vwE) || Math.abs(vwE * z - innerWidth) > 1 || Math.abs(vhE * z - innerHeight) > 1) return null
  const row = document.querySelector('.shell-row')
  const r1 = (v) => Math.round(v * 10) / 10
  const drawn = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 }
  const inside = (e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5 }
  const onTop = (e) => { const r = e.getBoundingClientRect(); const t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return t != null && (t === e || e.contains(t)) }
  const label = (e) => (e.textContent || '').trim().slice(0, 24)
  const areas = [...bar.querySelectorAll('.shell-areas > .shell-area')]
  const sections = row ? [...row.querySelectorAll('.shell-sections > button')] : []
  const hidden = [...areas, ...sections].filter((e) => !(inside(e) && onTop(e))).map(label)
  // A box that scrolls or clips: more content than box, or an overflow that is not visible.
  const boxes = [bar, row, bar.querySelector('.shell-areas'), row?.querySelector('.shell-sections')].filter(Boolean)
  const scrollers = boxes.filter((e) => { const cs = getComputedStyle(e)
    return e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1 || cs.overflowX !== 'visible' || cs.overflowY !== 'visible' }).map((e) => e.className.split(' ')[0])
  const lines = (el) => new Set([...el.children].filter(drawn).map((e) => { const r = e.getBoundingClientRect(); return Math.round((r.top + r.height / 2) / (10 * z)) })).size
  const must = { call: bar.querySelector(':scope > .mycall'), lamp: bar.querySelector(':scope > .txrx-indicator'), cat: bar.querySelector(':scope > .shell-cat'), utc: bar.querySelector(':scope > .utc-clock') }
  const everything = [...bar.querySelectorAll('*'), ...(row ? row.querySelectorAll('*') : [])].filter((e) => drawn(e) && !e.closest('.status-lane'))
  const stop = row?.querySelector('.op-controls [data-stop-control="stop-tx"]')
  const stopBox = (() => { if (!stop) return null
    const q = stop.getBoundingClientRect()
    let covered = 0
    for (let i = 0; i < 5; i++) for (let j = 0; j < 3; j++) { const x = q.left + q.width * (0.12 + 0.19 * i), y = q.top + q.height * (0.2 + 0.3 * j)
      const t = x < 0 || y < 0 || x >= innerWidth || y >= innerHeight ? null : document.elementFromPoint(x, y)
      if (!(t === stop || (t && stop.contains(t)))) covered++ }
    const cluster = stop.closest('.op-controls'), rr = row.getBoundingClientRect(), cs = getComputedStyle(row)
    return { box: [q.left, q.top, q.width, q.height].map(r1), inside: inside(stop), covered, h: r1(q.height / z), disabled: stop.disabled,
      order: [...cluster.querySelectorAll('button')].map((b) => b.textContent.trim().replace(/^TX (On|Off)$/, 'TX On/Off')),
      last: row.lastElementChild === cluster,
      // How far the four stand from the row's right edge (its padding aside), in the app's px.
      fromRight: r1((rr.right - parseFloat(cs.paddingRight) * z - cluster.getBoundingClientRect().right) / z) } })()
  const chipsInline = bar.querySelectorAll('.shell-now > .now-bar > .nb-chip').length
  return {
    vp: d.getAttribute('data-viewport'), zoom: z, fit: Number(bar.dataset.fit), effW: Math.round(vwE),
    barH: r1(bar.getBoundingClientRect().height / z), rowH: row ? r1(row.getBoundingClientRect().height / z) : 0,
    barLines: lines(bar), rowLines: row ? lines(row) : 0,
    areas: areas.length, sections: sections.length, hidden, scrollers,
    pageSideways: Math.max(0, document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth),
    scrolled: Math.round(scrollY + scrollX),
    // Past EITHER edge: a row packed to the right runs off the left when it is too wide.
    pastEdge: Math.max(0, Math.round(Math.max(...everything.map((e) => e.getBoundingClientRect().right)) - innerWidth), Math.round(-Math.min(...everything.map((e) => e.getBoundingClientRect().left)))),
    mustMissing: Object.entries(must).filter(([, e]) => !e || !inside(e)).map(([k]) => k),
    has: { brand: !!bar.querySelector('.shell-brand'), version: !!bar.querySelector('.app-version'), nowButton: !!bar.querySelector('.shell-now-btn'), chipsInline, hz: !!bar.querySelector('.shell-dial-hz'), dialControl: !!bar.querySelector('.shell-dial .freq-control') },
    caps: [...areas, ...sections, ...(row ? row.querySelectorAll('.shell-row-label') : [])].filter((e) => { const cs = getComputedStyle(e); return cs.fontVariantCaps !== 'normal' }).map(label),
    stop: stopBox,
    // The Dashboard switch, wherever the page holds one: the bar's own child, or (a fault) among the NOW chips.
    dash: (() => { const all = [...document.querySelectorAll('.nb-rail')].filter((e) => !e.closest('[hidden]'))
      const e = all[0]
      if (!e) return { count: 0 }
      const q = e.getBoundingClientRect(), b = bar.getBoundingClientRect()
      return { count: all.length, inBar: e.parentElement === bar, inNow: !!e.closest('.shell-now'), inside: inside(e), onTop: drawn(e) && onTop(e), disabled: e.disabled,
        inLine: q.top >= b.top - 0.5 && q.bottom <= b.bottom + 0.5, h: r1(q.height / z), w: r1(q.width / z), icon: !!e.querySelector('svg') && drawn(e.querySelector('svg')),
        word: !!e.querySelector('.nb-k'), name: e.getAttribute('aria-label'), pressed: e.getAttribute('aria-pressed'), x: r1(q.left + q.width / 2), y: r1(q.top + q.height / 2) } })(),
  }
})()`
