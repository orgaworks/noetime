# Project Instructions — noetime

## Git Workflow
- **Commit each verified change incrementally**: After making a logical change and verifying it passes checks, stage and commit the modified/added files with a clear, descriptive commit message.
- Do not push to any remote unless explicitly requested.

## App Architecture
- Keep noetime a zero-dependency static HTML/CSS/JS application (`index.html` landing page, `app.html` application, `styles.css`, `app.js`).
- Ensure the app continues to work when opened directly via `file://` as well as over HTTP: do not use `<script type="module">` or local `fetch()` calls.
- Render all user-supplied text (titles, tags, snippet bodies) safely using `textContent` / `document.createTextNode` rather than `innerHTML`.

## Core Conventions
- Support nested `#`-prefixed tags (including spaces in segments, e.g. `#work/project 1/etc`) both in the optional header (direct) and in the note body (inline).
- Keep pure parsing, tag-tree, and dynamic timeline grouping functions exported on `globalThis.NoetimeCore` and guarded so `app.js` executes cleanly in non-DOM environments.
- Preserve automatic timestamping and dynamic timeline ordering (exact per-snippet timestamps with elapsed gap indicators).

## Verification
- Before committing code changes, run pure-logic tests with `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc` loading `app.js`.
- Verify that every `getElementById` reference in `app.js` exists in `app.html` (and demo HTML pages).

## Token-Efficiency & Navigation Rules

To minimize context and token usage on every change:

1. **Navigate via `docs/CODEBASE_MAP.md` first:** Read `docs/CODEBASE_MAP.md` (or run `grep -n`) before opening large files in `src/` or `tests/`, then read only bounded line ranges (`StartLine`/`EndLine`) rather than entire multi-thousand-line files.
2. **Scope diffs and searches to source:** Default to `git diff --stat` or path-scoped diffs (`git diff -- src/ tests/ build/ scripts/`). Never run un-scoped `git diff` across `dist/` or `data/`.
3. **Never read build artifacts, lockfiles, or raw data dumps:** Do not open files in `dist/`, `data/output/`, or lockfiles. Only inspect `data/input/` via targeted CLI summaries (e.g., `head -n 20`, `wc -l`, or schema validators in `scripts/`) unless a task explicitly requires inspecting a specific record.
4. **Bound doc and changelog reads:** Read only the top ~30 lines of `CHANGELOG.md` when inspecting or updating release history.
5. **Target and quiet test runs during iteration:** Run filtered, quiet test commands while iterating (e.g., `<test-cmd> --filter <name> -q`); run the full build and validation suite once at the end with quiet output (`<build-cmd> -q && <test-cmd> -q`) before committing.
6. **Automate multi-file updates & map generation:** Use helper scripts in `scripts/` (such as version bumpers, scaffolders, and map generators) instead of manually reading and editing boilerplate across multiple files. Keep `docs/CODEBASE_MAP.md` updated whenever symbols or files are added or renamed.
7. **Delegate broad multi-file exploration:** When a lookup spans multiple large files or directories, delegate it to a lightweight, read-only subagent instructed to return only exact file paths, symbol names, and line ranges so raw search dumps do not enter the main conversation context.
8. **Keep conversations focused and compact:** On long sessions or when switching to an unrelated feature or bugfix, recommend `/compact` or starting a fresh conversation so prior tool outputs do not compound input tokens across turns.

## Atomic Git Commit Policy

Every logical change must be committed individually as soon as it is complete and verified, so any single change can be cleanly reverted (`git revert <hash>`) without undoing unrelated work. Leave `git status` clean (`nothing to commit, working tree clean`) before finishing your task.

1. **One logical change per commit:** Never bundle unrelated edits into a single commit (e.g., do not mix a refactor, a bug fix, a new feature, and a test update in one commit).
2. **Commit incrementally during multi-step tasks:** When a task requires multiple distinct changes (such as refactoring a helper, adding a feature, and updating docs), finish, verify, and commit Step 1 before starting Step 2.
3. **Separate structural changes from behavior changes:** Perform code formatting, file renames, or pure refactors in their own `refactor:` commit before making functional `feat:` or `fix:` changes.
4. **Inspect and stage explicitly:** Run `git status` and `git diff --stat` before staging. Stage intended paths explicitly (`git add <specific-files>`) or by hunk (`git add -p`) to separate mixed edits—never run `git add .` or `git add -A`, and never commit temporary files, `.DS_Store`, `__pycache__/`, or ephemeral files in `data/output/`.
5. **Keep every commit self-contained and passing:** Each commit must leave the codebase in a valid, buildable state with its corresponding unit tests updated and passing (`<test-cmd> -q`) so `git bisect` and `git revert` remain safe at any commit.
6. **Use Conventional Commits:** Write a clear, single-purpose commit subject using `feat:`, `fix:`, `refactor:`, `test:`, `docs:`, or `chore:` so the commit's exact scope is obvious in `git log --oneline`.
7. **History & Remote Safety:** Do not amend pushed commits, force-push, rewrite shared history, or push to a remote repository unless explicitly asked.
