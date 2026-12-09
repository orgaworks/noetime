(function () {
  'use strict';

  var STORAGE_KEY = 'notetime.snippets.v1';
  var PREFS_KEY = 'notetime.prefs.v1';
  var DEMO_VERSION_KEY = 'notetime.demoVersion';
  var CURRENT_DEMO_VERSION = '3';
  var FIVE_MIN_MS = 5 * 60 * 1000;

  // =========================================================================
  // Core Pure Logic (exposed on globalThis.NoteTimeCore for unit testing)
  // =========================================================================

  function generateId() {
    if (
      typeof globalThis !== 'undefined' &&
      globalThis.crypto &&
      typeof globalThis.crypto.randomUUID === 'function'
    ) {
      return globalThis.crypto.randomUUID();
    }
    return (
      'nt-' +
      Date.now().toString(36) +
      '-' +
      Math.random().toString(36).slice(2, 10)
    );
  }

  function normalizeSegment(segment) {
    return segment.trim().replace(/\s+/g, ' ');
  }

  function parseHeader(rawHeader) {
    if (typeof rawHeader !== 'string') {
      return { title: '', tags: [] };
    }
    var trimmed = rawHeader.trim();
    if (!trimmed) {
      return { title: '', tags: [] };
    }

    var firstTagIndex = -1;
    for (var i = 0; i < trimmed.length; i++) {
      if (trimmed[i] === '#') {
        if (i === 0 || /[\s,;]/.test(trimmed[i - 1])) {
          firstTagIndex = i;
          break;
        }
      }
    }

    if (firstTagIndex === -1) {
      return {
        title: trimmed.replace(/[,;]+$/, '').trim(),
        tags: []
      };
    }

    var titlePart = trimmed
      .slice(0, firstTagIndex)
      .replace(/[\s,;]+$/, '')
      .trim();
    var tagsPart = trimmed.slice(firstTagIndex);

    var tags = [];
    var seen = Object.create(null);
    var regex = /#([^#,;]+)/g;
    var match;

    while ((match = regex.exec(tagsPart)) !== null) {
      var rawTag = match[1];
      var segments = rawTag
        .split('/')
        .map(normalizeSegment)
        .filter(Boolean);
      if (segments.length === 0) {
        continue;
      }
      var normalizedPath = segments.join('/');
      var key = normalizedPath.toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        tags.push(normalizedPath);
      }
    }

    return {
      title: titlePart,
      tags: tags
    };
  }

  function isHexColorToken(str) {
    return /^(?=[0-9a-f]*\d)(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(str);
  }

  function parseInlineTags(body, knownTagPaths) {
    if (typeof body !== 'string' || body.indexOf('#') === -1) {
      return { tags: [], matches: [] };
    }

    var sortedKnown = Array.isArray(knownTagPaths)
      ? knownTagPaths
          .filter(function (p) {
            return typeof p === 'string' && p.length > 0;
          })
          .slice()
          .sort(function (a, b) {
            return b.length - a.length;
          })
      : [];

    var matches = [];
    var tags = [];
    var seen = Object.create(null);

    for (var i = 0; i < body.length; i++) {
      if (body[i] !== '#') continue;
      if (i > 0 && !/[\s(\[{"']/.test(body[i - 1])) continue;

      var rest = body.slice(i + 1);
      var matchedEnd = -1;
      var matchedTag = '';

      // 1. Explicitly closed multi-word inline tag: #work/client alpha/phase 2#
      var closedMatch = /^([A-Za-z][^#,;!?()[\]{}\n]*?)#(?=$|[\s.,;:!?)\]}"'])/.exec(rest);
      if (closedMatch) {
        var closedSegs = closedMatch[1]
          .split('/')
          .map(normalizeSegment)
          .filter(Boolean);
        if (closedSegs.length > 0) {
          matchedTag = closedSegs.join('/');
          matchedEnd = i + 1 + closedMatch[0].length;
        }
      }

      // 2. Known multi-word / existing tag match (longest-first)
      if (matchedEnd === -1 && sortedKnown.length > 0) {
        var restLower = rest.toLowerCase();
        for (var k = 0; k < sortedKnown.length; k++) {
          var known = sortedKnown[k];
          if (restLower.indexOf(known.toLowerCase()) === 0) {
            var endIdx = i + 1 + known.length;
            var nextCh = endIdx < body.length ? body[endIdx] : '';
            if (
              endIdx === body.length ||
              (/[\s.,;:!?)\]}"']/.test(nextCh) && nextCh !== '/' && !/[A-Za-z0-9_-]/.test(nextCh))
            ) {
              var knownSegs = rest
                .slice(0, known.length)
                .split('/')
                .map(normalizeSegment)
                .filter(Boolean);
              if (knownSegs.length > 0) {
                matchedTag = knownSegs.join('/');
                matchedEnd = endIdx;
                break;
              }
            }
          }
        }
      }

      // 3. Standard & numbered nested inline tag: #work/project 1/etc, #personal/ideas
      if (matchedEnd === -1) {
        var stdMatch = /^([A-Za-z][A-Za-z0-9_-]*(?:[ ]+\d+)?(?:\/[A-Za-z0-9_-]+(?:[ ]+\d+)?)*)/.exec(rest);
        if (stdMatch) {
          var rawStd = stdMatch[1];
          var stdEnd = i + 1 + rawStd.length;
          var afterCh = stdEnd < body.length ? body[stdEnd] : '';
          if (
            (stdEnd === body.length || !/[A-Za-z0-9_\/-]/.test(afterCh)) &&
            !(rawStd.indexOf('/') === -1 && isHexColorToken(rawStd))
          ) {
            var stdSegs = rawStd
              .split('/')
              .map(normalizeSegment)
              .filter(Boolean);
            if (stdSegs.length > 0) {
              matchedTag = stdSegs.join('/');
              matchedEnd = stdEnd;
            }
          }
        }
      }

      if (matchedEnd !== -1 && matchedTag) {
        matches.push({
          start: i,
          end: matchedEnd,
          raw: body.slice(i, matchedEnd),
          tag: matchedTag
        });
        var key = matchedTag.toLowerCase();
        if (!seen[key]) {
          seen[key] = true;
          tags.push(matchedTag);
        }
        i = matchedEnd - 1;
      }
    }

    return {
      tags: tags,
      matches: matches
    };
  }

  function extractSnippetMeta(headerRaw, body, knownTagPaths) {
    var headerParsed = parseHeader(headerRaw);
    var inlineParsed = parseInlineTags(body, knownTagPaths);
    var merged = [];
    var seen = Object.create(null);

    function addTag(t) {
      var key = String(t).toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        merged.push(t);
      }
    }

    headerParsed.tags.forEach(addTag);
    inlineParsed.tags.forEach(addTag);

    return {
      title: headerParsed.title,
      headerTags: headerParsed.tags,
      inlineTags: inlineParsed.tags,
      tags: merged,
      inlineMatches: inlineParsed.matches
    };
  }

  function snippetMatchesTag(snippet, selectedTagKey) {
    if (!selectedTagKey) {
      return true;
    }
    var target = selectedTagKey.toLowerCase();
    var tags = Array.isArray(snippet && snippet.tags) ? snippet.tags : [];
    for (var i = 0; i < tags.length; i++) {
      var lower = String(tags[i]).toLowerCase();
      if (lower === target || lower.indexOf(target + '/') === 0) {
        return true;
      }
    }
    return false;
  }

  function compareNatural(a, b) {
    return a.localeCompare(b, undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  }

  function buildTagTree(snippets) {
    var rootMap = Object.create(null);
    var list = Array.isArray(snippets) ? snippets : [];

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      var snippetId = snippet && snippet.id != null ? String(snippet.id) : 'idx-' + i;
      var tags = Array.isArray(snippet && snippet.tags) ? snippet.tags : [];

      for (var t = 0; t < tags.length; t++) {
        var rawTag = String(tags[t]);
        var segments = rawTag
          .split('/')
          .map(normalizeSegment)
          .filter(Boolean);
        if (segments.length === 0) {
          continue;
        }

        var currentMap = rootMap;
        var pathParts = [];

        for (var s = 0; s < segments.length; s++) {
          var segName = segments[s];
          pathParts.push(segName);
          var fullPath = pathParts.join('/');
          var key = fullPath.toLowerCase();

          if (!currentMap[key]) {
            currentMap[key] = {
              name: segName,
              path: fullPath,
              key: key,
              directIds: Object.create(null),
              totalIds: Object.create(null),
              childrenMap: Object.create(null)
            };
          }

          var node = currentMap[key];
          node.totalIds[snippetId] = true;
          if (s === segments.length - 1) {
            node.directIds[snippetId] = true;
          }
          currentMap = node.childrenMap;
        }
      }
    }

    function finalize(nodeMap) {
      var keys = Object.keys(nodeMap);
      var nodes = [];
      for (var k = 0; k < keys.length; k++) {
        var raw = nodeMap[keys[k]];
        nodes.push({
          name: raw.name,
          path: raw.path,
          key: raw.key,
          directCount: Object.keys(raw.directIds).length,
          totalCount: Object.keys(raw.totalIds).length,
          children: finalize(raw.childrenMap)
        });
      }
      nodes.sort(function (a, b) {
        return compareNatural(a.name, b.name);
      });
      return nodes;
    }

    return finalize(rootMap);
  }

  function collectAllTagPaths(tree) {
    var paths = [];
    function walk(nodes) {
      for (var i = 0; i < nodes.length; i++) {
        paths.push(nodes[i].path);
        if (nodes[i].children && nodes[i].children.length > 0) {
          walk(nodes[i].children);
        }
      }
    }
    walk(Array.isArray(tree) ? tree : []);
    paths.sort(compareNatural);
    return paths;
  }

  function getFiveMinBucketStart(timestampMs) {
    var d = new Date(timestampMs);
    var flooredMinutes = Math.floor(d.getMinutes() / 5) * 5;
    d.setMinutes(flooredMinutes, 0, 0);
    return d.getTime();
  }

  function getLocalDayStart(timestampMs) {
    var d = new Date(timestampMs);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  function getLocalDayKey(timestampMs) {
    var d = new Date(timestampMs);
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  function groupByFiveMinuteIncrements(snippets, options) {
    var opts = options || {};
    var sortOrder = opts.sortOrder === 'asc' ? 'asc' : 'desc';
    var density = opts.density === 'full' ? 'full' : 'active';
    var list = Array.isArray(snippets) ? snippets : [];

    var dayMap = Object.create(null);

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      var createdAt = Number(snippet.createdAt);
      if (!Number.isFinite(createdAt)) {
        continue;
      }
      var dayKey = getLocalDayKey(createdAt);
      if (!dayMap[dayKey]) {
        dayMap[dayKey] = {
          dayKey: dayKey,
          dayStartMs: getLocalDayStart(createdAt),
          snippets: []
        };
      }
      dayMap[dayKey].snippets.push(snippet);
    }

    var dayKeys = Object.keys(dayMap).sort(function (a, b) {
      return sortOrder === 'asc'
        ? dayMap[a].dayStartMs - dayMap[b].dayStartMs
        : dayMap[b].dayStartMs - dayMap[a].dayStartMs;
    });

    var result = [];

    for (var d = 0; d < dayKeys.length; d++) {
      var day = dayMap[dayKeys[d]];
      var bucketMap = Object.create(null);
      var minBucket = Infinity;
      var maxBucket = -Infinity;

      for (var s = 0; s < day.snippets.length; s++) {
        var item = day.snippets[s];
        var bucketStart = getFiveMinBucketStart(item.createdAt);
        if (bucketStart < minBucket) minBucket = bucketStart;
        if (bucketStart > maxBucket) maxBucket = bucketStart;
        if (!bucketMap[bucketStart]) {
          bucketMap[bucketStart] = [];
        }
        bucketMap[bucketStart].push(item);
      }

      var bucketStarts = Object.keys(bucketMap).map(Number);
      for (var b = 0; b < bucketStarts.length; b++) {
        bucketMap[bucketStarts[b]].sort(function (a, c) {
          return sortOrder === 'asc'
            ? a.createdAt - c.createdAt
            : c.createdAt - a.createdAt;
        });
      }

      var slots = [];

      if (density === 'full') {
        if (sortOrder === 'asc') {
          for (var t = minBucket; t <= maxBucket; t += FIVE_MIN_MS) {
            slots.push({
              bucketStartMs: t,
              bucketEndMs: t + FIVE_MIN_MS,
              snippets: bucketMap[t] || [],
              gapMinutesBefore: 0
            });
          }
        } else {
          for (var tDesc = maxBucket; tDesc >= minBucket; tDesc -= FIVE_MIN_MS) {
            slots.push({
              bucketStartMs: tDesc,
              bucketEndMs: tDesc + FIVE_MIN_MS,
              snippets: bucketMap[tDesc] || [],
              gapMinutesBefore: 0
            });
          }
        }
      } else {
        bucketStarts.sort(function (a, c) {
          return sortOrder === 'asc' ? a - c : c - a;
        });

        for (var idx = 0; idx < bucketStarts.length; idx++) {
          var bs = bucketStarts[idx];
          var gapMinutes = 0;
          if (idx > 0) {
            var prevBs = bucketStarts[idx - 1];
            var diffMinutes = Math.round(Math.abs(prevBs - bs) / 60000);
            if (diffMinutes > 5) {
              gapMinutes = diffMinutes - 5;
            }
          }
          slots.push({
            bucketStartMs: bs,
            bucketEndMs: bs + FIVE_MIN_MS,
            snippets: bucketMap[bs],
            gapMinutesBefore: gapMinutes
          });
        }
      }

      result.push({
        dayKey: day.dayKey,
        dayStartMs: day.dayStartMs,
        snippetCount: day.snippets.length,
        slots: slots
      });
    }

    return result;
  }

  function createSampleSnippets(nowMs) {
    var minute = 60 * 1000;
    var now = new Date(nowMs);
    var todayStart = getLocalDayStart(nowMs);
    var elapsedMs = Math.max(0, nowMs - todayStart);

    // 6 entries for Today (daysAgo = 0)
    var todayEntries = [
      {
        headerRaw: 'Kickoff Notes #work/project 1/etc',
        body: 'Captured quick checklist for #work/project 1/etc: confirm API payload shape, verify edge cases, and share draft link with design.'
      },
      {
        headerRaw: '',
        body: 'Follow-up inline thought in the same window: keep tag filtering inclusive of child branches like #work/project 1/etc.'
      },
      {
        headerRaw: 'Caching Layer #work/project 1/architecture',
        body: 'Evaluated local-first storage with automatic 5-minute timeline bucketing. Zero round-trips makes capture feel instant.'
      },
      {
        headerRaw: '',
        body: 'Staging build green for #work/ops/deploy. Canary metrics look steady after shifting 25% of traffic.'
      },
      {
        headerRaw: '',
        body: 'Quick untagged scratch note: pick up coffee beans on the way home.'
      },
      {
        headerRaw: 'Morning Standup #work/project 1/meetings',
        body: 'Synced with Priya on timeline density toggle — Active view for quick scanning, Every 5m for exact slot cadence. Logged follow-up under #work/project 1/etc.'
      }
    ];

    var todayOffsets = [-2 * minute, -4 * minute, -11 * minute, -16 * minute, -28 * minute, -39 * minute];
    var todayFractions = [0.95, 0.80, 0.62, 0.44, 0.27, 0.12];

    var pastEntries = [
      // daysAgo: 1 (Yesterday) — 6 notes
      {
        daysAgo: 1,
        hour: 9,
        minute: 6,
        second: 15,
        headerRaw: 'Timeline Concept #personal/ideas',
        body: 'What if every fleeting thought automatically slotted into 5-minute increments so you can trace your day at a glance?'
      },
      {
        daysAgo: 1,
        hour: 9,
        minute: 9,
        second: 40,
        headerRaw: '#personal/ideas',
        body: 'Same 09:05 slot: pairing an optional header with nested tags keeps capture fast without forcing a title every time.'
      },
      {
        daysAgo: 1,
        hour: 11,
        minute: 12,
        second: 10,
        headerRaw: 'Index Strategy',
        body: 'Keep parent tag counts deduplicated under #work/project 1/architecture so a note with two child tags is only counted once.'
      },
      {
        daysAgo: 1,
        hour: 14,
        minute: 16,
        second: 5,
        headerRaw: '#work/project 1/bugs',
        body: 'Found edge case when filtering work/project 1 — must not match work/project 10. Added trailing slash check.'
      },
      {
        daysAgo: 1,
        hour: 14,
        minute: 18,
        second: 50,
        headerRaw: 'Fix Verified #work/project 1/bugs',
        body: 'Prefix boundary test passes for both root and nested segments with spaces.'
      },
      {
        daysAgo: 1,
        hour: 19,
        minute: 42,
        second: 22,
        headerRaw: '',
        body: 'Evening reminder: call dentist tomorrow morning to confirm Thursday appointment.'
      },

      // daysAgo: 2 — 6 notes
      {
        daysAgo: 2,
        hour: 8,
        minute: 50,
        second: 12,
        headerRaw: 'Tempo Run #personal/health/running',
        body: '6.5 km along the river trail before work. Cadence felt smooth at 172 spm.'
      },
      {
        daysAgo: 2,
        hour: 10,
        minute: 5,
        second: 30,
        headerRaw: 'Discovery Brief #work/project 2/discovery',
        body: 'Customer interviews highlighted two themes: faster keyboard entry and predictable chronological review.'
      },
      {
        daysAgo: 2,
        hour: 10,
        minute: 10,
        second: 45,
        headerRaw: '#work/project 2/design',
        body: 'Sketched sticky day headers above the 5-minute time rail so multi-day scrolling keeps context.'
      },
      {
        daysAgo: 2,
        hour: 10,
        minute: 15,
        second: 18,
        headerRaw: '#work/project 2/design',
        body: 'Reduced card padding slightly so two notes in the same 5-minute block feel grouped together.'
      },
      {
        daysAgo: 2,
        hour: 15,
        minute: 33,
        second: 0,
        headerRaw: '',
        body: 'Alert triage for #work/ops/incidents: investigated transient 502 spike on EU edge node; traced to expired upstream connection pool.'
      },
      {
        daysAgo: 2,
        hour: 21,
        minute: 14,
        second: 55,
        headerRaw: '',
        body: 'Finished chapter 4 of Designing Data-Intensive Applications — great breakdown on log compaction. #personal/reading/tech'
      },

      // daysAgo: 3 — 6 notes
      {
        daysAgo: 3,
        hour: 9,
        minute: 1,
        second: 8,
        headerRaw: 'Sprint Retro #work/project 1/meetings',
        body: 'Action items: tighten PR review turnaround and document tag naming conventions for shared workspaces.'
      },
      {
        daysAgo: 3,
        hour: 9,
        minute: 4,
        second: 35,
        headerRaw: '',
        body: 'Captured miscellaneous follow-ups from retro inline under #work/project 1/etc so they stay easy to sweep later.'
      },
      {
        daysAgo: 3,
        hour: 12,
        minute: 22,
        second: 19,
        headerRaw: '',
        body: 'Untagged midday note: Thai green curry place on 4th St has great lunch specials.'
      },
      {
        daysAgo: 3,
        hour: 14,
        minute: 51,
        second: 42,
        headerRaw: 'Grid Layout Tokens #learning/frontend/css',
        body: 'Using CSS grid-template-columns: 92px 1fr keeps the monospace time rail aligned across all viewport widths.'
      },
      {
        daysAgo: 3,
        hour: 16,
        minute: 12,
        second: 7,
        headerRaw: 'Deploy Window #work/project 1/architecture',
        body: 'Coordinated schema migration with zero-downtime rollout during low-traffic afternoon window. #work/ops/deploy'
      },
      {
        daysAgo: 3,
        hour: 20,
        minute: 48,
        second: 25,
        headerRaw: '#personal/ideas',
        body: 'Keyboard-first autocomplete for nested tags makes mobile and desktop capture noticeably faster.'
      },

      // daysAgo: 4 — 6 notes
      {
        daysAgo: 4,
        hour: 9,
        minute: 17,
        second: 11,
        headerRaw: '#work/project 2/discovery',
        body: 'Reviewed onboarding funnel metrics: 74% of test users created their first note within 15 seconds.'
      },
      {
        daysAgo: 4,
        hour: 9,
        minute: 19,
        second: 48,
        headerRaw: '',
        body: 'Second note in the 09:15 slot: add a quick "Pin header" checkbox for rapid-fire #work/project 2/discovery notes.'
      },
      {
        daysAgo: 4,
        hour: 11,
        minute: 44,
        second: 3,
        headerRaw: 'Postmortem Draft #work/ops/incidents',
        body: 'Added automated circuit-breaker threshold test to CI so connection pool exhaustion surfaces early.'
      },
      {
        daysAgo: 4,
        hour: 13,
        minute: 56,
        second: 29,
        headerRaw: '#work/project 1/bugs',
        body: 'Checked clipboard fallback in older webviews when navigator.clipboard is unavailable over file://.'
      },
      {
        daysAgo: 4,
        hour: 17,
        minute: 8,
        second: 14,
        headerRaw: '',
        body: 'font-variant-numeric: tabular-nums prevents jitter in the live second-by-second composer clock. #learning/frontend/css'
      },
      {
        daysAgo: 4,
        hour: 22,
        minute: 2,
        second: 50,
        headerRaw: '#personal/reading/tech',
        body: 'Bookmarked essay on local-first software and offline-friendly JSON export formats.'
      },

      // daysAgo: 6 — 6 notes
      {
        daysAgo: 6,
        hour: 8,
        minute: 11,
        second: 5,
        headerRaw: 'Long Run Prep #personal/health/running',
        body: 'Hydrated early and packed two gels for the 14 km weekend loop.'
      },
      {
        daysAgo: 6,
        hour: 10,
        minute: 31,
        second: 40,
        headerRaw: '#work/project 1/etc',
        body: 'Weekend clean-up: archived stale feature flags and updated README setup steps.'
      },
      {
        daysAgo: 6,
        hour: 10,
        minute: 34,
        second: 12,
        headerRaw: '#work/project 1/etc',
        body: 'Same 10:30 slot: also verified dark mode contrast ratios on muted gap divider labels.'
      },
      {
        daysAgo: 6,
        hour: 15,
        minute: 7,
        second: 33,
        headerRaw: '',
        body: 'Grocery list: sourdough, olive oil, roasted almonds, sparkling water.'
      },
      {
        daysAgo: 6,
        hour: 18,
        minute: 26,
        second: 18,
        headerRaw: 'Color Tokens #work/project 2/design',
        body: 'Warm paper #faf9f6 reduces glare compared to pure white while keeping text contrast crisp.'
      },
      {
        daysAgo: 6,
        hour: 20,
        minute: 54,
        second: 9,
        headerRaw: '',
        body: 'Idea for #personal/ideas: allow exporting a single filtered tag branch to JSON when sharing project logs.'
      },

      // daysAgo: 8 — 6 notes
      {
        daysAgo: 8,
        hour: 9,
        minute: 26,
        second: 22,
        headerRaw: 'Architecture Sync #work/project 1/meetings #work/project 1/architecture',
        body: 'Agreed on keeping pure timeline and tag-tree helpers decoupled from DOM rendering for easy testing.'
      },
      {
        daysAgo: 8,
        hour: 11,
        minute: 3,
        second: 47,
        headerRaw: '#work/ops/deploy',
        body: 'Automated preview deploys now finish in under 38 seconds after caching dependencies.'
      },
      {
        daysAgo: 8,
        hour: 13,
        minute: 41,
        second: 15,
        headerRaw: '#work/project 1/bugs',
        body: 'Normalized repeated internal spaces in tag segments so work/Project 1 merges cleanly.'
      },
      {
        daysAgo: 8,
        hour: 13,
        minute: 44,
        second: 52,
        headerRaw: '#work/project 1/bugs',
        body: 'Verified case-insensitive deduplication preserves the first-seen display casing in sidebar.'
      },
      {
        daysAgo: 8,
        hour: 16,
        minute: 58,
        second: 6,
        headerRaw: '#learning/frontend/css',
        body: 'Tested sticky day headers inside scrolled container — backdrop-filter blurs scrolling cards nicely.'
      },
      {
        daysAgo: 8,
        hour: 21,
        minute: 37,
        second: 28,
        headerRaw: '#personal/reading/tech',
        body: 'Notes on incremental search: matching both with and without leading hash symbol feels natural.'
      },

      // daysAgo: 10 — 6 notes
      {
        daysAgo: 10,
        hour: 8,
        minute: 42,
        second: 19,
        headerRaw: '',
        body: 'Initial workspace scratchpad — testing instant capture without any tags.'
      },
      {
        daysAgo: 10,
        hour: 10,
        minute: 16,
        second: 4,
        headerRaw: 'Kickoff #work/project 1/etc',
        body: 'Set up initial nested tag structure starting with #work/project 1/etc for misc project notes.'
      },
      {
        daysAgo: 10,
        hour: 10,
        minute: 18,
        second: 55,
        headerRaw: '#work/project 1/architecture',
        body: 'Defined snippet schema: id, createdAt, updatedAt, headerRaw, title, tags, body.'
      },
      {
        daysAgo: 10,
        hour: 12,
        minute: 5,
        second: 31,
        headerRaw: '#work/project 2/discovery',
        body: 'Benchmarked 5-minute vs 15-minute timeline granularity; 5-minute increments capture work bursts best.'
      },
      {
        daysAgo: 10,
        hour: 15,
        minute: 23,
        second: 44,
        headerRaw: '#work/ops/deploy',
        body: 'Verified rollback drill took 90 seconds end-to-end with zero dropped requests. #work/ops/incidents'
      },
      {
        daysAgo: 10,
        hour: 19,
        minute: 11,
        second: 10,
        headerRaw: 'Recovery Jog #personal/health/running',
        body: 'Easy 4 km shakeout run; calves feel recovered after Sunday intervals.'
      }
    ];

    var snippets = [];

    for (var i = 0; i < todayEntries.length; i++) {
      var tEntry = todayEntries[i];
      var tMeta = extractSnippetMeta(tEntry.headerRaw, tEntry.body);
      var tTs =
        elapsedMs > 42 * minute
          ? nowMs + todayOffsets[i]
          : todayStart + Math.floor(elapsedMs * todayFractions[i]);
      snippets.push({
        id: generateId(),
        createdAt: tTs,
        updatedAt: tTs,
        headerRaw: tEntry.headerRaw,
        title: tMeta.title,
        headerTags: tMeta.headerTags,
        inlineTags: tMeta.inlineTags,
        tags: tMeta.tags,
        body: tEntry.body,
        isDemo: true
      });
    }

    for (var j = 0; j < pastEntries.length; j++) {
      var pEntry = pastEntries[j];
      var pMeta = extractSnippetMeta(pEntry.headerRaw, pEntry.body);
      var pTs = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - pEntry.daysAgo,
        pEntry.hour,
        pEntry.minute,
        pEntry.second,
        0
      ).getTime();
      snippets.push({
        id: generateId(),
        createdAt: pTs,
        updatedAt: pTs,
        headerRaw: pEntry.headerRaw,
        title: pMeta.title,
        headerTags: pMeta.headerTags,
        inlineTags: pMeta.inlineTags,
        tags: pMeta.tags,
        body: pEntry.body,
        isDemo: true
      });
    }

    return snippets;
  }

  var coreApi = {
    generateId: generateId,
    parseHeader: parseHeader,
    parseInlineTags: parseInlineTags,
    extractSnippetMeta: extractSnippetMeta,
    snippetMatchesTag: snippetMatchesTag,
    buildTagTree: buildTagTree,
    collectAllTagPaths: collectAllTagPaths,
    getFiveMinBucketStart: getFiveMinBucketStart,
    getLocalDayStart: getLocalDayStart,
    getLocalDayKey: getLocalDayKey,
    groupByFiveMinuteIncrements: groupByFiveMinuteIncrements,
    createSampleSnippets: createSampleSnippets
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.NoteTimeCore = coreApi;
  }

  // Exit early in non-DOM environments (e.g. JavaScriptCore unit tests)
  if (typeof document === 'undefined') {
    return;
  }

  // =========================================================================
  // Browser Storage, Demo Seed & Preferences
  // =========================================================================

  function safeStorageGet(key) {
    try {
      return window.localStorage.getItem(key);
    } catch (_err) {
      return null;
    }
  }

  function safeStorageSet(key, value) {
    try {
      window.localStorage.setItem(key, value);
      return true;
    } catch (_err) {
      return false;
    }
  }

  function normalizeSnippetRecord(s) {
    var headerRaw = typeof s.headerRaw === 'string' ? s.headerRaw : '';
    var meta = extractSnippetMeta(headerRaw, s.body);
    var headerTags =
      headerRaw.trim().length > 0
        ? meta.headerTags
        : Array.isArray(s.headerTags)
          ? s.headerTags.map(String)
          : !meta.inlineTags.length && Array.isArray(s.tags)
            ? s.tags.map(String)
            : [];

    var merged = [];
    var seen = Object.create(null);
    function pushTag(t) {
      var key = String(t).toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        merged.push(t);
      }
    }
    headerTags.forEach(pushTag);
    meta.inlineTags.forEach(pushTag);

    return {
      id: s.id ? String(s.id) : generateId(),
      createdAt: Number(s.createdAt),
      updatedAt: Number.isFinite(Number(s.updatedAt)) ? Number(s.updatedAt) : Number(s.createdAt),
      headerRaw: headerRaw,
      title: headerRaw.trim().length > 0 ? meta.title : typeof s.title === 'string' ? s.title : '',
      headerTags: headerTags,
      inlineTags: meta.inlineTags,
      tags: merged,
      body: s.body,
      isDemo: Boolean(s.isDemo)
    };
  }

  function loadSnippets() {
    var raw = safeStorageGet(STORAGE_KEY);
    var demoVersion = safeStorageGet(DEMO_VERSION_KEY);
    if (raw === null) {
      var seeded = createSampleSnippets(Date.now());
      safeStorageSet(STORAGE_KEY, JSON.stringify(seeded));
      safeStorageSet(DEMO_VERSION_KEY, CURRENT_DEMO_VERSION);
      return seeded;
    }
    try {
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return [];
      }
      var valid = parsed
        .filter(function (s) {
          return s && typeof s.body === 'string' && Number.isFinite(Number(s.createdAt));
        })
        .map(normalizeSnippetRecord);
      if (demoVersion !== CURRENT_DEMO_VERSION) {
        var userCreated = valid.filter(function (s) {
          return !s.isDemo;
        });
        var upgraded = userCreated.concat(createSampleSnippets(Date.now()));
        safeStorageSet(STORAGE_KEY, JSON.stringify(upgraded));
        safeStorageSet(DEMO_VERSION_KEY, CURRENT_DEMO_VERSION);
        return upgraded;
      }
      return valid;
    } catch (_err) {
      return [];
    }
  }

  function loadPrefs() {
    var defaults = {
      viewMode: 'timeline',
      timelineDensity: 'active',
      sortOrder: 'desc',
      clockFormat: '12h',
      theme: 'light'
    };
    var raw = safeStorageGet(PREFS_KEY);
    if (!raw) {
      return defaults;
    }
    try {
      var parsed = JSON.parse(raw);
      return {
        viewMode: parsed.viewMode === 'list' ? 'list' : 'timeline',
        timelineDensity: parsed.timelineDensity === 'full' ? 'full' : 'active',
        sortOrder: parsed.sortOrder === 'asc' ? 'asc' : 'desc',
        clockFormat: parsed.clockFormat === '24h' ? '24h' : '12h',
        theme: parsed.theme === 'dark' ? 'dark' : 'light'
      };
    } catch (_err) {
      return defaults;
    }
  }

  // =========================================================================
  // Application State
  // =========================================================================

  var state = {
    snippets: loadSnippets(),
    prefs: loadPrefs(),
    filter: {
      type: 'all', // 'all' | 'untagged' | 'tag'
      tagKey: null,
      tagDisplay: null
    },
    searchQuery: '',
    expandedTags: Object.create(null),
    editingId: null,
    autocomplete: {
      items: [],
      activeIndex: -1,
      tokenStart: -1,
      tokenEnd: -1,
      targetEl: null,
      menuEl: null
    },
    undoQueue: null
  };

  function persistSnippets() {
    safeStorageSet(STORAGE_KEY, JSON.stringify(state.snippets));
  }

  function persistPrefs() {
    safeStorageSet(PREFS_KEY, JSON.stringify(state.prefs));
  }

  // =========================================================================
  // DOM References
  // =========================================================================

  var dom = {
    sidebar: document.getElementById('sidebar'),
    sidebarBackdrop: document.getElementById('sidebar-backdrop'),
    sidebarOpen: document.getElementById('sidebar-open'),
    sidebarClose: document.getElementById('sidebar-close'),
    themeToggle: document.getElementById('theme-toggle'),
    navAll: document.getElementById('nav-all'),
    navUntagged: document.getElementById('nav-untagged'),
    countAll: document.getElementById('count-all'),
    countUntagged: document.getElementById('count-untagged'),
    tagTree: document.getElementById('tag-tree'),
    btnExport: document.getElementById('btn-export'),
    btnImport: document.getElementById('btn-import'),
    importFile: document.getElementById('import-file'),
    btnDemoToggle: document.getElementById('btn-demo-toggle'),
    activeScope: document.getElementById('active-scope'),
    btnShowAll: document.getElementById('btn-show-all'),
    searchInput: document.getElementById('search-input'),
    viewTimeline: document.getElementById('view-timeline'),
    viewList: document.getElementById('view-list'),
    densityGroup: document.getElementById('density-group'),
    densityActive: document.getElementById('density-active'),
    densityFull: document.getElementById('density-full'),
    btnSort: document.getElementById('btn-sort'),
    btnClockFormat: document.getElementById('btn-clock-format'),
    composerHeader: document.getElementById('composer-header'),
    tagAutocomplete: document.getElementById('tag-autocomplete'),
    composerTagPreview: document.getElementById('composer-tag-preview'),
    composerBody: document.getElementById('composer-body'),
    bodyTagAutocomplete: document.getElementById('body-tag-autocomplete'),
    composerClock: document.getElementById('composer-clock'),
    pinHeader: document.getElementById('pin-header'),
    btnSave: document.getElementById('btn-save'),
    snippetsContainer: document.getElementById('snippets-container'),
    toastContainer: document.getElementById('toast-container')
  };

  // =========================================================================
  // Formatting Helpers
  // =========================================================================

  function formatTime(ms, includeSeconds) {
    var d = new Date(ms);
    var use12h = state.prefs.clockFormat === '12h';
    var options = {
      hour: use12h ? 'numeric' : '2-digit',
      minute: '2-digit',
      hour12: use12h
    };
    if (includeSeconds) {
      options.second = '2-digit';
    }
    return d.toLocaleTimeString([], options);
  }

  function formatSlotBoundary(ms) {
    var d = new Date(ms);
    var use12h = state.prefs.clockFormat === '12h';
    return d.toLocaleTimeString([], {
      hour: use12h ? 'numeric' : '2-digit',
      minute: '2-digit',
      hour12: use12h
    });
  }

  function formatDayHeading(dayStartMs) {
    var todayStart = getLocalDayStart(Date.now());
    var yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
    var dateStr = new Date(dayStartMs).toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
    if (dayStartMs === todayStart) {
      return 'Today — ' + dateStr;
    }
    if (dayStartMs === yesterdayStart) {
      return 'Yesterday — ' + dateStr;
    }
    return dateStr;
  }

  function formatHeaderFromSnippet(snippet) {
    if (typeof snippet.headerRaw === 'string') {
      return snippet.headerRaw;
    }
    var parts = [];
    if (snippet.title) {
      parts.push(snippet.title);
    }
    var headerTags = Array.isArray(snippet.headerTags)
      ? snippet.headerTags
      : Array.isArray(snippet.tags)
        ? snippet.tags
        : [];
    if (headerTags.length > 0) {
      parts.push(
        headerTags
          .map(function (t) {
            return '#' + t;
          })
          .join(' ')
      );
    }
    return parts.join(' ');
  }

  // =========================================================================
  // Theme & Mobile Drawer
  // =========================================================================

  function applyTheme() {
    if (state.prefs.theme === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
    } else {
      document.documentElement.removeAttribute('data-theme');
    }
  }

  function openSidebar() {
    dom.sidebar.classList.add('is-open');
    dom.sidebarBackdrop.hidden = false;
  }

  function closeSidebar() {
    dom.sidebar.classList.remove('is-open');
    dom.sidebarBackdrop.hidden = true;
  }

  // =========================================================================
  // Filtering
  // =========================================================================

  function getFilteredSnippets() {
    var query = state.searchQuery.trim().toLowerCase();
    return state.snippets.filter(function (snippet) {
      if (state.filter.type === 'untagged') {
        if (Array.isArray(snippet.tags) && snippet.tags.length > 0) {
          return false;
        }
      } else if (state.filter.type === 'tag' && state.filter.tagKey) {
        if (!snippetMatchesTag(snippet, state.filter.tagKey)) {
          return false;
        }
      }

      if (query) {
        var cleanQuery = query.charAt(0) === '#' ? query.slice(1) : query;
        var haystack = [
          snippet.body || '',
          snippet.title || '',
          (snippet.tags || [])
            .map(function (t) {
              return '#' + t + ' ' + t;
            })
            .join(' ')
        ]
          .join(' ')
          .toLowerCase();
        if (haystack.indexOf(query) === -1 && (!cleanQuery || haystack.indexOf(cleanQuery) === -1)) {
          return false;
        }
      }

      return true;
    });
  }

  function setFilterAll() {
    state.filter = { type: 'all', tagKey: null, tagDisplay: null };
    renderAll();
    closeSidebar();
  }

  function setFilterUntagged() {
    state.filter = { type: 'untagged', tagKey: null, tagDisplay: null };
    renderAll();
    closeSidebar();
  }

  function setFilterTag(tagPath) {
    var key = tagPath.toLowerCase();
    // Expand parent paths so selected node stays visible in the tree
    var segments = tagPath.split('/');
    var acc = [];
    for (var i = 0; i < segments.length - 1; i++) {
      acc.push(segments[i]);
      state.expandedTags[acc.join('/').toLowerCase()] = true;
    }
    state.filter = { type: 'tag', tagKey: key, tagDisplay: tagPath };
    renderAll();
    closeSidebar();
  }

  // =========================================================================
  // Composer Live Clock, Preview & Tag Autocomplete
  // =========================================================================

  function updateComposerClock() {
    var now = Date.now();
    var bucketStart = getFiveMinBucketStart(now);
    var bucketEnd = bucketStart + FIVE_MIN_MS;
    dom.composerClock.textContent =
      formatTime(now, true) +
      '  •  slot ' +
      formatSlotBoundary(bucketStart) +
      ' – ' +
      formatSlotBoundary(bucketEnd);
  }

  function autoResizeTextarea(textarea) {
    textarea.style.height = 'auto';
    var nextHeight = Math.max(82, Math.min(textarea.scrollHeight, 320));
    textarea.style.height = nextHeight + 'px';
  }

  function getKnownTagPaths() {
    return collectAllTagPaths(buildTagTree(state.snippets));
  }

  function renderComposerPreview() {
    var meta = extractSnippetMeta(
      dom.composerHeader.value,
      dom.composerBody.value,
      getKnownTagPaths()
    );
    dom.composerTagPreview.textContent = '';

    if (!meta.title && meta.tags.length === 0) {
      dom.composerTagPreview.hidden = true;
      return;
    }

    dom.composerTagPreview.hidden = false;
    if (meta.title) {
      var titleChip = document.createElement('span');
      titleChip.className = 'preview-title-chip';
      titleChip.textContent = meta.title;
      dom.composerTagPreview.appendChild(titleChip);
    }

    var headerSet = Object.create(null);
    for (var i = 0; i < meta.headerTags.length; i++) {
      headerSet[meta.headerTags[i].toLowerCase()] = true;
      dom.composerTagPreview.appendChild(createTagPillElement(meta.headerTags[i], false));
    }

    for (var j = 0; j < meta.inlineTags.length; j++) {
      var inlineTag = meta.inlineTags[j];
      if (headerSet[inlineTag.toLowerCase()]) {
        continue;
      }
      var inlinePill = createTagPillElement(inlineTag, false, 'is-inline');
      inlinePill.title = 'Inline tag from note body';
      var originSpan = document.createElement('span');
      originSpan.className = 'tag-pill-origin';
      originSpan.textContent = 'inline';
      inlinePill.appendChild(originSpan);
      dom.composerTagPreview.appendChild(inlinePill);
    }
  }

  function getActiveTagToken(inputEl) {
    var value = inputEl.value;
    var caret = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : value.length;
    var beforeCaret = value.slice(0, caret);
    var lineStart = beforeCaret.lastIndexOf('\n') + 1;
    var currentLineBeforeCaret = beforeCaret.slice(lineStart);
    var lastHashInLine = currentLineBeforeCaret.lastIndexOf('#');
    if (lastHashInLine === -1) {
      return null;
    }
    var lastHash = lineStart + lastHashInLine;
    if (lastHashInLine > 0 && !/[\s(\[{"',;]/.test(currentLineBeforeCaret[lastHashInLine - 1])) {
      return null;
    }
    var fragment = beforeCaret.slice(lastHash + 1);
    if (/[,;!?()[\]{}]/.test(fragment)) {
      return null;
    }
    return {
      start: lastHash,
      end: caret,
      query: fragment.trim().toLowerCase()
    };
  }

  function hideAutocomplete() {
    state.autocomplete = {
      items: [],
      activeIndex: -1,
      tokenStart: -1,
      tokenEnd: -1,
      targetEl: null,
      menuEl: null
    };
    dom.tagAutocomplete.hidden = true;
    dom.tagAutocomplete.textContent = '';
    dom.bodyTagAutocomplete.hidden = true;
    dom.bodyTagAutocomplete.textContent = '';
  }

  function updateAutocomplete(targetEl, menuEl) {
    var token = getActiveTagToken(targetEl);
    if (!token) {
      hideAutocomplete();
      return;
    }

    var allPaths = getKnownTagPaths();
    var matches = allPaths.filter(function (p) {
      if (!token.query) return true;
      return p.toLowerCase().indexOf(token.query) !== -1;
    });

    if (matches.length === 0) {
      hideAutocomplete();
      return;
    }

    if (menuEl !== dom.tagAutocomplete) {
      dom.tagAutocomplete.hidden = true;
      dom.tagAutocomplete.textContent = '';
    }
    if (menuEl !== dom.bodyTagAutocomplete) {
      dom.bodyTagAutocomplete.hidden = true;
      dom.bodyTagAutocomplete.textContent = '';
    }

    state.autocomplete = {
      items: matches.slice(0, 12),
      activeIndex: 0,
      tokenStart: token.start,
      tokenEnd: token.end,
      targetEl: targetEl,
      menuEl: menuEl
    };

    renderAutocomplete();
  }

  function renderAutocomplete() {
    var menuEl = state.autocomplete.menuEl;
    if (!menuEl) return;

    menuEl.textContent = '';
    if (state.autocomplete.items.length === 0) {
      menuEl.hidden = true;
      return;
    }

    menuEl.hidden = false;
    state.autocomplete.items.forEach(function (tagPath, idx) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'autocomplete-option' + (idx === state.autocomplete.activeIndex ? ' is-highlighted' : '');
      btn.setAttribute('role', 'option');
      btn.setAttribute('aria-selected', idx === state.autocomplete.activeIndex ? 'true' : 'false');

      var pathSpan = document.createElement('span');
      pathSpan.className = 'autocomplete-path';
      pathSpan.textContent = '#' + tagPath;

      var hintSpan = document.createElement('span');
      hintSpan.className = 'autocomplete-hint';
      hintSpan.textContent = 'Select';

      btn.appendChild(pathSpan);
      btn.appendChild(hintSpan);

      btn.addEventListener('mousedown', function (e) {
        e.preventDefault();
        acceptAutocomplete(idx);
      });

      menuEl.appendChild(btn);
    });
  }

  function acceptAutocomplete(index) {
    var chosen = state.autocomplete.items[index];
    var targetEl = state.autocomplete.targetEl;
    if (!chosen || !targetEl) return;

    var val = targetEl.value;
    var before = val.slice(0, state.autocomplete.tokenStart);
    var after = val.slice(state.autocomplete.tokenEnd);
    var insertion = '#' + chosen;
    var needsTrailingSpace = after.length === 0 || !/^\s/.test(after);
    var nextVal = before + insertion + (needsTrailingSpace ? ' ' : '') + after;
    var nextCaret = before.length + insertion.length + (needsTrailingSpace ? 1 : 0);

    targetEl.value = nextVal;
    targetEl.setSelectionRange(nextCaret, nextCaret);
    hideAutocomplete();
    if (targetEl === dom.composerBody) {
      autoResizeTextarea(dom.composerBody);
    }
    renderComposerPreview();
  }

  function handleAutocompleteKeydown(e, menuEl) {
    if (
      !menuEl ||
      menuEl.hidden ||
      state.autocomplete.menuEl !== menuEl ||
      state.autocomplete.items.length === 0
    ) {
      return false;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.autocomplete.activeIndex =
        (state.autocomplete.activeIndex + 1) % state.autocomplete.items.length;
      renderAutocomplete();
      return true;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.autocomplete.activeIndex =
        (state.autocomplete.activeIndex - 1 + state.autocomplete.items.length) %
        state.autocomplete.items.length;
      renderAutocomplete();
      return true;
    }
    if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      acceptAutocomplete(Math.max(0, state.autocomplete.activeIndex));
      return true;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      hideAutocomplete();
      return true;
    }
    return false;
  }

  // =========================================================================
  // Snippet CRUD
  // =========================================================================

  function handleSaveSnippet() {
    var body = dom.composerBody.value.trim();
    if (!body) {
      dom.composerBody.focus();
      return;
    }

    var cleanBody = dom.composerBody.value.replace(/\s+$/, '');
    var headerRaw = dom.composerHeader.value.trim();
    var meta = extractSnippetMeta(headerRaw, cleanBody, getKnownTagPaths());
    var now = Date.now();

    var snippet = {
      id: generateId(),
      createdAt: now,
      updatedAt: now,
      headerRaw: headerRaw,
      title: meta.title,
      headerTags: meta.headerTags,
      inlineTags: meta.inlineTags,
      tags: meta.tags,
      body: cleanBody,
      isDemo: false
    };

    state.snippets.push(snippet);
    persistSnippets();

    // Auto-expand tag tree for newly added nested tags
    meta.tags.forEach(function (t) {
      var segs = t.split('/');
      var acc = [];
      for (var i = 0; i < segs.length - 1; i++) {
        acc.push(segs[i]);
        state.expandedTags[acc.join('/').toLowerCase()] = true;
      }
    });

    dom.composerBody.value = '';
    autoResizeTextarea(dom.composerBody);

    if (!dom.pinHeader.checked) {
      dom.composerHeader.value = '';
    }
    renderComposerPreview();
    hideAutocomplete();
    renderAll();
    dom.composerBody.focus();
  }

  function deleteSnippet(id) {
    var idx = -1;
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return;

    var removed = state.snippets.splice(idx, 1)[0];
    if (state.editingId === id) {
      state.editingId = null;
    }
    persistSnippets();
    renderAll();

    showToast('Snippet deleted', {
      actionLabel: 'Undo',
      onAction: function () {
        state.snippets.push(removed);
        persistSnippets();
        renderAll();
      }
    });
  }

  function saveEditedSnippet(id, newHeaderRaw, newBody) {
    var cleanBody = newBody.replace(/\s+$/, '');
    if (!cleanBody.trim()) {
      return;
    }
    var trimmedHeader = newHeaderRaw.trim();
    var meta = extractSnippetMeta(trimmedHeader, cleanBody, getKnownTagPaths());
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        state.snippets[i].headerRaw = trimmedHeader;
        state.snippets[i].title = meta.title;
        state.snippets[i].headerTags = meta.headerTags;
        state.snippets[i].inlineTags = meta.inlineTags;
        state.snippets[i].tags = meta.tags;
        state.snippets[i].body = cleanBody;
        state.snippets[i].updatedAt = Date.now();
        state.snippets[i].isDemo = false;
        break;
      }
    }
    state.editingId = null;
    persistSnippets();
    renderAll();
  }

  function copySnippet(snippet) {
    var header = formatHeaderFromSnippet(snippet);
    var text = (header ? header + '\n' : '') + snippet.body;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        function () {
          showToast('Copied snippet to clipboard');
        },
        function () {
          fallbackCopy(text);
        }
      );
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand('copy');
      showToast('Copied snippet to clipboard');
    } catch (_err) {
      showToast('Could not access clipboard');
    }
    document.body.removeChild(ta);
  }

  // =========================================================================
  // Export / Import / Demo Toggle
  // =========================================================================

  function exportSnippets() {
    var payload = JSON.stringify(
      {
        app: 'NoteTime',
        version: 1,
        exportedAt: new Date().toISOString(),
        snippets: state.snippets
      },
      null,
      2
    );
    var blob = new Blob([payload], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'notetime-snippets-' + getLocalDayKey(Date.now()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Exported ' + state.snippets.length + ' snippet(s)');
  }

  function importSnippetsFromFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var incoming = Array.isArray(data) ? data : data && Array.isArray(data.snippets) ? data.snippets : null;
        if (!incoming) {
          showToast('Invalid JSON format');
          return;
        }

        var existingIds = Object.create(null);
        state.snippets.forEach(function (s) {
          existingIds[s.id] = true;
        });

        var addedCount = 0;
        incoming.forEach(function (item) {
          if (!item || typeof item.body !== 'string') return;
          var createdAt = Number(item.createdAt);
          if (!Number.isFinite(createdAt)) createdAt = Date.now();
          var updatedAt = Number(item.updatedAt);
          if (!Number.isFinite(updatedAt)) updatedAt = createdAt;

          var normalized = normalizeSnippetRecord({
            id: item.id && !existingIds[item.id] ? String(item.id) : generateId(),
            createdAt: createdAt,
            updatedAt: updatedAt,
            headerRaw: typeof item.headerRaw === 'string' ? item.headerRaw : '',
            title: item.title,
            headerTags: item.headerTags,
            tags: item.tags,
            body: item.body,
            isDemo: Boolean(item.isDemo)
          });
          existingIds[normalized.id] = true;
          state.snippets.push(normalized);
          addedCount++;
        });

        persistSnippets();
        renderAll();
        showToast('Imported ' + addedCount + ' snippet(s)');
      } catch (_err) {
        showToast('Failed to parse JSON file');
      }
    };
    reader.readAsText(file);
  }

  function toggleDemoSnippets() {
    var hasDemo = state.snippets.some(function (s) {
      return Boolean(s.isDemo);
    });
    if (hasDemo) {
      state.snippets = state.snippets.filter(function (s) {
        return !s.isDemo;
      });
      persistSnippets();
      renderAll();
      showToast('Demo snippets cleared');
    } else {
      var samples = createSampleSnippets(Date.now());
      state.snippets = state.snippets.concat(samples);
      persistSnippets();
      safeStorageSet(DEMO_VERSION_KEY, CURRENT_DEMO_VERSION);
      renderAll();
      showToast('Loaded sample snippets');
    }
  }

  // =========================================================================
  // Toast Notifications
  // =========================================================================

  var toastTimer = null;

  function showToast(message, options) {
    var opts = options || {};
    dom.toastContainer.textContent = '';
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }

    var toast = document.createElement('div');
    toast.className = 'toast';

    var textSpan = document.createElement('span');
    textSpan.textContent = message;
    toast.appendChild(textSpan);

    if (opts.actionLabel && typeof opts.onAction === 'function') {
      var actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'toast-undo';
      actionBtn.textContent = opts.actionLabel;
      actionBtn.addEventListener('click', function () {
        opts.onAction();
        dom.toastContainer.textContent = '';
        if (toastTimer) {
          clearTimeout(toastTimer);
          toastTimer = null;
        }
      });
      toast.appendChild(actionBtn);
    }

    dom.toastContainer.appendChild(toast);
    toastTimer = setTimeout(function () {
      dom.toastContainer.textContent = '';
      toastTimer = null;
    }, 5000);
  }

  // =========================================================================
  // Rendering
  // =========================================================================

  function createTagPillElement(tagPath, interactive, extraClass) {
    var pill = document.createElement('span');
    pill.className = 'tag-pill' + (extraClass ? ' ' + extraClass : '');

    var hash = document.createElement('span');
    hash.textContent = '#';
    pill.appendChild(hash);

    var segments = tagPath.split('/');
    var acc = [];
    segments.forEach(function (seg, idx) {
      acc.push(seg);
      var prefixPath = acc.join('/');

      if (interactive) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tag-pill-seg';
        btn.textContent = seg;
        btn.title = 'Filter by #' + prefixPath;
        btn.addEventListener('click', function () {
          setFilterTag(prefixPath);
        });
        pill.appendChild(btn);
      } else {
        var segSpan = document.createElement('span');
        segSpan.textContent = seg;
        pill.appendChild(segSpan);
      }

      if (idx < segments.length - 1) {
        var sep = document.createElement('span');
        sep.className = 'tag-pill-sep';
        sep.textContent = '/';
        pill.appendChild(sep);
      }
    });

    return pill;
  }

  function renderSidebar() {
    var allCount = state.snippets.length;
    var untaggedCount = state.snippets.filter(function (s) {
      return !Array.isArray(s.tags) || s.tags.length === 0;
    }).length;

    dom.countAll.textContent = String(allCount);
    dom.countUntagged.textContent = String(untaggedCount);

    dom.navAll.classList.toggle('is-active', state.filter.type === 'all');
    dom.navUntagged.classList.toggle('is-active', state.filter.type === 'untagged');

    var hasDemo = state.snippets.some(function (s) {
      return Boolean(s.isDemo);
    });
    dom.btnDemoToggle.textContent = hasDemo ? 'Clear Demo' : 'Load Sample';

    var tree = buildTagTree(state.snippets);
    dom.tagTree.textContent = '';

    if (tree.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'tag-tree-empty';
      empty.textContent = 'No tags yet. Use #work/project 1/etc in the header or inline in a note.';
      dom.tagTree.appendChild(empty);
      return;
    }

    function renderNodes(nodes, container) {
      nodes.forEach(function (node) {
        var wrapper = document.createElement('div');
        wrapper.className = 'tag-node';
        wrapper.setAttribute('role', 'treeitem');

        var hasChildren = node.children && node.children.length > 0;
        var isExpanded = state.expandedTags[node.key] !== false;
        var isActive = state.filter.type === 'tag' && state.filter.tagKey === node.key;

        var row = document.createElement('div');
        row.className = 'tag-row' + (isActive ? ' is-active' : '');

        if (hasChildren) {
          var chevBtn = document.createElement('button');
          chevBtn.type = 'button';
          chevBtn.className = 'tag-chevron' + (isExpanded ? ' is-expanded' : '');
          chevBtn.setAttribute('aria-label', (isExpanded ? 'Collapse ' : 'Expand ') + node.name);
          chevBtn.innerHTML =
            '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>';
          chevBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            state.expandedTags[node.key] = !isExpanded;
            renderSidebar();
          });
          row.appendChild(chevBtn);
        } else {
          var spacer = document.createElement('span');
          spacer.className = 'tag-chevron-spacer';
          row.appendChild(spacer);
        }

        var selectBtn = document.createElement('button');
        selectBtn.type = 'button';
        selectBtn.className = 'tag-select-btn';
        selectBtn.title = '#' + node.path;

        var nameSpan = document.createElement('span');
        nameSpan.className = 'tag-select-name';

        var hashSpan = document.createElement('span');
        hashSpan.className = 'tag-hash';
        hashSpan.textContent = '#';

        var labelText = document.createTextNode(node.name);
        nameSpan.appendChild(hashSpan);
        nameSpan.appendChild(labelText);

        var countSpan = document.createElement('span');
        countSpan.className = 'count-badge';
        countSpan.textContent = String(node.totalCount);

        selectBtn.appendChild(nameSpan);
        selectBtn.appendChild(countSpan);

        selectBtn.addEventListener('click', function () {
          setFilterTag(node.path);
        });

        row.appendChild(selectBtn);
        wrapper.appendChild(row);

        if (hasChildren) {
          var childContainer = document.createElement('div');
          childContainer.className = 'tag-node-children';
          childContainer.hidden = !isExpanded;
          childContainer.setAttribute('role', 'group');
          renderNodes(node.children, childContainer);
          wrapper.appendChild(childContainer);
        }

        container.appendChild(wrapper);
      });
    }

    renderNodes(tree, dom.tagTree);
  }

  function renderBodyWithInlineTags(bodyEl, body, matches) {
    bodyEl.textContent = '';
    if (!Array.isArray(matches) || matches.length === 0) {
      bodyEl.textContent = body;
      return;
    }

    var cursor = 0;
    for (var i = 0; i < matches.length; i++) {
      var m = matches[i];
      if (m.start > cursor) {
        bodyEl.appendChild(document.createTextNode(body.slice(cursor, m.start)));
      }
      var inlineTagEl = createTagPillElement(m.tag, true, 'inline-tag');
      inlineTagEl.classList.remove('tag-pill');
      bodyEl.appendChild(inlineTagEl);
      cursor = m.end;
    }

    if (cursor < body.length) {
      bodyEl.appendChild(document.createTextNode(body.slice(cursor)));
    }
  }

  function renderTopbar() {
    var hasFilter = state.filter.type !== 'all' || state.searchQuery.trim().length > 0;
    dom.btnShowAll.hidden = !hasFilter;

    if (state.filter.type === 'tag' && state.filter.tagDisplay) {
      dom.activeScope.textContent = '#' + state.filter.tagDisplay;
    } else if (state.filter.type === 'untagged') {
      dom.activeScope.textContent = 'Untagged Snippets';
    } else {
      dom.activeScope.textContent = 'All Snippets';
    }

    var isTimeline = state.prefs.viewMode === 'timeline';
    dom.viewTimeline.classList.toggle('is-active', isTimeline);
    dom.viewList.classList.toggle('is-active', !isTimeline);

    dom.densityGroup.hidden = !isTimeline;
    dom.densityActive.classList.toggle('is-active', state.prefs.timelineDensity === 'active');
    dom.densityFull.classList.toggle('is-active', state.prefs.timelineDensity === 'full');

    dom.btnSort.textContent = state.prefs.sortOrder === 'desc' ? 'Newest' : 'Oldest';
    dom.btnClockFormat.textContent = state.prefs.clockFormat;
  }

  function createSnippetCard(snippet) {
    var card = document.createElement('article');
    card.className = 'snippet-card';
    card.setAttribute('data-id', snippet.id);

    if (state.editingId === snippet.id) {
      var form = document.createElement('form');
      form.className = 'snippet-edit-form';

      var headerInput = document.createElement('input');
      headerInput.type = 'text';
      headerInput.className = 'snippet-edit-header';
      headerInput.placeholder = 'Optional header or direct tags — e.g. #work/project 1/etc';
      headerInput.value = formatHeaderFromSnippet(snippet);

      var bodyInput = document.createElement('textarea');
      bodyInput.className = 'snippet-edit-body';
      bodyInput.value = snippet.body;

      var actionsRow = document.createElement('div');
      actionsRow.className = 'snippet-edit-actions';

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-subtle btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () {
        state.editingId = null;
        renderSnippets();
      });

      var saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = 'Save Changes';

      actionsRow.appendChild(cancelBtn);
      actionsRow.appendChild(saveBtn);
      form.appendChild(headerInput);
      form.appendChild(bodyInput);
      form.appendChild(actionsRow);

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        saveEditedSnippet(snippet.id, headerInput.value, bodyInput.value);
      });

      bodyInput.addEventListener('keydown', function (e) {
        if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          saveEditedSnippet(snippet.id, headerInput.value, bodyInput.value);
        } else if (e.key === 'Escape') {
          state.editingId = null;
          renderSnippets();
        }
      });

      card.appendChild(form);
      setTimeout(function () {
        bodyInput.focus();
      }, 0);
      return card;
    }

    var top = document.createElement('div');
    top.className = 'snippet-card-top';

    var metaLeft = document.createElement('div');
    metaLeft.className = 'snippet-meta-left';

    var timeBadge = document.createElement('span');
    timeBadge.className = 'snippet-timestamp';
    timeBadge.textContent = formatTime(snippet.createdAt, true);
    timeBadge.title = new Date(snippet.createdAt).toLocaleString();
    metaLeft.appendChild(timeBadge);

    if (snippet.title) {
      var titleEl = document.createElement('span');
      titleEl.className = 'snippet-title';
      titleEl.textContent = snippet.title;
      metaLeft.appendChild(titleEl);
    }

    if (snippet.updatedAt && snippet.updatedAt > snippet.createdAt + 1000) {
      var editedEl = document.createElement('span');
      editedEl.className = 'snippet-edited';
      editedEl.textContent = 'edited';
      metaLeft.appendChild(editedEl);
    }

    var actions = document.createElement('div');
    actions.className = 'snippet-actions';

    var editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'card-action-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', function () {
      state.editingId = snippet.id;
      renderSnippets();
    });

    var copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'card-action-btn';
    copyBtn.textContent = 'Copy';
    copyBtn.addEventListener('click', function () {
      copySnippet(snippet);
    });

    var delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'card-action-btn is-danger';
    delBtn.textContent = 'Delete';
    delBtn.addEventListener('click', function () {
      deleteSnippet(snippet.id);
    });

    actions.appendChild(editBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(delBtn);

    top.appendChild(metaLeft);
    top.appendChild(actions);
    card.appendChild(top);

    var knownPaths = getKnownTagPaths();
    var headerTags = Array.isArray(snippet.headerTags)
      ? snippet.headerTags
      : parseHeader(snippet.headerRaw || '').tags;
    var inlineParsed = parseInlineTags(snippet.body, knownPaths);
    var displayHeaderTags =
      headerTags.length > 0
        ? headerTags
        : inlineParsed.matches.length === 0 && Array.isArray(snippet.tags) && snippet.tags.length > 0
          ? snippet.tags
          : [];

    if (displayHeaderTags.length > 0) {
      var tagsRow = document.createElement('div');
      tagsRow.className = 'snippet-tags';
      displayHeaderTags.forEach(function (t) {
        tagsRow.appendChild(createTagPillElement(t, true));
      });
      card.appendChild(tagsRow);
    }

    var bodyEl = document.createElement('div');
    bodyEl.className = 'snippet-body';
    renderBodyWithInlineTags(bodyEl, snippet.body, inlineParsed.matches);
    card.appendChild(bodyEl);

    return card;
  }

  function renderSnippets() {
    var filtered = getFilteredSnippets();
    dom.snippetsContainer.textContent = '';

    if (filtered.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';

      var title = document.createElement('div');
      title.className = 'empty-state-title';
      title.textContent =
        state.snippets.length === 0 ? 'No snippets yet' : 'No matching snippets';

      var desc = document.createElement('div');
      desc.className = 'empty-state-desc';
      desc.textContent =
        state.snippets.length === 0
          ? 'Type a thought above and press Save Snippet (or ⌘/Ctrl + Enter) to timestamp it immediately.'
          : 'Try clearing the active tag filter or search query.';

      empty.appendChild(title);
      empty.appendChild(desc);

      if (state.filter.type !== 'all' || state.searchQuery.trim()) {
        var resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'btn btn-subtle btn-sm';
        resetBtn.textContent = 'Show All Snippets';
        resetBtn.addEventListener('click', function () {
          state.searchQuery = '';
          dom.searchInput.value = '';
          setFilterAll();
        });
        empty.appendChild(resetBtn);
      }

      dom.snippetsContainer.appendChild(empty);
      return;
    }

    if (state.prefs.viewMode === 'timeline') {
      var dayGroups = groupByFiveMinuteIncrements(filtered, {
        sortOrder: state.prefs.sortOrder,
        density: state.prefs.timelineDensity
      });

      dayGroups.forEach(function (dayGroup) {
        var daySection = document.createElement('section');
        daySection.className = 'day-section';

        var dayHeader = document.createElement('div');
        dayHeader.className = 'day-header';

        var dayTitle = document.createElement('div');
        dayTitle.className = 'day-title';
        dayTitle.textContent = formatDayHeading(dayGroup.dayStartMs);

        var dayCount = document.createElement('div');
        dayCount.className = 'day-count';
        dayCount.textContent =
          dayGroup.snippetCount + (dayGroup.snippetCount === 1 ? ' snippet' : ' snippets');

        dayHeader.appendChild(dayTitle);
        dayHeader.appendChild(dayCount);
        daySection.appendChild(dayHeader);

        var slotsWrap = document.createElement('div');
        slotsWrap.className = 'timeline-slots';

        dayGroup.slots.forEach(function (slot) {
          if (slot.gapMinutesBefore > 0) {
            var gapRow = document.createElement('div');
            gapRow.className = 'timeline-gap-row';

            var gapRail = document.createElement('div');
            gapRail.className = 'timeline-gap-rail';

            var gapLabel = document.createElement('div');
            gapLabel.className = 'timeline-gap-label';
            gapLabel.textContent = '··· ' + slot.gapMinutesBefore + ' min gap ···';

            gapRow.appendChild(gapRail);
            gapRow.appendChild(gapLabel);
            slotsWrap.appendChild(gapRow);
          }

          var isEmptySlot = slot.snippets.length === 0;
          var slotRow = document.createElement('div');
          slotRow.className = 'slot-row' + (isEmptySlot ? ' is-empty-slot' : '');

          var rail = document.createElement('div');
          rail.className = 'slot-rail';

          var node = document.createElement('span');
          node.className = 'slot-node';
          rail.appendChild(node);

          var startLabel = document.createElement('span');
          startLabel.className = 'slot-time-start';
          startLabel.textContent = formatSlotBoundary(slot.bucketStartMs);
          rail.appendChild(startLabel);

          if (!isEmptySlot) {
            var rangeLabel = document.createElement('span');
            rangeLabel.className = 'slot-time-range';
            rangeLabel.textContent = '– ' + formatSlotBoundary(slot.bucketEndMs);
            rail.appendChild(rangeLabel);
          }

          slotRow.appendChild(rail);

          if (isEmptySlot) {
            var emptyLine = document.createElement('div');
            emptyLine.className = 'slot-empty-line';
            slotRow.appendChild(emptyLine);
          } else {
            var cardsWrap = document.createElement('div');
            cardsWrap.className = 'slot-cards';
            slot.snippets.forEach(function (snippet) {
              cardsWrap.appendChild(createSnippetCard(snippet));
            });
            slotRow.appendChild(cardsWrap);
          }

          slotsWrap.appendChild(slotRow);
        });

        daySection.appendChild(slotsWrap);
        dom.snippetsContainer.appendChild(daySection);
      });
    } else {
      // List View (still grouped cleanly by day)
      var listGroups = groupByFiveMinuteIncrements(filtered, {
        sortOrder: state.prefs.sortOrder,
        density: 'active'
      });

      listGroups.forEach(function (dayGroup) {
        var daySection = document.createElement('section');
        daySection.className = 'day-section';

        var dayHeader = document.createElement('div');
        dayHeader.className = 'day-header';

        var dayTitle = document.createElement('div');
        dayTitle.className = 'day-title';
        dayTitle.textContent = formatDayHeading(dayGroup.dayStartMs);

        var dayCount = document.createElement('div');
        dayCount.className = 'day-count';
        dayCount.textContent =
          dayGroup.snippetCount + (dayGroup.snippetCount === 1 ? ' snippet' : ' snippets');

        dayHeader.appendChild(dayTitle);
        dayHeader.appendChild(dayCount);
        daySection.appendChild(dayHeader);

        var listWrap = document.createElement('div');
        listWrap.className = 'list-cards';

        dayGroup.slots.forEach(function (slot) {
          slot.snippets.forEach(function (snippet) {
            listWrap.appendChild(createSnippetCard(snippet));
          });
        });

        daySection.appendChild(listWrap);
        dom.snippetsContainer.appendChild(daySection);
      });
    }
  }

  function renderAll() {
    applyTheme();
    renderSidebar();
    renderTopbar();
    renderSnippets();
  }

  // =========================================================================
  // Event Binding & Boot
  // =========================================================================

  function bindEvents() {
    dom.sidebarOpen.addEventListener('click', openSidebar);
    dom.sidebarClose.addEventListener('click', closeSidebar);
    dom.sidebarBackdrop.addEventListener('click', closeSidebar);

    dom.themeToggle.addEventListener('click', function () {
      state.prefs.theme = state.prefs.theme === 'dark' ? 'light' : 'dark';
      persistPrefs();
      applyTheme();
    });

    dom.navAll.addEventListener('click', setFilterAll);
    dom.navUntagged.addEventListener('click', setFilterUntagged);
    dom.btnShowAll.addEventListener('click', function () {
      state.searchQuery = '';
      dom.searchInput.value = '';
      setFilterAll();
    });

    dom.searchInput.addEventListener('input', function () {
      state.searchQuery = dom.searchInput.value;
      renderTopbar();
      renderSnippets();
    });

    dom.viewTimeline.addEventListener('click', function () {
      state.prefs.viewMode = 'timeline';
      persistPrefs();
      renderTopbar();
      renderSnippets();
    });

    dom.viewList.addEventListener('click', function () {
      state.prefs.viewMode = 'list';
      persistPrefs();
      renderTopbar();
      renderSnippets();
    });

    dom.densityActive.addEventListener('click', function () {
      state.prefs.timelineDensity = 'active';
      persistPrefs();
      renderTopbar();
      renderSnippets();
    });

    dom.densityFull.addEventListener('click', function () {
      state.prefs.timelineDensity = 'full';
      persistPrefs();
      renderTopbar();
      renderSnippets();
    });

    dom.btnSort.addEventListener('click', function () {
      state.prefs.sortOrder = state.prefs.sortOrder === 'desc' ? 'asc' : 'desc';
      persistPrefs();
      renderTopbar();
      renderSnippets();
    });

    dom.btnClockFormat.addEventListener('click', function () {
      state.prefs.clockFormat = state.prefs.clockFormat === '12h' ? '24h' : '12h';
      persistPrefs();
      updateComposerClock();
      renderTopbar();
      renderSnippets();
    });

    dom.composerHeader.addEventListener('input', function () {
      renderComposerPreview();
      updateAutocomplete(dom.composerHeader, dom.tagAutocomplete);
    });

    dom.composerHeader.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSaveSnippet();
        return;
      }
      handleAutocompleteKeydown(e, dom.tagAutocomplete);
    });

    dom.composerHeader.addEventListener('blur', function () {
      setTimeout(hideAutocomplete, 120);
    });

    dom.composerBody.addEventListener('input', function () {
      autoResizeTextarea(dom.composerBody);
      renderComposerPreview();
      updateAutocomplete(dom.composerBody, dom.bodyTagAutocomplete);
    });

    dom.composerBody.addEventListener('keydown', function (e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSaveSnippet();
        return;
      }
      handleAutocompleteKeydown(e, dom.bodyTagAutocomplete);
    });

    dom.composerBody.addEventListener('blur', function () {
      setTimeout(hideAutocomplete, 120);
    });

    dom.btnSave.addEventListener('click', handleSaveSnippet);

    dom.btnExport.addEventListener('click', exportSnippets);
    dom.btnImport.addEventListener('click', function () {
      dom.importFile.value = '';
      dom.importFile.click();
    });
    dom.importFile.addEventListener('change', function () {
      if (dom.importFile.files && dom.importFile.files[0]) {
        importSnippetsFromFile(dom.importFile.files[0]);
      }
    });
    dom.btnDemoToggle.addEventListener('click', toggleDemoSnippets);
  }

  bindEvents();
  updateComposerClock();
  setInterval(updateComposerClock, 1000);
  renderComposerPreview();
  renderAll();
  dom.composerBody.focus();
})();
