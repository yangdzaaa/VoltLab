"""Serial pywebview bridge. Keep one workspace and route actions to their owning modules."""

import threading

from voltlab.data import bench
from voltlab.desktop import dialogs
from voltlab.desktop.controllers import (
    batch,
    capture,
    conversion,
    device_sequence,
    files,
    guidance,
    history,
    impedance,
    live_figure,
    live_snapshot,
    monitor,
    origin_export,
    planned_capture,
    planning,
    plotting,
    projects,
    quantitation,
    record_directory,
    retention,
    simulation,
)
from voltlab.workflow import fourier, worklist

lock = threading.Lock()


def _routes():
    result = {}
    for module in (
        batch,
        capture,
        conversion,
        device_sequence,
        files,
        guidance,
        history,
        impedance,
        live_snapshot,
        monitor,
        planning,
        planned_capture,
        plotting,
        projects,
        quantitation,
        retention,
        simulation,
    ):
        duplicates = result.keys() & module.COMMANDS.keys()
        if duplicates:
            raise RuntimeError(f"Duplicate desktop commands: {sorted(duplicates)}")
        result.update(module.COMMANDS)
    return result


# Export pickers/workers run outside the global bridge lock, with only
# selection freezing and rendering protected. Register them explicitly so
# menu/bridge audits see the same named commands as the actual dispatcher.
EXPORT_ROUTES = {
    "opju": (origin_export.freeze, origin_export.export),
    # Read-only candidate; no public button and never writes an OPJU.
    "previewOriginPair": (origin_export.freeze, origin_export.preview_pair),
    "exportRelatedOpju": (origin_export.freeze, origin_export.export_pair),
    "exportStageFigure": (live_figure.freeze, live_figure.export),
}
COMMANDS = _routes()
if duplicates := COMMANDS.keys() & EXPORT_ROUTES.keys():
    raise RuntimeError(f"Duplicate desktop commands: {sorted(duplicates)}")
COMMANDS.update({name: export for name, (_, export) in EXPORT_ROUTES.items()})


class Api:
    def __init__(self, *, sample_binding=None):
        self._lifecycle = threading.Condition()
        self._retired = False
        self._device_action = False
        self._window = None
        self._host = None
        self._initial = None
        # Only this window's state can control acquisition. A history workspace
        # belongs to an originating project but has no device access.
        self._history_of = None
        self._dirty = False
        self._minimized = False
        self._name = ""
        self._number = 0
        self._items = []
        # Presentation-only membership in this open acquisition workspace.
        self._session_received = {}
        # Only user-selected VLT paths are registered, per window and in memory.
        self._opened_records = {}
        self._we1_report = None
        self._record_directory = record_directory.Directory()
        self._batch = worklist.Workspace()
        self._examples = None
        self._session = None
        self._stage_figures = None
        # Only the acquisition creator owns this session's temporary IDs.
        # No raw arrays are retained by this bookkeeping.
        self._temporary_runs = {}
        self._temporary_outcomes = {}
        self._temporary_offer = None
        self._capture = capture.Workspace()
        self._capture.sample_binding = sample_binding
        self._imported_macro = None
        self._eis = impedance.Workspace()
        self._cv = simulation.Workspace()
        self._chart = None
        self._stage_sheet = self._current_stages = None
        self._editor = None
        self._watch = None
        self._conversion = None

    def _shutdown(self):
        with self._lifecycle:
            self._retired = True
            self._stage_figures = None
            run = self._session
            if run is not None:
                run.request_stop()
            self._lifecycle.wait_for(lambda: not self._device_action)
        self._eis.stop()
        self._cv.stop()
        if run is not None:
            run.close()
        device_sequence.closed_window(self)

    def _attach_session(self, run):
        with self._lifecycle:
            if self._retired:
                raise ValueError("项目窗口已关闭，未启动记录")
            # Freeze a prior acquisition's final outcome without retaining
            # its data arrays after another recording takes ownership.
            previous = self._session
            if getattr(previous, "temporary_id", None) and not previous.thread.is_alive():
                self._temporary_outcomes[previous.temporary_id] = (
                    previous.state in ("complete", "stopped") and not previous.error
                )
            # The native close callback cannot miss a worker between start and
            # publishing it to its owning window.
            run.start()
            self._session = run
            self._stage_figures = None
            if getattr(run, "temporary_id", None):
                self._temporary_runs[run.temporary_id] = run.path

    def _before_close(self):
        """Request a normal stop without waiting on the Windows UI thread."""
        with self._lifecycle:
            run = self._session
            if isinstance(run, capture.DEVICE_STREAMS) and run.thread.is_alive():
                run.request_stop()
                return "正在停止采集并保存记录，完成后可关闭"
            if self._device_action:
                return "工作站操作即将结束，完成后可关闭"

    def _call_device(self, action, cmd, payload):
        with self._lifecycle:
            if self._retired:
                raise ValueError("项目窗口已关闭，未连接工作站")
            self._device_action = True
        try:
            return action(self, cmd, payload)
        finally:
            with self._lifecycle:
                self._device_action = False
                self._lifecycle.notify_all()

    def _list(self, items=None):
        rows = []
        for i, (name, d) in enumerate(self._items if items is None else items):
            row = (name, d[0], len(d[1]), getattr(name, "scan", None), getattr(name, "technique", None))
            internal = bench.internal(name)
            details = fourier.available((name, d), check_turn=True)
            if details:
                row += ("internal" if internal else "FTACV", details)
            elif internal:
                row += ("internal",)
            elif bench.we1(name):
                row += ("we1",)
            elif d[0] == "V" and (getattr(name, "metadata", None) or {}).get("未记录参比") is True:
                row += ("unscaled",)
            elif "分时说明" in (getattr(name, "metadata", None) or {}):
                row += ("phases",)
            elif "分段时序" in (getattr(name, "metadata", None) or {}):
                row += ("stages",)
            if "试读方案" in (getattr(name, "metadata", None) or {}):
                if len(row) == 5:
                    row += ("trial",)
                trial = {"trial": True}
                if row[5] == "trial":
                    trial.update(
                        channel=name.metadata.get("通道", ""),
                        sample=name.metadata["试读方案"].get("name"),
                    )
                if row[5:6] == ("phases",):
                    if name.technique == "BE":
                        trial["pre"] = name.metadata["电解阶段"] == "预电解"
                    trial.update(
                        phase=name.metadata.get("通道"), sample=name.metadata["试读方案"].get("name")
                    )
                row += (trial,)
            if row[4] in ("IPAD", "DDPA"):
                from voltlab.workflow.pulse_review import available

                if mode := available(name, d[0]):
                    if isinstance(row[-1], dict):
                        row[-1]["pulseMode"] = mode
                    else:
                        row += ((None,) if len(row) == 5 else ()) + ({"pulseMode": mode},)
            if items is None and (received := self._session_received.get(i)) is not None:
                if not isinstance(row[-1], dict):
                    row += ((None,) if len(row) == 5 else ()) + ({},)
                row[-1]["sessionReceived"] = received
            rows.append(row)
        return rows

    def _add(self, items):
        n = len(self._items)
        self._items.extend(items)
        return [self._list(), list(range(n, len(self._items)))]

    def call(self, cmd, p):
        if cmd in ("sampleConnection", "resistorIdleRecovery"):
            from voltlab.desktop.sample_setup import configure

            try:
                return dict(
                    ok=True, value=configure(self, p, lock, recovery=cmd == "resistorIdleRecovery")
                )
            except Exception as exc:
                return dict(ok=False, error=str(exc) or type(exc).__name__)
        if cmd in EXPORT_ROUTES:
            freeze, export = EXPORT_ROUTES[cmd]
            try:
                with lock:
                    selection = freeze(self, p)
                with dialogs.owner(self._window):
                    return dict(ok=True, value=export(selection, render_lock=lock))
            except FileExistsError:
                return dict(ok=False, error="已有同名文件，请另取名称，原件已保留")
            except Exception as e:
                return dict(ok=False, error=str(e) or type(e).__name__)
        # A chart render in any project may hold the global lock. Wake the
        # matching USB worker immediately. Publishing still happens under lock.
        requested = p.get("record") if cmd == "end" and isinstance(p, dict) else None
        if requested is not None and self._history_of is not None:
            return dict(ok=False, error="此窗口仅用于历史分析，请回到采集窗口操作仪器")
        if requested is not None:
            run = self._session
            if not isinstance(run, capture.DEVICE_STREAMS) or run.path.name != requested:
                return dict(ok=False, error="记录已变更，停止请求已取消")
            run.request_stop()
        with lock, dialogs.owner(self._window):
            if requested is not None and self._session is not run:
                return dict(ok=False, error="记录已变更，未影响新记录")
            try:
                return dict(ok=True, value=self._dispatch(cmd, p))
            except FileExistsError:
                return dict(ok=False, error="已有同名文件，请另取名称，原件已保留")
            except Exception as e:
                return dict(ok=False, error=str(e) or type(e).__name__)

    def _dispatch(self, cmd, p):
        if cmd in EXPORT_ROUTES:
            raise ValueError("请从桌面导出入口调用")
        if self._history_of is not None and (
            cmd in capture.DEVICE_COMMANDS or cmd in ("instrumentInfo", "instrumentConnection", "ports")
        ):
            raise ValueError("此窗口仅用于历史分析，请回到采集窗口操作仪器")
        device_sequence.interlock(self, cmd)
        self._capture.check(cmd)
        capture.check_sequence(self, cmd)
        action = COMMANDS.get(cmd)
        if action is not None:
            if cmd in capture.DEVICE_COMMANDS:
                return self._call_device(action, cmd, p)
            return action(self, cmd, p)
        raise ValueError("未知请求")
