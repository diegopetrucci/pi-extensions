# brrr

A pi extension that sends [brrr](https://brrr.now) push notifications when pi has fully settled and is ready for input.

## Install

### Standalone npm package

```bash
pi install npm:@diegopetrucci/pi-brrr
```

### Collection package

```bash
pi install npm:@diegopetrucci/pi-extensions
```

### GitHub package

```bash
pi install git:github.com/diegopetrucci/pi-extensions
```

Then reload pi:

```text
/reload
```

## Configuration

Config is global only. The extension reads one file and merges it over the defaults:

- `~/<pi-config-dir>/agent/extensions/brrr.json`

Here `<pi-config-dir>` is Pi's runtime config directory name (`CONFIG_DIR_NAME`; `.pi` by default).

Project config (`<project>/<pi-config-dir>/brrr.json`) is no longer read. Pi trusts a folder without asking when it has no protected resources of its own and no saved decision, so a repository containing only this file could send your notifications, including the agent's answer, to another webhook. Move any project settings you want to keep to the global file.

The default config expects your webhook in `BRRR_WEBHOOK_URL`:

```bash
export BRRR_WEBHOOK_URL='https://api.brrr.now/v1/br_...'
```

A ready-to-copy sample file is included at [`brrr.example.json`](./brrr.example.json).

Example:

```json
{
  "enabled": true,
  "onlyWhenInteractive": true,
  "webhook": "$BRRR_WEBHOOK_URL",
  "idleSeconds": 20,
  "title": "Pi finished",
  "message": "Pi finished working in '{project}'.",
  "includeLastAssistantMessage": true,
  "sound": "",
  "openUrl": "",
  "imageUrl": ""
}
```

## Commands

- `/brrr` shows whether notifications are enabled, whether the webhook resolves, and the idle threshold.

## Config fields

- `enabled`: master on/off switch
- `onlyWhenInteractive`: skip notifications in print / non-UI mode
- `webhook`: brrr webhook URL or an environment reference like `$BRRR_WEBHOOK_URL`
- `idleSeconds`: only send when macOS has been idle for at least this many seconds; set to `null` to disable idle gating
- `title`: notification title; supports `{project}` and `{cwd}`
- `message`: fallback notification body; supports `{project}` and `{cwd}`
- `includeLastAssistantMessage`: use the final assistant message as the notification body when available
- `sound`: optional brrr sound value
- `openUrl`: optional URL to open from the notification
- `imageUrl`: optional image URL

## Notes

- Hooks the `agent_settled` event so automatic retries, compaction retries, and queued follow-ups do not trigger intermediate notifications.
- The extension sends directly to the brrr webhook; it does not require the `brrr` CLI at runtime.
- Idle skip is macOS-only. By default, notifications are skipped unless the Mac has been idle for at least 20 seconds. Non-macOS always notifies.
