'use strict'

async function init() {
  ;[groups, methods, defs, codes, choices, labelsByMethod, resistorChecks, benchLimits] = await api('catalog')
  await uiLanguage.load()
  $('limit').oninput = () => {
    text('pct', $('limit').value + '%')
    schedule(90)
  }
  bind('ports', instrumentMenu)
  bind('offlineBlocks', () => signalInput.open())
  bind('offlineTests', receiveTests)
  $('helpWindow').addEventListener('click', event => {
    if (event.target.closest('#demo')) $('helpWindow').close()
  }, true)
  bind('sequenceHeading', () => expandSequence($('sequenceRows').hidden))
  $('stationTools').addEventListener('click', event => {
    if (event.target.closest('section button')) $('stationTools').close()
  }, true)
  bind('benchStart', instrumentDialog)
  bind('runPlanBench', plannedInstrumentDialog)
  bind('runPlanSample', plannedSampleDialog)
  bind('sampleQueue', () => {
    assertPlanReady()
    return deviceQueue.open(null, true)
  })
  bind('showWave', () => {
    const button = $('showWave')
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'))
    schedule(0)
  })
  bind('trySignal', () => signalInput.open(code(tech)))
  bind('more', tools)
  bind('wave', () => switchView('wave'))
  bind('curve', () => switchView('curve'))
  setupLibrary()
  bind('series', series)
  bind('importMacro', () => { if (!playing && !pendingScale) return importMacro() })
  bind('save', async () => status(await api('savequeue', queue)))
  bind('load', async () => {
    if (queue.length && !confirm('替换当前实验序列？')) return
    const rows = await api('load')
    if (rows) {
      await replace(rows)
      switchView('wave')
      $('queue').querySelector('td button')?.click()
    }
  })
  bind('open', () => importFiles())
  bind('watch', folderMonitor.toggle)
  bind('watchLog', folderMonitor.show)
  bind('clear', async () => {
    await stop()
    await api('clear')
    projectMenu.cleared()
    hand.clear()
    chartNotes.clear()
    associate(null)
    $('styleForm').elements.namedItem('series').value = ''
    $('options').reset()
    mode('raw')
    drawFiles([], [], [])
  })
  $('plot').addEventListener('load', refreshStageFigureButtons)
  bind('preferredExport', () =>
    playing && signalInput.active ? stageFigureDialog() : preferredExport(),
  )
  for (const k of ['xlsx', 'png', 'svg', 'pdf'])
    bind(k, async () =>
      playing && signalInput.active ? exportVisibleStage(k) : status(await api(k, payload())),
    )
  $('strip').oninput = () => {
    associate(null)
    reflayout()
    if (view === 'wave') syncConfirmedPlanConditions()
    schedule()
  }
  $('form').oninput = (e) => {
    if (e.target.id === 'name') suggestedPlanName = null
    if (e.target.id !== 'basis') view === 'wave' ? schedule() : switchView('wave')
  }
  $('form').onsubmit = (e) => {
    e.preventDefault()
    guard(submit)
  }
  $('options').onsubmit = (e) => e.preventDefault()
  $('options').oninput = () => (view === 'curve' ? schedule() : switchView('curve'))
  $('basis').onchange = changeScale
  bind('detail', () => {
    planDetails = planDetails === 'full' ? 'zoom' : 'full'
    schedule(0)
  })
  await appearanceUI.attach()
  hand.attach()
  setupEditor()
  setupStudio()
  desk.attach()
  helpDesk.attach()
  batches.attach()
  circuits.attach()
  quant.attach()
  mode('raw')
  await prepareConfirmedPlan()
  method('cv')
  table([], [])
  await projectMenu.start()
  if (!inHistoryAnalysis()) {
    void refreshInstrument()
    window.addEventListener('focus', () => void refreshInstrument())
    setInterval(() => {
      if (!document.hidden && !playing && !$('box').open) void refreshInstrument()
    }, 6000)
  }
  setInterval(() => guard(tick), 1800)
}
window.addEventListener('pywebviewready', () => guard(init))

