'use strict'
// Read actual UI scripts and feed the sample controller's real plan offer into
// the ordinary button, review dialog and start callback. No device I/O.
const fs = require('fs'), vm = require('vm'), assert = require('assert/strict')
const [ui, file] = process.argv.slice(2)
// Default fixture mirrors the independent sample driver's review contract.
// Pass a generated real Api response file to verify the bridge contract too.
const draft = {name:'sample',tech:'it',basis:'rhe',fields:{ei:'0.55',duration:'1.2',dt:'0.1',charge:'',qt:'0',sens:'0.001',scales:'1',aux:'off'},area:'0.25',ref:{kind:'total',offset:'0.3'}}
const data = file ? JSON.parse(fs.readFileSync(file, 'utf8')) : {
  draft,
  offer:{token:'test-token',row:draft,raw:{...draft.fields,ei:'0.25'},scope:'sample',
    program:{method:'i-t',interval:0.10000000149011612,points:12,hardwareVerified:false,
      sampleEnvelope:{maxCurrentA:.001,minPotentialV:-.5,maxPotentialV:.8,connection:'synthetic sample terminal contract, not hardware'}},
    coordinateAudit:{sourcePotentialBasis:'rhe',sourceCurrentBasis:'absolute',referenceOffsetV:.3}}
}
const html = fs.readFileSync(ui + '/index.html', 'utf8')
for (const id of ['sampleEntry', 'samplePlanStatus', 'runPlanSample', 'fixtureEntry', 'runPlanBench', 'benchStart'])
  assert.match(html, new RegExp('id="' + id + '"'))
assert.match(html, /id="runPlanSample"[^>]+hidden disabled/)
const main = fs.readFileSync(ui + '/scripts/main.js', 'utf8')
assert.match(main, /bind\('runPlanSample', plannedSampleDialog\)/)
assert.match(main, /bind\('runPlanBench', plannedInstrumentDialog\)/)
class Node {
  constructor(tag, text='') { this.tag=tag; this.textContent=text; this.children=[]; this.isConnected=true; this.checked=false; this.disabled=false; this.hidden=false; this.options=[]; this.value=''; this.classList={toggle(){}} }
  append(...nodes) {this.children.push(...nodes)}
  replaceChildren(...nodes) {this.children=nodes}
  add(node) {this.options.push(node)}
  set selectedIndex(i) {this.value=this.options[i].value}
  all() {return [this,...this.children.flatMap(n=>n.all())]}
  get content() {return this.all().map(n=>n.textContent).join('\n')}
  close(){this.open=false}
  showModal(){this.open=true}
}
const nodes = new Map()
const byId = id => {if(!nodes.has(id))nodes.set(id,new Node(id));return nodes.get(id)}
const fixture=['internal-resistor-only','external-we1-only']
const calls=[]
let scopes=fixture, english=false, failure=false, presented
const ctx=vm.createContext({
  document:{getElementById:byId,createElement:t=>new Node(t),createTextNode:t=>new Node('text',t)},
  Option:class {constructor(label,value){this.textContent=label;this.value=value}},
  uiLanguage:{label:(zh,en)=>english?en:zh}, row:()=>data.draft,
  tech:'it', queue:[], playing:false, watching:false, pendingScale:false, view:'wave', files:[], defs:{},
  payload:()=>({}),paper:()=>({}), signalInput:{present:async reply=>{presented=reply}},
  window:{pywebview:{api:{call:async (cmd,p)=>{
    calls.push([cmd,p])
    if(cmd==='sampleConnection')return {ok:true,value:false}
    if(cmd==='ports')return {ok:true,value:['synthetic ports',[]]}
    if(cmd==='resistorIdleRecovery')return {ok:true,value:false}
    if(cmd==='instrumentSampleStatus')return {ok:true,value:{supported:p.method!=='unknown',configured:scopes.includes('sample')}}
    if(cmd==='instrumentPlanTargets')return {ok:true,value:scopes}
    if(cmd==='instrumentPlanReview')return {ok:true,value:data.offer}
    if(cmd==='instrumentInfo')return {ok:true,value:{ports:['COM8','COM9'],blockedPorts:['COM9']}}
    if(cmd==='instrumentPlanStart')return failure?{ok:false,error:'synthetic error'}:{ok:true,value:{record:'synthetic'}}
    throw Error(cmd)
  }}}}
})
for (const src of ['/scripts/shell/controls.js','/scripts/workflow/instrument.js','/scripts/workflow/planning.js','/scripts/shell/tools.js'])
  vm.runInContext(fs.readFileSync(ui+src,'utf8'),ctx,{filename:src})
const run=s=>vm.runInContext(s,ctx)
const body=()=>byId('body')
const start=()=>body().all().find(n=>n.tag==='button'&&n.textContent==='Start sample measurement')
const check=()=>body().all().find(n=>n.type==='checkbox')
const normalized=x=>JSON.parse(JSON.stringify(x))
;(async()=>{
  const pulse = run("(()=>{const box=el('div','');showSamplePulse(box,{method:'NPV',integrationUS:510,correctedWindowUS:510},{ei:0,ef:1,sens:1e-5,si:1,width:0.01,sample:0.00051,period:0.1});return box.content})()")
  assert.match(pulse,/实际积分窗 510 µs · 255 次转换/)
  assert.match(pulse,/四字节模式/)
  assert.doesNotMatch(pulse,/undefined/)
  const clock = run("(()=>{const box=el('div','');showCurrentProgram(box,{method:'ISTEP',levels:[],interval:2,intervalFactor:2,voltagePoints:100000},{el:'-.1',eh:'.1',dt:'1'});return box.content})()")
  assert.match(clock,/输入间隔 1 s × 2，实际采样间隔 2 s/)
  assert.match(clock,/ · 2 s · 实测电位 100000 点/)
  await run('refreshSampleEntry()')
  assert.equal(byId('runPlanSample').hidden,false)
  assert.match(byId('samplePlanStatus').textContent,/首次测量.*USB/)
  assert.doesNotMatch(html,/id="sampleConnection"/)
  assert.deepEqual(calls.map(x=>x[0]),['instrumentSampleStatus'])
  const preview = run("planAcquisitionInfo({samplePlan:{matches:true,points:12},routes:[],method:'i-t',fieldCount:4})")
  assert.equal(preview,null, 'A valid sample has no diagnostic or approval notice')
  const rejected = run("planAcquisitionInfo({samplePlan:{matches:false,reason:'不支持静置'},routes:[],method:'CV',fieldCount:4})")
  assert.match(rejected.content,/不支持静置/)
  await run("tech='unknown'; refreshSampleEntry()")
  assert.equal(byId('runPlanSample').hidden,true)
  assert.match(byId('samplePlanStatus').textContent,/不支持此方法/)
  await run("tech='cv'; refreshSampleEntry()")
  assert.equal(byId('runPlanSample').disabled,false)
  assert.match(byId('samplePlanStatus').textContent,/USB/)
  run("tech='it'")
  scopes=[...fixture,'sample']; english=true
  await run('refreshSampleEntry()')
  assert.equal(byId('runPlanSample').hidden,false)
  assert.equal(byId('sampleQueue').disabled,true)
  assert.equal(byId('samplePlanStatus').textContent,'')
  assert.ok(calls.every(x=>x[0]==='instrumentSampleStatus'))
  await run('plannedInstrumentDialog()')
  assert.match(body().content,/dummy cell/)
  assert.doesNotMatch(body().content,/Sample measurement/)
  assert.equal(calls.filter(x=>x[0]==='instrumentPlanReview').length,0)
  const beforeSample=calls.length
  await run('plannedSampleDialog()')
  assert.deepEqual(calls.slice(beforeSample).map(x=>x[0]),['instrumentSampleStatus','instrumentPlanReview','instrumentInfo'])
  assert.equal(byId('title').textContent,'Confirm measurement')
  assert.doesNotMatch(body().content,/verified hardware result|software review/)
  assert.match(body().content,/Current limit/)
  assert.match(body().content,/12 points/)
  assert.match(body().content,/synthetic sample terminal contract, not hardware/)
  assert.match(body().content,/0\.25/)
  assert.doesNotMatch(body().content,/WE1/)
  assert.equal(start().disabled,true)
  const port=body().all().find(n=>n.tag==='select')
  assert.equal(port.value,'COM8'); assert(!port.options.some(n=>n.value==='COM9'))
  check().checked=true;check().onchange()
  assert.equal(start().disabled,false)
  failure=true
  start().onclick()
  await new Promise(r=>setImmediate(r))
  assert.equal(byId('feedback').textContent,'synthetic error')
  check().checked=false;check().onchange()
  check().checked=true;check().onchange()
  assert.equal(start().disabled,true)
  start().onclick()
  await new Promise(r=>setImmediate(r))
  assert.deepEqual(normalized(calls.filter(x=>x[0]==='instrumentPlanStart').map(x=>x[1])),[{
    token:data.offer.token,port:'COM8',confirmed:true,paper:{},scope:'sample',
    acceptNativeFrequencyGrid:false,acceptAlertOnly:false,acceptRdeDisconnected:false
  }])
  assert.deepEqual(normalized(calls.filter(x=>x[0]==='instrumentPlanReview').map(x=>x[1])),[{row:data.draft,scope:'sample'}])
  // A sample-only backend must not be silently selected from a test fixture button.
  scopes=['sample']
  await assert.rejects(run('plannedInstrumentDialog()'),/No checked acquisition entry/)
  failure=false
  await run('plannedSampleDialog()')
  check().checked=true;check().onchange();start().onclick()
  await new Promise(r=>setImmediate(r))
  assert.equal(presented.record,'synthetic')
  scopes=fixture
  await run('plannedSampleDialog()')
  assert.deepEqual(normalized(calls.at(-1)),['sampleConnection',{}])
  assert.equal(calls.filter(x=>x[0]==='instrumentPlanReview').length,2)
  assert.ok(!calls.some(x=>x[0]==='resistorIdleRecovery'))
  const beforePorts=calls.length
  await run('ports()')
  assert.deepEqual(calls.slice(beforePorts).map(x=>x[0]),['ports'])
  const recovery=body().all().find(n=>n.tag==='button'&&/Restore idle with passive resistor/.test(n.textContent))
  assert.ok(recovery)
  await recovery.onclick()
  assert.deepEqual(normalized(calls.at(-1)),['resistorIdleRecovery',{}])
  console.log('sample-entry UI: PASS')
})().catch(e=>{console.error(e);process.exitCode=1})
