'use strict'
let livePending = false,
  liveIssue = '',
  livePointCount = 0,
  liveSaveTarget = 0,
  liveShown = { points: -1, revision: -1 }
let stageSnapshotReady = false,
  stageSnapshotPending = false
let stageFigure = null,
  stageFigurePending = false
const stageFigureText = (zh, en) =>
  typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)
function freeze(on) {
  if (typeof helpDesk !== 'undefined') helpDesk.transition()
  playing = on
  if (typeof paintInstrument === 'function') {
    if (on && signalInput.device) paintInstrument(usbSnapshot)
    else if (!on) void refreshInstrument()
  }
  if (on) document.body.classList.remove('blankWave')
  projectMenu.check()
  for (const id of [
    'set',
    'library',
    'lower',
    'wave',
    'curve',
    'open',
    'watch',
    'load',
    'save',
    'more',
    'quant',
    'circuits',
    'cvSim',
    'ports',
    'speed',
    'demo',
    'trySignal',
  ])
    $(id).inert = on
  $('archive').title = on ? '在独立窗口浏览历史记录，当前记录保持原状态' : '浏览已保存的实验与分析记录'
  for (const id of ['png', 'svg', 'pdf', 'xlsx', 'vlt', 'preferredExport']) $(id).disabled = on
  stageSnapshotReady = false
  stageFigure = null
  text(
    'preferredExport',
    on && signalInput.active
      ? stageFigureText('阶段导出…', 'Export stage…')
      : stageFigureText('按设置导出…', 'Export defaults…'),
  )
  $('preferredExport').title =
    on && signalInput.active
      ? stageFigureText('导出当前已显示的阶段图和所选通道数据，不停止采集', 'Export the displayed stage and selected channel without stopping acquisition')
      : stageFigureText('按工作台设置的格式导出当前图', 'Export current figure in workbench default formats')
  text('vlt', on && signalInput.active ? '阶段 VLT' : 'VLT')
  $('vlt').title =
    on && signalInput.active
      ? '另存已落盘的全部原始通道；不停止采集，不含临时分析，记录标为未完成'
      : '保存当前选中曲线、原始点和分析设置。需要保留全部标记时，请到历史记录另存整份记录。'
  $('snapshot').disabled = false
  text('snapshot', on ? '标记当前时刻' : '保存分析到历史记录')
  $('limit').disabled = on
  $('finish').hidden = !on
  $('speed').hidden = on && signalInput.active
  const hardware = on && signalInput.device
  text('finish', hardware ? '停止采集' : on && signalInput.active ? '结束接收' : '结束回放')
  $('finish').classList.toggle('stopUSB', hardware)
  $('play').hidden = hardware
  $('ports').classList.toggle('isReading', hardware)
  if (on) {
    $('play').disabled = false
    $('live').title = ''
    $('snapshot').disabled = signalInput.active
    if (signalInput.active) {
      $('limit').value = 1
      text('pct', '0%')
    }
  }
  $('play').textContent = on ? 'Ⅱ　暂停' : '▶　回放'
  livePending = false
  liveIssue = ''
  liveSaveTarget = 0
  if (!on) {
    clearTimeout(timer)
    $('limit').value = 100
    text('pct', '100%')
  }
}
function configureLive(delay) {
  const id = ++revision
  clearTimeout(timer)
  livePending = true
  liveIssue = ''
  stageFigure = null
  refreshStageFigureButtons()
  $('snapshot').disabled = true
  timer = setTimeout(async () => {
    if (!playing || id !== revision) return
    try {
      const p = payload()
      const state = await api('configureLive', p)
      if (!playing || id !== revision) return
      liveShown = { points: -1, revision: -1 }
      if (signalInput.internal) text('shift', '内置电阻 · 不换算 RHE')
      else if (p.o.basis === 'original') text('shift', '原始电位 · 不换算 RHE')
      else if (state.shift != null)
        text('shift', p.o.basis === 'raw' ? 'RHE = E参比 ' + signed(+state.shift) + ' V' : '数据已是 RHE')
      $('snapshot').disabled = false
      status('临时分析已更新 · 未写入历史，请手动保存标记 · 原始记录继续写入')
    } catch (e) {
      if (id === revision && playing) {
        liveIssue = e.message
        issue(e)
        text('measureNote', e.message)
        text('readout', '输入尚未生效，保留上次有效图形')
      }
    } finally {
      if (id === revision) livePending = false
    }
  }, delay)
}
async function poll(token) {
  liveShown = { points: -1, revision: -1 }
  try {
    while (playing && token === serial) {
      const id = revision
      const info = await api('poll', liveShown)
      if (!playing || token !== serial) return
      if (info.capture && info.state !== 'running') {
        if (typeof deviceQueue !== 'undefined' && deviceQueue.active) return await deviceQueue.finish(info)
        if (trialQueue.active) return await trialQueue.finish(info)
        return signalInput.finish(info)
      }
      if (info.error) throw Error(info.error)
      if (info.capture) signalInput.syncChannel(info)
      if (
        id === revision &&
        !livePending &&
        !liveIssue &&
        $('selection').hidden &&
        !hand.busy() &&
        !plotNav.dragging()
      ) {
        if (info.frame) display(info.frame)
        if (info.waiting) {
          clearMetrics()
          text('readout', '显示原始数据，等待满足分析条件')
          text('notes', info.waiting)
          if (info.raw) {
            axes = info.raw.at(-1)
            renderChecks(axes.checks)
            image(info.raw[0])
            text('plotName', '原始数据')
          }
        }
        if (info.frame || info.raw)
          stageFigure = info.stageFigure
            ? { ...info.stageFigure, record: info.record, src: $('plot').getAttribute('src') }
            : null
        liveShown = { points: info.points, revision: info.revision }
      }
      livePointCount = info.points
      if (liveSaveTarget && info.saved >= liveSaveTarget) {
        status('标记已落盘 · 可在历史记录恢复 · 原始记录继续写入')
        liveSaveTarget = 0
      }
      if (info.capture) {
        updateStageSnapshot(info)
        refreshStageFigureButtons()
      }
      const pct = info.total > 0 ? Math.floor((info.points / info.total) * 100) : null
      $('limit').value = pct == null ? 1 : Math.max(1, pct)
      text('pct', pct == null ? info.points.toLocaleString() + ' 点' : pct + '%')
      if (info.capture) signalInput.progress(info)
      else {
        text('source', (paused ? '已暂停' : '文件回放') + ' · ' + info.points.toLocaleString() + ' 点')
        text(
          'live',
          '已存 ' +
            info.points.toLocaleString() +
            ' / ' +
            info.total.toLocaleString() +
            ' 点 · ' +
            info.saved +
            ' 次已保存分析标记' +
            (info.draft ? ' · 分析草稿未保存' : '') +
            (info.savePending ? ' · 标记正在落盘' : ''),
        )
      }
      if (info.state !== 'running') {
        if (batches.active) return await batches.finish()
        freeze(false)
        schedule(0)
        text('live', '回放已存档 · 未连接仪器')
        if (!info.error) appendRecordCopy(info.record)
        status(
          info.draft
            ? '原始点已保存 · 当前分析草稿未归档，可继续修改或手动保存分析'
            : '原始点与显式保存的分析标记已保留，可在历史记录查看',
        )
        return
      }
      await new Promise((r) => setTimeout(r, 135))
    }
  } catch (e) {
    if (token === serial) {
      if (batches.active) {
        await batches.finish(true).catch(() => {})
        issue(e)
        return
      }
      const stopped = await api('end', null).catch(() => null)
      if (signalInput.active) {
        if (typeof deviceQueue !== 'undefined' && deviceQueue.active) await deviceQueue.finish(stopped, true)
        else if (trialQueue.active) await trialQueue.finish(stopped, true)
        else signalInput.finish(stopped)
        issue(e)
        return
      }
      freeze(false)
      schedule(0)
      issue(e)
      text('live', '回放异常，检查历史记录')
    }
  }
}
function updateStageSnapshot(info) {
  stageSnapshotReady = Math.max(info.points || 0, ...(info.capture.counts || [])) >= 2
  $('vlt').disabled = !stageSnapshotReady || stageSnapshotPending
}
function stageFigureReady() {
  return (
    playing &&
    signalInput.active &&
    stageFigure?.record === signalInput.record &&
    !stageFigurePending &&
    !livePending &&
    !liveIssue &&
    $('selection').hidden &&
    !hand.busy() &&
    !plotNav.dragging() &&
    $('plot').complete &&
    $('plot').naturalWidth > 0 &&
    $('plot').getAttribute('src') === stageFigure.src
  )
}
function refreshStageFigureButtons() {
  if (!playing || !signalInput.active) return
  const disabled = !stageFigureReady()
  for (const id of ['png', 'svg', 'pdf', 'xlsx', 'preferredExport']) $(id).disabled = disabled
}
async function exportVisibleStage(format) {
  if (!stageFigureReady())
    throw Error(stageFigureText('请等待当前阶段图更新完成', 'Wait for the stage figure to finish updating'))
  const { record, token } = stageFigure
  stageFigurePending = true
  refreshStageFigureButtons()
  try {
    const saved = await api('exportStageFigure', { record, frame: token, format })
    if (saved && (!playing || signalInput.record === record))
      status(
        stageFigureText('阶段导出已保存 · ', 'Stage export saved · ') +
          saved.counts.map((n) => n.toLocaleString()).join(' / ') +
          stageFigureText(' 点 · 原始采集不受影响 · ', ' points · Acquisition unaffected · ') +
          saved.path +
          (format === 'opju'
            ? stageFigureText(
                '（首次在 Origin 中打开需允许工程事件）',
                ' (Allow project events when first opened in Origin)',
              )
            : ''),
      )
  } finally {
    stageFigurePending = false
    refreshStageFigureButtons()
  }
}
function stageFigureDialog() {
  if (!stageFigureReady())
    throw Error(stageFigureText('请等待当前阶段图更新完成', 'Wait for the stage figure to finish updating'))
  dialog(stageFigureText('阶段导出', 'Stage export'), [
    el(
      'p',
      stageFigureText(
        '选择格式时保存当前画面，采集继续。OPJU 含可编辑图和原始数据，图片保留当前坐标范围，Excel 含图中结果和所选通道，CSV 仅含所选通道。要保留全部通道，请另存阶段 VLT。',
        'The frame shown when you select a format is saved while acquisition continues. OPJU includes an editable graph and raw data. Images preserve the current axes. Excel includes plotted results and the selected channel. CSV includes the selected channel only. Save a stage VLT for all channels.',
      ),
    ),
    ...[
      ['opju', stageFigureText('阶段 OPJU · Origin 原生图', 'Stage OPJU · Origin native graph')],
      ['png', stageFigureText('阶段 PNG', 'Stage PNG')],
      ['svg', stageFigureText('阶段 SVG · 矢量图', 'Stage SVG · vector graphic')],
      ['pdf', stageFigureText('阶段 PDF · 矢量图', 'Stage PDF · vector graphic')],
      ['xlsx', stageFigureText('阶段 Excel', 'Stage Excel')],
      ['csv', stageFigureText('阶段原始 CSV（含条件）', 'Stage raw CSV (with conditions)')],
    ].map(([format, title]) =>
      btn(title, async () => {
        $('box').close()
        await exportVisibleStage(format)
      }),
    ),
  ])
}
async function exportVisibleRecord() {
  if (!playing && !signalInput.active) return status(await api('exportRecord', payload()))
  if (!playing || !signalInput.active || !stageSnapshotReady || stageSnapshotPending) return
  const record = signalInput.record
  stageSnapshotPending = true
  $('vlt').disabled = true
  try {
    const saved = await api('snapshotLive', { record })
    if (saved)
      status(
        '阶段 VLT 已保存 · ' +
          saved.counts.map((n) => n.toLocaleString()).join(' / ') +
          ' 点 · 原始采集不受影响 · ' +
          saved.path,
      )
  } finally {
    stageSnapshotPending = false
    if (playing && signalInput.record === record) $('vlt').disabled = !stageSnapshotReady
  }
}
async function play() {
  if (playing) {
    await api('pause', !paused)
    paused = !paused
    text('play', paused ? '▶　继续' : 'Ⅱ　暂停')
    return
  }
  const p = payload()
  if (!p.ids.length || view !== 'curve') throw Error('请先选择曲线')
  await stop()
  $('play').disabled = true
  try {
    const name = await api('begin', { ...p, seconds: +$('speed').value })
    startPlayback(name)
  } finally {
    $('play').disabled = false
  }
}
function startPlayback(name) {
  clearTimeout(timer)
  revision++
  paused = false
  livePointCount = 0
  freeze(true)
  if (signalInput.active) {
    if (signalInput.sample) {
      status(
        signalInput.replay
          ? stageFigureText('样品传输回放 · 未连接仪器', 'Sample replay · No instrument connected')
          : stageFigureText('样品测量 · 采集中请保持接线', 'Sample acquisition · Keep leads connected'),
      )
      text(
        'hint',
        stageFigureText(
          '原始数据自动保存。分析调整可随时预览，点击标记后保留当前分析。',
          'Raw data is saved automatically. Preview analysis changes and mark the current analysis to save it.',
        ),
      )
    } else if (signalInput.noise) {
      status('ECN 电流输入检查 · 电极夹保持断开')
      text('hint', '显示断夹输入的电流统计。逐点保存原码和到达时间，不代表真实样品。')
    } else if (signalInput.internal) {
      status('内置电阻检查 · 电极夹保持断开')
      text('hint', '测试按设定电位显示，原码与到达时间逐点保存。')
    } else if (signalInput.we1) {
      status('WE1 模拟电解池 · 采集中请保持接线')
      text('hint', '无源模拟电解池使用原始电位。采样时间与主机收到时间分别保存。')
    } else if (signalInput.device) {
      status('USB 采集 · 电极夹保持断开')
      text('hint', '空载检查 · 原始电位和主机到达时间同时保存。图中 RHE 仅用于核对换算。')
    } else {
      status('离线分块接收 · 完整采样点自动保存')
      text('hint', '接收时可调整分析和标记时刻。暂停只影响文件读取。')
    }
    text('source', '等待首批完整采样点')
    text('empty', '等待首批完整采样点…')
    text('live', signalInput.device ? '正在核对固件与标定' : '离线接收 · 未连接仪器')
  } else {
    status('按文件点数等比例回放 · ' + name)
    text('hint', '回放中修改仅为临时分析。保存标记才归档修改，原始数据独立保存。')
  }
  $('plot').removeAttribute('src')
  text('notes', '')
  text('readout', '')
  clearMetrics()
  poll(++serial)
}
async function finishReplay() {
  if (batches.active) return batches.finish(true)

  ++serial
  clearTimeout(timer)
  if (signalInput.active) {
    if (signalInput.device || trialQueue.active) {
      text('finish', '正在停止…')
      $('finish').disabled = true
    }
    try {
      const target = signalInput.device ? { record: signalInput.record } : null
      const stopped = await api('end', target)
      if (typeof deviceQueue !== 'undefined' && deviceQueue.active) return await deviceQueue.finish(stopped, true)
      if (trialQueue.active) return await trialQueue.finish(stopped, true)
      return signalInput.finish(stopped)
    } finally {
      $('finish').disabled = false
    }
  }
  const info = await api('end').finally(() => freeze(false))
  if (info.error) throw Error(info.error)
  if (info.state === 'complete') {
    schedule(0)
    return
  }
  await restoreRecord(info.record, null, info.draftOptions)
  text('live', '已结束 · 保留 ' + info.points.toLocaleString() + ' 个已保存点')
  appendRecordCopy(info.record)
  status(
    info.draft
      ? '中止时的原始数据已保存；当前分析仍为草稿，可手动保存'
      : '当前显示中止时的数据，原文件仍在左侧列表',
  )
}
function pinLive() {
  if (signalInput.device) {
    return guard(async () => {
      const token = serial
      let note = '空载采集标记'
      if (signalInput.sample) note = signalInput.replay ? '样品传输回放标记' : '样品测量标记'
      else if (signalInput.we1) note = 'WE1 采集标记'
      else if (signalInput.internal) note = '内置电阻检查标记'
      else if (signalInput.noise) note = '断夹电流标记'
      const mark = await api('pin', { note })
      if (!playing || token !== serial) return
      liveSaveTarget = Math.max(liveSaveTarget, mark)
      status('已请求保存标记 ' + mark + ' · 采集继续，落盘后可从历史记录恢复')
    })
  }
  const field = el('input', '')
  field.id = 'pinName'
  field.maxLength = 240
  field.placeholder = '例如 还原峰出现'
  const resume = !paused
  return guard(async () => {
    if (resume) await play()
    if (!playing) return
    const token = serial
    let left = false
    const leave = () => {
      if (left || $('box').open) return
      left = true
      $('box').removeEventListener('close', leave)
      if (resume && playing && token === serial && paused) return guard(play)
    }
    const save = btn('保存标记', async () => {
      save.disabled = true
      try {
        const mark = await api('pin', { note: field.value.trim() })
        if (!field.isConnected || !playing || token !== serial) return
        liveSaveTarget = Math.max(liveSaveTarget, mark)
        $('box').close()
        // WebView2 may defer a dialog's close event when the window is hidden.
        await leave()
        status('当前数据和分析标记保存请求已提交 · 落盘后可恢复')
      } finally {
        save.disabled = false
      }
    })
    save.className = 'primary'
    dialog('标记当前时刻', [
      el(
        'p',
        signalInput.active
          ? '读取暂停。保存当前已存点的位置和分析设置。'
          : '回放暂停，保留当前位置和当前分析设置。关闭后恢复原来的播放状态。',
      ),
      line('说明', field),
      save,
    ])
    field.onkeydown = (e) => {
      if (e.key === 'Enter') save.click()
    }
    field.focus()
    $('box').addEventListener('close', leave)
  })
}

const modeName = (m) =>
  ({
    raw: '原始曲线',
    manual: '手动画线',
    window: '区间测量',
    cap: 'Cdl / ECSA',
    tafel: 'Tafel',
    special: '特征图',
    corrosion: '腐蚀分析',
    cvmodel: 'CV 模型',
    autopeak: '自动寻峰',
    transform: '数据变换',
    eis: '阻抗拟合',
    ssfSweep: '扫描分段',
    ssfHold: '阶跃分段',
    chargeTime: '累积电量',
    netCharge: '扣背景电量',
    pulseCharge: '积分窗核对',
    pulsePairs: '两组差值',
    currentRatio: '电流比',
    fourier: '谐波与频谱',
    bode: 'Bode 幅值',
    phase: 'Bode 相位',
  })[m] || m
function stampText(name) {
  return name.replace(/^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2}).*/, '$1-$2-$3  $4:$5:$6')
}
function presentRecord(all, ids, o) {
  if (view !== 'curve') switchView('curve')
  plotNav.restore()
  hand.restore()
  associate(o.conditionsFrom, ids)
  $('options').reset()
  $('styleForm').reset()
  formSet($('options'), o)
  formSet($('styleForm'), o.paper || {})
  if (!o.currentSign && +o.r) $('options').elements.currentSign.value = 'anodic'
  if (!['internal', 'we1'].includes(all[ids[0]]?.[5])) {
    if (o.ref) for (const k of ['kind', 'offset', 'temp', 'ph']) $(k).value = o.ref[k] ?? ''
    $('area').value = o.area ?? ''
  }
  assignRecipe(ids, o.recipe)
  if (o.quant) quant.restore(o.quant)
  if (o.circuit) circuits.restore(o.circuit)
  if (o.cvmodel) cvSim.restore(o.cvmodel)
  reflayout()
  mode(o.mode || 'raw')
  chartNotes.restore(o.paper?.annotations)
  drawFiles(all, ids, [], true, o)
  panel(false)
}
function historyRef(item) {
  return { file: item.file, ...(item.opened ? { opened: item.opened } : {}) }
}
function recordState(item) {
  if (item.finish === '阶段快照（采集未结束）') return '阶段快照 · 未完成'
  if (item.state === 'complete')
    return item.source === 'analysis'
      ? '分析已保存'
      : item.source === 'monitor'
        ? '监测记录已保存'
        : '流程已结束'
  if (item.state === 'stopped' && ['手动停止', '已停止'].includes(item.finish)) return '手动停止'
  if (item.finish === '异常中断') return '异常中断'
  if (item.state === 'stopped') return '记录已停止'
  return '未完成'
}
async function restoreRecord(config = null, item = null, draftOptions = null) {
  await stop()
  const data = await api(config ? 'restore' : 'importRecord', config)
  if (!data) return
  const record = data.record || data
  if (draftOptions && Array.isArray(record)) record[1] = draftOptions
  showVlt(record, data.record ? data.item : item)
}
function showVlt(data, item) {
  if (data.single) {
    const pane = el('div', '')
    pane.className = 'benchSingle'
    const explanation = data.we1 || data.points > 1
      ? `收到 ${data.points} 个读数，各通道不足两个点，保留原码供核查。`
      : '只收到一个采样点，保留读数，不绘制曲线。'
    pane.append(el('strong', data.title), el('p', explanation))
    const words = el('details', '')
    const toggle = el('summary', '')
    words.append(toggle)
    let conversions = 0
    for (const [label, value] of data.single) {
      const row = line(label, el('output', String(value)))
      if (label.startsWith('原码字节 ') || label.includes(' · 原码字节 ')) {
        words.append(row)
        conversions++
      } else pane.append(row)
    }
    if (conversions) {
      toggle.textContent = stageFigureText('查看原始读数', 'Inspect raw values') + ' (' + conversions + ')'
      pane.append(words)
    }
    if (data.unfinishedBytes) pane.append(el('p', stageFigureText(
      '末窗另存 ' + data.unfinishedBytes + ' 字节，未计入上方读数。',
      'The partial window contains ' + data.unfinishedBytes + ' additional bytes, excluded from this reading.',
    )))
    const receipt = data.frameRehearsal
      ? (typeof planLabel === 'function' ? planLabel('合成 USB 帧，未打开真实端口。', 'Synthetic USB frame; no physical port was opened.') : '合成 USB 帧，未打开真实端口。')
      : data.we1
      ? (data.closed ? '串口已关闭。' : '串口关闭未确认。') +
        (data.exitSent ? ' 已发送退出序列。' : ' 未记录退出序列。')
      : data.closed
        ? '退出序列已发送，端口已关闭。'
        : '未确认退出，请核实仪器状态。'
    pane.append(el('p', item ? recordBrowser.deviceQuality(item) || receipt : receipt))
    if (item)
      pane.append(
        el('p', [recordState(item), recordBrowser.dataQuality(item)].filter(Boolean).join(' · ')),
      )
    if (data.warning) pane.append(el('p', data.warning))
    if (item) pane.append(saveWholeRecord(item))
    pane.append(btn('返回历史记录', historyList))
    dialog(data.we1 ? 'WE1 采集记录' : 'USB 单点读数', [pane])
    return
  }
  const [[all, ids], o, state] = data
  if ($('box').open) $('box').close()
  presentRecord(all, ids, o)
  const count = all[ids[0]]?.[2]
  const summary =
    state === 'bookmark'
      ? '已恢复至标记点'
      : item
        ? recordState(item) + ' · 已恢复'
        : state === 'complete'
          ? '已恢复记录 · 流程已结束'
          : '记录未完成 · 仅加载已保存点'
  const points =
    item && state !== 'bookmark'
      ? recordBrowser.pointCount(item)
      : count
        ? count.toLocaleString() + ' 点'
        : ''
  const quality = item && state !== 'bookmark' ? recordBrowser.dataQuality(item) : ''
  const device = item && recordBrowser.deviceQuality(item)
  text(
    'live',
    [summary, points, quality, device && (state === 'bookmark' ? '整份记录：' : '') + device]
      .filter(Boolean)
      .join(' · '),
  )
  if (item?.changes) {
    const marks = btn(item.marks ? '查看 ' + item.marks + ' 个标记' : '查看分析变更', () =>
      timelineView(item),
    )
    marks.className = 'recordShortcut'
    marks.title = item.file
    $('live').append(marks)
  }
}
function appendRecordCopy(file) {
  if (!file) return
  const actions = saveWholeRecord({ file })
  for (const button of actions.children) button.classList.add('recordShortcut')
  $('live').append(actions)
}
function saveWholeRecord(item) {
  async function write(command, buttons = []) {
    for (const button of buttons) button.disabled = true
    try {
      const saved = await api(command, historyRef(item))
      if (!saved) return
      if (saved.moved) {
        Object.assign(item, {
          file: saved.file,
          opened: saved.opened,
          archiveOriginal: saved.archiveOriginal,
        })
        if (typeof schedule === 'function' && typeof view !== 'undefined' && view === 'curve') schedule(0)
      }
      const desc = [
        recordBrowser.warning(saved),
        recordState(saved),
        saved.count + ' 条曲线',
        saved.marks + ' 个标记',
        saved.changes > saved.marks ? saved.changes - saved.marks + ' 次变更' : '',
      ].filter(Boolean)
      const message = el('p', saved.path)
      message.className = 'recordLocation'
      const detail =
        command === 'archiveRecord'
          ? saved.moved
            ? '已确认目标可独立打开，原自动归档已移动。'
            : '已保存副本，未移动原归档。' +
              (saved.reason || '') +
              (saved.retained ? '\n保留位置：' + saved.retained : '')
          : '原记录已保留。'
      dialog(saved.moved ? '归档另存成功' : '已另存整份记录', [
        el('strong', desc.join(' · ')),
        message,
        el('p', detail),
        btn('返回历史记录', historyList),
        btn('完成', () => $('box').close()),
      ])
    } finally {
      for (const button of buttons) button.disabled = false
    }
  }
  // The main action follows the agreed workflow: move an eligible completed
  // automatic archive after successful verified publication. There is still
  // a distinct, explicit copy action and no change to the backend safeguards.
  const label = (zh, en) => typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)
  const actions = el('span', '')
  actions.className = 'recordSaveActions'
  const save = btn(label('另存整份记录', 'Save complete record'), async () => {
    save.disabled = copy.disabled = true
    try {
      const options = await api('recordSaveOptions', historyRef(item))
      await write(options.canMove ? 'archiveRecord' : 'copyRecord', [save, copy])
    } finally {
      save.disabled = copy.disabled = false
    }
  })
  const copy = btn(label('复制', 'Copy'), () => write('copyRecord', [save, copy]))
  save.className = copy.className = 'recordCopy'
  save.title = label('默认移动已结束且符合条件的自动归档，目标完整可重新打开后才移除原件；其他记录仅复制。',
    'Move eligible completed automatic archives by default only after verifying the destination; otherwise copy.')
  copy.title = label('复制另存整份记录，明确保留原件。', 'Save a complete copy and explicitly keep the original.')
  actions.append(save, copy)
  return actions
}
async function timelineView(item) {
  const table = el('div', '')
  table.className = 'recordEvents'
  const changes = await api('timeline', historyRef(item))
  for (const change of changes) {
    const row = el('div', '')
    const detail = el('div', '')
    detail.append(
      el(
        'strong',
        change.note || (!change.seq ? '开始记录' : '调整分析') + ' · ' + modeName(change.mode),
      ),
      el(
        'small',
        change.stamp.slice(11, 19) +
          '　' +
          change.points.toLocaleString() +
          ' 点　' +
          (change.channel ? change.channel + '　' : '') +
          change.steps +
          ' 个处理步骤',
      ),
    )
    const params = { ...historyRef(item), revision: change.seq }
    row.append(detail)
    if (change.available) row.append(btn('回到此时', () => restoreRecord({ ...params, cut: true }, item)))
    row.append(btn('应用到整条记录', () => restoreRecord(params, item)))
    table.append(row)
  }
  const box = el('div', '')
  box.id = 'eventPane'
  box.append(
    el(
      'p',
      [
        item.first,
        recordBrowser.stamp(item),
        recordState(item),
        recordBrowser.pointCount(item),
        recordBrowser.dataQuality(item),
        recordBrowser.deviceQuality(item),
      ]
        .filter(Boolean)
        .join('　'),
    ),
    table,
    btn('查看整份记录', () => restoreRecord(historyRef(item), item)),
    saveWholeRecord(item),
    btn('返回历史记录', historyList),
  )
  dialog('标记和分析变更', [box])
}
