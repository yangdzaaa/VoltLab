"""Windows WebView2 acceptance for history analysis during simulated USB capture.

Run with python -m tools.verify.desktop.history_isolation. No real USB, SSH,
installation or deployment. Both the old record and new input are synthetic.
"""

import sys
import tempfile
import threading
import traceback
from pathlib import Path
from unittest.mock import patch

import numpy as np

from tools.check_desktop import controls
from tools.verify.desktop.projects import wait_for
from voltlab.acquisition import ocpt_run
from voltlab.acquisition.decoders.adc import Channel, single
from voltlab.data import TraceName
from voltlab.desktop import dialogs
from voltlab.desktop.controllers import capture, files, planning
from voltlab.desktop.windows import Windows
from voltlab.workflow import sessions


def exercise(host, active, source, initial_bytes, stage_file, release):
    evaluate, until, click = controls(active._window)
    loaded = "$('plot').naturalWidth > 0 && !$('plot').classList.contains('pending')"
    until("view==='wave' && $('field_sens') && !$('plot').hasAttribute('src')", "空白实验设计")
    # The application no longer invents a reference at first launch. These
    # conditions belong only to this synthetic OCPT fixture.
    evaluate(
        "applySettings({ref:{kind:'ags',offset:'',ph:'7',temp:'25'},area:''},'wave');"
        "setBasis('rhe');pick('ocp');true"
    )
    click("#benchStart")
    until(
        "$('benchPort')?.value==='COM8' && $('benchDuration') && !$('benchIsolated').checked",
        "模拟工作站入口",
    )
    evaluate("""
        $('benchDuration').value='8'
        $('benchInterval').value='0.1'
        $('benchInterval').onchange()
        true
    """)
    click("#benchIsolated")
    until("$('benchPlan').textContent.includes('80 点') && !$('benchBegin').disabled", "模拟采集设定")
    click("#benchBegin")
    until(loaded + " && playing && signalInput.device && livePointCount===4", "模拟 USB 首批点")
    until(
        "$('live').textContent.includes('t已记录') && $('live').textContent.includes('E原始')"
        " && !$('live').textContent.includes('I原始') && !$('live').textContent.includes('Q接收累计')",
        "OCPT 状态栏仅显示已记录时间与原始电位",
    )
    first = evaluate("JSON.stringify([signalInput.record,checked(),livePointCount])")
    original = active._session
    committed = original.path.read_bytes()
    assert not evaluate("$('archive').inert")
    until("$('vlt').textContent==='阶段 VLT' && !$('vlt').disabled", "阶段 VLT 入口")
    click("#vlt")
    until("$('status').textContent.includes('阶段 VLT 已保存')", "采集中导出阶段快照")
    stage, _, state = sessions.load(stage_file)
    assert state == "incomplete" and len(stage[0][1][1]) == 4
    assert stage[0][0].metadata["阶段快照"] is True
    assert stage[0][0].metadata["快照来源记录"] == original.path.name
    assert original.path.read_bytes() == committed
    assert active._session is original and original.thread.is_alive()
    assert evaluate("JSON.stringify([signalInput.record,checked(),livePointCount])") == first
    click("#archive")
    wait_for(lambda: len(host.listing(active)) == 2, "独立历史窗口")
    other = next(api for api in host._windows.values() if api is not active)
    read, wait, press = controls(other._window)
    wait(
        "document.body.classList.contains('historyAnalysis') && $('box').open && "
        "$('recordPane')?.querySelector('.record') && !$('ports').offsetWidth",
        "历史分析模式与原生窗口",
    )
    wait(
        r"""(() => {
        const row = [...$('recordPane').querySelectorAll('.record')]
          .find(button=>button.title==='partial-imp.vlt')
        const evidence = row?.querySelector('.recordEvidence')
        return !!evidence && /14 \/ 21 点/.test(evidence.textContent) &&
          evidence.textContent.includes('退出未确认') && evidence.textContent.includes('端口已关闭') &&
          row.textContent.includes('流程已结束') && row.textContent.includes('点数不足计划') &&
          !row.textContent.includes('已收齐') && getComputedStyle(evidence).whiteSpace==='normal'
    })()""",
        "14/21 记录的流程、数据与退出分开显示",
    )
    read("$('recordStatus').value='待核对'; $('recordStatus').onchange(); true")
    wait(
        """[...$('recordPane').querySelectorAll('.record')].filter(button=>!button.parentElement.hidden)
      .map(button=>button.title).join()==='partial-imp.vlt'""",
        "按待核对筛选",
    )
    read("$('recordStatus').value=''; $('recordStatus').onchange(); true")
    read("""
        [...$('recordPane').querySelectorAll('.record')]
          .find(button=>button.title==='partial-imp.vlt').click()
        true
    """)
    wait(
        loaded + " && !$('box').open && files.length===1 && files[0][2]===14"
        " && $('live').textContent.includes('点数不足计划') && $('live').textContent.includes('退出未确认')"
        " && !$('live').textContent.includes('已收齐')",
        "独立打开部分阻抗记录",
    )
    press("#wave")
    wait(
        "view==='wave' && $('enqueue').offsetWidth>0 && "
        "['ports','samplePlanStatus','runPlanSample','sampleQueue']"
        ".every(id=>!$(id).offsetWidth)",
        "历史窗口仍可编排方案，不出现设备入口",
    )
    press("#curve")
    wait("view==='curve' && files.length===1", "返回已打开的历史曲线")
    press("#clear")
    wait("files.length===0", "只清空历史分析窗口")
    press("#archive")
    wait("$('recordPane')?.querySelector('.record') && $('box').open", "重新浏览旧记录")
    read("""
        [...$('recordPane').querySelectorAll('.record')]
          .find(button=>button.title==='previous.vlt').click()
        true
    """)
    wait(loaded + " && !playing && !$('box').open && files.length===1 && files[0][2]===52", "旧记录分析")
    assert not other.call("instrumentInfo", {"target": "remote"})["ok"]
    assert not other.call("end", {"record": original.path.name})["ok"]
    assert evaluate("JSON.stringify([signalInput.record,checked(),livePointCount])") == first
    assert active._session is original and original.thread.is_alive()
    # Restore and close remain entirely local to that separate window.
    other._window.destroy()
    wait_for(lambda: len(host.listing(active)) == 1, "关闭历史窗口")
    assert evaluate("JSON.stringify([signalInput.record,checked(),livePointCount])") == first
    assert active._session is original and original.thread.is_alive()
    release.set()
    until(loaded + " && !playing && !signalInput.active && files.at(-1)[2]===80", "USB 继续并完整结束")
    items, _, status = sessions.load(original.path)
    assert status == "complete" and len(items[0][1][1]) == 80
    snapshot, _, snapshot_status = sessions.load(stage_file)
    assert snapshot_status == "incomplete"
    np.testing.assert_array_equal(snapshot[0][1][1], items[0][1][1][:4])
    np.testing.assert_array_equal(snapshot[0][1][2], items[0][1][2][:4])
    for key, value in snapshot[0][0].source.items():
        np.testing.assert_array_equal(value, items[0][0].source[key][:4])
    assert source.read_bytes() == initial_bytes
    print("WebView2 验收通过：14/21 历史状态、4 点阶段 VLT、52 点旧记录分析、模拟 USB 4→80 点。")


def main():
    if sys.platform != "win32":
        raise SystemExit("此命令需要 Windows 和 Edge WebView2")
    import webview

    release = threading.Event()

    def driver(port, *, confirmed, interval, points, trace, ready, received, cancel):
        assert (port, confirmed, interval, points) == ("COM8", True, 0.1, 80)
        trace.update(firmware={"version": "22.02"}, exit_sequence="pending")
        ready(Channel("OCPT", 4, points, 10.0, 0.005, 0.999, 9.8, single(interval), divider=40000))
        for i in range(points):
            if i == 4:
                while not release.wait(0.01) and not cancel():
                    pass
            if cancel():
                break
            received(((32768 + i) * 40000).to_bytes(4, "little"), 0.2 + i * 0.1)
        trace.update(
            series={"state": "cancelled" if cancel() else "complete"},
            closed=True,
            exit_sequence="sent",
        )

    with (
        tempfile.TemporaryDirectory(prefix="voltlab-history-ui-") as temp,
        patch.object(sessions, "home", return_value=Path(temp)),
        patch.object(dialogs, "select_destination", return_value=Path(temp) / "phase.vlt"),
        patch.object(capture.station, "configured", side_effect=RuntimeError("不应查询 SSH")),
        patch.object(capture, "candidates", return_value=["COM8"]),
        patch.object(capture.device_gate, "blocked", return_value=False),
        patch.object(ocpt_run, "acquire", side_effect=driver),
        patch.object(planning, "candidates", return_value=["COM8"]),
        patch.object(planning, "port_report", return_value="模拟串口"),
        patch.object(planning, "probe", side_effect=RuntimeError("不应探测真实端口")),
        patch.object(files, "example_files", return_value=[]),
    ):
        source = Path(temp) / "previous.vlt"
        name = TraceName("历史样品")
        name.technique, name.scan = "CV", 50
        x = np.linspace(0, 1, 52)
        cfg = dict(mode="raw", basis="original", area="", shift="", paper={}, currentSign="record")
        sessions.Session(
            [(name, ("E", x, np.sin(6 * x) * 1e-4, None))], cfg, 1, destination=source
        ).save_analysis()
        initial_bytes = source.read_bytes()
        partial = Path(temp) / "partial-imp.vlt"
        imp = TraceName("早期阻抗记录")
        imp.technique = "IMP"
        imp.metadata = dict(计划点数=21, 有效点数=14, 端口关闭=True, 退出序列="未发送")
        x_imp = np.linspace(100, 200, 14)
        sessions.Session(
            [(imp, ("Z", x_imp, np.linspace(1, 40, 14), np.geomspace(100, 1, 14)))],
            cfg,
            1,
            destination=partial,
        ).save_analysis(source="instrument")
        host = Windows(hidden=True)
        active = host.create()
        outcome = []

        def run():
            try:
                exercise(host, active, source, initial_bytes, Path(temp) / "phase.vlt", release)
                outcome.append(True)
            except Exception:
                traceback.print_exc()
            finally:
                release.set()
                for window in reversed(list(webview.windows)):
                    window.destroy()

        try:
            webview.start(run, gui="edgechromium", private_mode=True)
        finally:
            release.set()
            host.shutdown()
        if not outcome:
            raise SystemExit("历史窗口隔离自检未完成")


if __name__ == "__main__":
    main()
