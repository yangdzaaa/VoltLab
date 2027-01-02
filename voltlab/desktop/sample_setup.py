"""Window-local USB setup. The browser can request this native dialog, not fill or accept it."""

from datetime import datetime
from math import isfinite

from serial.tools import list_ports

from voltlab.acquisition import device_gate
from voltlab.acquisition.sample_route import LocalBinding, LocalProfile

from .controllers import capture


def devices(*, blocked=False):
    ports = [p for p in list_ports.comports() if (p.vid, p.pid) == (0x10C4, 0xEA60)]
    valid = []
    for port in ports:
        sn = port.serial_number
        if (
            sn
            and sn.strip() == sn
            and sum(p.serial_number == sn for p in ports) == 1
            and sum(p.device == port.device for p in ports) == 1
            and device_gate.blocked(port.device) is blocked
        ):
            valid.append((port.device, sn))
    return sorted(valid)


def profile(
    identity,
    connection,
    low,
    high,
    current_ma,
    tolerance_mv,
    *,
    rde_disconnected=False,
    noise_wiring="none",
):
    """Bounds relative to the physical reference, independent of display basis or load."""
    try:
        lo, hi, current, tolerance = map(float, (low, high, current_ma, tolerance_mv))
    except (TypeError, ValueError) as exc:
        raise ValueError("请填写数值，包括本次允许的最大电流。") from exc
    if not all(map(isfinite, (lo, hi, current, tolerance))):
        raise ValueError("保护设置必须是有限数值。")
    if not -10 <= lo < hi <= 10:
        raise ValueError("电位下限应低于上限，两者均须在 ±10 V 内。")
    if not 0 < current <= 250:
        raise ValueError("请核对电流限值，600E 手册连续电流上限为 250 mA。")
    if not 0 < tolerance <= 100:
        raise ValueError("启动核对偏差应大于 0 且不超过 100 mV。")
    port, serial = identity
    return LocalProfile(
        port=port,
        usb_serial=serial,
        connection=connection.strip(),
        evidence="本机操作员确认接线与保护值 · "
        + datetime.now().astimezone().isoformat(timespec="seconds"),
        max_current=current / 1000,
        min_potential=lo,
        max_potential=hi,
        startup_tolerance=tolerance / 1000,
        rde_disconnected=rde_disconnected,
        noise_wiring=noise_wiring,
    )


def check_window(api):
    if api._retired or api._history_of is not None or api._window is None:
        raise ValueError("请在本机采集窗口设置工作站")
    capture._idle(api)
    api._batch.ensure_idle()
    work = api._capture
    if work.pending or api._device_action or work.sequence_slot is not None:
        raise ValueError("请等待当前采集结束")
    if work.sample_binding is not None and work.sample_binding is not work.session_binding:
        raise ValueError("当前窗口使用专用测试配置。请从正常入口打开测量窗口。")
    return work


def configure(api, payload, lock, *, recovery=False):
    """Never hold the cross-window rendering lock through a modal WinForms loop."""
    if type(payload) is not dict or payload:
        raise ValueError("设备保护条件仅可在本机窗口填写")
    with lock:
        work = check_window(api)
        if work.configuring:
            raise ValueError("请先完成已打开的设备设置")
        work.plan_offer = None
        work.configuring = True
        previous = work.session_binding
    try:
        if recovery:
            if previous and previous.profile.noise_wiring != "none":
                raise ValueError("ECN 专用接线不可使用电阻恢复程序")
            locked = devices(blocked=True)
            if len(locked) != 1 or devices():
                raise ValueError("仅支持核对一台锁定的本机设备，请检查设备身份和占用状态。")
            return recover_resistor(api, lock, locked[0])
        candidates = devices()
        if not candidates:
            if devices(blocked=True):
                raise ValueError(
                    "端口被占用或上次退出未确认。请先核对占用与退出记录。"
                    "如需恢复，请从 USB 串口窗口选择符合实际接线的操作。"
                )
            raise ValueError("未发现可用的本机 CP210x。请检查 USB 连接、设备序列号和退出状态。")
        choice = prompt(api._window.native, candidates, previous.profile if previous else None)
        with lock:
            if choice is None:
                return False
            work = check_window(api)
            if work.session_binding is not previous or (choice.port, choice.usb_serial) not in devices():
                raise ValueError("本机设备已发生变化，请重新选择")
            work.sample_binding = work.session_binding = LocalBinding(choice)
            work.plan_offer = None
            return True
    finally:
        with lock:
            work.configuring = False


def confirm_resistor(owner, identity):
    if not hasattr(owner, "Invoke"):
        raise ValueError("必须在本机窗口核对接线和设备状态")
    from System import Action
    from System.Windows import Forms as ui

    port, serial = identity
    result = []
    pending = device_gate.pending_reconnect(port)

    def show():
        if pending is not None:
            answer = ui.MessageBox.Show(
                owner,
                f"{port} · CP210x {serial}  上次退出未确认。\n\n"
                "请确认工作站空闲，只接无源电阻，未接真实电解池或其他设备。\n\n"
                "自动核验会重新握手，检查固件，发送固定空闲指令，再次核对固件并关闭串口。"
                "不会启动或续做实验，也不测量端子电压。任一环节失败将保留保护锁。\n\n"
                "确认接线和空闲状态，开始一次核验吗？",
                "VoltLab   /   无源电阻恢复空闲",
                ui.MessageBoxButtons.YesNo,
                ui.MessageBoxIcon.Warning,
                ui.MessageBoxDefaultButton.Button2,
            )
            result.append(pending if answer == ui.DialogResult.Yes else False)
            return
        answer = ui.MessageBox.Show(
            owner,
            f"{port} · CP210x {serial}  正在占用或上次退出未确认。\n\n"
            "仅当以下条件全部符合时选“是”\n"
            "• 上次中断后，工作站本体已经关机并重新通电。\n"
            "• 工作站空闲，只接无源电阻，没有连接真实电解池。\n\n"
            "仅核对固件并发送空闲序列，不会继续上次实验。确认恢复吗？",
            "VoltLab   /   无源电阻恢复空闲",
            ui.MessageBoxButtons.YesNo,
            ui.MessageBoxIcon.Warning,
            ui.MessageBoxDefaultButton.Button2,
        )
        result.append(answer == ui.DialogResult.Yes)

    owner.Invoke(Action(show))
    return result[0] if len(result) == 1 else False


def recover_resistor(api, lock, identity):
    from voltlab.desktop.controllers import device_sequence
    from voltlab.workflow import diagnostics

    if device_sequence.owner() is not None:
        raise ValueError("已有测量序列占用设备")
    approved = confirm_resistor(api._window.native, identity)
    reconnect = type(approved) is device_gate.Reconnect
    if approved is not True and not reconnect:
        return False
    with lock:
        work = check_window(api)
        if device_sequence.owner() is not None or devices() or devices(blocked=True) != [identity]:
            raise ValueError("设备占用或身份已变化，未执行恢复")
        work.sample_binding = work.session_binding = None
        work.plan_offer = work.we1_review = None

        def restore(_api, _cmd, _payload):
            if reconnect:
                return diagnostics.resistor_idle(*identity, reconnect=approved, resistor_only=True)
            return diagnostics.resistor_idle(*identity, power_cycled=approved, resistor_only=approved)

        result = api._call_device(restore, "resistorIdle", {})
        if not result["ok"]:
            if reconnect:
                raise IOError(result["error"] + "。空闲未核实，请检查本体、USB 和接线。")
            raise IOError(result["error"])
        return "idle"


def prompt(owner, devices, previous):
    from System import Action

    output = []

    def show():
        try:
            output.append(dialog(owner, devices, previous))
        except Exception as exc:
            output.append(exc)

    owner.Invoke(Action(show))
    if isinstance(output[0], Exception):
        raise output[0]
    return output[0]


def dialog(owner, devices, previous):
    from System.Drawing import Color, Font, FontStyle, Point, Size
    from System.Windows import Forms as ui

    window = ui.Form()
    window.Text = "VoltLab   /   本机工作站"
    window.Font = Font("Microsoft YaHei UI", 10)
    window.FormBorderStyle = ui.FormBorderStyle.FixedDialog
    window.StartPosition = ui.FormStartPosition.CenterParent
    window.ShowInTaskbar = window.MaximizeBox = window.MinimizeBox = False
    window.ClientSize = Size(520, 605)
    window.BackColor = Color.White
    window.ForeColor = Color.FromArgb(28, 46, 61)
    window.AutoScaleMode = ui.AutoScaleMode.Dpi
    window.AutoScroll = True
    window.AutoScrollMinSize = window.ClientSize
    area = ui.Screen.FromControl(window).WorkingArea
    window.MaximumSize = Size(area.Width, area.Height)

    def control(cls, key, title, x, y, w, h=28):
        c = cls()
        c.Name = key
        c.Text = title
        c.Location = Point(x, y)
        c.Size = Size(w, h)
        window.Controls.Add(c)
        return c

    title = control(ui.Label, "title", "测量设置", 24, 17, 340, 31)
    title.Font = Font(window.Font.FontFamily, 14, FontStyle.Bold)
    note = control(ui.Label, "note", "本窗口各方法共用。更换接线后，请在仪器菜单更新。", 25, 52, 466)
    note.ForeColor = Color.FromArgb(78, 101, 117)
    control(ui.Label, "usb", "本机 USB", 25, 94, 126)
    usb = control(ui.ComboBox, "ports", "", 166, 89, 326)
    usb.DropDownStyle = ui.ComboBoxStyle.DropDownList
    for port, serial in devices:
        usb.Items.Add(f"{port}    ·    CP210x    ·    {serial}")
    if previous and (previous.port, previous.usb_serial) in devices:
        usb.SelectedIndex = devices.index((previous.port, previous.usb_serial))
    elif len(devices) == 1:
        usb.SelectedIndex = 0
    control(ui.Label, "wiringLabel", "电极连接", 25, 133, 142)
    wiring = control(ui.ComboBox, "wiring", "", 166, 129, 326)
    wiring.DropDownStyle = ui.ComboBoxStyle.DropDownList
    for option in ("常规测量", "ECN · 双电极测电流", "ECN · 双电极加参比"):
        wiring.Items.Add(option)
    modes = ("none", "current", "reference")
    wiring.SelectedIndex = modes.index(previous.noise_wiring) if previous else 0
    fields = {}
    rows = [
        ("connection", "接线或负载", previous.connection if previous else ""),
        ("low", "电位下限 / V", str(previous.min_potential) if previous else "-10"),
        ("high", "电位上限 / V", str(previous.max_potential) if previous else "10"),
        ("current", "|I| 截止 / mA", format(previous.max_current * 1000, ".12g") if previous else ""),
        ("tolerance", "启动偏差 / mV", str(previous.startup_tolerance * 1000) if previous else "100"),
    ]
    for i, (name, label, value) in enumerate(rows):
        y = 170 + i * 40
        control(ui.Label, "label" + name, label, 25, y + 3, 142)
        fields[name] = control(ui.TextBox, name, value, 166, y, 326)
    detail = control(
        ui.Label,
        "basis",
        "电位按实际参比填写。±10 V 是仪器范围，按负载缩小。\n电流按每次采样检查，瞬态可能先于软件截止。",
        25,
        370,
        480,
        74,
    )
    ack = control(ui.CheckBox, "ack", "我已核对实际接线、仪器空闲及本次允许的范围", 26, 443, 470)
    rde = control(ui.CheckBox, "rde", "仅 HMV 零转速需要勾选 · 已核对背面两个 RDE 口均空置", 26, 476, 482)
    normal = detail.Text

    def update_wiring(*_):
        if wiring.SelectedIndex == 0:
            detail.Text = normal
        else:
            detail.Text = (
                "两支相同电极同液，一支接 WE，另一支接背面 GND。\n"
                "WE 不可直接接地，CE 不用。"
                + ("电压通道须另接 RE。" if wiring.SelectedIndex == 2 else "仅记录电流。")
                + "\n未采集的通道不提供在线越限判断。"
            )
        ack.Checked = False
        rde.Checked = False
        rde.Visible = wiring.SelectedIndex == 0

    update_wiring()
    wiring.SelectedIndexChanged += update_wiring
    msg = control(ui.Label, "status", "", 25, 508, 480)
    msg.ForeColor = Color.Firebrick
    cancel = control(ui.Button, "cancel", "取消", 258, 547, 94, 34)
    cancel.DialogResult = ui.DialogResult.Cancel
    window.CancelButton = cancel
    save = control(ui.Button, "save", "使用这些设置", 362, 547, 130, 34)
    save.BackColor = Color.FromArgb(18, 93, 112)
    save.ForeColor = Color.White
    save.FlatStyle = ui.FlatStyle.Flat
    result = []

    def save_click(*_):
        if not ack.Checked or usb.SelectedIndex < 0 or not fields["connection"].Text.strip():
            msg.Text = "请选择设备、填写接线或负载并勾选核对项。"
            return
        try:
            selected = profile(
                devices[usb.SelectedIndex],
                *(fields[key].Text for key, _, _ in rows),
                rde_disconnected=bool(rde.Checked),
                noise_wiring=modes[wiring.SelectedIndex],
            )
        except ValueError as exc:
            msg.Text = str(exc)
            return
        result.append(selected)
        window.DialogResult = ui.DialogResult.OK

    save.Click += save_click
    try:
        if window.ShowDialog(owner) == ui.DialogResult.OK:
            return result[0]
        return None
    finally:
        window.Dispose()
