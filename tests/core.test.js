// Pure-logic unit tests for globalThis.NoetimeCore.
// Run via: scripts/test.sh   (loads app.js into JavaScriptCore's jsc)
// Optional filter: scripts/test.sh <substring>   Quiet: scripts/test.sh -q

(function () {
  'use strict';

  var C = globalThis.NoetimeCore;
  // jsc exposes args after `--` as the global `arguments`.
  var argv = Array.prototype.slice.call(globalThis.arguments || []);
  var quiet = argv.indexOf('-q') !== -1;
  var filter = argv.filter(function (a) { return a !== '-q'; })[0] || '';

  var passed = 0;
  var failed = 0;
  var skipped = 0;

  function fmt(v) {
    try { return JSON.stringify(v); } catch (_e) { return String(v); }
  }

  function assert(cond, msg) {
    if (!cond) throw new Error(msg || 'assertion failed');
  }

  function eq(actual, expected, msg) {
    var a = fmt(actual);
    var e = fmt(expected);
    if (a !== e) throw new Error((msg ? msg + ': ' : '') + 'expected ' + e + ', got ' + a);
  }

  function test(name, fn) {
    if (filter && name.indexOf(filter) === -1) { skipped++; return; }
    try {
      fn();
      passed++;
      if (!quiet) print('  ok   ' + name);
    } catch (err) {
      failed++;
      print('  FAIL ' + name + '\n       ' + (err && err.message ? err.message : err));
    }
  }

  // ---------------------------------------------------------------------------
  // API surface
  // ---------------------------------------------------------------------------
  test('api: NoetimeCore is exposed with deprecated NoteTimeCore alias', function () {
    assert(C && typeof C === 'object', 'NoetimeCore missing');
    assert(globalThis.NoteTimeCore === C, 'alias mismatch');
    eq(C.APP_VERSION, '1.0.0');
    ['parseHeader', 'parseInlineTags', 'buildTagTree',
      'groupByDynamicTimeline', 'formatElapsedGap'].forEach(function (k) {
      assert(typeof C[k] === 'function', k + ' not exported');
    });
  });

  // ---------------------------------------------------------------------------
  // Tag parsing
  // ---------------------------------------------------------------------------
  test('tags: header parses nested tags with spaces in segments', function () {
    eq(C.parseHeader('#work/project 1/etc #home').tags, ['work/project 1/etc', 'home']);
  });

  test('tags: inline tags are extracted from body', function () {
    eq(C.parseInlineTags('hello #a/b c and #x', []).tags, ['a/b', 'x']);
  });

  test('tags: inline tags with spaces match known tag paths', function () {
    var r = C.parseInlineTags('see #work/project 1/etc now', ['work/project 1/etc']);
    eq(r.tags, ['work/project 1/etc']);
    eq(r.matches[0].raw, '#work/project 1/etc');
  });

  test('tags: extractSnippetMeta merges header and inline tags', function () {
    var m = C.extractSnippetMeta('#h', 'body #i', []);
    assert(m.tags.indexOf('h') !== -1, 'header tag missing');
    assert(m.tags.indexOf('i') !== -1, 'inline tag missing');
  });

  test('tags: snippetMatchesTag matches ancestors, not unrelated segments', function () {
    eq(C.snippetMatchesTag({ tags: ['a/b'] }, 'a'), true);
    eq(C.snippetMatchesTag({ tags: ['a/b'] }, 'a/b'), true);
    eq(C.snippetMatchesTag({ tags: ['a/b'] }, 'b'), false);
  });

  // ---------------------------------------------------------------------------
  // Tag tree
  // ---------------------------------------------------------------------------
  test('tree: buildTagTree nests children and counts totals', function () {
    var tree = C.buildTagTree([{ tags: ['a/b'] }, { tags: ['a/c'] }]);
    eq(tree.length, 1);
    eq(tree[0].path, 'a');
    eq(tree[0].totalCount, 2);
    eq(tree[0].children.map(function (n) { return n.path; }), ['a/b', 'a/c']);
  });

  test('tree: collectAllTagPaths returns every node path', function () {
    var paths = C.collectAllTagPaths(C.buildTagTree([{ tags: ['a/b'] }]));
    assert(paths.indexOf('a') !== -1 && paths.indexOf('a/b') !== -1, fmt(paths));
  });

  // ---------------------------------------------------------------------------
  // Tag editing (add / remove / rename / delete)
  // ---------------------------------------------------------------------------
  test('tag-edit: normalizeTagPath and parseTagInputList handle spaces, hashes, and lists', function () {
    eq(C.normalizeTagPath('  #work / project 1 / etc# '), 'work/project 1/etc');
    eq(C.normalizeTagPath('work, home'), '');
    eq(C.normalizeTagPath('###'), '');
    eq(C.parseTagInputList('work/project 1'), ['work/project 1']);
    eq(C.parseTagInputList('#work/project 1# #urgent'), ['work/project 1', 'urgent']);
    eq(C.parseTagInputList('work, #personal/ideas; Work'), ['work', 'personal/ideas']);
  });

  test('tag-edit: addTagsToSnippet adds to header while preserving title and deduplicating', function () {
    var s = {
      id: 's1',
      headerRaw: 'Weekly sync #work',
      title: 'Weekly sync',
      headerTags: ['work'],
      inlineTags: ['urgent'],
      tags: ['work', 'urgent'],
      body: 'Follow up #urgent'
    };
    var res = C.addTagsToSnippet(s, '#Work, #team/alpha', ['work', 'urgent']);
    eq(res.changed, true);
    eq(res.addedTags, ['team/alpha']);
    eq(res.snippet.headerRaw, 'Weekly sync #work #team/alpha');
    eq(res.snippet.title, 'Weekly sync');
    eq(res.snippet.tags, ['work', 'team/alpha', 'urgent']);

    var dup = C.addTagsToSnippet(s, '#urgent', ['work', 'urgent']);
    eq(dup.changed, false);
  });

  test('tag-edit: removeTagFromSnippet removes header and inline tags cleanly', function () {
    var s = {
      id: 's2',
      headerRaw: 'Note #work #alpha',
      title: 'Note',
      headerTags: ['work', 'alpha'],
      inlineTags: ['beta'],
      tags: ['work', 'alpha', 'beta'],
      body: 'Check #beta today'
    };
    var r1 = C.removeTagFromSnippet(s, 'work', ['work', 'alpha', 'beta']);
    eq(r1.changed, true);
    eq(r1.snippet.headerRaw, 'Note #alpha');
    eq(r1.snippet.title, 'Note');
    eq(r1.snippet.tags, ['alpha', 'beta']);

    var r2 = C.removeTagFromSnippet(r1.snippet, 'beta', ['alpha', 'beta']);
    eq(r2.changed, true);
    eq(r2.snippet.body, 'Check today');
    eq(r2.snippet.tags, ['alpha']);

    var onlyTagBody = { id: 's3', headerRaw: '', tags: ['solo'], body: '#solo' };
    var r3 = C.removeTagFromSnippet(onlyTagBody, 'solo', ['solo']);
    eq(r3.changed, true);
    eq(r3.snippet.body, 'solo');
    eq(r3.snippet.tags, []);
  });

  test('tag-edit: renameTagInSnippets renames nested subtrees in headers and inline bodies', function () {
    var list = [
      {
        id: '1',
        createdAt: 1000,
        headerRaw: 'Plan #work #work/project 1',
        title: 'Plan',
        headerTags: ['work', 'work/project 1'],
        inlineTags: [],
        tags: ['work', 'work/project 1'],
        body: 'Details in #work/project 1/notes'
      },
      {
        id: '2',
        createdAt: 2000,
        headerRaw: '#personal',
        title: '',
        headerTags: ['personal'],
        inlineTags: ['work/client alpha'],
        tags: ['personal', 'work/client alpha'],
        body: 'Call #work/client alpha tomorrow'
      }
    ];
    var known = ['work', 'work/project 1', 'work/project 1/notes', 'work/client alpha', 'personal'];
    var res = C.renameTagInSnippets(list, 'work', 'company/core', known);
    eq(res.changedCount, 2);
    eq(res.snippets[0].headerRaw, 'Plan #company/core #company/core/project 1');
    eq(res.snippets[0].body, 'Details in #company/core/project 1/notes');
    eq(res.snippets[0].createdAt, 1000);
    eq(res.snippets[1].tags, ['personal', 'company/core/client alpha']);
    eq(res.snippets[1].body, 'Call #company/core/client alpha# tomorrow');
  });

  test('tag-edit: deleteTagFromSnippets deletes tag and descendants across snippets', function () {
    var list = [
      {
        id: '1',
        headerRaw: 'Kickoff #work/project 1 #keep',
        tags: ['work/project 1', 'keep'],
        body: 'Agenda #work/alpha.'
      },
      {
        id: '2',
        headerRaw: '#personal',
        tags: ['personal'],
        body: 'Unchanged'
      }
    ];
    var res = C.deleteTagFromSnippets(list, 'work', ['work/project 1', 'work/alpha', 'keep', 'personal']);
    eq(res.changedCount, 1);
    eq(res.snippets[0].headerRaw, 'Kickoff #keep');
    eq(res.snippets[0].body, 'Agenda.');
    eq(res.snippets[0].tags, ['keep']);
    eq(res.snippets[1].tags, ['personal']);
  });

  test('custom-tags: buildTagTree includes standalone tags with zero counts and merges snippet counts', function () {
    var tree = C.buildTagTree(
      [{ id: '1', tags: ['work/project 1'] }],
      ['work/project 2', 'ideas/App Ideas']
    );
    eq(tree.map(function (n) { return n.path; }), ['ideas', 'work']);
    eq(tree[0].totalCount, 0);
    eq(tree[0].children[0].path, 'ideas/App Ideas');
    eq(tree[0].children[0].totalCount, 0);
    eq(tree[1].totalCount, 1);
    eq(tree[1].children.map(function (n) { return n.path; }), ['work/project 1', 'work/project 2']);
    eq(tree[1].children[0].totalCount, 1);
    eq(tree[1].children[1].totalCount, 0);
  });

  test('custom-tags: addCustomTags normalizes, parses lists, and skips existing tags', function () {
    var r1 = C.addCustomTags([], '#work/project 2, personal/health; #Work/Project 2', ['ideas']);
    eq(r1.changed, true);
    eq(r1.addedTags, ['work/project 2', 'personal/health']);
    eq(r1.existingTags, []);
    eq(r1.customTags, ['work/project 2', 'personal/health']);

    var r2 = C.addCustomTags(r1.customTags, '#ideas, #WORK/project 2, #travel', ['ideas']);
    eq(r2.changed, true);
    eq(r2.addedTags, ['travel']);
    eq(r2.existingTags, ['ideas', 'WORK/project 2']);
    eq(r2.customTags, ['work/project 2', 'personal/health', 'travel']);

    var invalid = C.addCustomTags(r2.customTags, '   ###  ', []);
    eq(invalid.changed, false);
    eq(invalid.parsedTags, []);
  });

  test('custom-tags: renameTagInCustomTags and deleteTagFromCustomTags update subtrees cleanly', function () {
    var baseTags = ['work', 'work/project 1', 'work/project 2', 'personal'];
    var renamed = C.renameTagInCustomTags(baseTags, 'work', 'company/core');
    eq(renamed.changedCount, 3);
    eq(renamed.customTags, ['company/core', 'company/core/project 1', 'company/core/project 2', 'personal']);

    var deleted = C.deleteTagFromCustomTags(renamed.customTags, 'company/core');
    eq(deleted.changedCount, 3);
    eq(deleted.customTags, ['personal']);
  });

  // ---------------------------------------------------------------------------
  // Dynamic timeline grouping
  // ---------------------------------------------------------------------------
  var base = new Date(2026, 0, 1, 10, 0).getTime();
  var MIN = 60000;

  test('timeline: groupByDynamicTimeline groups by day and orders desc by default', function () {
    var sn = [
      { id: 'a', createdAt: base + 1 * MIN, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 7 * MIN, tags: [], body: 'y' },
      { id: 'c', createdAt: base + 2 * MIN, tags: [], body: 'z' }
    ];
    var days = C.groupByDynamicTimeline(sn, {});
    eq(days.length, 1);
    eq(days[0].snippetCount, 3);
    eq(days[0].entries.map(function (e) { return e.snippet.id; }), ['b', 'c', 'a']);
  });

  test('timeline: groupByDynamicTimeline supports asc sortOrder and timeSortOrder', function () {
    var sn = [
      { id: 'a', createdAt: base + 1 * MIN, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 7 * MIN, tags: [], body: 'y' }
    ];
    var ascEntries = C.groupByDynamicTimeline(sn, { sortOrder: 'asc' })[0].entries;
    eq(ascEntries.map(function (e) { return e.snippet.id; }), ['a', 'b']);

    var overrideEntries = C.groupByDynamicTimeline(sn, {
      sortOrder: 'desc',
      timeSortOrder: 'asc'
    })[0].entries;
    eq(overrideEntries.map(function (e) { return e.snippet.id; }), ['a', 'b']);
  });

  test('timeline: groupByDynamicTimeline flags gaps >= 5 minutes', function () {
    var sn = [
      { id: 'a', createdAt: base, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 2 * MIN, tags: [], body: 'y' },
      { id: 'c', createdAt: base + 22 * MIN, tags: [], body: 'z' }
    ];
    var entries = C.groupByDynamicTimeline(sn, { sortOrder: 'asc' })[0].entries;
    eq(entries[0].showGapBefore, false);
    eq(entries[1].showGapBefore, false);
    eq(entries[2].showGapBefore, true);
    eq(entries[2].gapLabel, '20 min gap');
  });

  test('timeline: formatElapsedGap renders hours and minutes', function () {
    eq(C.formatElapsedGap(65 * MIN), '1h 5m gap');
  });

  // ---------------------------------------------------------------------------
  // Calendar counts and grids
  // ---------------------------------------------------------------------------
  test('calendar: collectDay/Month/YearSnippetCounts aggregates by local calendar buckets', function () {
    var sn = [
      { id: '1', createdAt: new Date(2026, 11, 11, 9, 0).getTime() },
      { id: '2', createdAt: new Date(2026, 11, 11, 14, 0).getTime() },
      { id: '3', createdAt: new Date(2026, 0, 5, 10, 0).getTime() },
      { id: '4', createdAt: new Date(2024, 2, 18, 12, 0).getTime() }
    ];
    eq(C.collectDaySnippetCounts(sn), {
      '2026-12-11': 2,
      '2026-01-05': 1,
      '2024-03-18': 1
    });
    eq(C.collectMonthSnippetCounts(sn), {
      '2026-12': 2,
      '2026-01': 1,
      '2024-03': 1
    });
    eq(C.collectYearSnippetCounts(sn), {
      '2026': 3,
      '2024': 1
    });
  });

  test('calendar: buildCalendarYearRange returns 12-year decade grid with outer years', function () {
    var r = C.buildCalendarYearRange(2026);
    eq(r.startYear, 2020);
    eq(r.endYear, 2029);
    eq(r.years.length, 12);
    eq(r.years[0], { year: 2019, inCurrentDecade: false });
    eq(r.years[1], { year: 2020, inCurrentDecade: true });
    eq(r.years[10], { year: 2029, inCurrentDecade: true });
    eq(r.years[11], { year: 2030, inCurrentDecade: false });
  });

  // ---------------------------------------------------------------------------
  // Tasks
  // ---------------------------------------------------------------------------
  test('tasks: normalizeTaskStatus falls back to open', function () {
    eq(C.normalizeTaskStatus('bogus'), 'open');
    eq(C.normalizeTaskStatus('cancelled'), 'cancelled');
    eq(C.normalizeTask({}).status, 'open');
  });

  test('tasks: isTaskClosedStatus', function () {
    eq(C.isTaskClosedStatus('completed'), true);
    eq(C.isTaskClosedStatus('open'), false);
  });

  test('tasks: normalizePriorityFilter deduplicates, orders, and collapses full set', function () {
    eq(C.normalizePriorityFilter('all'), []);
    eq(C.normalizePriorityFilter([]), []);
    eq(C.normalizePriorityFilter('none'), ['none']);
    eq(C.normalizePriorityFilter(['high', 'none', 'high', 'bogus']), ['none', 'high']);
    eq(C.normalizePriorityFilter(['low', 'all']), []);
    eq(C.normalizePriorityFilter(['high', 'medium', 'normal', 'low', 'none']), []);
  });

  test('tasks: snippetMatchesPriority supports no-priority and multi-priority filters', function () {
    var note = { id: 'n1', isTask: false, body: 'plain note' };
    var lowTask = { id: 't1', isTask: true, task: { status: 'open', priority: 'low' } };
    var normalTask = { id: 't2', isTask: true, task: { status: 'open', priority: 'normal' } };
    var highTask = { id: 't3', isTask: true, task: { status: 'open', priority: 'high' } };

    eq(C.snippetMatchesPriority(note, []), true);
    eq(C.snippetMatchesPriority(note, 'all'), true);
    eq(C.snippetMatchesPriority(note, 'none'), true);
    eq(C.snippetMatchesPriority(highTask, 'none'), false);

    eq(C.snippetMatchesPriority(note, ['none', 'high']), true);
    eq(C.snippetMatchesPriority(highTask, ['none', 'high']), true);
    eq(C.snippetMatchesPriority(lowTask, ['none', 'high']), false);
    eq(C.snippetMatchesPriority(normalTask, ['low', 'normal']), true);
    eq(C.snippetMatchesPriority(note, ['low', 'normal']), false);
  });

  test('tasks: groupTasksByDueTimeline groups by dueDate ascending by default and ignores non-tasks/unscheduled', function () {
    var createdToday = new Date(2026, 11, 11, 10, 0).getTime();
    var tasks = [
      { id: 'note', isTask: false, createdAt: createdToday, body: 'note' },
      { id: 'nodue', isTask: true, createdAt: createdToday, task: { status: 'open', dueDate: null } },
      { id: 'd20', isTask: true, createdAt: createdToday, task: { status: 'open', priority: 'normal', dueDate: '2026-12-20', dueTime: '09:00' } },
      { id: 'd12', isTask: true, createdAt: createdToday, task: { status: 'open', priority: 'high', dueDate: '2026-12-12', dueTime: '14:30' } },
      { id: 'd15', isTask: true, createdAt: createdToday, task: { status: 'open', priority: 'normal', dueDate: '2026-12-15', dueTime: null } }
    ];
    var ascGroups = C.groupTasksByDueTimeline(tasks);
    eq(ascGroups.map(function (g) { return g.dayKey; }), ['2026-12-12', '2026-12-15', '2026-12-20']);
    eq(ascGroups[0].isDueTimeline, true);
    eq(ascGroups[0].entries[0].snippet.id, 'd12');
    eq(ascGroups[0].entries[0].hasDueTime, true);
    eq(ascGroups[1].entries[0].snippet.id, 'd15');
    eq(ascGroups[1].entries[0].hasDueTime, false);

    var descGroups = C.groupTasksByDueTimeline(tasks, { sortOrder: 'desc' });
    eq(descGroups.map(function (g) { return g.dayKey; }), ['2026-12-20', '2026-12-15', '2026-12-12']);
  });

  test('tasks: groupTasksByDueTimeline orders all-day vs timed tasks and computes gaps only between timed entries', function () {
    var created = new Date(2026, 11, 11, 9, 0).getTime();
    var tasks = [
      { id: 't14', isTask: true, createdAt: created, task: { status: 'open', priority: 'normal', dueDate: '2026-12-15', dueTime: '14:00' } },
      { id: 'allday-low', isTask: true, createdAt: created, task: { status: 'open', priority: 'low', dueDate: '2026-12-15', dueTime: null } },
      { id: 'allday-high', isTask: true, createdAt: created, task: { status: 'open', priority: 'high', dueDate: '2026-12-15', dueTime: null } },
      { id: 't09', isTask: true, createdAt: created, task: { status: 'open', priority: 'normal', dueDate: '2026-12-15', dueTime: '09:00' } },
      { id: 't0902', isTask: true, createdAt: created, task: { status: 'open', priority: 'normal', dueDate: '2026-12-15', dueTime: '09:02' } }
    ];

    var ascEntries = C.groupTasksByDueTimeline(tasks, { sortOrder: 'asc' })[0].entries;
    eq(
      ascEntries.map(function (e) { return e.snippet.id; }),
      ['allday-high', 'allday-low', 't09', 't0902', 't14']
    );
    eq(ascEntries[0].showGapBefore, false);
    eq(ascEntries[1].showGapBefore, false);
    eq(ascEntries[2].showGapBefore, false);
    eq(ascEntries[3].showGapBefore, false);
    eq(ascEntries[4].showGapBefore, true);
    eq(ascEntries[4].gapLabel, '4h 58m gap');

    var descEntries = C.groupTasksByDueTimeline(tasks, { sortOrder: 'desc' })[0].entries;
    eq(
      descEntries.map(function (e) { return e.snippet.id; }),
      ['t14', 't0902', 't09', 'allday-high', 'allday-low']
    );
    eq(descEntries[1].showGapBefore, true);
    eq(descEntries[3].showGapBefore, false);
  });

  test('tasks: due-date calendar counts, available day keys, and day filtering support byDueDate option', function () {
    var created = new Date(2026, 11, 11, 9, 0).getTime();
    var list = [
      { id: 't1', isTask: true, createdAt: created, task: { status: 'open', dueDate: '2026-12-12', dueTime: '09:00' } },
      { id: 't2', isTask: true, createdAt: created, task: { status: 'open', dueDate: '2026-12-12', dueTime: null } },
      { id: 't3', isTask: true, createdAt: created, task: { status: 'open', dueDate: '2027-01-05', dueTime: null } }
    ];

    eq(C.getAvailableDayKeys(list, { byDueDate: true }), ['2026-12-12', '2027-01-05']);
    eq(C.collectDaySnippetCounts(list, { byDueDate: true }), { '2026-12-12': 2, '2027-01-05': 1 });
    eq(C.collectMonthSnippetCounts(list, { byDueDate: true }), { '2026-12': 2, '2027-01': 1 });
    eq(C.collectYearSnippetCounts(list, { byDueDate: true }), { '2026': 2, '2027': 1 });
    eq(
      C.filterSnippetsByDayKey(list, '2026-12-12', { byDueDate: true }).map(function (s) { return s.id; }),
      ['t1', 't2']
    );
  });

  test('tasks: formatClosedTaskStatusBadge includes date and timestamp for completed, cancelled, and wont_do', function () {
    var ts = new Date(2026, 11, 7, 14, 35, 18).getTime();
    var expectedDate = new Date(ts).toLocaleDateString([], { month: 'short', day: 'numeric' });
    var expected12h = expectedDate + ' · ' + C.formatClockTime(ts, '12h', false);
    var expected24h = expectedDate + ' · ' + C.formatClockTime(ts, '24h', false);

    assert(C.formatClockTime(ts, '12h', false) !== C.formatClockTime(ts, '24h', false), '12h and 24h should differ for afternoon time');

    var done12 = C.formatClosedTaskStatusBadge({ status: 'completed', completedAt: ts }, '12h');
    eq(done12.className, 'task-badge is-history');
    eq(done12.timestampMs, ts);
    eq(done12.text, 'Done on ' + expected12h);

    var cancelled24 = C.formatClosedTaskStatusBadge({ status: 'cancelled', closedAt: ts }, '24h');
    eq(cancelled24.className, 'task-badge is-status-cancelled');
    eq(cancelled24.timestampMs, ts);
    eq(cancelled24.text, 'Cancelled on ' + expected24h);

    var wontDo12 = C.formatClosedTaskStatusBadge({ status: 'wont_do', closedAt: ts }, '12h');
    eq(wontDo12.className, 'task-badge is-status-wont-do');
    eq(wontDo12.timestampMs, ts);
    eq(wontDo12.text, "Won't do on " + expected12h);

    eq(C.formatClosedTaskStatusBadge({ status: 'cancelled', closedAt: null }, '12h').text, 'Cancelled');
    eq(C.formatClosedTaskStatusBadge({ status: 'wont_do', closedAt: null }, '12h').text, "Won't do");
    eq(C.formatClosedTaskStatusBadge({ status: 'completed', completedAt: null }, '12h'), null);
    eq(C.formatClosedTaskStatusBadge({ status: 'open', completedAt: ts, closedAt: ts }, '12h'), null);
  });

  // ---------------------------------------------------------------------------
  // Timezone formatting
  // ---------------------------------------------------------------------------
  test('timezone: formatUtcOffset formats integer, half-hour, and zero offsets', function () {
    eq(C.formatUtcOffset(0), 'UTC');
    eq(C.formatUtcOffset(-360), 'UTC-6');
    eq(C.formatUtcOffset(330), 'UTC+5:30');
    eq(C.formatUtcOffset(-210), 'UTC-3:30');
    eq(C.formatUtcOffset(60), 'UTC+1');
  });

  test('timezone: formatTimezoneParts builds distinct compact, label, and tooltip', function () {
    var res = C.formatTimezoneParts({
      offsetMinutes: -360,
      shortName: 'CST',
      longName: 'Central Standard Time',
      ianaName: 'America/Monterrey'
    });
    eq(res.compact, 'CST');
    eq(res.label, 'CST (UTC-6)');
    eq(res.utcOffset, 'UTC-6');
    eq(res.tooltip, 'America/Monterrey · Central Standard Time (UTC-6)');
  });

  test('timezone: formatTimezoneParts avoids redundant offset when shortName is GMT offset', function () {
    var res = C.formatTimezoneParts({
      offsetMinutes: 330,
      shortName: 'GMT+5:30',
      longName: 'India Standard Time',
      ianaName: 'Asia/Kolkata'
    });
    eq(res.compact, 'UTC+5:30');
    eq(res.label, 'UTC+5:30');
    eq(res.tooltip, 'Asia/Kolkata · India Standard Time (UTC+5:30)');
  });

  test('timezone: getLocalTimezoneInfo returns non-empty fields for current locale', function () {
    var info = C.getLocalTimezoneInfo(Date.now());
    assert(typeof info.label === 'string' && info.label.length > 0, 'label should be non-empty');
    assert(typeof info.compact === 'string' && info.compact.length > 0, 'compact should be non-empty');
    assert(typeof info.utcOffset === 'string' && info.utcOffset.indexOf('UTC') === 0, 'utcOffset should start with UTC');
    assert(typeof info.tooltip === 'string' && info.tooltip.length > 0, 'tooltip should be non-empty');
  });

  // ---------------------------------------------------------------------------
  // Day view navigation helpers
  // ---------------------------------------------------------------------------
  test('day-view: getAvailableDayKeys returns sorted unique YYYY-MM-DD keys', function () {
    var ts10 = new Date(2026, 11, 10, 9, 30).getTime();
    var ts10b = new Date(2026, 11, 10, 18, 0).getTime();
    var ts08 = new Date(2026, 11, 8, 12, 0).getTime();
    var ts12 = new Date(2026, 11, 12, 8, 0).getTime();
    var snippets = [
      { id: '1', createdAt: ts10 },
      { id: '2', createdAt: ts08 },
      { id: '3', createdAt: ts10b },
      { id: '4', createdAt: ts12 }
    ];
    eq(C.getAvailableDayKeys(snippets), ['2026-12-08', '2026-12-10', '2026-12-12']);
  });

  test('day-view: resolveDefaultDayKey prefers today, else latest past day, else earliest future day', function () {
    var keys = ['2026-12-05', '2026-12-09', '2026-12-14'];
    eq(C.resolveDefaultDayKey(keys, '2026-12-09'), '2026-12-09');
    eq(C.resolveDefaultDayKey(keys, '2026-12-11'), '2026-12-09');
    eq(C.resolveDefaultDayKey(keys, '2026-12-01'), '2026-12-05');
    eq(C.resolveDefaultDayKey([], '2026-12-11'), '2026-12-11');
  });

  test('day-view: getAdjacentDayKey navigates next (up) and prev (down) including from empty day', function () {
    var keys = ['2026-12-05', '2026-12-08', '2026-12-10', '2026-12-12'];
    eq(C.getAdjacentDayKey(keys, '2026-12-10', 'next'), '2026-12-12');
    eq(C.getAdjacentDayKey(keys, '2026-12-10', 'prev'), '2026-12-08');
    eq(C.getAdjacentDayKey(keys, '2026-12-12', 'next'), null);
    eq(C.getAdjacentDayKey(keys, '2026-12-05', 'prev'), null);
    eq(C.getAdjacentDayKey(keys, '2026-12-11', 'next'), '2026-12-12');
    eq(C.getAdjacentDayKey(keys, '2026-12-11', 'prev'), '2026-12-10');
  });

  test('day-view: filterSnippetsByDayKey returns only snippets on that day', function () {
    var ts10 = new Date(2026, 11, 10, 9, 30).getTime();
    var ts11 = new Date(2026, 11, 11, 10, 0).getTime();
    var s1 = { id: '1', createdAt: ts10 };
    var s2 = { id: '2', createdAt: ts11 };
    var s3 = { id: '3', createdAt: ts10, manual: ts11, timestampSource: 'manual' };
    var res10 = C.filterSnippetsByDayKey([s1, s2, s3], '2026-12-10');
    var res11 = C.filterSnippetsByDayKey([s1, s2, s3], '2026-12-11');
    eq(res10.map(function (s) { return s.id; }), ['1']);
    eq(res11.map(function (s) { return s.id; }), ['2', '3']);
  });

  test('day-view: resolveDayArrowNavigation maps ArrowRight to next and ArrowLeft to prev when enabled', function () {
    var keys = ['2026-12-08', '2026-12-10', '2026-12-12'];
    eq(
      C.resolveDayArrowNavigation({
        key: 'ArrowRight',
        viewMode: 'day',
        enabled: true,
        availableDayKeys: keys,
        currentDayKey: '2026-12-10'
      }),
      { direction: 'next', targetDayKey: '2026-12-12' }
    );
    eq(
      C.resolveDayArrowNavigation({
        key: 'ArrowLeft',
        viewMode: 'timeline',
        enabled: true,
        availableDayKeys: keys,
        currentDayKey: '2026-12-10'
      }),
      { direction: 'prev', targetDayKey: '2026-12-08' }
    );
    eq(
      C.resolveDayArrowNavigation({
        key: 'ArrowRight',
        viewMode: 'list',
        enabled: true,
        availableDayKeys: keys,
        currentDayKey: '2026-12-10'
      }),
      { direction: 'next', targetDayKey: '2026-12-12' }
    );
    eq(
      C.resolveDayArrowNavigation({
        key: 'ArrowRight',
        viewMode: 'day',
        enabled: true,
        availableDayKeys: keys,
        currentDayKey: '2026-12-12'
      }),
      { direction: 'next', targetDayKey: null }
    );
    eq(
      C.resolveDayArrowNavigation({
        key: 'ArrowLeft',
        viewMode: 'day',
        enabled: true,
        availableDayKeys: keys,
        currentDayKey: '2026-12-08'
      }),
      { direction: 'prev', targetDayKey: null }
    );
  });

  test('day-view: resolveDayArrowNavigation ignores disabled, unsupported views, modifiers, editable targets, and overlays', function () {
    var base = {
      key: 'ArrowRight',
      viewMode: 'day',
      enabled: true,
      availableDayKeys: ['2026-12-08', '2026-12-10'],
      currentDayKey: '2026-12-08'
    };
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { enabled: false })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { viewMode: 'unknown' })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { hasModifier: true })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { isEditableTarget: true })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { hasOpenOverlay: true })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { defaultPrevented: true })), null);
    eq(C.resolveDayArrowNavigation(Object.assign({}, base, { key: 'ArrowUp' })), null);
  });

  test('day-view: resolveVisibleDayKey picks straddling, first visible below anchor, or last section', function () {
    eq(C.resolveVisibleDayKey([], 100), null);
    eq(
      C.resolveVisibleDayKey(
        [
          { dayKey: '2026-12-12', top: 300, bottom: 600 },
          { dayKey: '2026-12-11', top: 624, bottom: 900 }
        ],
        110
      ),
      '2026-12-12'
    );
    eq(
      C.resolveVisibleDayKey(
        [
          { dayKey: '2026-12-12', top: -200, bottom: 90 },
          { dayKey: '2026-12-11', top: 104, bottom: 450 },
          { dayKey: '2026-12-10', top: 474, bottom: 800 }
        ],
        120
      ),
      '2026-12-11'
    );
    eq(
      C.resolveVisibleDayKey(
        [
          { dayKey: '2026-12-12', top: -500, bottom: -200 },
          { dayKey: '2026-12-11', top: -180, bottom: 50 }
        ],
        120
      ),
      '2026-12-11'
    );
  });

  // ---------------------------------------------------------------------------
  // Color palettes
  // ---------------------------------------------------------------------------
  test('palettes: COLOR_PALETTES includes original plus all 6 themes with light and dark tokens', function () {
    assert(Array.isArray(C.COLOR_PALETTES), 'COLOR_PALETTES should be an array');
    eq(
      C.COLOR_PALETTES.map(function (p) { return p.id; }),
      ['original', 'default', 'paper', 'nord', 'solarized', 'pink', 'crimson']
    );
    C.COLOR_PALETTES.forEach(function (p) {
      assert(typeof p.name === 'string' && p.name.length > 0, p.id + ' name');
      assert(typeof p.description === 'string' && p.description.length > 0, p.id + ' description');
      ['light', 'dark'].forEach(function (mode) {
        assert(p[mode] && typeof p[mode] === 'object', p.id + '.' + mode);
        ['bg', 'surface', 'accent', 'text'].forEach(function (k) {
          assert(/^#[0-9a-fA-F]{6}$/.test(p[mode][k]), p.id + '.' + mode + '.' + k);
        });
      });
    });
  });

  test('palettes: resolveColorPalette matches id and falls back to original', function () {
    eq(C.resolveColorPalette('original').name, 'Original');
    eq(C.resolveColorPalette('default').name, 'Classic Slate');
    eq(C.resolveColorPalette('nord').id, 'nord');
    eq(C.resolveColorPalette('crimson').name, 'Ruby Claret');
    eq(C.resolveColorPalette('unknown').id, 'original');
    eq(C.resolveColorPalette('').id, 'original');
    eq(C.resolveColorPalette(null).id, 'original');
  });

  test('palettes: buildPaletteCssVariables derives tokens with accessible contrast across all palettes', function () {
    C.COLOR_PALETTES.forEach(function (palette) {
      ['light', 'dark'].forEach(function (mode) {
        var vars = C.buildPaletteCssVariables(palette.id, mode);
        var expected = palette[mode];
        eq(vars['--bg-page'], expected.bg, palette.id + ' ' + mode + ' bg');
        eq(vars['--bg-surface'], expected.surface, palette.id + ' ' + mode + ' surface');
        eq(vars['--accent'], expected.accent, palette.id + ' ' + mode + ' accent');
        eq(vars['--text-primary'], expected.text, palette.id + ' ' + mode + ' text');
        assert(
          C.getContrastRatio(vars['--accent'], vars['--accent-fg']) >= 4.5,
          palette.id + ' ' + mode + ' accent-fg contrast'
        );
        assert(
          C.getContrastRatio(vars['--bg-surface'], vars['--text-muted']) >= 4.5,
          palette.id + ' ' + mode + ' text-muted contrast'
        );
      });
    });
  });

  test('palettes: normalizeThemePref and resolveEffectiveTheme follow system by default', function () {
    eq(C.normalizeThemePref(undefined), 'system');
    eq(C.normalizeThemePref('system'), 'system');
    eq(C.normalizeThemePref('dark'), 'dark');
    eq(C.normalizeThemePref('light'), 'light');
    eq(C.normalizeThemePref('bogus'), 'system');

    eq(C.resolveEffectiveTheme('system', true), 'dark');
    eq(C.resolveEffectiveTheme('system', false), 'light');
    eq(C.resolveEffectiveTheme(undefined, true), 'dark');
    eq(C.resolveEffectiveTheme('light', true), 'light');
    eq(C.resolveEffectiveTheme('dark', false), 'dark');

    eq(C.getNextThemePref('system'), 'light');
    eq(C.getNextThemePref('light'), 'dark');
    eq(C.getNextThemePref('dark'), 'system');
    eq(C.getNextThemePref(undefined), 'light');
    eq(C.getNextThemePref('bogus'), 'light');
  });

  // ---------------------------------------------------------------------------
  // Markdown parsing, live triggers & tag integration
  // ---------------------------------------------------------------------------
  test('markdown: parseMarkdownBlocks parses headings, paragraphs, hr, code blocks, and quotes', function () {
    var md = [
      '# Title One',
      '',
      'Line 1',
      'Line 2',
      '',
      '---',
      '',
      '> Quoted **text**',
      '',
      '```js',
      'const x = 1;',
      '```'
    ].join('\n');
    var blocks = C.parseMarkdownBlocks(md);
    eq(blocks.length, 5);
    eq(blocks[0], { type: 'heading', level: 1, text: 'Title One' });
    eq(blocks[1], { type: 'paragraph', text: 'Line 1\nLine 2' });
    eq(blocks[2], { type: 'hr' });
    eq(blocks[3], {
      type: 'blockquote',
      blocks: [{ type: 'paragraph', text: 'Quoted **text**' }]
    });
    eq(blocks[4], { type: 'code_block', lang: 'js', code: 'const x = 1;' });
  });

  test('markdown: parseMarkdownBlocks parses nested lists, ordered lists, and task lists', function () {
    var md = [
      '- [ ] first task',
      '  - nested bullet',
      '- [x] done task',
      '',
      '3. third item',
      '4. fourth item'
    ].join('\n');
    var blocks = C.parseMarkdownBlocks(md);
    eq(blocks.length, 2);
    eq(blocks[0].type, 'list');
    eq(blocks[0].ordered, false);
    eq(blocks[0].items.length, 2);
    eq(blocks[0].items[0].checked, false);
    eq(blocks[0].items[0].text, 'first task');
    eq(blocks[0].items[0].children.length, 1);
    eq(blocks[0].items[0].children[0].items[0].text, 'nested bullet');
    eq(blocks[0].items[1].checked, true);
    eq(blocks[1].ordered, true);
    eq(blocks[1].start, 3);
    eq(blocks[1].items.length, 2);
  });

  test('markdown: parseMarkdownInline handles formatting, links, escapes, and tags', function () {
    var tokens = C.parseMarkdownInline(
      '**bold** *it* ***both*** ~~del~~ `code #skip` [site](https://example.com) snake_case_ok #work/project 1/etc',
      ['work/project 1/etc']
    );
    eq(tokens[0], { type: 'strong', children: [{ type: 'text', value: 'bold' }] });
    eq(tokens[2], { type: 'em', children: [{ type: 'text', value: 'it' }] });
    eq(tokens[4], {
      type: 'strong',
      children: [{ type: 'em', children: [{ type: 'text', value: 'both' }] }]
    });
    eq(tokens[6], { type: 'del', children: [{ type: 'text', value: 'del' }] });
    eq(tokens[8], { type: 'code', value: 'code #skip' });
    eq(tokens[10], {
      type: 'link',
      href: 'https://example.com',
      text: 'site',
      children: [{ type: 'text', value: 'site' }]
    });
    var tagTok = tokens.filter(function (t) { return t.type === 'tag'; });
    eq(tagTok.length, 1);
    eq(tagTok[0].tag, 'work/project 1/etc');
    assert(
      tokens.some(function (t) { return t.type === 'text' && t.value.indexOf('snake_case_ok') !== -1; }),
      'underscore inside identifier should not become italic'
    );
  });

  test('markdown: sanitizeMarkdownUrl rejects unsafe protocols and allows http/https/mailto/relative', function () {
    eq(C.sanitizeMarkdownUrl('https://example.com/a?b=1'), 'https://example.com/a?b=1');
    eq(C.sanitizeMarkdownUrl('mailto:test@example.com'), 'mailto:test@example.com');
    eq(C.sanitizeMarkdownUrl('/docs/guide'), '/docs/guide');
    eq(C.sanitizeMarkdownUrl('javascript:alert(1)'), null);
    eq(C.sanitizeMarkdownUrl('JAVASCRIPT:alert(1)'), null);
    eq(C.sanitizeMarkdownUrl('data:text/html,<script>'), null);
  });

  test('tags: parseInlineTags ignores hashes in code spans/blocks and keeps formatted tags', function () {
    var body = [
      'Real **#work** and `#fake1`',
      '```',
      '#fake2',
      '```',
      'And #personal'
    ].join('\n');
    eq(C.parseInlineTags(body, []).tags, ['work', 'personal']);
  });

  test('markdown: detectLiveBlockTrigger recognizes block prefixes without hijacking #tags', function () {
    eq(C.detectLiveBlockTrigger('# ', ' '), { type: 'heading', level: 1, prefixLength: 2 });
    eq(C.detectLiveBlockTrigger('### ', ' '), { type: 'heading', level: 3, prefixLength: 4 });
    eq(C.detectLiveBlockTrigger('#work ', ' '), null);
    eq(C.detectLiveBlockTrigger('- ', ' '), { type: 'ul', prefixLength: 2 });
    eq(C.detectLiveBlockTrigger('2. ', ' '), { type: 'ol', start: 2, prefixLength: 3 });
    eq(C.detectLiveBlockTrigger('- [ ] ', ' '), { type: 'task', checked: false, prefixLength: 6 });
    eq(C.detectLiveBlockTrigger('[x] ', ' '), { type: 'task', checked: true, prefixLength: 4 });
    eq(C.detectLiveBlockTrigger('> ', ' '), { type: 'blockquote', prefixLength: 2 });
    eq(C.detectLiveBlockTrigger('```ts', 'Enter'), { type: 'code_block', lang: 'ts', prefixLength: 5 });
    eq(C.detectLiveBlockTrigger('---', 'Enter'), { type: 'hr', prefixLength: 3 });
  });

  test('markdown: detectLiveInlineTrigger converts completed tokens without premature triggers', function () {
    eq(C.detectLiveInlineTrigger('hello **world**'), {
      type: 'strong',
      start: 6,
      end: 15,
      text: 'world'
    });
    eq(C.detectLiveInlineTrigger('hello **world*'), null);
    eq(C.detectLiveInlineTrigger('hello *world*'), {
      type: 'em',
      start: 6,
      end: 13,
      text: 'world'
    });
    eq(C.detectLiveInlineTrigger('2 * 3 *'), null);
    eq(C.detectLiveInlineTrigger('***wow***'), {
      type: 'strong_em',
      start: 0,
      end: 9,
      text: 'wow'
    });
    eq(C.detectLiveInlineTrigger('use `fn()`'), {
      type: 'code',
      start: 4,
      end: 10,
      text: 'fn()'
    });
    eq(C.detectLiveInlineTrigger('~~old~~'), {
      type: 'del',
      start: 0,
      end: 7,
      text: 'old'
    });
    eq(C.detectLiveInlineTrigger('see [docs](https://noetime.dev)'), {
      type: 'link',
      start: 4,
      end: 31,
      text: 'docs',
      href: 'https://noetime.dev'
    });
    eq(C.detectLiveInlineTrigger('bad [x](javascript:alert(1))'), null);
    eq(C.detectLiveInlineTrigger('foo_bar_'), null);
  });

  test('markdown: toggleMarkdownTaskAtIndex toggles only the targeted checklist item', function () {
    var md = [
      '- [ ] task 0',
      '```',
      '- [ ] in code block',
      '```',
      '- [x] task 1'
    ].join('\n');
    var after0 = C.toggleMarkdownTaskAtIndex(md, 0);
    assert(after0.indexOf('- [x] task 0') !== -1, after0);
    assert(after0.indexOf('- [ ] in code block') !== -1, after0);
    var after1 = C.toggleMarkdownTaskAtIndex(after0, 1);
    assert(after1.indexOf('- [ ] task 1') !== -1, after1);
  });

  test('markdown: markdownToPlainText strips syntax cleanly', function () {
    eq(
      C.markdownToPlainText('## Heading\n\n- [ ] Check **this** [link](https://a.co) `ok`'),
      'Heading [ ] Check this link ok'
    );
  });

  // ---------------------------------------------------------------------------
  // Sidebar width clamping & normalization
  // ---------------------------------------------------------------------------
  test('sidebar: normalizeSidebarWidth clamps bounds and handles invalid input', function () {
    eq(C.normalizeSidebarWidth(undefined), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth(null), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth(''), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth('abc'), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth(0), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth(-100), C.SIDEBAR_DEFAULT_WIDTH);
    eq(C.normalizeSidebarWidth(120), C.SIDEBAR_MIN_WIDTH);
    eq(C.normalizeSidebarWidth(319.6), 320);
    eq(C.normalizeSidebarWidth(900), C.SIDEBAR_MAX_WIDTH);
  });

  test('sidebar: getMaxSidebarWidth and clampSidebarWidth respect viewport space', function () {
    eq(C.getMaxSidebarWidth(), C.SIDEBAR_MAX_WIDTH);
    eq(C.getMaxSidebarWidth(1440), C.SIDEBAR_MAX_WIDTH);
    eq(C.getMaxSidebarWidth(861), 481);
    eq(C.getMaxSidebarWidth(500), C.SIDEBAR_MIN_WIDTH);
    eq(C.clampSidebarWidth(500, 1440), 500);
    eq(C.clampSidebarWidth(500, 861), 481);
    eq(C.clampSidebarWidth(180, 1440), C.SIDEBAR_MIN_WIDTH);
    eq(C.clampSidebarWidth('invalid', 1440), C.SIDEBAR_DEFAULT_WIDTH);
  });

  test('sidebar: canScrollVertically stops at boundaries and non-overflowing containers', function () {
    eq(C.canScrollVertically(0, 400, 400, 10), false);
    eq(C.canScrollVertically(0, 400, 401, 10), false);
    eq(C.canScrollVertically(0, 400, 800, 0), false);
    eq(C.canScrollVertically(0, 400, 800, -10), false);
    eq(C.canScrollVertically(0, 400, 800, 10), true);
    eq(C.canScrollVertically(200, 400, 800, 10), true);
    eq(C.canScrollVertically(200, 400, 800, -10), true);
    eq(C.canScrollVertically(399, 400, 800, 10), false);
    eq(C.canScrollVertically(400, 400, 800, 10), false);
    eq(C.canScrollVertically(399.5, 400, 800, 10), false);
    eq(C.canScrollVertically(398.5, 400, 800, 10), true);
    eq(C.canScrollVertically(400, 400, 800, -10), true);
    eq(C.canScrollVertically(NaN, 400, 800, 10), false);
  });

  // ---------------------------------------------------------------------------
  // Day-windowed timeline pagination
  // ---------------------------------------------------------------------------
  test('pagination: computeDayWindowSlice handles empty and bounded day limits', function () {
    eq(C.computeDayWindowSlice([]), {
      visibleGroups: [],
      visibleDayCount: 0,
      totalDayCount: 0,
      remainingDayCount: 0,
      visibleSnippetCount: 0,
      totalSnippetCount: 0,
      remainingSnippetCount: 0,
      hasMore: false
    });

    var groups = [];
    for (var i = 1; i <= 15; i++) {
      var dd = i < 10 ? '0' + i : String(i);
      groups.push({
        dayKey: '2026-12-' + dd,
        snippetCount: 5,
        entries: [{ snippet: { id: 's-' + i } }]
      });
    }

    var firstPage = C.computeDayWindowSlice(groups, { dayLimit: 4, minSnippets: 0 });
    eq(firstPage.visibleDayCount, 4);
    eq(firstPage.remainingDayCount, 11);
    eq(firstPage.visibleSnippetCount, 20);
    eq(firstPage.totalSnippetCount, 75);
    eq(firstPage.remainingSnippetCount, 55);
    eq(firstPage.hasMore, true);
    eq(firstPage.visibleGroups[3].dayKey, '2026-12-04');

    var minBudget = C.computeDayWindowSlice(groups, { dayLimit: 2, minSnippets: 18 });
    eq(minBudget.visibleDayCount, 4);
    eq(minBudget.visibleSnippetCount, 20);
    eq(minBudget.hasMore, true);

    var targetExpanded = C.computeDayWindowSlice(groups, {
      dayLimit: 2,
      minSnippets: 0,
      targetDayKey: '2026-12-09'
    });
    eq(targetExpanded.visibleDayCount, 9);
    eq(targetExpanded.visibleSnippetCount, 45);
    eq(targetExpanded.hasMore, true);

    var showAll = C.computeDayWindowSlice(groups, { dayLimit: Infinity, minSnippets: 0 });
    eq(showAll.visibleDayCount, 15);
    eq(showAll.remainingDayCount, 0);
    eq(showAll.remainingSnippetCount, 0);
    eq(showAll.hasMore, false);
  });

  test('pagination: findDayKeyForSnippetId locates matching snippet dayKey', function () {
    var groups = [
      { dayKey: '2026-12-12', entries: [{ snippet: { id: 'a' } }, { snippet: { id: 'b' } }] },
      { dayKey: '2026-12-11', entries: [{ snippet: { id: 'c' } }] }
    ];
    eq(C.findDayKeyForSnippetId(groups, 'c'), '2026-12-11');
    eq(C.findDayKeyForSnippetId(groups, 'a'), '2026-12-12');
    eq(C.findDayKeyForSnippetId(groups, 'missing'), null);
    eq(C.findDayKeyForSnippetId(groups, null), null);
  });

  // ---------------------------------------------------------------------------
  // Search haystack cache & pre-indexed snippet buckets
  // ---------------------------------------------------------------------------
  test('filtering: getCachedSearchHaystack caches by snippet and refreshes on edit', function () {
    var cache = new WeakMap();
    var s1 = { id: 's1', title: 'Alpha Plan', body: 'Meet Bob #work/proj', tags: ['work/proj'] };
    var first = C.getCachedSearchHaystack(s1, cache);
    assert(first.indexOf('alpha plan') !== -1, 'title included');
    assert(first.indexOf('meet bob') !== -1, 'body included');
    assert(first.indexOf('#work/proj work/proj') !== -1, 'tags included');

    var second = C.getCachedSearchHaystack(s1, cache);
    eq(second, first);

    // In-place edit invalidates stale cache entry
    s1.body = 'Updated Agenda';
    var afterInPlaceEdit = C.getCachedSearchHaystack(s1, cache);
    assert(afterInPlaceEdit.indexOf('updated agenda') !== -1, 'in-place body update reflected');
    assert(afterInPlaceEdit.indexOf('meet bob') === -1, 'stale body removed');

    // Replacement object gets its own entry
    var s1Replaced = { id: 's1', title: 'Beta', body: 'New note', tags: [] };
    var replacedHaystack = C.getCachedSearchHaystack(s1Replaced, cache);
    assert(replacedHaystack.indexOf('beta') !== -1, 'replacement object cached');
  });

  test('filtering: buildSnippetBuckets and filterSnippetsWithIndex partition notes and tasks', function () {
    var nowMs = new Date(2026, 11, 12, 10, 0, 0, 0).getTime();
    var untaggedNote = { id: 'n1', title: 'Plain', body: 'Just a note', tags: [], isTask: false, task: null };
    var taggedNote = {
      id: 'n2',
      title: 'Project',
      body: 'Spec details',
      tags: ['work/alpha', 'work/beta'],
      isTask: false,
      task: null
    };
    var openTodayTask = {
      id: 't1',
      title: 'Today Task',
      body: 'Ship fix',
      tags: ['work/alpha'],
      isTask: true,
      task: { status: 'open', priority: 'high', dueDate: '2026-12-12', dueTime: '' }
    };
    var openUpcomingTask = {
      id: 't2',
      title: 'Tomorrow Task',
      body: 'Plan sprint',
      tags: ['personal'],
      isTask: true,
      task: { status: 'open', priority: 'normal', dueDate: '2026-12-13', dueTime: '' }
    };
    var completedTask = {
      id: 't3',
      title: 'Done Task',
      body: 'Already shipped',
      tags: [],
      isTask: true,
      task: { status: 'completed', priority: 'low', dueDate: '2026-12-11', dueTime: '' }
    };
    var cancelledTask = {
      id: 't4',
      title: 'Cancelled Task',
      body: 'Dropped',
      tags: [],
      isTask: true,
      task: { status: 'cancelled', priority: 'none', dueDate: '', dueTime: '' }
    };
    var wontDoTask = {
      id: 't5',
      title: 'Wont Do Task',
      body: 'Skipped',
      tags: [],
      isTask: true,
      task: { status: 'wont_do', priority: 'none', dueDate: '', dueTime: '' }
    };

    var list = [untaggedNote, taggedNote, openTodayTask, openUpcomingTask, completedTask, cancelledTask, wontDoTask];
    var buckets = C.buildSnippetBuckets(list);

    eq(buckets.untagged.map(function (s) { return s.id; }), ['n1', 't3', 't4', 't5']);
    eq(buckets.tasks.map(function (s) { return s.id; }), ['t1', 't2', 't3', 't4', 't5']);
    eq(buckets.tasksOpen.map(function (s) { return s.id; }), ['t1', 't2']);
    eq(buckets.tasksCompleted.map(function (s) { return s.id; }), ['t3']);
    eq(buckets.tasksCancelled.map(function (s) { return s.id; }), ['t4']);
    eq(buckets.tasksWontDo.map(function (s) { return s.id; }), ['t5']);

    // Ancestor tag bucket deduplicates snippet with multiple sibling tags under work/
    eq(buckets.byTag.get('work').map(function (s) { return s.id; }), ['n2', 't1']);
    eq(buckets.byTag.get('work/alpha').map(function (s) { return s.id; }), ['n2', 't1']);
    eq(buckets.byTag.get('work/beta').map(function (s) { return s.id; }), ['n2']);

    var cache = new WeakMap();
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'tag', tagKey: 'work', nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['n2', 't1']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'tasks-today', nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['t1']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'tasks-upcoming', nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['t2']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'tasks-completed', nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['t3']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'all', priorityFilter: ['high'], nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['t1']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'all', searchQuery: '#work/beta', nowMs: nowMs }, cache)
        .map(function (s) { return s.id; }),
      ['n2']
    );
    eq(
      C.filterSnippetsWithIndex(list, buckets, { filterType: 'tag', tagKey: 'nonexistent', nowMs: nowMs }, cache),
      []
    );
  });

  test('tree: createTagTreeCache returns cached tree and paths until dataVersion bumps', function () {
    var cache = C.createTagTreeCache();
    var snippets = [{ id: '1', tags: ['work/a'] }];
    var customTags = ['personal'];

    var tree1 = cache.getTree(1, snippets, customTags);
    var tree2 = cache.getTree(1, snippets, customTags);
    assert(tree1 === tree2, 'same version returns identical tree reference');

    var paths1 = cache.getKnownPaths(1, snippets, customTags);
    var paths2 = cache.getKnownPaths(1, snippets, customTags);
    assert(paths1 === paths2, 'same version returns identical paths reference');
    eq(paths1, ['personal', 'work', 'work/a']);

    var nextSnippets = [{ id: '1', tags: ['work/a'] }, { id: '2', tags: ['work/b'] }];
    var tree3 = cache.getTree(2, nextSnippets, customTags);
    var paths3 = cache.getKnownPaths(2, nextSnippets, customTags);
    assert(tree3 !== tree1, 'bumped version rebuilds tree');
    assert(paths3 !== paths1, 'bumped version rebuilds paths');
    eq(paths3, ['personal', 'work', 'work/a', 'work/b']);
  });

  // ---------------------------------------------------------------------------
  // Incremental persistence diffing
  // ---------------------------------------------------------------------------
  test('persistence: diffSnippetPersistenceState detects single edits, adds, deletes, and bulk ref diffs', function () {
    var s1 = { id: 's1', body: 'one' };
    var s2 = { id: 's2', body: 'two' };
    var s3 = { id: 's3', body: 'three' };

    var initial = C.diffSnippetPersistenceState([s1, s2], [], null);
    eq(initial.orderedIds, ['s1', 's2']);
    eq(initial.orderChanged, true);
    eq(initial.changedSnippets.map(function (s) { return s.id; }), ['s1', 's2']);
    eq(initial.removedIds, []);

    // In-place edit on 1 snippet (explicitChangedIds) -> only that 1 snippet, order unchanged
    s2.body = 'two-edited';
    var afterEdit = C.diffSnippetPersistenceState(
      [s1, s2],
      initial.orderedIds,
      initial.nextRefs,
      ['s2'],
      null
    );
    eq(afterEdit.orderChanged, false);
    eq(afterEdit.changedSnippets.map(function (s) { return s.id; }), ['s2']);
    eq(afterEdit.removedIds, []);

    // Adding 1 snippet -> only new snippet changed, orderChanged = true
    var afterAdd = C.diffSnippetPersistenceState(
      [s1, s2, s3],
      afterEdit.orderedIds,
      afterEdit.nextRefs,
      ['s3'],
      null
    );
    eq(afterAdd.orderChanged, true);
    eq(afterAdd.orderedIds, ['s1', 's2', 's3']);
    eq(afterAdd.changedSnippets.map(function (s) { return s.id; }), ['s3']);
    eq(afterAdd.removedIds, []);

    // Replacing 1 snippet reference (like renameTagInSnippets) without explicit ids -> only replaced ref changed
    var s2Replaced = { id: 's2', body: 'two-renamed' };
    var afterBulkReplace = C.diffSnippetPersistenceState(
      [s1, s2Replaced, s3],
      afterAdd.orderedIds,
      afterAdd.nextRefs
    );
    eq(afterBulkReplace.orderChanged, false);
    eq(afterBulkReplace.changedSnippets.map(function (s) { return s.id; }), ['s2']);
    eq(afterBulkReplace.removedIds, []);

    // Deleting 1 snippet -> 0 changedSnippets, 1 removedId, orderChanged = true
    var afterDelete = C.diffSnippetPersistenceState(
      [s1, s3],
      afterBulkReplace.orderedIds,
      afterBulkReplace.nextRefs,
      null,
      ['s2']
    );
    eq(afterDelete.orderChanged, true);
    eq(afterDelete.orderedIds, ['s1', 's3']);
    eq(afterDelete.changedSnippets, []);
    eq(afterDelete.removedIds, ['s2']);
  });

  print((failed ? 'FAILED' : 'PASSED') + ': ' + passed + ' passed, ' + failed + ' failed' +
    (skipped ? ', ' + skipped + ' skipped' : ''));
  if (failed) throw new Error(failed + ' test(s) failed');
})();
