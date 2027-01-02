"""Exercise independent history analysis during a real synthetic VLRX stream."""

import shutil
import subprocess
import threading
from pathlib import Path

import numpy as np
import pytest

from tests.desktop import test_projects
from tests.desktop.test_capture import call, setup_file, wait
from tests.desktop.test_instrument import PAYLOAD, SPEC
from tests.fixtures.projects import sample, state
from voltlab.acquisition import ocpt_run
from voltlab.desktop.app import COMMANDS
from voltlab.desktop.controllers import capture
from voltlab.workflow import sessions

host = test_projects.host
recorded = test_projects.recorded


def test_history_window_preserves_active_acquisition_and_original_record(host, tmp_path, monkeypatch):
    monkeypatch.setattr(sessions, "home", lambda: tmp_path / "history")
    source = sessions.home() / "previous.vlt"
    original = recorded(source, 52)
    active = host.create()
    active._items = sample()
    prior = list(active._items)
    active._window.path = tmp_path / "active_project.vlproj"
    assert call(active, "projectChanged", True) is None

    # Follow a deliberately incomplete stream. Its worker remains live until
    # we append the rest of the valid synthetic acquisition below.
    path, remainder, start = setup_file(active, tmp_path, monkeypatch, 65)
    wait(active, lambda info: info["points"] == 28 and info["capture"]["waiting"])
    session = active._session
    record = session.path
    assert session.thread.is_alive() and active._capture.pending
    assert start["ids"] == [len(prior)] and active._items == prior
    assert not active.call("restore", source.name)["ok"]
    assert not active.call("importRecord", None)["ok"]

    name = call(active, "projectHistory")
    other = host._windows[2]
    assert call(other, "projectBoot") == dict(historyAnalysis=True, name=name)
    assert other._history_of == active._number
    assert "不连接仪器" in other._window.title
    assert other._capture is not active._capture
    assert other._session is None and not other._items
    assert call(active, "projectHistory") == name and other._window.focus == 1
    assert len(host._windows) == 2

    entries = call(other, "recordings")
    assert any(entry["file"] == source.name for entry in entries)
    (rows, ids), options, restored = call(other, "restore", source.name)
    assert restored == "complete" and rows[ids[0]][2] == 52
    assert len(other._items) == 1 and active._items == prior
    assert session is active._session and record == session.path
    assert active._capture.pending and session.thread.is_alive()

    # Saving a separate analysis project must preserve the previously saved
    # data and not affect the original window's dirty state or dialog owner.
    other._window.path = tmp_path / "past-analysis.vlproj"
    save = call(other, "projectSave", state(1))
    assert save["name"] == other._window.path.name
    assert other._window.path.is_file() and not other._dirty
    assert active._dirty and active._window.path.name == "active_project.vlproj"
    assert source.read_bytes() == original
    assert not other.call("end", {"record": record.name})["ok"]
    assert session.thread.is_alive() and active._capture.pending

    # Closing the analysis window does not request stop or join the other
    # window's acquisition. The real stream can then accept the rest.
    assert other._window.events.closing.fire() == [None]
    other._window.events.closed.fire()
    assert len(host._windows) == 1 and active._session is session
    assert session.thread.is_alive() and active._capture.pending
    with path.open("ab") as stream:
        stream.write(remainder)
    result = wait(active, lambda info: info["state"] == "complete")
    assert result["points"] == 1000 and result["record"] == start["record"] == record.name
    assert result["library"]["ids"] == start["ids"] and len(active._items) == len(prior) + 1
    assert not active._capture.pending and source.read_bytes() == original
    items, _, saved_state = sessions.load(record)
    assert saved_state == "complete" and len(items[0][1][1]) == 1000
    np.testing.assert_array_equal(items[0][1][1], active._items[-1][1][1])


@pytest.mark.parametrize("action", sorted(capture.DEVICE_COMMANDS | {"instrumentInfo", "ports"}))
def test_history_window_blocks_all_device_entrypoints(host, monkeypatch, action):
    api = host.create()
    assert call(api, "projectHistory")
    history = host._windows[2]

    sentinel = []

    def simulated_device(*args):
        sentinel.append(args)
        return "simulated"

    monkeypatch.setitem(COMMANDS, action, simulated_device)
    result = history.call(action, {})
    assert not result["ok"] and "仅用于历史分析" in result["error"]
    assert not sentinel
    # A normal project still reaches its own (simulated) device handler.
    assert call(api, action, {}) == "simulated"
    assert len(sentinel) == 1


def test_history_close_during_simulated_usb_does_not_stop_device_stream(host, tmp_path, monkeypatch):
    monkeypatch.delenv("VOLTLAB_STATION", raising=False)
    monkeypatch.setattr(sessions, "home", lambda: tmp_path / "history")
    monkeypatch.setattr(capture, "candidates", lambda: ["COM8"])
    monkeypatch.setattr(capture.device_gate, "blocked", lambda _: False)
    source = sessions.home() / "previous.vlt"
    original = recorded(source, 52)
    waiting, release, cancelled = threading.Event(), threading.Event(), threading.Event()

    def driver(port, *, interval, points, confirmed, trace, received, ready, cancel):
        assert (port, interval, points, confirmed) == ("COM8", 0.1, 12, True)
        trace.update(
            firmware={"version": "22.02"}, exit_sequence="pending", series={"state": "initializing"}
        )
        ready(SPEC)
        for i in range(points):
            if i == 4:
                waiting.set()
                while not release.wait(0.01) and not cancel():
                    pass
            if cancel():
                cancelled.set()
                break
            received(((32768 + i) * 40000).to_bytes(4, "little"), 0.19 + 0.1 * i)
        trace.update(
            closed=True, exit_sequence="sent", series={"state": "cancelled" if cancel() else "complete"}
        )

    monkeypatch.setattr(ocpt_run, "acquire", driver)
    active = host.create()
    started = call(active, "instrumentStart", PAYLOAD)
    run = active._session
    try:
        assert waiting.wait(3)
        assert call(active, "poll")["points"] == 4
        rejected = active.call("restore", source.name)
        assert not rejected["ok"] and "请先停止 USB 采集" in rejected["error"]
        call(active, "projectHistory")
        other = host._windows[2]
        call(other, "restore", source.name)
        assert not other.call("end", {"record": started["record"]})["ok"]
        assert other._window.events.closing.fire() == [None]
        other._window.events.closed.fire()
        assert run.thread.is_alive() and not cancelled.is_set()
        assert active._session is run and active._capture.pending
        assert call(active, "poll")["points"] == 4
        release.set()
        finished = wait(active, lambda info: info["state"] == "complete")
        assert finished["record"] == started["record"] and finished["points"] == 12
        assert finished["library"]["ids"] == started["ids"]
        assert len(active._items) == 1 and source.read_bytes() == original
        assert not cancelled.is_set()
        items, _, status = sessions.load(run.path)
        assert status == "complete" and len(items[0][1][1]) == 12
        assert items[0][0].metadata["端口关闭"]
    finally:
        release.set()


def test_history_button_routes_to_new_window_only_while_playing():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is required to run the real history JavaScript")
    browser = Path(__file__).resolve().parents[2] / "voltlab/ui/scripts/workflow/record_browser.js"
    subprocess.run(
        [
            node,
            "-e",
            """
            const assert = require('node:assert/strict')
            const fs = require('node:fs')
            const vm = require('node:vm')
            let calls = [], resolve, reject
            const ctx = vm.createContext({
              playing: false,
              api: name => {
                calls.push(name)
                return new Promise((ok, fail) => { resolve = ok; reject = fail })
              },
              status: () => {},
              local: () => { calls.push('local') }
            })
            vm.runInContext(fs.readFileSync(process.argv[1], 'utf8'), ctx)
            vm.runInContext('recordBrowser.open = local', ctx)
            const list = () => vm.runInContext('historyList()', ctx)
            ;(async () => {
              await list()
              assert.deepEqual(calls, ['local'])
              ctx.playing = true
              let first = list()
              await list()
              assert.deepEqual(calls, ['local', 'projectHistory'])
              resolve()
              await first
              first = list()
              reject(Error('native window failed'))
              await assert.rejects(first, /native window failed/)
              first = list()
              resolve()
              await first
              assert.deepEqual(calls, ['local', 'projectHistory','projectHistory','projectHistory'])
              ctx.playing = false
              await list()
              assert.equal(calls.at(-1), 'local')
            })().catch(error => { console.error(error); process.exitCode = 1 })
            """,
            str(browser),
        ],
        check=True,
        timeout=15,
    )


def test_history_design_never_offers_usb_even_after_late_status():
    node = shutil.which("node")
    if not node:
        pytest.skip("Node.js is required to run the sample controls")
    script = Path(__file__).resolve().parents[2] / "voltlab/ui/scripts/workflow/instrument.js"
    js = r"""
const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm')
const controls={}, get=id=>controls[id]??={}
let history=false, calls=0, resolve, reject
const ctx={ $:get, tech:'cv', queue:[{}], view:'wave', watching:false, playing:false, pendingScale:false,
  document:{body:{classList:{contains:key=>key==='historyAnalysis'&&history}}},
  api:cmd=>{ assert.equal(cmd,'instrumentSampleStatus'); calls++
    return new Promise((ok,fail)=>{resolve=ok; reject=fail}) } }
vm.createContext(ctx)
vm.runInContext(fs.readFileSync(process.argv[1],'utf8'),ctx)
const refresh=()=>vm.runInContext('refreshSampleEntry()',ctx)
const ready={supported:true,configured:true}
function verifyHidden(){
  for (const id of ['runPlanSample','sampleQueue']) assert.equal(get(id).hidden,true,id)
  assert.equal(get('samplePlanStatus').textContent,'')
}
;(async()=>{
  const main=refresh();resolve(ready);await main
  assert(!controls.sampleConnection, 'No method-local wiring button')
  assert.equal(get('runPlanSample').disabled,false)
  assert.equal(get('sampleQueue').disabled,false)
  for(const finish of [()=>resolve(ready),()=>reject(Error('late'))]){
    history=false
    const pending=refresh()
    history=true  // Project boot resolved while status was still pending.
    finish();await pending;verifyHidden()
  }
  const before=calls
  await refresh();verifyHidden()
  await assert.rejects(vm.runInContext('plannedSampleDialog()',ctx),/历史分析/)
  assert.equal(calls,before)
})().catch(e=>{console.error(e);process.exitCode=1})
"""
    subprocess.run([node, "-e", js, str(script)], check=True, timeout=15)
