"""Run a hidden, isolated Windows WebView2 smoke test with simulated inputs only."""

import json
import os
import sys
import tempfile
import time
import traceback
from pathlib import Path
from unittest.mock import patch


def controls(window, *, timeout=12):
    """Wait for observable UI changes, never infer success from a fixed delay."""
    if not window.events.loaded.wait(15):
        raise TimeoutError("窗口未加载")
    evaluate = window.evaluate_js

    def until(condition, step):
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if evaluate(f"Boolean({condition})"):
                return
            time.sleep(0.06)
        status = evaluate("['status','live','empty'].map(id => document.getElementById(id)?.textContent)")
        raise TimeoutError(f"{step} 失败，窗口状态 {status}")

    def click(selector):
        evaluate(f"document.querySelector({json.dumps(selector)}).click(); true")

    return evaluate, until, click


def exercise(host, api, inbox):
    from tools.verify.desktop.confirmed_conditions import check_confirmed_conditions
    from tools.verify.desktop.fourier import check_fourier
    from tools.verify.desktop.impedance_trial import check_impedance
    from tools.verify.desktop.phase_trial import check_phases
    from tools.verify.desktop.projects import check_project
    from tools.verify.desktop.pulse_trial import check_pulses
    from tools.verify.desktop.scan_trial import check_scans
    from tools.verify.desktop.step_table import check_stages, check_steps
    from tools.verify.desktop.timed_trial import check_timed
    from tools.verify.desktop.trial_batch import check_trial_batch
    from tools.verify.desktop.we1_history import check_we1_history
    from tools.verify.desktop.we1_live import check_we1_live

    evaluate, until, click = controls(api._window)
    loaded = "$('plot').naturalWidth > 0 && !$('plot').classList.contains('pending')"
    until("view === 'wave' && $('field_sens') && !$('plot').hasAttribute('src')", "空白实验设计")
    click("#showWave")
    until(loaded + " && view === 'wave'", "查看设定波形")
    check_confirmed_conditions(host, api, controls, loaded)
    click("#ports")
    until("$('body').textContent.includes('USB 诊断')", "仪器菜单")
    evaluate("[...$('body').querySelectorAll('button')].find(b=>b.textContent.includes('USB 诊断')).click(); true")
    until("$('body').textContent.includes('读取固件版本')", "固件信息入口")
    evaluate("""
        const fields=$('body').querySelectorAll('select')
        fields[0].value='COM8'
        fields[1].value='115200'
        const original=window.confirm
        try {
            window.confirm=()=>true
            ;[...$('body').querySelectorAll('button')].find(b=>b.textContent==='读取固件版本').click()
        } finally {window.confirm=original}
        true
    """)
    until("$('body').textContent.includes('模拟固件 11.02')", "模拟固件查询与结果")
    evaluate("""
        const original=window.confirm
        try {
            window.confirm=()=>true
            ;[...$('body').querySelectorAll('button')].find(b=>b.textContent.includes('ADC')).click()
        } finally {window.confirm=original}
        true
    """)
    until(
        "$('body').querySelector('table')?.rows.length===5 && $('body').textContent.includes('1.2340')",
        "模拟标定系数",
    )
    evaluate("$('box').close(); true")
    click("#trySignal")
    until(
        "$('inputSource')?.value==='sweeps' && !$('inputBegin').disabled && "
        "$('inputSource').querySelectorAll('optgroup option').length===31",
        "当前方法试读与分组列表",
    )
    evaluate("$('inputSource').value='method/ECN'; $('inputSource').onchange(); true")
    until(
        "!$('inputBegin').disabled && $('inputChannel').options.length===2 && $('inputMode').value==='raw'"
        " && $('inputMode').selectedOptions[0].textContent.includes('噪声统计')",
        "ECN 双路默认显示噪声统计",
    )
    evaluate("$('inputSource').value='method/OCPT'; $('inputSource').onchange(); true")
    until(
        "!$('inputBegin').disabled && $('inputPane').querySelector('strong').textContent.includes('OCPT')"
        " && $('inputPane').querySelector('.streamReference').textContent.includes('RHE')",
        "开路电位与参比",
    )
    evaluate("$('box').close(); true")
    click("#helpOpen")
    until(
        "$('helpArticle').dataset.topic==='method-cv' && document.querySelector('.guideSetting strong')",
        "当前方法帮助",
    )
    click(".guideLinks button")
    until("$('estimateResult')?.querySelector('strong')", "方程试算")
    evaluate("""
        const speedInput = document.querySelector('.estimateFields input[name=rate]')
        speedInput.value='200'
        speedInput.dispatchEvent(new Event('input',{bubbles:true}))
        true
    """)
    until(
        "$('estimateResult')?.textContent.includes('74.46555') && $('field_v').value==='50'",
        "试算与实验隔离",
    )
    click("#helpClose")
    click("#demo")
    until(loaded + " && files.length === 3 && !$('snapshot').disabled", "模拟 CV")
    evaluate("[...$('modes').children].find(b => b.textContent.includes('自动寻峰')).click(); true")
    six_peaks = (
        loaded
        + " && $('mode').value === 'autopeak' && axes?.metrics?.length === 6 && !$('snapshot').disabled"
    )
    until(six_peaks, "自动寻峰")
    peaks = evaluate("JSON.stringify(axes.metrics)")
    click("#compareConditions")
    until("$('conditionsTable')?.textContent.includes('扫速')", "采集条件对照")
    evaluate("document.dispatchEvent(new KeyboardEvent('keydown',{key:'F1',bubbles:true}));true")
    until("$('helpWindow').open && $('helpArticle').dataset.topic==='tables'", "弹窗上下文帮助")
    click("#helpClose")
    until("$('box').open && $('conditionReview')", "回到原对照表")
    click("#conditionReview [data-mode='changed']")
    speed = "Array.from($('conditionsTable').querySelectorAll('tbody tr')).find(n=>n.cells[0].textContent.includes('扫速'))"
    if evaluate(f"Array.from({speed}.cells).slice(1).map(c=>c.textContent).join()") != "20,50,100":
        raise RuntimeError("三组模拟扫速的条件值不符")
    click("#conditionsTable thead th:last-child button")
    until(f"{speed}?.cells[1].textContent==='100'", "更换对照列")
    evaluate("$('box').close(); true")
    until(six_peaks + " && checked().join()==='0,1,2'", "返回原曲线")
    click("#more")
    until("$('body').textContent.includes('图形与坐标轴')", "设置菜单")
    evaluate("[...$('body').querySelectorAll('button')].find(b=>b.textContent.includes('图形与坐标轴')).click(); true")
    click("#noteManager")
    click("#noteDirect")
    evaluate("$('noteText').value='CV test'; true")
    click("#noteSave")
    until(six_peaks + " && axes?.markBoxes?.length === 1", "坐标标注")
    click("#snapshot")
    until("$('live').textContent.includes('分析已保存')", "保存分析")
    click("#clear")
    until("files.length === 0", "清空当前工作区")
    click("#archive")
    until("$('box').open && $('recordPane')?.querySelector('.record')", "读取历史记录")
    check_record_browser(inbox, evaluate, until, click)
    click("#recordPane .record")
    until(six_peaks + " && files.length === 3 && !$('box').open", "重开记录")
    until(
        "axes?.markBoxes?.length === 1 && paper().annotations.items[0].text === 'CV test'", "恢复图中标注"
    )
    if evaluate("JSON.stringify(axes.metrics)") != peaks:
        raise RuntimeError("恢复后的寻峰结果不一致")
    check_project(host, inbox.parent / "混合实验 01.vlproj", api, controls, peaks, loaded)
    check_folder_workflow(inbox, evaluate, until, click, loaded)
    check_stream(inbox, evaluate, until, click, loaded)
    check_instrument(evaluate, until, click, loaded, api._window.destroy)
    check_resistor(evaluate, until, click, loaded)
    check_steps(evaluate, until, click, loaded)
    check_fourier(evaluate, until, click, loaded)
    check_stages(evaluate, until, click, loaded)
    check_phases(evaluate, until, click, loaded)
    check_timed(evaluate, until, click, loaded)
    check_scans(evaluate, until, click, loaded)
    check_pulses(evaluate, until, click, loaded)
    check_impedance(evaluate, until, click, loaded)
    check_trial_batch(evaluate, until, click, loaded)
    check_we1_history(inbox, api, evaluate, until, click, loaded)
    check_we1_live(inbox, evaluate, until, click, loaded)
    return "WE1 七方法正反向导入、重复核对、报告和 PSA 独立通道回放，本机 WE1 模拟采集和归档，记录目录浏览和筛选，多方法连续试读、暂停、恢复与归档，CV 与 SCV 换向寻峰、SWV 三通道名与复用、DPA 与 DDPA 分量、IPAD 两种电量、TPA 终点、IMP 四种视图与 IMPE 和 IMPT 双窗归档、BE 两阶段电量、i-t、OCPT、ECN、CP 与 PSA 分时试读、SSF 分段试读与原条件复用、HMV 转速、FTACV 谐波和频谱、分步表粘贴与时序、帮助和方程、模拟 CV、采集条件、寻峰与标注、项目多窗口与草稿恢复、BIN 监测和转换、SWV 三通道追加与恢复、USB 空载及内置电阻模拟采集、标记和中止通过"


def check_record_browser(inbox, evaluate, until, click):
    from tests.fixtures.projects import sample
    from voltlab.workflow import sessions

    with tempfile.TemporaryDirectory(dir=inbox) as stage:
        source = Path(stage) / "目录样品.vlt"
        sessions.Session(
            sample(18)[:1],
            dict(mode="raw", shift="", paper={}),
            1,
            folder=source.parent,
            destination=source,
        ).save_analysis()
        click("#pickRecordsFolder")
        until(
            "$('recordsChildren') && !$('recordsChildren').checked && !$('recordPane').querySelector('.record')",
            "仅读取所选目录",
        )
        click("#recordsChildren")
        until("$('recordsChildren').checked && $('recordPane').querySelector('.record')", "一级子目录")
        evaluate(
            "$('historyQuery').value='未命中'; $('historyQuery').dispatchEvent(new Event('input'));true"
        )
        until("$('recordCount').innerText.includes('0 / 1')", "筛除不匹配的记录")
        evaluate(
            "$('historyQuery').value='目录样品'; $('historyQuery').dispatchEvent(new Event('input'));true"
        )
        until(
            "$('recordPane').querySelector('.record').offsetWidth>0 && $('recordSource').options.length===2",
            "文件名搜索",
        )
        click("#recordsHome")
        until(
            "!$('recordsChildren') && $('historyQuery').value==='' && $('recordPane').querySelector('.record')",
            "返回本机历史",
        )
        click("#recordsFolder")
        until(
            "$('recordsChildren')?.checked && $('historyQuery').value==='目录样品'",
            "恢复目录范围和搜索词",
        )
        click("#recordsHome")
        until("!$('recordsChildren') && $('recordPane').querySelector('.record')", "恢复历史记录选择")
    if evaluate("files.length!==0"):
        raise RuntimeError("浏览记录不应导入或覆盖曲线")


def check_folder_workflow(inbox, evaluate, until, click, loaded):
    from tests.fixtures.chi import raw_record
    from voltlab.formats.dataio import bundle
    from voltlab.workflow import sessions

    click("#clear")
    until("files.length === 0 && !$('box').open", "准备监测")
    # This scenario deliberately archives with a known reference. Earlier
    # imported records now correctly clear their unknown source conditions.
    evaluate("""
        applySettings({ref:{kind:'total',offset:'0.8',ph:'7',temp:'25'},area:''})
        $('options').elements.basis.value='raw'
        true
    """)
    click("#watch")
    until("$('monitorSave')", "监测设置")
    evaluate("$('monitorSave').value='autopeak'; true")
    click("#startMonitor")
    until("watching && !$('box').open", "开始监测")
    source = inbox / "样品.bin"
    sample = raw_record()
    source.write_bytes(sample)
    # The same tick exposed to the actual timer. Wait for two independent file checks.
    evaluate("tick().then(()=>tick()); true")
    until(loaded + " && files.length===1 && $('mode').value==='autopeak'", "监测导入")
    click("#watchLog")
    until("$('monitorLog')?.textContent.includes('已存 1 条记录')", "监测记录")
    evaluate("$('box').close(); true")
    click("#watch")
    until("!watching", "停止监测")
    saved = [p for p in sessions.home().glob("*.vlt") if sessions.describe(p)["source"] == "monitor"]
    if len(saved) != 1 or sessions.load(saved[0])[2] != "complete":
        raise RuntimeError("目录监测存档不完整")
    click("#more")
    evaluate(
        "[...$('body').querySelectorAll('button')].find(b=>b.textContent.includes('批量转换')).click(); true"
    )
    until("$('binConvert')?.querySelector('pre').textContent.includes('Potential/V')", "转换预览")
    click("#binConvert .primary")
    until("$('binConvert')?.textContent.includes('成功 1 份')", "转换结束")
    (exported,) = inbox.glob("*/样品.txt")
    curves = bundle(exported)
    raw = bundle(source)
    if source.read_bytes() != sample or len(curves) != 1 or curves[0][0].technique != "CV":
        raise RuntimeError("转换原件或曲线数异常")
    for ref, got in zip(raw[0][1][1:3], curves[0][1][1:3], strict=True):
        if not (ref == got).all():
            raise RuntimeError("原始数据与转换表不一致")


def check_stream(inbox, evaluate, until, click, loaded):
    """Exercise an actual growing file. No suffix exists until a bookmark is saved."""
    from voltlab.acquisition.examples import pulse_demo
    from voltlab.acquisition.framing import HEADER, MAGIC, pack
    from voltlab.workflow import sessions

    evaluate("$('box').close(); true")
    click("#clear")
    until("files.length === 0 && !$('box').open", "准备离线接收")
    data = pulse_demo()
    head = len(MAGIC) + HEADER.size + HEADER.unpack_from(data, len(MAGIC))[0]
    # 24 blocks, 13 bytes per block, 4 bytes per sample. Leave an incomplete header.
    at = head + 24 * len(pack(bytes(13))) + 3
    filename = inbox / "信号.vlrx"
    filename.write_bytes(data[:at])
    click("#more")
    evaluate(
        "[...$('body').querySelectorAll('button')].find(b=>b.textContent.includes('分块接收')).click(); true"
    )
    until("$('inputBegin') && !$('inputBegin').disabled", "接收入口")
    evaluate("$('inputSource').value='file'; $('inputSource').onchange(); true")
    until("$('inputPane')?.textContent.includes('信号.vlrx') && !$('inputBegin').disabled", "探查通道")
    evaluate(
        "$('inputChannel').value='2'; $('inputChannel').onchange(); $('inputSpeed').value='follow';"
        "$('inputSpeed').onchange(); true"
    )
    until("$('inputIdle').offsetWidth>0 && $('inputIdle').value==='0'", "跟随等待设置")
    click("#inputBegin")
    until(loaded + " && playing && livePointCount===78 && checked().join()==='2'", "分块首帧")
    click("#snapshot")
    until("paused && $('pinName')", "暂停并标记")
    evaluate("$('pinName').value='反向电流'; $('body').querySelector('.primary').click(); true")
    until("!paused && !$('box').open && $('live').textContent.includes('1 次')", "标记写入")
    until(
        "!$('liveChannel').hidden && !$('liveChannel').disabled && $('liveChannel').value==='2'",
        "显示反向",
    )
    evaluate("$('liveChannel').value='1'; $('liveChannel').onchange(); true")
    until(
        "checked().join()==='1' && $('live').textContent.includes('1 次已保存分析标记')"
        " && $('live').textContent.includes('分析草稿未保存') && !$('snapshot').disabled",
        "等待追加时切换通道，只修改未保存草稿",
    )
    with filename.open("ab") as fp:
        fp.write(data[at:])
    until(loaded + " && !playing && files.length===3 && files.every(r=>r[2]===240)", "追加并收齐")
    if (
        filename.read_bytes() != data
        or evaluate("checked().join()") != "1"
        or not evaluate("$('liveChannel').hidden")
    ):
        raise RuntimeError("输入文件或显示通道发生变化")
    (saved,) = [p for p in sessions.home().glob("*.vlt") if sessions.describe(p)["source"] == "capture"]
    changes = sessions.timeline(saved)
    if sessions.load(saved)[1]["capture"]["channel"] != 2:
        raise RuntimeError("历史分析应保留唯一显式标记的通道，而不是未保存的显示草稿")
    (marked,) = [item for item in changes if item["note"]]
    if (
        marked["points"] != 78
        or marked["note"] != "反向电流"
        or changes[0]["channel"] != marked["channel"]
        or len(changes) != 2
    ):
        raise RuntimeError("标记内容或采样位置不符")
    click("#archive")
    until("$('recordPane')?.querySelector('.eventLink')", "接收历史")
    click("#recordPane .eventLink")
    until("$('eventPane')?.textContent.includes('反向电流')", "读取接收标记")
    evaluate("""[...$('eventPane').querySelectorAll('.recordEvents > div')]
      .find(row=>row.querySelector('strong').textContent==='反向电流').querySelector('button').click(); true""")
    until(
        loaded + " && files.length===6 && files.slice(3).every(r=>r[2]===78) && checked().join()==='5'",
        "按标记重开三路信号",
    )


def check_instrument(evaluate, until, click, loaded, request_close):
    from voltlab.workflow import sessions

    click("#wave")
    evaluate("pick('cp'); true")
    until(loaded + " && $('benchStart').textContent.includes('CP')", "计时电位设计")
    click("#benchStart")
    until(
        "$('benchMethod')?.value==='CP' && $('benchLimit').innerText.includes('外接假电池')"
        " && !$('benchBegin') && !$('benchPort') && $('benchTry').innerText.includes('本次设定')"
        " && Array.from($('benchMethod').options).filter(o=>o.value.startsWith('WE1/')).length===7",
        "CP 不切换到开路输入",
    )
    click("#benchTry")
    until("$('inputSource')?.value==='phases' && !$('inputBegin').disabled", "使用本次 CP 设定")
    evaluate("$('box').close();pick('ocp'); true")
    click("#benchStart")
    until(
        "$('benchTarget')?.value==='local' && $('benchPort')?.value==='COM8' && $('benchBegin')?.disabled",
        "远程配置不可用时仍默认本机 USB",
    )
    evaluate("$('benchTarget').value='remote'; $('benchTarget').onchange(); true")
    until(
        "$('benchIssue').textContent==='模拟远程配置不可用' && $('benchBegin').disabled && !$('benchPort').value",
        "只在明确切换之后检测远程验收",
    )
    evaluate("$('benchTarget').value='local'; $('benchTarget').onchange(); true")
    until("$('benchPort').value==='COM8' && !$('benchIsolated').checked", "回到本机并重新确认接线")
    evaluate("$('benchMethod').value='CAL'; $('benchMethod').onchange(); true")
    until("$('benchSpot').hidden && $('benchBegin').disabled && !$('benchDuration')", "标定只读入口")
    click("#benchIsolated")
    click("#benchBegin")
    until(
        "$('benchZeroReport').querySelectorAll('tbody tr').length===9 && $('benchBegin').disabled"
        " && $('benchDetail').textContent.includes('2.40%')"
        " && $('benchZeroReport').textContent.includes('异号')"
        " && $('benchZeroReport').textContent.includes('诊断已保存')",
        "核对高速 CC 在标定和重载时的算法差异",
    )
    evaluate("$('benchMethod').value='SENSE'; $('benchMethod').onchange(); true")
    until("$('benchSpot').hidden && $('benchBegin').disabled && !$('benchDuration')", "灵敏度入口")
    click("#benchIsolated")
    click("#benchBegin")
    until(
        "$('benchZeroReport').querySelectorAll('tbody tr').length===7 && $('benchBegin').disabled"
        " && $('benchDetail').textContent.includes('首档灵敏度通过')"
        " && $('benchZeroReport').textContent.includes('诊断已保存')",
        "首档灵敏度与七项零偏",
    )
    evaluate("$('benchMethod').value='ZERO'; $('benchMethod').onchange(); true")
    until("$('benchSpot').hidden && $('benchBegin').disabled && !$('benchDuration')", "零偏检查独立入口")
    click("#benchIsolated")
    click("#benchBegin")
    until(
        "$('benchZeroReport').querySelectorAll('tbody tr').length===7 && $('benchBegin').disabled"
        " && $('benchZeroReport').textContent.includes('1 项超限') && $('benchZeroReport').textContent.includes('诊断已保存')",
        "零偏分档核对与诊断",
    )
    evaluate("$('benchMethod').value='ECN'; $('benchMethod').onchange(); true")
    until(
        "$('benchSpot').hidden && $('benchBegin').disabled && $('benchPlan').textContent.includes('40 点') && $('benchDetail').textContent.includes('不施加激励')",
        "ECN 断夹电流入口",
    )
    click("#benchIsolated")
    until("!$('benchBegin').disabled", "ECN 独立确认")
    evaluate("$('benchNoiseInterval').value='0.125'; $('benchNoiseInterval').onchange();true")
    until(
        "$('benchBegin').disabled && !$('benchIsolated').checked && $('benchPlan').textContent.includes('80 点')",
        "ECN 参数变化后重置确认",
    )
    click("#benchIsolated")
    for key in ["CPCR", "BE", "PSA", "HMV", "ISTEP", "CP"]:
        evaluate(f"$('benchMethod').value='{key}'; $('benchMethod').onchange(); true")
        until(
            f"$('benchMethod')?.value==='{key}' && $('benchLimit')?.innerText.length>10"
            " && !$('benchPort') && !$('benchBegin') && !$('benchIsolated')"
            " && $('benchTry').innerText.includes('示例')",
            key + " 不复用上一方法的接线确认",
        )
    evaluate("$('benchMethod').value='OCPT'; $('benchMethod').onchange(); true")
    until(
        "$('benchZeroReport') && !$('benchZeroReport').textContent && !$('benchSpot').hidden && !$('benchIsolated').checked",
        "恢复开路输入",
    )
    click("#benchIsolated")
    click("#benchSpot")
    until(
        "$('benchValue')?.textContent.includes('0.321 mV') && !$('benchIsolated').checked", "空载单次读数"
    )
    evaluate("""
        $('benchDuration').value='8'
        $('benchInterval').value='0.1'
        $('benchInterval').onchange()
        true
    """)
    click("#benchIsolated")
    until("$('benchPlan').textContent.includes('80 点') && !$('benchBegin').disabled", "空载参数预览")
    click("#benchBegin")
    until(
        loaded
        + " && playing && signalInput.device && livePointCount>=4 && $('play').hidden && $('finish').textContent==='停止采集'",
        "空载采集首帧",
    )
    click("#snapshot")
    until("!paused && !$('box').open && $('live').textContent.includes('1 次')", "采集中直接标记")
    request_close()
    until(
        loaded
        + " && !playing && !signalInput.active && files.at(-1)[0].includes('空载') && !$('play').hidden",
        "关闭请求停止采集，窗口仍可预览和保存",
    )
    (file,) = [p for p in sessions.home().glob("*.vlt") if sessions.describe(p)["source"] == "instrument"]
    items, _, state = sessions.load(file)
    assert state == "stopped" and 4 <= len(items[0][1][1]) < 80
    assert sessions.timeline(file)[0]["note"] == "空载采集标记"


def check_resistor(evaluate, until, click, loaded):
    click("#wave")
    evaluate("method('cv'); $('area').value='0.196'; $('ph').value='14'; true")
    until(loaded + " && $('benchStart').getBoundingClientRect().height === 0", "测量页不显示自检")
    evaluate("$('stationTools').showModal(); true")
    until("$('benchStart').getBoundingClientRect().height > 20", "在独立自检窗口选择内置电阻")
    click("#benchStart")
    until(
        "$('benchPort')?.value==='COM8' && $('benchBegin')?.disabled && $('benchSpot').hidden", "检查设置"
    )
    click("#benchIsolated")
    evaluate("""
        $('benchMethod').value='STEP'
        $('benchMethod').onchange()
        true
    """)
    until(
        "$('benchSteps')?.querySelector('svg') && $('benchPlan').textContent.includes('120 点')"
        " && !$('benchIsolated').checked && $('benchTimePlot').options[2].disabled",
        "多段阶跃表及单轮波形",
    )
    click("#benchIsolated")
    evaluate("$('benchStepMs0').value='1120';$('benchStepMs0').oninput();true")
    until(
        "$('benchPlan').classList.contains('invalid') && !$('benchSteps').querySelector('svg')"
        " && $('benchBegin').disabled && !$('benchIsolated').checked",
        "非整数个间隔不能采集",
    )
    evaluate("$('benchStepMs0').value='1000';$('benchStepMs0').oninput();true")
    click("#benchStepAdd")
    until("$('benchStepMs3')?.value==='500' && $('benchPlan').textContent.includes('140 点')", "添加阶跃")
    click("#benchIsolated")
    click("#benchDetect")
    until(
        "!$('benchDetect').disabled && $('benchPort').value==='COM8'"
        " && $('benchMethod').value==='STEP' && $('benchStepMs3')?.value==='500'"
        " && $('benchPlan').textContent.includes('140 点') && !$('benchIsolated').checked"
        " && $('benchBegin').disabled && $('benchSteps').querySelector('svg')",
        "重新检测保留手工程序及预览，清除原端口确认",
    )
    click("#benchSteps .programRow:last-child button:last-child")
    until("!$('benchStepMs3') && $('benchPlan').textContent.includes('120 点')", "删除阶跃")
    evaluate("$('benchMethod').value='IPAD'; $('benchMethod').onchange(); true")
    until(
        "$('benchIpadMv5')?.value==='-10' && $('benchPlan').textContent.includes('10 点')"
        " && document.querySelector('.integrationWindow').textContent.includes('320 ms')"
        " && document.querySelector('.programPreview path').getAttribute('d').split(' L').length===3",
        "IPAD 六段和两个扫描斜率",
    )
    click("#benchIsolated")
    evaluate("$('benchIpadMs1').value='831';$('benchIpadMs1').oninput();true")
    until(
        "$('benchPlan').textContent.includes('980 ms') && $('benchBegin').disabled"
        " && !$('benchIsolated').checked && !document.querySelector('.programPreview svg')",
        "积分窗上限",
    )
    evaluate("$('benchIpadMs1').value='151';$('benchIpadMs1').oninput();true")
    until("document.querySelector('.integrationWindow').textContent.includes('321 ms')", "积分窗复原")
    evaluate("$('benchMethod').value='SSF'; $('benchMethod').onchange(); true")
    until(
        "$('ssfMs1')?.value==='1000' && $('benchPlan').textContent.includes('70 点')"
        " && $('benchPlan').textContent.includes('2.9 s')",
        "SSF 混合时长",
    )
    click("#benchIsolated")
    evaluate("$('ssfEnd0').value='0';$('ssfEnd0').oninput();true")
    until(
        "$('benchBegin').disabled && !$('benchIsolated').checked && $('benchPlan').textContent.includes('11 mV')",
        "避免原厂静默跳过短扫描",
    )
    evaluate("$('ssfEnd0').value='10'; $('ssfIncrement').value='4';$('ssfIncrement').onchange();true")
    until(
        "$('benchPlan').textContent.includes('40 点') && $('benchPlan').textContent.includes('2.9 s')",
        "SSF 扫描多读数",
    )
    click("#ssfAdd")
    until("$('ssfStart2') && $('benchPlan').textContent.includes('55 点')", "SSF 追加一组")
    click("#benchSsf .programBody .programRow:last-child button")
    until("!$('ssfStart2') && $('benchPlan').textContent.includes('40 点')", "SSF 删除一组")
    click("#benchIsolated")
    evaluate("""
        $('benchMethod').value='SCV'
        $('benchMethod').onchange()
        true
    """)
    until(
        "$('benchRate').disabled && !$('benchIsolated').checked && $('benchBegin').disabled",
        "切换检查后重置",
    )
    evaluate("""
        $('benchMethod').value='SWV'
        $('benchMethod').onchange()
        $('benchPulseWidth').value='15'
        $('benchChannel').value='2'
        $('benchPeriod').value='50'
        $('benchPeriod').onchange()
        true
    """)
    until(
        "$('benchPlan').textContent.includes('1.5 s') && $('benchPlan').textContent.includes('30 点')"
        " && $('benchDetail').textContent.includes('三路') && $('benchChannel').value==='2'",
        "方波三路采集计划",
    )
    click("#benchIsolated")
    evaluate("""
        $('benchMethod').value='DNPV'
        $('benchMethod').onchange()
        true
    """)
    until(
        "!$('benchChannel') && $('benchPeriod').value==='200' && $('benchBegin').disabled"
        " && $('benchPlan').textContent.includes('6 s')",
        "差分常规脉冲周期和重新确认",
    )
    evaluate("""
        $('benchMethod').value='CV'
        $('benchMethod').onchange()
        $('benchWidth').value='20'
        $('benchRate').value='10'
        $('benchRate').onchange()
        true
    """)
    click("#benchIsolated")
    until("$('benchPlan').textContent.includes('60 点') && !$('benchBegin').disabled", "CV 内置电阻")
    click("#benchBegin")
    until(
        loaded
        + " && playing && signalInput.internal && livePointCount>=4 && $('resistorStats').textContent.includes('拟合电阻')",
        "绘图和电阻拟合",
    )
    until(
        "!playing && "
        + loaded
        + " && files.at(-1)[2]===60 && files.at(-1)[3]===10 && axes.bench?.n===60",
        "收齐及恢复扫速",
    )
    until(
        "!$('resistorStatus').hidden && !$('kind').offsetWidth && $('connect').hidden && !$('options').elements.basis.offsetWidth && !payload().o.area",
        "隔离参比和面积",
    )
    click("#wave")
    until(
        loaded
        + " && $('kind').offsetWidth && $('area').value==='0.196' && $('ph').value==='14' && $('resistorStatus').hidden",
        "保留样品条件",
    )


def simulated_resistor(port, *, confirmed, interval, points, trace, ready, received, cancel, internal):
    from voltlab.acquisition import dummy

    assert (port, confirmed, interval, points) == ("COM8", True, 0.1, 60)
    plan = dummy.resolve(internal, interval, points)
    spec = plan.channel(dict(zero=0, gain=1))
    trace.update(firmware=dict(version="22.02"), exit_sequence="pending")
    ready(spec)
    for i, e in enumerate(dummy.coordinates(plan, spec)):
        if cancel():
            break
        code = round((32768 + e * 32768) * spec.divider)
        received(code.to_bytes(spec.size, "little"), 0.15 + i * 0.1)
        time.sleep(0.035)
    trace.update(
        series={"state": "cancelled" if cancel() else "complete"}, closed=True, exit_sequence="sent"
    )


def simulated_sensitivity(port, *, confirmed, trace, case=None):
    import struct

    from voltlab.acquisition.calibration import converter_fields
    from voltlab.acquisition.checks import offsets, sensitivity

    assert port == "COM8" and confirmed is True
    mid = 32768 * 50000
    words = [mid] * 4 + [round(mid * f) for f in (1.9, 1.96, 1.9, 1.96)] + [40960, 24576]
    for delta in (1.3, 1.984, 9.92, 1.984):
        words.extend(round(mid * (1 + d / 20)) for d in (-delta, delta))
    packed = struct.pack("<18I", *words)
    record = converter_fields(packed[:4], packed)
    data = offsets.summarize(
        [mid] * 6 + [mid + (2_000_000 if case == "offset" else 0)], record["rows"][0]
    )
    samples = {"offset": [], "clip": [9.5], "deviation": [-7, -0.1]}.get(case, [-8.1, -0.1])
    numbers = [round(mid * (1 + x / 10)) for x in samples]
    slots = [63, 112, 112, 112, 74, 3, 4, 5, 11, 57, 63, 6, 126, 3, 4, 0, 8, 121, 122, 1, 62, 93, 92]
    slots.extend([0, 9, 7] * 6 + [93, 92, 9, 7, 10])
    if samples:
        slots.extend([6, 0, 74] + [3, 9, 7] * len(samples) + [3, 74])
    slots.extend([3, 4, 0, 8, 10])
    fw = dict(version="22.02", revision="2022-10-11")
    trace.update(
        firmware=fw,
        offset_firmware=fw,
        exit_sequence="sent",
        closed=True,
        offsets=data,
        converters=record,
        sensitivity=sensitivity.summarize(numbers, record, data),
        steps=[
            dict(slot=s, complete=True, bytes={63: 1, 62: 26, 7: 4, 112: 72 if k == 3 else 4}.get(s, 0))
            for k, s in enumerate(slots)
        ],
    )
    return data


def simulated_usb(port, *, confirmed, interval, points, trace, ready, received, cancel):
    from voltlab.acquisition.decoders.adc import Channel, single

    assert (port, confirmed, interval, points) == ("COM8", True, 0.1, 80)
    trace.update(firmware={"version": "22.02"}, exit_sequence="pending")
    ready(Channel("OCPT", 4, points, 10.0, 0.005, 0.999, 9.8, single(interval), divider=40000))
    for i in range(points):
        if cancel():
            break
        received(((32768 + i) * 40000).to_bytes(4, "little"), 0.2 + i * 0.1)
        time.sleep(0.1)
    trace.update(
        series={"state": "cancelled" if cancel() else "complete"}, closed=True, exit_sequence="sent"
    )


def main():
    if sys.platform != "win32":
        raise SystemExit("此命令需要 Windows 和 Edge WebView2")
    import webview

    from voltlab.acquisition import dummy, ocpt_run
    from voltlab.desktop import dialogs
    from voltlab.desktop.controllers import capture, files, planning
    from voltlab.desktop.windows import Windows
    from voltlab.workflow import sessions

    def dummy_converters(params, *, trace):
        import struct

        from voltlab.acquisition.calibration import converter_fields

        assert params["port"] == "COM8" and params["confirmed"] is True
        trace.update(closed=True, frames=[dict(tx=s, rx=s) for s in ("55", "AA")])
        if params.get("firmware"):
            trace["firmware"] = dict(version="22.02", revision="2022-10-11", received=26)
            return
        assert params.get("adc")
        center = 32768 * 50000
        words = [center] * 4 + [round(center * r) for r in (1.9, 1.96, 1.9, 1.96)] + [32768, 48768]
        for delta in (1.3, 1.984, 9.92, 1.984):
            words.extend([center, round(center * (1 + delta / 10))])
        raw = struct.pack("<18I", *words)
        trace["frames"] *= 2
        trace["adc"] = converter_fields(raw[:4], raw)

    def dummy_offsets(port, *, confirmed, trace, low_pair=False):
        if low_pair:
            return simulated_sensitivity(port, confirmed=confirmed, trace=trace)
        assert port == "COM8" and confirmed is True
        trace.update(
            closed=True, exit_sequence="sent", firmware=dict(version="22.02", revision="2022-10-11")
        )
        return capture.diagnostics.offsets.summarize(
            [32768 * 50000] * 6 + [32768 * 50000 + 2_000_000],
            dict(channel=1, span=10.0, zero=0.0, gain=1.0),
        )

    def dummy_probe(p, *, trace):
        if p.get("adc"):
            assert not p["firmware"]
            rows = [dict(channel=k, span=s, zero=0.001234, gain=1.0) for k in (1, 2) for s in (10.0, 2.5)]
            trace.update(closed=True, adc=dict(ms=[2.0, 5.0], rows=rows))
            return "模拟 ADC"
        assert p == dict(port="COM8", baud=115200, confirmed=True, firmware=True, adc=False)
        trace.update(
            frames=[dict(rx="55", ms=2.0), dict(rx="AA", ms=3.0)], closed=True, firmware=dict(ms=4.0)
        )
        return "模拟固件 11.02"

    with (
        patch.dict(os.environ, {"VOLTLAB_STATION": "模拟远程配置"}),
        patch.object(capture.station, "configured", side_effect=ValueError("模拟远程配置不可用")),
        patch.object(capture, "candidates", return_value=["COM8"]),
        patch.object(
            capture, "isolated_spot", return_value={"potential_V": 0.000321, "near_limit": False}
        ),
        patch.object(capture.diagnostics.offsets, "check", side_effect=dummy_offsets),
        patch.object(capture.diagnostics.converters, "probe", side_effect=dummy_converters),
        patch.object(ocpt_run, "acquire", side_effect=simulated_usb),
        patch.object(dummy, "acquire", side_effect=simulated_resistor),
        patch.object(planning, "candidates", return_value=["COM8"]),
        patch.object(planning, "port_report", return_value="模拟串口"),
        patch.object(planning, "probe", side_effect=dummy_probe),
        tempfile.TemporaryDirectory(prefix="voltlab-ui-") as temp,
        patch.object(sessions, "home", return_value=Path(temp)),
        patch.object(files, "example_files", return_value=[]),
        patch.object(dialogs, "folder", return_value=Path(temp) / "inbox"),
        patch.object(dialogs, "open_file", return_value=Path(temp) / "inbox" / "信号.vlrx"),
        patch.object(dialogs, "open_files", return_value=[Path(temp) / "inbox" / "样品.bin"]),
    ):
        inbox = Path(temp) / "inbox"
        inbox.mkdir()
        host = Windows(hidden=True)
        api = host.create()
        outcome = []

        def run():
            try:
                outcome.append(exercise(host, api, inbox))
            except Exception:
                traceback.print_exc()
            finally:
                for window in reversed(list(webview.windows)):
                    window.destroy()

        try:
            webview.start(run, gui="edgechromium", private_mode=True)
        finally:
            host.shutdown()
        saved = list(Path(temp).glob("*.vlt"))
        if not outcome or len(saved) != 30:
            raise SystemExit(f"桌面自检没有完成，历史记录 {len(saved)}/30")
        # The new limit case has its own history file. Confirm it can be
        # identified by the trip and the accepted prefix, independent of order.
        histories = []
        series = []
        for file in saved:
            items, settings, state = sessions.load(file)
            batch = settings.get("batch") or {}
            if batch.get("trial"):
                series.append((batch["step"], items[0][0].technique, state, len(items), settings["mode"]))
            else:
                histories.append(items)
        assert len(histories) == 24
        assert sorted(series) == [
            (1, "CV", "complete", 1, "autopeak"),
            (1, "CV", "complete", 1, "autopeak"),
            (1, "CV", "stopped", 1, "autopeak"),
            (2, "DDPA", "complete", 4, "pulsePairs"),
            (2, "i-t", "complete", 1, "raw"),
            (3, "IMP", "complete", 1, "phase"),
        ]
        trials = [
            items[0]
            for items in histories
            if items and getattr(items[0][0], "technique", None) == "ISTEP"
        ]
        assert len(trials) == 1 and len(trials[0][1][1]) == 83
        assert trials[0][0].metadata["越限读数"]["序号"] == 84
        ft = [items[0] for items in histories if items and items[0][0].technique == "FTACV"]
        assert len(ft) == 1 and len(ft[0][1][1]) == 8192 and ft[0][0].metadata["每周期点数"] == 32
        ssf = [items[0] for items in histories if items and items[0][0].technique == "SSF"]
        assert len(ssf) == 1
        name, (_, times, _, _) = ssf[0]
        assert len(times) == 224 and abs(times[-1] - 4.2) < 1e-8
        assert name.metadata["试读方案"]["fields"]["si"] == "2"
        assert list(name.source["程序段号"]) == [1] * 100 + [2] * 10 + [3] * 100 + [4] * 14
        for method, counts in (("CP", [30, 30]), ("PSA", [20, 100])):
            groups = [items for items in histories if items and items[0][0].technique == method]
            assert len(groups) == 1 and [len(d[1]) for _, d in groups[0]] == counts
        for method, counts in (
            ("CV", [700]),
            ("SCV", [132]),
            ("SWV", [166] * 3),
            ("BE", [51, 100]),
            ("i-t", [200]),
            ("OCPT", [100]),
            ("ECN", [50, 50]),
            ("DPA", [20] * 3),
            ("DDPA", [20] * 4),
            ("IPAD", [10]),
            ("TPA", [6]),
            ("IMPE", [7] * 3),
            ("IMPT", [6] * 3),
            ("IMP", [61]),
        ):
            groups = [
                items
                for items in histories
                if items
                and items[0][0].technique == method
                and "试读方案" in (items[0][0].metadata or {})
            ]
            assert len(groups) == 1 and [len(d[1]) for _, d in groups[0]] == counts
            if method in ("IMP", "IMPT", "IMPE"):
                for label, data in groups[0]:
                    assert len(label.frames) == len(data[1])
                    assert all(len(b) == 6144 for b in label.frames)
        print(outcome[0])


if __name__ == "__main__":
    main()
