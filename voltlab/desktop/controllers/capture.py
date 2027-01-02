"""VLRX input selection, acquisition and handing the durable channels to the curve library."""

import os
from uuid import uuid4

from voltlab.acquisition import device_gate, dummy, noise_input, station, we1_check
from voltlab.acquisition.decoders.pulse_adc import GROUPS
from voltlab.acquisition.link660 import candidates
from voltlab.acquisition.ocpt_run import FILTER
from voltlab.acquisition.source import Source
from voltlab.acquisition.spot import isolated_spot
from voltlab.data.reference import reference
from voltlab.desktop import dialogs
from voltlab.desktop.controllers import bench_methods, trials
from voltlab.experiments import bench_impedance, we1_plan
from voltlab.reporting.appearance import preferences
from voltlab.workflow import coulometry, diagnostics, fourier, pulse_review
from voltlab.workflow.incoming import can_find_peaks, offline_profile, profile
from voltlab.workflow.instrument import InstrumentStream
from voltlab.workflow.sample_live import SampleStream
from voltlab.workflow.streaming import Stream
from voltlab.workflow.we1_live import We1Stream

DEVICE_STREAMS = (InstrumentStream, We1Stream, SampleStream)
DEVICE_COMMANDS = {
    "deviceQueueAdvance",
    "instrumentStart",
    "instrumentPlanStart",
    "instrumentWe1Start",
    "instrumentWe1PlanStart",
    "instrumentWe1Recover",
    "instrumentSpot",
    "instrumentOffsets",
    "instrumentSensitivity",
    "instrumentCalibration",
    "probe",
    "connectInstrument",
}

# A sequence keeps ownership between its individual records (including a
# manual wait). A separate acquisition, probe or playback must not replace
# the session before the sequence advances or is explicitly stopped.
SEQUENCE_CONFLICTS = DEVICE_COMMANDS | {
    "instrumentPlanReview",
    "instrumentWe1PlanReview",
    "instrumentInfo",
    "ports",
    "captureInspect",
    "captureStart",
    "begin",
    "watch",
}


def check_sequence(api, command):
    if command in DEVICE_COMMANDS - {
        "instrumentPlanStart",
        "deviceQueueAdvance",
        "probe",
        "connectInstrument",
        "instrumentCalibration",
    }:
        profile = getattr(getattr(api._capture, "sample_binding", None), "profile", None)
        if getattr(profile, "noise_wiring", "none") != "none":
            raise ValueError("当前已选择 ECN 专用接线，请先核对实际接线与本机工作站设置")
    # Only the current device queue may ask its own advance handler to check
    # the step-specific permit. All other active queue types keep their lock.
    if command == "deviceQueueAdvance" and (api._batch.group or {}).get("deviceQueue"):
        return
    if command in SEQUENCE_CONFLICTS:
        api._batch.ensure_idle()


# Until the last poll, the browser uses provisional row numbers for incoming
# channels. Leaving the actual library unchanged makes even a zero-point abort safe.
MUTATIONS = {
    "deviceQueueReview",
    "deviceQueueConfirm",
    "instrumentPlanReview",
    "instrumentWe1PlanReview",
    *DEVICE_COMMANDS,
    "captureInspect",
    "captureStart",
    "examples",
    "open",
    "retrieve",
    "receiveTest",
    "clear",
    "restore",
    "importRecord",
    "importWe1Records",
    "chooseRecordFolder",
    "readRecordFolder",
    "begin",
    "batchNext",
    "trialNext",
    "trialReview",
    "batchResume",
    "watch",
    "tick",
    "cvAdd",
    "eisGenerate",
}


class Workspace:
    def __init__(self):
        self.sequence_slot = None  # trusted host callback, never provided by a JS payload
        self.station = None
        self.session_binding = None
        self.verified_usb = None
        self.configuring = False
        self.sample_binding = None  # host-only; never populated by a browser payload
        self.plan_offer = None
        self.we1_review = None
        self.token = None
        self.instrument = False
        self.source = None
        self.pending = False
        self.ids = []

    def check(self, command):
        if self.configuring and command in MUTATIONS:
            raise ValueError("请先完成本机工作站设置")
        if command in MUTATIONS:
            if command not in ("instrumentWe1PlanStart", "instrumentPlanStart"):
                self.we1_review = None
            if command != "instrumentPlanStart":
                self.plan_offer = None
        if self.pending and command in MUTATIONS:
            raise ValueError("请先停止 USB 采集" if self.instrument else "请先结束离线接收")

    def publish(self, api, items, channel, options):
        if self.pending:
            self.ids = api._add(items)[1] if items else []
            source = "device" if self.instrument else "offline"
            api._session_received.update((i, source) for i in self.ids)
            self.pending = False
        return dict(files=api._list(), ids=self.ids[channel : channel + 1], options=options)


def inspect(api, _cmd, p):
    work = api._capture
    if p["source"] == "file":
        path = dialogs.open_file("VoltLab 离线接收 (*.vlrx)")
        if not path:
            return None
        source = Source(path)
    else:
        source = trials.create(p["source"], p.get("row"))
    work.source, work.token = source, uuid4().hex
    info = source.items[0][0].metadata
    stage_note = ""
    if "分段时序" in info:
        stage_note = f"按本次时序试读。模拟电路为 R 与串联 RC 并联，R = {info['模拟电阻 / Ω']:g} Ω，RC = {info['模拟时间常数 / s']:g} s。静置不记点。"
        if "时序说明" in info:
            stage_note += info["时序说明"] + "。"
        if source.method == "CA":
            stage_note += "只模拟主通道。"
    return dict(
        **({"stageNote": stage_note} if stage_note else {}),
        **(
            {"trialNote": source.note}
            if getattr(source, "note", None) and not getattr(source, "phased", False)
            else {}
        ),
        **(
            {"phaseNote": source.note, "lengths": source.lengths}
            if getattr(source, "phased", False)
            else {}
        ),
        token=work.token,
        file=source.path is not None,
        title=source.title,
        origin=source.origin,
        method=source.method,
        planned=source.planned,
        channels=[
            dict(
                label=name.metadata.get("通道", ""),
                kind=data[0],
                peaks=can_find_peaks((name, data)),
                **({"pulseMode": mode} if (mode := pulse_review.available(name, data[0])) else {}),
                **({"net": True} if "净电量 / C" in (name.source or {}) else {}),
                **({"fourier": details} if (details := fourier.available((name, data))) else {}),
            )
            for name, data in source.items
        ],
    )


def bench_info(api, _cmd, p):
    location = (p or {}).get("target", "local")
    if location not in ("local", "remote"):
        raise ValueError("请选择本机 USB 或远程验收")
    api._capture.station = None
    report = None
    if location == "remote":
        remote = None
        issue = ""
        try:
            remote = station.configured()
            if remote is None:
                raise ValueError("尚未配置远程验收入口")
            remote.check()
            api._capture.station = remote
        except (OSError, ValueError) as exc:
            issue = str(exc)
        report = dict(
            port=remote.port if remote else None, available=api._capture.station is not None, issue=issue
        )
    elif os.environ.get("VOLTLAB_STATION"):
        # Merely opening the local USB screen must not parse a private
        # station profile, resolve a remote host, or start SSH.
        report = dict(port=None, available=False, issue="选择远程验收后检查连接")
    ports = candidates()
    return dict(
        ports=ports,
        blockedPorts=[p for p in ports if device_gate.blocked(p)],
        intervals=sorted(FILTER),
        noiseCurrent=dict(intervals=noise_input.INTERVALS, durations=noise_input.DURATIONS),
        target="本机 USB",
        internal=dict(
            levels=dummy.LEVELS,
            loadTests=list(dummy.resistor.PROGRAMS),
            widths=dummy.SPANS,
            rates=dummy.RATES,
            sweeps=dummy.SWEEPS,
            steps=dummy.STEP_MV,
            fourier=dict(
                total=dummy.ft_resistor.TOTAL,
                rates=dummy.ft_resistor.RATES,
                widths=dummy.ft_resistor.WIDTHS,
                amplitude=dummy.ft_resistor.AMPLITUDE_MV,
            ),
            ssf=dict(
                intervals=dummy.sweep_step.INTERVALS_MS,
                rates=dummy.sweep_step.RATES,
                increments=dummy.sweep_step.INCREMENTS,
                maxPairs=dummy.sweep_step.MAX_PAIRS,
                maxMv=dummy.sweep_step.MAX_MV,
                maxMs=dummy.sweep_step.MAX_MS,
                maxPoints=dummy.sweep_step.MAX_POINTS,
            ),
            ipad=dict(
                minMs=dummy.integrated.MINIMUM_MS,
                maxMv=dummy.integrated.MAX_MV,
                maxCycles=dummy.integrated.MAX_CYCLES,
                maxScanMs=dummy.integrated.MAX_SCAN_MS,
                maxMs=dummy.integrated.MAX_MS,
            ),
            stepProgram=dict(
                intervals=dummy.multistep.INTERVALS_MS,
                maxSteps=dummy.multistep.MAX_STEPS,
                maxMv=dummy.multistep.MAX_MV,
                maxCycles=dummy.multistep.MAX_CYCLES,
                maxPoints=dummy.multistep.MAX_POINTS,
                maxMs=dummy.multistep.MAX_MS,
            ),
            holds=dummy.HOLD_MS,
            pulses=dummy.pulses.PERIODS,
            pulseWidths=dummy.pulses.LIMITS,
            timed=list(dummy.amperometric.MEASURED),
            phaseWidths=dummy.amperometric.WIDTHS,
            phaseMs=dummy.amperometric.HOLD_MS,
            cycleCounts=dummy.amperometric.REPEATS,
            alternating=list(dummy.alternating.WAVE_COUNTS),
            frequencies=list(dummy.alternating.AVERAGES),
            spectral=dummy.spectral.METHODS,
            bands=[
                dict(
                    low=s.low,
                    high=s.high,
                    density=s.density,
                    points=s.count,
                    first=s.tones[0].frequency,
                    last=s.tones[-1].frequency,
                    estimate=round(
                        sum(t.cycles / t.synthesized + 0.33 if t.integrated else 2 for t in s.tones)
                    ),
                )
                for s in (dummy.frequency.Sweep(*band) for band in dummy.frequency.BANDS)
            ],
            probeFrequencies=list(dummy.spectral.CLOCKS),
            probeSteps=dummy.spectral.STEPS,
            probeCounts=dummy.spectral.REPEATS,
            channels={k: GROUPS[k] for k in ("SWV", "DPA", "DDPA", *dummy.alternating.WAVE_COUNTS)}
            | dict.fromkeys(dummy.spectral.METHODS, dummy.spectral.LABELS),
        ),
        remote=report,
    )


def _idle(api):
    if api._watch is not None:
        raise ValueError("请先停止目录监测")
    if api._session and api._session.thread.is_alive():
        raise ValueError("请先结束回放")


def start(api, _cmd, p):
    _idle(api)
    work = api._capture
    source = work.source
    if not source or work.token != p.get("token"):
        raise ValueError("来源已变化，请重新选择离线接收文件")
    return _start_record(api, stream(source, p))


def stream(source, p, *, tags=None):
    """Build a recording from a checked input without starting its writer."""
    channel = p["channel"]
    if type(channel) is not int or not 0 <= channel < len(source.items):
        raise ValueError("请选择有效的显示通道")
    options = p["options"]
    item = source.items[channel]
    mode = p.get("mode", "raw")
    supported = coulometry.modes(source.method, item[1][0])
    if item[1][0] == "Z":
        supported = (*supported, "bode", "phase", "negative")
    if pulse_mode := pulse_review.available(item[0], item[1][0]):
        supported = (*supported, pulse_mode)
    if "净电量 / C" in (item[0].source or {}):
        supported = (*supported, "netCharge")
    details = fourier.available(item)
    if details:
        supported = (*supported, "fourier")
    if mode not in ("raw", "autopeak", *supported) or (mode == "autopeak" and not can_find_peaks(item)):
        raise ValueError("此通道不支持所选的分析方式")
    # A new stream has its own original electrode scale and current convention.
    # Never inherit a previous sample's correction, interval, fitted curve or labels.
    phased = getattr(source, "phased", False)
    auto = p.get("followPhase", False)
    if type(auto) is not bool or (auto and (not phased or mode != "raw")):
        raise ValueError("只有分时试读的原始曲线可跟随阶段")
    has_potential = phased or item[1][0] in ("E", "V", "ZE")
    settings, offset = offline_profile(source, options, has_potential=has_potential)
    if source.design:
        settings["conditionsFrom"] = source.design
        if source.method == "BE" and item[0].metadata.get("电解阶段") == "正式电解":
            settings["reviewRatio"] = str(source.design["fields"]["ratio"])
    settings.update(mode=mode, paper=preferences(options.get("paper", {})))
    if "分段时序" in (item[0].metadata or {}):
        fraction = str(options.get("stageTail", "20"))
        if fraction not in ("10", "20", "50", "100"):
            raise ValueError("请选择分段末尾的取样比例")
        settings["stageTail"] = fraction
    if mode == "fourier":
        view = p.get("ftView", "h1")
        if view not in fourier.views(details["bands"]):
            raise ValueError("本次采样不能分辨所选谐波")
        settings["ftView"] = view
        settings["ftMethod"] = fourier.estimator(p.get("ftMethod", "fft"), view, details["points"])
    if has_potential and not phased:
        settings["shift"] = "" if offset is None else str(offset)
    if tags:
        settings.update(tags)
    return Stream(
        source,
        settings,
        channel=channel,
        seconds=p["seconds"],
        follow=p.get("follow", False),
        idle=p.get("idle", 0),
        follow_phase=auto,
    )


def _start_record(api, run):
    work = api._capture
    channel = run.channel
    offset = len(api._items)
    files = api._list() + api._list(run.source.items)
    if work.sequence_slot is not None:
        work.sequence_slot[1](run)
    api._attach_session(run)
    api._chart = api._editor = api._bounds = None
    api._stage_sheet = api._current_stages = None
    work.pending, work.source, work.token = True, None, None
    work.plan_offer = None
    work.we1_review = None
    work.ids = []
    work.instrument = isinstance(run, DEVICE_STREAMS)
    return dict(
        record=run.path.name,
        files=files,
        ids=[offset + channel],
        channels=[
            dict(index=j, label=(name.metadata or {}).get("通道") or str(name))
            for j, (name, _) in enumerate(run.source.items)
            if run.can_switch(channel, j)
        ],
        options=run.settings,
        offset=offset,
    )


# The current device entry is for explicit bench checks only. Do not silently
# ignore a future sample program, cutoff or queue row and then start a
# different check under that caller's assumed method.
BENCH_START_FIELDS = frozenset(
    {
        "target",
        "port",
        "confirmed",
        "interval",
        "points",
        "internal",
        "noiseCurrent",
        "channel",
        "options",
        "plotMode",
        "ftView",
        "ftMethod",
    }
)


def bench(api, cmd, p, *, plan_context=None):
    _idle(api)
    if cmd == "instrumentStart" and (not isinstance(p, dict) or p.keys() - BENCH_START_FIELDS):
        raise ValueError("工作站台架检查包含未支持的参数；当前不接收真实样品方案或样品截止条件")
    location = p.get("target", "local")
    remote = api._capture.station if location == "remote" else None
    if location != "local" and not remote:
        raise ValueError("请点重新检测，确认要使用的实验电脑")
    ports = [remote.port] if remote else candidates()
    if p.get("confirmed") is not True or p.get("port") not in ports:
        raise ValueError("请确认仪器空闲、电极夹已脱离电解池并核对端口")
    if remote is None and device_gate.blocked(p["port"]):
        raise IOError(device_gate.BLOCKED)
    if cmd == "instrumentCalibration":
        if set(p) - {"target", "port", "confirmed"}:
            raise ValueError("读取标定不接受写入、波形或采集参数")
        return diagnostics.calibration_report(p["port"], confirmed=p["confirmed"], remote=remote)
    if cmd in ("instrumentOffsets", "instrumentSensitivity"):
        if set(p) - {"target", "port", "confirmed"}:
            raise ValueError("自检不接受实验波形或采集参数")
        return diagnostics.zero_report(
            p["port"], confirmed=p["confirmed"], remote=remote, low_pair=cmd == "instrumentSensitivity"
        )
    internal = p.get("internal")
    noise = noise_input.resolve(
        p.get("noiseCurrent", False), internal, p.get("interval"), p.get("points")
    )
    if noise and (
        cmd != "instrumentStart"
        or set(p) - {"target", "port", "confirmed", "options", "interval", "points", "noiseCurrent"}
    ):
        raise ValueError("ECN 电流检查只接受采样间隔和点数")
    if internal is not None:
        if cmd == "instrumentSpot":
            raise ValueError("单次读数只用于开路输入")
        bench_methods.require_resistor(internal)
        dummy.resolve(internal, p.get("interval"), p.get("points"))
    if cmd == "instrumentSpot":
        trace = {}
        try:
            driver = remote.spot if remote else isolated_spot
            return driver(p["port"], confirmed=True, trace=trace)
        except (OSError, RuntimeError, ValueError) as exc:
            if trace.get("exit_sequence") == "pending":
                raise ValueError(f"{exc}。退出未确认，请保持断开并现场核实仪器状态") from exc
            raise
    options = p["options"]
    if noise:
        settings = dict(
            mode="raw",
            area="",
            currentSign="record",
            limit=100,
            paper=preferences(options.get("paper", {})),
        )
    elif internal is not None:
        settings = profile(dict(options, area="", basis="raw", currentSign="record"), has_potential=False)
        settings.pop("ref", None)
        mode = p.get("plotMode", "raw")
        allowed = (
            ("raw", "bode", "phase", "negative")
            if internal["method"] == "IMP"
            else ("raw", "fourier")
            if internal["method"] == "FTACV"
            else ("raw", pulse_review.MODES[internal["method"]])
            if internal["method"] in pulse_review.MODES
            else ("raw", *coulometry.modes(internal["method"]))
        )
        if mode not in allowed:
            raise ValueError("请核对所选方法的实时图")
        settings.update(mode=mode, paper=preferences(options.get("paper", {})), shift="")
        if mode == "fourier":
            view = p.get("ftView", "all")
            if view not in fourier.views(6):
                raise ValueError("请核对 FTACV 实时图")
            settings["ftView"] = view
            settings["ftMethod"] = fourier.estimator(
                p.get("ftMethod", "fft"), view, internal["period_points"]
            )
    elif plan_context is not None:
        # The physical input is detached: keep the original volts, never
        # invent a sample/reference. OCPT thresholds are display-only checks.
        settings = dict(
            mode="raw",
            basis="original",
            currentSign="record",
            area="",
            shift="",
            limit=100,
            paper=preferences(options.get("paper", {})),
            conditionsFrom=plan_context["row"],
        )
    else:
        settings = profile(dict(options, basis="raw", currentSign="record"))
        settings.update(
            mode="raw", paper=preferences(options.get("paper", {})), shift=str(reference(settings["ref"]))
        )
    if api._capture.sequence_slot is not None:
        settings["deviceSequence"] = api._capture.sequence_slot[0]
    if plan_context is not None:
        settings["plannedDeviceCheck"] = plan_context
    return _start_record(
        api,
        InstrumentStream(
            port=p["port"],
            confirmed=True,
            interval=p.get("interval"),
            points=p.get("points"),
            internal=internal,
            noise_current=bool(noise),
            channel=p.get("channel", 0),
            settings=settings,
            driver=remote.acquire if remote else None,
            remote=remote is not None,
        ),
    )


def we1(api, _cmd, p, *, plan_context=None):
    _idle(api)
    if not isinstance(p, dict) or set(p) - {
        "target",
        "port",
        "we1Connected",
        "method",
        "reverse",
        "cpSegments",
        "rdeDisconnected",
        "options",
    }:
        raise ValueError("WE1 台架只运行已核对的固定参数")
    config = we1_check.selection(
        p.get("method"),
        reverse=p.get("reverse", False),
        cp_segments=p.get("cpSegments", 2),
        rde_disconnected=p.get("rdeDisconnected", False),
    )
    return _start_we1(api, p, config, plan_context=plan_context)


def _resolve_we1_plan(row):
    # Reuse the complete existing editor validation and exact native mapping.
    # This is a separate impedance backend, not a single-channel WE1 record.
    if isinstance(row, dict) and row.get("tech") in ("eis", "impe", "impt"):
        return bench_impedance.resolve_external(row)
    return we1_plan.resolve(row)


def review_we1(api, _cmd, p):
    """No enumeration, SSH or port access when reviewing an editor row."""
    api._capture.we1_review = None
    _idle(api)
    if api._history_of is not None:
        raise ValueError("请在采集窗口核对 WE1 方案")
    if type(p) is not dict or p.keys() != {"row"}:
        raise ValueError("请复核一条 WE1 实验方案")
    _, review = _resolve_we1_plan(p["row"])
    token = uuid4().hex
    api._capture.we1_review = token, we1_plan.fingerprint(review)
    return dict(review, token=token, scope="external-we1-only")


def start_we1_plan(api, _cmd, p, *, plan_context=None):
    saved, api._capture.we1_review = api._capture.we1_review, None
    _idle(api)
    if (
        type(p) is not dict
        or p.keys() - {"row", "token", "port", "we1Connected", "options", "target", "acceptVariableEndpoint", "acceptNativeFrequencyGrid"}
        or p.get("target") != "local"
        or p.get("we1Connected") is not True
        or not saved
        or p.get("token") != saved[0]
    ):
        raise ValueError("请重新核对 WE1 方案、本机 USB 和无源模拟电解池接线")
    config, review = _resolve_we1_plan(p.get("row"))
    if p.get("acceptVariableEndpoint", False) is not (review["method"] in ("BE", "IMPT") or review.get("ending") == "host-it-charge-or-time"):
        raise ValueError("请明确核对可变截止与台架保护界限")
    if we1_plan.fingerprint(review) != saved[1]:
        raise ValueError("实验条件已更改，请重新核对 WE1 方案")
    if p.get("acceptNativeFrequencyGrid", False) is not (review["method"] == "IMP"):
        raise ValueError("请明确接受实际原厂频率格")
    if "impedanceProgram" in review:
        return _start_we1_impedance(api, p, config, review, plan_context=plan_context)
    return _start_we1(api, p, config, design=review["inputPlan"], plan_context=plan_context)


def start_passive(api, p, context):
    _idle(api)
    if (p.get("confirmed") is not True or p.get("scope") != "external-we1-only"
            or p.get("port") not in candidates() or api._capture.sequence_slot is not None):
        raise ValueError("仅支持本机已核对的原 WE1 无源模拟电解池单项采集")
    if device_gate.blocked(p["port"]):
        raise IOError(device_gate.BLOCKED)
    cfg = context["program"]
    settings = dict(mode="raw", basis="original", currentSign="record", area="", shift="",
                    limit=100, paper=preferences(p["paper"]),
                    plannedDeviceCheck=context, conditionsFrom=context["row"])
    return _start_record(api, InstrumentStream(
        port=p["port"], confirmed=True, interval=cfg["interval"],
        points=cfg["points"], settings=settings, internal=cfg["externalProgram"],
        external_we1_program=True,
    ))


def _start_we1_impedance(api, p, config, review, *, plan_context=None):
    from voltlab.experiments.operating_plan import compile_operating_plan

    if (p.get("target") != "local" or p.get("we1Connected") is not True
            or p.get("port") not in candidates()):
        raise ValueError("仅支持本机已核对的原 WE1 无源模拟电解池")
    if device_gate.blocked(p["port"]):
        raise IOError(device_gate.BLOCKED)
    options = p.get("options", {})
    if not isinstance(options, dict) or options.keys() - {"paper"}:
        raise ValueError("WE1 阻抗不使用样品参比、面积或内阻修正")
    # Direct backend callers retain the same immutable design audit.
    row = review["inputPlan"]
    program = bench_impedance.review_program(review)
    if plan_context is None:
        plan_context = dict(row=row, raw=review["rawFields"], program=program,
                            scope="external-we1-only", coordinateAudit=compile_operating_plan(row),
                            **{k: review[k] for k in ("nominalPoints", "frequencyHz", "synthesizedHz", "ending",
                                                      "endpointGuardPoints", "endpointGuardSeconds", "durationSeconds",
                                                      "spacingSeconds") if k in review})
    elif (plan_context.get("program") != program or
          plan_context.get("coordinateAudit", {}).get("operationalPlan") != row):
        raise ValueError("本机阻抗方案与外层审核不符")
    settings = dict(mode="raw", basis="original", currentSign="record", area="", shift="",
                    limit=100, paper=preferences(options.get("paper", {})),
                    plannedDeviceCheck=plan_context, conditionsFrom=plan_context["row"])
    if api._capture.sequence_slot is not None:
        settings["deviceSequence"] = api._capture.sequence_slot[0]
    return _start_record(api, InstrumentStream(
        port=p["port"], confirmed=True, interval=review["intervalS"],
        points=review["samples"], settings=settings, internal=config,
        external_we1_impedance=True,
    ))


def _start_we1(api, p, config, *, design=None, plan_context=None):
    location = p.get("target", "local")
    remote = api._capture.station if location == "remote" else None
    if location != "local" and remote is None:
        raise ValueError("请重新检测要使用的实验电脑")
    if p.get("we1Connected") is not True or p.get("port") not in (
        [remote.port] if remote else candidates()
    ):
        raise ValueError("请核对端口，确保仪器空闲且只接 WE1 模拟电解池")
    if remote is None and device_gate.blocked(p["port"]):
        raise IOError(device_gate.BLOCKED)
    options = p.get("options", {})
    if not isinstance(options, dict) or options.keys() - {"paper"}:
        raise ValueError("WE1 不使用样品参比、面积或内阻修正")
    settings = dict(mode="raw", recipe=[], paper=preferences(options.get("paper", {})))
    if api._capture.sequence_slot is not None:
        settings["deviceSequence"] = api._capture.sequence_slot[0]
    if plan_context is not None:
        settings["plannedDeviceCheck"] = plan_context
    return _start_record(
        api,
        We1Stream(
            port=p["port"],
            config=config,
            confirmed=True,
            settings=settings,
            driver=remote.acquire_we1 if remote else None,
            design=design,
        ),
    )


def we1_recover(api, _cmd, p):
    _idle(api)
    if (
        type(p) is not dict
        or set(p) != {"port", "powerCycled", "we1Connected"}
        or p["powerCycled"] is not True
        or p["we1Connected"] is not True
        or p["port"] not in candidates()
        or not device_gate.blocked(p["port"])
    ):
        raise ValueError("请现场重启工作站，并核对当前只接 WE1 模拟电解池和本机端口")
    return diagnostics.we1_recovery(p["port"])


COMMANDS = {
    "captureInspect": inspect,
    "captureStart": start,
    "instrumentInfo": bench_info,
    "instrumentSpot": bench,
    "instrumentOffsets": bench,
    "instrumentSensitivity": bench,
    "instrumentCalibration": bench,
    "instrumentStart": bench,
    "instrumentWe1Start": we1,
    "instrumentWe1PlanReview": review_we1,
    "instrumentWe1PlanStart": start_we1_plan,
    "instrumentWe1Recover": we1_recover,
}
