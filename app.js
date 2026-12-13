(function () {
  'use strict';

  var APP_VERSION = '1.0.0';
  var STORAGE_KEY = 'noetime.snippets.v1';
  var PREFS_KEY = 'noetime.prefs.v1';
  var TAGS_KEY = 'noetime.tags.v1';
  var RESET_KEY = 'noetime.reset.v1';
  var RESET_KEYS_TO_CLEAR = [
    STORAGE_KEY,
    PREFS_KEY,
    'noetime.demoVersion',
    'notetime.snippets.v1',
    'notetime.prefs.v1',
    'notetime.demoVersion'
  ];
  // Keys used before the app was renamed from NoteTime; migrated on load.
  var LEGACY_STORAGE_KEYS = {
    'noetime.snippets.v1': 'notetime.snippets.v1',
    'noetime.prefs.v1': 'notetime.prefs.v1'
  };
  var FIVE_MIN_MS = 5 * 60 * 1000;
  var DAY_MS = 24 * 60 * 60 * 1000;
  var SEARCH_DEBOUNCE_MS = 140;
  // Reminders banner hidden pending integration redesign
  var SHOW_REMINDER_BANNER = false;

  const COLOR_PALETTES = [
    {
      id: 'original',
      name: 'Original',
      description: 'Warm white & charcoal dark',
      light: { bg: '#faf9f6', surface: '#ffffff', accent: '#3b5bdb', text: '#1c1917' },
      dark: { bg: '#141413', surface: '#1d1d1b', accent: '#748ffc', text: '#f2f0ec' }
    },
    {
      id: 'default',
      name: 'Classic Slate',
      description: 'Crisp slate & royal blue',
      light: { bg: '#f8fafc', surface: '#ffffff', accent: '#2563eb', text: '#0f172a' },
      dark: { bg: '#0f172a', surface: '#1e293b', accent: '#60a5fa', text: '#f1f5f9' }
    },
    {
      id: 'paper',
      name: 'Warm Paper',
      description: 'Cream parchment & terracotta',
      light: { bg: '#f6f3ec', surface: '#fcfbf7', accent: '#b3472a', text: '#1f1d1a' },
      dark: { bg: '#161412', surface: '#1f1c19', accent: '#e88464', text: '#f2ece3' }
    },
    {
      id: 'nord',
      name: 'Nordic Frost',
      description: 'Glacier & polar night',
      light: { bg: '#eef2f6', surface: '#f9fbfd', accent: '#2e6f95', text: '#1e2936' },
      dark: { bg: '#1b222c', surface: '#232c38', accent: '#7cc4e0', text: '#eceff4' }
    },
    {
      id: 'solarized',
      name: 'Solarized Teal',
      description: 'Low-glare sandstone & ocean',
      light: { bg: '#f4efe1', surface: '#fbf7ec', accent: '#0f7682', text: '#27373b' },
      dark: { bg: '#07222a', surface: '#0d2e38', accent: '#38b2c2', text: '#e2eae9' }
    },
    {
      id: 'pink',
      name: 'Blossom Pink',
      description: 'Soft blush & rose pink',
      light: { bg: '#fdf4f7', surface: '#fffbfc', accent: '#c81e6a', text: '#26131c' },
      dark: { bg: '#141214', surface: '#1c191b', accent: '#f082b8', text: '#f3eff1' }
    },
    {
      id: 'crimson',
      name: 'Ruby Claret',
      description: 'Porcelain & deep claret',
      light: { bg: '#fbf4f5', surface: '#fffcfc', accent: '#be123c', text: '#241216' },
      dark: { bg: '#151213', surface: '#1d191a', accent: '#f27c8e', text: '#f4eff0' }
    }
  ];

  // =========================================================================
  // Core Pure Logic (exposed on globalThis.NoetimeCore for unit testing)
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

  function getMarkdownCodeRanges(text) {
    if (typeof text !== 'string' || (text.indexOf('`') === -1 && text.indexOf('~') === -1)) {
      return [];
    }
    var ranges = [];
    var lines = text.split('\n');
    var lineStarts = [];
    var pos = 0;
    for (var li = 0; li < lines.length; li++) {
      lineStarts.push(pos);
      pos += lines[li].length + 1;
    }

    var i = 0;
    while (i < lines.length) {
      var fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
      if (fenceMatch) {
        var fenceChar = fenceMatch[1][0];
        var fenceLen = fenceMatch[1].length;
        var blockStart = lineStarts[i];
        var blockEnd = text.length;
        var j = i + 1;
        while (j < lines.length) {
          var closeMatch = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[j]);
          if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
            blockEnd = lineStarts[j] + lines[j].length;
            j++;
            break;
          }
          j++;
        }
        ranges.push({ start: blockStart, end: blockEnd });
        i = j;
        continue;
      }

      // Scan line for inline backtick code spans
      var line = lines[i];
      var base = lineStarts[i];
      var c = 0;
      while (c < line.length) {
        if (line[c] === '`') {
          var tickCount = 0;
          while (c + tickCount < line.length && line[c + tickCount] === '`') {
            tickCount++;
          }
          var openEnd = c + tickCount;
          var closeIdx = -1;
          var searchPos = openEnd;
          while (searchPos < line.length) {
            if (line[searchPos] === '`') {
              var runLen = 0;
              while (searchPos + runLen < line.length && line[searchPos + runLen] === '`') {
                runLen++;
              }
              if (runLen === tickCount) {
                closeIdx = searchPos + runLen;
                break;
              }
              searchPos += runLen;
            } else {
              searchPos++;
            }
          }
          if (closeIdx !== -1) {
            ranges.push({ start: base + c, end: base + closeIdx });
            c = closeIdx;
            continue;
          }
          c = openEnd;
        } else {
          c++;
        }
      }
      i++;
    }
    return ranges;
  }

  function isIndexInRanges(idx, ranges) {
    for (var r = 0; r < ranges.length; r++) {
      if (idx >= ranges[r].start && idx < ranges[r].end) {
        return true;
      }
      if (ranges[r].start > idx) {
        break;
      }
    }
    return false;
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

    var codeRanges = getMarkdownCodeRanges(body);
    var matches = [];
    var tags = [];
    var seen = Object.create(null);

    for (var i = 0; i < body.length; i++) {
      if (body[i] !== '#') continue;
      if (isIndexInRanges(i, codeRanges)) continue;
      if (i > 0 && !/[\s(\[{"'*_~]/.test(body[i - 1])) continue;

      var rest = body.slice(i + 1);
      var matchedEnd = -1;
      var matchedTag = '';

      // 1. Explicitly closed multi-word inline tag: #work/client alpha/phase 2#
      var closedMatch = /^([A-Za-z][^#,;!?()[\]{}\n]*?)#(?=$|[\s.,;:!?)\]}"'*~])/.exec(rest);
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
              (/[\s.,;:!?)\]}"'*~]/.test(nextCh) && nextCh !== '/' && !/[A-Za-z0-9_-]/.test(nextCh))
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

  function applyInheritedTag(headerRaw, body, inheritedTag, knownTagPaths) {
    var trimmedHeader = typeof headerRaw === 'string' ? headerRaw.trim() : '';
    var initialMeta = extractSnippetMeta(trimmedHeader, body, knownTagPaths);

    if (typeof inheritedTag !== 'string' || !inheritedTag.trim()) {
      return {
        headerRaw: trimmedHeader,
        inheritedTag: null,
        wasInherited: false,
        meta: initialMeta
      };
    }

    var stripped = inheritedTag.trim().replace(/^#+/, '');
    var segments = stripped
      .split('/')
      .map(normalizeSegment)
      .filter(Boolean);
    var normalizedInherited = segments.join('/');

    if (!normalizedInherited) {
      return {
        headerRaw: trimmedHeader,
        inheritedTag: null,
        wasInherited: false,
        meta: initialMeta
      };
    }

    if (snippetMatchesTag({ tags: initialMeta.tags }, normalizedInherited)) {
      return {
        headerRaw: trimmedHeader,
        inheritedTag: null,
        wasInherited: false,
        meta: initialMeta
      };
    }

    var effectiveHeaderRaw = trimmedHeader
      ? trimmedHeader + ' #' + normalizedInherited
      : '#' + normalizedInherited;
    var finalMeta = extractSnippetMeta(effectiveHeaderRaw, body, knownTagPaths);

    return {
      headerRaw: effectiveHeaderRaw,
      inheritedTag: normalizedInherited,
      wasInherited: true,
      meta: finalMeta
    };
  }

  function compareNatural(a, b) {
    return a.localeCompare(b, undefined, {
      numeric: true,
      sensitivity: 'base'
    });
  }

  function buildTagTree(snippets, customTags) {
    var rootMap = Object.create(null);
    var list = Array.isArray(snippets) ? snippets : [];
    var extraTags = Array.isArray(customTags) ? customTags : [];

    function ensureTagSegments(rawTag, snippetId) {
      var segments = String(rawTag)
        .split('/')
        .map(normalizeSegment)
        .filter(Boolean);
      if (segments.length === 0) {
        return;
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
        if (snippetId !== null) {
          node.totalIds[snippetId] = true;
          if (s === segments.length - 1) {
            node.directIds[snippetId] = true;
          }
        }
        currentMap = node.childrenMap;
      }
    }

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      var snippetId = snippet && snippet.id != null ? String(snippet.id) : 'idx-' + i;
      var tags = Array.isArray(snippet && snippet.tags) ? snippet.tags : [];

      for (var t = 0; t < tags.length; t++) {
        ensureTagSegments(tags[t], snippetId);
      }
    }

    for (var c = 0; c < extraTags.length; c++) {
      if (typeof extraTags[c] !== 'string') continue;
      ensureTagSegments(extraTags[c], null);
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

  function normalizeTagPath(rawTag) {
    if (typeof rawTag !== 'string') {
      return '';
    }
    var cleaned = rawTag.trim().replace(/^#+/, '').replace(/#+$/, '').trim();
    if (!cleaned || /[#;\n\r,]/.test(cleaned)) {
      return '';
    }
    var segments = cleaned
      .split('/')
      .map(normalizeSegment)
      .filter(Boolean);
    return segments.join('/');
  }

  function parseTagInputList(rawInput) {
    if (typeof rawInput !== 'string') {
      return [];
    }
    var trimmed = rawInput.trim();
    if (!trimmed) {
      return [];
    }
    var tags = [];
    var seen = Object.create(null);

    function pushTag(raw) {
      var normalized = normalizeTagPath(raw);
      if (!normalized) return;
      var key = normalized.toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        tags.push(normalized);
      }
    }

    var chunks = trimmed.split(/[,;]+/);
    for (var i = 0; i < chunks.length; i++) {
      var chunk = chunks[i].trim();
      if (!chunk) continue;
      if (chunk.indexOf('#') === -1) {
        pushTag(chunk);
        continue;
      }
      var firstHash = chunk.indexOf('#');
      if (firstHash > 0) {
        pushTag(chunk.slice(0, firstHash));
      }
      var regex = /#([^#]+)/g;
      var match;
      while ((match = regex.exec(chunk.slice(firstHash))) !== null) {
        pushTag(match[1]);
      }
    }

    return tags;
  }

  function tagMatchesTarget(tagPath, targetKey, includeDescendants) {
    var lower = String(tagPath || '').toLowerCase();
    if (!lower || !targetKey) return false;
    if (lower === targetKey) return true;
    return Boolean(includeDescendants) && lower.indexOf(targetKey + '/') === 0;
  }

  function mapRenamedTagPath(tagPath, oldPath, newPath, includeDescendants) {
    var oldKey = oldPath.toLowerCase();
    var lower = String(tagPath || '').toLowerCase();
    if (lower === oldKey) {
      return newPath;
    }
    if (includeDescendants && lower.indexOf(oldKey + '/') === 0) {
      return newPath + String(tagPath).slice(oldPath.length);
    }
    return tagPath;
  }

  function formatInlineTagToken(tagPath, originalRaw) {
    var isSimpleInline =
      /^([A-Za-z][A-Za-z0-9_-]*(?:[ ]+\d+)?(?:\/[A-Za-z0-9_-]+(?:[ ]+\d+)?)*)$/.test(
        tagPath
      );
    var hadClosingHash =
      typeof originalRaw === 'string' &&
      originalRaw.length > 1 &&
      originalRaw.charAt(originalRaw.length - 1) === '#';
    if (hadClosingHash || !isSimpleInline) {
      return '#' + tagPath + '#';
    }
    return '#' + tagPath;
  }

  function getSnippetHeaderParts(snippet, knownTagPaths) {
    var body = typeof (snippet && snippet.body) === 'string' ? snippet.body : '';
    var headerRaw =
      typeof (snippet && snippet.headerRaw) === 'string' ? snippet.headerRaw : '';
    if (headerRaw.trim().length > 0) {
      var parsed = parseHeader(headerRaw);
      return {
        title: parsed.title,
        headerTags: parsed.tags.slice()
      };
    }
    var title = typeof (snippet && snippet.title) === 'string' ? snippet.title.trim() : '';
    var inlineCheck = parseInlineTags(body, knownTagPaths);
    var headerTags = Array.isArray(snippet && snippet.headerTags)
      ? snippet.headerTags.map(String)
      : inlineCheck.matches.length === 0 && Array.isArray(snippet && snippet.tags)
        ? snippet.tags.map(String)
        : [];
    return {
      title: title,
      headerTags: headerTags
    };
  }

  function buildHeaderRawFromParts(title, headerTags) {
    var parts = [];
    if (typeof title === 'string' && title.trim()) {
      parts.push(title.trim());
    }
    if (Array.isArray(headerTags)) {
      var seen = Object.create(null);
      for (var i = 0; i < headerTags.length; i++) {
        var norm = normalizeTagPath(String(headerTags[i]));
        if (!norm) continue;
        var key = norm.toLowerCase();
        if (!seen[key]) {
          seen[key] = true;
          parts.push('#' + norm);
        }
      }
    }
    return parts.join(' ');
  }

  function removeInlineTagMatchesFromBody(body, matchesToRemove) {
    if (!matchesToRemove || matchesToRemove.length === 0) {
      return body;
    }
    var text = body;
    for (var i = matchesToRemove.length - 1; i >= 0; i--) {
      var m = matchesToRemove[i];
      var before = text.slice(0, m.start);
      var after = text.slice(m.end);
      var hasSpaceBefore = /[ \t]$/.test(before);
      var hasSpaceAfter = /^[ \t]/.test(after);
      var hasNewlineBefore = before.length === 0 || /\n$/.test(before);
      var hasNewlineAfter = after.length === 0 || /^\n/.test(after);

      if (hasSpaceBefore && hasSpaceAfter) {
        before = before.replace(/[ \t]+$/, '');
      } else if (hasSpaceBefore && (hasNewlineAfter || /^[.,;:!?)\]}]/.test(after))) {
        before = before.replace(/[ \t]+$/, '');
      } else if (hasNewlineBefore && hasSpaceAfter) {
        after = after.replace(/^[ \t]+/, '');
      } else if (before.length === 0 && /^\n/.test(after)) {
        after = after.slice(1);
      } else if (/\n$/.test(before) && /^\n/.test(after)) {
        after = after.slice(1);
      } else if (/\n$/.test(before) && after.length === 0) {
        before = before.replace(/\n$/, '');
      }
      text = before + after;
    }
    if (!text.trim()) {
      var fallback = body;
      for (var j = matchesToRemove.length - 1; j >= 0; j--) {
        var fm = matchesToRemove[j];
        var rawText = fallback.slice(fm.start, fm.end);
        var unhashed = rawText.replace(/^#+/, '').replace(/#+$/, '');
        fallback = fallback.slice(0, fm.start) + unhashed + fallback.slice(fm.end);
      }
      return fallback;
    }
    return text;
  }

  function cloneSnippetWithMeta(snippet, nextHeaderRaw, nextBody, knownTagPaths) {
    var meta = extractSnippetMeta(nextHeaderRaw, nextBody, knownTagPaths);
    var cloned = {};
    var keys = Object.keys(snippet || {});
    for (var i = 0; i < keys.length; i++) {
      cloned[keys[i]] = snippet[keys[i]];
    }
    cloned.headerRaw = nextHeaderRaw;
    cloned.title = meta.title;
    cloned.headerTags = meta.headerTags;
    cloned.inlineTags = meta.inlineTags;
    cloned.tags = meta.tags;
    cloned.body = nextBody;
    return cloned;
  }

  function addTagsToSnippet(snippet, tagInputs, knownTagPaths) {
    if (!snippet || typeof snippet !== 'object') {
      return { changed: false, addedTags: [], snippet: snippet };
    }
    var candidates = Array.isArray(tagInputs)
      ? tagInputs
          .map(function (t) {
            return normalizeTagPath(String(t));
          })
          .filter(Boolean)
      : parseTagInputList(tagInputs);
    if (candidates.length === 0) {
      return { changed: false, addedTags: [], snippet: snippet };
    }

    var body = typeof snippet.body === 'string' ? snippet.body : '';
    var parts = getSnippetHeaderParts(snippet, knownTagPaths);
    var existingMeta = extractSnippetMeta(
      buildHeaderRawFromParts(parts.title, parts.headerTags),
      body,
      knownTagPaths
    );
    var seen = Object.create(null);
    var existingTags = Array.isArray(snippet.tags) ? snippet.tags : existingMeta.tags;
    for (var i = 0; i < existingTags.length; i++) {
      seen[String(existingTags[i]).toLowerCase()] = true;
    }
    for (var h = 0; h < parts.headerTags.length; h++) {
      seen[String(parts.headerTags[h]).toLowerCase()] = true;
    }

    var nextHeaderTags = parts.headerTags.slice();
    var addedTags = [];
    for (var c = 0; c < candidates.length; c++) {
      var tag = candidates[c];
      var key = tag.toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        nextHeaderTags.push(tag);
        addedTags.push(tag);
      }
    }

    if (addedTags.length === 0) {
      return { changed: false, addedTags: [], snippet: snippet };
    }

    var nextHeaderRaw = buildHeaderRawFromParts(parts.title, nextHeaderTags);
    var nextKnown = Array.isArray(knownTagPaths) ? knownTagPaths.concat(addedTags) : addedTags;
    var updated = cloneSnippetWithMeta(snippet, nextHeaderRaw, body, nextKnown);
    return { changed: true, addedTags: addedTags, snippet: updated };
  }

  function removeTagFromSnippet(snippet, targetTagPath, knownTagPaths, options) {
    if (!snippet || typeof snippet !== 'object') {
      return { changed: false, snippet: snippet };
    }
    var targetNorm = normalizeTagPath(targetTagPath);
    if (!targetNorm) {
      return { changed: false, snippet: snippet };
    }
    var targetKey = targetNorm.toLowerCase();
    var includeDescendants = Boolean(options && options.includeDescendants);

    var body = typeof snippet.body === 'string' ? snippet.body : '';
    var parts = getSnippetHeaderParts(snippet, knownTagPaths);
    var nextHeaderTags = parts.headerTags.filter(function (t) {
      return !tagMatchesTarget(t, targetKey, includeDescendants);
    });
    var nextHeaderRaw = buildHeaderRawFromParts(parts.title, nextHeaderTags);

    var inlineParsed = parseInlineTags(body, knownTagPaths);
    var matchesToRemove = inlineParsed.matches.filter(function (m) {
      return tagMatchesTarget(m.tag, targetKey, includeDescendants);
    });
    var nextBody = removeInlineTagMatchesFromBody(body, matchesToRemove);

    var prevHeaderRaw = typeof snippet.headerRaw === 'string' ? snippet.headerRaw : '';
    var updated = cloneSnippetWithMeta(snippet, nextHeaderRaw, nextBody, knownTagPaths);
    var changed =
      nextHeaderRaw !== prevHeaderRaw ||
      nextBody !== body ||
      JSON.stringify(updated.tags) !== JSON.stringify(snippet.tags || []);

    return {
      changed: changed,
      snippet: changed ? updated : snippet
    };
  }

  function renameTagInSnippet(snippet, oldTagPath, newTagPath, knownTagPaths, options) {
    if (!snippet || typeof snippet !== 'object') {
      return { changed: false, snippet: snippet };
    }
    var oldNorm = normalizeTagPath(oldTagPath);
    var newNorm = normalizeTagPath(newTagPath);
    if (!oldNorm || !newNorm || oldNorm === newNorm) {
      return { changed: false, snippet: snippet };
    }
    var oldKey = oldNorm.toLowerCase();
    var includeDescendants = options && options.includeDescendants !== undefined
      ? Boolean(options.includeDescendants)
      : true;

    var body = typeof snippet.body === 'string' ? snippet.body : '';
    var parts = getSnippetHeaderParts(snippet, knownTagPaths);
    var nextHeaderTags = parts.headerTags.map(function (t) {
      return mapRenamedTagPath(t, oldNorm, newNorm, includeDescendants);
    });
    var nextHeaderRaw = buildHeaderRawFromParts(parts.title, nextHeaderTags);

    var inlineParsed = parseInlineTags(body, knownTagPaths);
    var nextBody = body;
    var bodyReplacements = [];
    for (var i = 0; i < inlineParsed.matches.length; i++) {
      var m = inlineParsed.matches[i];
      if (tagMatchesTarget(m.tag, oldKey, includeDescendants)) {
        var mappedTag = mapRenamedTagPath(m.tag, oldNorm, newNorm, includeDescendants);
        bodyReplacements.push({
          start: m.start,
          end: m.end,
          text: formatInlineTagToken(mappedTag, m.raw)
        });
      }
    }
    if (bodyReplacements.length > 0) {
      for (var r = bodyReplacements.length - 1; r >= 0; r--) {
        var rep = bodyReplacements[r];
        nextBody = nextBody.slice(0, rep.start) + rep.text + nextBody.slice(rep.end);
      }
    }

    var nextKnown = Array.isArray(knownTagPaths)
      ? knownTagPaths.map(function (k) {
          return mapRenamedTagPath(k, oldNorm, newNorm, includeDescendants);
        })
      : [];
    nextKnown.push(newNorm);

    var prevHeaderRaw = typeof snippet.headerRaw === 'string' ? snippet.headerRaw : '';
    var updated = cloneSnippetWithMeta(snippet, nextHeaderRaw, nextBody, nextKnown);
    var changed =
      nextHeaderRaw !== prevHeaderRaw ||
      nextBody !== body ||
      JSON.stringify(updated.tags) !== JSON.stringify(snippet.tags || []);

    return {
      changed: changed,
      snippet: changed ? updated : snippet
    };
  }

  function renameTagInSnippets(snippets, oldTagPath, newTagPath, knownTagPaths) {
    var list = Array.isArray(snippets) ? snippets : [];
    var oldNorm = normalizeTagPath(oldTagPath);
    var newNorm = normalizeTagPath(newTagPath);
    if (!oldNorm || !newNorm || oldNorm === newNorm) {
      return { changedCount: 0, snippets: list.slice(), oldPath: oldNorm, newPath: newNorm };
    }
    var changedCount = 0;
    var nextList = list.map(function (s) {
      var res = renameTagInSnippet(s, oldNorm, newNorm, knownTagPaths, {
        includeDescendants: true
      });
      if (res.changed) {
        changedCount++;
      }
      return res.snippet;
    });
    return {
      changedCount: changedCount,
      snippets: nextList,
      oldPath: oldNorm,
      newPath: newNorm
    };
  }

  function deleteTagFromSnippets(snippets, targetTagPath, knownTagPaths) {
    var list = Array.isArray(snippets) ? snippets : [];
    var targetNorm = normalizeTagPath(targetTagPath);
    if (!targetNorm) {
      return { changedCount: 0, snippets: list.slice(), deletedPath: '' };
    }
    var changedCount = 0;
    var nextList = list.map(function (s) {
      var res = removeTagFromSnippet(s, targetNorm, knownTagPaths, {
        includeDescendants: true
      });
      if (res.changed) {
        changedCount++;
      }
      return res.snippet;
    });
    return {
      changedCount: changedCount,
      snippets: nextList,
      deletedPath: targetNorm
    };
  }

  function normalizeCustomTagsList(tags) {
    var list = Array.isArray(tags) ? tags : [];
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var norm = normalizeTagPath(list[i]);
      if (!norm) continue;
      var key = norm.toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        out.push(norm);
      }
    }
    return out;
  }

  function addCustomTags(customTags, rawInput, knownTagPaths) {
    var base = normalizeCustomTagsList(customTags);
    var parsed = Array.isArray(rawInput)
      ? normalizeCustomTagsList(rawInput)
      : parseTagInputList(rawInput);

    if (parsed.length === 0) {
      return {
        changed: false,
        customTags: base,
        addedTags: [],
        existingTags: [],
        parsedTags: []
      };
    }

    var knownSet = Object.create(null);
    for (var i = 0; i < base.length; i++) {
      knownSet[base[i].toLowerCase()] = true;
    }
    var knownList = Array.isArray(knownTagPaths) ? knownTagPaths : [];
    for (var k = 0; k < knownList.length; k++) {
      var normKnown = normalizeTagPath(knownList[k]);
      if (normKnown) {
        knownSet[normKnown.toLowerCase()] = true;
      }
    }

    var next = base.slice();
    var added = [];
    var existing = [];
    for (var p = 0; p < parsed.length; p++) {
      var tag = parsed[p];
      var key = tag.toLowerCase();
      if (knownSet[key]) {
        existing.push(tag);
      } else {
        knownSet[key] = true;
        next.push(tag);
        added.push(tag);
      }
    }

    return {
      changed: added.length > 0,
      customTags: next,
      addedTags: added,
      existingTags: existing,
      parsedTags: parsed
    };
  }

  function renameTagInCustomTags(customTags, oldTagPath, newTagPath) {
    var base = normalizeCustomTagsList(customTags);
    var oldNorm = normalizeTagPath(oldTagPath);
    var newNorm = normalizeTagPath(newTagPath);
    if (!oldNorm || !newNorm || oldNorm === newNorm) {
      return { changedCount: 0, customTags: base };
    }
    var oldKey = oldNorm.toLowerCase();
    var changedCount = 0;
    var mapped = [];
    for (var i = 0; i < base.length; i++) {
      var tag = base[i];
      if (tagMatchesTarget(tag, oldKey, true)) {
        changedCount++;
        mapped.push(mapRenamedTagPath(tag, oldNorm, newNorm, true));
      } else {
        mapped.push(tag);
      }
    }
    return {
      changedCount: changedCount,
      customTags: normalizeCustomTagsList(mapped)
    };
  }

  function deleteTagFromCustomTags(customTags, targetTagPath) {
    var base = normalizeCustomTagsList(customTags);
    var targetNorm = normalizeTagPath(targetTagPath);
    if (!targetNorm) {
      return { changedCount: 0, customTags: base };
    }
    var targetKey = targetNorm.toLowerCase();
    var next = [];
    var changedCount = 0;
    for (var i = 0; i < base.length; i++) {
      if (tagMatchesTarget(base[i], targetKey, true)) {
        changedCount++;
      } else {
        next.push(base[i]);
      }
    }
    return {
      changedCount: changedCount,
      customTags: next
    };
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

  function normalizeManualTimestamp(value) {
    if (value === null || value === undefined || value === '') {
      return null;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value) ? value : null;
    }
    if (typeof value === 'string') {
      var trimmed = value.trim();
      if (!trimmed) {
        return null;
      }
      var localMs = parseLocalDateTime(trimmed);
      if (localMs !== null) {
        return localMs;
      }
      if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
        var num = Number(trimmed);
        return Number.isFinite(num) ? num : null;
      }
      var parsed = Date.parse(trimmed);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  function getSnippetTimestampSource(snippet) {
    if (!snippet || typeof snippet !== 'object') {
      return null;
    }
    var manual = normalizeManualTimestamp(snippet.manual);
    var updated = normalizeManualTimestamp(snippet.updated);

    if (manual !== null && updated !== null) {
      if (snippet.timestampSource === 'manual' || snippet.timestampSource === 'updated') {
        return snippet.timestampSource;
      }
      var manualSetAt = normalizeManualTimestamp(snippet.manualSetAt);
      if (manualSetAt !== null) {
        var updatedSetAt = normalizeManualTimestamp(snippet.updatedSetAt);
        var updatedCompare = updatedSetAt !== null ? updatedSetAt : updated;
        return manualSetAt >= updatedCompare ? 'manual' : 'updated';
      }
      return manual >= updated ? 'manual' : 'updated';
    }
    if (manual !== null) {
      return 'manual';
    }
    if (updated !== null) {
      return 'updated';
    }
    return 'created';
  }

  function getSnippetTimestamp(snippet) {
    var source = getSnippetTimestampSource(snippet);
    if (source === 'manual') {
      return normalizeManualTimestamp(snippet.manual);
    }
    if (source === 'updated') {
      return normalizeManualTimestamp(snippet.updated);
    }
    if (source === 'created') {
      return Number(snippet.createdAt);
    }
    return NaN;
  }

  function hasManualTimestamp(snippet) {
    return Boolean(snippet && normalizeManualTimestamp(snippet.manual) !== null);
  }

  function hasUpdatedTimestamp(snippet) {
    return Boolean(snippet && normalizeManualTimestamp(snippet.updated) !== null);
  }

  function resolveManualTimestampEdit(snippet, editedDateTimeStr) {
    var origCreatedAt = Number(snippet && snippet.createdAt);
    var existingManual = normalizeManualTimestamp(snippet && snippet.manual);
    var existingUpdated = normalizeManualTimestamp(snippet && snippet.updated);
    var effectiveBefore = getSnippetTimestamp(snippet);

    if (typeof editedDateTimeStr !== 'string' || !editedDateTimeStr.trim()) {
      return existingManual;
    }
    var parsedMs = parseLocalDateTime(editedDateTimeStr);
    if (parsedMs === null) {
      return existingManual;
    }

    var parsedSec = Math.floor(parsedMs / 1000);
    if (Number.isFinite(effectiveBefore) && parsedSec === Math.floor(effectiveBefore / 1000)) {
      return existingManual;
    }
    if (
      existingUpdated === null &&
      Number.isFinite(origCreatedAt) &&
      parsedSec === Math.floor(origCreatedAt / 1000)
    ) {
      return null;
    }
    return parsedMs;
  }

  function applySnippetTimestampEdit(snippet, options) {
    var opts = options || {};
    var origCreatedAt = Number(snippet && snippet.createdAt);
    var existingManual = normalizeManualTimestamp(snippet && snippet.manual);
    var existingUpdated = normalizeManualTimestamp(snippet && snippet.updated);
    var existingManualSetAt = normalizeManualTimestamp(snippet && snippet.manualSetAt);
    var existingSource =
      snippet && (snippet.timestampSource === 'manual' || snippet.timestampSource === 'updated')
        ? snippet.timestampSource
        : null;
    var existingUpdatedAt = Number.isFinite(Number(snippet && snippet.updatedAt))
      ? Number(snippet.updatedAt)
      : existingUpdated !== null
        ? existingUpdated
        : origCreatedAt;
    var effectiveBefore = getSnippetTimestamp(snippet);
    var now = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
    var contentChanged = Boolean(opts.contentChanged);

    var parsedMs =
      opts.hasEditedDate &&
      typeof opts.editedDateTimeStr === 'string' &&
      opts.editedDateTimeStr.trim()
        ? parseLocalDateTime(opts.editedDateTimeStr)
        : null;
    var dateChanged =
      parsedMs !== null &&
      (!Number.isFinite(effectiveBefore) ||
        Math.floor(parsedMs / 1000) !== Math.floor(effectiveBefore / 1000));

    var nextManual = existingManual;
    var nextUpdated = existingUpdated;
    var nextUpdatedAt = existingUpdatedAt;
    var nextManualSetAt = existingManualSetAt;
    var nextSource = existingSource;

    if (dateChanged) {
      var parsedSec = Math.floor(parsedMs / 1000);
      if (
        existingUpdated === null &&
        !contentChanged &&
        Number.isFinite(origCreatedAt) &&
        parsedSec === Math.floor(origCreatedAt / 1000)
      ) {
        nextManual = null;
        nextManualSetAt = null;
      } else {
        nextManual = parsedMs;
        nextManualSetAt = now;
      }
    }

    if (contentChanged) {
      nextUpdated = now;
      nextUpdatedAt = now;
      nextSource = 'updated';
    }

    if (dateChanged) {
      if (nextManual !== null) {
        nextSource = 'manual';
      } else {
        nextSource = nextUpdated !== null ? 'updated' : null;
      }
    }

    return {
      manual: nextManual,
      updated: nextUpdated,
      updatedAt: nextUpdatedAt,
      timestampSource: nextSource,
      manualSetAt: nextManualSetAt,
      dateChanged: dateChanged,
      contentChanged: contentChanged
    };
  }

  /**
   * Returns the effective timestamp used for day-bucketing a snippet.
   * When options.byDueDate is true, uses the task's due date (and due time, defaulting to 00:00).
   */
  function getSnippetTimelineTimestamp(snippet, options) {
    if (options && options.byDueDate) {
      if (!snippet || !snippet.isTask || !snippet.task || !snippet.task.dueDate) {
        return NaN;
      }
      var dueMs = getTaskDueTimestamp(snippet.task.dueDate, snippet.task.dueTime, 0);
      return dueMs !== null ? dueMs : NaN;
    }
    return getSnippetTimestamp(snippet);
  }

  function collectTimestampBucketCounts(snippets, getKeyFn, options) {
    var counts = Object.create(null);
    var list = Array.isArray(snippets) ? snippets : [];
    for (var i = 0; i < list.length; i++) {
      var ts = getSnippetTimelineTimestamp(list[i], options);
      if (!Number.isFinite(ts)) {
        continue;
      }
      var key = getKeyFn(ts);
      counts[key] = (counts[key] || 0) + 1;
    }
    return counts;
  }

  function collectDaySnippetCounts(snippets, options) {
    return collectTimestampBucketCounts(snippets, getLocalDayKey, options);
  }

  function collectMonthSnippetCounts(snippets, options) {
    return collectTimestampBucketCounts(
      snippets,
      function (ts) {
        var d = new Date(ts);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      },
      options
    );
  }

  function collectYearSnippetCounts(snippets, options) {
    return collectTimestampBucketCounts(
      snippets,
      function (ts) {
        return String(new Date(ts).getFullYear());
      },
      options
    );
  }

  function buildCalendarYearRange(year) {
    var normYear = Number.isFinite(year) ? Math.trunc(year) : new Date().getFullYear();
    var startYear = Math.floor(normYear / 10) * 10;
    var endYear = startYear + 9;
    var years = [];

    for (var y = startYear - 1; y <= endYear + 1; y++) {
      years.push({
        year: y,
        inCurrentDecade: y >= startYear && y <= endYear
      });
    }

    return {
      startYear: startYear,
      endYear: endYear,
      years: years
    };
  }

  function buildCalendarMonthGrid(year, monthIndex) {
    var firstOfMonth = new Date(year, monthIndex, 1, 12, 0, 0, 0);
    var normYear = firstOfMonth.getFullYear();
    var normMonth = firstOfMonth.getMonth();
    var firstWeekday = firstOfMonth.getDay();
    var daysInMonth = new Date(normYear, normMonth + 1, 0).getDate();
    var totalCells = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
    var cells = [];

    for (var i = 0; i < totalCells; i++) {
      var d = new Date(normYear, normMonth, 1 - firstWeekday + i, 12, 0, 0, 0);
      cells.push({
        dateKey: formatLocalDateKey(d),
        dayNumber: d.getDate(),
        year: d.getFullYear(),
        monthIndex: d.getMonth(),
        inCurrentMonth: d.getMonth() === normMonth
      });
    }

    return {
      year: normYear,
      monthIndex: normMonth,
      cells: cells
    };
  }

  function resolveTimeSortOrder(sortOrder, timeSortOrder) {
    if (timeSortOrder === 'asc' || timeSortOrder === 'desc') {
      return timeSortOrder;
    }
    return sortOrder === 'asc' ? 'asc' : 'desc';
  }

  function formatElapsedGap(gapMs) {
    if (!Number.isFinite(gapMs) || gapMs <= 0) {
      return '';
    }
    if (gapMs < 60000) {
      return Math.max(1, Math.round(gapMs / 1000)) + 's gap';
    }
    var totalMinutes = Math.round(gapMs / 60000);
    if (totalMinutes < 60) {
      return totalMinutes + ' min gap';
    }
    var hours = Math.floor(totalMinutes / 60);
    var remMinutes = totalMinutes % 60;
    return remMinutes > 0 ? hours + 'h ' + remMinutes + 'm gap' : hours + 'h gap';
  }

  function buildGapMetadata(currTs, prevTs, gapThresholdMs, enabled) {
    if (!enabled || !Number.isFinite(currTs) || !Number.isFinite(prevTs)) {
      return {
        gapMsBefore: 0,
        showGapBefore: false,
        gapMinutesBefore: 0,
        gapLabel: ''
      };
    }
    var gapMs = Math.abs(currTs - prevTs);
    var showGap = gapMs >= gapThresholdMs;
    return {
      gapMsBefore: gapMs,
      showGapBefore: showGap,
      gapMinutesBefore: showGap ? Math.round(gapMs / 60000) : 0,
      gapLabel: showGap ? formatElapsedGap(gapMs) : ''
    };
  }

  function buildTimelineDayGroups(dayMap, sortOrder, compareItems, buildEntry) {
    var dayKeys = Object.keys(dayMap).sort(function (a, b) {
      return sortOrder === 'asc'
        ? dayMap[a].dayStartMs - dayMap[b].dayStartMs
        : dayMap[b].dayStartMs - dayMap[a].dayStartMs;
    });

    var result = [];
    for (var d = 0; d < dayKeys.length; d++) {
      var day = dayMap[dayKeys[d]];
      day.items.sort(compareItems);

      var entries = [];
      for (var idx = 0; idx < day.items.length; idx++) {
        var prevItem = idx > 0 ? day.items[idx - 1] : null;
        entries.push(buildEntry(day.items[idx], prevItem));
      }

      var group = {
        dayKey: day.dayKey,
        dayStartMs: day.dayStartMs,
        snippetCount: day.items.length,
        entries: entries
      };
      if (day.isDueTimeline) {
        group.isDueTimeline = true;
      }
      result.push(group);
    }

    return result;
  }

  function groupByDynamicTimeline(snippets, options) {
    var opts = options || {};
    var sortOrder = opts.sortOrder === 'asc' ? 'asc' : 'desc';
    var timeSortOrder = resolveTimeSortOrder(sortOrder, opts.timeSortOrder);
    var gapThresholdMs =
      Number.isFinite(Number(opts.gapThresholdMs)) && Number(opts.gapThresholdMs) >= 0
        ? Number(opts.gapThresholdMs)
        : FIVE_MIN_MS;
    var list = Array.isArray(snippets) ? snippets : [];

    var dayMap = Object.create(null);

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      var effectiveTs = getSnippetTimestamp(snippet);
      if (!Number.isFinite(effectiveTs)) {
        continue;
      }
      var dayKey = getLocalDayKey(effectiveTs);
      if (!dayMap[dayKey]) {
        dayMap[dayKey] = {
          dayKey: dayKey,
          dayStartMs: getLocalDayStart(effectiveTs),
          items: []
        };
      }
      dayMap[dayKey].items.push({
        snippet: snippet,
        timestampMs: effectiveTs,
        createdAtMs: Number.isFinite(Number(snippet && snippet.createdAt))
          ? Number(snippet.createdAt)
          : effectiveTs,
        index: i
      });
    }

    return buildTimelineDayGroups(
      dayMap,
      sortOrder,
      function (a, b) {
        if (a.timestampMs !== b.timestampMs) {
          return timeSortOrder === 'asc'
            ? a.timestampMs - b.timestampMs
            : b.timestampMs - a.timestampMs;
        }
        if (a.createdAtMs !== b.createdAtMs) {
          return timeSortOrder === 'asc'
            ? a.createdAtMs - b.createdAtMs
            : b.createdAtMs - a.createdAtMs;
        }
        return a.index - b.index;
      },
      function (entryItem, prevItem) {
        var gap = buildGapMetadata(
          entryItem.timestampMs,
          prevItem ? prevItem.timestampMs : NaN,
          gapThresholdMs,
          Boolean(prevItem)
        );
        return Object.assign(
          {
            snippet: entryItem.snippet,
            timestampMs: entryItem.timestampMs,
            timestampSource: getSnippetTimestampSource(entryItem.snippet)
          },
          gap
        );
      }
    );
  }

  /** Returns sorted ascending unique YYYY-MM-DD day keys for snippets with valid timestamps. */
  function getAvailableDayKeys(snippets, options) {
    var list = Array.isArray(snippets) ? snippets : [];
    var seen = Object.create(null);
    for (var i = 0; i < list.length; i++) {
      var ts = getSnippetTimelineTimestamp(list[i], options);
      if (!Number.isFinite(ts)) {
        continue;
      }
      var dayKey = getLocalDayKey(ts);
      seen[dayKey] = true;
    }
    return Object.keys(seen).sort();
  }

  /**
   * Resolves the initial/fallback day key from sorted ascending availableDayKeys:
   * prefers todayKey if present, else latest day <= todayKey, else earliest future day, else todayKey.
   */
  function resolveDefaultDayKey(availableDayKeys, todayKey) {
    var keys = Array.isArray(availableDayKeys) ? availableDayKeys.slice().sort() : [];
    if (keys.length === 0) {
      return todayKey || getLocalDayKey(Date.now());
    }
    var ref = todayKey || getLocalDayKey(Date.now());
    if (keys.indexOf(ref) !== -1) {
      return ref;
    }
    for (var i = keys.length - 1; i >= 0; i--) {
      if (keys[i] <= ref) {
        return keys[i];
      }
    }
    return keys[0];
  }

  /**
   * Returns the adjacent day key in sorted ascending availableDayKeys:
   * direction 'next' returns smallest key > currentDayKey; 'prev' returns largest key < currentDayKey.
   */
  function getAdjacentDayKey(availableDayKeys, currentDayKey, direction) {
    var keys = Array.isArray(availableDayKeys) ? availableDayKeys.slice().sort() : [];
    if (!currentDayKey || keys.length === 0) {
      return null;
    }
    if (direction === 'next') {
      for (var i = 0; i < keys.length; i++) {
        if (keys[i] > currentDayKey) {
          return keys[i];
        }
      }
      return null;
    }
    if (direction === 'prev') {
      for (var j = keys.length - 1; j >= 0; j--) {
        if (keys[j] < currentDayKey) {
          return keys[j];
        }
      }
      return null;
    }
    return null;
  }

  /** Filters snippets to those whose effective timestamp falls on the given YYYY-MM-DD dayKey. */
  function filterSnippetsByDayKey(snippets, dayKey, options) {
    if (!dayKey) {
      return [];
    }
    var list = Array.isArray(snippets) ? snippets : [];
    return list.filter(function (snippet) {
      var ts = getSnippetTimelineTimestamp(snippet, options);
      return Number.isFinite(ts) && getLocalDayKey(ts) === dayKey;
    });
  }

  /**
   * Resolves a Left/Right arrow key press in day-grouped views ('day', 'timeline', 'list')
   * to a navigation action. Returns null when disabled, blocked by modifiers/UI state,
   * or key is not ArrowLeft/ArrowRight.
   * Otherwise returns { direction: 'next' | 'prev', targetDayKey: string | null }.
   */
  function resolveDayArrowNavigation(params) {
    var opts = params || {};
    var supportedView =
      opts.viewMode === 'day' || opts.viewMode === 'timeline' || opts.viewMode === 'list';
    if (
      !supportedView ||
      !opts.enabled ||
      opts.defaultPrevented ||
      opts.hasModifier ||
      opts.isEditableTarget ||
      opts.hasOpenOverlay
    ) {
      return null;
    }
    var direction =
      opts.key === 'ArrowRight' ? 'next' : opts.key === 'ArrowLeft' ? 'prev' : null;
    if (!direction) {
      return null;
    }
    return {
      direction: direction,
      targetDayKey: getAdjacentDayKey(opts.availableDayKeys, opts.currentDayKey, direction)
    };
  }

  /**
   * Resolves the active dayKey from an ordered list of { dayKey, top, bottom }
   * viewport measurements relative to anchorY (below sticky headers).
   */
  function resolveVisibleDayKey(sections, anchorY) {
    var list = Array.isArray(sections) ? sections : [];
    if (list.length === 0) {
      return null;
    }
    var y = Number.isFinite(anchorY) ? anchorY : 0;
    for (var i = 0; i < list.length; i++) {
      if (list[i].top <= y && list[i].bottom > y) {
        return list[i].dayKey;
      }
    }
    for (var j = 0; j < list.length; j++) {
      if (list[j].bottom > y) {
        return list[j].dayKey;
      }
    }
    return list[list.length - 1].dayKey;
  }

  var DEFAULT_DAY_PAGE_SIZE = 10;
  var INITIAL_MIN_SNIPPETS = 25;

  /**
   * Computes a day-windowed slice of timeline/list day groups so large histories
   * mount progressively rather than rendering every day at once.
   */
  function computeDayWindowSlice(groups, options) {
    var list = Array.isArray(groups) ? groups : [];
    var opts = options || {};
    var totalDayCount = list.length;
    var totalSnippetCount = 0;
    for (var t = 0; t < totalDayCount; t++) {
      totalSnippetCount += Number(list[t] && list[t].snippetCount) || 0;
    }
    if (totalDayCount === 0) {
      return {
        visibleGroups: [],
        visibleDayCount: 0,
        totalDayCount: 0,
        remainingDayCount: 0,
        visibleSnippetCount: 0,
        totalSnippetCount: 0,
        remainingSnippetCount: 0,
        hasMore: false
      };
    }

    var rawLimit = opts.dayLimit;
    var dayLimit =
      rawLimit === Infinity
        ? totalDayCount
        : Number.isFinite(rawLimit) && rawLimit > 0
          ? Math.floor(rawLimit)
          : DEFAULT_DAY_PAGE_SIZE;

    var minSnippets =
      Number.isFinite(opts.minSnippets) && opts.minSnippets > 0
        ? Math.floor(opts.minSnippets)
        : 0;

    var count = Math.min(totalDayCount, dayLimit);
    var visibleSnippetCount = 0;
    for (var i = 0; i < count; i++) {
      visibleSnippetCount += Number(list[i] && list[i].snippetCount) || 0;
    }
    while (count < totalDayCount && visibleSnippetCount < minSnippets) {
      visibleSnippetCount += Number(list[count] && list[count].snippetCount) || 0;
      count++;
    }

    if (opts.targetDayKey) {
      for (var j = 0; j < totalDayCount; j++) {
        if (list[j] && list[j].dayKey === opts.targetDayKey) {
          while (count <= j) {
            visibleSnippetCount += Number(list[count] && list[count].snippetCount) || 0;
            count++;
          }
          break;
        }
      }
    }

    return {
      visibleGroups: list.slice(0, count),
      visibleDayCount: count,
      totalDayCount: totalDayCount,
      remainingDayCount: totalDayCount - count,
      visibleSnippetCount: visibleSnippetCount,
      totalSnippetCount: totalSnippetCount,
      remainingSnippetCount: totalSnippetCount - visibleSnippetCount,
      hasMore: count < totalDayCount
    };
  }

  /** Finds the dayKey containing the given snippet id across grouped day objects. */
  function findDayKeyForSnippetId(groups, snippetId) {
    if (!snippetId || !Array.isArray(groups)) {
      return null;
    }
    for (var i = 0; i < groups.length; i++) {
      var entries = groups[i] && Array.isArray(groups[i].entries) ? groups[i].entries : [];
      for (var j = 0; j < entries.length; j++) {
        if (entries[j] && entries[j].snippet && entries[j].snippet.id === snippetId) {
          return groups[i].dayKey;
        }
      }
    }
    return null;
  }

  /** Formats a signed UTC offset in minutes as "UTC", "UTC-6", or "UTC+5:30". */
  function formatUtcOffset(offsetMinutes) {
    if (!Number.isFinite(offsetMinutes)) {
      return 'UTC';
    }
    var rounded = Math.round(offsetMinutes);
    if (rounded === 0) {
      return 'UTC';
    }
    var sign = rounded > 0 ? '+' : '-';
    var abs = Math.abs(rounded);
    var hours = Math.floor(abs / 60);
    var mins = abs % 60;
    var minPart = mins > 0 ? ':' + (mins < 10 ? '0' + mins : String(mins)) : '';
    return 'UTC' + sign + hours + minPart;
  }

  /** Builds compact, full, and tooltip labels from resolved timezone metadata. */
  function formatTimezoneParts(parts) {
    var p = parts || {};
    var utcOffset = formatUtcOffset(p.offsetMinutes);
    var shortName = typeof p.shortName === 'string' ? p.shortName.trim() : '';
    var longName = typeof p.longName === 'string' ? p.longName.trim() : '';
    var ianaName = typeof p.ianaName === 'string' ? p.ianaName.trim() : '';

    var isOffsetLike = /^(?:UTC|(?:GMT|UTC)[+-]\d+(?::\d{2})?)$/i.test(shortName);
    var compact = shortName && !isOffsetLike ? shortName : utcOffset;
    var label =
      shortName && !isOffsetLike
        ? shortName + ' (' + utcOffset + ')'
        : utcOffset;

    var tooltipParts = [];
    if (ianaName) {
      tooltipParts.push(ianaName);
    }
    if (longName && longName !== ianaName) {
      tooltipParts.push(longName);
    }
    var tooltip =
      tooltipParts.length > 0
        ? tooltipParts.join(' · ') + ' (' + utcOffset + ')'
        : label;

    return {
      compact: compact,
      label: label,
      utcOffset: utcOffset,
      shortName: shortName,
      longName: longName,
      ianaName: ianaName,
      tooltip: tooltip
    };
  }

  function extractIntlTimezonePart(date, style) {
    if (typeof Intl === 'undefined' || typeof Intl.DateTimeFormat !== 'function') {
      return '';
    }
    try {
      var fmt = new Intl.DateTimeFormat([], { timeZoneName: style });
      if (typeof fmt.formatToParts === 'function') {
        var parts = fmt.formatToParts(date);
        for (var i = 0; i < parts.length; i++) {
          if (parts[i].type === 'timeZoneName') {
            return parts[i].value || '';
          }
        }
      }
    } catch (_err) {
      return '';
    }
    return '';
  }

  /** Resolves the local timezone abbreviation, UTC offset, and IANA tooltip for a timestamp. */
  function getLocalTimezoneInfo(ms) {
    var ts = Number.isFinite(Number(ms)) ? Number(ms) : Date.now();
    var d = new Date(ts);
    var offsetMinutes = -d.getTimezoneOffset() || 0;
    var ianaName = '';
    if (typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function') {
      try {
        var resolved = new Intl.DateTimeFormat().resolvedOptions();
        if (resolved && typeof resolved.timeZone === 'string') {
          ianaName = resolved.timeZone;
        }
      } catch (_err) {
        ianaName = '';
      }
    }
    return formatTimezoneParts({
      offsetMinutes: offsetMinutes,
      shortName: extractIntlTimezonePart(d, 'short'),
      longName: extractIntlTimezonePart(d, 'long'),
      ianaName: ianaName
    });
  }

  // =========================================================================
  // Task Management Pure Logic (Dates, Reminders, Recurrence, Due Timeline)
  // =========================================================================

  function parseLocalDateKey(dateStr) {
    if (typeof dateStr !== 'string') return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
    if (!match) return null;
    var year = parseInt(match[1], 10);
    var monthIndex = parseInt(match[2], 10) - 1;
    var day = parseInt(match[3], 10);
    var d = new Date(year, monthIndex, day, 12, 0, 0, 0);
    if (
      d.getFullYear() !== year ||
      d.getMonth() !== monthIndex ||
      d.getDate() !== day
    ) {
      return null;
    }
    return { year: year, monthIndex: monthIndex, day: day };
  }

  function formatLocalDateKey(dateInput) {
    var d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    var year = d.getFullYear();
    var month = String(d.getMonth() + 1).padStart(2, '0');
    var day = String(d.getDate()).padStart(2, '0');
    return year + '-' + month + '-' + day;
  }

  function parseLocalTime(timeStr) {
    if (typeof timeStr !== 'string') return null;
    var match = /^(\d{2}):(\d{2})$/.exec(timeStr.trim());
    if (!match) return null;
    var hour = parseInt(match[1], 10);
    var minute = parseInt(match[2], 10);
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
    return { hour: hour, minute: minute };
  }

  function parseLocalDateTime(dtStr) {
    if (typeof dtStr !== 'string') return null;
    var match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(dtStr.trim());
    if (!match) return null;
    var year = parseInt(match[1], 10);
    var monthIndex = parseInt(match[2], 10) - 1;
    var day = parseInt(match[3], 10);
    var hour = parseInt(match[4], 10);
    var minute = parseInt(match[5], 10);
    var second = match[6] !== undefined ? parseInt(match[6], 10) : 0;
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
    var d = new Date(year, monthIndex, day, hour, minute, second, 0);
    if (
      d.getFullYear() !== year ||
      d.getMonth() !== monthIndex ||
      d.getDate() !== day
    ) {
      return null;
    }
    return d.getTime();
  }

  function formatLocalDateTimeInput(ms, includeSeconds) {
    var d = new Date(ms);
    var base =
      formatLocalDateKey(d) +
      'T' +
      String(d.getHours()).padStart(2, '0') +
      ':' +
      String(d.getMinutes()).padStart(2, '0');
    if (includeSeconds) {
      return base + ':' + String(d.getSeconds()).padStart(2, '0');
    }
    return base;
  }

  function addCalendarInterval(year, monthIndex, day, frequency, interval) {
    var step = Math.max(1, parseInt(interval, 10) || 1);
    var result;
    if (frequency === 'daily') {
      result = new Date(year, monthIndex, day + step, 12, 0, 0, 0);
    } else if (frequency === 'weekly') {
      result = new Date(year, monthIndex, day + step * 7, 12, 0, 0, 0);
    } else if (frequency === 'monthly') {
      var totalMonths = monthIndex + step;
      var targetYear = year + Math.floor(totalMonths / 12);
      var targetMonth = ((totalMonths % 12) + 12) % 12;
      var maxDaysInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
      result = new Date(targetYear, targetMonth, Math.min(day, maxDaysInMonth), 12, 0, 0, 0);
    } else if (frequency === 'yearly') {
      var nextYear = year + step;
      var maxDaysInYearMonth = new Date(nextYear, monthIndex + 1, 0).getDate();
      result = new Date(nextYear, monthIndex, Math.min(day, maxDaysInYearMonth), 12, 0, 0, 0);
    } else {
      result = new Date(year, monthIndex, day, 12, 0, 0, 0);
    }
    return formatLocalDateKey(result);
  }

  function getTaskDueTimestamp(dueDate, dueTime, defaultHour) {
    var parts = parseLocalDateKey(dueDate);
    if (!parts) return null;
    var t = parseLocalTime(dueTime);
    if (t) {
      return new Date(parts.year, parts.monthIndex, parts.day, t.hour, t.minute, 0, 0).getTime();
    }
    if (defaultHour === 'eod') {
      return new Date(parts.year, parts.monthIndex, parts.day, 23, 59, 59, 999).getTime();
    }
    var hour = typeof defaultHour === 'number' && Number.isFinite(defaultHour) ? defaultHour : 9;
    return new Date(parts.year, parts.monthIndex, parts.day, hour, 0, 0, 0).getTime();
  }

  function computeReminderTimestamp(dueDate, dueTime, reminderPreset, reminderCustom) {
    if (!reminderPreset || reminderPreset === 'none') {
      return null;
    }
    if (reminderPreset === 'custom') {
      return parseLocalDateTime(reminderCustom);
    }
    var baseMs = getTaskDueTimestamp(dueDate, dueTime, 9);
    if (baseMs === null) {
      return null;
    }
    if (reminderPreset === 'at_due') return baseMs;
    if (reminderPreset === '15m') return baseMs - 15 * 60 * 1000;
    if (reminderPreset === '1h') return baseMs - 60 * 60 * 1000;
    if (reminderPreset === '1d') return baseMs - DAY_MS;
    return null;
  }

  function normalizeTaskStatus(rawStatus) {
    if (typeof rawStatus !== 'string') {
      return 'open';
    }
    var val = rawStatus.trim().toLowerCase();
    if (val === 'completed') return 'completed';
    if (val === 'cancelled' || val === 'canceled') return 'cancelled';
    if (val === 'wont_do' || val === 'wont-do' || val === 'wontdo') return 'wont_do';
    return 'open';
  }

  function isTaskClosedStatus(status) {
    return status === 'completed' || status === 'cancelled' || status === 'wont_do';
  }

  function normalizeTask(rawTask) {
    if (!rawTask || typeof rawTask !== 'object') {
      return null;
    }
    var status = normalizeTaskStatus(rawTask.status);
    var completedAt =
      status === 'completed' && Number.isFinite(Number(rawTask.completedAt))
        ? Number(rawTask.completedAt)
        : null;
    var closedAt =
      (status === 'cancelled' || status === 'wont_do') && Number.isFinite(Number(rawTask.closedAt))
        ? Number(rawTask.closedAt)
        : null;
    var priority =
      rawTask.priority === 'high' ||
      rawTask.priority === 'medium' ||
      rawTask.priority === 'normal' ||
      rawTask.priority === 'low'
        ? rawTask.priority
        : 'normal';

    var dueDate = parseLocalDateKey(rawTask.dueDate) ? rawTask.dueDate.trim() : null;
    var dueTime = dueDate && parseLocalTime(rawTask.dueTime) ? rawTask.dueTime.trim() : null;

    var validPresets = ['none', 'at_due', '15m', '1h', '1d', 'custom'];
    var reminderPreset =
      validPresets.indexOf(rawTask.reminderPreset) !== -1
        ? rawTask.reminderPreset
        : 'none';
    var reminderCustom =
      reminderPreset === 'custom' && parseLocalDateTime(rawTask.reminderCustom) !== null
        ? rawTask.reminderCustom.trim()
        : null;
    if (reminderPreset === 'custom' && !reminderCustom) {
      reminderPreset = 'none';
    }

    var reminderAt = null;
    if (reminderPreset !== 'none') {
      if (Number.isFinite(Number(rawTask.reminderAt))) {
        reminderAt = Number(rawTask.reminderAt);
      } else {
        reminderAt = computeReminderTimestamp(dueDate, dueTime, reminderPreset, reminderCustom);
      }
    }

    var reminderDismissedAt = Number.isFinite(Number(rawTask.reminderDismissedAt))
      ? Number(rawTask.reminderDismissedAt)
      : null;

    var recurrence = null;
    if (
      rawTask.recurrence &&
      typeof rawTask.recurrence === 'object' &&
      ['daily', 'weekly', 'monthly', 'yearly'].indexOf(rawTask.recurrence.frequency) !== -1
    ) {
      recurrence = {
        frequency: rawTask.recurrence.frequency,
        interval: Math.max(1, parseInt(rawTask.recurrence.interval, 10) || 1),
        mode: rawTask.recurrence.mode === 'completed_date' ? 'completed_date' : 'due_date'
      };
    }

    var completionHistory = Array.isArray(rawTask.completionHistory)
      ? rawTask.completionHistory
          .map(Number)
          .filter(function (n) {
            return Number.isFinite(n);
          })
      : [];

    return {
      status: status,
      completedAt: completedAt,
      closedAt: closedAt,
      priority: priority,
      dueDate: dueDate,
      dueTime: dueTime,
      reminderPreset: reminderPreset,
      reminderCustom: reminderCustom,
      reminderAt: reminderAt,
      reminderDismissedAt: reminderDismissedAt,
      recurrence: recurrence,
      completionHistory: completionHistory
    };
  }

  var PRIORITY_FILTER_VALUES = ['none', 'low', 'normal', 'medium', 'high'];

  function normalizePriorityFilter(selected) {
    if (!selected || selected === 'all') {
      return [];
    }
    var list = Array.isArray(selected) ? selected : [selected];
    var seen = Object.create(null);
    var result = [];
    for (var i = 0; i < list.length; i++) {
      var val = String(list[i] || '')
        .trim()
        .toLowerCase();
      if (val === 'all') {
        return [];
      }
      if (PRIORITY_FILTER_VALUES.indexOf(val) !== -1 && !seen[val]) {
        seen[val] = true;
        result.push(val);
      }
    }
    if (result.length === PRIORITY_FILTER_VALUES.length) {
      return [];
    }
    result.sort(function (a, b) {
      return PRIORITY_FILTER_VALUES.indexOf(a) - PRIORITY_FILTER_VALUES.indexOf(b);
    });
    return result;
  }

  function snippetMatchesPriority(snippet, selectedPriority) {
    var targets = normalizePriorityFilter(selectedPriority);
    if (targets.length === 0) {
      return true;
    }
    var snippetPriority = 'none';
    if (snippet && snippet.isTask && snippet.task) {
      var normalized = normalizeTask(snippet.task);
      snippetPriority = normalized && normalized.priority ? normalized.priority : 'none';
    }
    return targets.indexOf(snippetPriority) !== -1;
  }

  function computeNextRecurrence(task, completedAtMs) {
    var normalized = normalizeTask(task);
    if (!normalized || !normalized.recurrence) {
      return normalized;
    }
    var rec = normalized.recurrence;
    var anchorDate = new Date(Number.isFinite(completedAtMs) ? completedAtMs : Date.now());
    var anchor = {
      year: anchorDate.getFullYear(),
      monthIndex: anchorDate.getMonth(),
      day: anchorDate.getDate()
    };

    if (rec.mode === 'due_date' && normalized.dueDate) {
      var parsedDue = parseLocalDateKey(normalized.dueDate);
      if (parsedDue) {
        anchor = parsedDue;
      }
    }

    var nextDueDate = addCalendarInterval(
      anchor.year,
      anchor.monthIndex,
      anchor.day,
      rec.frequency,
      rec.interval
    );

    if (rec.mode === 'completed_date' && normalized.dueDate) {
      var currentDueNoon = getTaskDueTimestamp(normalized.dueDate, null, 12);
      var nextDueNoon = getTaskDueTimestamp(nextDueDate, null, 12);
      if (currentDueNoon !== null && nextDueNoon !== null && nextDueNoon <= currentDueNoon) {
        var parsedCurrentDue = parseLocalDateKey(normalized.dueDate);
        if (parsedCurrentDue) {
          nextDueDate = addCalendarInterval(
            parsedCurrentDue.year,
            parsedCurrentDue.monthIndex,
            parsedCurrentDue.day,
            rec.frequency,
            rec.interval
          );
        }
      }
    }

    var nextReminderCustom = null;
    var nextReminderAt = null;
    if (normalized.reminderPreset === 'custom' && normalized.reminderCustom) {
      var customMatch = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(normalized.reminderCustom);
      if (customMatch && normalized.dueDate) {
        var oldDueNoon = getTaskDueTimestamp(normalized.dueDate, null, 12);
        var newDueNoon = getTaskDueTimestamp(nextDueDate, null, 12);
        var deltaDays = Math.round((newDueNoon - oldDueNoon) / DAY_MS);
        var oldCustomDate = parseLocalDateKey(customMatch[1]);
        if (oldCustomDate) {
          var shiftedDate = formatLocalDateKey(
            new Date(
              oldCustomDate.year,
              oldCustomDate.monthIndex,
              oldCustomDate.day + deltaDays,
              12,
              0,
              0,
              0
            )
          );
          nextReminderCustom = shiftedDate + 'T' + customMatch[2];
          nextReminderAt = parseLocalDateTime(nextReminderCustom);
        }
      }
    } else {
      nextReminderAt = computeReminderTimestamp(
        nextDueDate,
        normalized.dueTime,
        normalized.reminderPreset,
        null
      );
    }

    return {
      status: 'open',
      completedAt: null,
      closedAt: null,
      priority: normalized.priority,
      dueDate: nextDueDate,
      dueTime: normalized.dueTime,
      reminderPreset: nextReminderAt !== null ? normalized.reminderPreset : 'none',
      reminderCustom: nextReminderCustom,
      reminderAt: nextReminderAt,
      reminderDismissedAt: null,
      recurrence: {
        frequency: rec.frequency,
        interval: rec.interval,
        mode: rec.mode
      },
      completionHistory: normalized.completionHistory.slice()
    };
  }

  function setTaskStatusState(task, targetStatus, timestampMs) {
    var normalized = normalizeTask(task);
    if (!normalized) {
      return { changed: false, wasRecurring: false, nextTask: null };
    }
    var target = normalizeTaskStatus(targetStatus);
    var ts = Number.isFinite(timestampMs) ? timestampMs : Date.now();

    if (target === normalized.status) {
      return { changed: false, wasRecurring: false, nextTask: normalized };
    }

    if (target === 'open') {
      return {
        changed: true,
        wasRecurring: false,
        nextTask: Object.assign({}, normalized, {
          status: 'open',
          completedAt: null,
          closedAt: null
        })
      };
    }

    if (target === 'completed') {
      var history = normalized.completionHistory.slice();
      history.push(ts);

      if (normalized.recurrence) {
        var nextRecurring = computeNextRecurrence(normalized, ts);
        nextRecurring.completionHistory = history;
        return {
          changed: true,
          wasRecurring: true,
          nextTask: nextRecurring
        };
      }

      return {
        changed: true,
        wasRecurring: false,
        nextTask: Object.assign({}, normalized, {
          status: 'completed',
          completedAt: ts,
          closedAt: null,
          reminderDismissedAt: ts,
          completionHistory: history
        })
      };
    }

    return {
      changed: true,
      wasRecurring: false,
      nextTask: Object.assign({}, normalized, {
        status: target,
        completedAt: null,
        closedAt: ts,
        reminderDismissedAt: ts
      })
    };
  }

  function completeTaskState(task, completedAtMs) {
    var normalized = normalizeTask(task);
    if (!normalized) {
      return { wasRecurring: false, nextTask: null };
    }
    var target = normalized.status === 'open' ? 'completed' : 'open';
    var res = setTaskStatusState(normalized, target, completedAtMs);
    return {
      wasRecurring: res.wasRecurring,
      nextTask: res.nextTask
    };
  }

  function getTaskDueBucket(task, nowMs) {
    if (!task) return 'unscheduled';
    if (task.status === 'completed') return 'completed';
    if (task.status === 'cancelled') return 'cancelled';
    if (task.status === 'wont_do') return 'wont_do';
    if (!task.dueDate) return 'unscheduled';

    var parts = parseLocalDateKey(task.dueDate);
    if (!parts) return 'unscheduled';

    var now = Number.isFinite(nowMs) ? nowMs : Date.now();
    var dueDayStart = new Date(parts.year, parts.monthIndex, parts.day, 0, 0, 0, 0).getTime();
    var todayStart = getLocalDayStart(now);
    var todayDate = new Date(todayStart);
    var tomorrowStart = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();

    if (task.dueTime) {
      var dueMs = getTaskDueTimestamp(task.dueDate, task.dueTime);
      if (dueMs !== null && now > dueMs) {
        return 'overdue';
      }
      if (dueDayStart <= todayStart) {
        return 'today';
      }
    } else {
      if (dueDayStart < todayStart) {
        return 'overdue';
      }
      if (dueDayStart === todayStart) {
        return 'today';
      }
    }

    if (dueDayStart === tomorrowStart) {
      return 'tomorrow';
    }
    return 'upcoming';
  }

  function formatRecurrenceSummary(recurrence) {
    if (!recurrence) return '';
    var interval = Math.max(1, parseInt(recurrence.interval, 10) || 1);
    var singular = {
      daily: 'day',
      weekly: 'week',
      monthly: 'month',
      yearly: 'year'
    };
    var plural = {
      daily: 'days',
      weekly: 'weeks',
      monthly: 'months',
      yearly: 'years'
    };
    var unit = interval === 1 ? singular[recurrence.frequency] : plural[recurrence.frequency];
    var freqText = interval === 1 ? 'Every ' + unit : 'Every ' + interval + ' ' + unit;
    var modeText =
      recurrence.mode === 'completed_date' ? 'by completed date' : 'by due date';
    return freqText + ' · ' + modeText;
  }

  function formatClockTime(ms, clockFormat, includeSeconds) {
    var d = new Date(ms);
    var use12h = clockFormat !== '24h';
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

  function formatShortDateTime(ms, clockFormat) {
    var dateText = new Date(ms).toLocaleDateString([], { month: 'short', day: 'numeric' });
    return dateText + ' · ' + formatClockTime(ms, clockFormat, false);
  }

  var CLOSED_TASK_BADGE_CONFIG = {
    completed: { label: 'Done', className: 'task-badge is-history', field: 'completedAt' },
    cancelled: { label: 'Cancelled', className: 'task-badge is-status-cancelled', field: 'closedAt' },
    wont_do: { label: "Won't do", className: 'task-badge is-status-wont-do', field: 'closedAt' }
  };

  function formatClosedTaskStatusBadge(task, clockFormat) {
    if (!task || typeof task !== 'object') {
      return null;
    }
    var status = normalizeTaskStatus(task.status);
    var cfg = CLOSED_TASK_BADGE_CONFIG[status];
    if (!cfg) {
      return null;
    }
    var rawTs = task[cfg.field];
    var ts =
      rawTs !== null && rawTs !== undefined && rawTs !== '' && Number.isFinite(Number(rawTs))
        ? Number(rawTs)
        : null;
    if (status === 'completed' && ts === null) {
      return null;
    }
    return {
      status: status,
      className: cfg.className,
      timestampMs: ts,
      text: ts !== null ? cfg.label + ' on ' + formatShortDateTime(ts, clockFormat) : cfg.label
    };
  }

  var TASK_PRIORITY_RANK = { high: 0, medium: 1, normal: 2, low: 3 };

  /**
   * Groups tasks by their local dueDate (YYYY-MM-DD) for dynamic timeline / list / day rendering.
   * Defaults to ascending order (soonest due date first).
   */
  function groupTasksByDueTimeline(snippets, options) {
    var opts = options || {};
    var sortOrder = opts.sortOrder === 'desc' ? 'desc' : 'asc';
    var timeSortOrder = resolveTimeSortOrder(sortOrder, opts.timeSortOrder);
    var gapThresholdMs =
      Number.isFinite(Number(opts.gapThresholdMs)) && Number(opts.gapThresholdMs) >= 0
        ? Number(opts.gapThresholdMs)
        : FIVE_MIN_MS;
    var list = Array.isArray(snippets) ? snippets : [];

    var dayMap = Object.create(null);

    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      if (!item || !item.isTask || !item.task || !item.task.dueDate) {
        continue;
      }
      var parts = parseLocalDateKey(item.task.dueDate);
      if (!parts) {
        continue;
      }
      var dayStartMs = new Date(parts.year, parts.monthIndex, parts.day, 0, 0, 0, 0).getTime();
      var dayKey = getLocalDayKey(dayStartMs);
      var parsedTime = item.task.dueTime ? parseLocalTime(item.task.dueTime) : null;
      var hasDueTime = Boolean(parsedTime);
      var dueTimestampMs = hasDueTime
        ? new Date(parts.year, parts.monthIndex, parts.day, parsedTime.hour, parsedTime.minute, 0, 0).getTime()
        : dayStartMs;
      var normTask = normalizeTask(item.task);
      var prio = normTask && normTask.priority ? normTask.priority : 'normal';
      var prioRank = TASK_PRIORITY_RANK[prio] !== undefined ? TASK_PRIORITY_RANK[prio] : 2;
      var snippetTs = getSnippetTimestamp(item);

      if (!dayMap[dayKey]) {
        dayMap[dayKey] = {
          dayKey: dayKey,
          dayStartMs: dayStartMs,
          isDueTimeline: true,
          items: []
        };
      }
      dayMap[dayKey].items.push({
        snippet: item,
        timestampMs: dueTimestampMs,
        hasDueTime: hasDueTime,
        prioRank: prioRank,
        snippetTs: snippetTs,
        index: i
      });
    }

    return buildTimelineDayGroups(
      dayMap,
      sortOrder,
      function (a, b) {
        if (a.hasDueTime !== b.hasDueTime) {
          if (timeSortOrder === 'asc') {
            return a.hasDueTime ? 1 : -1;
          }
          return a.hasDueTime ? -1 : 1;
        }
        if (a.hasDueTime && a.timestampMs !== b.timestampMs) {
          return timeSortOrder === 'asc'
            ? a.timestampMs - b.timestampMs
            : b.timestampMs - a.timestampMs;
        }
        if (a.prioRank !== b.prioRank) {
          return a.prioRank - b.prioRank;
        }
        if (Number.isFinite(a.snippetTs) && Number.isFinite(b.snippetTs) && a.snippetTs !== b.snippetTs) {
          return b.snippetTs - a.snippetTs;
        }
        return a.index - b.index;
      },
      function (entryItem, prevItem) {
        var gap = buildGapMetadata(
          entryItem.timestampMs,
          prevItem ? prevItem.timestampMs : NaN,
          gapThresholdMs,
          Boolean(prevItem && entryItem.hasDueTime && prevItem.hasDueTime)
        );
        return Object.assign(
          {
            snippet: entryItem.snippet,
            timestampMs: entryItem.timestampMs,
            hasDueTime: entryItem.hasDueTime,
            isDueTimeline: true,
            timestampSource: 'due'
          },
          gap
        );
      }
    );
  }

  // =========================================================================
  // Color Palettes & Theme Tokens
  // =========================================================================

  function parseHexColor(hex) {
    var clean = String(hex || '').trim().replace(/^#/, '');
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    if (!/^[0-9a-fA-F]{6}$/.test(clean)) {
      return { r: 0, g: 0, b: 0 };
    }
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function clampByte(n) {
    return Math.max(0, Math.min(255, Math.round(n)));
  }

  function toHexByte(n) {
    var s = clampByte(n).toString(16);
    return s.length === 1 ? '0' + s : s;
  }

  function formatHexColor(r, g, b) {
    return '#' + toHexByte(r) + toHexByte(g) + toHexByte(b);
  }

  function mixHexColors(hexA, hexB, weightB) {
    var w = Math.max(0, Math.min(1, Number(weightB) || 0));
    var a = parseHexColor(hexA);
    var b = parseHexColor(hexB);
    return formatHexColor(
      a.r + (b.r - a.r) * w,
      a.g + (b.g - a.g) * w,
      a.b + (b.b - a.b) * w
    );
  }

  function rgbaFromHex(hex, alpha) {
    var c = parseHexColor(hex);
    return 'rgba(' + c.r + ', ' + c.g + ', ' + c.b + ', ' + alpha + ')';
  }

  function srgbChannelToLinear(channel) {
    var v = channel / 255;
    return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function getRelativeLuminance(hex) {
    var c = parseHexColor(hex);
    return (
      0.2126 * srgbChannelToLinear(c.r) +
      0.7152 * srgbChannelToLinear(c.g) +
      0.0722 * srgbChannelToLinear(c.b)
    );
  }

  function getContrastRatio(hexA, hexB) {
    var l1 = getRelativeLuminance(hexA);
    var l2 = getRelativeLuminance(hexB);
    var lighter = Math.max(l1, l2);
    var darker = Math.min(l1, l2);
    return (lighter + 0.05) / (darker + 0.05);
  }

  function pickContrastForeground(bgHex, darkHex, lightHex) {
    var darkCandidate = darkHex || '#0f172a';
    var lightCandidate = lightHex || '#ffffff';
    return getContrastRatio(bgHex, lightCandidate) >= getContrastRatio(bgHex, darkCandidate)
      ? lightCandidate
      : darkCandidate;
  }

  function resolveColorPalette(paletteId) {
    for (var i = 0; i < COLOR_PALETTES.length; i++) {
      if (COLOR_PALETTES[i].id === paletteId) {
        return COLOR_PALETTES[i];
      }
    }
    return COLOR_PALETTES[0];
  }

  function normalizeThemePref(value) {
    if (value === 'dark' || value === 'light') {
      return value;
    }
    return 'system';
  }

  function resolveEffectiveTheme(themePref, systemPrefersDark) {
    var pref = normalizeThemePref(themePref);
    if (pref === 'dark' || pref === 'light') {
      return pref;
    }
    return systemPrefersDark ? 'dark' : 'light';
  }

  function getNextThemePref(themePref) {
    var pref = normalizeThemePref(themePref);
    if (pref === 'system') return 'light';
    if (pref === 'light') return 'dark';
    return 'system';
  }

  var SIDEBAR_DEFAULT_WIDTH = 272;
  var SIDEBAR_MIN_WIDTH = 220;
  var SIDEBAR_MAX_WIDTH = 520;
  var SIDEBAR_MIN_WORKSPACE_WIDTH = 380;

  function getMaxSidebarWidth(viewportWidth) {
    if (typeof viewportWidth === 'number' && isFinite(viewportWidth) && viewportWidth > 0) {
      return Math.max(
        SIDEBAR_MIN_WIDTH,
        Math.min(SIDEBAR_MAX_WIDTH, Math.round(viewportWidth - SIDEBAR_MIN_WORKSPACE_WIDTH))
      );
    }
    return SIDEBAR_MAX_WIDTH;
  }

  function normalizeSidebarWidth(value) {
    if (value === null || value === undefined || value === '') {
      return SIDEBAR_DEFAULT_WIDTH;
    }
    var num = Number(value);
    if (!isFinite(num) || num <= 0) {
      return SIDEBAR_DEFAULT_WIDTH;
    }
    var rounded = Math.round(num);
    if (rounded < SIDEBAR_MIN_WIDTH) return SIDEBAR_MIN_WIDTH;
    if (rounded > SIDEBAR_MAX_WIDTH) return SIDEBAR_MAX_WIDTH;
    return rounded;
  }

  function clampSidebarWidth(width, viewportWidth) {
    var normalized = normalizeSidebarWidth(width);
    var maxWidth = getMaxSidebarWidth(viewportWidth);
    if (normalized > maxWidth) return maxWidth;
    return normalized;
  }

  /**
   * Return whether a vertical scroll container can scroll further in the direction of deltaY.
   */
  function canScrollVertically(scrollTop, clientHeight, scrollHeight, deltaY) {
    if (
      typeof scrollTop !== 'number' ||
      typeof clientHeight !== 'number' ||
      typeof scrollHeight !== 'number' ||
      typeof deltaY !== 'number' ||
      !isFinite(scrollTop) ||
      !isFinite(clientHeight) ||
      !isFinite(scrollHeight) ||
      !isFinite(deltaY)
    ) {
      return false;
    }
    if (deltaY === 0 || scrollHeight <= clientHeight + 1) {
      return false;
    }
    if (deltaY < 0) {
      return scrollTop > 0;
    }
    return scrollTop + clientHeight < scrollHeight - 1;
  }

  function buildPaletteCssVariables(paletteId, themeMode) {
    var palette = resolveColorPalette(paletteId);
    var isDark = themeMode === 'dark';
    var t = isDark ? palette.dark : palette.light;

    if (palette.id === 'original') {
      if (isDark) {
        return {
          '--bg-page': '#141413',
          '--bg-sidebar': '#191917',
          '--bg-surface': '#1d1d1b',
          '--bg-surface-hover': '#242421',
          '--bg-surface-alpha': 'rgba(29, 29, 27, 0.92)',
          '--bg-muted': '#262522',
          '--border': '#2d2c29',
          '--border-strong': '#3e3c38',
          '--text-primary': '#f2f0ec',
          '--text-secondary': '#c2beb6',
          '--text-muted': '#938e86',
          '--text-faint': '#67625b',
          '--accent': '#748ffc',
          '--accent-hover': '#91a7ff',
          '--accent-soft': 'rgba(116, 143, 252, 0.14)',
          '--accent-tint': 'rgba(116, 143, 252, 0.12)',
          '--accent-border': 'rgba(116, 143, 252, 0.4)',
          '--accent-badge-bg': 'rgba(116, 143, 252, 0.16)',
          '--accent-text': '#a5b4fc',
          '--accent-fg': pickContrastForeground('#748ffc', '#141413', '#ffffff'),
          '--shadow-sm': '0 1px 2px rgba(0, 0, 0, 0.25)',
          '--shadow-md': '0 6px 20px rgba(0, 0, 0, 0.35), 0 1px 3px rgba(0, 0, 0, 0.2)',
          '--shadow-lg': '0 12px 32px rgba(0, 0, 0, 0.5)'
        };
      }
      return {
        '--bg-page': '#faf9f6',
        '--bg-sidebar': '#f4f2ed',
        '--bg-surface': '#ffffff',
        '--bg-surface-hover': '#f7f6f2',
        '--bg-surface-alpha': 'rgba(255, 255, 255, 0.94)',
        '--bg-muted': '#eeece6',
        '--border': '#e7e5e0',
        '--border-strong': '#d6d3cc',
        '--text-primary': '#1c1917',
        '--text-secondary': '#57534e',
        '--text-muted': '#6b655e',
        '--text-faint': '#9c958c',
        '--accent': '#3b5bdb',
        '--accent-hover': '#314ec4',
        '--accent-soft': '#edf2ff',
        '--accent-tint': 'rgba(59, 91, 219, 0.08)',
        '--accent-border': 'rgba(59, 91, 219, 0.35)',
        '--accent-badge-bg': 'rgba(59, 91, 219, 0.14)',
        '--accent-text': '#2b47b8',
        '--accent-fg': '#ffffff',
        '--shadow-sm': '0 1px 2px rgba(28, 25, 23, 0.05)',
        '--shadow-md': '0 4px 16px rgba(28, 25, 23, 0.06), 0 1px 3px rgba(28, 25, 23, 0.04)',
        '--shadow-lg': '0 10px 30px rgba(28, 25, 23, 0.12)'
      };
    }

    if (isDark) {
      return {
        '--bg-page': t.bg,
        '--bg-sidebar': mixHexColors(t.bg, t.surface, 0.45),
        '--bg-surface': t.surface,
        '--bg-surface-hover': mixHexColors(t.surface, t.text, 0.05),
        '--bg-surface-alpha': rgbaFromHex(t.surface, 0.92),
        '--bg-muted': mixHexColors(t.surface, t.text, 0.08),
        '--border': mixHexColors(t.surface, t.text, 0.12),
        '--border-strong': mixHexColors(t.surface, t.text, 0.22),
        '--text-primary': t.text,
        '--text-secondary': mixHexColors(t.text, t.bg, 0.18),
        '--text-muted': mixHexColors(t.text, t.bg, 0.32),
        '--text-faint': mixHexColors(t.text, t.bg, 0.52),
        '--accent': t.accent,
        '--accent-hover': mixHexColors(t.accent, '#ffffff', 0.16),
        '--accent-soft': rgbaFromHex(t.accent, 0.15),
        '--accent-tint': rgbaFromHex(t.accent, 0.12),
        '--accent-border': rgbaFromHex(t.accent, 0.42),
        '--accent-badge-bg': rgbaFromHex(t.accent, 0.18),
        '--accent-text': mixHexColors(t.accent, '#ffffff', 0.2),
        '--accent-fg': pickContrastForeground(t.accent, t.bg, '#ffffff'),
        '--shadow-sm': '0 1px 2px rgba(0, 0, 0, 0.28)',
        '--shadow-md': '0 6px 20px rgba(0, 0, 0, 0.38), 0 1px 3px rgba(0, 0, 0, 0.22)',
        '--shadow-lg': '0 12px 32px rgba(0, 0, 0, 0.52)'
      };
    }

    return {
      '--bg-page': t.bg,
      '--bg-sidebar': mixHexColors(t.bg, t.text, 0.03),
      '--bg-surface': t.surface,
      '--bg-surface-hover': mixHexColors(t.surface, t.bg, 0.55),
      '--bg-surface-alpha': rgbaFromHex(t.surface, 0.94),
      '--bg-muted': mixHexColors(t.bg, t.text, 0.065),
      '--border': mixHexColors(t.bg, t.text, 0.11),
      '--border-strong': mixHexColors(t.bg, t.text, 0.2),
      '--text-primary': t.text,
      '--text-secondary': mixHexColors(t.text, t.bg, 0.18),
      '--text-muted': mixHexColors(t.text, t.bg, 0.28),
      '--text-faint': mixHexColors(t.text, t.bg, 0.5),
      '--accent': t.accent,
      '--accent-hover': mixHexColors(t.accent, t.text, 0.14),
      '--accent-soft': rgbaFromHex(t.accent, 0.11),
      '--accent-tint': rgbaFromHex(t.accent, 0.08),
      '--accent-border': rgbaFromHex(t.accent, 0.35),
      '--accent-badge-bg': rgbaFromHex(t.accent, 0.14),
      '--accent-text': mixHexColors(t.accent, t.text, 0.12),
      '--accent-fg': pickContrastForeground(t.accent, t.text, '#ffffff'),
      '--shadow-sm': '0 1px 2px ' + rgbaFromHex(t.text, 0.05),
      '--shadow-md':
        '0 4px 16px ' + rgbaFromHex(t.text, 0.07) + ', 0 1px 3px ' + rgbaFromHex(t.text, 0.04),
      '--shadow-lg': '0 10px 30px ' + rgbaFromHex(t.text, 0.12)
    };
  }

  // =========================================================================
  // Markdown Pure Logic (Block & Inline Parser, Live Triggers, Task Toggle)
  // =========================================================================

  function sanitizeMarkdownUrl(rawUrl) {
    if (typeof rawUrl !== 'string') return null;
    var url = rawUrl.trim();
    if (!url) return null;
    if (url[0] === '<' && url[url.length - 1] === '>') {
      url = url.slice(1, -1).trim();
    }
    if (!url || /[\u0000-\u001f\u007f]/.test(url)) {
      return null;
    }
    var schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(url);
    if (schemeMatch) {
      var scheme = schemeMatch[1].toLowerCase();
      if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') {
        return null;
      }
    }
    return url;
  }

  function pushMergedTextToken(tokens, value) {
    if (!value) return;
    if (tokens.length > 0 && tokens[tokens.length - 1].type === 'text') {
      tokens[tokens.length - 1].value += value;
    } else {
      tokens.push({ type: 'text', value: value });
    }
  }

  function tokenizePlainTextWithTags(text, knownTagPaths, parseTags) {
    var out = [];
    if (!text) return out;
    if (!parseTags || text.indexOf('#') === -1) {
      out.push({ type: 'text', value: text });
      return out;
    }
    var parsed = parseInlineTags(text, knownTagPaths);
    if (!parsed.matches.length) {
      out.push({ type: 'text', value: text });
      return out;
    }
    var cursor = 0;
    for (var i = 0; i < parsed.matches.length; i++) {
      var m = parsed.matches[i];
      if (m.start > cursor) {
        out.push({ type: 'text', value: text.slice(cursor, m.start) });
      }
      out.push({ type: 'tag', tag: m.tag, raw: m.raw });
      cursor = m.end;
    }
    if (cursor < text.length) {
      out.push({ type: 'text', value: text.slice(cursor) });
    }
    return out;
  }

  function findClosingDelimiter(str, fromIndex, delim, isUnderscore) {
    var idx = fromIndex;
    var dLen = delim.length;
    while (idx <= str.length - dLen) {
      if (str[idx] === '\\' && idx + 1 < str.length) {
        idx += 2;
        continue;
      }
      if (str.slice(idx, idx + dLen) === delim) {
        var inner = str.slice(fromIndex, idx);
        if (
          inner.length > 0 &&
          !/^\s/.test(inner) &&
          !/\s$/.test(inner) &&
          inner.indexOf('\n') === -1
        ) {
          var afterCh = idx + dLen < str.length ? str[idx + dLen] : '';
          if (isUnderscore && afterCh && /[A-Za-z0-9]/.test(afterCh)) {
            idx++;
            continue;
          }
          // Avoid matching inside a longer run of the same delimiter
          if (dLen === 1 && (str[idx + 1] === delim[0] || (idx > fromIndex && str[idx - 1] === delim[0]))) {
            idx++;
            continue;
          }
          return idx;
        }
      }
      idx++;
    }
    return -1;
  }

  function parseMarkdownInline(text, knownTagPaths, options) {
    var str = typeof text === 'string' ? text : '';
    var parseTags = !options || options.parseTags !== false;
    var rawTokens = [];
    var i = 0;

    while (i < str.length) {
      var ch = str[i];

      if (ch === '\n') {
        rawTokens.push({ type: 'break' });
        i++;
        continue;
      }

      // Escaped ASCII punctuation
      if (ch === '\\' && i + 1 < str.length && /[\\`*_{}[\]()#+\-.!~>]/.test(str[i + 1])) {
        pushMergedTextToken(rawTokens, str[i + 1]);
        i += 2;
        continue;
      }

      // Inline code span
      if (ch === '`') {
        var tickCount = 0;
        while (i + tickCount < str.length && str[i + tickCount] === '`') {
          tickCount++;
        }
        var search = i + tickCount;
        var closeStart = -1;
        while (search < str.length) {
          if (str[search] === '`') {
            var runLen = 0;
            while (search + runLen < str.length && str[search + runLen] === '`') {
              runLen++;
            }
            if (runLen === tickCount) {
              closeStart = search;
              break;
            }
            search += runLen;
          } else {
            search++;
          }
        }
        if (closeStart !== -1) {
          var codeVal = str.slice(i + tickCount, closeStart);
          if (codeVal.length >= 2 && codeVal[0] === ' ' && codeVal[codeVal.length - 1] === ' ' && codeVal.trim().length > 0) {
            codeVal = codeVal.slice(1, -1);
          }
          rawTokens.push({ type: 'code', value: codeVal });
          i = closeStart + tickCount;
          continue;
        }
        pushMergedTextToken(rawTokens, str.slice(i, i + tickCount));
        i += tickCount;
        continue;
      }

      // Markdown link: [label](url)
      if (ch === '[') {
        var labelEnd = -1;
        var bracketDepth = 1;
        var scan = i + 1;
        while (scan < str.length) {
          if (str[scan] === '\\' && scan + 1 < str.length) {
            scan += 2;
            continue;
          }
          if (str[scan] === '\n') break;
          if (str[scan] === '[') bracketDepth++;
          else if (str[scan] === ']') {
            bracketDepth--;
            if (bracketDepth === 0) {
              labelEnd = scan;
              break;
            }
          }
          scan++;
        }
        if (labelEnd !== -1 && str[labelEnd + 1] === '(') {
          var parenDepth = 1;
          var urlScan = labelEnd + 2;
          var urlEnd = -1;
          while (urlScan < str.length) {
            if (str[urlScan] === '\n') break;
            if (str[urlScan] === '(') parenDepth++;
            else if (str[urlScan] === ')') {
              parenDepth--;
              if (parenDepth === 0) {
                urlEnd = urlScan;
                break;
              }
            }
            urlScan++;
          }
          if (urlEnd !== -1) {
            var linkLabel = str.slice(i + 1, labelEnd);
            var rawHref = str.slice(labelEnd + 2, urlEnd);
            var safeHref = sanitizeMarkdownUrl(rawHref);
            if (linkLabel.length > 0 && safeHref) {
              rawTokens.push({
                type: 'link',
                href: safeHref,
                text: linkLabel,
                children: parseMarkdownInline(linkLabel, knownTagPaths, { parseTags: false })
              });
              i = urlEnd + 1;
              continue;
            }
          }
        }
      }

      // Strikethrough ~~text~~
      if (ch === '~' && str[i + 1] === '~') {
        var delEnd = findClosingDelimiter(str, i + 2, '~~', false);
        if (delEnd !== -1) {
          rawTokens.push({
            type: 'del',
            children: parseMarkdownInline(str.slice(i + 2, delEnd), knownTagPaths, options)
          });
          i = delEnd + 2;
          continue;
        }
      }

      // Bold + Italic ***text*** or ___text___
      if ((ch === '*' || ch === '_') && str.slice(i, i + 3) === ch + ch + ch) {
        var isUnder3 = ch === '_';
        var prevOk3 = !isUnder3 || i === 0 || !/[A-Za-z0-9]/.test(str[i - 1]);
        if (prevOk3) {
          var end3 = findClosingDelimiter(str, i + 3, ch + ch + ch, isUnder3);
          if (end3 !== -1) {
            rawTokens.push({
              type: 'strong',
              children: [
                {
                  type: 'em',
                  children: parseMarkdownInline(str.slice(i + 3, end3), knownTagPaths, options)
                }
              ]
            });
            i = end3 + 3;
            continue;
          }
        }
      }

      // Bold **text** or __text__
      if ((ch === '*' || ch === '_') && str.slice(i, i + 2) === ch + ch) {
        var isUnder2 = ch === '_';
        var prevOk2 = !isUnder2 || i === 0 || !/[A-Za-z0-9]/.test(str[i - 1]);
        if (prevOk2) {
          var end2 = findClosingDelimiter(str, i + 2, ch + ch, isUnder2);
          if (end2 !== -1) {
            rawTokens.push({
              type: 'strong',
              children: parseMarkdownInline(str.slice(i + 2, end2), knownTagPaths, options)
            });
            i = end2 + 2;
            continue;
          }
        }
      }

      // Italic *text* or _text_
      if (ch === '*' || ch === '_') {
        var isUnder1 = ch === '_';
        var prevOk1 = !isUnder1 || i === 0 || !/[A-Za-z0-9]/.test(str[i - 1]);
        if (prevOk1 && str[i + 1] !== ch) {
          var end1 = findClosingDelimiter(str, i + 1, ch, isUnder1);
          if (end1 !== -1) {
            rawTokens.push({
              type: 'em',
              children: parseMarkdownInline(str.slice(i + 1, end1), knownTagPaths, options)
            });
            i = end1 + 1;
            continue;
          }
        }
      }

      pushMergedTextToken(rawTokens, ch);
      i++;
    }

    if (!parseTags) {
      return rawTokens;
    }

    var finalTokens = [];
    for (var t = 0; t < rawTokens.length; t++) {
      var tok = rawTokens[t];
      if (tok.type === 'text') {
        var split = tokenizePlainTextWithTags(tok.value, knownTagPaths, true);
        for (var s = 0; s < split.length; s++) {
          finalTokens.push(split[s]);
        }
      } else {
        finalTokens.push(tok);
      }
    }
    return finalTokens;
  }

  function parseListMarker(line) {
    var ulMatch = /^([ ]*)([-*+])\s+(.*)$/.exec(line);
    if (ulMatch) {
      var ulRest = ulMatch[3];
      var ulTask = /^\[([ xX])\](?:\s+(.*))?$/.exec(ulRest);
      return {
        indent: ulMatch[1].length,
        ordered: false,
        start: 1,
        checked: ulTask ? ulTask[1].toLowerCase() === 'x' : null,
        text: ulTask ? (ulTask[2] || '') : ulRest
      };
    }
    var olMatch = /^([ ]*)(\d+)\.\s+(.*)$/.exec(line);
    if (olMatch) {
      var olRest = olMatch[3];
      var olTask = /^\[([ xX])\](?:\s+(.*))?$/.exec(olRest);
      return {
        indent: olMatch[1].length,
        ordered: true,
        start: parseInt(olMatch[2], 10) || 1,
        checked: olTask ? olTask[1].toLowerCase() === 'x' : null,
        text: olTask ? (olTask[2] || '') : olRest
      };
    }
    return null;
  }

  function isMarkdownBlockStarter(line) {
    return (
      /^\s{0,3}(`{3,}|~{3,})/.test(line) ||
      /^\s{0,3}(#{1,6})\s+/.test(line) ||
      /^\s{0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line) ||
      /^\s{0,3}>/.test(line) ||
      parseListMarker(line) !== null
    );
  }

  function parseMarkdownBlocks(markdown) {
    if (typeof markdown !== 'string' || !markdown) {
      return [];
    }
    var normalized = markdown.replace(/\r\n?/g, '\n');
    var lines = normalized.split('\n');
    var blocks = [];
    var i = 0;

    while (i < lines.length) {
      var line = lines[i];

      if (/^\s*$/.test(line)) {
        i++;
        continue;
      }

      // 1. Fenced code block
      var fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceMatch) {
        var fenceChar = fenceMatch[1][0];
        var fenceLen = fenceMatch[1].length;
        var lang = fenceMatch[2].trim();
        var codeLines = [];
        i++;
        while (i < lines.length) {
          var closeFence = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(lines[i]);
          if (closeFence && closeFence[1][0] === fenceChar && closeFence[1].length >= fenceLen) {
            i++;
            break;
          }
          codeLines.push(lines[i]);
          i++;
        }
        blocks.push({
          type: 'code_block',
          lang: lang,
          code: codeLines.join('\n')
        });
        continue;
      }

      // 2. Horizontal rule (check before unordered list so --- or * * * becomes hr)
      if (/^\s{0,3}(?:(\*\s*){3,}|(-\s*){3,}|(_\s*){3,})$/.test(line)) {
        blocks.push({ type: 'hr' });
        i++;
        continue;
      }

      // 3. Heading
      var headingMatch = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
      if (headingMatch) {
        blocks.push({
          type: 'heading',
          level: headingMatch[1].length,
          text: headingMatch[2].replace(/\s+#+\s*$/, '').trim()
        });
        i++;
        continue;
      }

      // 4. Blockquote
      if (/^\s{0,3}>/.test(line)) {
        var quoteLines = [];
        while (i < lines.length) {
          var qm = /^\s{0,3}>\s?(.*)$/.exec(lines[i]);
          if (qm) {
            quoteLines.push(qm[1]);
            i++;
          } else if (!/^\s*$/.test(lines[i]) && !isMarkdownBlockStarter(lines[i]) && quoteLines.length > 0 && !/^\s*$/.test(quoteLines[quoteLines.length - 1])) {
            quoteLines.push(lines[i]);
            i++;
          } else {
            break;
          }
        }
        blocks.push({
          type: 'blockquote',
          blocks: parseMarkdownBlocks(quoteLines.join('\n'))
        });
        continue;
      }

      // 5. List (unordered, ordered, task list, nested)
      var firstMarker = parseListMarker(line);
      if (firstMarker) {
        var rootList = {
          type: 'list',
          ordered: firstMarker.ordered,
          start: firstMarker.start,
          items: []
        };
        var firstItem = {
          checked: firstMarker.checked,
          text: firstMarker.text,
          children: []
        };
        rootList.items.push(firstItem);
        var stack = [{ indent: firstMarker.indent, list: rootList, lastItem: firstItem }];
        i++;

        while (i < lines.length) {
          var cur = lines[i];
          if (/^\s*$/.test(cur)) {
            // Look ahead to see if another item at root indent follows
            var peek = i + 1;
            while (peek < lines.length && /^\s*$/.test(lines[peek])) peek++;
            if (peek < lines.length) {
              var nextMarker = parseListMarker(lines[peek]);
              if (nextMarker && nextMarker.indent >= stack[0].indent && nextMarker.ordered === stack[0].list.ordered) {
                i = peek;
                continue;
              }
            }
            break;
          }

          var marker = parseListMarker(cur);
          if (marker) {
            var top = stack[stack.length - 1];
            if (marker.indent > top.indent && top.lastItem) {
              var childList = {
                type: 'list',
                ordered: marker.ordered,
                start: marker.start,
                items: []
              };
              var childItem = {
                checked: marker.checked,
                text: marker.text,
                children: []
              };
              childList.items.push(childItem);
              top.lastItem.children.push(childList);
              stack.push({ indent: marker.indent, list: childList, lastItem: childItem });
              i++;
              continue;
            }

            while (stack.length > 1 && marker.indent < stack[stack.length - 1].indent) {
              stack.pop();
            }
            top = stack[stack.length - 1];
            if (marker.ordered !== top.list.ordered && stack.length === 1) {
              break;
            }
            if (marker.ordered !== top.list.ordered && stack.length > 1) {
              stack.pop();
              var parentTop = stack[stack.length - 1];
              var siblingList = {
                type: 'list',
                ordered: marker.ordered,
                start: marker.start,
                items: []
              };
              var siblingItem = {
                checked: marker.checked,
                text: marker.text,
                children: []
              };
              siblingList.items.push(siblingItem);
              parentTop.lastItem.children.push(siblingList);
              stack.push({ indent: marker.indent, list: siblingList, lastItem: siblingItem });
              i++;
              continue;
            }

            var nextItem = {
              checked: marker.checked,
              text: marker.text,
              children: []
            };
            top.list.items.push(nextItem);
            top.lastItem = nextItem;
            i++;
            continue;
          }

          // Indented continuation line for current list item
          var indentMatch = /^([ ]+)(.*)$/.exec(cur);
          var curTop = stack[stack.length - 1];
          if (indentMatch && indentMatch[1].length >= curTop.indent + 2 && !isMarkdownBlockStarter(cur.trim()) && curTop.lastItem) {
            curTop.lastItem.text = curTop.lastItem.text
              ? curTop.lastItem.text + '\n' + cur.slice(Math.min(indentMatch[1].length, curTop.indent + 2))
              : cur.trim();
            i++;
            continue;
          }
          break;
        }

        blocks.push(rootList);
        continue;
      }

      // 6. Paragraph
      var paraLines = [line];
      i++;
      while (i < lines.length && !/^\s*$/.test(lines[i]) && !isMarkdownBlockStarter(lines[i])) {
        paraLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: 'paragraph',
        text: paraLines.join('\n')
      });
    }

    return blocks;
  }

  function toggleMarkdownTaskAtIndex(markdown, targetIndex) {
    if (typeof markdown !== 'string' || !Number.isInteger(targetIndex) || targetIndex < 0) {
      return markdown;
    }
    var lines = markdown.replace(/\r\n?/g, '\n').split('\n');
    var inFence = false;
    var fenceChar = '';
    var fenceLen = 0;
    var taskCount = 0;

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        var ch = fenceMatch[1][0];
        var len = fenceMatch[1].length;
        if (!inFence) {
          inFence = true;
          fenceChar = ch;
          fenceLen = len;
        } else if (ch === fenceChar && len >= fenceLen && /^\s{0,3}(`{3,}|~{3,})\s*$/.test(line)) {
          inFence = false;
        }
        continue;
      }
      if (inFence) continue;

      var taskMatch = /^([ ]*(?:[-*+]|\d+\.)\s+\[)([ xX])(\](?:\s.*|$))/.exec(line);
      if (taskMatch) {
        if (taskCount === targetIndex) {
          var nextMark = taskMatch[2].toLowerCase() === 'x' ? ' ' : 'x';
          lines[i] = taskMatch[1] + nextMark + taskMatch[3];
          return lines.join('\n');
        }
        taskCount++;
      }
    }
    return markdown;
  }

  function detectLiveBlockTrigger(textBeforeCaret, triggerKey) {
    if (typeof textBeforeCaret !== 'string') return null;
    var clean = textBeforeCaret.replace(/\u00A0/g, ' ');
    if (triggerKey === ' ') {
      var h = /^(#{1,6}) /.exec(clean);
      if (h) return { type: 'heading', level: h[1].length, prefixLength: h[0].length };

      var fullTask = /^(?:[-*+]|\d+\.) \[([ xX])\] /.exec(clean);
      if (fullTask) {
        return {
          type: 'task',
          checked: fullTask[1].toLowerCase() === 'x',
          prefixLength: fullTask[0].length
        };
      }

      var bareTask = /^\[([ xX])\] /.exec(clean);
      if (bareTask) {
        return {
          type: 'task',
          checked: bareTask[1].toLowerCase() === 'x',
          prefixLength: bareTask[0].length
        };
      }

      var ul = /^[-*+] /.exec(clean);
      if (ul) return { type: 'ul', prefixLength: ul[0].length };

      var ol = /^(\d+)\. /.exec(clean);
      if (ol) return { type: 'ol', start: parseInt(ol[1], 10) || 1, prefixLength: ol[0].length };

      var bq = /^> /.exec(clean);
      if (bq) return { type: 'blockquote', prefixLength: bq[0].length };

      var fenceSpace = /^```([A-Za-z0-9_+-]*) /.exec(clean);
      if (fenceSpace) {
        return { type: 'code_block', lang: fenceSpace[1] || '', prefixLength: fenceSpace[0].length };
      }

      var hrSpace = /^(?:-{3,}|\*{3,}|_{3,}) /.exec(clean);
      if (hrSpace) return { type: 'hr', prefixLength: hrSpace[0].length };
    } else if (triggerKey === 'Enter') {
      var fenceEnter = /^```([A-Za-z0-9_+-]*)$/.exec(clean);
      if (fenceEnter) {
        return { type: 'code_block', lang: fenceEnter[1] || '', prefixLength: fenceEnter[0].length };
      }
      var hrEnter = /^(?:-{3,}|\*{3,}|_{3,})$/.exec(clean);
      if (hrEnter) return { type: 'hr', prefixLength: hrEnter[0].length };
    }
    return null;
  }

  function detectLiveInlineTrigger(textBeforeCaret) {
    if (typeof textBeforeCaret !== 'string' || !textBeforeCaret) return null;
    var clean = textBeforeCaret.replace(/\u00A0/g, ' ');

    // 1. Inline code `...`
    var codeMatch = /(^|[^`])`([^`\n]+)`$/.exec(clean);
    if (codeMatch) {
      return {
        type: 'code',
        start: codeMatch.index + codeMatch[1].length,
        end: clean.length,
        text: codeMatch[2]
      };
    }

    // 2. Link [text](url)
    var linkMatch = /\[([^\]\n]+)\]\(([^)\s\n]+)\)$/.exec(clean);
    if (linkMatch) {
      var safeHref = sanitizeMarkdownUrl(linkMatch[2]);
      if (safeHref) {
        return {
          type: 'link',
          start: linkMatch.index,
          end: clean.length,
          text: linkMatch[1],
          href: safeHref
        };
      }
    }

    // 3. Bold + Italic ***...*** or ___...___
    var biStar = /\*\*\*([^\s*\n](?:[^*\n]*[^\s*\n])?)\*\*\*$/.exec(clean);
    if (biStar) {
      return {
        type: 'strong_em',
        start: biStar.index,
        end: clean.length,
        text: biStar[1]
      };
    }
    var biUnder = /(^|[^A-Za-z0-9_])___([^\s_\n](?:[^_\n]*[^\s_\n])?)___$/.exec(clean);
    if (biUnder) {
      return {
        type: 'strong_em',
        start: biUnder.index + biUnder[1].length,
        end: clean.length,
        text: biUnder[2]
      };
    }

    // 4. Bold **...** or __...__
    var bStar = /(^|[^*])\*\*([^\s*\n](?:[^*\n]*[^\s*\n])?)\*\*$/.exec(clean);
    if (bStar) {
      return {
        type: 'strong',
        start: bStar.index + bStar[1].length,
        end: clean.length,
        text: bStar[2]
      };
    }
    var bUnder = /(^|[^A-Za-z0-9_])__([^\s_\n](?:[^_\n]*[^\s_\n])?)__$/.exec(clean);
    if (bUnder) {
      return {
        type: 'strong',
        start: bUnder.index + bUnder[1].length,
        end: clean.length,
        text: bUnder[2]
      };
    }

    // 5. Italic *...* or _..._
    var iStar = /(^|[^*])\*([^\s*\n](?:[^*\n]*[^\s*\n])?)\*$/.exec(clean);
    if (iStar) {
      return {
        type: 'em',
        start: iStar.index + iStar[1].length,
        end: clean.length,
        text: iStar[2]
      };
    }
    var iUnder = /(^|[^A-Za-z0-9_])_([^\s_\n](?:[^_\n]*[^\s_\n])?)_$/.exec(clean);
    if (iUnder) {
      return {
        type: 'em',
        start: iUnder.index + iUnder[1].length,
        end: clean.length,
        text: iUnder[2]
      };
    }

    // 6. Strikethrough ~~...~~
    var delMatch = /~~([^\s~\n](?:[^~\n]*[^\s~\n])?)~~$/.exec(clean);
    if (delMatch) {
      return {
        type: 'del',
        start: delMatch.index,
        end: clean.length,
        text: delMatch[1]
      };
    }

    return null;
  }

  function inlineTokensToPlainText(tokens) {
    var out = '';
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.type === 'text' || tok.type === 'code') {
        out += tok.value;
      } else if (tok.type === 'tag') {
        out += tok.raw;
      } else if (tok.type === 'break') {
        out += ' ';
      } else if (tok.children) {
        out += inlineTokensToPlainText(tok.children);
      }
    }
    return out;
  }

  function blocksToPlainText(blocks) {
    var parts = [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.type === 'heading' || b.type === 'paragraph') {
        parts.push(inlineTokensToPlainText(parseMarkdownInline(b.text, [], { parseTags: false })));
      } else if (b.type === 'code_block') {
        parts.push(b.code);
      } else if (b.type === 'blockquote') {
        parts.push(blocksToPlainText(b.blocks));
      } else if (b.type === 'list') {
        for (var j = 0; j < b.items.length; j++) {
          var itemText = inlineTokensToPlainText(parseMarkdownInline(b.items[j].text, [], { parseTags: false }));
          if (b.items[j].checked === true) itemText = '[x] ' + itemText;
          else if (b.items[j].checked === false) itemText = '[ ] ' + itemText;
          if (itemText) parts.push(itemText);
          if (b.items[j].children && b.items[j].children.length) {
            parts.push(blocksToPlainText(b.items[j].children));
          }
        }
      }
    }
    return parts.filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
  }

  function markdownToPlainText(markdown) {
    if (typeof markdown !== 'string' || !markdown.trim()) return '';
    return blocksToPlainText(parseMarkdownBlocks(markdown));
  }

  /**
   * Build the lowercased search haystack string for a single snippet.
   */
  function buildSnippetSearchHaystack(snippet) {
    if (!snippet) return '';
    var tags = Array.isArray(snippet.tags) ? snippet.tags : [];
    var tagParts = [];
    for (var i = 0; i < tags.length; i++) {
      var t = tags[i];
      tagParts.push('#' + t + ' ' + t);
    }
    return [snippet.body || '', snippet.title || '', tagParts.join(' ')]
      .join(' ')
      .toLowerCase();
  }

  /**
   * Retrieve or compute the cached lowercased search haystack for a snippet.
   */
  function getCachedSearchHaystack(snippet, cache) {
    if (!snippet) return '';
    if (!cache || typeof cache.get !== 'function' || typeof cache.set !== 'function') {
      return buildSnippetSearchHaystack(snippet);
    }
    var body = snippet.body || '';
    var title = snippet.title || '';
    var tags = Array.isArray(snippet.tags) ? snippet.tags : null;
    var cached = cache.get(snippet);
    if (
      cached &&
      cached.body === body &&
      cached.title === title &&
      cached.tags === tags
    ) {
      return cached.haystack;
    }
    var haystack = buildSnippetSearchHaystack(snippet);
    cache.set(snippet, {
      body: body,
      title: title,
      tags: tags,
      haystack: haystack
    });
    return haystack;
  }

  /**
   * Build pre-indexed snippet buckets (untagged, per-tag/ancestor, and task lists).
   */
  function buildSnippetBuckets(snippets) {
    var list = Array.isArray(snippets) ? snippets : [];
    var untagged = [];
    var byTag = typeof Map === 'function' ? new Map() : null;
    var byTagFallback = byTag ? null : Object.create(null);
    var tasks = [];
    var tasksOpen = [];
    var tasksCompleted = [];
    var tasksCancelled = [];
    var tasksWontDo = [];

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      if (!snippet) continue;

      var tags = Array.isArray(snippet.tags) ? snippet.tags : [];
      if (tags.length === 0) {
        untagged.push(snippet);
      } else {
        var seenKeys = Object.create(null);
        for (var t = 0; t < tags.length; t++) {
          var lower = String(tags[t]).toLowerCase();
          if (!lower) continue;
          var parts = lower.split('/');
          var acc = '';
          for (var p = 0; p < parts.length; p++) {
            var seg = parts[p];
            if (!seg && p === 0 && parts.length === 1) continue;
            acc = acc ? acc + '/' + seg : seg;
            if (!acc || seenKeys[acc]) continue;
            seenKeys[acc] = true;
            if (byTag) {
              var bucket = byTag.get(acc);
              if (!bucket) {
                bucket = [];
                byTag.set(acc, bucket);
              }
              bucket.push(snippet);
            } else {
              if (!byTagFallback[acc]) {
                byTagFallback[acc] = [];
              }
              byTagFallback[acc].push(snippet);
            }
          }
        }
      }

      if (snippet.isTask && snippet.task) {
        tasks.push(snippet);
        var status = normalizeTaskStatus(snippet.task.status);
        if (status === 'completed') {
          tasksCompleted.push(snippet);
        } else if (status === 'cancelled') {
          tasksCancelled.push(snippet);
        } else if (status === 'wont_do') {
          tasksWontDo.push(snippet);
        } else {
          tasksOpen.push(snippet);
        }
      }
    }

    return {
      untagged: untagged,
      byTag: byTag,
      byTagFallback: byTagFallback,
      tasks: tasks,
      tasksOpen: tasksOpen,
      tasksCompleted: tasksCompleted,
      tasksCancelled: tasksCancelled,
      tasksWontDo: tasksWontDo
    };
  }

  /**
   * Filter snippets using pre-indexed buckets and cached search haystacks.
   */
  function filterSnippetsWithIndex(snippets, buckets, options, searchCache) {
    var list = Array.isArray(snippets) ? snippets : [];
    var idx = buckets || buildSnippetBuckets(list);
    var opts = options || {};
    var filterType = opts.filterType || 'all';
    var tagKey = typeof opts.tagKey === 'string' ? opts.tagKey.toLowerCase() : '';
    var priorityTargets = normalizePriorityFilter(opts.priorityFilter);
    var query = typeof opts.searchQuery === 'string' ? opts.searchQuery.trim().toLowerCase() : '';
    var cleanQuery = query && query.charAt(0) === '#' ? query.slice(1) : query;
    var nowMs = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();

    var candidates;
    var checkBucket = null;

    if (filterType === 'untagged') {
      candidates = idx.untagged;
    } else if (filterType === 'tag') {
      if (tagKey) {
        if (idx.byTag) {
          candidates = idx.byTag.get(tagKey) || [];
        } else if (idx.byTagFallback) {
          candidates = idx.byTagFallback[tagKey] || [];
        } else {
          candidates = [];
        }
      } else {
        candidates = list;
      }
    } else if (filterType === 'tasks-all') {
      candidates = idx.tasks;
    } else if (filterType === 'tasks-today') {
      candidates = idx.tasksOpen;
      checkBucket = 'today';
    } else if (filterType === 'tasks-upcoming') {
      candidates = idx.tasksOpen;
      checkBucket = 'upcoming';
    } else if (filterType === 'tasks-completed') {
      candidates = idx.tasksCompleted;
    } else if (filterType === 'tasks-cancelled') {
      candidates = idx.tasksCancelled;
    } else if (filterType === 'tasks-wont-do') {
      candidates = idx.tasksWontDo;
    } else {
      candidates = list;
    }

    if (!checkBucket && priorityTargets.length === 0 && !query) {
      return candidates.slice();
    }

    var result = [];
    for (var i = 0; i < candidates.length; i++) {
      var snippet = candidates[i];
      if (!snippet) continue;

      if (checkBucket === 'today') {
        var todayBucket = getTaskDueBucket(snippet.task, nowMs);
        if (todayBucket !== 'overdue' && todayBucket !== 'today') {
          continue;
        }
      } else if (checkBucket === 'upcoming') {
        var upBucket = getTaskDueBucket(snippet.task, nowMs);
        if (upBucket !== 'tomorrow' && upBucket !== 'upcoming') {
          continue;
        }
      }

      if (priorityTargets.length > 0 && !snippetMatchesPriority(snippet, priorityTargets)) {
        continue;
      }

      if (query) {
        var haystack = getCachedSearchHaystack(snippet, searchCache);
        if (haystack.indexOf(query) === -1 && (!cleanQuery || haystack.indexOf(cleanQuery) === -1)) {
          continue;
        }
      }

      result.push(snippet);
    }

    return result;
  }

  /**
   * Create a data-revision-keyed cache for buildTagTree and collectAllTagPaths.
   */
  function createTagTreeCache() {
    var cachedTreeVersion = -1;
    var cachedTree = null;
    var cachedPathsVersion = -1;
    var cachedPaths = null;

    return {
      getTree: function (version, snippets, customTags) {
        if (cachedTree && cachedTreeVersion === version) {
          return cachedTree;
        }
        cachedTree = buildTagTree(snippets, customTags);
        cachedTreeVersion = version;
        return cachedTree;
      },
      getKnownPaths: function (version, snippets, customTags) {
        if (cachedPaths && cachedPathsVersion === version) {
          return cachedPaths;
        }
        var tree = this.getTree(version, snippets, customTags);
        cachedPaths = collectAllTagPaths(tree);
        cachedPathsVersion = version;
        return cachedPaths;
      }
    };
  }

  /**
   * Compute incremental snippet changes and order diff against the last persisted snapshot.
   */
  function diffSnippetPersistenceState(
    snippets,
    prevOrder,
    prevRefs,
    explicitChangedIds,
    explicitRemovedIds
  ) {
    var list = Array.isArray(snippets) ? snippets : [];
    var oldOrder = Array.isArray(prevOrder) ? prevOrder : [];
    var hasPrevRefs = Boolean(prevRefs && typeof prevRefs.get === 'function');

    var explicitChangedSet = Object.create(null);
    if (Array.isArray(explicitChangedIds)) {
      for (var c = 0; c < explicitChangedIds.length; c++) {
        if (explicitChangedIds[c]) {
          explicitChangedSet[String(explicitChangedIds[c])] = true;
        }
      }
    }

    var orderedIds = [];
    var currentById = Object.create(null);
    var nextRefs = typeof Map === 'function' ? new Map() : null;
    var changedSnippets = [];

    for (var i = 0; i < list.length; i++) {
      var snippet = list[i];
      if (!snippet || !snippet.id) continue;
      var id = String(snippet.id);
      orderedIds.push(id);
      currentById[id] = snippet;
      if (nextRefs) {
        nextRefs.set(id, snippet);
      }
      var isExplicit = Boolean(explicitChangedSet[id]);
      var prevRef = hasPrevRefs ? prevRefs.get(id) : undefined;
      if (isExplicit || prevRef !== snippet) {
        changedSnippets.push(snippet);
      }
    }

    var orderChanged = orderedIds.length !== oldOrder.length;
    if (!orderChanged) {
      for (var j = 0; j < orderedIds.length; j++) {
        if (orderedIds[j] !== oldOrder[j]) {
          orderChanged = true;
          break;
        }
      }
    }

    var removedSeen = Object.create(null);
    var removedIds = [];
    for (var k = 0; k < oldOrder.length; k++) {
      var oldId = String(oldOrder[k]);
      if (!currentById[oldId] && !removedSeen[oldId]) {
        removedSeen[oldId] = true;
        removedIds.push(oldId);
      }
    }
    if (Array.isArray(explicitRemovedIds)) {
      for (var r = 0; r < explicitRemovedIds.length; r++) {
        var remId = explicitRemovedIds[r] ? String(explicitRemovedIds[r]) : '';
        if (remId && !currentById[remId] && !removedSeen[remId]) {
          removedSeen[remId] = true;
          removedIds.push(remId);
        }
      }
    }

    return {
      orderedIds: orderedIds,
      orderChanged: orderChanged,
      changedSnippets: changedSnippets,
      removedIds: removedIds,
      nextRefs: nextRefs
    };
  }

  var coreApi = {
    APP_VERSION: APP_VERSION,
    generateId: generateId,
    parseHeader: parseHeader,
    parseInlineTags: parseInlineTags,
    extractSnippetMeta: extractSnippetMeta,
    snippetMatchesTag: snippetMatchesTag,
    applyInheritedTag: applyInheritedTag,
    buildTagTree: buildTagTree,
    collectAllTagPaths: collectAllTagPaths,
    normalizeTagPath: normalizeTagPath,
    parseTagInputList: parseTagInputList,
    addTagsToSnippet: addTagsToSnippet,
    removeTagFromSnippet: removeTagFromSnippet,
    renameTagInSnippet: renameTagInSnippet,
    renameTagInSnippets: renameTagInSnippets,
    deleteTagFromSnippets: deleteTagFromSnippets,
    normalizeCustomTagsList: normalizeCustomTagsList,
    addCustomTags: addCustomTags,
    renameTagInCustomTags: renameTagInCustomTags,
    deleteTagFromCustomTags: deleteTagFromCustomTags,
    getLocalDayStart: getLocalDayStart,
    getLocalDayKey: getLocalDayKey,
    normalizeManualTimestamp: normalizeManualTimestamp,
    getSnippetTimestampSource: getSnippetTimestampSource,
    getSnippetTimestamp: getSnippetTimestamp,
    hasManualTimestamp: hasManualTimestamp,
    hasUpdatedTimestamp: hasUpdatedTimestamp,
    resolveManualTimestampEdit: resolveManualTimestampEdit,
    applySnippetTimestampEdit: applySnippetTimestampEdit,
    collectDaySnippetCounts: collectDaySnippetCounts,
    collectMonthSnippetCounts: collectMonthSnippetCounts,
    collectYearSnippetCounts: collectYearSnippetCounts,
    buildCalendarMonthGrid: buildCalendarMonthGrid,
    buildCalendarYearRange: buildCalendarYearRange,
    resolveTimeSortOrder: resolveTimeSortOrder,
    formatElapsedGap: formatElapsedGap,
    groupByDynamicTimeline: groupByDynamicTimeline,
    getAvailableDayKeys: getAvailableDayKeys,
    resolveDefaultDayKey: resolveDefaultDayKey,
    getAdjacentDayKey: getAdjacentDayKey,
    filterSnippetsByDayKey: filterSnippetsByDayKey,
    resolveDayArrowNavigation: resolveDayArrowNavigation,
    resolveVisibleDayKey: resolveVisibleDayKey,
    DEFAULT_DAY_PAGE_SIZE: DEFAULT_DAY_PAGE_SIZE,
    INITIAL_MIN_SNIPPETS: INITIAL_MIN_SNIPPETS,
    computeDayWindowSlice: computeDayWindowSlice,
    findDayKeyForSnippetId: findDayKeyForSnippetId,
    formatUtcOffset: formatUtcOffset,
    formatTimezoneParts: formatTimezoneParts,
    getLocalTimezoneInfo: getLocalTimezoneInfo,
    parseLocalDateKey: parseLocalDateKey,
    formatLocalDateKey: formatLocalDateKey,
    parseLocalTime: parseLocalTime,
    parseLocalDateTime: parseLocalDateTime,
    formatLocalDateTimeInput: formatLocalDateTimeInput,
    addCalendarInterval: addCalendarInterval,
    getTaskDueTimestamp: getTaskDueTimestamp,
    computeReminderTimestamp: computeReminderTimestamp,
    normalizeTaskStatus: normalizeTaskStatus,
    isTaskClosedStatus: isTaskClosedStatus,
    normalizeTask: normalizeTask,
    normalizePriorityFilter: normalizePriorityFilter,
    snippetMatchesPriority: snippetMatchesPriority,
    computeNextRecurrence: computeNextRecurrence,
    setTaskStatusState: setTaskStatusState,
    completeTaskState: completeTaskState,
    getTaskDueBucket: getTaskDueBucket,
    formatRecurrenceSummary: formatRecurrenceSummary,
    formatClockTime: formatClockTime,
    formatShortDateTime: formatShortDateTime,
    formatClosedTaskStatusBadge: formatClosedTaskStatusBadge,
    groupTasksByDueTimeline: groupTasksByDueTimeline,
    COLOR_PALETTES: COLOR_PALETTES,
    resolveColorPalette: resolveColorPalette,
    normalizeThemePref: normalizeThemePref,
    resolveEffectiveTheme: resolveEffectiveTheme,
    getNextThemePref: getNextThemePref,
    buildPaletteCssVariables: buildPaletteCssVariables,
    getContrastRatio: getContrastRatio,
    SIDEBAR_DEFAULT_WIDTH: SIDEBAR_DEFAULT_WIDTH,
    SIDEBAR_MIN_WIDTH: SIDEBAR_MIN_WIDTH,
    SIDEBAR_MAX_WIDTH: SIDEBAR_MAX_WIDTH,
    getMaxSidebarWidth: getMaxSidebarWidth,
    normalizeSidebarWidth: normalizeSidebarWidth,
    clampSidebarWidth: clampSidebarWidth,
    canScrollVertically: canScrollVertically,
    sanitizeMarkdownUrl: sanitizeMarkdownUrl,
    getMarkdownCodeRanges: getMarkdownCodeRanges,
    parseMarkdownInline: parseMarkdownInline,
    parseMarkdownBlocks: parseMarkdownBlocks,
    toggleMarkdownTaskAtIndex: toggleMarkdownTaskAtIndex,
    detectLiveBlockTrigger: detectLiveBlockTrigger,
    detectLiveInlineTrigger: detectLiveInlineTrigger,
    markdownToPlainText: markdownToPlainText,
    buildSnippetSearchHaystack: buildSnippetSearchHaystack,
    getCachedSearchHaystack: getCachedSearchHaystack,
    buildSnippetBuckets: buildSnippetBuckets,
    filterSnippetsWithIndex: filterSnippetsWithIndex,
    createTagTreeCache: createTagTreeCache,
    diffSnippetPersistenceState: diffSnippetPersistenceState
  };

  if (typeof globalThis !== 'undefined') {
    globalThis.NoetimeCore = coreApi;
    // Deprecated alias kept for scripts written before the rename.
    globalThis.NoteTimeCore = coreApi;
  }

  // Exit early in non-DOM environments (e.g. JavaScriptCore unit tests)
  // or on the landing page (which only consumes globalThis.NoetimeCore).
  if (
    typeof document === 'undefined' ||
    (document.documentElement &&
      document.documentElement.getAttribute('data-noetime-mode') === 'landing')
  ) {
    return;
  }

  var IS_DEMO_MODE =
    Boolean(document.documentElement) &&
    document.documentElement.getAttribute('data-noetime-mode') === 'demo';
  var DEMO_ID =
    IS_DEMO_MODE && document.documentElement.getAttribute('data-noetime-demo-id')
      ? String(document.documentElement.getAttribute('data-noetime-demo-id'))
          .trim()
          .replace(/[^a-zA-Z0-9_-]/g, '')
      : '';
  var DEMO_PREFIX = DEMO_ID ? 'noetime.demo.' + DEMO_ID : 'noetime.demo';
  var DEMO_BUNDLE_KEY = DEMO_PREFIX + '.bundleVersion';
  if (IS_DEMO_MODE) {
    STORAGE_KEY = DEMO_PREFIX + '.snippets.v1';
    PREFS_KEY = DEMO_PREFIX + '.prefs.v1';
    TAGS_KEY = DEMO_PREFIX + '.tags.v1';
  }
  var STORAGE_INDEX_KEY = STORAGE_KEY + '.index';
  var STORAGE_ITEM_PREFIX = STORAGE_KEY + '.item.';
  var STORAGE_REV_KEY = STORAGE_KEY + '.rev';
  var IDB_NAME = IS_DEMO_MODE ? 'noetime.demo.' + (DEMO_ID || 'default') : 'noetime.db';
  var IDB_VERSION = 1;
  var IDB_SNIPPETS_STORE = 'snippets';
  var IDB_META_STORE = 'meta';

  // =========================================================================
  // Browser Storage & Preferences
  // =========================================================================

  var storageBootstrapState = {
    forceIdbSeed: false,
    demoClearIdb: false,
    demoBundleVersion: null,
    localStorageComplete: true
  };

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

  function safeStorageRemove(key) {
    try {
      window.localStorage.removeItem(key);
    } catch (_err) {
      /* ignore */
    }
  }

  // One-time full reset to wipe previously seeded demo data, snippets, and preferences.
  function resetStorageOnce() {
    if (safeStorageGet(RESET_KEY) === '1') return;
    RESET_KEYS_TO_CLEAR.forEach(safeStorageRemove);
    safeStorageSet(RESET_KEY, '1');
  }

  // Copy data saved under the old NoteTime keys to the new noetime keys,
  // then remove the old keys once the copy succeeded.
  function migrateLegacyStorageKeys() {
    Object.keys(LEGACY_STORAGE_KEYS).forEach(function (newKey) {
      var oldKey = LEGACY_STORAGE_KEYS[newKey];
      var oldValue = safeStorageGet(oldKey);
      if (oldValue === null) return;
      if (safeStorageGet(newKey) === null && !safeStorageSet(newKey, oldValue)) return;
      safeStorageRemove(oldKey);
    });
  }

  if (!IS_DEMO_MODE) {
    resetStorageOnce();
    migrateLegacyStorageKeys();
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

    var normalizedTask = s.isTask ? normalizeTask(s.task || {}) : null;
    var createdAt = Number(s.createdAt);
    var manual = normalizeManualTimestamp(s.manual);
    var legacyUpdatedAt = Number.isFinite(Number(s.updatedAt)) ? Number(s.updatedAt) : createdAt;
    var updated =
      s.updated !== undefined
        ? normalizeManualTimestamp(s.updated)
        : manual === null && Number.isFinite(legacyUpdatedAt) && legacyUpdatedAt > createdAt + 1000
          ? legacyUpdatedAt
          : null;
    var manualSetAt = normalizeManualTimestamp(s.manualSetAt);
    var explicitSource =
      (s.timestampSource === 'manual' && manual !== null) ||
      (s.timestampSource === 'updated' && updated !== null)
        ? s.timestampSource
        : null;
    var derivedSource = explicitSource;
    if (derivedSource === null) {
      var resolvedSource = getSnippetTimestampSource({
        createdAt: createdAt,
        manual: manual,
        updated: updated,
        manualSetAt: manualSetAt
      });
      derivedSource = resolvedSource === 'manual' || resolvedSource === 'updated' ? resolvedSource : null;
    }

    return {
      id: s.id ? String(s.id) : generateId(),
      createdAt: createdAt,
      manual: manual,
      updated: updated,
      timestampSource: derivedSource,
      manualSetAt: manualSetAt,
      updatedAt: updated !== null ? updated : legacyUpdatedAt,
      headerRaw: headerRaw,
      title: headerRaw.trim().length > 0 ? meta.title : typeof s.title === 'string' ? s.title : '',
      headerTags: headerTags,
      inlineTags: meta.inlineTags,
      tags: merged,
      body: s.body,
      isTask: Boolean(normalizedTask),
      task: normalizedTask
    };
  }

  function clearLocalStorageSnippetItems() {
    safeStorageRemove(STORAGE_KEY);
    safeStorageRemove(STORAGE_INDEX_KEY);
    safeStorageRemove(STORAGE_REV_KEY);
    try {
      for (var i = window.localStorage.length - 1; i >= 0; i--) {
        var key = window.localStorage.key(i);
        if (key && key.indexOf(STORAGE_ITEM_PREFIX) === 0) {
          window.localStorage.removeItem(key);
        }
      }
    } catch (_err) {
      /* ignore */
    }
  }

  function seedAllLocalStorageItems(snippets, rev) {
    var list = Array.isArray(snippets) ? snippets : [];
    var ids = [];
    for (var i = 0; i < list.length; i++) {
      var s = list[i];
      if (!s || !s.id) continue;
      ids.push(s.id);
      if (!safeStorageSet(STORAGE_ITEM_PREFIX + s.id, JSON.stringify(s))) {
        safeStorageRemove(STORAGE_INDEX_KEY);
        safeStorageRemove(STORAGE_REV_KEY);
        return false;
      }
    }
    if (!safeStorageSet(STORAGE_INDEX_KEY, JSON.stringify(ids))) {
      safeStorageRemove(STORAGE_REV_KEY);
      return false;
    }
    if (rev) {
      safeStorageSet(STORAGE_REV_KEY, rev);
    }
    return true;
  }

  function writeLocalStorageBatch(changedSnippets, removedIds, orderedIds, orderChanged, rev) {
    if (!storageBootstrapState.localStorageComplete) {
      // Previous write hit localStorage quota; clear stale rev so IDB stays authoritative.
      safeStorageRemove(STORAGE_REV_KEY);
      return false;
    }
    for (var r = 0; r < removedIds.length; r++) {
      safeStorageRemove(STORAGE_ITEM_PREFIX + removedIds[r]);
    }
    var ok = true;
    for (var c = 0; c < changedSnippets.length; c++) {
      var s = changedSnippets[c];
      if (!safeStorageSet(STORAGE_ITEM_PREFIX + s.id, JSON.stringify(s))) {
        ok = false;
        break;
      }
    }
    if (ok && orderChanged) {
      if (!safeStorageSet(STORAGE_INDEX_KEY, JSON.stringify(orderedIds))) {
        ok = false;
      }
    }
    if (ok && rev) {
      if (!safeStorageSet(STORAGE_REV_KEY, rev)) {
        ok = false;
      }
    }
    if (!ok) {
      storageBootstrapState.localStorageComplete = false;
      safeStorageRemove(STORAGE_REV_KEY);
    }
    return ok;
  }

  function loadSnippetsFromLocalStorage() {
    var indexRaw = safeStorageGet(STORAGE_INDEX_KEY);
    if (indexRaw !== null) {
      try {
        var ids = JSON.parse(indexRaw);
        if (!Array.isArray(ids)) {
          return { found: false, snippets: [] };
        }
        var loaded = [];
        for (var i = 0; i < ids.length; i++) {
          var id = ids[i];
          if (!id) continue;
          var itemRaw = safeStorageGet(STORAGE_ITEM_PREFIX + id);
          if (itemRaw === null) continue;
          try {
            var parsedItem = JSON.parse(itemRaw);
            if (
              parsedItem &&
              typeof parsedItem.body === 'string' &&
              Number.isFinite(Number(parsedItem.createdAt))
            ) {
              loaded.push(normalizeSnippetRecord(parsedItem));
            }
          } catch (_itemErr) {
            /* skip corrupt item */
          }
        }
        return { found: true, snippets: loaded };
      } catch (_err) {
        return { found: false, snippets: [] };
      }
    }

    var raw = safeStorageGet(STORAGE_KEY);
    if (raw === null) {
      return { found: false, snippets: [] };
    }
    try {
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        return { found: false, snippets: [] };
      }
      var migrated = parsed
        .filter(function (s) {
          return s && typeof s.body === 'string' && Number.isFinite(Number(s.createdAt));
        })
        .map(normalizeSnippetRecord);
      if (seedAllLocalStorageItems(migrated, null)) {
        safeStorageRemove(STORAGE_KEY);
      } else {
        storageBootstrapState.localStorageComplete = false;
      }
      return { found: true, snippets: migrated };
    } catch (_err) {
      return { found: false, snippets: [] };
    }
  }

  function loadSnippets() {
    if (IS_DEMO_MODE) {
      var bundle =
        typeof globalThis !== 'undefined' ? globalThis.NOETIME_DEMO_BUNDLE : null;
      if (!bundle || !Array.isArray(bundle.snippets)) {
        clearLocalStorageSnippetItems();
        safeStorageRemove(TAGS_KEY);
        safeStorageRemove(DEMO_BUNDLE_KEY);
        storageBootstrapState.demoClearIdb = true;
        return [];
      }
      var bundleVersion = String(bundle.version || '');
      storageBootstrapState.demoBundleVersion = bundleVersion;
      var storedVersion = safeStorageGet(DEMO_BUNDLE_KEY);
      var hasLocalData =
        safeStorageGet(STORAGE_INDEX_KEY) !== null || safeStorageGet(STORAGE_KEY) !== null;
      if (storedVersion !== bundleVersion) {
        clearLocalStorageSnippetItems();
        var seeded = bundle.snippets
          .filter(function (s) {
            return s && typeof s.body === 'string' && Number.isFinite(Number(s.createdAt));
          })
          .map(normalizeSnippetRecord);
        var seededTags = Array.isArray(bundle.tags)
          ? normalizeCustomTagsList(bundle.tags)
          : [];
        storageBootstrapState.localStorageComplete = seedAllLocalStorageItems(seeded, null);
        storageBootstrapState.forceIdbSeed = true;
        safeStorageSet(TAGS_KEY, JSON.stringify(seededTags));
        safeStorageSet(DEMO_BUNDLE_KEY, bundleVersion);
        return seeded;
      }
      if (!hasLocalData) {
        storageBootstrapState.localStorageComplete = false;
        return bundle.snippets
          .filter(function (s) {
            return s && typeof s.body === 'string' && Number.isFinite(Number(s.createdAt));
          })
          .map(normalizeSnippetRecord);
      }
    }
    return loadSnippetsFromLocalStorage().snippets;
  }

  function loadPrefs() {
    var defaults = {
      viewMode: 'timeline',
      sortOrder: 'desc',
      upcomingSortOrder: 'asc',
      timeSortOrder: 'match',
      clockFormat: '12h',
      dayArrowNav: true,
      theme: 'system',
      palette: 'original',
      sidebarCollapsed: false,
      sidebarWidth: SIDEBAR_DEFAULT_WIDTH
    };
    var raw = safeStorageGet(PREFS_KEY);
    if (!raw) {
      return defaults;
    }
    try {
      var parsed = JSON.parse(raw);
      return {
        viewMode:
          parsed.viewMode === 'list'
            ? 'list'
            : parsed.viewMode === 'day'
              ? 'day'
              : 'timeline',
        sortOrder: parsed.sortOrder === 'asc' ? 'asc' : 'desc',
        upcomingSortOrder: parsed.upcomingSortOrder === 'desc' ? 'desc' : 'asc',
        timeSortOrder:
          parsed.timeSortOrder === 'asc' || parsed.timeSortOrder === 'desc'
            ? parsed.timeSortOrder
            : 'match',
        clockFormat: parsed.clockFormat === '24h' ? '24h' : '12h',
        dayArrowNav: parsed.dayArrowNav === false ? false : true,
        theme: normalizeThemePref(parsed.theme),
        palette: resolveColorPalette(parsed.palette).id,
        sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
        sidebarWidth: normalizeSidebarWidth(parsed.sidebarWidth)
      };
    } catch (_err) {
      return defaults;
    }
  }

  function loadCustomTags() {
    var raw = safeStorageGet(TAGS_KEY);
    if (!raw) {
      return [];
    }
    try {
      return normalizeCustomTagsList(JSON.parse(raw));
    } catch (_err) {
      return [];
    }
  }

  // =========================================================================
  // Application State
  // =========================================================================

  var state = {
    snippets: loadSnippets(),
    customTags: loadCustomTags(),
    prefs: loadPrefs(),
    filter: {
      type: 'all', // 'all' | 'untagged' | 'tag' | 'tasks-all' | 'tasks-today' | 'tasks-upcoming' | 'tasks-completed' | 'tasks-cancelled' | 'tasks-wont-do'
      tagKey: null,
      tagDisplay: null
    },
    composerTaskActive: false,
    composerFloating: false,
    composerExpandedWhileScrolled: false,
    composerDockedHeight: 0,
    toolbarFloating: false,
    toolbarExpandedWhileScrolled: false,
    toolbarDockedHeight: 0,
    priorityFilter: [],
    searchQuery: '',
    expandedTags: Object.create(null),
    editingId: null,
    editingTagsId: null,
    editingCardTagOldPath: null,
    editingTagKey: null,
    creatingTagParent: null,
    activeDayKey: null,
    dayViewAllowEmpty: false,
    timelineDayLimit: DEFAULT_DAY_PAGE_SIZE,
    timelineNav: {
      dayKey: null,
      targetY: 0,
      ignoreScrollUntil: 0
    },
    dayScroll: {
      timerId: null,
      hideTimerId: null,
      direction: null,
      targetDayKey: null,
      cooldownUntil: 0,
      boundaryCooldownUntil: 0,
      lastWindowScrollAt: 0,
      touchStartY: null,
      touchAtTop: false,
      touchAtBottom: false,
      indicatorEl: null
    },
    calendar: {
      isOpen: false,
      anchorDayKey: null,
      anchorEl: null,
      viewYear: null,
      viewMonth: null,
      viewMode: 'days',
      decadeAnchorYear: null
    },
    statusMenu: {
      isOpen: false,
      snippetId: null,
      anchorEl: null
    },
    paletteMenu: {
      isOpen: false,
      anchorEl: null
    },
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

  var snippetsVersion = 1;
  var customTagsVersion = 1;
  var dataVersion = 1;
  var cachedBucketsVersion = -1;
  var cachedSnippetBuckets = null;
  var tagTreeCache = createTagTreeCache();
  var searchHaystackCache = typeof WeakMap === 'function' ? new WeakMap() : null;

  function markSnippetsDirty() {
    snippetsVersion++;
    dataVersion++;
  }

  function markCustomTagsDirty() {
    customTagsVersion++;
    dataVersion++;
  }

  function getSnippetBuckets() {
    if (cachedSnippetBuckets && cachedBucketsVersion === snippetsVersion) {
      return cachedSnippetBuckets;
    }
    cachedSnippetBuckets = buildSnippetBuckets(state.snippets);
    cachedBucketsVersion = snippetsVersion;
    return cachedSnippetBuckets;
  }

  function getCachedTagTree() {
    return tagTreeCache.getTree(dataVersion, state.snippets, state.customTags);
  }

  var persistSeq = 0;
  var persistedOrder = state.snippets.map(function (s) {
    return s.id;
  });
  var persistedRefs = (function () {
    if (typeof Map !== 'function') return null;
    var map = new Map();
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i] && state.snippets[i].id) {
        map.set(String(state.snippets[i].id), state.snippets[i]);
      }
    }
    return map;
  })();

  var idbInstance = null;
  var idbReady = false;
  var idbDisabled = false;
  var idbPendingOps = [];
  var hasPendingLocalChangesBeforeIdb = false;

  function createPersistenceRev() {
    persistSeq++;
    return String(Date.now()) + ':' + String(persistSeq);
  }

  function buildSnippetRefsMap(snippets) {
    if (typeof Map !== 'function') return null;
    var map = new Map();
    var list = Array.isArray(snippets) ? snippets : [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] && list[i].id) {
        map.set(String(list[i].id), list[i]);
      }
    }
    return map;
  }

  function idbWriteDelta(db, op, onDone) {
    try {
      var tx = db.transaction([IDB_SNIPPETS_STORE, IDB_META_STORE], 'readwrite');
      var snippetsStore = tx.objectStore(IDB_SNIPPETS_STORE);
      var metaStore = tx.objectStore(IDB_META_STORE);

      for (var i = 0; i < op.changedSnippets.length; i++) {
        snippetsStore.put(op.changedSnippets[i]);
      }
      for (var r = 0; r < op.removedIds.length; r++) {
        snippetsStore.delete(op.removedIds[r]);
      }
      if (op.orderChanged) {
        metaStore.put({ key: 'order', ids: op.orderedIds });
      }
      metaStore.put({ key: 'initialized', value: true });
      if (op.rev) {
        metaStore.put({ key: 'rev', value: op.rev });
      }
      if (IS_DEMO_MODE && storageBootstrapState.demoBundleVersion !== null) {
        metaStore.put({ key: 'bundleVersion', value: storageBootstrapState.demoBundleVersion });
      }
      tx.oncomplete = function () {
        if (typeof onDone === 'function') onDone(true);
      };
      tx.onerror = function () {
        if (typeof onDone === 'function') onDone(false);
      };
    } catch (_err) {
      if (typeof onDone === 'function') onDone(false);
    }
  }

  function idbReplaceAll(db, snippets, rev, onDone) {
    try {
      var tx = db.transaction([IDB_SNIPPETS_STORE, IDB_META_STORE], 'readwrite');
      var snippetsStore = tx.objectStore(IDB_SNIPPETS_STORE);
      var metaStore = tx.objectStore(IDB_META_STORE);
      snippetsStore.clear();
      var orderedIds = [];
      for (var i = 0; i < snippets.length; i++) {
        var s = snippets[i];
        if (!s || !s.id) continue;
        orderedIds.push(String(s.id));
        snippetsStore.put(s);
      }
      metaStore.put({ key: 'order', ids: orderedIds });
      metaStore.put({ key: 'initialized', value: true });
      if (rev) {
        metaStore.put({ key: 'rev', value: rev });
      }
      if (IS_DEMO_MODE && storageBootstrapState.demoBundleVersion !== null) {
        metaStore.put({ key: 'bundleVersion', value: storageBootstrapState.demoBundleVersion });
      }
      tx.oncomplete = function () {
        if (typeof onDone === 'function') onDone(true);
      };
      tx.onerror = function () {
        if (typeof onDone === 'function') onDone(false);
      };
    } catch (_err) {
      if (typeof onDone === 'function') onDone(false);
    }
  }

  function idbClearAll(db, onDone) {
    try {
      var tx = db.transaction([IDB_SNIPPETS_STORE, IDB_META_STORE], 'readwrite');
      tx.objectStore(IDB_SNIPPETS_STORE).clear();
      tx.objectStore(IDB_META_STORE).clear();
      tx.oncomplete = function () {
        if (typeof onDone === 'function') onDone(true);
      };
      tx.onerror = function () {
        if (typeof onDone === 'function') onDone(false);
      };
    } catch (_err) {
      if (typeof onDone === 'function') onDone(false);
    }
  }

  function idbReadAll(db, onResult) {
    try {
      var tx = db.transaction([IDB_SNIPPETS_STORE, IDB_META_STORE], 'readonly');
      var snippetsStore = tx.objectStore(IDB_SNIPPETS_STORE);
      var metaStore = tx.objectStore(IDB_META_STORE);

      var initReq = metaStore.get('initialized');
      var orderReq = metaStore.get('order');
      var revReq = metaStore.get('rev');
      var bundleReq = metaStore.get('bundleVersion');
      var allReq = snippetsStore.getAll();

      tx.oncomplete = function () {
        var initialized = Boolean(initReq.result && initReq.result.value);
        var orderIds =
          orderReq.result && Array.isArray(orderReq.result.ids)
            ? orderReq.result.ids
            : [];
        var rev = revReq.result ? revReq.result.value : null;
        var bundleVersion = bundleReq.result ? bundleReq.result.value : null;
        var records = Array.isArray(allReq.result) ? allReq.result : [];

        var byId = Object.create(null);
        for (var i = 0; i < records.length; i++) {
          var rec = records[i];
          if (rec && rec.id) {
            byId[String(rec.id)] = rec;
          }
        }
        var ordered = [];
        var seen = Object.create(null);
        for (var j = 0; j < orderIds.length; j++) {
          var id = String(orderIds[j]);
          if (byId[id] && !seen[id]) {
            seen[id] = true;
            ordered.push(normalizeSnippetRecord(byId[id]));
          }
        }
        for (var k = 0; k < records.length; k++) {
          var extra = records[k];
          if (extra && extra.id && !seen[String(extra.id)]) {
            seen[String(extra.id)] = true;
            ordered.push(normalizeSnippetRecord(extra));
          }
        }

        onResult({
          ok: true,
          initialized: initialized,
          rev: rev,
          bundleVersion: bundleVersion,
          snippets: ordered
        });
      };
      tx.onerror = function () {
        onResult({ ok: false });
      };
    } catch (_err) {
      onResult({ ok: false });
    }
  }

  function applyPendingOpsToSnippets(baseSnippets, ops) {
    var byId = Object.create(null);
    var orderedIds = [];
    for (var i = 0; i < baseSnippets.length; i++) {
      var s = baseSnippets[i];
      if (!s || !s.id) continue;
      var id = String(s.id);
      byId[id] = s;
      orderedIds.push(id);
    }
    for (var o = 0; o < ops.length; o++) {
      var op = ops[o];
      for (var r = 0; r < op.removedIds.length; r++) {
        var remId = String(op.removedIds[r]);
        if (byId[remId]) {
          delete byId[remId];
          var idx = orderedIds.indexOf(remId);
          if (idx !== -1) orderedIds.splice(idx, 1);
        }
      }
      for (var c = 0; c < op.changedSnippets.length; c++) {
        var changed = op.changedSnippets[c];
        if (!changed || !changed.id) continue;
        var chId = String(changed.id);
        if (!byId[chId]) {
          orderedIds.push(chId);
        }
        byId[chId] = changed;
      }
    }
    var merged = [];
    for (var m = 0; m < orderedIds.length; m++) {
      var item = byId[orderedIds[m]];
      if (item) merged.push(item);
    }
    return merged;
  }

  function flushPendingIdbOps() {
    if (!idbReady || !idbInstance) return;
    while (idbPendingOps.length > 0) {
      var op = idbPendingOps.shift();
      idbWriteDelta(idbInstance, op);
    }
  }

  function initSnippetIndexedDB() {
    if (typeof window === 'undefined' || !window.indexedDB) {
      idbDisabled = true;
      idbPendingOps = [];
      return;
    }
    var req;
    try {
      req = window.indexedDB.open(IDB_NAME, IDB_VERSION);
    } catch (_err) {
      idbDisabled = true;
      idbPendingOps = [];
      return;
    }

    req.onupgradeneeded = function (e) {
      var db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_SNIPPETS_STORE)) {
        db.createObjectStore(IDB_SNIPPETS_STORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(IDB_META_STORE)) {
        db.createObjectStore(IDB_META_STORE, { keyPath: 'key' });
      }
    };

    req.onerror = function () {
      idbDisabled = true;
      idbPendingOps = [];
    };

    req.onsuccess = function (e) {
      var db = e.target.result;
      idbInstance = db;

      if (storageBootstrapState.demoClearIdb) {
        idbClearAll(db, function () {
          idbReady = true;
          flushPendingIdbOps();
        });
        return;
      }

      idbReadAll(db, function (res) {
        if (!res.ok) {
          idbDisabled = true;
          idbPendingOps = [];
          return;
        }

        var demoMismatch =
          IS_DEMO_MODE &&
          storageBootstrapState.demoBundleVersion !== null &&
          res.bundleVersion !== storageBootstrapState.demoBundleVersion;

        if (storageBootstrapState.forceIdbSeed || !res.initialized || demoMismatch) {
          var seedRev = createPersistenceRev();
          idbReplaceAll(db, state.snippets, seedRev, function (ok) {
            if (ok && storageBootstrapState.localStorageComplete && !hasPendingLocalChangesBeforeIdb) {
              safeStorageSet(STORAGE_REV_KEY, seedRev);
            }
            idbReady = true;
            flushPendingIdbOps();
          });
          return;
        }

        var localRev = safeStorageGet(STORAGE_REV_KEY);
        if (localRev !== null && localRev === res.rev) {
          idbReady = true;
          flushPendingIdbOps();
          return;
        }

        if (hasPendingLocalChangesBeforeIdb) {
          var merged = applyPendingOpsToSnippets(res.snippets, idbPendingOps);
          var mergedRev = createPersistenceRev();
          idbPendingOps = [];
          state.snippets = merged;
          persistedOrder = merged.map(function (s) {
            return s.id;
          });
          persistedRefs = buildSnippetRefsMap(merged);
          markSnippetsDirty();
          idbReplaceAll(db, merged, mergedRev, function (ok) {
            if (ok && storageBootstrapState.localStorageComplete) {
              safeStorageSet(STORAGE_REV_KEY, mergedRev);
            }
            idbReady = true;
            flushPendingIdbOps();
          });
          renderAll();
          return;
        }

        state.snippets = res.snippets;
        persistedOrder = res.snippets.map(function (s) {
          return s.id;
        });
        persistedRefs = buildSnippetRefsMap(res.snippets);
        markSnippetsDirty();
        if (storageBootstrapState.localStorageComplete && res.rev) {
          safeStorageSet(STORAGE_REV_KEY, res.rev);
        }
        idbReady = true;
        renderAll();
      });
    };
  }

  function persistSnippets(options) {
    markSnippetsDirty();
    var opts = options || {};
    var diff = diffSnippetPersistenceState(
      state.snippets,
      persistedOrder,
      persistedRefs,
      opts.changedIds,
      opts.removedIds
    );
    persistedOrder = diff.orderedIds;
    persistedRefs = diff.nextRefs;

    if (
      diff.changedSnippets.length === 0 &&
      diff.removedIds.length === 0 &&
      !diff.orderChanged
    ) {
      return;
    }

    var rev = createPersistenceRev();
    writeLocalStorageBatch(
      diff.changedSnippets,
      diff.removedIds,
      diff.orderedIds,
      diff.orderChanged,
      rev
    );

    if (!idbDisabled) {
      var op = {
        changedSnippets: diff.changedSnippets,
        removedIds: diff.removedIds,
        orderedIds: diff.orderedIds,
        orderChanged: diff.orderChanged,
        rev: rev
      };
      if (idbReady && idbInstance) {
        idbWriteDelta(idbInstance, op);
      } else {
        hasPendingLocalChangesBeforeIdb = true;
        idbPendingOps.push(op);
      }
    }
  }

  function persistCustomTags() {
    markCustomTagsDirty();
    safeStorageSet(TAGS_KEY, JSON.stringify(state.customTags));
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
    sidebarResizer: document.getElementById('sidebar-resizer'),
    paletteToggle: document.getElementById('palette-toggle'),
    themeToggle: document.getElementById('theme-toggle'),
    navAll: document.getElementById('nav-all'),
    navUntagged: document.getElementById('nav-untagged'),
    navTasksAll: document.getElementById('nav-tasks-all'),
    navTasksToday: document.getElementById('nav-tasks-today'),
    navTasksUpcoming: document.getElementById('nav-tasks-upcoming'),
    navTasksCompleted: document.getElementById('nav-tasks-completed'),
    navTasksCancelled: document.getElementById('nav-tasks-cancelled'),
    navTasksWontDo: document.getElementById('nav-tasks-wont-do'),
    countAll: document.getElementById('count-all'),
    countUntagged: document.getElementById('count-untagged'),
    countTasksAll: document.getElementById('count-tasks-all'),
    countTasksToday: document.getElementById('count-tasks-today'),
    countTasksUpcoming: document.getElementById('count-tasks-upcoming'),
    countTasksCompleted: document.getElementById('count-tasks-completed'),
    countTasksCancelled: document.getElementById('count-tasks-cancelled'),
    countTasksWontDo: document.getElementById('count-tasks-wont-do'),
    tagTree: document.getElementById('tag-tree'),
    btnNewTag: document.getElementById('btn-new-tag'),
    btnExport: document.getElementById('btn-export'),
    btnImport: document.getElementById('btn-import'),
    importFile: document.getElementById('import-file'),
    appVersion: document.getElementById('app-version'),
    searchInput: document.getElementById('search-input'),
    priorityFilter: document.getElementById('priority-filter'),
    viewTimeline: document.getElementById('view-timeline'),
    viewList: document.getElementById('view-list'),
    viewDay: document.getElementById('view-day'),
    sortOrder: document.getElementById('sort-order'),
    dayTimeSort: document.getElementById('day-time-sort'),
    btnClockFormat: document.getElementById('btn-clock-format'),
    btnDayArrowNav: document.getElementById('btn-day-arrow-nav'),
    reminderBanner: document.getElementById('reminder-banner'),
    composerStickyWrap: document.getElementById('composer-sticky-wrap'),
    composerCard: document.getElementById('composer-card'),
    composerMinifiedBar: document.getElementById('composer-minified-bar'),
    composerMinifiedText: document.getElementById('composer-minified-text'),
    composerMinifiedTag: document.getElementById('composer-minified-tag'),
    composerMinifiedTask: document.getElementById('composer-minified-task'),
    composerMinifiedClock: document.getElementById('composer-minified-clock'),
    composerFull: document.getElementById('composer-full'),
    composerMinimizeBtn: document.getElementById('composer-minimize-btn'),
    composerSpacer: document.getElementById('composer-spacer'),
    toolbarStickyWrap: document.getElementById('toolbar-sticky-wrap'),
    timelineToolbar: document.getElementById('timeline-toolbar'),
    toolbarMinifiedBar: document.getElementById('toolbar-minified-bar'),
    toolbarMinifiedText: document.getElementById('toolbar-minified-text'),
    toolbarMinifiedChips: document.getElementById('toolbar-minified-chips'),
    toolbarFull: document.getElementById('toolbar-full'),
    toolbarMinimizeBtn: document.getElementById('toolbar-minimize-btn'),
    toolbarSpacer: document.getElementById('toolbar-spacer'),
    composerHeader: document.getElementById('composer-header'),
    tagAutocomplete: document.getElementById('tag-autocomplete'),
    composerTagPreview: document.getElementById('composer-tag-preview'),
    composerBody: document.getElementById('composer-body'),
    bodyTagAutocomplete: document.getElementById('body-tag-autocomplete'),
    composerTaskToggle: document.getElementById('composer-task-toggle'),
    composerTaskPanel: document.getElementById('composer-task-panel'),
    composerDueDate: document.getElementById('composer-due-date'),
    composerDueTime: document.getElementById('composer-due-time'),
    composerQuickToday: document.getElementById('composer-quick-today'),
    composerQuickTomorrow: document.getElementById('composer-quick-tomorrow'),
    composerQuickNextweek: document.getElementById('composer-quick-nextweek'),
    composerQuickClear: document.getElementById('composer-quick-clear'),
    composerPriority: document.getElementById('composer-priority'),
    composerReminderPreset: document.getElementById('composer-reminder-preset'),
    composerReminderCustom: document.getElementById('composer-reminder-custom'),
    composerRecurFreq: document.getElementById('composer-recur-freq'),
    composerRecurOptions: document.getElementById('composer-recur-options'),
    composerRecurInterval: document.getElementById('composer-recur-interval'),
    composerRecurUnit: document.getElementById('composer-recur-unit'),
    composerRecurMode: document.getElementById('composer-recur-mode'),
    composerClock: document.getElementById('composer-clock'),
    composerTimezone: document.getElementById('composer-timezone'),
    pinHeader: document.getElementById('pin-header'),
    btnSave: document.getElementById('btn-save'),
    snippetsContainer: document.getElementById('snippets-container'),
    toastContainer: document.getElementById('toast-container'),
    dateCalendarPopover: document.getElementById('date-calendar-popover'),
    taskStatusPopover: document.getElementById('task-status-popover'),
    palettePopover: document.getElementById('palette-popover')
  };

  // =========================================================================
  // Formatting Helpers
  // =========================================================================

  function formatTime(ms, includeSeconds) {
    return formatClockTime(ms, state.prefs.clockFormat, includeSeconds);
  }

  function formatSlotBoundary(ms) {
    return formatClockTime(ms, state.prefs.clockFormat, false);
  }

  function getDayStartMsFromKey(dayKey) {
    var parts = parseLocalDateKey(dayKey);
    if (!parts) {
      return getLocalDayStart(Date.now());
    }
    return new Date(parts.year, parts.monthIndex, parts.day, 0, 0, 0, 0).getTime();
  }

  function formatDayShortLabel(dayKey) {
    var dayStart = getDayStartMsFromKey(dayKey);
    var todayStart = getLocalDayStart(Date.now());
    var oneDayMs = 24 * 60 * 60 * 1000;
    if (dayStart === todayStart) {
      return 'Today';
    }
    if (dayStart === todayStart - oneDayMs) {
      return 'Yesterday';
    }
    if (dayStart === todayStart + oneDayMs) {
      return 'Tomorrow';
    }
    return new Date(dayStart).toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric'
    });
  }

  function formatDayHeading(dayStartMs) {
    var todayStart = getLocalDayStart(Date.now());
    var todayDate = new Date(todayStart);
    var yesterdayStart = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() - 1,
      0,
      0,
      0,
      0
    ).getTime();
    var tomorrowStart = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();
    var dateStr = new Date(dayStartMs).toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
    if (dayStartMs === todayStart) {
      return 'Today — ' + dateStr;
    }
    if (dayStartMs === tomorrowStart) {
      return 'Tomorrow — ' + dateStr;
    }
    if (dayStartMs === yesterdayStart) {
      return 'Yesterday — ' + dateStr;
    }
    return dateStr;
  }

  function formatShortDueDate(dueDate, dueTime, nowMs) {
    if (!dueDate) return 'No due date';
    var parts = parseLocalDateKey(dueDate);
    if (!parts) return dueDate;
    var now = Number.isFinite(nowMs) ? nowMs : Date.now();
    var todayStart = getLocalDayStart(now);
    var todayDate = new Date(todayStart);
    var dueDayStart = new Date(parts.year, parts.monthIndex, parts.day, 0, 0, 0, 0).getTime();
    var yesterdayStart = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() - 1,
      0,
      0,
      0,
      0
    ).getTime();
    var tomorrowStart = new Date(
      todayDate.getFullYear(),
      todayDate.getMonth(),
      todayDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();

    var dateLabel;
    if (dueDayStart === todayStart) {
      dateLabel = 'Today';
    } else if (dueDayStart === tomorrowStart) {
      dateLabel = 'Tomorrow';
    } else if (dueDayStart === yesterdayStart) {
      dateLabel = 'Yesterday';
    } else {
      dateLabel = new Date(dueDayStart).toLocaleDateString([], {
        month: 'short',
        day: 'numeric'
      });
    }

    if (dueTime) {
      var dueMs = getTaskDueTimestamp(dueDate, dueTime);
      if (dueMs !== null) {
        return dateLabel + ' · ' + formatSlotBoundary(dueMs);
      }
    }
    return dateLabel;
  }

  function formatReminderLabel(task) {
    if (!task || task.reminderPreset === 'none' || !Number.isFinite(task.reminderAt)) {
      return '';
    }
    var presetLabels = {
      at_due: 'At due time',
      '15m': '15m before',
      '1h': '1h before',
      '1d': '1d before'
    };
    var d = new Date(task.reminderAt);
    var timeText = formatSlotBoundary(task.reminderAt);
    var dateText = d.toLocaleDateString([], { month: 'short', day: 'numeric' });
    if (task.reminderPreset !== 'custom' && presetLabels[task.reminderPreset]) {
      return presetLabels[task.reminderPreset] + ' (' + dateText + ' ' + timeText + ')';
    }
    return dateText + ' ' + timeText;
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

  function getSystemPrefersDark() {
    return Boolean(
      typeof window !== 'undefined' &&
        window.matchMedia &&
        window.matchMedia('(prefers-color-scheme: dark)').matches
    );
  }

  function applyTheme() {
    var themePref = normalizeThemePref(state.prefs.theme);
    state.prefs.theme = themePref;
    var systemPrefersDark = getSystemPrefersDark();
    var mode = resolveEffectiveTheme(themePref, systemPrefersDark);
    var palette = resolveColorPalette(state.prefs.palette);
    state.prefs.palette = palette.id;

    var root = document.documentElement;
    root.setAttribute('data-theme', mode);
    root.setAttribute('data-theme-pref', themePref);
    root.setAttribute('data-palette', palette.id);

    var vars = buildPaletteCssVariables(palette.id, mode);
    var keys = Object.keys(vars);
    for (var i = 0; i < keys.length; i++) {
      root.style.setProperty(keys[i], vars[keys[i]]);
    }

    if (dom.themeToggle) {
      var systemLabel = systemPrefersDark ? 'Dark' : 'Light';
      var themeLabel =
        themePref === 'system'
          ? 'Theme: Auto (' + systemLabel + ') — click to switch to Light'
          : themePref === 'light'
            ? 'Theme: Light — click to switch to Dark'
            : 'Theme: Dark — click to switch to Auto (' + systemLabel + ')';
      dom.themeToggle.title = themeLabel;
      dom.themeToggle.setAttribute('aria-label', themeLabel);
    }

    if (dom.paletteToggle) {
      var label = 'Color palette: ' + palette.name;
      dom.paletteToggle.title = label;
      dom.paletteToggle.setAttribute('aria-label', label);
    }
  }

  function closePalettePopover() {
    if (state.paletteMenu.anchorEl) {
      state.paletteMenu.anchorEl.setAttribute('aria-expanded', 'false');
    }
    state.paletteMenu = {
      isOpen: false,
      anchorEl: null
    };
    dom.palettePopover.hidden = true;
    dom.palettePopover.textContent = '';
  }

  function positionPalettePopover() {
    if (
      !state.paletteMenu.isOpen ||
      !state.paletteMenu.anchorEl ||
      !document.body.contains(state.paletteMenu.anchorEl)
    ) {
      closePalettePopover();
      return;
    }
    var rect = state.paletteMenu.anchorEl.getBoundingClientRect();
    var popRect = dom.palettePopover.getBoundingClientRect();
    var top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popRect.height - 6);
    }
    var left = Math.max(12, Math.min(rect.left, window.innerWidth - popRect.width - 12));
    dom.palettePopover.style.left = Math.round(left) + 'px';
    dom.palettePopover.style.top = Math.round(top) + 'px';
  }

  function renderPalettePopover(focusTargetId, skipFocus) {
    dom.palettePopover.textContent = '';
    var themePref = normalizeThemePref(state.prefs.theme);
    var mode = resolveEffectiveTheme(themePref, getSystemPrefersDark());
    var currentPalette = resolveColorPalette(state.prefs.palette);

    var header = document.createElement('div');
    header.className = 'palette-popover-header';
    var titleSpan = document.createElement('span');
    titleSpan.textContent = 'Palette';

    var modeSwitch = document.createElement('div');
    modeSwitch.className = 'palette-mode-switch';
    modeSwitch.setAttribute('role', 'group');
    modeSwitch.setAttribute('aria-label', 'Color mode');

    var modeBtns = Object.create(null);
    [
      { value: 'system', label: 'Auto' },
      { value: 'light', label: 'Light' },
      { value: 'dark', label: 'Dark' }
    ].forEach(function (opt) {
      var isModeActive = themePref === opt.value;
      var mBtn = document.createElement('button');
      mBtn.type = 'button';
      mBtn.className = 'palette-mode-btn' + (isModeActive ? ' is-active' : '');
      mBtn.setAttribute('aria-pressed', isModeActive ? 'true' : 'false');
      mBtn.textContent = opt.label;
      if (opt.value === 'system') {
        mBtn.title = 'Follow system theme (' + (mode === 'dark' ? 'Dark' : 'Light') + ')';
      } else {
        mBtn.title = opt.label + ' mode';
      }
      mBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        state.prefs.theme = opt.value;
        persistPrefs();
        applyTheme();
        renderPalettePopover('mode:' + opt.value);
      });
      modeBtns[opt.value] = mBtn;
      modeSwitch.appendChild(mBtn);
    });

    header.appendChild(titleSpan);
    header.appendChild(modeSwitch);
    dom.palettePopover.appendChild(header);

    var optionBtns = [];
    COLOR_PALETTES.forEach(function (palette, idx) {
      var isCurrent = currentPalette.id === palette.id;
      var tokens = mode === 'dark' ? palette.dark : palette.light;

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-option' + (isCurrent ? ' is-current' : '');
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', isCurrent ? 'true' : 'false');
      btn.setAttribute('data-palette-id', palette.id);

      var swatch = document.createElement('span');
      swatch.className = 'palette-swatch';
      swatch.setAttribute('aria-hidden', 'true');
      swatch.style.backgroundColor = tokens.bg;

      var swatchSurface = document.createElement('span');
      swatchSurface.className = 'palette-swatch-surface';
      swatchSurface.style.backgroundColor = tokens.surface;

      var swatchText = document.createElement('span');
      swatchText.className = 'palette-swatch-text';
      swatchText.style.backgroundColor = tokens.text;

      var swatchAccent = document.createElement('span');
      swatchAccent.className = 'palette-swatch-accent';
      swatchAccent.style.backgroundColor = tokens.accent;

      swatchSurface.appendChild(swatchText);
      swatchSurface.appendChild(swatchAccent);
      swatch.appendChild(swatchSurface);

      var info = document.createElement('span');
      info.className = 'palette-option-info';

      var nameEl = document.createElement('span');
      nameEl.className = 'palette-option-name';
      nameEl.textContent = palette.name;

      var descEl = document.createElement('span');
      descEl.className = 'palette-option-desc';
      descEl.textContent = palette.description;

      info.appendChild(nameEl);
      info.appendChild(descEl);

      btn.appendChild(swatch);
      btn.appendChild(info);

      if (isCurrent) {
        var checkEl = document.createElement('span');
        checkEl.className = 'palette-option-check';
        checkEl.setAttribute('aria-hidden', 'true');
        checkEl.textContent = '✓';
        btn.appendChild(checkEl);
      }

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        state.prefs.palette = palette.id;
        persistPrefs();
        applyTheme();
        renderPalettePopover(palette.id);
      });

      btn.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          optionBtns[(idx + 1) % optionBtns.length].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          optionBtns[(idx - 1 + optionBtns.length) % optionBtns.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          optionBtns[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          optionBtns[optionBtns.length - 1].focus();
        }
      });

      optionBtns.push(btn);
      dom.palettePopover.appendChild(btn);
    });

    dom.palettePopover.hidden = false;
    positionPalettePopover();

    if (!skipFocus) {
      if (focusTargetId && focusTargetId.indexOf('mode:') === 0) {
        var modeTarget = modeBtns[focusTargetId.slice(5)];
        if (modeTarget) {
          modeTarget.focus();
          return;
        }
      }
      var targetId = focusTargetId || currentPalette.id;
      var targetIdx = COLOR_PALETTES.findIndex(function (p) {
        return p.id === targetId;
      });
      var focusTarget = optionBtns[targetIdx >= 0 ? targetIdx : 0];
      if (focusTarget) {
        focusTarget.focus();
      }
    }
  }

  function openPalettePopover(anchorEl) {
    closeCalendarPopover();
    closeStatusPopover();
    if (state.paletteMenu.isOpen) {
      closePalettePopover();
      return;
    }
    state.paletteMenu = {
      isOpen: true,
      anchorEl: anchorEl
    };
    anchorEl.setAttribute('aria-expanded', 'true');
    renderPalettePopover();
  }

  function isMobileViewport() {
    return Boolean(window.matchMedia && window.matchMedia('(max-width: 860px)').matches);
  }

  function applySidebarWidth(width) {
    var viewportWidth = typeof window !== 'undefined' ? window.innerWidth : undefined;
    var effectiveWidth = clampSidebarWidth(width, viewportWidth);
    var maxWidth = getMaxSidebarWidth(viewportWidth);
    document.documentElement.style.setProperty('--sidebar-width', effectiveWidth + 'px');
    if (dom.sidebarResizer) {
      dom.sidebarResizer.setAttribute('aria-valuemin', String(SIDEBAR_MIN_WIDTH));
      dom.sidebarResizer.setAttribute('aria-valuemax', String(maxWidth));
      dom.sidebarResizer.setAttribute('aria-valuenow', String(effectiveWidth));
    }
    return effectiveWidth;
  }

  function applySidebarState() {
    var mobile = isMobileViewport();
    dom.sidebar.classList.toggle('is-collapsed', Boolean(state.prefs.sidebarCollapsed));
    if (!mobile) {
      dom.sidebar.classList.remove('is-open');
      dom.sidebarBackdrop.hidden = true;
    }
    var isExpanded = mobile
      ? dom.sidebar.classList.contains('is-open')
      : !state.prefs.sidebarCollapsed;
    dom.sidebarOpen.hidden = isExpanded;
    dom.sidebarOpen.setAttribute('aria-expanded', isExpanded ? 'true' : 'false');
    var label = isExpanded ? 'Collapse sidebar' : 'Expand sidebar';
    dom.sidebarOpen.title = label;
    dom.sidebarOpen.setAttribute('aria-label', label);
    applySidebarWidth(state.prefs.sidebarWidth);
    if (dom.sidebarResizer) {
      var resizerHidden = mobile || Boolean(state.prefs.sidebarCollapsed);
      dom.sidebarResizer.tabIndex = resizerHidden ? -1 : 0;
      dom.sidebarResizer.setAttribute('aria-hidden', resizerHidden ? 'true' : 'false');
    }
  }

  function commitSidebarWidth(width) {
    state.prefs.sidebarWidth = normalizeSidebarWidth(width);
    persistPrefs();
    applySidebarState();
    syncComposerFloatingState();
  }

  function bindSidebarResize() {
    var resizer = dom.sidebarResizer;
    if (!resizer) return;

    var dragState = null;

    function finishDrag(commit) {
      if (!dragState) return;
      var active = dragState;
      dragState = null;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerCancel);
      dom.sidebar.classList.remove('is-resizing');
      resizer.classList.remove('is-resizing');
      document.body.classList.remove('is-resizing-sidebar');
      if (typeof resizer.releasePointerCapture === 'function') {
        try {
          if (resizer.hasPointerCapture && resizer.hasPointerCapture(active.pointerId)) {
            resizer.releasePointerCapture(active.pointerId);
          }
        } catch (_err) {}
      }
      if (commit) {
        commitSidebarWidth(active.currentWidth);
      } else {
        applySidebarState();
        syncComposerFloatingState();
      }
    }

    function onPointerMove(e) {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      if (isMobileViewport() || state.prefs.sidebarCollapsed) {
        finishDrag(false);
        return;
      }
      var nextWidth = clampSidebarWidth(
        dragState.startWidth + (e.clientX - dragState.startX),
        window.innerWidth
      );
      dragState.currentWidth = applySidebarWidth(nextWidth);
      if (state.calendar.isOpen) {
        positionCalendarPopover();
      }
      if (state.statusMenu.isOpen) {
        positionStatusPopover();
      }
      if (state.paletteMenu.isOpen) {
        positionPalettePopover();
      }
    }

    function onPointerUp(e) {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      finishDrag(true);
    }

    function onPointerCancel(e) {
      if (!dragState || e.pointerId !== dragState.pointerId) return;
      finishDrag(false);
    }

    resizer.addEventListener('pointerdown', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (isMobileViewport() || state.prefs.sidebarCollapsed) return;
      e.preventDefault();
      var startWidth = Math.round(dom.sidebar.getBoundingClientRect().width) ||
        clampSidebarWidth(state.prefs.sidebarWidth, window.innerWidth);
      dragState = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startWidth: startWidth,
        currentWidth: startWidth
      };
      dom.sidebar.classList.add('is-resizing');
      resizer.classList.add('is-resizing');
      document.body.classList.add('is-resizing-sidebar');
      if (typeof resizer.setPointerCapture === 'function') {
        try {
          resizer.setPointerCapture(e.pointerId);
        } catch (_err) {}
      }
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
    });

    resizer.addEventListener('dblclick', function () {
      if (isMobileViewport() || state.prefs.sidebarCollapsed) return;
      commitSidebarWidth(SIDEBAR_DEFAULT_WIDTH);
    });

    resizer.addEventListener('keydown', function (e) {
      if (isMobileViewport() || state.prefs.sidebarCollapsed) return;
      var step = e.shiftKey ? 48 : 16;
      var current = clampSidebarWidth(state.prefs.sidebarWidth, window.innerWidth);
      var nextWidth = null;
      if (e.key === 'ArrowLeft') {
        nextWidth = clampSidebarWidth(current - step, window.innerWidth);
      } else if (e.key === 'ArrowRight') {
        nextWidth = clampSidebarWidth(current + step, window.innerWidth);
      } else if (e.key === 'Home') {
        nextWidth = SIDEBAR_MIN_WIDTH;
      } else if (e.key === 'End') {
        nextWidth = getMaxSidebarWidth(window.innerWidth);
      } else if (e.key === 'Enter') {
        nextWidth = SIDEBAR_DEFAULT_WIDTH;
      } else {
        return;
      }
      e.preventDefault();
      commitSidebarWidth(nextWidth);
    });
  }

  function isVerticallyScrollableElement(el) {
    if (!el || el.scrollHeight <= el.clientHeight + 1) {
      return false;
    }
    var style = window.getComputedStyle(el);
    var oy = style ? style.overflowY : '';
    return oy === 'auto' || oy === 'scroll';
  }

  function findSidebarVerticalScrollContainer(target) {
    var el = target && target.nodeType !== 1 ? target.parentElement : target;
    while (el && el !== document.body && el !== document.documentElement) {
      if (isVerticallyScrollableElement(el)) {
        return el;
      }
      if (el === dom.sidebar) {
        break;
      }
      el = el.parentElement;
    }
    return null;
  }

  function bindSidebarScrollContainment() {
    if (!dom.sidebar) return;
    dom.sidebar.addEventListener(
      'wheel',
      function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        if (Math.abs(e.deltaY) === 0 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
        var scrollEl = findSidebarVerticalScrollContainer(e.target);
        if (
          !scrollEl ||
          !canScrollVertically(
            scrollEl.scrollTop,
            scrollEl.clientHeight,
            scrollEl.scrollHeight,
            e.deltaY
          )
        ) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
  }

  function closeMobileDrawer() {
    closePalettePopover();
    var mobile = isMobileViewport();
    var hadFocus = mobile && document.activeElement && dom.sidebar.contains(document.activeElement);
    dom.sidebar.classList.remove('is-open');
    dom.sidebarBackdrop.hidden = true;
    applySidebarState();
    if (hadFocus && !dom.sidebarOpen.hidden) {
      dom.sidebarOpen.focus();
    }
  }

  function toggleSidebar() {
    if (isMobileViewport()) {
      if (dom.sidebar.classList.contains('is-open')) {
        closeMobileDrawer();
      } else {
        dom.sidebar.classList.add('is-open');
        dom.sidebarBackdrop.hidden = false;
        applySidebarState();
      }
      return;
    }
    var hadFocus = document.activeElement && dom.sidebar.contains(document.activeElement);
    closePalettePopover();
    state.prefs.sidebarCollapsed = !state.prefs.sidebarCollapsed;
    persistPrefs();
    applySidebarState();
    if (state.prefs.sidebarCollapsed && hadFocus && !dom.sidebarOpen.hidden) {
      dom.sidebarOpen.focus();
    }
  }

  function closeSidebar() {
    if (isMobileViewport()) {
      closeMobileDrawer();
      return;
    }
    var hadFocus = document.activeElement && dom.sidebar.contains(document.activeElement);
    closePalettePopover();
    state.prefs.sidebarCollapsed = true;
    persistPrefs();
    applySidebarState();
    if (hadFocus && !dom.sidebarOpen.hidden) {
      dom.sidebarOpen.focus();
    }
  }

  // =========================================================================
  // Filtering
  // =========================================================================

  function isUpcomingDueTimelineFilter() {
    return state.filter.type === 'tasks-upcoming';
  }

  function getActiveSortOrder() {
    return isUpcomingDueTimelineFilter()
      ? state.prefs.upcomingSortOrder
      : state.prefs.sortOrder;
  }

  function isUpcomingTaskSnippet(snippet, nowMs) {
    if (!snippet || !snippet.isTask || !snippet.task) return false;
    var upBucket = getTaskDueBucket(snippet.task, nowMs);
    return upBucket === 'tomorrow' || upBucket === 'upcoming';
  }

  function getFilteredSnippets() {
    return filterSnippetsWithIndex(
      state.snippets,
      getSnippetBuckets(),
      {
        filterType: state.filter.type,
        tagKey: state.filter.tagKey,
        priorityFilter: state.priorityFilter,
        searchQuery: state.searchQuery,
        nowMs: Date.now()
      },
      searchHaystackCache
    );
  }

  function renderAfterFilterChange(needsSidebarRebuild) {
    if (needsSidebarRebuild) {
      renderSidebar();
    } else {
      updateSidebarActiveState();
    }
    renderToolbar();
    renderComposerPreview();
    updateComposerMinifiedBar();
    renderSnippets();
    syncComposerFloatingState();
  }

  function setFilterMode(filterType) {
    var needsSidebarRebuild =
      state.editingTagKey !== null || state.creatingTagParent !== null;
    state.editingTagKey = null;
    state.creatingTagParent = null;
    state.editingTagsId = null;
    state.editingCardTagOldPath = null;
    state.dayViewAllowEmpty = false;
    state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
    state.filter = { type: filterType, tagKey: null, tagDisplay: null };
    renderAfterFilterChange(needsSidebarRebuild);
    closeMobileDrawer();
  }

  function setFilterAll() {
    setFilterMode('all');
  }

  function setFilterUntagged() {
    setFilterMode('untagged');
  }

  function setFilterTag(tagPath) {
    var key = tagPath.toLowerCase();
    var expandedChanged = false;
    // Expand parent paths so selected node stays visible in the tree
    var segments = tagPath.split('/');
    var acc = [];
    for (var i = 0; i < segments.length - 1; i++) {
      acc.push(segments[i]);
      var parentKey = acc.join('/').toLowerCase();
      if (state.expandedTags[parentKey] === false) {
        expandedChanged = true;
      }
      state.expandedTags[parentKey] = true;
    }
    var needsSidebarRebuild =
      expandedChanged ||
      state.editingTagKey !== null ||
      state.creatingTagParent !== null;
    state.editingTagKey = null;
    state.creatingTagParent = null;
    state.editingTagsId = null;
    state.editingCardTagOldPath = null;
    state.dayViewAllowEmpty = false;
    state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
    state.filter = { type: 'tag', tagKey: key, tagDisplay: tagPath };
    renderAfterFilterChange(needsSidebarRebuild);
    closeMobileDrawer();
  }

  function setPriorityFilter(priorities) {
    state.priorityFilter = normalizePriorityFilter(priorities);
    state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
    renderToolbar();
    renderSnippets();
    syncComposerFloatingState();
  }

  function togglePriorityFilter(priority) {
    var target = String(priority || '')
      .trim()
      .toLowerCase();
    if (!target || target === 'all') {
      setPriorityFilter([]);
      return;
    }
    if (PRIORITY_FILTER_VALUES.indexOf(target) === -1) {
      return;
    }
    var next = state.priorityFilter.slice();
    var idx = next.indexOf(target);
    if (idx === -1) {
      next.push(target);
    } else {
      next.splice(idx, 1);
    }
    setPriorityFilter(next);
  }

  // =========================================================================
  // Markdown DOM Renderer, Serializer & Live Input Editor
  // =========================================================================

  var MD_ZWS = '\u200B';

  function stripZws(str) {
    return typeof str === 'string' ? str.replace(/\u200B/g, '') : '';
  }

  function renderInlineTokensToFragment(tokens, options) {
    var frag = document.createDocumentFragment();
    var opts = options || {};
    var forEditor = Boolean(opts.forEditor);

    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.type === 'text') {
        frag.appendChild(document.createTextNode(tok.value));
      } else if (tok.type === 'break') {
        frag.appendChild(document.createElement('br'));
      } else if (tok.type === 'code') {
        var codeEl = document.createElement('code');
        codeEl.className = 'md-inline-code';
        codeEl.textContent = tok.value;
        frag.appendChild(codeEl);
      } else if (tok.type === 'strong') {
        var strongEl = document.createElement('strong');
        strongEl.appendChild(renderInlineTokensToFragment(tok.children, opts));
        frag.appendChild(strongEl);
      } else if (tok.type === 'em') {
        var emEl = document.createElement('em');
        emEl.appendChild(renderInlineTokensToFragment(tok.children, opts));
        frag.appendChild(emEl);
      } else if (tok.type === 'del') {
        var delEl = document.createElement('del');
        delEl.appendChild(renderInlineTokensToFragment(tok.children, opts));
        frag.appendChild(delEl);
      } else if (tok.type === 'link') {
        var linkEl = document.createElement('a');
        linkEl.className = 'md-link';
        linkEl.href = tok.href;
        linkEl.target = '_blank';
        linkEl.rel = 'noopener noreferrer';
        if (forEditor) {
          linkEl.title = tok.href + ' (⌘/Ctrl + click to open)';
        } else {
          linkEl.title = tok.href;
        }
        linkEl.appendChild(renderInlineTokensToFragment(tok.children, opts));
        frag.appendChild(linkEl);
      } else if (tok.type === 'tag') {
        var inlineTagEl = createTagPillElement(tok.tag, true, 'inline-tag');
        inlineTagEl.classList.remove('tag-pill');
        frag.appendChild(inlineTagEl);
      }
    }
    return frag;
  }

  function renderMarkdownBlocksToFragment(blocks, options, taskCounter) {
    var frag = document.createDocumentFragment();
    var opts = options || {};
    var forEditor = Boolean(opts.forEditor);
    var knownTagPaths = opts.knownTagPaths || [];
    var parseTags = opts.parseTags !== false;

    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];

      if (b.type === 'heading') {
        var hEl = document.createElement('h' + b.level);
        hEl.className = 'md-heading md-h' + b.level;
        if (b.text) {
          hEl.appendChild(
            renderInlineTokensToFragment(
              parseMarkdownInline(b.text, knownTagPaths, { parseTags: parseTags }),
              opts
            )
          );
        }
        if (forEditor && !hEl.firstChild) {
          hEl.appendChild(document.createElement('br'));
        }
        frag.appendChild(hEl);
      } else if (b.type === 'paragraph') {
        var pEl = document.createElement('p');
        pEl.className = 'md-paragraph';
        if (b.text) {
          pEl.appendChild(
            renderInlineTokensToFragment(
              parseMarkdownInline(b.text, knownTagPaths, { parseTags: parseTags }),
              opts
            )
          );
        }
        if (forEditor && !pEl.firstChild) {
          pEl.appendChild(document.createElement('br'));
        }
        frag.appendChild(pEl);
      } else if (b.type === 'hr') {
        var hrEl = document.createElement('hr');
        hrEl.className = 'md-hr';
        if (forEditor) {
          hrEl.setAttribute('contenteditable', 'false');
        }
        frag.appendChild(hrEl);
      } else if (b.type === 'code_block') {
        var preEl = document.createElement('pre');
        preEl.className = 'md-code-block';
        if (b.lang) {
          preEl.setAttribute('data-lang', b.lang);
        }
        var codeBlockEl = document.createElement('code');
        codeBlockEl.setAttribute('spellcheck', 'false');
        if (b.code) {
          codeBlockEl.textContent = b.code;
        } else if (forEditor) {
          codeBlockEl.appendChild(document.createElement('br'));
        }
        preEl.appendChild(codeBlockEl);
        frag.appendChild(preEl);
      } else if (b.type === 'blockquote') {
        var bqEl = document.createElement('blockquote');
        bqEl.className = 'md-blockquote';
        var innerBlocks = b.blocks && b.blocks.length ? b.blocks : [];
        if (innerBlocks.length > 0) {
          bqEl.appendChild(renderMarkdownBlocksToFragment(innerBlocks, opts, taskCounter));
        } else if (forEditor) {
          var emptyP = document.createElement('p');
          emptyP.className = 'md-paragraph';
          emptyP.appendChild(document.createElement('br'));
          bqEl.appendChild(emptyP);
        }
        frag.appendChild(bqEl);
      } else if (b.type === 'list') {
        var listEl = document.createElement(b.ordered ? 'ol' : 'ul');
        listEl.className = b.ordered ? 'md-list md-ol' : 'md-list md-ul';
        if (b.ordered && b.start && b.start !== 1) {
          listEl.setAttribute('start', String(b.start));
        }
        var hasTasks = false;

        for (var j = 0; j < b.items.length; j++) {
          var item = b.items[j];
          var liEl = document.createElement('li');
          liEl.className = 'md-list-item';

          if (item.checked !== null) {
            hasTasks = true;
            liEl.className = 'md-list-item md-task-item' + (item.checked ? ' is-checked' : '');
            var checkWrap = document.createElement('span');
            checkWrap.className = 'md-task-check-wrap';
            if (forEditor) {
              checkWrap.setAttribute('contenteditable', 'false');
            }
            var checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.className = 'md-task-checkbox';
            checkbox.checked = Boolean(item.checked);
            checkbox.setAttribute('aria-label', 'Toggle checklist item');

            if (forEditor) {
              (function (targetLi, targetCb) {
                targetCb.addEventListener('change', function () {
                  targetLi.classList.toggle('is-checked', targetCb.checked);
                  if (typeof opts.onEditorTaskToggle === 'function') {
                    opts.onEditorTaskToggle();
                  }
                });
              })(liEl, checkbox);
            } else {
              var currentTaskIdx = taskCounter.count++;
              if (typeof opts.onToggleTask === 'function') {
                (function (taskIdx, cb) {
                  cb.addEventListener('click', function (e) {
                    e.stopPropagation();
                  });
                  cb.addEventListener('change', function (e) {
                    e.stopPropagation();
                    opts.onToggleTask(taskIdx);
                  });
                })(currentTaskIdx, checkbox);
              } else {
                checkbox.disabled = true;
              }
            }

            checkWrap.appendChild(checkbox);
            liEl.appendChild(checkWrap);
          }

          if (item.text) {
            liEl.appendChild(
              renderInlineTokensToFragment(
                parseMarkdownInline(item.text, knownTagPaths, { parseTags: parseTags }),
                opts
              )
            );
          } else if (forEditor && (!item.children || item.children.length === 0)) {
            liEl.appendChild(document.createElement('br'));
          }

          if (item.children && item.children.length > 0) {
            liEl.appendChild(renderMarkdownBlocksToFragment(item.children, opts, taskCounter));
          }
          listEl.appendChild(liEl);
        }

        if (hasTasks) {
          listEl.classList.add('md-task-list');
        }
        frag.appendChild(listEl);
      }
    }

    return frag;
  }

  var MD_BLOCKS_CACHE_MAX = 1000;
  var parsedBlocksCache = typeof Map === 'function' ? new Map() : null;

  function getCachedMarkdownBlocks(markdown) {
    var src = markdown || '';
    if (!parsedBlocksCache || src.length > 20000) {
      return parseMarkdownBlocks(src);
    }
    var cached = parsedBlocksCache.get(src);
    if (cached !== undefined) {
      return cached;
    }
    if (parsedBlocksCache.size >= MD_BLOCKS_CACHE_MAX) {
      parsedBlocksCache.clear();
    }
    var parsed = parseMarkdownBlocks(src);
    parsedBlocksCache.set(src, parsed);
    return parsed;
  }

  function renderMarkdownIntoElement(containerEl, markdown, options) {
    containerEl.textContent = '';
    var opts = options || {};
    var blocks = getCachedMarkdownBlocks(markdown);
    var taskCounter = { count: 0 };

    if (blocks.length > 0) {
      containerEl.appendChild(renderMarkdownBlocksToFragment(blocks, opts, taskCounter));
    }

    if (opts.forEditor) {
      if (containerEl.childNodes.length === 0) {
        var p = document.createElement('p');
        p.className = 'md-paragraph';
        p.appendChild(document.createElement('br'));
        containerEl.appendChild(p);
      } else if (
        containerEl.lastElementChild &&
        containerEl.lastElementChild.tagName === 'HR'
      ) {
        var tailP = document.createElement('p');
        tailP.className = 'md-paragraph';
        tailP.appendChild(document.createElement('br'));
        containerEl.appendChild(tailP);
      }
    }
  }

  function wrapSerializedDelim(delim, inner) {
    if (!inner) return '';
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(inner);
    if (!m || !m[2]) return inner;
    return m[1] + delim + m[2] + delim + m[3];
  }

  function serializeInlineNodeList(nodeList, skipNestedLists) {
    var parts = [];
    for (var i = 0; i < nodeList.length; i++) {
      var node = nodeList[i];
      if (node.nodeType === 3) {
        parts.push(stripZws(node.nodeValue || '').replace(/\u00A0/g, ' '));
      } else if (node.nodeType === 1) {
        var tag = node.tagName;
        if (node.classList && node.classList.contains('md-task-check-wrap')) {
          continue;
        }
        if (skipNestedLists && (tag === 'UL' || tag === 'OL')) {
          continue;
        }
        if (tag === 'BR') {
          parts.push('\n');
        } else if (tag === 'STRONG' || tag === 'B') {
          parts.push(wrapSerializedDelim('**', serializeInlineNodeList(node.childNodes, false)));
        } else if (tag === 'EM' || tag === 'I') {
          parts.push(wrapSerializedDelim('*', serializeInlineNodeList(node.childNodes, false)));
        } else if (tag === 'DEL' || tag === 'S' || tag === 'STRIKE') {
          parts.push(wrapSerializedDelim('~~', serializeInlineNodeList(node.childNodes, false)));
        } else if (tag === 'CODE') {
          var codeText = stripZws(node.textContent || '');
          if (codeText.indexOf('`') !== -1) {
            var pad = codeText[0] === '`' || codeText[codeText.length - 1] === '`' ? ' ' : '';
            parts.push('``' + pad + codeText + pad + '``');
          } else {
            parts.push('`' + codeText + '`');
          }
        } else if (tag === 'A') {
          var href = node.getAttribute('href') || '';
          var linkText = serializeInlineNodeList(node.childNodes, false);
          parts.push(href ? '[' + linkText + '](' + href + ')' : linkText);
        } else {
          parts.push(serializeInlineNodeList(node.childNodes, false));
        }
      }
    }
    return parts.join('');
  }

  function serializeBlockInlineContent(el, skipNestedLists) {
    // Strip a single trailing sentinel <br> that contenteditable browsers keep at block end
    var nodes = Array.prototype.slice.call(el.childNodes);
    while (
      nodes.length > 0 &&
      nodes[nodes.length - 1].nodeType === 3 &&
      stripZws(nodes[nodes.length - 1].nodeValue || '') === ''
    ) {
      nodes.pop();
    }
    if (nodes.length > 0 && nodes[nodes.length - 1].nodeType === 1 && nodes[nodes.length - 1].tagName === 'BR') {
      nodes.pop();
    }
    return serializeInlineNodeList(nodes, skipNestedLists);
  }

  function serializeCodeBlockElement(preEl) {
    var codeEl = preEl.querySelector('code') || preEl;
    var nodes = Array.prototype.slice.call(codeEl.childNodes);
    if (
      nodes.length === 1 &&
      nodes[0].nodeType === 1 &&
      nodes[0].tagName === 'BR'
    ) {
      return '';
    }
    if (
      nodes.length > 0 &&
      nodes[nodes.length - 1].nodeType === 1 &&
      nodes[nodes.length - 1].tagName === 'BR'
    ) {
      nodes.pop();
    }
    var out = '';
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 3) {
        out += stripZws(n.nodeValue || '');
      } else if (n.nodeType === 1) {
        if (n.tagName === 'BR') {
          out += '\n';
        } else {
          out += stripZws(n.textContent || '');
        }
      }
    }
    return out;
  }

  function serializeListElement(listEl, depth) {
    var isOrdered = listEl.tagName === 'OL';
    var startNum = isOrdered ? parseInt(listEl.getAttribute('start') || '1', 10) || 1 : 1;
    var indent = '';
    for (var d = 0; d < depth; d++) indent += '  ';
    var lines = [];
    var itemIdx = 0;

    for (var i = 0; i < listEl.children.length; i++) {
      var li = listEl.children[i];
      if (li.tagName !== 'LI') continue;
      var marker = isOrdered ? (startNum + itemIdx) + '. ' : '- ';
      itemIdx++;

      var cb = li.querySelector(':scope > .md-task-check-wrap > .md-task-checkbox');
      var checkPrefix = cb ? (cb.checked ? '[x] ' : '[ ] ') : '';
      var inlineText = serializeBlockInlineContent(li, true);
      var itemLines = inlineText.split('\n');
      lines.push(indent + marker + checkPrefix + itemLines[0]);
      for (var k = 1; k < itemLines.length; k++) {
        lines.push(indent + '  ' + itemLines[k]);
      }

      for (var c = 0; c < li.children.length; c++) {
        var child = li.children[c];
        if (child.tagName === 'UL' || child.tagName === 'OL') {
          lines.push(serializeListElement(child, depth + 1));
        }
      }
    }
    return lines.join('\n');
  }

  function serializeBlocksContainer(containerEl) {
    var blocks = [];
    var children = containerEl.childNodes;

    for (var i = 0; i < children.length; i++) {
      var node = children[i];
      if (node.nodeType === 3) {
        var rawTxt = stripZws(node.nodeValue || '');
        if (rawTxt) blocks.push(rawTxt);
        continue;
      }
      if (node.nodeType !== 1) continue;

      var tag = node.tagName;
      if (/^H[1-6]$/.test(tag)) {
        var level = parseInt(tag[1], 10);
        var hashes = '';
        for (var h = 0; h < level; h++) hashes += '#';
        var hText = serializeBlockInlineContent(node, false);
        if (hText) {
          blocks.push(hashes + ' ' + hText);
        }
      } else if (tag === 'HR') {
        blocks.push('---');
      } else if (tag === 'PRE') {
        var lang = node.getAttribute('data-lang') || '';
        var codeBody = serializeCodeBlockElement(node);
        blocks.push('```' + lang + '\n' + codeBody + '\n```');
      } else if (tag === 'BLOCKQUOTE') {
        var innerMd = serializeBlocksContainer(node);
        if (innerMd) {
          var qLines = innerMd.split('\n').map(function (ln) {
            return ln ? '> ' + ln : '>';
          });
          blocks.push(qLines.join('\n'));
        }
      } else if (tag === 'UL' || tag === 'OL') {
        var listMd = serializeListElement(node, 0);
        if (listMd) blocks.push(listMd);
      } else if (tag === 'P' || tag === 'DIV') {
        var pText = serializeBlockInlineContent(node, false);
        if (pText) {
          blocks.push(pText);
        }
      } else {
        var otherText = serializeBlockInlineContent(node, false);
        if (otherText) blocks.push(otherText);
      }
    }

    return blocks.join('\n\n');
  }

  function serializeEditorToMarkdown(editorEl) {
    return serializeBlocksContainer(editorEl);
  }

  function createMarkdownEditor(editorEl, options) {
    var opts = options || {};
    var undoStack = [];
    var redoStack = [];
    var lastTextPushAt = 0;
    var suppressInput = false;
    var lastKeydownEnterAt = 0;

    function getSelectionRange() {
      var sel = window.getSelection();
      if (!sel || sel.rangeCount === 0) return null;
      var range = sel.getRangeAt(0);
      if (!editorEl.contains(range.startContainer) || !editorEl.contains(range.endContainer)) {
        return null;
      }
      return range;
    }

    function setCaret(node, offset) {
      var sel = window.getSelection();
      if (!sel) return;
      var range = document.createRange();
      var safeOffset = offset;
      if (node.nodeType === 3) {
        safeOffset = Math.max(0, Math.min(offset, (node.nodeValue || '').length));
      } else {
        safeOffset = Math.max(0, Math.min(offset, node.childNodes.length));
      }
      range.setStart(node, safeOffset);
      range.collapse(true);
      sel.removeAllRanges();
      sel.addRange(range);
    }

    function placeCaretAtStartOfElement(el) {
      var target = el;
      while (target && target.firstChild) {
        if (
          target.firstChild.nodeType === 1 &&
          target.firstChild.classList &&
          target.firstChild.classList.contains('md-task-check-wrap')
        ) {
          if (target.firstChild.nextSibling) {
            target = target.firstChild.nextSibling;
            continue;
          }
          setCaret(target, 1);
          return;
        }
        if (target.firstChild.nodeType === 3) {
          var v = target.firstChild.nodeValue || '';
          setCaret(target.firstChild, v.indexOf(MD_ZWS) === 0 ? 1 : 0);
          return;
        }
        if (target.firstChild.nodeType === 1 && target.firstChild.tagName === 'BR') {
          setCaret(target, 0);
          return;
        }
        target = target.firstChild;
      }
      setCaret(target || el, 0);
    }

    function placeCaretAtEndOfElement(el) {
      if (!el) return;
      var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          if (n.parentElement && n.parentElement.closest('.md-task-check-wrap')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var lastText = null;
      var cur = walker.nextNode();
      while (cur) {
        lastText = cur;
        cur = walker.nextNode();
      }
      if (lastText) {
        setCaret(lastText, (lastText.nodeValue || '').length);
        return;
      }
      var childCount = el.childNodes.length;
      if (childCount === 1 && el.firstChild.nodeType === 1 && el.firstChild.tagName === 'BR') {
        setCaret(el, 0);
      } else {
        setCaret(el, childCount);
      }
    }

    function isBlockEmpty(blockEl) {
      if (!blockEl) return true;
      if (blockEl.tagName === 'HR') return false;
      var clone = blockEl.cloneNode(true);
      var wraps = clone.querySelectorAll('.md-task-check-wrap, ul, ol');
      for (var i = 0; i < wraps.length; i++) {
        if (wraps[i].parentNode) wraps[i].parentNode.removeChild(wraps[i]);
      }
      return stripZws(clone.textContent || '') === '' && clone.querySelectorAll('br').length <= 1;
    }

    function isEditorEmpty() {
      if (editorEl.children.length === 0) {
        return stripZws(editorEl.textContent || '') === '';
      }
      if (editorEl.children.length === 1) {
        var only = editorEl.children[0];
        if (only.tagName === 'P' && isBlockEmpty(only)) {
          return true;
        }
      }
      return false;
    }

    function syncEmptyState() {
      editorEl.classList.toggle('is-empty', isEditorEmpty());
    }

    function getCaretTextOffset() {
      var range = getSelectionRange();
      if (!range) return 0;
      var total = 0;
      var found = false;
      function walk(node) {
        if (found) return;
        if (node === range.startContainer && node.nodeType === 3) {
          total += stripZws((node.nodeValue || '').slice(0, range.startOffset)).length;
          found = true;
          return;
        }
        if (node === range.startContainer && node.nodeType === 1) {
          for (var c = 0; c < range.startOffset && c < node.childNodes.length; c++) {
            walk(node.childNodes[c]);
            if (found) return;
          }
          found = true;
          return;
        }
        if (node.nodeType === 3) {
          if (node.parentElement && node.parentElement.closest('.md-task-check-wrap')) return;
          total += stripZws(node.nodeValue || '').length;
          return;
        }
        if (node.nodeType === 1) {
          if (node.classList && node.classList.contains('md-task-check-wrap')) return;
          for (var i = 0; i < node.childNodes.length; i++) {
            walk(node.childNodes[i]);
            if (found) return;
          }
        }
      }
      walk(editorEl);
      return total;
    }

    function restoreCaretTextOffset(targetOffset) {
      var remaining = Math.max(0, targetOffset);
      var walker = document.createTreeWalker(editorEl, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          if (n.parentElement && n.parentElement.closest('.md-task-check-wrap')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node = walker.nextNode();
      var lastNode = null;
      while (node) {
        lastNode = node;
        var cleanLen = stripZws(node.nodeValue || '').length;
        if (remaining <= cleanLen) {
          // Map clean offset to raw offset
          var raw = node.nodeValue || '';
          var rawIdx = 0;
          var cleanCount = 0;
          while (rawIdx < raw.length && cleanCount < remaining) {
            if (raw[rawIdx] !== MD_ZWS) cleanCount++;
            rawIdx++;
          }
          setCaret(node, rawIdx);
          return;
        }
        remaining -= cleanLen;
        node = walker.nextNode();
      }
      if (lastNode) {
        setCaret(lastNode, (lastNode.nodeValue || '').length);
      } else {
        placeCaretAtEndOfElement(editorEl.lastElementChild || editorEl);
      }
    }

    function pushUndoSnapshot(force) {
      var now = Date.now();
      var snap = {
        md: serializeEditorToMarkdown(editorEl),
        offset: getCaretTextOffset()
      };
      var top = undoStack.length ? undoStack[undoStack.length - 1] : null;
      if (!force && top && top.md === snap.md) return;
      if (!force && now - lastTextPushAt < 450 && top) {
        return;
      }
      lastTextPushAt = now;
      undoStack.push(snap);
      if (undoStack.length > 80) undoStack.shift();
      redoStack = [];
    }

    function performUndo() {
      if (undoStack.length === 0) return false;
      var currentSnap = {
        md: serializeEditorToMarkdown(editorEl),
        offset: getCaretTextOffset()
      };
      var snap = undoStack.pop();
      while (snap && snap.md === currentSnap.md && undoStack.length > 0) {
        snap = undoStack.pop();
      }
      if (!snap || snap.md === currentSnap.md) return false;
      redoStack.push(currentSnap);
      setMarkdown(snap.md, { skipUndoReset: true });
      restoreCaretTextOffset(snap.offset);
      notifyChange();
      return true;
    }

    function performRedo() {
      if (redoStack.length === 0) return false;
      var currentSnap = {
        md: serializeEditorToMarkdown(editorEl),
        offset: getCaretTextOffset()
      };
      var snap = redoStack.pop();
      undoStack.push(currentSnap);
      setMarkdown(snap.md, { skipUndoReset: true });
      restoreCaretTextOffset(snap.offset);
      notifyChange();
      return true;
    }

    function cleanZwsInEditor() {
      var range = getSelectionRange();
      var caretNode = range ? range.startContainer : null;
      var caretOffset = range ? range.startOffset : 0;

      var walker = document.createTreeWalker(editorEl, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      var cur = walker.nextNode();
      while (cur) {
        if ((cur.nodeValue || '').indexOf(MD_ZWS) !== -1) {
          nodes.push(cur);
        }
        cur = walker.nextNode();
      }

      for (var i = 0; i < nodes.length; i++) {
        var tn = nodes[i];
        var val = tn.nodeValue || '';
        var stripped = stripZws(val);
        if (stripped.length > 0) {
          if (tn === caretNode) {
            var beforeZwsCount = val.slice(0, caretOffset).split(MD_ZWS).length - 1;
            tn.nodeValue = stripped;
            setCaret(tn, caretOffset - beforeZwsCount);
          } else {
            tn.nodeValue = stripped;
          }
        }
      }
    }

    function ensureRootParagraphs() {
      if (editorEl.childNodes.length === 0) {
        var emptyP = document.createElement('p');
        emptyP.className = 'md-paragraph';
        emptyP.appendChild(document.createElement('br'));
        editorEl.appendChild(emptyP);
        return;
      }

      var range = getSelectionRange();
      var caretNode = range ? range.startContainer : null;
      var caretOffset = range ? range.startOffset : 0;

      var first = editorEl.firstChild;
      while (first) {
        var next = first.nextSibling;
        if (first.nodeType === 3) {
          var txt = first.nodeValue || '';
          var p = document.createElement('p');
          p.className = 'md-paragraph';
          editorEl.insertBefore(p, first);
          p.appendChild(first);
          if (!stripZws(txt)) {
            p.appendChild(document.createElement('br'));
          }
          if (caretNode === first) {
            setCaret(first, caretOffset);
          }
        } else if (first.nodeType === 1 && first.tagName === 'DIV') {
          var convertedP = document.createElement('p');
          convertedP.className = 'md-paragraph';
          while (first.firstChild) {
            convertedP.appendChild(first.firstChild);
          }
          if (!convertedP.firstChild) {
            convertedP.appendChild(document.createElement('br'));
          }
          editorEl.replaceChild(convertedP, first);
          if (caretNode === first) {
            setCaret(convertedP, caretOffset);
          }
        }
        first = next;
      }
    }

    function findClosestBlock(node) {
      var cur = node && node.nodeType === 3 ? node.parentElement : node;
      while (cur && cur !== editorEl) {
        var tag = cur.tagName;
        if (
          tag === 'P' ||
          /^H[1-6]$/.test(tag) ||
          tag === 'LI' ||
          tag === 'PRE'
        ) {
          return cur;
        }
        cur = cur.parentElement;
      }
      return null;
    }

    function getDirectListItemChildren(li) {
      var list = [];
      for (var i = 0; i < li.childNodes.length; i++) {
        var ch = li.childNodes[i];
        if (ch.nodeType === 1 && ch.classList && ch.classList.contains('md-task-check-wrap')) {
          continue;
        }
        if (ch.nodeType === 1 && (ch.tagName === 'UL' || ch.tagName === 'OL')) {
          break;
        }
        list.push(ch);
      }
      return list;
    }

    function isCaretAtStartOfBlock(blockEl, range) {
      if (!blockEl || !range || !range.collapsed) return false;
      var testRange = document.createRange();
      testRange.selectNodeContents(blockEl);
      var checkWrap = blockEl.querySelector(':scope > .md-task-check-wrap');
      if (checkWrap) {
        testRange.setStartAfter(checkWrap);
      }
      testRange.setEnd(range.startContainer, range.startOffset);
      var frag = testRange.cloneContents();
      var nestedLists = frag.querySelectorAll('ul, ol');
      for (var i = 0; i < nestedLists.length; i++) {
        if (nestedLists[i].parentNode) nestedLists[i].parentNode.removeChild(nestedLists[i]);
      }
      return stripZws(frag.textContent || '') === '';
    }

    function makeTaskCheckWrap(checked) {
      var checkWrap = document.createElement('span');
      checkWrap.className = 'md-task-check-wrap';
      checkWrap.setAttribute('contenteditable', 'false');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'md-task-checkbox';
      cb.checked = Boolean(checked);
      cb.setAttribute('aria-label', 'Toggle checklist item');
      cb.addEventListener('change', function () {
        var li = checkWrap.parentElement;
        if (li && li.tagName === 'LI') {
          li.classList.toggle('is-checked', cb.checked);
        }
        notifyChange();
      });
      checkWrap.appendChild(cb);
      return checkWrap;
    }

    function mergeAdjacentLists(listEl) {
      if (!listEl || !listEl.parentNode) return listEl;
      var prev = listEl.previousElementSibling;
      if (prev && prev.tagName === listEl.tagName) {
        while (listEl.firstChild) {
          prev.appendChild(listEl.firstChild);
        }
        listEl.parentNode.removeChild(listEl);
        listEl = prev;
      }
      var next = listEl.nextElementSibling;
      if (next && next.tagName === listEl.tagName) {
        while (next.firstChild) {
          listEl.appendChild(next.firstChild);
        }
        next.parentNode.removeChild(next);
      }
      return listEl;
    }

    function applyBlockTrigger(blockEl, textNode, trigger, caretOffsetInNode) {
      pushUndoSnapshot(true);
      var remainderText = (textNode.nodeValue || '').slice(trigger.prefixLength);
      var nextTextOffset = Math.max(0, (caretOffsetInNode || 0) - trigger.prefixLength);
      var keptTextNode = null;
      if (remainderText) {
        textNode.nodeValue = remainderText;
        keptTextNode = textNode;
      } else if (textNode.parentNode) {
        textNode.parentNode.removeChild(textNode);
      }

      function placeCaretAfterBlockTransform(targetEl) {
        if (keptTextNode && nextTextOffset > 0 && targetEl.contains(keptTextNode)) {
          setCaret(keptTextNode, nextTextOffset);
        } else {
          placeCaretAtStartOfElement(targetEl);
        }
      }

      if (trigger.type === 'heading') {
        var hEl = document.createElement('h' + trigger.level);
        hEl.className = 'md-heading md-h' + trigger.level;
        while (blockEl.firstChild) {
          hEl.appendChild(blockEl.firstChild);
        }
        if (!hEl.firstChild) hEl.appendChild(document.createElement('br'));
        blockEl.parentNode.replaceChild(hEl, blockEl);
        placeCaretAfterBlockTransform(hEl);
        return true;
      }

      if (trigger.type === 'ul' || trigger.type === 'ol' || trigger.type === 'task') {
        if (blockEl.tagName === 'LI' && trigger.type === 'task') {
          blockEl.className = 'md-list-item md-task-item' + (trigger.checked ? ' is-checked' : '');
          var parentList = blockEl.parentElement;
          if (parentList) parentList.classList.add('md-task-list');
          var wrap = makeTaskCheckWrap(trigger.checked);
          blockEl.insertBefore(wrap, blockEl.firstChild);
          if (blockEl.childNodes.length === 1) {
            blockEl.appendChild(document.createElement('br'));
          }
          placeCaretAfterBlockTransform(blockEl);
          return true;
        }

        var listTag = trigger.type === 'ol' ? 'ol' : 'ul';
        var listEl = document.createElement(listTag);
        listEl.className =
          'md-list ' +
          (listTag === 'ol' ? 'md-ol' : 'md-ul') +
          (trigger.type === 'task' ? ' md-task-list' : '');
        if (listTag === 'ol' && trigger.start && trigger.start !== 1) {
          listEl.setAttribute('start', String(trigger.start));
        }
        var li = document.createElement('li');
        li.className =
          'md-list-item' +
          (trigger.type === 'task' ? ' md-task-item' + (trigger.checked ? ' is-checked' : '') : '');
        if (trigger.type === 'task') {
          li.appendChild(makeTaskCheckWrap(trigger.checked));
        }
        while (blockEl.firstChild) {
          li.appendChild(blockEl.firstChild);
        }
        if (
          li.childNodes.length === 0 ||
          (li.childNodes.length === 1 && li.firstChild.nodeType === 1 && li.firstChild.classList && li.firstChild.classList.contains('md-task-check-wrap'))
        ) {
          li.appendChild(document.createElement('br'));
        }
        listEl.appendChild(li);
        blockEl.parentNode.replaceChild(listEl, blockEl);
        mergeAdjacentLists(listEl);
        placeCaretAfterBlockTransform(li);
        return true;
      }

      if (trigger.type === 'blockquote') {
        var bq = document.createElement('blockquote');
        bq.className = 'md-blockquote';
        var innerP = document.createElement('p');
        innerP.className = 'md-paragraph';
        while (blockEl.firstChild) {
          innerP.appendChild(blockEl.firstChild);
        }
        if (!innerP.firstChild) innerP.appendChild(document.createElement('br'));
        bq.appendChild(innerP);
        blockEl.parentNode.replaceChild(bq, blockEl);
        placeCaretAfterBlockTransform(innerP);
        return true;
      }

      if (trigger.type === 'code_block') {
        var pre = document.createElement('pre');
        pre.className = 'md-code-block';
        if (trigger.lang) pre.setAttribute('data-lang', trigger.lang);
        var code = document.createElement('code');
        code.setAttribute('spellcheck', 'false');
        while (blockEl.firstChild) {
          if (blockEl.firstChild.nodeType === 3) {
            code.appendChild(blockEl.firstChild);
          } else {
            var txt = stripZws(blockEl.firstChild.textContent || '');
            blockEl.removeChild(blockEl.firstChild);
            if (txt) code.appendChild(document.createTextNode(txt));
          }
        }
        if (!code.firstChild) code.appendChild(document.createElement('br'));
        pre.appendChild(code);
        blockEl.parentNode.replaceChild(pre, blockEl);
        placeCaretAfterBlockTransform(code);
        return true;
      }

      if (trigger.type === 'hr') {
        var hr = document.createElement('hr');
        hr.className = 'md-hr';
        hr.setAttribute('contenteditable', 'false');
        var nextP = document.createElement('p');
        nextP.className = 'md-paragraph';
        while (blockEl.firstChild) {
          nextP.appendChild(blockEl.firstChild);
        }
        if (!nextP.firstChild) nextP.appendChild(document.createElement('br'));
        var parent = blockEl.parentNode;
        parent.insertBefore(hr, blockEl);
        parent.replaceChild(nextP, blockEl);
        placeCaretAfterBlockTransform(nextP);
        return true;
      }

      return false;
    }

    function tryLiveBlockTrigger(triggerKey) {
      var range = getSelectionRange();
      if (!range || !range.collapsed) return false;
      var block = findClosestBlock(range.startContainer);
      if (!block || block.tagName === 'PRE') return false;
      if (range.startContainer.nodeType !== 3) return false;
      var textNode = range.startContainer;

      // Ensure textNode is the first visible content node in block
      var prev = textNode.previousSibling;
      while (prev) {
        if (prev.nodeType === 3 && stripZws(prev.nodeValue || '') === '') {
          prev = prev.previousSibling;
          continue;
        }
        if (prev.nodeType === 1 && prev.classList && prev.classList.contains('md-task-check-wrap')) {
          prev = prev.previousSibling;
          continue;
        }
        return false;
      }
      if (textNode.parentElement !== block) return false;

      var beforeCaret = (textNode.nodeValue || '').slice(0, range.startOffset);
      var cleanBeforeCaret = beforeCaret.replace(/\u00A0/g, ' ');
      if (block.tagName === 'LI') {
        if (triggerKey !== ' ' || block.classList.contains('md-task-item')) return false;
        var liTaskMatch = /^\[([ xX])\] /.exec(cleanBeforeCaret);
        if (!liTaskMatch) return false;
        return applyBlockTrigger(
          block,
          textNode,
          {
            type: 'task',
            checked: liTaskMatch[1].toLowerCase() === 'x',
            prefixLength: liTaskMatch[0].length
          },
          range.startOffset
        );
      }

      if (block.tagName !== 'P') return false;
      var trigger = detectLiveBlockTrigger(cleanBeforeCaret, triggerKey);
      if (!trigger) return false;
      if (triggerKey === 'Enter' && (textNode.nodeValue || '').slice(range.startOffset).trim() !== '') {
        return false;
      }
      return applyBlockTrigger(block, textNode, trigger, range.startOffset);
    }

    function tryMultiCharInlineTransform() {
      var range = getSelectionRange();
      if (!range || !range.collapsed || range.startContainer.nodeType !== 3) return false;
      var textNode = range.startContainer;
      if (textNode.parentElement && textNode.parentElement.closest('pre, code, a')) {
        return false;
      }
      var fullVal = textNode.nodeValue || '';
      var offset = range.startOffset;
      var beforeCaret = fullVal.slice(0, offset).replace(/\u00A0/g, ' ');
      var tokens = parseMarkdownInline(beforeCaret, [], { parseTags: false });
      var hasRichToken = false;
      for (var t = 0; t < tokens.length; t++) {
        if (tokens[t].type !== 'text') {
          hasRichToken = true;
          break;
        }
      }
      if (!hasRichToken) return false;

      pushUndoSnapshot(true);
      var frag = renderInlineTokensToFragment(tokens, { forEditor: true });
      var lastInserted = frag.lastChild;
      var afterStr = fullVal.slice(offset);
      var parent = textNode.parentNode;
      parent.insertBefore(frag, textNode);

      if (afterStr) {
        var afterNode = document.createTextNode(afterStr);
        parent.insertBefore(afterNode, textNode);
        parent.removeChild(textNode);
        setCaret(afterNode, 0);
      } else {
        parent.removeChild(textNode);
        if (lastInserted && lastInserted.nodeType === 3) {
          setCaret(lastInserted, (lastInserted.nodeValue || '').length);
        } else if (lastInserted) {
          var zws = document.createTextNode(MD_ZWS);
          lastInserted.parentNode.insertBefore(zws, lastInserted.nextSibling);
          setCaret(zws, 1);
        }
      }
      return true;
    }

    function tryLiveInlineTrigger() {
      var range = getSelectionRange();
      if (!range || !range.collapsed || range.startContainer.nodeType !== 3) return false;
      var textNode = range.startContainer;
      if (textNode.parentElement && textNode.parentElement.closest('pre, code, a')) {
        return false;
      }
      var fullVal = textNode.nodeValue || '';
      var offset = range.startOffset;
      var beforeCaret = fullVal.slice(0, offset);
      var match = detectLiveInlineTrigger(beforeCaret);
      if (!match) return false;

      pushUndoSnapshot(true);

      var beforeStr = fullVal.slice(0, match.start);
      var afterStr = fullVal.slice(offset);

      var formattedEl;
      if (match.type === 'code') {
        formattedEl = document.createElement('code');
        formattedEl.className = 'md-inline-code';
        formattedEl.textContent = match.text;
      } else if (match.type === 'link') {
        formattedEl = document.createElement('a');
        formattedEl.className = 'md-link';
        formattedEl.href = match.href;
        formattedEl.target = '_blank';
        formattedEl.rel = 'noopener noreferrer';
        formattedEl.title = match.href + ' (⌘/Ctrl + click to open)';
        formattedEl.textContent = match.text;
      } else if (match.type === 'strong_em') {
        formattedEl = document.createElement('strong');
        var innerEm = document.createElement('em');
        innerEm.textContent = match.text;
        formattedEl.appendChild(innerEm);
      } else if (match.type === 'strong') {
        formattedEl = document.createElement('strong');
        formattedEl.textContent = match.text;
      } else if (match.type === 'em') {
        formattedEl = document.createElement('em');
        formattedEl.textContent = match.text;
      } else if (match.type === 'del') {
        formattedEl = document.createElement('del');
        formattedEl.textContent = match.text;
      } else {
        return false;
      }

      var parent = textNode.parentNode;
      if (beforeStr) {
        parent.insertBefore(document.createTextNode(beforeStr), textNode);
      }
      parent.insertBefore(formattedEl, textNode);

      var afterNode;
      var nextOffset = 0;
      if (afterStr) {
        afterNode = document.createTextNode(afterStr);
        nextOffset = 0;
      } else {
        afterNode = document.createTextNode(MD_ZWS);
        nextOffset = 1;
      }
      parent.insertBefore(afterNode, textNode);
      parent.removeChild(textNode);
      setCaret(afterNode, nextOffset);
      return true;
    }

    function splitBlockAtCaret(blockEl, targetTagName) {
      var range = getSelectionRange();
      if (!range) return null;
      var newBlock = document.createElement(targetTagName);
      newBlock.className =
        targetTagName === 'li'
          ? 'md-list-item'
          : targetTagName === 'p'
            ? 'md-paragraph'
            : '';

      var afterRange = document.createRange();
      afterRange.setStart(range.startContainer, range.startOffset);
      afterRange.setEnd(blockEl, blockEl.childNodes.length);

      // Keep nested lists in original li if splitting an li
      var nestedLists = [];
      if (blockEl.tagName === 'LI') {
        for (var c = 0; c < blockEl.children.length; c++) {
          if (blockEl.children[c].tagName === 'UL' || blockEl.children[c].tagName === 'OL') {
            nestedLists.push(blockEl.children[c]);
          }
        }
      }

      var trailingFrag = afterRange.extractContents();
      // Remove any nested lists accidentally extracted into trailingFrag and put them on newBlock
      newBlock.appendChild(trailingFrag);

      if (blockEl.tagName === 'LI' && blockEl.classList.contains('md-task-item') && targetTagName === 'li') {
        newBlock.className = 'md-list-item md-task-item';
        newBlock.insertBefore(makeTaskCheckWrap(false), newBlock.firstChild);
      }

      // Clean trailing sentinel <br> or empty nodes
      var hasContentInOld = !isBlockEmpty(blockEl);
      if (!hasContentInOld) {
        var checkKeep = blockEl.querySelector(':scope > .md-task-check-wrap');
        blockEl.textContent = '';
        if (checkKeep) blockEl.appendChild(checkKeep);
        blockEl.appendChild(document.createElement('br'));
        for (var nl = 0; nl < nestedLists.length; nl++) {
          blockEl.appendChild(nestedLists[nl]);
        }
      }

      var newCheck = newBlock.querySelector(':scope > .md-task-check-wrap');
      if (isBlockEmpty(newBlock)) {
        newBlock.textContent = '';
        if (newCheck) newBlock.appendChild(newCheck);
        newBlock.appendChild(document.createElement('br'));
      }

      blockEl.parentNode.insertBefore(newBlock, blockEl.nextSibling);
      placeCaretAtStartOfElement(newBlock);
      return newBlock;
    }

    function outdentListItem(li) {
      var list = li.parentElement;
      if (!list || (list.tagName !== 'UL' && list.tagName !== 'OL')) return false;
      var parentLi = list.parentElement;
      if (parentLi && parentLi.tagName === 'LI') {
        // Move following siblings of li into a child list of li
        var tailSiblings = [];
        var sib = li.nextElementSibling;
        while (sib) {
          tailSiblings.push(sib);
          sib = sib.nextElementSibling;
        }
        if (tailSiblings.length > 0) {
          var subList = document.createElement(list.tagName.toLowerCase());
          subList.className = list.className;
          for (var s = 0; s < tailSiblings.length; s++) {
            subList.appendChild(tailSiblings[s]);
          }
          li.appendChild(subList);
        }
        parentLi.parentElement.insertBefore(li, parentLi.nextSibling);
        if (list.children.length === 0 && list.parentNode) {
          list.parentNode.removeChild(list);
        }
        placeCaretAtStartOfElement(li);
        return true;
      }

      // Exit top-level list to <p>
      var p = document.createElement('p');
      p.className = 'md-paragraph';
      var inlineKids = getDirectListItemChildren(li);
      for (var k = 0; k < inlineKids.length; k++) {
        p.appendChild(inlineKids[k]);
      }
      if (isBlockEmpty(p)) {
        p.textContent = '';
        p.appendChild(document.createElement('br'));
      }

      var afterLis = [];
      var curSib = li.nextElementSibling;
      while (curSib) {
        afterLis.push(curSib);
        curSib = curSib.nextElementSibling;
      }

      var container = list.parentNode;
      var insertAnchor = list.nextSibling;
      if (li.parentNode) li.parentNode.removeChild(li);

      if (afterLis.length > 0) {
        var newList = document.createElement(list.tagName.toLowerCase());
        newList.className = list.className;
        for (var a = 0; a < afterLis.length; a++) {
          newList.appendChild(afterLis[a]);
        }
        container.insertBefore(p, insertAnchor);
        container.insertBefore(newList, insertAnchor);
      } else {
        container.insertBefore(p, insertAnchor);
      }

      if (list.children.length === 0 && list.parentNode) {
        list.parentNode.removeChild(list);
      }
      placeCaretAtStartOfElement(p);
      return true;
    }

    function indentListItem(li) {
      var prevLi = li.previousElementSibling;
      if (!prevLi || prevLi.tagName !== 'LI') return false;
      var parentList = li.parentElement;
      var targetSubList = null;
      for (var c = prevLi.children.length - 1; c >= 0; c--) {
        if (prevLi.children[c].tagName === 'UL' || prevLi.children[c].tagName === 'OL') {
          targetSubList = prevLi.children[c];
          break;
        }
      }
      if (!targetSubList) {
        targetSubList = document.createElement(parentList.tagName.toLowerCase());
        targetSubList.className = parentList.className;
        prevLi.appendChild(targetSubList);
      }
      targetSubList.appendChild(li);
      placeCaretAtEndOfElement(li);
      return true;
    }

    function exitBlockquoteParagraph(pEl) {
      var bq = pEl.parentElement;
      if (!bq || bq.tagName !== 'BLOCKQUOTE') return false;
      var afterPs = [];
      var sib = pEl.nextElementSibling;
      while (sib) {
        afterPs.push(sib);
        sib = sib.nextElementSibling;
      }
      if (pEl.parentNode) pEl.parentNode.removeChild(pEl);

      var newP = document.createElement('p');
      newP.className = 'md-paragraph';
      newP.appendChild(document.createElement('br'));

      var container = bq.parentNode;
      var anchor = bq.nextSibling;
      container.insertBefore(newP, anchor);

      if (afterPs.length > 0) {
        var nextBq = document.createElement('blockquote');
        nextBq.className = 'md-blockquote';
        for (var i = 0; i < afterPs.length; i++) {
          nextBq.appendChild(afterPs[i]);
        }
        container.insertBefore(nextBq, anchor);
      }
      if (bq.children.length === 0 && bq.parentNode) {
        bq.parentNode.removeChild(bq);
      }
      placeCaretAtStartOfElement(newP);
      return true;
    }

    function toggleInlineFormat(tagName) {
      var range = getSelectionRange();
      if (!range) return false;
      var block = findClosestBlock(range.startContainer);
      if (block && block.tagName === 'PRE') return false;

      var upperTag = tagName.toUpperCase();
      var ancestor =
        range.startContainer.nodeType === 3
          ? range.startContainer.parentElement
          : range.startContainer;
      var existing = ancestor && typeof ancestor.closest === 'function' ? ancestor.closest(tagName) : null;

      if (range.collapsed) {
        if (existing && editorEl.contains(existing)) {
          // Exit existing inline tag
          var nextSibling = existing.nextSibling;
          if (!nextSibling || nextSibling.nodeType !== 3) {
            nextSibling = document.createTextNode(MD_ZWS);
            existing.parentNode.insertBefore(nextSibling, existing.nextSibling);
            setCaret(nextSibling, 1);
          } else {
            setCaret(nextSibling, (nextSibling.nodeValue || '').indexOf(MD_ZWS) === 0 ? 1 : 0);
          }
          return true;
        }
        return false;
      }

      if (findClosestBlock(range.startContainer) !== findClosestBlock(range.endContainer)) {
        return false;
      }

      pushUndoSnapshot(true);

      if (existing && editorEl.contains(existing) && existing.contains(range.endContainer)) {
        // Unwrap entire inline tag
        var parent = existing.parentNode;
        var firstChild = existing.firstChild;
        var lastChild = existing.lastChild;
        while (existing.firstChild) {
          parent.insertBefore(existing.firstChild, existing);
        }
        parent.removeChild(existing);
        if (firstChild && lastChild) {
          var sel = window.getSelection();
          var r = document.createRange();
          r.setStartBefore(firstChild);
          r.setEndAfter(lastChild);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        notifyChange();
        return true;
      }

      var selectedText = range.toString();
      if (!selectedText) return false;
      var el = document.createElement(tagName.toLowerCase());
      if (upperTag === 'CODE') el.className = 'md-inline-code';
      var frag = range.extractContents();
      // Flatten same nested tag
      var nested = frag.querySelectorAll(tagName.toLowerCase());
      for (var n = 0; n < nested.length; n++) {
        var np = nested[n].parentNode;
        while (nested[n].firstChild) np.insertBefore(nested[n].firstChild, nested[n]);
        np.removeChild(nested[n]);
      }
      el.appendChild(frag);
      range.insertNode(el);

      var afterZws = document.createTextNode(MD_ZWS);
      el.parentNode.insertBefore(afterZws, el.nextSibling);
      var newRange = document.createRange();
      newRange.selectNodeContents(el);
      var sel2 = window.getSelection();
      sel2.removeAllRanges();
      sel2.addRange(newRange);
      notifyChange();
      return true;
    }

    function handleEnter(isShift) {
      var range = getSelectionRange();
      if (!range) return false;
      if (!range.collapsed) {
        pushUndoSnapshot(true);
        range.deleteContents();
        range = getSelectionRange();
      }
      var block = findClosestBlock(range.startContainer);
      if (!block) {
        ensureRootParagraphs();
        block = editorEl.firstElementChild;
      }

      if (block.tagName === 'PRE') {
        pushUndoSnapshot(true);
        if (isShift) {
          var postPreP = document.createElement('p');
          postPreP.className = 'md-paragraph';
          postPreP.appendChild(document.createElement('br'));
          block.parentNode.insertBefore(postPreP, block.nextSibling);
          placeCaretAtStartOfElement(postPreP);
        } else {
          var codeEl = block.querySelector('code') || block;
          if (codeEl.childNodes.length === 1 && codeEl.firstChild.nodeType === 1 && codeEl.firstChild.tagName === 'BR') {
            codeEl.textContent = '';
          }
          var nlNode = document.createTextNode('\n');
          var curR = getSelectionRange();
          curR.insertNode(nlNode);
          if (!nlNode.nextSibling) {
            codeEl.appendChild(document.createElement('br'));
          }
          setCaret(nlNode, 1);
        }
        notifyChange();
        return true;
      }

      if (isShift) {
        pushUndoSnapshot(true);
        var br = document.createElement('br');
        range.insertNode(br);
        var afterBr = br.nextSibling;
        if (!afterBr || (afterBr.nodeType === 3 && stripZws(afterBr.nodeValue || '') === '')) {
          var zws = document.createTextNode(MD_ZWS);
          br.parentNode.insertBefore(zws, br.nextSibling);
          if (!zws.nextSibling) {
            br.parentNode.insertBefore(document.createElement('br'), zws.nextSibling);
          }
          setCaret(zws, 1);
        } else if (afterBr.nodeType === 3) {
          setCaret(afterBr, 0);
        } else {
          setCaret(br.parentNode, Array.prototype.indexOf.call(br.parentNode.childNodes, br) + 1);
        }
        notifyChange();
        return true;
      }

      if (tryLiveBlockTrigger('Enter')) {
        notifyChange();
        return true;
      }

      pushUndoSnapshot(true);
      if (block.tagName === 'LI') {
        if (isBlockEmpty(block)) {
          outdentListItem(block);
        } else {
          splitBlockAtCaret(block, 'li');
        }
        notifyChange();
        return true;
      }

      if (block.parentElement && block.parentElement.tagName === 'BLOCKQUOTE' && isBlockEmpty(block)) {
        exitBlockquoteParagraph(block);
        notifyChange();
        return true;
      }

      splitBlockAtCaret(block, 'p');
      notifyChange();
      return true;
    }

    function handleBeforeInput(e) {
      if (suppressInput) return;
      var type = e.inputType || '';
      if (
        type === 'insertParagraph' ||
        type === 'insertLineBreak' ||
        (type === 'insertText' && e.data === '\n')
      ) {
        e.preventDefault();
        if (Date.now() - lastKeydownEnterAt < 40) {
          return;
        }
        lastKeydownEnterAt = 0;
        handleEnter(type === 'insertLineBreak');
      }
    }

    function handleKeydown(e) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (typeof opts.onSubmit === 'function') opts.onSubmit();
        return;
      }

      // Let autocomplete or caller inspect keydown first
      if (typeof opts.onKeyDown === 'function') {
        opts.onKeyDown(e);
        if (e.defaultPrevented) return;
      }

      var mod = e.metaKey || e.ctrlKey;
      if (mod && !e.altKey) {
        var lower = e.key.toLowerCase();
        if (lower === 'z' && !e.shiftKey) {
          e.preventDefault();
          performUndo();
          return;
        }
        if ((lower === 'z' && e.shiftKey) || (lower === 'y' && !e.shiftKey)) {
          e.preventDefault();
          performRedo();
          return;
        }
        if (lower === 'b' && !e.shiftKey) {
          e.preventDefault();
          toggleInlineFormat('strong');
          return;
        }
        if (lower === 'i' && !e.shiftKey) {
          e.preventDefault();
          toggleInlineFormat('em');
          return;
        }
        if ((lower === 'e' || e.key === '`') && !e.shiftKey) {
          e.preventDefault();
          toggleInlineFormat('code');
          return;
        }
        if (lower === 'x' && e.shiftKey) {
          e.preventDefault();
          toggleInlineFormat('del');
          return;
        }
      }

      if (e.key === 'Escape') {
        if (typeof opts.onEscape === 'function') {
          opts.onEscape(e);
        }
        return;
      }

      var range = getSelectionRange();
      if (!range) return;
      var block = findClosestBlock(range.startContainer);

      if (e.key === 'Tab') {
        if (block && block.tagName === 'LI') {
          e.preventDefault();
          pushUndoSnapshot(true);
          if (e.shiftKey) {
            outdentListItem(block);
          } else {
            indentListItem(block);
          }
          notifyChange();
          return;
        }
        if (block && block.tagName === 'PRE') {
          e.preventDefault();
          pushUndoSnapshot(true);
          range.deleteContents();
          var tabNode = document.createTextNode('  ');
          range.insertNode(tabNode);
          setCaret(tabNode, 2);
          notifyChange();
          return;
        }
      }

      if (e.key === 'Enter') {
        e.preventDefault();
        lastKeydownEnterAt = Date.now();
        handleEnter(Boolean(e.shiftKey));
        return;
      }

      if (e.key === 'Backspace' && range.collapsed) {
        // Handle backspace right after ZWS guard node
        if (
          range.startContainer.nodeType === 3 &&
          range.startContainer.nodeValue === MD_ZWS &&
          range.startOffset === 1
        ) {
          var zwsNode = range.startContainer;
          var prevInline = zwsNode.previousSibling;
          if (prevInline && prevInline.nodeType === 1 && prevInline.tagName !== 'BR') {
            e.preventDefault();
            pushUndoSnapshot(true);
            zwsNode.parentNode.removeChild(zwsNode);
            placeCaretAtEndOfElement(prevInline);
            var endR = getSelectionRange();
            if (endR && endR.startContainer.nodeType === 3 && endR.startOffset > 0) {
              var tn = endR.startContainer;
              tn.nodeValue = tn.nodeValue.slice(0, endR.startOffset - 1) + tn.nodeValue.slice(endR.startOffset);
              setCaret(tn, endR.startOffset - 1);
              if (stripZws(prevInline.textContent || '') === '' && prevInline.parentNode) {
                var pp = prevInline.parentNode;
                pp.removeChild(prevInline);
                if (!pp.firstChild) pp.appendChild(document.createElement('br'));
              }
            }
            notifyChange();
            return;
          }
        }

        if (block && isCaretAtStartOfBlock(block, range)) {
          if (/^H[1-6]$/.test(block.tagName)) {
            e.preventDefault();
            pushUndoSnapshot(true);
            var normP = document.createElement('p');
            normP.className = 'md-paragraph';
            while (block.firstChild) normP.appendChild(block.firstChild);
            if (!normP.firstChild) normP.appendChild(document.createElement('br'));
            block.parentNode.replaceChild(normP, block);
            placeCaretAtStartOfElement(normP);
            notifyChange();
            return;
          }
          if (block.tagName === 'LI') {
            e.preventDefault();
            pushUndoSnapshot(true);
            if (block.classList.contains('md-task-item')) {
              block.classList.remove('md-task-item', 'is-checked');
              var cw = block.querySelector(':scope > .md-task-check-wrap');
              if (cw) block.removeChild(cw);
              placeCaretAtStartOfElement(block);
            } else {
              outdentListItem(block);
            }
            notifyChange();
            return;
          }
          if (
            block.tagName === 'P' &&
            block.parentElement &&
            block.parentElement.tagName === 'BLOCKQUOTE' &&
            block === block.parentElement.firstElementChild
          ) {
            e.preventDefault();
            pushUndoSnapshot(true);
            var bqParent = block.parentElement;
            bqParent.parentNode.insertBefore(block, bqParent);
            if (bqParent.children.length === 0 && bqParent.parentNode) {
              bqParent.parentNode.removeChild(bqParent);
            }
            placeCaretAtStartOfElement(block);
            notifyChange();
            return;
          }
          if (block.tagName === 'PRE' && isBlockEmpty(block)) {
            e.preventDefault();
            pushUndoSnapshot(true);
            var pFromPre = document.createElement('p');
            pFromPre.className = 'md-paragraph';
            pFromPre.appendChild(document.createElement('br'));
            block.parentNode.replaceChild(pFromPre, block);
            placeCaretAtStartOfElement(pFromPre);
            notifyChange();
            return;
          }
          if (
            block.tagName === 'P' &&
            block.previousElementSibling &&
            block.previousElementSibling.tagName === 'HR'
          ) {
            e.preventDefault();
            pushUndoSnapshot(true);
            editorEl.removeChild(block.previousElementSibling);
            placeCaretAtStartOfElement(block);
            notifyChange();
            return;
          }
        }
      }
    }

    function handleInput(e) {
      if (suppressInput) return;
      cleanZwsInEditor();
      ensureRootParagraphs();

      tryLiveBlockTrigger(' ');
      if (e && e.data && e.data.length > 1) {
        if (!tryMultiCharInlineTransform()) {
          tryLiveInlineTrigger();
        }
      } else {
        tryLiveInlineTrigger();
      }
      pushUndoSnapshot(false);
      notifyChange();
    }

    function handlePaste(e) {
      var text = e.clipboardData ? e.clipboardData.getData('text/plain') : '';
      if (!text) return;
      e.preventDefault();
      pushUndoSnapshot(true);

      var range = getSelectionRange();
      if (!range) return;
      if (!range.collapsed) {
        range.deleteContents();
      }
      var block = findClosestBlock(range.startContainer);
      if (block && block.tagName === 'PRE') {
        var cleanTxt = text.replace(/\r\n?/g, '\n');
        var tn = document.createTextNode(cleanTxt);
        range.insertNode(tn);
        setCaret(tn, cleanTxt.length);
        notifyChange();
        return;
      }

      var normalized = text.replace(/\r\n?/g, '\n');
      var parsedBlocks = parseMarkdownBlocks(normalized);
      if (
        parsedBlocks.length === 1 &&
        parsedBlocks[0].type === 'paragraph' &&
        normalized.indexOf('\n') === -1
      ) {
        var inlineFrag = renderInlineTokensToFragment(
          parseMarkdownInline(normalized, [], { parseTags: false }),
          { forEditor: true }
        );
        var lastInserted = inlineFrag.lastChild;
        range.insertNode(inlineFrag);
        if (lastInserted) {
          if (lastInserted.nodeType === 3) {
            setCaret(lastInserted, (lastInserted.nodeValue || '').length);
          } else {
            var afterPasteZws = document.createTextNode(MD_ZWS);
            lastInserted.parentNode.insertBefore(afterPasteZws, lastInserted.nextSibling);
            setCaret(afterPasteZws, 1);
          }
        }
        notifyChange();
        return;
      }

      // Multi-block or block-level markdown paste
      if (!block) {
        ensureRootParagraphs();
        block = editorEl.firstElementChild;
      }
      var frag = renderMarkdownBlocksToFragment(
        parsedBlocks,
        {
          forEditor: true,
          knownTagPaths: [],
          parseTags: false,
          onEditorTaskToggle: notifyChange
        },
        { count: 0 }
      );
      var lastBlock = frag.lastElementChild;
      if (isBlockEmpty(block) && block.parentNode === editorEl) {
        editorEl.replaceChild(frag, block);
      } else {
        var anchorBlock = block.parentElement && block.parentElement.tagName === 'BLOCKQUOTE'
          ? block.parentElement
          : block.closest('ul, ol') || block;
        anchorBlock.parentNode.insertBefore(frag, anchorBlock.nextSibling);
      }
      if (lastBlock) {
        if (lastBlock.tagName === 'HR') {
          var tailP = document.createElement('p');
          tailP.className = 'md-paragraph';
          tailP.appendChild(document.createElement('br'));
          lastBlock.parentNode.insertBefore(tailP, lastBlock.nextSibling);
          placeCaretAtStartOfElement(tailP);
        } else {
          placeCaretAtEndOfElement(lastBlock);
        }
      }
      notifyChange();
    }

    function handleClick(e) {
      var link = e.target && typeof e.target.closest === 'function' ? e.target.closest('a.md-link') : null;
      if (link && editorEl.contains(link)) {
        if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          var href = link.getAttribute('href');
          if (href) window.open(href, '_blank', 'noopener,noreferrer');
        } else {
          e.preventDefault();
        }
      }
    }

    function notifyChange() {
      syncEmptyState();
      if (typeof opts.onChange === 'function') {
        opts.onChange(serializeEditorToMarkdown(editorEl));
      }
    }

    function setMarkdown(md, setOpts) {
      suppressInput = true;
      renderMarkdownIntoElement(editorEl, md || '', {
        forEditor: true,
        knownTagPaths: [],
        parseTags: false,
        onEditorTaskToggle: notifyChange
      });
      suppressInput = false;
      syncEmptyState();
      if (!setOpts || !setOpts.skipUndoReset) {
        undoStack = [{ md: serializeEditorToMarkdown(editorEl), offset: 0 }];
        redoStack = [];
      }
    }

    function clear() {
      setMarkdown('');
    }

    function getMarkdown() {
      return serializeEditorToMarkdown(editorEl);
    }

    function getPlainText() {
      return markdownToPlainText(getMarkdown());
    }

    function getActiveTagTokenFromCaret() {
      var range = getSelectionRange();
      if (!range || !range.collapsed || range.startContainer.nodeType !== 3) return null;
      var textNode = range.startContainer;
      if (textNode.parentElement && textNode.parentElement.closest('pre, code, a')) {
        return null;
      }
      var rawBefore = (textNode.nodeValue || '').slice(0, range.startOffset);
      var lastHash = rawBefore.lastIndexOf('#');
      if (lastHash === -1) return null;

      if (lastHash > 0) {
        var chBefore = rawBefore[lastHash - 1];
        if (chBefore !== MD_ZWS && !/[\s(\[{"',;*+]/.test(chBefore)) {
          return null;
        }
      } else {
        // Check preceding sibling in same block if # is at offset 0 of textNode
        var prev = textNode.previousSibling;
        while (prev && prev.nodeType === 3 && stripZws(prev.nodeValue || '') === '') {
          prev = prev.previousSibling;
        }
        if (prev && !(prev.nodeType === 1 && prev.classList && prev.classList.contains('md-task-check-wrap'))) {
          var prevText = stripZws(prev.textContent || '');
          if (prevText && !/[\s(\[{"',;*+]$/.test(prevText) && !(prev.nodeType === 1 && prev.tagName === 'BR')) {
            return null;
          }
        }
      }

      var fragment = stripZws(rawBefore.slice(lastHash + 1));
      if (/[,;!?()[\]{}]/.test(fragment)) {
        return null;
      }

      return {
        start: lastHash,
        end: range.startOffset,
        query: fragment.trim().toLowerCase(),
        textNode: textNode
      };
    }

    function replaceTagToken(tokenInfo, insertionText) {
      if (!tokenInfo || !tokenInfo.textNode || !editorEl.contains(tokenInfo.textNode)) return;
      pushUndoSnapshot(true);
      var tn = tokenInfo.textNode;
      var val = tn.nodeValue || '';
      var before = val.slice(0, tokenInfo.start);
      var after = val.slice(tokenInfo.end);
      var needsSpace = after.length === 0 || !/^\s/.test(after);
      var fullInsert = insertionText + (needsSpace ? ' ' : '');
      tn.nodeValue = before + fullInsert + after;
      setCaret(tn, before.length + fullInsert.length);
      notifyChange();
    }

    editorEl.addEventListener('keydown', handleKeydown);
    editorEl.addEventListener('beforeinput', handleBeforeInput);
    editorEl.addEventListener('input', handleInput);
    editorEl.addEventListener('paste', handlePaste);
    editorEl.addEventListener('click', handleClick);
    editorEl.addEventListener('blur', function () {
      if (typeof opts.onBlur === 'function') opts.onBlur();
    });

    setMarkdown(opts.initialMarkdown || '');

    return {
      element: editorEl,
      getMarkdown: getMarkdown,
      getPlainText: getPlainText,
      setMarkdown: setMarkdown,
      clear: clear,
      isEmpty: isEditorEmpty,
      focus: function () {
        editorEl.focus();
      },
      focusEnd: function () {
        editorEl.focus();
        placeCaretAtEndOfElement(editorEl.lastElementChild || editorEl);
      },
      getActiveTagToken: getActiveTagTokenFromCaret,
      replaceTagToken: replaceTagToken
    };
  }

  // =========================================================================
  // Composer Live Clock, Preview & Tag Autocomplete
  // =========================================================================

  function updateComposerClock() {
    var now = Date.now();
    var tz = getLocalTimezoneInfo(now);
    dom.composerClock.textContent = formatTime(now, true);
    dom.composerClock.title = tz.tooltip;
    if (dom.composerTimezone) {
      dom.composerTimezone.textContent = tz.label;
      dom.composerTimezone.title = tz.tooltip;
    }
    if (dom.composerMinifiedClock) {
      dom.composerMinifiedClock.textContent = formatTime(now, false) + ' ' + tz.compact;
      dom.composerMinifiedClock.title = tz.tooltip;
    }
  }

  function updateComposerMinifiedBar() {
    if (!dom.composerMinifiedBar) return;
    var bodyDraft = composerEditor ? composerEditor.getPlainText().trim() : '';
    var headerDraft = dom.composerHeader.value.trim();
    var draft = bodyDraft || headerDraft;

    if (draft) {
      var collapsed = draft.replace(/\s+/g, ' ');
      dom.composerMinifiedText.textContent = collapsed;
      dom.composerMinifiedText.classList.add('has-draft');
    } else {
      dom.composerMinifiedText.textContent = state.composerTaskActive
        ? 'Write a task…'
        : 'Write a snippet…';
      dom.composerMinifiedText.classList.remove('has-draft');
    }

    var activeTag = getActiveInheritedTag();
    if (activeTag) {
      dom.composerMinifiedTag.textContent = '#' + activeTag;
      dom.composerMinifiedTag.title = 'New snippets inherit #' + activeTag;
      dom.composerMinifiedTag.hidden = false;
    } else {
      dom.composerMinifiedTag.textContent = '';
      dom.composerMinifiedTag.title = '';
      dom.composerMinifiedTag.hidden = true;
    }

    dom.composerMinifiedTask.hidden = !state.composerTaskActive;
  }

  function updateStickyOffsets() {
    var topOffset = 0;
    document.documentElement.style.setProperty('--topbar-height', topOffset + 'px');
    document.documentElement.style.setProperty('--toolbar-float-top', TOOLBAR_FLOAT_TOP + 'px');
    var dayHeaderTop = state.toolbarFloating
      ? TOOLBAR_FLOAT_BOTTOM + 6
      : state.composerFloating
        ? 60
        : 0;
    document.documentElement.style.setProperty('--day-header-top', dayHeaderTop + 'px');
    // Solid shade behind the floating composer: reach the toolbar when it
    // floats too, otherwise reach the sticky day header so no content peeks
    // through the gap between the bars.
    var composerShade = state.toolbarFloating ? TOOLBAR_FLOAT_TOP : Math.max(dayHeaderTop, 54);
    document.documentElement.style.setProperty('--composer-shade-height', composerShade + 'px');
    return topOffset;
  }

  // The minified composer occupies 8px padding + ~44px card; the floating
  // toolbar sits right below it (6px padding + ~40px minified bar).
  var TOOLBAR_FLOAT_TOP = 52;
  var TOOLBAR_FLOAT_BOTTOM = TOOLBAR_FLOAT_TOP + 6 + 40;

  var VIEW_MODE_LABELS = { timeline: 'Timeline', list: 'List', day: 'Day' };
  var DAY_SCROLL_DELAY_MS = 320;
  var DAY_SCROLL_COOLDOWN_MS = 550;
  var DAY_SCROLL_SETTLE_MS = 140;
  var DAY_SCROLL_BOUNDARY_COOLDOWN_MS = 900;
  var PRIORITY_LABELS = { none: 'No', low: 'Low', normal: 'Normal', medium: 'Medium', high: 'High' };
  var PRIORITY_FULL_LABELS = {
    none: 'No Priority',
    low: 'Low Priority',
    normal: 'Normal Priority',
    medium: 'Medium Priority',
    high: 'High Priority'
  };

  function formatPriorityFilterSummary(selected) {
    if (!Array.isArray(selected) || selected.length === 0) {
      return { text: 'All Priorities', title: 'Filter timeline by priority' };
    }
    var fullList = selected.map(function (p) {
      return PRIORITY_FULL_LABELS[p] || p;
    });
    if (selected.length === 1) {
      return {
        text: fullList[0],
        title: 'Filtering by ' + fullList[0]
      };
    }
    if (selected.length === 2) {
      var shortPair = selected
        .map(function (p) {
          return p === 'none' ? 'No Priority' : PRIORITY_LABELS[p] || p;
        })
        .join(', ');
      return {
        text: shortPair,
        title: 'Filtering by ' + fullList.join(', ')
      };
    }
    return {
      text: selected.length + ' Priorities',
      title: 'Filtering by ' + fullList.join(', ')
    };
  }

  function appendToolbarChip(label, isActive, title) {
    var chip = document.createElement('span');
    chip.className = 'toolbar-minified-chip' + (isActive ? ' is-active' : '');
    chip.textContent = label;
    if (title) chip.title = title;
    dom.toolbarMinifiedChips.appendChild(chip);
  }

  function updateToolbarMinifiedBar() {
    if (!dom.toolbarMinifiedBar) return;
    var query = (state.searchQuery || '').trim();
    if (query) {
      dom.toolbarMinifiedText.textContent = query;
      dom.toolbarMinifiedText.classList.add('has-query');
    } else {
      dom.toolbarMinifiedText.textContent = 'Search snippets or #tags…';
      dom.toolbarMinifiedText.classList.remove('has-query');
    }

    while (dom.toolbarMinifiedChips.firstChild) {
      dom.toolbarMinifiedChips.removeChild(dom.toolbarMinifiedChips.firstChild);
    }
    if (state.priorityFilter.length > 0) {
      var summary = formatPriorityFilterSummary(state.priorityFilter);
      var chipText =
        state.priorityFilter.length === 1
          ? state.priorityFilter[0] === 'none'
            ? 'No priority'
            : (PRIORITY_LABELS[state.priorityFilter[0]] || state.priorityFilter[0]) + ' priority'
          : summary.text;
      appendToolbarChip(chipText, true, summary.title);
    }
    var mode = state.prefs.viewMode;
    appendToolbarChip(VIEW_MODE_LABELS[mode] || 'Timeline', false, 'View mode');
    var activeSort = getActiveSortOrder();
    var sortLabel = isUpcomingDueTimelineFilter()
      ? activeSort === 'asc'
        ? 'Soonest first'
        : 'Furthest first'
      : activeSort === 'asc'
        ? 'Oldest first'
        : 'Newest first';
    appendToolbarChip(sortLabel, false, 'Order');
  }

  function applyToolbarFloatingClasses() {
    var isMinified = state.toolbarFloating && !state.toolbarExpandedWhileScrolled;
    var isExpandedFloating = state.toolbarFloating && state.toolbarExpandedWhileScrolled;

    dom.toolbarStickyWrap.classList.toggle('is-floating', state.toolbarFloating);
    dom.timelineToolbar.classList.toggle('is-floating', state.toolbarFloating);
    dom.timelineToolbar.classList.toggle('is-minified', isMinified);

    dom.toolbarMinifiedBar.hidden = !isMinified;
    dom.toolbarMinifiedBar.setAttribute('aria-expanded', isMinified ? 'false' : 'true');
    dom.toolbarFull.hidden = isMinified;
    dom.toolbarMinimizeBtn.hidden = !isExpandedFloating;

    updateToolbarMinifiedBar();
    updateStickyOffsets();
  }

  function expandFloatingToolbar() {
    if (!state.toolbarFloating) {
      dom.searchInput.focus();
      return;
    }
    state.toolbarExpandedWhileScrolled = true;
    applyToolbarFloatingClasses();
    dom.searchInput.focus();
  }

  function collapseFloatingToolbar() {
    state.toolbarExpandedWhileScrolled = false;
    applyToolbarFloatingClasses();
  }

  function syncToolbarFloatingState() {
    if (!dom.toolbarStickyWrap || !dom.toolbarSpacer) return;

    if (!state.toolbarFloating) {
      if (!state.composerFloating) return;
      var rect = dom.toolbarStickyWrap.getBoundingClientRect();
      if (rect.bottom <= TOOLBAR_FLOAT_BOTTOM) {
        state.toolbarDockedHeight = Math.round(rect.height);
        dom.toolbarSpacer.style.height = state.toolbarDockedHeight + 'px';
        state.toolbarFloating = true;
        state.toolbarExpandedWhileScrolled = false;
        if (document.activeElement && dom.timelineToolbar.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        applyToolbarFloatingClasses();
      }
    } else {
      var spacerRect = dom.toolbarSpacer.getBoundingClientRect();
      if (!state.composerFloating || spacerRect.bottom > TOOLBAR_FLOAT_BOTTOM + 12) {
        state.toolbarFloating = false;
        state.toolbarExpandedWhileScrolled = false;
        dom.toolbarSpacer.style.height = '';
        applyToolbarFloatingClasses();
      }
    }
  }

  function applyComposerFloatingClasses() {
    var isMinified = state.composerFloating && !state.composerExpandedWhileScrolled;
    var isExpandedFloating = state.composerFloating && state.composerExpandedWhileScrolled;

    dom.composerStickyWrap.classList.toggle('is-floating', state.composerFloating);
    dom.composerCard.classList.toggle('is-floating', state.composerFloating);
    dom.composerCard.classList.toggle('is-minified', isMinified);
    dom.composerCard.classList.toggle('is-expanded-floating', isExpandedFloating);

    dom.composerMinifiedBar.hidden = !isMinified;
    dom.composerMinifiedBar.setAttribute('aria-expanded', isMinified ? 'false' : 'true');
    dom.composerFull.hidden = isMinified;
    dom.composerMinimizeBtn.hidden = !isExpandedFloating;

    updateComposerMinifiedBar();
    updateStickyOffsets();
  }

  function expandFloatingComposer() {
    if (!state.composerFloating) {
      if (composerEditor) composerEditor.focus();
      else dom.composerBody.focus();
      return;
    }
    state.composerExpandedWhileScrolled = true;
    applyComposerFloatingClasses();
    if (composerEditor) {
      composerEditor.focusEnd();
    } else {
      dom.composerBody.focus();
    }
  }

  function collapseFloatingComposer() {
    hideAutocomplete();
    state.composerExpandedWhileScrolled = false;
    applyComposerFloatingClasses();
  }

  function syncComposerFloatingState() {
    if (!dom.composerStickyWrap || !dom.composerSpacer) return;
    var topbarHeight = updateStickyOffsets();

    if (!state.composerFloating) {
      var rect = dom.composerStickyWrap.getBoundingClientRect();
      if (window.scrollY > 20 && rect.bottom <= topbarHeight + 48) {
        state.composerDockedHeight = Math.round(rect.height);
        dom.composerSpacer.style.height = state.composerDockedHeight + 'px';
        state.composerFloating = true;
        state.composerExpandedWhileScrolled = false;
        if (document.activeElement && dom.composerCard.contains(document.activeElement)) {
          document.activeElement.blur();
        }
        applyComposerFloatingClasses();
      }
    } else {
      var spacerRect = dom.composerSpacer.getBoundingClientRect();
      if (window.scrollY <= 12 || spacerRect.bottom > topbarHeight + 60) {
        state.composerFloating = false;
        state.composerExpandedWhileScrolled = false;
        dom.composerSpacer.style.height = '';
        applyComposerFloatingClasses();
      }
    }
    syncToolbarFloatingState();
  }

  function autoResizeTextarea(textarea) {
    if (!textarea || textarea.tagName !== 'TEXTAREA') return;
    textarea.style.height = 'auto';
    var nextHeight = Math.max(82, Math.min(textarea.scrollHeight, 320));
    textarea.style.height = nextHeight + 'px';
  }

  function getKnownTagPaths() {
    return tagTreeCache.getKnownPaths(dataVersion, state.snippets, state.customTags);
  }

  function getActiveInheritedTag() {
    return state.filter.type === 'tag' && state.filter.tagDisplay
      ? state.filter.tagDisplay
      : null;
  }

  function renderComposerPreview() {
    var knownPaths = getKnownTagPaths();
    var composerMd = composerEditor ? composerEditor.getMarkdown() : '';
    var meta = extractSnippetMeta(
      dom.composerHeader.value,
      composerMd,
      knownPaths
    );
    var inherited = applyInheritedTag(
      dom.composerHeader.value,
      composerMd,
      getActiveInheritedTag(),
      knownPaths
    );
    dom.composerTagPreview.textContent = '';

    if (!meta.title && meta.tags.length === 0 && !inherited.wasInherited) {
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

    if (inherited.wasInherited) {
      var inheritedPill = createTagPillElement(inherited.inheritedTag, false, 'is-inherited');
      inheritedPill.title = 'Automatically inherited from active tag filter';
      var autoSpan = document.createElement('span');
      autoSpan.className = 'tag-pill-origin';
      autoSpan.textContent = 'auto';
      inheritedPill.appendChild(autoSpan);
      dom.composerTagPreview.appendChild(inheritedPill);
    }
  }

  function getActiveTagToken(inputEl) {
    if (inputEl === dom.composerBody && composerEditor) {
      return composerEditor.getActiveTagToken();
    }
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
      tokenTextNode: null,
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
      tokenTextNode: token.textNode || null,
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

    if (targetEl === dom.composerBody && composerEditor && state.autocomplete.tokenTextNode) {
      var tokenInfo = {
        start: state.autocomplete.tokenStart,
        end: state.autocomplete.tokenEnd,
        textNode: state.autocomplete.tokenTextNode
      };
      hideAutocomplete();
      composerEditor.replaceTagToken(tokenInfo, '#' + chosen);
      renderComposerPreview();
      return;
    }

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
  // Task Controls & CRUD Helpers
  // =========================================================================

  var RECUR_UNIT_LABELS = {
    daily: 'day(s)',
    weekly: 'week(s)',
    monthly: 'month(s)',
    yearly: 'year(s)'
  };

  function syncTaskControlsVisibility(els) {
    var preset = els.reminderPreset.value;
    els.reminderCustom.hidden = preset !== 'custom';

    var freq = els.recurFreq.value;
    var hasRecur = freq !== 'none';
    els.recurOptions.hidden = !hasRecur;
    if (hasRecur && els.recurUnit) {
      els.recurUnit.textContent = RECUR_UNIT_LABELS[freq] || 'day(s)';
    }
  }

  function applyTaskValuesToControls(els, task) {
    var t = task ? normalizeTask(task) : null;
    if (els.status) {
      els.status.value = t ? t.status : 'open';
    }
    els.dueDate.value = t && t.dueDate ? t.dueDate : '';
    els.dueTime.value = t && t.dueTime ? t.dueTime : '';
    els.priority.value = t && t.priority ? t.priority : 'normal';
    els.reminderPreset.value = t && t.reminderPreset ? t.reminderPreset : 'none';
    els.reminderCustom.value =
      t && t.reminderCustom
        ? t.reminderCustom
        : t && Number.isFinite(t.reminderAt) && t.reminderPreset === 'custom'
          ? formatLocalDateTimeInput(t.reminderAt)
          : '';
    if (t && t.recurrence) {
      els.recurFreq.value = t.recurrence.frequency;
      els.recurInterval.value = String(t.recurrence.interval || 1);
      els.recurMode.value = t.recurrence.mode || 'due_date';
    } else {
      els.recurFreq.value = 'none';
      els.recurInterval.value = '1';
      els.recurMode.value = 'due_date';
    }
    syncTaskControlsVisibility(els);
  }

  function wireTaskFormControls(els, initialTask) {
    function setQuickDateOffset(daysOffset) {
      if (daysOffset === null) {
        els.dueDate.value = '';
        els.dueTime.value = '';
        return;
      }
      var now = new Date();
      var target = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + daysOffset,
        12,
        0,
        0,
        0
      );
      els.dueDate.value = formatLocalDateKey(target);
    }

    els.quickToday.addEventListener('click', function () {
      setQuickDateOffset(0);
    });
    els.quickTomorrow.addEventListener('click', function () {
      setQuickDateOffset(1);
    });
    els.quickNextweek.addEventListener('click', function () {
      setQuickDateOffset(7);
    });
    els.quickClear.addEventListener('click', function () {
      setQuickDateOffset(null);
    });
    els.reminderPreset.addEventListener('change', function () {
      if (els.reminderPreset.value === 'custom' && !els.reminderCustom.value) {
        var baseMs = getTaskDueTimestamp(els.dueDate.value, els.dueTime.value, 9);
        els.reminderCustom.value = formatLocalDateTimeInput(
          baseMs !== null ? baseMs : Date.now() + 60 * 60 * 1000
        );
      }
      syncTaskControlsVisibility(els);
    });
    els.recurFreq.addEventListener('change', function () {
      syncTaskControlsVisibility(els);
    });

    applyTaskValuesToControls(els, initialTask);
  }

  function readTaskFromControls(els, previousTask) {
    var dueDate = parseLocalDateKey(els.dueDate.value) ? els.dueDate.value : null;
    var dueTime = dueDate && parseLocalTime(els.dueTime.value) ? els.dueTime.value : null;
    var priority = els.priority.value || 'normal';
    var reminderPreset = els.reminderPreset.value || 'none';
    var reminderCustom =
      reminderPreset === 'custom' && parseLocalDateTime(els.reminderCustom.value) !== null
        ? els.reminderCustom.value
        : null;
    if (reminderPreset === 'custom' && !reminderCustom) {
      reminderPreset = 'none';
    }

    var freq = els.recurFreq.value;
    var recurrence =
      freq && freq !== 'none'
        ? {
            frequency: freq,
            interval: Math.max(1, parseInt(els.recurInterval.value, 10) || 1),
            mode: els.recurMode.value === 'completed_date' ? 'completed_date' : 'due_date'
          }
        : null;

    var reminderAt = computeReminderTimestamp(dueDate, dueTime, reminderPreset, reminderCustom);
    var prev = previousTask || {};

    // Preserve snoozed reminderAt only when reminder settings were not modified
    if (
      prev.reminderPreset === reminderPreset &&
      prev.dueDate === dueDate &&
      prev.dueTime === dueTime &&
      prev.reminderCustom === reminderCustom &&
      Number.isFinite(prev.reminderAt)
    ) {
      reminderAt = prev.reminderAt;
    }

    var reminderDismissedAt =
      prev.reminderDismissedAt && prev.reminderAt === reminderAt
        ? prev.reminderDismissedAt
        : null;

    var prevStatus = normalizeTaskStatus(prev.status);
    var nextStatus = els.status ? normalizeTaskStatus(els.status.value) : prevStatus;
    var now = Date.now();
    var completedAt =
      nextStatus === 'completed'
        ? Number.isFinite(Number(prev.completedAt))
          ? Number(prev.completedAt)
          : now
        : null;
    var closedAt =
      nextStatus === 'cancelled' || nextStatus === 'wont_do'
        ? Number.isFinite(Number(prev.closedAt))
          ? Number(prev.closedAt)
          : now
        : null;
    if (prevStatus === 'open' && isTaskClosedStatus(nextStatus) && !reminderDismissedAt) {
      reminderDismissedAt = now;
    }

    return normalizeTask({
      status: nextStatus,
      completedAt: completedAt,
      closedAt: closedAt,
      priority: priority,
      dueDate: dueDate,
      dueTime: dueTime,
      reminderPreset: reminderAt !== null ? reminderPreset : 'none',
      reminderCustom: reminderCustom,
      reminderAt: reminderAt,
      reminderDismissedAt: reminderDismissedAt,
      recurrence: recurrence,
      completionHistory: Array.isArray(prev.completionHistory) ? prev.completionHistory : []
    });
  }

  function getComposerTaskControlEls() {
    return {
      dueDate: dom.composerDueDate,
      dueTime: dom.composerDueTime,
      quickToday: dom.composerQuickToday,
      quickTomorrow: dom.composerQuickTomorrow,
      quickNextweek: dom.composerQuickNextweek,
      quickClear: dom.composerQuickClear,
      priority: dom.composerPriority,
      reminderPreset: dom.composerReminderPreset,
      reminderCustom: dom.composerReminderCustom,
      recurFreq: dom.composerRecurFreq,
      recurOptions: dom.composerRecurOptions,
      recurInterval: dom.composerRecurInterval,
      recurUnit: dom.composerRecurUnit,
      recurMode: dom.composerRecurMode
    };
  }

  function setComposerTaskActive(isActive) {
    state.composerTaskActive = Boolean(isActive);
    dom.composerTaskPanel.hidden = !state.composerTaskActive;
    dom.composerTaskToggle.classList.toggle('is-active', state.composerTaskActive);
    dom.composerTaskToggle.setAttribute('aria-pressed', state.composerTaskActive ? 'true' : 'false');
    dom.btnSave.textContent = state.composerTaskActive ? 'Save Task' : 'Save Snippet';
    updateComposerMinifiedBar();
  }

  function buildInlineTaskEditor(initialIsTask, initialTask) {
    var wrap = document.createElement('div');
    wrap.className = 'snippet-edit-task-panel';

    var toggleLabel = document.createElement('label');
    toggleLabel.className = 'snippet-edit-task-toggle';
    var toggleCheck = document.createElement('input');
    toggleCheck.type = 'checkbox';
    toggleCheck.checked = Boolean(initialIsTask);
    var toggleText = document.createElement('span');
    toggleText.textContent = 'Track as Task';
    toggleLabel.appendChild(toggleCheck);
    toggleLabel.appendChild(toggleText);
    wrap.appendChild(toggleLabel);

    var fieldsWrap = document.createElement('div');
    fieldsWrap.className = 'composer-task-panel';
    fieldsWrap.style.borderTop = 'none';
    fieldsWrap.style.padding = '4px 0 0';
    fieldsWrap.style.background = 'transparent';
    fieldsWrap.hidden = !initialIsTask;

    var row1 = document.createElement('div');
    row1.className = 'task-panel-row';

    var dueField = document.createElement('div');
    dueField.className = 'task-field';
    var dueLbl = document.createElement('span');
    dueLbl.className = 'task-field-label';
    dueLbl.textContent = 'Due';
    var dueDate = document.createElement('input');
    dueDate.type = 'date';
    dueDate.className = 'task-input';
    var dueTime = document.createElement('input');
    dueTime.type = 'time';
    dueTime.className = 'task-input';
    dueField.appendChild(dueLbl);
    dueField.appendChild(dueDate);
    dueField.appendChild(dueTime);

    var quickWrap = document.createElement('div');
    quickWrap.className = 'task-quick-dates';
    function makeQuickBtn(lbl) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'quick-pill';
      b.textContent = lbl;
      quickWrap.appendChild(b);
      return b;
    }
    var quickToday = makeQuickBtn('Today');
    var quickTomorrow = makeQuickBtn('Tomorrow');
    var quickNextweek = makeQuickBtn('+7d');
    var quickClear = makeQuickBtn('Clear');

    var prioField = document.createElement('div');
    prioField.className = 'task-field';
    var prioLbl = document.createElement('span');
    prioLbl.className = 'task-field-label';
    prioLbl.textContent = 'Priority';
    var priority = document.createElement('select');
    priority.className = 'task-input';
    [
      ['low', 'Low'],
      ['normal', 'Normal'],
      ['medium', 'Medium'],
      ['high', 'High']
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      priority.appendChild(o);
    });
    prioField.appendChild(prioLbl);
    prioField.appendChild(priority);

    var statusField = document.createElement('div');
    statusField.className = 'task-field';
    var statusLbl = document.createElement('span');
    statusLbl.className = 'task-field-label';
    statusLbl.textContent = 'Status';
    var statusSelect = document.createElement('select');
    statusSelect.className = 'task-input';
    [
      ['open', 'Open'],
      ['completed', 'Completed'],
      ['cancelled', 'Cancelled'],
      ['wont_do', "Won't do"]
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      statusSelect.appendChild(o);
    });
    statusField.appendChild(statusLbl);
    statusField.appendChild(statusSelect);

    row1.appendChild(dueField);
    row1.appendChild(quickWrap);
    row1.appendChild(prioField);
    row1.appendChild(statusField);

    var row2 = document.createElement('div');
    row2.className = 'task-panel-row';

    var remField = document.createElement('div');
    remField.className = 'task-field';
    var remLbl = document.createElement('span');
    remLbl.className = 'task-field-label';
    remLbl.textContent = 'Reminder';
    var reminderPreset = document.createElement('select');
    reminderPreset.className = 'task-input';
    [
      ['none', 'None'],
      ['at_due', 'At due time'],
      ['15m', '15 min before'],
      ['1h', '1 hour before'],
      ['1d', '1 day before'],
      ['custom', 'Custom date/time']
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      reminderPreset.appendChild(o);
    });
    var reminderCustom = document.createElement('input');
    reminderCustom.type = 'datetime-local';
    reminderCustom.className = 'task-input';
    remField.appendChild(remLbl);
    remField.appendChild(reminderPreset);
    remField.appendChild(reminderCustom);

    var recField = document.createElement('div');
    recField.className = 'task-field';
    var recLbl = document.createElement('span');
    recLbl.className = 'task-field-label';
    recLbl.textContent = 'Repeat';
    var recurFreq = document.createElement('select');
    recurFreq.className = 'task-input';
    [
      ['none', 'Does not repeat'],
      ['daily', 'Daily'],
      ['weekly', 'Weekly'],
      ['monthly', 'Monthly'],
      ['yearly', 'Yearly']
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      recurFreq.appendChild(o);
    });

    var recurOptions = document.createElement('div');
    recurOptions.className = 'recur-options';
    var everySpan = document.createElement('span');
    everySpan.className = 'recur-label';
    everySpan.textContent = 'every';
    var recurInterval = document.createElement('input');
    recurInterval.type = 'number';
    recurInterval.min = '1';
    recurInterval.max = '365';
    recurInterval.value = '1';
    recurInterval.className = 'task-input task-input-num';
    var recurUnit = document.createElement('span');
    recurUnit.className = 'recur-label';
    recurUnit.textContent = 'day(s)';
    var recurMode = document.createElement('select');
    recurMode.className = 'task-input';
    [
      ['due_date', 'Based on due date'],
      ['completed_date', 'Based on completed date']
    ].forEach(function (opt) {
      var o = document.createElement('option');
      o.value = opt[0];
      o.textContent = opt[1];
      recurMode.appendChild(o);
    });
    recurOptions.appendChild(everySpan);
    recurOptions.appendChild(recurInterval);
    recurOptions.appendChild(recurUnit);
    recurOptions.appendChild(recurMode);

    recField.appendChild(recLbl);
    recField.appendChild(recurFreq);
    recField.appendChild(recurOptions);

    row2.appendChild(remField);
    row2.appendChild(recField);

    fieldsWrap.appendChild(row1);
    fieldsWrap.appendChild(row2);
    wrap.appendChild(fieldsWrap);

    var els = {
      dueDate: dueDate,
      dueTime: dueTime,
      quickToday: quickToday,
      quickTomorrow: quickTomorrow,
      quickNextweek: quickNextweek,
      quickClear: quickClear,
      priority: priority,
      status: statusSelect,
      reminderPreset: reminderPreset,
      reminderCustom: reminderCustom,
      recurFreq: recurFreq,
      recurOptions: recurOptions,
      recurInterval: recurInterval,
      recurUnit: recurUnit,
      recurMode: recurMode
    };

    wireTaskFormControls(els, initialTask);

    toggleCheck.addEventListener('change', function () {
      fieldsWrap.hidden = !toggleCheck.checked;
    });

    return {
      element: wrap,
      getResult: function () {
        if (!toggleCheck.checked) {
          return { isTask: false, task: null };
        }
        return {
          isTask: true,
          task: readTaskFromControls(els, initialTask)
        };
      }
    };
  }

  // =========================================================================
  // Snippet CRUD
  // =========================================================================

  function handleSaveSnippet() {
    var rawMd = composerEditor ? composerEditor.getMarkdown() : '';
    if (!rawMd.trim()) {
      if (composerEditor) composerEditor.focus();
      else dom.composerBody.focus();
      return;
    }

    var cleanBody = rawMd.replace(/\s+$/, '');
    var headerRaw = dom.composerHeader.value.trim();
    var inherited = applyInheritedTag(
      headerRaw,
      cleanBody,
      getActiveInheritedTag(),
      getKnownTagPaths()
    );
    var meta = inherited.meta;
    var now = Date.now();
    var isTask = state.composerTaskActive;
    var task = isTask ? readTaskFromControls(getComposerTaskControlEls(), null) : null;

    var snippet = {
      id: generateId(),
      createdAt: now,
      manual: null,
      updated: null,
      timestampSource: null,
      manualSetAt: null,
      updatedAt: now,
      headerRaw: inherited.headerRaw,
      title: meta.title,
      headerTags: meta.headerTags,
      inlineTags: meta.inlineTags,
      tags: meta.tags,
      body: cleanBody,
      isTask: isTask,
      task: task
    };

    state.snippets.push(snippet);
    persistSnippets({ changedIds: [snippet.id] });
    if (state.prefs.viewMode === 'day') {
      state.activeDayKey = getLocalDayKey(getSnippetTimestamp(snippet));
      state.dayViewAllowEmpty = false;
    }

    // Auto-expand tag tree for newly added nested tags
    meta.tags.forEach(function (t) {
      var segs = t.split('/');
      var acc = [];
      for (var i = 0; i < segs.length - 1; i++) {
        acc.push(segs[i]);
        state.expandedTags[acc.join('/').toLowerCase()] = true;
      }
    });

    var wasFloating = state.composerFloating;

    if (composerEditor) {
      composerEditor.clear();
    }

    if (!dom.pinHeader.checked) {
      dom.composerHeader.value = '';
    }
    if (isTask) {
      applyTaskValuesToControls(getComposerTaskControlEls(), null);
      setComposerTaskActive(false);
    }
    renderComposerPreview();
    hideAutocomplete();
    renderAll();

    if (wasFloating) {
      showToast(
        inherited.wasInherited
          ? 'Snippet saved with #' + inherited.inheritedTag
          : 'Snippet saved'
      );
      if (!dom.pinHeader.checked) {
        collapseFloatingComposer();
      } else if (composerEditor) {
        composerEditor.focus();
      }
    } else if (composerEditor) {
      composerEditor.focus();
    }
  }

  function setTaskStatus(id, targetStatus) {
    var target = null;
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        target = state.snippets[i];
        break;
      }
    }
    if (!target || !target.isTask || !target.task) return;

    var prevTask = JSON.parse(JSON.stringify(target.task));
    var prevUpdated = target.updated;
    var prevUpdatedAt = target.updatedAt;
    var prevTimestampSource = target.timestampSource;
    var now = Date.now();
    var outcome = setTaskStatusState(target.task, targetStatus, now);
    if (!outcome.changed) return;

    target.task = outcome.nextTask;
    target.updated = now;
    target.updatedAt = now;
    target.timestampSource = 'updated';

    persistSnippets({ changedIds: [target.id] });
    renderAll();

    var undoOpts = {
      actionLabel: 'Undo',
      onAction: function () {
        target.task = prevTask;
        target.updated = prevUpdated;
        target.updatedAt = prevUpdatedAt;
        target.timestampSource = prevTimestampSource;
        persistSnippets({ changedIds: [target.id] });
        renderAll();
      }
    };

    if (outcome.wasRecurring) {
      var nextLabel = formatShortDueDate(outcome.nextTask.dueDate, outcome.nextTask.dueTime, now);
      var basisLabel =
        outcome.nextTask.recurrence && outcome.nextTask.recurrence.mode === 'completed_date'
          ? 'by completed date'
          : 'by due date';
      showToast('Completed! Next due ' + nextLabel + ' (' + basisLabel + ')', undoOpts);
    } else if (outcome.nextTask.status === 'completed') {
      showToast('Task completed', undoOpts);
    } else if (outcome.nextTask.status === 'cancelled') {
      showToast('Task cancelled', undoOpts);
    } else if (outcome.nextTask.status === 'wont_do') {
      showToast("Task marked as won't do", undoOpts);
    } else {
      showToast('Task reopened', undoOpts);
    }
  }

  function toggleTaskCompletion(id) {
    var target = null;
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        target = state.snippets[i];
        break;
      }
    }
    if (!target || !target.isTask || !target.task) return;
    var nextStatus = normalizeTaskStatus(target.task.status) === 'open' ? 'completed' : 'open';
    setTaskStatus(id, nextStatus);
  }

  function convertSnippetTaskMode(id) {
    var target = null;
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        target = state.snippets[i];
        break;
      }
    }
    if (!target) return;

    var prevIsTask = Boolean(target.isTask);
    var prevTask = target.task ? JSON.parse(JSON.stringify(target.task)) : null;
    var prevUpdated = target.updated;
    var prevUpdatedAt = target.updatedAt;
    var prevTimestampSource = target.timestampSource;
    var now = Date.now();

    if (prevIsTask) {
      target.isTask = false;
      target.task = null;
      target.updated = now;
      target.updatedAt = now;
      target.timestampSource = 'updated';
      persistSnippets({ changedIds: [target.id] });
      renderAll();
      showToast('Converted task to note', {
        actionLabel: 'Undo',
        onAction: function () {
          target.isTask = prevIsTask;
          target.task = prevTask;
          target.updated = prevUpdated;
          target.updatedAt = prevUpdatedAt;
          target.timestampSource = prevTimestampSource;
          persistSnippets({ changedIds: [target.id] });
          renderAll();
        }
      });
    } else {
      target.isTask = true;
      target.task = normalizeTask({ status: 'open', priority: 'normal' });
      target.updated = now;
      target.updatedAt = now;
      target.timestampSource = 'updated';
      persistSnippets({ changedIds: [target.id] });
      renderAll();
      showToast('Converted note to task');
    }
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
    if (state.prefs.viewMode === 'day') {
      var removedTs = getSnippetTimestamp(removed);
      if (Number.isFinite(removedTs) && getLocalDayKey(removedTs) === state.activeDayKey) {
        state.dayViewAllowEmpty = true;
      }
    }
    if (state.editingId === id) {
      state.editingId = null;
    }
    if (state.editingTagsId === id) {
      state.editingTagsId = null;
      state.editingCardTagOldPath = null;
    }
    persistSnippets({ removedIds: [removed.id] });
    renderAll();

    showToast('Snippet deleted', {
      actionLabel: 'Undo',
      onAction: function () {
        state.snippets.push(removed);
        persistSnippets({ changedIds: [removed.id] });
        renderAll();
      }
    });
  }

  function createSmallSvgIcon(kind) {
    var svgNs = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.1');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (kind === 'pencil') {
      var p1 = document.createElementNS(svgNs, 'path');
      p1.setAttribute('d', 'M12 20h9');
      var p2 = document.createElementNS(svgNs, 'path');
      p2.setAttribute('d', 'M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z');
      svg.appendChild(p1);
      svg.appendChild(p2);
    } else if (kind === 'trash') {
      var poly = document.createElementNS(svgNs, 'polyline');
      poly.setAttribute('points', '3 6 5 6 21 6');
      var path = document.createElementNS(svgNs, 'path');
      path.setAttribute('d', 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6');
      var path2 = document.createElementNS(svgNs, 'path');
      path2.setAttribute('d', 'M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2');
      svg.appendChild(poly);
      svg.appendChild(path);
      svg.appendChild(path2);
    } else if (kind === 'check') {
      var chk = document.createElementNS(svgNs, 'polyline');
      chk.setAttribute('points', '20 6 9 17 4 12');
      svg.appendChild(chk);
    } else if (kind === 'plus') {
      var hLine = document.createElementNS(svgNs, 'line');
      hLine.setAttribute('x1', '5');
      hLine.setAttribute('y1', '12');
      hLine.setAttribute('x2', '19');
      hLine.setAttribute('y2', '12');
      var vLine = document.createElementNS(svgNs, 'line');
      vLine.setAttribute('x1', '12');
      vLine.setAttribute('y1', '5');
      vLine.setAttribute('x2', '12');
      vLine.setAttribute('y2', '19');
      svg.appendChild(hLine);
      svg.appendChild(vLine);
    } else {
      var l1 = document.createElementNS(svgNs, 'line');
      l1.setAttribute('x1', '18');
      l1.setAttribute('y1', '6');
      l1.setAttribute('x2', '6');
      l1.setAttribute('y2', '18');
      var l2 = document.createElementNS(svgNs, 'line');
      l2.setAttribute('x1', '6');
      l2.setAttribute('y1', '6');
      l2.setAttribute('x2', '18');
      l2.setAttribute('y2', '18');
      svg.appendChild(l1);
      svg.appendChild(l2);
    }
    return svg;
  }

  function expandTagParents(tagPath) {
    var segments = String(tagPath || '').split('/');
    var acc = [];
    for (var i = 0; i < segments.length - 1; i++) {
      acc.push(segments[i]);
      state.expandedTags[acc.join('/').toLowerCase()] = true;
    }
  }

  function createCustomTags(rawInput, parentPath) {
    var parsedItems = parseTagInputList(rawInput);
    var effectiveInput = parentPath
      ? parsedItems.map(function (item) {
          return parentPath + '/' + item;
        })
      : parsedItems;

    var prevCustomTags = state.customTags.slice();
    var prevExpanded = Object.assign({}, state.expandedTags);
    var outcome = addCustomTags(state.customTags, effectiveInput, getKnownTagPaths());

    if (outcome.parsedTags.length === 0) {
      showToast(
        parentPath
          ? 'Enter a subtag name (e.g. phase 2)'
          : 'Enter a valid tag path (e.g. work/project 1)'
      );
      return false;
    }

    state.creatingTagParent = null;

    if (!outcome.changed) {
      expandTagParents(outcome.existingTags[0]);
      renderSidebar();
      var dupLabel =
        outcome.existingTags.length === 1
          ? 'Tag #' + outcome.existingTags[0] + ' already exists'
          : 'Tags already exist: #' + outcome.existingTags.join(', #');
      showToast(dupLabel);
      return true;
    }

    state.customTags = outcome.customTags;
    outcome.addedTags.forEach(expandTagParents);
    persistCustomTags();
    renderAll();

    var createdMsg =
      outcome.addedTags.length === 1
        ? 'Created tag #' + outcome.addedTags[0]
        : 'Created ' + outcome.addedTags.length + ' tags: #' + outcome.addedTags.join(', #');
    showToast(createdMsg, {
      actionLabel: 'Undo',
      onAction: function () {
        state.customTags = prevCustomTags;
        state.expandedTags = prevExpanded;
        persistCustomTags();
        renderAll();
      }
    });
    return true;
  }

  function renameGlobalTag(oldPath, rawNewPath) {
    var newPath = normalizeTagPath(rawNewPath);
    if (!newPath) {
      showToast('Enter a valid tag path without commas or semicolons');
      return false;
    }
    if (newPath === oldPath) {
      state.editingTagKey = null;
      renderSidebar();
      return true;
    }

    var prevSnippets = state.snippets;
    var prevCustomTags = state.customTags.slice();
    var prevFilter = {
      type: state.filter.type,
      tagKey: state.filter.tagKey,
      tagDisplay: state.filter.tagDisplay
    };
    var prevExpanded = Object.assign({}, state.expandedTags);

    var knownPaths = getKnownTagPaths();
    var outcome = renameTagInSnippets(state.snippets, oldPath, newPath, knownPaths);
    var customOutcome = renameTagInCustomTags(state.customTags, oldPath, newPath);
    state.editingTagKey = null;

    if (outcome.changedCount === 0 && customOutcome.changedCount === 0) {
      renderSidebar();
      return true;
    }

    state.snippets = outcome.snippets;
    state.customTags = customOutcome.customTags;
    var oldKey = oldPath.toLowerCase();
    if (state.filter.type === 'tag' && state.filter.tagKey) {
      if (state.filter.tagKey === oldKey) {
        state.filter = {
          type: 'tag',
          tagKey: newPath.toLowerCase(),
          tagDisplay: newPath
        };
      } else if (state.filter.tagKey.indexOf(oldKey + '/') === 0) {
        var suffix = state.filter.tagDisplay
          ? state.filter.tagDisplay.slice(oldPath.length)
          : state.filter.tagKey.slice(oldKey.length);
        var nextDisplay = newPath + suffix;
        state.filter = {
          type: 'tag',
          tagKey: nextDisplay.toLowerCase(),
          tagDisplay: nextDisplay
        };
      }
    }
    expandTagParents(newPath);

    if (outcome.changedCount > 0) {
      persistSnippets();
    }
    if (customOutcome.changedCount > 0) {
      persistCustomTags();
    }
    renderAll();

    var renameToast =
      outcome.changedCount > 0
        ? 'Renamed #' +
          oldPath +
          ' to #' +
          newPath +
          ' (' +
          outcome.changedCount +
          (outcome.changedCount === 1 ? ' snippet)' : ' snippets)')
        : 'Renamed #' + oldPath + ' to #' + newPath;

    showToast(renameToast, {
      actionLabel: 'Undo',
      onAction: function () {
        state.snippets = prevSnippets;
        state.customTags = prevCustomTags;
        state.filter = prevFilter;
        state.expandedTags = prevExpanded;
        persistSnippets();
        persistCustomTags();
        renderAll();
      }
    });
    return true;
  }

  function deleteGlobalTag(targetPath) {
    var prevSnippets = state.snippets;
    var prevCustomTags = state.customTags.slice();
    var prevFilter = {
      type: state.filter.type,
      tagKey: state.filter.tagKey,
      tagDisplay: state.filter.tagDisplay
    };

    var outcome = deleteTagFromSnippets(state.snippets, targetPath, getKnownTagPaths());
    var customOutcome = deleteTagFromCustomTags(state.customTags, targetPath);
    state.editingTagKey = null;

    if (outcome.changedCount === 0 && customOutcome.changedCount === 0) {
      renderSidebar();
      return;
    }

    state.snippets = outcome.snippets;
    state.customTags = customOutcome.customTags;
    var targetKey = targetPath.toLowerCase();
    if (
      state.filter.type === 'tag' &&
      state.filter.tagKey &&
      (state.filter.tagKey === targetKey || state.filter.tagKey.indexOf(targetKey + '/') === 0)
    ) {
      state.filter = { type: 'all', tagKey: null, tagDisplay: null };
    }

    if (outcome.changedCount > 0) {
      persistSnippets();
    }
    if (customOutcome.changedCount > 0) {
      persistCustomTags();
    }
    renderAll();

    var deleteToast =
      outcome.changedCount > 0
        ? 'Removed #' +
          targetPath +
          ' from ' +
          outcome.changedCount +
          (outcome.changedCount === 1 ? ' snippet' : ' snippets')
        : 'Deleted tag #' + targetPath;

    showToast(deleteToast, {
      actionLabel: 'Undo',
      onAction: function () {
        state.snippets = prevSnippets;
        state.customTags = prevCustomTags;
        state.filter = prevFilter;
        persistSnippets();
        persistCustomTags();
        renderAll();
      }
    });
  }

  function applyCardSnippetMutation(snippetId, mutatorFn, toastFn) {
    var idx = -1;
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === snippetId) {
        idx = i;
        break;
      }
    }
    if (idx === -1) return false;

    var prevSnippet = state.snippets[idx];
    var outcome = mutatorFn(prevSnippet, getKnownTagPaths());
    if (!outcome || !outcome.changed) {
      return false;
    }

    var nextSnippet = outcome.snippet;
    var tsUpdate = applySnippetTimestampEdit(prevSnippet, {
      hasEditedDate: false,
      contentChanged: true,
      nowMs: Date.now()
    });
    nextSnippet.manual = tsUpdate.manual;
    nextSnippet.updated = tsUpdate.updated;
    nextSnippet.updatedAt = tsUpdate.updatedAt;
    nextSnippet.timestampSource = tsUpdate.timestampSource;
    nextSnippet.manualSetAt = tsUpdate.manualSetAt;

    state.snippets[idx] = nextSnippet;
    persistSnippets({ changedIds: [nextSnippet.id] });
    renderAll();

    if (typeof toastFn === 'function') {
      toastFn(prevSnippet, nextSnippet, outcome);
    }
    return true;
  }

  function restoreSnippetSnapshot(snippetId, prevSnippet) {
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === snippetId) {
        state.snippets[i] = prevSnippet;
        break;
      }
    }
    persistSnippets({ changedIds: [snippetId] });
    renderAll();
  }

  function addCardTags(snippetId, rawInput) {
    var parsed = parseTagInputList(rawInput);
    if (parsed.length === 0) {
      showToast('Enter a valid tag (e.g. work/project 1)');
      return false;
    }
    var added = applyCardSnippetMutation(
      snippetId,
      function (prev, known) {
        return addTagsToSnippet(prev, parsed, known);
      },
      null
    );
    if (!added) {
      showToast('Tag already on this snippet');
      return false;
    }
    return true;
  }

  function removeCardTag(snippetId, tagPath) {
    return applyCardSnippetMutation(
      snippetId,
      function (prev, known) {
        return removeTagFromSnippet(prev, tagPath, known, { includeDescendants: false });
      },
      function (prevSnippet) {
        showToast('Removed #' + tagPath, {
          actionLabel: 'Undo',
          onAction: function () {
            restoreSnippetSnapshot(snippetId, prevSnippet);
          }
        });
      }
    );
  }

  function renameCardTag(snippetId, oldTagPath, rawNewTagPath) {
    var newNorm = normalizeTagPath(rawNewTagPath);
    if (!newNorm) {
      showToast('Enter a valid tag path without commas or semicolons');
      return false;
    }
    if (newNorm === oldTagPath) {
      state.editingCardTagOldPath = null;
      renderSnippets();
      return true;
    }
    state.editingCardTagOldPath = null;
    return applyCardSnippetMutation(
      snippetId,
      function (prev, known) {
        return renameTagInSnippet(prev, oldTagPath, newNorm, known, {
          includeDescendants: false
        });
      },
      function (prevSnippet) {
        showToast('Updated #' + oldTagPath + ' to #' + newNorm, {
          actionLabel: 'Undo',
          onAction: function () {
            restoreSnippetSnapshot(snippetId, prevSnippet);
          }
        });
      }
    );
  }

  function saveEditedSnippet(id, newHeaderRaw, newBody, taskOutcome, editedDateTimeStr) {
    var cleanBody = newBody.replace(/\s+$/, '');
    if (!cleanBody.trim()) {
      return;
    }
    var hasEditedDate = arguments.length >= 5;
    var trimmedHeader = newHeaderRaw.trim();
    var meta = extractSnippetMeta(trimmedHeader, cleanBody, getKnownTagPaths());
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === id) {
        var existing = state.snippets[i];
        var existingHeader = formatHeaderFromSnippet(existing).trim();
        var taskChanged = false;
        var nextIsTask = existing.isTask;
        var nextTask = existing.task;

        if (taskOutcome) {
          nextIsTask = Boolean(taskOutcome.isTask && taskOutcome.task);
          nextTask = taskOutcome.isTask ? taskOutcome.task : null;
          if (nextIsTask !== Boolean(existing.isTask)) {
            taskChanged = true;
          } else if (nextIsTask) {
            var prevNormTask = existing.task ? normalizeTask(existing.task) : null;
            taskChanged = JSON.stringify(nextTask) !== JSON.stringify(prevNormTask);
          }
        }

        var contentChanged =
          trimmedHeader !== existingHeader ||
          cleanBody !== existing.body ||
          taskChanged;

        var tsUpdate = applySnippetTimestampEdit(existing, {
          hasEditedDate: hasEditedDate,
          editedDateTimeStr: editedDateTimeStr,
          contentChanged: contentChanged,
          nowMs: Date.now()
        });

        existing.headerRaw = trimmedHeader;
        existing.title = meta.title;
        existing.headerTags = meta.headerTags;
        existing.inlineTags = meta.inlineTags;
        existing.tags = meta.tags;
        existing.body = cleanBody;
        if (taskOutcome) {
          existing.isTask = nextIsTask;
          existing.task = nextTask;
        }
        existing.manual = tsUpdate.manual;
        existing.updated = tsUpdate.updated;
        existing.updatedAt = tsUpdate.updatedAt;
        existing.timestampSource = tsUpdate.timestampSource;
        existing.manualSetAt = tsUpdate.manualSetAt;
        if (searchHaystackCache) {
          searchHaystackCache.delete(existing);
        }
        if (state.prefs.viewMode === 'day') {
          var editedTs = getSnippetTimestamp(existing);
          if (Number.isFinite(editedTs)) {
            state.activeDayKey = getLocalDayKey(editedTs);
            state.dayViewAllowEmpty = false;
          }
        }
        break;
      }
    }
    state.editingId = null;
    state.editingTagsId = null;
    state.editingCardTagOldPath = null;
    persistSnippets({ changedIds: [id] });
    renderAll();
  }

  function copySnippet(snippet) {
    var header = formatHeaderFromSnippet(snippet);
    var prefix = '';
    if (snippet.isTask && snippet.task) {
      var taskStatus = normalizeTaskStatus(snippet.task.status);
      if (taskStatus === 'completed') {
        prefix = '[x] ';
      } else if (taskStatus === 'cancelled') {
        prefix = '[×] ';
      } else if (taskStatus === 'wont_do') {
        prefix = '[-] ';
      } else {
        prefix = '[ ] ';
      }
    }
    var text = (header ? prefix + header + '\n' : prefix) + snippet.body;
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
  // Export / Import
  // =========================================================================

  function exportSnippets() {
    var payload = JSON.stringify(
      {
        app: 'noetime',
        version: 1,
        exportedAt: new Date().toISOString(),
        snippets: state.snippets,
        tags: state.customTags
      },
      null,
      2
    );
    var blob = new Blob([payload], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'noetime-snippets-' + getLocalDayKey(Date.now()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    var exportSummary = 'Exported ' + state.snippets.length + ' snippet(s)';
    if (state.customTags.length > 0) {
      exportSummary += ' and ' + state.customTags.length + ' saved tag(s)';
    }
    showToast(exportSummary);
  }

  function importSnippetsFromFile(file) {
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () {
      try {
        var data = JSON.parse(String(reader.result));
        var hasSnippetsArray = Array.isArray(data) || (data && Array.isArray(data.snippets));
        var hasTagsArray = Boolean(data && !Array.isArray(data) && Array.isArray(data.tags));
        if (!hasSnippetsArray && !hasTagsArray) {
          showToast('Invalid JSON format');
          return;
        }
        var incoming = Array.isArray(data) ? data : hasSnippetsArray ? data.snippets : [];
        var incomingTags = hasTagsArray ? data.tags : [];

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
            manual: item.manual,
            updated: item.updated,
            timestampSource: item.timestampSource,
            manualSetAt: item.manualSetAt,
            updatedAt: updatedAt,
            headerRaw: typeof item.headerRaw === 'string' ? item.headerRaw : '',
            title: item.title,
            headerTags: item.headerTags,
            tags: item.tags,
            body: item.body,
            isTask: Boolean(item.isTask && item.task),
            task: item.task || null
          });
          existingIds[normalized.id] = true;
          state.snippets.push(normalized);
          addedCount++;
        });

        if (addedCount > 0) {
          markSnippetsDirty();
        }

        var tagOutcome = addCustomTags(state.customTags, incomingTags, getKnownTagPaths());
        if (tagOutcome.changed) {
          state.customTags = tagOutcome.customTags;
          persistCustomTags();
        }

        persistSnippets();
        renderAll();
        var importedMsg =
          addedCount === 0 && tagOutcome.addedTags.length > 0
            ? 'Imported ' + tagOutcome.addedTags.length + ' tag(s)'
            : tagOutcome.addedTags.length > 0
              ? 'Imported ' + addedCount + ' snippet(s) and ' + tagOutcome.addedTags.length + ' tag(s)'
              : 'Imported ' + addedCount + ' snippet(s)';
        showToast(importedMsg);
      } catch (_err) {
        showToast('Failed to parse JSON file');
      }
    };
    reader.readAsText(file);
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

  var sidebarTagRowByKey = typeof Map === 'function' ? new Map() : Object.create(null);

  function updateSidebarActiveState() {
    dom.navAll.classList.toggle('is-active', state.filter.type === 'all');
    dom.navUntagged.classList.toggle('is-active', state.filter.type === 'untagged');
    dom.navTasksAll.classList.toggle('is-active', state.filter.type === 'tasks-all');
    dom.navTasksToday.classList.toggle('is-active', state.filter.type === 'tasks-today');
    dom.navTasksUpcoming.classList.toggle('is-active', state.filter.type === 'tasks-upcoming');
    dom.navTasksCompleted.classList.toggle('is-active', state.filter.type === 'tasks-completed');
    dom.navTasksCancelled.classList.toggle('is-active', state.filter.type === 'tasks-cancelled');
    dom.navTasksWontDo.classList.toggle('is-active', state.filter.type === 'tasks-wont-do');

    if (dom.tagTree) {
      var activeRows = dom.tagTree.querySelectorAll('.tag-row.is-active');
      for (var i = 0; i < activeRows.length; i++) {
        activeRows[i].classList.remove('is-active');
      }
      if (state.filter.type === 'tag' && state.filter.tagKey) {
        var nextRow =
          typeof sidebarTagRowByKey.get === 'function'
            ? sidebarTagRowByKey.get(state.filter.tagKey)
            : sidebarTagRowByKey[state.filter.tagKey];
        if (nextRow) {
          nextRow.classList.add('is-active');
        }
      }
    }
  }

  function renderSidebar() {
    var buckets = getSnippetBuckets();
    var allCount = state.snippets.length;
    var untaggedCount = buckets.untagged.length;

    var nowMs = Date.now();
    var tasksAllCount = buckets.tasks.length;
    var tasksTodayCount = 0;
    var tasksOverdueCount = 0;
    var tasksUpcomingCount = 0;
    var tasksCompletedCount = buckets.tasksCompleted.length;
    var tasksCancelledCount = buckets.tasksCancelled.length;
    var tasksWontDoCount = buckets.tasksWontDo.length;

    for (var ti = 0; ti < buckets.tasksOpen.length; ti++) {
      var bucket = getTaskDueBucket(buckets.tasksOpen[ti].task, nowMs);
      if (bucket === 'overdue') {
        tasksOverdueCount++;
        tasksTodayCount++;
      } else if (bucket === 'today') {
        tasksTodayCount++;
      } else if (bucket === 'tomorrow' || bucket === 'upcoming') {
        tasksUpcomingCount++;
      }
    }

    dom.countAll.textContent = String(allCount);
    dom.countUntagged.textContent = String(untaggedCount);
    dom.countTasksAll.textContent = String(tasksAllCount);
    dom.countTasksToday.textContent = String(tasksTodayCount);
    dom.countTasksToday.classList.toggle('is-alert', tasksOverdueCount > 0);
    dom.countTasksToday.classList.toggle(
      'is-today',
      tasksOverdueCount === 0 && tasksTodayCount > 0
    );
    dom.countTasksUpcoming.textContent = String(tasksUpcomingCount);
    dom.countTasksUpcoming.classList.toggle('is-upcoming', tasksUpcomingCount > 0);
    dom.countTasksCompleted.textContent = String(tasksCompletedCount);
    dom.countTasksCompleted.classList.toggle('is-completed', tasksCompletedCount > 0);
    dom.countTasksCancelled.textContent = String(tasksCancelledCount);
    dom.countTasksCancelled.classList.toggle('is-cancelled', tasksCancelledCount > 0);
    dom.countTasksWontDo.textContent = String(tasksWontDoCount);
    dom.countTasksWontDo.classList.toggle('is-wont-do', tasksWontDoCount > 0);

    updateSidebarActiveState();

    var tree = getCachedTagTree();
    dom.tagTree.textContent = '';
    if (typeof sidebarTagRowByKey.clear === 'function') {
      sidebarTagRowByKey.clear();
    } else {
      sidebarTagRowByKey = Object.create(null);
    }

    var isCreatingAtRoot = state.creatingTagParent === '';
    if (dom.btnNewTag) {
      dom.btnNewTag.classList.toggle('is-active', isCreatingAtRoot);
      dom.btnNewTag.setAttribute('aria-expanded', isCreatingAtRoot ? 'true' : 'false');
    }

    function createSidebarTagForm(opts) {
      var form = document.createElement('form');
      form.className = 'tag-rename-form';

      var input = document.createElement('input');
      input.type = 'text';
      input.className = 'tag-rename-input';
      input.value = opts.initialValue || '';
      if (opts.placeholder) {
        input.placeholder = opts.placeholder;
      }
      input.setAttribute('aria-label', opts.ariaLabel);
      input.title = opts.title;

      var confirmBtn = document.createElement('button');
      confirmBtn.type = 'submit';
      confirmBtn.className = 'tag-row-action-btn is-confirm';
      confirmBtn.title = opts.confirmTitle;
      confirmBtn.setAttribute('aria-label', opts.confirmTitle);
      confirmBtn.appendChild(createSmallSvgIcon('check'));

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'tag-row-action-btn';
      cancelBtn.title = opts.cancelTitle;
      cancelBtn.setAttribute('aria-label', opts.cancelTitle);
      cancelBtn.appendChild(createSmallSvgIcon('close'));

      cancelBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        opts.onCancel();
      });

      input.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          opts.onCancel();
        }
      });

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (!opts.onSubmit(input.value)) {
          input.focus();
        }
      });

      form.appendChild(input);
      form.appendChild(confirmBtn);
      form.appendChild(cancelBtn);

      setTimeout(function () {
        if (!document.body.contains(input)) return;
        input.focus();
        if (opts.selectFromLastSlash) {
          var slashIdx = input.value.lastIndexOf('/');
          var selStart = slashIdx !== -1 ? slashIdx + 1 : 0;
          input.setSelectionRange(selStart, input.value.length);
        } else {
          var pos = input.value.length;
          input.setSelectionRange(pos, pos);
        }
      }, 0);

      return form;
    }

    function buildTagFormContext(label, pathValue) {
      var ctx = document.createElement('div');
      ctx.className = 'tag-form-context';
      if (pathValue) {
        ctx.title = label + ' #' + pathValue;
      }
      var lbl = document.createElement('span');
      lbl.className = 'tag-form-context-label';
      lbl.textContent = label;
      ctx.appendChild(lbl);
      if (pathValue) {
        var pathEl = document.createElement('span');
        pathEl.className = 'tag-form-context-path';
        var displayPath =
          pathValue.length > 22 && pathValue.indexOf('/') !== -1
            ? '…/' + pathValue.slice(pathValue.lastIndexOf('/') + 1)
            : pathValue;
        pathEl.textContent = '#' + displayPath;
        ctx.appendChild(pathEl);
      }
      return ctx;
    }

    function buildCreateTagRow(parentPath, depth) {
      var createRow = document.createElement('div');
      createRow.className = 'tag-row is-editing tag-create-row';
      createRow.style.setProperty('--tag-depth', String(depth || 0));

      if (parentPath) {
        createRow.appendChild(buildTagFormContext('Subtag of', parentPath));
      }

      createRow.appendChild(
        createSidebarTagForm({
          initialValue: '',
          placeholder: parentPath ? 'Subtag name (e.g. phase 2)' : 'New tag (e.g. work/project 1)',
          ariaLabel: parentPath ? 'Create subtag under #' + parentPath : 'Create new tag',
          title: parentPath
            ? 'Enter subtag name under #' + parentPath + ' and press Enter'
            : 'Enter tag path (e.g. work/project 1) and press Enter',
          confirmTitle: 'Create tag',
          cancelTitle: 'Cancel new tag',
          selectFromLastSlash: false,
          onCancel: function () {
            state.creatingTagParent = null;
            renderSidebar();
          },
          onSubmit: function (val) {
            return createCustomTags(val, parentPath);
          }
        })
      );
      return createRow;
    }

    if (isCreatingAtRoot) {
      dom.tagTree.appendChild(buildCreateTagRow('', 0));
    }

    if (tree.length === 0) {
      if (!isCreatingAtRoot) {
        var empty = document.createElement('div');
        empty.className = 'tag-tree-empty';
        empty.textContent = 'No tags yet. Click + above to create one, or use #tag in a note.';
        dom.tagTree.appendChild(empty);
      }
      return;
    }

    function renderNodes(nodes, container, depth) {
      nodes.forEach(function (node) {
        var wrapper = document.createElement('div');
        wrapper.className = 'tag-node';
        wrapper.setAttribute('role', 'treeitem');

        var hasChildren = node.children && node.children.length > 0;
        var isCreatingChildHere =
          state.creatingTagParent !== null &&
          state.creatingTagParent !== '' &&
          state.creatingTagParent.toLowerCase() === node.key;
        var isExpanded = state.expandedTags[node.key] !== false || isCreatingChildHere;
        var isActive = state.filter.type === 'tag' && state.filter.tagKey === node.key;

        var isEditingThisTag = state.editingTagKey === node.key;
        var row = document.createElement('div');
        row.className =
          'tag-row' +
          (isActive ? ' is-active' : '') +
          (isEditingThisTag ? ' is-editing' : '');
        row.setAttribute('data-tag-key', node.key);
        if (typeof sidebarTagRowByKey.set === 'function') {
          sidebarTagRowByKey.set(node.key, row);
        } else {
          sidebarTagRowByKey[node.key] = row;
        }

        if (isEditingThisTag) {
          row.style.setProperty('--tag-depth', String(depth));
          row.appendChild(buildTagFormContext('Rename', node.path));
          row.appendChild(
            createSidebarTagForm({
              initialValue: node.path,
              ariaLabel: 'Rename tag #' + node.path,
              title: 'Edit full tag path (e.g. work/client alpha) and press Enter',
              confirmTitle: 'Save tag name',
              cancelTitle: 'Cancel rename',
              selectFromLastSlash: true,
              onCancel: function () {
                state.editingTagKey = null;
                renderSidebar();
              },
              onSubmit: function (val) {
                return renameGlobalTag(node.path, val);
              }
            })
          );
        } else {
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

          var rowActions = document.createElement('div');
          rowActions.className = 'tag-row-actions';

          var addSubtagBtn = document.createElement('button');
          addSubtagBtn.type = 'button';
          addSubtagBtn.className = 'tag-row-action-btn';
          addSubtagBtn.title = 'Add subtag under #' + node.path;
          addSubtagBtn.setAttribute('aria-label', 'Add subtag under #' + node.path);
          addSubtagBtn.appendChild(createSmallSvgIcon('plus'));
          addSubtagBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            state.editingTagKey = null;
            state.expandedTags[node.key] = true;
            state.creatingTagParent = node.path;
            renderSidebar();
          });

          var renameBtn = document.createElement('button');
          renameBtn.type = 'button';
          renameBtn.className = 'tag-row-action-btn';
          renameBtn.title = 'Rename #' + node.path;
          renameBtn.setAttribute('aria-label', 'Rename tag #' + node.path);
          renameBtn.appendChild(createSmallSvgIcon('pencil'));
          renameBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            state.creatingTagParent = null;
            state.editingTagKey = node.key;
            renderSidebar();
          });

          var deleteTagBtn = document.createElement('button');
          deleteTagBtn.type = 'button';
          deleteTagBtn.className = 'tag-row-action-btn is-danger';
          deleteTagBtn.title =
            hasChildren
              ? 'Delete #' + node.path + ' and subtags'
              : 'Delete #' + node.path;
          deleteTagBtn.setAttribute('aria-label', 'Delete tag #' + node.path);
          deleteTagBtn.appendChild(createSmallSvgIcon('trash'));
          deleteTagBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            deleteGlobalTag(node.path);
          });

          rowActions.appendChild(addSubtagBtn);
          rowActions.appendChild(renameBtn);
          rowActions.appendChild(deleteTagBtn);

          row.appendChild(selectBtn);
          row.appendChild(rowActions);
        }

        wrapper.appendChild(row);

        if (hasChildren || isCreatingChildHere) {
          var childContainer = document.createElement('div');
          childContainer.className = 'tag-node-children';
          childContainer.hidden = !isExpanded;
          childContainer.setAttribute('role', 'group');
          if (isCreatingChildHere) {
            childContainer.appendChild(buildCreateTagRow(node.path, depth + 1));
          }
          if (hasChildren) {
            renderNodes(node.children, childContainer, depth + 1);
          }
          wrapper.appendChild(childContainer);
        }

        container.appendChild(wrapper);
      });
    }

    renderNodes(tree, dom.tagTree, 0);
  }

  function toggleSnippetMarkdownTask(snippetId, taskIndex) {
    applyCardSnippetMutation(snippetId, function (prev, knownPaths) {
      var nextBody = toggleMarkdownTaskAtIndex(prev.body, taskIndex);
      if (nextBody === prev.body) {
        return { changed: false, snippet: prev };
      }
      var nextHeaderRaw = formatHeaderFromSnippet(prev).trim();
      var updated = cloneSnippetWithMeta(prev, nextHeaderRaw, nextBody, knownPaths);
      return { changed: true, snippet: updated };
    });
  }

  function renderBodyWithInlineTags(bodyEl, body, _matches, options) {
    var opts = options || {};
    var knownPaths = opts.knownTagPaths || getKnownTagPaths();
    var snippetId = opts.snippetId || null;
    renderMarkdownIntoElement(bodyEl, body, {
      forEditor: false,
      knownTagPaths: knownPaths,
      parseTags: true,
      onToggleTask: snippetId
        ? function (taskIdx) {
            toggleSnippetMarkdownTask(snippetId, taskIdx);
          }
        : null
    });
  }

  function renderReminders() {
    if (!SHOW_REMINDER_BANNER) {
      dom.reminderBanner.textContent = '';
      dom.reminderBanner.hidden = true;
      return;
    }
    var nowMs = Date.now();
    var dueReminders = getSnippetBuckets().tasksOpen.filter(function (s) {
      if (!Number.isFinite(s.task.reminderAt)) return false;
      if (s.task.reminderAt > nowMs) return false;
      return s.task.reminderDismissedAt !== s.task.reminderAt;
    });

    dom.reminderBanner.textContent = '';
    if (dueReminders.length === 0) {
      dom.reminderBanner.hidden = true;
      return;
    }

    dom.reminderBanner.hidden = false;

    var headerRow = document.createElement('div');
    headerRow.className = 'reminder-banner-header';
    var headerTitle = document.createElement('span');
    headerTitle.textContent =
      dueReminders.length === 1
        ? '1 Due Reminder'
        : dueReminders.length + ' Due Reminders';
    headerRow.appendChild(headerTitle);
    dom.reminderBanner.appendChild(headerRow);

    dueReminders.sort(function (a, b) {
      return a.task.reminderAt - b.task.reminderAt;
    });

    dueReminders.forEach(function (snippet) {
      var item = document.createElement('div');
      item.className = 'reminder-item';

      var info = document.createElement('div');
      info.className = 'reminder-item-info';

      var textEl = document.createElement('div');
      textEl.className = 'reminder-item-text';
      var plainReminderBody = markdownToPlainText(snippet.body) || snippet.body;
      textEl.textContent = snippet.title ? snippet.title + ' — ' + plainReminderBody : plainReminderBody;

      var metaEl = document.createElement('div');
      metaEl.className = 'reminder-item-meta';
      var dueText = snippet.task.dueDate
        ? 'Due ' + formatShortDueDate(snippet.task.dueDate, snippet.task.dueTime, nowMs)
        : 'Reminder';
      metaEl.textContent = dueText + ' · Reminded ' + formatTime(snippet.task.reminderAt, false);

      info.appendChild(textEl);
      info.appendChild(metaEl);

      var actions = document.createElement('div');
      actions.className = 'reminder-item-actions';

      var completeBtn = document.createElement('button');
      completeBtn.type = 'button';
      completeBtn.className = 'btn btn-primary btn-xs';
      completeBtn.textContent = 'Complete';
      completeBtn.addEventListener('click', function () {
        toggleTaskCompletion(snippet.id);
      });

      function makeSnoozeBtn(label, minutes) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-subtle btn-xs';
        btn.textContent = label;
        btn.addEventListener('click', function () {
          snippet.task.reminderAt = Date.now() + minutes * 60 * 1000;
          snippet.task.reminderDismissedAt = null;
          persistSnippets({ changedIds: [snippet.id] });
          renderAll();
          showToast('Snoozed reminder for ' + label.replace('Snooze ', ''));
        });
        return btn;
      }

      var dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'btn btn-ghost btn-xs';
      dismissBtn.textContent = 'Dismiss';
      dismissBtn.addEventListener('click', function () {
        snippet.task.reminderDismissedAt = snippet.task.reminderAt;
        persistSnippets({ changedIds: [snippet.id] });
        renderAll();
      });

      actions.appendChild(completeBtn);
      actions.appendChild(makeSnoozeBtn('Snooze 15m', 15));
      actions.appendChild(makeSnoozeBtn('Snooze 1h', 60));
      actions.appendChild(dismissBtn);

      item.appendChild(info);
      item.appendChild(actions);
      dom.reminderBanner.appendChild(item);
    });
  }

  function renderToolbar() {
    var hasPriorityFilter = state.priorityFilter.length > 0;
    var prioButtons = dom.priorityFilter.querySelectorAll('.priority-filter-btn');
    for (var i = 0; i < prioButtons.length; i++) {
      var btn = prioButtons[i];
      var val = btn.getAttribute('data-priority');
      var isActive =
        val === 'all' ? !hasPriorityFilter : state.priorityFilter.indexOf(val) !== -1;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }

    var isTimeline = state.prefs.viewMode === 'timeline';
    var isList = state.prefs.viewMode === 'list';
    var isDay = state.prefs.viewMode === 'day';
    dom.viewTimeline.classList.toggle('is-active', isTimeline);
    dom.viewList.classList.toggle('is-active', isList);
    dom.viewDay.classList.toggle('is-active', isDay);

    var isUpcomingDue = isUpcomingDueTimelineFilter();
    var activeSortOrder = getActiveSortOrder();
    if (dom.sortOrder.options && dom.sortOrder.options.length >= 2) {
      for (var optIdx = 0; optIdx < dom.sortOrder.options.length; optIdx++) {
        var opt = dom.sortOrder.options[optIdx];
        if (opt.value === 'desc') {
          opt.textContent = isUpcomingDue ? 'Furthest first' : 'Newest first';
        } else if (opt.value === 'asc') {
          opt.textContent = isUpcomingDue ? 'Soonest first' : 'Oldest first';
        }
      }
    }
    dom.sortOrder.title = isUpcomingDue
      ? 'Order due dates across the upcoming timeline'
      : 'Order dates across the whole timeline';
    dom.sortOrder.value = activeSortOrder;
    dom.dayTimeSort.value = state.prefs.timeSortOrder;
    dom.dayTimeSort.classList.toggle('is-active', state.prefs.timeSortOrder !== 'match');
    if (state.prefs.timeSortOrder === 'match') {
      var matchedLabel =
        activeSortOrder === 'asc' ? 'Earliest → Latest' : 'Latest → Earliest';
      dom.dayTimeSort.title =
        'Order times inside each date (currently matching timeline: ' + matchedLabel + ')';
    } else {
      dom.dayTimeSort.title = 'Order times inside each date independently of timeline date order';
    }
    dom.btnClockFormat.textContent = state.prefs.clockFormat;
    var arrowNavOn = Boolean(state.prefs.dayArrowNav);
    dom.btnDayArrowNav.textContent = arrowNavOn ? 'On' : 'Off';
    dom.btnDayArrowNav.classList.toggle('is-active', arrowNavOn);
    dom.btnDayArrowNav.setAttribute('aria-pressed', arrowNavOn ? 'true' : 'false');
    dom.btnDayArrowNav.title = arrowNavOn
      ? 'Left/Right arrow keys switch days (click to turn off)'
      : 'Left/Right arrow keys disabled (click to turn on)';
    updateToolbarMinifiedBar();
  }

  function createTaskStatusIconSvg(status) {
    var svgNs = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '3');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    if (status === 'cancelled') {
      var x1 = document.createElementNS(svgNs, 'line');
      x1.setAttribute('x1', '6');
      x1.setAttribute('y1', '6');
      x1.setAttribute('x2', '18');
      x1.setAttribute('y2', '18');
      var x2 = document.createElementNS(svgNs, 'line');
      x2.setAttribute('x1', '18');
      x2.setAttribute('y1', '6');
      x2.setAttribute('x2', '6');
      x2.setAttribute('y2', '18');
      svg.appendChild(x1);
      svg.appendChild(x2);
    } else if (status === 'wont_do') {
      var dash = document.createElementNS(svgNs, 'line');
      dash.setAttribute('x1', '5');
      dash.setAttribute('y1', '12');
      dash.setAttribute('x2', '19');
      dash.setAttribute('y2', '12');
      svg.appendChild(dash);
    } else {
      var check = document.createElementNS(svgNs, 'polyline');
      check.setAttribute('points', '20 6 9 17 4 12');
      svg.appendChild(check);
    }

    return svg;
  }

  function closeStatusPopover() {
    if (state.statusMenu.anchorEl) {
      state.statusMenu.anchorEl.setAttribute('aria-expanded', 'false');
    }
    state.statusMenu = {
      isOpen: false,
      snippetId: null,
      anchorEl: null
    };
    dom.taskStatusPopover.hidden = true;
    dom.taskStatusPopover.textContent = '';
  }

  function positionStatusPopover() {
    if (
      !state.statusMenu.isOpen ||
      !state.statusMenu.anchorEl ||
      !document.body.contains(state.statusMenu.anchorEl)
    ) {
      closeStatusPopover();
      return;
    }
    var rect = state.statusMenu.anchorEl.getBoundingClientRect();
    var popRect = dom.taskStatusPopover.getBoundingClientRect();
    var top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popRect.height - 6);
    }
    var left = Math.max(12, Math.min(rect.left, window.innerWidth - popRect.width - 12));
    dom.taskStatusPopover.style.left = Math.round(left) + 'px';
    dom.taskStatusPopover.style.top = Math.round(top) + 'px';
  }

  function renderStatusPopover(snippet) {
    dom.taskStatusPopover.textContent = '';
    var currentStatus = normalizeTaskStatus(snippet.task && snippet.task.status);
    var options = [
      { value: 'open', label: 'Open', iconClass: 'is-open' },
      { value: 'completed', label: 'Completed', iconClass: 'is-completed' },
      { value: 'cancelled', label: 'Cancelled', iconClass: 'is-cancelled' },
      { value: 'wont_do', label: "Won't do", iconClass: 'is-wont-do' }
    ];

    var optionBtns = [];
    options.forEach(function (opt, idx) {
      var isCurrent = currentStatus === opt.value;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'task-status-option' + (isCurrent ? ' is-current' : '');
      btn.setAttribute('role', 'menuitemradio');
      btn.setAttribute('aria-checked', isCurrent ? 'true' : 'false');

      var iconBox = document.createElement('span');
      iconBox.className = 'task-status-option-icon ' + opt.iconClass;
      iconBox.appendChild(createTaskStatusIconSvg(opt.value));

      var labelSpan = document.createElement('span');
      labelSpan.className = 'task-status-option-label';
      labelSpan.textContent = opt.label;

      btn.appendChild(iconBox);
      btn.appendChild(labelSpan);

      if (isCurrent) {
        var activeMark = document.createElement('span');
        activeMark.className = 'task-status-option-check';
        activeMark.setAttribute('aria-hidden', 'true');
        activeMark.textContent = '✓';
        btn.appendChild(activeMark);
      }

      btn.addEventListener('click', function (e) {
        e.stopPropagation();
        var targetId = snippet.id;
        closeStatusPopover();
        setTaskStatus(targetId, opt.value);
      });

      btn.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          optionBtns[(idx + 1) % optionBtns.length].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          optionBtns[(idx - 1 + optionBtns.length) % optionBtns.length].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          optionBtns[0].focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          optionBtns[optionBtns.length - 1].focus();
        }
      });

      optionBtns.push(btn);
      dom.taskStatusPopover.appendChild(btn);
    });

    dom.taskStatusPopover.hidden = false;
    positionStatusPopover();

    var currentIdx = options.findIndex(function (o) {
      return o.value === currentStatus;
    });
    var focusTarget = optionBtns[currentIdx >= 0 ? currentIdx : 0];
    if (focusTarget) {
      focusTarget.focus();
    }
  }

  function openStatusPopover(anchorEl, snippet) {
    closeCalendarPopover();
    closePalettePopover();
    if (state.statusMenu.isOpen && state.statusMenu.snippetId === snippet.id) {
      closeStatusPopover();
      return;
    }
    if (state.statusMenu.anchorEl) {
      state.statusMenu.anchorEl.setAttribute('aria-expanded', 'false');
    }
    state.statusMenu = {
      isOpen: true,
      snippetId: snippet.id,
      anchorEl: anchorEl
    };
    if (anchorEl.getAttribute('aria-haspopup') === 'menu') {
      anchorEl.setAttribute('aria-expanded', 'true');
    }
    renderStatusPopover(snippet);
  }

  function formatTooltipDateTime(ms) {
    return new Date(ms).toLocaleString() + ' ' + getLocalTimezoneInfo(ms).compact;
  }

  function buildSnippetTimestampTooltip(snippet, displayTs, tsSource) {
    var manualTs = normalizeManualTimestamp(snippet && snippet.manual);
    var updatedTs = normalizeManualTimestamp(snippet && snippet.updated);
    if (tsSource === 'manual') {
      return (
        formatTooltipDateTime(displayTs) +
        ' (manual · created ' +
        formatTooltipDateTime(snippet.createdAt) +
        (updatedTs !== null ? ' · updated ' + formatTooltipDateTime(updatedTs) : '') +
        ')'
      );
    }
    if (tsSource === 'updated') {
      return (
        formatTooltipDateTime(displayTs) +
        ' (updated · created ' +
        formatTooltipDateTime(snippet.createdAt) +
        (manualTs !== null ? ' · manual ' + formatTooltipDateTime(manualTs) : '') +
        ')'
      );
    }
    return formatTooltipDateTime(displayTs);
  }

  function buildCardTagEditor(snippet, displayHeaderTags, inlineParsed) {
    var editor = document.createElement('div');
    editor.className = 'card-tag-editor';

    var headerSet = Object.create(null);
    var editableItems = [];
    var seen = Object.create(null);

    displayHeaderTags.forEach(function (t) {
      var key = String(t).toLowerCase();
      headerSet[key] = true;
      if (!seen[key]) {
        seen[key] = true;
        editableItems.push({ path: t, isInlineOnly: false });
      }
    });

    (inlineParsed && Array.isArray(inlineParsed.tags) ? inlineParsed.tags : []).forEach(function (t) {
      var key = String(t).toLowerCase();
      if (!seen[key]) {
        seen[key] = true;
        editableItems.push({ path: t, isInlineOnly: !headerSet[key] });
      }
    });

    if (editableItems.length > 0) {
      var pillsRow = document.createElement('div');
      pillsRow.className = 'card-tag-editor-pills';

      editableItems.forEach(function (item) {
        var isEditingThisPill =
          state.editingCardTagOldPath &&
          state.editingCardTagOldPath.toLowerCase() === item.path.toLowerCase();

        if (isEditingThisPill) {
          var pillForm = document.createElement('form');
          pillForm.className = 'card-tag-pill-edit-form';

          var pillInput = document.createElement('input');
          pillInput.type = 'text';
          pillInput.className = 'card-tag-pill-input';
          pillInput.value = item.path;
          pillInput.setAttribute('aria-label', 'Edit tag #' + item.path);

          var pillSaveBtn = document.createElement('button');
          pillSaveBtn.type = 'submit';
          pillSaveBtn.className = 'tag-row-action-btn is-confirm';
          pillSaveBtn.title = 'Save tag';
          pillSaveBtn.setAttribute('aria-label', 'Save tag');
          pillSaveBtn.appendChild(createSmallSvgIcon('check'));

          var pillCancelBtn = document.createElement('button');
          pillCancelBtn.type = 'button';
          pillCancelBtn.className = 'tag-row-action-btn';
          pillCancelBtn.title = 'Cancel';
          pillCancelBtn.setAttribute('aria-label', 'Cancel tag edit');
          pillCancelBtn.appendChild(createSmallSvgIcon('close'));
          pillCancelBtn.addEventListener('click', function () {
            state.editingCardTagOldPath = null;
            rerenderSnippetCards([snippet.id]);
          });

          pillInput.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
              e.preventDefault();
              state.editingCardTagOldPath = null;
              rerenderSnippetCards([snippet.id]);
            }
          });

          pillForm.addEventListener('submit', function (e) {
            e.preventDefault();
            if (!renameCardTag(snippet.id, item.path, pillInput.value)) {
              pillInput.focus();
            }
          });

          pillForm.appendChild(pillInput);
          pillForm.appendChild(pillSaveBtn);
          pillForm.appendChild(pillCancelBtn);
          pillsRow.appendChild(pillForm);

          setTimeout(function () {
            if (!document.body.contains(pillInput)) return;
            pillInput.focus();
            var slashIdx = pillInput.value.lastIndexOf('/');
            var selStart = slashIdx !== -1 ? slashIdx + 1 : 0;
            pillInput.setSelectionRange(selStart, pillInput.value.length);
          }, 0);
          return;
        }

        var pill = document.createElement('span');
        pill.className =
          'tag-pill is-editable' + (item.isInlineOnly ? ' is-inline' : '');

        var labelBtn = document.createElement('button');
        labelBtn.type = 'button';
        labelBtn.className = 'tag-pill-edit-label';
        labelBtn.textContent = '#' + item.path;
        labelBtn.title = 'Click to rename #' + item.path + ' on this snippet';
        labelBtn.addEventListener('click', function () {
          state.editingCardTagOldPath = item.path;
          rerenderSnippetCards([snippet.id]);
        });
        pill.appendChild(labelBtn);

        if (item.isInlineOnly) {
          var origin = document.createElement('span');
          origin.className = 'tag-pill-origin';
          origin.textContent = 'inline';
          pill.appendChild(origin);
        }

        var removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'tag-pill-remove';
        removeBtn.textContent = '×';
        removeBtn.title = 'Remove #' + item.path;
        removeBtn.setAttribute('aria-label', 'Remove tag #' + item.path);
        removeBtn.addEventListener('click', function () {
          removeCardTag(snippet.id, item.path);
        });
        pill.appendChild(removeBtn);

        pillsRow.appendChild(pill);
      });

      editor.appendChild(pillsRow);
    }

    var addRow = document.createElement('div');
    addRow.className = 'card-tag-add-row';

    var inputWrap = document.createElement('div');
    inputWrap.className = 'card-tag-input-wrap';

    var addInput = document.createElement('input');
    addInput.type = 'text';
    addInput.className = 'card-tag-add-input';
    addInput.placeholder = 'Add tag (e.g. work/project 1)...';
    addInput.setAttribute('aria-label', 'Add tag to snippet');

    var menuEl = document.createElement('div');
    menuEl.className = 'tag-autocomplete card-tag-autocomplete';
    menuEl.setAttribute('role', 'listbox');
    menuEl.hidden = true;

    var acItems = [];
    var acActive = -1;

    function hideCardAc() {
      acItems = [];
      acActive = -1;
      menuEl.hidden = true;
      menuEl.textContent = '';
    }

    function renderCardAc() {
      menuEl.textContent = '';
      if (acItems.length === 0) {
        menuEl.hidden = true;
        return;
      }
      menuEl.hidden = false;
      acItems.forEach(function (tagPath, idx) {
        var opt = document.createElement('button');
        opt.type = 'button';
        opt.className = 'autocomplete-option' + (idx === acActive ? ' is-highlighted' : '');
        opt.setAttribute('role', 'option');
        opt.setAttribute('aria-selected', idx === acActive ? 'true' : 'false');

        var pSpan = document.createElement('span');
        pSpan.className = 'autocomplete-path';
        pSpan.textContent = '#' + tagPath;

        var hSpan = document.createElement('span');
        hSpan.className = 'autocomplete-hint';
        hSpan.textContent = 'Add';

        opt.appendChild(pSpan);
        opt.appendChild(hSpan);

        opt.addEventListener('mousedown', function (e) {
          e.preventDefault();
          hideCardAc();
          addCardTags(snippet.id, tagPath);
        });

        menuEl.appendChild(opt);
      });
    }

    function updateCardAc() {
      var raw = addInput.value.trim().replace(/^#+/, '').toLowerCase();
      var existingSet = Object.create(null);
      (Array.isArray(snippet.tags) ? snippet.tags : []).forEach(function (t) {
        existingSet[String(t).toLowerCase()] = true;
      });
      var known = getKnownTagPaths();
      var matches = known.filter(function (p) {
        if (existingSet[p.toLowerCase()]) return false;
        if (!raw) return true;
        return p.toLowerCase().indexOf(raw) !== -1;
      });
      if (matches.length === 0) {
        hideCardAc();
        return;
      }
      acItems = matches.slice(0, 10);
      acActive = -1;
      renderCardAc();
    }

    function submitCardTagInput() {
      var val = acActive >= 0 && acItems[acActive] ? acItems[acActive] : addInput.value;
      hideCardAc();
      if (addCardTags(snippet.id, val)) {
        addInput.value = '';
      } else {
        addInput.focus();
      }
    }

    addInput.addEventListener('focus', updateCardAc);
    addInput.addEventListener('input', updateCardAc);
    addInput.addEventListener('blur', function () {
      setTimeout(hideCardAc, 120);
    });
    addInput.addEventListener('keydown', function (e) {
      if (e.key === 'ArrowDown' && !menuEl.hidden && acItems.length > 0) {
        e.preventDefault();
        acActive = (acActive + 1) % acItems.length;
        renderCardAc();
      } else if (e.key === 'ArrowUp' && !menuEl.hidden && acItems.length > 0) {
        e.preventDefault();
        acActive = acActive <= 0 ? acItems.length - 1 : acActive - 1;
        renderCardAc();
      } else if (e.key === 'Tab' && !menuEl.hidden && acItems.length > 0) {
        e.preventDefault();
        var chosen = acItems[acActive >= 0 ? acActive : 0];
        addInput.value = chosen;
        addInput.setSelectionRange(chosen.length, chosen.length);
        updateCardAc();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        submitCardTagInput();
      } else if (e.key === 'Escape') {
        e.preventDefault();
        if (!menuEl.hidden) {
          hideCardAc();
        } else {
          state.editingTagsId = null;
          state.editingCardTagOldPath = null;
          rerenderSnippetCards([snippet.id]);
        }
      }
    });

    inputWrap.appendChild(addInput);
    inputWrap.appendChild(menuEl);

    var addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'btn btn-primary btn-xs card-tag-add-btn';
    addBtn.textContent = 'Add';
    addBtn.addEventListener('click', submitCardTagInput);

    var doneBtn = document.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'btn btn-subtle btn-xs card-tag-done-btn';
    doneBtn.textContent = 'Done';
    doneBtn.addEventListener('click', function () {
      state.editingTagsId = null;
      state.editingCardTagOldPath = null;
      rerenderSnippetCards([snippet.id]);
    });

    addRow.appendChild(inputWrap);
    addRow.appendChild(addBtn);
    addRow.appendChild(doneBtn);
    editor.appendChild(addRow);

    if (!state.editingCardTagOldPath) {
      setTimeout(function () {
        if (document.body.contains(addInput)) {
          addInput.focus();
        }
      }, 0);
    }

    return editor;
  }

  function createSnippetCard(snippet, options) {
    var opts = options || {};
    var hideTimestamp = Boolean(opts.hideTimestamp);
    var isTask = Boolean(snippet.isTask && snippet.task);
    var taskStatus = isTask ? normalizeTaskStatus(snippet.task.status) : 'open';
    var isClosed = isTask && isTaskClosedStatus(taskStatus);
    var statusCardClass =
      taskStatus === 'completed'
        ? ' is-task-completed'
        : taskStatus === 'cancelled'
          ? ' is-task-cancelled'
          : taskStatus === 'wont_do'
            ? ' is-task-wont-do'
            : '';

    var isEditingTags = state.editingTagsId === snippet.id;
    var card = document.createElement('article');
    card.className =
      'snippet-card' +
      (isTask ? ' is-task' : '') +
      (isClosed ? ' is-task-closed' : '') +
      (isEditingTags ? ' is-editing-tags' : '') +
      statusCardClass;
    card.setAttribute('data-id', snippet.id);

    if (state.editingId === snippet.id) {
      var form = document.createElement('form');
      form.className = 'snippet-edit-form';

      var dateRow = document.createElement('div');
      dateRow.className = 'snippet-edit-date-row';

      var dateLabel = document.createElement('label');
      dateLabel.className = 'task-field-label';
      dateLabel.setAttribute('for', 'snippet-edit-created-' + snippet.id);
      dateLabel.textContent = 'Timestamp';

      var dateInput = document.createElement('input');
      dateInput.type = 'datetime-local';
      dateInput.step = '1';
      dateInput.id = 'snippet-edit-created-' + snippet.id;
      dateInput.className = 'task-input snippet-edit-date-input';
      dateInput.setAttribute('aria-label', 'Snippet timestamp');
      dateInput.value = formatLocalDateTimeInput(getSnippetTimestamp(snippet), true);

      var updatedTsForEdit = normalizeManualTimestamp(snippet.updated);
      var origInfo = document.createElement('span');
      origInfo.className = 'snippet-edit-date-orig';
      origInfo.textContent =
        'Created: ' +
        new Date(snippet.createdAt).toLocaleString() +
        (updatedTsForEdit !== null
          ? ' · Updated: ' + new Date(updatedTsForEdit).toLocaleString()
          : '');

      var resetDateBtn = document.createElement('button');
      resetDateBtn.type = 'button';
      resetDateBtn.className = 'quick-pill snippet-edit-date-reset';
      resetDateBtn.textContent = 'Reset to original';

      function syncDateEditMeta() {
        var parsed = parseLocalDateTime(dateInput.value);
        var createdSec = Math.floor(Number(snippet.createdAt) / 1000);
        var differsFromCreated =
          parsed !== null &&
          (!Number.isFinite(createdSec) || Math.floor(parsed / 1000) !== createdSec);
        resetDateBtn.hidden = !differsFromCreated;
        origInfo.hidden = !(differsFromCreated || hasUpdatedTimestamp(snippet));
      }

      resetDateBtn.addEventListener('click', function () {
        dateInput.value = formatLocalDateTimeInput(snippet.createdAt, true);
        syncDateEditMeta();
      });
      dateInput.addEventListener('input', syncDateEditMeta);
      dateInput.addEventListener('change', syncDateEditMeta);
      syncDateEditMeta();

      dateRow.appendChild(dateLabel);
      dateRow.appendChild(dateInput);
      dateRow.appendChild(origInfo);
      dateRow.appendChild(resetDateBtn);

      var headerInput = document.createElement('input');
      headerInput.type = 'text';
      headerInput.className = 'snippet-edit-header';
      headerInput.placeholder = 'Optional header or direct tags — e.g. #work/project 1/etc';
      headerInput.value = formatHeaderFromSnippet(snippet);

      var bodyInput = document.createElement('div');
      bodyInput.className = 'snippet-edit-body md-editor';
      bodyInput.setAttribute('contenteditable', 'true');
      bodyInput.setAttribute('role', 'textbox');
      bodyInput.setAttribute('aria-multiline', 'true');
      bodyInput.setAttribute('tabindex', '0');
      bodyInput.setAttribute('data-placeholder', 'Write markdown or plain notes…');

      var taskEditor = buildInlineTaskEditor(isTask, snippet.task);

      var editEditor = createMarkdownEditor(bodyInput, {
        initialMarkdown: snippet.body,
        onSubmit: function () {
          saveEditedSnippet(
            snippet.id,
            headerInput.value,
            editEditor.getMarkdown(),
            taskEditor.getResult(),
            dateInput.value
          );
        },
        onEscape: function () {
          state.editingId = null;
          rerenderSnippetCards([snippet.id]);
        }
      });

      var actionsRow = document.createElement('div');
      actionsRow.className = 'snippet-edit-actions';

      var cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-subtle btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', function () {
        state.editingId = null;
        rerenderSnippetCards([snippet.id]);
      });

      var saveBtn = document.createElement('button');
      saveBtn.type = 'submit';
      saveBtn.className = 'btn btn-primary btn-sm';
      saveBtn.textContent = 'Save Changes';

      actionsRow.appendChild(cancelBtn);
      actionsRow.appendChild(saveBtn);
      form.appendChild(dateRow);
      form.appendChild(headerInput);
      form.appendChild(bodyInput);
      form.appendChild(taskEditor.element);
      form.appendChild(actionsRow);

      form.addEventListener('submit', function (e) {
        e.preventDefault();
        saveEditedSnippet(
          snippet.id,
          headerInput.value,
          editEditor.getMarkdown(),
          taskEditor.getResult(),
          dateInput.value
        );
      });

      function handleEditEscape(e) {
        if (e.key === 'Escape') {
          state.editingId = null;
          rerenderSnippetCards([snippet.id]);
        }
      }
      dateInput.addEventListener('keydown', handleEditEscape);
      headerInput.addEventListener('keydown', handleEditEscape);

      card.appendChild(form);
      setTimeout(function () {
        editEditor.focusEnd();
      }, 0);
      return card;
    }

    var top = document.createElement('div');
    top.className = 'snippet-card-top';

    var metaLeft = document.createElement('div');
    metaLeft.className = 'snippet-meta-left';

    if (isTask) {
      var statusControl = document.createElement('div');
      statusControl.className = 'task-status-control';

      var checkBtn = document.createElement('button');
      checkBtn.type = 'button';
      var statusBtnClass =
        taskStatus === 'completed'
          ? ' is-checked'
          : taskStatus === 'cancelled'
            ? ' is-cancelled'
            : taskStatus === 'wont_do'
              ? ' is-wont-do'
              : '';
      checkBtn.className = 'task-checkbox' + statusBtnClass;
      checkBtn.setAttribute('role', 'checkbox');
      checkBtn.setAttribute('aria-checked', isClosed ? 'true' : 'false');
      checkBtn.setAttribute('aria-label', isClosed ? 'Reopen task' : 'Mark task complete');
      checkBtn.title = isClosed ? 'Reopen task (right-click for status)' : 'Mark complete (right-click for status)';
      checkBtn.appendChild(createTaskStatusIconSvg(taskStatus));
      checkBtn.addEventListener('click', function () {
        toggleTaskCompletion(snippet.id);
      });
      checkBtn.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        e.stopPropagation();
        openStatusPopover(statusControl, snippet);
      });

      var statusMenuBtn = document.createElement('button');
      statusMenuBtn.type = 'button';
      statusMenuBtn.className = 'task-status-menu-btn';
      statusMenuBtn.setAttribute('aria-haspopup', 'menu');
      statusMenuBtn.setAttribute('aria-expanded', 'false');
      statusMenuBtn.setAttribute('aria-label', 'Choose task status');
      statusMenuBtn.title = "Set status: Open, Completed, Cancelled, Won't do";

      var svgNsMenu = 'http://www.w3.org/2000/svg';
      var menuChev = document.createElementNS(svgNsMenu, 'svg');
      menuChev.setAttribute('width', '10');
      menuChev.setAttribute('height', '10');
      menuChev.setAttribute('viewBox', '0 0 24 24');
      menuChev.setAttribute('fill', 'none');
      menuChev.setAttribute('stroke', 'currentColor');
      menuChev.setAttribute('stroke-width', '2.5');
      menuChev.setAttribute('stroke-linecap', 'round');
      menuChev.setAttribute('stroke-linejoin', 'round');
      menuChev.setAttribute('aria-hidden', 'true');
      var menuPoly = document.createElementNS(svgNsMenu, 'polyline');
      menuPoly.setAttribute('points', '6 9 12 15 18 9');
      menuChev.appendChild(menuPoly);
      statusMenuBtn.appendChild(menuChev);

      statusMenuBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        openStatusPopover(statusMenuBtn, snippet);
      });

      statusControl.appendChild(checkBtn);
      statusControl.appendChild(statusMenuBtn);
      metaLeft.appendChild(statusControl);
    }

    var displayTs = getSnippetTimestamp(snippet);
    var tsSource = getSnippetTimestampSource(snippet);
    var updatedTs = normalizeManualTimestamp(snippet.updated);
    if (!hideTimestamp) {
      var timeBadge = document.createElement('span');
      timeBadge.className =
        'snippet-timestamp' +
        (tsSource === 'manual' ? ' is-manual' : tsSource === 'updated' ? ' is-updated' : '');
      timeBadge.textContent = formatTime(displayTs, true);
      timeBadge.title = buildSnippetTimestampTooltip(snippet, displayTs, tsSource);
      metaLeft.appendChild(timeBadge);
    }

    if (snippet.title) {
      var titleEl = document.createElement('span');
      titleEl.className = 'snippet-title';
      titleEl.textContent = snippet.title;
      metaLeft.appendChild(titleEl);
    }

    if (updatedTs !== null && (!hideTimestamp || tsSource !== 'updated')) {
      var editedEl = document.createElement('span');
      editedEl.className = 'snippet-edited';
      editedEl.textContent = 'updated';
      editedEl.title = 'Updated ' + new Date(updatedTs).toLocaleString();
      metaLeft.appendChild(editedEl);
    }

    var actions = document.createElement('div');
    actions.className = 'snippet-actions';

    var convertBtn = document.createElement('button');
    convertBtn.type = 'button';
    convertBtn.className = 'card-action-btn';
    convertBtn.textContent = isTask ? 'To Note' : 'Make Task';
    convertBtn.addEventListener('click', function () {
      convertSnippetTaskMode(snippet.id);
    });

    var tagsBtn = document.createElement('button');
    tagsBtn.type = 'button';
    tagsBtn.className = 'card-action-btn' + (isEditingTags ? ' is-active' : '');
    tagsBtn.textContent = isEditingTags ? 'Done' : 'Tags';
    tagsBtn.title = isEditingTags ? 'Finish editing tags' : 'Add, rename, or remove tags';
    tagsBtn.addEventListener('click', function () {
      var prevEditId = state.editingId;
      var prevTagsId = state.editingTagsId;
      if (state.editingTagsId === snippet.id) {
        state.editingTagsId = null;
        state.editingCardTagOldPath = null;
      } else {
        state.editingTagsId = snippet.id;
        state.editingCardTagOldPath = null;
        state.editingId = null;
      }
      rerenderSnippetCards([prevEditId, prevTagsId, snippet.id]);
    });

    var editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'card-action-btn';
    editBtn.textContent = 'Edit';
    editBtn.addEventListener('click', function () {
      var prevEditId = state.editingId;
      var prevTagsId = state.editingTagsId;
      state.editingId = snippet.id;
      state.editingTagsId = null;
      state.editingCardTagOldPath = null;
      rerenderSnippetCards([prevEditId, prevTagsId, snippet.id]);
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

    actions.appendChild(convertBtn);
    actions.appendChild(tagsBtn);
    actions.appendChild(editBtn);
    actions.appendChild(copyBtn);
    actions.appendChild(delBtn);

    var knownPaths = Array.isArray(opts.knownTagPaths)
      ? opts.knownTagPaths
      : getKnownTagPaths();
    var headerTags = Array.isArray(snippet.headerTags)
      ? snippet.headerTags
      : parseHeader(snippet.headerRaw || '').tags;
    var inlineParsed = getCachedInlineTags(snippet.body, knownPaths);
    var displayHeaderTags =
      headerTags.length > 0
        ? headerTags
        : inlineParsed.matches.length === 0 && Array.isArray(snippet.tags) && snippet.tags.length > 0
          ? snippet.tags
          : [];

    var prioBadge = null;
    if (isTask && snippet.task.priority) {
      var taskPrio = snippet.task.priority;
      var isPrioActive = state.priorityFilter.indexOf(taskPrio) !== -1;
      prioBadge = document.createElement('button');
      prioBadge.type = 'button';
      prioBadge.className =
        'task-badge is-priority-' + taskPrio + (isPrioActive ? ' is-active-filter' : '');
      prioBadge.title = isPrioActive
        ? 'Remove ' + taskPrio + ' priority from filter'
        : 'Add ' + taskPrio + ' priority to filter';
      prioBadge.textContent = taskPrio.charAt(0).toUpperCase() + taskPrio.slice(1) + ' priority';
      (function (prio) {
        prioBadge.addEventListener('click', function () {
          togglePriorityFilter(prio);
        });
      })(taskPrio);
    }

    var tagsRow = null;
    if (prioBadge || (!isEditingTags && displayHeaderTags.length > 0)) {
      tagsRow = document.createElement('div');
      tagsRow.className = 'snippet-tags';
      if (prioBadge) {
        tagsRow.appendChild(prioBadge);
      }
      if (!isEditingTags) {
        displayHeaderTags.forEach(function (t) {
          tagsRow.appendChild(createTagPillElement(t, true));
        });
      }
    }

    var useFloatingActions = false;
    if (metaLeft.childNodes.length > 0) {
      top.appendChild(metaLeft);
      top.appendChild(actions);
      card.appendChild(top);
      if (tagsRow) {
        card.appendChild(tagsRow);
      }
    } else if (tagsRow) {
      tagsRow.classList.add('is-inline-tags');
      top.appendChild(tagsRow);
      top.appendChild(actions);
      card.appendChild(top);
    } else if (isEditingTags) {
      var spacerLeft = document.createElement('div');
      spacerLeft.className = 'snippet-meta-left';
      top.appendChild(spacerLeft);
      top.appendChild(actions);
      card.appendChild(top);
    } else {
      useFloatingActions = true;
      card.classList.add('is-compact-top');
      actions.classList.add('is-floating-actions');
    }

    if (isEditingTags) {
      card.appendChild(buildCardTagEditor(snippet, displayHeaderTags, inlineParsed));
    }

    var bodyEl = document.createElement('div');
    bodyEl.className = 'snippet-body md-rendered';
    renderBodyWithInlineTags(bodyEl, snippet.body, inlineParsed.matches, {
      knownTagPaths: knownPaths,
      snippetId: snippet.id
    });
    card.appendChild(bodyEl);

    if (isTask) {
      var t = snippet.task;
      var nowMs = Date.now();
      var taskMetaRow = document.createElement('div');
      taskMetaRow.className = 'task-meta-row';

      if (t.dueDate) {
        var dueBucket = getTaskDueBucket(t, nowMs);
        var dueBadge = document.createElement('span');
        dueBadge.className =
          'task-badge' +
          (dueBucket === 'overdue'
            ? ' is-overdue'
            : dueBucket === 'today'
              ? ' is-due-today'
              : '');
        dueBadge.textContent =
          (dueBucket === 'overdue' ? 'Overdue · ' : 'Due ') +
          formatShortDueDate(t.dueDate, t.dueTime, nowMs);
        taskMetaRow.appendChild(dueBadge);
      }

      if (t.status === 'open' && t.reminderPreset !== 'none' && Number.isFinite(t.reminderAt)) {
        var remBadge = document.createElement('span');
        remBadge.className = 'task-badge is-reminder';
        remBadge.textContent = 'Remind: ' + formatReminderLabel(t);
        taskMetaRow.appendChild(remBadge);
      }

      if (t.recurrence) {
        var recBadge = document.createElement('span');
        recBadge.className = 'task-badge is-recurrence';
        recBadge.textContent = formatRecurrenceSummary(t.recurrence);
        taskMetaRow.appendChild(recBadge);
      }

      var closedBadgeInfo = formatClosedTaskStatusBadge(t, state.prefs.clockFormat);
      if (closedBadgeInfo) {
        var closedBadge = document.createElement('span');
        closedBadge.className = closedBadgeInfo.className;
        closedBadge.textContent = closedBadgeInfo.text;
        if (closedBadgeInfo.timestampMs !== null) {
          closedBadge.title = formatTooltipDateTime(closedBadgeInfo.timestampMs);
        }
        taskMetaRow.appendChild(closedBadge);
      }

      if (t.status !== 'completed' && Array.isArray(t.completionHistory) && t.completionHistory.length > 0) {
        var histBadge = document.createElement('span');
        histBadge.className = 'task-badge is-history';
        histBadge.textContent = 'Done ' + t.completionHistory.length + '×';
        taskMetaRow.appendChild(histBadge);
      }

      if (taskMetaRow.childNodes.length > 0) {
        card.appendChild(taskMetaRow);
      }
    }

    if (useFloatingActions) {
      card.appendChild(actions);
    }

    return card;
  }

  var INLINE_TAGS_CACHE_MAX = 1000;
  var inlineTagsCache = typeof Map === 'function' ? new Map() : null;
  var inlineTagsCacheSig = null;

  function getCachedInlineTags(body, knownPaths) {
    var src = typeof body === 'string' ? body : '';
    if (!inlineTagsCache || src.length > 20000) {
      return parseInlineTags(src, knownPaths);
    }
    var sig = Array.isArray(knownPaths) ? knownPaths.join('\n') : '';
    if (sig !== inlineTagsCacheSig) {
      inlineTagsCache.clear();
      inlineTagsCacheSig = sig;
    }
    var cached = inlineTagsCache.get(src);
    if (cached !== undefined) {
      return cached;
    }
    if (inlineTagsCache.size >= INLINE_TAGS_CACHE_MAX) {
      inlineTagsCache.clear();
    }
    var parsed = parseInlineTags(src, knownPaths);
    inlineTagsCache.set(src, parsed);
    return parsed;
  }

  function findSnippetById(snippetId) {
    for (var i = 0; i < state.snippets.length; i++) {
      if (state.snippets[i].id === snippetId) {
        return state.snippets[i];
      }
    }
    return null;
  }

  function findMountedSnippetCard(snippetId) {
    if (!dom.snippetsContainer || !snippetId) return null;
    var cards = dom.snippetsContainer.querySelectorAll('.snippet-card[data-id]');
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].getAttribute('data-id') === snippetId) {
        return cards[i];
      }
    }
    return null;
  }

  function rerenderSnippetCards(snippetIds) {
    if (!Array.isArray(snippetIds) || snippetIds.length === 0) {
      return false;
    }
    var knownPaths = getKnownTagPaths();
    var seen = Object.create(null);
    for (var i = 0; i < snippetIds.length; i++) {
      var id = snippetIds[i];
      if (!id || seen[id]) continue;
      seen[id] = true;
      var existing = findMountedSnippetCard(id);
      if (!existing || !existing.parentNode) {
        renderSnippets();
        syncComposerFloatingState();
        return false;
      }
      var snippet = findSnippetById(id);
      if (!snippet) {
        renderSnippets();
        syncComposerFloatingState();
        return false;
      }
      var hideTimestamp = Boolean(
        existing.parentElement && existing.parentElement.classList.contains('slot-cards')
      );
      var replacement = createSnippetCard(snippet, {
        hideTimestamp: hideTimestamp,
        knownTagPaths: knownPaths
      });
      existing.parentNode.replaceChild(replacement, existing);
    }
    syncComposerFloatingState();
    return true;
  }

  var loadMoreObserver = null;
  var activeTimelineWindow = null;

  function disconnectLoadMoreObserver() {
    if (loadMoreObserver) {
      loadMoreObserver.disconnect();
      loadMoreObserver = null;
    }
  }

  function renderSnippets() {
    closeCalendarPopover();
    closeStatusPopover();
    clearTimelineNav();
    disconnectLoadMoreObserver();
    activeTimelineWindow = null;
    var byDueDate = isUpcomingDueTimelineFilter();
    var activeSortOrder = getActiveSortOrder();
    var filtered = getFilteredSnippets();
    var sharedKnownTagPaths = filtered.length > 0 ? getKnownTagPaths() : [];
    dom.snippetsContainer.textContent = '';

    if (filtered.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'empty-state';

      var title = document.createElement('div');
      title.className = 'empty-state-title';
      var isEmptyUpcoming =
        byDueDate && state.priorityFilter.length === 0 && !state.searchQuery.trim();
      var isEmptyTag =
        state.filter.type === 'tag' &&
        state.filter.tagDisplay &&
        state.priorityFilter.length === 0 &&
        !state.searchQuery.trim();
      title.textContent = isEmptyTag
        ? 'No snippets in #' + state.filter.tagDisplay
        : state.snippets.length === 0
          ? 'No snippets yet'
          : isEmptyUpcoming
            ? 'No upcoming tasks'
            : 'No matching snippets';

      var desc = document.createElement('div');
      desc.className = 'empty-state-desc';
      desc.textContent = isEmptyTag
        ? 'Type a note above to save it directly under #' +
          state.filter.tagDisplay +
          ', or show all snippets.'
        : state.snippets.length === 0
          ? 'Type a thought above and press Save Snippet (or ⌘/Ctrl + Enter) to timestamp it immediately.'
          : isEmptyUpcoming
            ? 'Tasks with a due date of tomorrow or later will appear here organized by due date.'
            : 'Try clearing the active tag, priority filter, or search query.';

      empty.appendChild(title);
      empty.appendChild(desc);

      if (state.filter.type !== 'all' || state.priorityFilter.length > 0 || state.searchQuery.trim()) {
        var resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'btn btn-subtle btn-sm';
        resetBtn.textContent = 'Show All Snippets';
        resetBtn.addEventListener('click', function () {
          cancelPendingSearchDebounce();
          state.searchQuery = '';
          dom.searchInput.value = '';
          state.priorityFilter = [];
          setFilterAll();
        });
        empty.appendChild(resetBtn);
      }

      dom.snippetsContainer.appendChild(empty);
      return;
    }

    var effectiveTimeSortOrder = resolveTimeSortOrder(
      activeSortOrder,
      state.prefs.timeSortOrder
    );

    function groupForTimeline(list) {
      var groupOpts = {
        sortOrder: activeSortOrder,
        timeSortOrder: effectiveTimeSortOrder
      };
      return byDueDate
        ? groupTasksByDueTimeline(list, groupOpts)
        : groupByDynamicTimeline(list, groupOpts);
    }

    function renderDynamicDaySection(dayGroup, dayHeaderOptions) {
      var daySection = document.createElement('section');
      daySection.className = 'day-section';
      daySection.setAttribute('data-day-key', dayGroup.dayKey);

      daySection.appendChild(createDayHeader(dayGroup, dayHeaderOptions));

      var slotsWrap = document.createElement('div');
      slotsWrap.className = 'timeline-slots is-dynamic';

      dayGroup.entries.forEach(function (entry) {
        if (entry.showGapBefore) {
          var gapRow = document.createElement('div');
          gapRow.className = 'timeline-gap-row';

          var gapRail = document.createElement('div');
          gapRail.className = 'timeline-gap-rail';

          var gapLabel = document.createElement('div');
          gapLabel.className = 'timeline-gap-label';
          gapLabel.textContent = '··· ' + entry.gapLabel + ' ···';

          gapRow.appendChild(gapRail);
          gapRow.appendChild(gapLabel);
          slotsWrap.appendChild(gapRow);
        }

        var slotRow = document.createElement('div');
        slotRow.className = 'slot-row is-dynamic-entry';

        var rail = document.createElement('div');
        rail.className = 'slot-rail';

        var isDueEntry = Boolean(entry.isDueTimeline);
        var sourceMod = isDueEntry
          ? entry.hasDueTime
            ? ' is-due'
            : ' is-due is-all-day'
          : entry.timestampSource === 'updated'
            ? ' is-updated'
            : entry.timestampSource === 'manual'
              ? ' is-manual'
              : '';

        var node = document.createElement('span');
        node.className =
          'slot-node' +
          (isDueEntry
            ? entry.hasDueTime
              ? ' is-due'
              : ' is-due-allday'
            : sourceMod);
        rail.appendChild(node);

        var timeBadge = document.createElement('span');
        timeBadge.className = 'slot-time-badge' + sourceMod;
        if (isDueEntry) {
          timeBadge.textContent = entry.hasDueTime
            ? formatSlotBoundary(entry.timestampMs)
            : 'All day';
          timeBadge.title =
            'Due ' +
            formatDayShortLabel(dayGroup.dayKey) +
            (entry.hasDueTime
              ? ' at ' + formatSlotBoundary(entry.timestampMs)
              : ' (no specific time)') +
            ' · Created ' +
            formatTooltipDateTime(entry.snippet.createdAt);
        } else {
          timeBadge.textContent = formatTime(entry.timestampMs, true);
          timeBadge.title = buildSnippetTimestampTooltip(
            entry.snippet,
            entry.timestampMs,
            entry.timestampSource
          );
        }
        rail.appendChild(timeBadge);

        if (isDueEntry || entry.timestampSource === 'updated' || entry.timestampSource === 'manual') {
          var sourceLabel = document.createElement('span');
          sourceLabel.className = 'slot-time-source';
          sourceLabel.textContent = isDueEntry ? 'due' : entry.timestampSource;
          rail.appendChild(sourceLabel);
        }

        slotRow.appendChild(rail);

        var cardsWrap = document.createElement('div');
        cardsWrap.className = 'slot-cards';
        cardsWrap.appendChild(
          createSnippetCard(entry.snippet, {
            hideTimestamp: true,
            knownTagPaths: sharedKnownTagPaths
          })
        );
        slotRow.appendChild(cardsWrap);

        slotsWrap.appendChild(slotRow);
      });

      daySection.appendChild(slotsWrap);
      return daySection;
    }

    function createDayFooterNavButton(dayKey, direction) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-subtle btn-sm day-view-nav-btn';
      if (!dayKey) {
        btn.disabled = true;
        btn.textContent = direction === 'next' ? '↑ Latest day' : '↓ Earliest day';
        return btn;
      }
      var label = formatDayShortLabel(dayKey);
      btn.textContent = direction === 'next' ? '↑ Next: ' + label : '↓ Prev: ' + label;
      btn.title =
        (direction === 'next' ? 'Go to next day: ' : 'Go to previous day: ') + label;
      btn.addEventListener('click', function () {
        switchDayViewTo(dayKey, { scrollToTop: true, highlight: true });
      });
      return btn;
    }

    function buildSectionNavOptions(groups, idx) {
      var upGroup = idx > 0 ? groups[idx - 1] : null;
      var downGroup = idx < groups.length - 1 ? groups[idx + 1] : null;
      var isAsc = activeSortOrder === 'asc';
      return {
        showNav: true,
        upDayKey: upGroup ? upGroup.dayKey : null,
        downDayKey: downGroup ? downGroup.dayKey : null,
        upDirection: isAsc ? 'prev' : 'next',
        downDirection: isAsc ? 'next' : 'prev',
        onNavigate: jumpToDay
      };
    }

    if (state.prefs.viewMode === 'day') {
      var availableDayKeys = getAvailableDayKeys(filtered, { byDueDate: byDueDate });
      var todayKey = getLocalDayKey(Date.now());
      if (
        !state.activeDayKey ||
        (availableDayKeys.indexOf(state.activeDayKey) === -1 && !state.dayViewAllowEmpty)
      ) {
        state.activeDayKey = resolveDefaultDayKey(availableDayKeys, todayKey);
        state.dayViewAllowEmpty = false;
      } else if (availableDayKeys.indexOf(state.activeDayKey) !== -1) {
        state.dayViewAllowEmpty = false;
      }

      var currentDayKey = state.activeDayKey;
      var nextDayKey = getAdjacentDayKey(availableDayKeys, currentDayKey, 'next');
      var prevDayKey = getAdjacentDayKey(availableDayKeys, currentDayKey, 'prev');
      var dayHeaderOpts = {
        isDayView: true,
        nextDayKey: nextDayKey,
        prevDayKey: prevDayKey
      };
      var daySnippets = filterSnippetsByDayKey(filtered, currentDayKey, { byDueDate: byDueDate });

      if (daySnippets.length === 0) {
        var emptyDaySection = document.createElement('section');
        emptyDaySection.className = 'day-section day-section-single';
        emptyDaySection.setAttribute('data-day-key', currentDayKey);
        emptyDaySection.appendChild(
          createDayHeader(
            {
              dayKey: currentDayKey,
              dayStartMs: getDayStartMsFromKey(currentDayKey),
              snippetCount: 0,
              isDueTimeline: byDueDate,
              entries: []
            },
            dayHeaderOpts
          )
        );
        var dayEmpty = document.createElement('div');
        dayEmpty.className = 'empty-state day-empty-state';
        var dayEmptyTitle = document.createElement('div');
        dayEmptyTitle.className = 'empty-state-title';
        dayEmptyTitle.textContent =
          (byDueDate ? 'No upcoming tasks due on ' : 'No snippets on ') +
          formatDayShortLabel(currentDayKey);
        var dayEmptyDesc = document.createElement('div');
        dayEmptyDesc.className = 'empty-state-desc';
        dayEmptyDesc.textContent = state.prefs.dayArrowNav
          ? 'Scroll up or press → for the next day, scroll down or press ← for the previous day, or add a new snippet above.'
          : 'Scroll up for the next day, scroll down for the previous day, or add a new snippet above.';
        dayEmpty.appendChild(dayEmptyTitle);
        dayEmpty.appendChild(dayEmptyDesc);
        emptyDaySection.appendChild(dayEmpty);
        dom.snippetsContainer.appendChild(emptyDaySection);
      } else {
        var dayGroups = groupForTimeline(daySnippets);
        var singleDaySection = renderDynamicDaySection(dayGroups[0], dayHeaderOpts);
        singleDaySection.classList.add('day-section-single');
        dom.snippetsContainer.appendChild(singleDaySection);
      }

      var dayFooter = document.createElement('div');
      dayFooter.className = 'day-view-footer';
      dayFooter.appendChild(createDayFooterNavButton(nextDayKey, 'next'));
      var scrollHint = document.createElement('span');
      scrollHint.className = 'day-view-scroll-hint';
      scrollHint.textContent = state.prefs.dayArrowNav
        ? 'Scroll ↑ / → next day · Scroll ↓ / ← previous day'
        : 'Scroll ↑ next day · Scroll ↓ previous day';
      dayFooter.appendChild(scrollHint);
      dayFooter.appendChild(createDayFooterNavButton(prevDayKey, 'prev'));
      dom.snippetsContainer.appendChild(dayFooter);
    } else {
      var isTimelineMode = state.prefs.viewMode === 'timeline';
      var allGroups = groupForTimeline(filtered);
      var activeCardId = state.editingId || state.editingTagsId || null;
      var activeCardDayKey = activeCardId
        ? findDayKeyForSnippetId(allGroups, activeCardId)
        : null;
      var windowSlice = computeDayWindowSlice(allGroups, {
        dayLimit: state.timelineDayLimit,
        minSnippets: INITIAL_MIN_SNIPPETS,
        targetDayKey: activeCardDayKey
      });

      if (
        state.timelineDayLimit !== Infinity &&
        windowSlice.visibleDayCount > state.timelineDayLimit
      ) {
        state.timelineDayLimit = windowSlice.visibleDayCount;
      }

      function buildDaySectionForMode(dayGroup, idx) {
        var navOpts = buildSectionNavOptions(allGroups, idx);
        if (isTimelineMode) {
          return renderDynamicDaySection(dayGroup, navOpts);
        }
        var daySection = document.createElement('section');
        daySection.className = 'day-section';
        daySection.setAttribute('data-day-key', dayGroup.dayKey);
        daySection.appendChild(createDayHeader(dayGroup, navOpts));

        var listWrap = document.createElement('div');
        listWrap.className = 'list-cards';
        dayGroup.entries.forEach(function (entry) {
          listWrap.appendChild(
            createSnippetCard(entry.snippet, { knownTagPaths: sharedKnownTagPaths })
          );
        });
        daySection.appendChild(listWrap);
        return daySection;
      }

      function appendDaySectionsRange(startIdx, endIdx) {
        var frag = document.createDocumentFragment();
        for (var idx = startIdx; idx < endIdx; idx++) {
          frag.appendChild(buildDaySectionForMode(allGroups[idx], idx));
        }
        dom.snippetsContainer.appendChild(frag);
      }

      var renderedCount = windowSlice.visibleDayCount;
      var renderedSnippetCount = windowSlice.visibleSnippetCount;
      var totalSnippetCount = windowSlice.totalSnippetCount;
      var loadMoreEl = null;

      function removeLoadMoreFooter() {
        disconnectLoadMoreObserver();
        if (loadMoreEl && loadMoreEl.parentNode) {
          loadMoreEl.parentNode.removeChild(loadMoreEl);
        }
        loadMoreEl = null;
      }

      function expandToDayCount(nextCount, setInfinity) {
        var clamped = Math.min(allGroups.length, Math.max(renderedCount, nextCount));
        state.timelineDayLimit = setInfinity ? Infinity : clamped;
        if (clamped <= renderedCount) {
          if (renderedCount >= allGroups.length) {
            removeLoadMoreFooter();
          }
          return;
        }
        removeLoadMoreFooter();
        appendDaySectionsRange(renderedCount, clamped);
        for (var k = renderedCount; k < clamped; k++) {
          renderedSnippetCount += Number(allGroups[k] && allGroups[k].snippetCount) || 0;
        }
        renderedCount = clamped;
        if (renderedCount < allGroups.length) {
          mountLoadMoreFooter();
        }
        syncComposerFloatingState();
      }

      function mountLoadMoreFooter() {
        var remainingDays = allGroups.length - renderedCount;
        if (remainingDays <= 0) return;
        var nextBatchDays = Math.min(remainingDays, DEFAULT_DAY_PAGE_SIZE);

        loadMoreEl = document.createElement('div');
        loadMoreEl.className = 'timeline-load-more';

        var statusEl = document.createElement('span');
        statusEl.className = 'timeline-load-more-status';
        var itemUnit = byDueDate
          ? totalSnippetCount === 1
            ? 'task'
            : 'tasks'
          : totalSnippetCount === 1
            ? 'snippet'
            : 'snippets';
        statusEl.textContent =
          'Showing ' +
          renderedCount +
          ' of ' +
          allGroups.length +
          ' days (' +
          renderedSnippetCount +
          ' of ' +
          totalSnippetCount +
          ' ' +
          itemUnit +
          ')';

        var actionsWrap = document.createElement('div');
        actionsWrap.className = 'timeline-load-more-actions';

        var moreBtn = document.createElement('button');
        moreBtn.type = 'button';
        moreBtn.className = 'btn btn-subtle btn-sm';
        moreBtn.textContent =
          'Load ' + nextBatchDays + ' more ' + (nextBatchDays === 1 ? 'day' : 'days');
        moreBtn.addEventListener('click', function () {
          expandToDayCount(renderedCount + DEFAULT_DAY_PAGE_SIZE, false);
        });

        var allBtn = document.createElement('button');
        allBtn.type = 'button';
        allBtn.className = 'btn btn-subtle btn-sm';
        allBtn.textContent = 'Show all';
        allBtn.addEventListener('click', function () {
          expandToDayCount(allGroups.length, true);
        });

        actionsWrap.appendChild(moreBtn);
        actionsWrap.appendChild(allBtn);
        loadMoreEl.appendChild(statusEl);
        loadMoreEl.appendChild(actionsWrap);
        dom.snippetsContainer.appendChild(loadMoreEl);

        if (typeof IntersectionObserver === 'function') {
          var currentFooter = loadMoreEl;
          loadMoreObserver = new IntersectionObserver(
            function (entries) {
              for (var eIdx = 0; eIdx < entries.length; eIdx++) {
                if (entries[eIdx].isIntersecting && entries[eIdx].target === currentFooter) {
                  expandToDayCount(renderedCount + DEFAULT_DAY_PAGE_SIZE, false);
                  break;
                }
              }
            },
            { rootMargin: '250px 0px' }
          );
          loadMoreObserver.observe(currentFooter);
        }
      }

      appendDaySectionsRange(0, renderedCount);
      if (renderedCount < allGroups.length) {
        mountLoadMoreFooter();
      }

      activeTimelineWindow = {
        loadToDayKey: function (dayKey) {
          for (var gIdx = 0; gIdx < allGroups.length; gIdx++) {
            if (allGroups[gIdx].dayKey === dayKey) {
              if (gIdx >= renderedCount) {
                expandToDayCount(gIdx + 1, false);
              }
              return true;
            }
          }
          return false;
        }
      };
    }
  }

  var jumpHighlightTimer = null;

  function highlightDayHeader(dayKey) {
    var prevHighlighted = dom.snippetsContainer.querySelector('.day-header.is-jump-highlight');
    if (prevHighlighted) {
      prevHighlighted.classList.remove('is-jump-highlight');
    }
    if (jumpHighlightTimer) {
      clearTimeout(jumpHighlightTimer);
      jumpHighlightTimer = null;
    }
    var section = dom.snippetsContainer.querySelector(
      '.day-section[data-day-key="' + dayKey + '"]'
    );
    var header = section ? section.querySelector('.day-header') : null;
    if (header) {
      header.classList.add('is-jump-highlight');
      jumpHighlightTimer = setTimeout(function () {
        header.classList.remove('is-jump-highlight');
        jumpHighlightTimer = null;
      }, 1500);
    }
  }

  function ensureDayScrollIndicator() {
    if (state.dayScroll.indicatorEl && document.body.contains(state.dayScroll.indicatorEl)) {
      return state.dayScroll.indicatorEl;
    }
    var el = document.createElement('div');
    el.className = 'day-scroll-indicator';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.hidden = true;

    var row = document.createElement('div');
    row.className = 'day-scroll-indicator-row';

    var arrow = document.createElement('span');
    arrow.className = 'day-scroll-indicator-arrow';
    arrow.setAttribute('aria-hidden', 'true');

    var text = document.createElement('span');
    text.className = 'day-scroll-indicator-text';

    row.appendChild(arrow);
    row.appendChild(text);

    var bar = document.createElement('div');
    bar.className = 'day-scroll-indicator-bar';
    var fill = document.createElement('div');
    fill.className = 'day-scroll-indicator-fill';
    bar.appendChild(fill);

    el.appendChild(row);
    el.appendChild(bar);
    document.body.appendChild(el);
    state.dayScroll.indicatorEl = el;
    return el;
  }

  function showDayScrollIndicator(direction, text, isBoundary, arrowSymbol) {
    var el = ensureDayScrollIndicator();
    if (state.dayScroll.hideTimerId) {
      clearTimeout(state.dayScroll.hideTimerId);
      state.dayScroll.hideTimerId = null;
    }
    var arrowEl = el.querySelector('.day-scroll-indicator-arrow');
    var textEl = el.querySelector('.day-scroll-indicator-text');
    var barEl = el.querySelector('.day-scroll-indicator-bar');
    var fillEl = el.querySelector('.day-scroll-indicator-fill');

    arrowEl.textContent = arrowSymbol || (direction === 'next' ? '↑' : '↓');
    textEl.textContent = text;
    el.className =
      'day-scroll-indicator is-' +
      direction +
      (isBoundary ? ' is-boundary' : ' is-pending');
    barEl.hidden = Boolean(isBoundary);
    if (!isBoundary && fillEl) {
      fillEl.style.animation = 'none';
      void fillEl.offsetWidth;
      fillEl.style.animation = 'day-scroll-fill ' + DAY_SCROLL_DELAY_MS + 'ms linear forwards';
    }
    el.hidden = false;
  }

  function cancelPendingDayScroll(keepBoundaryToast) {
    if (state.dayScroll.timerId) {
      clearTimeout(state.dayScroll.timerId);
      state.dayScroll.timerId = null;
    }
    state.dayScroll.direction = null;
    state.dayScroll.targetDayKey = null;
    if (!keepBoundaryToast) {
      if (state.dayScroll.hideTimerId) {
        clearTimeout(state.dayScroll.hideTimerId);
        state.dayScroll.hideTimerId = null;
      }
      if (state.dayScroll.indicatorEl) {
        state.dayScroll.indicatorEl.hidden = true;
      }
    }
  }

  function switchDayViewTo(dayKey, options) {
    if (!dayKey) return;
    var opts = options || {};
    cancelPendingDayScroll(false);
    state.activeDayKey = dayKey;
    state.dayViewAllowEmpty = Boolean(opts.allowEmpty);
    state.dayScroll.cooldownUntil = Date.now() + DAY_SCROLL_COOLDOWN_MS;
    renderSnippets();
    if (opts.scrollToTop) {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    syncComposerFloatingState();
    if (opts.highlight) {
      highlightDayHeader(dayKey);
    }
  }

  function getDayScrollBounds() {
    var scrollTop =
      window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    var viewportH = window.innerHeight || document.documentElement.clientHeight || 0;
    var docH = Math.max(
      document.documentElement.scrollHeight,
      document.body ? document.body.scrollHeight : 0
    );
    return {
      atTop: scrollTop <= 2,
      atBottom: scrollTop + viewportH >= docH - 2
    };
  }

  function shouldIgnoreDayScrollTarget(target, deltaY) {
    if (!target || typeof target.closest !== 'function') {
      return false;
    }
    if (target.closest('.sidebar, .calendar-popover, .task-status-popover')) {
      return true;
    }
    var el = target;
    while (el && el !== document.body && el !== document.documentElement) {
      var tag = el.tagName;
      if (tag === 'TEXTAREA' || tag === 'SELECT') {
        return true;
      }
      if (
        isVerticallyScrollableElement(el) &&
        canScrollVertically(el.scrollTop, el.clientHeight, el.scrollHeight, deltaY)
      ) {
        return true;
      }
      el = el.parentElement;
    }
    return false;
  }

  function scheduleDayScrollSwitch(direction) {
    if (state.prefs.viewMode !== 'day') return;
    if (state.calendar.isOpen || state.statusMenu.isOpen || state.paletteMenu.isOpen) return;

    var now = Date.now();
    if (now < state.dayScroll.cooldownUntil) {
      return;
    }

    if (state.dayScroll.timerId) {
      if (state.dayScroll.direction === direction) {
        return;
      }
      cancelPendingDayScroll(false);
    }

    var availableDayKeys = getAvailableDayKeys(getFilteredSnippets(), {
      byDueDate: isUpcomingDueTimelineFilter()
    });
    var targetDayKey = getAdjacentDayKey(availableDayKeys, state.activeDayKey, direction);
    if (!targetDayKey) {
      if (now >= state.dayScroll.boundaryCooldownUntil) {
        state.dayScroll.boundaryCooldownUntil = now + DAY_SCROLL_BOUNDARY_COOLDOWN_MS;
        showDayScrollIndicator(
          direction,
          direction === 'next' ? 'Already on latest day' : 'Already on earliest day',
          true
        );
        state.dayScroll.hideTimerId = setTimeout(function () {
          state.dayScroll.hideTimerId = null;
          if (state.dayScroll.indicatorEl && !state.dayScroll.timerId) {
            state.dayScroll.indicatorEl.hidden = true;
          }
        }, DAY_SCROLL_BOUNDARY_COOLDOWN_MS);
      }
      return;
    }

    state.dayScroll.direction = direction;
    state.dayScroll.targetDayKey = targetDayKey;
    showDayScrollIndicator(
      direction,
      (direction === 'next' ? 'Next day: ' : 'Previous day: ') +
        formatDayShortLabel(targetDayKey),
      false
    );

    state.dayScroll.timerId = setTimeout(function () {
      state.dayScroll.timerId = null;
      var nextKey = state.dayScroll.targetDayKey;
      state.dayScroll.direction = null;
      state.dayScroll.targetDayKey = null;
      if (state.prefs.viewMode !== 'day' || !nextKey) {
        cancelPendingDayScroll(false);
        return;
      }
      switchDayViewTo(nextKey, { scrollToTop: true, highlight: true });
    }, DAY_SCROLL_DELAY_MS);
  }

  function handleDayWheel(e) {
    if (state.prefs.viewMode !== 'day') return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (Math.abs(e.deltaY) < 4 || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    if (shouldIgnoreDayScrollTarget(e.target, e.deltaY)) return;

    var direction = e.deltaY < 0 ? 'next' : 'prev';
    if (state.dayScroll.timerId && state.dayScroll.direction !== direction) {
      cancelPendingDayScroll(false);
    }

    var bounds = getDayScrollBounds();
    var atEdge =
      (direction === 'next' && bounds.atTop) || (direction === 'prev' && bounds.atBottom);
    if (!atEdge) {
      if (state.dayScroll.timerId) {
        cancelPendingDayScroll(false);
      }
      return;
    }

    if (Date.now() - state.dayScroll.lastWindowScrollAt < DAY_SCROLL_SETTLE_MS) {
      return;
    }

    scheduleDayScrollSwitch(direction);
  }

  function isEditableKeyboardTarget(target) {
    if (!target) return false;
    var tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
      return true;
    }
    if (target.isContentEditable) {
      return true;
    }
    if (typeof target.closest === 'function' && target.closest('[contenteditable]')) {
      return true;
    }
    return false;
  }

  function clearTimelineNav() {
    state.timelineNav.dayKey = null;
    state.timelineNav.targetY = 0;
    state.timelineNav.ignoreScrollUntil = 0;
  }

  function getCurrentTimelineDayKey(availableDayKeys) {
    if (
      state.timelineNav.dayKey &&
      availableDayKeys.indexOf(state.timelineNav.dayKey) !== -1
    ) {
      return state.timelineNav.dayKey;
    }
    var sectionEls = dom.snippetsContainer.querySelectorAll('.day-section[data-day-key]');
    var sections = [];
    for (var i = 0; i < sectionEls.length; i++) {
      var el = sectionEls[i];
      var rect = el.getBoundingClientRect();
      sections.push({
        dayKey: el.getAttribute('data-day-key'),
        top: rect.top,
        bottom: rect.bottom
      });
    }
    var stickyTop = state.toolbarFloating
      ? TOOLBAR_FLOAT_BOTTOM + 6
      : state.composerFloating
        ? 60
        : 0;
    return resolveVisibleDayKey(sections, stickyTop + 24);
  }

  function handleDayArrowKeydown(e) {
    var availableDayKeys = getAvailableDayKeys(getFilteredSnippets(), {
      byDueDate: isUpcomingDueTimelineFilter()
    });
    if (availableDayKeys.length === 0) {
      return false;
    }
    var hasOpenOverlay =
      state.calendar.isOpen ||
      state.statusMenu.isOpen ||
      state.paletteMenu.isOpen ||
      !dom.tagAutocomplete.hidden ||
      !dom.bodyTagAutocomplete.hidden ||
      Boolean(document.querySelector('.card-tag-autocomplete:not([hidden])'));
    var currentDayKey =
      state.prefs.viewMode === 'day'
        ? state.activeDayKey
        : getCurrentTimelineDayKey(availableDayKeys);
    var action = resolveDayArrowNavigation({
      key: e.key,
      viewMode: state.prefs.viewMode,
      enabled: state.prefs.dayArrowNav,
      defaultPrevented: e.defaultPrevented,
      hasModifier: e.ctrlKey || e.metaKey || e.altKey || e.shiftKey,
      isEditableTarget: isEditableKeyboardTarget(e.target),
      hasOpenOverlay: hasOpenOverlay,
      availableDayKeys: availableDayKeys,
      currentDayKey: currentDayKey
    });
    if (!action) {
      return false;
    }
    e.preventDefault();
    if (action.targetDayKey) {
      if (state.prefs.viewMode === 'day') {
        switchDayViewTo(action.targetDayKey, { scrollToTop: true, highlight: true });
      } else {
        jumpToDay(action.targetDayKey);
      }
      return true;
    }
    var now = Date.now();
    if (now >= state.dayScroll.boundaryCooldownUntil) {
      state.dayScroll.boundaryCooldownUntil = now + DAY_SCROLL_BOUNDARY_COOLDOWN_MS;
      showDayScrollIndicator(
        action.direction,
        action.direction === 'next' ? 'Already on latest day' : 'Already on earliest day',
        true,
        action.direction === 'next' ? '→' : '←'
      );
      state.dayScroll.hideTimerId = setTimeout(function () {
        state.dayScroll.hideTimerId = null;
        if (state.dayScroll.indicatorEl && !state.dayScroll.timerId) {
          state.dayScroll.indicatorEl.hidden = true;
        }
      }, DAY_SCROLL_BOUNDARY_COOLDOWN_MS);
    }
    return true;
  }

  function handleDayTouchStart(e) {
    if (state.prefs.viewMode !== 'day' || !e.touches || e.touches.length !== 1) {
      state.dayScroll.touchStartY = null;
      return;
    }
    if (shouldIgnoreDayScrollTarget(e.target, 0)) {
      state.dayScroll.touchStartY = null;
      return;
    }
    var bounds = getDayScrollBounds();
    state.dayScroll.touchStartY = e.touches[0].clientY;
    state.dayScroll.touchAtTop = bounds.atTop;
    state.dayScroll.touchAtBottom = bounds.atBottom;
  }

  function handleDayTouchMove(e) {
    if (
      state.prefs.viewMode !== 'day' ||
      state.dayScroll.touchStartY === null ||
      !e.touches ||
      e.touches.length !== 1
    ) {
      return;
    }
    var dy = e.touches[0].clientY - state.dayScroll.touchStartY;
    var bounds = getDayScrollBounds();
    if (state.dayScroll.touchAtTop && bounds.atTop && dy > 28) {
      scheduleDayScrollSwitch('next');
    } else if (state.dayScroll.touchAtBottom && bounds.atBottom && dy < -28) {
      scheduleDayScrollSwitch('prev');
    }
  }

  function closeCalendarPopover() {
    if (state.calendar.anchorEl) {
      state.calendar.anchorEl.setAttribute('aria-expanded', 'false');
    }
    state.calendar = {
      isOpen: false,
      anchorDayKey: null,
      anchorEl: null,
      viewYear: null,
      viewMonth: null,
      viewMode: 'days',
      decadeAnchorYear: null
    };
    dom.dateCalendarPopover.hidden = true;
    dom.dateCalendarPopover.textContent = '';
  }

  function positionCalendarPopover() {
    if (
      !state.calendar.isOpen ||
      !state.calendar.anchorEl ||
      !document.body.contains(state.calendar.anchorEl)
    ) {
      closeCalendarPopover();
      return;
    }
    var rect = state.calendar.anchorEl.getBoundingClientRect();
    var popRect = dom.dateCalendarPopover.getBoundingClientRect();
    var top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popRect.height - 6);
    }
    var left = Math.max(12, Math.min(rect.left, window.innerWidth - popRect.width - 12));
    dom.dateCalendarPopover.style.left = Math.round(left) + 'px';
    dom.dateCalendarPopover.style.top = Math.round(top) + 'px';
  }

  function jumpToDay(dayKey) {
    closeCalendarPopover();
    var byDueDate = isUpcomingDueTimelineFilter();
    if (state.prefs.viewMode === 'day') {
      var filteredMatches = filterSnippetsByDayKey(getFilteredSnippets(), dayKey, {
        byDueDate: byDueDate
      });
      if (filteredMatches.length > 0) {
        switchDayViewTo(dayKey, { scrollToTop: true, highlight: true });
        return true;
      }
    } else {
      var section = dom.snippetsContainer.querySelector(
        '.day-section[data-day-key="' + dayKey + '"]'
      );
      if (!section && activeTimelineWindow && activeTimelineWindow.loadToDayKey(dayKey)) {
        section = dom.snippetsContainer.querySelector(
          '.day-section[data-day-key="' + dayKey + '"]'
        );
      }
      if (section) {
        var firstSection = dom.snippetsContainer.querySelector('.day-section');
        var rawTop = section.getBoundingClientRect().top + window.scrollY;
        var stickyOffset = TOOLBAR_FLOAT_BOTTOM + 6;
        var targetY = section === firstSection ? 0 : Math.max(0, rawTop - stickyOffset);
        var maxScrollY = Math.max(
          0,
          Math.max(
            document.documentElement.scrollHeight,
            document.body ? document.body.scrollHeight : 0
          ) - (window.innerHeight || document.documentElement.clientHeight || 0)
        );
        targetY = Math.min(targetY, maxScrollY);
        state.timelineNav.dayKey = dayKey;
        state.timelineNav.targetY = targetY;
        state.timelineNav.ignoreScrollUntil = Date.now() + 1000;
        window.scrollTo({ top: targetY, behavior: 'smooth' });
        highlightDayHeader(dayKey);
        return true;
      }
    }

    var parsed = parseLocalDateKey(dayKey);
    var label = parsed
      ? new Date(parsed.year, parsed.monthIndex, parsed.day, 12, 0, 0, 0).toLocaleDateString([], {
          month: 'short',
          day: 'numeric',
          year: 'numeric'
        })
      : dayKey;

    if (byDueDate) {
      var nowMs = Date.now();
      var upcomingOnly = state.snippets.filter(function (s) {
        return isUpcomingTaskSnippet(s, nowMs);
      });
      var upcomingCounts = collectDaySnippetCounts(upcomingOnly, { byDueDate: true });
      if (upcomingCounts[dayKey] > 0) {
        showToast('No matching upcoming tasks due on ' + label, {
          actionLabel: 'Clear Filters',
          onAction: function () {
            state.searchQuery = '';
            dom.searchInput.value = '';
            cancelPendingSearchDebounce();
            state.priorityFilter = [];
            renderAll();
            jumpToDay(dayKey);
          }
        });
      } else {
        showToast('No upcoming tasks due on ' + label);
      }
      return false;
    }

    var allCounts = collectDaySnippetCounts(state.snippets);
    if (allCounts[dayKey] > 0) {
      showToast('No matching snippets on ' + label, {
        actionLabel: 'Show All',
        onAction: function () {
          state.searchQuery = '';
          dom.searchInput.value = '';
          cancelPendingSearchDebounce();
          state.priorityFilter = [];
          state.filter = { type: 'all', tagKey: null, tagDisplay: null };
          renderAll();
          jumpToDay(dayKey);
        }
      });
    } else {
      showToast('No snippets on ' + label);
    }
    return false;
  }

  function createCalendarChevronSvg() {
    var svgNs = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(svgNs, 'svg');
    svg.setAttribute('width', '10');
    svg.setAttribute('height', '10');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('class', 'calendar-header-chevron');
    var poly = document.createElementNS(svgNs, 'polyline');
    poly.setAttribute('points', '6 9 12 15 18 9');
    svg.appendChild(poly);
    return svg;
  }

  function appendCalendarDot(el) {
    var dotSpan = document.createElement('span');
    dotSpan.className = 'calendar-day-dot';
    dotSpan.setAttribute('aria-hidden', 'true');
    el.appendChild(dotSpan);
  }

  function createCalendarHeaderButton(text, opts) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'calendar-header-btn' + (opts.active ? ' is-active' : '');
    btn.setAttribute('aria-pressed', opts.active ? 'true' : 'false');
    btn.setAttribute('aria-label', opts.ariaLabel);
    btn.title = opts.title;
    btn.setAttribute('data-cal-role', opts.role);

    var labelSpan = document.createElement('span');
    labelSpan.textContent = text;
    btn.appendChild(labelSpan);
    btn.appendChild(createCalendarChevronSvg());

    btn.addEventListener('click', opts.onClick);
    return btn;
  }

  function renderCalendarDaysGrid(grid, dayCounts, todayKey, byDueDate) {
    var weekdaysRow = document.createElement('div');
    weekdaysRow.className = 'calendar-weekdays';
    ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].forEach(function (wd) {
      var wdEl = document.createElement('span');
      wdEl.textContent = wd;
      weekdaysRow.appendChild(wdEl);
    });
    dom.dateCalendarPopover.appendChild(weekdaysRow);

    var gridEl = document.createElement('div');
    gridEl.className = 'calendar-grid';
    var unitSingular = byDueDate ? ' task' : ' snippet';
    var unitPlural = byDueDate ? ' tasks' : ' snippets';

    grid.cells.forEach(function (cell) {
      var count = dayCounts[cell.dateKey] || 0;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'calendar-day' +
        (!cell.inCurrentMonth ? ' is-outside' : '') +
        (cell.dateKey === todayKey ? ' is-today' : '') +
        (cell.dateKey === state.calendar.anchorDayKey ? ' is-selected' : '') +
        (count > 0 ? ' has-notes' : '');

      var fullDateText = new Date(
        cell.year,
        cell.monthIndex,
        cell.dayNumber,
        12,
        0,
        0,
        0
      ).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
      var labelText =
        count > 0
          ? fullDateText + ' (' + count + (count === 1 ? unitSingular : unitPlural) + ')'
          : fullDateText;
      btn.setAttribute('aria-label', labelText);
      btn.title = labelText;

      var numSpan = document.createElement('span');
      numSpan.className = 'calendar-day-num';
      numSpan.textContent = String(cell.dayNumber);
      btn.appendChild(numSpan);

      if (count > 0) {
        appendCalendarDot(btn);
      }

      btn.addEventListener('click', function () {
        jumpToDay(cell.dateKey);
      });

      gridEl.appendChild(btn);
    });

    dom.dateCalendarPopover.appendChild(gridEl);
  }

  function renderCalendarMonthsGrid(viewYear, viewMonth, filteredSnippets, byDueDate) {
    var monthCounts = collectMonthSnippetCounts(filteredSnippets, { byDueDate: byDueDate });
    var now = new Date();
    var currentYear = now.getFullYear();
    var currentMonth = now.getMonth();
    var unitSingular = byDueDate ? ' task' : ' snippet';
    var unitPlural = byDueDate ? ' tasks' : ' snippets';

    var gridEl = document.createElement('div');
    gridEl.className = 'calendar-period-grid';

    for (var m = 0; m < 12; m++) {
      (function (monthIdx) {
        var key = viewYear + '-' + String(monthIdx + 1).padStart(2, '0');
        var count = monthCounts[key] || 0;
        var monthDate = new Date(viewYear, monthIdx, 1, 12, 0, 0, 0);
        var shortLabel = monthDate.toLocaleDateString([], { month: 'short' });
        var fullLabel = monthDate.toLocaleDateString([], { month: 'long', year: 'numeric' });
        var labelText =
          count > 0
            ? fullLabel + ' (' + count + (count === 1 ? unitSingular : unitPlural) + ')'
            : fullLabel;

        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className =
          'calendar-period-btn' +
          (viewYear === currentYear && monthIdx === currentMonth ? ' is-current' : '') +
          (monthIdx === viewMonth ? ' is-selected' : '') +
          (count > 0 ? ' has-notes' : '');
        btn.setAttribute('aria-label', labelText);
        btn.title = labelText;

        var textSpan = document.createElement('span');
        textSpan.textContent = shortLabel;
        btn.appendChild(textSpan);

        if (count > 0) {
          appendCalendarDot(btn);
        }

        btn.addEventListener('click', function () {
          state.calendar.viewMonth = monthIdx;
          state.calendar.viewMode = 'days';
          renderCalendarPopover();
        });

        gridEl.appendChild(btn);
      })(m);
    }

    dom.dateCalendarPopover.appendChild(gridEl);
  }

  function renderCalendarYearsGrid(range, viewYear, filteredSnippets, byDueDate) {
    var yearCounts = collectYearSnippetCounts(filteredSnippets, { byDueDate: byDueDate });
    var currentYear = new Date().getFullYear();
    var unitSingular = byDueDate ? ' task' : ' snippet';
    var unitPlural = byDueDate ? ' tasks' : ' snippets';

    var gridEl = document.createElement('div');
    gridEl.className = 'calendar-period-grid';

    range.years.forEach(function (item) {
      var count = yearCounts[String(item.year)] || 0;
      var labelText =
        count > 0
          ? item.year + ' (' + count + (count === 1 ? unitSingular : unitPlural) + ')'
          : String(item.year);

      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'calendar-period-btn' +
        (!item.inCurrentDecade ? ' is-outside' : '') +
        (item.year === currentYear ? ' is-current' : '') +
        (item.year === viewYear ? ' is-selected' : '') +
        (count > 0 ? ' has-notes' : '');
      btn.setAttribute('aria-label', labelText);
      btn.title = labelText;

      var textSpan = document.createElement('span');
      textSpan.textContent = String(item.year);
      btn.appendChild(textSpan);

      if (count > 0) {
        appendCalendarDot(btn);
      }

      btn.addEventListener('click', function () {
        state.calendar.viewYear = item.year;
        state.calendar.decadeAnchorYear = item.year;
        state.calendar.viewMode = 'months';
        renderCalendarPopover();
      });

      gridEl.appendChild(btn);
    });

    dom.dateCalendarPopover.appendChild(gridEl);
  }

  function renderCalendarPopover(focusRole) {
    var activeRole = focusRole;
    if (
      !activeRole &&
      document.activeElement &&
      dom.dateCalendarPopover.contains(document.activeElement)
    ) {
      activeRole = document.activeElement.getAttribute('data-cal-role');
    }

    dom.dateCalendarPopover.textContent = '';

    var grid = buildCalendarMonthGrid(state.calendar.viewYear, state.calendar.viewMonth);
    state.calendar.viewYear = grid.year;
    state.calendar.viewMonth = grid.monthIndex;

    var viewMode = state.calendar.viewMode || 'days';
    if (!Number.isFinite(state.calendar.decadeAnchorYear)) {
      state.calendar.decadeAnchorYear = grid.year;
    }
    var yearRange = buildCalendarYearRange(state.calendar.decadeAnchorYear);

    var byDueDate = isUpcomingDueTimelineFilter();
    var filteredSnippets = getFilteredSnippets();
    var dayCounts = collectDaySnippetCounts(filteredSnippets, { byDueDate: byDueDate });
    var todayKey = getLocalDayKey(Date.now());

    var header = document.createElement('div');
    header.className = 'calendar-header';

    var prevBtn = document.createElement('button');
    prevBtn.type = 'button';
    prevBtn.className = 'calendar-nav-btn';
    prevBtn.setAttribute('data-cal-role', 'prev');
    prevBtn.textContent = '‹';

    var nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'calendar-nav-btn';
    nextBtn.setAttribute('data-cal-role', 'next');
    nextBtn.textContent = '›';

    if (viewMode === 'years') {
      prevBtn.setAttribute('aria-label', 'Previous 10 years');
      prevBtn.addEventListener('click', function () {
        state.calendar.decadeAnchorYear -= 10;
        renderCalendarPopover('prev');
      });
      nextBtn.setAttribute('aria-label', 'Next 10 years');
      nextBtn.addEventListener('click', function () {
        state.calendar.decadeAnchorYear += 10;
        renderCalendarPopover('next');
      });
    } else if (viewMode === 'months') {
      prevBtn.setAttribute('aria-label', 'Previous year');
      prevBtn.addEventListener('click', function () {
        state.calendar.viewYear -= 1;
        renderCalendarPopover('prev');
      });
      nextBtn.setAttribute('aria-label', 'Next year');
      nextBtn.addEventListener('click', function () {
        state.calendar.viewYear += 1;
        renderCalendarPopover('next');
      });
    } else {
      prevBtn.setAttribute('aria-label', 'Previous month');
      prevBtn.addEventListener('click', function () {
        state.calendar.viewMonth -= 1;
        renderCalendarPopover('prev');
      });
      nextBtn.setAttribute('aria-label', 'Next month');
      nextBtn.addEventListener('click', function () {
        state.calendar.viewMonth += 1;
        renderCalendarPopover('next');
      });
    }

    var titleWrap = document.createElement('div');
    titleWrap.className = 'calendar-header-title';

    if (viewMode === 'years') {
      titleWrap.appendChild(
        createCalendarHeaderButton(yearRange.startYear + ' – ' + yearRange.endYear, {
          active: true,
          role: 'decade',
          ariaLabel: 'Back to days',
          title: 'Back to days',
          onClick: function () {
            state.calendar.viewMode = 'days';
            renderCalendarPopover('month');
          }
        })
      );
    } else {
      var monthName = new Date(grid.year, grid.monthIndex, 1, 12, 0, 0, 0).toLocaleDateString(
        [],
        { month: 'long' }
      );
      titleWrap.appendChild(
        createCalendarHeaderButton(monthName, {
          active: viewMode === 'months',
          role: 'month',
          ariaLabel: viewMode === 'months' ? 'Back to days' : 'Choose month',
          title: viewMode === 'months' ? 'Back to days' : 'Choose month',
          onClick: function () {
            state.calendar.viewMode = viewMode === 'months' ? 'days' : 'months';
            renderCalendarPopover('month');
          }
        })
      );
      titleWrap.appendChild(
        createCalendarHeaderButton(String(grid.year), {
          active: false,
          role: 'year',
          ariaLabel: 'Choose year',
          title: 'Choose year',
          onClick: function () {
            state.calendar.decadeAnchorYear = grid.year;
            state.calendar.viewMode = 'years';
            renderCalendarPopover('decade');
          }
        })
      );
    }

    header.appendChild(prevBtn);
    header.appendChild(titleWrap);
    header.appendChild(nextBtn);
    dom.dateCalendarPopover.appendChild(header);

    if (viewMode === 'months') {
      renderCalendarMonthsGrid(grid.year, grid.monthIndex, filteredSnippets, byDueDate);
    } else if (viewMode === 'years') {
      renderCalendarYearsGrid(yearRange, grid.year, filteredSnippets, byDueDate);
    } else {
      renderCalendarDaysGrid(grid, dayCounts, todayKey, byDueDate);
    }

    var footer = document.createElement('div');
    footer.className = 'calendar-footer';

    var legend = document.createElement('span');
    legend.className = 'calendar-legend';
    var legendDot = document.createElement('span');
    legendDot.className = 'calendar-legend-dot';
    legendDot.setAttribute('aria-hidden', 'true');
    var legendText = document.createElement('span');
    legendText.textContent = byDueDate ? 'Has tasks' : 'Has notes';
    legend.appendChild(legendDot);
    legend.appendChild(legendText);

    var todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.className = 'btn btn-subtle btn-xs';
    todayBtn.textContent = 'Today';
    todayBtn.addEventListener('click', function () {
      if (dayCounts[todayKey] > 0) {
        jumpToDay(todayKey);
        return;
      }
      var now = new Date();
      var alreadyOnTodayMonth =
        state.calendar.viewMode === 'days' &&
        state.calendar.viewYear === now.getFullYear() &&
        state.calendar.viewMonth === now.getMonth();
      state.calendar.viewYear = now.getFullYear();
      state.calendar.viewMonth = now.getMonth();
      state.calendar.viewMode = 'days';
      state.calendar.decadeAnchorYear = now.getFullYear();
      renderCalendarPopover();
      if (alreadyOnTodayMonth) {
        showToast(byDueDate ? 'No upcoming tasks today' : 'No snippets today');
      }
    });

    footer.appendChild(legend);
    footer.appendChild(todayBtn);
    dom.dateCalendarPopover.appendChild(footer);

    dom.dateCalendarPopover.hidden = false;
    positionCalendarPopover();

    if (activeRole) {
      var restored = dom.dateCalendarPopover.querySelector(
        '[data-cal-role="' + activeRole + '"]'
      );
      if (restored) {
        restored.focus({ preventScroll: true });
      }
    }
  }

  function openCalendarPopover(anchorEl, dayKey) {
    closeStatusPopover();
    closePalettePopover();
    if (state.calendar.isOpen && state.calendar.anchorEl === anchorEl) {
      closeCalendarPopover();
      return;
    }
    if (state.calendar.anchorEl) {
      state.calendar.anchorEl.setAttribute('aria-expanded', 'false');
    }
    var parsed = parseLocalDateKey(dayKey);
    var now = new Date();
    var initialYear = parsed ? parsed.year : now.getFullYear();
    state.calendar = {
      isOpen: true,
      anchorDayKey: dayKey,
      anchorEl: anchorEl,
      viewYear: initialYear,
      viewMonth: parsed ? parsed.monthIndex : now.getMonth(),
      viewMode: 'days',
      decadeAnchorYear: initialYear
    };
    anchorEl.setAttribute('aria-expanded', 'true');
    renderCalendarPopover();
  }

  function createDayHeader(dayGroup, options) {
    var opts = options || {};
    var dayHeader = document.createElement('div');
    dayHeader.className = 'day-header';

    var dayTitleBtn = document.createElement('button');
    dayTitleBtn.type = 'button';
    dayTitleBtn.className = 'day-title day-title-btn';
    dayTitleBtn.setAttribute('aria-haspopup', 'dialog');
    dayTitleBtn.setAttribute('aria-expanded', 'false');
    dayTitleBtn.title = 'Jump to date';

    var svgNs = 'http://www.w3.org/2000/svg';
    var calIcon = document.createElementNS(svgNs, 'svg');
    calIcon.setAttribute('width', '13');
    calIcon.setAttribute('height', '13');
    calIcon.setAttribute('viewBox', '0 0 24 24');
    calIcon.setAttribute('fill', 'none');
    calIcon.setAttribute('stroke', 'currentColor');
    calIcon.setAttribute('stroke-width', '2');
    calIcon.setAttribute('stroke-linecap', 'round');
    calIcon.setAttribute('stroke-linejoin', 'round');
    calIcon.setAttribute('aria-hidden', 'true');
    calIcon.setAttribute('class', 'day-title-icon');
    var rect = document.createElementNS(svgNs, 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '4');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '18');
    rect.setAttribute('rx', '2');
    rect.setAttribute('ry', '2');
    var l1 = document.createElementNS(svgNs, 'line');
    l1.setAttribute('x1', '16');
    l1.setAttribute('y1', '2');
    l1.setAttribute('x2', '16');
    l1.setAttribute('y2', '6');
    var l2 = document.createElementNS(svgNs, 'line');
    l2.setAttribute('x1', '8');
    l2.setAttribute('y1', '2');
    l2.setAttribute('x2', '8');
    l2.setAttribute('y2', '6');
    var l3 = document.createElementNS(svgNs, 'line');
    l3.setAttribute('x1', '3');
    l3.setAttribute('y1', '10');
    l3.setAttribute('x2', '21');
    l3.setAttribute('y2', '10');
    calIcon.appendChild(rect);
    calIcon.appendChild(l1);
    calIcon.appendChild(l2);
    calIcon.appendChild(l3);

    var titleText = document.createElement('span');
    titleText.className = 'day-title-text';
    titleText.textContent = formatDayHeading(dayGroup.dayStartMs);

    var chevIcon = document.createElementNS(svgNs, 'svg');
    chevIcon.setAttribute('width', '12');
    chevIcon.setAttribute('height', '12');
    chevIcon.setAttribute('viewBox', '0 0 24 24');
    chevIcon.setAttribute('fill', 'none');
    chevIcon.setAttribute('stroke', 'currentColor');
    chevIcon.setAttribute('stroke-width', '2.2');
    chevIcon.setAttribute('stroke-linecap', 'round');
    chevIcon.setAttribute('stroke-linejoin', 'round');
    chevIcon.setAttribute('aria-hidden', 'true');
    chevIcon.setAttribute('class', 'day-title-chevron');
    var poly = document.createElementNS(svgNs, 'polyline');
    poly.setAttribute('points', '6 9 12 15 18 9');
    chevIcon.appendChild(poly);

    dayTitleBtn.appendChild(calIcon);
    dayTitleBtn.appendChild(titleText);
    dayTitleBtn.appendChild(chevIcon);

    dayTitleBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      openCalendarPopover(dayTitleBtn, dayGroup.dayKey);
    });

    var dayCount = document.createElement('div');
    dayCount.className = 'day-count';
    var countUnit = dayGroup.isDueTimeline
      ? dayGroup.snippetCount === 1
        ? ' task'
        : ' tasks'
      : dayGroup.snippetCount === 1
        ? ' snippet'
        : ' snippets';
    dayCount.textContent = dayGroup.snippetCount + countUnit;

    function createDayHeaderNavButton(symbol, targetDayKey, dir, isDayView, onNavigate) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'day-nav-btn';
      btn.textContent = symbol;
      var isNext = dir === 'next';
      btn.setAttribute('aria-label', isNext ? 'Next day' : 'Previous day');
      if (targetDayKey) {
        var prefix = isNext ? 'Next day: ' : 'Previous day: ';
        var keyHint = state.prefs.dayArrowNav ? (isNext ? '→' : '←') : '';
        var suffix = isDayView
          ? isNext
            ? keyHint
              ? ' (scroll up or →)'
              : ' (or scroll up)'
            : keyHint
              ? ' (scroll down or ←)'
              : ' (or scroll down)'
          : keyHint
            ? ' (or ' + keyHint + ')'
            : '';
        btn.title = prefix + formatDayShortLabel(targetDayKey) + suffix;
        btn.addEventListener('click', function () {
          if (typeof onNavigate === 'function') {
            onNavigate(targetDayKey);
          } else {
            switchDayViewTo(targetDayKey, { scrollToTop: true, highlight: true });
          }
        });
      } else {
        btn.disabled = true;
        btn.title = isNext ? 'Already on latest day' : 'Already on earliest day';
      }
      return btn;
    }

    dayHeader.appendChild(dayTitleBtn);
    if (opts.isDayView || opts.showNav) {
      var rightWrap = document.createElement('div');
      rightWrap.className = 'day-header-right';

      var navControls = document.createElement('div');
      navControls.className = 'day-nav-controls';

      var upKey = opts.isDayView ? opts.nextDayKey : opts.upDayKey;
      var downKey = opts.isDayView ? opts.prevDayKey : opts.downDayKey;
      var upDir = opts.isDayView ? 'next' : opts.upDirection || 'next';
      var downDir = opts.isDayView ? 'prev' : opts.downDirection || 'prev';

      navControls.appendChild(
        createDayHeaderNavButton('↑', upKey, upDir, opts.isDayView, opts.onNavigate)
      );
      navControls.appendChild(
        createDayHeaderNavButton('↓', downKey, downDir, opts.isDayView, opts.onNavigate)
      );
      rightWrap.appendChild(dayCount);
      rightWrap.appendChild(navControls);
      dayHeader.appendChild(rightWrap);
    } else {
      dayHeader.appendChild(dayCount);
    }
    return dayHeader;
  }

  function setViewMode(mode) {
    cancelPendingDayScroll(false);
    clearTimelineNav();
    state.prefs.viewMode = mode;
    state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
    if (mode === 'day') {
      state.dayViewAllowEmpty = false;
    }
    persistPrefs();
    updateComposerClock();
    renderToolbar();
    renderSnippets();
    syncComposerFloatingState();
  }

  function renderAll() {
    applyTheme();
    applySidebarState();
    renderSidebar();
    renderReminders();
    renderToolbar();
    renderComposerPreview();
    updateComposerMinifiedBar();
    renderSnippets();
    syncComposerFloatingState();
  }

  // =========================================================================
  // Event Binding & Boot
  // =========================================================================

  var searchDebounceTimer = null;

  function cancelPendingSearchDebounce() {
    if (searchDebounceTimer !== null) {
      clearTimeout(searchDebounceTimer);
      searchDebounceTimer = null;
    }
  }

  function applySearchQuery(nextQuery) {
    cancelPendingSearchDebounce();
    if (state.searchQuery === nextQuery) {
      return;
    }
    state.searchQuery = nextQuery;
    state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
    renderToolbar();
    renderSnippets();
    syncComposerFloatingState();
  }

  function bindEvents() {
    dom.sidebarOpen.addEventListener('click', toggleSidebar);
    dom.sidebarClose.addEventListener('click', closeSidebar);
    dom.sidebarBackdrop.addEventListener('click', closeMobileDrawer);
    bindSidebarResize();
    bindSidebarScrollContainment();
    window.addEventListener('resize', function () {
      applySidebarState();
      syncComposerFloatingState();
      if (state.calendar.isOpen) {
        positionCalendarPopover();
      }
      if (state.statusMenu.isOpen) {
        positionStatusPopover();
      }
      if (state.paletteMenu.isOpen) {
        positionPalettePopover();
      }
    });

    var scrollTicking = false;
    window.addEventListener(
      'scroll',
      function () {
        state.dayScroll.lastWindowScrollAt = Date.now();
        if (
          state.timelineNav.dayKey &&
          Date.now() > state.timelineNav.ignoreScrollUntil &&
          Math.abs(window.scrollY - state.timelineNav.targetY) > 16
        ) {
          clearTimelineNav();
        }
        if (state.statusMenu.isOpen) {
          closeStatusPopover();
        }
        if (scrollTicking) return;
        scrollTicking = true;
        window.requestAnimationFrame(function () {
          scrollTicking = false;
          syncComposerFloatingState();
        });
      },
      { passive: true }
    );

    window.addEventListener(
      'wheel',
      function (e) {
        clearTimelineNav();
        handleDayWheel(e);
      },
      { passive: true }
    );
    window.addEventListener(
      'touchstart',
      function (e) {
        clearTimelineNav();
        handleDayTouchStart(e);
      },
      { passive: true }
    );
    window.addEventListener('touchmove', handleDayTouchMove, { passive: true });
    window.addEventListener(
      'touchend',
      function () {
        state.dayScroll.touchStartY = null;
      },
      { passive: true }
    );
    window.addEventListener(
      'touchcancel',
      function () {
        state.dayScroll.touchStartY = null;
      },
      { passive: true }
    );

    dom.dateCalendarPopover.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    dom.palettePopover.addEventListener('click', function (e) {
      e.stopPropagation();
    });

    document.addEventListener('click', function (e) {
      if (
        state.composerFloating &&
        state.composerExpandedWhileScrolled &&
        document.body.contains(e.target) &&
        !dom.composerCard.contains(e.target)
      ) {
        collapseFloatingComposer();
      }
      if (
        state.toolbarFloating &&
        state.toolbarExpandedWhileScrolled &&
        document.body.contains(e.target) &&
        !dom.timelineToolbar.contains(e.target)
      ) {
        collapseFloatingToolbar();
      }
      if (
        state.statusMenu.isOpen &&
        !dom.taskStatusPopover.contains(e.target) &&
        !(state.statusMenu.anchorEl && state.statusMenu.anchorEl.contains(e.target))
      ) {
        closeStatusPopover();
      }
      if (
        state.paletteMenu.isOpen &&
        !dom.palettePopover.contains(e.target) &&
        !(state.paletteMenu.anchorEl && state.paletteMenu.anchorEl.contains(e.target))
      ) {
        closePalettePopover();
      }
      if (!state.calendar.isOpen) {
        return;
      }
      if (
        dom.dateCalendarPopover.contains(e.target) ||
        (state.calendar.anchorEl && state.calendar.anchorEl.contains(e.target))
      ) {
        return;
      }
      closeCalendarPopover();
    });

    document.addEventListener('keydown', function (e) {
      if (state.paletteMenu.isOpen && e.key === 'Escape') {
        var paletteAnchor = state.paletteMenu.anchorEl;
        closePalettePopover();
        if (paletteAnchor && document.body.contains(paletteAnchor)) {
          paletteAnchor.focus();
        }
        return;
      }
      if (state.statusMenu.isOpen && e.key === 'Escape') {
        var statusAnchor = state.statusMenu.anchorEl;
        closeStatusPopover();
        if (statusAnchor && document.body.contains(statusAnchor)) {
          statusAnchor.focus();
        }
        return;
      }
      if (state.calendar.isOpen && e.key === 'Escape') {
        var anchor = state.calendar.anchorEl;
        closeCalendarPopover();
        if (anchor && document.body.contains(anchor)) {
          anchor.focus();
        }
        return;
      }
      if (
        e.key === 'Escape' &&
        state.composerFloating &&
        state.composerExpandedWhileScrolled &&
        dom.tagAutocomplete.hidden &&
        dom.bodyTagAutocomplete.hidden
      ) {
        collapseFloatingComposer();
      }
      if (
        e.key === 'Escape' &&
        state.toolbarFloating &&
        state.toolbarExpandedWhileScrolled
      ) {
        collapseFloatingToolbar();
      }
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        handleDayArrowKeydown(e);
      } else if (
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'PageUp' ||
          e.key === 'PageDown' ||
          e.key === 'Home' ||
          e.key === 'End') &&
        !isEditableKeyboardTarget(e.target)
      ) {
        clearTimelineNav();
      }
    });

    dom.paletteToggle.addEventListener('click', function (e) {
      e.stopPropagation();
      openPalettePopover(dom.paletteToggle);
    });

    dom.themeToggle.addEventListener('click', function () {
      state.prefs.theme = getNextThemePref(state.prefs.theme);
      persistPrefs();
      applyTheme();
      if (state.paletteMenu.isOpen) {
        renderPalettePopover(state.prefs.palette, true);
      }
    });

    var colorSchemeQuery =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-color-scheme: dark)');
    if (colorSchemeQuery) {
      var handleSystemThemeChange = function () {
        if (state.prefs.theme === 'system' || state.prefs.theme === 'dark') {
          applyTheme();
        }
        if (state.paletteMenu.isOpen) {
          renderPalettePopover(state.prefs.palette, true);
        }
      };
      if (typeof colorSchemeQuery.addEventListener === 'function') {
        colorSchemeQuery.addEventListener('change', handleSystemThemeChange);
      } else if (typeof colorSchemeQuery.addListener === 'function') {
        colorSchemeQuery.addListener(handleSystemThemeChange);
      }
    }

    dom.navAll.addEventListener('click', setFilterAll);
    dom.navUntagged.addEventListener('click', setFilterUntagged);
    dom.navTasksAll.addEventListener('click', function () {
      setFilterMode('tasks-all');
    });
    dom.navTasksToday.addEventListener('click', function () {
      setFilterMode('tasks-today');
    });
    dom.navTasksUpcoming.addEventListener('click', function () {
      setFilterMode('tasks-upcoming');
    });
    dom.navTasksCompleted.addEventListener('click', function () {
      setFilterMode('tasks-completed');
    });
    dom.navTasksCancelled.addEventListener('click', function () {
      setFilterMode('tasks-cancelled');
    });
    dom.navTasksWontDo.addEventListener('click', function () {
      setFilterMode('tasks-wont-do');
    });

    dom.searchInput.addEventListener('input', function () {
      var val = dom.searchInput.value;
      if (val.trim() === '') {
        applySearchQuery(val);
        return;
      }
      cancelPendingSearchDebounce();
      searchDebounceTimer = setTimeout(function () {
        searchDebounceTimer = null;
        applySearchQuery(dom.searchInput.value);
      }, SEARCH_DEBOUNCE_MS);
    });

    dom.searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && searchDebounceTimer !== null) {
        applySearchQuery(dom.searchInput.value);
      }
    });

    dom.priorityFilter.addEventListener('click', function (e) {
      var btn = e.target.closest('.priority-filter-btn');
      if (!btn) return;
      togglePriorityFilter(btn.getAttribute('data-priority'));
    });

    dom.viewTimeline.addEventListener('click', function () {
      setViewMode('timeline');
    });

    dom.viewList.addEventListener('click', function () {
      setViewMode('list');
    });

    dom.viewDay.addEventListener('click', function () {
      setViewMode('day');
    });

    dom.sortOrder.addEventListener('change', function () {
      var val = dom.sortOrder.value === 'asc' ? 'asc' : 'desc';
      if (isUpcomingDueTimelineFilter()) {
        state.prefs.upcomingSortOrder = val;
      } else {
        state.prefs.sortOrder = val;
      }
      state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
      persistPrefs();
      renderToolbar();
      renderSnippets();
      syncComposerFloatingState();
    });

    dom.dayTimeSort.addEventListener('change', function () {
      var val = dom.dayTimeSort.value;
      state.prefs.timeSortOrder = val === 'asc' || val === 'desc' ? val : 'match';
      state.timelineDayLimit = DEFAULT_DAY_PAGE_SIZE;
      persistPrefs();
      renderToolbar();
      renderSnippets();
      syncComposerFloatingState();
    });

    dom.btnClockFormat.addEventListener('click', function () {
      state.prefs.clockFormat = state.prefs.clockFormat === '12h' ? '24h' : '12h';
      persistPrefs();
      updateComposerClock();
      renderToolbar();
      renderSnippets();
    });

    dom.btnDayArrowNav.addEventListener('click', function () {
      state.prefs.dayArrowNav = !state.prefs.dayArrowNav;
      persistPrefs();
      renderToolbar();
      renderSnippets();
    });

    dom.composerMinifiedBar.addEventListener('click', expandFloatingComposer);
    dom.composerMinifiedBar.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        expandFloatingComposer();
      }
    });
    dom.composerMinimizeBtn.addEventListener('click', collapseFloatingComposer);
    dom.toolbarMinifiedBar.addEventListener('click', expandFloatingToolbar);
    dom.toolbarMinifiedBar.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        expandFloatingToolbar();
      }
    });
    dom.toolbarMinimizeBtn.addEventListener('click', collapseFloatingToolbar);

    dom.composerHeader.addEventListener('input', function () {
      renderComposerPreview();
      updateComposerMinifiedBar();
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

    wireTaskFormControls(getComposerTaskControlEls(), null);
    dom.composerTaskToggle.addEventListener('click', function () {
      setComposerTaskActive(!state.composerTaskActive);
    });

    dom.btnSave.addEventListener('click', handleSaveSnippet);

    if (dom.btnNewTag) {
      dom.btnNewTag.addEventListener('click', function () {
        state.editingTagKey = null;
        state.creatingTagParent = state.creatingTagParent === '' ? null : '';
        renderSidebar();
      });
    }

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
  }

  var composerEditor = createMarkdownEditor(dom.composerBody, {
    onChange: function () {
      renderComposerPreview();
      updateComposerMinifiedBar();
      updateAutocomplete(dom.composerBody, dom.bodyTagAutocomplete);
    },
    onSubmit: handleSaveSnippet,
    onKeyDown: function (e) {
      handleAutocompleteKeydown(e, dom.bodyTagAutocomplete);
    },
    onBlur: function () {
      setTimeout(hideAutocomplete, 120);
    }
  });

  bindEvents();
  if (dom.appVersion) {
    dom.appVersion.textContent = 'v' + APP_VERSION;
  }
  initSnippetIndexedDB();
  updateComposerClock();
  setInterval(updateComposerClock, 1000);
  if (SHOW_REMINDER_BANNER) {
    setInterval(renderReminders, 15000);
  }
  renderComposerPreview();
  applyComposerFloatingClasses();
  renderAll();
  syncComposerFloatingState();
  composerEditor.focus();
})();
