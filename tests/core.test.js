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
    ['parseHeader', 'parseInlineTags', 'buildTagTree', 'createSampleSnippets',
      'groupByFiveMinuteIncrements', 'groupByDynamicTimeline'].forEach(function (k) {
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
  // 5-minute timeline grouping
  // ---------------------------------------------------------------------------
  var base = new Date(2026, 0, 1, 10, 0).getTime();
  var MIN = 60000;

  test('timeline: getFiveMinBucketStart floors to 5-minute boundary', function () {
    eq(C.getFiveMinBucketStart(base + 7 * MIN + 30000), base + 5 * MIN);
  });

  test('timeline: groupByFiveMinuteIncrements buckets and orders desc by default', function () {
    var sn = [
      { id: 'a', createdAt: base + 1 * MIN, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 7 * MIN, tags: [], body: 'y' },
      { id: 'c', createdAt: base + 2 * MIN, tags: [], body: 'z' }
    ];
    var days = C.groupByFiveMinuteIncrements(sn, {});
    eq(days.length, 1);
    eq(days[0].snippetCount, 3);
    var slots = days[0].slots;
    eq(slots.map(function (s) { return s.bucketStartMs; }), [base + 5 * MIN, base]);
    eq(slots[1].snippets.map(function (s) { return s.id; }), ['c', 'a']);
  });

  test('timeline: asc sort order reverses slots', function () {
    var sn = [
      { id: 'a', createdAt: base + 1 * MIN, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 7 * MIN, tags: [], body: 'y' }
    ];
    var slots = C.groupByFiveMinuteIncrements(sn, { sortOrder: 'asc' })[0].slots;
    eq(slots[0].bucketStartMs, base);
  });

  test('timeline: Every 5m (full) density fills empty buckets', function () {
    var sn = [
      { id: 'a', createdAt: base, tags: [], body: 'x' },
      { id: 'b', createdAt: base + 20 * MIN, tags: [], body: 'y' }
    ];
    var active = C.groupByFiveMinuteIncrements(sn, { density: 'active' })[0].slots;
    var full = C.groupByFiveMinuteIncrements(sn, { density: 'full' })[0].slots;
    eq(active.length, 2);
    eq(full.length, 5);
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

  // ---------------------------------------------------------------------------
  // Sample data
  // ---------------------------------------------------------------------------
  test('sample: createSampleSnippets yields demo snippets with timestamps', function () {
    var s = C.createSampleSnippets(Date.now());
    assert(s.length > 0, 'no samples');
    s.forEach(function (sn) {
      assert(sn.isDemo === true, 'not flagged demo');
      assert(Number.isFinite(C.getSnippetTimestamp(sn)), 'bad timestamp ' + sn.id);
    });
  });

  print((failed ? 'FAILED' : 'PASSED') + ': ' + passed + ' passed, ' + failed + ' failed' +
    (skipped ? ', ' + skipped + ' skipped' : ''));
  if (failed) throw new Error(failed + ' test(s) failed');
})();
