'use strict'

// Explicit presentation strings only; isolated controller tests default to Chinese.
const toolsLabel = (zh, en) => typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)

function betweenRuns(settings) {
  if (settings.cellBetween === true) return toolsLabel('开，需核实输出是否仍接通', "On; verify whether output remains connected")
  return settings.cellBetween === false ? toolsLabel('关', "Off") : toolsLabel('未知', "Unknown")
}

async function ports() {
  const loading = el('p', toolsLabel('正在读取本机设备列表…', "Reading the local device list…"))
  dialog(toolsLabel('CHI660E · USB 串口', "CHI660E · USB serial port"), [loading])
  const [report, choices] = await api('ports')
  if (!$('box').open || !loading.isConnected) return
  const profile = el('p', '')
  profile.hidden = true
  const nodes = [
    el('p', report),
    el('p', toolsLabel('下方诊断使用本机 USB 串口。实测前请保持电极夹脱离电解池。', "The diagnostics below use the local USB serial port. Keep the electrode clips disconnected from the electrochemical cell before testing.")),
    btn(toolsLabel('无源电阻恢复空闲…', 'Restore idle with passive resistor…'), async () => {
      const result = await api('resistorIdleRecovery', {})
      if (result !== 'idle') return
      await refreshSampleEntry()
      status(toolsLabel('空闲指令已发送，串口已关闭。未启动实验，请重新设置接线与保护。', 'Idle commands sent and port closed. No experiment started. Review the connection and limits again.'))
    }),
    btn(toolsLabel('对照原厂 CFG…', "Compare CHI CFG…"), async () => {
      const data = await api('preferences')
      if (!data) return
      const [file, settings] = data
      const { link } = settings
      profile.hidden = false
      profile.textContent = link
        ? file +
          toolsLabel(' 保存的是 ', " records ") +
          link.port +
          ' · ' +
          link.baud +
          toolsLabel(' baud。', " baud. ") +
          (choices.includes(link.port)
            ? toolsLabel('本机有同名候选端口，仍需核对设备。', "A port with the same name exists locally; verify the device identity.")
            : toolsLabel('本机未检测到同名候选端口。', "No matching port was detected locally."))
        : file + toolsLabel(' 未提供可识别的端口和速率。', " does not contain a recognizable port and baud rate.")
      profile.textContent +=
        toolsLabel(' 实验间保持连接设为', " Keep cell connected between runs: ") + betweenRuns(settings) + toolsLabel('。保存值不能证明当前输出状态。', ". The saved value does not establish the present output state.")
    }),
    profile,
  ]
  if (choices.length) {
    const port = select([['', toolsLabel('请选择', "Select…")], ...choices.map((v) => [v, v])])
    const baud = select([
      ['', toolsLabel('请选择', "Select…")],
      ['115200', '115200'],
      ['19200', '19200'],
    ])
    const result = el('p', '')
    result.setAttribute('role', 'status')
    result.hidden = true
    const table = el('table', '')
    table.hidden = true
    port.onchange = baud.onchange = () => {
      result.hidden = table.hidden = true
    }
    const check = btn(toolsLabel('仅测试握手', "Handshake only"), () => run(false))
    const query = btn(toolsLabel('读取固件版本', "Read firmware version"), () => run(true))
    const readAdc = btn(toolsLabel('查看已存 ADC 系数', "View stored ADC coefficients"), () => run(false, true))
    async function run(firmware, adc = false) {
      if (!port.value || !baud.value) throw Error(toolsLabel('请选择端口和速率', "Select the port and baud rate"))
      const action = adc
        ? toolsLabel('只读取已存标定记录，不执行校准', "Read stored calibration records only; do not calibrate")
        : firmware
          ? toolsLabel('握手后查询固件版本', "Read firmware version after handshake")
          : toolsLabel('仅发送握手', "Send handshake only")
      if (!confirm(toolsLabel('确认 ', "Confirm that ") + port.value + toolsLabel(' 属于空闲且已断开电解池的 CHI660E，', " is an idle CHI660E disconnected from the electrochemical cell, and proceed with: ") + action + toolsLabel('？', "?"))) return
      readAdc.disabled = query.disabled = check.disabled = port.disabled = baud.disabled = true
      result.hidden = table.hidden = true
      try {
        const trace = await api('probe', {
          port: port.value,
          baud: +baud.value,
          confirmed: true,
          firmware,
          adc,
        })
        const times = adc
          ? trace.adc.ms.map((ms, i) => (i ? toolsLabel('记录 ', "Record ") : toolsLabel('首项 ', "First ")) + ms.toFixed(2) + ' ms')
          : trace.frames.map((row) => row.rx + toolsLabel(' 回显 ', " echo ") + row.ms.toFixed(2) + ' ms')
        if (trace.firmware) times.push(toolsLabel('查询 ', "Query ") + trace.firmware.ms.toFixed(2) + ' ms')
        if (trace.adc) {
          table.replaceChildren()
          const header = table.insertRow()
          for (const label of [toolsLabel('输入', "Input"), toolsLabel('满标度 / V', "Full scale / V"), toolsLabel('零点 / mV', "Zero / mV"), toolsLabel('增益', "Gain")]) header.append(el('th', label))
          for (const row of trace.adc.rows) {
            const tr = table.insertRow()
            for (const v of [row.channel, row.span, (row.zero * 1000).toFixed(4), row.gain.toFixed(7)]) {
              tr.insertCell().textContent = v
            }
          }
          table.hidden = false
        }
        result.textContent =
          [trace.port, trace.baud + ' baud', ...times].join(' · ') + '。' + trace.summary
        result.hidden = false
      } finally {
        readAdc.disabled = query.disabled = check.disabled = port.disabled = baud.disabled = false
      }
    }
    nodes.push(
      line(toolsLabel('候选端口', "Candidate port"), port),
      line(toolsLabel('波特率', "Baud rate"), baud),
      el(
        'p',
        toolsLabel('以下检查都会主动握手。请先确认仪器空闲、已断开电解池并关闭其他串口程序。读取的系数仅供查看，不会套用到历史数据。', "All these checks actively send a handshake. Confirm that the instrument is idle, disconnected from the electrochemical cell, and that other serial-port applications are closed. Read coefficients are for inspection only and are not applied to historical data."),
      ),
      check,
      query,
      readAdc,
      result,
      table,
    )
  }
  $('body').replaceChildren(...nodes)
}
async function importFiles(retrieve = false, noise = null, test = null) {
  const [list, errors] = test
    ? await api('receiveTest', test)
    : await api(retrieve ? 'retrieve' : 'open', retrieve ? { noise } : null)
  if (list.length === files.length && !errors.length) return
  if ($('box').open) $('box').close()
  await stop()
  showImported(list, errors, test)
}
function showImported(list, errors, test = null) {
  const added = list.slice(files.length)
  const first = added[0]?.[1]
  const ids = added.length
    ? added.flatMap(([name, k, , , m], i) =>
        k === first && m === added[0][4] && primary(name) ? [files.length + i] : [],
      )
    : checked()
  if (added.length && !ids.length) ids.push(files.length)
  if (added.length) {
    associate(null)
    resetAnalysis()
    text(
      'live',
      test
        ? toolsLabel('接收自检 · 合成信号', "Reception check · Synthetic signal")
        : added.some((a) => a[0].includes(' · 恢复片段'))
          ? toolsLabel('已取出完整行 · 未确认实验结束', "Complete rows recovered · Experiment end not confirmed")
          : toolsLabel('文件分析 · 请核对参比和标度', "File analysis · Verify reference and scale"),
    )
  }
  drawFiles(list, ids, errors)
}
function recoveryDialog() {
  const noise = select([
    ['', toolsLabel('按方法识别', "Detect by method")],
    ['I', toolsLabel('ECN · 电流', "ECN · Current")],
    ['V', toolsLabel('ECN · 电压', "ECN · Voltage")],
    ['IV', toolsLabel('ECN · 双通道', "ECN · Dual channel")],
  ])
  const choose = btn(toolsLabel('选择 .tmp 记录…', "Select .tmp record…"), () => importFiles(true, noise.value || null))
  choose.className = 'primary'
  dialog(toolsLabel('恢复中断的实验', "Recover interrupted experiment"), [
    el(
      'p',
      toolsLabel('原厂的运行中保存选项开启时，程序会尝试写入 .tmp。适用于 CHI660E 21.02。下一次运行可能覆盖它。', "With the original CHI software save-during-run option enabled, the software attempts to write .tmp files. Applies to CHI660E 21.02. The next run may overwrite them."),
    ),
    el('p', toolsLabel('只读恢复完整行，末行残缺会注明。请核对参比、量程和采样点，记录本身不能证明实验已结束。', "Recover complete rows read-only; an incomplete final row is noted. Verify reference, range and sample count. The record alone does not establish that the experiment ended.")),
    line(toolsLabel('ECN 需指定通道', "ECN channel selection"), noise),
    choose,
    el('p', toolsLabel('查看已保存的实验和分析，请打开“历史记录”。', "Open History to view saved measurements and analyses.")),
  ])
}
async function inspectPreferences() {
  const data = await api('preferences')
  if (!data) return
  const [file, c] = data
  const table = el('table', '')
  const sign = c.currentSign === 'anodic' ? toolsLabel('氧化为正', "Anodic positive") : toolsLabel('还原为正', "Cathodic positive")
  for (const [label, value] of [
    [toolsLabel('保存的串口', "Saved serial port"), c.link ? c.link.port + ' · ' + c.link.baud + ' baud' : toolsLabel('未识别', "Unrecognized")],
    [toolsLabel('实验间保持连接', "Keep cell connected between runs"), betweenRuns(c)],
    [toolsLabel('正电流', "Positive current"), sign],
    [toolsLabel('电位轴正向', "Positive potential axis"), c.positiveLeft ? toolsLabel('向左', "Leftward") : toolsLabel('向右', "Rightward")],
    [toolsLabel('电流轴正向', "Positive current axis"), c.positiveUp ? toolsLabel('向上', "Upward") : toolsLabel('向下', "Downward")],
    [toolsLabel('运行中保存恢复数据', "Save recovery data during run"), c.retrieve],
    [toolsLabel('结束后自动保存', "Automatically save on completion"), c.autoSave],
    [toolsLabel('保存时附带 TXT', "Include TXT on save"), c.text],
    [toolsLabel('覆盖前提醒', "Warn before overwrite"), c.warnOverride],
  ]) {
    const r = table.insertRow()
    r.insertCell().textContent = label
    r.insertCell().textContent = typeof value === 'boolean' ? (value ? toolsLabel('开', "On") : toolsLabel('关', "Off")) : value
  }
  const nodes = [
    el('b', file),
    table,
    el('p', toolsLabel('这里只读所选配置。它可能和历史数据采集时的设置不同，也无法证明当前输出已断开。', "Only read the selected configuration. It may differ from the settings when historical data were acquired and does not prove that the current output is disconnected.")),
  ]
  if (view === 'curve' && activeKind === 'E') {
    nodes.push(
      btn(toolsLabel('当前分析采用', "Apply to current analysis: ") + sign, () => {
        $('options').elements.currentSign.value = c.currentSign
        $('box').close()
        schedule(0)
      }),
    )
  }
  dialog(toolsLabel('查看原厂设置', "View CHI settings"), nodes)
}
function receiveTests() {
  dialog(toolsLabel('离线接收核对', "Offline reception check"), [
    el('p', toolsLabel('用合成的 i-t 信号模拟分批到达。第 351 点特意超过量程。中断样例在第 751 点只收到一个字节。', "Simulate chunked reception using synthetic i-t data. Point 351 deliberately exceeds the range. In the interrupted example, only one byte of point 751 is received.")),
    btn(toolsLabel('完整接收 · 1,000 点', "Complete reception · 1,000 points"), () => importFiles(false, null, 'whole')),
    btn(toolsLabel('中途断开 · 750 点', "Interrupted · 750 points"), () => importFiles(false, null, 'truncated')),
    btn(toolsLabel('SWV · 正向、反向与差值', "SWV · Forward, reverse and difference"), () => importFiles(false, null, 'swv')),
    btn(toolsLabel('IMP · 51 个频率', "IMP · 51 frequencies"), () => importFiles(false, null, 'imp')),
    el(
      'p',
      toolsLabel('SWV 的 240 个点按 13 字节分块。IMP 用 12 Ω 串联 180 Ω 与 80 µF 的并联电路，可在等效电路中验证。', "The 240 SWV points arrive in 13-byte chunks. IMP uses 12 Ω in series with a parallel 180 Ω and 80 µF circuit, which can be verified in Circuits."),
    ),
    btn(toolsLabel('打开接收记录…', "Open reception record…"), () => importFiles()),
    el('p', toolsLabel('VLRX 是带条件说明的离线测试文件。这里不会打开串口或发送仪器命令。', "VLRX is an offline test file with condition information. This action neither opens a serial port nor sends instrument commands.")),
  ])
}
async function recordRetentionSettings() {
  const toolsLabel = (zh, en) => typeof uiLanguage === 'undefined' ? zh : uiLanguage.label(zh, en)
  const profile = await api('recordRetention')
  const pending = await api('temporaryRecords')
  const keep = el('input', '')
  keep.type = 'checkbox'
  keep.checked = profile.autoKeep
  keep.setAttribute('aria-label', toolsLabel('自动保留新采集', "Automatically retain new acquisitions"))
  const save = btn(toolsLabel('保存全局设置', "Save global settings"), async () => {
    const saved = await api('setRecordRetention', { autoKeep: keep.checked })
    status(saved.autoKeep ? toolsLabel('已开启自动保留', "Automatic retention enabled") : toolsLabel('已关闭自动保留；新采集仍写入临时恢复记录', "Automatic retention disabled; new acquisitions are still written to temporary recovery records"))
    await recordRetentionSettings()
  })
  const nodes = [
    el('p', toolsLabel('本设置对后续新采集生效，不改变已开始的采集或旧文件。', "This setting applies to future acquisitions, not runs already started or existing files.")),
    line(toolsLabel('自动保留新采集', "Automatically retain new acquisitions"), keep),
    el(
      'p',
      toolsLabel('关闭之后仍逐批保存原始采样点，用于断电或异常退出后的恢复。暂时保留的结果在历史记录中可打开和另存。已有实验序列仍独立保留。', "When disabled, original sample points are still saved in chunks for recovery after power loss or unexpected exit. Temporarily retained results can be opened and saved from History. Existing experiment sequences remain independent."),
    ),
    save,
  ]
  if (profile.warning) nodes.push(el('p', profile.warning))
  if (pending.active) nodes.push(el('p', toolsLabel('正在测量，请正常结束后再决定是否放弃临时记录。', "Measurement in progress. Complete it normally before deciding whether to discard temporary records.")))
  else if (pending.records.length) {
    nodes.push(el('p', toolsLabel('本窗口有 ', "This window has ") + pending.records.length + toolsLabel(' 份已结束且可放弃的临时恢复记录。', " completed temporary recovery records eligible for discard.")))
    for (const row of pending.records) nodes.push(el('small', row.file))
    nodes.push(
      btn(toolsLabel('关闭窗口并放弃上述临时记录…', "Close window and discard the temporary records listed above…"), async () => {
        if (
          !confirm(
            toolsLabel('确认关闭当前窗口，并放弃上述 ', "Confirm closing this window and discarding these ") +
              pending.records.length +
              toolsLabel(' 份可清理的临时采集记录（含原始点、标记和分析变更）？未保存的项目修改也会丢失。其他窗口、正常归档和异常中断记录不受影响。', " eligible temporary acquisition records (including original points, marks and analysis changes)? Unsaved project changes will also be lost. Other windows, normal archives and interrupted records are unaffected."),
          )
        )
          return
        await api('closeDiscardTemporary', { nonce: pending.nonce, confirmed: true })
      }),
    )
  } else nodes.push(el('p', toolsLabel('本窗口没有可明确放弃的临时记录。', "This window has no temporary records explicitly eligible for discard.")))
  if (pending.retained)
    nodes.push(
      el('p', pending.retained + toolsLabel(' 份恢复记录因完整性未知、异常、已有保存或其他窗口使用等原因仍保留。', " recovery records remain retained because of unknown integrity, errors, existing saves, use in another window or similar reasons.")),
    )
  nodes.push(
    el('p', toolsLabel('普通关闭、系统退出、崩溃均保留恢复记录，不会自动删除。', "Normal close, system exit and crashes retain recovery records; they are not deleted automatically.")),
    btn(toolsLabel('返回工作台设置', "Back to workbench settings"), tools),
  )
  dialog(toolsLabel('记录与恢复设置', "Record and recovery settings"), nodes)
}
let usbRevision = 0, usbChecking = false, usbSnapshot = null
function paintInstrument(data) {
  const control = $('ports')
  if (!control || inHistoryAnalysis()) return
  const verified = data?.verified
  const active = playing && signalInput.device
  const available = data?.ports?.length
  const label = active ? toolsLabel('采集中', 'Acquiring')
    : usbChecking ? toolsLabel('连接中…', 'Connecting…')
    : verified ? toolsLabel('已连接', 'Connected') + ' · ' + verified
    : data?.locked ? toolsLabel('占用或锁定', 'Busy or locked')
    : available ? toolsLabel('连接仪器', 'Connect')
    : toolsLabel('未连接', 'Offline')
  control.dataset.state = active || verified ? 'ready' : data?.locked ? 'locked' : available ? 'waiting' : 'offline'
  control.title = label + ' · ' + toolsLabel('仪器与测量设置', 'Instrument and measurement settings')
  text('connectionLabel', label)
}
async function refreshInstrument() {
  if (playing || inHistoryAnalysis() || usbChecking) return usbSnapshot
  const revision = ++usbRevision
  try {
    const data = await api('instrumentConnection', {})
    if (revision !== usbRevision) return usbSnapshot
    usbSnapshot = data
  } catch {
    if (revision !== usbRevision) return usbSnapshot
    usbSnapshot = null
  }
  paintInstrument(usbSnapshot)
  return usbSnapshot
}
async function configureMeasurement() {
  if (inHistoryAnalysis() || playing || watching || pendingScale) return false
  if ($('box').open) $('box').close()
  let result
  try {
    result = await api('sampleConnection', {})
  } catch (error) {
    dialog(toolsLabel('测量设置', 'Measurement settings'), [
      el('p', error.message),
      btn(toolsLabel('查看仪器连接', 'Check connection'), instrumentMenu)
    ])
    return false
  }
  if (result) {
    await refreshSampleEntry()
    await refreshInstrument()
    status(toolsLabel('本窗口的测量设置已更新。', 'Measurement settings updated for this window.'))
  }
  return result
}
async function instrumentMenu() {
  if (inHistoryAnalysis() || playing || usbChecking) return
  const group = el('div', '')
  group.className = 'instrumentStatus'
  group.append(el('p', toolsLabel('正在查找 USB 设备…', 'Looking for USB devices…')))
  dialog(toolsLabel('仪器 · CHI660E', 'Instrument · CHI660E'), [group])
  const data = await refreshInstrument()
  if (!group.isConnected || !$('box').open) return
  const note = el('p', '')
  note.setAttribute('role','status')
  group.replaceChildren(note)
  const portsHere = data?.ports || []
  const settings = btn(toolsLabel('测量设置…', 'Measurement settings…'), configureMeasurement)
  settings.id = 'sampleConnection'
  const actions = el('div', '')
  actions.className = 'instrumentActions'
  const advanced = btn(toolsLabel('USB 诊断…', 'USB diagnostics…'), ports)
  const scan = btn(toolsLabel('刷新', 'Refresh'), instrumentMenu)
  actions.append(settings, scan, advanced)
  if (!portsHere.length) {
    note.textContent = data?.locked
      ? toolsLabel('端口被占用或上次退出未确认。请查看 USB 诊断。', 'Port busy or previous exit unconfirmed. Check USB diagnostics.')
      : toolsLabel('未找到工作站。请检查电源与 USB 线，然后刷新。', 'No instrument found. Check power and USB, then refresh.')
    settings.disabled = true
  } else {
    const port = select(portsHere.map(p => [p, p]))
    if (data.verified || data.matched) port.value = data.verified || data.port
    else if (portsHere.length > 1) port.selectedIndex = -1
    const connect = btn('', async () => {
      if (!port.value || usbChecking) return
      ++usbRevision
      usbChecking = true
      usbSnapshot = null
      paintInstrument(null)
      note.textContent = toolsLabel('正在读取固件…', 'Reading firmware…')
      for (const button of [connect, port, settings, scan, advanced]) button.disabled = true
      try {
        usbSnapshot = await api('connectInstrument', {port: port.value, confirmed: true})
      } catch (error) {
        note.textContent = toolsLabel('连接未成功。', 'Connection failed. ') + error.message
      } finally {
        usbChecking = false
        paintInstrument(usbSnapshot)
        for (const button of [connect, port, settings, scan, advanced]) button.disabled = false
        if (usbSnapshot) showConnection()
      }
    })
    connect.className = 'primary'
    connect.id = 'connectInstrument'
    const showConnection = () => {
      const ready = port.value && usbSnapshot?.verified === port.value
      note.textContent = ready
        ? toolsLabel('已连接 · 固件 22.02。测量时将重新核对设备。', 'Connected · firmware 22.02. Identity is checked again before measurement.')
        : toolsLabel('发现 USB 设备。请确认仪器空闲，点击连接读取固件。', 'USB detected. Confirm the instrument is idle and connect to read firmware.')
      connect.disabled = !port.value
      connect.textContent = ready ? toolsLabel('重新连接', 'Reconnect') : toolsLabel('连接仪器', 'Connect instrument')
    }
    port.onchange = showConnection
    showConnection()
    group.append(line(toolsLabel('本机 USB', 'Local USB'), port), connect)
  }
  const limits = data?.limits
  if (limits) {
    group.append(el('p', data.port + ' · ' + limits.connection + ' · ' + limits.low + ' – ' +
      limits.high + toolsLabel(' V（参比） · |I| ≤ ', ' V vs. ref. · |I| ≤ ') + currentLimitText(limits.current)))
    if (!data.matched) group.append(el('p', toolsLabel('接线设置对应的设备不可用，请重新选择。', 'Configured device not found. Select the instrument again.')))
  }
  group.append(actions)
}

function tools() {
  const exchange = btn(uiLanguage.label('CHI TXT 交换…（CV、LSV、i–t、EIS）', 'CHI TXT exchange… (CV, LSV, i–t, EIS)'), exportChiCvDialog)
  exchange.disabled = !chiExchangeAvailable()
  exchange.title = uiLanguage.label(
    '单选一条原始记录。支持完整原厂双列及已结束的 VoltLab 样品 USB 主电流双列，其他 CV 和限定 IMP 需配套模板。',
    'Select one original trace. Eligible CHI and finished or stopped VoltLab sample USB records export the primary current directly. Other CV and supported IMP require a matching template.')
  dialog(uiLanguage.label('设置', 'Settings'), [
    btn('界面语言 / Navigation language…', uiLanguage.settings),
    btn(uiLanguage.label('记录与恢复设置…', 'Record and recovery settings…'), recordRetentionSettings),
    btn(uiLanguage.label('默认导出格式…', 'Default export formats…'), exportPreferenceSettings),
    btn(uiLanguage.label('图形与坐标轴', 'Figure and axes'), () => {
      $('box').close()
      panel(true)
    }),
    btn(uiLanguage.label('批量转换 BIN…', 'Batch BIN conversion…'), convertBin),
    exchange,
    btn(uiLanguage.label('恢复中断的实验…', 'Recover interrupted experiment…'), recoveryDialog),
    btn(uiLanguage.label('查看原厂设置…', 'View CHI settings…'), inspectPreferences),
    btn(uiLanguage.label('使用帮助与公式试算　F1', 'Help and calculations　F1'), () => helpDesk.open('start')),
  ])
}
