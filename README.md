# Shareboard for DeepSeek Harness

[简体中文](README.zh-CN.md) · [Download the plugin](https://github.com/ryzn0518/dsh-shareboard/releases/tag/v0.1.1) · [MIT](LICENSE)

**Turn a chat or an HTML file into an interactive dashboard that your team can bookmark.** Shareboard is a DeepSeek Harness (DSH) plugin. Ask DSH to draft a report, check the numbers and publish a version for invited readers. Keep editing in any chat. Until you publish again, the same link still shows the last reviewed version.

![A private draft of a fictional print studio's monthly orders, with a channel filter](docs/workspace.png)

## Install

Use [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) Web `0.3.0-rc.2` or `0.4.0-rc.1`. Both versions were tested with Node.js 24.22.3. Run the following commands under one trusted operating system account.

```sh
dsh plugin --profile web add https://github.com/ryzn0518/dsh-shareboard/releases/download/v0.1.1/dsh-shareboard-0.1.1.tgz
"${DSH_HOME:-$HOME/.dsh}/profiles/web/node_modules/.bin/dsh-shareboard" serve
```

Run the installed viewer directly as shown above (macOS or Linux). A long-running `dsh plugin exec` command can hold the profile lock. Keep that terminal open. Open the private publisher URL printed there and select **Continue**. If the terminal only prints a service address, run `dsh plugin --profile web exec dsh-shareboard login` in a second private terminal. This URL signs you in as the publisher. Keep it to yourself.

Start or restart DSH Web in a separate terminal with `dsh web`. The plugin includes its own viewer, binds to `127.0.0.1:4178` by default and needs no separate application or account. You can close DSH Web while the viewer keeps serving published pages.

**The default address works on this computer only.** Use a [dedicated HTTPS origin](docs/hosting.md) before sharing with other devices.

## Try it

1. **Start from a chat.** Ask DSH to “Use Shareboard to draft a monthly orders dashboard with a channel filter and a chart of returns. Use fictional data and embed everything in the HTML.” Open the returned preview.
2. **Or bring your own HTML.** Choose **New → Import an HTML file → Save draft**. Try “Find my Weekly orders page in Shareboard. Add a line chart without changing the data. Save a new draft on that page.” You can also try the [sample](examples/studio.html) without a model.
3. **Review and publish.** Check the charts, the full HTML and the audience. Click **Publish v1** and confirm. New pages have no readers by default.
4. **Invite a reader.** Under **Sharing**, enter a nickname and click **Invite member**. Send the one-time sign-in link privately. To try both roles locally, open it in a separate browser profile.
5. **Share the regular link.** Readers bookmark the page URL. Select **Edit** to save v2, then compare the preview to the [reader view](docs/reader.png). Publish v2 when ready. Under **Versions**, you can restore any previous version as a new draft.

Interactive flowcharts work too. Try “Use Shareboard to draw intake, review, printing and delivery. Let a reader select a step to see what comes next.”

## Access rules

| Action | Result |
| --- | --- |
| Copy link | The URL stays stable. Copying it leaves permissions unchanged. |
| Invite member | The invitation grants access to this page and all team-wide pages. It can be redeemed once within 15 minutes. |
| Change link access | Choose individual grants or all current and future members. A page-specific block takes precedence. |
| Request access | A signed-in member can ask for a restricted page. The publisher approves or declines in **Review requests**. The reader sees the result in the same tab. |
| Remove from team | The member loses access to all pages and is signed out everywhere. |
| Unpublish | Readers lose access. Publishing again reuses the URL. |

## Scope

- One trusted publisher and invited readers per installation. Whoever redeems an invitation gets that member's access. Nicknames do not verify identity.
- The [four DSH tools](src/tools.js) create, list, read and edit drafts. The publisher reviews versions and changes permissions in the browser. The plugin never needs a model API key of its own.
- Use self-contained UTF-8 HTML up to 10 MiB per version, with inline scripts, styles and data. The viewer restricts external resources and network requests. To update the data, publish a new snapshot.
- **Readers get the complete published HTML, including hidden rows and fields.** Review it before publishing. Consider what content your DSH model provider receives before asking the agent to edit a private file.

[Security and trust](SECURITY.md) · [Host the viewer](docs/hosting.md) · [Contribute and test](CONTRIBUTING.md)
