/*
 * EyesUp player.
 * Wraps a video element with captions below the picture, three playback
 * modes (original, pause at every caption, EyesUp holds), keyboard support,
 * full screen and the hold UI.
 */
(function (root) {
  'use strict';

  function E(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function formatTime(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
    var s = Math.floor(seconds + 0.0001);
    var m = Math.floor(s / 60);
    var r = s % 60;
    return m + ':' + (r < 10 ? '0' : '') + r;
  }

  function engine() {
    return root.EyesUpEngine;
  }

  function readingSeconds(text, wpm) {
    var e = engine();
    if (e && typeof e.readingSeconds === 'function') {
      try { return e.readingSeconds(text, wpm); } catch (err) { /* fall through */ }
    }
    var words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
    var rate = Number(wpm) > 0 ? Number(wpm) : 220;
    return Math.max(0.8, (words / rate) * 60);
  }

  function describeReason(hold, kind) {
    if (kind === 'every') return 'The caption has ended. Any action in it has already played.';
    var r = hold && hold.reason;
    if (r === 'action begins') return 'The picture is about to change while this caption is on screen.';
    if (r === 'action already under way') return 'The picture was already changing when this caption appeared.';
    if (r === 'caption too short') return 'This caption is on screen for less time than it takes to read.';
    if (r === 'added by you') return 'Hold added by you.';
    if (r === 'from pause list') return 'Hold from the pause list.';
    return r ? String(r) : 'Frozen so you can finish reading.';
  }

  function mergeBoxes(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    var x = Math.min(a.x, b.x);
    var y = Math.min(a.y, b.y);
    var x2 = Math.max(a.x + a.w, b.x + b.w);
    var y2 = Math.max(a.y + a.h, b.y + b.h);
    return { x: x, y: y, w: x2 - x, h: y2 - y };
  }

  function Player(options) {
    options = options || {};
    this.options = options;
    this.cues = [];
    this.actions = [];
    this.holds = [];
    this.wpm = options.wpm || 220;
    this.mode = options.mode || 'eyesup';
    this.duration = 0;
    this.playbackHolds = [];
    this.everyEvents = [];
    this.doneHolds = {};
    this.doneEvery = {};
    this.hold = null;
    this.outline = null;
    this._captionKey = '';
    this._captionWords = [];
    this._highlightIndex = -1;
    this._running = false;
    this._endedFired = false;
    this._seekDragging = false;
    this._wasPlayingBeforeHold = false;
    this._ready = false;

    this._build(options.mount);
    this._bind();
    this.setMode(this.mode, true);
    this._updateCaption(true);
    this._updateControls();
  }

  Player.prototype._build = function (mount) {
    var shell = E('div', 'player-shell');
    var stage = E('div', 'stage');
    var video = E('video', 'video');
    video.setAttribute('playsinline', '');
    video.setAttribute('preload', 'metadata');
    video.setAttribute('aria-label', 'Lesson video');
    if (this.options.videoLabel) video.setAttribute('aria-label', this.options.videoLabel);
    video.muted = false;
    var outline = E('div', 'frame-outline');
    outline.hidden = true;
    outline.setAttribute('aria-hidden', 'true');
    stage.appendChild(video);
    stage.appendChild(outline);

    var holdPanel = E('div', 'hold-panel');
    holdPanel.hidden = true;
    holdPanel.setAttribute('role', 'group');
    holdPanel.setAttribute('aria-label', 'Paused');
    var holdLabel = E('p', 'hold-label', 'Paused so you can read');
    var holdReason = E('p', 'hold-reason', '');
    var holdActions = E('div', 'hold-actions');
    var readyBtn = E('button', 'button primary small', 'Ready');
    readyBtn.type = 'button';
    readyBtn.setAttribute('aria-label', 'Ready, continue playing');
    var longerBtn = E('button', 'button secondary small', 'Hold longer');
    longerBtn.type = 'button';
    holdActions.appendChild(readyBtn);
    holdActions.appendChild(longerBtn);
    var holdHint = E('p', 'hold-hint', 'Press Space or Ready to continue. Ready outlines the change for a moment first.');
    holdPanel.appendChild(holdLabel);
    holdPanel.appendChild(holdReason);
    holdPanel.appendChild(holdActions);
    holdPanel.appendChild(holdHint);

    var captionBox = E('div', 'caption-box');
    var captionText = E('p', 'caption-text is-empty');
    captionText.setAttribute('aria-live', 'off');
    captionBox.appendChild(captionText);

    var controls = E('div', 'controls');
    controls.setAttribute('role', 'group');
    controls.setAttribute('aria-label', 'Video controls');
    var backBtn = E('button', '', 'Back 5 s');
    backBtn.type = 'button';
    backBtn.setAttribute('aria-label', 'Back 5 seconds');
    var playBtn = E('button', 'play-button', 'Play');
    playBtn.type = 'button';
    var forwardBtn = E('button', '', 'Forward 5 s');
    forwardBtn.type = 'button';
    forwardBtn.setAttribute('aria-label', 'Forward 5 seconds');

    var seekWrap = E('div', 'seek-wrap');
    var seek = E('input', 'seek');
    seek.type = 'range';
    seek.min = '0';
    seek.max = '0';
    seek.step = '0.01';
    seek.value = '0';
    seek.setAttribute('aria-label', 'Seek video');
    var time = E('span', 'time', '0:00 / 0:00');
    seekWrap.appendChild(seek);
    seekWrap.appendChild(time);

    var prevBtn = E('button', '', 'Prev caption');
    prevBtn.type = 'button';
    prevBtn.setAttribute('aria-label', 'Previous caption');
    var nextBtn = E('button', '', 'Next caption');
    nextBtn.type = 'button';
    nextBtn.setAttribute('aria-label', 'Next caption');

    var volumeWrap = E('div', 'volume-wrap');
    var muteBtn = E('button', '', 'Mute');
    muteBtn.type = 'button';
    muteBtn.setAttribute('aria-pressed', 'false');
    var volume = E('input', 'volume');
    volume.type = 'range';
    volume.min = '0';
    volume.max = '1';
    volume.step = '0.05';
    volume.value = '1';
    volume.setAttribute('aria-label', 'Volume');
    volumeWrap.appendChild(muteBtn);
    volumeWrap.appendChild(volume);

    var fsBtn = E('button', '', 'Full screen');
    fsBtn.type = 'button';

    controls.appendChild(backBtn);
    controls.appendChild(playBtn);
    controls.appendChild(forwardBtn);
    controls.appendChild(seekWrap);
    controls.appendChild(prevBtn);
    controls.appendChild(nextBtn);
    controls.appendChild(volumeWrap);
    controls.appendChild(fsBtn);

    shell.appendChild(stage);
    shell.appendChild(holdPanel);
    shell.appendChild(captionBox);
    shell.appendChild(controls);
    mount.appendChild(shell);

    this.shell = shell;
    this.stage = stage;
    this.video = video;
    this.outlineEl = outline;
    this.holdPanel = holdPanel;
    this.holdLabel = holdLabel;
    this.holdReason = holdReason;
    this.readyBtn = readyBtn;
    this.longerBtn = longerBtn;
    this.holdHint = holdHint;
    this.captionBox = captionBox;
    this.captionText = captionText;
    this.controls = controls;
    this.backBtn = backBtn;
    this.playBtn = playBtn;
    this.forwardBtn = forwardBtn;
    this.seek = seek;
    this.timeEl = time;
    this.prevBtn = prevBtn;
    this.nextBtn = nextBtn;
    this.muteBtn = muteBtn;
    this.volume = volume;
    this.fsBtn = fsBtn;
  };

  Player.prototype._bind = function () {
    var self = this;
    var v = this.video;

    this.shell.addEventListener('pointerdown', function () {
      self._activate();
    });
    this.shell.addEventListener('focusin', function () {
      self._activate();
    });

    this.playBtn.addEventListener('click', function () {
      if (self.hold) {
        self._endHold('ready');
        return;
      }
      if (self.outline) {
        self._finishOutline(true);
        return;
      }
      self.togglePlay();
    });
    this.backBtn.addEventListener('click', function () { self.seekBy(-5); });
    this.forwardBtn.addEventListener('click', function () { self.seekBy(5); });
    this.prevBtn.addEventListener('click', function () { self.prevCaption(); });
    this.nextBtn.addEventListener('click', function () { self.nextCaption(); });
    this.readyBtn.addEventListener('click', function () { self._endHold('ready'); });
    this.longerBtn.addEventListener('click', function () {
      if (!self.hold) return;
      self.hold.total += 3;
      self._updateHoldPanel();
      self._status('Holding for 3 more seconds.');
    });

    this.muteBtn.addEventListener('click', function () {
      self.video.muted = !self.video.muted;
      self._updateVolumeUi();
    });
    this.volume.addEventListener('input', function () {
      var val = Number(self.volume.value);
      if (!Number.isFinite(val)) val = 1;
      self.video.volume = Math.max(0, Math.min(1, val));
      self.video.muted = self.video.volume === 0;
      self._updateVolumeUi();
    });
    this.fsBtn.addEventListener('click', function () {
      self.toggleFullscreen();
    });
    document.addEventListener('fullscreenchange', function () {
      if (root.document && root.document.fullscreenElement === self.shell) {
        self.fsBtn.textContent = 'Exit full screen';
      } else {
        self.fsBtn.textContent = 'Full screen';
        if (self.outline) self._positionOutline();
      }
    });

    this.seek.addEventListener('pointerdown', function () { self._seekDragging = true; });
    root.addEventListener('pointerup', function () { self._seekDragging = false; });
    this.seek.addEventListener('input', function () {
      var t = Number(self.seek.value);
      if (!Number.isFinite(t)) return;
      var wasHolding = !!self.hold;
      if (self.hold) self._cancelHold();
      if (self.outline) self._hideOutline();
      if (wasHolding) self.video.pause();
      self.video.currentTime = Math.max(0, Math.min(self.duration || t, t));
      self._endedFired = false;
      self._resetDoneForTime(self.video.currentTime);
      self._updateCaption(true);
      self._updateTimeUi();
    });
    this.seek.addEventListener('change', function () {
      self._seekDragging = false;
    });

    v.addEventListener('loadedmetadata', function () {
      self._ready = true;
      self.duration = Number.isFinite(v.duration) ? v.duration : (self.options.duration || 0);
      self.seek.max = String(self.duration || 0);
      if (v.videoWidth && v.videoHeight) {
        self.stage.style.aspectRatio = v.videoWidth + ' / ' + v.videoHeight;
      }
      self._resetDoneForTime(v.currentTime);
      self._updateTimeUi();
      self._updateCaption(true);
      if (typeof self.options.onLoaded === 'function') {
        self.options.onLoaded({ duration: self.duration, width: v.videoWidth, height: v.videoHeight });
      }
    });
    v.addEventListener('durationchange', function () {
      if (Number.isFinite(v.duration) && v.duration > 0) {
        self.duration = v.duration;
        self.seek.max = String(v.duration);
        self._updateTimeUi();
      }
    });
    v.addEventListener('play', function () {
      self._endedFired = false;
      self._updateControls();
      self._startLoop();
    });
    v.addEventListener('pause', function () {
      self._updateControls();
      self._updateTimeUi();
    });
    v.addEventListener('seeked', function () {
      if (!self.hold) self._updateCaption(true);
      self._updateTimeUi();
    });
    v.addEventListener('ended', function () {
      if (self.hold || self.outline) return;
      self._updateControls();
      self._updateTimeUi();
      if (!self._endedFired) {
        self._endedFired = true;
        if (typeof self.options.onEnded === 'function') self.options.onEnded();
      }
    });
    v.addEventListener('volumechange', function () {
      self._updateVolumeUi();
    });
    v.addEventListener('error', function () {
      if (typeof self.options.onPlaybackError === 'function') {
        self.options.onPlaybackError();
      }
    });
  };

  Player.prototype._activate = function () {
    if (typeof this.options.onActivate === 'function') this.options.onActivate(this);
  };

  Player.prototype._status = function (text) {
    if (typeof this.options.onStatus === 'function') this.options.onStatus(text);
  };

  /* ---------- Data and modes ---------- */

  Player.prototype.setData = function (data) {
    data = data || {};
    if (data.cues) this.cues = data.cues.slice();
    if (data.actions) this.actions = data.actions.slice();
    if (data.holds) this.holds = data.holds.slice();
    if (data.wpm && Number.isFinite(Number(data.wpm))) this.wpm = Number(data.wpm);
    this._buildEvents();
    var wasHolding = !!this.hold;
    if (wasHolding) this._cancelHold();
    this._resetDoneForTime(this.video.currentTime || 0);
    this._captionKey = '';
    this._updateCaption(true);
    if (wasHolding && !this.video.paused) {
      // keep playing
    }
  };

  Player.prototype.setMode = function (mode, silent) {
    if (mode !== 'original' && mode !== 'every' && mode !== 'eyesup') mode = 'original';
    if (this.mode === mode && silent !== true) return;
    var hadHold = !!this.hold;
    if (this.hold) this._cancelHold();
    if (this.outline) this._hideOutline();
    this.mode = mode;
    this._resetDoneForTime(this.video.currentTime || 0);
    this._captionKey = '';
    this._updateCaption(true);
    this._updateControls();
    if (hadHold && this.options.resumeAfterModeChange !== false) {
      this._playVideo();
    }
    if (!silent) this._status('Playback mode: ' + (mode === 'original' ? 'Original' : mode === 'every' ? 'Pause at every caption' : 'EyesUp') + '.');
  };

  Player.prototype.getMode = function () {
    return this.mode;
  };

  Player.prototype.setWpm = function (wpm) {
    if (!Number.isFinite(Number(wpm))) return;
    this.wpm = Number(wpm);
    this._buildEvents();
    var wasHolding = !!this.hold;
    if (wasHolding) this._cancelHold();
    this._resetDoneForTime(this.video.currentTime || 0);
    this._captionKey = '';
    this._updateCaption(true);
  };

  Player.prototype.setCaptionSize = function (px) {
    var size = Number(px);
    if (!Number.isFinite(size)) return;
    this.captionBox.style.fontSize = size + 'px';
    this.captionBox.style.setProperty('--caption-size', size + 'px');
  };

  Player.prototype._buildEvents = function () {
    var holds = [];
    var sorted = (this.holds || []).filter(function (h) {
      return h && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.seconds)) && Number(h.seconds) > 0;
    }).map(function (h) {
      return {
        at: Number(h.at),
        seconds: Number(h.seconds),
        reason: h.reason || '',
        cueIndex: (typeof h.cueIndex === 'number' ? h.cueIndex : null),
        actionIndex: h.actionIndex,
        box: h.box || null
      };
    }).sort(function (a, b) { return a.at - b.at; });

    for (var i = 0; i < sorted.length; i += 1) {
      var h = sorted[i];
      var last = holds.length ? holds[holds.length - 1] : null;
      if (last && Math.abs(h.at - last.at) < 0.0005) {
        last.seconds += h.seconds;
        last.box = mergeBoxes(last.box, h.box);
        if (last.cueIndex === null && h.cueIndex !== null) last.cueIndex = h.cueIndex;
      } else {
        holds.push({
          at: h.at,
          seconds: h.seconds,
          reason: h.reason,
          cueIndex: h.cueIndex,
          actionIndex: h.actionIndex,
          box: h.box
        });
      }
    }
    this.playbackHolds = holds;

    var events = [];
    for (var ci = 0; ci < this.cues.length; ci += 1) {
      var cue = this.cues[ci];
      var start = Number(cue.start);
      var end = Number(cue.end);
      if (!Number.isFinite(start) || !Number.isFinite(end) || !(end > start)) continue;
      var read = readingSeconds(cue.text, this.wpm);
      var missing = read - (end - start);
      // Pause at every caption end. The pause matches the missing reading
      // time, with a short minimum so the stop is visible and not a flicker.
      events.push({ at: end, seconds: Math.max(0.4, missing), cueIndex: ci });
    }
    events.sort(function (a, b) { return a.at - b.at; });
    var grouped = [];
    for (var e = 0; e < events.length; e += 1) {
      var ev = events[e];
      var prev = grouped.length ? grouped[grouped.length - 1] : null;
      if (prev && Math.abs(ev.at - prev.at) < 0.0005) {
        prev.seconds += ev.seconds;
      } else {
        grouped.push({ at: ev.at, seconds: ev.seconds, cueIndex: ev.cueIndex });
      }
    }
    this.everyEvents = grouped;
  };

  Player.prototype._resetDoneForTime = function (t) {
    this.doneHolds = {};
    this.doneEvery = {};
    for (var i = 0; i < this.playbackHolds.length; i += 1) {
      if (this.playbackHolds[i].at < t - 0.06) this.doneHolds[i] = true;
    }
    for (var j = 0; j < this.everyEvents.length; j += 1) {
      if (this.everyEvents[j].at < t - 0.06) this.doneEvery[j] = true;
    }
  };

  /* ---------- Loading and playback ---------- */

  Player.prototype.load = function (src, opts) {
    opts = opts || {};
    var self = this;
    var v = this.video;
    this._ready = false;
    this.duration = opts.duration || 0;
    return new Promise(function (resolve, reject) {
      var settled = false;
      function cleanup() {
        v.removeEventListener('loadedmetadata', onOk);
        v.removeEventListener('error', onErr);
      }
      function onOk() {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({ duration: self.duration, width: v.videoWidth, height: v.videoHeight });
      }
      function onErr() {
        if (settled) return;
        settled = true;
        cleanup();
        var code = v.error && v.error.code;
        var detail = code === 4 ? 'the format is not supported or the file is damaged' :
          code === 3 ? 'the browser could not decode it' :
          code === 2 ? 'the file could not be loaded' : 'the browser could not read it';
        reject(new Error('This video cannot be read (' + detail + '). Try a WebM or MP4 file.'));
      }
      v.addEventListener('loadedmetadata', onOk);
      v.addEventListener('error', onErr);
      if (opts.crossOrigin) {
        v.crossOrigin = opts.crossOrigin;
      } else {
        v.removeAttribute('crossorigin');
      }
      v.src = src;
      try { v.load(); } catch (err) { onErr(); }
    });
  };

  Player.prototype._playVideo = function () {
    var self = this;
    var v = this.video;
    if (v.ended || (this.duration && v.currentTime >= this.duration - 0.02 && !this.hold)) {
      v.currentTime = 0;
      this._endedFired = false;
      this._resetDoneForTime(0);
      this._captionKey = '';
    }
    var p = v.play();
    if (p && typeof p.catch === 'function') {
      p.catch(function () {
        self._updateControls();
      });
    }
    this._startLoop();
  };

  Player.prototype.play = function () {
    if (this.hold) {
      this._endHold('ready');
      return;
    }
    if (this.outline) {
      this._finishOutline(true);
      return;
    }
    this._playVideo();
  };

  Player.prototype.pause = function () {
    if (this.hold) {
      this._cancelHold();
    }
    if (this.outline) this._hideOutline();
    this.video.pause();
    this._updateControls();
  };

  Player.prototype.togglePlay = function () {
    if (this.hold) {
      this._endHold('ready');
      return;
    }
    if (this.video.paused) this.play();
    else this.pause();
  };

  Player.prototype.seekTo = function (t, opts) {
    opts = opts || {};
    var target = Number(t);
    if (!Number.isFinite(target)) return;
    var max = this.duration || this.video.duration || 0;
    target = Math.max(0, Math.min(max > 0 ? max - 0.001 : target, target));
    var wasHolding = !!this.hold;
    if (this.hold) this._cancelHold();
    if (this.outline) this._hideOutline();
    if (wasHolding) this.video.pause();
    this.video.currentTime = target;
    this._endedFired = false;
    this._resetDoneForTime(target);
    this._captionKey = '';
    this._updateCaption(true);
    this._updateTimeUi();
    if (opts.autoplay) this._playVideo();
  };

  Player.prototype.seekBy = function (delta) {
    var t = (this.video.currentTime || 0) + delta;
    this.seekTo(t);
  };

  Player.prototype.prevCaption = function () {
    var t = this.video.currentTime || 0;
    var target = 0;
    for (var i = 0; i < this.cues.length; i += 1) {
      if (this.cues[i].start < t - 0.25) target = this.cues[i].start;
      else break;
    }
    this.seekTo(target);
  };

  Player.prototype.nextCaption = function () {
    var t = this.video.currentTime || 0;
    var target = this.duration || t;
    for (var i = 0; i < this.cues.length; i += 1) {
      if (this.cues[i].start > t + 0.05) {
        target = this.cues[i].start;
        break;
      }
    }
    this.seekTo(target);
  };

  Player.prototype.toggleFullscreen = function () {
    var shell = this.shell;
    if (document.fullscreenElement === shell) {
      if (document.exitFullscreen) document.exitFullscreen();
      return;
    }
    if (shell.requestFullscreen) {
      shell.requestFullscreen().catch(function () {});
    } else if (shell.webkitRequestFullscreen) {
      shell.webkitRequestFullscreen();
    }
  };

  /* ---------- Loop and holds ---------- */

  Player.prototype._startLoop = function () {
    if (this._running) return;
    this._running = true;
    var self = this;
    this._raf = root.requestAnimationFrame(function (ts) { self._loop(ts); });
  };

  Player.prototype._loop = function (ts) {
    var self = this;
    if (!this._running) return;
    if (!this.hold && !this.outline && this.video.paused) {
      this._running = false;
      return;
    }
    if (this.outline) {
      if (ts >= this.outline.endAt) {
        this._finishOutline(true);
      } else {
        this._positionOutline();
      }
    } else if (this.hold) {
      this._tickHold(ts);
    } else if (!this.video.paused) {
      this._checkTriggers();
    }
    this._updateTimeUi();
    if (!this.hold) this._updateCaption(false);
    if (!this._running) return;
    this._raf = root.requestAnimationFrame(function (next) { self._loop(next); });
  };

  Player.prototype._checkTriggers = function () {
    var t = this.video.currentTime || 0;
    var list = null;
    var done = null;
    var kind = null;
    if (this.mode === 'eyesup') {
      list = this.playbackHolds;
      done = this.doneHolds;
      kind = 'eyesup';
    } else if (this.mode === 'every') {
      list = this.everyEvents;
      done = this.doneEvery;
      kind = 'every';
    } else {
      return;
    }
    for (var i = 0; i < list.length; i += 1) {
      if (done[i]) continue;
      var entry = list[i];
      if (entry.at < t - 0.06) {
        done[i] = true;
        continue;
      }
      if (entry.at > t + 0.02) break;
      done[i] = true;
      this._startHold(entry, kind, i);
      return;
    }
  };

  Player.prototype._startHold = function (entry, kind, index) {
    var v = this.video;
    this._wasPlayingBeforeHold = true;
    v.pause();
    // Freeze on the frame that is already showing. Seeking by a few
    // hundredths here makes some browsers flash black for a moment.
    var nowT = v.currentTime || 0;
    if (nowT > entry.at + 0.05 || nowT < entry.at - 0.15) {
      try { v.currentTime = Math.max(0, Math.min(this.duration || entry.at, entry.at)); } catch (err) { /* ignore */ }
    }
    var cueIndex = entry.cueIndex;
    if (cueIndex === null || cueIndex === undefined || !this.cues[cueIndex]) {
      // Fall back to whichever caption is on screen at this time.
      cueIndex = this._activeCueIndices(entry.at)[0];
      if (cueIndex === undefined) cueIndex = null;
    }
    var cue = cueIndex !== null ? this.cues[cueIndex] : null;
    var words = [];
    var wordDuration = 0.2;
    if (cue) {
      words = String(cue.text || '').trim().split(/\s+/).filter(Boolean);
      wordDuration = readingSeconds(cue.text, this.wpm) / Math.max(1, words.length);
    }
    this.hold = {
      kind: kind,
      index: index,
      entry: entry,
      at: entry.at,
      total: entry.seconds,
      startWall: root.performance ? root.performance.now() : Date.now(),
      elapsed: 0,
      cueIndex: cueIndex,
      words: words,
      wordDuration: wordDuration,
      box: entry.box || null
    };
    this.holdLabel.textContent = kind === 'every' ? 'Paused at the end of the caption' : 'Paused so you can read';
    this.holdReason.textContent = describeReason(entry, kind);
    this.holdPanel.hidden = false;
    this.holdHint.textContent = kind === 'every'
      ? 'Press Space or Ready to continue. Hold longer keeps it paused.'
      : 'Press Space or Ready to continue. Ready outlines the change for a moment first.';
    try {
      if (this.readyBtn && typeof this.readyBtn.focus === 'function') {
        this.readyBtn.focus({ preventScroll: true });
      }
    } catch (err) { /* ignore focus errors */ }
    this._captionKey = '';
    this._highlightIndex = -1;
    this._updateCaption(true);
    this._updateHoldPanel();
    this._updateControls();
    this._ensureShellVisible();
    this._startLoop();
    var cueText = cue ? cue.text : '';
    this._status((kind === 'every' ? 'Paused at the end of the caption.' : 'Paused so you can read.') +
      (cueText ? ' ' + cueText : ''));
  };

  Player.prototype._ensureShellVisible = function () {
    if (!this.shell || !this.shell.getBoundingClientRect) return;
    var rect = this.shell.getBoundingClientRect();
    var vh = root.innerHeight || (root.document && root.document.documentElement && root.document.documentElement.clientHeight) || 0;
    if (!vh) return;
    if (rect.top >= 0 && rect.bottom <= vh) return;
    var reduce = !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try {
      this.shell.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    } catch (err) {
      try { this.shell.scrollIntoView(false); } catch (err2) { /* ignore */ }
    }
  };

  Player.prototype._tickHold = function (ts) {
    var h = this.hold;
    if (!h) return;
    var now = ts || (root.performance ? root.performance.now() : Date.now());
    h.elapsed = Math.max(0, (now - h.startWall) / 1000);
    if (h.elapsed >= h.total) {
      this._endHold('timer');
      return;
    }
    this._updateHoldHighlight(h.elapsed);
    this._updateHoldPanel();
  };

  Player.prototype._updateHoldHighlight = function (elapsed) {
    var h = this.hold;
    if (!h || !h.words.length) return;
    var idx = Math.min(h.words.length - 1, Math.floor(elapsed / Math.max(0.05, h.wordDuration)));
    if (idx === this._highlightIndex) return;
    this._highlightIndex = idx;
    var spans = this.captionText.querySelectorAll('.word');
    for (var i = 0; i < spans.length; i += 1) {
      spans[i].classList.toggle('is-read', i <= idx);
      spans[i].classList.toggle('is-current', i === idx);
    }
  };

  Player.prototype._updateHoldPanel = function () {
    if (!this.hold) return;
    var left = Math.max(0, this.hold.total - this.hold.elapsed);
    this.holdHint.textContent = Math.ceil(left) + ' s planned. Press Space or Ready to continue, or hold longer.';
  };

  Player.prototype._endHold = function (how) {
    var h = this.hold;
    if (!h) return;
    var hadFocus = this.holdPanel.contains(document.activeElement);
    this.hold = null;
    this.holdPanel.hidden = true;
    if (hadFocus) {
      try { this.playBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    this._highlightIndex = -1;
    this._captionKey = '';
    this._updateControls();
    this._status(how === 'timer' ? 'Reading time is over. Playing the action.' : 'Continuing.');
    var v = this.video;
    var atEnd = v.ended || (this.duration && (v.currentTime || 0) >= this.duration - 0.03);
    if (h.kind === 'eyesup' && h.box && !atEnd) {
      this._showOutline(h.box);
      this._resumeAfterOutline = true;
      this._startLoop();
    } else {
      this._updateCaption(true);
      if (atEnd) {
        this._fireEnded();
      } else {
        this._playVideo();
      }
    }
  };

  Player.prototype._cancelHold = function () {
    if (!this.hold) return;
    var hadFocus = this.holdPanel.contains(document.activeElement);
    this.hold = null;
    this.holdPanel.hidden = true;
    if (hadFocus) {
      try { this.playBtn.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
    }
    this._highlightIndex = -1;
    this._captionKey = '';
    this._updateControls();
    this._updateCaption(true);
  };

  Player.prototype._fireEnded = function () {
    if (this._endedFired) return;
    this._endedFired = true;
    this._updateControls();
    if (typeof this.options.onEnded === 'function') this.options.onEnded();
  };

  /* ---------- Outline ---------- */

  Player.prototype._showOutline = function (box) {
    this.outline = { box: box, endAt: (root.performance ? root.performance.now() : Date.now()) + 600 };
    this.outlineEl.hidden = false;
    this.outlineEl.classList.toggle('has-label', !!box && box.h !== undefined);
    this._positionOutline();
  };

  Player.prototype._positionOutline = function () {
    if (!this.outline) return;
    var box = this.outline.box;
    if (!box) {
      this.outlineEl.hidden = true;
      return;
    }
    var v = this.video;
    var elW = v.clientWidth || this.stage.clientWidth;
    var elH = v.clientHeight || this.stage.clientHeight;
    var vw = v.videoWidth || 16;
    var vh = v.videoHeight || 9;
    if (!elW || !elH) return;
    var scale = Math.min(elW / vw, elH / vh);
    var dw = vw * scale;
    var dh = vh * scale;
    var offX = (elW - dw) / 2;
    var offY = (elH - dh) / 2;
    var pad = 3;
    var left = offX + box.x * dw - pad;
    var top = offY + box.y * dh - pad;
    var width = box.w * dw + pad * 2;
    var height = box.h * dh + pad * 2;
    left = Math.max(0, left);
    top = Math.max(0, top);
    width = Math.min(elW - left, width);
    height = Math.min(elH - top, height);
    this.outlineEl.style.left = left + 'px';
    this.outlineEl.style.top = top + 'px';
    this.outlineEl.style.width = Math.max(8, width) + 'px';
    this.outlineEl.style.height = Math.max(8, height) + 'px';
  };

  Player.prototype._hideOutline = function () {
    this.outline = null;
    this._resumeAfterOutline = false;
    this.outlineEl.hidden = true;
  };

  Player.prototype._finishOutline = function (resume) {
    if (!this.outline) return;
    this._hideOutline();
    if (resume) {
      var v = this.video;
      if (v.ended || (this.duration && (v.currentTime || 0) >= this.duration - 0.03)) {
        this._updateCaption(true);
        this._fireEnded();
      } else {
        this._playVideo();
      }
    }
    this._updateControls();
    this._startLoop();
  };

  root.addEventListener('resize', function () {
    // outline positions are recalculated while visible in the loop below
  });

  /* ---------- Captions ---------- */

  Player.prototype._activeCueIndices = function (t) {
    var out = [];
    for (var i = 0; i < this.cues.length; i += 1) {
      var c = this.cues[i];
      if (t >= c.start - 0.0005 && t < c.end - 0.0005) out.push(i);
    }
    return out;
  };

  Player.prototype.getActiveCue = function () {
    if (this.hold && this.hold.cueIndex !== null && this.cues[this.hold.cueIndex]) {
      return { index: this.hold.cueIndex, cue: this.cues[this.hold.cueIndex] };
    }
    var t = this.video.currentTime || 0;
    var ids = this._activeCueIndices(t);
    if (!ids.length) return null;
    return { index: ids[0], cue: this.cues[ids[0]] };
  };

  Player.prototype._updateCaption = function (force) {
    var targetCue = null;
    var key = '';
    var highlightMode = false;
    if (this.hold) {
      if (this.hold.cueIndex !== null && this.cues[this.hold.cueIndex]) {
        targetCue = this.cues[this.hold.cueIndex];
        key = 'hold:' + this.hold.cueIndex + ':' + this.hold.words.join('|');
        highlightMode = true;
      } else {
        key = 'hold:none';
      }
    } else {
      var t = this.video.currentTime || 0;
      var ids = this._activeCueIndices(t);
      if (ids.length) {
        key = 'cues:' + ids.join(',');
        if (key !== this._captionKey || force) {
          var texts = ids.map(function (i) { return this.cues[i].text; }, this);
          this.captionText.textContent = texts.join(' ');
          this.captionText.classList.remove('is-empty');
        }
        this._captionKey = key;
        return;
      }
      key = 'none';
      if (key !== this._captionKey || force) {
        this.captionText.textContent = '';
        this.captionText.classList.add('is-empty');
      }
      this._captionKey = key;
      return;
    }

    if (key === this._captionKey && !force) return;
    this._captionKey = key;
    this.captionText.textContent = '';
    if (!targetCue) {
      this.captionText.classList.add('is-empty');
      return;
    }
    this.captionText.classList.remove('is-empty');
    if (!highlightMode) {
      this.captionText.textContent = targetCue.text;
      return;
    }
    var words = this.hold.words;
    this._captionWords = [];
    for (var i = 0; i < words.length; i += 1) {
      if (i > 0) this.captionText.appendChild(document.createTextNode(' '));
      var span = E('span', 'word', words[i]);
      this.captionText.appendChild(span);
      this._captionWords.push(span);
    }
    this._highlightIndex = -1;
    this._updateHoldHighlight(this.hold.elapsed || 0);
  };

  /* ---------- UI updates ---------- */

  Player.prototype._updateControls = function () {
    if (this.hold) {
      this.playBtn.textContent = 'Play';
      this.playBtn.setAttribute('aria-label', 'Continue playing');
    } else if (this.video.paused) {
      this.playBtn.textContent = 'Play';
      this.playBtn.setAttribute('aria-label', 'Play');
    } else {
      this.playBtn.textContent = 'Pause';
      this.playBtn.setAttribute('aria-label', 'Pause');
    }
  };

  Player.prototype._updateTimeUi = function () {
    var t = this.video.currentTime || 0;
    var dur = this.duration || (Number.isFinite(this.video.duration) ? this.video.duration : 0);
    if (!this._seekDragging) {
      var max = dur || 1;
      var val = Math.max(0, Math.min(max, t));
      this.seek.max = String(dur || 0);
      this.seek.value = String(val);
    }
    this.timeEl.textContent = formatTime(t) + ' / ' + formatTime(dur);
  };

  Player.prototype._updateVolumeUi = function () {
    var muted = this.video.muted || this.video.volume === 0;
    this.muteBtn.textContent = muted ? 'Unmute' : 'Mute';
    this.muteBtn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    this.muteBtn.setAttribute('aria-label', muted ? 'Unmute' : 'Mute');
    if (!muted) this.volume.value = String(this.video.volume);
  };

  /* ---------- Keyboard ---------- */

  Player.prototype.handleShortcut = function (event) {
    var key = event.key;
    if (key === ' ' || key === 'Spacebar') {
      event.preventDefault();
      if (this.hold) {
        this._endHold('ready');
      } else if (this.outline) {
        this._finishOutline(true);
      } else {
        this.togglePlay();
      }
      return true;
    }
    if (key === 'ArrowLeft') {
      event.preventDefault();
      this.seekBy(-5);
      return true;
    }
    if (key === 'ArrowRight') {
      event.preventDefault();
      this.seekBy(5);
      return true;
    }
    if (key === 'p' || key === 'P') {
      event.preventDefault();
      this.prevCaption();
      return true;
    }
    if (key === 'n' || key === 'N') {
      event.preventDefault();
      this.nextCaption();
      return true;
    }
    if (key === 'm' || key === 'M') {
      event.preventDefault();
      this.video.muted = !this.video.muted;
      this._updateVolumeUi();
      return true;
    }
    if (key === 'f' || key === 'F') {
      event.preventDefault();
      this.toggleFullscreen();
      return true;
    }
    if (key === 'r' || key === 'R') {
      if (this.hold) {
        event.preventDefault();
        this._endHold('ready');
        return true;
      }
    }
    return false;
  };

  Player.prototype.destroy = function () {
    if (this.video) {
      try { this.video.pause(); } catch (err) { /* ignore */ }
    }
    this._running = false;
    if (this._raf) root.cancelAnimationFrame(this._raf);
    if (this.shell && this.shell.parentNode) this.shell.parentNode.removeChild(this.shell);
  };

  Player.formatTime = formatTime;
  root.EyesUpPlayer = Player;
})(window);
