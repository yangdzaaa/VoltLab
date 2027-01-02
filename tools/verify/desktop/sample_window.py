"""Windows native setup and WebView2 sample i-t. Memory USB only, isolated configuration."""

import json
import os
import sys
import tempfile
import time
import traceback
from contextlib import contextmanager
from pathlib import Path
from types import SimpleNamespace


def main(
    *,
    current=False,
    daily=False,
    auxiliary_cp=False,
    control_current_cp=False,
    current_stop=False,
    hold_stop=False,
    impedance=False,
    impedance_bias=False,
    synchronized=False,
    sweep_auto=False,
    sweep_grid=False,
    sweep_tracking=False,
    sweep_average=False,
    sweep_bands=False,
    sweep_stop=False,
    sweep_low=False,
    sweep_fast=False,
    fixed_fft=None,
    fixed_phase=None,
    long_impt=False,
    long_it=False,
    fast_it=False,
    auxiliary_it=False,
    auxiliary_scans=False,
    auxiliary_ca=False,
    potential_steps=False,
    fast_steps=False,
    scan_clocks=False,
    fine_lsv=False,
    center_lsv=False,
    adc_stop=False,
    wide_scans=False,
    wide_steps=False,
    ocp=False,
    steps=False,
    pulse=False,
    timed=False,
    ipad=False,
    ssf=False,
    aux_ssf=False,
    hmv=False,
    ecn=False,
    psa=False,
    bulk=False,
    linear=None,
    sine=None,
    sine_auto=False,
    sine_bias=False,
):
    current_stop = current_stop or hold_stop
    auxiliary_cp = auxiliary_cp or control_current_cp
    current = current or current_stop or auxiliary_cp
    root = tempfile.TemporaryDirectory(prefix="sample-window-", ignore_cleanup_errors=True)
    home = Path(root.name)
    for k in ["APPDATA", "LOCALAPPDATA", "TEMP", "MPLCONFIGDIR", "WEBVIEW2_USER_DATA_FOLDER"]:
        d = home / k
        d.mkdir()
        os.environ[k] = str(d)
    os.environ["TMP"] = os.environ["TEMP"]
    os.environ.pop("VOLTLAB_STATION", None)
    import serial
    import webview
    from pytest import MonkeyPatch
    from serial.tools import list_ports

    from tests.desktop import sample_impedance_peer as spectrum
    from tests.desktop import sample_ocp_peer as open_peer
    from tests.desktop import sample_steps_peer as step_peer
    from tests.desktop.sample_current_peer import experiment, transcript
    from tests.desktop.test_sample_quiet import row_for as quiet_row

    channel = "current" if control_current_cp else "on"
    cp_row = experiment(
        switch="potential", **({"aux": channel, "lowT": "0", "highT": "0"} if auxiliary_cp else {})
    )

    def row_for(tech, seconds):
        if wide_scans and tech in ("cv", "lsv"):
            from tests.desktop.test_sample_sweep_levels import design

            row = design(tech)
            row["fields"]["qt"] = seconds
            return row
        row = quiet_row(tech, seconds)
        if auxiliary_scans and tech in ("cv", "lsv"):
            row["fields"]["aux"] = "on"
        if daily and tech == "it":
            row["fields"].update(dt=it_dt, duration=it_duration)
        if auxiliary_it and tech == "it":
            row["fields"].update(aux="on", duration="3")
        if center_lsv and tech == "lsv":
            row["fields"]["openCircuit"] = "on"
        if fine_lsv and tech == "lsv":
            row["fields"].update(v="50", si=".3", ef=".2047", auto="off")
        if scan_clocks and tech == "cv":
            row["fields"].update(v=".625", endE=".23")
        if scan_clocks and tech == "lsv":
            row["fields"].update(v="2.125")
        return row

    from tests.desktop.test_sample_route import Wire
    from tools.check_desktop import controls
    from voltlab.acquisition import chi660, station
    from voltlab.acquisition import sample_route as bindings
    from voltlab.acquisition.link660 import _firmware, exchange
    from voltlab.desktop.controllers import capture, files, planning
    from voltlab.desktop.windows import Windows
    from voltlab.experiments import sample_route
    from voltlab.workflow import sessions, worklist

    fixed_fft = fixed_fft or fixed_phase or ("impt" if long_impt else None)
    impedance = (
        impedance
        or impedance_bias
        or synchronized
        or sweep_auto
        or sweep_grid
        or sweep_tracking
        or sweep_average
        or sweep_bands
        or sweep_stop
        or sweep_low
        or sweep_fast
        or fixed_fft
    )
    sweep = (
        spectrum.experiment(low="0.1", high="100", sens="0.00000001", lineHz="60", amp="7.5")
        if synchronized
        else spectrum.experiment()
    )
    if sweep_auto:
        sweep = spectrum.experiment(auto="on", amp="7.5", high="100000", ppd="2")
    sweep_count = 16 if synchronized else 7 if sweep_auto else 6
    if sweep_grid:
        sweep = spectrum.experiment(high="620", low="0.25", ppd="7", qt="0.16")
        sweep_count = 26
    if sweep_bands:
        sweep = spectrum.experiment(
            high="80000",
            low="0.1",
            ppd="3,2,0,4,0,3,2,0,0,0,0",
            sens="1e-4,1e-3,1e-4,1e-5,1e-4,1e-4,1e-5,1e-4,1e-4,1e-4,1e-4",
            avgHigh="1,0.5,0.3",
            avgLow="1.75,2.2,3.5",
            n1="2",
        )
        sweep_count = 12
    if sweep_average:
        sweep = spectrum.experiment(high="20000", low="0.1", ppd="2", avgHigh="0.5", avgLow="3", n1="4")
        sweep_count = 11
    if sweep_low:
        sweep = spectrum.experiment(
            high="1", low="0.00001", ppd="2", n1="2", n2="3", n3="4", n4="5", n5="2"
        )
        sweep_count = 11
    if sweep_fast:
        sweep = spectrum.experiment(high="1000000", low="10000", ppd="3", auto="on")
        sweep_count = 7
    if sweep_stop:
        sweep = spectrum.experiment(high="50", low=".2", ppd="3", auto="on", avgLow="3")
    if sweep_tracking:
        sweep = spectrum.experiment(high="50", low="2.1", ppd="3", auto="on", qt="0.08")
        sweep_count = 5
    if fixed_fft:
        sweep = spectrum.experiment(
            fixed_fft, freq="12345" if fixed_fft == "impe" else "487.75", auto="on"
        )
        sweep_count = 5 if fixed_fft == "impe" else 2
        if fixed_phase:
            sweep["fields"].update(freq="7.3", zcycles="3", lineHz="60")
        if long_impt:
            sweep["fields"].update(duration="86400", zdt="10800")
            sweep_count = 8
    if impedance_bias:
        sweep["fields"]["bias"] = "on"
    mp = MonkeyPatch()

    def deny(*a, **k):
        raise AssertionError("no external access")

    mp.setattr(serial, "Serial", deny)
    mp.setattr(station, "configured", deny)
    mp.setattr(planning, "probe", deny)
    mp.setattr(
        list_ports,
        "comports",
        lambda: [SimpleNamespace(vid=0x10C4, pid=0xEA60, serial_number="SYNTHETIC-ONLY", device="COM8")],
    )
    for mod in (capture, planning):
        mp.setattr(mod, "candidates", lambda: ["COM8"])
    mp.setattr(planning, "port_report", lambda: "模拟")
    mp.setattr(files, "example_files", lambda: [])
    mp.setattr(capture.device_gate, "blocked", lambda p: False)
    from tests.desktop.test_sample_scan import peer

    steps = steps or fast_steps or wide_steps or auxiliary_ca or potential_steps
    step_row = step_peer.experiment(
        "cc",
        qt="0.5",
        fast="0.00081" if fast_steps else "0.025",
        pulse="0.0405" if fast_steps else "1.25",
        count="4",
    )
    if potential_steps:
        step_row = step_peer.experiment("step", qt="0.12")
    if auxiliary_ca:
        step_row = step_peer.experiment("ca", qt="0.5", fast=".025", pulse="1.25", count="4", aux="on")
    if wide_steps:
        step_row["fields"].update(ei="-2.81", ef="7.7")
    if pulse:
        step_row = step_peer.experiment("swv", ei=".2", ef=".4", si="2", qt="0.5")
        steps = True
    if timed:
        step_row = step_peer.experiment("ddpa", qt="0.5", repeat="100", open2="on", scales="3")
        steps = True
    if ecn:
        from tests.desktop import sample_ecn_peer

        step_row = sample_ecn_peer.experiment(dt=".15", qt=".12")
        steps = True
    if psa:
        from tests.desktop import sample_psa_peer

        step_row = sample_psa_peer.experiment(deposit="1.1", dt=".05", duration=".2")
        steps = True
    if hmv:
        from tests.desktop import sample_hmv_peer

        step_row = sample_hmv_peer.experiment(ei="0.385", ef="0.225", si="2", sens="1e-3")
        steps = True
    ssf = ssf or aux_ssf
    if ssf:
        extra = dict(sequence=".24:.32:100:.318:.15,.32:.25:200:.267:.09", aux="on") if aux_ssf else {}
        step_row = step_peer.experiment("ssf", qt=".12", **extra)
        steps = True
    if ipad:
        step_row = step_peer.experiment("ipad", qt=".12", repeat="80")
        steps = True
    if sine:
        from tests.desktop import sample_sine_peer

        if sine_bias and (sine == "ftacv" or not sine_auto):
            raise ValueError("偏置模拟请选 ACV 或 SHACV 自动量程")
        if sine == "ftacv" and sine_auto:
            raise ValueError("FTACV 使用固定灵敏度")
        step_row = (
            sample_sine_peer.experiment(sine, qt=".25")
            if sine == "ftacv"
            else sample_sine_peer.experiment(
                sine,
                qt=".25",
                si="1.5",
                amp="13.1",
                freq="45",
                period=".129",
                auto="on" if sine_auto else "off",
                bias="below100" if sine_bias else "off",
            )
        )
        steps = True
    if linear:
        from tests.desktop import sample_linear_peer

        step_row = sample_linear_peer.experiment(linear, qt=".25")
        steps = True
    if bulk:
        from tests.desktop import sample_be_peer

        step_row = (
            sample_be_peer.experiment(
                charge="", ratio="0", dt="0.25", preTime="1.3", beRunTime="10", beGuard=""
            )
            if bulk == "time"
            else sample_be_peer.experiment(charge="0.000036", preTime="1.3")
        )
        steps = True
    open_row = open_peer.experiment(duration="5", dt="0.025")
    quiet_seconds = {"it": "2", "cv": "0.15", "lsv": "0.25"}
    from threading import Event

    next_window = Event()
    calls = []
    if daily:
        from .sample_daily import Day

        day = Day(mp, home)
    clock_check = fast_it or long_it
    it_dt, it_duration, it_points = ("0.0025", "20", 8_000) if fast_it else ("0.1", "86400", 864_000)
    if auxiliary_it:
        quiet_seconds["it"] = "0.2"
    if clock_check or adc_stop:
        quiet_seconds["it"] = "0"
    if daily:
        # Allow time to open the history window within one ordinary read timeout.
        it_dt, it_duration = "20", "240"
    if adc_stop:
        it_dt, it_duration = "2", "24"
        short_read = Event()
    if not (clock_check or adc_stop or daily):
        it_duration = "3" if auxiliary_it else "1.2"

    @contextmanager
    def synthetic(port, *, trace, expected_usb_serial):
        assert (port, expected_usb_serial) == ("COM8", "SYNTHETIC-ONLY")
        if ocp or steps:
            wire = (
                sample_sine_peer.transcript(step_row).wire
                if sine
                else sample_linear_peer.transcript(step_row).wire
                if linear
                else sample_be_peer.transcript(step_row).wire
                if bulk
                else sample_ecn_peer.transcript(step_row).wire
                if ecn
                else sample_psa_peer.transcript(step_row).wire
                if psa
                else sample_hmv_peer.transcript(step_row).wire
                if hmv
                else step_peer.transcript(
                    step_row, ratio_bytes=round(1.00321 * (1 << 31)).to_bytes(4, "little")
                ).wire
                if wide_steps
                else step_peer.transcript(step_row).wire
                if steps
                else open_peer.transcript(open_row).wire
            )
            read = wire.read

            def pace(size):
                if getattr(wire, "streaming", False) and (sine != "ftacv" or wire.index % 64 == 0):
                    time.sleep(0.025)
                return read(size)

            wire.read = pace
        elif impedance:
            fault = "band_retry" if sweep_auto else "phase_sync" if sweep_tracking else None
            if fixed_fft == "impe":
                fault = "phase_rise" if fixed_phase else "fixed_track"
            clock = None
            if fixed_fft == "impt":
                from voltlab.acquisition.checks import spectral

                clock = [0.0]
                mp.setattr(spectral, "perf_counter", lambda: clock[0])
            wire = spectrum.transcript(
                sweep,
                "phase_wait" if sweep_stop else fault,
                clock=clock,
                window_ms=5_400_000 if long_impt else 1250,
            ).wire
            if long_impt and not calls:
                # Pause the virtual experiment between complete windows, never
                # in a serial echo or inside an ADC transaction.
                def virtual_time():
                    if clock[0] == 5400 and trace["series"]["timed_windows"]:
                        if not next_window.wait(10):
                            raise AssertionError("未显示首个未到存点时间的完整窗")
                    return clock[0]

                mp.setattr(spectral, "perf_counter", virtual_time)
        elif adc_stop:
            row = row_for("it", "0")
            row["fields"].update(duration=it_duration, dt=it_dt)
            native, program, _ = sample_route.resolve(row)
            wire = Wire(native, program["points"], None)
            read = wire.read
            target = len(calls)

            def split_read(size):
                if getattr(wire, "streaming", False) and wire.index == target and not wire.data:
                    if not short_read.is_set():
                        short_read.set()
                        return wire.words[target][:2]
                    time.sleep(0.01)
                    return b""
                return read(size)

            wire.read = split_read
        elif clock_check:
            row = row_for("it", "0")
            row["fields"].update(duration=it_duration, dt=it_dt)
            native, program, _ = sample_route.resolve(row)
            assert program["points"] == it_points
            wire = Wire(native, 1, None)
            width = 2 if fast_it else 4
            assert native.timing.mode == width
            div = 1 if fast_it else native.timing.low + native.timing.high * 65536
            words = tuple((div * (32754 + j) + j).to_bytes(width, "little") for j in range(31))

            class Conversions:
                def __len__(self):
                    return program["points"]

                def __getitem__(self, i):
                    if not 0 <= i < len(self):
                        raise IndexError(i)
                    return words[i % len(words)]

            wire.words = Conversions()
            if not calls:
                read = wire.read

                def pace_first(size):
                    if getattr(wire, "streaming", False):
                        time.sleep(0.002)
                    return read(size)

                wire.read = pace_first
        elif current:
            wire = transcript(cp_row, "stop" if current_stop else None).wire
            if auxiliary_cp:
                read_pair = wire.read

                def pair_read(size):
                    if getattr(wire, "streaming", False):
                        time.sleep(0.095)
                    return read_pair(size)

                wire.read = pair_read
            if current_stop:
                from tests.desktop.sample_current_peer import stop_before

                if hold_stop:
                    del wire.words[:4]
                stop_before(wire, 2 if hold_stop else 1)
        else:
            technique = "it" if auxiliary_it else ("it", "cv", "lsv", "it", "it", "cv", "lsv")[len(calls)]
            expected_row = row_for(technique, quiet_seconds[technique])
            if technique == "it":
                native, program, _ = sample_route.resolve(expected_row)
                wire = Wire(native, program["points"], None)
                if daily and (len(calls) == 4 or daily == "cutoff" and not calls):
                    day.pause_wire(wire)
                if auxiliary_it and not calls:
                    read = wire.read

                    def paced_pair(size):
                        if getattr(wire, "streaming", False):
                            time.sleep(0.075)
                        return read(size)

                    wire.read = paced_pair
            else:
                coeff = round(1.00321 * (1 << 31)).to_bytes(4, "little") if wide_scans else None
                wire = peer(expected_row, None, ratio_bytes=coeff).wire
        calls.append(wire)
        try:
            exchange(wire)
            trace["firmware"] = _firmware(wire)
            yield chi660.Link(wire, trace)
        finally:
            trace["closed"] = True

    mp.setattr(bindings, "_local_link", synthetic)
    host = Windows(hidden=True)
    api = host.create()
    res = []

    ev = None

    def act():
        nonlocal ev
        ev, until, click = controls(api._window, timeout=18)
        until(
            "document.querySelector('#methods [data-method-key]') && !document.getElementById('runPlanSample').disabled && !document.getElementById('plot').hasAttribute('src')",
            "加载",
        )

        def button(title, root="#body"):
            func = (
                "Array.from(document.querySelectorAll("
                + json.dumps(root + " button")
                + ")).find(b=>b.innerText.trim()==="
                + json.dumps(title)
                + " && b.getClientRects().length)"
            )
            until("(" + func + ") && !(" + func + ").disabled", title)
            ev(func + ".click();true")

        def fill(selector, val):
            expr = f"document.querySelector({json.dumps(selector)})"
            until(
                expr + " && !" + expr + ".disabled && " + expr + ".getClientRects().length",
                "可编辑 " + selector,
            )
            if selector == "#field_sens":
                match = ev(
                    "Array.from(document.querySelector('#field_sens').options)"
                    f".find(o => Number(o.value) === Number({json.dumps(val)}))?.value"
                )
                assert match, (selector, val)
                val = match
            ev(
                "(()=>{let e="
                + expr
                + ";e.focus();e.value="
                + json.dumps(val)
                + ";e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));e.blur()})();true"
            )
            assert ev(expr + ".value") == val, selector

        def visible(title):
            return f"document.querySelector('#box[open]') && document.querySelector('#box').innerText.includes({json.dumps(title)})"

        from System import Action

        owner = api._window.native
        native_result = []

        def operate_native():
            try:
                for modal in owner.OwnedForms:
                    if modal.Text.endswith("本机工作站"):
                        f = {ctrl.Name: ctrl for ctrl in modal.Controls}
                        try:
                            assert "SYNTHETIC-ONLY" in f["ports"].Text
                            f["connection"].Text = "Windows synthetic USB"
                            f["current"].Text = "1"
                            f["low"].Text = "-10" if wide_steps or wide_scans else "-0.5"
                            f["high"].Text = "10" if wide_steps or wide_scans else "0.8"
                            f["tolerance"].Text = "50"
                            f["save"].PerformClick()
                            assert f["status"].Text
                            assert not f["rde"].Checked
                            if hmv:
                                f["rde"].Checked = True
                            if ecn:
                                f["wiring"].SelectedIndex = 2
                                assert not f["rde"].Visible
                            f["ack"].Checked = True
                            f["save"].PerformClick()
                            native_result.append(True)
                        except Exception:
                            modal.Close()
                            raise
            except Exception:
                traceback.print_exc()
                native_result.append(False)

        click('#methods [data-method-key="it"]')
        until(
            "document.querySelector('#methods .selected').dataset.methodKey==='it' && document.querySelector('#field_duration') && !document.querySelector('#runPlanSample').disabled",
            "设备入口",
        )
        time.sleep(0.55)
        fill("#kind", "total")
        fill("#offset", "0.3")
        fill("#area", "0.25")
        if ev("document.querySelector('#basis').value") != "rhe":
            fill("#basis", "rhe")
        time.sleep(0.45)
        if current:
            click('#methods [data-method-key="cp"]')
            until("$('field_anodic') && $('currentBasis')?.value==='density'", "恒流密度输入")
            assert ev("Number($('field_current').value)<0 && Number($('field_anodic').value)>0")
            expected = cp_row["fields"]
            for k in (
                "current",
                "anodic",
                "cathTime",
                "anTime",
                "el",
                "eh",
                "lowT",
                "highT",
                "segments",
                "dt",
                "switch",
                *(("aux",) if auxiliary_cp else ()),
            ):
                selector = "#field_" + k
                ev(
                    "document.querySelector("
                    + json.dumps(selector)
                    + ").closest('details')?.setAttribute('open','');true"
                )
                fill(selector, expected[k])
        elif ocp or steps:
            if steps:
                click("#methodMore")
                code = (
                    sine.upper()
                    if sine
                    else linear.upper()
                    if linear
                    else "BE"
                    if bulk
                    else "ECN"
                    if ecn
                    else "PSA"
                    if psa
                    else "HMV"
                    if hmv
                    else "SSF"
                    if ssf
                    else "IPAD"
                    if ipad
                    else "DDPA"
                    if timed
                    else "SWV"
                    if pulse
                    else "STEP"
                    if potential_steps
                    else "CA"
                    if auxiliary_ca
                    else "CC"
                )
                fill("#methodQuery", code)
                ev(
                    "[...document.querySelectorAll('#methodLibrary button:not([hidden])')].find(b=>b.querySelector('b').innerText.trim()==='"
                    + code
                    + "').click();true"
                )
            else:
                click('#methods [data-method-key="ocp"]')
            until(
                (
                    "$('field_segments')"
                    if linear
                    else "$('field_beGuard')"
                    if bulk
                    else "$('field_signal') && $('field_gain')"
                    if ecn
                    else "$('field_psaGuard') && $('currentBasis')?.value==='density'"
                    if psa
                    else "$('field_rpm')"
                    if hmv
                    else "$('field_sequence')"
                    if ssf
                    else "$('field_forward')"
                    if ipad
                    else "$('field_clean2')"
                    if timed
                    else "$('field_freq')"
                    if pulse or sine
                    else "$('field_steps')"
                    if potential_steps
                    else "$('field_fast')"
                    if steps
                    else "$('field_el')"
                )
                + " && !$('runPlanSample').disabled",
                "测量参数",
            )
            for k, v in (step_row if steps else open_row)["fields"].items():
                if potential_steps and k == "electrode":
                    assert v == "on" and ev(
                        "$('field_electrode').value==='on' && !$('field_electrode').getClientRects().length"
                    )
                    continue
                selector = "#field_" + k
                ev(
                    "document.querySelector("
                    + json.dumps(selector)
                    + ").closest('details')?.setAttribute('open','');true"
                )
                fill(selector, v)
        elif impedance:
            if fixed_fft:
                click("#methodMore")
                fill("#methodQuery", fixed_fft.upper())
                ev(
                    "[...document.querySelectorAll('#methodLibrary button:not([hidden])')].find(b=>b.querySelector('b').innerText.trim()==='"
                    + fixed_fft.upper()
                    + "').click();true"
                )
            else:
                click('#methods [data-method-key="eis"]')
            field = "freq" if fixed_fft else "ppd"
            until(f"$('field_{field}') && !$('runPlanSample').disabled", "样品阻抗输入")
            if impedance_bias:
                # Refresh the options through the language settings, then verify
                # the receiver-specific label and the selected value both survive.
                ev("$('field_bias').closest('details').open=true; true")
                fill("#field_bias", "below1")
                for language, caption in (
                    ("en-navigation-preview", "1 Hz low-frequency band"),
                    ("zh-CN", "1 Hz 低频段"),
                ):
                    ev("uiLanguage.settings();true")
                    until("$('body').querySelector('select[aria-label]')", "语言设置")
                    ev(
                        "$('body').querySelector('select[aria-label]').value="
                        + json.dumps(language)
                        + ";[...$('body').querySelectorAll('button')].find(b=>b.textContent==='保存 / Save').click();true"
                    )
                    until(
                        "$('field_bias').selectedOptions[0].textContent===" + json.dumps(caption),
                        "阻抗补偿频段",
                    )
                    assert ev("$('field_bias').value==='below1'")
                    ev("$('box').close();true")
            values = sweep["fields"]
            settings = ("ei", "high", "low", "ppd", "amp", "qt", "auto", "sens", "lineHz")
            if fixed_fft:
                settings = ("ei", "freq", "amp", "qt", "auto", "sens")
                if fixed_phase:
                    settings += ("zcycles", "lineHz")
                settings += ("ef", "si") if fixed_fft == "impe" else ("zdt", "duration")
            if impedance_bias:
                settings += ("bias",)
            if sweep_average or sweep_stop or sweep_low:
                settings += ("avgHigh", "avgLow", "n1")
            if sweep_low:
                settings += ("n2", "n3", "n4", "n5")
            for k in settings:
                if sweep_bands and k == "ppd":
                    continue
                selector = "#field_" + k
                ev(
                    "document.querySelector("
                    + json.dumps(selector)
                    + ").closest('details')?.setAttribute('open','');true"
                )
                fill(selector, values[k] if k != "sens" or synchronized else "0.0001")
            if sweep_bands:
                before = ev("JSON.stringify(fields())")
                click("#editFrequencyBands")
                until("document.querySelectorAll('.sweepEditor input').length===33", "11 个频段")
                assert ev("$('box').scrollWidth<=$('box').clientWidth+1")
                target = ".sweepEditor tbody tr:first-child input"
                cell = ".sweepEditor tbody tr:first-child td:nth-child(4) input"
                fill(cell, "2e-4")
                assert ev("document.querySelector('.stepActions .primary').disabled")
                fill(cell, "1e-4")
                assert not ev("document.querySelector('.stepActions .primary').disabled")
                fill(target, "101")
                assert ev("document.querySelector('.stepActions .primary').disabled")
                button("取消")
                assert ev("JSON.stringify(fields())") == before
                click("#editFrequencyBands")
                until("document.querySelector('.sweepEditor')", "分频段编辑")
                factors = (
                    values["avgHigh"].split(",")
                    + values["avgLow"].split(",")
                    + [values["n" + str(i)] for i in range(1, 6)]
                )
                table = "\n".join(
                    f"{n}\t{a}\t{g}"
                    for n, a, g in zip(
                        values["ppd"].split(","), factors, values["sens"].split(","), strict=True
                    )
                )
                ev(
                    "(()=>{const data=new DataTransfer();data.setData('text/plain',"
                    + json.dumps(table)
                    + ");document.querySelector('.sweepEditor input').dispatchEvent(new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}))})();true"
                )
                button("应用频段设置")
                for k in ("ppd", "avgHigh", "avgLow", "n1", "sens"):
                    assert ev("fields()[" + json.dumps(k) + "]") == values[k], k
        else:
            for k, v in dict(
                ei="0.55",
                duration=it_duration,
                dt=it_dt,
                qt=quiet_seconds["it"],
            ).items():
                fill("#field_" + k, v)

            fill("#field_sens", "0.001")
            if auxiliary_it:
                ev(
                    "document.querySelector('#field_aux').closest('details')?.setAttribute('open','');true"
                )
                fill("#field_aux", "on")
        time.sleep(0.6)
        click("#enqueue")
        until("queue.length===1", "加入序列")
        click("#ports")
        until("$('box').open && $('sampleConnection') && !$('sampleConnection').disabled", "仪器菜单")
        click("#sampleConnection")
        for i in range(50):
            if daily:
                assert day.approved.wait(5)
                break
            time.sleep(0.08)
            owner.Invoke(Action(operate_native))
            if native_result:
                break
        if not daily:
            print("Native confirmation checked:", native_result)
            assert native_result == [True]
        until("!document.querySelector('#runPlanSample').hidden", "sample run")
        click("#runPlanSample")
        until(visible("Windows synthetic USB"), "profile")
        if daily == "cutoff":
            click("#body input[type=checkbox]")
            button("开始样品测量")
            day.cutoff(api, calls, fill)
            return
        if auxiliary_it:
            from voltlab.acquisition.decoders.paired_adc import VOLTAGE
            from voltlab.workflow import sample_bytes

            for turn in range(2):
                if turn:
                    click("#wave")
                    until(
                        "view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口"
                    )
                    click("#sampleQueue")
                    until(visible("开始样品序列"), "双路序列")
                assert ev(visible("同步记录辅助输入电压"))
                click("#body input[type=checkbox]:not(:checked)")
                button("开始样品序列" if turn else "开始样品测量")
                until("playing", "同步测量启动")
                if not turn:
                    until(
                        "playing && $('live').innerText.includes('辅助电压') && !$('snapshot').disabled",
                        "辅助电压实时读数",
                    )
                    click("#finish")
                until("!playing && !livePending && !deviceQueue.active && !$('box').open", "同步记录保存")
                run = api._session
                assert run.state == ("complete" if turn else "stopped"), run.error
                items, options, state = sessions.load(run.path)
                [(name, (_, x, y, _))] = items
                assert len(x) == len(y) == len(name.source[VOLTAGE]) == run.count
                assert len(x) == 30 if turn else 2 <= len(x) < 30
                assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                assert options["conditionsFrom"]["fields"]["aux"] == "on"
                assert name.metadata["采样模式"] == 24 and run.trace["closed"]
                assert run.trace["exit_sequence"] == "sent"
                until("!$('png').disabled && $('plot').naturalWidth > 0", "双路采样主图可导出")
                sample_bytes.verify(items)
                print("Synchronized i-t VLT", state, run.count, flush=True)
            group = worklist.load(api._batch.group["key"])
            assert group["steps"][0]["state"] == "complete"
            return
        if adc_stop:
            for points in (0, 1):
                short_read.clear()
                if points:
                    until(
                        "!$('runPlanSample').hidden && !$('runPlanSample').disabled", "重新审核单点中止"
                    )
                    click("#runPlanSample")
                    until(visible("Windows synthetic USB"), "单点中止")
                click("#body input[type=checkbox]")
                button("开始样品测量")
                assert short_read.wait(7)
                click("#finish")
                until("!playing && !livePending && !$('box').open", "中止及保存")
                run = api._session
                assert run.state == "stopped" and run.count == points and not run.error, run.error
                assert run.trace["closed"] and run.trace["exit_sequence"] == "sent"
                assert calls[-1].at == len(calls[-1].events)
                status = ev("$('live').innerText")
                print("ADC stop", points, status, flush=True)
                assert (
                    "已保存单个读数" if points else "未收到完整采样点"
                ) in status and "2 字节另存" in status
                assert run.path.is_file() == bool(points)
            click("#archive")
            until("$('box').open && $('recordPane')?.querySelector('.record')", "单点历史")
            click("#recordPane .record")
            until(visible("只收到一个采样点"), "重开单点记录")
            assert all(
                ev(visible(label))
                for label in ("退出指令已发送", "端口已关闭", "电流 / A", "末窗另存 2 字节")
            )
            assert not ev(visible("原码字节 1–5 / LE"))
            click("#box .benchSingle details summary")
            until(visible("原码字节 1–5 / LE"), "单点原码展开")
            print("Stopped single reading reopened", flush=True)
            return
        if clock_check:
            from voltlab.workflow import sample_bytes

            for turn in range(2):
                if turn:
                    click("#wave")
                    until(
                        "view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口"
                    )
                    click("#sampleQueue")
                    until(visible("开始样品序列"), "长时记录核对")
                if fast_it:
                    assert ev(visible("2.5 ms"))
                else:
                    assert ev(visible("原厂按单精度计算为")) and ev(visible("原始数据逐点保存"))
                    assert ev("$('body').innerText.replaceAll(',', '').includes('863999')")
                click("#body input[type=checkbox]:not(:checked)")
                button("开始样品序列" if turn else "开始样品测量")
                until("playing && !$('finish').disabled", "长时测量启动")
                if not turn:
                    until("playing && $('plot').naturalWidth > 0 && !$('snapshot').disabled", "实收曲线")
                    click("#finish")
                _, wait_record, _ = controls(api._window, timeout=180)
                wait_record(
                    "!playing && !livePending && !deviceQueue.active && !$('box').open",
                    "长时记录保存和序列核验",
                )
                session = api._session
                assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events), session.error
                assert session.trace["closed"] and session.trace["exit_sequence"] == "sent"
                assert session.state == ("complete" if turn else "stopped"), session.error
                items, options, state = sessions.load(session.path)
                [(name, (_, x, y, _))] = items
                assert state == session.state and options["conditionsFrom"]["fields"]["dt"] == it_dt
                assert session.count == len(x) == len(y)
                assert len(x) == it_points if turn else 2 <= len(x) < it_points
                assert x[-1] == len(x) / (400 if fast_it else 10)
                assert name.source["接收序号"][-1] == len(x)
                assert session.trace["digital_setpoint_V"] == 0.25
                assert abs(name.source["接收累积电量 / C"][-1] - session.charge) == 0
                if turn:
                    assert session.trace["series"]["endpoint"]["reasons"] == ["time"]
                sample_bytes.verify(items)
                column = name.source["原码字节 1–2 / LE" if fast_it else "原码字节 1–4 / LE"]
                assert all(
                    int(v) == int.from_bytes(calls[-1].words[i], "little") for i, v in enumerate(column)
                )
                assert not ev("$('png').disabled")
                print("Streaming i-t VLT", state, len(x), x[-1], flush=True)
            group = worklist.load(api._batch.group["key"])
            assert group["steps"][0]["state"] == "complete", group["steps"][0].get("error")
            return
        if steps:
            for turn in range(2):
                button_name = "开始样品测量"
                if turn:
                    click("#wave")
                    until(
                        "view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口"
                    )
                    click("#sampleQueue")
                    button_name = "开始样品序列"
                    until(visible(button_name), "阶跃样品序列")
                if bulk:
                    for label in (
                        "预电解",
                        "正式电解",
                        "0.0435 V",
                        "实测截止",
                        "主段保护上限 10 s" if bulk == "time" else "主段保护上限 3 s",
                        "按原厂时钟预计第 40 个记录窗到时" if bulk == "time" else "60 个记录窗",
                    ):
                        assert ev(visible(label)), label
                    assert not ev(visible("20点/4秒")) and not ev(visible("最长时长"))
                elif sine == "ftacv":
                    for label in ("直流偏置", "12.5 Hz", "32 点/周期", "8192 点", "时钟折算", "谐波分析"):
                        assert ev(visible(label)), label
                elif sine:
                    if sine_bias:
                        assert ev(visible("直流电流偏置开启"))
                    if sine_auto:
                        assert ev(visible("扫描从 1 mA/V 开始"))
                        assert ev(visible("同一电位重新采样"))
                    for part in ("45 Hz", "13.1 mV", "时钟折算", "幅值、同相、正交"):
                        assert ev(visible(part)), part
                elif linear:
                    for text in (
                        ("阶梯周期", "采样窗", "每段 24 点")
                        if linear == "scv"
                        else ("返程沿用首段末档", "折返停留", "每段 60 点")
                    ):
                        assert ev(visible(text)), text
                elif ecn:
                    for text in (
                        "电流与电压同步",
                        "ECN 专用接线",
                        "电压噪声不加 RHE 偏移",
                        "80 × 0.15 s",
                    ):
                        assert ev(visible(text)), text
                    for text in ("输入方案为 RHE", "恒电位与扫描启动容差", "原始参比设定及绝对电流"):
                        assert not ev(visible(text)), text
                    assert ev(visible("无外加激励"))
                elif psa:
                    for text in ("按实际监测时刻", "溶出设定 0.06 mA", "溶出保护上限 3 s", "结束标记"):
                        assert ev(visible(text)), text
                    assert not ev(visible("300 次读包"))
                elif hmv:
                    for text in ("零转速", "无电机反馈", "两半周期电流差", "2.5 Hz"):
                        assert ev(visible(text)), text
                elif ssf:
                    if aux_ssf:
                        assert ev(visible("同步记录辅助输入电压"))
                    for text in (
                        "扫描与阶跃（实际参比）",
                        "40 点 × 20 ms",
                        "35 点 × 10 ms" if aux_ssf else "35 点 × 4 ms",
                        "0.018 V",
                        "单独累计电量",
                    ):
                        assert ev(visible(text)), text
                elif ipad:
                    for text in ("积分窗", "编码窗长", "80 周期", "0.1835 V"):
                        assert ev(visible(text)), text
                elif timed:
                    assert ev(visible("1%, 10%, 100%"))
                    assert ev(visible("开路 × 0.05 s")) and ev(visible("接通和静置"))
                    assert ev(visible("四路电流")) and ev(visible("采样")) and ev(visible("100 周期"))
                elif pulse:
                    assert ev(visible("三条曲线")) and ev(visible("15 Hz")) and ev(visible("25 mV"))
                elif potential_steps:
                    assert ev(visible("阶跃设定")) and ev(visible("140 点"))
                elif auxiliary_ca:
                    assert ev(visible("同步记录辅助输入电压")) and ev(visible("阶跃设定"))
                elif wide_steps:
                    assert ev(visible("阶跃预览")) and ev(visible("电位分辨率 0.2 mV"))
                    assert ev(visible("按本机标定")) and ev(visible("累计电量"))
                else:
                    assert ev(visible("阶跃设定")) and ev(visible("0.078 V")) and ev(visible("累计电量"))
                assert not ev(visible("undefined"))
                click("#body input[type=checkbox]")
                if ecn:
                    from voltlab.data import noise

                    button(button_name)
                    until(
                        "playing && $('live').textContent.includes('I原始') && $('live').textContent.includes('电压噪声')",
                        "同步噪声读数",
                    )
                    assert not ev("$('live').textContent.includes('V vs. RHE')")
                    until(
                        "!deviceQueue.active && !playing && !livePending && !$('box').open && !$('png').disabled",
                        "噪声记录重开",
                    )
                    assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                    items, _, state = sessions.load(api._session.path, raw_sample_channels=True)
                    assert state == "complete" and [d[0] for _, d in items] == ["t", "U"]
                    assert [len(d[1]) for _, d in items] == [80, 80]
                    assert noise.statistics([items[0]])["paired"]
                    print(code, "reopened", [len(d[1]) for _, d in items], flush=True)
                    continue
                if psa:
                    if not turn:
                        assert not calls
                        assert ev(
                            "[...document.querySelectorAll('#body button')].find(b=>b.innerText==='开始样品测量').disabled"
                        )
                        ev("document.querySelectorAll('#body input[type=checkbox]')[1].click();true")
                    button(button_name)
                    until("playing && $('live').textContent.includes('I原始')", "沉积监测")
                    print(code, "deposit", ev("$('live').innerText.slice(0,120)"), flush=True)
                    until("playing && $('live').textContent.includes('V vs. RHE')", "溶出电位")
                    print(code, "strip", ev("$('live').innerText.slice(0,120)"), flush=True)
                    until(
                        "!deviceQueue.active && !playing && !livePending && !$('box').open && !$('png').disabled",
                        "溶出记录重开",
                    )
                    assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                    record = api._session
                    items, opts, state = sessions.load(record.path, raw_sample_channels=True)
                    assert state == "complete" and [kind for _, (kind, *_) in items] == ["t", "V"]
                    assert opts["conditionsFrom"]["currentBasis"] == "density"
                    assert [len(d[1]) for _, d in items] == [len(calls[-1].polls), 16]
                    assert sessions.describe(record.path)["integrity"]["plan"] == "variable"
                    assert items[-1][0].metadata["样品采集核查"]["series"]["terminal_hex"] == "63"
                    print(code, "reopened", [len(d[1]) for _, d in items], flush=True)
                    continue
                if bulk:
                    if not turn:
                        assert not calls
                        assert ev(
                            "[...document.querySelectorAll('#body button')].find(b=>b.innerText==='开始样品测量').disabled"
                        )
                        ev("document.querySelectorAll('#body input[type=checkbox]')[1].click();true")
                    button(button_name)
                    until(
                        "playing && $('live').textContent.includes('I原始') && $('live').textContent.includes('Q接收累计')",
                        "正式电解电流及电量",
                    )
                    until(
                        "playing && $('live').innerText.startsWith('正式电解') && $('live').textContent.includes('Q接收累计')",
                        "跟随切换至正式电解",
                    )
                    print(code, "live", ev("$('live').innerText.slice(0,150)"), flush=True)
                    until(
                        "!deviceQueue.active && !playing && !livePending && !$('box').open && !$('png').disabled",
                        "电解曲线",
                    )
                    assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                    record = api._session
                    assert record.state == "complete", record.error
                    items, opts, state = sessions.load(record.path)
                    assert opts["conditionsFrom"]["basis"] == "rhe" and state == "complete"
                    assert [n.metadata["电解阶段"] for n, _ in items] == ["预电解", "正式电解"]
                    assert "净电量 / C" in items[1][0].source and len(items[1][1][1]) > 20
                    if bulk == "time":
                        assert opts["conditionsFrom"]["fields"]["beRunTime"] == "10"
                        assert len(items[1][1][1]) == 40
                        assert items[1][0].metadata["截止原因"] == ["time"]
                        assert items[1][0].metadata["正式电解运行时间 / s"] == 10
                    assert sessions.describe(record.path)["integrity"]["plan"] == "variable"
                    assert not ev("$('live').innerText.includes('计划点数未记录')")
                    print(code, "reopened", [len(d[1]) for _, d in items], flush=True)
                    continue
                button(button_name)
                until(
                    "playing && $('live').textContent.includes('I幅值') && $('live').textContent.includes('V vs. RHE') && $('live').textContent.includes('E设定')"
                    if sine and sine != "ftacv"
                    else "playing && $('live').textContent.includes('I原始') && $('live').textContent.includes('V vs. RHE')"
                    if linear or sine == "ftacv" or ssf and not aux_ssf
                    else "playing && $('live').textContent.includes('辅助电压') && $('live').textContent.includes('I原始') && $('live').textContent.includes('V vs. RHE')"
                    if aux_ssf
                    else "playing && $('live').textContent.includes('ΔI差值') && $('live').textContent.includes('V vs. RHE')"
                    if hmv
                    else "playing && $('live').textContent.includes('I窗均') && $('live').textContent.includes('Q窗内累计')"
                    if ipad
                    else "playing && $('live').textContent.includes('I4 ') && $('live').textContent.includes('4 路')"
                    if timed
                    else "playing && $('live').textContent.includes('ΔI差值') && $('live').textContent.includes('E设定') && $('live').textContent.includes('V vs. RHE')"
                    if pulse
                    else "playing && $('live').textContent.includes('辅助电压') && $('live').textContent.includes('2 路输入') && $('live').textContent.includes('E设定') && $('live').textContent.includes('V vs. RHE')"
                    if auxiliary_ca
                    else "playing && $('live').textContent.includes('I原始') && $('live').textContent.includes('Q接收累计') && $('live').textContent.includes('E设定') && $('live').textContent.includes('V vs. RHE')"
                    if potential_steps
                    else "playing && $('live').textContent.includes('I原始') && $('live').textContent.includes('Q记录') && $('live').textContent.includes('E设定') && $('live').textContent.includes('V vs. RHE')",
                    "方波实时电位与差值" if pulse else "实时阶跃",
                )
                if timed:
                    until(
                        "playing && document.querySelectorAll('#currentScales svg').length===3",
                        "三个电流标度",
                    )
                    assert ev(
                        "Array.from($('currentScales').children).every(p=>p.scrollWidth<=p.clientWidth+1 && p.querySelector('svg').clientHeight>=40)"
                    )
                    assert ev("$('currentScales').innerText.includes('Time (s)')")
                    assert ev("$('currentScales').innerText.includes('I1 ')")
                    fill("#liveChannel", "2")
                    until("playing && $('currentScales').innerText.includes('I3 ')", "第三通道电流监视")
                    print("Live scales", ev("$('currentScales').innerText"), flush=True)
                print(code, "live", ev("$('live').innerText.slice(0,150)"), flush=True)
                until(
                    "!deviceQueue.active && !playing && !livePending && !$('box').open && !$('png').disabled",
                    "方波曲线" if pulse else "实时电量图",
                )
                assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                session = api._session
                assert session.state == "complete", session.error
                items, opts, state = sessions.load(session.path)
                name, (kind, x, y, _) = items[0]
                if sine == "ftacv":
                    from voltlab.workflow import fourier

                    assert state == "complete" and kind == "E" and len(y) == 8192
                    assert opts["conditionsFrom"]["basis"] == "rhe"
                    info = {}
                    fourier.update_bench(info, items[0])
                    assert info["cycles"] == 256 and not info["tail"] and 74 < info["fundamental"] < 79
                    print(code, "reopened", len(y), info["cycles"], flush=True)
                    continue
                if sine:
                    assert (
                        state == "complete" and kind == "E" and opts["conditionsFrom"]["basis"] == "rhe"
                    )
                    assert [n.metadata["通道"] for n, d in items] == ["幅值", "同相", "正交"]
                    assert [len(d[1]) for n, d in items] == [36] * 3
                    assert name.metadata["样品采集核查"]["series"]["acknowledged"] == 36
                    if sine_bias:
                        series = name.metadata["样品采集核查"]["series"]
                        assert [t["control_hex"] for t in series["range_trials"]] == [
                            "000104",
                            "02008043",
                        ]
                        assert "01577f" in series["bias_hex"]
                        assert all(list(n.source["量程码"]) == [4] * 36 for n, _ in items)
                    elif sine_auto:
                        assert all(list(n.source["量程码"]) == [3] * 4 + [4] * 32 for n, _ in items)
                        assert len(name.metadata["样品采集核查"]["series"]["range_trials"]) == 3
                    print(code, "reopened", len(y), len(items), flush=True)
                    continue
                if linear:
                    assert (
                        state == "complete" and kind == "E" and opts["conditionsFrom"]["basis"] == "rhe"
                    )
                    assert len(x) == (72 if linear == "scv" else 120)
                    assert name.source["扫描段号"][-1] == (3 if linear == "scv" else 2)
                    if linear == "tafel":
                        assert name.metadata["折返停留监测次数"] > 0 and calls[-1].returned
                    print(code, "reopened", len(y), flush=True)
                    continue
                if hmv:
                    assert state == "complete" and kind == "E" and len(y) == 80
                    assert opts["conditionsFrom"]["basis"] == "rhe"
                    assert not any(name.source["状态字节"])
                    assert name.metadata["样品采集核查"]["rotation"]["reply"] == "80"
                    print(code, "reopened", len(y), flush=True)
                    continue
                if ssf:
                    assert state == "complete" and kind == "t" and len(y) == 91
                    assert opts["conditionsFrom"]["basis"] == "rhe"
                    assert list(name.source["程序段号"]) == [1] * 40 + [2] * 10 + [3] * 35 + [4] * 6
                    assert set(name.source["本点字节数"]) == ({8, 16} if aux_ssf else {4, 8})
                    if aux_ssf:
                        from voltlab.acquisition.decoders.paired_adc import VOLTAGE

                        assert len(name.source[VOLTAGE]) == 91
                        assert opts["conditionsFrom"]["fields"]["aux"] == "on"
                    assert name.source["阶跃段内累积电量 / C"][49] != 0
                    assert name.source["阶跃段内累积电量 / C"][50] == 0
                    print(code, "reopened", len(y), flush=True)
                    continue
                if ipad:
                    assert state == "complete" and kind == "t" and len(y) == 80
                    assert opts["conditionsFrom"]["basis"] == "rhe"
                    assert list(y) == list(name.source["积分平均电流 / A"])
                    assert len(name.source["各窗累计电量 / C"]) == 80
                    print(code, "reopened", len(y), flush=True)
                    continue
                if timed:
                    assert state == "complete" and kind == "t"
                    assert [n.metadata["通道"] for n, d in items] == [f"通道 {i}" for i in range(1, 5)]
                    assert [len(d[1]) for _, d in items] == [100] * 4
                    assert all(n.metadata["每周期开路段序号"] == [4] for n, _ in items)
                    assert ev("$('currentScales').hidden")
                    assert opts["conditionsFrom"]["fields"]["scales"] == "3"
                    print(code, "reopened", len(y), ev("$('status').innerText.slice(0,110)"), flush=True)
                    continue
                if pulse:
                    assert (
                        state == "complete" and kind == "E" and opts["conditionsFrom"]["basis"] == "rhe"
                    )
                    assert [n.metadata["通道"] for n, d in items] == ["差值", "正向", "反向"]
                    assert [len(d[1]) for _, d in items] == [100, 100, 100]
                    print(code, "reopened", len(y), ev("$('status').innerText.slice(0,110)"), flush=True)
                    continue
                if potential_steps:
                    assert state == "complete" and kind == "t" and len(y) == 140
                    assert opts["conditionsFrom"]["basis"] == "rhe"
                    assert opts["conditionsFrom"]["fields"]["electrode"] == "on"
                    assert opts["conditionsFrom"]["fields"]["steps"] == step_row["fields"]["steps"]
                    assert list(name.source["原码字节 1–4 / LE"]) == [
                        int.from_bytes(raw, "little") for raw in calls[-1].words
                    ]
                    assert list(name.source["设定电位 / V"][:70]) == list(
                        name.source["设定电位 / V"][70:]
                    )
                    print(code, "reopened", len(y), flush=True)
                    continue
                if auxiliary_ca:
                    from voltlab.acquisition.decoders.paired_adc import VOLTAGE

                    assert state == "complete" and kind == "t" and len(x) == 200
                    assert (
                        opts["conditionsFrom"]["basis"] == "rhe"
                        and opts["conditionsFrom"]["fields"]["aux"] == "on"
                    )
                    assert len(name.source[VOLTAGE]) == 200 and name.metadata["每点字节数"] == 8
                    assert len(name.source["原码字节 5–8 / LE"]) == 200
                    print(code, "two channels reopened", len(y), flush=True)
                    continue
                assert (
                    state == "complete"
                    and kind == "C"
                    and len(x) == 200
                    and len(name.source["电流 / A"]) == 200
                )
                assert opts["conditionsFrom"]["basis"] == "rhe"
                if fast_steps:
                    assert opts["conditionsFrom"]["fields"]["fast"] == "0.00081"
                    assert name.metadata["每点字节数"] == 3
                    assert len(name.source["原码字节 1–3 / LE"]) == 200
                    assert abs(x[-1] - 0.162) < 1e-7
                    assert list(y) == list(name.source["接收累积电量 / C"])
                if wide_steps:
                    evidence = name.metadata["样品采集核查"]
                    levels = evidence["step_levels"]["levelsV"]
                    assert evidence["ratio"] != 1.0 and len(levels) == 2
                    assert abs(levels[0] - 7.4) < 0.00021 and abs(levels[1] + 3.11) < 0.00021
                    assert set(name.source["设定电位 / V"]) == set(levels)
                print("CC reopened", len(y), ev("$('status').innerText.slice(0,110)"), flush=True)
            return
        if ocp:
            assert not calls and ev(visible("开路观测")) and ev(visible("-0.001"))
            assert not ev(visible("undefined")) and not ev(visible("启动电位允许偏差"))
            button_name = "开始样品测量"
            for turn in range(2):
                if turn:
                    click("#wave")
                    until(
                        "view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口"
                    )
                    click("#sampleQueue")
                    button_name = "开始样品序列"
                    until(visible(button_name), "开路样品序列")
                    assert ev(visible("开路观测")) and not ev(visible("undefined"))
                click("#body input[type=checkbox]")
                button(button_name)
                until(
                    "playing && $('live').textContent.includes('V vs. RHE') && $('live').textContent.includes('E原始') && $('live').textContent.includes('开路提醒')",
                    "开路双标度和越限提醒",
                )
                print("OCP live", ev("$('live').innerText.slice(0,170)"), flush=True)
                until(
                    "!deviceQueue.active && !playing && !livePending && !$('box').open && !$('png').disabled && $('status').innerText.includes('Potential (V vs. RHE)') && $('live').innerText.includes('200') && $('plot').complete && $('plot').naturalWidth>0",
                    "开路电位图",
                )
                assert len(calls) == turn + 1 and calls[-1].at == len(calls[-1].events)
                session = api._session
                assert session.state == "complete", session.error
                items, opts, state = sessions.load(session.path)
                assert state == "complete" and items[0][0].metadata["电位提醒点数"] == 133
                assert opts["conditionsFrom"]["basis"] == "rhe"
                print("OCPT reopened", session.count, ev("$('live').innerText.slice(-190)"), flush=True)
            return
        if impedance:
            amplitude_label = "交流有效值 7.5 mV" if synchronized or sweep_auto else "交流有效值 5 mV"
            if sweep_fast:
                assert ev(visible("起始频率设定 1000000 Hz，首个合成频率 999023.4 Hz"))
                assert ev(visible("高频补偿后按 ±13.57645 mV"))
            if sweep_low:
                assert ev(visible("最长单窗积分约 55")) and ev(visible("小时"))
                assert ev(visible("10–100 µHz × 2")) and ev(visible("0.1–1 mHz × 5"))
            if sweep_bands:
                click("#body details summary")
                for label in (
                    "1–10 kHz　跳过",
                    "0.5 → 32 次累加",
                    "1.75 → 9 次累加",
                    "3.5 → ×4 基础周期",
                    "1e-3 A/V",
                    "1e-5 A/V",
                ):
                    assert ev(visible(label)), label
            if sweep_average:
                assert ev(visible("最长单窗积分约 40")) and ev(visible("有效累加次数"))
            if sweep_auto:
                assert ev(visible("同一频点降档重读"))
            if sweep_tracking:
                assert ev(visible("实际最多 6 点")) and ev(visible("是否按 50 Hz 工频同步"))
                click("#body details summary")
                assert ev(visible("2.083333 Hz")) and ev(visible("2 / 3"))
            bias = "直流偏置 0.07 → 0.11 V" if fixed_fft == "impe" else "直流偏置 0.07 V"
            assert not calls and ev(visible(amplitude_label)) and ev(visible(bias))
            if fixed_phase:
                assert ev(visible("首窗相位积分 7.3 Hz · 10 个周期"))
                assert ev(visible("60 Hz 工频同步")) and ev(visible("每次重测原码"))
            elif fixed_fft:
                samples = "2048" if fixed_fft == "impe" else "1024"
                assert ev(visible(f"每路 {samples} 个采样值")) and ev(visible("保留每次换档记录"))
            else:
                assert ev(visible("各频段的电压增益"))
            header = "同步前的频率格与合成器频率" if sweep_tracking or sweep_stop else "合成器实际频率"
            if fixed_fft:
                header = "设定频率 " + sweep["fields"]["freq"]
            assert ev(visible(header)) and not ev(visible("undefined"))
            if impedance_bias:
                assert ev(visible("直流电流偏置 · ")) and ev(
                    visible("工频 " + sweep["fields"]["lineHz"] + " Hz")
                )
            if sweep_grid:
                assert ev(visible("起始电位静置 0.16 s")) and ev(visible("1 mA/V 单独监测电流"))
                assert ev(visible("最长单窗积分约 5.18 秒")) and ev(visible("0.1930698"))
                assert ev("document.querySelector('#body details:last-of-type table').rows.length") == 27
                assert not ev("document.querySelector('#body details:last-of-type').open")
                click("#body details:last-of-type summary")
                assert ev(visible("717.7734"))
            if synchronized:
                assert ev(visible("60 Hz 工频同步")) and ev(visible("本机校准的正弦波"))
                click("#body details summary")
                assert ev(visible("3.75 Hz")) and ev(visible("3.981072 Hz"))
            if fixed_fft:
                assert ev("document.querySelectorAll('#body input[type=checkbox]').length") == (
                    2 if fixed_fft == "impt" else 1
                )
                if fixed_fft == "impt":
                    assert ev(visible("按完整窗定时存点"))
                    if long_impt:
                        assert ev(visible("未选入曲线的完整窗"))
                    click("#body input[type=checkbox]:not(:checked)")
            click("#body input[type=checkbox]:not(:checked)")
            if sweep_stop:
                assert ev(visible("低频积分等待首字节时可中止"))
            button("开始样品测量")
            if long_impt:
                try:
                    until("$('live').innerText.includes('已收 1 个完整窗')", "首窗实收进度")
                    assert ev(
                        "$('live').innerText.includes('已存 0 点') && $('live').innerText.includes('逻辑时间')"
                    )
                    assert ev("$('live').title.includes('末窗实收时间')")
                finally:
                    next_window.set()
            if sweep_stop:
                until("playing && !$('finish').disabled", "阻抗积分可中止")
                assert len(calls) == 1 and calls[0].ready.wait(10)
                click("#finish")
                until(
                    "!playing && !livePending && !$('png').disabled && $('plot').naturalWidth>0",
                    "积分已中止",
                )
                session = api._session
                assert session.state == "stopped" and not session.error, session.error
                assert calls[0].at == len(calls[0].events)
                items, _, state = sessions.load(session.path)
                md = items[0][0].metadata
                assert state == "stopped" and len(items[0][0].frames) == 3
                assert md["样品采集核查"]["series"]["phase_abort"]["index"] == 4
                assert md["样品采集核查"]["exit_sequence"] == "sent"
                print(
                    "EIS stopped in pending phase window; three accepted frequencies reopened", flush=True
                )
                return
            until(
                f"!playing && !livePending && !$('png').disabled && $('plot').complete && $('plot').naturalWidth>0 && $('live').innerText.includes('{sweep_count}')",
                "阻抗扫频完毕",
            )
            session = api._session
            assert session.state == "complete", session.error
            items, opts, state = sessions.load(session.path)
            assert state == "complete" and opts["conditionsFrom"]["basis"] == "rhe"
            kind = {"impe": "ZE", "impt": "ZT"}.get(fixed_fft, "Z")
            assert items[0][1][0] == kind and len(items[0][0].frames) == sweep_count
            if impedance_bias and not long_impt:
                evidence = items[0][0].metadata["样品采集核查"]
                reads = [s for s in evidence["steps"] if s.get("bias_read")]
                assert len(reads) == evidence["series"]["current_bias"]["count"] >= sweep_count
                assert all(len(s["reply_hex"]) == 8 for s in reads)
            if fixed_fft:
                assert len(items) == 3
                if long_impt:
                    from voltlab.workflow.storage import window_log

                    series = window_log.expand(items[0][0].metadata, session.native)["series"]
                    assert all(len(name.frames) == 8 and data[1][-1] == 86400 for name, data in items)
                else:
                    series = items[0][0].metadata["样品采集核查"]["series"]
                if fixed_phase:
                    assert all(len(raw) == 50 for raw in items[0][0].frames)
                    assert len(series["phase_changes"]) == (4 if fixed_phase == "impe" else 0)
                    assert items[0][0].source["累加周期数"][0] == 10
                    assert items[0][0].metadata["定频积分工频 / Hz"] == 60
                elif fixed_fft == "impe":
                    assert len(series["fixed_changes"]) == 4
                else:
                    assert len(series["timed_windows"]) == (16 if long_impt else 4)
                    assert all(len(raw) == 6152 for raw in items[0][0].frames)
            if sweep_grid:
                phase = items[0][0].metadata["样品采集核查"]["quiet"]
                assert phase["state"] == "complete" and phase["count"] > 0
                assert phase["elapsed_s"] >= 0.16
                assert items[0][1][3].tolist() == session.program["frequencyHz"]
                assert len(items[0][0].frames[-1]) == 50
            if sweep_bands:
                for k in ("ppd", "avgHigh", "avgLow", "n1", "sens"):
                    assert opts["conditionsFrom"]["fields"][k] == sweep["fields"][k]
                assert items[0][0].source["累积除数"][:7].tolist() == [32] * 3 + [9] * 4
                assert items[0][1][3].tolist() == session.program["frequencyHz"]
            if sweep_average:
                assert items[0][0].source["累积除数"][:5].tolist() == [32, 32, 32, 15, 15]
                assert items[0][0].source["累加周期数"][-6:].tolist() == [96, 30, 9, 3, 4, 4]
            if sweep_fast:
                assert items[0][1][3].tolist() == session.program["frequencyHz"]
                assert items[0][1][3][0] == 999023.375 and items[0][1][3][-1] == 10009.6689453125
                assert all(len(frame) == 12288 for frame in items[0][0].frames)
            if sweep_low:
                assert items[0][0].source["累加周期数"].tolist() == [2, 2, 2, 3, 3, 4, 4, 5, 5, 2, 2]
                assert all(len(frame) == 50 for frame in items[0][0].frames)
            if sweep_tracking:
                assert items[0][1][3][-1] == 2.0833334922790527
                assert items[0][0].metadata["计划点数"] is None
                assert items[0][0].source["累加周期数"].tolist() == [46, 28, 10, 5, 3]
            if sweep_auto:
                md = items[0][0].metadata
                [extra] = md["样品采集核查"]["series"]["autorange"]["repeats"]
                assert (
                    extra["index"] == 6
                    and extra["code"] == 5
                    and len(bytes.fromhex(extra["raw_hex"])) == 6144
                )
                assert len(set(items[0][1][3])) == sweep_count
                assert list(map(len, items[0][0].frames)) == [12288] * 5 + [6144] * 2
            if synchronized:
                md = items[0][0].metadata
                assert md["低频积分工频 / Hz"] == 60 and md["交流有效值 / mV"] == 7.5
                wave = md["样品采集核查"]["wave"]
                assert wave["band"] == 4 and len(wave["replies"]) == 2 and len(wave["sha256"]) == 64
                assert items[0][0].source["累加周期数"][7] == 4
            print("EIS VLT reopened", session.count, ev("$('status').innerText.slice(-145)"), flush=True)
            click("#wave")
            until("view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口")
            click("#sampleQueue")
            until(visible("开始样品序列"), "核对扫频序列")
            assert ev(visible(amplitude_label)) and ev(
                visible(header if fixed_fft else "同步前频率格" if sweep_tracking else "实际原厂频率格")
            )
            assert not ev(visible("undefined")) and not ev(visible("WE1"))
            if fixed_fft:
                assert ev("document.querySelectorAll('#body input[type=checkbox]').length") == (
                    2 if fixed_fft == "impt" else 1
                )
                if fixed_fft == "impt":
                    assert ev(visible("接受 IMPT 的实际原厂定时存点"))
                    if long_impt:
                        assert ev(visible("未选入曲线的完整窗"))
                    click("#body input[type=checkbox]:not(:checked)")
            click("#body input[type=checkbox]:not(:checked)")
            button("开始样品序列")
            until(
                f"!deviceQueue.active && !playing && !livePending && !$('box').open && $('live').innerText.includes('{sweep_count}')",
                "扫频序列退出",
            )
            assert len(calls) == 2 and all(w.at == len(w.events) for w in calls)
            assert api._session.state == "complete" and api._session.path != session.path
            assert sessions.load(api._session.path)[2] == "complete"
            if sweep_grid:
                trace = sessions.load(api._session.path)[0][0][0].metadata["样品采集核查"]
                assert trace["quiet"]["state"] == "complete" and api._session.count == sweep_count
            print("EIS sequence accepted", api._session.count, flush=True)
            return
        if current:
            label = "同步记录辅助输入电压" if auxiliary_cp else "保持期间的实测电流"
            if control_current_cp:
                label = "同步记录控制电流监视值"
            assert not calls and ev(visible(label)) and ev(visible("-0.05 mA"))
            assert ev(visible("接受 CP 按电位换向"))
            click("#body input[type=checkbox]")
            assert ev(
                "[...$('body').querySelectorAll('button')].some(b=>b.innerText==='开始样品测量'&&b.disabled)"
            )
            click("#body input[type=checkbox]:not(:checked)")
            button("开始样品测量")
            if current_stop:
                until("playing && !$('finish').disabled", "等待恒流采集")
                for _ in range(100):
                    if calls and calls[0].ready.wait(0.05):
                        break
                    time.sleep(0.03)
                assert calls and calls[0].ready.is_set()
                click("#finish")
                until("!playing && !livePending && !$('box').open", "恒流停止")
                run = api._session
                assert (
                    run.state == "stopped"
                    and run.count == (2 if hold_stop else 1)
                    and run.trace["closed"]
                    and not run.error
                ), run.error
                assert calls[0].at == len(calls[0].events) and run.trace["exit_sequence"] == "sent"
                assert ("已保存分时读数" if hold_stop else "已保存单个读数") in ev(
                    "$('live').innerText"
                ), ev("$('live').innerText")
                click("#archive")
                until("$('box').open && $('recordPane')?.querySelector('.record')", "恒流单点历史")
                click("#recordPane .record")
                until(visible("恒流电位 · 原始电位 / V"), "单次电位读数")
                assert ev(visible("退出指令已发送")) and ev(visible("端口已关闭"))
                assert bool(ev(visible("保持电流 · 电流 / A"))) == hold_stop
                print("Stopped CP reopened", run.count, flush=True)
                return
            if auxiliary_cp:
                signal = "控制电流监视" if control_current_cp else "辅助电压"
                until(
                    f"playing && $('live').textContent.includes('{signal}') && $('live').textContent.includes('V vs. RHE')",
                    "恒流同步读数",
                )
                print("CP live", ev("$('live').innerText"), flush=True)
            until(
                "!playing && !livePending && !$('png').disabled && $('status').innerText.includes('Potential (V vs. RHE)') && $('plot').complete && $('plot').naturalWidth>0"
                + ("" if auxiliary_cp else " && $('live').innerText.includes('保持电流 6 点')"),
                "恒流实窗曲线",
            )
            session = api._session
            assert session.state == "complete", session.error
            assert len(calls) == 1 and calls[0].at == len(calls[0].events)
            items, opts, state = sessions.load(session.path)
            assert state == "complete" and opts["conditionsFrom"]["currentBasis"] == "density"
            if auxiliary_cp:
                from voltlab.acquisition.decoders.paired_adc import VOLTAGE
                from voltlab.acquisition.decoders.potential_adc import CONTROL_CURRENT

                assert opts["conditionsFrom"]["fields"]["aux"] == channel
                key = CONTROL_CURRENT if control_current_cp else VOLTAGE
                assert len(items) == 1 and len(items[0][0].source[key]) == len(items[0][1][1]) == 10
                assert (VOLTAGE if control_current_cp else CONTROL_CURRENT) not in items[0][0].source
            else:
                assert [len(d[1]) for _, d in items] == [10, 6]
            assert items[0][0].source["设定电流 / mA"][0] == -0.05
            assert opts["conditionsFrom"]["basis"] == "rhe"
            print("CP VLT reopened", session.count, ev("$('live').innerText"), flush=True)
            click("#wave")
            until("view==='wave' && queue.length===1 && !$('sampleQueue').disabled", "样品序列入口")
            click("#sampleQueue")
            until(visible("开始样品序列"), "核对恒流序列")
            assert ev(visible("电位换向，最多")) and ev(visible(label))
            assert not ev(visible("undefined"))
            click("#body input[type=checkbox]")
            click("#body input[type=checkbox]:not(:checked)")
            button("开始样品序列")
            until("!deviceQueue.active && !playing && !livePending && !$('box').open", "配方序列结束")
            assert len(calls) == 2 and api._session is not session
            assert api._session.state == "complete" and api._session.path != session.path
            assert sessions.load(api._session.path)[2] == "complete"
            print("CP sequence accepted", api._session.count, flush=True)
            return
        assert not calls and ev(visible("起始电位静置 2 s"))
        click("#body input[type=checkbox]")
        button("开始样品测量")
        until("$('live').innerText.includes('起始电位静置')", "静置电流")
        until(
            "$('live').innerText.includes('mA') && $('source').innerText.includes('样品测量')",
            "静置读数与来源",
        )
        assert len(calls) == 1 and not calls[0].started
        print("Live hold:", ev("$('source').innerText + ' · ' + $('live').innerText"), flush=True)
        click("#finish")
        until("$('live').textContent.includes('静置已停止') && !playing", "静置时中止")
        cancelled = api._session
        assert cancelled.quiet_stopped and not calls[0].started and not cancelled.path.exists()
        assert not ev("$('live').title.includes('已写入历史记录')")
        assert calls[0].at == len(calls[0].events)
        print("Hold cancelled, exit verified; zero measurement points", flush=True)
        calls.clear()
        until("!$('runPlanSample').hidden && !$('runPlanSample').disabled", "再次审核")
        click("#runPlanSample")
        until(visible("Windows synthetic USB"), "静置中止后重新核对")
        click("#body input[type=checkbox]")
        button("开始样品测量")
        until(
            "document.querySelector('#live').innerText.includes('12') || document.querySelector('#status').innerText.includes('12')",
            "samples",
        )
        for _ in range(80):
            if (
                api._session
                and api._session is not cancelled
                and not api._session.thread.is_alive()
                and not api._capture.pending
            ):
                break
            time.sleep(0.1)
        s = api._session
        print(
            "END",
            s.state,
            s.count,
            s.error,
            s.trace.get("exit_sequence"),
            s.trace.get("digital_setpoint_V"),
        )
        assert s.state == "complete" and s.count == 12 and s.trace["closed"] and len(calls) == 1
        items, settings, state = sessions.load(s.path)
        assert state == "complete" and len(items[0][1][1]) == 12
        md = items[0][0].metadata
        assert md["静置时间 / s"] == 2
        assert md["样品采集核查"]["quiet"]["count"] == calls[0].monitored > 0
        design_row = md["实验方案"]
        print(
            "VLT",
            state,
            design_row["basis"],
            design_row["fields"]["ei"],
            design_row["area"],
            md["样品采集核查"]["connection_check"]["target_V"],
        )
        assert (
            float(design_row["fields"]["ei"]) == 0.55
            and design_row["basis"] == "rhe"
            and float(design_row["area"]) == 0.25
        )
        assert md["样品采集核查"]["connection_check"]["target_V"] == 0.25
        assert s.trace["exit_sequence"] == "sent" and calls[0].at == len(calls[0].events)

        for ordinal, method in enumerate(("cv", "lsv"), start=1):
            last = s
            until(
                "!playing && !$('wave').inert && $('live').innerText.includes('点数符合计划')",
                "上一份采集已在窗口完成",
            )
            click("#wave")
            until("view==='wave' && $('basis').getClientRects().length", "返回可编辑的实验设计")
            click(f'#methods [data-method-key="{method}"]')
            until(f"document.querySelector('#methods .selected').dataset.methodKey==='{method}'", method)
            fill("#kind", "total")
            fill("#offset", "0.300247")
            fill("#area", "0.25")
            if ev("document.querySelector('#basis').value") != "rhe":
                fill("#basis", "rhe")
            time.sleep(0.45)
            expected = row_for(method, quiet_seconds[method])
            for key, val in expected["fields"].items():
                if key not in ("aux", "endE", "auto") or (key == "endE" and val):
                    fill("#field_" + key, val)
            fill("#field_auto", expected["fields"]["auto"])
            if auxiliary_scans:
                ev(
                    "document.querySelector('#field_aux').closest('details')?.setAttribute('open','');true"
                )
                fill("#field_aux", "on")
            time.sleep(0.45)
            click("#enqueue")
            until(f"queue.length==={ordinal + 1}", "加入 " + method)
            until("!document.querySelector('#runPlanSample').hidden", "review " + method)
            click("#runPlanSample")
            until(visible("Windows synthetic USB"), "reviewed")
            if center_lsv and method == "lsv":
                assert ev(visible("以本次开路电位为中心"))
            if auxiliary_scans:
                assert ev(visible("同步记录辅助输入电压"))
            assert len(calls) == ordinal
            click("#body input[type=checkbox]")
            button("开始样品测量")
            for _ in range(130):
                s = api._session
                if s and s is not last and not s.thread.is_alive() and not api._capture.pending:
                    break
                time.sleep(0.1)
            print(method, s.state, s.error, s.count, flush=True)
            cv_points = 50 if wide_scans else 130 if scan_clocks else 160
            lsv_points = 80 if wide_scans else 151 if fine_lsv else 100
            assert (
                s is not last
                and s.state == "complete"
                and s.count == (cv_points if method == "cv" else lsv_points)
            )
            items, settings, state = sessions.load(s.path)
            name, (axis, x, y, _) = items[0]
            assert (
                axis == "E"
                and state == "complete"
                and len(x) == s.count
                and name.technique == method.upper()
            )
            assert "方案折算电位 / V vs. RHE" in name.source
            if auxiliary_scans:
                from voltlab.acquisition.decoders.paired_adc import VOLTAGE
                from voltlab.workflow import sample_bytes

                sample_bytes.verify(items)
                assert settings["conditionsFrom"]["fields"]["aux"] == "on"
                assert len(name.source[VOLTAGE]) == len(x)
                assert name.metadata["采样模式"] == (44 if method == "cv" else 54)
            if wide_scans:
                digital = name.metadata["扫描数字设定（实际参比）"]
                assert digital == s.trace["scan_levels"]
                assert digital["scanResolutionMV"] == (0.2 if method == "cv" else 0.1)
                assert (
                    abs(
                        name.source["方案折算电位 / V vs. RHE"][0]
                        - float(expected["fields"]["ei"])
                        - 0.005
                    )
                    < 5e-7
                )
            elif method == "lsv" and fine_lsv:
                assert s.trace["series"]["conversions"] == 453
                assert len(name.source["原码字节 11–15 / LE"]) == 151
                assert abs(name.source["方案折算电位 / V vs. RHE"][-1] - 0.205) < 1e-7
            elif method == "lsv":
                assert len(set(name.source["量程码"])) == 3
                if center_lsv:
                    assert settings["conditionsFrom"]["fields"]["openCircuit"] == "on"
                    assert abs(name.metadata["实测开路电位 / V"] - 0.125) < 1e-7
                    assert abs(x[0] - 0.224) < 2e-7 and abs(x[-1] - 0.026) < 2e-7
                    assert abs(name.source["方案折算电位 / V vs. RHE"][0] - 0.524247) < 2e-7
                    print("Centered LSV reopened", len(x), x[0], x[-1], flush=True)
            elif scan_clocks:
                assert s.trace["series"]["conversions"] == 2600
                assert len(name.source["原码字节 96–100 / LE"]) == 130
                assert abs(name.source["方案折算电位 / V vs. RHE"][-1] - 0.229) < 1e-7
            assert calls[-1].at == len(calls[-1].events) and s.trace["exit_sequence"] == "sent"
        until(
            "!playing && !$('wave').inert && $('live').innerText.includes('点数符合计划')",
            "LSV 已在窗口完成",
        )
        assert len(set(sessions.home().glob("*.vlt"))) == 3

        click("#wave")
        until("view==='wave' && queue.length===3", "查看样品序列")
        ev(
            "[...$('queue').rows[2].querySelectorAll('button')].find(b=>b.textContent==='人工等待').click();true"
        )
        fill("#waitBeforeNote", "核实电极位置")
        button("保存等待")
        until("queue[1].waitBefore==='核实电极位置' && !$('box').open", "已设置等待")
        previous = None
        for cancel in (True, False):
            until("!$('sampleQueue').hidden && !$('sampleQueue').disabled", "样品序列入口")
            click("#sampleQueue")
            until(visible("开始样品序列"), "核对样品序列")
            assert ev(visible("Windows synthetic USB")) and ev(visible("核实电极位置"))
            assert all(ev(visible(f"起始电位静置 {q} s")) for q in quiet_seconds.values())
            click("#body input[type=checkbox]")
            button("开始样品序列")
            if daily and not cancel:
                assert previous is not None
                day.during(host, api, previous)
            until(visible("确认接线并继续"), "CV 尚未开始")
            assert len(calls) == (4 if cancel else 5) and ev(visible("核实电极位置"))
            if cancel:
                button("停止序列")
                until("!deviceQueue.active && !$('box').open", "等待时停止")
                assert len(calls) == 4
                key = api._batch.group["key"]
                stopped = worklist.load(key)["steps"]
                assert [s["state"] for s in stopped] == [
                    "complete",
                    "pending",
                    "pending",
                ]
                if daily:
                    previous = worklist.record_path(stopped[0])
                print("Sample wait cancelled before CV", flush=True)
                click("#wave")
            else:
                click("#body input[type=checkbox]")
                button("确认接线并继续")
                until("!deviceQueue.active && !playing && !livePending", "样品序列结束")
                until(
                    "$('live').innerText.includes('点数符合计划') && !$('png').disabled && $('source').innerText.includes('条曲线') && $('plot').complete",
                    "最后一份样品图已完成渲染",
                )
                assert len(calls) == 7
                g = worklist.load(api._batch.group["key"])
                counts = []
                for step in g["steps"]:
                    assert step["state"] == "complete", step.get("error")
                    items, settings, state = sessions.load(worklist.record_path(step))
                    assert state == "complete" and settings["deviceSequence"]["scope"] == "sample"
                    assert items[0][0].metadata["样品采集核查"]["quiet"]["state"] == "complete"
                    counts.append(len(items[0][1][1]))
                assert counts == [12, cv_points, lsv_points] and all(w.at == len(w.events) for w in calls)
                print("Sample sequence reopened", counts, flush=True)
                if daily:
                    day.finish(host, api, g, counts)

    def start():
        try:
            act()
            res.append(True)
        except Exception:
            traceback.print_exc(limit=5)
            if (long_impt or clock_check or daily) and (failed_run := api._session):
                print(failed_run.method, failed_run.state, failed_run.count, failed_run.error, flush=True)
            try:
                print(
                    ev(
                        "[...document.querySelectorAll('#status,#live,#box[open] #body,#caption,#total,#samplePlanStatus')].map(e=>[e.id,e.innerText.slice(-290)])"
                    )
                )
            except Exception:
                pass
        finally:
            if daily:
                day.resume.set()
            if (s := api._session) and s.thread.is_alive():
                s.close()
            for wnd in reversed(list(webview.windows)):
                wnd.destroy()

    try:
        webview.start(start, gui="edgechromium", private_mode=True)
    finally:
        host.shutdown()
        mp.undo()
        root.cleanup()
        if home.exists():
            raise RuntimeError(f"临时数据未清理 {home}")
    if not res:
        sys.exit(2)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--run-cutoff",
        dest="daily",
        action="store_const",
        const="cutoff",
        help="Edit, clear and trigger a live i-t rule using a simulated serial stream",
    )
    mode.add_argument(
        "--daily", action="store_true", help="Operator sequence, live analysis, history and PNG"
    )
    mode.add_argument(
        "--wide-scans", action="store_true", help="Check both sweep DAC ranges with non-unit calibration"
    )
    mode.add_argument(
        "--adc-stop",
        action="store_true",
        help="Stop before two complete readings, then inspect the saved first reading",
    )
    mode.add_argument("--center-lsv", action="store_true", help="Center LSV using the measured OCP")
    mode.add_argument(
        "--fine-lsv",
        action="store_true",
        help="Read fixed-range sub-millivolt LSV windows in the sample queue",
    )
    mode.add_argument(
        "--scan-clocks",
        action="store_true",
        help="Run slow CV with an explicit final potential and fractional auto LSV",
    )
    mode.add_argument(
        "--hold-stop", action="store_true", help="Stop after the first voltage and the first hold reading"
    )
    mode.add_argument(
        "--current-stop", action="store_true", help="Reopen a CP stop after its first voltage reading"
    )
    mode.add_argument(
        "--control-current-cp", action="store_true", help="Check the independent CP current monitor"
    )
    mode.add_argument("--auxiliary-cp", action="store_true", help="Check synchronous CP voltage pairs")
    mode.add_argument("--current", action="store_true", help="Exercise the two-channel CP window")
    mode.add_argument(
        "--sweep-grid", action="store_true", help="Check a fractional floor and a custom EIS grid"
    )
    mode.add_argument(
        "--sweep-tracking",
        action="store_true",
        help="Verify automatic line synchronization and variable sweep count",
    )
    mode.add_argument(
        "--sweep-bands", action="store_true", help="Edit, validate, cancel and paste eleven IMP bands"
    )
    mode.add_argument(
        "--sweep-average",
        action="store_true",
        help="Exercise averaging and integration cycles across EIS receivers",
    )
    mode.add_argument("--sweep-stop", action="store_true", help="Stop while the phase reply is pending")
    mode.add_argument(
        "--fixed-phase", choices=("impe", "impt"), help="Verify single-frequency phase integrations"
    )
    mode.add_argument(
        "--fixed-fft", choices=("impe", "impt"), help="Verify fixed-frequency sample windows"
    )
    mode.add_argument("--wide-steps", action="store_true", help="Check calibrated step voltages")
    mode.add_argument("--fast-steps", action="store_true", help="Check 3-byte charge steps")
    mode.add_argument(
        "--auxiliary-it", action="store_true", help="Record primary current and external voltage"
    )
    mode.add_argument(
        "--auxiliary-scans", action="store_true", help="Synchronized fixed and automatic voltage sweeps"
    )
    mode.add_argument(
        "--potential-steps",
        action="store_true",
        help="Check repeated STEP through the single-electrode form",
    )
    mode.add_argument("--auxiliary-ca", action="store_true", help="Current steps with external voltage")
    mode.add_argument("--fast-it", action="store_true", help="Check short-interval i-t streams")
    mode.add_argument("--long-it", action="store_true", help="Check long i-t storage and stop")
    mode.add_argument("--long-impt", action="store_true", help="Exercise a day of virtual IMPT time")
    mode.add_argument("--sweep-fast", action="store_true", help="Check the MHz IMP receiver handoff")
    mode.add_argument("--sweep-low", action="store_true", help="Exercise four low-frequency cycle inputs")
    mode.add_argument("--impedance", action="store_true", help="Exercise the sample EIS window")
    mode.add_argument(
        "--sweep-auto", action="store_true", help="Check cross-band EIS feedback and same-tone repeats"
    )
    mode.add_argument("--synchronized", action="store_true", help="Check 60 Hz high-gain sample EIS")
    mode.add_argument(
        "--pulse", action="store_true", help="Exercise the SWV and difference-channel window"
    )
    mode.add_argument(
        "--timed", action="store_true", help="Exercise timed DDPA and all four current channels"
    )
    mode.add_argument(
        "--ecn", action="store_true", help="Check simultaneous noise, wiring and paired records"
    )
    mode.add_argument(
        "--psa", action="store_true", help="Verify deposition, stripping and a variable endpoint"
    )
    mode.add_argument(
        "--hmv", action="store_true", help="Check zero rotation and separate current protection"
    )
    mode.add_argument("--aux-ssf", action="store_true", help="Check paired sweep and hold segments")
    mode.add_argument("--ssf", action="store_true", help="Check variable-width sweep and hold segments")
    mode.add_argument("--ipad", action="store_true", help="Check the six-phase integration window")
    mode.add_argument(
        "--sine", choices=("acv", "shacv", "ftacv"), help="Exercise calibrated AC current channels"
    )
    mode.add_argument("--linear", choices=("scv", "tafel"), help="Exercise SCV or Tafel acquisition")
    mode.add_argument("--bulk", action="store_true", help="Verify staged BE and automatic range")
    mode.add_argument(
        "--bulk-time",
        dest="bulk",
        action="store_const",
        const="time",
        help="Check that pre-electrolysis is excluded from the BE running time",
    )
    mode.add_argument("--ocp", action="store_true", help="Exercise the sample OCP window")
    mode.add_argument(
        "--steps", action="store_true", help="Exercise the charge and potential step window"
    )
    parser.add_argument(
        "--sine-bias",
        action="store_true",
        help="Exercise current compensation, gain redistribution and same-potential repeats",
    )
    parser.add_argument(
        "--impedance-bias",
        action="store_true",
        help="Check separate background ADC reads and current offsets",
    )
    parser.add_argument("--sine-auto", action="store_true", help="Exercise AC range changes")
    main(**vars(parser.parse_args()))
