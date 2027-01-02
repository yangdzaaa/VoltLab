'use strict'

// Keep the original strings and scientific/state values unchanged.
const previewLabel = (zh, en) => typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)

const previewMethodName = (id, zh) => typeof uiLanguage === 'undefined' || !uiLanguage.methodName ? zh : uiLanguage.methodName(id, zh)

function showPlanSurface() {
  const blank = view === 'wave' && $('showWave')?.getAttribute?.('aria-pressed') !== 'true'
  document.body.classList.toggle('blankWave', blank)
  if (view === 'wave') {
    text('plotName', previewMethodName(tech, methods[tech][0]) + (blank ? '' : previewLabel(' · 设定波形', ' · Set waveform')))
    text('showWave', blank ? previewLabel('查看设定波形', 'Show set waveform') : previewLabel('收起设定波形', 'Hide set waveform'))
  }
  return blank
}

const styles = {}
function switchView(v) {
  const changed = view !== v
  conditionScope.switch(v)
  if (changed) {
    plotNav.tool('')
    styles[view] = paper()
    $('styleForm').reset()
    formSet($('styleForm'), styles[v] || {})
    panel(false)
    document.body.classList.remove('focus')
    text('focus', previewLabel('展开', "Expand"))
  }
  view = v
  document.body.classList.toggle('planView', v === 'wave')
  for (const id of ['wave', 'curve']) $(id).classList.toggle('selected', v === id)
  text('analysisTab', v === 'wave' ? uiLanguage.label('实验条件', 'Conditions') : uiLanguage.label('分析', 'Analysis'))
  $('resultTab').hidden = v !== 'curve'
  desk.decorate($('focus'))
  $('windowBar').hidden = v !== 'curve' || $('mode').value !== 'window'
  if (v === 'curve') {
    $('detail').hidden = true
    updateSelection()
  } else {
    showResistor(false)
    $('resultTitle').hidden = false
    $('measureNote').hidden = true
    text('plotName', previewMethodName(tech, methods[tech][0]) + previewLabel(' · 设定波形', " · Set waveform"))
  }
  schedule(0)
}
function payload() {
  const ids = checked(),
    k = files[ids[0]]?.[1]
  const o = {
    ...Object.fromEntries(new FormData($('options'))),
    area: conditionScope.area(),
    limit: $('limit').value,
    ref: ref(),
    paper: paper(),
  }
  if (view === 'curve' && !playing && ids.length && !internalSelection(ids) && !we1Selection(ids))
    o.conditionMode = conditionScope.mode()
  if (['original', 'recorded'].includes(o.basis)) {
    delete o.ref
    o.shift = ''
  }
  if (we1Selection(ids)) {
    o.basis = 'original'
    delete o.ref
    o.shift = ''
  }
  if (internalSelection(ids) || we1Selection(ids)) {
    o.area = ''
    o.r = ''
    o.currentSign = 'record'
    if (!we1Selection(ids)) delete o.basis
    delete o.ref
  }
  if (k !== 'E') {
    o.r = ''
    o.cycle = ''
    o.scan = ''
  }
  if (
    ids.length !== 1 ||
    !['STEP', 'CA', 'CC', 'SSF'].includes(files[ids[0]]?.[4]) ||
    !['raw', 'chargeTime', 'ssfSweep', 'ssfHold'].includes(o.mode)
  )
    delete o.stageTail
  if (o.mode !== 'netCharge') delete o.beResidual
  if (o.mode !== 'fourier') delete o.ftView
  if (!o.ftView || +o.limit < 100 || o.ftAlignment !== 'aligned') delete o.ftAlignment
  if (!o.ftView || !/^(all|h[1-6])$/.test(o.ftView)) delete o.ftMethod
  if (o.mode === 'report') o.quant = quant.get()
  if (o.mode === 'cvmodel') o.cvmodel = cvSim.get()
  if (o.mode === 'circuit') o.circuit = circuits.get()
  if (o.mode !== 'manual') delete o.manualData
  if (!['autopeak', 'manual', 'window'].includes(o.mode) || o.peakStyle !== 'outline') delete o.peakStyle
  if (o.mode === 'autopeak') {
    if ($('options').elements.cycle.parentElement.hidden) o.cycle = ''
    if ($('options').elements.scan.parentElement.hidden) o.scan = ''
    o.r = ''
  }
  if (['manual', 'special', 'corrosion', 'cvmodel', 'fourier'].includes(o.mode)) {
    o.cycle = ''
    o.scan = ''
    o.r = ''
  }
  if (o.mode === 'transform') {
    o.cycle = ''
    o.r = ''
  }
  if (o.mode === 'window') {
    o.cycle = ''
    if (k !== 'E') o.relationship = 'curve'
  }
  if (activeSteps().length) o.recipe = activeSteps()
  if (linked && !internalSelection(ids) && !we1Selection(ids)) o.conditionsFrom = linked
  return { ids, o }
}
// A successful preview identifies which exact sampling rows the user saw.
// Rebase after display-scale edits only; a deliberate new range or selection
// is never interpreted as a request to move an old sampling interval.
const anchorReview = (() => {
  let previous = null
  const scale = (o) => JSON.stringify([
    o.basis, o.ref, o.area, o.conditionMode, o.currentSign,
    o.paper?.unit, o.paper?.chargeUnit, o.paper?.voltageUnit,
  ])
  const sameIds = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  return {
    reset() { previous = null },
    remember(p) { previous = { p: structuredClone(p), scope: chartNotes.key() } },
    async change(p, rev) {
      const old = previous
      if (!old || playing || !sameIds(old.p.ids, p.ids) || scale(old.p.o) === scale(p.o))
        return { p }
      const source = structuredClone(old.p.o)
      // Annotation edits can be made immediately before a scale edit, while
      // their own render is still queued. Use the latest source-scope layer,
      // not a stale list of indexes from the previously rendered payload.
      const currentLayer = chartNotes.forKey(old.scope)
      if (currentLayer) source.paper.annotations = currentLayer
      else delete source.paper.annotations
      if (!['raw', 'window'].includes(source.mode) || source.mode !== p.o.mode ||
          (!source.paper?.annotations?.items?.some(m => m.point) &&
           !(source.mode === 'window' && source.fromX && source.toX)))
        return { p }
      const change = await api('rebaseAnchors', { ids: p.ids, before: source, after: p.o })
      if (rev !== revision || old !== previous) return { p }
      let commitFields
      if (change.window) {
        // Do not mutate controls before the preview succeeds. A rapid second
        // scale edit must still refer to the last successfully rendered range.
        p = structuredClone(p)
        p.o.fromX = String(change.window[0])
        p.o.toX = String(change.window[1])
        if (change.windowCleared) p.o.relationship = 'curve'
        const existing = chartNotes.forPayload(p)
        if (existing) p.o.paper.annotations = existing
        else delete p.o.paper.annotations
        commitFields = () => {
          $('fromX').value = p.o.fromX
          $('toX').value = p.o.toX
          if (change.windowCleared) $('relationship').value = 'curve'
          chartNotes.sync()
        }
      }
      const transfer = chartNotes.migrate(old.scope, change.annotations, p)
      if (transfer) p.o.paper.annotations = transfer.layer
      return { p, transfer, commitFields, cleared: change.windowCleared }
    },
  }
})()

function schedule(ms = 220, retain = false) {
  projectMenu.check()
  if (view === 'curve') hand.sync()
  plotNav.before()
  chartNotes.sync()
  const missing =
    view === 'curve' &&
    $('options').elements.basis.value === 'original' &&
    checked().some((i) => files[i][5] === 'unscaled')
  $('strip').classList.toggle('nativeVoltage', missing)
  $('nativeStatus').hidden = !missing
  const passive = we1Selection()
  $('strip').classList.toggle('we1Voltage', passive)
  $('we1Status').hidden = !passive
  if (playing) return configureLive(ms)
  clearTimeout(timer)
  const r = ++revision
  const blank = showPlanSurface()
  for (const id of ['xlsx', 'png', 'svg', 'pdf', 'snapshot', 'vlt', 'preferredExport']) $(id).disabled = true
  if (retain) $('plot').classList.add('pending')
  else {
    $('plot').removeAttribute('src')
    $('empty').hidden = false
  }
  renderChecks([])
  text('empty', blank ? '' : previewLabel('正在更新…', "Updating…"))
  text('readout', '')
  text('notes', '')
  text('shift', internalSelection() ? previewLabel('内置电阻 · 不换算 RHE', "Internal resistor · No RHE conversion") : 'RHE …')
  clearMetrics()
  for (const line of $('files').children) line.style.removeProperty('--series')
  text('source', view === 'wave' ? '' : previewLabel('文件数据', "File data"))
  $('play').disabled = view === 'wave' || !payload().ids.length
  timer = setTimeout(async () => {
    try {
      const internal = internalSelection(),
        passive = we1Selection()
      // Experiment preview gets its own reference result directly from the
      // validated plan. Incomplete raw conditions are not a conversion error.
      const needsRef =
        !internal &&
        !passive &&
        view !== 'wave' &&
        ['E', 'V', 'ZE'].includes(files[checked()[0]]?.[1]) &&
        $('options').elements.basis.value === 'raw'
      const shift = needsRef ? await api('reference', ref()) : null
      if (r !== revision) return
      const original = view === 'curve' && $('options').elements.basis.value === 'original'
      const individual = view === 'curve' && $('options').elements.basis.value === 'recorded'
      text(
        'shift',
        internal
          ? previewLabel('内置电阻 · 不换算 RHE', "Internal resistor · No RHE conversion")
          : passive
            ? previewLabel('WE1 原始读数 · 不换算 RHE', "WE1 raw reading · No RHE conversion")
            : needsRef
              ? previewLabel('RHE = E参比 ', "RHE = E_ref ") + signed(shift) + ' V'
              : missing
                ? previewLabel('未记录参比 · 显示原始电位', "Reference not recorded · Show raw potential")
                : original
                  ? previewLabel('原始电位 · 不换算 RHE', "Raw potential · No RHE conversion")
                  : individual
                    ? previewLabel('各记录参比 · 分别换算 RHE', "Record-specific reference · Separate RHE conversions")
                    : previewLabel('当前数据不换算电位', "No potential conversion for current data"),
      )
      if (view === 'wave') {
        anchorReview.reset()
        const d = await api('wave', { ...row(), paper: paper(), detail: planDetails })
        if (r !== revision) return
        text(
          'shift',
          d.shift == null
            ? previewLabel('相对参比电极', 'Potential vs. reference')
            : currentBasis === 'rhe'
              ? previewLabel('RHE 输入 · 实际 E参比 = RHE ', "RHE input · Actual E_ref = RHE ") + signed(-d.shift) + ' V'
              : previewLabel('原始参比输入 · RHE = E参比 ', "Raw reference input · RHE = E_ref ") + signed(d.shift) + ' V',
        )
        if (!blank) {
          plotNav.shown(d.geometry, [d.unit, d.axis])
          image(d.img)
        } else {
          $('plot').removeAttribute('src')
          $('plot').classList.remove('pending')
          $('empty').hidden = true
        }
        const keys = Object.keys(d.values)
        const showRhe = keys.some(k => d.values[k][0] != null)
        text('resultTitle', keys.length
          ? previewLabel('电位 / V', 'Potential / V')
          : previewLabel('采集参数', 'Acquisition'))
        if (keys.length) {
          const table = el('table', '')
          table.className = 'setpointTable'
          const header = el('tr', '')
          header.append(el('th', previewLabel('设定', 'Setting')))
          if (showRhe) header.append(el('th', 'RHE'))
          header.append(el('th', previewLabel('参比', 'Reference')))
          table.append(header)
          for (const key of keys) {
            const tr = table.insertRow()
            tr.insertCell().textContent = fieldName(tech, key).split(' /')[0]
            for (const v of d.values[key].slice(showRhe ? 0 : 1))
              tr.insertCell().textContent = v == null ? '—' : String(Number(v.toFixed(6)))
          }
          $('notes').append(table)
        }
        planReport(d)
        const duration =
          d.duration != null
            ? (d.stopCondition?.timeLimitS != null ? '≤ ' : '') + time(d.duration)
            : tech === 'cp'
              ? previewLabel('时长随电位变化', "Duration depends on potential")
              : tech === 'psa'
                ? previewLabel('达到终止电位结束', "End at cutoff potential")
                : tech === 'be' && d.stopCondition?.timeLimitS != null
                  ? previewLabel('正式段计时截止', 'Timed main stage')
                  : previewLabel('时长待定', "Duration undetermined")
        $('readout').append(el('b', code(tech)), el('span', d.note), el('b', duration))
        text('hint', '')
        status(previewLabel('实验设计　·　', 'Experiment　·　') + previewMethodName(tech, methods[tech][0]))
      } else {
        text('resultTitle', $('mode').value === 'window' ? previewLabel('区间结果', "Range results") : previewLabel('分析结果', "Analysis results"))
        $('measureNote').classList.remove('pending')
        text('hint', '')
        text('currentRule', '')
        const p = payload()
        if (!p.ids.length) {
          $('viewTools').hidden = true
          text(
            'empty',
            files.length
              ? previewLabel('点击左侧文件名查看曲线，勾选多条可叠加', "Select a file on the left to view a trace; check several to overlay")
              : previewLabel('导入 BIN、TXT、CSV 或 TMP 查看曲线\n也可以监测目录，保存后自动加载新 BIN', "Import BIN, TXT, CSV or TMP to view traces\nOr monitor a folder to load new saved BIN files"),
          )
          status(previewLabel('等待数据', "Waiting for data"))
          return
        }
        const updated = await anchorReview.change(p, r)
        if (r !== revision) return
        const result = await api('preview', updated.p)
        const [, , names, , labels] = result
        if (r !== revision) return
        updated.commitFields?.()
        updated.transfer?.commit()
        anchorReview.remember(updated.p)
        display(result)
        if (updated.cleared)
          text('hint', previewLabel('各曲线无法保留同一物理选区，已清空，请重新选择。', 'The same physical interval cannot be retained for all curves. Select a new range.'))
        text(
          'source',
          (+p.o.limit < 100 ? previewLabel('回看 ', "Reviewing ") + p.o.limit + '% · ' : '') +
            (axes.fit ? p.ids.length + previewLabel(' 组数据', " datasets") : names.length + previewLabel(' 条曲线', " traces")),
        )

        for (const id of ['xlsx', 'png', 'svg', 'pdf', 'snapshot', 'vlt', 'preferredExport'])
          $(id).disabled = +p.o.limit < 100 || !!axes.warning
        if (axes.warning) {
          status(axes.warning)
          return
        }
        status(labels.join('　/　') + '　　' + names.map((n, i) => i + 1 + ' · ' + n).join('　'))
      }
    } catch (e) {
      if (r === revision) {
        $('plot').removeAttribute('src')
        $('empty').hidden = false
        text('empty', typeof runtimeNotice === 'function' ? runtimeNotice(e.message) : e.message)
        text('measureNote', typeof runtimeNotice === 'function' ? runtimeNotice(e.message) : e.message)
        issue(e)
      }
    }
  }, ms)
}
function image(src) {
  $('plot').classList.remove('pending')
  $('empty').hidden = true
  $('plot').src = 'data:image/svg+xml;base64,' + src
}
