# noetime

A zero-dependency, local-first timestamped snippet and task note-taking web app. Runs directly from [`index.html`](index.html) (landing page) and [`app.html`](app.html) over `file://` or any static HTTP server, with all data persisted in `localStorage` and `IndexedDB`.

## Features

- **Instant Timestamped Composer**: Auto-focused snippet composer with a live clock, `⌘/Ctrl + Enter` save shortcut, optional header pinning for rapid-fire notes, and a sticky minified bar on scroll.
- **Nested `#` Tags**: Supports nested tags with spaces in segments (e.g. `#work/project 1/etc`) in both the optional header and inline within the note body, with autocomplete, a collapsible sidebar tag tree, and automatic tag inheritance when filtering.
- **Timeline, List & Day Views**:
  - **Timeline**: Dynamic timeline using exact per-snippet timestamps with elapsed gap indicators, **12h/24h** clock toggle, independent timeline date and intra-day time ordering, and clickable day-header calendar popovers.
  - **List**: Flat chronological snippet list.
  - **Day**: Focused single-day view with day navigation and scroll/keyboard switching.
- **Task Management**: Optional task mode with due date/time, quick date pills (`Today`, `Tomorrow`, `+7d`), priority (`Low`, `Normal`, `Medium`, `High`), reminders, recurring schedules (`Daily`, `Weekly`, `Monthly`, `Yearly` based on due or completion date), and statuses (`Open`, `Completed`, `Cancelled`, `Won't Do`).
- **Local Persistence & Portability**: Stored in `localStorage` (`noetime.snippets.v1`, `noetime.prefs.v1`), with JSON export/import and light/dark theme toggle.

## Quick Start

Open [`index.html`](index.html) directly in a browser for the landing page (linking to [`app.html`](app.html) and the sandboxed demos, including [`index-demo.html`](index-demo.html)), or serve the directory with any static server:

```sh
python3 -m http.server 8000
```

To delete and randomly regenerate the demo dataset (`demo-data.js` spanning 15 days back, 15 days ahead, and all snippet/task statuses):

```sh
scripts/gen-demo-data.sh
```

Or regenerate the 864-combination task demo (`index-demo-combinations.html` + `demo-combinations-data.js`) or the full 4,608-combination demo (`index-demo-4608.html` + `demo-4608-data.js`):

```sh
scripts/gen-demo-combinations.sh
scripts/gen-demo-4608.sh
```

## Project Structure

| Path | Description |
|---|---|
| `index.html` | Landing page linking to the app (`app.html`) and standalone demos |
| `app.html` | Application markup and UI structure |
| `index-demo.html` | Standalone demo page using isolated `localStorage` keys and `demo-data.js` |
| `demo-data.js` | Generated demo dataset loaded by `index-demo.html` |
| `index-demo-combinations.html` | Standalone demo page showing all 864 task combinations (status × priority × reminder × repeat) |
| `demo-combinations-data.js` | Generated 864-combination dataset loaded by `index-demo-combinations.html` |
| `index-demo-4608.html` | Standalone demo page showing all 4,608 task combinations ((scheduled 864 + unscheduled 288) × 4 tag placements) |
| `demo-4608-data.js` | Generated 4,608-combination dataset loaded by `index-demo-4608.html` |
| `styles.css` | Styling, light/dark themes, and responsive layout |
| `favicon.svg` | Timeline Nodes SVG favicon linked across all pages |
| `app.js` | Pure core logic (`globalThis.NoetimeCore`) and DOM application |
| `tests/core.test.js` | Pure-logic unit tests executed in JavaScriptCore (`jsc`) |
| `scripts/test.sh` | Run `tests/core.test.js` (`scripts/test.sh [-q] [filter]`) |
| `scripts/check-dom-ids.sh` | Verify every `getElementById` in `app.js` exists in `app.html` and demo HTML pages |
| `scripts/gen-demo-data.sh` | Delete and randomly regenerate `demo-data.js` |
| `scripts/gen-demo-combinations.sh` | Delete and regenerate `demo-combinations-data.js` (864 combinations) |
| `scripts/gen-demo-4608.sh` | Delete and regenerate `demo-4608-data.js` (4,608 combinations) |
| `scripts/gen-codebase-map.sh` | Regenerate `docs/CODEBASE_MAP.md` |
| `scripts/verify.sh` | Full pre-commit validation suite |
| `docs/CODEBASE_MAP.md` | Generated line-number index for `app.js`, `styles.css`, and `index.html` |
| `LICENSE.md` | PolyForm Shield License 1.0.0 terms |
| `NOTICE` | Required copyright notice for redistributions |

## Development & Verification

Run the pure-logic unit tests (macOS JavaScriptCore) or the full verification suite:

```sh
scripts/test.sh
scripts/verify.sh
```

## License

This project is licensed under the [PolyForm Shield License 1.0.0](LICENSE.md) (`PolyForm-Shield-1.0.0`).

```text
Required Notice: Copyright 2026 orgaworks (https://github.com/orgaworks/noetime)
```
