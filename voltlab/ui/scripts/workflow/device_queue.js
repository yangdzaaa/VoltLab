'use strict'
// Foreground only: restarting this window does not resume or authorize a device.
const deviceQueue = (() => {
  const t=(a,b)=>typeof planLabel==='function'?planLabel(a,b):a
  const wiring=s=>s==='sample'?t('样品测量','Sample measurement'):s==='external-we1-only'?t('外接原 WE1 无源模拟电解池','Original external passive WE1 dummy cell'):t('内置 1 kΩ，所有外夹断开','Internal 1 kΩ; all external clips disconnected')
  let run=null, preparing=false
  const auth=a=>({key:a.key,index:a.index,permit:a.permit})
  function check(label){const c=el('input','');c.type='checkbox';return [c,line(label,c)]}
  async function open(parent=null,samples=false){
    if(preparing||run||playing||watching)return
    preparing=true
    try{
      if(parent)return await review({parent:parent.key})
      if(samples){
        if(!queue.length||queue.length>32)throw Error(t('请选择 1–32 项样品实验','Choose 1–32 sample measurements'))
        return await review({title:queue[0].name+' · '+t('样品序列','Sample sequence'),samples:JSON.parse(JSON.stringify(queue))})
      }
      if(!queue.length||queue.length>32)throw Error(t('连续台架需要1–32项方案','Choose 1–32 bench steps'))
      const rows=JSON.parse(JSON.stringify(queue)), selectors=[], nodes=[]
      for(const row of rows){
        if(!['cv','lsv','it','cp','be','eis','impt'].includes(row.tech))throw Error(t('连续台架仅支持已核对的 CV/LSV/i–t/CP/BE/EIS/IMPT','Only reviewed bounded CV/LSV/i–t/CP/BE/EIS/IMPT bench schedules are supported'))
        const scopes=(await api('instrumentPlanTargets',{method:row.tech})).filter(s=>['external-we1-only','internal-resistor-only'].includes(s))
        const menu=select([['',t('选择实际接线','Choose actual wiring')],...scopes.map(s=>[s,wiring(s)])]);selectors.push(menu);nodes.push(line(row.name,menu))
      }
      const found=await api('instrumentInfo',{target:'local'})
      const port=select([['',t('选择本机端口','Choose local port')],...found.ports.filter(p=>!found.blockedPorts?.includes(p)).map(p=>[p,p])])
      const next=btn(t('核对全部步骤，不启动','Review all steps without starting'),async()=>{
        if(!next.isConnected||!$('box').open||next.disabled)return
        next.disabled=true
        try{await review({port:port.value,title:rows[0].name+' · '+t('台架序列','Bench sequence'),steps:rows.map((row,i)=>({row,scope:selectors[i].value}))})}finally{next.disabled=false}
      })
      dialog(t('连续台架采集 · 选择接线','Bench sequence · choose wiring'),[line(t('本机USB','Local USB'),port),...nodes,next])
    } finally{preparing=false}
  }
  async function review(request){
    const g=await api('deviceQueueReview',request), first=g.steps.find(s=>s.state==='pending')
    const sample=first.scope==='sample'
    const envelope=sample?first.plan.program.sampleEnvelope:null
    const noiseOnly=sample&&first.plan.program.control==='noise'
    const details=g.steps.map((s,i)=>{
      const d=el('details','');d.open=true
      const cutoff=s.plan.ending==='host-be-threshold',timed=s.plan.ending==='native-timed-window',charge=s.plan.ending==='host-it-charge-or-time'
      const bulk=s.plan.ending==='sample-be-threshold'
      const maxPoints=bulk?s.plan.program.guardPoints:s.plan.program.endpointGuardPoints
      const maxSeconds=bulk?s.plan.program.guardSeconds:s.plan.program.endpointGuardSeconds
      const extent=(cutoff||bulk)?t('实测截止（保护最多'+maxPoints+'点/'+Number(maxSeconds.toPrecision(8))+'秒）','Measured endpoint ('+maxPoints+' points / '+Number(maxSeconds.toPrecision(8))+' s guard)')
        :timed?t('原厂定时（保护最多'+s.plan.program.endpointGuardPoints+'窗/'+s.plan.program.endpointGuardSeconds+'秒）','Native timed endpoint ('+s.plan.program.endpointGuardPoints+'-window/'+s.plan.program.endpointGuardSeconds+'-s guard)')
        :charge?t('电量或最长时长截止','Charge or maximum-duration endpoint')+': |Q| ≥ '+s.plan.chargeLimitC+' C / '+s.plan.maximumDurationS+' s'
        :s.plan.ending==='device-tagged-end'?t('按仪器结束标记截止','End on device marker')
        :s.plan.ending==='cp-potential'?t('电位换向，最多 ','Potential switching, up to ')+s.plan.program.points+t(' 点',' points')
        :s.plan.program.adaptiveGrid?t('最多 ','Up to ')+s.plan.program.points+t(' 点',' points')
        :s.plan.program.points+t(' 点',' points')
      if(sample){
        const {row,raw,program}=s.plan
        const names={ei:t('起始','Initial'),eh:t('上限','High'),el:t('下限','Low'),ef:t('终止','Final')}
        const voltages=Object.keys(names).filter(k=>k in raw && raw[k]!=='').map(k=>names[k]+' '+(row.basis==='rhe'?row.fields[k]+' → ':'')+Number(Number(raw[k]).toPrecision(10))+' V')
        const range=program.automatic?t('自动量程','Auto range'):raw.sens+' A/V'
        const scale=row.basis==='rhe'?t('RHE → 参比','RHE → reference'):t('参比电位','Reference')
        d.append(el('summary',(i+1)+'. '+row.name+' · '+program.method+' · '+extent+(s.state==='complete'?t('（已完成，跳过）',' (completed, skipped)'):'')),
          el('p',program.control==='noise'?t('无外加激励','No applied waveform'):[scale,...voltages].join(' · ')))
        if(program.method==='i-t') d.append(el('p',t('采样间隔 ','Interval ')+sampleIntervalLabel(raw.dt)+' · '+raw.duration+' s'))
        if(program.timedStorage || program.auxiliaryVoltage || program.controlCurrent) showTimedStorage(d,program)
        if(program.currentScales) showScaleReview(d,program)
        if(program.control==='current'){
          if(row.currentBasis==='density')d.append(el('p',t('面积 ','Area ')+row.area+' cm² · '+t('电流密度已折算为电流','Current density converted to current')))
          showCurrentProgram(d,program,raw)
        }else if(program.control==='noise') showNoiseProgram(d,program)
        else if(program.control==='open-circuit') showOpenCircuit(d,program)
        else if(program.control==='impedance') showSampleImpedance(d,program)
        else if(program.control==='stripping') showStripping(d,program,raw)
        else if(program.control==='electrolysis') showSampleBE(d,program)
        else if(program.control==='pulse-time') showTimedPulse(d,program,raw)
        else if(program.control==='linear-scan') showSampleLinear(d,program,raw)
        else if(program.control==='pulse-scan') showSamplePulse(d,program,raw)
        else if(program.control==='hydrodynamic') showHydrodynamic(d,program,raw)
        else if(program.control==='sweep-step') showSweepAndHold(d,program,raw)
        else if(program.control==='potential-steps') showSampleSteps(d,program,raw)
        else d.append(el('p',range+' · '+(row.tech==='it'?raw.dt+' s × '+program.points:raw.v+' mV/s · '+raw.si+' mV')))
        if(program.quietSeconds && program.control!=='stripping' && program.control!=='impedance') d.append(el('p', t('起始电位静置 ', 'Hold initial potential for ')+program.quietSeconds+t(' s · 电流监测不计入正式曲线和电量',' s · monitor current separately, outside data and charge')))
        const fields=el('details','')
        fields.className='instrumentValues'
        const values=el('dl','')
        for(const [key,val] of Object.entries(raw)){
          if(val==null||val==='')continue
          const label=typeof fieldName==='function'?fieldName(row.tech,key):key
          const option=typeof choices!=='undefined'&&choices[key]?.find?.(pair=>pair[0]===val)
          const value=option?planCatalogLabel(option[1]):String(val)
          values.append(el('dt',label),el('dd',value))
        }
        fields.append(el('summary',t('仪器参数','Instrument settings')),values)
        d.append(fields)
      }else d.append(el('summary',(i+1)+'. '+s.plan.row.name+' · '+wiring(s.scope)+' · '+extent),el('pre',JSON.stringify({input:s.plan.row.fields,basis:s.plan.row.basis,raw:s.plan.raw,program:s.plan.program},null,2)))
      if(cutoff)d.append(el('p',t('BE 仅在实测电流比或累计电量达到截止且原始记录核对通过后推进。保护时长用尽、手动停止或通信异常会停止整个序列。','BE advances only after a verified measured current-ratio or cumulative-charge endpoint. Guard expiry, an operator stop or communication failure stops the sequence.')))
      if(timed)d.append(el('p',t('IMPT 存点间隔 ', 'IMPT storage interval ')+s.plan.spacingSeconds+' s'+t(' · 逻辑时长 ', ' · logical duration ')+s.plan.durationSeconds+' s'+t('。点数随完整实收窗而变；仅原厂定时截止及三路原始窗复算通过后推进。触发保护、人工停止或失联均停止整个序列。','; stored point count depends on complete received windows. Advance only after native timed completion and verified original windows for all three channels. The reviewed guard, operator stop or lost communication stops the sequence.')))
      if(charge)d.append(el('p',t('i–t 有符号累计电量（取累计值绝对值判断截止，而非逐点绝对值相加）或最长时长达到后，须原码复算及正常退出才推进；停止或通信异常不会推进。最长 ','i-t advances only after original-data verification and normal exit at the absolute signed cumulative charge threshold or maximum duration; operator stop or lost communication never advances. Maximum ')+s.plan.maximumSamples+t(' 点。',' samples.')))
      if(s.plan.frequencyHz){
        const frequencies=s.plan.frequencyHz
        const label=s.plan.program.adaptiveGrid?t('同步前频率格 / Hz','Grid before synchronization / Hz'):t('实际原厂频率格 / Hz','Native frequency grid / Hz')
        if(frequencies.length<=20){
          d.append(el('p',label+'　'+frequencies.join(', ')))
        }else{
          const group=el('details')
          group.append(el('summary',label+' · '+frequencies.length+t(' 点',' points')+' · '+
            Number(frequencies[0].toPrecision(7))+' → '+Number(frequencies.at(-1).toPrecision(7))))
          group.append(el('p',frequencies.map(f=>Number(f.toPrecision(7))).join(', ')))
          d.append(group)
        }
        if(!sample&&frequencies.some(f=>f<100))d.append(el('p',t('低频首次波表载入和完整窗收尾可能需要十余秒。','Initial waveform load and low-frequency window completion may take over ten seconds.')))
      }
      if(s.delayBeforeS)d.append(el('p',t('开始前倒计时 ', 'Countdown before start ')+s.delayBeforeS+' s'+t('，到时自动继续。可随时停止序列。',' then continue automatically. Stop the sequence at any time.')))
      if(s.wait)d.append(el('strong',t('开始前等待确认 · ','Wait before starting · ')+s.wait));return d
    })
    const [approve,a]=check(noiseOnly?t('已核对 ECN 专用接线、各项通道和限值，有等待标记时由我确认继续。','I checked ECN wiring, channels and limits for each step. Pause at manual waits.'):sample?t('仪器空闲，已核对接线、各项参数和保护限值。','Instrument idle. Wiring, settings and limits checked.'):t('我在现场，已核对全部设定（含 BE 实测截止、EIS 实际频率格及 IMPT 原厂实际定时及 i–t 电量/时长截止）、端口和首项接线，授权同一夹具自动逐段测量。','I am on site. I reviewed every setting including BE measured endpoints, EIS native frequency grids IMPT native timed endpoints and i-t charge/duration endpoints, this port and the first fixture, and authorize consecutive steps on that fixture.'))
    const hasTimed=g.steps.some(s=>s.state==='pending'&&s.plan.ending==='native-timed-window')
    const [timedApproval,timedRow]=hasTimed?check(t('我接受 IMPT 的实际原厂定时存点，点数随完整窗变化；各项保护上限仅用于异常中止。','I explicitly accept native IMPT timed storage with variable point counts. The indicated limits abort abnormal runs.')):[null,null]
    const hasPotential=g.steps.some(s=>s.state==='pending'&&s.plan.ending==='cp-potential')
    const [potentialApproval,potentialRow]=hasPotential?check(t('接受 CP 按电位换向，实际点数可变。达到段时限且没有换向证据时停止整个序列。','Accept variable CP counts. A segment timeout without a confirmed transition stops the sequence.')):[null,null]
    const hasCharge=g.steps.some(s=>s.state==='pending'&&s.plan.ending==='host-it-charge-or-time')
    const [chargeApproval,chargeRow]=hasCharge?check(t('我接受 i–t 按实际累计电量绝对值或最长时长截止，实收点数可变；人工停止或故障不推进。','I explicitly accept the i-t absolute signed cumulative charge or maximum-duration endpoint with variable received counts. Stop or failure never advances.')):[null,null]
    const [retry,z]=g.parent?check(t('已确认先前实验不再运行。仅重新核对未完成项，不清除设备保护。','I verified the previous run is no longer active; re-review unfinished steps only, without resetting the device guard.')):[null,null]
    const go=btn(sample?t('开始样品序列','Start sample sequence'):t('开始已核对的台架序列','Start approved bench sequence'),async()=>{
      if(run||go.disabled||!go.isConnected||!$('box').open)return;go.disabled=true
      const p=await api('deviceQueueConfirm',{key:g.key,port:g.port,firstScope:first.scope,confirmed:approve.checked,recoveryConfirmed:!!retry?.checked,...(timedApproval?{acceptTimedEndpoint:timedApproval.checked}:{}),...(chargeApproval?{acceptChargeEndpoint:chargeApproval.checked}:{}),...(potentialApproval?{acceptPotentialEndpoint:potentialApproval.checked}:{})})
      run={...p,sample,steps:g.steps,record:null,port:g.port}
      if(!go.isConnected||!$('box').open)return await abort()
      await advance()
    })
    const refresh=()=>{go.disabled=!approve.checked||!!(retry&&!retry.checked)||!!(timedApproval&&!timedApproval.checked)||!!(chargeApproval&&!chargeApproval.checked)||!!(potentialApproval&&!potentialApproval.checked)}
    approve.onchange=refresh;if(retry)retry.onchange=refresh;if(timedApproval)timedApproval.onchange=refresh;if(chargeApproval)chargeApproval.onchange=refresh;if(potentialApproval)potentialApproval.onchange=refresh;refresh()
    const limits=sample?[el('p',envelope.connection),el('p',noiseOnly?t('ECN 仅对采集中的通道检查读数。','ECN checks only the channels being recorded.'):t('原参比保护范围 ','Reference limits ')+envelope.minPotentialV+' … '+envelope.maxPotentialV+' V · |I| < '+envelope.maxCurrentA*1000+' mA'+(g.steps.some(s=>s.plan.program.control!=='current')?' · '+t('恒电位与扫描启动容差 ','Potential/scan startup tolerance ')+envelope.startupToleranceV*1000+' mV':'')),el('p',t('停止或发生异常时，不会继续下一项。换线前请确认输出已关闭。','Stop or fault ends the sequence. Verify output is off before rewiring.'))]:[]
    dialog(sample?t('确认测量序列','Confirm sequence'):t('核对冻结的台架序列','Review frozen bench sequence'),[el('strong',g.port+' · '+wiring(first.scope)),...limits,...details,a,...(timedRow?[timedRow]:[]),...(chargeRow?[chargeRow]:[]),...(potentialRow?[potentialRow]:[]),...(z?[z]:[]),go])
  }
  async function abort(idle=false){
    const a=run;if(!a||a.stopping)return
    a.stopping=true
    a.cleanup?.();a.cleanup=null
    let info,stopped
    try{
      if(!idle&&!a.record)a.record=(await api('deviceQueueCurrent',auth(a))).record
      if(a.record)info=await api('end',{record:a.record})
      stopped=await api('deviceQueueStop',{...auth(a),record:a.record})
    }finally{
      if(run===a)run=null
      status(t('已停止推进；请核实序列历史及仪器状态。','No more steps; check sequence history and actual device state.'))
    }
    if(info)signalInput.finish(info)
    const problem=info?.error||info?.capture?.issue||stopped?.error
    if(problem)issue(Error(problem))
  }

  // A start can already own a record before its WebView response arrives.
  // Keep Stop and dismissal live until the active stream or next wait takes over.
  function starting(a,previousStop){
    const modal=$('box'), note=el('p',t('正在启动测量…','Starting measurement…'))
    const stop=previousStop||btn(t('停止启动','Stop starting'),cancel)
    const visible=()=>modal.open&&note.isConnected
    const active=()=>run===a&&a.starting===pending
    function clear(){
      observer.disconnect()
      modal.removeEventListener('close',dismiss)
      if(a.starting===pending)a.starting=null
    }
    async function stopRecord(record){
      if(!active())return
      clear()
      a.record=record??null
      try{await abort(true)}finally{if(visible())modal.close()}
    }
    async function cancel(){
      if(!active()||pending.cancelled)return
      pending.cancelled=true
      stop.disabled=true
      note.textContent=t('正在停止序列，请等待退出确认。','Stopping the sequence. Wait for exit confirmation.')
      let current
      try{current=await api('deviceQueueCurrent',auth(a))}
      catch(e){if(active())issue(e);return}
      // A null result may predate dispatch. The launch response will settle it.
      if(current.record)await stopRecord(current.record)
    }
    function dismiss(){if(!visible())guard(cancel)}
    const pending={stop,cancel,visible,clear,stopRecord,cancelled:false}
    a.starting=pending
    dialog(t('准备测量','Preparing measurement'),[
      el('strong',(a.index+1)+' / '+a.steps.length+' · '+a.steps[a.index].plan.row.name),note,stop,
    ])
    const observer=new MutationObserver(dismiss)
    observer.observe(modal,{attributes:true,attributeFilter:['open'],childList:true,subtree:true})
    modal.addEventListener('close',dismiss)
    return pending
  }
  function countdown(a,initial){
    const modal=$('box'), label=el('strong','')
    let timer,closed=false
    const active=()=>!closed&&run===a&&modal.open&&label.isConnected
    function clear(){
      closed=true
      clearTimeout(timer)
      observer.disconnect()
      modal.removeEventListener('close',dismiss)
      a.cleanup=null
    }
    async function cancel(){
      if(closed||run!==a)return
      clear()
      await abort(true)
    }
    function dismiss(){if(!active()&&!closed)guard(cancel)}
    function show(c){
      if(!Number.isSafeInteger(c?.remainingMs)||c.remainingMs<0)throw Error(t('倒计时状态异常','Invalid countdown'))
      label.textContent=t('剩余 ', 'Remaining ')+Math.ceil(c.remainingMs/1000)+' s'
      timer=setTimeout(poll,Math.min(1000,c.remainingMs))
    }
    async function poll(){
      if(!active())return dismiss()
      try{
        const {countdown:c}=await api('deviceQueueCurrent',auth(a))
        if(!active())return dismiss()
        if(c?.remainingMs===0&&c.token){
          clear()
          return await advance({delayAck:c.token},stop)
        }
        if(!c?.remainingMs)throw Error(t('倒计时确认已失效','Countdown authorization expired'))
        show(c)
      }catch(e){
        if(closed)return
        try{await cancel()}catch(stopError){issue(stopError);return}
        issue(e)
      }
    }
    const stop=btn(t('停止序列','Stop sequence'),async()=>{
      if(a.starting?.stop===stop)return a.starting.cancel()
      if(closed)return
      await cancel()
      modal.close()
    })
    dialog(t('运行前倒计时','Countdown before measurement'),[
      el('p',(a.index+1)+' / '+a.steps.length+' · '+a.steps[a.index].plan.row.name),
      label,el('p',t('到时自动继续。关闭窗口或倒计时通信中断超过 5 秒将停止序列。','Continues automatically. Closing this dialog or losing countdown updates for over 5 seconds stops the sequence.')),stop,
    ])
    const observer=new MutationObserver(dismiss)
    observer.observe(modal,{attributes:true,attributeFilter:['open'],childList:true,subtree:true})
    modal.addEventListener('close',dismiss)
    a.cleanup=clear
    show(initial)
  }
  async function advance(ack=null,previousStop=null){
    const a=run;if(!a||a.starting||a.stopping)return
    let pending
    try{
      const last={files,view,...payload()}
      pending=starting(a,previousStop)
      const r=await api('deviceQueueAdvance',{...auth(a),...(ack||{})})
      if(a!==run||a.starting!==pending)return
      if(pending.cancelled||!pending.visible())return await pending.stopRecord(r.record)
      pending.clear()
      if(r.countdown){
        countdown(a,r.countdown)
      }else if(r.waiting){
        const modal=$('box'),w=r.waiting,[confirm,checkbox]=check(t('已在现场确认本项接线、端口和等待说明。','I checked this fixture, port and wait instruction on site.'))
        let used=false
        function clear(){used=true;a.cleanup?.();a.cleanup=null}
        const go=btn(t('确认接线并继续','Confirm wiring and continue'),async()=>{if(used||run!==a||!modal.open||!confirm.checked)return;clear();await advance({waitAck:{index:w.index,token:w.token},port:r.port,scope:r.scope,confirmed:true},no)})
        go.disabled=true;confirm.onchange=()=>{go.disabled=!confirm.checked}
        const no=btn(t('停止序列','Stop sequence'),async()=>{
          if(a.starting?.stop===no)return a.starting.cancel()
          if(!used){clear();await abort();modal.close()}
        })
        dialog(t('等待确认','Waiting for confirmation'),[el('strong',t('下一项 ','Next ')+(w.index+1)+' / '+a.steps.length+' · '+a.steps[w.index].plan.row.name+' · '+r.port),el('p',w.instruction),checkbox,go,no])
        const dismiss=()=>{if(!used&&!modal.open&&a===run){clear();guard(abort)}}
        const observer=new MutationObserver(dismiss);observer.observe(modal,{attributes:true,attributeFilter:['open']});modal.addEventListener('close',dismiss);a.cleanup=()=>{observer.disconnect();modal.removeEventListener('close',dismiss)}
      }else{
        a.record=r.record;await signalInput.present(r,last,true)
        text('finish',t('停止整个序列','Stop entire sequence'));status((a.sample?t('样品测量 · ','Sample measurement · '):t('台架采集 · ','Bench acquisition · '))+(a.index+1)+' / '+a.steps.length)
      }
    }catch(e){
      pending?.clear()
      if(pending?.visible())$('box').close()
      if(run===a){
        try{await abort()}
        catch(stopError){issue(Error(e.message+' · '+stopError.message));return}
      }
      issue(e)
    }
  }
  async function finish(info,stop=false){
    const a=run;if(!a||a.starting||a.stopping)return
    try{
      signalInput.finish(info)
      const p={...auth(a),record:a.record}
      const r=stop||!info||info.state!=='complete'||info.error||info.capture?.issue?await api('deviceQueueStop',p):await api('deviceQueueFinish',p)
      a.record=null
      if(r.state==='running'){a.index=r.index;a.permit=r.permit;return await advance()}
      run=null;status((a.sample?t('样品序列结束，确认完成 ','Sample sequence ended; verified '):t('台架序列结束，确认完成 ','Bench sequence ended; verified '))+r.done+' / '+a.steps.length)
      if(r.error)issue(Error(r.error))
    }catch(e){try{await abort()}catch(_){run=null}issue(e)}
  }
  return {open,finish,get active(){return run!==null}}
})()
