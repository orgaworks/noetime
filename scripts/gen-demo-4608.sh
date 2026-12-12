#!/bin/sh
# Generate demo-4608-data.js containing all 4,608 discrete task combinations:
#   - Scheduled (dueDate set): 4 statuses x 4 priorities x 6 reminders x 9 repeats = 864
#   - Unscheduled (dueDate null): 4 statuses x 4 priorities x 2 reminders (none, custom) x 9 repeats = 288
#   - Crossed with 4 tag placements (untagged, header, inline, both): (864 + 288) x 4 = 4,608
# Usage: scripts/gen-demo-4608.sh
set -e
cd "$(dirname "$0")/.."

OUT="demo-4608-data.js"
rm -f "$OUT"

python3 - "$OUT" <<'PY'
import datetime
import json
import sys
import uuid

out_path = sys.argv[1]

now_dt = datetime.datetime.now().replace(microsecond=0)
now_ms = int(now_dt.timestamp() * 1000)
today = now_dt.date()
today_start_dt = datetime.datetime(today.year, today.month, today.day, 0, 0, 0)
today_start_ms = int(today_start_dt.timestamp() * 1000)
today_elapsed_sec = int((now_dt - today_start_dt).total_seconds())

STATUSES = [
    ("open", "Open", "open"),
    ("completed", "Completed", "completed"),
    ("cancelled", "Cancelled", "cancelled"),
    ("wont_do", "Won't do", "wont-do"),
]

PRIORITIES = [
    ("low", "Low", "low"),
    ("normal", "Normal", "normal"),
    ("medium", "Medium", "medium"),
    ("high", "High", "high"),
]

SCHEDULE_MODES = [
    (True, "Scheduled", "scheduled", ["none", "at_due", "15m", "1h", "1d", "custom"]),
    (False, "Unscheduled", "unscheduled", ["none", "custom"]),
]

REMINDER_META = {
    "none": ("No reminder", "none"),
    "at_due": ("At due", "at-due"),
    "15m": ("15m before", "15m"),
    "1h": ("1h before", "1h"),
    "1d": ("1d before", "1d"),
    "custom": ("Custom reminder", "custom"),
}

REPEATS = [
    (None, "No repeat", "repeat/none"),
    ({"frequency": "daily", "interval": 1, "mode": "due_date"}, "Daily (due)", "repeat/daily/due-date"),
    ({"frequency": "daily", "interval": 1, "mode": "completed_date"}, "Daily (completed)", "repeat/daily/completed-date"),
    ({"frequency": "weekly", "interval": 1, "mode": "due_date"}, "Weekly (due)", "repeat/weekly/due-date"),
    ({"frequency": "weekly", "interval": 1, "mode": "completed_date"}, "Weekly (completed)", "repeat/weekly/completed-date"),
    ({"frequency": "monthly", "interval": 1, "mode": "due_date"}, "Monthly (due)", "repeat/monthly/due-date"),
    ({"frequency": "monthly", "interval": 1, "mode": "completed_date"}, "Monthly (completed)", "repeat/monthly/completed-date"),
    ({"frequency": "yearly", "interval": 1, "mode": "due_date"}, "Yearly (due)", "repeat/yearly/due-date"),
    ({"frequency": "yearly", "interval": 1, "mode": "completed_date"}, "Yearly (completed)", "repeat/yearly/completed-date"),
]

TAG_PLACEMENTS = ["untagged", "header", "inline", "both"]

SCHEDULED_DUE_OFFSETS = [-10, -3, -1, 0, 1, 3, 7, 14]
DUE_TIMES = [None, "09:30", "14:00", "18:30"]


def to_ms(dt: datetime.datetime) -> int:
    return int(dt.timestamp() * 1000)


def date_key(offset_days: int) -> str:
    return (today + datetime.timedelta(days=offset_days)).strftime("%Y-%m-%d")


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


# Spread 4,608 tasks evenly across 48 days (96 tasks per day).
# Include day 0 (today) when at least 240s have elapsed since midnight so all timestamps stay <= now_ms.
include_today = today_elapsed_sec >= 240
first_day_offset = -47 if include_today else -48
tasks_per_day = 96

snippets = []
combo_index = 0

for status_val, status_label, status_tag in STATUSES:
    for prio_val, prio_label, prio_tag in PRIORITIES:
        for has_due, sched_label, sched_tag, valid_reminders in SCHEDULE_MODES:
            for rem_val in valid_reminders:
                rem_label, rem_tag = REMINDER_META[rem_val]
                for rep_obj, rep_label, rep_tag in REPEATS:
                    for placement in TAG_PLACEMENTS:
                        day_group_idx = combo_index // tasks_per_day  # 0..47
                        intra_idx = combo_index % tasks_per_day       # 0..95
                        combo_index += 1

                        day_offset = first_day_offset + day_group_idx
                        base_day = today + datetime.timedelta(days=day_offset)

                        if day_offset == 0:
                            usable_ms = max(96000, now_ms - today_start_ms - 5000)
                            step_ms = max(1000, usable_ms // tasks_per_day)
                            created_at = today_start_ms + intra_idx * step_ms
                        else:
                            created_dt = datetime.datetime(
                                base_day.year, base_day.month, base_day.day, 6, 0, 0
                            ) + datetime.timedelta(minutes=intra_idx * 10)
                            created_at = to_ms(created_dt)

                        if has_due:
                            due_offset = SCHEDULED_DUE_OFFSETS[(combo_index - 1) % len(SCHEDULED_DUE_OFFSETS)]
                            due_date = date_key(due_offset)
                            due_time = DUE_TIMES[(combo_index - 1) % len(DUE_TIMES)]
                        else:
                            due_offset = None
                            due_date = None
                            due_time = None

                        reminder_custom = None
                        if rem_val == "custom":
                            custom_offset = due_offset if due_offset is not None else ((combo_index % 11) - 3)
                            custom_hour = 9 + (combo_index % 9)
                            custom_min = (combo_index % 4) * 15
                            reminder_custom = f"{date_key(custom_offset)}T{custom_hour:02d}:{custom_min:02d}"

                        reminder_at = compute_reminder_at(due_date, due_time, rem_val, reminder_custom)

                        completed_at = None
                        closed_at = None
                        reminder_dismissed_at = None
                        completion_history = []

                        if status_val == "completed":
                            completed_at = min(now_ms, created_at + 15 * 60 * 1000)
                            completion_history = [completed_at]
                            reminder_dismissed_at = completed_at
                        elif status_val in ("cancelled", "wont_do"):
                            closed_at = min(now_ms, created_at + 15 * 60 * 1000)
                            reminder_dismissed_at = closed_at
                        elif rep_obj is not None and (combo_index % 3 == 0):
                            completion_history = [created_at - 2 * 86400 * 1000]

                        recurrence = dict(rep_obj) if rep_obj is not None else None

                        due_desc = (
                            f"{due_date} {due_time}" if (due_date and due_time)
                            else due_date if due_date
                            else "unscheduled"
                        )
                        rep_desc = (
                            f"{recurrence['frequency']} ({recurrence['mode']})"
                            if recurrence
                            else "none"
                        )

                        title_part = (
                            f"[{combo_index:04d}/4608] {status_label} · {prio_label} · "
                            f"{sched_label} · {rem_label} · {rep_label} · {placement}"
                        )
                        base_body = (
                            f"Combination #{combo_index:04d} of 4608 — "
                            f"Status: **{status_label}** · Priority: **{prio_label}** · "
                            f"Due: `{due_desc}` · Reminder: `{rem_val}` · Repeat: `{rep_desc}` · "
                            f"Tag placement: `{placement}`."
                        )

                        tag_tokens = [
                            f"#status/{status_tag}",
                            f"#priority/{prio_tag}",
                            f"#schedule/{sched_tag}",
                            f"#reminder/{rem_tag}",
                            f"#{rep_tag}",
                        ]

                        if placement == "untagged":
                            header_raw = title_part
                            body = base_body
                        elif placement == "header":
                            header_raw = title_part + " " + " ".join(tag_tokens)
                            body = base_body
                        elif placement == "inline":
                            header_raw = title_part
                            body = base_body + "\n\n" + " ".join(tag_tokens)
                        else:  # both
                            header_raw = title_part + " " + " ".join(tag_tokens[:2])
                            body = base_body + "\n\n" + " ".join(tag_tokens[2:])

                        snippets.append({
                            "id": str(uuid.uuid5(uuid.NAMESPACE_DNS, f"noetime-combo4608-{combo_index:04d}")),
                            "createdAt": created_at,
                            "manual": None,
                            "updated": None,
                            "timestampSource": None,
                            "manualSetAt": None,
                            "updatedAt": created_at,
                            "headerRaw": header_raw,
                            "body": body,
                            "isTask": True,
                            "task": {
                                "status": status_val,
                                "completedAt": completed_at,
                                "closedAt": closed_at,
                                "priority": prio_val,
                                "dueDate": due_date,
                                "dueTime": due_time,
                                "reminderPreset": rem_val,
                                "reminderCustom": reminder_custom,
                                "reminderAt": reminder_at,
                                "reminderDismissedAt": reminder_dismissed_at,
                                "recurrence": recurrence,
                                "completionHistory": completion_history,
                            },
                        })

bundle = {
    "version": f"combinations-4608-{now_ms}-{uuid.uuid4().hex[:8]}",
    "generatedAt": now_ms,
    "rangeDays": {"prior": abs(first_day_offset), "ahead": 0},
    "snippets": snippets,
}

with open(out_path, "w", encoding="utf-8") as f:
    f.write("// Generated by scripts/gen-demo-4608.sh — do not edit by hand.\n")
    f.write("(function () {\n")
    f.write("  'use strict';\n")
    f.write("  globalThis.NOETIME_DEMO_BUNDLE = ")
    json.dump(bundle, f, separators=(",", ":"))
    f.write(";\n")
    f.write("})();\n")

print(f"Generated {len(snippets)} combinations in {out_path} (version {bundle['version']})")
PY

JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc
if [ -x "$JSC" ]; then
  "$JSC" app.js "$OUT" -e "
    var b = globalThis.NOETIME_DEMO_BUNDLE;
    var C = globalThis.NoetimeCore;
    if (!b || !Array.isArray(b.snippets) || b.snippets.length !== 4608) {
      throw new Error('expected 4608 snippets, got ' + (b && b.snippets ? b.snippets.length : 0));
    }
    var seen = Object.create(null);
    var placementCounts = { untagged: 0, header: 0, inline: 0, both: 0 };
    var now = b.generatedAt;
    b.snippets.forEach(function (s, idx) {
      if (!s.isTask || !s.task) throw new Error('snippet ' + idx + ' is not a task');
      var ts = C.getSnippetTimestamp(s);
      if (!Number.isFinite(ts) || ts > now) {
        throw new Error('invalid timestamp on snippet ' + idx);
      }
      var meta = C.extractSnippetMeta(s.headerRaw, s.body);
      var placement;
      if (meta.headerTags.length === 0 && meta.inlineTags.length === 0) {
        placement = 'untagged';
      } else if (meta.headerTags.length === 5 && meta.inlineTags.length === 0) {
        placement = 'header';
      } else if (meta.headerTags.length === 0 && meta.inlineTags.length === 5) {
        placement = 'inline';
      } else if (meta.headerTags.length === 2 && meta.inlineTags.length === 3 && meta.tags.length === 5) {
        placement = 'both';
      } else {
        throw new Error('unexpected tag placement on snippet ' + idx + ': header=' + meta.headerTags.length + ' inline=' + meta.inlineTags.length);
      }
      placementCounts[placement]++;

      var nt = C.normalizeTask(s.task);
      if (!nt) throw new Error('normalizeTask failed on snippet ' + idx);
      if (nt.reminderPreset !== s.task.reminderPreset) {
        throw new Error('reminderPreset drifted on snippet ' + idx + ': ' + s.task.reminderPreset + ' -> ' + nt.reminderPreset);
      }
      if (nt.reminderPreset !== 'none' && !Number.isFinite(nt.reminderAt)) {
        throw new Error('missing reminderAt for preset ' + nt.reminderPreset + ' on snippet ' + idx);
      }
      var sched = nt.dueDate ? 'scheduled' : 'unscheduled';
      if (!nt.dueDate && nt.reminderPreset !== 'none' && nt.reminderPreset !== 'custom') {
        throw new Error('unscheduled task has relative reminder on snippet ' + idx);
      }
      var repKey = nt.recurrence ? (nt.recurrence.frequency + ':' + nt.recurrence.mode) : 'none';
      var comboKey = [nt.status, nt.priority, sched, nt.reminderPreset, repKey, placement].join('|');
      if (seen[comboKey]) {
        throw new Error('duplicate combination: ' + comboKey);
      }
      seen[comboKey] = true;
    });
    var count = Object.keys(seen).length;
    if (count !== 4608) {
      throw new Error('expected 4608 unique combinations, got ' + count);
    }
    ['untagged', 'header', 'inline', 'both'].forEach(function (p) {
      if (placementCounts[p] !== 1152) {
        throw new Error('expected 1152 for placement ' + p + ', got ' + placementCounts[p]);
      }
    });
    print('VERIFIED: 4608 unique valid task combinations (1152 per tag placement)');
  "
fi
