# noetime

A zero-dependency, local-first timestamped snippet and task note-taking web app. Runs directly from `index.html` over `file://` or any static HTTP server, with all data persisted in `localStorage`.

## Features

- **Instant Timestamped Composer**: Auto-focused snippet composer with a live clock, `⌘/Ctrl + Enter` save shortcut, optional header pinning for rapid-fire notes, and a sticky minified bar on scroll.
- **Nested `#` Tags**: Supports nested tags with spaces in segments (e.g. `#work/project 1/etc`) in both the optional header and inline within the note body, with autocomplete, a collapsible sidebar tag tree, and automatic tag inheritance when filtering.
- **Timeline, List & Agenda Views**:
  - **Timeline**: **Dynamic** (exact per-snippet timestamps with elapsed gap indicators) or **Every 5m** (fixed 5-minute increment slots), with **12h/24h** clock toggle, independent timeline date and intra-day time ordering, and clickable day-header calendar popovers.
  - **List**: Flat chronological snippet list.
  - **By Due Date**: Agenda view grouping tasks by due status.
- **Task Management**: Optional task mode with due date/time, quick date pills (`Today`, `Tomorrow`, `+7d`), priority (`Low`, `Normal`, `Medium`, `High`), reminders, recurring schedules (`Daily`, `Weekly`, `Monthly`, `Yearly` based on due or completion date), and statuses (`Open`, `Completed`, `Cancelled`, `Won't Do`).
- **Local Persistence & Portability**: Stored in `localStorage` (`noetime.snippets.v1`, `noetime.prefs.v1`, `noetime.demoVersion`), with JSON export/import, light/dark theme toggle, and built-in demo data (`Clear Demo` / restore).

## Quick Start

Open [`index.html`](index.html) directly in a browser, or serve the directory with any static server:

```sh
python3 -m http.server 8000
```

## Project Structure

| Path | Description |
|---|---|
| `index.html` | Application markup and UI structure |
| `styles.css` | Styling, light/dark themes, and responsive layout |
| `app.js` | Pure core logic (`globalThis.NoetimeCore`) and DOM application |
| `tests/core.test.js` | Pure-logic unit tests executed in JavaScriptCore (`jsc`) |
| `scripts/test.sh` | Run `tests/core.test.js` (`scripts/test.sh [-q] [filter]`) |
| `scripts/check-dom-ids.sh` | Verify every `getElementById` in `app.js` exists in `index.html` |
| `scripts/gen-codebase-map.sh` | Regenerate `docs/CODEBASE_MAP.md` |
| `scripts/verify.sh` | Full pre-commit validation suite |
| `docs/CODEBASE_MAP.md` | Generated line-number index for `app.js`, `styles.css`, and `index.html` |

## Development & Verification

Run the pure-logic unit tests (macOS JavaScriptCore) or the full verification suite:

```sh
scripts/test.sh
scripts/verify.sh
```
