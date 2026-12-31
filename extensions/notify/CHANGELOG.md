# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.25] - 2026-12-31

- **Security:** A repository that Pi trusted without asking could run a shell command through `sound.command` in its project `notify.json`.
- **Breaking:** Project `notify.json` is no longer read. Move any settings you want to keep to the global file, `~/.pi/agent/extensions/notify.json` by default.
- Notifications now use the session's name, or else the project folder's, as the title and show the start of the agent's last answer, instead of `Pi` and `Ready for input`. Aborted and failed runs say so.
- The answer can appear on your lock screen and in notification history. Set `includeLastAssistantMessage` to `false` to keep it out.
- The preview is one line of plain text of at most 240 characters. Markdown marks, link addresses and code blocks are left out, nested list text is kept, and an answer that is only code shows the start of the code.
- A `title` or `body` you set is still used instead. If you copied `notify.example.json`, remove those two lines to get the new texts.
- Windows toasts now show the title above the body and come from `Pi` instead of from your title.
- Curly quotes no longer break Windows notifications, and on Linux a title or body starting with `-` is no longer read as a `notify-send` option.

## [0.1.24] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- No other user-facing changes; the rest is internal.

## [0.1.23] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.22] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
