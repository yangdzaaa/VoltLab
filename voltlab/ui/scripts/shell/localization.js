'use strict'

// Presentation-only translation. Static markup opts in explicitly with
// data-ui-* English labels; dynamic controls select a known text pair.
// Never translate arbitrary DOM, sample names or scientific data values.
const uiLanguage = (() => {
  const preview = 'en-navigation-preview'
  const controls = {
    project: ['项目', 'Project', '项目 · 新建、打开或保存整个工作区', 'New, open or save a project'],
    wave: ['实验设计', 'Experiment', '实验设计  Alt+1', 'Experiment design  Alt+1'],
    curve: ['数据分析', 'Analysis', '数据分析  Alt+2', 'Data analysis  Alt+2'],
    open: ['导入数据', 'Import', '导入数据  Ctrl+O', 'Import data  Ctrl+O'],
    load: ['打开方案', 'Open plan'],
    archive: ['历史记录', 'History'],
    quant: ['定量分析', 'Quantitation'],
    circuits: ['等效电路', 'Circuits'],
    cvSim: ['CV 模拟', 'CV simulation'],
    more: ['设置', 'Settings'],
    projectNew: ['新建项目', 'New project'],
    projectOpen: ['打开文件…', 'Open file…'],
    projectSave: ['项目另存为…', 'Save project as…'],
    dataHeading: ['数据与通道', 'Data & channels'],
    compareConditions: ['条件对照', 'Conditions'],
    clear: ['清空', 'Clear'],
    same: ['叠加同类', 'Overlay'],
    single: ['只看首条', 'First only'],
    panelsOpen: ['并排比较', 'Compare'],
    batchFiles: ['批量分析所选数据', 'Batch analysis'],
    reuseTrial: ['用原方案调参', 'Reuse plan'],
    experimentHeading: ['实验设置', 'Experiment settings'],
    all: ['全部方法', 'All methods', '全部实验方法  Ctrl+K', 'All experimental methods  Ctrl+K'],
    series: ['批量设置', 'Batch setup'],
    gridOpen: ['数据表', 'Data table'],
    sequenceHeading: ['实验序列', 'Sequence'],
    batchHistory: ['序列记录', 'Sequence history'],
    importMacro: ['导入宏', 'Import macro'],
    save: ['保存方案', 'Save plan'],
    matchQueue: ['配对回放', 'Match playback'],
    resultTab: ['结果', 'Results'],
    paperTab: ['图形设置', 'Figure settings'],
    showValues: ['查看全部', 'View all'],
    preferredExport: ['按设置导出…', 'Export defaults…'],
    bring: ['导入数据…', 'Import data…'],
    demo: ['查看 CV 示例', 'CV examples'],
    helpOpen: ['帮助', 'Help'],
    methodMore: ['更多', 'More'],
  }
  const methodNames = {
    cv: 'Cyclic voltammetry',
    lsv: 'Linear sweep voltammetry',
    scv: 'Staircase voltammetry',
    tafel: 'Tafel scan',
    dpv: 'Differential pulse voltammetry',
    npv: 'Normal pulse voltammetry',
    dnpv: 'Differential normal pulse voltammetry',
    swv: 'Square wave voltammetry',
    acv: 'AC voltammetry',
    shacv: 'Second harmonic AC voltammetry',
    ftacv: 'Fourier transform AC voltammetry',
    hmv: 'Hydrodynamic modulation voltammetry',
    it: 'Amperometric i–t',
    ca: 'Chronoamperometry',
    cc: 'Chronocoulometry',
    be: 'Controlled potential electrolysis',
    dpa: 'Differential pulse amperometry',
    ddpa: 'Double differential pulse amperometry',
    tpa: 'Triple pulse amperometry',
    ipad: 'Integrated pulsed amperometric detection',
    step: 'Multi-potential steps',
    ssf: 'Sweep and step functions',
    eis: 'AC impedance',
    impt: 'Impedance versus time',
    impe: 'Impedance versus potential',
    ocp: 'Open circuit potential',
    ecn: 'Electrochemical noise',
    cp: 'Chronopotentiometry',
    cpcr: 'Current ramp',
    istep: 'Multi-current steps',
    psa: 'Potentiometric stripping analysis',
  }
  const groupNames = {
    '扫描与脉冲': 'Sweep and pulse methods',
    '计时与电解': 'Time and electrolysis',
    '阻抗与噪声': 'Impedance and noise',
    '恒流与溶出': 'Galvanostatic and stripping',
  }

  let current = 'zh-CN'
  const label = (zh, en) => current === preview ? en : zh

  // Capture the Chinese presentation at script evaluation, after the index
  // markup is parsed and before any of the dynamic UI or acquisition starts.
  // The marker is the opt-in: no arbitrary DOM text is inspected. Keep the
  // original and translated pair, so later runtime labels are not overwritten.
  const markedAttributes = ['title', 'placeholder', 'aria-label', 'alt', 'label']
  const staticSelector = ['text', ...markedAttributes].map(key => '[data-ui-' + key + ']').join(',')
  const staticBindings = typeof document === 'undefined' || typeof document.querySelectorAll !== 'function' ? [] :
    Array.from(document.querySelectorAll(staticSelector)).map(node => {
      const bindings = { node, text: null, attrs: [] }
      const translated = node.getAttribute('data-ui-text')
      const part = translated && Array.from(node.childNodes).find(n =>
        n.nodeType === 3 && /[\u3400-\u9fff]/.test(n.nodeValue))
      // An implicit <option> value tracks its text. Never change that value.
      if (part && (node.localName !== 'option' || node.hasAttribute('value')))
        bindings.text = [part.nodeValue.trim(), translated]
      for (const attr of markedAttributes) {
        const en = node.getAttribute('data-ui-' + attr)
        const zh = node.getAttribute(attr)
        if (en != null && zh != null) bindings.attrs.push([attr, zh, en])
      }
      return bindings
    })

  function applyStatic() {
    for (const { node, text, attrs } of staticBindings) {
      if (node.isConnected === false) continue
      if (text) replaceLabel(node, ...text)
      for (const [attr, zh, en] of attrs) {
        if ([zh, en].includes(node.getAttribute(attr))) node.setAttribute(attr, label(zh, en))
      }
    }
  }
  const methodName = (key, zh) => label(zh, methodNames[key] || zh)
  const groupName = (zh) => label(zh, groupNames[zh] || zh)
  function methodSearch(key, zh, originalCode) {
    // Both names remain searchable in either mode. Method code/value is not
    // localized; it continues to be the same CHI-compatible code.
    return [originalCode, zh, methodNames[key], key].filter(Boolean).join(' ')
      .replace(/[\s_-]/g, '').toLowerCase()
  }

  function replaceLabel(node, zh, en) {
    if (!node) return
    // Only direct known text nodes. Leave SVG icons, keyboard shortcuts,
    // nested inputs/options and unrelated runtime text untouched.
    const part = Array.from(node.childNodes).find(n =>
      n.nodeType === 3 && [zh, en].includes(n.nodeValue.trim()))
    if (!part) return
    part.nodeValue = part.nodeValue.replace(part.nodeValue.trim(), label(zh, en))
    if (current === preview) node.setAttribute('lang', 'en')
    else node.removeAttribute('lang')
  }

  function apply() {
    applyStatic()
    for (const [id, [zh, en, tipZh, tipEn]] of Object.entries(controls)) {
      const node = $(id)
      if (!node) continue
      replaceLabel(node, zh, en)
      if (tipZh && [tipZh, tipEn].includes(node.title)) node.title = label(tipZh, tipEn)
      else if ([zh, en].includes(node.title)) node.title = label(zh, en)
    }
    if (typeof view !== 'undefined') {
      const tab = $('analysisTab')
      replaceLabel(tab, '分析', 'Analysis')
      replaceLabel(tab, '实验条件', 'Conditions')
    }
    const notice = $('languagePreview')
    if (notice) notice.hidden = current !== preview
    // Dynamic content remains partially Chinese; keep document lang=zh and
    // mark translated text elements individually.
    // Updating the method heading must not regenerate the form or change draft
    // parameters, units, currentBasis, selected traces, or project state.
    if (typeof methods !== 'undefined') {
      const heading = $('caption')
      if (heading?.textContent && methods[tech]) heading.textContent = code(tech) + '　' + methodName(tech, methods[tech][0])
      const quick = $('methods')
      if (quick) for (const b of quick.querySelectorAll('[data-method-key]')) {
        const key = b.dataset.methodKey
        if (methods[key]) b.title = methodName(key, methods[key][0])
      }
    }
    if (typeof paintInstrument === 'function') paintInstrument(usbSnapshot)
    if (typeof refreshPlanningLabels === 'function') refreshPlanningLabels()
    if (typeof refreshAnalysisLanguage === 'function') refreshAnalysisLanguage()
    if (typeof localizeFileLibrary === 'function') localizeFileLibrary()
    if (typeof refreshLiveLanguage === 'function') refreshLiveLanguage()
  }

  async function load() {
    try {
      const profile = await api('readUiLanguage')
      current = profile.language === preview ? preview : 'zh-CN'
      apply()
      if (profile.warning) status(profile.warning, true)
    } catch {
      // A missing/corrupt preference cannot stop offline experimentation.
      current = 'zh-CN'
      apply()
    }
  }

  async function settings() {
    const profile = await api('readUiLanguage')
    const choice = select([
      ['zh-CN', '简体中文（默认）'],
      [preview, 'English'],
    ])
    choice.value = profile.language
    choice.setAttribute('aria-label', '界面语言 / Interface language')
    const nodes = [
      el('p', '部分仪器提示、分析结果和帮助仍以中文显示。Some instrument messages, analysis results and help are in Chinese.'),
      line('界面语言 / Interface language', choice),
    ]
    if (profile.warning) nodes.push(el('p', profile.warning))
    nodes.push(btn('保存 / Save', async () => {
      const saved = await api('setUiLanguage', { language: choice.value })
      current = saved.language
      apply()
      if (typeof refreshSampleEntry === 'function' && view === 'wave' && !playing && !watching) {
        if (typeof showPlanSurface === 'function') showPlanSurface()
        void refreshSampleEntry()
        schedule(0)
      }
      $('box').close()
      tools()
    }))
    nodes.push(btn('返回 / Back', tools))
    dialog('界面语言 / Interface language', nodes)
  }
  // Keep the supported keys inspectable for coverage tests; no translation
  // functions are exposed to raw scientific data or record serialization.
  return { label, methodName, groupName, methodSearch, apply, load, settings }
})()
