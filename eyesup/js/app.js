(function () {
  'use strict';

  var E = window.EyesUpEngine;
  var A = window.EyesUpAnalyse;
  var Player = window.EyesUpPlayer;
  var Recorder = window.EyesUpRecorder;

  var STORAGE_KEY = 'eyesup-settings-v1';
  var DEFAULTS = { wpm: 220, captionSize: 24, mode: 'eyesup' };
  var MEASURE_PASSAGE = 'The balance has the same number of blocks on both sides. When you take blocks away, take the same number from each side. Then the balance stays level and the equation stays true.';

  var uidCounter = 0;
  var activePlayer = null;
  var lessonWorkspace = null;
  var ownWorkspace = null;

  function $(id) {
    return document.getElementById(id);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function clamp(n, lo, hi) {
    return Math.max(lo, Math.min(hi, n));
  }

  function fmt1(seconds) {
    if (!Number.isFinite(seconds)) return '0.0 s';
    var v = Math.round(Math.max(0, seconds) * 10) / 10;
    return v.toFixed(1) + ' s';
  }

  function roundTo(n, places) {
    var p = Math.pow(10, places || 3);
    return Math.round(n * p) / p;
  }

  function fmtTime(t) {
    return Player && Player.formatTime ? Player.formatTime(t) : Math.floor(t) + ' s';
  }

  function fmtHoldTime(t) {
    var v = Math.max(0, Number(t) || 0);
    var m = Math.floor(v / 60);
    var s = v - m * 60;
    return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1);
  }

  function basename(url) {
    var clean = String(url || '').split('?')[0].split('#')[0];
    var parts = clean.split('/');
    var name = parts[parts.length - 1] || clean;
    try { return decodeURIComponent(name); } catch (err) { return name; }
  }

  function baseNameWithoutExt(name) {
    var base = basename(name).replace(/\.[A-Za-z0-9]+$/, '');
    var safe = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    return safe || 'video';
  }

  function stripHtml(html) {
    if (!html) return '';
    try {
      var doc = new DOMParser().parseFromString(String(html), 'text/html');
      return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
    } catch (err) {
      return String(html).replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();
    }
  }

  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      if (a.parentNode) a.parentNode.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
  }

  function abortError(message) {
    var err = new Error(message || 'Cancelled.');
    err.name = 'AbortError';
    return err;
  }

  function isAbort(err) {
    return err && err.name === 'AbortError';
  }

  /* ------------------------------------------------------------------ */
  /* Settings (localStorage: reading speed, caption size, mode only)     */
  /* ------------------------------------------------------------------ */

  var settings = (function () {
    var listeners = new Set();
    var state = { wpm: DEFAULTS.wpm, captionSize: DEFAULTS.captionSize, mode: DEFAULTS.mode };

    function load() {
      try {
        var raw = window.localStorage.getItem(STORAGE_KEY);
        if (!raw) return;
        var data = JSON.parse(raw);
        if (!data || typeof data !== 'object') return;
        if (Number.isFinite(Number(data.wpm))) state.wpm = clamp(Math.round(Number(data.wpm)), 100, 350);
        if (Number.isFinite(Number(data.captionSize))) state.captionSize = clamp(Math.round(Number(data.captionSize)), 16, 42);
        if (data.mode === 'original' || data.mode === 'every' || data.mode === 'eyesup') state.mode = data.mode;
      } catch (err) { /* localStorage unavailable or bad data: keep defaults */ }
    }

    function persist() {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify({
          wpm: state.wpm,
          captionSize: state.captionSize,
          mode: state.mode
        }));
      } catch (err) { /* ignore storage errors */ }
    }

    function notify(changed) {
      listeners.forEach(function (fn) {
        try { fn(changed || {}); } catch (err) { /* keep other listeners working */ }
      });
    }

    load();

    return {
      get: function () {
        return { wpm: state.wpm, captionSize: state.captionSize, mode: state.mode };
      },
      subscribe: function (fn) {
        listeners.add(fn);
        return function () { listeners.delete(fn); };
      },
      setWpm: function (wpm) {
        var v = clamp(Math.round(Number(wpm) || DEFAULTS.wpm), 100, 350);
        state.wpm = v;
        persist();
        notify({ wpm: v });
      },
      setCaptionSize: function (px) {
        var v = clamp(Math.round(Number(px) || DEFAULTS.captionSize), 16, 42);
        state.captionSize = v;
        persist();
        notify({ captionSize: v });
      },
      setModeValue: function (mode) {
        if (mode !== 'original' && mode !== 'every' && mode !== 'eyesup') return;
        state.mode = mode;
        persist();
      },
      reset: function () {
        state.wpm = DEFAULTS.wpm;
        state.captionSize = DEFAULTS.captionSize;
        state.mode = DEFAULTS.mode;
        try { window.localStorage.removeItem(STORAGE_KEY); } catch (err) { /* ignore */ }
        notify({ reset: true, wpm: state.wpm, captionSize: state.captionSize, mode: state.mode });
      }
    };
  })();

  /* ------------------------------------------------------------------ */
  /* Engine helpers                                                      */
  /* ------------------------------------------------------------------ */

  function retimeCaptions(cues, holds) {
    if (E && typeof E.retimeCaptions === 'function') {
      return E.retimeCaptions(cues, holds);
    }
    var pauses = (holds || []).filter(function (h) {
      return h && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.seconds)) && Number(h.seconds) > 0;
    }).map(function (h) { return { at: Number(h.at), seconds: Number(h.seconds) }; });
    function before(t) {
      var add = 0;
      for (var i = 0; i < pauses.length; i += 1) if (pauses[i].at < t - 1e-9) add += pauses[i].seconds;
      return add;
    }
    function after(t) {
      var add = 0;
      for (var i = 0; i < pausedLength(); i += 1) if (pauses[i].at <= t + 1e-9) add += pauses[i].seconds;
      return add;
    }
    function pausedLength() { return pauses.length; }
    return (cues || []).map(function (c) {
      return {
        id: c.id,
        start: roundTo(Number(c.start) + before(Number(c.start)), 3),
        end: roundTo(Number(c.end) + after(Number(c.end)), 3),
        text: c.text
      };
    });
  }

  function vttTimestamp(seconds) {
    var total = Math.max(0, Number(seconds) || 0);
    var ms = Math.round(total * 1000);
    var h = Math.floor(ms / 3600000);
    ms -= h * 3600000;
    var m = Math.floor(ms / 60000);
    ms -= m * 60000;
    var s = Math.floor(ms / 1000);
    ms -= s * 1000;
    function pad(n, len) { var str = String(n); while (str.length < len) str = '0' + str; return str; }
    return pad(h, 2) + ':' + pad(m, 2) + ':' + pad(s, 2) + '.' + pad(ms, 3);
  }

  function formatVtt(cues) {
    if (E && typeof E.formatVtt === 'function') {
      return E.formatVtt(cues);
    }
    var lines = ['WEBVTT', ''];
    (cues || []).forEach(function (c, i) {
      lines.push(String(i + 1));
      lines.push(vttTimestamp(c.start) + ' --> ' + vttTimestamp(c.end));
      lines.push(String(c.text || ''));
      lines.push('');
    });
    return lines.join('\n');
  }

  function readDuringPause(baseline, cues, wpm) {
    if (baseline && Number.isFinite(Number(baseline.readDuringPauseSeconds))) {
      return Number(baseline.readDuringPauseSeconds);
    }
    return (cues || []).reduce(function (sum, c) {
      try { return sum + E.readingSeconds(c.text, wpm); } catch (err) { return sum; }
    }, 0);
  }

  function supportsCaptionsFile(file) {
    return /\.(vtt|srt)$/i.test(file.name) || file.type === 'text/vtt';
  }

  function supportsVideoFile(file) {
    return /\.(webm|mp4|m4v|mov|ogv|ogg)$/i.test(file.name) || /^video\//.test(file.type);
  }

  /* ------------------------------------------------------------------ */
  /* Pause list validation                                               */
  /* ------------------------------------------------------------------ */

  function isPlainObject(v) {
    return v !== null && typeof v === 'object' && !Array.isArray(v);
  }

  function validateBox(box, label) {
    if (box === null || box === undefined) return null;
    if (!isPlainObject(box)) return label + ' has an invalid box.';
    var keys = ['x', 'y', 'w', 'h'];
    for (var i = 0; i < keys.length; i += 1) {
      if (!Number.isFinite(Number(box[keys[i]]))) return label + ' has an invalid box.';
    }
    if (Number(box.w) < 0 || Number(box.h) < 0) return label + ' has an invalid box.';
    return null;
  }

  function validatePauseList(obj) {
    if (!isPlainObject(obj)) return { ok: false, error: 'This file is not a pause list. It should be a JSON object saved by EyesUp.' };
    if (obj.format !== 'eyesup-pause-list') return { ok: false, error: 'This file is not an EyesUp pause list (missing format name "eyesup-pause-list").' };
    if (obj.version !== 1) return { ok: false, error: 'This pause list has a version this page does not understand (expected version 1).' };
    if (!isPlainObject(obj.video)) return { ok: false, error: 'The pause list is missing its video details.' };
    if (typeof obj.video.fileName !== 'string' || !obj.video.fileName.trim() || obj.video.fileName.length > 500) {
      return { ok: false, error: 'The pause list is missing the video file name.' };
    }
    var duration = Number(obj.video.duration);
    if (!Number.isFinite(duration) || duration <= 0) return { ok: false, error: 'The pause list has an invalid video duration.' };
    var wpm = Number(obj.wpm);
    if (!Number.isFinite(wpm) || wpm < 50 || wpm > 500) return { ok: false, error: 'The pause list has an invalid reading speed.' };
    if (!Array.isArray(obj.cues) || obj.cues.length === 0) return { ok: false, error: 'The pause list has no captions.' };

    var cues = [];
    for (var i = 0; i < obj.cues.length; i += 1) {
      var c = obj.cues[i];
      if (!isPlainObject(c)) return { ok: false, error: 'Caption ' + (i + 1) + ' in the pause list is not valid.' };
      var cs = Number(c.start), ce = Number(c.end);
      if (!Number.isFinite(cs) || !Number.isFinite(ce) || cs < 0 || !(ce > cs)) {
        return { ok: false, error: 'Caption ' + (i + 1) + ' in the pause list has invalid times.' };
      }
      if (typeof c.text !== 'string' || !c.text.trim()) {
        return { ok: false, error: 'Caption ' + (i + 1) + ' in the pause list has no text.' };
      }
      if (c.id !== null && c.id !== undefined && typeof c.id !== 'string') {
        return { ok: false, error: 'Caption ' + (i + 1) + ' in the pause list has an invalid id.' };
      }
      cues.push({ id: c.id === undefined ? null : c.id, start: cs, end: ce, text: c.text.trim() });
    }

    var actions = [];
    if (obj.actions !== undefined && obj.actions !== null) {
      if (!Array.isArray(obj.actions)) return { ok: false, error: 'The pause list has an invalid action list.' };
      for (var a = 0; a < obj.actions.length; a += 1) {
        var act = obj.actions[a];
        if (!isPlainObject(act)) return { ok: false, error: 'Action ' + (a + 1) + ' in the pause list is invalid.' };
        var as = Number(act.start), ae = Number(act.end);
        if (!Number.isFinite(as) || !Number.isFinite(ae) || as < 0 || !(ae > as)) {
          return { ok: false, error: 'Action ' + (a + 1) + ' in the pause list has invalid times.' };
        }
        var boxErr = validateBox(act.box, 'Action ' + (a + 1));
        if (boxErr) return { ok: false, error: boxErr };
        actions.push({ start: as, end: ae, box: act.box ? { x: Number(act.box.x), y: Number(act.box.y), w: Number(act.box.w), h: Number(act.box.h) } : null });
      }
    }

    if (!Array.isArray(obj.holds)) return { ok: false, error: 'The pause list is missing its holds list.' };
    var holds = [];
    for (var h = 0; h < obj.holds.length; h += 1) {
      var hold = obj.holds[h];
      var errPrefix = 'Hold ' + (h + 1) + ' in the pause list';
      if (!isPlainObject(hold)) return { ok: false, error: errPrefix + ' is not valid.' };
      var at = Number(hold.at), seconds = Number(hold.seconds);
      if (!Number.isFinite(at) || at < 0) return { ok: false, error: errPrefix + ' has an invalid time.' };
      if (!Number.isFinite(seconds) || seconds <= 0 || seconds > 120) return { ok: false, error: errPrefix + ' has an invalid length.' };
      if (at > duration + 0.5) return { ok: false, error: errPrefix + ' starts after the end of the video.' };
      if (typeof hold.reason !== 'string') return { ok: false, error: errPrefix + ' has no reason.' };
      var cueIndex = hold.cueIndex === undefined ? null : hold.cueIndex;
      if (cueIndex !== null && (!Number.isInteger(cueIndex) || cueIndex < 0 || cueIndex >= cues.length)) {
        return { ok: false, error: errPrefix + ' points to a caption that does not exist.' };
      }
      var actionIndex = hold.actionIndex === undefined ? null : hold.actionIndex;
      if (actionIndex !== null && (!Number.isInteger(actionIndex) || actionIndex < 0 || (actions.length && actionIndex >= actions.length))) {
        return { ok: false, error: errPrefix + ' points to an action that does not exist.' };
      }
      var boxE = validateBox(hold.box, errPrefix);
      if (boxE) return { ok: false, error: boxE };
      if (hold.caption !== undefined && hold.caption !== null && typeof hold.caption !== 'string') {
        return { ok: false, error: errPrefix + ' has invalid caption text.' };
      }
      holds.push({
        at: at,
        seconds: seconds,
        reason: hold.reason,
        cueIndex: cueIndex,
        actionIndex: actionIndex,
        box: hold.box ? { x: Number(hold.box.x), y: Number(hold.box.y), w: Number(hold.box.w), h: Number(hold.box.h) } : null,
        caption: typeof hold.caption === 'string' ? hold.caption : ''
      });
    }

    return {
      ok: true,
      list: {
        fileName: obj.video.fileName.trim(),
        duration: duration,
        wpm: wpm,
        cues: cues,
        actions: actions,
        holds: holds,
        hasActions: Array.isArray(obj.actions)
      }
    };
  }

  /* ------------------------------------------------------------------ */
  /* Workspace: player + timeline + figures + holds + downloads          */
  /* ------------------------------------------------------------------ */

  function Workspace(opts) {
    this.uid = 'ws' + (++uidCounter);
    this.mount = opts.mount;
    this.source = opts.source;
    this.isLesson = !!opts.isLesson;
    this.cues = (opts.source.cues || []).map(function (c) { return { id: c.id === undefined ? null : c.id, start: c.start, end: c.end, text: c.text }; });
    this.actions = (opts.source.actions || []).map(function (a) { return { start: a.start, end: a.end, box: a.box || null }; });
    this.duration = Number(opts.source.duration) || 0;
    this.wpm = settings.get().wpm;
    this.captionSize = settings.get().captionSize;
    this.mode = settings.get().mode;
    this.autoHolds = [];
    this.holdsManual = Array.isArray(opts.initialHolds) ? opts.initialHolds.map(function (h, i) {
      return {
        id: 'pl-' + i,
        at: Number(h.at),
        seconds: Number(h.seconds),
        reason: h.reason || 'from pause list',
        cueIndex: h.cueIndex === undefined ? null : h.cueIndex,
        actionIndex: h.actionIndex === undefined ? null : h.actionIndex,
        box: h.box || null,
        caption: h.caption || '',
        enabled: true
      };
    }) : null;
    this.pauseListWarningText = '';
    this.recording = null;
    this.lastStatus = '';
    this.lastStatusAt = 0;
    this.measure = { phase: 'idle', start: 0 };
    this.pausePrompt = null;

    this._buildDom(opts);
    this._updateAutoHolds();

    var self = this;
    this.player = new Player({
      mount: this.playerMount,
      mode: this.mode,
      wpm: this.wpm,
      videoLabel: this.source.name || 'Video',
      onStatus: function (text) { self.announce(text); },
      onActivate: function (p) { activePlayer = p; },
      onLoaded: function (info) {
        self.duration = info.duration || self.duration;
        self._renderTimeline();
        self._checkPauseListDuration();
      }
    });
    this.player.setCaptionSize(this.captionSize);
    this.player.setData({ cues: this.cues, actions: this.actions, holds: this.activeHolds(), wpm: this.wpm });
    this._bindEvents();
    this._renderAll();

    this.unsubscribe = settings.subscribe(function (changed) {
      self._onSettingsChanged(changed);
    });
  }

  Workspace.prototype._buildDom = function (opts) {
    var self = this;
    var root = el('div', 'workspace');
    root.setAttribute('data-workspace', this.uid);

    var playerArea = el('div', 'ws-player-area');
    var modeArea = el('div', 'mode-area');
    var modeField = el('fieldset', 'mode-switch');
    modeField.appendChild(el('legend', '', 'Playback mode'));
    var modeOptions = el('div', 'mode-options');
    var modes = [
      { value: 'original', label: 'Original' },
      { value: 'every', label: 'Pause at every caption' },
      { value: 'eyesup', label: 'EyesUp' }
    ];
    this.modeRadios = {};
    modes.forEach(function (m, index) {
      var label = el('label', 'mode-option');
      var input = el('input');
      input.type = 'radio';
      input.name = 'mode-' + self.uid;
      input.value = m.value;
      input.checked = self.mode === m.value;
      input.addEventListener('change', function () {
        if (input.checked) self.setMode(m.value);
      });
      label.appendChild(input);
      label.appendChild(el('span', '', m.label));
      modeOptions.appendChild(label);
      self.modeRadios[m.value] = input;
    });
    modeField.appendChild(modeOptions);
    modeArea.appendChild(modeField);
    this.modeNote = el('p', 'mode-note', '');
    this.modeNote.id = 'mode-note-' + this.uid;
    modeArea.appendChild(this.modeNote);
    playerArea.appendChild(modeArea);
    this.playerMount = el('div', 'player-mount');
    playerArea.appendChild(this.playerMount);
    this.metaEl = el('div', 'ws-meta');
    this._renderMeta();
    playerArea.appendChild(this.metaEl);
    this.pauseWarningEl = el('div', 'pause-list-warning');
    this.pauseWarningEl.hidden = true;
    this.pauseWarningEl.setAttribute('role', 'status');
    playerArea.appendChild(this.pauseWarningEl);

    var transcriptWrap = el('div', 'transcript-wrap');
    this.transcriptDetails = el('details', 'transcript');
    this.transcriptSummary = el('summary', '', 'Transcript');
    this.transcriptList = el('ol', 'transcript-list');
    this.transcriptDetails.appendChild(this.transcriptSummary);
    this.transcriptDetails.appendChild(this.transcriptList);
    transcriptWrap.appendChild(this.transcriptDetails);
    playerArea.appendChild(transcriptWrap);
    root.appendChild(playerArea);

    var analysis = el('div', 'ws-analysis');
    this.statusEl = el('p', 'status-line');
    this.statusEl.setAttribute('role', 'status');
    this.statusEl.setAttribute('aria-live', 'polite');
    analysis.appendChild(this.statusEl);

    var toolbar = el('div', 'ws-toolbar');
    var settingsBox = el('div', 'settings');

    var wpmSetting = el('div', 'setting');
    var wpmLabel = el('label', '', 'Reading speed');
    wpmLabel.htmlFor = 'wpm-' + self.uid;
    this.wpmRange = el('input');
    this.wpmRange.type = 'range';
    this.wpmRange.id = 'wpm-' + self.uid;
    this.wpmRange.min = '100';
    this.wpmRange.max = '350';
    this.wpmRange.step = '5';
    this.wpmRange.value = String(this.wpm);
    this.wpmOut = el('output', '', this.wpm + ' wpm');
    this.wpmOut.htmlFor = this.wpmRange.id;
    this.measureBtn = el('button', 'button secondary small', 'Measure mine');
    this.measureBtn.type = 'button';
    wpmSetting.appendChild(wpmLabel);
    wpmSetting.appendChild(this.wpmRange);
    wpmSetting.appendChild(this.wpmOut);
    wpmSetting.appendChild(this.measureBtn);
    settingsBox.appendChild(wpmSetting);

    var capSetting = el('div', 'setting');
    var capLabel = el('label', '', 'Caption size');
    capLabel.htmlFor = 'cap-' + self.uid;
    this.capRange = el('input');
    this.capRange.type = 'range';
    this.capRange.id = 'cap-' + self.uid;
    this.capRange.min = '16';
    this.capRange.max = '42';
    this.capRange.step = '1';
    this.capRange.value = String(this.captionSize);
    this.capOut = el('output', '', this.captionSize + ' px');
    this.capOut.htmlFor = this.capRange.id;
    capSetting.appendChild(capLabel);
    capSetting.appendChild(this.capRange);
    capSetting.appendChild(this.capOut);
    settingsBox.appendChild(capSetting);

    this.resetBtn = el('button', 'button secondary small', 'Reset settings');
    this.resetBtn.type = 'button';
    settingsBox.appendChild(this.resetBtn);

    this.measurePanel = el('div', 'measure-panel');
    this.measurePanel.hidden = true;
    this.measurePassage = el('p', 'measure-passage', MEASURE_PASSAGE);
    var measureActions = el('div', 'measure-actions');
    this.measureStartBtn = el('button', 'button primary small', 'Start measuring');
    this.measureStartBtn.type = 'button';
    this.measureCloseBtn = el('button', 'button secondary small', 'Close');
    this.measureCloseBtn.type = 'button';
    measureActions.appendChild(this.measureStartBtn);
    measureActions.appendChild(this.measureCloseBtn);
    this.measureResult = el('p', 'measure-result', '');
    this.measurePanel.appendChild(this.measurePassage);
    this.measurePanel.appendChild(measureActions);
    this.measurePanel.appendChild(this.measureResult);
    settingsBox.appendChild(this.measurePanel);
    toolbar.appendChild(settingsBox);
    analysis.appendChild(toolbar);

    var tlFig = el('div', 'ws-timeline-figures');

    var timelineBox = el('section', 'timeline-box');
    var tlHeadingId = 'tl-heading-' + this.uid;
    var tlHeading = el('h3', 'ws-subheading', 'Timeline');
    tlHeading.id = tlHeadingId;
    timelineBox.setAttribute('aria-labelledby', tlHeadingId);
    timelineBox.style.marginTop = '0';
    var legend = el('ul', 'timeline-legend');
    function legendItem(cls, label) {
      var li = el('li');
      li.appendChild(el('span', 'swatch ' + cls));
      li.appendChild(document.createTextNode(label));
      return li;
    }
    legend.appendChild(legendItem('swatch-read', 'Reading time'));
    legend.appendChild(legendItem('swatch-rest', 'Rest of caption'));
    legend.appendChild(legendItem('swatch-hold', 'Clash or hold (hatched)'));
    legend.appendChild(legendItem('swatch-action', 'On-screen action'));
    timelineBox.appendChild(tlHeading);
    timelineBox.appendChild(legend);
    this.timelineRows = el('div', 'timeline-rows');
    this.timelineRows.setAttribute('role', 'img');
    timelineBox.appendChild(this.timelineRows);
    tlFig.appendChild(timelineBox);

    var figuresBox = el('section', 'figures-box');
    var figHeadingId = 'fig-heading-' + this.uid;
    var figHeading = el('h3', 'ws-subheading', 'Live figures');
    figHeading.id = figHeadingId;
    figuresBox.setAttribute('aria-labelledby', figHeadingId);
    figHeading.style.marginTop = '0';
    this.figuresCaption = el('caption', '', 'Modelled from the video and captions');
    var table = el('table', 'figures-table');
    table.appendChild(this.figuresCaption);
    var thead = el('thead');
    var headRow = el('tr');
    headRow.appendChild(el('th', '', 'Figure'));
    this.colHeads = {};
    ['Original', 'Pause at every caption', 'EyesUp'].forEach(function (label, i) {
      var th = el('th');
      th.scope = 'col';
      th.textContent = label;
      headRow.appendChild(th);
      self.colHeads[i] = th;
    });
    thead.appendChild(headRow);
    table.appendChild(thead);
    var tbody = el('tbody');
    this.figCells = {};
    var rows = [
      { key: 'conflict', label: 'Seconds looking in two places (modelled)' },
      { key: 'stops', label: 'Number of stops' },
      { key: 'added', label: 'Added time' },
      { key: 'readWait', label: 'Added time if you read only while paused' }
    ];
    rows.forEach(function (r) {
      var tr = el('tr');
      var th = el('th');
      th.scope = 'row';
      th.textContent = r.label;
      tr.appendChild(th);
      self.figCells[r.key] = [];
      for (var i = 0; i < 3; i += 1) {
        var td = el('td', '', '0');
        tr.appendChild(td);
        self.figCells[r.key].push(td);
      }
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    figuresBox.appendChild(figHeading);
    figuresBox.appendChild(table);
    this.computedSentence = el('p', 'figures-sentence', '');
    figuresBox.appendChild(this.computedSentence);
    this.baselineNote = el('p', 'baseline-note', '');
    figuresBox.appendChild(this.baselineNote);
    tlFig.appendChild(figuresBox);
    analysis.appendChild(tlFig);

    var teacherDetails = el('details', 'teacher-details');
    var teacherSummary = el('summary', '', 'For teachers: edit, save and export');
    teacherDetails.appendChild(teacherSummary);
    var teacherBody = el('div', 'teacher-body');
    teacherDetails.appendChild(teacherBody);

    var holdsSection = el('section');
    var holdsHeadingId = 'holds-heading-' + this.uid;
    var holdsHeading = el('h3', 'ws-subheading', 'Edit the holds');
    holdsHeading.id = holdsHeadingId;
    holdsSection.setAttribute('aria-labelledby', holdsHeadingId);
    holdsSection.appendChild(holdsHeading);
    holdsSection.appendChild(el('p', 'small', 'Automatic holds use the reading speed above. Change any hold, switch it off, or add one at the current time.'));
    this.holdsList = el('ul', 'holds-list');
    holdsSection.appendChild(this.holdsList);
    var holdsControls = el('div', 'holds-controls');
    this.addHoldBtn = el('button', 'button secondary small', 'Add a hold at the current time');
    this.addHoldBtn.type = 'button';
    this.autoBtn = el('button', 'button secondary small', 'Back to automatic');
    this.autoBtn.type = 'button';
    holdsControls.appendChild(this.addHoldBtn);
    holdsControls.appendChild(this.autoBtn);
    holdsSection.appendChild(holdsControls);
    teacherBody.appendChild(holdsSection);

    var downloads = el('section', 'downloads');
    downloads.appendChild(el('h3', '', 'Save and reuse'));
    downloads.appendChild(el('p', 'small', 'Save the pause list as JSON to reuse it later or share it with a student. Opening a pause list with the same video skips the analysis.'));
    var dRow = el('div', 'downloads-row');
    this.saveListBtn = el('button', 'button secondary', 'Save the pause list');
    this.saveListBtn.type = 'button';
    var openWrap = el('label', 'file-button-wrap button secondary');
    openWrap.appendChild(document.createTextNode('Open a pause list'));
    this.openListInput = el('input');
    this.openListInput.type = 'file';
    this.openListInput.accept = '.json,application/json';
    this.openListInput.setAttribute('aria-label', 'Open a pause list JSON file');
    openWrap.appendChild(this.openListInput);
    this.captionsBtn = el('button', 'button secondary', 'Download re-timed captions');
    this.captionsBtn.type = 'button';
    this.recordBtn = el('button', 'button secondary', 'Make a re-timed copy');
    this.recordBtn.type = 'button';
    dRow.appendChild(this.saveListBtn);
    dRow.appendChild(openWrap);
    dRow.appendChild(this.captionsBtn);
    dRow.appendChild(this.recordBtn);
    downloads.appendChild(dRow);
    this.recordNote = el('p', 'small', 'Making a re-timed copy plays the whole video and its holds in real time. Keep this tab open until it finishes. The sound is captured silently, with silence during holds.');
    downloads.appendChild(this.recordNote);
    this.unsupportedNote = el('p', 'small', 'This browser cannot make a re-timed video (it needs MediaRecorder and canvas capture). You can still download the pause list and the re-timed captions.');
    this.unsupportedNote.hidden = true;
    downloads.appendChild(this.unsupportedNote);
    this.recordPanel = el('div', 'record-panel');
    this.recordPanel.hidden = true;
    this.recordText = el('p', '', '');
    this.recordCancelBtn = el('button', 'button danger small', 'Cancel recording');
    this.recordCancelBtn.type = 'button';
    this.recordPanel.appendChild(this.recordText);
    this.recordPanel.appendChild(this.recordCancelBtn);
    downloads.appendChild(this.recordPanel);
    this.downloadError = el('p', 'field-error');
    this.downloadError.hidden = true;
    this.downloadError.setAttribute('role', 'alert');
    downloads.appendChild(this.downloadError);
    this.promptHost = el('div', '');
    downloads.appendChild(this.promptHost);
    teacherBody.appendChild(downloads);
    analysis.appendChild(teacherDetails);

    var keys = el('p', 'small', 'Keyboard shortcuts: Space play or pause (continue during a hold), Left and Right back or forward 5 seconds, P and N previous or next caption, M mute, F full screen. Shortcuts do not fire while you type in a field.');
    analysis.appendChild(keys);

    root.appendChild(analysis);
    this.mount.appendChild(root);
    this.root = root;
  };

  Workspace.prototype._renderMeta = function () {
    clear(this.metaEl);
    var src = this.source;
    var p = el('p');
    if (src.kind === 'remote' && src.meta) {
      p.appendChild(document.createTextNode('From Wikimedia Commons: '));
      p.appendChild(el('strong', '', src.meta.title));
      p.appendChild(document.createTextNode('. Creator: ' + (src.meta.creator || 'not listed') + '. Licence: ' + (src.meta.licence || 'CC BY-SA 4.0') + '. '));
      if (src.meta.pageUrl) {
        var link = el('a', '', 'Open the Commons page');
        link.href = src.meta.pageUrl;
        link.target = '_blank';
        link.rel = 'noopener';
        p.appendChild(link);
        p.appendChild(document.createTextNode('.'));
      }
    } else if (src.kind === 'custom') {
      p.textContent = 'Your video: ' + src.fileName + '. Analysed in this browser; nothing was uploaded.';
    } else if (src.kind === 'pause-list') {
      p.textContent = 'Your video: ' + src.fileName + '. Captions and holds came from a pause list, so the analysis was skipped.';
    } else {
      p.textContent = 'Balance equation lesson: solving a linear equation on a balance. Footage made for EyesUp. No audio.';
    }
    this.metaEl.appendChild(p);
  };

  Workspace.prototype._bindEvents = function () {
    var self = this;
    this.wpmRange.addEventListener('input', function () {
      settings.setWpm(self.wpmRange.value);
    });
    this.capRange.addEventListener('input', function () {
      settings.setCaptionSize(self.capRange.value);
    });
    this.resetBtn.addEventListener('click', function () {
      settings.reset();
      self.announce('Settings reset to ' + DEFAULTS.wpm + ' words a minute, caption size ' + DEFAULTS.captionSize + ' pixels, and EyesUp mode.');
    });
    this.measureBtn.addEventListener('click', function () {
      self.measurePanel.hidden = false;
      self.measure.phase = 'idle';
      self.measureStartBtn.textContent = 'Start measuring';
      self.measureResult.textContent = '';
      self.measureStartBtn.focus();
    });
    this.measureCloseBtn.addEventListener('click', function () {
      self.measurePanel.hidden = true;
      self.measure.phase = 'idle';
    });
    this.measureStartBtn.addEventListener('click', function () {
      if (self.measure.phase !== 'measuring') {
        self.measure.phase = 'measuring';
        self.measure.start = performance.now();
        self.measureStartBtn.textContent = 'Done, stop the timer';
        self.measureResult.textContent = 'Reading. Press the button when you finish the passage.';
        return;
      }
      var elapsed = Math.max(0.05, (performance.now() - self.measure.start) / 1000);
      var words = MEASURE_PASSAGE.trim().split(/\s+/).length;
      var raw = Math.round((words / elapsed) * 60);
      var clamped = clamp(raw, 100, 350);
      self.measure.phase = 'idle';
      self.measureStartBtn.textContent = 'Measure again';
      settings.setWpm(clamped);
      var text = 'That is ' + raw + ' words a minute. Reading speed set to ' + clamped + ' words a minute.';
      if (raw !== clamped) text += ' The slider runs from 100 to 350 words a minute, so it was clamped.';
      self.measureResult.textContent = text;
      self.announce(text);
    });

    this.addHoldBtn.addEventListener('click', function () { self._addHoldAtCurrentTime(); });
    this.autoBtn.addEventListener('click', function () {
      if (!self.holdsManual) {
        self.announce('Holds are already automatic.');
        return;
      }
      self.holdsManual = null;
      self._afterHoldsChange();
      self.announce('Holds reset to automatic.');
    });
    this.saveListBtn.addEventListener('click', function () { self._savePauseList(); });
    this.openListInput.addEventListener('change', function () {
      var file = self.openListInput.files && self.openListInput.files[0];
      self.openListInput.value = '';
      if (file) openPauseListFromFile(self, file);
    });
    this.captionsBtn.addEventListener('click', function () { self._downloadRetimedCaptions(); });
    this.recordBtn.addEventListener('click', function () { self._startRecording(); });
    this.recordCancelBtn.addEventListener('click', function () {
      if (self.recording && self.recording.token) {
        self.recording.token.cancel();
        self.recordText.textContent = 'Cancelling recording.';
      }
    });
    if (!Recorder || !Recorder.isSupported()) {
      this.recordBtn.hidden = true;
      this.recordNote.hidden = true;
      this.unsupportedNote.hidden = false;
    }
  };

  Workspace.prototype.load = function () {
    var self = this;
    return this.player.load(this.source.playbackUrl, { crossOrigin: this.source.crossOrigin || null })
      .then(function (info) {
        if (info && Number.isFinite(info.duration)) self.duration = info.duration;
        self._renderTimeline();
        self._checkPauseListDuration();
        return info;
      });
  };

  Workspace.prototype._checkPauseListDuration = function () {
    if (!this.source.pauseListDuration || !this.duration) return;
    if (Math.abs(this.duration - this.source.pauseListDuration) > 0.75) {
      var listName = this.source.pauseListFileName || this.source.fileName;
      var text = 'Warning: this pause list was made for a ' + fmt1(this.source.pauseListDuration) + ' video called ' + listName +
        ', but this video is ' + fmt1(this.duration) + (listName !== this.source.fileName ? ' (' + this.source.fileName + ')' : '') +
        '. The hold times may not line up.';
      this.pauseWarningEl.textContent = text;
      this.pauseWarningEl.hidden = false;
      this.announce(text);
    } else {
      this.pauseWarningEl.hidden = true;
      this.pauseWarningEl.textContent = '';
    }
  };

  Workspace.prototype.setMode = function (mode, silent) {
    this.mode = mode;
    if (this.modeRadios[mode]) this.modeRadios[mode].checked = true;
    settings.setModeValue(mode);
    this.player.setMode(mode, silent);
    this._updateActiveColumn();
    if (silent) {
      this._renderAll();
    }
  };

  Workspace.prototype._onSettingsChanged = function (changed) {
    var self = this;
    if (changed.reset) {
      var s = settings.get();
      this.wpm = s.wpm;
      this.captionSize = s.captionSize;
      this.mode = s.mode;
      this.wpmRange.value = String(this.wpm);
      this.wpmOut.textContent = this.wpm + ' wpm';
      this.capRange.value = String(this.captionSize);
      this.capOut.textContent = this.captionSize + ' px';
      if (this.modeRadios[this.mode]) this.modeRadios[this.mode].checked = true;
      this.player.setMode(this.mode, true);
      this.player.setWpm(this.wpm);
      this.player.setCaptionSize(this.captionSize);
      this._updateAutoHolds();
      this._syncPlayerData();
      this._renderAll();
      return;
    }
    if (changed.wpm !== undefined && changed.wpm !== this.wpm) {
      this.wpm = changed.wpm;
      this.wpmRange.value = String(this.wpm);
      this.wpmOut.textContent = this.wpm + ' wpm';
      this._updateAutoHolds();
      this.player.setWpm(this.wpm);
      this._syncPlayerData();
      this._renderAll();
    }
    if (changed.captionSize !== undefined && changed.captionSize !== this.captionSize) {
      this.captionSize = changed.captionSize;
      this.capRange.value = String(this.captionSize);
      this.capOut.textContent = this.captionSize + ' px';
      this.player.setCaptionSize(this.captionSize);
    }
    void self;
  };

  Workspace.prototype._updateAutoHolds = function () {
    var planned = E.planHolds(this.cues, this.actions, this.wpm) || [];
    this.autoHolds = planned.map(function (h, i) {
      return {
        id: 'auto-' + i,
        at: Number(h.at),
        seconds: Number(h.seconds),
        reason: h.reason || '',
        cueIndex: (typeof h.cueIndex === 'number' ? h.cueIndex : null),
        actionIndex: h.actionIndex,
        box: h.box || null,
        caption: '',
        enabled: true
      };
    });
  };

  Workspace.prototype.currentHolds = function () {
    return this.holdsManual !== null ? this.holdsManual : this.autoHolds;
  };

  Workspace.prototype.activeHolds = function () {
    return this.currentHolds().filter(function (h) {
      return h && h.enabled !== false && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.seconds)) && Number(h.seconds) > 0;
    });
  };

  Workspace.prototype._syncPlayerData = function () {
    this.player.setData({
      cues: this.cues,
      actions: this.actions,
      holds: this.activeHolds(),
      wpm: this.wpm
    });
  };

  Workspace.prototype._afterHoldsChange = function () {
    this._syncPlayerData();
    this._renderAll();
  };

  Workspace.prototype._ensureManual = function () {
    if (this.holdsManual === null) {
      this.holdsManual = this.autoHolds.map(function (h) {
        return {
          id: h.id,
          at: h.at,
          seconds: h.seconds,
          reason: h.reason,
          cueIndex: h.cueIndex,
          actionIndex: h.actionIndex,
          box: h.box ? { x: h.box.x, y: h.box.y, w: h.box.w, h: h.box.h } : null,
          caption: '',
          enabled: true
        };
      });
    } else {
      this.holdsManual = this.holdsManual.map(function (h) {
        return Object.assign({}, h);
      });
    }
  };

  Workspace.prototype._addHoldAtCurrentTime = function () {
    this._ensureManual();
    var t = this.player ? (this.player.video.currentTime || 0) : 0;
    var at = Math.max(0, Math.round(t * 10) / 10);
    if (this.duration) at = Math.min(at, this.duration);
    var activeCue = this.player.getActiveCue();
    var cueIndex = activeCue ? activeCue.index : null;
    var actionIndex = null;
    var box = null;
    for (var i = 0; i < this.actions.length; i += 1) {
      var a = this.actions[i];
      if (a.end > at - 0.01 && a.start <= at + 0.6) {
        actionIndex = i;
        box = a.box || null;
        break;
      }
    }
    var hold = {
      id: 'manual-' + Date.now() + '-' + Math.round(Math.random() * 10000),
      at: at,
      seconds: 1.0,
      reason: 'added by you',
      cueIndex: cueIndex,
      actionIndex: actionIndex,
      box: box,
      caption: activeCue ? activeCue.cue.text : '',
      enabled: true
    };
    this.holdsManual.push(hold);
    this.holdsManual.sort(function (a, b) { return a.at - b.at; });
    this._afterHoldsChange();
    this.announce('Hold added at ' + fmtHoldTime(at) + ' for 1.0 s.');
  };

  Workspace.prototype._adjustHold = function (index, delta) {
    this._ensureManual();
    var h = this.holdsManual[index];
    if (!h) return;
    h.seconds = Math.max(0.1, Math.round((h.seconds + delta) * 10) / 10);
    this._afterHoldsChange();
    this.announce('Hold at ' + fmtHoldTime(h.at) + ' is now ' + h.seconds.toFixed(1) + ' seconds.');
  };

  Workspace.prototype._toggleHold = function (index) {
    this._ensureManual();
    var h = this.holdsManual[index];
    if (!h) return;
    h.enabled = h.enabled === false;
    this._afterHoldsChange();
    this.announce('Hold at ' + fmtHoldTime(h.at) + ' turned ' + (h.enabled ? 'on' : 'off') + '.');
  };

  Workspace.prototype._renderAll = function () {
    this._renderTranscript();
    this._renderTimeline();
    this._renderFigures();
    this._renderHoldsList();
    this._updateActiveColumn();
  };

  Workspace.prototype._renderTranscript = function () {
    clear(this.transcriptList);
    this.transcriptSummary.textContent = 'Transcript' + (this.source.name ? ': ' + this.source.name : '');
    this.cues.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'transcript-time', fmtTime(c.start) + ' to ' + fmtTime(c.end)));
      li.appendChild(el('span', '', c.text));
      this.transcriptList.appendChild(li);
    }, this);
  };

  Workspace.prototype._computeFigures = function () {
    var cues = this.cues, actions = this.actions, wpm = this.wpm;
    var orig = E.conflictSeconds(cues, actions, wpm);
    var baseline = E.everyCaptionBaseline(cues, actions, wpm);
    var reads = readDuringPause(baseline, cues, wpm);
    var sim = E.simulate(cues, actions, this.activeHolds(), wpm);
    return {
      original: { conflict: orig, stops: 0, added: 0 },
      every: { conflict: baseline.conflictSeconds, stops: baseline.stops, added: baseline.addedSeconds, readDuringPause: reads },
      eyesup: { conflict: sim.conflictSeconds, stops: sim.stops, added: sim.addedSeconds }
    };
  };

  Workspace.prototype._renderFigures = function () {
    var f = this._computeFigures();
    this.figuresCaption.textContent = 'Modelled at ' + this.wpm + ' words a minute from the video and captions';
    var vals = {
      conflict: [fmt1(f.original.conflict), fmt1(f.every.conflict), fmt1(f.eyesup.conflict)],
      stops: [String(f.original.stops), String(f.every.stops), String(f.eyesup.stops)],
      added: [fmt1(f.original.added), fmt1(f.every.added), fmt1(f.eyesup.added)],
      readWait: ['No pauses', fmt1(f.every.readDuringPause), fmt1(f.eyesup.added)]
    };
    var keys = ['conflict', 'stops', 'added', 'readWait'];
    for (var k = 0; k < keys.length; k += 1) {
      var cells = this.figCells[keys[k]];
      for (var i = 0; i < 3; i += 1) cells[i].textContent = vals[keys[k]][i];
    }
    var readNum = (Math.round(f.every.readDuringPause * 10) / 10).toFixed(1);
    var stops = f.eyesup.stops;
    var added = Math.round(f.eyesup.added * 10) / 10;
    this.computedSentence.textContent = 'EyesUp stops ' + stops + ' ' + (stops === 1 ? 'time' : 'times') + ' instead of ' + f.every.stops +
      ', each time before the action, and adds ' + added + ' ' + (added === 1 ? 'second' : 'seconds') + '.';
    this.baselineNote.textContent = 'For "Pause at every caption": If you wait and read during each pause, you avoid the clash but add ' +
      readNum + ' seconds, and you read each instruction after its action has happened. That is a different figure from the modelled clash above (' +
      fmt1(f.every.conflict) + '), which assumes you read while the picture plays.';
  };

  Workspace.prototype._updateModeNote = function () {
    if (!this.modeNote) return;
    var notes = {
      original: 'Original plays the clip with captions as recorded. Nothing pauses.',
      every: 'Pause at every caption stops when each caption ends for any reading time still missing. The action has already played by then.',
      eyesup: 'EyesUp stops just before a picture change that clashes with a caption, lets you read, then plays the action.'
    };
    this.modeNote.textContent = notes[this.mode] || notes.eyesup;
    this.modeNote.setAttribute('data-mode', this.mode);
  };

  Workspace.prototype._updateActiveColumn = function () {
    this._updateModeNote();
    var idx = this.mode === 'original' ? 0 : this.mode === 'every' ? 1 : 2;
    var keys = ['conflict', 'stops', 'added', 'readWait'];
    for (var c = 0; c < 3; c += 1) {
      if (this.colHeads[c]) this.colHeads[c].classList.toggle('is-active-col', c === idx);
    }
    for (var k = 0; k < keys.length; k += 1) {
      var cells = this.figCells[keys[k]];
      for (var i = 0; i < 3; i += 1) cells[i].classList.toggle('is-active-col', i === idx);
    }
  };

  Workspace.prototype._renderTimeline = function () {
    clear(this.timelineRows);
    var duration = this.duration;
    if (!duration) {
      duration = 0;
      this.cues.forEach(function (c) { duration = Math.max(duration, c.end); });
      this.actions.forEach(function (a) { duration = Math.max(duration, a.end); });
      this.currentHolds().forEach(function (h) { duration = Math.max(duration, h.at + 1); });
    }
    if (!(duration > 0)) duration = 1;
    var self = this;

    var clashCount = 0;
    var captionRow = el('div', 'tl-row');
    captionRow.appendChild(el('div', 'tl-label', 'Captions'));
    var capTrack = el('div', 'tl-track');
    this.cues.forEach(function (c, ci) {
      var start = Number(c.start), end = Number(c.end);
      if (!(end > start)) return;
      var leftPct = clamp(start / duration * 100, 0, 100);
      var widthPct = clamp((end - start) / duration * 100, 0.2, 100 - leftPct);
      var bar = el('div', 'tl-bar tl-caption');
      bar.style.left = leftPct + '%';
      bar.style.width = widthPct + '%';
      bar.title = 'Caption ' + (ci + 1) + ': ' + fmtHoldTime(start) + ' to ' + fmtHoldTime(end);
      var read = E.readingSeconds(c.text, self.wpm);
      var readEnd = Math.min(start + read, end);
      var readPct = clamp((readEnd - start) / (end - start) * 100, 0, 100);
      var readBar = el('div', 'tl-read');
      readBar.style.width = readPct + '%';
      bar.appendChild(readBar);
      self.actions.forEach(function (a, ai) {
        var ovStart = Math.max(start, a.start);
        var ovEnd = Math.min(readEnd, a.end);
        if (ovEnd - ovStart > 0.01) {
          clashCount += 1;
          var clash = el('div', 'tl-clash');
          clash.style.left = ((ovStart - start) / (end - start) * 100) + '%';
          clash.style.width = Math.max(0.5, (ovEnd - ovStart) / (end - start) * 100) + '%';
          clash.title = 'Clash: reading caption ' + (ci + 1) + ' overlaps action ' + (ai + 1) + ' from ' + fmtHoldTime(ovStart) + ' to ' + fmtHoldTime(ovEnd);
          bar.appendChild(clash);
        }
      });
      capTrack.appendChild(bar);
    });
    captionRow.appendChild(capTrack);
    this.timelineRows.appendChild(captionRow);

    var actionRow = el('div', 'tl-row');
    actionRow.appendChild(el('div', 'tl-label', 'On-screen action'));
    var actTrack = el('div', 'tl-track');
    this.actions.forEach(function (a, ai) {
      var start = Number(a.start), end = Number(a.end);
      if (!(end > start)) return;
      var leftPct = clamp(start / duration * 100, 0, 100);
      var widthPct = clamp((end - start) / duration * 100, 0.2, 100 - leftPct);
      var bar = el('div', 'tl-bar tl-action');
      bar.style.left = leftPct + '%';
      bar.style.width = widthPct + '%';
      bar.title = 'On-screen action ' + (ai + 1) + ': ' + fmtHoldTime(start) + ' to ' + fmtHoldTime(end);
      actTrack.appendChild(bar);
    });
    actionRow.appendChild(actTrack);
    this.timelineRows.appendChild(actionRow);

    var holdRow = el('div', 'tl-row');
    holdRow.appendChild(el('div', 'tl-label', 'Holds'));
    var holdTrack = el('div', 'tl-track');
    var holds = this.currentHolds();
    holds.forEach(function (h, hi) {
      var at = Number(h.at), sec = Number(h.seconds);
      if (!Number.isFinite(at) || !Number.isFinite(sec)) return;
      var widthPct = clamp(sec / duration * 100, 2, 100);
      var leftPct = clamp(at / duration * 100, 0, Math.max(0, 100 - widthPct));
      var bar = el('div', 'tl-bar tl-hold' + (h.enabled === false ? ' is-off' : ''));
      bar.setAttribute('role', 'img');
      bar.setAttribute('aria-label', (h.enabled === false ? 'Hold off' : 'Hold') + ' at ' + fmtHoldTime(at) + ' for ' + fmt1(sec) + ': ' + (h.reason || 'hold'));
      bar.style.left = leftPct + '%';
      bar.style.width = widthPct + '%';
      bar.title = (h.enabled === false ? 'Hold off' : 'Hold') + ' at ' + fmtHoldTime(at) + ' for ' + fmt1(sec) + ': ' + (h.reason || 'hold');
      holdTrack.appendChild(bar);
    });
    holdRow.appendChild(holdTrack);
    this.timelineRows.appendChild(holdRow);

    var axisRow = el('div', 'tl-row tl-axis');
    axisRow.setAttribute('aria-hidden', 'true');
    axisRow.appendChild(el('div', 'tl-label', ''));
    var axis = el('div', 'tl-axis-track');
    [0, 0.25, 0.5, 0.75, 1].forEach(function (frac) {
      var tick = el('span', 'tl-tick', fmtTime(duration * frac));
      tick.style.left = (frac * 100) + '%';
      axis.appendChild(tick);
    });
    axisRow.appendChild(axis);
    this.timelineRows.appendChild(axisRow);

    this.timelineRows.setAttribute('aria-label', 'Timeline: ' + this.cues.length + ' captions, ' +
      this.actions.length + ' on-screen actions, ' + holds.length + ' holds, and ' + clashCount + ' caption-action clashes. ' +
      'Holds are listed under For teachers: edit, save and export.');
  };

  function reasonLabel(reason) {
    if (reason === 'action begins') return 'action begins';
    if (reason === 'action already under way') return 'action already under way';
    if (reason === 'caption too short') return 'caption too short';
    if (reason === 'added by you') return 'added by you';
    if (reason === 'from pause list') return 'from pause list';
    return reason || 'hold';
  }

  Workspace.prototype._renderHoldsList = function () {
    clear(this.holdsList);
    var holds = this.currentHolds();
    if (!holds.length) {
      this.holdsList.appendChild(el('li', 'hold-empty', 'No holds are planned at this reading speed.'));
    }
    var self = this;
    holds.forEach(function (h, i) {
      var li = el('li', 'hold-item' + (h.enabled === false ? ' is-off' : ''));
      var head = el('div', 'hold-item-head');
      head.appendChild(el('span', 'hold-time', fmtHoldTime(h.at) + ' · ' + fmt1(h.seconds)));
      head.appendChild(el('span', 'hold-reason-tag', reasonLabel(h.reason)));
      if (h.enabled === false) head.appendChild(el('span', 'small', 'turned off'));
      li.appendChild(head);
      var cueText = (h.cueIndex !== null && h.cueIndex !== undefined && self.cues[h.cueIndex]) ? self.cues[h.cueIndex].text : (h.caption || '');
      if (cueText) li.appendChild(el('p', 'hold-item-caption', cueText));
      var actions = el('div', 'hold-item-actions');
      var jump = el('button', 'button secondary small', 'Jump');
      jump.type = 'button';
      jump.setAttribute('aria-label', 'Jump to hold at ' + fmtHoldTime(h.at));
      jump.addEventListener('click', function () {
        var target = h.at;
        if (self.duration) target = Math.min(target, Math.max(0, self.duration - 0.001));
        self.player.seekTo(target);
        self.announce('Jumped to ' + fmtHoldTime(target) + '.');
      });
      var shorter = el('button', 'button secondary small', 'Shorter by 0.5 s');
      shorter.type = 'button';
      shorter.setAttribute('aria-label', 'Make hold at ' + fmtHoldTime(h.at) + ' 0.5 seconds shorter');
      shorter.addEventListener('click', function () { self._adjustHold(i, -0.5); });
      var longer = el('button', 'button secondary small', 'Longer by 0.5 s');
      longer.type = 'button';
      longer.setAttribute('aria-label', 'Make hold at ' + fmtHoldTime(h.at) + ' 0.5 seconds longer');
      longer.addEventListener('click', function () { self._adjustHold(i, 0.5); });
      var toggle = el('button', 'button secondary small', h.enabled === false ? 'Turn on' : 'Turn off');
      toggle.type = 'button';
      toggle.setAttribute('aria-label', (h.enabled === false ? 'Turn on' : 'Turn off') + ' hold at ' + fmtHoldTime(h.at));
      toggle.addEventListener('click', function () { self._toggleHold(i); });
      actions.appendChild(jump);
      actions.appendChild(shorter);
      actions.appendChild(longer);
      actions.appendChild(toggle);
      li.appendChild(actions);
      self.holdsList.appendChild(li);
    });
    this.autoBtn.disabled = this.holdsManual === null;
  };

  Workspace.prototype.announce = function (text) {
    if (!text) return;
    var now = performance.now();
    if (text === this.lastStatus && now - this.lastStatusAt < 1200) return;
    this.lastStatus = text;
    this.lastStatusAt = now;
    this.statusEl.textContent = text;
  };

  Workspace.prototype._showDownloadError = function (message) {
    this.downloadError.textContent = message;
    this.downloadError.hidden = !message;
  };

  /* ---------- Pause list save / open ---------- */

  Workspace.prototype._savePauseList = function () {
    var self = this;
    var active = this.activeHolds();
    var holds = active.map(function (h) {
      var cue = (h.cueIndex !== null && h.cueIndex !== undefined) ? self.cues[h.cueIndex] : null;
      return {
        at: roundTo(Number(h.at), 3),
        seconds: roundTo(Number(h.seconds), 3),
        reason: h.reason || 'hold',
        cueIndex: h.cueIndex === undefined ? null : h.cueIndex,
        actionIndex: h.actionIndex === undefined ? null : h.actionIndex,
        box: h.box ? { x: roundTo(h.box.x, 4), y: roundTo(h.box.y, 4), w: roundTo(h.box.w, 4), h: roundTo(h.box.h, 4) } : null,
        caption: cue ? cue.text : (h.caption || '')
      };
    });
    var payload = {
      format: 'eyesup-pause-list',
      version: 1,
      video: {
        fileName: this.source.fileName || basename(this.source.playbackUrl || 'video'),
        duration: roundTo(Number(this.duration || this.source.duration || 0), 3)
      },
      wpm: this.wpm,
      cues: this.cues.map(function (c) {
        return { id: c.id === undefined ? null : c.id, start: roundTo(c.start, 3), end: roundTo(c.end, 3), text: c.text };
      }),
      actions: this.actions.map(function (a) {
        return {
          start: roundTo(a.start, 3),
          end: roundTo(a.end, 3),
          box: a.box ? { x: roundTo(a.box.x, 4), y: roundTo(a.box.y, 4), w: roundTo(a.box.w, 4), h: roundTo(a.box.h, 4) } : null
        };
      }),
      holds: holds
    };
    var blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    var name = baseNameWithoutExt(this.source.fileName || 'video') + '-pause-list.json';
    downloadBlob(blob, name);
    this._showDownloadError('');
    this.announce('Pause list saved as ' + name + '.');
  };

  Workspace.prototype.applyPauseList = function (list) {
    var self = this;
    if (list.wpm !== this.wpm) {
      settings.setWpm(list.wpm);
    }
    this.wpm = list.wpm;
    this.cues = list.cues.map(function (c) { return { id: c.id, start: c.start, end: c.end, text: c.text }; });
    if (list.hasActions) {
      this.actions = list.actions.map(function (a) { return { start: a.start, end: a.end, box: a.box || null }; });
    }
    this.holdsManual = list.holds.map(function (h, i) {
      return {
        id: 'pl-' + i,
        at: h.at,
        seconds: h.seconds,
        reason: h.reason || 'from pause list',
        cueIndex: h.cueIndex,
        actionIndex: h.actionIndex,
        box: h.box || null,
        caption: h.caption || '',
        enabled: true
      };
    });
    this.source.pauseListDuration = list.duration;
    this.source.pauseListFileName = list.fileName;
    this._updateAutoHolds();
    this.mode = 'eyesup';
    if (this.modeRadios.eyesup) this.modeRadios.eyesup.checked = true;
    settings.setModeValue('eyesup');
    this.player.setMode('eyesup', true);
    this._syncPlayerData();
    this._renderAll();
    this._checkPauseListDuration();
    var mismatch = this.duration && Math.abs(this.duration - list.duration) > 0.75;
    this._showDownloadError('');
    this.announce('Pause list loaded for ' + list.fileName + '. Analysis skipped.' + (mismatch ? ' Warning: the duration does not match this video.' : ''));
    void self;
  };

  Workspace.prototype.showPausePrompt = function (list) {
    var self = this;
    if (this.pausePrompt) {
      if (this.pausePrompt.parentNode) this.pausePrompt.parentNode.removeChild(this.pausePrompt);
      this.pausePrompt = null;
    }
    var box = el('div', 'analysis-panel pause-prompt');
    box.appendChild(el('p', '', 'This pause list is for "' + list.fileName + '" (' + fmt1(list.duration) + '). Choose that video file to open it with the captions and holds already prepared.'));
    var row = el('div', 'downloads-row');
    var wrap = el('label', 'file-button-wrap button primary');
    wrap.appendChild(document.createTextNode('Choose the video file'));
    var input = el('input');
    input.type = 'file';
    input.accept = 'video/*,.webm,.mp4,.m4v,.mov,.ogv';
    input.setAttribute('aria-label', 'Choose the video file for the pause list');
    wrap.appendChild(input);
    var cancel = el('button', 'button secondary', 'Cancel');
    cancel.type = 'button';
    cancel.addEventListener('click', function () {
      if (box.parentNode) box.parentNode.removeChild(box);
      self.pausePrompt = null;
      self.announce('Opening the pause list cancelled.');
    });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      if (box.parentNode) box.parentNode.removeChild(box);
      self.pausePrompt = null;
      openPauseListWithVideo(self, file, list);
    });
    row.appendChild(wrap);
    row.appendChild(cancel);
    box.appendChild(row);
    this.promptHost.appendChild(box);
    this.pausePrompt = box;
    input.focus();
  };

  /* ---------- Downloads ---------- */

  Workspace.prototype._downloadRetimedCaptions = function () {
    try {
      var active = this.activeHolds();
      var shifted = retimeCaptions(this.cues, active);
      var vtt = formatVtt(shifted);
      var blob = new Blob([vtt], { type: 'text/vtt;charset=utf-8' });
      var name = baseNameWithoutExt(this.source.fileName || 'video') + '-retimed.vtt';
      downloadBlob(blob, name);
      this._showDownloadError('');
      this.announce('Re-timed captions saved as ' + name + '.');
    } catch (err) {
      this._showDownloadError('Could not make the re-timed captions: ' + err.message);
    }
  };

  Workspace.prototype._startRecording = function () {
    var self = this;
    if (this.recording) return;
    if (!Recorder || !Recorder.isSupported()) return;
    this._showDownloadError('');
    this.player.pause();
    var token = { cancelled: false, cancel: function () { this.cancelled = true; } };
    var AC = window.AudioContext || window.webkitAudioContext;
    var audioCtx = null;
    if (AC) {
      try {
        audioCtx = new AC();
        if (audioCtx.state === 'suspended' && audioCtx.resume) {
          var rp = audioCtx.resume();
          if (rp && rp.catch) rp.catch(function () {});
        }
      } catch (err) { audioCtx = null; }
    }
    this.recording = { token: token, audioCtx: audioCtx };
    this.recordBtn.disabled = true;
    this.recordPanel.hidden = false;
    this.recordText.textContent = 'Recording. Keep this tab open.';
    this.announce('Making a re-timed copy. Keep this tab open.');

    var base = baseNameWithoutExt(this.source.fileName || 'video');
    Recorder.recordRetimed({
      src: this.source.playbackUrl,
      crossOrigin: this.source.crossOrigin || null,
      cues: this.cues,
      holds: this.activeHolds(),
      wpm: this.wpm,
      duration: this.duration || this.source.duration || 0,
      audioContext: audioCtx,
      token: token,
      onProgress: function (info) {
        if (!self.recording) return;
        var remaining = Math.max(0, Math.ceil(info.remaining || 0));
        self.recordText.textContent = 'Recording' + (info.holding ? ' (paused so you can read)' : '') +
          '. About ' + fmtTime(remaining) + ' left. Keep this tab open.';
      }
    }).then(function (blob) {
      var ext = blob.type && /mp4/.test(blob.type) ? 'mp4' : 'webm';
      var name = base + '-retimed.' + ext;
      downloadBlob(blob, name);
      self.recordPanel.hidden = true;
      self.recordBtn.disabled = false;
      self.recording = null;
      closeAudio(audioCtx);
      self.announce('Re-timed copy saved as ' + name + '.');
    }).catch(function (err) {
      self.recordPanel.hidden = true;
      self.recordBtn.disabled = false;
      self.recording = null;
      closeAudio(audioCtx);
      if (isAbort(err)) {
        self.announce('Recording cancelled.');
      } else {
        self._showDownloadError(err.message || 'Recording failed.');
        self.announce(err.message || 'Recording failed.');
      }
    });
  };

  function closeAudio(ctx) {
    if (!ctx) return;
    try {
      var p = ctx.close();
      if (p && p.catch) p.catch(function () {});
    } catch (err) { /* ignore */ }
  }

  Workspace.prototype.destroy = function () {
    if (this.recording && this.recording.token) this.recording.token.cancel();
    if (this.recording && this.recording.audioCtx) closeAudio(this.recording.audioCtx);
    if (this.unsubscribe) this.unsubscribe();
    if (this.player) {
      if (activePlayer === this.player) activePlayer = null;
      this.player.destroy();
    }
    if (this.source && this.source.objectUrl) {
      try { URL.revokeObjectURL(this.source.objectUrl); } catch (err) { /* ignore */ }
    }
    if (this.root && this.root.parentNode) this.root.parentNode.removeChild(this.root);
  };

  /* ------------------------------------------------------------------ */
  /* Pause list opening                                                  */
  /* ------------------------------------------------------------------ */

  function namesMatch(a, b) {
    if (!a || !b) return false;
    return basename(a).toLowerCase() === basename(b).toLowerCase();
  }

  function openPauseListFromFile(originWorkspace, file) {
    if (!/\.json$/i.test(file.name) && file.type !== 'application/json') {
      originWorkspace._showDownloadError('That file is not a JSON pause list. Choose the .json file saved by EyesUp.');
      return;
    }
    file.text().then(function (text) {
      var data;
      try {
        data = JSON.parse(text);
      } catch (err) {
        originWorkspace._showDownloadError('That file is not valid JSON, so it is not a valid pause list.');
        return;
      }
      var result = validatePauseList(data);
      if (!result.ok) {
        originWorkspace._showDownloadError('This pause list cannot be opened: ' + result.error);
        originWorkspace.announce('Pause list not opened. ' + result.error);
        return;
      }
      originWorkspace._showDownloadError('');
      var list = result.list;
      var workspaces = [];
      if (lessonWorkspace) workspaces.push(lessonWorkspace);
      if (ownWorkspace) workspaces.push(ownWorkspace);
      var match = null;
      for (var i = 0; i < workspaces.length; i += 1) {
        var ws = workspaces[i];
        if (namesMatch(ws.source.fileName, list.fileName)) {
          match = ws;
          break;
        }
      }
      if (match) {
        match.applyPauseList(list);
        if (match !== originWorkspace) {
          match.root.scrollIntoView({ block: 'nearest' });
          originWorkspace.announce('Pause list opened in the ' + (match === lessonWorkspace ? 'lesson' : 'own video') + ' player.');
        }
      } else {
        originWorkspace.showPausePrompt(list);
      }
    }).catch(function () {
      originWorkspace._showDownloadError('The pause list file could not be read.');
    });
  }

  function openPauseListWithVideo(originWorkspace, file, list) {
    if (!supportsVideoFile(file)) {
      originWorkspace.showPausePrompt(list);
      originWorkspace._showDownloadError('That file is not a supported video. Choose the .webm or .mp4 video named in the pause list.');
      return;
    }
    var url = URL.createObjectURL(file);
    if (ownWorkspace) {
      ownWorkspace.destroy();
      ownWorkspace = null;
    }
    settings.setWpm(list.wpm);
    settings.setModeValue('eyesup');
    var ws = new Workspace({
      mount: $('own-workspace-host'),
      source: {
        kind: 'pause-list',
        name: file.name,
        fileName: file.name,
        playbackUrl: url,
        objectUrl: url,
        crossOrigin: null,
        cues: list.cues,
        actions: list.hasActions ? list.actions : [],
        duration: 0,
        pauseListDuration: list.duration,
        pauseListFileName: list.fileName
      },
      initialHolds: list.holds
    });
    ws.pauseListWarningText = 'made for ' + fmt1(list.duration);
    if (ws.mode !== 'eyesup') ws.setMode('eyesup', true);
    ownWorkspace = ws;
    originWorkspace._showDownloadError('');
    ws.load().then(function () {
      ws.applyPauseList(list);
      ws.root.scrollIntoView({ block: 'nearest' });
      ws.statusEl.focus && ws.statusEl.focus();
    }).catch(function (err) {
      ws._showDownloadError(err.message || 'This video cannot be read.');
      ws.announce(err.message || 'This video cannot be read.');
    });
  }

  /* ------------------------------------------------------------------ */
  /* Built-in lesson loading                                             */
  /* ------------------------------------------------------------------ */

  function analysableError(err) {
    return err && !isAbort(err);
  }

  function analyseWithFallback(urls, options) {
    var idx = 0;
    function attempt() {
      if (idx >= urls.length) {
        return Promise.reject(new Error('Could not load the video file. Check that it exists and can be played in this browser.'));
      }
      var url = urls[idx];
      idx += 1;
      return A.analyseVideo(url, options).catch(function (err) {
        if (isAbort(err) || (options.token && options.token.cancelled)) throw err;
        return attempt();
      });
    }
    return attempt();
  }

  function loadText(url) {
    return fetch(url, { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('Could not load ' + url + ' (HTTP ' + res.status + ').');
      return res.text();
    });
  }

  /*
   * Fetch a same-origin clip into a blob URL so seeking works even on a
   * static server without HTTP range support (such as python3 -m http.server).
   */
  function fetchVideoBlobUrl(urls, token) {
    var idx = 0;
    function attempt() {
      if (token && token.cancelled) return Promise.reject(abortError());
      if (idx >= urls.length) {
        return Promise.reject(new Error('Could not load the video file. Check that it exists and can be played in this browser.'));
      }
      var url = urls[idx];
      idx += 1;
      if (token && token.cancelled) return Promise.reject(abortError());
      return fetch(url).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        if (token && token.cancelled) throw abortError();
        return res.blob();
      }).then(function (blob) {
        if (token && token.cancelled) throw abortError();
        if (!blob || !blob.size) throw new Error('the file is empty');
        return { url: URL.createObjectURL(blob), name: basename(url), original: url };
      }).catch(function (err) {
        if (err && err.name === 'AbortError') throw err;
        if (token && token.cancelled) throw abortError();
        return attempt();
      });
    }
    return attempt();
  }

  function loadLesson() {
    var host = $('lesson-workspace');
    clear(host);
    var panel = el('div', 'analysis-panel');
    var text = el('p', '', 'Loading the lesson clip and captions.');
    var track = el('div', 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', '0');
    track.setAttribute('aria-label', 'Lesson analysis progress');
    var fill = el('div', 'progress-fill');
    track.appendChild(fill);
    var cancelBtn = el('button', 'button secondary', 'Cancel analysis');
    cancelBtn.type = 'button';
    panel.appendChild(text);
    panel.appendChild(track);
    panel.appendChild(cancelBtn);
    host.appendChild(panel);

    var token = A.createToken();
    var cancelled = false;
    var blobOut = null;
    var handedOff = false;
    function revokeBlob() {
      if (blobOut && !handedOff) {
        try { URL.revokeObjectURL(blobOut.url); } catch (err) { /* ignore */ }
        blobOut = null;
      }
    }
    cancelBtn.addEventListener('click', function () {
      cancelled = true;
      token.cancel();
      revokeBlob();
      text.textContent = 'Analysis cancelled.';
      cancelBtn.hidden = true;
      var retry = el('button', 'button primary', 'Load the lesson again');
      retry.type = 'button';
      retry.addEventListener('click', loadLesson);
      panel.appendChild(retry);
      retry.focus();
    });

    function updateProgress(info) {
      if (cancelled) return;
      var pct = Math.round((info.progress || 0) * 100);
      track.setAttribute('aria-valuenow', String(pct));
      fill.style.width = pct + '%';
      text.textContent = 'Checking the lesson picture at ' + fmt1(info.seconds * (info.progress || 0)).replace(' s', '') + ' of ' +
        fmt1(info.seconds).replace(' s', '') + ' s (' + pct + '%). You can keep watching the page while this runs.';
    }

    var cues;
    Promise.resolve().then(function () {
      text.textContent = 'Loading lesson captions.';
      return loadText('media/lesson.vtt');
    }).then(function (vttText) {
      cues = E.parseCaptions(vttText);
      if (cancelled || token.cancelled) throw abortError();
      text.textContent = 'Loading the lesson video.';
      return fetchVideoBlobUrl(['media/lesson.mp4', 'media/lesson.webm'], token);
    }).then(function (out) {
      blobOut = out;
      if (cancelled || token.cancelled) throw abortError();
      return A.analyseVideo(out.url, { token: token, onProgress: updateProgress }).then(function (res) {
        return { out: out, res: res };
      });
    }).then(function (result) {
      if (cancelled || token.cancelled) throw abortError();
      var actions = E.findActions(result.res.samples);
      clear(host);
      var ws = new Workspace({
        mount: host,
        isLesson: true,
        source: {
          kind: 'lesson',
          name: 'Balance equation lesson',
          fileName: result.out.name,
          playbackUrl: result.out.url,
          objectUrl: result.out.url,
          crossOrigin: null,
          cues: cues,
          actions: actions,
          duration: result.res.duration
        }
      });
      handedOff = true;
      lessonWorkspace = ws;
      if (!activePlayer) activePlayer = ws.player;
      return ws.load().then(function () {
        ws.announce('Lesson loaded. ' + cues.length + ' captions and ' + actions.length + ' on-screen actions found.');
      }).catch(function (err) {
        ws.destroy();
        lessonWorkspace = null;
        clear(host);
        var errPanel = el('div', 'analysis-panel');
        errPanel.appendChild(el('p', 'field-error', err.message || 'The lesson video could not be played.'));
        var retry = el('button', 'button primary', 'Load the lesson again');
        retry.type = 'button';
        retry.addEventListener('click', loadLesson);
        errPanel.appendChild(retry);
        host.appendChild(errPanel);
      });
    }).catch(function (err) {
      revokeBlob();
      if (isAbort(err) || cancelled) return;
      clear(host);
      var errPanel = el('div', 'analysis-panel');
      errPanel.appendChild(el('p', 'field-error', (err && err.message) || 'The lesson could not be loaded.'));
      var retry = el('button', 'button primary', 'Load the lesson again');
      retry.type = 'button';
      retry.addEventListener('click', loadLesson);
      errPanel.appendChild(retry);
      host.appendChild(errPanel);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Own video and Wikimedia tutorials                                   */
  /* ------------------------------------------------------------------ */

  var TUTORIALS = {
    citation: {
      title: 'Citation Hunt Tool Tutorial',
      fileName: 'Citation_Hunt_Tool_Tutorial.webm',
      hash: 'd/d2',
      apiTitle: 'File:Citation_Hunt_Tool_Tutorial.webm',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:Citation_Hunt_Tool_Tutorial.webm'
    },
    quarry: {
      title: 'Quarry Tool Tutorial for Beginners',
      fileName: 'Quarry_Tool_Tutorial_for_Beginners.webm',
      hash: '0/0d',
      apiTitle: 'File:Quarry_Tool_Tutorial_for_Beginners.webm',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:Quarry_Tool_Tutorial_for_Beginners.webm'
    },
    wdqs: {
      title: 'WDQS Tutorial for Beginners',
      fileName: 'WDQS_Tutorial_for_Beginners.webm',
      hash: 'e/ee',
      apiTitle: 'File:WDQS_Tutorial_for_Beginners.webm',
      pageUrl: 'https://commons.wikimedia.org/wiki/File:WDQS_Tutorial_for_Beginners.webm'
    }
  };

  function tutorialUrls(cfg) {
    var base = 'https://upload.wikimedia.org/wikipedia/commons/transcoded/' + cfg.hash + '/' + cfg.fileName + '/' + cfg.fileName;
    return {
      play: base + '.480p.vp9.webm',
      analyse: base + '.240p.vp9.webm'
    };
  }

  function fetchWithToken(url, token, timeoutMs) {
    return new Promise(function (resolve, reject) {
      if (token.cancelled) {
        reject(abortError());
        return;
      }
      var controller = new AbortController();
      token.controllers = token.controllers || [];
      token.controllers.push(controller);
      var timer = setTimeout(function () {
        try { controller.abort(); } catch (err) { /* ignore */ }
        reject(new Error('The request timed out.'));
      }, timeoutMs || 20000);
      fetch(url, { signal: controller.signal, cache: 'no-store' }).then(function (res) {
        clearTimeout(timer);
        if (token.cancelled) {
          reject(abortError());
          return;
        }
        if (!res.ok) {
          reject(new Error('Wikimedia Commons returned HTTP ' + res.status + '.'));
          return;
        }
        resolve(res);
      }).catch(function (err) {
        clearTimeout(timer);
        if (token.cancelled || (err && err.name === 'AbortError')) reject(abortError());
        else reject(new Error('The network request failed. Check your connection.'));
      });
    });
  }

  function fetchTutorialData(cfg, token) {
    var metaUrl = 'https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&prop=imageinfo&iiprop=extmetadata&titles=' +
      encodeURIComponent(cfg.apiTitle);
    var capTitle = 'TimedText:' + cfg.fileName + '.en.srt';
    var capUrl = 'https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&prop=revisions&rvprop=content&rvslots=main&titles=' +
      encodeURIComponent(capTitle);

    var metaPromise = fetchWithToken(metaUrl, token, 20000).then(function (res) { return res.json(); });
    var capPromise = fetchWithToken(capUrl, token, 20000).then(function (res) { return res.json(); });

    return Promise.all([metaPromise, capPromise]).then(function (results) {
      if (token.cancelled) throw abortError();
      var metaJson = results[0];
      var capJson = results[1];
      var metaPages = metaJson && metaJson.query && metaJson.query.pages ? Object.values(metaJson.query.pages) : [];
      var metaPage = metaPages[0] || {};
      var info = metaPage.imageinfo && metaPage.imageinfo[0];
      var em = info && info.extmetadata ? info.extmetadata : {};
      var creator = stripHtml(em.Artist && em.Artist.value ? em.Artist.value : '');
      if (!creator && em.Credit && em.Credit.value) creator = stripHtml(em.Credit.value);
      var licence = stripHtml(em.LicenseShortName && em.LicenseShortName.value ? em.LicenseShortName.value : '') || 'CC BY-SA 4.0';

      var capPages = capJson && capJson.query && capJson.query.pages ? Object.values(capJson.query.pages) : [];
      var capPage = capPages[0] || {};
      var rev = capPage.revisions && capPage.revisions[0];
      var slot = rev && rev.slots && rev.slots.main;
      var srt = slot ? (slot['*'] !== undefined ? slot['*'] : slot.content) : '';
      if (!srt || typeof srt !== 'string' || !srt.trim()) {
        throw new Error('No captions were found for this tutorial on Wikimedia Commons.');
      }
      var cues = E.parseCaptions(srt);
      return { creator: creator || 'Not listed on Commons', licence: licence, cues: cues };
    });
  }

  function loadRemoteTutorial(cfg, token) {
    var progress = $('remote-progress');
    var progressText = $('remote-progress-text');
    var progressBar = $('remote-progress-bar');
    var progressFill = $('remote-progress-fill');
    var errorEl = $('remote-error');
    var buttons = Array.prototype.slice.call(document.querySelectorAll('.tutorial-button'));

    errorEl.hidden = true;
    errorEl.textContent = '';
    progress.hidden = false;
    progressText.textContent = 'Loading "' + cfg.title + '" from Wikimedia Commons.';
    progressBar.setAttribute('aria-valuenow', '0');
    progressFill.style.width = '0%';
    buttons.forEach(function (b) { b.disabled = true; });

    var urls = tutorialUrls(cfg);

    function cleanupVisuals() {
      progress.hidden = true;
      buttons.forEach(function (b) { b.disabled = false; });
    }

    fetchTutorialData(cfg, token).then(function (data) {
      if (token.cancelled) throw abortError();
      progressText.textContent = 'Analysing "' + cfg.title + '" from Wikimedia Commons.';
      return analyseWithFallback([urls.analyse], {
        token: token,
        crossOrigin: 'anonymous',
        onProgress: function (info) {
          var pct = Math.round((info.progress || 0) * 100);
          progressBar.setAttribute('aria-valuenow', String(pct));
          progressFill.style.width = pct + '%';
          progressText.textContent = 'Analysing "' + cfg.title + '": ' + fmt1(info.seconds * (info.progress || 0)).replace(' s', '') +
            ' of ' + fmt1(info.seconds).replace(' s', '') + ' s (' + pct + '%).';
        }
      }).then(function (analysis) {
        return { data: data, analysis: analysis };
      });
    }).then(function (out) {
      if (token.cancelled) throw abortError();
      var actions = E.findActions(out.analysis.samples);
      if (ownWorkspace) {
        ownWorkspace.destroy();
        ownWorkspace = null;
      }
      clear($('own-workspace-host'));
      var ws = new Workspace({
        mount: $('own-workspace-host'),
        source: {
          kind: 'remote',
          name: cfg.title,
          fileName: cfg.fileName,
          playbackUrl: urls.play,
          crossOrigin: 'anonymous',
          cues: out.data.cues,
          actions: actions,
          duration: out.analysis.duration,
          meta: {
            title: cfg.title,
            creator: out.data.creator,
            licence: out.data.licence === 'CC BY-SA 4.0' ? 'CC BY-SA 4.0' : out.data.licence,
            pageUrl: cfg.pageUrl
          }
        }
      });
      ownWorkspace = ws;
      return ws.load().then(function () {
        cleanupVisuals();
        ws.announce('Loaded "' + cfg.title + '" from Wikimedia Commons. ' + out.data.cues.length + ' captions and ' + actions.length + ' on-screen actions found.');
        ws.root.scrollIntoView({ block: 'nearest' });
      }).catch(function (err) {
        ws.destroy();
        ownWorkspace = null;
        throw new Error('The tutorial video could not be played (' + (err.message || 'playback failed') + ').');
      });
    }).catch(function (err) {
      cleanupVisuals();
      if (isAbort(err) || token.cancelled) {
        errorEl.textContent = 'Loading cancelled. You can try again or use the built-in lesson.';
      } else {
        errorEl.textContent = 'Could not load "' + cfg.title + '" from Wikimedia Commons: ' + (err.message || 'the connection failed') + ' If it is slow or blocked, try again or use the built-in lesson above.';
      }
      errorEl.hidden = false;
    });
  }

  var remoteToken = null;

  function initRemote() {
    var progress = $('remote-progress');
    var errorEl = $('remote-error');
    var buttons = Array.prototype.slice.call(document.querySelectorAll('.tutorial-button'));
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var cfg = TUTORIALS[btn.getAttribute('data-tutorial')];
        if (!cfg) return;
        if (remoteToken) remoteToken.cancel();
        var token = {
          cancelled: false,
          controllers: [],
          cancel: function () {
            this.cancelled = true;
            (this.controllers || []).forEach(function (c) { try { c.abort(); } catch (err) { /* ignore */ } });
          }
        };
        remoteToken = token;
        loadRemoteTutorial(cfg, token);
      });
    });
    $('remote-cancel').addEventListener('click', function () {
      if (remoteToken) remoteToken.cancel();
    });
    errorEl.hidden = true;
    progress.hidden = true;
  }

  var ownAnalysisToken = null;

  function getOwnProgressHost() {
    var host = $('own-progress-host');
    if (!host) {
      host = el('div', '');
      host.id = 'own-progress-host';
      var wsHost = $('own-workspace-host');
      wsHost.parentNode.insertBefore(host, wsHost);
    }
    return host;
  }

  function analyseOwnVideo(videoFile, cues, url) {
    var host = getOwnProgressHost();
    clear(host);
    var panel = el('div', 'analysis-panel');
    var text = el('p', '', 'Analysing "' + videoFile.name + '".');
    var track = el('div', 'progress-track');
    track.setAttribute('role', 'progressbar');
    track.setAttribute('aria-valuemin', '0');
    track.setAttribute('aria-valuemax', '100');
    track.setAttribute('aria-valuenow', '0');
    track.setAttribute('aria-label', 'Own video analysis progress');
    var fill = el('div', 'progress-fill');
    track.appendChild(fill);
    var cancelBtn = el('button', 'button secondary', 'Cancel analysis');
    cancelBtn.type = 'button';
    panel.appendChild(text);
    panel.appendChild(track);
    panel.appendChild(cancelBtn);
    host.appendChild(panel);

    var token = A.createToken();
    ownAnalysisToken = token;
    var cancelled = false;
    cancelBtn.addEventListener('click', function () {
      cancelled = true;
      token.cancel();
      text.textContent = 'Analysis cancelled.';
      cancelBtn.hidden = true;
    });

    function finishUi() {
      if (ownAnalysisToken === token) ownAnalysisToken = null;
      clear(host);
    }

    A.analyseVideo(url, {
      token: token,
      onProgress: function (info) {
        if (cancelled) return;
        var pct = Math.round((info.progress || 0) * 100);
        track.setAttribute('aria-valuenow', String(pct));
        fill.style.width = pct + '%';
        text.textContent = 'Checking the picture at ' + fmt1(info.seconds * (info.progress || 0)).replace(' s', '') + ' of ' +
          fmt1(info.seconds).replace(' s', '') + ' s (' + pct + '%).';
      }
    }).then(function (res) {
      if (cancelled || token.cancelled) throw abortError();
      var actions = E.findActions(res.samples);
      finishUi();
      if (ownWorkspace) {
        ownWorkspace.destroy();
        ownWorkspace = null;
      }
      clear($('own-workspace-host'));
      var ws = new Workspace({
        mount: $('own-workspace-host'),
        source: {
          kind: 'custom',
          name: videoFile.name,
          fileName: videoFile.name,
          playbackUrl: url,
          objectUrl: url,
          crossOrigin: null,
          cues: cues,
          actions: actions,
          duration: res.duration
        }
      });
      ownWorkspace = ws;
      return ws.load().then(function () {
        ws.announce('Loaded "' + videoFile.name + '". ' + cues.length + ' captions and ' + actions.length + ' on-screen actions found.');
        ws.root.scrollIntoView({ block: 'nearest' });
      }).catch(function (err) {
        ws.destroy();
        ownWorkspace = null;
        URL.revokeObjectURL(url);
        throw new Error('This video cannot be read (' + (err.message || 'playback failed') + '). Try a WebM or MP4 file.');
      });
    }).catch(function (err) {
      finishUi();
      URL.revokeObjectURL(url);
      if (isAbort(err) || cancelled) {
        $('own-error').textContent = 'Analysis cancelled. Choose the files again and press Load and analyse to try again.';
        $('own-error').hidden = false;
        return;
      }
      $('own-error').textContent = err.message || 'This video cannot be read. Try a WebM or MP4 file.';
      $('own-error').hidden = false;
    });
  }

  function initOwn() {
    var loadBtn = $('own-load');
    var errorEl = $('own-error');
    loadBtn.addEventListener('click', function () {
      errorEl.hidden = true;
      errorEl.textContent = '';
      var videoInput = $('own-video');
      var capInput = $('own-captions');
      var videoFile = videoInput.files && videoInput.files[0];
      var capFile = capInput.files && capInput.files[0];
      if (!videoFile) {
        errorEl.textContent = 'Choose a video file first (.webm or .mp4).';
        errorEl.hidden = false;
        videoInput.focus();
        return;
      }
      if (!capFile) {
        errorEl.textContent = 'Choose a captions file too (.vtt or .srt).';
        errorEl.hidden = false;
        capInput.focus();
        return;
      }
      if (!supportsVideoFile(videoFile)) {
        errorEl.textContent = 'That file is not a supported video. Choose a .webm or .mp4 video file.';
        errorEl.hidden = false;
        videoInput.focus();
        return;
      }
      if (!supportsCaptionsFile(capFile)) {
        errorEl.textContent = 'That caption file is not a .vtt or .srt file. Choose a WebVTT (.vtt) or SubRip (.srt) file.';
        errorEl.hidden = false;
        capInput.focus();
        return;
      }
      if (ownAnalysisToken) ownAnalysisToken.cancel();
      capFile.text().then(function (text) {
        var cues;
        try {
          cues = E.parseCaptions(text);
        } catch (err) {
          errorEl.textContent = (err && err.message) || 'No captions found in that file. Make sure it is WebVTT (.vtt) or SubRip (.srt) with timed cues.';
          errorEl.hidden = false;
          return;
        }
        var url = URL.createObjectURL(videoFile);
        analyseOwnVideo(videoFile, cues, url);
      }).catch(function () {
        errorEl.textContent = 'The captions file could not be read.';
        errorEl.hidden = false;
      });
    });
  }

  /* ------------------------------------------------------------------ */
  /* Try it                                                              */
  /* ------------------------------------------------------------------ */

  var tryState = {
    phase: 'idle',
    runId: 0,
    config: null,
    cuesA: null,
    cuesB: null,
    player: null,
    token: null,
    backgroundB: null,
    answersA: null,
    answersB: null,
    analysis: null,
    blobs: { a: null, b: null },
    playbackUrls: { a: null, b: null }
  };

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function scrollIntoViewRespectingMotion(node, block) {
    if (!node) return;
    try {
      node.scrollIntoView({ block: block || 'start', inline: 'nearest', behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    } catch (err) {
      node.scrollIntoView(true);
    }
  }

  function scrollTryPlayerIntoView(player) {
    var target = (player && player.shell) || document.querySelector('#try-player-mount .player-shell') || $('try-player-mount');
    if (target) scrollIntoViewRespectingMotion(target, 'start');
  }

  function revokeTryBlobs() {
    ['a', 'b'].forEach(function (k) {
      if (tryState.blobs[k]) {
        try { URL.revokeObjectURL(tryState.blobs[k]); } catch (err) { /* ignore */ }
        tryState.blobs[k] = null;
      }
      tryState.playbackUrls[k] = null;
    });
  }

  function cancelTryBackground() {
    if (tryState.backgroundB && tryState.backgroundB.token) {
      tryState.backgroundB.token.cancel();
    }
    tryState.backgroundB = null;
  }

  function startTryBackgroundAnalysis() {
    if (tryState.analysis) return Promise.resolve(tryState.analysis);
    if (tryState.backgroundB && tryState.backgroundB.promise && !tryState.backgroundB.error) {
      return tryState.backgroundB.promise;
    }
    var token = A.createToken();
    var entry = { token: token, progress: { progress: 0, seconds: 0 }, onProgress: null, error: null, promise: null };
    entry.promise = getTryBlob('b', token).then(function (out) {
      if (token.cancelled) throw abortError();
      return A.analyseVideo(out.url, {
        token: token,
        onProgress: function (info) {
          entry.progress = info;
          if (typeof entry.onProgress === 'function') entry.onProgress(info);
        }
      }).then(function (res) {
        return { res: res, url: out.url };
      });
    }).then(function (out) {
      if (token.cancelled) throw abortError();
      var actions = E.findActions(out.res.samples);
      var analysis = { actions: actions, samples: out.res.samples, duration: out.res.duration, url: out.url };
      tryState.analysis = analysis;
      return analysis;
    }).catch(function (err) {
      entry.error = err || new Error('The clip could not be analysed.');
      throw err;
    });
    entry.promise.catch(function () { /* handled when clip 2 is prepared */ });
    tryState.backgroundB = entry;
    return entry.promise;
  }

  function getTryBlob(which, token) {
    if (tryState.blobs[which]) {
      return Promise.resolve({ url: tryState.blobs[which], name: which === 'a' ? 'try-a.mp4' : 'try-b.mp4' });
    }
    var urls = which === 'a'
      ? ['media/try-a.mp4', 'media/try-a.webm']
      : ['media/try-b.mp4', 'media/try-b.webm'];
    return fetchVideoBlobUrl(urls, token).then(function (out) {
      if (token && token.cancelled) {
        try { URL.revokeObjectURL(out.url); } catch (err) { /* ignore */ }
        throw abortError();
      }
      if (!tryState.blobs[which]) {
        tryState.blobs[which] = out.url;
        tryState.playbackUrls[which] = out.url;
        return out;
      }
      try { URL.revokeObjectURL(out.url); } catch (err) { /* ignore */ }
      return { url: tryState.blobs[which], name: out.name };
    });
  }

  function optionKey(o) {
    return String(o);
  }

  function answerDisplay(value) {
    if (value === '__none' || value === undefined || value === null) return "I didn't see";
    return String(value);
  }

  function normalizeTryConfig(data) {
    function findClip(key) {
      var alt = key.replace('-', '');
      var alt2 = key.replace('-', '_');
      var shortKey = key === 'try-a' ? 'a' : 'b';
      var candidates = [
        data && data.clips && data.clips[key],
        data && data.clips && data.clips[alt],
        data && data.clips && data.clips[alt2],
        data && data.clips && data.clips[shortKey],
        data && data[key],
        data && data[alt],
        data && data[alt2],
        data && data.tryIt && data.tryIt.clips && data.tryIt.clips[key],
        data && data.tryIt && data.tryIt[key]
      ];
      if (Array.isArray(data && data.clips)) {
        for (var i = 0; i < data.clips.length; i += 1) {
          var c = data.clips[i];
          if (c && (c.id === key || c.name === key || c.clip === key || c.slug === key)) return c;
        }
      }
      for (var j = 0; j < candidates.length; j += 1) if (candidates[j]) return candidates[j];
      return null;
    }
    function findQuestions(key, clip) {
      if (clip) {
        if (Array.isArray(clip.questions)) return clip.questions;
        if (Array.isArray(clip.quiz)) return clip.quiz;
        if (Array.isArray(clip.prompts)) return clip.prompts;
      }
      if (data && data.questions) {
        if (Array.isArray(data.questions)) return data.questions;
        var alt = key.replace('-', '');
        var shortKey = key === 'try-a' ? 'a' : 'b';
        if (data.questions[key]) return data.questions[key];
        if (data.questions[alt]) return data.questions[alt];
        if (data.questions[shortKey]) return data.questions[shortKey];
      }
      if (data && data.tryIt && data.tryIt.questions) {
        if (Array.isArray(data.tryIt.questions)) return data.tryIt.questions;
        if (data.tryIt.questions[key]) return data.tryIt.questions[key];
      }
      return [];
    }
    function normalizeQuestions(key) {
      var clip = findClip(key);
      var raw = findQuestions(key, clip);
      if (!Array.isArray(raw)) raw = [];
      var clipAnswers = clip && Array.isArray(clip.answers) ? clip.answers : null;
      var topAnswers = data && data.answers && !Array.isArray(data.answers) ? (data.answers[key] || data.answers[key.replace('-', '')]) : null;
      var out = [];
      raw.forEach(function (q, index) {
        if (!q) return;
        if (typeof q === 'string') q = { text: q };
        if (!isPlainObject(q)) return;
        var text = q.question || q.text || q.prompt || q.label || q.title || q.q || '';
        var rawOptions = q.options !== undefined ? q.options :
          q.choices !== undefined ? q.choices :
          q.numbers !== undefined ? q.numbers : q.answers;
        var shortKey = key === 'try-a' ? 'a' : 'b';
        var options = rawOptions;
        if (isPlainObject(options)) {
          options = options[key] !== undefined ? options[key] :
            options[shortKey] !== undefined ? options[shortKey] :
            options[key.replace('-', '')];
        }
        if (!Array.isArray(options)) options = null;
        var answer = q.answer;
        if (answer === undefined) answer = q.correct;
        if (answer === undefined) answer = q.correctAnswer;
        if (answer === undefined) answer = q.answerValue;
        if (isPlainObject(answer)) {
          answer = answer[key] !== undefined ? answer[key] :
            answer[shortKey] !== undefined ? answer[shortKey] :
            answer[key.replace('-', '')];
        }
        if (q.answer === undefined && isPlainObject(q.answers)) {
          answer = q.answers[key] !== undefined ? q.answers[key] :
            q.answers[shortKey] !== undefined ? q.answers[shortKey] :
            q.answers[key.replace('-', '')];
        }
        if (answer === undefined && q.correctIndex !== undefined && options) answer = options[Number(q.correctIndex)];
        if (answer === undefined && clipAnswers) answer = clipAnswers[index];
        if (answer === undefined && topAnswers) answer = topAnswers[index];
        if (!Array.isArray(options) && answer !== undefined) {
          options = [1, 2, 3, 4];
          if (Number.isFinite(Number(answer)) && Number(answer) > 4) {
            options = [];
            for (var n = 1; n <= Math.ceil(Number(answer)); n += 1) options.push(n);
          }
          if (answer !== undefined && !options.some(function (o) { return String(o) === String(answer); })) {
            options.push(answer);
          }
        }
        if (!Array.isArray(options)) options = [];
        options = options.map(function (o) {
          if (isPlainObject(o)) {
            if (o.value !== undefined) return o.value;
            if (o.label !== undefined) return o.label;
            if (o.text !== undefined) return o.text;
          }
          return o;
        });
        var id = q.id || q.key || ('q' + index);
        out.push({ id: String(id), text: String(text), options: options, answer: answer });
      });
      return out;
    }
    var a = normalizeQuestions('try-a');
    var b = normalizeQuestions('try-b');
    if (!a.length || !b.length) {
      throw new Error('media/clips.json does not contain the two sets of try-it questions.');
    }
    return { a: a, b: b };
  }

  function setTryStatus(text) {
    $('try-status').textContent = text;
  }

  function loadTryAssets() {
    if (tryState.cuesA && tryState.cuesB && tryState.config) {
      return Promise.resolve();
    }
    return Promise.all([
      loadText('media/clips.json').then(function (text) {
        var data = JSON.parse(text);
        tryState.config = normalizeTryConfig(data);
      }),
      loadText('media/try-a.vtt').then(function (text) { tryState.cuesA = E.parseCaptions(text); }),
      loadText('media/try-b.vtt').then(function (text) { tryState.cuesB = E.parseCaptions(text); })
    ]);
  }

  function destroyTryPlayer() {
    if (tryState.player) {
      if (activePlayer === tryState.player) activePlayer = null;
      tryState.player.destroy();
      tryState.player = null;
    }
    clear($('try-player-mount'));
  }

  function renderTryTranscript(label, cues) {
    var wrap = $('try-transcript-wrap');
    clear(wrap);
    var details = el('details', 'transcript');
    var summary = el('summary', '', 'Transcript: ' + label);
    var list = el('ol', 'transcript-list');
    cues.forEach(function (c) {
      var li = el('li');
      li.appendChild(el('span', 'transcript-time', fmtTime(c.start) + ' to ' + fmtTime(c.end)));
      li.appendChild(el('span', '', c.text));
      list.appendChild(li);
    });
    details.appendChild(summary);
    details.appendChild(list);
    wrap.appendChild(details);
  }

  function startTry() {
    var runId = (tryState.runId || 0) + 1;
    tryState.runId = runId;
    cancelTryBackground();
    destroyTryPlayer();
    revokeTryBlobs();
    tryState.phase = 'loading';
    tryState.answersA = null;
    tryState.answersB = null;
    tryState.analysis = null;
    document.body.classList.add('try-running');
    $('try-start').hidden = true;
    $('try-controls').hidden = true;
    $('try-skipped').hidden = true;
    $('try-stage').hidden = false;
    $('try-results').hidden = true;
    $('try-questions').hidden = true;
    $('try-analysis').hidden = true;
    $('try-play-area').hidden = true;
    setTryStatus('Loading the two try-it clips.');
    loadTryAssets().then(function () {
      if (tryState.runId !== runId || tryState.phase !== 'loading') return;
      startTryClip('a', runId);
    }).catch(function (err) {
      if (tryState.runId !== runId) return;
      tryState.phase = 'error';
      setTryStatus('Try it could not load. ' + ((err && err.message) || 'Check that media/clips.json and the try-it clips exist.') + ' Use the lesson below instead.');
    });
  }

  function loadPlayerWithFallback(player, urls, crossOrigin, token) {
    var idx = 0;
    function attempt() {
      if (token && token.cancelled) return Promise.reject(abortError());
      if (idx >= urls.length) return Promise.reject(new Error('The clip video could not be loaded.'));
      var url = urls[idx];
      idx += 1;
      return player.load(url, { crossOrigin: crossOrigin || null }).then(function () {
        return url;
      }).catch(function (err) {
        if (token && token.cancelled) throw abortError();
        return attempt();
      });
    }
    return attempt();
  }

  function makeTryPlayer() {
    destroyTryPlayer();
    var player = new Player({
      mount: $('try-player-mount'),
      mode: 'original',
      wpm: settings.get().wpm,
      videoLabel: 'Try it clip',
      onStatus: function (text) { setTryStatus(text); },
      onActivate: function (p) { activePlayer = p; },
      onEnded: function () { handleTryEnded(); }
    });
    player.setCaptionSize(settings.get().captionSize);
    var seekWrap = player.seek && player.seek.closest ? player.seek.closest('.seek-wrap') : null;
    if (seekWrap) seekWrap.hidden = true;
    if (player.prevBtn) player.prevBtn.hidden = true;
    if (player.nextBtn) player.nextBtn.hidden = true;
    var volumeWrap = player.volume && player.volume.closest ? player.volume.closest('.volume-wrap') : null;
    if (volumeWrap) volumeWrap.hidden = true;
    var exitBtn = el('button', 'exit-try', 'Exit');
    exitBtn.type = 'button';
    exitBtn.setAttribute('aria-label', 'Exit try it and restore the page');
    exitBtn.addEventListener('click', function () { exitTry(); });
    player.controls.appendChild(exitBtn);
    tryState.player = player;
    activePlayer = player;
    return player;
  }

  function startTryClip(which, runId) {
    if (runId !== undefined && runId !== tryState.runId) return;
    runId = tryState.runId;
    var isA = which === 'a';
    var phaseName = isA ? 'a-play' : 'b-play';
    tryState.phase = phaseName;
    $('try-analysis').hidden = true;
    $('try-questions').hidden = true;
    $('try-results').hidden = true;
    $('try-play-area').hidden = false;
    var player = makeTryPlayer();
    var cues = isA ? tryState.cuesA : tryState.cuesB;
    $('try-clip-heading').textContent = isA ? 'Clip 1: captions only' : 'Clip 2: EyesUp';
    $('try-clip-note').textContent = isA
      ? 'Watch the clip as usual with captions. Then answer two questions about what happened on screen.'
      : 'The same kind of clip, now with EyesUp. The picture will pause before it changes so you can read.';
    renderTryTranscript(isA ? 'Clip 1' : 'Clip 2', cues);
    setTryStatus(isA ? 'Clip 1 of 2: captions only.' : 'Clip 2 of 2: EyesUp.');

    player.setMode(isA ? 'original' : 'eyesup', true);
    if (!isA && tryState.analysis) {
      var holds = E.planHolds(cues, tryState.analysis.actions, settings.get().wpm);
      tryState.analysis.holds = holds;
      player.setData({ cues: cues, actions: tryState.analysis.actions, holds: holds, wpm: settings.get().wpm });
    } else {
      player.setData({ cues: cues, actions: [], holds: [], wpm: settings.get().wpm });
    }

    getTryBlob(which, null).then(function (out) {
      if (tryState.runId !== runId || tryState.phase !== phaseName) return;
      tryState.playbackUrls[which] = out.url;
      return player.load(out.url, { crossOrigin: null }).then(function () {
        if (tryState.runId !== runId || tryState.phase !== phaseName) return;
        player.play();
        window.requestAnimationFrame(function () {
          if (tryState.runId === runId) scrollTryPlayerIntoView(player);
        });
        if (isA) startTryBackgroundAnalysis();
      });
    }).catch(function (err) {
      if (tryState.runId !== runId || (tryState.phase !== 'a-play' && tryState.phase !== 'b-play')) return;
      tryState.phase = 'error';
      setTryStatus('The try-it clip could not be played. ' + ((err && err.message) || '') + ' Use the lesson below instead.');
    });
  }

  function buildQuestions(which) {
    var questions = which === 'a' ? tryState.config.a : tryState.config.b;
    var wrap = $('try-question-list');
    clear(wrap);
    questions.forEach(function (q, qi) {
      var fs = el('fieldset', 'question-fieldset');
      var legend = el('legend', '', q.text || ('Question ' + (qi + 1)));
      fs.appendChild(legend);
      var grid = el('div', 'option-grid');
      q.options.forEach(function (o, oi) {
        var label = el('label', 'option-label');
        var input = el('input');
        input.type = 'radio';
        input.name = which + '-q-' + qi;
        input.value = optionKey(o);
        input.id = which + '-q-' + qi + '-o-' + oi;
        label.appendChild(input);
        label.appendChild(el('span', '', String(o)));
        grid.appendChild(label);
      });
      var noneLabel = el('label', 'option-label');
      var noneInput = el('input');
      noneInput.type = 'radio';
      noneInput.name = which + '-q-' + qi;
      noneInput.value = '__none';
      noneInput.id = which + '-q-' + qi + '-none';
      noneLabel.appendChild(noneInput);
      noneLabel.appendChild(el('span', '', "I didn't see"));
      grid.appendChild(noneLabel);
      fs.appendChild(grid);
      wrap.appendChild(fs);
    });
    $('try-questions-heading').textContent = which === 'a' ? 'Clip 1 questions' : 'Clip 2 questions';
    $('try-form-error').hidden = true;
    $('try-submit').textContent = which === 'a' ? 'Next: clip 2 with EyesUp' : 'Show my answers';
  }

  function showQuestions(which) {
    tryState.phase = which === 'a' ? 'a-questions' : 'b-questions';
    $('try-play-area').hidden = true;
    $('try-questions').hidden = false;
    $('try-analysis').hidden = true;
    buildQuestions(which);
    setTryStatus(which === 'a' ? 'Clip 1 finished. Answer the two questions.' : 'Clip 2 finished. Answer the two questions.');
    var heading = $('try-questions-heading');
    try {
      if (heading.focus) heading.focus({ preventScroll: true });
    } catch (err) {
      if (heading.focus) heading.focus();
    }
    scrollIntoViewRespectingMotion($('try-questions'), 'start');
  }

  function handleTryEnded() {
    if (tryState.phase === 'a-play') {
      showQuestions('a');
    } else if (tryState.phase === 'b-play') {
      showQuestions('b');
    }
  }

  function submitTryAnswers(which, answers) {
    if (which === 'a') {
      tryState.answersA = answers;
      $('try-questions').hidden = true;
      prepareTryB();
    } else {
      tryState.answersB = answers;
      $('try-questions').hidden = true;
      showTryResults();
    }
  }

  function prepareTryB() {
    if (tryState.phase === 'b-play') return;
    tryState.phase = 'b-analyse';
    $('try-analysis').hidden = false;
    $('try-play-area').hidden = true;
    var text = $('try-analysis-text');
    var bar = $('try-analysis-bar');
    var fill = $('try-analysis-fill');
    var cancelBtn = $('try-analysis-cancel');
    var runId = tryState.runId;
    text.textContent = 'Preparing clip 2 with EyesUp. Finding moments where the caption must be read while the picture changes.';
    bar.setAttribute('aria-valuenow', '0');
    fill.style.width = '0%';
    cancelBtn.hidden = false;
    cancelBtn.textContent = 'Cancel';

    var cancelledByUser = false;
    var bg = null;
    var promise;
    if (tryState.analysis) {
      promise = Promise.resolve(tryState.analysis);
    } else {
      bg = startTryBackgroundAnalysis();
      var renderProgress = function (info) {
        if (!info) return;
        var pct = Math.round((info.progress || 0) * 100);
        bar.setAttribute('aria-valuenow', String(pct));
        fill.style.width = pct + '%';
        if (!info.seconds) return;
        text.textContent = 'Analysing clip 2 at ' + fmt1(info.seconds * (info.progress || 0)).replace(' s', '') + ' of ' +
          fmt1(info.seconds).replace(' s', '') + ' s (' + pct + '%).';
      };
      bg.onProgress = renderProgress;
      if (bg.progress) renderProgress(bg.progress);
      promise = bg.promise;
    }

    cancelBtn.onclick = function () {
      if (tryState.phase !== 'b-analyse' || tryState.analysis) return;
      cancelledByUser = true;
      if (bg) {
        bg.token.cancel();
        if (tryState.backgroundB === bg) tryState.backgroundB = null;
      }
      text.textContent = 'Analysis of clip 2 was cancelled.';
      cancelBtn.textContent = 'Try again';
      cancelBtn.onclick = function () { prepareTryB(); };
      setTryStatus('Clip 2 analysis cancelled.');
    };

    promise.then(function (analysis) {
      if (bg) bg.onProgress = null;
      if (cancelledByUser || tryState.runId !== runId || tryState.phase !== 'b-analyse') return;
      if (!analysis) throw new Error('The clip could not be analysed.');
      tryState.analysis = analysis;
      startTryClip('b', runId);
    }).catch(function (err) {
      if (bg) bg.onProgress = null;
      if (cancelledByUser || isAbort(err) || (bg && bg.token.cancelled)) return;
      if (tryState.runId !== runId || tryState.phase !== 'b-analyse') return;
      tryState.phase = 'error';
      $('try-analysis').hidden = true;
      setTryStatus('Clip 2 could not be prepared: ' + ((err && err.message) || 'the video could not be read') + ' You can still use the lesson below.');
    });
  }

  function isCorrect(q, value) {
    return value !== '__none' && value !== undefined && String(value) === String(q.answer);
  }

  function showTryResults() {
    tryState.phase = 'results';
    var panel = $('try-results');
    clear(panel);
    panel.hidden = false;
    var questionsA = tryState.config.a;
    var questionsB = tryState.config.b;
    var resHeading = el('h2', '', 'Your answers, side by side');
    resHeading.tabIndex = -1;
    panel.appendChild(resHeading);

    var grid = el('div', 'results-grid');
    questionsA.forEach(function (qa, qi) {
      var qb = questionsB.filter(function (q) { return q.id === qa.id; })[0] || questionsB[qi] || qa;
      var ansA = tryState.answersA ? tryState.answersA[qi] : undefined;
      var ansB = tryState.answersB ? tryState.answersB[qi] : undefined;
      var rightA = isCorrect(qa, ansA);
      var rightB = isCorrect(qb, ansB);

      var card = el('div', 'result-question');
      card.appendChild(el('h3', '', qa.text || qb.text || ('Question ' + (qi + 1))));
      var cols = el('div', 'result-cols');
      function cell(title, ans, right, correctAnswer) {
        var c = el('div', 'result-cell');
        c.appendChild(el('h4', '', title));
        c.appendChild(el('p', 'result-answer', answerDisplay(ans)));
        c.appendChild(el('p', 'result-status ' + (right ? 'is-right' : 'is-wrong'), right ? 'Correct' : 'Not correct'));
        c.appendChild(el('p', 'small', 'Correct answer: ' + String(correctAnswer)));
        return c;
      }
      cols.appendChild(cell('Clip 1: captions only', ansA, rightA, qa.answer));
      cols.appendChild(cell('Clip 2: EyesUp', ansB, rightB, qb.answer));
      card.appendChild(cols);
      grid.appendChild(card);
    });
    panel.appendChild(grid);

    var bothRightFirst = questionsA.every(function (qa, qi) { return isCorrect(qa, tryState.answersA ? tryState.answersA[qi] : undefined); });
    if (bothRightFirst) {
      panel.appendChild(el('p', 'try-good', 'You got both right on the first clip, without EyesUp. That is fine. EyesUp is for longer videos where captions and on-screen action collide.'));
    }

    panel.appendChild(el('p', 'result-line', 'This is one person, one try. It shows you the problem; it does not prove a result.'));

    var actions = el('div', 'try-actions');
    var again = el('button', 'button primary', 'Try again');
    again.type = 'button';
    again.addEventListener('click', function () { startTry(); });
    var toLesson = el('a', 'button-link', 'Go to the lesson');
    toLesson.href = '#lesson';
    toLesson.addEventListener('click', function () { exitTry({ focus: false, keepScroll: true }); });
    var exitResults = el('button', 'button secondary', 'Exit');
    exitResults.type = 'button';
    exitResults.setAttribute('aria-label', 'Exit try it and restore the page');
    exitResults.addEventListener('click', function () { exitTry(); });
    actions.appendChild(again);
    actions.appendChild(toLesson);
    actions.appendChild(exitResults);
    panel.appendChild(actions);
    setTryStatus('Results ready. Your answers are shown side by side.');
    try {
      resHeading.focus({ preventScroll: true });
    } catch (err) { /* ignore focus errors */ }
    scrollIntoViewRespectingMotion(panel, 'start');
  }

  function exitTry(options) {
    options = options || {};
    tryState.runId = (tryState.runId || 0) + 1;
    cancelTryBackground();
    destroyTryPlayer();
    revokeTryBlobs();
    tryState.phase = 'idle';
    tryState.answersA = null;
    tryState.answersB = null;
    tryState.analysis = null;
    document.body.classList.remove('try-running');
    $('try-controls').hidden = false;
    $('try-start').hidden = false;
    $('try-skip').hidden = false;
    $('try-skipped').hidden = true;
    $('try-stage').hidden = true;
    $('try-play-area').hidden = true;
    $('try-analysis').hidden = true;
    $('try-questions').hidden = true;
    $('try-results').hidden = true;
    setTryStatus('');
    if (!options.keepScroll) scrollIntoViewRespectingMotion($('try-it'), 'start');
    if (options.focus !== false) {
      try { $('try-start').focus({ preventScroll: true }); } catch (err) { /* ignore focus errors */ }
    }
  }

  function initTry() {
    $('try-start').addEventListener('click', startTry);
    $('try-exit-questions').addEventListener('click', function () { exitTry(); });
    var skip = $('try-skip');
    skip.addEventListener('click', function () {
      tryState.runId = (tryState.runId || 0) + 1;
      cancelTryBackground();
      destroyTryPlayer();
      revokeTryBlobs();
      tryState.phase = 'skipped';
      tryState.analysis = null;
      document.body.classList.remove('try-running');
      $('try-stage').hidden = true;
      $('try-play-area').hidden = true;
      $('try-analysis').hidden = true;
      $('try-questions').hidden = true;
      $('try-results').hidden = true;
      $('try-controls').hidden = true;
      $('try-start').hidden = false;
      $('try-skipped').hidden = false;
    });
    $('try-replay').addEventListener('click', function () {
      $('try-skipped').hidden = true;
      $('try-controls').hidden = false;
      $('try-start').hidden = false;
      startTry();
    });
    var form = $('try-form');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      var which = tryState.phase === 'a-questions' ? 'a' : tryState.phase === 'b-questions' ? 'b' : null;
      if (!which) return;
      var questions = which === 'a' ? tryState.config.a : tryState.config.b;
      var answers = {};
      var missing = false;
      questions.forEach(function (q, qi) {
        var checked = form.querySelector('input[name="' + which + '-q-' + qi + '"]:checked');
        if (!checked) missing = true;
        else answers[qi] = checked.value;
      });
      if (missing) {
        var err = $('try-form-error');
        err.textContent = "Answer each question, or choose I didn't see.";
        err.hidden = false;
        return;
      }
      $('try-form-error').hidden = true;
      submitTryAnswers(which, answers);
    });
    $('try-analysis-cancel').addEventListener('click', function () {
      // handled by prepareTryB onclick assignment
    });
  }

  /* ------------------------------------------------------------------ */
  /* About: evidence totals computed live                                */
  /* ------------------------------------------------------------------ */

  function initEvidence() {
    var totalsEl = $('evidence-totals');
    var limitsEl = $('evidence-limits');
    fetch('evidence/public-videos.json', { cache: 'no-store' }).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }).then(function (data) {
      var key = '220/0.04';
      var videos = Array.isArray(data.videos) ? data.videos : [];
      var conflict = 0, active = 0, capConflict = 0, captions = 0, seconds = 0, counted = 0;
      videos.forEach(function (v) {
        var r = v && v.results ? v.results[key] : null;
        if (!r) return;
        counted += 1;
        conflict += Number(r.conflict_seconds) || 0;
        active += Number(r.active_seconds) || 0;
        capConflict += Number(r.captions_with_conflict) || 0;
        captions += Number(v.captions) || 0;
        seconds += Number(v.seconds_measured) || 0;
      });
      totalsEl.textContent = 'In ' + counted + ' public Wikimedia Commons videos (' + fmt1(seconds).replace(' s', '') +
        ' seconds measured, ' + captions + ' captions), at 220 words a minute and a 4% pixel-change threshold, reading overlaps on-screen change for ' +
        fmt1(conflict).replace(' s', '') + ' seconds in total, across ' + capConflict + ' captions. The picture changes for ' +
        fmt1(active).replace(' s', '') + ' seconds in total. These totals are computed live in your browser from evidence/public-videos.json (measured ' +
        (data.measured || 'unknown date') + ').';
      var limits = data.limits || '';
      var method = data.method || '';
      limitsEl.textContent = (method ? 'How it was measured: ' + method + ' ' : '') + (limits ? 'Limits: ' + limits : '');
    }).catch(function () {
      totalsEl.textContent = 'Could not load evidence/public-videos.json. The measurement file is needed to compute the totals.';
    });
  }

  /* ------------------------------------------------------------------ */
  /* Global keyboard routing                                             */
  /* ------------------------------------------------------------------ */

  function isTypingTarget(target) {
    if (!target || !target.tagName) return false;
    var tag = target.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (target.isContentEditable) return true;
    return false;
  }

  function initKeyboard() {
    document.addEventListener('keydown', function (ev) {
      if (ev.defaultPrevented) return;
      if (ev.altKey || ev.ctrlKey || ev.metaKey) return;
      var target = ev.target;
      if (isTypingTarget(target)) return;
      var tag = target && target.tagName ? target.tagName.toLowerCase() : '';
      if ((ev.key === ' ' || ev.key === 'Enter') && (tag === 'button' || tag === 'a' || tag === 'summary' || tag === 'label')) {
        return;
      }
      var player = activePlayer;
      if (!player) {
        if (lessonWorkspace) player = lessonWorkspace.player;
        else return;
      }
      player.handleShortcut(ev);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Boot                                                                */
  /* ------------------------------------------------------------------ */

  function boot() {
    if (window.location.protocol === 'file:') {
      $('file-warning').hidden = false;
      var loading = $('lesson-loading');
      if (loading) loading.textContent = 'This page needs a local server, as explained at the top of the page.';
      return;
    }
    initTry();
    initOwn();
    initRemote();
    initEvidence();
    initKeyboard();
    loadLesson();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
