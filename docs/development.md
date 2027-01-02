# 开发指南

项目执行规则见[仓库根目录](../AGENTS.md)。接续开发先看[当前能力与剩余工作](verification/样品功能清单.md#当前能做到哪一步)，本页按具体模块查阅。历史验证目录保留当时的工具和结果，不能用作当前开发入口。

[项目首页](../README.md) · [使用指南](guide.md) · [数值核查](verification/README.md)

[按操作找源码](../voltlab/) · [按现象找测试](../tests/) · [开发执行规范](../AGENTS.md) · [从用户操作复盘开发](development/开发复盘与调整.md)

## 从哪个文件改起

从 [voltlab/__main__.py](../voltlab/__main__.py) 启动应用。桌面通过 pywebview 加载本地页面，前端与 Python 通过 [桌面接口](../voltlab/desktop/app.py) 交换参数和结果。导入 `voltlab` 包本身不会创建窗口或打开串口。

| 需求 | 实现 | 回归测试 |
|---|---|---|
| 修改参比、单位或数表的公用规则 | [data](../voltlab/data/) | [参比换算](../tests/experiments/test_station.py)、[表格](../tests/reporting/test_grid.py) |
| 修改方法、时序或宏导入 | [experiments](../voltlab/experiments/) | [tests/experiments](../tests/experiments/) |
| 更改采样帧、通道换算、设备识别 | [acquisition](../voltlab/acquisition/) 与 [decoders](../voltlab/acquisition/decoders/) | [tests/acquisition](../tests/acquisition/) |
| 读写 BIN、TXT、临时文件、模型和定量文件 | [formats](../voltlab/formats/) | [tests/formats](../tests/formats/) |
| 更改算法、峰形、阻抗模型、定量、CV 机理 | [analysis](../voltlab/analysis/) | [tests/analysis](../tests/analysis/) |
| 完整项目、窗口和文件格式 | [项目校验](../voltlab/workflow/projects.py) · [窗口](../voltlab/desktop/windows.py) · [存储](../voltlab/workflow/storage/) | [项目读写](../tests/workflow/test_projects.py) · [窗口隔离](../tests/desktop/test_projects.py) |
| 实验记录、逐点回放、序列和恢复 | [workflow](../voltlab/workflow/) | [tests/workflow](../tests/workflow/) |
| 修改图上选点与裁剪 | [交互](../voltlab/ui/scripts/workflow/points.js)、[预览](../voltlab/reporting/point_preview.py)、[数值](../voltlab/analysis/points.py) | [界面接口与存档](../tests/desktop/test_point_editor.py)、[计算边界](../tests/analysis/test_points.py) |
| 图轴、分面、样式、表格和批次报告 | [reporting](../voltlab/reporting/) | [tests/reporting](../tests/reporting/) |
| 桌面入口、交互、资源打包 | [desktop](../voltlab/desktop/)、[ui](../voltlab/ui/) | [tests/desktop](../tests/desktop/) |

## 模块依赖

下图的箭头表示 Python 导入方向，显示主要路径。界面通过桌面控制器提交请求。数据层不接触文件、窗口或仪器。分析模块和离线接收模块可以分别测试。

~~~mermaid
flowchart TD
    App["desktop · 桌面控制器"] --> Render["reporting · 图形与工作簿"]
    App --> Flow["workflow · 记录、回放和批次"]
    Render --> Flow
    Flow --> Plan["experiments · 实验方案"]
    Flow --> Read["formats · 文件读写"]
    Plan --> Read
    Flow --> Math["analysis · 数值分析"]
    Read --> Math
    Read --> Rx["acquisition · 离线接收"]
    Math --> Data["data · 曲线、单位和参比"]
    Plan --> Data
    Read --> Data
~~~

[包结构测试](../tests/desktop/test_package.py)会解析函数内外的导入，检查反向依赖与循环路径。另起独立 Python 进程加载全部分析模块，确认没有同时加载绘图、Excel 和桌面库。[控制器测试](../tests/desktop/test_controllers.py)核对前端命令的注册情况。

## 数据如何通过各层

1. [dataio.bundle](../voltlab/formats/dataio.py) 读取文件及通道。各通道携带原始数组、方法、来源和条件，后处理按配方派生数列。
2. [sessions](../voltlab/workflow/sessions.py) 管理原始点、历史选项与标记点。[worklist](../voltlab/workflow/worklist.py) 负责批量配对、预检和续做。
3. [workflow.pipeline](../voltlab/workflow/pipeline.py) 的 `prepare` 统一核对条件、参考标度和离线阈值，再分派到分析模块。图像预览、历史回算与文件导出应使用同一组参数。
4. [paper](../voltlab/reporting/paper.py) 负责刻度、图形和几何数据。单位由 [data.units](../voltlab/data/units.py) 同时换算数值与列名。界面位于 [ui/index.html](../voltlab/ui/index.html)，[脚本](../voltlab/ui/scripts/)按[窗口与列表](../voltlab/ui/scripts/shell/)、[项目菜单与状态](../voltlab/ui/scripts/projects/)、[实验工作流](../voltlab/ui/scripts/workflow/)、[专项分析](../voltlab/ui/scripts/analysis/)和[图形交互](../voltlab/ui/scripts/plots/)分组，[样式](../voltlab/ui/styles/)单独维护。增加脚本时按依赖顺序在 HTML 声明，打包工具会检查并保留相对目录。

图中标注的[鼠标和编辑操作](../voltlab/ui/scripts/plots/annotations.js)与[坐标校验和渲染](../voltlab/reporting/annotations.py)分别维护。[标注测试](../tests/reporting/test_annotations.py)包含缩放、对数轴、反向轴、历史记录和回放前缀。

## 桌面接口

[每个窗口](../voltlab/desktop/)有独立的曲线、实验序列、回放和后台拟合状态。文件选择框从当前调用取得所属窗口。窗口只公开 `Api.call`。入口对请求串行处理，将文件重名和异常转换为界面能显示的错误。命令名不可重复注册。新增桌面操作时在相应模块的 `COMMANDS` 中注册，并在 [桌面测试](../tests/desktop/) 使用模拟选择框覆盖取消、错误和成功路径。

| 用户操作 | 控制器 | 核心逻辑 |
|---|---|---|
| 保存、打开、切换项目 | [projects](../voltlab/desktop/controllers/projects.py) | [快照与菜单](../voltlab/ui/scripts/projects/) · [项目格式](../voltlab/workflow/storage/project.py) |
| 实验设计、换算、宏导入、检查连接 | [planning](../voltlab/desktop/controllers/planning.py) | [实验方案](../voltlab/experiments/) |
| F1 帮助与方程 | [guidance](../voltlab/desktop/controllers/guidance.py) | [方法和操作说明](../voltlab/desktop/guide/) · [公式与单位](../voltlab/analysis/equations/) · [桌面测试](../tests/desktop/test_guidance.py) |
| 导入文件、演示 | [files](../voltlab/desktop/controllers/files.py) | [格式解析](../voltlab/formats/) |
| 并排对照采集条件 | [files](../voltlab/desktop/controllers/files.py) | [字段与缺失值](../voltlab/data/conditions.py) · [工作簿](../voltlab/reporting/sheets/conditions.py) · [回读测试](../tests/desktop/test_conditions.py) |
| 离线分块接收、通道选择 | [capture](../voltlab/desktop/controllers/capture.py) | [接收线程](../voltlab/workflow/streaming.py) · [文件读取](../voltlab/acquisition/source.py) · [记录与恢复](../voltlab/workflow/) |
| 普通样品设计、审核与采集 | [设计审核](../voltlab/desktop/controllers/planned_capture.py) · [样品驱动](../voltlab/experiments/sample_route.py) | [独立入口](../tests/desktop/test_sample_boundary.py) · [样品序列](../tests/desktop/test_sample_sequence.py) |
| 本机 USB、WE1 实时检查和中止 | [capture](../voltlab/desktop/controllers/capture.py) | [采集](../voltlab/acquisition/we1_check.py) · [实收记录](../voltlab/workflow/we1_live.py) · [端口状态](../voltlab/acquisition/device_gate.py) |
| 监测目录和自动存档 | [monitor](../voltlab/desktop/controllers/monitor.py) | [文件监测与历史](../voltlab/workflow/monitor.py) · [文件状态核对](../voltlab/formats/snapshot.py) |
| 批量转换 BIN、查看预览和停止 | [conversion](../voltlab/desktop/controllers/conversion.py) | [批次与清单](../voltlab/workflow/conversion.py) · [数值列](../voltlab/formats/text_export.py) |
| 记录、标记、还原、回放 | [history](../voltlab/desktop/controllers/history.py) | [记录存储](../voltlab/workflow/sessions.py) |
| 数据表、图中读点、预览、导出 | [plotting](../voltlab/desktop/controllers/plotting.py) | [预览](../voltlab/reporting/preview.py)、[Excel](../voltlab/reporting/workbook.py) |
| 批次核对、开始、停止和导出 | [batch](../voltlab/desktop/controllers/batch.py) | [状态和记录](../voltlab/workflow/worklist.py) · [批次报告](../voltlab/reporting/worklist_report.py) |
| 等效电路、拟合和生成阻抗谱 | [impedance](../voltlab/desktop/controllers/impedance.py) | [模型](../voltlab/analysis/impedance/model.py) · [结果](../voltlab/analysis/impedance/results.py) |
| 标准加入、外标与定量报告 | [quantitation](../voltlab/desktop/controllers/quantitation.py) | [标定](../voltlab/analysis/quantitation/calibration.py) · [响应与报告](../voltlab/analysis/quantitation/report.py) |
| CV 模拟和拟合 | [simulation](../voltlab/desktop/controllers/simulation.py) | [求解](../voltlab/analysis/simulation/model.py) · [结果](../voltlab/analysis/simulation/results.py) |

模型选择和保存路径通过 [dialogs](../voltlab/desktop/dialogs.py) 与系统交互。数值模块不依赖 Windows 窗口。用于可执行文件的[渲染自检](../voltlab/desktop/checks.py)与[真实桌面流程测试](../tools/check_desktop.py)分别维护。

## 开发和测试

推荐 Windows、Python 3.13、Edge WebView2。Node.js 用于检查 JavaScript 语法。命令均从仓库根目录运行，无需逐个配置模块搜索路径。

```powershell
python -m pip install -r requirements/dev.txt
python -X utf8 -m voltlab --version
python -X utf8 -m voltlab
```

| 检查范围 | 命令 |
|---|---|
| Python 格式和导入、脚本、界面资源、测试和渲染 | `python -X utf8 -m tools.check` |
| Windows 隐藏窗口，模拟 CV 寻峰、标注、多窗口项目、历史、目录监测和文本回读 | `python -X utf8 -m tools.check_desktop` |
| 方法专项，示例同时选择共用扫描驱动的 CV 和 LSV | `python -X utf8 -m tools.check --focus sample --methods CV LSV` |
| 共享驱动或存档改动，示例合并验证 CP 和 HMV。只查共享路径可省略方法参数 | `python -X utf8 -m tools.check --focus sample-core --methods CP HMV` |
| [普通样品功能清单](verification/样品功能清单.md)与当前源码一致 | `python -X utf8 -m tools.verify.acquisition.method_coverage --check` |
| 普通样品阶段回归，包含全部样品方法、共享保护、序列和重开 | `python -X utf8 -m tools.check --focus sample` |
| WE1 台架专项，附带样品隔离检查 | `python -X utf8 -m tools.check --focus we1` |
| 只测分析模块 | `python -X utf8 -m pytest tests/analysis -q` |
| 只测特征图 | `python -X utf8 -m pytest tests/analysis/test_graphs.py -q` |
| 仅自检，不打开主窗口 | `python -X utf8 -m voltlab --check-renderers` |
| 指定本机原厂样本复核 | [工具用法与输入说明](../tools/README.md) |

从[同一份功能清单](verification/样品功能清单.md)确定方法族和缺口。涉及原厂参数时，可用 `python -m tools.verify.acquisition.method_dialogs <exe>` 静态核对全部单电极参数窗，加 `--method eis --json` 查看某一方法的原始单位与编辑边界。再沿实际执行路径检查菜单选项、联动和最终编码。

一次选覆盖当前改动的最小层级，不串行跑三层。方法按共用编码或采集通路分组，重复指定会合并。专项只加入所选族的桌面控制器采集、归档、独立重开和 PNG 导出用例，阶段验证仍覆盖全部方法。方法名不区分大小写，支持 i-t、IMP、OCPT。新增通路需在 `tools/check.py` 的 FAMILIES 登记对应测试文件。未登记的方法名会报错。方法和共享检查始终验证入口隔离、电流越限、人工停止、通信尾部、退出互锁和原码变更后禁止续跑。阶段回归自动发现全部样品测试文件，保留完整历史覆盖。整批结束或影响范围不明时跑一次阶段回归，同版直接全仓时不再另跑。

安装开发依赖后，样品离线回归按可用处理器数量在本机分配独立测试进程。单个方法默认最多 3 个，其余样品检查最多 6 个。可用 `--jobs 1` 串行定位失败，也可用 `--jobs 2` 等指定进程数（1 到 8）。未安装 pytest-xdist 时，默认串行跑同一份清单。显式要求并行但缺依赖时会报错。检查结束列出耗时最长的五项。

并行仅用于相互独立的离线用例。单条实验序列、模拟串口收发和定时、窗口操作以及真实仪器的独占规则均保持原样。进程异常退出不自动重试。失败时先复现受影响的用例，修复后依据影响范围补验。

样品专项只运行相关离线用例和窗口脚本，缺 Node 会报错。它不能替代集成前的全仓检查、真实 Windows 窗口操作或仪器验收。复盘和交接应说明用户能从哪个入口做什么、具体缺口和影响，不单报用例数量。

运行依赖集中在 [runtime.txt](../requirements/runtime.txt)，[dev.txt](../requirements/dev.txt) 在此基础上添加核查、打包与测试工具。可选样例测试在没有对应外部文件时跳过。离线测试不能说明仪器控制已通过验证。

## 统一代码格式

`tools.check` 只检查文件，不会自动改写。Python 使用 [pyproject.toml](../pyproject.toml) 中的 Ruff 配置。以下两条命令可单独检查，开发时可把目录换成改动的文件路径。

```powershell
python -m ruff check --no-cache voltlab tools tests
python -m ruff format --check --no-cache voltlab tools tests
```

前端使用 Prettier 3.6.2。以下命令用于核对界面文件，首次运行 npx 可能会下载工具。运行软件和常规离线检查都不需要 Prettier。

```powershell
npx --yes prettier@3.6.2 --print-width 106 --single-quote --no-semi --embedded-language-formatting off --check voltlab/ui
```

## 构建和交付

当前持续开发阶段按用户要求不打包、不部署，日常交付使用已验证的源码提交。以下命令仅供用户后续明确要求构建时使用。

```powershell
python -X utf8 -m tools.build_windows --portable
python -X utf8 -m tools.build_windows D:\Builds\VoltLab
```

第一条命令使用仓库内置绘图默认值。第二条将构建输出放在指定目录，若本机有共享绘图预设，会使用该预设。可执行文件名取自 [包版本](../voltlab/__init__.py)，构建命令先在空目录运行成品自检。打包失败时不会用未验证的文件替换已有成品。

也可用 `python -m pip wheel --no-deps . -w dist` 生成 Python wheel。包只收录运行模块和本地页面资源，独立测试及原厂核查仅存在于源码仓库中。

实验电脑优先使用[本机安装](lab-installation.md)。便携版普通启动不设置 `VOLTLAB_STATION`，USB、实收数据和显示都由同一进程所在电脑处理。`--check-renderers` 是打包用离线自检，不打开端口。

## 数据边界

本地记录位于 `%LOCALAPPDATA%\VoltLab\Sessions`。保留原始实验数据，分享前检查报告与截图中的样品标识。原厂程序、原始 BIN、个人设置、运行记录与密钥均不提交。独立验证所需的外部文件由本机提供。


## 远程空载采集

桌面与实验电脑各使用同一版本。用 `python -m tools.build_link <输出根目录>` 构建独立采集程序。两台 Windows 电脑使用预先核对过的 OpenSSH 公钥登录和固定的 Ed25519 主机密钥。使用实验电脑用户自己的标准临时目录。服务启动、账户授权和密钥登记不在应用中进行。

专用启动器在本次进程设置 `VOLTLAB_STATION`，值为私有 UTF-8 JSON 的绝对路径。字段如下。

| 字段 | 含义 |
| --- | --- |
| profile | 固定为 `voltlab-usb-v1` |
| host、client | 目标及本机绑定的 IPv4 地址 |
| user、port | Windows 帐户和已核对的 CP210x 串口名 |
| identity、known_hosts | 现有专用私钥文件及已验证的单主机记录文件的绝对路径 |
| helper、sha256 | 与桌面同版本的 `VoltLab-LinkCheck-版本.exe` 的绝对路径及其 64 位十六进制 SHA-256 |

`python -m voltlab --check-station` 仅检查实验电脑端口和原厂程序占用状态，不开串口。退出码 0 为检查通过，1 为不可用，2 为未配置或参数冲突。

每次动作使用独立临时文件，先验证本地程序和远端临时目录，再用 SFTP 传输并复核摘要。结束后仅移除本次创建且摘要匹配的文件。连接完全丢失时，错误信息会显示待核对的临时文件名。

持续采集分为程序就绪、通道就绪、逐点数据和最终状态四类事件。主机按点号检查长度和累加范围。文件未建好不允许启动采集。缺少终态、计数不符、子进程失败、串口关闭或退出序列未确认均不能标为完成。SSH 控制管道只接受通信阶段确认、心跳和停止信号。

`tools.check` 与 `tools.check_desktop` 均使用模拟输入。另有显式实机验收入口 `python -m tools.verify.desktop.bench --isolated --port <已核实端口> <已有记录目录>`，会运行真实的 6 秒空载 OCPT 并在中途添加标记。可选 `--spot` 先读取单次空载输入，`--stop` 在标记后提前停止。只有已断开电极夹且仪器空闲时才能使用。

从实验电脑运行已安装的桌面成品时，优先用[本机台架验收](lab-installation.md#安装后的台架验收)。`--local-bench` 覆盖 OCPT、ECN 两种断夹输入及 23 种内置电阻方法。需要明确的断夹确认和新日志。`--method OCPT --stop` 单独检查收到数据后提前停止。整组采用既有低幅台架设置，末项 IMP 覆盖 80 kHz 至 0.1 Hz。需要继续独立复算时，将同一批 VLT 交给 `tools.verify.acquisition.recorded_suite`。记录重开和独立复算分开统计。

若需要单独复核内置电阻的零电位启动检查，可在工作站空闲、外部电极夹全部断开的条件下执行 `python -m tools.verify.acquisition.link_check --isolated --port <已核对端口> --baud 115200 --imp-check`。该选项切换仪器至检查路径，核对固件、配置、标定和一次 0 mV 启动读数，随即退出。不会装入波形或扫频。若读数超限，保留原始诊断，核对退出和关闭状态，先检查仪器与接线。

可另选 `--internal` 加 CV、i-t、CA、CC、DPV、NPV、SWV、DNPV、DPA、DDPA、TPA、ACV、SHACV、IMP、IMPE 或 IMPT 做内置电阻实机验收，不能与 `--spot` 合用。程序检查运行中标记、停止后端口状态、从记录重开到标记位置、数据来源和界面统计。默认不访问工作站的原厂比对可运行 `python -X utf8 -m tools.verify.acquisition.dummy <21.02主程序>`。交流方法另运行 `python -X utf8 -m tools.verify.acquisition.alternating <21.02主程序>`，覆盖波形表、主机计时、三路结果和退出。定频阻抗用 `python -X utf8 -m tools.verify.acquisition.spectral <21.02主程序>` 核对两路 ADC、频率选择、正反向设定、通信次序和复阻抗结果。扫频阻抗用 `python -X utf8 -m tools.verify.acquisition.frequency <21.02主程序>` 对照 29 组频段和密度组合、截断和外接选择，同时核对两张低频正弦表。`--internal IMP` 默认跑 80 kHz 至 0.1 Hz 的 60 点，`--stop` 在 1 Hz 至 0.1 Hz 的低频段验证中断与重开。详见[实测条件与异常记录](verification/接收核查.md#定频阻抗)。


## WE1 固定诊断与离线复算

[外接核查范围](verification/WE1外接负载核查.md)与[执行规范](../AGENTS.md)分别记录已验证设置和开发方式。工具默认不接触硬件，复算命令只读本地 JSON。

~~~powershell
python -X utf8 -m tools.verify.acquisition.we1_records <JSON文件...> --output <新目录> --vlt --preview --require-pairs
~~~

每份记录先从原码和标定独立重算，再导出并回读 CSV/VLT，最后用桌面控制器逐通道预览。--audit-only 仅输出审计清单，适合检查历史成功和失败。配对检查要求七种方法的标准正反向，CP 段数边界不能替代标准配对。预览不创建窗口、不访问串口或 SSH。

需要硬件检查时使用独立构建入口 tools.build_we1_check。无参数或缺接线确认不打开串口。`--firmware --we1-connected --port <已核实端口>` 只检查回显和固件，完成后关闭串口。`--suite` 已通过六种默认方法的正反向整组真机核查，详见 [WE1 外接负载核查](verification/WE1外接负载核查.md#2026-12-30-独立连接与批量复测)。

整组诊断输出的 .jsonl 日志可直接作为 we1_records 的输入，逐行复算和归档，失败行保留原因。无需手工拆分或创建临时 JSON 副本。

桌面成品还提供 `--local-we1`，使用与 GUI 相同的本机采集、状态锁和 VLT 保存路径，独立于 SSH 配置。拼写、端口格式、输出文件名和接线确认有误时直接停止。每次输入一个新的绝对路径 `.jsonl` 日志文件。开始前需把 WE1 无源模拟电路接线核实清楚，不能用于真实样品。

~~~powershell
& '<安装目录>\VoltLab Studio.exe' --local-we1 --port COM3 --we1-connected --method i-t --log 'C:\已存在的验收目录\we1-it.jsonl'
~~~

在已确认两个 RDE 口空置时可用 `--suite --rde-disconnected` 替换 `--method i-t`，一次运行七种固定程序的正反向。另选 `--method i-t --stop` 核对第一帧后停止。退出未确认后，`--recover-after-power-cycle` 只供已经现场断电重启、端口仍被锁定且 WE1 接线正确时执行。中断前数据、状态和失败原因按实际保存，测试命令不自动重试。
