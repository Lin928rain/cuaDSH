# cuaDSH

让 Cua Driver 随 Windows 上的 DeepSeek Harness 启动。`cuaDSH` 是 DSH 插件，安装包名为 `cuadsh`。DSH 版本范围为 `>=0.2.2-rc.5 <1.0.0-0`，包含其间的预发布版。已在 `0.2.2-rc.5` 和 `0.3.0-rc.4` 验证按需加载。后续 0.x 版本如变更插件 API，可能仍需适配。

DSH 启动 Profile 时，插件检查 Cua Driver 的共享守护进程。已有服务就复用。默认沿用已注册的 Windows 计划任务，或者在当前桌面会话里隐藏启动 `cua-driver serve`。共享服务可以继续供其他客户端使用，退出 DSH 时会保留。启动失败会记到 DSH 的日志，聊天仍然可用。

普通对话里，Agent 只看到官方 `cua-driver` Skill 的简短描述。在一轮对话里打开 Skill 后，该 Agent 才看到 `cua_driver` 入口。它可以通过 `describe` 读取单个 CUA 工具的参数，或者通过 `call` 调用具体工具。一轮结束后入口隐藏。

入口通过私有 MCP 连接访问共享守护进程，复用 CUA 的权限、会话和截图能力。无需更改 DSH 的 PowerShell 沙箱或使用 `toolLoading`。

## 一键安装与更新

1. 安装 Cua Driver，确认 `cua-driver --version` 可用。官方 Skill 可放在 `~/.agents/skills/cua-driver/SKILL.md`，已有副本可直接使用。没有副本时，可运行 `cua-driver skills install` 安装官方 Skill。
2. 下载并双击 [update-cuaDSH.cmd](https://github.com/Lin928rain/cuaDSH/releases/latest/download/update-cuaDSH.cmd)。默认安装到 Desktop Profile。以后双击同一个文件即可检查更新，已是最新版时会直接退出。
3. 如果该 Profile 仍启用了 Cua Driver MCP，停用那条配置以移除常驻工具声明。重启 DSH 后，在启用了 Skill 的预设里开一个新对话。让 Agent 打开 `cua-driver` Skill，并用 `cua_driver` 查询 `list_windows` 的参数即可验证。

更新器从 GitHub 最新正式 Release 下载插件，核对 SHA-256 后调用 DSH 的插件管理命令。安装包保存在 `%LOCALAPPDATA%\cuaDSH\packages`，DSH 的锁文件会引用它。更新后重启 DSH。更新器只管理 cuaDSH 插件。

使用 Web Profile 时运行 `.\update-cuaDSH.cmd web`。更新器优先查找 Windows 已注册的 DSH 桌面安装，再查找 PATH。多版本共存时可通过环境变量 `CUADSH_CLI` 指定 `dsh.cmd` 或 `dsh.exe` 的完整路径。

手动安装可从 [GitHub Releases](https://github.com/Lin928rain/cuaDSH/releases) 下载对应版本的安装包，在下载目录运行 `dsh plugin --profile desktop add ./cuadsh-0.2.0.tgz`。

## 指定 Cua Driver

插件从 DSH 的 `PATH` 或 Windows 常用安装目录查找 `cua-driver.exe`。需要指定其他安装时，在该 Profile 的 `cordis.patch.yml` 加入下面的覆盖项，并填入可执行文件的绝对路径。

```yaml
- id: cuadsh
  config:
    driverPath: 'C:\path\to\cua-driver.exe'
```

## Cua Driver 启动参数

在同一个 `cordis.patch.yml` 的 `cuadsh` 配置中设置 `serveArgs`。只需授权附加已登录的 Chromium 浏览器时，可以保留 `standard` 模式并添加单项授权。

```yaml
- id: cuadsh
  config:
    serveArgs: ['--grant', 'existing-profile']
```

要使用 Cua Driver 的 `unrestricted` 模式，把数组改成 `['--dangerously-bypass-approvals']`。权限作用于共享 daemon，连接它的客户端都会使用该模式。

`serveArgs` 非空时，cuaDSH 会在没有 daemon 的情况下直接启动 `cua-driver serve`。运行中或正在启动的 daemon 会继续复用。首次切换时，在 CUA 空闲后退出 DSH、停止旧 daemon，再启动 DSH。如果 Windows 开机计划任务需要保留并会先启动 daemon，请在该任务的启动命令里设置相同参数。插件使用默认命名管道和 PID 文件。

## 浏览器工具

`get_browser_state` 的结构化结果包含 `target_id` 和 `tabs`，从目标标签页读取 `tab_id`。从 `browser_prepare` 到读取和操作标签页，每次调用都用同一个显式 `session`。继续下一轮时，可用 `/cua-driver` 重新激活入口，随后沿用该浏览器会话。

需要 Windows 前台辅助时，在允许前台操作的情况下给 `browser_prepare` 显式传 `delivery_mode: "foreground"`。绑定失败后先核对目标窗口，再决定是否重试。`run_script` 的可用工具由 Cua Driver 决定，浏览器流程可以通过单独调用相应工具完成。

运行 `dsh plugin --profile desktop remove cuadsh` 并重启 DSH 可卸载插件。
