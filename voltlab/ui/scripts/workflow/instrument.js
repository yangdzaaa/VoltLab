'use strict'

// Keep the original strings and scientific/state values unchanged.
const instrumentLabel = (zh, en) => typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)
const instrumentNotice = value => typeof runtimeNotice === 'function' ? runtimeNotice(value) : value

// Exact WE1 results only. This table labels prior evidence and never enables acquisition.
function we1SweepEvidence(sweep) {
  const { high, low, density, amplitude_mv = 5, dc_mv = 0, automatic = false } = sweep
  const key = [high, low, density, amplitude_mv, dc_mv, automatic ? 'auto' : 'fixed'].join('/')
  switch (key) {
    case '1000/100/5/2/0/auto':
    case '1000/100/5/5/0/fixed':
    case '1000/1/5/5/0/fixed':
      return instrumentLabel('此设置已在 WE1 模拟池验证正常结束和提前停止。', 'This setting completed and stopped early on the WE1 dummy cell.')
    case '5000/100/5/5/0/fixed':
      return instrumentLabel('此频段此前中断两次，调整绘图时序后一次收齐 9 点。', 'Two previous interruptions. One 9-point run completed with revised preview timing.')
  }
  const points = {
    '1000/100/5/5/6/fixed': 6,
    '7350/1680/7/2/0/fixed': 5,
    '23120/11010/11/2/0/fixed': 4,
    '850/250/7/2/0/fixed': 4,
    '620/125/9/2/0/auto': 7
  }[key]
  return points
    ? instrumentLabel(`此设置在 WE1 模拟池收齐 ${points} 点。`, `All ${points} points were acquired on the WE1 dummy cell.`)
    : instrumentLabel('此设置暂无实机通过记录。', 'No verified hardware result for this setting yet.')
}

const we1Bench = {
  'i-t': ['恒电位 ±5 mV，每 20 ms 采样，共 100 点。', "Constant potential ±5 mV, sampled every 20 ms, 100 points."],
  CPCR: ['从 0 扫到 ±10 µA，速率 5 µA/s，每 20 ms 采样。', "Sweep from 0 to ±10 µA at 5 µA/s; sample every 20 ms."],
  ISTEP: ['依次施加 ±10 µA、反向电流和 0，每段 0.5 s。', "Apply ±10 µA, reverse current and zero in sequence, 0.5 s per segment."],
  CP: ['±10 µA 交替，每段 0.5 s，每 20 ms 采样。正向从阴极段开始。', "Alternate ±10 µA, 0.5 s per segment, sampled every 20 ms. Forward starts with the cathodic segment."],
  BE: ['恒电位 ±5 mV，持续 2 s，每 100 ms 采样。', "Constant potential ±5 mV for 2 s; sample every 100 ms."],
  PSA: ['±10 mV 沉积 0.5 s，恒流溶出至反向电位。沉积和溶出分开保存。', "Deposit at ±10 mV for 0.5 s, then constant-current stripping to the reverse potential. Save deposition and stripping separately."],
  HMV: ['0 至 ±12 mV，每步 1 mV，共 12 点。RDE 设为零转速，调制为零。', "0 to ±12 mV in 1 mV steps, 12 points. RDE speed and modulation are set to zero."],
}

function setBenchPorts(info, target, port, preferred = '') {
  const ports = target.value === 'local' ? info.ports : info.remote?.available ? [info.remote.port] : []
  port.replaceChildren(new Option(ports.length ? instrumentLabel('选择端口', "Choose port") : instrumentLabel('未连接', "Not connected"), ''), ...ports.map(p => new Option(p, p)))
  if (ports.includes(preferred)) port.value = preferred
  else if (ports.length === 1) port.value = ports[0]
}

function benchPortBlocked(info, target, port) {
  return target.value === 'local' && (info.blockedPorts || []).includes(port.value)
}

function benchPortIssue(info, target, port) {
  if (benchPortBlocked(info, target, port)) return instrumentLabel('工作站正在使用，或上次退出未确认。', "The workstation is in use or the previous exit is unconfirmed. ") +
    instrumentLabel('请现场核对。若上次退出未确认，验收人员需按接线对应的恢复步骤操作。', "Check on site. If the last exit was unconfirmed, follow the recovery procedure for the actual wiring.")
  if (port.value) return ''
  if (target.value === 'remote') return instrumentNotice(info.remote?.issue) || instrumentLabel('远程验收端口未确认，请重新检测。', "Remote test port unconfirmed; detect again.")
  return info.ports.length ? instrumentLabel('请选择设备管理器中对应的 CP210x 端口。', "Choose the corresponding CP210x port in Device Manager.")
    : instrumentLabel('未发现可用的 CP210x。请检查工作站供电和 USB 连接，再点重新检测。', "No available CP210x. Check workstation power and USB, then detect again.")
}

// Pending methods have no device fields. They can enter an offline trial
// without enumerating a port or launching the station helper.
function showMethodLimit(pane, choose, row, detail) {
  pane.className = 'benchPending'
  const key = choose.value
  const status = el('section', '')
  status.id = 'benchLimit'
  status.append(el('strong', detail.title), el('p', detail.why))
  const scope = el('div', '')
  scope.append(el('b', instrumentLabel('离线试读', "Offline trial")), el('p', detail.trial))
  const footer = el('div', '')
  footer.className = 'benchActions'
  const trial = btn(key === code(tech) ? instrumentLabel('按本次设定试读 ', "Try current settings: ") + key : instrumentLabel('试读 ', "Try ") + key + instrumentLabel(' 示例', " example"), () => signalInput.open(key))
  trial.className = 'primary'
  trial.id = 'benchTry'
  const note = el('span', instrumentLabel('合成数据，不连接仪器', "Synthetic data; no instrument connection"))
  const bench = btn(instrumentLabel('运行 WE1 固定检查…', "Run fixed WE1 check…"), () => instrumentDialog('WE1/' + key))
  footer.append(note, bench, trial)
  choose.onchange = () => guard(() => instrumentDialog(choose.value))
  pane.replaceChildren(row, status, scope, footer)
}

async function instrumentDialog(initial = code(tech)) {
  if (playing || watching) throw Error(instrumentLabel('请先结束当前记录或目录监测', "Finish the current record or folder monitor first"))
  const pane = el('div', '')
  pane.id = 'benchPane'
  dialog(instrumentLabel('工作站检查', "Workstation check"), [pane])
  const types = {
    OCPT: instrumentLabel('开路电位', "Open-circuit potential"),
    ECN: instrumentLabel('断夹检查 · 电流噪声', "Disconnected clips · Current noise"),
    ZERO: instrumentLabel('硬件自检 · 零偏', "Hardware check · Zero offset"),
    SENSE: instrumentLabel('硬件自检 · 首档灵敏度', "Hardware check · First-range sensitivity"),
    CAL: instrumentLabel('查看标定记录 · 只读', "Calibration readout · Read-only"),
    'i-t': instrumentLabel('计时电流', "Chronoamperometry"),
    CA: instrumentLabel('计时电流 · 阶跃', "Chronoamperometry · Step"),
    CC: instrumentLabel('计时电量', "Chronocoulometry"),
    STEP: instrumentLabel('多电位阶跃', "Multi-potential step"),
    IPAD: instrumentLabel('积分脉冲安培检测', "Integrated pulsed amperometric detection"),
    FTACV: instrumentLabel('傅里叶交流伏安', "Fourier transform AC voltammetry"),
    SSF: instrumentLabel('扫描与阶跃', "Sweep and step"),
    CV: instrumentLabel('循环伏安', "Cyclic voltammetry"),
    LSV: instrumentLabel('线性扫描伏安', "Linear sweep voltammetry"),
    SCV: instrumentLabel('阶梯伏安', "Staircase voltammetry"),
    TAFEL: instrumentLabel('Tafel 扫描', "Tafel sweep"),
    DPV: instrumentLabel('差分脉冲伏安', "Differential pulse voltammetry"),
    NPV: instrumentLabel('常规脉冲伏安', "Normal pulse voltammetry"),
    SWV: instrumentLabel('方波伏安', "Square wave voltammetry"),
    DNPV: instrumentLabel('差分常规脉冲伏安', "Differential normal pulse voltammetry"),
    DPA: instrumentLabel('差分脉冲电流', "Differential pulse amperometry"),
    DDPA: instrumentLabel('双差分脉冲电流', "Double differential pulse amperometry"),
    TPA: instrumentLabel('三脉冲电流', "Triple pulse amperometry"),
    ACV: instrumentLabel('交流伏安', "AC voltammetry"),
    SHACV: instrumentLabel('二次谐波交流伏安', "Second harmonic AC voltammetry"),
    IMP: instrumentLabel('交流阻抗 · 扫频', "AC impedance · Frequency sweep"),
    IMPE: instrumentLabel('定频阻抗 · 电位扫描', "Fixed-frequency impedance · Potential sweep"),
    IMPT: instrumentLabel('定频阻抗 · 时间跟踪', "Fixed-frequency impedance · Time tracking"),
  }
  const identify = (node, id) => {
    node.id = 'bench' + id
    return node
  }
  function field(label, node) {
    const r = line(label, node)
    r.firstChild.htmlFor = node.id
    return r
  }
  const diagnostics = ['CAL', 'ZERO', 'SENSE']
  const choose = identify(select([]), 'Method')
  const addGroup = (label, entries, prefix = '') => {
    const section = document.createElement('optgroup')
    section.label = label
    for (const name of entries) {
      let title = types[name]
      if (!title) {
        const key = Object.keys(methods).find(k => code(k) === name)
        const rawTitle = methods[key]?.[0]
        title = typeof uiLanguage !== 'undefined' ? uiLanguage.methodName(key, rawTitle) : rawTitle
      }
      section.append(new Option(diagnostics.includes(name) ? title : name + '　' + title, prefix + name))
    }
    choose.append(section)
  }
  addGroup(instrumentLabel('断夹输入', "Disconnected clips"), ['OCPT', 'ECN'])
  addGroup(instrumentLabel('内置 1 kΩ 电阻', "Internal 1 kΩ resistor"), resistorChecks)
  addGroup(instrumentLabel('外接 WE1 模拟电解池', "External WE1 dummy cell"), Object.keys(we1Bench), 'WE1/')
  addGroup(instrumentLabel('仪器自检', "Instrument self-test"), diagnostics)
  addGroup(instrumentLabel('方法说明与离线试读', "Method notes and offline trials"), Object.keys(benchLimits))
  choose.value = initial
  if (!choose.value) throw Error(instrumentLabel('请核对当前方法，未读取端口', "Check the method. Ports have not been read."))
  if (initial.startsWith('WE1/')) {
    await showWe1Bench(pane, choose, field, initial.slice(4))
    return
  }
  if (Object.hasOwn(benchLimits, initial)) {
    showMethodLimit(pane, choose, field(instrumentLabel('检查方法', "Check method"), choose), benchLimits[initial])
    return
  }
  pane.append(el('p', instrumentLabel('正在读取可用端口…', "Reading available ports…")))
  const info = await api('instrumentInfo')
  if (!pane.isConnected || !$('box').open) return
  const head = el('div', '')
  head.className = 'benchHead'
  const detect = identify(btn(instrumentLabel('重新检测', "Detect again"), redetect), 'Detect')
  detect.title = instrumentLabel('只更新连接状态，保留本次填写的程序', "Update connection status only; keep the configured program")
  head.append(el('strong', 'CHI660E'), el('span', instrumentLabel('固件 22.02　·　115200 baud　·　50 Hz', "Firmware 22.02　·　115200 baud　·　50 Hz")), detect)
  const target = identify(select([['local', info.target === '本机 USB' ? instrumentLabel('本机 USB', 'Local USB') : info.target], ...(info.remote ? [['remote', instrumentLabel('实验电脑 USB · 远程验收', "Lab PC USB · Remote verification")]] : [])]), 'Target')
  const port = identify(select([]), 'Port')
  const dt = identify(select([]), 'Interval')
  const duration = identify(el('input', ''), 'Duration')
  duration.type = 'number'
  duration.min = '0'
  duration.step = 'any'
  duration.value = tech === 'ocp' ? fields().duration : '5'
  const numbers = (values, unit) => select(values.map((v) => [String(v), v + ' ' + unit]))
  const noiseSeconds = identify(numbers(info.noiseCurrent.durations, 's'), 'NoiseDuration')
  const noiseDT = identify(select(info.noiseCurrent.intervals.map((v) => [v, v * 1000 + ' ms'])), 'NoiseInterval')
  noiseDT.value = '0.25'
  const level = identify(numbers(info.internal.levels, 'mV'), 'Level')
  level.value = '0'
  const amplitude = identify(select([]), 'Amplitude')
  const hold = identify(numbers(info.internal.holds, 'ms'), 'Hold')
  hold.value = '1000'
  const segments = identify(select([['2', instrumentLabel('双阶跃', "Double step")], ['1', instrumentLabel('单阶跃', "Single step")]]), 'Segments')
  const polarity = identify(select([['up', instrumentLabel('先正向', "Positive first")], ['down', instrumentLabel('先负向', "Negative first")]]), 'Polarity')
  const width = identify(select(info.internal.widths.map((v) => [String(v), '±' + v + ' mV'])), 'Width')
  const rate = identify(numbers(info.internal.rates, 'mV/s'), 'Rate')
  rate.value = '20'
  const direction = identify(select([['up', instrumentLabel('先正扫', "Positive scan first")], ['down', instrumentLabel('先负扫', "Negative scan first")]]), 'Direction')
  const pulseWidth = identify(select(info.internal.pulseWidths.map((v) => [String(v), '±' + v + ' mV'])), 'PulseWidth')
  const period = identify(select([]), 'Period')
  const hz = (v) => v >= 1000 ? +(v / 1000).toFixed(3) + ' kHz' : +v.toFixed(2) + ' Hz'
  const bands = new Map()
  for (const v of info.internal.bands) {
    const key = v.high + '-' + v.low
    if (!bands.has(key)) bands.set(key, [])
    bands.get(key).push(v)
  }
  const band = identify(select([...bands].map(([key, [v]]) => [key, hz(v.high) + ' → ' + hz(v.low)])), 'Band')
  const sampling = identify(select([]), 'Density')
  const sweep = () => bands.get(band.value).find((v) => v.density === +sampling.value)
  function selectBand() {
    const values = bands.get(band.value)
    const prev = +sampling.value
    sampling.replaceChildren(...values.map((s) => new Option(s.density + instrumentLabel(' 点 / 十倍频程', " points/decade"), s.density)))
    if (values.some((s) => s.density === prev)) sampling.value = String(prev)
  }
  const plot = identify(select([
    ['raw', instrumentLabel('Nyquist · 复平面', "Nyquist · Complex plane")], ['bode', instrumentLabel('Bode · 幅值', "Bode · Magnitude")], ['phase', instrumentLabel('Bode · 相位', "Bode · Phase")], ['negative', instrumentLabel('Bode · 负相位', "Bode · Negative phase")],
  ]), 'Plot')
  const ddpaPlot = identify(select([['raw', instrumentLabel('单路电流', "Single-channel current")], ['pulsePairs', instrumentLabel('两组差值', "Two difference channels")]]), 'PairPlot')
  const ipadPlot = identify(select([['raw', instrumentLabel('积分平均电流', "Integrated mean current")], ['pulseCharge', instrumentLabel('采样窗与整周期电量', "Sampling-window and full-cycle charge")]]), 'IpadPlot')
  const timePlot = identify(select([
    ['raw', instrumentLabel('电流', "Current")], ['chargeTime', instrumentLabel('累积电量', "Accumulated charge")], ['currentRatio', instrumentLabel('电流比', "Current ratio")],
  ]), 'TimePlot')
  const probeFrequency = identify(select(info.internal.probeFrequencies.map((v) => [String(v), (v / 1000) + ' kHz'])), 'ProbeFrequency')
  const probeStep = identify(numbers(info.internal.probeSteps, 'mV'), 'ProbeStep')
  const probeCount = identify(numbers(info.internal.probeCounts, instrumentLabel('点', "points")), 'ProbeCount')
  const frequency = identify(numbers(info.internal.frequencies, 'Hz'), 'Frequency')
  const ft = info.internal.fourier
  const ftBias = identify(select(ft.widths.flatMap((w) => [[String(w), '+' + w + ' mV'], [String(-w), '−' + w + ' mV']])), 'FtEnd')
  const ftScan = identify(select([['2', instrumentLabel('往返扫描', "Forward and reverse scan")], ['1', instrumentLabel('单向扫描', "One-way scan")]]), 'FtScan')
  const ftHz = identify(numbers(Object.keys(ft.rates), 'Hz'), 'FtHz')
  const ftSamples = identify(select([]), 'FtSamples')
  const ftPlot = identify(select([
    ['all', instrumentLabel('1–6 次谐波', "1–6 harmonics")], ['joint', instrumentLabel('1–6 次 · 联合拟合', "1–6 harmonics · Joint fit")], ['h1', instrumentLabel('基波', "Fundamental")], ['spectrum', instrumentLabel('频谱', "Spectrum")], ['dc', instrumentLabel('直流分量', "DC component")],
    ['rms', instrumentLabel('交流有效值', "AC RMS")], ['raw', instrumentLabel('原始电流', "Raw current")],
  ]), 'FtPlot')
  ftHz.value = '5'
  function ftGrid() {
    const last = +ftSamples.value || 128
    const options = ft.rates[ftHz.value]
    ftSamples.replaceChildren(...options.map((k) => new Option(k + instrumentLabel(' 点 · ', " points · ") + k * +ftHz.value + instrumentLabel(' 点/s', " points/s"), String(k))))
    if (options.includes(last)) ftSamples.value = String(last)
  }
  const channel = identify(select([]), 'Channel')
  const phaseWidth = identify(numbers(info.internal.phaseWidths, 'mV'), 'PhaseWidth')
  const phase = identify(numbers(info.internal.phaseMs, 'ms'), 'Phase')
  const cycles = identify(numbers(info.internal.cycleCounts, instrumentLabel('次', "cycles")), 'Cycles')
  cycles.value = '10'
  phase.value = '100'
  const ssf = sweepStepEditor(info.internal.ssf, reset)
  const program = stepProgramEditor(info.internal.stepProgram, reset)
  const ipad = integratedProgramEditor(info.internal.ipad, reset)
  const settings = el('div', '')
  settings.className = 'benchSettings'
  const summary = identify(el('output', ''), 'Plan')
  const description = identify(el('p', ''), 'Detail')
  const issueRow = identify(el('p', ''), 'Issue')
  issueRow.setAttribute('role', 'status')
  const confirm = el('label', '')
  const isolated = identify(el('input', ''), 'Isolated')
  isolated.type = 'checkbox'
  confirm.className = 'benchVerify'
  confirm.append(isolated, el('span', instrumentLabel('端口正确、仪器空闲，电极夹已脱离电解池', "Correct port; instrument idle; electrode clips disconnected from the cell")))
  const report = identify(el('div', ''), 'ZeroReport')
  const feedback = identify(el('output', ''), 'Value')
  feedback.setAttribute('aria-live', 'polite')
  const one = identify(btn(instrumentLabel('单次读数', "Single reading"), () => begin(false)), 'Spot')
  const start = identify(btn('', () => begin(true)), 'Begin')
  start.className = 'primary'
  const footer = el('div', '')
  footer.className = 'benchActions'
  footer.append(one, start)
  const reference = $('kind').value === 'total'
    ? instrumentLabel('RHE 总偏移 ', "Total RHE offset ") + $('offset').value + ' V'
    : [$('kind').selectedOptions[0]?.textContent, 'pH ' + $('ph').value, $('temp').value + ' °C'].join(' · ')
  let busy = false
  let inspection = null
  const isStep = () => Object.hasOwn(info.internal.steps, choose.value)
  const isScan = () => info.internal.sweeps.includes(choose.value)
  const isPulse = () => Object.hasOwn(info.internal.pulses, choose.value)
  const isSpectral = () => info.internal.spectral.includes(choose.value)
  const isAlternating = () => info.internal.alternating.includes(choose.value)
  const isTimedPulse = () => info.internal.timed.includes(choose.value)
  function plan() {
    const method = choose.value
    if (method === 'ECN') {
      return { noiseCurrent: true, points: Math.round(+noiseSeconds.value / +noiseDT.value), interval: +noiseDT.value }
    }
    if (method === 'FTACV') {
      const frequency = +ftHz.value, period_points = +ftSamples.value
      return {
        internal: { method, frequency, period_points, width: Math.abs(+ftBias.value), up: +ftBias.value > 0, segments: +ftScan.value },
        interval: 1 / (frequency * period_points),
        points: ft.total,
        ...(ftPlot.value === 'raw' ? { plotMode: 'raw' }
          : ftPlot.value === 'joint' ? { plotMode: 'fourier', ftView: 'all', ftMethod: 'joint' }
          : { plotMode: 'fourier', ftView: ftPlot.value }),
      }
    }
    if (method === 'SSF') return ssf.plan()
    if (method === 'IPAD') return { ...ipad.plan(), plotMode: ipadPlot.value }
    if (method === 'STEP') {
      const { problem, ...data } = program.plan()
      return { ...data, plotMode: timePlot.value, ...(problem ? { problem } : {}) }
    }
    if (method === 'IMP') {
      const { low, high, density, points } = sweep()
      return { internal: { method, low, high, density }, points, interval: 1, plotMode: plot.value }
    }
    if (isSpectral()) {
      const timed = method === 'IMPT'
      const extra = timed ? { windows: +probeCount.value } : { step_mv: +probeStep.value, up: direction.value === 'up' }
      return {
        internal: { method, frequency: +probeFrequency.value, ...extra },
        points: timed ? +probeCount.value : 1 + 20 / +probeStep.value,
        interval: 1, channel: +channel.value,
      }
    }
    if (isAlternating()) {
      return {
        internal: { method, width: +width.value, frequency: +frequency.value, up: direction.value === 'up' },
        points: +width.value, interval: 0.2, channel: +channel.value,
      }
    }
    if (isTimedPulse()) {
      const parts = method === 'DDPA' ? 6 : 3
      return {
        internal: { method, width: +phaseWidth.value, phase_ms: +phase.value, cycles: +cycles.value, up: polarity.value === 'up' },
        points: +cycles.value,
        interval: parts * +phase.value / 1000,
        channel: method === 'TPA' ? 0 : +channel.value,
        plotMode: method === 'DDPA' ? ddpaPlot.value : 'raw',
      }
    }
    if (isPulse()) {
      return {
        internal: { method, width: +pulseWidth.value, period_ms: +period.value, up: direction.value === 'up' },
        points: 2 * +pulseWidth.value,
        interval: +period.value / 1000,
        channel: method === 'SWV' ? +channel.value : 0,
      }
    }
    if (isStep()) {
      return {
        internal: { method, width: +amplitude.value, hold_ms: +hold.value, segments: +segments.value, up: polarity.value === 'up' },
        points: 100 * +segments.value,
        interval: +hold.value / 100000,
        plotMode: method === 'CA' ? timePlot.value : 'raw',
      }
    }
    if (isScan()) {
      const span = +width.value
      const staircase = method === 'SCV'
      const up = direction.value === 'up'
      const step = staircase ? 4 : 1
      const points = (method === 'CV' ? 3 : 2) * span / step
      return {
        internal: { method, width: span, rate: +rate.value, up },
        points, interval: step / +rate.value,
      }
    }
    const points = Math.round(+duration.value / +dt.value)
    const internal = method === 'i-t' ? { method, mv: +level.value } : null
    return { points, interval: +dt.value, internal, plotMode: internal ? timePlot.value : 'raw' }
  }
  function validate() {
    const canUsePort = port.value && !benchPortBlocked(info, target, port)
    if (diagnostics.includes(choose.value)) {
      const cal = choose.value === 'CAL'
      const sense = choose.value === 'SENSE'
      summary.textContent = cal ? instrumentLabel('4 档输入　·　4 档交流输出　·　高速计时电量', "4 input ranges　·　4 AC output ranges　·　High-speed charge") : instrumentLabel('0 mV　·　6 档电流通道和 1 个电位通道', "0 mV　·　6 current ranges and 1 potential channel")
      summary.classList.remove('invalid')
      if (sense) {
        summary.textContent = instrumentLabel('1 µA/V 档　·　−8.1 和 −0.1 mV', "1 µA/V range　·　−8.1 and −0.1 mV")
        explainSensitivity(description, inspection)
      } else if (cal) explainCalibration(description, inspection)
      else description.textContent = instrumentLabel('检查内部读数在零输入时的偏差，判限 ±10 mV。不执行增益测试，不改写标定。通过后仍需单独核对接线。', "Check internal reading deviation at zero input against ±10 mV. No gain test or calibration changes. Wiring still requires a separate check even if this passes.")
      one.hidden = one.disabled = true
      start.textContent = busy ? instrumentLabel('正在检查…', "Checking…") : cal ? instrumentLabel('读取标定', "Read calibration") : sense ? instrumentLabel('检查灵敏度', "Check sensitivity") : instrumentLabel('开始零偏检查', "Start zero-offset check")
      start.disabled = busy || !isolated.checked || !canUsePort
      choose.disabled = detect.disabled = busy
      target.disabled = busy || target.options.length < 2
      port.disabled = busy || port.options.length < 2
      isolated.disabled = busy || !canUsePort
      return
    }
    const p = plan()
    const max = p.internal ? 600 : 3000
    const seconds = p.seconds ?? +(p.points * p.interval).toFixed(6)
    const impedance = choose.value === 'IMP' || isSpectral()
    const valid = p.noiseCurrent ? info.noiseCurrent.intervals.includes(p.interval) && info.noiseCurrent.durations.includes(seconds)
      : ['STEP', 'IPAD', 'SSF', 'FTACV'].includes(choose.value) ? !p.problem : impedance || isAlternating() || isScan() || isStep() || isPulse() || isTimedPulse() || (p.points >= 2 && p.points <= max && seconds <= +duration.max &&
      Math.abs(+duration.value / p.interval - p.points) < 1e-6)
    const method = choose.value
    const load = p.noiseCurrent ? instrumentLabel('断夹电流 · 100 µA/V', "Disconnected-clip current · 100 µA/V") : p.internal ? instrumentLabel('内置 1 kΩ 电阻', "Internal 1 kΩ resistor") : instrumentLabel('开路输入', "Open-circuit input")
    summary.textContent = p.problem || (impedance
      ? load + '　·　' + p.points + instrumentLabel(' 点　·　', " points　·　") + (method === 'IMP' ? instrumentLabel('采集约 ', "About ") + sweep().estimate + instrumentLabel(' 秒', " s") : instrumentLabel('约 2 秒 / 点', "About 2 s/point"))
      : valid
        ? load + '　·　' + seconds + ' s　·　' + p.points.toLocaleString() + instrumentLabel(' 点', " points")
      : instrumentLabel('时长应为间隔的整数倍，2 至 ', "Duration must be an integer multiple of the interval, 2 to ") + max + instrumentLabel(' 点，最多 ', " points, at most ") + duration.max + instrumentLabel(' 秒。', " s."))
    summary.classList.toggle('invalid', !valid)
    let path = ''
    if (method === 'FTACV') {
      const seq = '0 → ' + ftBias.value + (ftScan.value === '2' ? ' → 0' : '')
      path = seq + instrumentLabel(' mV，叠加 ', " mV with a ") + ft.amplitude + instrumentLabel(' mV 正弦波。共 ', " mV sine wave. Total ") + ft.total / +ftSamples.value + instrumentLabel(' 个周期。', " cycles.")
      ftSamples.disabled = busy || ftSamples.options.length < 2
    } else if (method === 'SSF') {
      ssf.lock(busy)
      path = (p.internal.increment === 1 ? instrumentLabel('每 1 mV 记录一个扫描点。', "Record one scan point per 1 mV. ") : instrumentLabel('每个扫描点取 ', "Each scan point averages ") + p.internal.increment + instrumentLabel(' 次读数的均值。', " readings. ")) + instrumentLabel('阶跃电量按段重新起算。', "Step charge restarts for each segment.")
    } else if (method === 'IPAD') {
      path = instrumentLabel('每轮记录一个平均电流，另存过载检测读数。', "Record one mean current per cycle; save overload detection readings separately.")
      ipad.lock(busy)
    } else if (method === 'STEP') {
      path = instrumentLabel('初始 0 mV。每轮 ', "Initial 0 mV. Each cycle has ") + p.internal.levels.length + instrumentLabel(' 段，按原始点计算分段均值和累积电量。', " segments; calculate segment mean and accumulated charge from raw points.")
      program.lock(busy)
    } else if (isStep()) {
      const v = p.internal.width * (p.internal.up ? 1 : -1)
      const sequence = [0, v, method === 'CC' ? 0 : -v].slice(0, 1 + p.internal.segments)
      const per = p.points / p.internal.segments
      path = sequence.join(' → ') + instrumentLabel(` mV，每段 ${per} 点，间隔 `, ` mV, ${per} points per segment, interval `) + (p.interval * 1000) + instrumentLabel(' ms。', " ms.")
    } else if (isScan()) {
      const v = p.internal.width * (p.internal.up ? 1 : -1)
      path = (method === 'CV' ? [0, v, -v] : [-v, v]).join(' → ') + ' mV，' +
        (method === 'SCV' ? '4' : '1') + instrumentLabel(' mV / 点。', " mV/point.")
    } else if (method === 'IMP') {
      const { first, last } = sweep()
      path = instrumentLabel('图中频率 ', "Plot frequencies ") + hz(first) + ' → ' + hz(last) + instrumentLabel('。直流 0 mV，正弦 5 mV。', ". DC 0 mV, sine 5 mV.")
      path += p.internal.low < 100
        ? instrumentLabel('首次载入波形约 12 秒。低频段保留两路相位累加值。', "Initial waveform loading takes about 12 s. Two phase accumulators are retained at low frequencies.")
        : instrumentLabel('保存两路原码和合成器频率。', "Save two raw-code channels and synthesizer frequency.")
    } else if (isSpectral()) {
      const dc = method === 'IMPT' ? '0 mV' : p.internal.up ? '−10 → 10 mV' : '10 → −10 mV'
      path = dc + instrumentLabel('，叠加 5 mV 正弦波。同步保存阻抗、相位、实收时间和原始波形。', " with a 5 mV sine wave. Save impedance, phase, actual arrival time and raw waveform together.")
    } else if (isAlternating()) {
      const v = p.internal.width * (p.internal.up ? 1 : -1)
      path = [-v, v].join(' → ') + instrumentLabel(' mV，步长 2 mV，叠加 5 mV 正弦波。幅值、同相和正交同步保存。', " mV, 2 mV step with a 5 mV sine wave. Save magnitude, in-phase and quadrature together.")
    } else if (isTimedPulse()) {
      const a = p.internal.width * (p.internal.up ? 1 : -1)
      const sequence = method === 'DDPA' ? [0, a, -a, 0, -a, a] : [0, a, -a]
      path = sequence.join(' → ') + instrumentLabel(' mV。', " mV.")
      path += method === 'DDPA' ? instrumentLabel('每周期 4 路。', "Four channels per cycle.") : method === 'TPA' ? instrumentLabel('采第 3 步电流。', "Sample the current in step 3.") : instrumentLabel('保存两次读数和差值。', "Save both readings and the difference.")
    } else if (isPulse()) {
      const v = p.internal.width * (p.internal.up ? 1 : -1)
      path = [-v, v].join(' → ') + instrumentLabel(' mV，步长 1 mV', " mV, 1 mV step")
      path += method === 'NPV' ? instrumentLabel('，脉宽 50 ms。', ", 50 ms pulse width.") : instrumentLabel('，脉冲幅度 5 mV。', ", 5 mV pulse amplitude.")
      if (method === 'SWV') path += instrumentLabel('三路同时保存。', "Save all three channels.")
    } else if (p.internal) {
      path = instrumentLabel('恒电位 ', "Constant potential ") + p.internal.mv + instrumentLabel(' mV。', " mV.")
    }
    const proof = info.internal.loadTests.includes(method)
    description.textContent = p.noiseCurrent
      ? instrumentLabel('先检查七个零偏读数，再记录电流和噪声统计。电极夹保持断开，不施加激励波形。此处读数不能用于评价样品。', "Check seven zero-offset readings first, then record current and noise statistics. Keep clips disconnected; no excitation waveform is applied. These readings cannot evaluate samples.")
      : p.internal
      ? path + (proof ? instrumentLabel('先核对 1 kΩ 内阻响应和采集档零点。仅作自检，不换算 RHE。', "First check the internal 1 kΩ resistor response and acquisition-range zero. Self-test only; no RHE conversion.") : instrumentLabel('不套用样品条件，不换算 RHE 或电流密度。', "No sample conditions, RHE conversion or current-density normalization."))
      : instrumentLabel('显示换算　', "Display conversion　") + reference + instrumentLabel('。悬空读数不能作为样品电位。', ". Floating-input readings are not sample potentials.")
    one.hidden = !!p.internal || !!p.noiseCurrent
    one.disabled = busy || !isolated.checked || !canUsePort || one.hidden
    start.textContent = p.noiseCurrent ? instrumentLabel('开始电流检查', "Start current check") : p.internal ? instrumentLabel('开始内置电阻检查', "Start internal-resistor check") : instrumentLabel('开始连续采集', "Start continuous acquisition")
    start.disabled = busy || !isolated.checked || !canUsePort || !valid
    for (const control of [choose, noiseDT, noiseSeconds, dt, duration, width, rate, direction, level, amplitude, hold, segments, polarity, pulseWidth, period, channel, phase, phaseWidth, cycles, frequency, band, sampling, plot, timePlot, probeFrequency, probeCount, probeStep, ftBias, ftScan, ftPlot, ftHz, detect]) control.disabled = busy
    sampling.disabled = busy || sampling.options.length < 2
    target.disabled = busy || target.options.length < 2
    if (method === 'SCV') rate.disabled = true
    port.disabled = busy || port.options.length < 2
    isolated.disabled = busy || !canUsePort
  }
  function reset() {
    inspection = null
    report.replaceChildren()
    isolated.checked = false
    feedback.textContent = ''
    validate()
  }
  function layout() {
    const method = choose.value
    if (method.startsWith('WE1/')) {
      isolated.checked = false
      return guard(() => instrumentDialog(method))
    }
    if (Object.hasOwn(benchLimits, method)) {
      isolated.checked = false
      start.disabled = one.disabled = true
      showMethodLimit(pane, choose, field(instrumentLabel('检查方法', "Check method"), choose), benchLimits[method])
      return
    }
    const rows = [field(instrumentLabel('检查方法', "Check method"), choose)]
    if (diagnostics.includes(method)) {
      settings.replaceChildren(...rows)
      reset()
      return
    }
    if (method === 'FTACV') {
      ftGrid()
      rows.push(field(instrumentLabel('扫描方式', "Scan mode"), ftScan), field(instrumentLabel('终点电位', "End potential"), ftBias), field(instrumentLabel('基频', "Fundamental frequency"), ftHz), field(instrumentLabel('每周期', "Per cycle"), ftSamples), field(instrumentLabel('实时图', "Live plot"), ftPlot))
    } else if (method === 'SSF') {
      rows.push(field(instrumentLabel('扫描增量', "Scan increment"), ssf.increment), field(instrumentLabel('阶跃采样', "Step sampling"), ssf.interval))
    } else if (method === 'IPAD') {
      rows.push(field(instrumentLabel('循环次数', "Cycles"), ipad.cycles))
    } else if (method === 'STEP') {
      rows.push(field(instrumentLabel('采样间隔', "Sampling interval"), program.interval), field(instrumentLabel('循环次数', "Cycles"), program.cycles))
    } else if (isStep()) {
      const last = +amplitude.value
      const options = info.internal.steps[method]
      amplitude.replaceChildren(...options.map((v) => new Option(v + ' mV', String(v))))
      if (options.includes(last)) amplitude.value = String(last)
      rows.push(field(instrumentLabel('阶跃方式', "Step mode"), segments), field(instrumentLabel('幅度', "Amplitude"), amplitude), field(instrumentLabel('每段时长', "Segment duration"), hold), field(instrumentLabel('第一段', "First segment"), polarity))
    } else if (isScan()) {
      if (method === 'SCV') rate.value = '20'
      rows.push(field(instrumentLabel('电位范围', "Potential range"), width), field(instrumentLabel('扫速', "Scan rate"), rate), field(instrumentLabel('扫描方向', "Scan direction"), direction))
    } else if (method === 'IMP') {
      selectBand()
      rows.push(field(instrumentLabel('扫描频段', "Frequency band"), band), field(instrumentLabel('取点密度', "Point density"), sampling), field(instrumentLabel('实时图', "Live plot"), plot))
    } else if (isSpectral()) {
      rows.push(field(instrumentLabel('正弦频率', "Sine frequency"), probeFrequency))
      if (method === 'IMPE') rows.push(field(instrumentLabel('电位步长', "Potential step"), probeStep), field(instrumentLabel('扫描方向', "Scan direction"), direction))
      else rows.push(field(instrumentLabel('采集点数', "Points to acquire"), probeCount))
    } else if (isAlternating()) {
      rows.push(field(instrumentLabel('电位范围', "Potential range"), width), field(instrumentLabel('正弦频率', "Sine frequency"), frequency), field(instrumentLabel('扫描方向', "Scan direction"), direction))
    } else if (isTimedPulse()) {
      rows.push(field(instrumentLabel('幅度', "Amplitude"), phaseWidth), field(instrumentLabel('脉冲顺序', "Pulse order"), polarity), field(instrumentLabel('每步时长', "Step duration"), phase), field(instrumentLabel('循环次数', "Cycles"), cycles))
    } else if (isPulse()) {
      const square = method === 'SWV'
      const options = info.internal.pulses[method]
      const previous = +period.value
      period.replaceChildren(...options.map((v) => new Option(square ? 1000 / v + ' Hz' : v + ' ms', String(v))))
      period.value = options.includes(previous) ? String(previous) : '200'
      rows.push(field(instrumentLabel('电位范围', "Potential range"), pulseWidth), field(square ? instrumentLabel('频率', "Frequency") : instrumentLabel('周期', "Period"), period), field(instrumentLabel('扫描方向', "Scan direction"), direction))
    } else if (method === 'ECN') {
      rows.push(field(instrumentLabel('采样间隔', "Sampling interval"), noiseDT), field(instrumentLabel('时长', "Duration"), noiseSeconds))
    } else {
      const current = dt.value || (tech === 'ocp' ? fields().dt : '')
      const it = method === 'i-t'
      const values = info.intervals.filter((v) => !it || v <= 0.5)
      dt.replaceChildren(...values.map((v) => new Option(v >= 1 ? v + ' s' : Math.round(v * 1000) + ' ms', String(v))))
      dt.value = values.includes(+current) ? String(+current) : '0.1'
      duration.max = it ? '30' : '300'
      if (it) rows.push(field(instrumentLabel('测试电位', "Test potential"), level))
      rows.push(field(instrumentLabel('采样间隔', "Sampling interval"), dt), field(instrumentLabel('时长 / s', "Duration / s"), duration))
    }
    if (method === 'DDPA') rows.push(field(instrumentLabel('实时图', "Live plot"), ddpaPlot))
    if (method === 'IPAD') rows.push(field(instrumentLabel('实时图', "Live plot"), ipadPlot))
    if (['i-t', 'CA', 'STEP'].includes(method)) {
      timePlot.options[2].disabled = timePlot.options[2].hidden = method !== 'i-t'
      if (method !== 'i-t' && timePlot.value === 'currentRatio') timePlot.value = 'raw'
      rows.push(field(instrumentLabel('实时图', "Live plot"), timePlot))
    }
    const labels = info.internal.channels[method]
    if (labels) {
      channel.replaceChildren(...labels.map((s, i) => new Option(s, i)))
      rows.push(field(instrumentLabel('显示通道', "Display channel"), channel))
    }
    if (method === 'SSF') {
      const form = el('div', '')
      form.className = 'programForm'
      form.append(...rows, ssf.preview)
      settings.replaceChildren(form, ssf.panel)
    } else if (method === 'IPAD') {
      const form = el('div', '')
      form.className = 'programForm'
      form.append(...rows, ipad.preview, ipad.caption)
      settings.replaceChildren(form, ipad.panel)
    } else if (method === 'STEP') {
      const form = el('div', '')
      form.className = 'programForm'
      form.append(...rows, el('p', instrumentLabel('每段可设 −', "Each segment allows an integer potential from −") + info.internal.stepProgram.maxMv + instrumentLabel(' 到 ', " to ") + info.internal.stepProgram.maxMv + instrumentLabel(' mV 的整数电位。时长按采样间隔的倍数填写。', " mV. Enter duration in whole multiples of the sampling interval.")))
      settings.replaceChildren(form, program.panel)
    } else settings.replaceChildren(...rows)
    reset()
  }
  async function redetect() {
    if (busy) return
    busy = true
    const current = target.value
    const previous = port.value
    port.replaceChildren(new Option(instrumentLabel('检测中…', "Detecting…"), ''))
    issueRow.textContent = current === 'remote' ? instrumentLabel('正在连接实验电脑并检查 USB 端口…', "Connecting to the lab PC and checking USB ports…") : instrumentLabel('正在读取可用端口…', "Reading available ports…")
    reset()
    try {
      const fresh = await api('instrumentInfo', { target: current })
      if (!pane.isConnected || !$('box').open) return
      Object.assign(info, fresh)
      if (info.remote && target.options.length === 1) target.add(new Option(instrumentLabel('实验电脑 USB · 远程验收', "Lab PC USB · Remote verification"), 'remote'))
      setBenchPorts(info, target, port, previous)
      issueRow.textContent = benchPortIssue(info, target, port)
    } catch (e) {
      info.ports = []
      if (info.remote) info.remote = { available: false, issue: instrumentLabel('检测失败，请重新检测。', "Detection failed; detect again.") }
      port.replaceChildren(new Option(instrumentLabel('未连接', "Not connected"), ''))
      issueRow.textContent = instrumentNotice(e.message) || instrumentLabel('检测失败，请重新检测。', "Detection failed; detect again.")
    } finally {
      busy = false
      reset()
    }
  }
  target.onchange = () => guard(redetect)
  async function begin(series) {
    if (!pane.isConnected || !$('box').open || pane.classList.contains('benchPending') || !choose.value || Object.hasOwn(benchLimits, choose.value)) return
    validate()
    if (series ? start.disabled : one.disabled) return
    text('feedback', '')
    busy = true
    validate()
    try {
      const common = { target: target.value, port: port.value, confirmed: isolated.checked }
      if (diagnostics.includes(choose.value)) {
        report.replaceChildren()
        inspection = null
        if (choose.value === 'CAL') {
          feedback.textContent = instrumentLabel('正在核对固件和读取标定…', "Checking firmware and reading calibration…")
          inspection = await api('instrumentCalibration', common)
          showCalibration(report, inspection)
        } else if (choose.value === 'SENSE') {
          feedback.textContent = instrumentLabel('正在检查零偏和首档灵敏度…', "Checking zero offset and first-range sensitivity…")
          inspection = await api('instrumentSensitivity', common)
          showOffsets(report, inspection)
        } else {
          feedback.textContent = instrumentLabel('正在核对固件、读取标定和测量零偏…', "Checking firmware, reading calibration and measuring zero offset…")
          showOffsets(report, await api('instrumentOffsets', common))
        }
        feedback.textContent = ''
        return
      }
      if (!series) {
        feedback.textContent = target.value === 'remote' ? instrumentLabel('正在连接实验电脑并读取…', "Connecting to lab PC and reading…") : instrumentLabel('正在读取…', "Reading…")
        const r = await api('instrumentSpot', common)
        feedback.textContent = instrumentLabel('空载输入　', "Unloaded input　") + (r.potential_V * 1000).toFixed(3) + ' mV' +
          (r.near_limit ? instrumentLabel('　接近量程上限', "　Near range limit") : '') + instrumentLabel('　·　端口已关闭', "　·　Port closed")
        return
      }
      const last = { files, view, ...payload() }
      const reply = await api('instrumentStart', {
        ...common, ...plan(),
        options: { ref: ref(), area: $('area').value, paper: paper() },
      })
      await signalInput.present(reply, last, true)
    } catch (e) {
      feedback.textContent = ''
      throw e
    } finally {
      busy = false
      isolated.checked = false
      validate()
    }
  }
  port.onchange = () => { issueRow.textContent = benchPortIssue(info, target, port); reset() }
  level.onchange = width.onchange = rate.onchange = direction.onchange = reset
  amplitude.onchange = hold.onchange = segments.onchange = polarity.onchange = reset
  phase.onchange = phaseWidth.onchange = cycles.onchange = reset
  band.onchange = () => {
    selectBand()
    reset()
  }
  sampling.onchange = plot.onchange = timePlot.onchange = reset
  probeFrequency.onchange = probeStep.onchange = probeCount.onchange = reset
  frequency.onchange = period.onchange = channel.onchange = pulseWidth.onchange = reset
  ftHz.onchange = () => { ftGrid(); reset() }
  ftSamples.onchange = ftScan.onchange = ftBias.onchange = ftPlot.onchange = reset
  duration.oninput = dt.onchange = noiseDT.onchange = noiseSeconds.onchange = reset
  isolated.onchange = validate
  choose.onchange = layout
  const link = el('div', '')
  link.className = 'benchLink'
  link.append(target, port)
  pane.replaceChildren(head, field(instrumentLabel('连接', "Connection"), link), issueRow, settings, summary, description, report, confirm, feedback, footer)
  link.previousElementSibling.htmlFor = target.id
  layout()
  setBenchPorts(info, target, port)
  issueRow.textContent = benchPortIssue(info, target, port)
  validate()
}

async function showWe1Bench(pane, choose, field, method) {
  const methodRow = field(instrumentLabel('检查方法', "Check method"), choose)
  pane.replaceChildren(methodRow, el('p', instrumentLabel('正在检查 USB 连接…', "Checking USB connection…")))
  choose.onchange = () => guard(() => instrumentDialog(choose.value))
  const info = await api('instrumentInfo')
  if (!pane.isConnected || !$('box').open) return
  const locate = (node, id) => { node.id = 'benchWE1' + id; return node }
  const target = locate(select([['local', instrumentLabel('本机 USB', "Local USB")], ...(info.remote ? [['remote', instrumentLabel('实验电脑 USB · 远程验收', "Lab PC USB · Remote verification")]] : [])]), 'Target')
  const port = locate(select([]), 'Port')
  const direction = locate(select([['up', instrumentLabel('正向', "Forward")], ['down', instrumentLabel('反向', "Reverse")]]), 'Direction')
  const segments = locate(select([1, 2, 3, 4].map(n => [String(n), n + instrumentLabel(' 段', " segments")])), 'Segments')
  segments.value = '2'
  const check = (id, message) => {
    const row = el('label', '')
    row.className = 'benchVerify'
    const box = locate(el('input', ''), id)
    box.type = 'checkbox'
    row.append(box, el('span', message))
    return [row, box]
  }
  const [wiring, connected] = check('Connected', instrumentLabel('已核对端口。仪器空闲，只接 WE1 模拟电解池，黑色感测夹悬空。', "Port checked. Instrument idle. Connect only the WE1 dummy cell; leave the black sense clip floating."))
  const [rde, disconnected] = check('RDE', instrumentLabel('背面两个 RDE 接口均空置。', "Both rear RDE connectors are unused."))
  const issue = locate(el('p', ''), 'Issue')
  issue.setAttribute('role', 'status')
  const blocked = () => benchPortBlocked(info, target, port)
  const head = el('div', '')
  head.className = 'benchHead'
  const detect = btn(instrumentLabel('重新检测', "Detect again"), redetect)
  head.append(el('strong', 'CHI660E'), el('span', instrumentLabel('固件 22.02 · WE1 模拟电解池', "Firmware 22.02 · WE1 dummy cell")), detect)
  let busy = false
  const start = locate(btn(instrumentLabel('开始 WE1 检查', "Start WE1 check"), async () => {
    if (busy || !valid() || !pane.isConnected || !$('box').open) return
    busy = true
    valid()
    const last = { files, view, ...payload() }
    try {
      const reply = await api('instrumentWe1Start', {
        target: target.value, port: port.value, method, reverse: direction.value === 'down',
        we1Connected: connected.checked, rdeDisconnected: method === 'HMV' && disconnected.checked,
        ...(method === 'CP' ? { cpSegments: +segments.value } : {}), options: { paper: paper() },
      })
      await signalInput.present(reply, last, true)
    } finally {
      busy = false
      reset()
    }
  }), 'Begin')
  const recover = locate(btn(instrumentLabel('WE1 模拟池恢复空闲', "Restore idle with WE1 dummy cell"), async () => {
    if (busy || !blocked() || !connected.checked) return
    if (!window.confirm(instrumentLabel('请确认你已给工作站断电再开机，且仍然只接 WE1 模拟电解池。继续后只发空闲指令。', "Confirm the workstation was powered off and on again and remains connected only to the WE1 dummy cell. Continuing sends only the idle command."))) return
    busy = true
    valid()
    try {
      const result = await api('instrumentWe1Recover', { port: port.value, powerCycled: true, we1Connected: true })
      if (result.ok) {
        info.blockedPorts = (info.blockedPorts || []).filter(p => p !== port.value)
        issue.textContent = instrumentLabel('已发送空闲序列并关闭串口。请重新核对接线再开始。', "Idle sequence sent and serial port closed. Check the wiring again before starting.")
      } else {
        issue.textContent = instrumentLabel('仍未确认空闲。', "Idle state remains unconfirmed. ") + instrumentNotice(result.error)
      }
    } finally {
      busy = false
      reset()
    }
  }), 'Recover')
  start.className = 'primary'
  function valid() {
    const ready = !!port.value && !blocked() && connected.checked && (method !== 'HMV' || disconnected.checked)
    start.disabled = busy || !ready
    recover.hidden = !blocked()
    recover.disabled = busy || !connected.checked
    start.textContent = busy ? instrumentLabel('正在启动…', "Starting…") : instrumentLabel('开始 WE1 检查', "Start WE1 check")
    for (const node of [detect, choose, target, direction, segments, connected, disconnected]) node.disabled = busy
    target.disabled = busy || target.options.length < 2
    port.disabled = busy || port.options.length < 2
    return ready
  }
  function reset() {
    connected.checked = disconnected.checked = false
    valid()
  }
  async function redetect() {
    if (busy) return
    busy = true
    const previous = port.value
    port.replaceChildren(new Option(instrumentLabel('检测中…', "Detecting…"), ''))
    issue.textContent = instrumentLabel('正在检测所选的连接…', "Detecting the selected connection…")
    reset()
    try {
      const fresh = await api('instrumentInfo', { target: target.value })
      if (!pane.isConnected || !$('box').open) return
      Object.assign(info, fresh)
      if (info.remote && target.options.length === 1) target.add(new Option(instrumentLabel('实验电脑 USB · 远程验收', "Lab PC USB · Remote verification"), 'remote'))
      setBenchPorts(info, target, port, previous)
      portIssue()
    } catch (e) {
      port.replaceChildren(new Option(instrumentLabel('未连接', "Not connected"), ''))
      issue.textContent = instrumentNotice(e.message) || instrumentLabel('检测失败，请重新检测。', "Detection failed; detect again.")
    } finally {
      busy = false
      reset()
    }
  }
  function portIssue() {
    issue.textContent = benchPortIssue(info, target, port)
  }
  target.onchange = () => guard(redetect)
  port.onchange = () => { portIssue(); reset() }
  direction.onchange = segments.onchange = reset
  connected.onchange = disconnected.onchange = valid
  const footer = el('div', '')
  footer.className = 'benchActions'
  footer.append(recover, start)
  const rows = [methodRow, field(instrumentLabel('连接位置', "Connection location"), target), field(instrumentLabel('USB 端口', "USB port"), port), issue, field(instrumentLabel('方向', "Direction"), direction)]
  if (method === 'CP') rows.push(field(instrumentLabel('恒流段数', "Constant-current segments"), segments))
  pane.replaceChildren(
    head, ...rows, el('p', instrumentLabel(...we1Bench[method])),
    el('p', instrumentLabel('仅用于 WE1 无源网络（100 Ω 串联 1 kΩ ∥ 100 µF），不接真实样品。读数保留仪器原始电位，保存原码和退出记录。', "For the passive WE1 network only (100 Ω in series with 1 kΩ ∥ 100 µF); no real sample. Readings retain the raw instrument potential, raw codes and exit record.")),
    wiring, ...(method === 'HMV' ? [rde] : []), footer,
  )
  setBenchPorts(info, target, port)
  portIssue()
  reset()
}

function showOffsets(box, result) {
  const { readings, passed } = result.offsets
  const bad = readings.filter((row) => !row.passed).length
  const title = el('strong', passed ? instrumentLabel('7 项零偏均在限内', "All 7 zero offsets within limits") : bad + instrumentLabel(' 项超限，请现场检查', " above limits; check on site"))
  if (bad) title.className = 'outOfRange'
  const table = el('table', '')
  const header = table.createTHead().insertRow()
  const columns = [instrumentLabel('通道与灵敏度', "Channel and sensitivity"), instrumentLabel('偏差 / mV', "Deviation / mV"), instrumentLabel('判定', "Assessment")]
  const powers = '⁰¹²³⁴⁵⁶'
  for (const name of columns) header.append(el('th', name))
  const data = [columns.join('\t')]
  const body = table.createTBody()
  for (const row of readings) {
    const line = body.insertRow()
    const value = row.offset_V * 1000
    const fields = [row.range == null ? instrumentLabel('电位', "Potential") : instrumentLabel('电流 · 10⁻', "Current · 10⁻") + powers[row.range] + ' A/V',
      (value > 0 ? '+' : '') + value.toFixed(4), row.passed ? instrumentLabel('正常', "Within limits") : instrumentLabel('超限', "Out of limits")]
    if (!row.passed) line.className = 'outOfRange'
    for (const s of fields) line.insertCell().textContent = s
    line.title = instrumentLabel('累积原码 ', "Accumulated raw code ") + row.raw + instrumentLabel('，未四舍五入的零偏 ', "; unrounded zero offset ") + value.toPrecision(9) + ' mV'
    data.push([fields[0], value.toPrecision(10), fields[2]].join('\t'))
  }
  if (result.sensitivity) {
    const detail = result.sensitivity
    data.push([], ['目标 / mV', 'DAC 码', '放大后读数 / V', '累积原码'].join('\t'))
    for (const s of detail.samples) data.push([s.target_mV, s.code, s.volts, s.raw].join('\t'))
    data.push(['首档检查', sensitivityStatus(detail)].join('\t'))
    if (detail.result) data.push([instrumentLabel('系数', "Factor"), detail.result.factor, '偏差 / %', detail.result.error_pct].join('\t'))
  }
  finishInspection(box, result, title, table, data)
}

function sensitivityStatus(d) {
  return { ok: instrumentLabel('首档灵敏度通过', "First-range sensitivity passed"), offset: instrumentLabel('零偏超限，未施加测试信号', "Zero offset exceeded; no test signal applied"),
    deviation: instrumentLabel('灵敏度偏差超限', "Sensitivity deviation exceeded"), clipped: instrumentLabel('输入过载，检查已停止', "Input overloaded; check stopped") }[d.state]
}

function explainSensitivity(box, report) {
  box.replaceChildren()
  if (!report) {
    box.textContent = instrumentLabel('先检查 7 项零偏，全部通过后施加两个固定的小信号。只核对 1 µA/V 档，要求偏差在 ±10% 内。发现过载立即停止，不自动换点。', "Check 7 zero offsets first. Only if all pass, apply two fixed small signals. Check only the 1 µA/V range against ±10% deviation. Stop immediately on overload; do not switch points automatically.")
    return
  }
  const d = report.sensitivity
  const status = el('strong', sensitivityStatus(d))
  status.className = d.passed ? 'senseGood' : 'senseReview'
  box.append(status)
  if (d.result && d.state !== 'clipped') {
    const v = d.result.error_pct
    box.append(el('br', ''), instrumentLabel('偏差 ', "Deviation ") + (v > 0 ? '+' : '') + v.toFixed(4) +
      instrumentLabel('%　·　限值 ±10%　·　系数 ', "%　·　Limit ±10%　·　Factor ") + d.result.factor.toFixed(6))
  }
  if (d.samples.length) {
    box.append(el('br', ''), instrumentLabel('放大后读数　', "Amplified reading　") + d.samples.map((s) => s.volts.toFixed(5)).join(' / ') + ' V')
  }
  box.append(el('br', ''), d.passed ? instrumentLabel('已发送归零和退出指令。结果仅适用于此档。', "Zero and exit commands sent. Result applies only to this range.") : instrumentLabel('已发送归零和退出指令。请先核对仪器状态。', "Zero and exit commands sent. Check instrument status first."))
}

function finishInspection(box, result, title, table, data) {
  const top = el('div', '')
  const copy = btn(instrumentLabel('复制表格', "Copy table"), async () => {
    await navigator.clipboard.writeText(data.join('\r\n'))
    copy.textContent = instrumentLabel('已复制', "Copied")
  })
  top.append(title, copy)
  const saved = el('p', instrumentLabel('串口已关闭　·　', "Serial port closed　·　") + (result.path ? instrumentLabel('诊断已保存', "Diagnostics saved") : instrumentLabel('写入失败，请复制表格', "Write failed; copy the table")))
  if (!result.path) saved.className = 'outOfRange'
  box.replaceChildren(top, table, saved)
  if (result.path) {
    const where = el('details', '')
    where.append(el('summary', instrumentLabel('查看文件路径', "View file path")), el('p', result.path))
    box.append(where)
  }
}


function explainCalibration(description, result) {
  description.replaceChildren()
  if (!result) {
    description.textContent = instrumentLabel('核对工作站内保存的系数。不会施加电位或写入仪器。检查结果单独保存在诊断目录。', "Check coefficients stored in the workstation. No potential is applied and no instrument writes occur. Results are saved separately in the diagnostics folder.")
    return
  }
  const { comparison: c } = result
  if (c.status === 'polarity') {
    description.append(el('strong', instrumentLabel('高速 CC 的两种算法有差异', "High-speed CC algorithms differ")), el('br', ''),
      instrumentLabel('标定时按绝对值计算为 ', "Absolute calibration value: ") + c.creation.toFixed(6) + instrumentLabel('，重新加载时原厂改用 1。用标定值作除数，电量绝对值', "; vendor reload uses 1 instead. Dividing by the calibration value makes the absolute charge ") +
      (c.relative_pct > 0 ? instrumentLabel('增大 ', "increase by ") : c.relative_pct < 0 ? instrumentLabel('减小 ', "decrease by ") : instrumentLabel('变化 ', "change by ")) +
      Math.abs(c.relative_pct).toFixed(2) + instrumentLabel('%。这是算法差异，实际精度需另测。', "%. This is an algorithm difference; actual accuracy requires a separate measurement."), el('br', ''),
      instrumentLabel('普通积分档不受影响。未自动修正实验数据。', "The regular integration range is unaffected. Experimental data are not automatically corrected."))
  } else if (c.status === 'outside') {
    description.textContent = instrumentLabel('高速 CC 标定值异常，未套用默认值。请先用已知信号复核。普通积分档不使用这项系数。', "High-speed CC calibration is abnormal; no default was substituted. Verify using a known signal first. The regular integration range does not use this coefficient.")
  } else {
    description.textContent = instrumentLabel('原厂高速 CC 的标定和重载系数一致。本页仅核对存储数值，测量精度需用已知信号另行验证。', "Vendor high-speed CC calibration and reload coefficients agree. This page only checks stored values; accuracy requires separate verification using known signals.")
  }
}

function showCalibration(box, result) {
  const { rows, dac, charge } = result.converters
  const c = result.comparison
  const issues = dac.filter((r) => !r.valid).length + Number(c.status !== 'consistent')
  const title = el('strong', issues ? issues + instrumentLabel(' 项需要复核', " require review") : instrumentLabel('9 项系数均在限内', "All 9 coefficients within limits"))
  if (issues) title.className = 'outOfRange'
  const table = el('table', '')
  const header = table.createTHead().insertRow()
  const columns = [instrumentLabel('通道与档位', "Channel and range"), instrumentLabel('零点 / mV', "Zero / mV"), instrumentLabel('系数', "Factor"), instrumentLabel('核对', "Review")]
  const data = [columns.join('\t')]
  for (const name of columns) header.append(el('th', name))
  const body = table.createTBody()
  function row(name, zero, factor, status) {
    const line = body.insertRow()
    if (status) line.className = 'outOfRange'
    line.title = name + instrumentLabel('　系数 ', "　Factor ") + factor.toPrecision(10)
    for (const v of [name, zero == null ? '—' : zero.toFixed(3), factor.toFixed(6), status || instrumentLabel('限内', "Within limits")]) {
      line.insertCell().textContent = v
    }
    data.push([name, zero ?? '', factor, status || instrumentLabel('限内', "Within limits")].join('\t'))
  }
  for (const r of rows) row(instrumentLabel('输入 ', "Input ") + r.channel + ' · ' + r.span + ' V', r.zero * 1000, r.gain)
  for (const r of dac) row(instrumentLabel('交流 ', "AC ") + (r.span * 1000).toFixed(2).replace(/\.00$/, '') + ' mV', null, r.factor, r.valid ? '' : instrumentLabel('异常', "Abnormal"))
  row(instrumentLabel('高速 CC', "High-speed CC"), null, charge.factor, { polarity: instrumentLabel('异号', "Opposite signs"), outside: instrumentLabel('异常', "Abnormal") }[c.status])
  data.push(['高速 CC 标定计算', '', c.creation, '标定时'].join('\t'))
  data.push(['高速 CC 重新加载', '', c.loaded, '原厂采用'].join('\t'))
  if (c.relative_pct != null) data.push(['直接相除的电量差 / %', '', c.relative_pct, '非仪器误差'].join('\t'))
  finishInspection(box, result, title, table, data)
}

// The sample command is separately advertised by the backend. The editor
// never selects a test fixture as a substitute for a real sample.
function showSampleBE(box, p) {
  const t = instrumentLabel
  const fmt = x => Number(x.toPrecision(8))
  const add = text => box.append(el('p', text))
  if (p.prePoints) {
    add(t('预电解 ', 'Pre-electrolysis ') + p.preV + ' V × ' + p.preSeconds + ' s · ' + p.prePoints +
      t(' 点。每 0.1 s 记录，首次超过设定时长时切换。中止后不会开始正式电解。', ' readings at 0.1 s. Switch when elapsed time exceeds the setting. Stopping here cancels the main stage.'))
    add(t('预段残余电流、原始电量和扣背景后的净电量分别保存。', 'Residual current, raw charge and background-corrected charge are saved separately.'))
  }
  const sensitivity = p.fixedSensitivityAV ?? 1e-4 // Legacy fixed-range designs.
  const [factor, unit] = sensitivity >= 1e-3 ? [1e3, 'mA/V'] : sensitivity >= 1e-6 ? [1e6, 'µA/V'] : [1e9, 'nA/V']
  const range = p.automatic ? t('自动量程', 'Auto range') : t('固定档 ', 'Fixed ') + fmt(sensitivity * factor) + ' ' + unit
  add(t('正式电解 ', 'Main electrolysis ') + p.mainV + ' V · ' + range +
    t(' · 记录间隔 ', ' · Record interval ') + fmt(p.interval) + ' s' +
    (p.group > 1 ? t(' · 每点平均 ', ' · Average of ') + p.group + t(' 次读数', ' readings per point') : ''))
  if (p.requestedInterval !== p.interval) add(t('输入记录间隔 ', 'Requested interval ') + p.requestedInterval +
    t(' s，原厂按完整 10 ms 采样窗合并。', ' s. Native grouping uses complete 10 ms inputs.'))
  const limits = []
  if (p.timeLimitS !== undefined) {
    limits.push(t('正式电解 ', 'Main electrolysis ') + p.timeLimitS + ' s')
    add(t('按原厂时钟预计第 ', 'Native clock reaches this limit at window ') + p.timeLimitPoints +
      t(' 个记录窗到时，不计预电解。', ' of the main stage, excluding pre-electrolysis.'))
    const estimated = p.timeLimitPoints * p.interval
    if (Math.abs(estimated - p.timeLimitS) > 1e-6)
      add(t('按记录间隔折算约 ', 'Nominal interval span ≈ ') +
        Number(estimated.toPrecision(9)) + t(' s。原厂逐次单精度计时与等间隔时间轴会有偏差。', ' s. Native single-precision accumulation can differ from the uniform time axis.'))
    if (p.guardPoints < p.timeLimitPoints)
      add(t('保护上限早于运行时间。若未先达到其他截止条件，将保留未完成记录。', 'The guard precedes the run time. Without an earlier endpoint this record will be incomplete.'))
  }
  if (p.ratioPercent > 0) limits.push('|I / I₀| < ' + fmt(p.ratioPercent) + '%')
  if (p.chargeLimitC !== null) limits.push('|Q| ≥ ' + fmt(p.chargeLimitC) + ' C')
  add(t('实测截止  ', 'Measured endpoint  ') + limits.join(t(' 或 ', ' or ')) +
    t('。逐窗判断，电量取原始有符号累积值。', '. Each window uses raw signed charge.'))
  if (p.ratioPercent > 0) add(t('I₀ 取正式段首窗平均电流。首窗为零时电流比无定义。', 'I₀ is the first main window mean. A zero mean leaves the ratio undefined.'))
  if (p.chargeLimitC && p.chargeLimitC <= p.interval * p.sampleEnvelope.maxCurrentA)
    add(t('首窗平均电流绝对值约达 ', 'A first-window mean magnitude of about ') +
      fmt(p.chargeLimitC / p.interval * 1e6) + t(' µA 即会截止。仅一窗时保留原始读数。', ' µA can stop at one window. The raw reading is kept.'))
  add(t('主段保护上限 ', 'Main-stage guard ') + fmt(p.guardSeconds) + ' s · ' + p.guardPoints +
    t(' 个记录窗。到时仍未达截止则保留未完成记录并停止序列。预览时长只用于绘图。', ' windows. Expiry stops the sequence and preserves an incomplete record. Preview duration affects the plot only.'))
}

function sampleIntervalLabel(seconds) {
  const us = Math.round(Number(seconds) * 1e6)
  if (us < 1000) return us + ' µs'
  if (us < 1e6) return us / 1000 + ' ms'
  return us / 1e6 + ' s'
}

function showTimedStorage(box, program) {
  if (program.controlCurrent) {
    box.append(el('p', instrumentLabel(
      '同步记录控制电流监视值（原厂标度 A）。与设定电流分列，按电流上限保护，不参与电量积分。实物标度待独立核验。',
      'Record the current monitor in native A separately from the setpoint. The current limit applies. Excluded from charge integration. Physical scaling awaits independent verification.',
    )))
    return
  }
  if (program.auxiliaryVoltage) {
    if (program.method === 'CP') {
      box.append(el('p', instrumentLabel(
        '同步记录辅助输入电压（V）。参比换算、电位保护与换向只使用电极电位。',
        'The auxiliary input is recorded in volts. Only the electrode potential controls limits, switching and reference conversion.',
      )))
      return
    }
    box.append(el('p', instrumentLabel(
      '同步记录辅助输入电压（V）。不加参比偏移，电流保护与电量截止仅使用主通道。',
      'Record auxiliary input voltage (V) without reference shift. Current and charge limits use the primary channel only.',
    )))
  }
  const storage = program.timedStorage
  if (!storage) return
  const t = instrumentLabel
  const count = program.points.toLocaleString()
  if (storage.hostRequestPoints !== program.points) {
    box.append(el('p', t('原厂按单精度计算为 ', 'Original single-precision count ') +
      storage.hostRequestPoints.toLocaleString() + t(' 点。按设定的完整周期发送 ', '. Requesting all ') +
      count + t(' 点，采样间隔保持不变。', ' cycles at the entered interval.')))
  }
  if (program.points >= storage.hostHistoryRows) {
    box.append(el('p', t('最长记录 ', 'Up to ') + count +
      t(' 点。屏幕按比例抽取，原始数据逐点保存。', ' points. The plot is sampled for display. All received readings are stored.')))
  }
}

function showScaleReview(box, program) {
  if (!program.currentScales) return
  const t = instrumentLabel
  const scales = program.currentScales === 2 ? '1%, 10%' : '1%, 10%, 100%'
  const caption = program.method === 'IPAD'
    ? t('积分窗平均电流监视 · 满量程的 ', 'Window mean current monitor · fractions of full scale ')
    : t('原始电流监视 · 满量程的 ', 'Raw current monitor · fractions of full scale ')
  box.append(el('p', caption +
    scales + t('。仅影响实时显示，灵敏度与保护阈值保持不变。', '. Display only. Sensitivity and protection limits are unchanged.')))
}

function showTimedPulse(box, program, raw) {
  const t = instrumentLabel
  const levels = program.levelsV.map((v, i) => {
    if (!program.seconds[i]) return t('跳过', 'skipped')
    if (program.zeroRepeatPhases?.includes(i + 1))
      return v + ' V × ' + program.seconds[i] + t(' s（循环计数为零，保留设定时长）', ' s (zero repeats, duration retained)')
    const label = program.openPhases?.includes(i+1) ? t('开路', 'Open circuit') : v + ' V'
    return label + ' × ' + program.seconds[i] + ' s' + (program.measured.includes(i+1) ? t(' 采样', ' read') : '')
  })
  box.append(el('p', t('脉冲顺序（相对参比） ', 'Pulse sequence vs. reference ') + levels.join(' → ')))
  box.append(el('p', t('接通时 ', 'On connection ') + program.connectedV + ' V · ' + raw.sens + ' A/V · ' + program.points + t(' 周期', ' cycles')))
  if (program.openPhases?.length) box.append(el('p', t('开路仅适用于标出的循环段。接通和静置仍有电位设定。', 'Only the indicated phases are open. Connection and quiet time retain a bias.')))
  if (program.incrementMV) box.append(el('p', t('第三脉冲每周期步进 ', 'Third pulse increment ') + program.incrementMV + ' mV → ' + raw.ef + ' V'))
  if (program.method === 'IPAD') box.append(el('p', t('每周期一个积分窗，从第一段末 10 ms 至第四段初 10 ms。编码窗长 ', 'One window from the last 10 ms of phase one through the first 10 ms of phase four. Encoded duration ') +
    Number((program.integrationS * 1000).toPrecision(7)) + ' ms' + t('，仅累计窗内电量。', '. Charge covers only the sampled windows.')))
  if (program.method === 'DDPA') box.append(el('p', t('每周期分别检查并保存四路电流。', 'Check and store four currents per cycle.')))
  if (program.method === 'DPA') box.append(el('p', t('保存两次采样电流及差值。', 'Save the two readings and their difference.')))
}

function showSampleLinear(box, program, raw) {
  const t = instrumentLabel
  const details = [
    raw.ei + ' → ' + raw.ef + ' V ' + t('相对参比', 'vs. reference'),
    program.segments + t(' 段', ' segments'),
    t('每段 ', 'Points per segment ') + program.pointsPerLeg + t(' 点', ''),
    t('步长 ', 'Step ') + raw.si + ' mV',
    program.automatic ? t('自动量程', 'Auto range') : raw.sens + ' A/V',
  ]
  if (program.method === 'SCV') {
    details.push(t('阶梯周期 ', 'Step period ') + raw.period + ' s', t('采样窗 ', 'Sampling window ') + raw.sample + ' s')
    if (program.timerPeriodS != null) {
      details.push(t('计时器周期约 ', 'Timer period ≈ ') + program.timerPeriodS + ' s', t('有效采样窗 ', 'Effective sampling window ') + program.effectiveSampleWindowS + ' s')
      if (program.sampleWindowLimited) box.append(el('p', t('设置的采样窗超过原厂 ADC 累积上限，每步只采样末尾 ', 'Sampling window exceeds the ADC limit. Each step records only the final ') + program.effectiveSampleWindowS + ' s.'))
    }
  } else {
    details.push(t('扫速 ', 'Scan rate ') + raw.slow + ' mV/s')
  }
  box.append(el('p', details.join(' · ')))
  if (program.method !== 'TAFEL' || program.segments !== 2) return
  const turn = [t('折返设定 ', 'Reversal setpoint ') + program.turnSetpointV + ' V']
  if (program.returnRangeFromLast) turn.push(t('返程沿用首段末档', 'Return starts on the last forward range'))
  if (program.vertexHoldS) turn.push(t('折返停留 ', 'Hold at reversal ') + raw.hold + t(' s，单独监测电流', ' s with separate current monitoring'))
  box.append(el('p', turn.join(' · ')))
}

function showSamplePulse(box, program, raw) {
  const t = instrumentLabel
  const labels = [raw.sens + ' A/V', t('步长 ', 'Step ') + raw.si + ' mV']
  if (program.method !== 'NPV') labels.push(t('幅度 ', 'Amplitude ') + raw.amp + ' mV')
  if (program.method === 'FTACV') {
    labels[1] = t('扫描段数 ', 'Segments ') + program.segments
    labels.push(raw.freq + ' Hz', program.periodPoints + t(' 点/周期', ' points/cycle'), program.points + t(' 点', ' points'))
    box.append(el('p', t('直流偏置（相对参比） ', 'DC bias vs. reference ') + raw.ei + ' → ' + raw.ef + ' V · ' + labels.join(' · ')))
    box.append(el('p', t('时钟折算 ', 'Clock frequency ') + Number(program.clockHz.toPrecision(7)) +
      t(' Hz。原始电流沿用原厂采集负号，谐波分析只使用完整周期。', ' Hz. Raw current uses the native negative sign. Harmonics use complete cycles only.')))
    return
  }
  if (['ACV', 'SHACV'].includes(program.method)) {
    if (program.automatic) {
      labels[0] = t('自动量程，扫描从 1 mA/V 开始', 'Auto, sweep starts at 1 mA/V')
      if (program.quietSeconds) labels.push(t('静置 ', 'Quiet ') + (program.method === 'ACV' ? '10 µA/V' : raw.sens + ' A/V'))
      box.append(el('p', t('换档时在同一电位重新采样，保留试读原码，实际用时可能延长。', 'Range changes repeat the same potential. Trial readings are retained and can extend the run.')))
    }
    if (program.currentBiasMode) {
      labels.push(program.currentBias ? t('直流电流偏置开启', 'DC current bias active') : t('当前频率不启用直流电流偏置', 'DC current bias inactive at this frequency'))
      if (program.currentBias) box.append(el('p', t('偏置调整可能在同一电位重测。试读单独保留，保护按补偿前的电流上界执行。', 'Bias adjustments can repeat a potential. Trial readings are kept separately. The guard includes the offset.')))
    }
    labels.push(raw.freq + ' Hz', t('周期 ', 'Period ') + raw.period + ' s')
    box.append(el('p', t('相对参比 ', 'vs. reference ') + raw.ei + ' → ' + raw.ef + ' V · ' + labels.join(' · ')))
    box.append(el('p', t('时钟折算 ', 'Clock frequency ') + Number(program.clockHz.toPrecision(7)) + ' Hz · ' +
      t('每点平均周期数 ', 'Averaged cycles per point ') + program.averagedCycles))
    box.append(el('p', t('幅值、同相、正交三条曲线共用一组原码。按四组相位和两个辅助读数分别检查电流。',
      'Magnitude, in-phase and quadrature share one raw frame. Limits apply to four phase groups and two auxiliary readings.')))
    return
  }
  if (program.method === 'SWV') {
    labels.push(raw.freq + ' Hz')
    if (program.clockHz) labels.push(t('时钟折算 ', 'Clock frequency ') + Number(program.clockHz.toPrecision(8)) + ' Hz')
  } else {
    const widths = program.method === 'DNPV' ? raw.width1 + ' + ' + raw.width2 : raw.width
    labels.push(t('脉宽 ', 'Width ') + widths + ' s', t('采样窗 ', 'Window ') + raw.sample + ' s', t('周期 ', 'Period ') + raw.period + ' s')
  }
  box.append(el('p', t('相对参比 ', 'vs. reference ') + raw.ei + ' → ' + raw.ef + ' V · ' + labels.join(' · ')))
  if (program.integrationUS) {
    const actual = t('实际积分窗 ', 'Effective integration ') + program.integrationUS + ' µs'
    const count = program.integrationUS / 2 + t(' 次转换', ' conversions')
    box.append(el('p', actual + ' · ' + count))
    if (program.correctedWindowUS) box.append(el('p', t('将使用四字节模式，避免 510 µs 边界漏写积分次数。', 'Four-byte mode preserves the integration count at the 510 µs boundary.')))
  }
  if (program.openPhases?.length) box.append(el('p', t('每周期基底开路，接通和静置仍有电位设定。两个脉冲均采样。', 'Open baseline each cycle. Connection and quiet time retain a bias. Both pulses are sampled.')))
  if (program.words > 1) box.append(el('p', t('按两次采样电流分别检查越限。', 'Current limits apply to both readings separately.')))
  if (program.channels === 3) box.append(el('p', t('差值、正向和反向三条曲线同时保存。', 'Save difference, forward and reverse together.')))
}

function showStripping(box, p, raw) {
  const t = instrumentLabel
  const add = text => box.append(el('p', text))
  if (p.depositionSeconds) {
    add(t('沉积 ', 'Deposition ') + raw.ei + ' V × ' + raw.deposit + ' s · ' +
      t('电流按实际监测时刻保存', 'Current recorded at actual poll times'))
  } else add(t('无沉积阶段', 'No deposition stage'))
  if (p.quietSeconds) add(t('溶出前静置 ', 'Quiet before stripping ') + raw.qt + ' s')
  add(t('溶出设定 ', 'Stripping setpoint ') + p.requestedMA + ' mA · ' +
    t('编码值 ', 'Digital setting ') + Number(p.digitalMA.toPrecision(7)) + ' mA · ' +
    t('终止电位 ', 'Endpoint ') + raw.ef + ' V · Δt ' + raw.dt + ' s')
  add(t('溶出保护上限 ', 'Stripping guard ') + p.guardSeconds + ' s · ' + p.guardPoints +
    t(' 点。缺少仪器结束标记时保留未完成记录。', ' points. A missing end marker leaves the record incomplete.'))
}

function showHydrodynamic(box, program, raw) {
  const t = instrumentLabel
  box.append(el('p', t('背面两个 RDE 口均空置，零转速，无电机反馈。', 'Both rear RDE ports are empty. Zero speed, no motor feedback.')))
  box.append(el('p', raw.ei + ' → ' + raw.ef + ' V · ' + raw.si + ' mV · ' + raw.modfreq + ' Hz · ' + program.cycles +
    t(' 周期/步', ' cycles/step') + ' · ' + raw.sens + ' A/V'))
  box.append(el('p', t('显示两半周期电流差的一半。两段电流分别检查并保存。', 'Shows half the difference of the two half-cycle currents. Both currents are checked and recorded.')))
}

function showSweepAndHold(box, program, raw) {
  const t = instrumentLabel, fmt = v => Number(v.toPrecision(8))
  box.append(el('p', t('扫描与阶跃（实际参比） ', 'Sweep and hold vs. reference ') +
    fmt(program.acquisitionSeconds) + ' s · ' + raw.sens + ' A/V'))
  for (const p of program.segments) {
    const start = fmt(p.programmed), end = fmt(p.programmed + p.count * p.delta)
    const path = p.delta
      ? t('扫描 ', 'Sweep ') + start + ' → ' + end + ' V · ' + fmt(Math.abs(p.delta) * 1000 / p.interval) + ' mV/s'
      : t('阶跃 ', 'Hold ') + start + ' V · ' + fmt(p.count * p.interval) + ' s'
    box.append(el('p', p.number + ' · ' + path + ' · ' + p.count + t(' 点 × ', ' points × ') + fmt(p.interval * 1000) + ' ms'))
  }
  box.append(el('p', t('按时间连续显示电流。每个阶跃段单独累计电量，扫描段另存电位坐标。',
    'Current is shown over time. Charge resets for each hold. Sweeps retain their potential axes.')))
}

function showSampleSteps(box, program, raw) {
  const t = instrumentLabel, dt = Number(program.interval.toPrecision(7))
  const levels = program.levelsV.slice(0, program.segments).map((v,i) =>
    Number(v.toPrecision(7)) + ' V × ' + Number((program.samplesPerLevel[i] * dt).toPrecision(8)) + ' s')
  const sequence = program.method === 'STEP'
    ? program.cycles + t(' 次循环', ' cycles')
    : program.segments + t(' 段', ' steps') + (program.segments > 2 ? t('，交替阶跃', ' alternating') : '')
  const heading = program.stepBias
    ? t('阶跃预览（相对参比） ', 'Nominal steps vs. reference ')
    : t('阶跃设定（相对参比） ', 'Step settings vs. reference ')
  box.append(el('p', heading + levels.join(' → ') + ' · ' + sequence))
  if (program.actualDurationsS) {
    const durations = program.actualDurationsS.map((v,i) => program.requestedDurationsS[i] + ' → ' + v)
    box.append(el('p', t('按完整采样窗执行，输入 → 执行时长 (s) ', 'Whole sampling periods, requested → applied duration (s) ') + durations.join(' · ')))
  }
  if (program.stepResolutionMV) {
    box.append(el('p', t('电位分辨率 ', 'Potential resolution ') + program.stepResolutionMV + ' mV' +
      (program.stepBias ? t(' · 接通前按本机标定重算每段偏置并核对保护窗口。', ' · The device calibration and potential limits are checked before connection.') : '')))
  }
  box.append(el('p', raw.sens + ' A/V · ' + dt + ' s × ' + program.points + t(' 点', ' points')))
  if (program.method === 'CC') box.append(el('p', t('纵轴为累计电量。每点电流单独保存并用于越限停止。', 'Charge is plotted. Current is stored and checked at each sample.')))
}

function showOpenCircuit(box, program) {
  const t = instrumentLabel
  if (program.intervalFactor > 1) {
    box.append(el('p', t('输入间隔 ', 'Requested interval ') + sampleIntervalLabel(program.requestedInterval) +
      ' × ' + program.intervalFactor + t('，实际采样间隔 ', ', effective interval ') + sampleIntervalLabel(program.interval) +
      ' · ' + program.requestedPoints + ' → ' + program.points + t(' 点。保留输入间隔的滤波设置。', ' points. The original filter settings are retained.')))
    if (program.wrappedHostPoints != null) box.append(el('p', t('原厂计数回绕会误发 ', 'The original counter would wrap to ') +
      program.wrappedHostPoints + t(' 点。本次按完整时长重新计算。', ' points. This run uses the count for the full duration.')))
  }
  if (program.bufferedReadback) box.append(el('p', t('高速采样先存入仪器缓存。读数回传后才显示电位与提醒，不能用作实时截止。', 'High-speed readings are buffered. Values and alerts appear on readback and cannot act as real-time cutoffs.')))
  box.append(el('p', t('开路观测，不施加激励。提醒范围 ', 'Open circuit, no excitation. Alert range ') +
    program.alertLowV + ' → ' + program.alertHighV + t(' V（相对参比）。超出时标记读数，采集继续。', ' V vs. reference. Values outside these limits are flagged while recording continues.')))
  box.append(el('p', t('采样间隔 ', 'Interval ') + program.interval + ' s · ' + t('设定时长 ', 'Requested duration ') + program.durationSeconds +
    ' s · ' + t('末点时间 ', 'Last sample ') + Number(program.finalSeconds.toPrecision(8)) + ' s'))
}

function showSampleImpedance(box, program, raw) {
  const t = instrumentLabel
  if (program.method === 'IMP' && ['single', 'ft'].includes(raw?.impedance)) {
    box.append(
      el(
        'p',
        (raw.impedance === 'ft' ? t('旧方案“傅里叶” · ', 'Legacy “Fourier” · ') : '') +
          t(
            '单频扫频 · 高频逐点做 FFT，低频按设定周期积分。',
            'Single-frequency sweep · FFT per high-frequency tone and cycle integration at low frequencies.',
          ),
      ),
    )
  }
  const fmt = x => Number(x.toPrecision(7))
  const bias = program.lowV === program.highV
    ? fmt(program.initialPotentialV)
    : fmt(program.initialPotentialV) + ' → ' + fmt(program.finalPotentialV)
  box.append(el('p', t('直流偏置 ', 'DC bias ') + bias + t(' V（相对参比） · 交流有效值 ', ' V vs. reference · AC RMS ') + program.amplitudeMV + ' mV'))
  box.append(el('p', t('叠加交流峰值后的电位范围 ', 'Potential range including AC peaks ') +
    fmt(program.lowV - program.peakV) + ' → ' + fmt(program.highV + program.peakV) + ' V'))
  if (program.currentBiasMode) {
    const from = program.firstBiasPoint
    const where = program.method === 'IMP' && from ? fmt(program.frequencyHz[from - 1]) + ' Hz' : ''
    const trigger = from ? (where ? t('从 ', 'From ') + where : t('每个测量窗', 'Each window')) : t('本频段不启用', 'Inactive in this band')
    box.append(el('p', t('直流电流偏置 · ', 'DC current bias · ') + trigger +
      (from ? t(' · 工频 ', ' · Mains ') + program.biasLineHz + ' Hz' : '')))
  }
  if (program.windowJournal) {
    box.append(el('p', t('长测时分批写入同一份记录，保留换档和未选入曲线的完整窗。横轴用实收时间，存点与截止按仪器逻辑时间判断。',
      'Save range changes and all complete windows in one record as the run progresses. The plot uses arrival times. Storage and cutoff use the instrument clock.')))
  }
  if (program.driveGuardV) {
    box.append(el('p', t('起始频率设定 ', 'Requested start ') + fmt(program.requestedStartHz) +
      t(' Hz，首个合成频率 ', ' Hz. First synthesized frequency ') + fmt(program.synthesizedHz[0]) +
      t(' Hz。高频补偿后按 ±', ' Hz. Allow ±') + fmt(program.driveGuardV * 1000) +
      t(' mV 校验电位保护范围。', ' mV for the high-frequency output range when checking potential limits.')))
  }
  if (program.quietSeconds) {
    box.append(el('p', t('起始电位静置 ', 'Hold initial bias for ') + program.quietSeconds +
      t(' s，按 1 mA/V 单独监测电流。阻抗采样和计时从静置结束后开始。',
        ' s at 1 mA/V. Keep the current readings separate and start the impedance clock after the hold.')))
  }
  if (program.bandSettings) {
    const body = el('details', '')
    body.append(el('summary', t('查看频段、点数与实际平均设置', 'Frequency bands, points and effective averaging')))
    const lines = program.bandSettings.map((band, i) => {
      let result = sweepLabels[i] + '　'
      if (band.density === 0) return result + t('跳过', 'Skipped')
      if (!band.points) return result + t('扫描范围外', 'Outside sweep')
      result += band.points + t(' 点', ' points') + ' · ' + band.density + ' / dec · ' + band.average
      if (band.accumulations) result += ' → ' + band.accumulations + t(' 次累加', ' accumulations')
      else if (band.multiplier) result += ' → ×' + band.multiplier + t(' 基础周期', ' base cycles')
      if (band.sensitivityAV != null) result += ' · ' + band.sensitivityAV.toExponential() + ' A/V'
      return result
    })
    for (const value of lines) body.append(el('div', value))
    box.append(body)
  }
  if (program.averaging) {
    const avg = program.averaging
    const counts = []
    if (avg.splitCount) counts.push(t('高频 FFT ', 'High FFT ') + avg.high + ' × → ' + avg.splitCount +
      (avg.splitCount === 63 ? t('（上限）', ' (limit)') : ''))
    if (avg.interleavedCount) counts.push(t('交织 FFT ', 'Interleaved FFT ') + avg.low + ' → ' + avg.interleavedCount +
      (avg.interleavedCount === 255 ? t('（上限）', ' (limit)') : ''))
    if (counts.length) box.append(el('p', t('平均设置与有效累加次数　', 'Averaging and effective counts  ') + counts.join(' · ')))
    const cycles = []
    if (avg.phaseFactor) cycles.push('1–100 Hz × ' + avg.phaseFactor)
    if (avg.phaseCycles) cycles.push('0.1–1 Hz × ' + avg.phaseCycles)
    const lowBands = ['10–100 mHz', '1–10 mHz', '0.1–1 mHz', '10–100 µHz']
    avg.lowerCycles?.forEach((n, i) => {
      if (n) cycles.push(lowBands[i] + ' × ' + n)
    })
    if (cycles.length) box.append(el('p', t('每个频点的周期倍数　', 'Cycles multiplier per point  ') + cycles.join(' · ')))
    if (avg.interleavedCount > 5) box.append(el('p', t('交织 FFT 每窗约 ', 'Interleaved FFT takes about ') +
      Math.ceil(avg.maxInterleavedSeconds * 100) / 100 + t(' 秒，另需传输数据。', ' s per window plus transfer time.')))
  }
  if (program.longestIntegrationS) {
    const seconds = Math.ceil(program.longestIntegrationS * 100) / 100
    const span = seconds >= 3600
      ? (seconds / 3600).toLocaleString(undefined, { maximumFractionDigits: 2 }) + t(' 小时', ' h')
      : seconds + t(' 秒', ' s')
    box.append(el('p', t('最长单窗积分约 ', 'Longest integration window about ') + span +
      (program.mode === 'phase48'
        ? t('。另计短波形表传输、滤波器稳定', '. Allow for the short waveform transfer, filter settling')
        : t('。另计波形表传输（约 11 秒）、滤波器稳定', '. Allow for waveform transfer (about 11 s), filter settling')) +
      (program.automatic ? t('和自动量程试读。', ' and auto-range probes.') : '.')))
  }
  if (program.lineFrequencyHz) {
    const details = el('details')
    const hz = program.lineFrequencyHz + ' Hz'
    if (program.adaptiveGrid) {
      box.append(el('p',t('上一点的量程决定本点是否按 ', 'The preceding range determines whether the next point synchronizes to ') +
        hz + t(' 工频同步。达到低频截止条件后结束，按实际频率和周期数保存。', ' mains. The actual frequency controls the cutoff. Each record includes the frequency and cycle count used.')))
      details.append(el('summary',t('对照普通积分与工频同步的频点、周期数','Compare standard and mains-synchronized integration')))
    } else {
      details.append(el('summary', t('低频积分按 ', 'Low-frequency integration synchronized to ') + hz +
        t(' 工频同步 · 查看频点与周期数', ' · View frequencies and cycles')))
    }
    const table = el('table')
    const header = el('tr')
    const headings = program.adaptiveGrid
      ? [t('普通积分', 'Standard'), t('工频同步', 'Synchronized'), t('同步后合成器', 'Tuned output'), t('周期数（普通 / 同步）', 'Cycles (standard / synced)')]
      : [t('原频点', 'Grid'), t('同步后', 'Adjusted'), t('合成器', 'Synthesized'), t('周期数', 'Cycles')]
    for (const label of headings) {
      header.append(el('th', label))
    }
    table.append(header)
    program.integrationCycles.forEach((cycles, i) => {
      if (cycles == null) return
      const row = el('tr')
      for (const values of [program.nominalFrequencyHz, program.synchronizedHz || program.frequencyHz, program.synchronizedSynthHz || program.synthesizedHz]) {
        row.append(el('td', fmt(values[i]) + ' Hz'))
      }
      row.append(el('td', program.adaptiveGrid ? cycles + ' / ' + program.synchronizedCycles[i] : String(cycles)))
      table.append(row)
    })
    details.append(table)
    box.append(details)
  }
  if (program.excitationBands?.length) {
    const bands = program.excitationBands
    if (bands.some(b => b.slot === 53)) {
      box.append(el('p', t('低频测量前会重新写入本机校准的正弦波，约需 12 秒。', 'Allow about 12 s to load the calibrated sine tables before a low-frequency sweep.')))
    }
    const info = el('details')
    info.append(el('summary', t('各频段的电压增益', 'Voltage gain by frequency band')))
    for (const b of bands) {
      const span = fmt(b.firstHz) + (b.firstHz === b.lastHz ? '' : ' → ' + fmt(b.lastHz))
      const method = b.slot === 53 ? t('相位积分', 'Phase integration') : 'FFT'
      const guard = b.compensatedPeakV ? t(' · 补偿峰值 ', ' · Compensated peak ') + fmt(b.compensatedPeakV * 1000) + ' mV' : ''
      info.append(el('p', span + ' Hz · ' + method + ' · ×' + b.voltageGain + guard))
    }
    box.append(info)
  }
  if (program.method !== 'IMP') {
    box.append(el('p', t('设定频率 ', 'Requested frequency ') + program.frequencyHz[0] + t(' Hz · 合成频率 ', ' Hz · Synthesized frequency ') +
      fmt(program.synthesizedHz[0]) + ' Hz' + (program.method === 'IMPE' ? t(' · 电位步长 ', ' · Potential step ') + program.stepMV + ' mV' : '')))
    if (program.mode === 'phase48') {
      box.append(el('p', t('首窗相位积分 ', 'First phase integration ') + fmt(program.analysisHz) +
        ' Hz · ' + program.integrationCycles + t(' 个周期', ' cycles')))
      box.append(el('p', t('弱信号可能重测。后续窗口若按 ', 'Weak signals can require a repeat. With ') + program.lineHz +
        t(' Hz 工频同步，频率为 ', ' Hz mains synchronization, subsequent windows use ') +
        fmt(program.synchronizedHz) + ' Hz · ' + program.synchronizedCycles +
        t(' 个周期。每个存点保留实际频率与周期数。', ' cycles. Each stored point retains its actual frequency and cycles.')))
    } else if (program.samplesPerChannel) {
      box.append(el('p', t('每路 ', 'Per channel ') + program.samplesPerChannel +
        t(' 个采样值 · 输入量程 ±', ' samples · input range ±') + program.adcSpanV +
        t(' V · 分析频率 ', ' V · analysis frequency ') + fmt(program.analysisHz) + ' Hz'))
    }
  }
  box.append(el('p', program.automatic
    ? program.method !== 'IMP'
      ? program.mode === 'phase48'
        ? t('自动量程 · 在同一偏置检查完整积分窗，保留每次重测原码。', 'Auto range checks complete integrations at the same bias and retains every repeat.')
        : t('自动量程 · 从 100 µA/V 开始，在同一偏置重新试读，保留每次换档记录。', 'Auto range starts at 100 µA/V. Repeat the pilot at the same bias and retain each range change.')
      : program.adaptiveGrid
        ? t('自动量程 · 试读只用于选档，单独保存原码。后续按上一点阻抗换档，电流越限立即中止。', 'Automatic range uses the previous impedance. Store initial readings separately and stop at the current limit.')
        : t('自动量程 · 按上一窗阻抗选档。增益过高时在同一频点降档重读。VLT 保留试读、预采和换档原码，图上只显示有效点。', 'Auto range uses the preceding impedance. At high gain the same frequency is measured again at lower gain. Pilot, scout and discarded windows stay in the VLT, off the plot.')
    : program.sensitivityAV === null
        ? t('按频段固定灵敏度，详情见频段设置。', 'Fixed sensitivity by band. See the band settings.')
        : t('固定灵敏度 ', 'Fixed sensitivity ') + program.sensitivityAV + ' A/V'))
  box.append(el('p', program.longestIntegrationS
    ? t('低频积分等待首字节时可中止。已开始回传的频点和 FFT 窗会收完再退出。每窗收完后检查电流。', 'Stop can interrupt a phase integration before the first byte. A reply in progress or an FFT window must finish. Current is checked after each complete window.')
    : t('按完整阻抗窗检查电流。点击停止后，等当前窗接收完再退出。', 'Current is checked per complete window. Stop waits for the current window before exiting.')))
}

function showCurrentProgram(box, program, raw) {
  const t = instrumentLabel
  const number = n => Number(n.toPrecision(8))
  const levels = program.levels.map(s => number(s.requestedMA) + ' mA (' + t('档码 ', 'range code ') + s.rangeCode + ')')
  const title = program.method === 'CPCR' ? t('斜坡起止电流', 'Ramp endpoints') : t('设定电流', 'Commanded current')
  box.append(el('p', title + '　' + levels.join(' · ')))
  const dt = sampleIntervalLabel(program.interval)
  if (program.intervalFactor > 1) {
    box.append(el('p', t('输入间隔 ', 'Requested interval ') + raw.dt + ' s × ' + program.intervalFactor +
      t('，实际采样间隔 ', ', effective interval ') + dt))
  }
  const limits = program.variable ? t('电位换向', 'Switch at') : t('电位保护', 'Potential limits')
  box.append(el('p', limits + '　' + raw.el + ' … ' + raw.eh + t(' V（相对原参比）', ' V vs. reference') +
    ' · ' + dt + ' · ' + t('实测电位', 'Measured potential') + (program.variable ? t('最多 ', ' up to ') : ' ') +
    program.voltagePoints + t(' 点', ' points')))
  if (program.holdPoints) box.append(el('p', t('另存电位保持期间的实测电流，共 ', 'A separate hold current trace has ') +
    program.holdPoints + t(' 点，保留两路的接收次序。', ' points. Both channels retain their acquisition order.')))
  if (program.variable) box.append(el('p', t('每段时长是保护上限。换向可能发生在采样间隙，记录会保留实际换向依据。', 'Segment durations are safety limits. Changes between readings retain their actual transition evidence.')))
  box.append(el('p', t('恒流段仅测电位，设定电流按仪器量程编码。请核对极性和负载。', 'Current control measures potential only. Review polarity, load and the instrument current ranges.')))
}
let sampleEntryRevision = 0
// Initial method selection can request status before projectBoot identifies a history window.
const inHistoryAnalysis = () => document.body?.classList?.contains?.('historyAnalysis')
function sampleUnavailable(supported) {
  return supported
    ? instrumentLabel('首次测量将设置 USB 和电流上限。', 'Set the USB port and current limit on the first measurement.')
    : instrumentLabel('当前设备不支持此方法。', 'This method is unavailable for the current device.')
}
function showNoiseProgram(box, p) {
  const t = instrumentLabel
  const label = p.noiseSignal === 'IU' ? t('电流与电压同步', 'Simultaneous current and voltage') :
    p.noiseSignal === 'I' ? t('电流噪声', 'Current noise') : t('电压噪声', 'Voltage noise')
  const envelope = p.sampleEnvelope
  box.append(el('p', label + ' · ' + p.points + ' × ' + p.interval + ' s · ' + t('静置 ', 'Quiet ') + p.noiseQuietSeconds + ' s'))
  box.append(el('p', t('ECN 专用接线 · 两支相同电极在同一溶液中，CE 不用。', 'ECN · Matched electrodes in one solution. Leave CE disconnected.')))
  box.append(el('p', t('零点核对容差 ±', 'Zero check tolerance ±') + Number((envelope.startupToleranceV * 1000).toPrecision(8)) + ' mV'))
  if (Math.abs(p.durationSeconds - p.finalSeconds) > 1e-9) {
    box.append(el('p', t('设定时长 ', 'Duration ') + p.durationSeconds + ' s · ' + t('完整采样末点 ', 'Last complete interval ') + Number(p.finalSeconds.toPrecision(10)) + ' s'))
  }
  if (p.noiseSignal !== 'U') box.append(el('p', t('灵敏度 ', 'Sensitivity ') + p.sensitivity + ' A/V · |I| < ' + envelope.maxCurrentA + ' A'))
  else box.append(el('p', t('电压单通道不采集电流，无法按电流停止。', 'Voltage-only input cannot stop on current.')))
  if (p.requiresReference) {
    box.append(el('p', t('另接参比 · 初读范围 ', 'Reference required · Initial range ') + envelope.minPotentialV + ' → ' + envelope.maxPotentialV + ' V · ×' + p.gain))
    box.append(el('p', t('保存初始基线。电压噪声不加 RHE 偏移。', 'The initial baseline is stored. Voltage noise has no RHE shift.')))
  }
}
async function refreshSampleEntry() {
  const button = $('runPlanSample'), note = $('samplePlanStatus')
  if (!button || !note) return
  const revision = ++sampleEntryRevision, method = tech
  const sequence = $('sampleQueue')
  if (sequence) sequence.hidden = sequence.disabled = true
  button.hidden = button.disabled = true
  note.textContent = ''
  if (inHistoryAnalysis()) return
  const stale = () => revision !== sampleEntryRevision || tech !== method || inHistoryAnalysis()
  try {
    const state = await api('instrumentSampleStatus', { method })
    if (stale()) return
    const ready = state.supported && state.configured
    button.hidden = button.disabled = !state.supported
    if (sequence) {
      sequence.hidden = !ready
      sequence.disabled = !ready || !queue.length
    }
    note.textContent = ready
      ? ''
      : method === 'ecn' && state.supported
        ? instrumentLabel('请在仪器设置中选择 ECN 专用接线。', 'Select ECN wiring in instrument settings.')
        : sampleUnavailable(state.supported)
  } catch {
    if (stale()) return
    note.textContent = instrumentLabel('无法读取样品驱动状态。请重新打开实验方法。', 'Cannot read sample driver status. Reopen the experiment method.')
  }
}
function assertPlanReady() {
  if (inHistoryAnalysis()) throw Error(instrumentLabel('此窗口仅用于历史分析，请回到测量窗口。', 'Use the measurement window to operate the instrument.'))
  if (playing || watching || pendingScale || view !== 'wave') throw Error(instrumentLabel('请先结束采集并回到实验设计', 'Finish acquisition and return to experiment design'))
}
let openingMeasurement = false
function sameDraft(draft) {
  return view === 'wave' && !inHistoryAnalysis() && JSON.stringify(row()) === JSON.stringify(draft)
}
async function plannedSampleDialog() {
  if (openingMeasurement) return
  assertPlanReady()
  openingMeasurement = true
  try {
    const draft = JSON.parse(JSON.stringify(row()))
    let state = await api('instrumentSampleStatus', { method: draft.tech })
    if (!sameDraft(draft)) return
    assertPlanReady()
    if (state.supported && !state.configured) {
      if (!await configureMeasurement()) return
      state = await api('instrumentSampleStatus', { method: draft.tech })
      if (!sameDraft(draft)) return
      assertPlanReady()
    }
    if (!state.supported || !state.configured) throw Error(sampleUnavailable(state.supported))
    await reviewPlannedInstrument(draft, 'sample')
  } finally {
    openingMeasurement = false
  }
}

// Independent instrument self-check using the experiment editor's parameters.
// Never offer the sample scope in this fixture-only chooser.
async function plannedInstrumentDialog() {
  assertPlanReady()
  const draft = row()
  const offered = await api('instrumentPlanTargets', { method: draft.tech })
  if (row().tech !== draft.tech) return
  assertPlanReady()
  const scopes = offered.filter(scope => ['internal-resistor-only', 'detached-input-only', 'external-we1-only', 'we1-dummy-only'].includes(scope))
  if (scopes.length > 1) {
    const chooser = el('div', '')
    chooser.append(el('p', instrumentLabel('请选择实际接线。内阻与外接 WE1 有不同的已核对参数域，不自动切换。', 'Choose actual wiring. The internal resistor and external WE1 have different checked ranges; never switch automatically.')))
    if (['cv', 'lsv', 'it'].includes(draft.tech) && scopes.includes('external-we1-only')) {
      chooser.append(el('p', instrumentLabel(
        'WE1 伏级方案请在实验设计中将灵敏度设为 0.001 或 0.01 A/V。起始电位分别限 ±0.75 V 和 ±1 V，扫描端点可至 ±1.1 V。电位均相对实际参比。',
        'For volt-scale WE1 plans, set sensitivity to 0.001 or 0.01 A/V in the editor. Start within ±0.75 V or ±1 V respectively. Sweep limits can reach ±1.1 V vs. the physical reference.'
      )))
    }
    for (const scope of scopes) {
      const targetLabel = ['external-we1-only', 'we1-dummy-only'].includes(scope) ? instrumentLabel('外接原 WE1 模拟电解池', 'Original external WE1 dummy cell') : scope === 'detached-input-only' ? instrumentLabel('断夹空载输入', 'Disconnected input') : instrumentLabel('内置 1 kΩ 电阻（全部外夹断开）', 'Internal 1 kΩ resistor (all external clips disconnected)')
      chooser.append(btn(targetLabel, () => reviewPlannedInstrument(draft, scope, chooser)))
    }
    dialog(instrumentLabel('选择本次台架接线', 'Choose bench wiring'), [chooser])
    return
  }
  if (scopes.length !== 1) throw Error(instrumentLabel('没有已核对的采集入口', 'No checked acquisition entry'))
  await reviewPlannedInstrument(draft, scopes[0])
}

function currentLimitText(amps) {
  const [factor, unit] = amps < 1e-6 ? [1e9, 'nA'] : amps < 1e-3 ? [1e6, 'µA'] : [1e3, 'mA']
  return Number((amps * factor).toPrecision(10)) + ' ' + unit
}

async function reviewPlannedInstrument(draft, scope, owner = null) {
  let reviewed
  try {
    reviewed = await api('instrumentPlanReview', { row: draft, scope })
  } catch (error) {
    if (scope !== 'sample') throw error
    if (!sameDraft(draft)) return
    dialog(instrumentLabel('请检查测量条件', 'Check measurement settings'), [
      el('p', error.message),
      btn(instrumentLabel('修改参数', 'Edit parameters'), () => $('box').close()),
      btn(instrumentLabel('测量设置…', 'Measurement settings…'), configureMeasurement),
    ])
    return
  }
  if (scope === 'sample' && !sameDraft(draft)) return
  if (owner && (!owner.isConnected || !$('box').open)) return
  if (reviewed.scope !== scope) throw Error(instrumentLabel('审核返回的接线类型不符，未启动。', 'Reviewed connection does not match the requested target; nothing started.'))
  const box = el('div', '')
  const program = reviewed.program
  const sample = reviewed.scope === 'sample'
  const envelope = program.sampleEnvelope
  if (sample && (!envelope || !Number.isFinite(envelope.maxCurrentA) || envelope.maxCurrentA <= 0 || !Number.isFinite(envelope.minPotentialV) || !Number.isFinite(envelope.maxPotentialV) || envelope.minPotentialV >= envelope.maxPotentialV || typeof envelope.connection !== 'string' || !envelope.connection)) {
    throw Error(instrumentLabel('样品驱动未返回完整接线与保护条件，未启动。', 'Sample driver returned no complete wiring and protection conditions; nothing started.'))
  }
  const we1 = ['we1-dummy-only', 'external-we1-only'].includes(reviewed.scope)
  const detached = reviewed.scope === 'detached-input-only'
  const label = (sample ? program.method : null) || program.externalProgram?.method || program.internal?.method || program.we1?.method || (program.noiseCurrent ? 'ECN' : 'OCPT')
  const impedance = ['IMP', 'IMPE', 'IMPT'].includes(label)
  const varying = label === 'SSF'
  const heading = sample ? reviewed.row.name + ' · ' + label : we1 ? instrumentLabel('仅外接原 WE1 模拟电解池 · 不是样品', 'Original external WE1 dummy cell only · not a sample')
    : detached ? instrumentLabel('仅断夹空载输入 · 不是样品', 'Disconnected input only · not a sample')
      : instrumentLabel('仅内置 1 kΩ 电阻 · 不是样品测量', 'Internal 1 kΩ resistor only · not a sample measurement')
  box.append(el('strong', heading))
  if (sample) {
    box.className = 'measurementReview'
    box.append(el('p', instrumentLabel('接线或负载  ', 'Reviewed sample connection: ') + envelope.connection))
    if (program.control === 'noise') showNoiseProgram(box, program)
    else if (program.control === 'open-circuit') showOpenCircuit(box, program)
    else box.append(el('p', instrumentLabel('电位保护（参比） ', 'Limits vs. reference  ') + envelope.minPotentialV + ' → ' + envelope.maxPotentialV + ' V · ' + instrumentLabel('电流上限 ', 'Current limit  ') + currentLimitText(envelope.maxCurrentA)))
    if (program.control === 'current') showCurrentProgram(box, program, reviewed.raw)
    else if (program.control === 'stripping') showStripping(box, program, reviewed.raw)
    else if (!['open-circuit', 'noise'].includes(program.control) && Number.isFinite(envelope.startupToleranceV)) box.append(el('p', instrumentLabel('启动容差  ±', 'Start tolerance  ±') + Number((envelope.startupToleranceV * 1000).toPrecision(8)) + ' mV'))
    showTimedStorage(box, program)
    showScaleReview(box, program)
    if (impedance) showSampleImpedance(box, program, reviewed.raw)
    if (program.control === 'pulse-time') showTimedPulse(box, program, reviewed.raw)
    if (program.control === 'linear-scan') showSampleLinear(box, program, reviewed.raw)
    if (program.control === 'pulse-scan') showSamplePulse(box, program, reviewed.raw)
    if (program.control === 'hydrodynamic') showHydrodynamic(box, program, reviewed.raw)
    if (program.control === 'sweep-step') showSweepAndHold(box, program, reviewed.raw)
    if (program.control === 'potential-steps') showSampleSteps(box, program, reviewed.raw)
    if (program.method === 'CV' || program.method === 'LSV') {
      if (program.mode === 3)
        box.append(el('p', instrumentLabel('高速连续采样，按设定电位间隔回传，每个读数均检查电流。', 'Fast continuous scan. The instrument returns one reading per potential interval. Each reading is checked against the current limit.')))
      if (program.conversions > 1 && !program.automatic)
        box.append(el('p', instrumentLabel('每点合并 ', 'Each point averages ') + program.conversions +
          instrumentLabel(' 次读数。每次读数均检查电流并保存原码。', ' readings. Each reading is checked against the current limit and saved in raw form.')))
    }
    if (program.openCircuitCenter) {
      box.append(el('p', instrumentLabel('以本次开路电位为中心。起止输入只确定扫描方向和跨度 ', 'Center on the measured open-circuit potential. Endpoints specify only direction and span ') +
        (program.openCircuitSpanV > 0 ? '+' : '') + Number(program.openCircuitSpanV.toPrecision(8)) +
        instrumentLabel(' V。读数后核对两端和数字设定，越界不扫描。', ' V. Both limits and encoded levels are checked before the sweep.')))
    }
    if (program.legacyLengths) {
      box.append(el('p', instrumentLabel('原厂舍入会缩短扫描距离。已按输入保留完整步长与采样窗。', 'Kept the entered sweep distances and complete windows without the original rounding loss.')))
    }
    if (program.scanResolutionMV) {
      box.append(el('p', instrumentLabel('扫描电位分辨率 ', 'Sweep resolution ') + program.scanResolutionMV +
        instrumentLabel(' mV · 接通前复核标定后的起点与上下限', ' mV · Check the calibrated origin and limits before connecting')))
    }
    if (program.automatic && !impedance) box.append(el('p', instrumentLabel('自动量程 · 按每次转换检查电流并保存量程码', 'Automatic ranging · check every conversion and retain range codes')))
    if (program.quietSeconds && !impedance && program.control !== 'stripping') {
      box.append(el('p', instrumentLabel('起始电位静置 ', 'Hold initial potential for ') + program.quietSeconds +
        instrumentLabel(' s，期间单独监测电流。正式采样和电量累计从静置结束后开始。', ' s with separate current monitoring. Data and charge start after the hold.')))
    }
    if (program.control === 'pulse-time') {
      box.append(el('p', instrumentLabel('启动前按设备参考系数核查初始电位。', 'Check the initial potential using the device reference coefficient.')))
    } else if (Number.isFinite(program.previewSetpointV)) {
      box.append(el('p', program.requiresDeviceRatio
        ? instrumentLabel('宽量程电位将按本机标定系数编码。', 'The wide range uses calibration read from the instrument.')
        : instrumentLabel('设定电位（参比） ', 'Potential vs. reference  ') + program.previewSetpointV + ' V'))
    }
  }
  if (we1 && impedance) {
    const sweep = program.externalImpedance
    const dcTitle = instrumentLabel('实际参比下的直流电位', 'DC potential vs. reference')
    const dc = label === 'IMPE' ? `${reviewed.raw.ei} → ${reviewed.raw.ef} V · ${sweep.step_mv} mV` : `${reviewed.raw.ei} V`
    box.append(el('p', `${dcTitle}  ${dc}`))
    if (label === 'IMP') {
      if (sweep.automatic) box.append(el('p', instrumentLabel('自动量程先试读和预读一窗。预读不计入结果，后续各点按上一窗阻抗选档。', 'Auto range uses pilot reads and a scout spectrum, excluded from plotted points. Each subsequent range uses the preceding impedance.')))
      box.append(el('p', we1SweepEvidence(sweep)))
    } else {
      const amp = sweep?.amplitude_mv ?? 5
      box.append(el('p', instrumentLabel('交流幅值 ', 'AC amplitude ') + amp + ' mV · ' + sweep.frequency + ' Hz'))
      box.append(el('p', sweep.automatic
        ? instrumentLabel('原厂自动档逐窗试读，从 100 µA/V 开始。弱信号可能保持原档。当前模拟池会在需要退档前先触发 100 µA 保护。', 'Native auto starts at 100 µA/V and probes every window. Weak signals can stay on this range. The 100 µA dummy cell guard takes precedence over downshifting.')
        : instrumentLabel('固定灵敏度 ', 'Fixed sensitivity ') + (10 ** (6 - (sweep.range_code ?? 4))) + ' µA/V'))
      if (reviewed.synthesizedFrequencyHz) box.append(el('p', instrumentLabel('合成频率 ', 'Synthesized frequency ') + Number(reviewed.synthesizedFrequencyHz.toPrecision(9)) + ' Hz · ' + instrumentLabel('采样时钟 ', 'Sampling timer ') + reviewed.sampleClockTicks + ' × 20 ns'))
      if (amp === 5) box.append(el('p', instrumentLabel('此模拟池在 2 kHz、5 mV 试读时曾超过 100 µA 峰峰值。可返回方案选择 2 mV。', 'At 2 kHz and 5 mV this dummy cell previously exceeded 100 µA peak-to-peak during the pilot. To use 2 mV, edit the plan.')))
    }
    box.append(el('p', instrumentLabel('检查窗为 100 µA、0.05 V。退出未确认时请保持模拟池接线并现场核实。', 'Check limits are 100 µA and 0.05 V. If exit is unconfirmed, keep the dummy connected and check the instrument on site.')))
  }
  if ((we1 || sample) && Number(reviewed.raw?.low) < 100 && reviewed.frequencyHz?.length) box.append(el('p', instrumentLabel('载入低频波形表约需 12 秒。停止后保留已收齐的测量窗。', 'Loading the low-frequency waveform takes about 12 s. Completed windows are retained on stop.')))
  const switchCP = reviewed.nativeCP?.switch === 'potential'
  if (switchCP) {
    const c = reviewed.nativeCP
    box.append(el('p', instrumentLabel(
      `电位优先，按实际参比 ${reviewed.raw.el} 和 ${reviewed.raw.eh} V 换向。阴极、阳极设定时长分别为每段保护上限。实测电位超出 ±${c.guardUV / 1000} mV 或保持电流超过 1 mA 时停止。保持段可能在两个采样点之间开始。未采到限值时会注明换段依据。`,
      `Potential switching at ${reviewed.raw.el} and ${reviewed.raw.eh} V vs. reference. Each set duration limits one segment. Stops beyond ±${c.guardUV / 1000} mV or 1 mA hold current. A hold may begin between samples. The record identifies switches without a sampled limit.`
    )))
  } else if (we1 && ['cpcr', 'istep', 'cp'].includes(draft.tech)) {
    const f = reviewed.raw
    box.append(el('p', instrumentLabel(
      `WE1 电位保护窗口为 ${f.el} 至 ${f.eh} V（实际参比）。恒流段实测电位越限时中止。`,
      `WE1 potential window ${f.el} to ${f.eh} V vs. reference. Out-of-window potential readings during current control stop the run.`
    )))
  }
  if (reviewed.nativeCP) {
    if (reviewed.nativeCP.holdPoints) {
      const c = reviewed.nativeCP
      box.append(el('p', instrumentLabel(
        `恒流段电位${switchCP ? "最多" : ""} ${c.voltagePoints} 点，保持段电流 ${c.holdPoints} 点。两路均为实测，分开显示并保留接收顺序。`,
        `Potential during current control: ${switchCP ? "up to " : ""}${c.voltagePoints} points. Hold current: ${c.holdPoints} points. Both channels are measured and retain receive order.`
      )))
    }
    box.append(el('p', (switchCP ? instrumentLabel('阴极/阳极每段最多 ', 'Maximum cathodic/anodic readings per segment ') : instrumentLabel('阴极/阳极每段 ', 'Cathodic/anodic readings per segment ')) + reviewed.nativeCP.cathodicPoints + '/' + reviewed.nativeCP.anodicPoints + instrumentLabel('；共 ', '; segments ') + reviewed.nativeCP.segments + instrumentLabel(' 段。恒流段记录设定电流和实测电位。', '. Current-controlled periods record the set current and measured potential.')))
  }
  const pulse = program.externalProgram || program.internal
  if (label === 'IPAD' && pulse?.phase_mv) {
    box.append(el('p', pulse.phase_mv.join(' → ') + ' mV · ' + pulse.cycles + instrumentLabel(' 轮。积分窗以外的电流不参与平均。', ' cycles. Only readings inside the integration window are averaged.')))
  }
  if (label === 'SSF' && pulse?.start_mv != null) {
    box.append(el('p', instrumentLabel('起始电位 ', 'Initial potential ') + pulse.start_mv + ' mV · ' + pulse.pairs.length + instrumentLabel(' 组扫描与阶跃。', ' sweep/step pairs.')))
  }
  if (['SCV', 'TAFEL'].includes(label) && pulse?.start_mv != null) {
    if (label === 'TAFEL' && pulse.segments === 2) {
      box.append(el('p', instrumentLabel('首段退出确认后才设定返程电位。段间停止将保留首段。', 'Return starts only after a confirmed first-leg exit. Stopping at the turn preserves the first leg.')))
    }
    const timing = label === 'SCV'
      ? instrumentLabel('阶梯周期 ', 'Step period ') + pulse.period_ms + ' ms · ' + instrumentLabel('采样窗 ', 'Sampling window ') + pulse.sample_us / 1000 + ' ms'
      : instrumentLabel('扫速 ', 'Scan rate ') + pulse.rate_uv_s / 1000 + ' mV/s'
    box.append(el('p', pulse.start_mv + ' → ' + pulse.end_mv + ' mV · ' + pulse.segments + instrumentLabel(' 段 · ', ' segments · ') + timing))
  }
  if (label === 'FTACV' && program.externalProgram && pulse.segments === 2) {
    box.append(el('p', instrumentLabel('外接往返保留原始顺序。确认换向重复点后，可在傅里叶分析里选择对齐。收尾异常时保留不完整记录。', 'External round trips retain raw order. Fourier analysis offers alignment for verified turn repeats. An unverified ending leaves the record incomplete.')))
  }
  if (!sample && ['CA', 'CC'].includes(label)) {
    const first = pulse.first_mv ?? (pulse.up ? pulse.width : -pulse.width)
    const second = pulse.second_mv ?? (label === 'CC' ? 0 : -first)
    const train = pulse.segments > 1 ? `${first} ⇄ ${second}` : first
    const per = program.points / pulse.segments
    box.append(el('p', instrumentLabel(
      `起始 ${pulse.start_mv ?? 0} mV，阶跃 ${train} mV。共 ${pulse.segments} 段，每段 ${pulse.hold_ms} ms、${per} 点。`,
      `Start ${pulse.start_mv ?? 0} mV, step ${train} mV. ${pulse.segments} segments, ${pulse.hold_ms} ms and ${per} points each.`
    )))
  }
  if (!sample && label === 'STEP') {
    const levels = pulse.levels.map((v, i) => `${v} mV × ${pulse.durations_ms[i]} ms`)
    box.append(el('p', instrumentLabel(`起始 ${pulse.start_mv ?? 0} mV · ${pulse.cycles} 次循环`, `Start ${pulse.start_mv ?? 0} mV · ${pulse.cycles} cycles`)))
    box.append(el('p', levels.join(' → ')))
  }
  if (['ACV', 'SHACV'].includes(label) && pulse?.start_mv !== undefined) {
    box.append(el('p', instrumentLabel(
      `${pulse.start_mv} → ${pulse.end_mv} mV，步长 ${pulse.step_mv} mV，每点 ${pulse.period_ms} ms。正弦 ${pulse.amplitude_mv} mV、${pulse.frequency} Hz。`,
      `${pulse.start_mv} → ${pulse.end_mv} mV, ${pulse.step_mv} mV per step, ${pulse.period_ms} ms per point. Sine ${pulse.amplitude_mv} mV at ${pulse.frequency} Hz.`
    )))
    box.append(el('p', instrumentLabel('幅值、同相、正交分量一并保存。', 'Magnitude, in-phase and quadrature channels are saved together.')))
  }
  if (['DPA', 'DDPA', 'TPA'].includes(label) && pulse?.times_ms) {
    const phases = pulse.levels_mv.map((v, i) => v + ' mV × ' + pulse.times_ms[i] + ' ms')
    box.append(el('p', phases.join(' → ') + ' · ' + pulse.cycles + instrumentLabel(' 周期', ' cycles')))
  }
  if (['DPV', 'NPV', 'SWV', 'DNPV'].includes(label) && pulse?.start_mv !== undefined) {
    const step = instrumentLabel('步长', 'Step')
    const amp = label === 'NPV' ? '' : ' · ' + instrumentLabel('幅度', 'Amplitude') + ' ' + pulse.amplitude_mv + ' mV'
    const width = label === 'DNPV' ? [pulse.width_ms, pulse.second_ms].join(' + ') : pulse.width_ms
    const timing = label === 'SWV' ? pulse.frequency + ' Hz'
      : instrumentLabel('脉宽 / 采样窗 / 周期', 'Width / sample window / period') + ' ' +
        [width, pulse.sample_us / 1000, pulse.period_ms].join(' / ') + ' ms'
    box.append(el('p', pulse.start_mv + ' → ' + pulse.end_mv + ' mV · ' + step + ' ' + pulse.step_mv + ' mV' + amp + ' · ' + timing))
  }
  if (we1 && program.externalProgram) {
    const ua = Number((program.currentTripA * 1e6).toPrecision(4))
    box.append(el('p', instrumentLabel(
      `各分量电流达到 ±${ua} µA 或 ADC 溢出即中止。启动电位须在 ±50 mV 内。仅限原 WE1 无源模拟池单项采集，已实测部分参数组合。`,
      `Stop on any component reaching ±${ua} µA or ADC overflow. Startup within ±50 mV. Single run on the original passive WE1 only. Selected settings have been tested.`
    )))
  }
  if (we1 && reviewed.loadLimits) {
    const b = reviewed.loadLimits
    const ma = value => Number((value * 1000).toPrecision(4))
    box.append(el('p', instrumentLabel(
      `WE1 ${b.automatic ? '自动量程，起始灵敏度' : '灵敏度'} ${ma(b.sensitivityAV)} mA/V。按采样点检查电流，前 ${b.transientS * 1000} ms 阈值为 ±${ma(b.initialA)} mA，随后为 ±${ma(b.steadyA)} mA。启动电位与设定值允许相差 50 mV。仅限原无源模拟池。`,
      `WE1 ${b.automatic ? 'auto range, starting sensitivity' : 'sensitivity'} ${ma(b.sensitivityAV)} mA/V. Sampled current trip ±${ma(b.initialA)} mA for the first ${b.transientS * 1000} ms, then ±${ma(b.steadyA)} mA. Startup tolerance 50 mV from setpoint. Original passive dummy cell only.`
    )))
  }
  if (reviewed.nativeScan) {
    if (we1 && !reviewed.loadLimits && reviewed.nativeScan.fullLegPoints === 40) box.append(el('p', instrumentLabel('±20 mV 对称扫描仅限原 WE1 无源模拟池单项运行，不能接实际样品。', 'Run a single ±20 mV symmetric scan on the original WE1 dummy cell only. No actual samples.')))
    box.append(el('p', instrumentLabel('首段采样 ', 'First leg readings ') + reviewed.nativeScan.firstLegPoints + instrumentLabel('，以后每完整段 ', ', each subsequent full leg ') + reviewed.nativeScan.fullLegPoints + instrumentLabel('；共 ', '; legs ') + reviewed.nativeScan.legs + instrumentLabel(' 段。请核对扫描方向与各段点数。', '. Check the direction and count for each leg.')))
  }
  const psaEndpoint = label === 'PSA' && reviewed.ending === 'device-tagged-end'
  const beEndpoint = label === 'BE' && ['host-be-threshold', 'sample-be-threshold'].includes(reviewed.ending)
  const imptEndpoint = label === 'IMPT' && reviewed.ending === 'native-timed-window'
  const itEndpoint = label === 'i-t' && reviewed.ending === 'host-it-charge-or-time'
  const currentEndpoint = sample && reviewed.ending === 'cp-potential'
  const variableEndpoint = psaEndpoint || beEndpoint || imptEndpoint || itEndpoint || currentEndpoint
  if (we1 && label === 'i-t' && Number(reviewed.raw.duration) > 180) box.append(el('p', instrumentLabel('无源模拟池已连续实测 4,800 点（约 8 分钟）。24 小时计划仅完成软件验证。', 'The passive dummy completed 4,800 readings in about 8 minutes. The 24-hour plan has software verification only.')))
  if (we1 && label === 'i-t' && Number(reviewed.raw.dt) >= 1) {
    box.append(el('p', instrumentLabel('首点可能需要约两个采样间隔。曲线使用仪器采样时间，记录另存实际接收时间。', 'Allow about two intervals for the first reading. The curve uses instrument time. Arrival times are stored separately.')))
  }
  if (itEndpoint) {
    box.append(el('p', reviewed.row.name + ' · i-t · ' + instrumentLabel('累计电量截止 |Q| ≥ ', 'Accumulated charge cutoff |Q| ≥ ') + reviewed.chargeLimitC + ' C · ' + instrumentLabel('最长时长 ', 'Maximum duration ') + reviewed.maximumDurationS + ' s'))
    box.append(el('p', instrumentLabel('按原始有符号电流累积电量（不是电流绝对值的累加），以累计电量绝对值达到阈值或最长时长先到者停止。最多 ', 'Integrate the signed raw current, not absolute current. Stop at the first absolute accumulated-charge limit or duration. At most ') + reviewed.maximumSamples + instrumentLabel(' 点。记录中保留实际截止原因。', ' readings. The record retains the observed stop reason.')))
    if (we1 && Number.isFinite(reviewed.guardChargeEstimateC)) {
      const cap = Number(reviewed.guardChargeEstimateC.toPrecision(6))
      box.append(el('p', instrumentLabel(
        `所设电量超过当前 WE1 负载条件。按最大保护电流持续到结束也只有约 ${cap} C。请核对电量单位和时长，若继续，预计将按时长截止。`,
        `The charge limit exceeds this WE1 setup. Even at the peak current guard, the run could deliver only about ${cap} C. Check the units and duration. The time limit is expected to end the run.`
      )))
    }
  } else if (imptEndpoint) {
    box.append(el('p', reviewed.row.name + ' · IMPT · ' + instrumentLabel('设定存点间隔 ', 'Requested storage interval ') + reviewed.spacingSeconds + ' s · ' + instrumentLabel('原厂逻辑时长 ', 'Native logical duration ') + reviewed.durationSeconds + ' s'))
    box.append(el('p', instrumentLabel('连续接收完整阻抗窗，只按原厂定时判据存点；首次存点重置逻辑时钟，截止在首个符合时长的存点之后，实际用时可能更长。图沿用实际接收秒数，原厂整数秒另存。保护上限为 '+reviewed.endpointGuardPoints+' 窗、'+reviewed.endpointGuardSeconds+' 秒。', 'Complete windows are continuously received, with storage following the native timing rule. The first stored point resets the logical clock; the first qualifying point ends the run, so actual time may be longer. Plots use actual receipt seconds; native integer seconds are retained separately. Guard limits are '+reviewed.endpointGuardPoints+' windows / '+reviewed.endpointGuardSeconds+' s.')))
  } else if (beEndpoint && sample) {
    showSampleBE(box, program)
  } else if (beEndpoint) {
    box.append(el('p', reviewed.row.name + ' · BE · ' + instrumentLabel('实测电流比严格低于设定值或累计电量绝对值达到设定值，以先发生者截止。', 'Stop at the first measured current-ratio crossing (strictly below) or cumulative absolute charge reaching its limit.')))
    if (reviewed.preElectrolysis) {
      box.append(el('p', instrumentLabel('预电解', 'Pre-electrolysis') + ' ' + reviewed.raw.pre + ' V × ' + reviewed.raw.preTime + ' s · ' + reviewed.preElectrolysis.points + instrumentLabel(' 点 · ', ' points · ') +
        instrumentLabel('按 100 ms 采样至首次超过设定时长。退出握手确认后才进入正式电解。原始电量和扣背景电量分别保留，截止按原始读数。双阶段已实测切换，正式段多点验收待完成。', 'Samples every 100 ms until elapsed time exceeds the setting. The main stage requires a verified exit handshake. Raw and background-corrected charges are stored separately. Raw readings govern cutoff. Stage handoff verified on hardware. Multiple main-stage readings still await device validation.')))
    }
    const n = reviewed.endpointGuardPoints, seconds = reviewed.program.interval * n
    const chargeUC = Math.abs(Number(reviewed.raw.charge)) * 1e6
    const firstUA = chargeUC / program.interval
    if (firstUA > 0 && firstUA <= 100) {
      const q = Number(chargeUC.toPrecision(6)), i = Number(firstUA.toPrecision(6))
      box.append(el('p', instrumentLabel(
        `正式段首个采样窗的平均电流绝对值达到约 ${i} µA 时，按 ${program.interval} s 采样即达到 ${q} µC。届时保留原始读数，单点无法形成完整曲线。`,
        `At a ${program.interval} s interval, an average current magnitude of about ${i} µA over the first main-stage window reaches ${q} µC. The reading is saved but cannot form a complete curve.`
      )))
    }
    box.append(el('p', reviewed.automaticRange
      ? instrumentLabel('自动量程从 1 mA/V 启动，每点按实收量程换算。电流超过 ±100 µA 或读数饱和时停止。', 'Auto range starts at 1 mA/V. Each reading uses its own range. Stops above ±100 µA or at ADC saturation.')
      : instrumentLabel('固定灵敏度 100 µA/V。', 'Fixed sensitivity 100 µA/V.')))
    box.append(el('p', instrumentLabel(
      `${reviewed.preElectrolysis ? "正式段" : "无预电解。"}最多 ${n} 点（${Number(seconds.toFixed(6))} s）。未达截止时保留不完整记录。预览时长不控制采集。`,
      `${reviewed.preElectrolysis ? "Main stage. " : "No pre-electrolysis. "}Up to ${n} points (${Number(seconds.toFixed(6))} s). The record stays incomplete if no threshold is reached. Preview duration does not control acquisition.`
    )))
  } else if (psaEndpoint) {
    box.append(el('p', reviewed.row.name + ' · PSA · ' + instrumentLabel('最终点数未知；以设备结束标记为准。', 'Final point count is unknown; the device end marker decides completion.')))
    if (!sample) box.append(el('p', instrumentLabel('沉积电流按实际读数时刻保存。溶出采样间隔 ', 'Deposition current uses actual read times. Stripping interval ') + Number((program.interval * 1000).toFixed(3)) + instrumentLabel(' ms。溶出预览 ', ' ms. Stripping preview ') + reviewed.previewOnlySeconds + instrumentLabel(' s 不是限时。主机读出保护（4 s 或 300 次读包循环）触发时保留片段，不记作完成。', ' s is not a deadline. A host read guard (4 s or 300 read attempts) retains a partial run, not a completed one.')))
  } else box.append(el('p', (sample ? '' : reviewed.row.name + ' · ' + label + ' · ') + (switchCP || currentEndpoint || program.adaptiveGrid ? instrumentLabel('最多 ', 'Up to ') : '') + program.points + instrumentLabel(' 点', ' points') + (impedance || varying ? '' : ' · ' + (sample && program.method === 'i-t' ? sampleIntervalLabel(reviewed.raw.dt) : (program.control === 'current' ? reviewed.raw.dt : program.interval) + ' s'))))
  if (we1 && ['PSA', 'HMV'].includes(label) && program.we1?.profile) {
    box.append(el('p', instrumentLabel('仅限 WE1 无源模拟电解池，已实测部分参数组合。', 'Passive WE1 only. Selected settings have been tested.')))
  }
  if (reviewed.frequencyHz) {
    const first = reviewed.frequencyHz[0]
    const last = reviewed.frequencyHz[reviewed.frequencyHz.length - 1]
    const high = Number(reviewed.raw?.high)
    const low = Number(reviewed.raw?.low)
    if ((we1 || sample) && low > 100 && low < 1000) box.append(el('p', instrumentLabel(
      '下一个合成器频率低于设定下限时，VoltLab 将结束扫频。原厂 21.02 会继续扫到本频段末端。',
      'VoltLab ends the sweep before the synthesized frequency falls below your limit. CHI 21.02 continues to the end of this band.'
    )))
    if (Number.isFinite(high) && Number.isFinite(low)) {
      const actual = Number(first.toPrecision(7)) + ' → ' + Number(last.toPrecision(7)) + ' Hz'
      box.append(el('p', instrumentLabel('设定 ', 'Requested ') + high + ' → ' + low + ' Hz · ' + (program.adaptiveGrid ? instrumentLabel('同步前频点 ', 'Before synchronization ') : instrumentLabel('原厂频点 ', 'Native grid ')) + actual))
      if (first > high || last < low) box.append(el('strong', instrumentLabel('取整后有频点超出设定区间。请核对首末频点。', 'The native grid extends beyond the requested range. Check the first and last frequencies.')))
    }
    box.append(el('p', instrumentLabel('理想预览 ', 'Ideal preview ') + reviewed.nominalPoints +
      (program.adaptiveGrid ? instrumentLabel(' 点 · 实际最多 ', ' points · Up to ') : instrumentLabel(' 点 · 实际扫频 ', ' points · Actual sweep ')) + program.points + instrumentLabel(' 点', ' points')))
    const grid = el('details')
    grid.open = reviewed.frequencyHz.length <= 20
    grid.append(el('summary', program.adaptiveGrid ? instrumentLabel('同步前的频率格与合成器频率', 'Frequency grid before mains synchronization') : instrumentLabel('对照原厂图上频点与合成器实际频率', 'Compare plotted and synthesized frequencies')))
    const table = el('table')
    const header = el('tr')
    for (const label of ['#', program.adaptiveGrid ? instrumentLabel('同步前 / Hz', 'Grid / Hz') : instrumentLabel('图上频点 / Hz', 'Plotted / Hz'), instrumentLabel('合成器 / Hz', 'Synthesized / Hz')]) {
      header.append(el('th', label))
    }
    table.append(header)
    reviewed.frequencyHz.forEach((f, i) => {
      const row = el('tr')
      row.append(el('td', String(i + 1)), el('td', String(Number(f.toPrecision(7)))),
        el('td', String(Number(reviewed.synthesizedHz[i].toPrecision(7)))))
      table.append(row)
    })
    grid.append(table)
    box.append(grid)
    box.append(el('p', instrumentLabel('阻抗窗接收耗时由工作站决定，不是固定采样间隔。原始记录另存合成器频率。', 'Impedance-window acquisition time is device-dependent, not a fixed sample interval. Synthesizer frequencies are separately retained.')))
  }
  if (varying && !sample) box.append(el('p', instrumentLabel('分段 ', 'Segments ') + reviewed.segmentCount + ' · ' + reviewed.durationSeconds + ' s · ' + instrumentLabel('各段采样间隔 ', 'Segment intervals ') + reviewed.intervalsMs.join(', ') + ' ms'))
  if (!sample && label === 'OCPT') box.append(el('p', instrumentLabel('电位上下限仅作原始电位提醒，不控制或停止设备。', 'Potential limits only warn on original readings; they do not control or stop the instrument.')))
  if (program.control !== 'noise' && reviewed.coordinateAudit?.sourcePotentialBasis === 'rhe') {
    box.append(el('p', instrumentLabel('输入方案为 RHE；仅将绝对电位减去参比偏移 ', 'RHE input: subtract the reference offset only from absolute potentials: ') +
      Number(reviewed.coordinateAudit.referenceOffsetV.toPrecision(8)) + (sample
        ? instrumentLabel(' V。扫速、相对幅度和时间不变。', ' V. Scan rate, relative amplitudes and timing do not change.')
        : instrumentLabel(' V。扫速、相对幅度和时间不变。此台架仍只显示和保存实际原始值；RHE 条件仅保留为设计审核依据。', ' V. Scan rate, relative amplitudes and timing do not change. The bench still displays and saves actual raw values; RHE conditions are design audit only.'))))
  }
  if (program.control !== 'noise' && reviewed.coordinateAudit?.sourceCurrentBasis === 'density') {
    const area = reviewed.coordinateAudit.inputPlan.area
    box.append(el('p', instrumentLabel(
      `方案面积 ${area} cm²。电流密度已乘以面积，下方显示实际设定电流（mA）。`,
      `Design area ${area} cm². Current density was multiplied by area. Applied setpoints below are in mA.`
    )))
  }
  const verified = el('dl', '')
  for (const [key, val] of Object.entries(reviewed.raw)) {
    if ((key === 'charge' || key === 'beGuard' || key === 'beRunTime' || key === 'psaGuard') && val === '') continue
    const name = (psaEndpoint || beEndpoint) && key === 'duration' ? (beEndpoint ? instrumentLabel('图形预览 / s（非限时）', 'Plot preview / s (not a time limit)') : instrumentLabel('溶出图预览 / s（非限时）', 'Stripping plot preview / s (not a time limit)')) : (defs[key]?.[0] || key)
    verified.append(el('dt', typeof planCatalogLabel === 'function' ? planCatalogLabel(name) : name), el('dd', String(val)))
  }
  const parameters = el('details', '')
  parameters.className = 'instrumentValues'
  parameters.append(el('summary', program.control === 'noise'
    ? instrumentLabel('采集参数（无外加激励）', 'Acquisition settings (no excitation)')
    : instrumentLabel('仪器参数 · 相对参比电极', 'Setpoints vs. reference')), verified)
  if (sample && envelope.evidence) parameters.append(el('small', instrumentLabel('设置来源  ', 'Settings source  ') + envelope.evidence))
  if (sample) box.append(parameters)
  else box.append(verified)
  const statusLine = el('p', instrumentLabel('正在读取可用本机端口…', 'Reading available local ports…'))
  box.append(statusLine)
  dialog(sample ? instrumentLabel('确认测量', 'Confirm measurement') : instrumentLabel('核对实验方案并采集', 'Review and acquire plan'), [box])
  const info = await api('instrumentInfo', { target: 'local' })
  if (!box.isConnected || !$('box').open) return
  if (sample && !sameDraft(draft)) {
    $('box').close()
    return
  }
  const port = select([['', instrumentLabel('选择端口', 'Choose port')], ...info.ports.filter(p => !(info.blockedPorts || []).includes(p) && (!sample || !envelope.devicePort || p === envelope.devicePort)).map(p => [p, p])])
  if (port.options.length === 2) port.selectedIndex = 1
  const isolated = el('input', '')
  isolated.type = 'checkbox'
  const confirmation = el('label', '')
  confirmation.append(isolated, document.createTextNode(program.control === 'noise'
    ? instrumentLabel(' 已核对 ECN 专用接线、采集通道与限值，仪器空闲，端口正确。', 'I checked ECN wiring, channels and limits. Instrument idle, correct port confirmed.')
    : sample
    ? instrumentLabel(' 仪器空闲，端口、接线和保护限值正确。', ' Instrument idle. Port, wiring and limits checked.')
    : we1
    ? instrumentLabel(' 仪器空闲，已确认端口，只接原科思特 WE1 模拟电解池，无其他样品或负载。', ' Instrument idle, port confirmed; only the original Corrtest WE1 dummy cell connected, no other load or sample.')
    : instrumentLabel(' 仪器空闲，已确认端口，所有外部电极夹断开。', ' Instrument idle, correct port confirmed, all external electrode clips disconnected.')))
  if (program.adaptiveGrid) confirmation.append(document.createTextNode(instrumentLabel(' 已核对工频与频率格，接受按实际频率截止。', ' I accept the grid, mains settings and frequency-dependent endpoint.')))
  else if (reviewed.frequencyHz) confirmation.append(document.createTextNode(instrumentLabel(' 已确认以上实际频率格，不以理想点数为准。', ' I accept the displayed actual frequency grid rather than the ideal point count.')))
  if (label === 'HMV') confirmation.append(document.createTextNode(instrumentLabel(' 已核对背面两个 RDE 接口均空置，无旋转电机；本程序仅零转速。', ' I confirm both rear RDE ports are empty, no motor attached; this is zero-speed only.')))
  if (label === 'OCPT') confirmation.append(document.createTextNode(instrumentLabel(' 已确认电位限值仅作提醒，不会执行停机。', ' I accept that the potential limits are alerts only and do not stop the instrument.')))
  const endpoint = variableEndpoint ? el('input', '') : null
  if (endpoint) {
    endpoint.type = 'checkbox'
    box.append(line(currentEndpoint ? instrumentLabel('接受 CP 按电位换向，实际点数随测量变化。', 'Accept CP potential switching with variable point counts.') : itEndpoint ? instrumentLabel('接受累计电量/最长时长先达截止，实收点数可变。', 'Accept the first charge/duration endpoint; actual sample count may vary.') : imptEndpoint ? instrumentLabel('接受按完整窗定时存点与保护界限；实际时长/点数可变。', 'Accept timed storage of complete windows and guard limits; actual duration/count may vary.') : beEndpoint ? instrumentLabel('接受实测截止与保护界限，预览时长不控制设备。', 'Accept measured cutoffs and guard bounds; preview duration does not control the device.') : instrumentLabel('接受可变终点：按设备标记结束，预览时长不控制设备。', 'Accept variable endpoint: a device marker ends acquisition, not the preview duration.'), endpoint))
  }
  let attempted = false
  const go = btn(sample ? instrumentLabel('开始样品测量', 'Start sample measurement') : instrumentLabel('开始采集', 'Start acquisition'), async () => {
    if (attempted || go.disabled || !port.value || !isolated.checked || (endpoint && !endpoint.checked)) return
    attempted = true
    go.disabled = true
    const last = { files, view, ...payload() }
    try {
      const reply = await api('instrumentPlanStart', { token: reviewed.token, port: port.value, confirmed: isolated.checked, paper: paper(), scope: reviewed.scope,
        acceptNativeFrequencyGrid: !!reviewed.frequencyHz && isolated.checked, acceptAlertOnly: label === 'OCPT' && isolated.checked, acceptRdeDisconnected: label === 'HMV' && isolated.checked, ...(endpoint ? {acceptVariableEndpoint: endpoint.checked} : {}) })
      await signalInput.present(reply, last, true)
    } catch (e) {
      statusLine.textContent = instrumentLabel('未启动；请关闭窗口后重新核对方案。', 'Not started; close and review the plan again.')
      throw e
    }
  })
  go.className = 'primary'
  const update = () => { go.disabled = attempted || !port.value || !isolated.checked || (!!endpoint && !endpoint.checked) }
  if (endpoint) endpoint.onchange = update
  port.onchange = isolated.onchange = update
  statusLine.textContent = port.options.length > 1 ? '' : instrumentLabel('未发现可用端口。', 'No available ports.')
  if (sample) {
    confirmation.className = 'confirmWiring'
    const actions = el('div', '')
    actions.className = 'measurementActions'
    actions.append(btn(instrumentLabel('返回修改', 'Edit settings'), () => $('box').close()), go)
    box.append(line('USB', port), confirmation, actions)
  } else box.append(line(instrumentLabel('本机端口', 'Local port'), port), confirmation, go)
  update()
}
