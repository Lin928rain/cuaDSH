# cuaDSH

让 Cua Driver 随 Windows 上的 DeepSeek Harness 启动。`cuaDSH` 是 DSH 插件，安装包名为 `cuadsh`。适配 DSH `0.2.2-rc.5` 和 Cua Driver `0.73.1`。

DSH 启动 Profile 时，插件检查 Cua Driver 的共享守护进程。已有服务就复用。已有 Windows 计划任务时沿用它的启动设置，否则在当前桌面会话里隐藏启动 `cua-driver serve`。共享服务可以继续供其他客户端使用，退出 DSH 时会保留。启动失败会记到 DSH 的日志，聊天仍然可用。

普通对话里，Agent 只看到官方 `cua-driver` Skill 的简短描述。在一轮对话里打开 Skill 后，该 Agent 才看到 `cua_driver` 入口。它可以通过 `describe` 读取单个 CUA 工具的参数，或者通过 `call` 调用具体工具。一轮结束后入口隐藏。

入口通过私有 MCP 连接访问共享守护进程，复用 CUA 的权限、会话和截图能力。无需更改 DSH 的 PowerShell 沙箱或使用 `toolLoading`。

## 安装

1. 安装 Cua Driver，确认 `cua-driver --version` 可用。官方 Skill 可放在 `~/.agents/skills/cua-driver/SKILL.md`，已有副本可直接使用。没有副本时，可运行 `cua-driver skills install` 安装官方 Skill。
2. 从 [v0.1.0 Release](https://github.com/Lin928rain/cuaDSH/releases/tag/v0.1.0) 下载 `cuadsh-0.1.0.tgz`，或在源码目录运行 `npm pack`。在安装包所在目录运行下面的命令。如果使用 Web Profile，将命令里的 `desktop` 改为 `web`。

   ```powershell
   dsh plugin --profile desktop add ./cuadsh-0.1.0.tgz
   ```

3. 如果该 Profile 仍启用了 Cua Driver MCP，停用那条配置以移除常驻工具声明。重启 DSH 后，在启用了 Skill 的预设里开一个新对话。让 Agent 打开 `cua-driver` Skill，并用 `cua_driver` 查询 `list_windows` 的参数即可验证。

插件从 DSH 的 `PATH` 或 Windows 常用安装目录查找 `cua-driver.exe`。需要指定其他安装时，在该 Profile 的 `cordis.patch.yml` 加入下面的覆盖项，并填入可执行文件的绝对路径。

```yaml
- id: cuadsh
  config:
    driverPath: 'C:\path\to\cua-driver.exe'
```

运行 `dsh plugin --profile desktop remove cuadsh` 并重启 DSH 可卸载插件。
