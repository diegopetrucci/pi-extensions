# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.21] - 2026-12-18

- Opening the report on Windows no longer goes through a shell: it uses the absolute System32 `rundll32.exe` instead of `cmd /c start`.

## [0.1.20] - 2026-11-27

- Bash truncation note matches Pi 1.7.0: it names the saved output path, the save error, or plain `Output truncated`.
- Bash tool results show why full output could not be saved (`fullOutputError`).

## [0.1.19] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
