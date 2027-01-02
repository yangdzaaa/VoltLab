'use strict'
const steptableLabel = (zh, en) => typeof planLabel === 'function' ? planLabel(zh, en) : zh

// Work on a copy until Apply. A pasted block replaces exactly its rectangle.
function editSequence(key) {
  const input = $('field_' + key)
  const mixed = key === 'sequence'
  const currents = key === 'currents'
  const currentUnit = currentEntryBasis === 'density' ? 'mA cm⁻²' : 'mA'
  const cols = mixed
    ? [steptableLabel('起点 V', 'Start V'), steptableLabel('终点 V', 'End V'), steptableLabel('扫速 mV/s', 'Scan rate mV/s'), steptableLabel('阶跃 V', 'Step V'), steptableLabel('时长 s', 'Duration s')]
    : [currents ? steptableLabel('电流 ', 'Current ') + currentUnit : steptableLabel('电位 V', 'Potential V'), steptableLabel('时长 s', 'Duration s')]
  const limit = mixed ? 6 : 12
  const initial = input.value
    .replaceAll('，', ',')
    .replaceAll('：', ':')
    .split(',')
    .map((s) => {
      const values = s.split(':')
      return cols.map((_, j) => (j === cols.length - 1 ? values.slice(j).join(':') : (values[j] ?? '')))
    })
  if (initial.length > limit) throw Error(steptableLabel('最多 ' + limit + ' 行，请先检查分步表文本', 'Maximum ' + limit + ' rows; check the step table text.'))
  const context = row()
  const table = el('table', '')
  table.className = 'stepEditor'
  const header = table.createTHead().insertRow()
  for (const title of [steptableLabel('序号', 'No.'), ...cols, steptableLabel('行操作', 'Actions')]) header.append(el('th', title))
  const body = table.createTBody()
  const pane = el('div', '')
  pane.className = 'stepPane' + (mixed ? ' mixed' : '')
  pane.append(table)
  const report = el('div', '')
  report.className = 'stepEstimate'
  report.setAttribute('aria-live', 'polite')
  const count = el('small', '')
  const note = el('p', '')
  note.className = 'stepNotice'
  note.setAttribute('role', 'status')
  let tick = 0,
    wait,
    checked = ''
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i
  const clean = (s) => s.trim().replaceAll('−', '-')
  const valid = (s) => number.test(s) && Number.isFinite(Number(s))
  function rows() {
    return Array.from(body.rows, (r) => Array.from(r.querySelectorAll('input'), (f) => clean(f.value)))
  }
  function compact(values) {
    return values.map((v) => v.join(':')).join(',')
  }
  function check() {
    const serial = ++tick
    clearTimeout(wait)
    checked = ''
    apply.disabled = true
    text('feedback', '')
    note.textContent = ''
    report.classList.remove('error')
    const values = rows()
    let issue = ''
    values.forEach((r, i) =>
      r.forEach((s, j) => {
        const ok = valid(s)
        body.rows[i].cells[j + 1].firstChild.setAttribute('aria-invalid', String(!ok))
        if (!ok && !issue) issue = steptableLabel('请在第 ' + (i + 1) + ' 行填写有效的' + cols[j].split(' ')[0], 'Enter a valid value in row ' + (i + 1) + ', column ' + cols[j])
      }),
    )
    if (issue) {
      report.textContent = issue
      report.classList.add('error')
      return
    }
    report.textContent = steptableLabel('核对时序…', 'Checking timing…')
    const value = compact(values)
    wait = setTimeout(async () => {
      try {
        const d = await api('guideSetting', { ...context, fields: { ...context.fields, [key]: value } })
        if (serial !== tick || !report.isConnected) return
        const info = [d.note, time(d.duration)]
        if (d.samples != null) info.push(d.samples.toLocaleString('zh-CN') + steptableLabel(' 点', ' points'))
        const clock = d.recording.find(([k]) => k === '预计间隔')
        if (clock) info.push(steptableLabel('每 ' + clock[1] + ' 记录', 'Record every ' + clock[1]))
        report.replaceChildren(el('strong', info.join('　·　')))
        for (const w of d.warnings) report.append(el('span', w))
        checked = value
        apply.disabled = false
      } catch (e) {
        if (serial !== tick || !report.isConnected) return
        report.textContent = e.message
        report.classList.add('error')
      }
    }, 100)
  }
  function paste(event, i, j) {
    const pasted = event.clipboardData?.getData('text/plain') || ''
    if (!/[\t\n\r,，]/.test(pasted)) return
    event.preventDefault()
    const fail = (reason) => {
      note.textContent = ''
      text('feedback', steptableLabel('未粘贴。', 'Not pasted. ') + reason)
    }
    if (pasted.length > 16000) return fail(steptableLabel('请只复制所需的数字区域', 'Copy only the required numeric region'))
    const lines = pasted.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n')
    if (i + lines.length > limit) return fail(steptableLabel('从当前行开始最多可放 ' + (limit - i) + ' 行', 'Up to ' + (limit - i) + ' rows starting from this row'))
    const block = lines.map((s) => s.split(/[\t,，]/).map(clean))
    if (block.some((r) => r.length !== block[0].length || j + r.length > cols.length))
      return fail(steptableLabel('列数不一致或超出表格，请从对应列开始', 'Column counts differ or exceed the table; start from the matching column.'))
    if (!block.flat().every(valid)) return fail(steptableLabel('只支持数值，请检查表头、空格和缺失项', 'Only numeric values are supported; check headers, spaces and missing entries.'))
    const all = rows()
    block.forEach((r, k) => {
      if (i + k === all.length) all.push(cols.map(() => ''))
      r.forEach((s, c) => (all[i + k][j + c] = s))
    })
    paint(all, i, j)
    note.textContent = steptableLabel('已填入第 ' + (i + 1) + ' 至 ' + (i + block.length) + ' 行，其他单元格保留', 'Filled rows ' + (i + 1) + '–' + (i + block.length) + '; other cells unchanged')
  }
  function move(i, to) {
    const all = rows()
    all.splice(to, 0, all.splice(i, 1)[0])
    paint(all, to)
  }
  function paint(values, focus = -1, column = 0) {
    body.replaceChildren()
    count.textContent = steptableLabel(values.length + ' / ' + limit + ' 行', values.length + ' / ' + limit + ' rows')
    add.disabled = values.length >= limit
    values.forEach((rowValues, i) => {
      const r = body.insertRow()
      r.insertCell().textContent = i + 1
      rowValues.forEach((v, j) => {
        const f = el('input', '')
        f.value = v
        f.spellcheck = false
        f.autocomplete = 'off'
        f.setAttribute('aria-label', steptableLabel('第 ' + (i + 1) + ' 行 ', 'Row ' + (i + 1) + ' ') + cols[j])
        f.onpaste = (event) => paste(event, i, j)
        f.onkeydown = (event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          const target = i + (event.shiftKey ? -1 : 1)
          body.rows[target]?.cells[j + 1].firstChild.select()
        }
        r.insertCell().append(f)
      })
      const cell = r.insertCell()
      function action(label, title, fn, disabled) {
        const b = btn(label, fn)
        b.disabled = disabled
        b.title = title + steptableLabel('第 ' + (i + 1) + ' 行', ' row ' + (i + 1))
        b.setAttribute('aria-label', b.title)
        cell.append(b)
      }
      action('↑', steptableLabel('上移', 'Move up'), () => move(i, i - 1), !i)
      action('↓', steptableLabel('下移', 'Move down'), () => move(i, i + 1), i === values.length - 1)
      action(
        steptableLabel('复制', 'Copy'),
        steptableLabel('复制', 'Copy'),
        () => {
          const all = rows()
          all.splice(i + 1, 0, [...all[i]])
          paint(all, i + 1)
        },
        add.disabled,
      )
      action(
        steptableLabel('移除', 'Remove'),
        steptableLabel('移除', 'Remove'),
        () => {
          const all = rows()
          all.splice(i, 1)
          paint(all, Math.min(i, all.length - 1))
        },
        values.length === 1,
      )
    })
    check()
    if (focus >= 0) {
      const field = body.rows[focus].cells[column + 1].firstChild
      field.focus()
      field.select()
    }
  }
  const add = btn(steptableLabel('＋ 增加一行', '+ Add row'), () => paint([...rows(), cols.map(() => '')], body.rows.length))
  const apply = btn(steptableLabel('应用分步表', 'Apply step table'), () => {
    if (
      !checked ||
      compact(rows()) !== checked ||
      !input.isConnected ||
      JSON.stringify(row()) !== JSON.stringify(context)
    )
      throw Error(steptableLabel('实验条件已更改，请核对后重新打开分步表', 'Experiment conditions changed; review and reopen the step table.'))
    input.value = checked
    $('box').close()
    schedule(0)
  })
  apply.className = 'primary'
  const actions = el('div', '')
  actions.className = 'stepActions'
  actions.append(
    add,
    count,
    btn(steptableLabel('恢复原表', 'Restore original table'), () => paint(initial)),
    apply,
  )
  const hint = el(
    'p',
    steptableLabel('可从 Excel 或 Origin 复制数字，选中起始格后按 Ctrl + V 粘贴。', 'Copy numbers from Excel or Origin, select the starting cell and press Ctrl + V. ') +
      (mixed ? steptableLabel('起止相同跳过扫描，时长填 0 跳过阶跃。', 'Equal start/end skips the sweep; duration 0 skips the step.') : steptableLabel('回车移到下一行。', 'Press Enter to move to the next row.')),
  )
  const name = mixed ? steptableLabel('扫描与阶跃', 'Sweep and step') : currents ? steptableLabel('多电流阶跃', 'Multi-current steps') : steptableLabel('多电位阶跃', 'Multi-potential steps')
  const basis = currents ? currentUnit : $('basis').value === 'rhe' ? 'V vs. RHE' : steptableLabel('V vs. 参比电极', 'V vs. reference electrode')
  dialog(name + '　·　' + basis, [hint, pane, report, actions, note])
  table.oninput = check
  paint(initial)
}

const sweepLabels = [
  '100 kHz–1 MHz', '10–100 kHz', '1–10 kHz', '100 Hz–1 kHz', '10–100 Hz', '1–10 Hz',
  '0.1–1 Hz', '10–100 mHz', '1–10 mHz', '0.1–1 mHz', '10–100 µHz',
]

function editFrequencyBands() {
  const t = steptableLabel
  const frozen = JSON.stringify(row())
  const source = (key) => $('field_' + key)
  const split = (key, n) => {
    const a = source(key).value.split(/[,，]/).map((s) => s.trim())
    if (a.length === 1) return Array(n).fill(a[0])
    if (a.length !== n) throw Error(fieldName(tech, key) + t('需要一个共用值或 ', ' needs one value or ') + n + t(' 个分段值', ' band values'))
    return a
  }
  const table = el('table', '')
  table.className = 'stepEditor sweepEditor'
  const manual = source('auto').value === 'off'
  const gains = manual ? split('sens', 11) : []
  const choices = Array.from({ length: 12 }, (_, i) => '1e-' + (i + 1))
  const header = table.createTHead().insertRow()
  const titles = [t('频段', 'Band'), t('点数 / 十倍频', 'Points / decade'), t('平均或周期', 'Average or cycles')]
  if (manual) titles.push(t('灵敏度 / A/V', 'Sensitivity / A/V'))
  for (const title of [...titles, t('单位', 'Setting')]) header.append(el('th', title))
  const grid = table.createTBody()
  const pane = el('div', '')
  pane.className = 'stepPane'
  pane.append(table)
  const note = el('p', t('按高频到低频填写。点数填 0 跳过该频段。起止频率仍由实验参数决定。', 'High to low. Set the count to 0 to skip a band. The experiment limits still apply.'))
  const feedback = el('p', '')
  feedback.className = 'stepNotice'
  feedback.setAttribute('role', 'status')
  if (manual) {
    const suggestions = el('datalist', '')
    suggestions.id = 'bandSensitivities'
    for (const v of choices) {
      const option = el('option', '')
      option.value = v
      suggestions.append(option)
    }
    pane.append(suggestions)
    note.append(t(' 灵敏度可选 1e-1 至 1e-12 A/V 的整十倍档。', ' Choose a decade from 1e-1 to 1e-12 A/V.'))
  }
  const original = split('ppd', 11)
  const average = [...split('avgHigh', 3), ...split('avgLow', 3), ...Array.from({ length: 5 }, (_, i) => source('n' + (i + 1)).value)]
  const cells = sweepLabels.map((name, i) => {
    const tr = grid.insertRow()
    tr.insertCell().textContent = name
    const make = (col, value) => {
      const field = el('input', '')
      field.value = value
      field.setAttribute('aria-label', name + ' ' + header.cells[col].textContent)
      field.autocomplete = 'off'
      if (col === 3) field.setAttribute('list', 'bandSensitivities')
      else field.inputMode = col === 1 || i >= 6 ? 'numeric' : 'decimal'
      tr.insertCell().append(field)
      return field
    }
    const count = make(1, original[i])
    const factor = make(2, average[i])
    const fields = [count, factor]
    if (manual) fields.push(make(3, gains[i]))
    tr.insertCell().textContent = i < 3 ? t('FFT 因子', 'FFT factor') : i < 6 ? t('平均设置', 'Average') : t('周期', 'Cycles')
    return fields
  })
  const check = () => {
    let msg = ''
    const valid = (field, lo, hi, integer) => {
      const s = field.value.trim()
      const v = Number(s)
      const ok = /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && v >= lo && v <= hi && (!integer || Number.isInteger(v))
      field.setAttribute('aria-invalid', String(!ok))
      if (!ok && !msg) msg = field.getAttribute('aria-label') + '　' + lo + '–' + hi + (integer ? t('，整数', ', integer') : '')
    }
    cells.forEach(([count, average, gain], i) => {
      valid(count, 0, 100, true)
      valid(average, i < 3 ? 0.1 : 1, i < 3 ? 4 : i < 6 ? 256 : i === 10 ? 4 : 25, i >= 6)
      if (gain) {
        const s = gain.value.trim()
        const ok = /^[+]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s) && choices.some((v) => Number(v) === Number(s))
        gain.setAttribute('aria-invalid', String(!ok))
        if (!ok && !msg) msg = gain.getAttribute('aria-label') + t('　请选择整十倍档', '  Choose a decade')
      }
      grid.rows[i].classList.toggle('skipBand', Number(count.value) === 0)
    })
    if (!msg && !cells.some(([v]) => Number(v.value) > 0)) msg = t('请保留至少一个扫频频段', 'Keep at least one active band')
    feedback.textContent = msg
    apply.disabled = !!msg
    return !msg
  }
  const packed = (values, scalar) => {
    const a = values.map((v) => v.value.trim())
    return scalar && a.every((v) => v === a[0]) ? a[0] : a.join(',')
  }
  const apply = btn(t('应用频段设置', 'Apply bands'), () => {
    if (!check()) return
    if (tech !== 'eis' || JSON.stringify(row()) !== frozen) throw Error(t('实验参数已变动，请重新打开分频段设置', 'Reopen the band editor after changing the experiment'))
    source('ppd').value = packed(cells.map(([v]) => v), true)
    if (manual) {
      const field = source('sens')
      const gain = packed(cells.map((r) => r[2]), true)
      if (field.tagName === 'SELECT' && !Array.from(field.options).some(o => o.value === gain)) {
        const match = Array.from(field.options).find(o => Number(o.value) === Number(gain))
        field.add(new Option(match?.textContent || t('分频段设置', 'By frequency band'), gain))
      }
      field.value = gain
    }
    const values = cells.map(([, v]) => v)
    source('avgHigh').value = packed(values.slice(0, 3), true)
    source('avgLow').value = packed(values.slice(3, 6), Number.isInteger(Number(values[3].value)))
    values.slice(6).forEach((v, i) => { source('n' + (i + 1)).value = v.value.trim() })
    $('box').close()
    refreshPlanningLabels({ includeSequence: false })
    schedule(0)
  })
  apply.className = 'primary'
  table.oninput = check
  table.onpaste = (event) => {
    const raw = event.clipboardData.getData('text/plain').trimEnd()
    if (!/[\t\r\n]/.test(raw)) return
    event.preventDefault()
    const td = event.target.closest('td')
    if (!td || !grid.contains(td)) return
    const top = td.parentElement.sectionRowIndex
    const col = td.cellIndex - 1
    const rows = raw.split(/\r?\n/).map((s) => s.split('\t'))
    if (col < 0 || top + rows.length > 11 || rows.some((r) => r.length + col > cells[0].length || r.length !== rows[0].length)) {
      feedback.textContent = t('超出表格或列数不一致，没有粘贴。', 'Block outside the table or rows have different widths. Nothing pasted.')
      return
    }
    rows.forEach((r, i) => r.forEach((v, j) => { cells[top + i][col + j].value = v.trim() }))
    check()
  }
  const actions = el('div', '')
  actions.className = 'stepActions'
  actions.append(btn(t('取消', 'Cancel'), () => $('box').close()), apply)
  dialog(t('分频段设置', 'Frequency bands') + '　' + source('high').value + ' → ' + source('low').value + ' Hz', [note, pane, feedback, actions])
  check()
}
