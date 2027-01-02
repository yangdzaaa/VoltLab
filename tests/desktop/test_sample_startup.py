"""Normal host entry registration and explicit sample start, no real registry or serial."""
import hashlib
import json
from contextlib import contextmanager
from types import SimpleNamespace

import pytest
import webview

from tests.desktop.test_projects import Window
from tests.desktop.test_sample_route import Replay, call, design
from voltlab import __version__
from voltlab.__main__ import main
from voltlab.acquisition import chi660, sample_route
from voltlab.desktop import sample_profile
from voltlab.desktop.controllers import capture
from voltlab.workflow import sessions


class Registry:
    HKEY_CURRENT_USER = object()
    KEY_SET_VALUE = 1
    KEY_QUERY_VALUE = 2
    REG_BINARY = 3

    def __init__(self):
        self.value = None

    @contextmanager
    def CreateKeyEx(self, root, name, reserved, access):
        assert (root, name, reserved, access) == (
            self.HKEY_CURRENT_USER, sample_profile.REG_KEY, 0, self.KEY_SET_VALUE
        )
        yield self

    @contextmanager
    def OpenKey(self, root, name, reserved, access):
        assert (root, name, reserved) == (self.HKEY_CURRENT_USER, sample_profile.REG_KEY, 0)
        if self.value is None:
            raise FileNotFoundError()
        yield self

    def SetValueEx(self, key, name, reserved, typ, data):
        assert key is self and name == sample_profile.REG_VALUE and typ == self.REG_BINARY
        self.value = data, typ

    def QueryValueEx(self, key, name):
        assert key is self and name == sample_profile.REG_VALUE
        return self.value

    def DeleteValue(self, key, name):
        assert key is self and name == sample_profile.REG_VALUE
        self.value = None

    def FlushKey(self, key):
        assert key is self


def document():
    return dict(
        schema=sample_profile.SCHEMA,
        softwareVersion=__version__,
        firmware=dict(version="22.02", revision="2022-10-11", configuration=0),
        device=dict(port="COM8", vid=0x10C4, pid=0xEA60, serialNumber="CLOUD-TEST-ONLY"),
        approval=dict(
            connection="synthetic sample test only", evidence="cloud transport test only",
            maxCurrentA=.001, minPotentialV=-.5, maxPotentialV=.8, startupToleranceV=.05,
        ),
    )


def write_doc(path, obj):
    data = json.dumps(obj).encode("utf-8")
    path.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


@pytest.fixture
def host(monkeypatch, tmp_path):
    registry = Registry()
    monkeypatch.setattr(sample_profile, "sys", SimpleNamespace(platform="win32"))
    monkeypatch.setattr(sample_profile, "_registry", lambda: registry)
    monkeypatch.setattr(sessions, "home", lambda: tmp_path / "sessions")
    apis = []
    callbacks = []
    calls = []

    class Event(list):
        def __iadd__(self, callback):
            self.append(callback)
            return self

    def create(*args, **kwargs):
        win = Window(*args, **kwargs)
        for key in vars(win.events):
            setattr(win.events, key, Event())
        apis.append(kwargs["js_api"])
        return win

    def launch(**kwargs):
        calls.append(kwargs["gui"])
        if callbacks:
            callbacks.pop(0)(apis[-1])

    monkeypatch.setattr(webview, "create_window", create)
    monkeypatch.setattr(webview, "start", launch)
    return registry, apis, callbacks, calls


def test_normal_launch_ignores_test_registration_and_explicit_profile_can_start(host, monkeypatch, tmp_path):
    registry, apis, callbacks, launches = host
    # A nearby file, even a valid schema, is not trusted automatically.
    profile = tmp_path / "sample.json"
    digest = write_doc(profile, document())
    monkeypatch.chdir(tmp_path)
    callbacks.append(lambda api: (
        assert_no_sample(api),
    ))
    assert main([]) == 0 and len(launches) == 1
    assert registry.value is None
    assert main(["--register-sample-profile", str(profile), "--sample-profile-sha256", digest]) == 0
    assert registry.value and len(launches) == 1  # registration did not start a UI
    profile.unlink()  # no dependency on arbitrary mutable source path

    replay = Replay(design(), None)
    @contextmanager
    def local_link(port, *, trace, expected_usb_serial):
        assert (port, expected_usb_serial) == ("COM8", "CLOUD-TEST-ONLY")
        with replay.open(port, row=design(), envelope={}, trace=trace) as link:
            yield link

    monkeypatch.setattr(sample_route, "_local_link", local_link)
    monkeypatch.setattr(capture, "candidates", lambda: ["COM8"])
    monkeypatch.setattr(capture.device_gate, "blocked", lambda _: False)

    def measure(api):
        assert type(api._capture.sample_binding) is sample_route.LocalBinding
        assert "sample" in call(api, "instrumentPlanTargets", {"method": "it"})
        assert replay.wire.at == 0  # startup never begins acquisition
        offer = call(api, "instrumentPlanReview", dict(row=design(), scope="sample"))
        assert offer["program"]["sampleEnvelope"]["devicePort"] == "COM8"
        assert offer["program"]["sampleEnvelope"]["usbSerial"] == "CLOUD-TEST-ONLY"
        assert replay.wire.at == 0  # review never begins acquisition
        start = dict(token=offer["token"], scope="sample", port="COM8", paper={})
        assert not api.call("instrumentPlanStart", dict(start, confirmed=False))["ok"]
        assert replay.wire.at == 0
        offer = call(api, "instrumentPlanReview", dict(row=design(), scope="sample"))
        reply = call(api, "instrumentPlanStart", dict(start, token=offer["token"], confirmed=True))
        api._session.thread.join(12)
        status = call(api, "end", dict(record=reply["record"]))
        assert status["state"] == "complete", api._session.error
        assert status["points"] == 12
        assert sessions.load(api._session.path)[2] == "complete"

    callbacks.append(assert_no_sample)
    assert main([]) == 0 and len(launches) == 2
    assert registry.value and replay.wire.at == 0
    callbacks.append(measure)
    assert main(["--use-registered-profile"]) == 0 and len(launches) == 3
    assert main(["--clear-sample-profile"]) == 0 and registry.value is None
    callbacks.append(assert_no_sample)
    assert main([]) == 0


def assert_no_sample(api):
    assert "sample" not in call(api, "instrumentPlanTargets", {"method": "it"})
    assert api._session is None


@pytest.mark.parametrize("fault", ["hash", "schema", "version", "firmware", "serial", "bool", "duplicate"])
def test_bad_registration_does_not_replace_existing(host, tmp_path, fault):
    registry, _, _, launches = host
    profile = tmp_path / "approved.json"
    digest = write_doc(profile, document())
    assert main(["--register-sample-profile", str(profile), "--sample-profile-sha256", digest]) == 0
    prior = registry.value
    obj = document()
    if fault == "schema":
        obj["schema"] = "unknown"
    elif fault == "version":
        obj["softwareVersion"] = "old"
    elif fault == "firmware":
        obj["firmware"]["configuration"] = 1
    elif fault == "serial":
        obj["device"]["serialNumber"] = ""
    elif fault == "bool":
        obj["approval"]["maxCurrentA"] = True
    digest = write_doc(profile, obj)
    if fault == "hash":
        digest = "0" * 64
    elif fault == "duplicate":
        data = profile.read_bytes().replace(b'"schema":', b'"schema":"duplicate","schema":', 1)
        profile.write_bytes(data)
        digest = hashlib.sha256(data).hexdigest()
    with pytest.raises(SystemExit, match="2"):
        main(["--register-sample-profile", str(profile), "--sample-profile-sha256", digest])
    assert registry.value == prior
    assert not launches


def test_damaged_saved_registration_leaves_desktop_offline(host):
    registry, _, callbacks, _ = host
    registry.value = b"invalid json", registry.REG_BINARY
    def offline(api):
        assert_no_sample(api)
        issue = call(api, "projectBoot")
        assert "样品配置未就绪" in issue["problem"]

    callbacks.append(assert_no_sample)
    assert main([]) == 0
    callbacks.append(offline)
    assert main(["--use-registered-profile"]) == 0


@pytest.mark.parametrize("devices", [
    [("COM8", "other")],
    [("COM8", "CLOUD-TEST-ONLY"), ("COM9", "CLOUD-TEST-ONLY")],
    [("COM9", "CLOUD-TEST-ONLY")],
])
def test_mismatched_bridge_never_constructs_port(monkeypatch, devices):
    monkeypatch.setattr(chi660.list_ports, "comports", lambda: [
        SimpleNamespace(device=p, serial_number=s, vid=0x10C4, pid=0xEA60) for p, s in devices
    ])
    monkeypatch.setattr(chi660.serial, "Serial", lambda **kw: pytest.fail("serial must not be constructed"))
    with pytest.raises(ValueError):
        with chi660._local_link("COM8", trace={}, expected_usb_serial="CLOUD-TEST-ONLY"):
            pytest.fail("no link")



@pytest.mark.parametrize("code", [121, 433])
@pytest.mark.parametrize("during_open", [True, False])
def test_usb_loss_stage_is_not_confused_with_active_io(monkeypatch, code, during_open):
    from contextlib import nullcontext

    calls = []
    trace = {}

    class Port:
        is_open = False

        def __enter__(self):
            calls.append("open")
            if during_open:
                raise chi660.serial.SerialException(f"COM8 open failed ({code})")
            self.is_open = True
            return self

        def __exit__(self, *args):
            self.is_open = False

    def fail(port, *, frames):
        assert frames == []
        calls.append("exchange")
        raise OSError(f"interrupted ({code})")

    monkeypatch.setattr(chi660.list_ports, "comports", lambda: [
        SimpleNamespace(device="COM8", serial_number="synthetic", vid=0x10C4, pid=0xEA60)
    ])
    monkeypatch.setattr(chi660.serial, "Serial", lambda **kwargs: Port())
    monkeypatch.setattr(chi660, "require_idle", lambda: None)
    monkeypatch.setattr(chi660.device_gate, "hold", lambda *args, **kwargs: nullcontext())
    monkeypatch.setattr(chi660, "exchange", fail)
    with pytest.raises(OSError, match=str(code)) as err:
        with chi660._local_link("COM8", trace=trace, expected_usb_serial="synthetic"):
            pytest.fail("no acquisition on connection loss")
    assert calls == (["open"] if during_open else ["open", "exchange"])
    assert trace["closed"] and ("open_failure" in trace) == during_open
    assert ("未发送工作站指令" in str(err.value)) == during_open
    assert trace["opened"] is (not during_open)
    assert trace["connection_failure"]["stage"] == ("open" if during_open else "handshake")
    assert trace["connection_failure"]["echo"] == []
