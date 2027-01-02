"""Windows desktop entry point for both python -m voltlab and PyInstaller."""

import argparse
import sys
from pathlib import Path

from voltlab import __version__
from voltlab.desktop.assets import validate_bridge, validate_resources


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] in ("--local-we1", "--local-bench"):
        import matplotlib

        matplotlib.use("Agg")
        if argv[0] == "--local-bench":
            from voltlab.desktop.local_bench import local_bench

            return local_bench(argv[1:])
        from voltlab.desktop.local_we1 import local_we1

        return local_we1(argv[1:])
    parser = argparse.ArgumentParser(
        prog="voltlab", description="VoltLab 电化学工作站", allow_abbrev=False
    )
    parser.add_argument("--version", action="version", version=f"VoltLab {__version__}")
    verify = parser.add_mutually_exclusive_group()
    verify.add_argument(
        "--check-station", action="store_true", help="检查指定实验电脑的端口状态，不打开串口"
    )
    verify.add_argument(
        "--check-renderers", action="store_true", help="检查界面资源和离线计算渲染，不打开设备"
    )
    verify.add_argument(
        "--check-local", metavar="新报告.json", type=Path, help="检查本机安装和 USB 枚举，不打开串口"
    )
    verify.add_argument(
        "--check-standalone-opju",
        metavar="空目录",
        type=Path,
        help="仅在指定空目录核验独立 OPJU 模板及合成导出，不接触设备或 Origin",
    )
    parser.add_argument("--use-registered-profile", action="store_true", help="仅用于受控测试，普通测量不读取本机测试配置")
    parser.add_argument("--register-sample-profile", metavar="核准配置.json", type=Path,
                        help="本机技术人员一次性注册核准的样品配置（绝对路径）")
    parser.add_argument("--clear-sample-profile", action="store_true",
                        help="删除本机已注册样品配置，不打开设备")
    parser.add_argument("--sample-profile-sha256", metavar="核准SHA256",
                        help="注册时提供独立核准的配置摘要，普通启动不需要")
    parser.add_argument("project", nargs="?", type=Path, help="打开项目、记录或 CHI 实验数据")
    parser.add_argument("more", nargs="*", type=Path, help="多份 BIN、TXT 或 CSV 可一起打开")
    args = parser.parse_args(argv)
    if (args.register_sample_profile is None) != (args.sample_profile_sha256 is None):
        parser.error("注册样品配置时，绝对路径和独立核准 SHA-256 必须成对提供")
    if args.register_sample_profile is not None or args.clear_sample_profile:
        if (args.register_sample_profile is not None and args.clear_sample_profile
                or args.project is not None or args.more
                or any((args.check_local, args.check_station, args.check_renderers, args.check_standalone_opju))):
            parser.error("注册或清除样品配置须单独执行，不打开设备或项目")
        from voltlab.desktop import sample_profile

        try:
            if args.clear_sample_profile:
                sample_profile.clear()
                print("已清除本机样品注册配置。")
            else:
                sample_profile.register(args.register_sample_profile, args.sample_profile_sha256)
                print("已登记受控测试配置。普通测量不使用这份配置。")
        except (ValueError, OSError, RecursionError) as exc:
            parser.error("独立样品配置未就绪：" + str(exc))
        return 0
    if args.check_standalone_opju:
        from voltlab.desktop.standalone_check import check

        return 2 if args.project is not None or args.more else check(args.check_standalone_opju)
    if args.check_local:
        from voltlab.desktop.readiness import check

        return 2 if args.project is not None else check(args.check_local)
    if args.check_station:
        from voltlab.acquisition.station import configured

        try:
            target = configured()
            if not target or args.project is not None:
                return 2
            target.check()
        except (ValueError, OSError):
            return 1
        return 0
    if sys.platform == "win32":
        try:
            validate_bridge()
        except RuntimeError as exc:
            if sys.stderr is not None:
                print(exc, file=sys.stderr)
            elif not args.check_renderers:
                from ctypes import windll

                windll.user32.MessageBoxW(None, str(exc), "VoltLab", 0x10)
            return 1

    import matplotlib

    matplotlib.use("Agg")
    if args.check_renderers:
        try:
            from voltlab.desktop.checks import check_renderers

            if args.project is not None:
                paths = (args.project, *args.more)
                if args.more or args.project.suffix.lower() not in (".vlproj", ".vlt"):
                    from voltlab.desktop.controllers.files import read_signals

                    items, errors = read_signals(paths)
                    if errors or not items:
                        raise ValueError("\n".join(errors) or "没有数据")
                elif args.project.suffix.lower() == ".vlt":
                    from voltlab.desktop.app import Api
                    from voltlab.desktop.controllers.history import open_record

                    open_record(Api(), args.project)
                else:
                    from voltlab.workflow import projects

                    projects.load(args.project)
            validate_resources()
            check_renderers()
        except Exception:
            if getattr(sys, "frozen", False):
                return 1
            raise
        return 0

    import webview

    from voltlab.desktop import sample_profile
    from voltlab.desktop.windows import Windows

    binding, profile_problem = None, None
    try:
        if args.use_registered_profile:
            binding = sample_profile.configured()
            if binding is None:
                raise ValueError("未登记测试配置")
    except (ValueError, OSError, RecursionError) as exc:
        profile_problem = "已注册样品配置未就绪：" + str(exc) + "。未启用样品输出；请重新核准并注册。"
    windows = Windows(sample_binding=binding)
    if profile_problem:
        print(profile_problem, file=sys.stderr)
    try:
        if profile_problem and args.project is None:
            windows.create(problem=profile_problem)
        else:
            windows.startup(args.project, args.more)
        webview.start(gui="edgechromium")
    finally:
        windows.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
