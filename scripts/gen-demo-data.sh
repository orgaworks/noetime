#!/bin/sh
# Delete existing demo data and randomly generate demo-data.js covering:
# - 15 days prior through today (16 days total) for all snippet timestamps; tasks may still be due up to 15 days ahead
# - All snippet/timestamp statuses (created, manual, updated, manual+updated combinations)
# - All tag styles (untagged, header, inline, nested with spaces)
# - Rich Markdown blocks and inline formatting (headings, lists, checklists, quotes, code, links, hr)
# - All task statuses, priorities, due buckets, reminder presets, and recurrences
# Usage: scripts/gen-demo-data.sh
set -e
cd "$(dirname "$0")/.."

OUT="demo-data.js"
rm -f "$OUT"

python3 - "$OUT" <<'PY'
import datetime
import json
import os
import random
import sys
import time
import uuid

out_path = sys.argv[1]

now_dt = datetime.datetime.now().replace(microsecond=0)
now_ms = int(now_dt.timestamp() * 1000)
today = now_dt.date()

NESTED_TAGS = [
    "work/project alpha/backend",
    "work/project alpha/ui polish",
    "work/project alpha/release",
    "work/sprint 14/planning",
    "work/sprint 14/qa",
    "work/meetings/sync",
    "personal/health & fitness/cardio",
    "personal/health & fitness/sleep",
    "personal/home/errands",
    "personal/finance/taxes",
    "learning/systems/databases",
    "learning/languages/rust",
    "ideas/automation/scripts",
    "ideas/design/typography",
]

NOTE_HEADERS = [
    "Architecture notes",
    "Quick observation",
    "Session log",
    "Design check-in",
    "Reading highlight",
    "Debug trace",
    "Retrospective thought",
    "Daily checkpoint",
    "Benchmark memo",
    "Field note",
]

NOTE_BODIES = [
    "Captured baseline timing metrics before refactoring the storage helper.",
    "Confirmed edge-case handling around midnight rollover and local timezones.",
    "Simplified the filter pipeline so nested tags inherit cleanly down the tree.",
    "Noted a subtle layout alignment quirk when collapsing the left sidebar.",
    "Compared compact vs expanded card spacing on narrower desktop viewports.",
    "Sketching out faster keyboard shortcuts for jumping between date buckets.",
    "Verified export JSON round-trip preserves task history and recurrence rules.",
    "Double-checked dark theme contrast tokens for muted metadata badges.",
    "Reviewed cache invalidation assumptions after toggling between 12h and 24h.",
    "Jotted down follow-up ideas for grouping overdue items by priority.",
]

MARKDOWN_NOTE_BODIES = [
    (
        "## Live Markdown & Tag Parsing\n\n"
        "Supports **bold**, *italic*, ***both***, ~~deprecated~~, and `inlineCode()` right inside the editor.\n\n"
        "> Inline #tags stay live outside code blocks, while `#ignored` inside code stays literal."
    ),
    (
        "### Storage Migration Check\n\n"
        "1. Snapshot `localStorage` payload before schema bump\n"
        "2. Normalize legacy `updatedAt` timestamps\n"
        "3. Verify [JSON export spec](https://example.com/noetime-schema)\n\n"
        "---\n\n"
        "All checks passed on both `file://` and local HTTP."
    ),
    (
        "### Timeline Grouping Helper\n\n"
        "```js\n"
        "const groups = groupByDynamicTimeline(snippets, {\n"
        "  sortOrder: 'desc',\n"
        "  timeSortOrder: 'match'\n"
        "});\n"
        "```\n\n"
        "- Elapsed gap badges use *human-readable* intervals\n"
        "  - Minutes, hours, and multi-day spans\n"
        "- Zero external runtime dependencies"
    ),
    (
        "## Sprint Sync Takeaways\n\n"
        "- [x] Audit palette contrast ratios across all 7 themes\n"
        "- [x] Keep `NoetimeCore` pure for `jsc` tests\n"
        "- [ ] Document keyboard shortcuts (`⌘/Ctrl + B`, `⌘/Ctrl + I`, `⌘/Ctrl + E`)\n\n"
        "> Keep the composer **fast** so capturing a thought takes under two seconds."
    ),
    (
        "### Rust Ownership Reminder\n\n"
        "```rust\n"
        "fn summarize(items: &[Snippet]) -> usize {\n"
        "    items.iter().filter(|s| !s.body.is_empty()).count()\n"
        "}\n"
        "```\n\n"
        "Refer back to [The Rust Book](https://doc.rust-lang.org/book/) when revising lifetimes."
    ),
    (
        "## Weekly Reading Highlights\n\n"
        "- **Local-first software**: keep user data readable as plain Markdown + JSON\n"
        "- *Typography*: subtle `line-height` and spacing improve scan speed\n"
        "- ~~Old split preview pane~~ replaced with **in-place** formatting"
    ),
]

TASK_VERBS = [
    "Audit", "Finalize", "Ship", "Refactor", "Schedule", "Test",
    "Review", "Prepare", "Verify", "Clean up", "Update", "Draft",
]

TASK_OBJECTS = [
    "timeline gap formatting",
    "calendar decade navigation",
    "task status popover accessibility",
    "quarterly budget spreadsheet",
    "backup retention script",
    "mobile drawer focus trap",
    "tag autocomplete ranking",
    "keyboard shortcut cheatsheet",
    "sprint handoff checklist",
    "recurring reminder calculation",
    "local storage migration notes",
    "CSS color token consistency",
]

TASK_DETAILS = [
    "Check edge cases across both light and dark themes.",
    "Confirm behavior over file:// as well as local HTTP server.",
    "Keep changes isolated and verify with unit tests before wrapping up.",
    "Coordinate timing with upcoming milestone window.",
    "Ensure empty states and filters update counts immediately.",
    "Validate timestamps in both 12-hour and 24-hour clock modes.",
]

MARKDOWN_TASK_DETAILS = [
    (
        "- [x] Reproduce issue in Safari and Chrome\n"
        "- [ ] Add unit test in `tests/core.test.js`\n"
        "- [ ] Run `scripts/verify.sh` before committing"
    ),
    (
        "Steps to complete:\n\n"
        "1. Verify **keyboard navigation** (`⌘/Ctrl + Enter`)\n"
        "2. Check `contenteditable` paste & undo behavior\n"
        "3. Confirm *zero* console errors"
    ),
    (
        "> Remember to test both **12h** and **24h** clock modes.\n\n"
        "- [ ] Validate overdue badge styling\n"
        "- [ ] Check mobile drawer layout"
    ),
    (
        "Review [release checklist](https://example.com/release) and clean up ~~stale flags~~:\n\n"
        "- Verify `demo-data.js` bundle version bump\n"
        "- Confirm export/import round-trip"
    ),
]


def to_ms(dt: datetime.datetime) -> int:
    return int(dt.timestamp() * 1000)


def day_dt(offset_days: int, hour: int, minute: int, second: int = 0) -> datetime.datetime:
    d = today + datetime.timedelta(days=offset_days)
    return datetime.datetime(d.year, d.month, d.day, hour, minute, second)


def date_key(offset_days: int) -> str:
    return (today + datetime.timedelta(days=offset_days)).strftime("%Y-%m-%d")


def random_time_on_day(offset_days: int) -> tuple[int, int, int]:
    if offset_days == 0:
        if now_dt.hour >= 1:
            hour = random.randint(0, now_dt.hour - 1)
            minute = random.randint(0, 59)
            second = random.randint(0, 59)
        else:
            hour = 0
            minute = random.randint(0, now_dt.minute)
            second = random.randint(0, now_dt.second if minute == now_dt.minute else 59)
        return hour, minute, second
    hour = random.randint(7, 21)
    minute = random.randint(0, 59)
    second = random.randint(0, 59)
    return hour, minute, second


def compute_reminder_at(due_date: str | None, due_time: str | None, preset: str, custom_str: str | None) -> int | None:
    if not preset or preset == "none":
        return None
    if preset == "custom":
        if not custom_str:
            return None
        dt = datetime.datetime.strptime(custom_str, "%Y-%m-%dT%H:%M")
        return to_ms(dt)
    if not due_date:
        return None
    d = datetime.date.fromisoformat(due_date)
    if due_time:
        hh, mm = map(int, due_time.split(":"))
    else:
        hh, mm = 9, 0
    base_ms = to_ms(datetime.datetime(d.year, d.month, d.day, hh, mm, 0))
    offsets = {
        "at_due": 0,
        "15m": 15 * 60 * 1000,
        "1h": 60 * 60 * 1000,
        "1d": 24 * 60 * 60 * 1000,
    }
    return base_ms - offsets[preset]


def make_tags_and_text(tag_mode: str, base_title: str, base_body: str) -> tuple[str, str]:
    chosen = random.sample(NESTED_TAGS, k=random.randint(1, 2))
    if tag_mode == "untagged":
        return (base_title if random.random() < 0.4 else ""), base_body
    if tag_mode == "header":
        header_tags = " ".join("#" + t for t in chosen)
        prefix = (base_title + " ") if random.random() < 0.7 else ""
        return (prefix + header_tags).strip(), base_body
    sep = "\n\n" if "\n" in base_body else " "
    if tag_mode == "inline":
        inline_part = " ".join("#" + t for t in chosen)
        return base_title, f"{base_body}{sep}{inline_part}"
    # both
    t1 = chosen[0]
    t2 = chosen[1] if len(chosen) > 1 else random.choice([t for t in NESTED_TAGS if t != t1])
    return f"{base_title} #{t1}".strip(), f"{base_body}{sep}#{t2}"


def apply_timestamp_mode(target_ms: int, ts_mode: str) -> dict:
    if ts_mode == "manual":
        created_at = target_ms - random.randint(2, 48) * 3600 * 1000
        manual_set_at = now_ms - random.randint(1, 180) * 60 * 1000
        return {
            "createdAt": created_at,
            "manual": target_ms,
            "updated": None,
            "timestampSource": "manual",
            "manualSetAt": manual_set_at,
            "updatedAt": created_at,
        }
    if ts_mode == "updated":
        created_at = target_ms - random.randint(10, 240) * 60 * 1000
        return {
            "createdAt": created_at,
            "manual": None,
            "updated": target_ms,
            "timestampSource": "updated",
            "manualSetAt": None,
            "updatedAt": target_ms,
        }
    if ts_mode == "manual_over_updated":
        created_at = target_ms - 4 * 3600 * 1000
        updated_ts = target_ms - 2 * 3600 * 1000
        manual_set_at = now_ms - random.randint(1, 30) * 60 * 1000
        return {
            "createdAt": created_at,
            "manual": target_ms,
            "updated": updated_ts,
            "timestampSource": "manual",
            "manualSetAt": manual_set_at,
            "updatedAt": updated_ts,
        }
    if ts_mode == "updated_over_manual":
        created_at = target_ms - 5 * 3600 * 1000
        manual_ts = target_ms - 3 * 3600 * 1000
        manual_set_at = target_ms - 2 * 3600 * 1000
        return {
            "createdAt": created_at,
            "manual": manual_ts,
            "updated": target_ms,
            "timestampSource": "updated",
            "manualSetAt": manual_set_at,
            "updatedAt": target_ms,
        }
    # created
    return {
        "createdAt": target_ms,
        "manual": None,
        "updated": None,
        "timestampSource": None,
        "manualSetAt": None,
        "updatedAt": target_ms,
    }


def build_task_obj(spec: dict, snippet_ts: int) -> dict:
    status = spec.get("status", "open")
    priority = spec.get("priority", random.choice(["low", "normal", "medium", "high"]))
    due_offset = spec.get("due_offset")
    due_date = date_key(due_offset) if due_offset is not None else None
    due_time = spec.get("due_time")
    if due_date is None:
        due_time = None

    reminder_preset = spec.get("reminder_preset", "none")
    reminder_custom = None
    if reminder_preset == "custom":
        r_offset = due_offset if due_offset is not None else random.randint(-5, 10)
        r_hour = random.randint(8, 17)
        r_min = random.choice([0, 15, 30, 45])
        reminder_custom = f"{date_key(r_offset)}T{r_hour:02d}:{r_min:02d}"

    reminder_at = compute_reminder_at(due_date, due_time, reminder_preset, reminder_custom)
    recurrence = spec.get("recurrence")

    completed_at = None
    closed_at = None
    reminder_dismissed_at = None
    completion_history = list(spec.get("completion_history", []))

    if status == "completed":
        completed_at = spec.get("completed_at") or min(now_ms, snippet_ts + random.randint(15, 240) * 60 * 1000)
        if not completion_history:
            completion_history = [completed_at]
        reminder_dismissed_at = completed_at
    elif status in ("cancelled", "wont_do"):
        closed_at = spec.get("closed_at") or min(now_ms, snippet_ts + random.randint(15, 240) * 60 * 1000)
        reminder_dismissed_at = closed_at
    elif spec.get("dismissed"):
        reminder_dismissed_at = min(now_ms, snippet_ts + 5 * 60 * 1000)

    return {
        "status": status,
        "completedAt": completed_at,
        "closedAt": closed_at,
        "priority": priority,
        "dueDate": due_date,
        "dueTime": due_time,
        "reminderPreset": reminder_preset,
        "reminderCustom": reminder_custom,
        "reminderAt": reminder_at,
        "reminderDismissedAt": reminder_dismissed_at,
        "recurrence": recurrence,
        "completionHistory": completion_history,
    }


def make_snippet(
    offset_days: int,
    ts_mode: str,
    tag_mode: str,
    task_spec: dict | None,
    markdown_body: str | None = None,
) -> dict:
    h, m, s = random_time_on_day(offset_days)
    target_ms = to_ms(day_dt(offset_days, h, m, s))
    ts_fields = apply_timestamp_mode(target_ms, ts_mode)

    if task_spec is not None:
        base_title = f"{random.choice(TASK_VERBS)} {random.choice(TASK_OBJECTS)}"
        if markdown_body is not None:
            base_body = markdown_body
        elif random.random() < 0.35:
            base_body = random.choice(MARKDOWN_TASK_DETAILS)
        else:
            base_body = random.choice(TASK_DETAILS)
        task_obj = build_task_obj(task_spec, target_ms)
    else:
        base_title = random.choice(NOTE_HEADERS)
        if markdown_body is not None:
            base_body = markdown_body
        elif random.random() < 0.45:
            base_body = random.choice(MARKDOWN_NOTE_BODIES)
        else:
            base_body = random.choice(NOTE_BODIES)
        task_obj = None

    header_raw, body = make_tags_and_text(tag_mode, base_title, base_body)
    return {
        "id": str(uuid.uuid4()),
        **ts_fields,
        "headerRaw": header_raw,
        "body": body,
        "isTask": task_obj is not None,
        "task": task_obj,
    }


# Guaranteed coverage matrix across all snippet statuses, tag modes, task statuses,
# priorities, due buckets, reminder presets, and recurrence rules.
required_specs = [
    # Snippet timestamp statuses (plain notes)
    (None, "created", "untagged"),
    (None, "manual", "header"),
    (None, "updated", "inline"),
    (None, "manual_over_updated", "both"),
    (None, "updated_over_manual", "header"),
    # Open tasks across all due buckets + priorities + reminders + recurrences
    ({"status": "open", "priority": "high", "due_offset": -15, "due_time": "09:00", "reminder_preset": "15m"}, "created", "header"),
    ({"status": "open", "priority": "medium", "due_offset": -7, "due_time": None, "reminder_preset": "1h", "recurrence": {"frequency": "daily", "interval": 1, "mode": "due_date"}}, "manual", "both"),
    ({"status": "open", "priority": "low", "due_offset": -1, "due_time": "17:30", "reminder_preset": "1d", "dismissed": True}, "updated", "inline"),
    ({"status": "open", "priority": "normal", "due_offset": 0, "due_time": None, "reminder_preset": "at_due"}, "created", "header"),
    ({"status": "open", "priority": "high", "due_offset": 0, "due_time": "23:45", "reminder_preset": "15m", "recurrence": {"frequency": "daily", "interval": 3, "mode": "completed_date"}, "completion_history": [now_ms - 4 * 86400 * 1000]}, "updated", "both"),
    ({"status": "open", "priority": "medium", "due_offset": 1, "due_time": "10:30", "reminder_preset": "custom", "recurrence": {"frequency": "weekly", "interval": 1, "mode": "due_date"}}, "created", "header"),
    ({"status": "open", "priority": "normal", "due_offset": 5, "due_time": "14:00", "reminder_preset": "1h", "recurrence": {"frequency": "weekly", "interval": 2, "mode": "completed_date"}}, "manual", "inline"),
    ({"status": "open", "priority": "low", "due_offset": 10, "due_time": None, "reminder_preset": "none", "recurrence": {"frequency": "monthly", "interval": 1, "mode": "due_date"}}, "created", "both"),
    ({"status": "open", "priority": "high", "due_offset": 15, "due_time": "16:15", "reminder_preset": "1d", "recurrence": {"frequency": "yearly", "interval": 1, "mode": "completed_date"}}, "manual_over_updated", "header"),
    ({"status": "open", "priority": "medium", "due_offset": None, "due_time": None, "reminder_preset": "custom", "recurrence": {"frequency": "monthly", "interval": 3, "mode": "completed_date"}}, "updated_over_manual", "untagged"),
    # Closed task statuses across priorities & recurrences
    ({"status": "completed", "priority": "high", "due_offset": -12, "due_time": "11:00", "reminder_preset": "15m"}, "created", "header"),
    ({"status": "completed", "priority": "normal", "due_offset": 3, "due_time": None, "reminder_preset": "none", "completion_history": [now_ms - 8 * 86400 * 1000, now_ms - 2 * 86400 * 1000]}, "updated", "both"),
    ({"status": "cancelled", "priority": "medium", "due_offset": -4, "due_time": "15:00", "reminder_preset": "at_due"}, "manual", "inline"),
    ({"status": "cancelled", "priority": "low", "due_offset": 8, "due_time": None, "reminder_preset": "none"}, "created", "header"),
    ({"status": "wont_do", "priority": "low", "due_offset": -9, "due_time": None, "reminder_preset": "none"}, "created", "untagged"),
    ({"status": "wont_do", "priority": "high", "due_offset": 12, "due_time": "13:00", "reminder_preset": "1h"}, "updated", "both"),
]

# Also ensure every day from -15 to 0 (today) has at least 2 snippets; no note/snippet timestamp goes beyond today
day_offsets = list(range(-15, 1))
random.shuffle(day_offsets)

snippets = []
day_counts: dict[int, int] = {}

for idx, (task_spec, ts_mode, tag_mode) in enumerate(required_specs):
    day_off = day_offsets[idx % len(day_offsets)]
    day_counts[day_off] = day_counts.get(day_off, 0) + 1
    snippets.append(make_snippet(day_off, ts_mode, tag_mode, task_spec))

# Guarantee every Markdown note and task example appears (including on today's feed)
for md_idx, md_body in enumerate(MARKDOWN_NOTE_BODIES):
    day_off = 0 if md_idx < 2 else day_offsets[(len(required_specs) + md_idx) % len(day_offsets)]
    day_counts[day_off] = day_counts.get(day_off, 0) + 1
    snippets.append(
        make_snippet(
            day_off,
            "created" if md_idx == 0 else random.choice(["created", "updated", "manual"]),
            "inline" if md_idx == 0 else random.choice(["header", "inline", "both"]),
            None,
            markdown_body=md_body,
        )
    )

for md_idx, md_task_body in enumerate(MARKDOWN_TASK_DETAILS):
    day_off = 0 if md_idx == 0 else day_offsets[(len(required_specs) + len(MARKDOWN_NOTE_BODIES) + md_idx) % len(day_offsets)]
    day_counts[day_off] = day_counts.get(day_off, 0) + 1
    snippets.append(
        make_snippet(
            day_off,
            "created",
            random.choice(["header", "inline", "both"]),
            {
                "status": "open",
                "priority": random.choice(["medium", "high"]),
                "due_offset": 0 if md_idx == 0 else random.randint(1, 5),
                "due_time": "16:00" if md_idx == 0 else None,
                "reminder_preset": "none",
            },
            markdown_body=md_task_body,
        )
    )

all_ts_modes = ["created", "created", "created", "manual", "updated", "manual_over_updated", "updated_over_manual"]
all_tag_modes = ["untagged", "header", "inline", "both"]
all_statuses = ["open", "open", "completed", "cancelled", "wont_do"]
all_priorities = ["low", "normal", "medium", "high"]
all_reminders = ["none", "at_due", "15m", "1h", "1d", "custom"]
all_freqs = ["daily", "weekly", "monthly", "yearly"]
all_rec_modes = ["due_date", "completed_date"]

for day_off in range(-15, 1):
    # Ensure minimum 2 snippets on every day in [-15, 0], up to 4 randomly
    existing_on_day = day_counts.get(day_off, 0)
    target_count = random.randint(2, 4)
    for _ in range(max(0, target_count - existing_on_day)):
        ts_mode = random.choice(all_ts_modes)
        tag_mode = random.choice(all_tag_modes)
        if random.random() < 0.55:
            status = random.choice(all_statuses)
            due_off = None if random.random() < 0.12 else random.randint(-15, 15)
            due_time = f"{random.randint(8, 19):02d}:{random.choice([0, 15, 30, 45]):02d}" if (due_off is not None and random.random() < 0.65) else None
            reminder = random.choice(all_reminders)
            recurrence = None
            if random.random() < 0.3:
                recurrence = {
                    "frequency": random.choice(all_freqs),
                    "interval": random.choice([1, 1, 2, 3]),
                    "mode": random.choice(all_rec_modes),
                }
            task_spec = {
                "status": status,
                "priority": random.choice(all_priorities),
                "due_offset": due_off,
                "due_time": due_time,
                "reminder_preset": reminder,
                "recurrence": recurrence,
                "dismissed": random.random() < 0.25,
            }
        else:
            task_spec = None
        snippets.append(make_snippet(day_off, ts_mode, tag_mode, task_spec))

# Sort deterministically by timestamp descending or shuffle; app sorts anyway
random.shuffle(snippets)

bundle = {
    "version": f"{now_ms}-{uuid.uuid4().hex[:8]}",
    "generatedAt": now_ms,
    "rangeDays": {"prior": 15, "ahead": 0},
    "snippets": snippets,
}

with open(out_path, "w", encoding="utf-8") as f:
    f.write("// Generated by scripts/gen-demo-data.sh — do not edit by hand.\n")
    f.write("(function () {\n")
    f.write("  'use strict';\n")
    f.write("  globalThis.NOETIME_DEMO_BUNDLE = ")
    json.dump(bundle, f, separators=(",", ":"))
    f.write(";\n")
    f.write("})();\n")

print(f"Generated {len(snippets)} demo snippets in {out_path} (version {bundle['version']})")
PY

JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
if [ -x "$JSC" ]; then
  "$JSC" app.js "$OUT" -e "
    var b = globalThis.NOETIME_DEMO_BUNDLE;
    var C = globalThis.NoetimeCore;
    if (!b || !Array.isArray(b.snippets) || b.snippets.length === 0) throw new Error('empty bundle');
    var now = b.generatedAt;
    var todayStart = C.getLocalDayStart(now);
    var DAY = 24 * 60 * 60 * 1000;
    var days = Object.create(null);
    var tsSources = Object.create(null);
    var taskStatuses = Object.create(null);
    var priorities = Object.create(null);
    var buckets = Object.create(null);
    var reminders = Object.create(null);
    var freqs = Object.create(null);
    var recModes = Object.create(null);
    var mdBlocks = Object.create(null);
    var mdInlines = Object.create(null);
    function collectMdInlines(tokens) {
      tokens.forEach(function (t) {
        mdInlines[t.type] = true;
        if (t.children) collectMdInlines(t.children);
      });
    }
    function collectMdBlocks(blocks) {
      blocks.forEach(function (b) {
        mdBlocks[b.type] = true;
        if (b.type === 'list') {
          mdBlocks[b.ordered ? 'ol' : 'ul'] = true;
          b.items.forEach(function (it) {
            if (it.checked !== null) mdBlocks.task_list = true;
            if (it.text) collectMdInlines(C.parseMarkdownInline(it.text, [], { parseTags: true }));
            if (it.children) collectMdBlocks(it.children);
          });
        } else if (b.type === 'blockquote') {
          collectMdBlocks(b.blocks);
        } else if (b.text) {
          collectMdInlines(C.parseMarkdownInline(b.text, [], { parseTags: true }));
        }
      });
    }
    b.snippets.forEach(function (s) {
      var ts = C.getSnippetTimestamp(s);
      if (!Number.isFinite(ts)) throw new Error('invalid snippet timestamp: ' + s.id);
      var offset = Math.round((C.getLocalDayStart(ts) - todayStart) / DAY);
      if (offset > 0) throw new Error('snippet timestamp goes beyond today: offset=' + offset + ' id=' + s.id);
      if (ts > now) throw new Error('snippet timestamp exceeds generatedAt: ' + s.id);
      days[offset] = true;
      tsSources[C.getSnippetTimestampSource(s)] = true;
      collectMdBlocks(C.parseMarkdownBlocks(s.body));
      if (s.isTask && s.task) {
        var nt = C.normalizeTask(s.task);
        taskStatuses[nt.status] = true;
        priorities[nt.priority] = true;
        buckets[C.getTaskDueBucket(nt, now)] = true;
        reminders[nt.reminderPreset] = true;
        if (nt.recurrence) {
          freqs[nt.recurrence.frequency] = true;
          recModes[nt.recurrence.mode] = true;
        }
      }
    });
    ['heading', 'paragraph', 'code_block', 'blockquote', 'hr', 'ul', 'ol', 'task_list'].forEach(function (k) {
      if (!mdBlocks[k]) throw new Error('missing markdown block type: ' + k);
    });
    ['strong', 'em', 'del', 'code', 'link'].forEach(function (k) {
      if (!mdInlines[k]) throw new Error('missing markdown inline type: ' + k);
    });
    for (var d = -15; d <= 0; d++) {
      if (!days[d]) throw new Error('missing day offset: ' + d);
    }
    ['created', 'manual', 'updated'].forEach(function (k) {
      if (!tsSources[k]) throw new Error('missing timestamp source: ' + k);
    });
    ['open', 'completed', 'cancelled', 'wont_do'].forEach(function (k) {
      if (!taskStatuses[k]) throw new Error('missing task status: ' + k);
    });
    ['low', 'normal', 'medium', 'high'].forEach(function (k) {
      if (!priorities[k]) throw new Error('missing task priority: ' + k);
    });
    ['overdue', 'today', 'tomorrow', 'upcoming', 'unscheduled', 'completed', 'cancelled', 'wont_do'].forEach(function (k) {
      if (!buckets[k]) throw new Error('missing agenda bucket: ' + k);
    });
    ['none', 'at_due', '15m', '1h', '1d', 'custom'].forEach(function (k) {
      if (!reminders[k]) throw new Error('missing reminder preset: ' + k);
    });
    ['daily', 'weekly', 'monthly', 'yearly'].forEach(function (k) {
      if (!freqs[k]) throw new Error('missing recurrence frequency: ' + k);
    });
    ['due_date', 'completed_date'].forEach(function (k) {
      if (!recModes[k]) throw new Error('missing recurrence mode: ' + k);
    });
  "
fi
