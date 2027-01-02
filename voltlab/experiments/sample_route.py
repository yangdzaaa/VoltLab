"""Compile and execute an independent sample ADC program on a validated connection."""

from dataclasses import asdict, replace
from hashlib import sha256
from math import isfinite
from time import perf_counter, sleep

from voltlab.acquisition import device_gate, ocpt_run, trailer
from voltlab.acquisition import sample_current as current_driver
from voltlab.acquisition import sample_impedance as impedance_driver
from voltlab.acquisition import sample_linear as linear_driver
from voltlab.acquisition.checks import chrono_pulse, ft_scan, hmv_scan, quiet, sine, step_levels
from voltlab.acquisition.checks.common import CHECK, settle_before_check
from voltlab.acquisition.checks.native_adc import sweep_increment, timed_setpoint, timed_storage
from voltlab.acquisition.chi660 import Link
from voltlab.acquisition.decoders.adc import Channel, ExtendedChannel, single
from voltlab.acquisition.decoders.paired_adc import AuxiliaryChannel, is_paired_sweep, primary_mode
from voltlab.acquisition.decoders.step_adc import Steps
from voltlab.acquisition.requests import RDE_ZERO_EXTERNAL_ACK
from voltlab.acquisition.sample_route import available
from voltlab.acquisition.spot import reading
from voltlab.experiments import (
    continuous_pause,
    cv_reverse,
    lsv_center,
    sample_be,
    sample_current,
    sample_ecn,
    sample_impedance,
    sample_linear,
    sample_ocp,
    sample_psa,
    sample_pulse,
    sample_ssf,
    sample_steps,
)
from voltlab.experiments.bench_impedance import number
from voltlab.experiments.methods import acquisition_fields
from voltlab.experiments.native_program import adc, buffered_summary
from voltlab.experiments.operating_plan import compile_operating_plan

SCOPE = "sample"
METHODS_SUPPORTED = (
    frozenset(("it", "cv", "lsv", "ocp", "be", "ssf", "psa", "ecn"))
    | sample_current.METHODS
    | sample_impedance.METHODS
    | sample_linear.METHODS
    | sample_steps.METHODS
    | sample_pulse.METHODS
)


def scan_bounds(f):
    start = float(f["ei"])
    if "ef" in f:
        end = float(f["ef"])
        return start, min(start, end), max(start, end), end > start
    return start, float(f["el"]), float(f["eh"]), f["pn"] == "p"


def setpoint(native, method, ratio):
    if method in ("SSF", "HMV") or method.lower() in sample_pulse.WAVES:
        return native.initial
    if method.lower() in sample_pulse.TIMED:
        return chrono_pulse.startup(native, ratio)
    if method in ("CV", "LSV"):
        return step_levels.startup(native, ratio)
    if method in ("CA", "CC", "STEP") or method.lower() in sample_pulse.SCANS:
        return sample_steps.start(native, ratio)
    if method == "i-t":
        return timed_setpoint(native, ratio)
    return (int.from_bytes(native.request[4:6], "little") - 32768) / 10000


def quiet_setpoint(native, method, ratio):
    if method.lower() in sample_steps.METHODS:
        return sample_steps.step_levels.connected(native, ratio)
    if method.lower() in sample_pulse.TIMED:
        return chrono_pulse.connected(native)
    return quiet.hold_voltage(native, ratio) if method == "i-t" else setpoint(native, method, ratio)


def conversion_channel(spec):
    """The same physical conversion and limits apply on receipt and on VLT replay."""
    if spec.reads == 1:
        return spec
    step = spec.step / spec.reads
    return replace(spec, reads=1, length=spec.length * spec.reads, step=step, interval=step / spec.rate)


def collect_windows(
    link,
    spec,
    received,
    cancel,
    limit,
    threshold=None,
    *,
    offset=0,
    origin=None,
    reverse=None,
    pause=None,
):
    """Trip on every conversion, even if several are averaged into one plotted point."""
    series = link.trace["series"]
    unit = conversion_channel(spec)
    buffer = bytearray()
    count = 0
    charge = 0.0
    reached = False
    manual_end = False
    last_word = None

    def accept(raw, elapsed):
        nonlocal count, charge, reached, last_word, manual_end
        last_word = perf_counter()
        point = unit.sample(raw, series["received"], charge)
        if point.overflow or abs(point.value) >= limit:
            series["rejected"] = dict(raw_hex=raw.hex(), elapsed_s=elapsed, value_A=point.value)
            raise IOError("样品电流限值或 ADC 溢出，已停止")
        buffer.extend(raw)
        if len(buffer) == spec.size:
            received(bytes(buffer), elapsed)
            buffer.clear()
            count += 1
            if reverse and reverse.boundary(link.port, count, cancel):
                manual_end = True
                series["manual_end"] = count
            if spec.mode == 14 and count == spec.length:
                # Keep the exact last conversion of the final display window.
                # An intervening range byte is not a sample or part of one.
                series["last_conversion_hex"] = raw.hex()
            if spec.method == "i-t":
                # Match the calibrated ADC decoder exactly, including float32
                # rounding, signed cancellation and equality at the limit.
                charge = point.charge
                reached = threshold is not None and abs(charge) >= threshold
                reasons = (["charge"] if reached else []) + (["time"] if count == spec.length else [])
                if reasons:
                    series["endpoint"] = dict(
                        index=count, charge_C=charge, reasons=reasons, limit_C=threshold
                    )

    def inspect_current(partial, before, elapsed):
        # A delayed or missing voltage word cannot defer the current trip.
        primary = unit.primary
        if before < primary.size <= len(partial):
            raw = bytes(partial[: primary.size])
            try:
                ocpt_run.validate_counts(raw, primary)
                point = primary.sample(raw, series["received"], charge)
                if point.overflow or abs(point.value) >= limit:
                    raise IOError("样品电流限值或 ADC 溢出，已停止")
            except (ValueError, IOError):
                series["rejected"] = dict(raw_hex=partial.hex(), elapsed_s=elapsed, primary=True)
                raise

    try:
        complete = ocpt_run._collect(
            link,
            unit,
            accept,
            lambda: reached or manual_end or cancel(),
            retain_rejected=True,
            inspect_partial=inspect_current if isinstance(unit, AuxiliaryChannel) else None,
            before_read=pause.before_read if pause else None,
            offset=offset,
            origin=origin,
        )
        if complete and pause and pause.held:
            # The last words may have been in flight when 0x13 was sent.
            # Never treat that as permission to start the next experiment.
            raise IOError("暂停指令发出后仍收至计划终点，未确认暂停。已保留实收点，序列已停止")
        return (complete or reached) and not manual_end
    finally:
        if pause and (events := pause.close(series["received"])):
            series["pauses"] = events
        if reverse and (events := reverse.record(count, close=True)):
            series["manual_reverse"] = events
        if last_word is not None and spec.method in ("CV", "LSV"):
            series["last_read_to_stop_ms"] = round(1000 * (perf_counter() - last_word), 3)
        series["conversions"] = series["received"]
        series["received"] = offset + count
        if buffer:
            series["window_prefix_hex"] = buffer.hex()
        if spec.method in ("CV", "LSV", "i-t", "CA", "CC", "STEP") and (
            buffer or series.get("partial_hex")
        ):
            # These bytes predate ESC. They never contribute a point or charge.
            series["unfinished_sha256"] = sha256(
                buffer + bytes.fromhex(series.get("partial_hex", ""))
            ).hexdigest()


def resolve(row):
    if not isinstance(row, dict) or row.get("tech") not in METHODS_SUPPORTED:
        raise ValueError("此方法的样品采集通路尚未接入")
    if (
        set(row)
        - {
            "version",
            "name",
            "tech",
            "basis",
            "ref",
            "area",
            "currentBasis",
            "fields",
            "waitBefore",
            "macro",
            "legacyFields",
        }
        or row.get("version", 2) != 2
        or row.get("macro") is not None
        or row.get("legacyFields") is not None
        or row.get("waitBefore")
    ):
        raise ValueError("不执行宏、旧版参数或人工等待")
    required = acquisition_fields(row["tech"], row.get("fields"))
    if not isinstance(row.get("fields"), dict) or set(row["fields"]) != required:
        raise ValueError("样品方案字段必须完整")
    audit = compile_operating_plan(row)
    raw = audit["operationalPlan"]
    if row["tech"] == "ecn":
        return sample_ecn.resolve(audit)
    if row["tech"] == "ocp":
        return sample_ocp.resolve(audit)
    if row["tech"] == "be":
        return sample_be.resolve(audit)
    if row["tech"] == "psa":
        return sample_psa.resolve(audit)
    if row["tech"] in sample_current.METHODS:
        return sample_current.resolve(audit)
    if row["tech"] in sample_impedance.METHODS:
        return sample_impedance.resolve(audit)
    f = raw["fields"]
    method = "i-t" if row["tech"] == "it" else row["tech"].upper()
    quiet_seconds = float(number(f["qt"]))
    auxiliary = f.get("aux", "off") == "on"
    if (
        f.get("aux", "off") not in ("off", "on")
        or auxiliary
        and method not in ("i-t", "CV", "LSV", "CA", "SSF")
    ):
        raise ValueError("此方法尚未接入同步辅助输入")
    scales = int(f.get("scales", "1"))
    charge = (
        single(float(f["charge"])) if method == "i-t" and str(f.get("charge") or "").strip() else None
    )
    native = adc(raw)
    t = native.timing
    if method in ("CV", "LSV") and t.mode == 1:
        raise ValueError(
            f"{method} 缓冲回读无法在扫描中逐点保护电流，未启动。"
            "连续回传需低于 25 V/s 且每秒约 3000 点以下。" + buffered_summary(native, f)
        )
    if method in ("CV", "LSV") and t.mode == 46:
        # 21.02 at 0x7193EA selects just 1/2/5/10 pairs in fine DAC mode
        # or one pair on the coarse DAC. Refuse an ambiguous time axis.
        coarse = step_levels.coarse_range(native)
        if native.reads not in ((1,) if coarse else (1, 2, 5, 10)):
            valid = "0.2" if coarse else "0.1、0.2、0.5 或 1"
            raise ValueError(f"双路逐级扫描的原厂接收窗与指定步长不符。在此量程和扫速下请选 {valid} mV")
    if method == "SWV" and t.mode in (0, 1):
        raise ValueError(
            "方波快速缓存模式不能逐点检查两个半周期电流，未启动。请在实时采集时使用不高于 1200 Hz 的频率"
        )
    if method == "i-t" and t.mode in (0, 1):
        raise ValueError(
            "i-t 仪器缓冲回读期间无法逐点执行电流保护和电量截止。实时采集请使用 350 µs 或更长间隔"
        )
    if method == "HMV" and not native.zero:
        raise ValueError("HMV 已编码转速表。非零转速尚需核对旋转控制器及反馈，未输出")
    step_data = sample_steps.describe(native, raw) if raw["tech"] in sample_steps.METHODS else {}
    scan_data = step_levels.sweep_levels(native, 1.0) if method in ("CV", "LSV") else {}
    centered = method == "LSV" and f.get("openCircuit") == "on"
    if centered:
        scan_data = dict(
            openCircuitCenter=True, openCircuitSpanV=float(number(f["ef"]) - number(f["ei"]))
        )
    mixed = method == "SSF"
    if mixed and native.deferred:
        raise ValueError("SSF 高速段需事后回读，无法逐点执行电流保护，未启动")
    if method != "i-t" and (native.conversions if mixed else t.count * native.reads) > 5_000_000:
        raise ValueError("原始 ADC 转换数超过单流容量")
    if t.count != audit["nominalPoints"] or t.count < 2:
        raise ValueError("采样点数与完整计划不一致或不足两点")
    if method != "i-t" and t.count > 256_000:
        raise ValueError("采样点数超过原厂未合并记录范围")
    return (
        native,
        dict(
            method=method,
            **(timed_storage(t, f["duration"]) if method == "i-t" else {}),
            **(dict(auxiliaryVoltage=True) if auxiliary else {}),
            **(
                dict(currentScales=scales, nominalFullScaleA=float(number(f["sens"]) * 10))
                if scales > 1
                else {}
            ),
            **(sample_linear.describe(native) if raw["tech"] in sample_linear.METHODS else {}),
            **step_data,
            **scan_data,
            **(sample_pulse.describe(native, raw) if raw["tech"] in sample_pulse.METHODS else {}),
            **(sample_ssf.describe(native, raw) if mixed else {}),
            conversions=None if mixed else native.reads,
            chargeLimitC=charge,
            automatic=(not mixed and t.mode in (14, 54))
            or raw["tech"] in sample_pulse.SINE
            and t.mode == 1,
            interval=t.interval,
            points=t.count,
            mode=t.mode,
            requestSha256=None if centered else sha256(native.request).hexdigest(),
            setupSha256=None if centered else sha256(b"".join(p for p, _ in native.setup)).hexdigest(),
            hardwareVerified=False,
            requiresDeviceRatio=(
                centered
                or raw["tech"] in sample_pulse.WAVES
                or step_data.get("stepBias", False)
                or scan_data.get("scanBias", False)
                or method == "HMV"
                or method == "i-t"
                and native.request[6:10] != bytes.fromhex("00800000")
                or method.lower() in sample_pulse.TIMED
                and number(f["ei"]) != 0
            ),
            previewSetpointV=None if centered else setpoint(native, method, 1.0),
            **(dict(quietSeconds=quiet_seconds) if quiet_seconds else {}),
        ),
        audit,
    )


ADC_ARITHMETIC = "21.02-x87-offset-v1"


SCAN_ARITHMETIC = "21.02-grouped-scan-v2"
_CURRENT = object()


def _arithmetic(audit):
    return SCAN_ARITHMETIC if audit["operationalPlan"]["tech"] in ("cv", "lsv") else ADC_ARITHMETIC


def auxiliary_calibration(program, rows):
    if not program.get("auxiliaryVoltage"):
        return None
    selected = [r for r in rows if r["channel"] == 2 and r["span"] == 10.0]
    if len(selected) != 1:
        raise ValueError("同步辅助电压缺少独立的第二通道标定")
    return selected[0]


def channel(native, audit, coeff, *, arithmetic=_CURRENT, auxiliary=None):
    if arithmetic is _CURRENT:
        arithmetic = _arithmetic(audit)
    if arithmetic not in (None, ADC_ARITHMETIC, _arithmetic(audit)):
        raise ValueError("未识别的样品 ADC 换算版本")
    channel_type = Channel if arithmetic is None else ExtendedChannel
    t = native.timing
    f = audit["operationalPlan"]["fields"]
    tech = audit["operationalPlan"]["tech"]
    if tech == "ssf":
        return native.channel(coeff, auxiliary=auxiliary)
    if tech in sample_pulse.METHODS:
        return sample_pulse.channel(native, audit["operationalPlan"], coeff)
    if tech in sample_steps.METHODS and f.get("aux") != "on" and auxiliary is None:
        return Steps(
            tech.upper(),
            t.mode,
            t.count,
            10.0,
            coeff["zero"],
            coeff["gain"],
            single(10 * single(0.98)),
            t.interval,
            single(float(f["sens"])),
            t.low + 65536 * t.high,
        )
    scan = tech in ("cv", "lsv")
    step = float(f["si"]) / 1000 if scan else None
    if arithmetic == SCAN_ARITHMETIC:
        # 10 mV starts 5 mV from the origin in grouped mode, 4 mV in mode 3.
        step = sweep_increment(float(f["si"]), t.mode)
    method = "i-t" if tech == "it" else tech.upper()
    mode = primary_mode(method, t.mode)
    pair = {}
    if mode != t.mode:
        if f.get("aux") != "on" or auxiliary is None or channel_type is not ExtendedChannel:
            raise ValueError("同步辅助电压与通道标定或采样设置不一致")
        channel_type = AuxiliaryChannel
        pair = dict(wire_mode=t.mode, aux_zero=auxiliary["zero"], aux_gain=auxiliary["gain"])
    elif f.get("aux") == "on" or auxiliary is not None:
        raise ValueError("单通道采样与同步辅助电压设置不符")
    return channel_type(
        method,
        mode,
        t.count,
        10.0,
        coeff["zero"],
        coeff["gain"],
        single(10 * single(0.98)),
        t.interval,
        positive="anodic",
        sensitivity=None if mode == 14 else single(float(f["sens"])),
        step=step,
        rate=(native.buffered_rate or float(f["v"]) / 1000) if scan else None,
        reads=native.reads,
        divider=1 if tech == "it" and mode in (0, 1, 2) else t.low + 65536 * t.high,
        **pair,
    )


def checked(binding, row, program):
    if not available(binding):
        raise ValueError("独立样品连接驱动尚未接入")
    limit = binding.review(row, program)
    if (
        type(limit) is not dict
        or limit.keys()
        != (
            {
                "maxCurrentA",
                "minPotentialV",
                "maxPotentialV",
                "connection",
                "evidence",
                "startupToleranceV",
                "devicePort",
                "usbSerial",
            }
            if binding.origin == "sample-usb"
            else {"maxCurrentA", "minPotentialV", "maxPotentialV", "connection", "startupToleranceV"}
        )
        or type(limit["connection"]) is not str
        or not limit["connection"]
        or binding.origin == "sample-usb"
        and (
            type(limit["evidence"]) is not str
            or not limit["evidence"].strip()
            or type(limit["devicePort"]) is not str
            or not limit["devicePort"]
            or type(limit["usbSerial"]) is not str
            or not limit["usbSerial"].strip()
        )
        or any(
            type(limit[k]) not in (int, float) or not isfinite(limit[k])
            for k in ("maxCurrentA", "minPotentialV", "maxPotentialV", "startupToleranceV")
        )
        or limit["maxCurrentA"] <= 0
        or limit["startupToleranceV"] <= 0
        or limit["minPotentialV"] >= limit["maxPotentialV"]
    ):
        raise ValueError("样品端子、量程或保护条件未完整核对")
    if limit["maxCurrentA"] > 0.25:
        raise ValueError("超过 600E 英文手册连续电流范围")
    if row["tech"] in ("ocp", "ecn"):
        return limit
    if row["tech"] in sample_current.METHODS:
        return sample_current.checked(program, limit)
    if row["tech"] == "be":
        return sample_be.checked(program, limit)
    if row["tech"] == "psa":
        return sample_psa.checked(program, limit)
    if row["tech"] in sample_impedance.METHODS:
        return sample_impedance.checked(program, limit)
    raw = compile_operating_plan(row)["operationalPlan"]["fields"]
    potentials = [float(raw["ei"])]
    if (
        row["tech"] == "ssf"
        or row["tech"] in sample_pulse.METHODS
        or row["tech"] in sample_linear.METHODS
    ):
        potentials.extend((program["lowV"], program["highV"], program["previewSetpointV"]))
    if row["tech"] in sample_steps.METHODS:
        potentials.extend(
            (program["previewSetpointV"], *program["levelsV"], *program["requestedLevelsV"])
        )
        if "stepResolutionMV" in program:
            potentials.extend((program["connectedV"], program["initialProgramV"]))
    if program.get("openCircuitCenter"):
        # Absolute endpoints are unknown until the open-circuit acquisition.
        if abs(program["openCircuitSpanV"]) > limit["maxPotentialV"] - limit["minPotentialV"] + 1e-12:
            raise ValueError("扫描跨度大于保护窗口，无法以开路电位居中")
        potentials = []
    elif row["tech"] in ("cv", "lsv"):
        start, low, high, _ = scan_bounds(raw)
        delta = program["previewSetpointV"] - start
        if "scanResolutionMV" in program:
            potentials.extend(
                (
                    low,
                    high,
                    program["previewSetpointV"],
                    program["scanStartV"],
                    program["scanLowV"],
                    program["scanHighV"],
                )
            )
        else:
            potentials.extend((low, high, low + delta, high + delta))
    if not all(limit["minPotentialV"] - 1e-12 <= v <= limit["maxPotentialV"] + 1e-12 for v in potentials):
        raise ValueError(
            f"本次电位 {min(potentials):.6g} 至 {max(potentials):.6g} V（相对参比）"
            f"超出当前保护范围 {limit['minPotentialV']:g} 至 {limit['maxPotentialV']:g} V。"
            "请检查输入标度，或在「仪器 → 测量设置」中核对实际接线与电位上下限。"
        )
    if not program["automatic"] and limit["maxCurrentA"] > float(raw["sens"]) * 9.8:
        raise ValueError(
            f"所选量程不能验证该电流限值。当前档最多能核对 {float(raw['sens']) * 9800:g} mA，"
            f"电流上限为 {limit['maxCurrentA'] * 1000:g} mA。请按预计电流选择合适的灵敏度档位。"
        )
    return limit


def scan_range_repeat(trace, native, last):
    """Match a 22.02 terminal tag only after all scheduled words and idle requests."""
    series = trace["series"]
    spec = series["spec"]
    steps = trace["steps"]
    finish = [int.from_bytes(pkt[:2], "little") for pkt, _ in native.finish]
    return (
        trace["firmware"].get("version") == "22.02"
        and trace["firmware"].get("revision") == "2022-10-11"
        and series.get("external") is True
        and spec["method"] in ("CV", "LSV", "TAFEL")
        and native.request[:2] == bytes((13, 0))
        and spec["mode"] == native.timing.mode == 14
        and spec["reads"] == native.reads
        and spec["length"] == series["received"] == native.timing.count
        and series["conversions"] == native.timing.count * native.reads
        and not series.get("window_prefix_hex")
        and not series.get("partial_hex")
        and not series.get("partial_bytes")
        and "rejected" not in series
        and series.get("last_conversion_hex") == last.hex()
        and trailer.repeated_scan_range(trace["stop"], last)
        and bool(finish)
        and all(step.get("complete") is True for step in steps)
        and [step["slot"] for step in steps[-len(finish) :]] == finish
    )


def scan_tail_predates_stop(trace, native):
    """Only classify a fully accounted pre-ESC backlog after a clean native finish.

    Queue depths locate the bytes on the host, not in firmware. They do not
    prove why the excess was generated or that the electrodes are de-energised.
    """
    stop = trace["stop"]
    tail = trailer.inspect(stop)
    series = trace["series"]
    spec = series["spec"]
    n = tail.excess
    steps = trace["steps"]
    finish = [int.from_bytes(packet[:2], "little") for packet, _ in native.finish]
    after = stop.get("after_esc")
    return (
        spec["method"] in ("CV", "LSV")
        and series.get("external") is True
        and series.get("received") == native.timing.count
        and series.get("conversions") == native.timing.count * native.reads
        and not series.get("window_prefix_hex")
        and not series.get("partial_hex")
        and not series.get("rejected")
        and stop.get("format") == 1
        and tail.marker == len(ocpt_run.MARKER)
        and not tail.interrupted
        and not tail.missing
        and n > 0
        and stop.get("before_esc") == n
        and after in ([n, n + tail.marker], [n + tail.marker, n + tail.marker])
        and stop.get("quiet_ms", 0) >= 400
        and bool(finish)
        and all(s.get("complete") is True for s in steps)
        and [s["slot"] for s in steps[-len(finish) :]] == finish
    )


def execute(
    binding, port, native, program, audit, envelope, *, trace, ready, received, cancel, progress=None
):
    """Regenerate native program and run the existing Link and collection path."""
    row = audit["inputPlan"]
    if resolve(row) != (native, program, audit) or checked(binding, row, program) != envelope:
        raise ValueError("独立样品驱动、参数或保护条件已变化")
    trace.update(
        source=binding.origin, hardwareVerified=False, envelope=envelope, closed=False, opened=False
    )
    if cancel():
        trace.update(closed=True, series=dict(state="cancelled", received=0))
        return
    if binding.origin == "sample-usb" and device_gate.blocked(port):
        raise IOError(device_gate.BLOCKED)
    with binding.open(port, row=row, envelope=envelope, trace=trace) as link:
        if type(link) is not Link or link.trace is not trace:
            raise ValueError("样品驱动必须返回独立连接的 CHI660 Link")
        fw = trace.get("firmware", {})
        if (fw.get("version"), fw.get("revision")) != ("22.02", "2022-10-11"):
            raise ValueError("样品固件版本或日期不符")
        if program.get("openCircuitCenter"):
            ratio, rows = lsv_center.measure(link)
        else:
            ratio, rows = link.read_calibration()
        trace.update(ratio=ratio, calibration=link.calibration)
        if not program.get("openCircuitCenter") and link.profile() != 0:
            raise ValueError("样品设备配置与当前 ADC 编码不符")
        trace["opened"] = True
        baseline = tuple(
            (ocpt_run._packet(k, *v), 17 if k == 1 else 3)
            for k, v in ((1, ()), (93, (0,)), (94, (0,)), (95, (0,)), (92, (1,)), (91, (1,)))
        )
        if row["tech"] == "ocp":
            sample_ocp.execute(link, native, rows, ready, received, cancel)
        elif row["tech"] == "be":
            from voltlab.acquisition import sample_be as bulk_driver

            fields = audit["operationalPlan"]["fields"]
            stages = sample_be.compile_stages(
                fields, ratio, budget=program["guardPoints"] * program["group"]
            )
            sample_be.checked(program, envelope, calibrated=stages, ratio=ratio)
            bulk_driver.execute(
                link,
                program,
                stages,
                envelope,
                rows,
                ratio,
                ready,
                received,
                cancel,
                baseline,
                sample_be.startup(stages, ratio),
            )
        elif row["tech"] == "ecn":
            from voltlab.acquisition import sample_ecn as noise_driver

            noise_driver.execute(link, native, envelope, rows, ratio, ready, received, cancel)
        elif row["tech"] == "psa":
            from voltlab.acquisition import sample_psa as stripping_driver

            stripping_driver.execute(
                link, native, program, envelope, rows, ratio, ready, received, cancel, baseline
            )
        elif row["tech"] in sample_current.METHODS:
            current_driver.execute(
                link, native, program, envelope, rows, ratio, ready, received, cancel, baseline
            )
        elif row["tech"] in sample_impedance.METHODS:
            impedance_driver.execute(
                link, native, program, envelope, rows, ratio, ready, received, cancel, progress
            )
        else:
            _execute_adc(
                link,
                trace,
                program,
                audit,
                envelope,
                rows,
                ratio,
                ready,
                received,
                cancel,
                baseline,
                progress,
            )
    if trace.get("closed") is not True:
        raise IOError("样品连接关闭未确认")


def host_end(program):
    if program.get("control") in sample_pulse.CONTROLS or program.get("control") == sample_linear.CONTROL:
        return program["hostEnd"]
    return program.get("control") not in ("potential-steps", sample_ssf.CONTROL)


def external_setup(native, method):
    setup = native.setup
    sine = method.lower() in sample_pulse.WAVES
    pair = method in ("CV", "LSV") and is_paired_sweep(native.timing.mode)
    if method == "STEP":
        sample_steps.step_levels.check_pair(native)
    at = (
        sample_steps.step_levels.switch_index(setup)
        if method == "STEP"
        else 21
        if method == "FTACV"
        else 18
        if method == "HMV" or pair
        else 19
        if sine or method in ("DNPV", "SSF") or method.lower() in sample_pulse.TIMED
        else 17
    )
    if (
        int.from_bytes(setup[16][0][:2], "little") != 34
        or int.from_bytes(setup[at][0][:2], "little") != 6
        or sine
        and [p[0] for p, _ in setup[17:19]] != [74, 67]
        or at == 18
        and setup[17] != ((ocpt_run._packet(9, 1, 1), 5) if pair else (hmv_scan.RDE_ZERO_HEADER, 0))
        or at == 21
        and setup[19:21] != setup[9:11]
        or at == 19
        and not sine
        and method != "STEP"
        and method.lower() not in sample_pulse.TIMED
        and setup[17:19] != setup[9:11]
        or method.lower() in sample_pulse.TIMED
        and [p[0] for p, _ in setup[17:19]] != [3, 4]
    ):
        raise ValueError("外接选择位置不一致")
    # A 1 ms host yield before and after the external switch.
    previous, wait = setup[at - 1]
    return (*setup[: at - 1], (previous, wait + 1), (ocpt_run._packet(2), 18), *setup[at:])


def _execute_adc(
    link, trace, program, audit, envelope, rows, ratio, ready, received, cancel, baseline, progress
):
    # The sample plan hashes are for the nominal ratio, not authority to
    # reuse a DAC word from another device. Bind only after calibration.
    if program.get("openCircuitCenter"):
        if cancel():
            trace["series"]["state"] = "cancelled"
            return
        native, _ = lsv_center.compile_sweep(audit["operationalPlan"], program, trace, envelope)
    else:
        native = adc(audit["operationalPlan"], ratio=ratio)
    wave = None
    if isinstance(native, sine.Scan):
        wave = sine.bound_wave(native, trace["calibration"], envelope)
    elif isinstance(native, ft_scan.Scan):
        wave = ft_scan.bound_wave(native, trace["calibration"], envelope)
    if isinstance(native, hmv_scan.Scan):
        lo, hi = native.bounds()
        if (
            not native.zero
            or trace.get("sample_profile", {}).get("rde_disconnected") is not True
            or lo < envelope["minPotentialV"]
            or hi > envelope["maxPotentialV"]
        ):
            raise ValueError("HMV 未确认 RDE 空置、零转速表或标定后的电位范围")
    if program["method"].lower() in sample_steps.METHODS:
        levels = sample_steps.applied(native, audit["operationalPlan"], ratio, envelope)
        if levels:
            trace["step_levels"] = levels
    if program["method"] in ("CV", "LSV"):
        levels = step_levels.sweep_levels(native, ratio, envelope)
        if levels:
            trace["scan_levels"] = levels
    target = setpoint(native, program["method"], ratio)
    trace["digital_setpoint_V"] = target
    trace["applied_request_sha256"] = sha256(native.request).hexdigest()
    trace["applied_setup_sha256"] = sha256(b"".join(p for p, _ in native.setup)).hexdigest()
    if not envelope["minPotentialV"] <= target <= envelope["maxPotentialV"]:
        raise ValueError("编码后的电位超出保护窗口，未启用输出")
    if program.get("quietSeconds"):
        hold = quiet_setpoint(native, program["method"], ratio)
        trace["quiet_setpoint_V"] = hold
        if not envelope["minPotentialV"] <= hold <= envelope["maxPotentialV"]:
            raise ValueError("静置数字电位超出保护窗口，未启用输出")
    coeff = next(r for r in rows if r["channel"] == 1 and r["span"] == 10.0)
    spec = channel(native, audit, coeff, auxiliary=auxiliary_calibration(program, rows))
    series = trace["series"] = dict(
        spec=asdict(spec),
        arithmetic=_arithmetic(audit),
        load="sample",
        external=True,
        received=0,
        state="initializing",
        request_hex=native.request.hex(),
        partial_hex="",
    )
    control = ready(spec)
    pause = (
        control
        if isinstance(control, continuous_pause.Control)
        and continuous_pause.available(spec, audit["operationalPlan"]["fields"])
        else None
    )
    if pause:
        control = pause.reverse
    reverse = control if spec.method == "CV" and isinstance(control, cv_reverse.Control) else None
    setup = external_setup(native, program["method"])
    launched = done = monitor_filter_pending = False
    trace["exit_sequence"] = "pending"
    series["state"] = "initializing"

    try:
        for pkt, ms in (*baseline, *setup):
            if cancel():
                break
            if wave is not None and pkt == sine.QUERY:
                from voltlab.acquisition.sample_sine import install

                if not install(link, native, wave, cancel):
                    break
            elif wave is not None and pkt == sine.PROFILE:
                if link.profile() != 0:
                    raise IOError("交流扫描时仪器配置变化，未启动采集")
            elif isinstance(native, hmv_scan.Scan) and pkt == hmv_scan.RDE_ZERO_HEADER:
                series.update(
                    internal=False, rde_disconnected=True, startup_check=trace["connection_check"]
                )
                ack = link.request(pkt, table=native.wave.table, size=1, timeout=1.0, wait_ms=ms)
                trace["rotation"] = dict(
                    bytes=len(native.wave.table),
                    sha256=sha256(native.wave.table).hexdigest(),
                    reply=ack.hex(),
                )
                if ack != bytes([RDE_ZERO_EXTERNAL_ACK]):
                    raise IOError("HMV 零转速表未确认，未开始扫描")
            elif pkt == CHECK:
                if not settle_before_check(setup, series, cancel):
                    break
                raw = link.request(pkt, size=4, timeout=0.55)
                series["startup_raw_hex"] = raw.hex()
                check = reading(raw, coeff)
                check.update(
                    target_V=target,
                    tolerance_V=envelope["startupToleranceV"],
                    passed=abs(check["potential_V"] - target) <= envelope["startupToleranceV"],
                )
                trace["connection_check"] = check
                if (
                    not check["passed"]
                    or not envelope["minPotentialV"] <= check["potential_V"] <= envelope["maxPotentialV"]
                ):
                    raise IOError("样品启动电位核对失败")
            else:
                if ms >= 100 and int.from_bytes(pkt[:2], "little") == 46:
                    # Remain responsive during high-gain settling. The external
                    # switch is downstream of this delay and is never advanced.
                    link.request(pkt)
                    until = perf_counter() + ms / 1000
                    series["filter_wait_ms"] = ms
                    series["state"] = "settling"
                    while (remaining := until - perf_counter()) > 0 and not cancel():
                        sleep(min(remaining, 0.025))
                    series["state"] = "initializing"
                    if cancel():
                        break
                else:
                    link.request(pkt, wait_ms=ms)
                if monitor_filter_pending:
                    if not quiet.monitor(
                        link, spec, program["quietSeconds"], envelope["maxCurrentA"], cancel, progress
                    ):
                        # The native user-cancel branch yields before idle.
                        # A protection trip raises immediately instead.
                        sleep(0.1)
                        break
                monitor_filter_pending = bool(program.get("quietSeconds")) and pkt == quiet.AUX_ZERO
        else:
            if not cancel():
                link.request(native.request, stream=True)
                launched = True
                series["state"] = "receiving"
                if program.get("method") == "TAFEL" and native.turnaround:
                    leg = replace(spec, length=spec.length // 2)
                    origin = perf_counter()
                    limit = envelope["maxCurrentA"]
                    if collect_windows(link, leg, received, cancel, limit, origin=origin):
                        launched = False
                        ocpt_run._stop(link)
                        if linear_driver.reverse(link, native, spec, limit, cancel, progress):
                            launched = True
                            done = collect_windows(
                                link, leg, received, cancel, limit, offset=leg.length, origin=origin
                            )
                elif isinstance(native, sine.Scan) and native.feedback:
                    from voltlab.acquisition import sample_sine

                    from .sine_range import Ranger

                    ranger = Ranger(native, spec, envelope["maxCurrentA"])
                    done = sample_sine.collect(link, ranger, received, cancel)
                elif program.get("control") == sample_ssf.CONTROL:
                    done = sample_ssf.collect(link, spec, received, cancel, envelope["maxCurrentA"])
                elif program.get("control") in sample_pulse.CONTROLS:
                    done = sample_pulse.collect(link, spec, received, cancel, envelope["maxCurrentA"])
                else:
                    done = collect_windows(
                        link,
                        spec,
                        received,
                        cancel,
                        envelope["maxCurrentA"],
                        program["chargeLimitC"],
                        reverse=reverse,
                        pause=pause,
                    )
    except Exception as exc:
        # Preserve the original trip even if draining the port or the fresh
        # idle handshake fails in the finally block.
        series["failure"] = dict(stage=series["state"], message=str(exc) or type(exc).__name__)
        series["state"] = "interrupted"
        raise
    finally:
        if link.aligned:
            if launched:
                # DNPV is host-terminated even at full count. Other pulse scans
                # and potential steps use ESC only on interrupted reception.
                abort = not done or host_end(program)
                if pause and pause.held:
                    ocpt_run._stop(link, abort=True, paused_after=pause.events[-1]["after"])
                else:
                    ocpt_run._stop(link, abort=abort)
                receipt = trailer.inspect_sample(trace, before_finish=True)
                extended = done and ft_scan.extended_boundary(native, trace, receipt)
                silent = pause and pause.held and trailer.silent_pause(trace, receipt)
                if silent:
                    link.check_paused_link(after=False)
                elif not extended and receipt.marker != (len(ocpt_run.MARKER) if abort else 0):
                    raise IOError("样品停止标记未确认")
            # A valid marker permits the native idle exchange even if
            # residual bytes require a failed/incomplete record.
            for pkt, ms in native.finish:
                link.request(pkt, wait_ms=ms)
            if launched and pause and pause.held:
                if silent:
                    link.check_paused_link(after=True)
                trailer.inspect_sample(trace)
            if launched and extended:
                if not link.aligned or not ft_scan.idle_confirmed(native, trace):
                    raise IOError("FTACV 停止后独立回显未确认")
                if native.grid.segments == 2:
                    series["state"] = "review"
                    trace["exit_sequence"] = "sent"
                    raise IOError(
                        "FTACV 往返多收到一个原码字，转折位置未确认。已退出，序列停止，未移动或补入任何采样点"
                    )
            elif (
                launched
                and receipt.excess
                and done
                and link.aligned
                and scan_range_repeat(trace, native, bytes.fromhex(series.get("last_conversion_hex", "")))
            ):
                series["post_stop_range"] = receipt.tail[0]
            elif launched and receipt.excess:
                series["state"] = "review"
                if done and link.aligned and scan_tail_predates_stop(trace, native):
                    # All finish requests succeeded. Never append residual words,
                    # report this run as complete, or let the queue advance.
                    trace["exit_sequence"] = "sent"
                    raise IOError(
                        f"停止指令前接收队列已有 {receipt.excess} 个额外字节，未计入曲线。"
                        "退出指令已发送，记录不完整，序列已停止"
                    )
                raise IOError("样品停止收尾有未核实余码，保留联锁")
            if "tafel_turn" in series:
                if not trailer.tafel_segment(trace, native):
                    raise IOError("首段停止或转折回显未确认")
                if done and "post_stop_range" not in series and not trailer.tafel_boundary(trace["stop"]):
                    raise IOError("返程退出未确认")
            trace["exit_sequence"] = "sent"
    series["state"] = "complete" if done else "cancelled"
