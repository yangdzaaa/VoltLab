"""Native Windows session approval stays independent of projects and JS values."""

from types import SimpleNamespace

import pytest

from tests.desktop.test_sample_route import call, design
from voltlab.acquisition.sample_route import LocalBinding
from voltlab.desktop import sample_setup as setup
from voltlab.desktop.app import Api


def selection():
    return setup.profile(("COM8", "unit"), "合成测试", "-0.4", "0.6", "1", "50")


@pytest.fixture
def desktop(monkeypatch, tmp_path):
    import serial

    def forbidden(*args, **kwargs):
        pytest.fail("unexpected serial access")

    monkeypatch.setattr(serial, "Serial", forbidden)
    device = SimpleNamespace(device="COM8", serial_number="unit", vid=0x10C4, pid=0xEA60)
    monkeypatch.setattr(setup.list_ports, "comports", lambda: [device])
    monkeypatch.setattr(setup.device_gate, "folder", lambda: tmp_path)
    monkeypatch.setattr(setup, "prompt", lambda *args: selection())
    api = Api()
    api._window = SimpleNamespace(native=object())
    yield api
    api._shutdown()


def test_setup_scoped_and_offer_invalidated(desktop, monkeypatch):
    a = desktop
    assert not a.call("sampleConnection", {"confirmed": True})["ok"]
    assert not a._capture.sample_binding
    assert call(a, "sampleConnection", {}) is True
    assert type(a._capture.sample_binding) is LocalBinding
    offer = call(a, "instrumentPlanReview", dict(row=design(), scope="sample"))
    assert offer["program"]["sampleEnvelope"]["maxCurrentA"] == 0.001
    assert call(a, "sampleConnection", {}) is True
    assert not a.call(
        "instrumentPlanStart",
        dict(token=offer["token"], port="COM8", scope="sample", paper={}, confirmed=True),
    )["ok"]
    old = a._capture.sample_binding
    monkeypatch.setattr(setup, "prompt", lambda *args: None)
    assert call(a, "sampleConnection", {}) is False and a._capture.sample_binding is old
    a._history_of = object()
    assert not a.call("sampleConnection", {})["ok"]


def test_no_change_to_registered_profile_or_occupied_session(desktop):
    desktop._capture.pending = True
    assert not desktop.call("sampleConnection", {})["ok"]
    desktop._capture.pending = False
    registered = LocalBinding(selection())
    desktop._capture.sample_binding = registered
    assert not desktop.call("sampleConnection", {})["ok"]
    assert desktop._capture.sample_binding is registered


def test_recovery_does_not_pick_a_port_among_multiple_devices(desktop, monkeypatch):
    other = SimpleNamespace(device="COM9", serial_number="other", vid=0x10C4, pid=0xEA60)
    first = setup.list_ports.comports()[0]
    monkeypatch.setattr(setup.list_ports, "comports", lambda: [first, other])
    monkeypatch.setattr(setup.device_gate, "blocked", lambda port: port == "COM8")
    monkeypatch.setattr(setup, "confirm_resistor", lambda *_: pytest.fail("ambiguous recovery"))
    assert not desktop.call("resistorIdleRecovery", {})["ok"]


def test_ambiguous_stale_and_blocked_port(desktop, monkeypatch):
    item = setup.list_ports.comports()[0]
    monkeypatch.setattr(setup.list_ports, "comports", lambda: [item, item])
    assert not desktop.call("sampleConnection", {})["ok"]
    monkeypatch.setattr(setup.list_ports, "comports", lambda: [item])
    monkeypatch.setattr(setup.device_gate, "blocked", lambda p: True)
    assert not desktop.call("sampleConnection", {})["ok"]
    monkeypatch.setattr(setup.device_gate, "blocked", lambda p: False)

    def replace(*args):
        item.serial_number = "other"
        return selection()

    monkeypatch.setattr(setup, "prompt", replace)
    assert not desktop.call("sampleConnection", {})["ok"]
    assert desktop._capture.sample_binding is None


@pytest.mark.parametrize(
    "field,value", [(0, -11), (1, 11), (2, 0), (2, 251), (2, "nan"), (3, 0), (3, 101)]
)
def test_range(field, value):
    values = [-10, 10, 250, 100]
    values[field] = value
    with pytest.raises(ValueError):
        setup.profile(("COM8", "unit"), "synthetic", *values)


@pytest.mark.parametrize(
    "action",
    [
        "decline",
        "replace",
        "ok",
        "missing_exit",
        "bad_first",
        "bad_second",
        "bad_version",
        "reconnect",
        "reconnect-stale",
        "reconnect-echo",
        "reconnect-mid",
        "reconnect-last",
        "reconnect-busy",
        "reconnect-forged",
        "reconnect-tail",
        "reconnect-serial",
        "reconnect-close",
    ],
)
def test_native_resistor_idle_only(desktop, monkeypatch, tmp_path, action):
    import sys

    from tests.desktop.test_sample_route import Wire
    from voltlab.acquisition import chi660
    from voltlab.acquisition.checks import galvanostatic
    from voltlab.experiments import sample_route
    from voltlab.workflow import sessions

    if sys.platform != "win32":
        pytest.skip("Windows file lease")
    monkeypatch.setattr(sessions, "home", lambda: tmp_path)
    with setup.device_gate.hold("COM8", dict(closed=True, exit_sequence="pending")):
        pass
    assert not setup.devices()
    soft = action.startswith("reconnect")
    ticket = setup.device_gate.pending_reconnect("COM8")
    assert ticket is not None
    calls = []

    def confirm(owner, identity):
        calls.append(identity)
        if action in ("replace", "reconnect-serial"):
            setup.list_ports.comports()[0].serial_number = "other"
        if action == "reconnect-stale":
            from dataclasses import replace

            return replace(ticket, stamp=(0, 0, 0))
        if soft:
            return ticket
        return action != "decline"

    monkeypatch.setattr(setup, "confirm_resistor", confirm)
    assert not desktop.call("sampleConnection", {"powerCycled": True})["ok"] and not calls
    native = sample_route.resolve(design())[0]
    wire = Wire(native, native.timing.count, None)
    wire.events = wire.events[:3]
    for packet, _ in galvanostatic.finish():
        wire.events.extend([(b"\x55", b"\x55"), (b"\xaa", b"\xaa"), (packet, b"")])
    if action == "bad_first":
        wire.events[0] = (b"\x55", b"\xe0")
    if action == "bad_second":
        wire.events[1] = (b"\xaa", b"\x55")
    if action == "bad_version":
        wire.events[2] = (wire.events[2][0], bytes(26))
    if action == "missing_exit":
        wire.events[-1] = (b"invalid", b"")
    if soft:
        wire.events.extend(wire.events[:3])
        if action == "reconnect-echo":
            wire.events[0] = (b"\x55", b"\xe0")
        if action == "reconnect-mid":
            wire.events[9] = (b"\x55", b"\xaa")
        if action == "reconnect-last":
            wire.events[-1] = (wire.events[-1][0], bytes(26))
        if action == "reconnect-tail":
            wire.events[-1] = (wire.events[-1][0], wire.events[-1][1] + b"\xe0")
        if action == "reconnect-busy":
            wire.data.extend(b"\x55")
    wire.is_open = False

    class Context:
        def __getattr__(self, key):
            return getattr(wire, key)

        def __enter__(self):
            wire.is_open = True
            return wire

        def __exit__(self, *args):
            wire.is_open = action == "reconnect-close"

        @property
        def is_open(self):
            return wire.is_open

    monkeypatch.setattr(chi660.serial, "Serial", lambda **kw: Context())
    monkeypatch.setattr(chi660, "require_idle", lambda: None)
    blocked = desktop.call("sampleConnection", {})
    assert not blocked["ok"] and "退出记录" in blocked["error"]
    assert not calls and wire.at == 0 and setup.device_gate.blocked("COM8")
    assert not desktop.call("resistorIdleRecovery", {"powerCycled": True})["ok"]
    assert not calls and wire.at == 0
    if action == "reconnect-forged":
        assert not desktop.call("resistorIdleRecovery", {"reconnect": True})["ok"]
        assert not calls and not wire.at and setup.device_gate.pending_reconnect("COM8") == ticket
        return
    reply = desktop.call("resistorIdleRecovery", {})
    assert calls == [("COM8", "unit")]
    assert (
        desktop._session is None
        and not desktop._capture.configuring
        and desktop._capture.sample_binding is None
    )
    if soft:
        import json

        ok = action == "reconnect"
        assert setup.device_gate.blocked("COM8") is not ok
        assert reply["ok"] is ok, reply
        if action in ("reconnect-stale", "reconnect-serial"):
            assert not wire.at and setup.device_gate.pending_reconnect("COM8") == ticket
            return
        assert setup.device_gate.pending_reconnect("COM8") is None
        [receipt] = (tmp_path / "诊断").glob("*.resistor-idle.json")
        report = json.loads(receipt.read_text(encoding="utf8"))
        trace = report["trace"]
        assert report["powerCycled"] is None and report["recovery"] == "reconnect"
        assert report["ok"] is ok
        if ok:
            assert wire.at == len(wire.events) and trace["closed"] and trace["idle_verified"]
            assert len(trace["steps"]) == len(galvanostatic.finish())
            assert all(len(s["echo"]) == 2 and s["complete"] for s in trace["steps"])
            assert trace["idle_recheck"]["firmware"]["version"] == trace["firmware"]["version"]
        else:
            at = wire.at
            assert at == {"reconnect-busy": 0, "reconnect-echo": 1, "reconnect-mid": 10}.get(
                action, len(wire.events)
            )
            assert not desktop.call("resistorIdleRecovery", {})["ok"] and wire.at == at
        return
    assert setup.device_gate.blocked("COM8") == (action != "ok"), reply
    if action == "ok":
        assert wire.at == len(wire.events) and reply == dict(ok=True, value="idle"), reply
    elif action.startswith("bad_"):
        import json

        assert not reply["ok"] and "未启动测量" in reply["error"]
        assert wire.at == {"bad_first": 1, "bad_second": 2, "bad_version": 3}[action]
        [receipt] = (tmp_path / "诊断").glob("*.resistor-idle.json")
        trace = json.loads(receipt.read_text(encoding="utf8"))["trace"]
        assert trace["opened"] and trace["closed"] and not trace.get("steps")
        failure = trace["connection_failure"]
        assert failure["stage"] == ("firmware" if action == "bad_version" else "handshake")
        expected = [("55", "55"), ("AA", "AA")]
        if action == "bad_first":
            expected = [("55", "E0")]
        if action == "bad_second":
            expected[-1] = ("AA", "55")
        assert [(x["tx"], x["rx"]) for x in failure["echo"]] == expected
        assert all(x["ms"] >= 0 for x in failure["echo"])
    elif action == "missing_exit":
        assert not reply["ok"] and wire.at == len(wire.events) - 1
    else:
        assert wire.at == 0 and reply["ok"] == (action == "decline")


def test_instrument_connection_needs_real_firmware_and_clears_stale_identity(desktop, monkeypatch):
    from voltlab.desktop.controllers import planning

    opened = []

    def probe(p, *, trace):
        opened.append(p)
        trace.update(closed=True, firmware=dict(version="22.02", revision="2022-10-11"))

    monkeypatch.setattr(planning, "probe", probe)
    request = dict(port="COM8", confirmed=True)
    state = lambda: call(desktop, "instrumentConnection", {})
    assert state()["ports"] == ["COM8"] and state()["verified"] is None
    assert not desktop.call("connectInstrument", dict(request, confirmed=False))["ok"]
    assert not desktop.call("connectInstrument", dict(request, port="COM9"))["ok"]
    assert not opened
    assert call(desktop, "connectInstrument", request)["verified"] == "COM8"
    assert opened == [dict(request, firmware=True, baud=115200)]
    assert state()["limits"] is None and state()["verified"] == "COM8"
    setup.list_ports.comports()[0].serial_number = "changed"
    assert state()["verified"] is None
    monkeypatch.setattr(planning, "probe", lambda p, *, trace: trace.update(closed=True))
    assert not desktop.call("connectInstrument", request)["ok"]
    assert state()["verified"] is None
    desktop._history_of = object()
    assert not desktop.call("connectInstrument", request)["ok"]
    assert not desktop.call("instrumentConnection", {})["ok"]


def test_cv_full_user_span_is_independent_of_bench_registration(desktop, monkeypatch):
    from tests.desktop.test_sample_scan import scan

    row = dict(scan("cv"), basis="raw", ref={}, area="")
    row["fields"].update(ei="0.2", el="0", eh="0.8", v="50", si="1", cl="4", qt="2", sens="1e-4")
    assert call(desktop, "sampleConnection", {})
    review = dict(row=row, scope="sample")
    rejected = desktop.call("instrumentPlanReview", review)
    assert not rejected["ok"] and "0.8" in rejected["error"] and "测量设置" in rejected["error"], rejected
    selected = setup.profile(("COM8", "unit"), "synthetic", "-1", "1", "0.9", "20")
    monkeypatch.setattr(setup, "prompt", lambda *_: selected)
    assert call(desktop, "sampleConnection", {})
    offer = call(desktop, "instrumentPlanReview", review)
    assert float(offer["raw"]["eh"]) == 0.8 and float(offer["raw"]["el"]) == 0
    assert float(offer["raw"]["sens"]) == 1e-4
    state = call(desktop, "instrumentConnection", {})
    assert state["matched"] and state["limits"]["current"] == 0.0009
    assert state["verified"] is None and desktop._session is None
