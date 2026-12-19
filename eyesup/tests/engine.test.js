'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  parseCaptions,
  readingSeconds,
  findActions,
  conflictSeconds,
  planHolds,
  simulate,
  everyCaptionBaseline,
  retimeCaptions,
  formatVtt
} = require('../js/engine.js');

function close(actual, expected, message, tol = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= tol,
    (message || 'values differ') + ': expected ' + expected + ', got ' + actual
  );
}

function cue(start, end, words, extra) {
  const text = typeof words === 'string'
    ? words
    : Array.from({ length: words }, function () { return 'word'; }).join(' ');
  return Object.assign({ start: start, end: end, text: text }, extra || {});
}

function box(x, y, w, h) {
  return { x: x, y: y, w: w, h: h };
}

/* ------------------------------------------------------------------ */
/* parseCaptions                                                       */
/* ------------------------------------------------------------------ */

test('parseCaptions reads WebVTT with CRLF, ids, settings, tags and multi-line cues', function () {
  const vtt = [
    'WEBVTT',
    '',
    'NOTE this is a comment',
    '',
    'intro',
    '00:00:01.000 --> 00:00:03.500 align:start position:0%',
    '<v Teacher>Add <i>three</i> blocks',
    'to both sides.',
    '',
    '00:04.250 --> 00:06.000',
    'x &amp; y &lt; 9',
    ''
  ].join('\r\n');

  const cues = parseCaptions(vtt);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    id: 'intro',
    start: 1,
    end: 3.5,
    text: 'Add three blocks to both sides.'
  });
  assert.deepEqual(cues[1], {
    id: null,
    start: 4.25,
    end: 6,
    text: 'x & y < 9'
  });
});

test('parseCaptions reads SRT with BOM, CRLF, ids, tags and multi-line cues', function () {
  const srt = '\uFEFF1\r\n00:00:00,500 --> 00:00:02,750\r\n<i>First line</i>\r\nsecond line\r\n\r\n2\r\n00:01:00,000 --> 00:01:05,250\r\nBravo\r\n';

  const cues = parseCaptions(srt);
  assert.equal(cues.length, 2);
  assert.deepEqual(cues[0], {
    id: '1',
    start: 0.5,
    end: 2.75,
    text: 'First line second line'
  });
  assert.deepEqual(cues[1], {
    id: '2',
    start: 60,
    end: 65.25,
    text: 'Bravo'
  });
});

test('parseCaptions throws a clear error when nothing is found', function () {
  assert.throws(function () { parseCaptions(''); }, /No captions found/i);
  assert.throws(function () { parseCaptions('WEBVTT\n\njust a header and notes'); }, /No captions found/i);
  assert.throws(function () {
    parseCaptions('1\n00:00:02,000 --> 00:00:01,000\nbackwards');
  }, /No captions found/i);
});

/* ------------------------------------------------------------------ */
/* readingSeconds                                                      */
/* ------------------------------------------------------------------ */

test('readingSeconds is words / wpm with a 0.8 s minimum', function () {
  close(readingSeconds('one two three', 60), 3);
  close(readingSeconds('one two', 220), 0.8);
  close(readingSeconds('', 220), 0.8);
  close(readingSeconds('  one   two \n three  ', 60), 3);
  close(readingSeconds(Array.from({ length: 22 }, function () { return 'word'; }).join(' ')), 6);
  assert.throws(function () { readingSeconds('one', 0); }, RangeError);
  assert.throws(function () { readingSeconds('one', NaN); }, RangeError);
});

/* ------------------------------------------------------------------ */
/* findActions                                                         */
/* ------------------------------------------------------------------ */

test('findActions ignores tiny noise and returns an empty list when nothing moves', function () {
  assert.deepEqual(findActions([]), []);
  assert.deepEqual(findActions([
    { t: 0, share: 0, box: null },
    { t: 0.2, share: 0.005, box: box(0, 0, 10, 10) },
    { t: 0.4, share: 0.009, box: box(0, 0, 10, 10) }
  ]), []);
});

test('findActions turns one active sample into an interval from the previous sample', function () {
  const samples = [
    { t: 0, share: 0, box: null },
    { t: 1, share: 0, box: null },
    { t: 2, share: 0.3, box: box(1, 2, 3, 4) },
    { t: 3, share: 0, box: null }
  ];
  const before = JSON.stringify(samples);
  const actions = findActions(samples);
  assert.equal(JSON.stringify(samples), before, 'input samples are not mutated');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].start, 1);
  assert.equal(actions[0].end, 2);
  assert.deepEqual(actions[0].box, box(1, 2, 3, 4));
});

test('findActions merges adjacent active samples and unions their boxes', function () {
  const samples = [
    { t: 0, share: 0, box: null },
    { t: 0.2, share: 0, box: null },
    { t: 0.4, share: 0.2, box: box(0, 0, 10, 10) },
    { t: 0.6, share: 0.3, box: box(5, 5, 10, 10) },
    { t: 0.8, share: 0.4, box: box(1, 1, 2, 2) }
  ];
  const actions = findActions(samples);
  assert.equal(actions.length, 1);
  close(actions[0].start, 0.2);
  close(actions[0].end, 0.8);
  assert.deepEqual(actions[0].box, box(0, 0, 15, 15));
});

test('findActions merges gaps under 0.4 s but not a gap of exactly 0.4 s', function () {
  const under = [
    { t: 0.6, share: 0, box: null },
    { t: 0.8, share: 0, box: null },
    { t: 1.0, share: 0.2, box: box(0, 0, 10, 10) },
    { t: 1.2, share: 0, box: null },
    { t: 1.4, share: 0.2, box: box(5, 5, 10, 10) }
  ];
  const merged = findActions(under);
  assert.equal(merged.length, 1);
  close(merged[0].start, 0.8);
  close(merged[0].end, 1.4);
  assert.deepEqual(merged[0].box, box(0, 0, 15, 15));

  const exact = [
    { t: 0.8, share: 0, box: null },
    { t: 1.0, share: 0.2, box: box(0, 0, 10, 10) },
    { t: 1.2, share: 0, box: null },
    { t: 1.4, share: 0, box: null },
    { t: 1.6, share: 0.2, box: box(5, 5, 10, 10) }
  ];
  const separate = findActions(exact);
  assert.equal(separate.length, 2);
  close(separate[0].start, 0.8);
  close(separate[0].end, 1.0);
  close(separate[1].start, 1.4);
  close(separate[1].end, 1.6);
});

test('findActions supports options, array boxes, missing boxes and a first active sample', function () {
  const sustained = [
    { t: 0.6, share: 0, box: null },
    { t: 0.8, share: 0, box: null },
    { t: 1.0, share: 0.03, box: [1, 2, 3, 4] },
    { t: 1.2, share: 0, box: null },
    { t: 1.4, share: 0.03, box: null }
  ];
  assert.deepEqual(findActions(sustained, { minShare: 0.04 }), []);
  const withDefault = findActions(sustained);
  assert.equal(withDefault.length, 1);
  close(withDefault[0].start, 0.8);
  close(withDefault[0].end, 1.4);
  assert.deepEqual(withDefault[0].box, box(1, 2, 3, 4));

  const split = findActions(sustained, { gap: 0.1 });
  assert.equal(split.length, 2);
  assert.deepEqual(split[0].box, box(1, 2, 3, 4));
  assert.equal(split[1].box, null);

  const first = findActions([{ t: 0.5, share: 0.2, box: box(0, 0, 1, 1) }]);
  assert.equal(first.length, 1);
  close(first[0].start, 0.3);
  close(first[0].end, 0.5);
});

/* ------------------------------------------------------------------ */
/* conflictSeconds                                                     */
/* ------------------------------------------------------------------ */

test('conflictSeconds measures overlap of reading windows with actions', function () {
  assert.equal(conflictSeconds([cue(0, 5, 3)], [{ start: 1, end: 4 }], 60), 2);
  assert.equal(conflictSeconds([cue(0, 5, 3)], [{ start: 1, end: 10 }], 60), 2);
  assert.equal(conflictSeconds([cue(0, 5, 3)], [], 60), 0);
  assert.equal(conflictSeconds([cue(0, 5, 3)], [{ start: 5, end: 6 }], 60), 0);
  assert.equal(conflictSeconds([cue(0, 5, 3)], [{ start: 3, end: 4 }], 60), 0);
  assert.equal(conflictSeconds([cue(0, 5, 3)], [{ start: -1, end: 0 }], 60), 0);
});

test('conflictSeconds caps the reading window at the caption end', function () {
  assert.equal(conflictSeconds([cue(0, 1, 5)], [{ start: 0.5, end: 2 }], 60), 0.5);
  assert.equal(conflictSeconds([cue(0, 1, 5)], [{ start: 1, end: 2 }], 60), 0);
});

test('conflictSeconds sums multiple actions and overlapping or back-to-back cues', function () {
  assert.equal(conflictSeconds([cue(0, 5, 3)], [
    { start: 0.5, end: 1.5 },
    { start: 2, end: 4 }
  ], 60), 2);

  const overlapping = [cue(0, 5, 3), cue(1, 4, 3)];
  assert.equal(conflictSeconds(overlapping, [{ start: 1, end: 2 }], 60), 2);

  const backToBack = [cue(0, 2, 2), cue(2, 4, 2)];
  assert.equal(conflictSeconds(backToBack, [
    { start: 1, end: 1.5 },
    { start: 2.5, end: 3 }
  ], 60), 1);
});

test('conflictSeconds uses the supplied reading speed', function () {
  const cues = [cue(0, 10, 11)];
  assert.equal(conflictSeconds(cues, [{ start: 1, end: 2 }], 220), 1);
  assert.equal(conflictSeconds(cues, [{ start: 1, end: 3 }], 110), 2);
});

/* ------------------------------------------------------------------ */
/* planHolds                                                           */
/* ------------------------------------------------------------------ */

test('planHolds holds before an action that begins inside the reading window', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 1, end: 2, box: box(1, 2, 3, 4) }];
  const holds = planHolds(cues, actions, 60);

  assert.deepEqual(holds, [{
    at: 1,
    seconds: 2,
    reason: 'action begins',
    cueIndex: 0,
    actionIndex: 0,
    box: box(1, 2, 3, 4)
  }]);
  assert.ok(holds[0].at <= actions[0].start + 1e-9);

  assert.deepEqual(simulate(cues, actions, holds, 60), {
    conflictSeconds: 0,
    addedSeconds: 2,
    stops: 1
  });
  const baseline = everyCaptionBaseline(cues, actions, 60);
  assert.equal(baseline.conflictSeconds, 1);
  assert.equal(baseline.addedSeconds, 0);
  assert.equal(baseline.stops, 1);
  assert.equal(baseline.readDuringPauseSeconds, 3);
});

test('planHolds holds at caption start for the full reading time when an action is under way', function () {
  const cues = [cue(2, 6, 3)];
  const actions = [{ start: 1, end: 4, box: box(0, 0, 5, 5) }];
  const holds = planHolds(cues, actions, 60);

  assert.equal(holds.length, 1);
  assert.equal(holds[0].at, 2);
  assert.equal(holds[0].seconds, 3);
  assert.equal(holds[0].reason, 'action already under way');
  assert.equal(holds[0].cueIndex, 0);
  assert.equal(holds[0].actionIndex, 0);
  assert.deepEqual(holds[0].box, box(0, 0, 5, 5));
  assert.ok(holds[0].at <= Math.max(cues[0].start, actions[0].start) + 1e-9);
  assert.ok(actions[0].start < holds[0].at, 'underway action started before the caption');

  assert.equal(simulate(cues, actions, holds, 60).conflictSeconds, 0);
  assert.equal(everyCaptionBaseline(cues, actions, 60).conflictSeconds, 2);
  assert.equal(everyCaptionBaseline(cues, actions, 60).readDuringPauseSeconds, 3);
});

test('planHolds holds just before the end for a caption too short to read', function () {
  const cues = [cue(0, 2, 4)];
  const holds = planHolds(cues, [], 60);
  assert.deepEqual(holds, [{
    at: 2,
    seconds: 2,
    reason: 'caption too short',
    cueIndex: 0,
    actionIndex: null,
    box: null
  }]);
  assert.ok(holds[0].at <= cues[0].end + 1e-9);

  assert.deepEqual(simulate(cues, [], holds, 60), {
    conflictSeconds: 0,
    addedSeconds: 2,
    stops: 1
  });
  assert.deepEqual(everyCaptionBaseline(cues, [], 60), {
    conflictSeconds: 0,
    addedSeconds: 2,
    stops: 1,
    readDuringPauseSeconds: 4
  });

  const withLaterAction = [cue(0, 2, 4)];
  assert.equal(planHolds(withLaterAction, [{ start: 3, end: 4 }], 60)[0].reason, 'caption too short');
  assert.equal(simulate(withLaterAction, [{ start: 3, end: 4 }], holds, 60).conflictSeconds, 0);
});

test('planHolds makes no hold for a readable caption with no conflict or a tiny conflict', function () {
  assert.deepEqual(planHolds([cue(0, 5, 3)], [{ start: 4, end: 5 }], 60), []);
  assert.deepEqual(planHolds([cue(0, 5, 3)], [{ start: 2.9, end: 3.2 }], 60), []);
  assert.deepEqual(planHolds([cue(0, 5, 3)], [{ start: 3, end: 4 }], 60), []);
  assert.deepEqual(planHolds([cue(0, 3, 3)], [{ start: 4, end: 5 }], 60), []);
  assert.deepEqual(planHolds([], [], 60), []);
});

test('planHolds makes at most one hold per caption and prefers the first conflict', function () {
  const cueList = [cue(0, 5, 3)];
  const actions = [{ start: 1, end: 1.5 }, { start: 2, end: 2.5 }];
  const holds = planHolds(cueList, actions, 60);
  assert.equal(holds.length, 1);
  assert.equal(holds[0].at, 1);
  assert.equal(holds[0].actionIndex, 0);
  assert.equal(holds[0].seconds, 2);

  const underwayActions = [{ start: 0.5, end: 2.5 }, { start: 3, end: 3.5 }];
  const underwayHolds = planHolds([cue(2, 7, 3)], underwayActions, 60);
  assert.equal(underwayHolds.length, 1);
  assert.equal(underwayHolds[0].at, 2);
  assert.equal(underwayHolds[0].reason, 'action already under way');
  assert.equal(underwayHolds[0].actionIndex, 0);
});

test('planHolds handles an action starting exactly at the caption start', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 0, end: 1, box: box(0, 0, 2, 2) }];
  const holds = planHolds(cues, actions, 60);
  assert.deepEqual(holds, [{
    at: 0,
    seconds: 3,
    reason: 'action begins',
    cueIndex: 0,
    actionIndex: 0,
    box: box(0, 0, 2, 2)
  }]);
  assert.equal(simulate(cues, actions, holds, 60).conflictSeconds, 0);
});

test('planHolds handles overlapping cues and sorts holds by time', function () {
  const cues = [cue(0, 5, 3), cue(1, 6, 4)];
  const actions = [{ start: 2, end: 2.5, box: box(0, 0, 4, 4) }];
  const holds = planHolds(cues, actions, 60);

  assert.equal(holds.length, 2);
  assert.equal(holds[0].at, 2);
  assert.equal(holds[0].cueIndex, 0);
  assert.equal(holds[0].seconds, 1);
  assert.equal(holds[1].at, 2);
  assert.equal(holds[1].cueIndex, 1);
  assert.equal(holds[1].seconds, 3);

  const plan = simulate(cues, actions, holds, 60);
  assert.equal(plan.conflictSeconds, 0);
  assert.equal(plan.addedSeconds, 4);
  assert.equal(plan.stops, 2);

  const baseline = everyCaptionBaseline(cues, actions, 60);
  assert.equal(baseline.conflictSeconds, 1);
  assert.equal(baseline.addedSeconds, 0);
  assert.equal(baseline.stops, 2);
  assert.equal(baseline.readDuringPauseSeconds, 7);
  assert.ok(plan.conflictSeconds < baseline.conflictSeconds);
});

test('planHolds handles back-to-back cues', function () {
  const cues = [cue(0, 3, 3), cue(3, 6, 3)];
  const actions = [
    { start: 1, end: 1.5, box: box(0, 0, 1, 1) },
    { start: 4, end: 4.5, box: box(0, 0, 1, 1) }
  ];
  const holds = planHolds(cues, actions, 60);

  assert.equal(holds.length, 2);
  assert.equal(holds[0].cueIndex, 0);
  assert.equal(holds[0].at, 1);
  assert.equal(holds[0].seconds, 2);
  assert.equal(holds[1].cueIndex, 1);
  assert.equal(holds[1].at, 4);
  assert.equal(holds[1].seconds, 2);
  assert.ok(holds[0].at <= actions[0].start + 1e-9);
  assert.ok(holds[1].at <= actions[1].start + 1e-9);

  const plan = simulate(cues, actions, holds, 60);
  assert.equal(plan.conflictSeconds, 0);
  assert.equal(plan.addedSeconds, 4);
  assert.equal(plan.stops, 2);

  const baseline = everyCaptionBaseline(cues, actions, 60);
  assert.equal(baseline.conflictSeconds, 1);
  assert.equal(baseline.addedSeconds, 0);
  assert.equal(baseline.stops, 2);
  assert.equal(baseline.readDuringPauseSeconds, 6);
});

test('planHolds handles one long action spanning several captions', function () {
  const cues = [cue(1, 3, 2), cue(4, 6, 2)];
  const actions = [{ start: 0, end: 10, box: box(10, 20, 30, 40) }];
  const holds = planHolds(cues, actions, 60);

  assert.equal(holds.length, 2);
  assert.deepEqual(holds[0], {
    at: 1,
    seconds: 2,
    reason: 'action already under way',
    cueIndex: 0,
    actionIndex: 0,
    box: box(10, 20, 30, 40)
  });
  assert.deepEqual(holds[1], {
    at: 4,
    seconds: 2,
    reason: 'action already under way',
    cueIndex: 1,
    actionIndex: 0,
    box: box(10, 20, 30, 40)
  });

  const plan = simulate(cues, actions, holds, 60);
  assert.equal(plan.conflictSeconds, 0);
  assert.equal(plan.addedSeconds, 4);
  assert.equal(plan.stops, 2);
  assert.equal(everyCaptionBaseline(cues, actions, 60).conflictSeconds, 4);
});

test('planHolds never plans a hold shorter than 0.4 s', function () {
  // A tiny conflict hold near the end of the reading window is lengthened.
  const beginsCues = [cue(0, 5, 3)];
  const beginsActions = [{ start: 2.7, end: 3.5, box: box(0, 0, 1, 1) }];
  const beginsHolds = planHolds(beginsCues, beginsActions, 60);
  assert.equal(beginsHolds.length, 1);
  assert.equal(beginsHolds[0].reason, 'action begins');
  close(beginsHolds[0].at, 2.7);
  close(beginsHolds[0].seconds, 0.4);
  assert.ok(beginsHolds[0].at <= beginsActions[0].start + 1e-9);
  assert.equal(simulate(beginsCues, beginsActions, beginsHolds, 60).conflictSeconds, 0);

  // A caption-too-short hold under 0.4 s is dropped completely.
  const shortCues = [cue(0, 0.5, 2)];
  assert.deepEqual(planHolds(shortCues, [], 220), []);
  assert.deepEqual(planHolds(shortCues, [{ start: 3, end: 4 }], 220), []);

  // A missing time of exactly 0.4 s is kept.
  const exactHold = planHolds([cue(0, 0.4, 2)], [], 220);
  assert.equal(exactHold.length, 1);
  assert.equal(exactHold[0].reason, 'caption too short');
  close(exactHold[0].seconds, 0.4);
});

/* ------------------------------------------------------------------ */
/* simulate                                                            */
/* ------------------------------------------------------------------ */

test('simulate with no holds matches conflictSeconds', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 1, end: 2 }];
  const result = simulate(cues, actions, [], 60);
  assert.equal(result.conflictSeconds, conflictSeconds(cues, actions, 60));
  assert.equal(result.addedSeconds, 0);
  assert.equal(result.stops, 0);
});

test('simulate measures remaining conflict instead of trusting a bad plan', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 1, end: 2 }];

  const tooShort = simulate(cues, actions, [{ at: 1, seconds: 1 }], 60);
  assert.equal(tooShort.conflictSeconds, 1);
  assert.equal(tooShort.addedSeconds, 1);
  assert.equal(tooShort.stops, 1);

  const afterAction = simulate(cues, actions, [{ at: 3, seconds: 2 }], 60);
  assert.equal(afterAction.conflictSeconds, 1);
  assert.equal(afterAction.addedSeconds, 2);
  assert.equal(afterAction.stops, 1);

  const midAction = simulate(cues, actions, [{ at: 1.5, seconds: 3 }], 60);
  close(midAction.conflictSeconds, 0.5);
  assert.equal(midAction.addedSeconds, 3);
  assert.equal(midAction.stops, 1);

  const underwayTooShort = simulate([cue(2, 6, 3)], [{ start: 1, end: 4 }], [{ at: 2, seconds: 2 }], 60);
  assert.equal(underwayTooShort.conflictSeconds, 1);
});

test('simulate freezes captions during holds and ignores invalid or duplicate hold entries', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 1, end: 2 }];

  const duplicate = simulate(cues, actions, [
    { at: 1, seconds: 1 },
    { at: 1, seconds: 1 }
  ], 60);
  assert.equal(duplicate.conflictSeconds, 0);
  assert.equal(duplicate.addedSeconds, 2);
  assert.equal(duplicate.stops, 2);

  const invalid = simulate(cues, actions, [
    { at: 1, seconds: 0 },
    { at: 2, seconds: -1 },
    { at: NaN, seconds: 2 },
    null
  ], 60);
  assert.equal(invalid.conflictSeconds, 1);
  assert.equal(invalid.addedSeconds, 0);
  assert.equal(invalid.stops, 0);
});

test('simulate does not count frozen time in the middle of a long action as conflict', function () {
  const cues = [cue(0, 5, 3)];
  const actions = [{ start: 0, end: 10 }];
  const result = simulate(cues, actions, [{ at: 1, seconds: 5 }], 60);
  close(result.conflictSeconds, 1);
  assert.equal(result.addedSeconds, 5);
  assert.equal(result.stops, 1);
});

/* ------------------------------------------------------------------ */
/* everyCaptionBaseline                                                */
/* ------------------------------------------------------------------ */

test('everyCaptionBaseline returns the same figures for pausing at each caption end', function () {
  const cues = [cue(0, 2, 3), cue(2, 4, 5)];
  const result = everyCaptionBaseline(cues, [], 60);
  assert.deepEqual(Object.keys(result).sort(), [
    'addedSeconds',
    'conflictSeconds',
    'readDuringPauseSeconds',
    'stops'
  ]);
  assert.deepEqual(result, {
    conflictSeconds: 0,
    addedSeconds: 4,
    stops: 2,
    readDuringPauseSeconds: 8
  });
});

test('everyCaptionBaseline keeps original conflict for overlapping and back-to-back cues', function () {
  const overlapping = [cue(0, 5, 3), cue(1, 6, 4)];
  const overlappingActions = [{ start: 2, end: 2.5 }];
  assert.deepEqual(everyCaptionBaseline(overlapping, overlappingActions, 60), {
    conflictSeconds: 1,
    addedSeconds: 0,
    stops: 2,
    readDuringPauseSeconds: 7
  });

  const backToBack = [cue(0, 3, 3), cue(3, 6, 3)];
  const backToBackActions = [{ start: 1, end: 1.5 }, { start: 4, end: 4.5 }];
  assert.deepEqual(everyCaptionBaseline(backToBack, backToBackActions, 60), {
    conflictSeconds: 1,
    addedSeconds: 0,
    stops: 2,
    readDuringPauseSeconds: 6
  });
});

test('everyCaptionBaseline counts only missing reading time at caption ends', function () {
  const cues = [cue(0, 2, 3), cue(2, 10, 3), cue(10, 10.5, 2)];
  const result = everyCaptionBaseline(cues, [], 60);
  // Cue 0 lasts 2 s but needs 3 s, cue 1 has plenty, cue 2 lasts 0.5 s
  // but needs 2 s at 60 wpm.
  assert.equal(result.conflictSeconds, 0);
  assert.equal(result.stops, 3);
  assert.equal(result.addedSeconds, 1 + 1.5);
  assert.equal(result.readDuringPauseSeconds, 3 + 3 + 2);

  const shortCue = everyCaptionBaseline([cue(0, 0.5, 2)], [], 220);
  close(shortCue.addedSeconds, 0.3);
  close(shortCue.readDuringPauseSeconds, 0.8);
});

/* ------------------------------------------------------------------ */
/* retimeCaptions                                                      */
/* ------------------------------------------------------------------ */

test('retimeCaptions shifts cue times by earlier holds without mutating input', function () {
  const cues = [cue(0, 4, 3, { id: 'a' }), cue(4, 8, 3, { id: 'b' })];
  const holds = [
    { at: 2, seconds: 1.5, reason: 'action begins', cueIndex: 0 },
    { at: 6, seconds: 0.5, reason: 'action begins', cueIndex: 1 }
  ];
  const cuesBefore = JSON.stringify(cues);
  const holdsBefore = JSON.stringify(holds);

  const shifted = retimeCaptions(cues, holds);
  assert.equal(JSON.stringify(cues), cuesBefore, 'cues are not mutated');
  assert.equal(JSON.stringify(holds), holdsBefore, 'holds are not mutated');
  assert.notEqual(shifted[0], cues[0]);
  assert.notEqual(shifted[1], cues[1]);

  close(shifted[0].start, 0);
  close(shifted[0].end, 5.5);
  close(shifted[1].start, 5.5);
  close(shifted[1].end, 10);
  assert.equal(shifted[0].id, 'a');
  assert.equal(shifted[0].text, cues[0].text);
  assert.equal(shifted[1].text, cues[1].text);
});

test('retimeCaptions keeps a caption on screen for a hold at its start or end', function () {
  const cues = [cue(0, 5, 3)];
  const atStart = retimeCaptions(cues, [{ at: 0, seconds: 2 }]);
  close(atStart[0].start, 0);
  close(atStart[0].end, 7);

  const atEnd = retimeCaptions(cues, [{ at: 5, seconds: 1 }]);
  close(atEnd[0].start, 0);
  close(atEnd[0].end, 6);

  const both = retimeCaptions(cues, [
    { at: 5, seconds: 1 },
    { at: 0, seconds: 2 }
  ]);
  close(both[0].start, 0);
  close(both[0].end, 8);
});

test('retimeCaptions supports user-edited holds without cueIndex and ignores invalid holds', function () {
  const cues = [cue(1, 4, 3), cue(4, 6, 3)];
  const holds = [
    { at: 2, seconds: 1, reason: 'user' },
    { at: 4, seconds: 0.5 },
    { at: 1, seconds: 0 },
    { at: NaN, seconds: 2 },
    null
  ];
  const shifted = retimeCaptions(cues, holds);
  close(shifted[0].start, 1);
  close(shifted[0].end, 5.5);
  close(shifted[1].start, 5);
  close(shifted[1].end, 7.5);

  const duplicate = retimeCaptions([cue(0, 5, 3)], [
    { at: 1, seconds: 0.5 },
    { at: 1, seconds: 0.75 }
  ]);
  close(duplicate[0].start, 0);
  close(duplicate[0].end, 6.25);
});

/* ------------------------------------------------------------------ */
/* formatVtt                                                           */
/* ------------------------------------------------------------------ */

test('formatVtt writes WebVTT that parseCaptions reads back to the same cues', function () {
  const cues = [
    { id: 'intro', start: 1, end: 3.5, text: 'x & y < 9 > 2 and <i>tags</i>' },
    { id: null, start: 3600.25, end: 3601.5, text: 'Plain cue' }
  ];
  const vtt = formatVtt(cues);
  assert.ok(vtt.startsWith('WEBVTT\n\n'));
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:03.500'));
  assert.ok(vtt.includes('01:00:00.250 --> 01:00:01.500'));
  assert.ok(vtt.includes('x &amp; y &lt; 9 &gt; 2 and &lt;i&gt;tags&lt;/i&gt;'));
  assert.deepEqual(parseCaptions(vtt), cues);
});

test('formatVtt handles multiple cues, missing ids and trailing newline', function () {
  const cues = [cue(0, 1.25, 'first', { id: null }), cue(2, 3, 'second', { id: null })];
  const vtt = formatVtt(cues);
  assert.ok(vtt.endsWith('\n'));
  assert.deepEqual(parseCaptions(vtt), cues);
});

/* ------------------------------------------------------------------ */
/* End-to-end fixture: captions text -> actions -> holds -> simulation */
/* ------------------------------------------------------------------ */

test('a full fixture keeps every hold at or before its action start and beats the baseline', function () {
  const vtt = [
    'WEBVTT',
    '',
    '1',
    '00:00:00.000 --> 00:00:03.000',
    'Place the x box on the left pan.',
    '',
    '2',
    '00:00:03.000 --> 00:00:05.000 align:start',
    'Take the same number off both sides.',
    '',
    '3',
    '00:00:06.000 --> 00:00:09.000',
    'Now split what is left between both x boxes.',
    ''
  ].join('\r\n');

  const cues = parseCaptions(vtt);
  assert.equal(cues.length, 3);

  function buildSamples(activeRanges) {
    const samples = [];
    for (let step = 0; step <= 50; step += 1) {
      const t = Math.round(step * 0.2 * 1000) / 1000;
      let active = false;
      for (const range of activeRanges) {
        if (t > range[0] + 1e-9 && t <= range[1] + 1e-9) active = true;
      }
      samples.push({
        t: t,
        share: active ? 0.3 : 0.004,
        box: active ? box(10, 10, 20, 15) : null
      });
    }
    return samples;
  }

  const samples = buildSamples([[1.0, 1.4], [4.2, 4.8], [7.0, 8.0]]);
  const actions = findActions(samples);
  assert.equal(actions.length, 3);
  close(actions[0].start, 1.0);
  close(actions[0].end, 1.4);
  close(actions[1].start, 4.2);
  close(actions[1].end, 4.8);
  close(actions[2].start, 7.0);
  close(actions[2].end, 8.0);

  const holds = planHolds(cues, actions, 220);
  assert.equal(holds.length, 3);
  assert.equal(simulate(cues, actions, [], 220).conflictSeconds, conflictSeconds(cues, actions, 220));

  for (const hold of holds) {
    assert.ok(hold.cueIndex >= 0 && hold.cueIndex < cues.length);
    if (hold.actionIndex !== null) {
      assert.ok(hold.actionIndex >= 0 && hold.actionIndex < actions.length);
      assert.ok(
        hold.at <= actions[hold.actionIndex].start + 1e-9,
        'hold at ' + hold.at + ' should be at or before action start ' + actions[hold.actionIndex].start
      );
    }
  }
  assert.ok(holds.some(function (h) { return h.reason === 'action begins'; }));
  assert.deepEqual(holds.map(function (h) { return h.cueIndex; }).sort(), [0, 1, 2]);

  const plan = simulate(cues, actions, holds, 220);
  const baseline = everyCaptionBaseline(cues, actions, 220);
  close(plan.conflictSeconds, 0);
  close(baseline.conflictSeconds, 2.0);
  assert.ok(plan.conflictSeconds < baseline.conflictSeconds);
  assert.equal(baseline.addedSeconds, 0);
  assert.ok(baseline.readDuringPauseSeconds > 0);
  assert.equal(plan.stops, 3);
  assert.equal(baseline.stops, 3);
});
