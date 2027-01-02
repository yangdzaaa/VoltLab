'use strict'

let groups,
  methods,
  defs,
  codes,
  choices,
  labelsByMethod,
  resistorChecks,
  benchLimits,
  tech = 'cv',
  queue = [],
  edit = -1,
  files = [],
  view = 'wave',
  revision = 0,
  timer,
  watching = false
const code = (k) => codes[k] || k.toUpperCase()
// Auto names are workspace-local, method-specific and fixed into the actual
// plan before acquisition. Hand-entered names are never advanced automatically.
let suggestedPlanName = 'CV-1'
function nextPlanName(k = tech, extra = []) {
  const prefix = code(k), names = new Set()
  for (const r of [...queue, ...extra]) if (r.tech === k) names.add(r.name)
  for (const item of files) if (item[4] === prefix) {
    const sample = item.at(-1)?.sample
    names.add(sample || String(item[0]).split(' · ')[0].replace(/\.(bin|txt|csv|vlt|vlrx)$/i, ''))
  }
  let n = 1
  while (names.has(prefix + '-' + n) || names.has(prefix + '_' + String(n).padStart(2, '0'))) n++
  return prefix + '-' + n
}
function isAutomaticPlanName() {
  return edit < 0 && (!$('name').value.trim() || $('name').value === suggestedPlanName)
}
function setPlanName(name, automatic = false) {
  $('name').value = name
  suggestedPlanName = automatic ? name : null
}
function refreshPlanName() {
  if (isAutomaticPlanName()) setPlanName(nextPlanName(), true)
  return $('name').value.trim()
}
const ref = () => Object.fromEntries(['kind', 'offset', 'ph', 'temp'].map((k) => [k, $(k).value]))
// Analysis conditions must not silently replace a saved experimental draft.
const planConditions = () => {
  const p =
    typeof conditionScope === 'undefined' ? { ref: ref(), area: $('area').value } : conditionScope.plan()
  return { ref: { ...p.ref }, area: p.area }
}
const fields = () => Object.fromEntries(new FormData($('form')))
const row = () => ({
  version: 2,
  ...(macroOrigin ? { macro: macroOrigin } : {}),
  ...(legacyFields ? { legacyFields } : {}),
  name: refreshPlanName(),
  ...planConditions(),
  tech,
  basis: currentBasis,
  ...(currentMethod(tech) ? { currentBasis: currentEntryBasis } : {}),
  fields: fields(),
})
function reflayout() {
  const k = $('kind').value
  $('manual').hidden = !['total', 'she'].includes(k)
  $('temp').disabled = $('ph').disabled = k === 'total'
  refreshReferenceLabels()
}
function refreshReferenceLabels() {
  const k = $('kind').value
  const unknown = $('kind').querySelector('option[value=""]')
  if (unknown) unknown.textContent = planLabel('未指定参比', 'Reference unspecified')
  $('ph').title = !k ? planLabel('可选记录 pH；未指定参比时不换算 RHE', 'Optional pH; RHE conversion is unavailable without a specified reference') : 'pH'
  $('temp').title = !k ? planLabel('可选记录温度；未指定参比时不换算 RHE', 'Optional temperature; RHE conversion is unavailable without a specified reference') : planLabel('温度 / °C', 'Temperature / °C')
  $('offset').title = k === 'total' ? planLabel('RHE 减原始电位，已含 pH 项', 'RHE minus raw potential, including the pH term') : planLabel('参比相对 SHE 的电位，尚未加 pH 项', 'Reference potential versus SHE, excluding the pH term')
}
function method(k, values = {}, entryBasis = null) {
  // Keep an explicit unknown-reference option; blank pH/temperature may
  // also be saved with a selected electrode type.
  if (!$('kind').querySelector('option[value=""]')) $('kind').append(new Option(planLabel('未指定参比', 'Reference unspecified'), ''))
  tech = k
  $('benchStart').hidden = false
  const [title, keys] = methods[k]
  text('caption', code(k) + '　' + uiLanguage.methodName(k, title))
  const fresh = !Object.keys(values).length
  const area = Number(planConditions().area)
  currentEntryBasis = currentMethod(k)
    ? entryBasis || (fresh && Number.isFinite(area) && area > 0 ? 'density' : 'absolute')
    : 'absolute'
  $('inputs').replaceChildren()
  for (const key of keys) {
    const label = fieldName(k, key),
      initial = k === 'cp' && fresh && ['current', 'anodic'].includes(key)
        ? String((key === 'current' ? -1 : 1) * Math.abs(Number(defs[key][1])))
        : defs[key][1]
    const presets =
      k === 'ftacv'
        ? {
            total: [8192, 16384, 32768, 65536],
            points: [4, 8, 16, 32, 64, 128, 256],
            segments: [1, 2],
          }
        : {}
    if (key === 'sens') presets.sens = Array.from({ length: 12 }, (_, i) => '1e-' + (i + 1))
    const value =
      fresh && currentEntryBasis === 'density'
        ? currentDefault(key, initial, area)
        : (values[key] ?? initial)
    const options = presets[key]
      ? presets[key].map((n) => {
          if (key !== 'sens') return [String(n), String(n)]
          const exponent = n.slice(3).replace(/\d/g, d => '⁰¹²³⁴⁵⁶⁷⁸⁹'[d])
          return [Number(value) === Number(n) ? String(value) : n, '1 × 10⁻' + exponent]
        })
      : choices[key]
    const node = options ? select(planChoices(options, k, key, value)) : el('input', '')
    node.name = key
    if (presets[key] && !options.some(([v]) => v === String(value))) {
      const matching = options.find(([v]) => Number(v) === Number(value))
      if (k === 'eis' && key === 'sens' && /[,，]/.test(value)) {
        node.add(new Option(planLabel('分频段设置', 'By frequency band'), value))
      } else
      node.add(new Option(matching ? String(value) : value + planLabel(' · 待核对', ' · Review required'), value))
    }
    node.value = value
    node.id = 'field_' + key
    const wrap = line(label, node)
    wrap.firstChild.htmlFor = node.id
    if (k === 'eis' && key === 'ppd') {
      const bands = btn('', () => editFrequencyBands())
      bands.id = 'editFrequencyBands'
      bands.className = 'editSteps'
      wrap.append(bands)
    }
    if (['steps', 'currents', 'sequence'].includes(key)) {
      const change = btn('', () => editSequence(key))
      change.className = 'editSteps'
      wrap.append(change)
      wrap.classList.add('hasSteps')
      node.className = 'sequenceValue'
    }
    $('inputs').append(wrap)
  }
  desk.groupInputs(keys, values)
  if (k === 'be') {
    const automatic = $('field_auto')
    const manual = $('field_sens').parentElement
    // Preserve the fixed setting in FormData for switching back to manual.
    const sync = () => {
      manual.hidden = automatic.value === 'on'
    }
    automatic.addEventListener('change', sync)
    sync()
  }
  // The confirmation applies only to the experimental draft, not to the
  // condition strip when it is displaying selected analysis data.
  const remember = btn('', rememberCurrentPlanConditions)
  remember.id = 'rememberPlanConditions'
  const rememberStatus = el('small', '')
  rememberStatus.id = 'confirmedPlanStatus'
  const confirmation = line('', remember)
  confirmation.classList.add('planMemory')
  $('inputs').append(confirmation, rememberStatus)
  syncConfirmedPlanConditions()
  if (['it', 'be'].includes(k)) {
    const cutoff = $('field_charge')
    const note = el('small', '')
    note.className = 'cutoffNote'
    cutoff.parentElement.after(note)
  }
  if (currentMethod(k)) {
    const units = select([
      ['absolute', 'mA'],
      ['density', 'mA cm⁻²'],
    ])
    units.id = 'currentBasis'
    units.value = currentEntryBasis
    const unitLine = line('', units)
    units.onchange = changeCurrentScale
    const note = el('small', '')
    note.id = 'currentBasisNote'
    $('inputs').prepend(unitLine, note)
  }
  $('methods').replaceChildren()
  const quick = ['cv', 'lsv', 'it', 'ca', 'eis', 'ocp', 'cp']
  if (!quick.includes(k)) quick[6] = k
  for (const key of quick) {
    const button = btn('', () => pick(key))
    button.append(el('b', code(key)))
    button.dataset.methodKey = key
    button.title = uiLanguage.methodName(key, methods[key][0])
    if (key === k) button.className = 'selected'
    $('methods').append(button)
  }
  const more = btn(uiLanguage.label('更多', 'More'), catalog)
  more.id = 'methodMore'
  $('methods').append(more)
  refreshPlanningLabels({ includeSequence: false })
}
function catalog() {
  desk.catalog()
}
function pick(k) {
  if (pendingScale) return
  rememberPlan()
  const draft = drafts.get(k)
  legacyFields = null
  macroOrigin = null
  edit = -1
  planDetails = 'full'
  if (draft) applySettings(draft, 'wave')
  method(k, draft?.fields, draft?.currentBasis)
  // Fresh values default to RHE only if all relevant fields are present.
  // Preserve the tag of a saved draft, even if its reference is incomplete.
  setBasis(draft?.basis || (canUseRhe(planConditions().ref) ? 'rhe' : 'raw'))
  text('enqueue', planLabel('加入序列', 'Add to sequence'))
  if (draft && !draft.automaticName && draft.name) setPlanName(draft.name)
  else setPlanName(nextPlanName(k), true)
  switchView('wave')
}
