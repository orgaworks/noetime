# Project Instructions — NoteTime

## Git Workflow
- **Commit each verified change incrementally**: After making a logical change and verifying it passes checks, stage and commit the modified/added files with a clear, descriptive commit message.
- Do not push to any remote unless explicitly requested.

## App Architecture
- Keep NoteTime a zero-dependency static HTML/CSS/JS application (`index.html`, `styles.css`, `app.js`).
- Ensure the app continues to work when opened directly via `file://` as well as over HTTP: do not use `<script type="module">` or local `fetch()` calls.
- Render all user-supplied text (titles, tags, snippet bodies) safely using `textContent` / `document.createTextNode` rather than `innerHTML`.

## Core Conventions
- Support nested `#`-prefixed tags (including spaces in segments, e.g. `#work/project 1/etc`) both in the optional header (direct) and in the note body (inline).
- Keep pure parsing, tag-tree, sample-data, and 5-minute timeline grouping functions exported on `globalThis.NoteTimeCore` and guarded so `app.js` executes cleanly in non-DOM environments.
- Preserve automatic timestamping and 5-minute increment timeline ordering (`Active` and `Every 5m` modes).

## Verification
- Before committing code changes, run pure-logic tests with `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc` loading `app.js`.
- Verify that every `getElementById` reference in `app.js` exists in `index.html`.
