// Translate program-owned presentation labels only. The metric keys and
// matching predicates below remain the backend protocol, not translated text.
const inspectionText = (zh, en) =>
  typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)
const metricLabels = {
  峰电位: 'Peak potential', 净峰高: 'Net peak height', 基线: 'Baseline', 净电量: 'Net charge',
  记录电量: 'Recorded charge', 背景电流: 'Background current', 背景来源: 'Background source',
  扣除电量: 'Subtracted charge', 区间电量: 'Interval charge', 时间均值: 'Time-weighted mean',
  变化量: 'Change', 斜率: 'Slope', 截距: 'Intercept', 最小: 'Minimum', 最大: 'Maximum',
  对应电位: 'Corresponding potential', 电量: 'Charge', 原表电量: 'Original table charge',
  接收累积电量: 'Received cumulative charge', 氧化为正电量: 'Charge (oxidation positive)',
  方向设置前电量: 'Charge before sign selection', 首末点间梯形积分: 'Trapezoidal integral between endpoints',
  积分: 'Integral', 初始电流: 'Initial current', 末点: 'Last point', 对应时间: 'Corresponding time',
  首个读数: 'First reading',
}
const metricLabel = key => inspectionText(key, metricLabels[key] || key)
const paper = () => ({ ...Object.fromEntries(new FormData($('styleForm'))), ...chartNotes.settings() })
let playing = false,
  paused = false,
  serial = 0
let axes = null
function clearMetrics(keepStages = false) {
  if (!keepStages) $('stageTools').hidden = true
  for (const n of $('files').querySelectorAll('.quickValues')) n.remove()
}
function quickValues(row, m) {
  const values = el('div', '')
  values.className = 'quickValues'
  const field = (prefix, label, unit) => {
    const key = Object.keys(m).find((s) => s.startsWith(prefix + ' / '))
    if (key && m[key] != null) {
      const n = el('span', label + ' ')
      n.append(el('b', Number(m[key].toPrecision(5)) + ' ' + (unit || key.split(' / ')[1])))
      values.append(n)
    }
  }
  field('Ep', 'Ep')
  field('净峰高', metricLabel('净峰高'))
  field('时间均值', inspectionText('均值', 'Mean'))
  field('变化量', metricLabel('变化量'))
  row.querySelector('button').append(values)
}
let lastMissingOverlay = null
function renderChecks(checks = []) {
  const box = $('conditionNotes')
  box.hidden = !checks.length
  box.replaceChildren()
  if (!checks.length) return
  const missing = {
    reference: checks.some(x => x.includes('存在缺失的参比条件')),
    area: checks.some(x => x.includes('存在未记录的电极面积')),
  }
  const review = typeof reviewOverlayConditions === 'function' && view === 'curve' &&
    !playing && checked().length > 1 && (missing.reference || missing.area)
  const mismatch = checks.some((x) => x.includes('条件差异'))
  const hit = checks.some((x) => x.includes('首次达限'))
  const overflow = checks.some((x) => x.includes('量程溢出'))
  const stopped = checks.some((x) => x.includes('接收中断'))
  const weak = checks.some((x) => x.includes('建议复测这一频点'))
  const heading = overflow
    ? inspectionText('量程溢出', 'Range overflow')
    : stopped
      ? inspectionText('接收中断', 'Reception interrupted')
      : hit
        ? inspectionText('首次达限', 'First limit reached')
        : weak
          ? inspectionText('信号偏弱，建议复测', 'Weak signal; repeat recommended')
          : mismatch
            ? inspectionText('条件有差异', 'Conditions differ')
            : review
              ? inspectionText('叠图缺少分析条件', 'Overlay conditions missing')
              : inspectionText('数据与条件', 'Data and conditions')
  box.classList.toggle('attention', mismatch || hit || overflow || stopped || weak || review)
  box.append(el('summary', heading + ' · ' + inspectionText(checks.length + ' 项', checks.length + (checks.length === 1 ? ' item' : ' items'))))
  for (const message of checks) box.append(el('p', message))
  if (review) {
    const notice = JSON.stringify([checked(), missing])
    if (notice !== lastMissingOverlay) box.open = true
    lastMissingOverlay = notice
    box.append(btn(inspectionText('补充条件 / 保留原始单位…', 'Fill conditions / keep original units…'),
      () => reviewOverlayConditions(missing)))
  } else lastMissingOverlay = null
}
function renderHarmonics(s, colors) {
  const box = el('section', '')
  box.className = 'driveResults harmonics'
  const header = el('div', '')
  header.append(
    el('b', s.fit ? '联合拟合 · 峰值振幅' : '周期内峰值振幅'),
    el('span', s.cycles.toLocaleString() + ' 个周期'),
  )
  box.append(header)
  const table = el('table', '')
  const head = table.createTHead().insertRow()
  const bias = s.potentialUnit === 'mV'
  for (const h of ['阶次', 'Hz', '最大值', bias ? '偏置 / mV' : '电位 / V']) head.append(el('th', h))
  s.orders.forEach((p, i) => {
    const tr = table.insertRow()
    tr.style.setProperty('--harmonic', colors[i] || '#111')
    tr.insertCell().textContent = p.order + 'f'
    tr.insertCell().textContent = String(+p.hz.toPrecision(5))
    tr.insertCell().textContent = String(+p.value.toPrecision(5))
    tr.insertCell().textContent = p.potential == null ? '—' : p.potential.toFixed(bias ? 2 : 4)
    tr.title = '最大振幅出现于第 ' + p.index + ' 个周期 · ' + p.value.toPrecision(9) + ' ' + s.unit
  })
  box.append(table, el('small', '振幅 / ' + s.unit + '　' + (bias ? s.basis : '电位相对 ' + s.basis)))
  if (s.fit) {
    const f = s.fit
    const note = el(
      'small',
      '末周期漂移 ' +
        +f.lastDrift.toPrecision(4) +
        ' µA/周期。残差 RMS 最大 ' +
        +f.residual.toPrecision(4) +
        ' nA（第 ' +
        f.index +
        ' 周期）。',
    )
    note.title =
      '每个周期单独拟合，残差自由度 ' + f.dof + '。漂移和残差按电流原值计算。残差小也不能排除模型偏差。'
    box.append(note)
    if (f.dof < 4) box.append(el('small', '每周期只有 ' + f.dof + ' 个残差自由度，请与 FFT 对照。'))
  }
  if (s.remaining) box.append(el('small', '另有 ' + s.remaining + ' 点未满一周期，已保留原始数据。'))
  $('notes').append(box)
}
function renderDrive(s) {
  const box = el('section', '')
  box.className = 'driveResults'
  const line = el('div', '')
  const last = s.steps.at(-1)
  const label = s.method === 'ISTEP' ? '第 ' + last.cycle + ' 轮 · 阶跃 ' + last.step : '电流斜坡'
  const fmt = (v) => String(Number(v.toPrecision(5)))
  const volts = (v) => (Math.abs(v) < 1e-10 ? '0' : fmt(v))
  line.append(el('b', label), el('span', s.n.toLocaleString() + ' 点'))
  box.append(line)
  if (s.trip) {
    const t = s.trip
    const alert = el('div', '')
    alert.className = 'driveTrip'
    alert.append(
      el('b', '第 ' + t.index + ' 点越过' + t.side),
      el('span', fmt(t.time) + ' s　' + fmt(t.value) + ' V vs. ' + s.basis),
      el('small', '越限点已单独记录，未计入曲线和统计'),
    )
    alert.title = 'ADC 原码 ' + t.raw + '　' + t.value.toPrecision(12) + ' V'
    box.append(alert)
  }
  const fields = el('dl', '')
  for (const [k, v] of [
    ['末点设定电流', fmt(last.ma) + ' mA'],
    ['末点电位 · ' + s.basis, fmt(last.last) + ' V'],
    ['电位窗口 / V', volts(s.low) + ' 至 ' + volts(s.high)],
    ['最小限位余量', fmt(s.margin * 1000) + ' mV'],
    ['设定净电量', fmt(s.charge) + ' mC'],
  ])
    fields.append(el('dt', k), el('dd', v))
  fields.title = '余量按有效点计算。电量按设定电流和有效点对应的采样周期计算，不代表测得的电量。'
  box.append(fields)
  if (s.method === 'ISTEP') {
    const table = el('table', '')
    const header = table.createTHead().insertRow()
    for (const h of ['轮 / 步', '设定 mA', '平均 V', '末点 V']) header.append(el('th', h))
    for (const p of s.steps) {
      const tr = table.insertRow()
      for (const v of [p.cycle + ' / ' + p.step, fmt(p.ma), fmt(p.mean), fmt(p.last)])
        tr.insertCell().textContent = v
      tr.title = p.n + ' 点 · 至 ' + fmt(p.time) + ' s · 设定净电量 ' + fmt(p.charge) + ' mC'
    }
    box.append(table)
    if (s.segments > s.steps.length)
      box.append(el('small', '最近 6 段，共 ' + s.segments + ' 段。导出 Excel 可查看全部。'))
  }
  box.append(
    el('small', '电流与电量为设定值。统计仅含' + (s.window ? '选区内' : '') + '已接收的有效点。'),
  )
  $('notes').append(box)
}
function renderNoise(s) {
  const box = el('section', '')
  box.className = 'noiseResults'
  const top = el('div', '')
  top.append(
    el('b', s.paired ? '双路同步' : s.series.i ? '电流' : s.issue ? '单路' : '电压'),
    el('small', s.n.toLocaleString() + ' 点'),
  )
  box.append(top)
  $('notes').append(box)
  if (s.issue) {
    box.append(el('p', s.issue))
    return
  }
  if (s.detached) box.append(el('p', '电极夹断开，仅用于检查电流输入。'))
  const keys = ['i', 'u'].filter((key) => s.series[key])
  const labels = { i: '电流', u: '电压' }
  const names = { mean: '均值', span: '峰峰值', sigma: '标准差', detrended: '去趋势后' }
  const pretty = (v, suffix) => {
    if (v == null) return '—'
    let p = v ? Math.floor(Math.log10(Math.abs(v)) / 3) : 0
    if (p < -4 || p > 3) return v.toExponential(3) + ' ' + suffix
    return (
      Number((v / 10 ** (3 * p)).toPrecision(4)) +
      ' ' +
      ['p', 'n', 'µ', 'm', '', 'k', 'M', 'G'][p + 4] +
      suffix
    )
  }
  const table = el('table', '')
  const header = table.createTHead().insertRow()
  header.append(el('th', '原始值'))
  for (const k of keys) header.append(el('th', labels[k]))
  const raw = [
    ['有效点数', s.n],
    ['指标', ...keys.map((key) => labels[key] + (key === 'i' ? ' / A' : ' / V'))],
  ]
  if (s.detached) raw.unshift(['来源', '断夹电流检查，未接样品'])
  if (s.window) raw.splice(s.detached ? 2 : 1, 0, ['开始 / s', s.window[0]], ['结束 / s', s.window[1]])
  const body = table.createTBody()
  for (const [field, label] of Object.entries(names)) {
    const row = body.insertRow()
    row.append(el('th', label))
    raw.push([label, ...keys.map((key) => s.series[key][field] ?? '')])
    for (const k of keys) {
      const value = s.series[k][field]
      const unit = k === 'i' ? 'A' : 'V'
      const td = row.insertCell()
      td.textContent = pretty(value, unit)
      if (value != null) td.title = value.toPrecision(12) + ' ' + unit
    }
  }
  box.append(table)
  if (s.paired) {
    const resistance = el('dl', '')
    for (const [title, v] of [
      ['噪声电阻 Rₙ', s.ratio],
      ['线性去趋势后', s.detrendedRatio],
    ]) {
      resistance.append(el('dt', title), el('dd', pretty(v, 'Ω')))
      raw.push([title + ' / Ω', v ?? ''])
    }
    box.append(resistance)
  }
  const note = el('details', '')
  note.append(
    el('summary', '计算方法'),
    el(
      'p',
      '按选中片段中的实收点计算样本标准差，不插值。去趋势后指扣除各通道随时间的直线拟合，再计算样本标准差。' +
        (s.paired ? 'Rₙ = σU / σI，未按面积归一化。电流无波动时留空。' : '') +
        '少于 3 点时不去趋势。原始曲线保持不变。',
    ),
  )
  const copy = btn('复制统计', async () => {
    await navigator.clipboard.writeText(raw.map((r) => r.join('\t')).join('\r\n'))
    status('已复制噪声统计，电流用 A，电压用 V。')
  })
  const end = el('footer', '')
  end.append(note, copy)
  box.append(end)
}
function showResistorStats(s) {
  if (!s || !internalSelection()) return
  const plan = s.rate
    ? s.width + ' mV · ' + s.rate + ' mV/s'
    : s.start + ' mV · ' + +(s.step * 1000).toFixed(3) + ' ms'
  text('resistorPlan', s.traces > 1 ? s.traces + ' 组检查' : s.method + '　' + plan)
  const value = $('resistorStats')
  value.title = ''
  if (s.channels) {
    text('resistorPlan', s.method + '　' + s.traces + ' 个通道')
    value.textContent = s.channels.join(' · ')
    value.title = '来自同一次检查，按相同的点号对齐。'
  } else if (s.real != null && s.impedance != null) {
    const freq =
      s.frequency >= 1000
        ? +(s.frequency / 1000).toFixed(3) + ' kHz'
        : +s.frequency.toPrecision(5) + ' Hz'
    text('resistorPlan', 'IMP　' + freq)
    value.textContent = '阻抗 ' + s.impedance.toFixed(2) + ' Ω　相位 ' + s.angle.toFixed(3) + '°'
    value.title = '最新点实部 ' + s.real.toFixed(3) + ' Ω，虚部 ' + s.imaginary.toFixed(3) + ' Ω。'
  } else if (s.impedance != null) {
    text('resistorPlan', s.method + '　' + s.frequency / 1000 + ' kHz · ' + s.label)
    value.textContent = '阻抗 ' + s.impedance.toFixed(2) + ' Ω　相位 ' + s.angle.toFixed(3) + '°'
    value.title =
      '最新 ' +
      s.label +
      ' 为 ' +
      s.last.toFixed(3) +
      ' Ω，当前 ' +
      s.n +
      ' 点均值 ' +
      s.mean.toFixed(3) +
      ' Ω。'
  } else if (s.pulse) {
    const speed = s.frequency ? s.frequency + ' Hz' : s.pulse + ' ms'
    const span = s.sequence ? s.sequence.join(' → ') : s.width
    text('resistorPlan', s.method + '　' + span + ' mV · ' + speed + (s.label ? ' · ' + s.label : ''))
    const small = s.harmonic && Math.max(Math.abs(s.last), Math.abs(s.mean)) < 0.1
    const current = (v) => (small ? (v * 1000).toFixed(2) + ' nA' : v.toFixed(3) + ' µA')
    value.textContent = '最新 ' + current(s.last) + '　均值 ' + current(s.mean)
    value.title = '按当前通道已收到的原始电流计算，包含全部可见点。'
  } else if (s.hmv) {
    text('resistorPlan', 'HMV　零转速设定 · ' + +s.bias.toFixed(3) + ' mV')
    value.textContent = '半差 ' + +s.last.toPrecision(4) + ' nA　均值 ' + +s.mean.toPrecision(4) + ' nA'
    value.title = '仅核对两段采样电流的半差。未接转速控制器，未测真实转速。'
  } else if (s.ft) {
    const order = s.turn ? (s.aligned ? ' · 已对齐' : ' · 原序') : ''
    text('resistorPlan', 'FTACV　' + s.frequency + ' Hz · ' + s.cycles + ' 个完整周期' + order)
    value.textContent =
      s.fundamental == null
        ? '等待首个完整周期'
        : (s.fitted ? '拟合基波 ' : '基波 ') +
          s.fundamental.toFixed(3) +
          ' µA　直流 ' +
          s.dc.toFixed(3) +
          ' µA'
    value.title =
      (s.turn
        ? '两段基波相位差折合 ' +
          (s.aligned ? s.turn.aligned_lag : s.turn.native_lag).toFixed(3) +
          ' 个采样点。'
        : '') +
      '最近一个完整周期的基波峰值和电流均值。末尾 ' +
      s.tail +
      ' 点保留在原始记录。' +
      (s.fitted
        ? '漂移 ' + +s.drift.toPrecision(4) + ' µA/周期，残差 RMS ' + +s.residual.toPrecision(4) + ' nA。'
        : '')
  } else if (s.ssf) {
    const section = s.sweep ? '扫描' : '阶跃'
    text('resistorPlan', 'SSF　最新点 · ' + section + ' ' + s.phase + ' · ' + s.stepMv + ' mV')
    value.textContent =
      '段均值 ' +
      s.segmentMean.toFixed(3) +
      ' µA　' +
      (s.sweep ? '最新 ' + s.last.toFixed(3) + ' µA' : '段电量 ' + s.charge.toFixed(3) + ' µC')
    value.title =
      '本段已有 ' +
      s.segmentCount +
      ' 点，间隔 ' +
      +(s.step * 1000).toFixed(3) +
      ' ms。电位按程序设定，均值只计算本段已收点。'
  } else if (s.cycle && s.levels) {
    text(
      'resistorPlan',
      s.method +
        '　' +
        s.cycle +
        '/' +
        s.cycles +
        ' 轮 · ' +
        s.phase +
        '/' +
        s.levels.length +
        ' 段 · ' +
        s.stepMv +
        ' mV',
    )
    value.textContent =
      '本段均值 ' + s.segmentMean.toFixed(3) + ' µA　累计 ' + s.charge.toFixed(3) + ' µC'
    value.title =
      '本段设定 ' +
      s.hold +
      ' ms，已收 ' +
      s.segmentCount +
      '/' +
      s.segmentSize +
      ' 点。均值只含本轮本段的有效点，累积电量从第 1 轮起算。'
  } else if (s.levels) {
    text('resistorPlan', s.method + '　' + [0, ...s.levels].join(' → ') + ' mV · ' + s.hold + ' ms/段')
    value.textContent =
      '第 ' + s.phase + ' 段均值 ' + s.segmentMean.toFixed(3) + ' µA　累计 ' + s.charge.toFixed(3) + ' µC'
    value.title = '分段均值包括当前段已经收到的全部原始点。累计电量从第一段起点算起。'
  } else if (s.resistance != null) {
    value.textContent =
      '拟合电阻 ' + s.resistance.toFixed(1) + ' Ω　截距 ' + s.intercept.toFixed(3) + ' µA'
    value.title =
      '按当前可见的 ' +
      s.n +
      ' 个原始点拟合 I = G × E + b，电阻取 1/G。含仪器响应与扫描滞后，仅用于检查。'
  } else if (s.mean != null) {
    value.textContent =
      '平均电流 ' +
      s.mean.toFixed(3) +
      ' µA' +
      (s.sigma == null ? '' : '　标准差 ' + s.sigma.toFixed(3) + ' µA')
    value.title = '按当前可见的 ' + s.n + ' 个原始点计算平均值和样本标准差。'
  } else {
    value.textContent = s.target || ''
  }
}
// The geometry and selection APIs stay in seconds. Only visible readouts
// follow the plotted time unit, including snapped and free cursors.
function shownTime(n, geometry, digits = 6) {
  const axis = geometry?.timeAxis
  return axis ? +(n / axis.divisor).toPrecision(digits) + ' ' + axis.unit : String(+n.toPrecision(digits))
}
function display([img, notes, names, last, labels, geometry]) {
  text(
    'resultTitle',
    geometry.stages
      ? inspectionText('分段响应', 'Segment response')
      : geometry.drive
        ? inspectionText('恒流程序 · 电位响应', 'Current program · potential response')
        : geometry.noise
          ? inspectionText('ECN 噪声统计', 'ECN noise statistics')
          : $('mode').value === 'window'
            ? inspectionText('区间结果', 'Interval results')
            : inspectionText('分析结果', 'Analysis results'),
  )
  showResistorStats(geometry.bench)
  renderChecks(geometry.checks)
  plotNav.shown(geometry, labels)
  text('currentRule', geometry.currentRule || '')
  clearMetrics(!!geometry.stages)
  const measuring = $('mode').value === 'window'
  if (activeKind === 'Z') {
    const title = { raw: 'Nyquist', bode: inspectionText('Bode 幅值', 'Bode magnitude'), phase: inspectionText('Bode 相位', 'Bode phase'), negative: inspectionText('Bode 负相位', 'Bode negative phase') }[
      $('mode').value
    ]
    if (title) text('plotName', title)
  }
  if ($('mode').value === 'ssfSweep') text('plotName', inspectionText('扫描段 · 电流–电位', 'Sweep segment · current–potential'))
  if ($('mode').value === 'ssfHold') text('plotName', inspectionText('阶跃段 · 电流–时间', 'Step segment · current–time'))
  if (geometry.ftView) {
    const shown = Array.from($('ftView').options).find((v) => v.value === geometry.ftView)
    text(
      'plotName',
      (geometry.ftMethod === 'joint' ? inspectionText('联合拟合 · ', 'Joint fit · ') : 'FTACV · ') + (shown?.textContent || inspectionText('谐波与频谱', 'Harmonics and spectrum')),
    )
  }
  if ($('mode').value === 'chargeTime') text('plotName', inspectionText('时间–电量', 'Time–charge'))
  if ($('mode').value === 'netCharge') text('plotName', inspectionText('原电量与净电量', 'Raw and net charge'))
  if ($('mode').value === 'pulseCharge') text('plotName', inspectionText('采样窗积分与整周期折算', 'Sampling-window integral and full-cycle conversion'))
  if ($('mode').value === 'pulsePairs') text('plotName', inspectionText('双差分脉冲电流', 'Double differential pulse current'))
  if ($('mode').value === 'currentRatio') text('plotName', inspectionText('时间–电流比', 'Time–current ratio'))
  if ($('mode').value === 'transform') {
    text('plotName', $('transform').selectedOptions[0].textContent)
  }
  const scan = activeKind === 'E'
  $('figure').classList.toggle(
    'canPick',
    (measuring || !!geometry.corrosion || !!geometry.hand) && !geometry.fit,
  )
  if (measuring) {
    const measuredCharge = geometry.metrics?.some((m) => m['有符号净电量 / C'] != null)
    const peakHelp =
      inspectionText('虚线连接两端，竖线为净峰高。', 'The dashed line joins the endpoints; the vertical line is the net peak height.') + (measuredCharge ? inspectionText('净电量保留正负号。', ' Net charge retains its sign.') : inspectionText('当前通道不推算电量。', ' Charge is not inferred for this channel.'))
    text(
      'measureNote',
      geometry.warning ||
        (geometry.fit
          ? inspectionText('等权线性拟合，X、Y 单位见图。切回原曲线可重新选区。', 'Equally weighted linear fit; see the axes for units. Return to the original curve to select another interval.')
          : scan
            ? peakHelp
            : inspectionText('阴影为选定区间，端点线性插值。', 'Shading marks the selected interval; endpoints are linearly interpolated.')),
    )
    text(
      'plotName',
      geometry.fit
        ? inspectionText('扫速关系', 'Scan-rate relationship')
        : scan
          ? inspectionText(`两点基线 · 第 ${$('segment').value} 段 / ${geometry.segments}`, `Two-point baseline · Segment ${$('segment').value} / ${geometry.segments}`)
          : inspectionText('区间统计', 'Interval statistics'),
    )
    $('measureNote').classList.toggle('pending', !!geometry.warning)
    $('play').disabled = false
  }
  const colors = geometry.colors || []
  const colorAt = (i) =>
    geometry.fit || $('mode').value === 'cap' ? null : colors[$('mode').value === 'eis' ? i * 2 + 1 : i]
  checked().forEach((id, i) => {
    const row = $('files').children[id]
    if (measuring && geometry.metrics?.[i]) quickValues(row, geometry.metrics[i])
    if (colorAt(i)) row.style.setProperty('--series', colorAt(i))
  })
  image(img)
  text('notes', '')
  stagePanel.show(geometry.stages)
  if (geometry.harmonics) renderHarmonics(geometry.harmonics, colors)
  if (geometry.drive) renderDrive(geometry.drive)
  if (geometry.noise) renderNoise(geometry.noise)
  if (geometry.special) return graphs.render(geometry.special, geometry.metrics, notes)
  if (geometry.hand) return hand.render(geometry.hand, colors)
  if (geometry.cvmodel) return cvSim.render(geometry.cvmodel)
  if (geometry.corrosion) return corrosion.render(geometry.corrosion, names, colors)
  if (geometry.report) return quant.render(geometry.report)
  if (geometry.circuits?.length) return circuits.render(geometry)
  if ($('mode').value === 'autopeak') return autoResults(geometry.metrics, names, colors)
  for (const [series, msg] of (geometry.harmonics ? [] : notes).entries()) {
    const [title, ...detail] = msg.split(/ +·  +|\n/)
    const article = el('article', '')
    const part = internalSelection() && benchParts(title.trim().replace(/^\d+\s+/, ''))
    const headline = el('b', part ? part.title + '　' + part.time : title.trim())
    headline.title = title.trim()
    article.append(headline)
    const color = colorAt(series)
    if (color) article.style.setProperty('--series', color)
    for (const val of detail.flatMap((v) => v.split(' · '))) {
      const pair = val
        .trim()
        .match(
          /^(峰电位|净峰高|基线|净电量|记录电量|背景电流|背景来源|扣除电量|区间电量|时间均值|变化量|斜率|截距|最小|对应电位|电量|原表电量|接收累积电量|氧化为正电量|方向设置前电量|首末点间梯形积分|积分|初始电流|末点|对应时间|首个读数|Rs|Rct|C|RMSE|R²|Cdl\/area|Cdl|ECSA) (.*)$/,
        )
      if (!pair) {
        article.append(el('span', val))
        continue
      }
      const entry = (key, value) => {
        const r = el('div', '')
        r.append(el('small', metricLabel(key)), el('strong', value))
        article.append(r)
      }
      if (pair[1] === '最小' && pair[2].includes(' / 最大 ')) {
        const [lo, hi] = pair[2].split(' / 最大 ')
        entry('最小', lo + ' ' + hi.split(' ').slice(1).join(' '))
        entry('最大', hi)
      } else entry(pair[1], pair[2])
    }
    $('notes').append(article)
  }
  text('readout', '')
  const fmt = (n) => +n.toPrecision(5)
  if (measuring) {
    text(
      'readout',
      geometry.warning
        ? inspectionText('拖选区间后显示结果', 'Drag to select an interval and view results')
        : geometry.fit
          ? inspectionText(`峰参数拟合 · ${checked().length} 条曲线`, `Peak parameter fit · ${checked().length} curves`)
          : scan
            ? inspectionText('按采集顺序分段　·　拖动可重新选择两端', 'Segmented in acquisition order · drag to select new endpoints')
            : inspectionText('时间加权均值　·　拖动可重新选择区间', 'Time-weighted mean · drag to select another interval'),
    )
    return
  }
  const pairNames = {
    netCharge: [inspectionText('原电量', 'Raw charge'), inspectionText('净电量', 'Net charge')],
    pulsePairs: ['1−2', '3−4'],
    pulseCharge: [inspectionText('积分窗', 'Integration window'), inspectionText('整周期', 'Full cycle')],
  }[$('mode').value]
  if (pairNames && last.length === 2) {
    const unit = labels[1].match(/\(([^()]*)\)$/)?.[1] || ''
    $('readout').append(
      el('span', inspectionText('末点', 'Last point')),
      el('b', geometry.timeAxis ? shownTime(last[0][0], geometry, 5) : fmt(last[0][0]) + ' s'),
    )
    last.forEach((point, i) =>
      $('readout').append(el('span', pairNames[i]), el('b', fmt(point[1]) + ' ' + unit)),
    )
    return
  }
  $('readout').append(el('span', last.length > 1 ? inspectionText('首条曲线末点', 'Last point of first curve') : inspectionText('末点', 'Last point')))
  last[0].forEach((v, i) => {
    const unit = labels[i].match(/\(([^()]*)\)$/)?.[1] || labels[i].split(' / ')[1] || ''
    const potential = i === 0 && ['E', 'ZE', 'Q'].includes(activeKind) && /^V\b/.test(unit)
    const value = potential ? Number(v.toFixed(6)) : fmt(v)
    const label = el('b', i === 0 && geometry.timeAxis ? shownTime(v, geometry, 5) : value + ' ' + unit)
    if (potential || (i === 0 && geometry.timeAxis)) label.title = v + ' ' + unit
    $('readout').append(label)
  })
}
function formSet(form, data) {
  for (const node of form.elements)
    if (node.name && Object.hasOwn(data, node.name)) node.value = data[node.name]
}
function panel(show) {
  $('paperTab').hidden = !show
  $('styleForm').hidden = !show
  $('analysisBody').hidden = show
  $('analysisTab').classList.toggle('selected', !show)
  $('paperTab').classList.toggle('selected', show)
  $('analyze').scrollTop = 0
  desk.resultsOnly(false)
}
function inspectPoints() {
  const box = $('canvas'),
    dot = el('div', '')
  dot.id = 'cursor'
  box.append(dot)
  dot.hidden = true
  let seq = 0,
    pending = false
  function hide() {
    dot.hidden = true
    seq++
  }
  box.onmouseleave = hide
  box.onmousemove = async (e) => {
    if (!$('selection').hidden || pending || !axes || !$('plot').hasAttribute('src')) return
    const how = $('styleForm').elements.cursorMode.value
    if (how === 'off' || (view !== 'curve' && how !== 'free')) return hide()
    if (plotNav.busy() || hand.busy() || $('plot').classList.contains('pending')) return hide()
    const r0 = plotNav.frame(e)
    if (!r0?.inside) return hide()
    const { x, y, w, h, x0, y0 } = r0
    if (how === 'free') {
      dot.hidden = false
      dot.style.left = x0 + x * w + 'px'
      dot.style.top = y0 + (1 - y) * h + 'px'
      dot.classList.toggle('flip', x > 0.5)
      const u = axes.log
        ? axes.x[0] * (axes.x[1] / axes.x[0]) ** x
        : axes.x[0] + x * (axes.x[1] - axes.x[0])
      const v = axes.y[0] + y * (axes.y[1] - axes.y[0])
      dot.dataset.value = inspectionText('坐标  ( ', 'Coordinates  ( ') + shownTime(u, axes) + ', ' + +v.toPrecision(6) + ' )'
      return
    }
    const token = ++seq,
      r = revision
    pending = true
    try {
      const pt = await api('point', { x, y, w, h })
      if (token !== seq || r !== revision) return
      if (!pt) return hide()
      dot.hidden = false
      dot.style.left = x0 + pt[5] * w + 'px'
      dot.style.top = y0 + (1 - pt[6]) * h + 'px'
      dot.classList.toggle('flip', pt[5] > 0.5)
      dot.dataset.value =
        inspectionText(`曲线 ${pt[1]} · 第 ${pt[2]} 点  ( `, `Curve ${pt[1]} · Point ${pt[2]}  ( `) +
        shownTime(pt[3], axes) +
        ', ' +
        +pt[4].toPrecision(6) +
        ' )'
    } catch (e) {
      issue(e)
    } finally {
      pending = false
    }
  }
  new MutationObserver(hide).observe($('plot'), { attributes: true, attributeFilter: ['src'] })
}
function clearIntervalFields() {
  $('fromX').value = $('toX').value = ''
  $('segment').value = '1'
  $('relationship').value = 'curve'
}
function setupStudio() {
  chartNotes.attach()
  plotNav.attach()
  setupInterval()
  inspectPoints()
  const paths = {
    open: 'M3 18V5h7l2 3h9v3M3 19l3-8h16l-3 8H3',
    load: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
    save: 'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-8h9v8',
    archive: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v6l4 2',
    more: 'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h3m4 0h9M9 4v4m8 2v4m-9 2v4',
  }
  for (const [id, d] of Object.entries(paths))
    $(id).insertAdjacentHTML(
      'afterbegin',
      '<svg stroke="currentColor" fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.7" viewBox="0 0 24 24"><path d="' +
        d +
        '"/></svg>',
    )
  for (const key of ['x', 'y']) {
    const row = el('div', '')
    for (const [f, title] of [
      ['min', inspectionText('下限', 'Minimum')],
      ['max', inspectionText('上限', 'Maximum')],
      ['step', inspectionText('间隔', 'Interval')],
    ]) {
      const node = el('input', '')
      node.name = key + f
      node.placeholder = inspectionText('自动', 'Auto')
      const label = el('label', key.toUpperCase() + ' ' + title)
      label.append(node)
      row.append(label)
    }
    $('axes').append(row)
  }
  $('styleForm').oninput = () => schedule()
  $('styleForm').onsubmit = (e) => e.preventDefault()
  bind('defaults', () => {
    plotNav.tool('')
    $('styleForm').reset()
    schedule(0)
  })
  bind('all', catalog)
  bind('analysisTab', () => panel(false))
  bind('paperTab', () => panel(true))
  bind('focus', () => {
    text('focus', document.body.classList.toggle('focus') ? inspectionText('收起', 'Collapse') : inspectionText('展开', 'Expand'))
    desk.decorate($('focus'))
  })
  bind('snapshot', async () => {
    if (playing) return pinLive()
    $('snapshot').disabled = true
    try {
      await api('snapshot', payload())
      text('live', inspectionText('分析已保存 · 可从历史记录重新打开', 'Analysis saved · reopen it from history'))
    } finally {
      $('snapshot').disabled = false
    }
  })
  bind('archive', historyList)
  bind('play', play)
  bind('finish', finishReplay)
  bind('vlt', exportVisibleRecord)
  bind('demo', async () => {
    await stop()
    const [all, ids] = await api('examples')
    resetAnalysis()
    drawFiles(all, ids, [])
    const generated = all[ids[0]]?.[0].startsWith('模拟 CV')
    text('live', generated ? inspectionText('独立模拟 CV · 非仪器采集', 'Simulated CV · not instrument-acquired') : inspectionText('本机 CV 示例 · 参比条件为界面设定', 'Local CV example · reference conditions are from interface settings'))
  })
}

function setupInterval() {
  const box = $('canvas'),
    band = $('selection')
  let drag = null
  const clear = () => {
    drag = null
    band.hidden = true
  }
  const refresh = () => {
    $('relationship').value = 'curve'
    schedule()
  }
  bind('resetWindow', () => {
    $('fromX').value = $('toX').value = ''
    refresh()
  })
  $('fromX').oninput = $('toX').oninput = refresh
  box.addEventListener('pointerdown', (e) => {
    if (
      e.button !== 0 ||
      view !== 'curve' ||
      !['window', 'corrosion'].includes($('mode').value) ||
      !axes ||
      axes.fit ||
      !$('plot').hasAttribute('src')
    )
      return
    const rect = plotNav.frame(e)
    if (!rect?.inside || plotNav.busy() || $('plot').classList.contains('pending')) return
    const { left, x0, y0, w, h, x } = rect,
      start = x * w
    drag = { id: e.pointerId, left, x0, width: w, start, rev: revision, span: axes.x }
    box.setPointerCapture(e.pointerId)
    Object.assign(band.style, { top: y0 + 'px', left: x0 + start + 'px', width: '0px', height: h + 'px' })
    band.hidden = false
    $('cursor').hidden = true
    e.preventDefault()
  })
  const bounds = (e) => {
    const { left, x0, width, start } = drag
    const end = Math.max(0, Math.min(width, e.clientX - left - x0))
    const xs = [Math.min(start, end), Math.max(start, end)]
    band.style.left = x0 + xs[0] + 'px'
    band.style.width = xs[1] - xs[0] + 'px'
    const range = xs
      .map((t) => +(drag.span[0] + (t / width) * (drag.span[1] - drag.span[0])).toPrecision(7))
      .sort((a, b) => a - b)
    text('readout', range.join('   –   ') + ' ' + $('axisUnit').textContent)
    return { range, pixels: xs[1] - xs[0] }
  }
  box.addEventListener('pointermove', (e) => {
    if (!drag || drag.id !== e.pointerId) return
    if (drag.rev !== revision) return clear()
    bounds(e)
  })
  box.addEventListener('pointerup', (e) => {
    if (!drag || drag.id !== e.pointerId) return
    if (drag.rev !== revision) return clear()
    const { range, pixels } = bounds(e)
    clear()
    if (pixels < 4) {
      text('readout', inspectionText('请横向拖动选择区间', 'Drag horizontally to select an interval'))
      return
    }
    if ($('mode').value === 'corrosion') return corrosion.pick(axes.corrosion, range)
    $('fromX').value = range[0]
    $('toX').value = range[1]
    refresh()
  })
  box.addEventListener('lostpointercapture', clear)
  box.addEventListener('pointercancel', clear)
}

// Backend classifications have fixed meanings; unknown classifications stay verbatim.
function peakClass(value) {
  const known = {
    升电位: 'Increasing potential', 降电位: 'Decreasing potential', 向上: 'Upward', 向下: 'Downward',
    计时峰: 'Time-domain peak', 高斯峰: 'Gaussian peak', 扩散峰: 'Diffusion peak', 'S 形波': 'Sigmoidal wave',
  }
  return inspectionText(value, known[value] || value)
}
function autoResults(metrics, names, colors) {
  const potentialScale = internalSelection()
    ? inspectionText('内置电阻设定电位', 'internal-resistor set potential')
    : $('options').elements.basis.value === 'original'
      ? inspectionText('原始电位', 'original potential')
      : 'RHE'
  const partial = playing || +$('limit').value < 100
  const timed = files[checked()[0]]?.[1] === 't'
  const waves = metrics.some((m) => m['Ew / V'] != null)
  text('plotName', waves ? inspectionText('波位与波高', 'Wave position and height') : inspectionText('自动寻峰', 'Automatic peak detection'))
  text(
    'readout',
    (signalInput.active ? inspectionText('接收中暂算 · ', 'Provisional during acquisition · ') : partial ? inspectionText('回放暂算 · ', 'Provisional during playback · ') : '') +
      names.length +
      inspectionText(' 条曲线　', ' curves　') +
      metrics.length +
      (waves ? inspectionText(' 处结果　·　波高取两条切线之差', ' results · wave height is the difference between two tangents') : inspectionText(' 个峰　·　虚线为基线，竖线为净峰高', ' peaks · dashed baseline, vertical net peak height')),
  )
  text('resultTitle', waves ? inspectionText('自动测量', 'Automatic measurement') : inspectionText('峰参数', 'Peak parameters'))
  text(
    'measureNote',
    partial
      ? inspectionText('当前段尚未结束，峰和基线会随新数据变化。', 'The current segment is incomplete; peaks and baselines may change as new data arrive.')
      : timed
        ? inspectionText('按时间寻找峰顶。积分区间取两侧基线点，只累计峰方向的残差。', 'Find peak maxima by time. Integrate between the baseline points on either side, accumulating only residuals in the peak direction.')
        : waves
          ? inspectionText(`Ew 取两条切线之间的半波位置，iw 为该处两线之差。波位显示为${potentialScale}。`, `Ew is the half-wave position between two tangents; iw is their difference there. Wave potential is shown as ${potentialScale}.`)
          : inspectionText(`按原始电位寻峰，Ep 和 Eh 显示为${potentialScale}。扩散峰只积至峰顶。`, `Detect peaks on original potentials. Ep and Eh are displayed as ${potentialScale}. Diffusion peaks are integrated only up to their maximum.`),
  )
  $('measureNote').classList.remove('pending')
  names.forEach((name, i) => {
    const results = metrics.filter((m) => m['曲线'] === i + 1)
    const section = el('article', '')
    section.style.setProperty('--series', colors[i])
    section.append(el('b', name))
    if (!results.length) section.append(el('p', inspectionText('未检出峰。请检查段长、峰方向和搜索宽度。', 'No peak detected. Check segment length, peak direction and search width.')))
    const row = $('files').children[checked()[i]]
    const quick = el('div', '')
    quick.className = 'quickValues peakQuick'
    const fmt = (n) => Number(n.toPrecision(5))
    for (const m of results) {
      const wave = m['Ew / V'] != null
      const unitKey = Object.keys(m).find((k) => k.startsWith(wave ? '净波高 / ' : '净峰高 / '))
      const unit = unitKey.split(' / ')[1]
      const height = fmt(m[unitKey]) + ' ' + unit
      const ep = timed ? fmt(m['tp / s']) + ' s' : fmt(m[wave ? 'Ew / V' : 'Ep / V']) + ' V'
      const heading = el('div', '')
      heading.className = 'peakHead'
      const scan = timed
        ? inspectionText('第 ' + m['峰序号'] + ' 峰', 'Peak ' + m['峰序号'])
        : inspectionText('第 ' + m['扫描段'] + ' 段', 'Segment ' + m['扫描段'])
      const cycle = m['CV 圈号']
        ? inspectionText('第 ' + m['CV 圈号'] + ' 圈 · ', 'Cycle ' + m['CV 圈号'] + ' · ')
        : ''
      heading.append(
        el('small', cycle + scan + ' · ' + peakClass(m['方向'])),
        el('small', peakClass(m['峰形'])),
      )
      section.append(heading)
      const entry = (key, value) => {
        const r = el('div', '')
        r.append(el('small', key), el('strong', value))
        section.append(r)
      }
      if (wave) {
        entry(inspectionText('波电位 Ew', 'Wave potential Ew'), ep)
        entry(unit.includes('cm') ? inspectionText('净波电流密度', 'Net wave current density') : inspectionText('波电流 iw', 'Wave current iw'), height)
        if (unit.includes('cm')) entry(inspectionText('波电流 iw', 'Wave current iw'), fmt(m['iw / A'] * 1e6) + ' µA')
      } else {
        if (timed) {
          entry(inspectionText('峰时间 tp', 'Peak time tp'), ep)
          entry(inspectionText('半高宽', 'FWHM'), fmt(m['半高宽 / s']) + ' s')
        } else {
          entry(inspectionText('峰电位 Ep', 'Peak potential Ep'), ep)
          entry(inspectionText('半峰电位 Eh', 'Half-peak potential Eh'), fmt(m['Eh / V']) + ' V')
          if (m['半高宽 / V'] != null) entry(inspectionText('半高宽', 'FWHM'), fmt(m['半高宽 / V'] * 1000) + ' mV')
        }
        entry(unit.includes('cm') ? inspectionText('净峰电流密度', 'Net peak current density') : inspectionText('峰电流 ip', 'Peak current ip'), height)
        if (unit.includes('cm')) entry(inspectionText('峰电流 ip', 'Peak current ip'), fmt(m['ip / A'] * 1e6) + ' µA')
        const q = m['电量 / C']
        const kind = m['峰面积类型']
        if (m['扫速 / (mV/s)']) {
          const origin = m['扫速来源'] === '手动输入'
            ? inspectionText('手动积分扫速', 'Entered scan rate')
            : inspectionText('记录扫速', 'Recorded scan rate')
          entry(origin, fmt(m['扫速 / (mV/s)']) + ' mV/s')
        }
        if (q == null) entry(kind + inspectionText(' 面积', ' area'), fmt(m['面积 / (V A)']) + ' V·A')
        else {
          const [scale, label] = [
            [1, 'C'],
            [1e3, 'mC'],
            [1e6, 'µC'],
            [1e9, 'nC'],
            [1e12, 'pC'],
          ].find(([f]) => Math.abs(q) * f >= 1 || f === 1e12)
          entry(kind + inspectionText(' 电量', ' charge'), fmt(q * scale) + ' ' + label)
        }
      }
      const item = el('span', peakClass(m['方向']) + '　' + ep + '　')
      item.append(el('b', height))
      quick.append(item)
    }
    if (results.length) row.querySelector('button').append(quick)
    $('notes').append(section)
  })
}
