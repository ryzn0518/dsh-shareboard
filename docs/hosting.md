# Sharing beyond your own browser

[English](#run-the-server) · [中文](#让同事在自己的设备打开网页)

## Run the server

The plugin includes a local viewer. DSH and the viewer share a SQLite directory. Leave the viewer running so published pages remain available when you close DSH Web. Use one trusted OS account per installation. Keep this directory on local disk.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SHAREBOARD_HOME` | `~/.dsh-shareboard` | Absolute path for the SQLite database and its sidecar files. On Unix use a dedicated private directory with mode 0700. |
| `SHAREBOARD_PORT` | `4178` | Loopback port on 127.0.0.1. |
| `SHAREBOARD_ORIGIN` | `http://127.0.0.1:4178` | Canonical browser origin. For team use, set a dedicated HTTPS origin with no path, query or trailing slash. |

Use matching settings in the shell or process manager that starts Shareboard, the terminal that issues sign-in links and the DSH process. Keep the service private to your intended network. Replace the example domain with one you control.

```sh
export SHAREBOARD_HOME="$HOME/.dsh-shareboard"
export SHAREBOARD_PORT=4178
export SHAREBOARD_ORIGIN=https://pages.example.org
"${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/.bin/dsh-shareboard" serve
```

Point a TLS reverse proxy on that host at the loopback port. Preserve the original Host, Origin, cookies, browser Fetch Metadata headers and response security headers. Disable caching, avoid logging request bodies or cookies, and apply suitable request and resource limits. A minimal [Caddy](https://caddyserver.com/docs/quick-starts/reverse-proxy) site block follows. Configure DNS, certificate issuance and network policy for your environment.

```caddyfile
pages.example.org {
    reverse_proxy 127.0.0.1:4178
}
```

1. Check `https://pages.example.org/healthz` for `{"ok":true}`. This only checks HTTP reachability.
2. In a separate private terminal with the same settings, run `dsh plugin --profile web exec dsh-shareboard login`. Open the generated URL and confirm the publisher identity. Never share that URL.
3. Create a sample page, verify the preview and publish it. Invite a test reader using a second browser profile. Confirm that the regular link alone gives a signed-out visitor no content.
4. Close DSH. Reload the page in the reader profile. Then block that member in **Sharing** and reload again. Confirm that the page is now restricted.

The viewer is part of the Web profile. Launch the executable directly to keep the DSH plugin manager available. Reserve `dsh plugin exec` for short commands like `login`. If a previous `serve` command is holding the plugin manager lock, stop that command with Ctrl+C in its terminal and use the executable above.

## Operations

- Keep the server alive under a process manager of your choice. Do not put sign-in URLs into service logs. A service restart preserves pages and unexpired sessions when the same data directory is reused.
- For an offline backup, stop both writers, copy the entire private directory to protected storage and restart them. Restoring an old database can bring old permissions and sessions back. Check membership before reopening access.
- Every saved version includes the full file. Monitor available disk space. This early release has no automatic history pruning or schema migration service.
- For an empty workspace, check that the two processes use the same account and home. For an unexpected host or origin error, check the HTTPS hostname and proxy settings. For a blank chart, inline any external CSS, scripts, fonts or data and use a current browser.
- For details about sessions, capability links, tool privileges and untrusted HTML, read [SECURITY.md](../SECURITY.md).

## 让同事在自己的设备打开网页

1. 使用一台同事能访问的主机。Shareboard 与 DSH 由同一个受信任的系统账号运行，共用本地数据目录。默认本机地址仅用来试用。
2. 将上方示例里的域名换成自己的专用 HTTPS 域名。给发布服务、登录命令和 DSH 设置相同的三个环境变量，目录使用绝对路径。反向代理需保留原始 Host、Origin、浏览器请求标头和服务器安全响应头，禁用缓存。只允许预期网络访问。
3. 用 `"${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/.bin/dsh-shareboard" serve` 启动插件内置的网页服务。另开私有终端运行 `dsh plugin --profile web exec dsh-shareboard login`，在浏览器登录。发布者登录链接只供本人使用。
4. 创建并发布示例。用第二个浏览器验证一次性邀请、固定链接和撤权。确认退出 DSH 后仍能打开已发布页面。分享给其他同事时，私发各自的邀请，日常使用固定链接。
5. 保持发布服务运行。备份时先停写，再完整备份私有目录。恢复历史备份后需要重新检查成员、会话和授权。每个版本都存完整 HTML，请留意磁盘用量。
