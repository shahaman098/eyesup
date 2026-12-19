/*
 * EyesUp engine: pure functions, no DOM, no dependencies.
 *
 * Browser: load with <script src="js/engine.js"></script> and use
 *   window.EyesUpEngine (parseCaptions, readingSeconds, findActions,
 *   conflictSeconds, planHolds, simulate, everyCaptionBaseline,
 *   retimeCaptions, formatVtt).
 * Node: const engine = require('./js/engine.js');
 *
 * Shapes:
 *   cue    { id, start, end, text }          times in seconds
 *   sample { t, share, box }                 share in 0..1, box {x,y,w,h}
 *   action { start, end, box }               times in seconds
 *   hold   { at, seconds, reason, cueIndex, actionIndex, box }
 *
 * findActions treats a sample's `share` as the change that happened between
 * the previous sample and this sample, so an active sample at t covers
 * [previous sample time, t]. Boxes are returned as {x, y, w, h} (or null).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.EyesUpEngine = api;
    root.parseCaptions = api.parseCaptions;
    root.readingSeconds = api.readingSeconds;
    root.findActions = api.findActions;
    root.conflictSeconds = api.conflictSeconds;
    root.planHolds = api.planHolds;
    root.simulate = api.simulate;
    root.everyCaptionBaseline = api.everyCaptionBaseline;
    root.retimeCaptions = api.retimeCaptions;
    root.formatVtt = api.formatVtt;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var EPS = 1e-9;
  var DEFAULT_WPM = 220;
  var MIN_READING_SECONDS = 0.8;
  var MIN_CONFLICT_SECONDS = 0.25;
  var MIN_HOLD_SECONDS = 0.4;
  var DEFAULT_MIN_SHARE = 0.01;
  var DEFAULT_MERGE_GAP = 0.4;

  function normalizeWpm(wpm) {
    if (wpm === undefined || wpm === null) return DEFAULT_WPM;
    var n = Number(wpm);
    if (!Number.isFinite(n) || n <= 0) {
      throw new RangeError('wpm must be a positive number');
    }
    return n;
  }

  function countWords(text) {
    if (typeof text !== 'string') return 0;
    var trimmed = text.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }

  /* ------------------------------------------------------------------ */
  /* Caption parsing                                                     */
  /* ------------------------------------------------------------------ */

  var TIMING_LINE_RE = /^\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d{1,3}:)?\d{1,2}:\d{2}[.,]\d{1,3})(?:\s+.*)?\s*$/;
  var TIMESTAMP_RE = /^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/;
  var TAG_RE = /<\/?[A-Za-z][^>]*>|<\d{1,3}(?::\d{1,2})*[.,]\d{1,3}>/g;

  function parseTimestamp(value) {
    var m = TIMESTAMP_RE.exec(String(value).trim());
    if (!m) return NaN;
    var hours = m[1] !== undefined ? Number(m[1]) : 0;
    var minutes = Number(m[2]);
    var seconds = Number(m[3]);
    var frac = m[4];
    var millis = Number((frac + '000').slice(0, 3));
    if (minutes >= 60 || seconds >= 60) return NaN;
    return hours * 3600 + minutes * 60 + seconds + millis / 1000;
  }

  function decodeEntities(value) {
    return value.replace(/&(#x[0-9a-fA-F]+|#\d+|[A-Za-z]+);/g, function (match, body) {
      if (body.charAt(0) === '#') {
        var isHex = body.charAt(1) === 'x' || body.charAt(1) === 'X';
        var code = parseInt(body.slice(isHex ? 2 : 1), isHex ? 16 : 10);
        if (Number.isFinite(code)) {
          try {
            return String.fromCodePoint(code);
          } catch (err) {
            return match;
          }
        }
        return match;
      }
      switch (body.toLowerCase()) {
        case 'amp': return '&';
        case 'lt': return '<';
        case 'gt': return '>';
        case 'quot': return '"';
        case 'apos': return "'";
        case 'nbsp': return ' ';
        default: return match;
      }
    });
  }

  function cleanCueText(lines) {
    var joined = lines.map(function (line) {
      return line.replace(TAG_RE, '');
    }).join(' ');
    return decodeEntities(joined).replace(/\s+/g, ' ').trim();
  }

  function splitBlocks(normalised) {
    var lines = normalised.split('\n');
    var blocks = [];
    var current = [];
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (/^[ \t]*$/.test(line)) {
        if (current.length) {
          blocks.push(current);
          current = [];
        }
      } else {
        current.push(line);
      }
    }
    if (current.length) blocks.push(current);
    return blocks;
  }

  function parseCaptions(text) {
    if (typeof text !== 'string') {
      throw new TypeError('Caption text must be a string.');
    }
    var normalised = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    var blocks = splitBlocks(normalised);
    var cues = [];

    for (var b = 0; b < blocks.length; b += 1) {
      var block = blocks[b];
      var firstTrim = block[0].trim();

      if (/^NOTE(?:\s|$)/.test(firstTrim) ||
          /^STYLE(?:\s|$)/.test(firstTrim) ||
          /^REGION(?:\s|$)/.test(firstTrim)) {
        continue;
      }
      if (/^WEBVTT(?:\s|$)/.test(firstTrim)) {
        block = block.slice(1);
        if (!block.length) continue;
      }

      var timingIndex = -1;
      for (var l = 0; l < block.length; l += 1) {
        if (TIMING_LINE_RE.test(block[l])) {
          timingIndex = l;
          break;
        }
      }
      if (timingIndex === -1) continue;

      var timing = TIMING_LINE_RE.exec(block[timingIndex]);
      var start = parseTimestamp(timing[1]);
      var end = parseTimestamp(timing[2]);
      if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) continue;

      var idLines = block.slice(0, timingIndex).map(function (line) {
        return line.trim();
      }).filter(Boolean);
      var id = idLines.length ? idLines.join(' ') : null;
      var cueText = cleanCueText(block.slice(timingIndex + 1));
      if (!cueText) continue;

      cues.push({ id: id, start: start, end: end, text: cueText });
    }

    if (!cues.length) {
      throw new Error('No captions found. Make sure the file is WebVTT (.vtt) or SubRip (.srt) with timed cues.');
    }
    return cues;
  }

  /* ------------------------------------------------------------------ */
  /* Reading time                                                        */
  /* ------------------------------------------------------------------ */

  function readingSeconds(text, wpm) {
    var rate = normalizeWpm(wpm);
    var words = countWords(text);
    return Math.max(MIN_READING_SECONDS, (words / rate) * 60);
  }

  /* ------------------------------------------------------------------ */
  /* Box helpers and action detection                                    */
  /* ------------------------------------------------------------------ */

  function boxToRect(box) {
    if (!box) return null;
    if (Array.isArray(box) && box.length >= 4) {
      var ax = Number(box[0]), ay = Number(box[1]), aw = Number(box[2]), ah = Number(box[3]);
      if ([ax, ay, aw, ah].every(Number.isFinite)) return { x: ax, y: ay, w: aw, h: ah };
      return null;
    }
    if (typeof box === 'object') {
      if ([box.x, box.y, box.w, box.h].map(Number).every(Number.isFinite)) {
        return { x: Number(box.x), y: Number(box.y), w: Number(box.w), h: Number(box.h) };
      }
      if ([box.x, box.y, box.width, box.height].map(Number).every(Number.isFinite)) {
        return { x: Number(box.x), y: Number(box.y), w: Number(box.width), h: Number(box.height) };
      }
      if ([box.x0, box.y0, box.x1, box.y1].map(Number).every(Number.isFinite)) {
        return {
          x: Number(box.x0),
          y: Number(box.y0),
          w: Number(box.x1) - Number(box.x0),
          h: Number(box.y1) - Number(box.y0)
        };
      }
    }
    return null;
  }

  function unionBoxes(a, b) {
    var ra = boxToRect(a);
    var rb = boxToRect(b);
    if (!ra && !rb) return null;
    if (!ra) return { x: rb.x, y: rb.y, w: rb.w, h: rb.h };
    if (!rb) return { x: ra.x, y: ra.y, w: ra.w, h: ra.h };
    var x = Math.min(ra.x, rb.x);
    var y = Math.min(ra.y, rb.y);
    var x2 = Math.max(ra.x + ra.w, rb.x + rb.w);
    var y2 = Math.max(ra.y + ra.h, rb.y + rb.h);
    return { x: x, y: y, w: x2 - x, h: y2 - y };
  }

  function findActions(samples, opts) {
    opts = opts || {};
    var minShare = opts.minShare !== undefined && opts.minShare !== null
      ? Number(opts.minShare)
      : (opts.threshold !== undefined && opts.threshold !== null ? Number(opts.threshold) : DEFAULT_MIN_SHARE);
    var gap = opts.gap !== undefined && opts.gap !== null
      ? Number(opts.gap)
      : (opts.mergeGap !== undefined && opts.mergeGap !== null ? Number(opts.mergeGap) : DEFAULT_MERGE_GAP);

    if (!Array.isArray(samples) || !samples.length) return [];

    var cleaned = samples.filter(function (s) {
      return s && Number.isFinite(Number(s.t));
    }).map(function (s) {
      return { t: Number(s.t), share: Number(s.share), box: s.box === undefined ? null : s.box };
    }).sort(function (a, b) {
      return a.t - b.t;
    });
    if (!cleaned.length) return [];

    var diffs = [];
    for (var i = 1; i < cleaned.length; i += 1) {
      var d = cleaned[i].t - cleaned[i - 1].t;
      if (d > EPS) diffs.push(d);
    }
    diffs.sort(function (a, b) { return a - b; });
    var step = diffs.length ? diffs[Math.floor(diffs.length / 2)] : 0.2;

    var actions = [];
    var prevT = null;
    for (var j = 0; j < cleaned.length; j += 1) {
      var sample = cleaned[j];
      var t = sample.t;
      var active = Number.isFinite(sample.share) && sample.share > minShare && t > 0;
      if (active) {
        var segmentStart = (prevT !== null && prevT < t) ? prevT : Math.max(0, t - step);
        var last = actions.length ? actions[actions.length - 1] : null;
        if (last && segmentStart - last.end < gap - EPS) {
          if (t > last.end) last.end = t;
          last.box = unionBoxes(last.box, sample.box);
        } else {
          actions.push({
            start: segmentStart,
            end: t,
            box: unionBoxes(sample.box, null)
          });
        }
      }
      prevT = t;
    }
    return actions;
  }

  /* ------------------------------------------------------------------ */
  /* Conflict and holds                                                  */
  /* ------------------------------------------------------------------ */

  function cueWindow(cue, rate) {
    var start = Number(cue.start);
    var end = Number(cue.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) return null;
    var readEnd = Math.min(start + readingSeconds(cue.text, rate), end);
    return { start: start, end: readEnd };
  }

  function conflictSeconds(cues, actions, wpm) {
    var rate = normalizeWpm(wpm);
    var cueList = cues || [];
    var actionList = actions || [];
    var total = 0;

    for (var ci = 0; ci < cueList.length; ci += 1) {
      var win = cueWindow(cueList[ci], rate);
      if (!win) continue;
      for (var ai = 0; ai < actionList.length; ai += 1) {
        var action = actionList[ai];
        var as = Number(action.start);
        var ae = Number(action.end);
        if (!Number.isFinite(as) || !Number.isFinite(ae)) continue;
        var overlap = Math.min(win.end, ae) - Math.max(win.start, as);
        if (overlap > 0) total += overlap;
      }
    }
    return total;
  }

  function planHolds(cues, actions, wpm) {
    var rate = normalizeWpm(wpm);
    var cueList = cues || [];
    var actionList = actions || [];
    var holds = [];

    for (var ci = 0; ci < cueList.length; ci += 1) {
      var cue = cueList[ci];
      var start = Number(cue.start);
      var end = Number(cue.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

      var reading = readingSeconds(cue.text, rate);
      var readEnd = Math.min(start + reading, end);
      var totalConflict = 0;
      var underway = null;
      var begins = null;

      for (var ai = 0; ai < actionList.length; ai += 1) {
        var action = actionList[ai];
        var as = Number(action.start);
        var ae = Number(action.end);
        if (!Number.isFinite(as) || !Number.isFinite(ae) || !(ae > as)) continue;

        var overlap = Math.min(readEnd, ae) - Math.max(start, as);
        if (!(overlap > 0)) continue;
        totalConflict += overlap;

        if (as < start && ae > start) {
          if (!underway || as < Number(underway.action.start)) {
            underway = { actionIndex: ai, action: action };
          }
        } else if (as >= start && as < readEnd) {
          if (!begins || as < Number(begins.action.start) ||
              (as === Number(begins.action.start) && ai < begins.actionIndex)) {
            begins = { actionIndex: ai, action: action };
          }
        }
      }

      var conflictActionable = totalConflict >= MIN_CONFLICT_SECONDS - EPS;

      if (conflictActionable && underway) {
        holds.push({
          at: start,
          seconds: Math.max(reading, MIN_HOLD_SECONDS),
          reason: 'action already under way',
          cueIndex: ci,
          actionIndex: underway.actionIndex,
          box: underway.action.box === undefined ? null : underway.action.box
        });
      } else if (conflictActionable && begins) {
        var actionStart = Number(begins.action.start);
        var remaining = reading - (actionStart - start);
        holds.push({
          at: actionStart,
          seconds: Math.max(remaining, MIN_HOLD_SECONDS),
          reason: 'action begins',
          cueIndex: ci,
          actionIndex: begins.actionIndex,
          box: begins.action.box === undefined ? null : begins.action.box
        });
      } else if (end - start < reading - EPS) {
        var missing = reading - (end - start);
        if (missing >= MIN_HOLD_SECONDS - EPS) {
          holds.push({
            at: end,
            seconds: missing,
            reason: 'caption too short',
            cueIndex: ci,
            actionIndex: null,
            box: null
          });
        }
      }
    }

    holds.sort(function (a, b) {
      if (Math.abs(a.at - b.at) > EPS) return a.at - b.at;
      return a.cueIndex - b.cueIndex;
    });
    return holds;
  }

  /* ------------------------------------------------------------------ */
  /* Re-timed playback simulation                                        */
  /* ------------------------------------------------------------------ */

  /*
   * A hold at content time `at` freezes the picture for `seconds` of wall
   * time. Captions stay visible during a hold at their start or end, and
   * reading time runs in wall time while a caption is on screen.
   * Action playback excludes frozen hold time, so a pause in the middle of
   * a long action does not count as on-screen change.
   */
  function simulate(cues, actions, holds, wpm) {
    var rate = normalizeWpm(wpm);

    var validHolds = [];
    var addedSeconds = 0;
    var holdList = holds || [];
    for (var hi = 0; hi < holdList.length; hi += 1) {
      var hold = holdList[hi];
      if (!hold) continue;
      var hAt = Number(hold.at);
      var hSeconds = Number(hold.seconds);
      if (!Number.isFinite(hAt) || !Number.isFinite(hSeconds) || hSeconds <= 0) continue;
      validHolds.push({ at: hAt, seconds: hSeconds });
      addedSeconds += hSeconds;
    }
    var stops = validHolds.length;

    validHolds.sort(function (a, b) { return a.at - b.at; });
    var pauses = [];
    for (var vi = 0; vi < validHolds.length; vi += 1) {
      var vh = validHolds[vi];
      var lastPause = pauses.length ? pauses[pauses.length - 1] : null;
      if (lastPause && Math.abs(vh.at - lastPause.at) <= EPS) {
        lastPause.seconds += vh.seconds;
      } else {
        pauses.push({ at: vh.at, seconds: vh.seconds });
      }
    }

    function wallBefore(t) {
      var wall = t;
      for (var p = 0; p < pauses.length; p += 1) {
        var pause = pauses[p];
        if (pause.at < t - EPS) wall += pause.seconds;
        else if (pause.at > t + EPS) break;
      }
      return wall;
    }

    function wallAfter(t) {
      var wall = t;
      for (var p = 0; p < pauses.length; p += 1) {
        var pause = pauses[p];
        if (pause.at <= t + EPS) wall += pause.seconds;
        else break;
      }
      return wall;
    }

    var readingWindows = [];
    var cueList = cues || [];
    for (var ci = 0; ci < cueList.length; ci += 1) {
      var cue = cueList[ci];
      var cStart = Number(cue.start);
      var cEnd = Number(cue.end);
      if (!Number.isFinite(cStart) || !Number.isFinite(cEnd) || !(cEnd > cStart)) continue;

      var captionStart = wallBefore(cStart);
      var captionEnd = wallAfter(cEnd);
      var reading = readingSeconds(cue.text, rate);
      var readEnd = Math.min(captionStart + reading, captionEnd);
      if (readEnd > captionStart) readingWindows.push([captionStart, readEnd]);
    }

    var actionPieces = [];
    var actionList = actions || [];
    for (var ai = 0; ai < actionList.length; ai += 1) {
      var action = actionList[ai];
      var aStart = Number(action.start);
      var aEnd = Number(action.end);
      if (!Number.isFinite(aStart) || !Number.isFinite(aEnd) || !(aEnd > aStart)) continue;

      // The action plays after any hold at its start and finishes arriving
      // at aEnd before any hold at its end.
      var playStart = wallAfter(aStart);
      var playEnd = wallBefore(aEnd);
      if (playEnd <= playStart + EPS) continue;

      var cursor = playStart;
      for (var p = 0; p < pauses.length; p += 1) {
        var pause = pauses[p];
        if (!(pause.at > aStart + EPS && pause.at < aEnd - EPS)) continue;
        var pauseStart = wallBefore(pause.at);
        var pauseEnd = pauseStart + pause.seconds;
        var holeStart = Math.max(playStart, pauseStart);
        var holeEnd = Math.min(playEnd, pauseEnd);
        if (holeEnd <= playStart || holeStart >= playEnd || holeEnd <= holeStart) continue;
        if (holeStart > cursor + EPS) {
          actionPieces.push([cursor, Math.min(holeStart, playEnd)]);
        }
        if (holeEnd > cursor) cursor = holeEnd;
      }
      if (playEnd > cursor + EPS) actionPieces.push([cursor, playEnd]);
    }

    var remaining = 0;
    for (var ri = 0; ri < readingWindows.length; ri += 1) {
      var rw = readingWindows[ri];
      for (var pi = 0; pi < actionPieces.length; pi += 1) {
        var piece = actionPieces[pi];
        var overlap = Math.min(rw[1], piece[1]) - Math.max(rw[0], piece[0]);
        if (overlap > 0) remaining += overlap;
      }
    }

    return {
      conflictSeconds: remaining,
      addedSeconds: addedSeconds,
      stops: stops
    };
  }

  function everyCaptionBaseline(cues, actions, wpm) {
    var rate = normalizeWpm(wpm);
    var cueList = cues || [];
    var addedSeconds = 0;
    var readDuringPauseSeconds = 0;
    for (var i = 0; i < cueList.length; i += 1) {
      var cue = cueList[i];
      if (!cue) continue;
      var reading = readingSeconds(cue.text, rate);
      readDuringPauseSeconds += reading;
      var start = Number(cue.start);
      var end = Number(cue.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) continue;
      var missing = reading - (end - start);
      if (missing > 0) addedSeconds += missing;
    }
    // Pausing at each caption's end comes after that caption's reading
    // window, so the conflict measured for the original timing remains.
    // A reader who starts at the caption appearance still needs only the
    // time that is missing when the caption ends.
    return {
      conflictSeconds: conflictSeconds(cueList, actions, rate),
      addedSeconds: addedSeconds,
      stops: cueList.length,
      readDuringPauseSeconds: readDuringPauseSeconds
    };
  }

  /* ------------------------------------------------------------------ */
  /* Re-timed captions and WebVTT output                                 */
  /* ------------------------------------------------------------------ */

  function retimeCaptions(cues, holds) {
    var pauses = [];
    var holdList = holds || [];
    for (var hi = 0; hi < holdList.length; hi += 1) {
      var hold = holdList[hi];
      if (!hold) continue;
      var hAt = Number(hold.at);
      var hSeconds = Number(hold.seconds);
      if (!Number.isFinite(hAt) || !Number.isFinite(hSeconds) || hSeconds <= 0) continue;
      pauses.push({ at: hAt, seconds: hSeconds });
    }
    pauses.sort(function (a, b) { return a.at - b.at; });

    var merged = [];
    for (var pi = 0; pi < pauses.length; pi += 1) {
      var pause = pauses[pi];
      var last = merged.length ? merged[merged.length - 1] : null;
      if (last && Math.abs(pause.at - last.at) <= EPS) {
        last.seconds += pause.seconds;
      } else {
        merged.push({ at: pause.at, seconds: pause.seconds });
      }
    }

    function wallBefore(t) {
      var wall = t;
      for (var p = 0; p < merged.length; p += 1) {
        if (merged[p].at < t - EPS) wall += merged[p].seconds;
        else if (merged[p].at > t + EPS) break;
      }
      return wall;
    }

    function wallAfter(t) {
      var wall = t;
      for (var p = 0; p < merged.length; p += 1) {
        if (merged[p].at <= t + EPS) wall += merged[p].seconds;
        else break;
      }
      return wall;
    }

    var cueList = cues || [];
    return cueList.map(function (cue) {
      var shifted = Object.assign({}, cue);
      var start = Number(cue.start);
      var end = Number(cue.end);
      if (Number.isFinite(start)) shifted.start = wallBefore(start);
      if (Number.isFinite(end)) shifted.end = wallAfter(end);
      return shifted;
    });
  }

  function padNumber(value, width) {
    var str = String(Math.max(0, Math.floor(value)));
    while (str.length < width) str = '0' + str;
    return str;
  }

  function formatTimestamp(seconds) {
    var totalMs = Math.round(Number(seconds) * 1000);
    if (!Number.isFinite(totalMs) || totalMs < 0) totalMs = 0;
    var hours = Math.floor(totalMs / 3600000);
    totalMs -= hours * 3600000;
    var minutes = Math.floor(totalMs / 60000);
    totalMs -= minutes * 60000;
    var secs = Math.floor(totalMs / 1000);
    var millis = totalMs - secs * 1000;
    return padNumber(hours, 2) + ':' + padNumber(minutes, 2) + ':' +
      padNumber(secs, 2) + '.' + padNumber(millis, 3);
  }

  function escapeVttText(text) {
    return String(text === undefined || text === null ? '' : text)
      .replace(/\r\n?|\n/g, ' ')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
  }

  function formatVtt(cues) {
    var cueList = cues || [];
    var blocks = [];
    for (var i = 0; i < cueList.length; i += 1) {
      var cue = cueList[i];
      if (!cue) continue;
      var lines = [];
      if (cue.id !== null && cue.id !== undefined && String(cue.id).trim() !== '') {
        lines.push(String(cue.id).replace(/\r\n?|\n/g, ' ').trim());
      }
      lines.push(formatTimestamp(cue.start) + ' --> ' + formatTimestamp(cue.end));
      lines.push(escapeVttText(cue.text));
      blocks.push(lines.join('\n'));
    }
    return 'WEBVTT\n\n' + (blocks.length ? blocks.join('\n\n') + '\n' : '');
  }

  return {
    parseCaptions: parseCaptions,
    readingSeconds: readingSeconds,
    findActions: findActions,
    conflictSeconds: conflictSeconds,
    planHolds: planHolds,
    simulate: simulate,
    everyCaptionBaseline: everyCaptionBaseline,
    retimeCaptions: retimeCaptions,
    formatVtt: formatVtt
  };
});
