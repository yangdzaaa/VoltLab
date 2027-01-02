"""Experiment plans, reference settings, macro import and the explicit connection check."""

import json
from pathlib import Path

from voltlab.acquisition.link660 import candidates, probe
from voltlab.acquisition.usb_info import port_report
from voltlab.data.reference import reference
from voltlab.desktop import dialogs
from voltlab.desktop.controllers import bench_methods
from voltlab.experiments.current_units import current_rebase
from voltlab.experiments.macro_import import parse_macro
from voltlab.experiments.methods import CODES, FIELDS, GROUPS, LABELS, METHODS, OPTIONS
from voltlab.experiments.operating_plan import compile_operating_plan
from voltlab.experiments.station import rebase, reference_offset, upgrade_plan, validate
from voltlab.experiments.thresholds import differences
from voltlab.reporting.preview import waveform
from voltlab.workflow import confirmed_conditions as conditions


def catalog(_api, _cmd, _p):
    return [GROUPS, METHODS, FIELDS, CODES, OPTIONS, LABELS, bench_methods.RESISTOR, bench_methods.LIMITS]


def change_basis(_api, _cmd, p):
    return rebase(p["row"], p["target"])


def change_current_basis(_api, _cmd, p):
    return current_rebase(p["row"], p["target"])


def ports(_api, _cmd, _p):
    return [port_report(), candidates()]


def probe_port(_api, _cmd, p):
    trace = {}
    summary = probe(p, trace=trace)
    return dict(summary=summary, port=p["port"], baud=p["baud"], **trace)


def connection_state(api, _cmd, p):
    """Enumerate USB only. A COM name alone is never a successful handshake."""
    from voltlab.desktop.sample_setup import devices

    if p not in (None, {}):
        raise ValueError("连接状态无需参数")
    work = api._capture
    available = devices()
    locked = devices(blocked=True) if not available else []
    binding = getattr(work.sample_binding, "profile", None)
    configured = (binding.port, binding.usb_serial) if binding else None
    if work.verified_usb not in available:
        work.verified_usb = None
    verified = work.verified_usb
    return dict(
        ports=[port for port, _ in available],
        locked=bool(locked),
        verified=verified[0] if verified else None,
        port=binding.port if binding else None,
        matched=configured in available,
        limits=(
            dict(
                low=binding.min_potential,
                high=binding.max_potential,
                current=binding.max_current,
                connection=binding.connection,
            )
            if binding else None
        ),
    )


def connect_instrument(api, _cmd, p):
    from voltlab.desktop.controllers import capture
    from voltlab.desktop.sample_setup import devices

    capture._idle(api)
    if type(p) is not dict or set(p) != {"port", "confirmed"} or p["confirmed"] is not True:
        raise ValueError("请选择空闲的工作站端口")
    work = api._capture
    work.verified_usb = None
    candidates_here = [item for item in devices() if item[0] == p["port"]]
    if len(candidates_here) != 1:
        raise ValueError("USB 端口不可用或设备被占用，请重新连接")
    identity = candidates_here[0]
    trace = {}
    probe(dict(port=identity[0], confirmed=True, baud=115200, firmware=True), trace=trace)
    firmware = trace.get("firmware") or {}
    if (
        trace.get("closed") is not True
        or firmware.get("version") != "22.02"
        or firmware.get("revision") != "2022-10-11"
        or identity not in devices()
    ):
        raise ValueError("工作站固件或 USB 身份未核实，请检查设备与端口")
    work.verified_usb = identity
    return connection_state(api, _cmd, {})


def preview_wave(_api, _cmd, p):
    from voltlab.experiments.sample_preparation import SUPPORTED, prepare_sample_summary

    from .plan_status import status

    report = waveform(p)
    # Full/zoom and plot styling belong only to the preview. Do not let
    # them invalidate the real editor row, or relax the driver whitelist.
    report["coordinateAudit"] = compile_operating_plan(
        {k: v for k, v in p.items() if k not in ("paper", "detail")}
    )
    report["nativeProgram"] = status(report["coordinateAudit"], editor=True)
    if p["tech"] in SUPPORTED:
        report["samplePreparation"] = prepare_sample_summary(report["coordinateAudit"], report)
    return report


def calculate_reference(_api, _cmd, p):
    return reference(p)


def plan_reference(_api, _cmd, p):
    return reference_offset(p)


def read_plan_conditions(api, _cmd, _p):
    if getattr(api, "_history_of", None) is not None:
        return None
    return conditions.read()


def confirm_plan_conditions(api, _cmd, p):
    if getattr(api, "_history_of", None) is not None:
        raise ValueError("请在实验设计窗口确认实验条件，历史分析不会更新常用条件")
    if api._capture.pending or (api._session and api._session.thread.is_alive()):
        raise ValueError("请结束当前记录后再确认下次实验条件")
    return conditions.confirm(p)


def validate_queue(_api, _cmd, p):
    return validate(p)


def save_queue(_api, _cmd, p):
    validate(p)
    return dialogs.save_as("VoltLab.json", json.dumps(p, ensure_ascii=False, indent=2).encode("utf8"))


def compare_plan(api, _cmd, p):
    return [[str(api._items[i][0]), differences(api._items[i][0], p["row"])] for i in p["ids"]]


def read_macro(api, _cmd, p):
    if not p.get("template"):
        paths = dialogs.open_files(("CHI 宏 (*.mcr;*.txt)",))
        if not paths:
            return
        source = Path(paths[0])
        if source.stat().st_size > 3 * 1024 * 1024:
            raise ValueError("请选择 MCR 或宏文本")
        api._imported_macro = (source.read_bytes(), source.name)
    if api._imported_macro is None:
        raise ValueError("请先打开宏")
    ref = p.get("ref") or {}
    reference_offset(dict(basis="raw", ref=ref))
    return parse_macro(*api._imported_macro, ref, p.get("area", ""), p.get("template"))


def load_queue(_api, _cmd, _p):
    paths = dialogs.open_files(("VoltLab (*.json)",))
    if paths:
        rows = json.loads(Path(paths[0]).read_text(encoding="utf-8-sig"))
        rows = [upgrade_plan(row) for row in rows]
        validate(rows)
        return rows
    return


COMMANDS = {
    "catalog": catalog,
    "rebase": change_basis,
    "rebaseCurrent": change_current_basis,
    "ports": ports,
    "probe": probe_port,
    "instrumentConnection": connection_state,
    "connectInstrument": connect_instrument,
    "wave": preview_wave,
    "reference": calculate_reference,
    "planReference": plan_reference,
    "readPlanConditions": read_plan_conditions,
    "confirmPlanConditions": confirm_plan_conditions,
    "queue": validate_queue,
    "savequeue": save_queue,
    "comparePlan": compare_plan,
    "readMacro": read_macro,
    "load": load_queue,
}
