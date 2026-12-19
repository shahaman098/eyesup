/*
 * EyesUp re-timed video recorder.
 * Plays the video in real time in a hidden element, draws each frame with a
 * caption band below the picture, freezes during holds, captures silent audio
 * from Web Audio (never connected to speakers) and records a WebM file with
 * MediaRecorder. Runs at playback speed.
 */
(function (root) {
  'use strict';

  var OUT_WIDTH = 1280;
  var BAND_HEIGHT = 240;

  function pickMime() {
    if (!root.MediaRecorder) return null;
    var candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm'
    ];
    for (var i = 0; i < candidates.length; i += 1) {
      try {
        if (root.MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
      } catch (err) { /* ignore */ }
    }
    return null;
  }

  function isSupported() {
    return !!(root.MediaRecorder && root.HTMLCanvasElement &&
      root.HTMLCanvasElement.prototype.captureStream && pickMime());
  }

  function abortError() {
    var err = new Error('Recording cancelled.');
    err.name = 'AbortError';
    return err;
  }

  function readingSeconds(text, wpm) {
    var e = root.EyesUpEngine;
    if (e && typeof e.readingSeconds === 'function') {
      try { return e.readingSeconds(text, wpm); } catch (err) { /* fall through */ }
    }
    var words = String(text || '').trim().split(/\s+/).filter(Boolean).length;
    var rate = Number(wpm) > 0 ? Number(wpm) : 220;
    return Math.max(0.8, (words / rate) * 60);
  }

  function groupHolds(holds) {
    var list = (holds || []).filter(function (h) {
      return h && Number.isFinite(Number(h.at)) && Number.isFinite(Number(h.seconds)) && Number(h.seconds) > 0;
    }).map(function (h) {
      return {
        at: Number(h.at),
        seconds: Number(h.seconds),
        cueIndex: (typeof h.cueIndex === 'number' ? h.cueIndex : null)
      };
    }).sort(function (a, b) { return a.at - b.at; });
    var out = [];
    for (var i = 0; i < list.length; i += 1) {
      var h = list[i];
      var last = out.length ? out[out.length - 1] : null;
      if (last && Math.abs(h.at - last.at) < 0.0005) {
        last.seconds += h.seconds;
        if (last.cueIndex === null && h.cueIndex !== null) last.cueIndex = h.cueIndex;
      } else {
        out.push(h);
      }
    }
    return out;
  }

  function wrapWords(ctx, words, maxWidth) {
    var lines = [];
    var line = [];
    var lineWidth = 0;
    var spaceWidth = ctx.measureText(' ').width;
    for (var i = 0; i < words.length; i += 1) {
      var w = words[i];
      var width = ctx.measureText(w.text).width;
      var add = (line.length ? spaceWidth : 0) + width;
      if (line.length && lineWidth + add > maxWidth) {
        lines.push({ words: line, width: lineWidth });
        line = [];
        lineWidth = 0;
        add = width;
      }
      line.push({ text: w.text, width: width, index: w.index });
      lineWidth += add;
    }
    if (line.length) lines.push({ words: line, width: lineWidth });
    return lines;
  }

  function drawCaption(ctx, bandTop, cue, elapsed, wordDuration, holding) {
    ctx.fillStyle = '#fffdf8';
    ctx.fillRect(0, bandTop, OUT_WIDTH, BAND_HEIGHT);
    ctx.fillStyle = '#1b1b1f';
    ctx.fillRect(0, bandTop, OUT_WIDTH, 4);

    var top = bandTop + 22;
    if (holding) {
      ctx.fillStyle = '#fbe7bd';
      var label = 'Paused so you can read';
      ctx.font = '700 22px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
      var lw = ctx.measureText(label).width + 24;
      ctx.fillRect(36, top - 4, lw, 36);
      ctx.fillStyle = '#5c2e00';
      ctx.fillText(label, 48, top + 22);
      top += 48;
    }

    if (!cue) return;
    var tokens = String(cue.text || '').trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return;
    var words = tokens.map(function (w, i) { return { text: w, index: i }; });
    var sizes = [40, 34, 29, 25];
    var maxWidth = OUT_WIDTH - 72;
    var chosen = null;
    for (var s = 0; s < sizes.length; s += 1) {
      ctx.font = '600 ' + sizes[s] + 'px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
      var lines = wrapWords(ctx, words, maxWidth);
      var lineHeight = Math.round(sizes[s] * 1.3);
      if (lines.length * lineHeight <= bandTop + BAND_HEIGHT - top - 12) {
        chosen = { size: sizes[s], lines: lines, lineHeight: lineHeight };
        break;
      }
      if (s === sizes.length - 1) chosen = { size: sizes[s], lines: lines, lineHeight: lineHeight };
    }
    if (!chosen) return;
    var highlight = -1;
    if (holding && tokens.length) {
      highlight = Math.min(tokens.length - 1, Math.floor(elapsed / Math.max(0.05, wordDuration)));
    }
    ctx.font = '600 ' + chosen.size + 'px system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    ctx.textBaseline = 'top';
    var y = top;
    var spaceWidth = ctx.measureText(' ').width;
    for (var l = 0; l < chosen.lines.length; l += 1) {
      var line = chosen.lines[l];
      if (y + chosen.lineHeight > bandTop + BAND_HEIGHT) break;
      var x = 36;
      for (var w = 0; w < line.words.length; w += 1) {
        var word = line.words[w];
        if (holding && highlight >= 0 && word.index <= highlight) {
          ctx.fillStyle = word.index === highlight ? '#5c2e00' : '#f8d77d';
          ctx.fillRect(x - 3, y - 2, word.width + 6, chosen.lineHeight - 2);
          ctx.fillStyle = word.index === highlight ? '#ffffff' : '#1b1b1f';
        } else {
          ctx.fillStyle = '#1b1b1f';
        }
        ctx.fillText(word.text, x, y);
        x += word.width + spaceWidth;
      }
      y += chosen.lineHeight;
    }
    ctx.textBaseline = 'alphabetic';
  }

  function recordRetimed(options) {
    options = options || {};
    if (!isSupported()) {
      return Promise.reject(new Error('This browser cannot record video from a canvas. Use Chrome, Edge or Firefox to make a re-timed copy; the pause list and re-timed captions still work.'));
    }
    var mime = pickMime();
    var token = options.token || { cancelled: false, cancel: function () { this.cancelled = true; } };
    var onProgress = typeof options.onProgress === 'function' ? options.onProgress : function () {};
    var cues = options.cues || [];
    var holds = groupHolds(options.holds);
    var wpm = Number(options.wpm) > 0 ? Number(options.wpm) : 220;
    var duration = Number(options.duration) || 0;
    var added = holds.reduce(function (sum, h) { return sum + h.seconds; }, 0);

    var video = document.createElement('video');
    video.playsInline = true;
    video.preload = 'auto';
    video.muted = true;
    video.setAttribute('aria-hidden', 'true');
    video.tabIndex = -1;
    video.style.position = 'fixed';
    video.style.left = '-10000px';
    video.style.top = '0';
    video.style.width = '4px';
    video.style.height = '4px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';
    if (options.crossOrigin) video.crossOrigin = options.crossOrigin;

    var canvas = document.createElement('canvas');
    canvas.width = OUT_WIDTH;
    canvas.height = 720 + BAND_HEIGHT;
    var ctx = canvas.getContext('2d');
    if (!ctx) return Promise.reject(new Error('This browser cannot draw on a canvas.'));

    return new Promise(function (resolve, reject) {
      var settled = false;
      var recorder = null;
      var canvasStream = null;
      var audioCtx = options.audioContext || null;
      var ownAudioCtx = false;
      var dest = null;
      var gain = null;
      var source = null;
      var rafId = null;
      var stopTimer = null;
      var startWall = 0;
      var lastProgressSecond = -1;
      var picH = 720;
      var bandTop = 720;
      var holding = false;
      var holdEntry = null;
      var holdStart = 0;
      var holdElapsed = 0;
      var doneHolds = {};
      var nextHoldIndex = 0;
      var totalWall = 0;

      function cleanup() {
        if (rafId) root.cancelAnimationFrame(rafId);
        if (stopTimer) clearTimeout(stopTimer);
        try { video.pause(); } catch (err) { /* ignore */ }
        try { video.removeAttribute('src'); video.load(); } catch (err) { /* ignore */ }
        if (video.parentNode) video.parentNode.removeChild(video);
        if (canvasStream) {
          try { canvasStream.getTracks().forEach(function (t) { t.stop(); }); } catch (err) { /* ignore */ }
        }
        if (source) { try { source.disconnect(); } catch (err) { /* ignore */ } }
        if (gain) { try { gain.disconnect(); } catch (err) { /* ignore */ } }
        if (dest) {
          try { dest.stream.getTracks().forEach(function (t) { t.stop(); }); } catch (err) { /* ignore */ }
        }
        if (audioCtx && ownAudioCtx) {
          try { audioCtx.close(); } catch (err) { /* ignore */ }
        }
      }

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        if (recorder && recorder.state !== 'inactive') {
          try {
            recorder.onstop = null;
            recorder.ondataavailable = null;
            recorder.ondataerror = null;
            recorder.stop();
          } catch (err) { /* ignore */ }
        }
        cleanup();
        fn(value);
      }

      function activeCueAt(t) {
        for (var i = 0; i < cues.length; i += 1) {
          if (t >= cues[i].start - 0.0005 && t < cues[i].end - 0.0005) return cues[i];
        }
        return null;
      }

      function drawFrame(t, holdCue, elapsed, holdingNow) {
        ctx.fillStyle = '#111111';
        ctx.fillRect(0, 0, OUT_WIDTH, picH);
        var vw = video.videoWidth || 16;
        var vh = video.videoHeight || 9;
        var scale = Math.min(OUT_WIDTH / vw, picH / vh);
        var dw = vw * scale;
        var dh = vh * scale;
        var dx = (OUT_WIDTH - dw) / 2;
        var dy = (picH - dh) / 2;
        try {
          ctx.drawImage(video, dx, dy, dw, dh);
        } catch (err) { /* frame not ready yet: leave dark */ }

        var cue = holdCue || activeCueAt(t);
        var wordDuration = 0.2;
        if (holdCue) {
          var words = String(holdCue.text || '').trim().split(/\s+/).filter(Boolean);
          wordDuration = readingSeconds(holdCue.text, wpm) / Math.max(1, words.length);
        }
        drawCaption(ctx, bandTop, cue, elapsed, wordDuration, holdingNow);
      }

      function tick(now) {
        if (settled) return;
        if (token.cancelled) {
          finish(reject, abortError());
          return;
        }
        var t = video.currentTime || 0;
        if (!holding) {
          var h = holds[nextHoldIndex];
          if (h && t >= h.at - 0.025) {
            doneHolds[nextHoldIndex] = true;
            holding = true;
            holdEntry = h;
            holdStart = now;
            holdElapsed = 0;
            try { video.pause(); } catch (err) { /* ignore */ }
            if (t > h.at + 0.06 || t < h.at - 0.15) {
              try { video.currentTime = Math.max(0, Math.min(duration, h.at)); } catch (err) { /* ignore */ }
            }
            if (gain) gain.gain.value = 0;
            nextHoldIndex += 1;
          }
        } else {
          holdElapsed = (now - holdStart) / 1000;
          if (holdElapsed >= holdEntry.seconds) {
            holding = false;
            var resumeH = holds[nextHoldIndex];
            if (resumeH && (video.currentTime || 0) >= resumeH.at - 0.06) {
              // A hold was skipped or stacked at the same point; move past it.
              nextHoldIndex += 1;
            }
            if (gain) gain.gain.value = 1;
            if (!video.ended && (video.currentTime || 0) < duration - 0.02) {
              var pr = video.play();
              if (pr && pr.catch) pr.catch(function () {});
            }
          }
        }

        var contentT = video.currentTime || 0;
        var holdCue = null;
        if (holding && holdEntry) {
          holdCue = holdEntry.cueIndex !== null && cues[holdEntry.cueIndex]
            ? cues[holdEntry.cueIndex]
            : activeCueAt(holdEntry.at);
        }
        drawFrame(contentT, holdCue, holdElapsed, holding);

        var elapsedWall = (now - startWall) / 1000;
        var remaining = Math.max(0, totalWall - elapsedWall);
        if (Math.floor(remaining) !== lastProgressSecond) {
          lastProgressSecond = Math.floor(remaining);
          onProgress({
            elapsed: elapsedWall,
            total: totalWall,
            remaining: remaining,
            fraction: totalWall > 0 ? Math.min(1, elapsedWall / totalWall) : 0,
            holding: holding
          });
        }

        var ended = video.ended || (duration > 0 && contentT >= duration - 0.015);
        if (!holding && ended && recorder && recorder.state === 'recording') {
          // Let the last drawn frame reach the stream, then stop.
          stopTimer = setTimeout(function () {
            if (!settled && recorder && recorder.state !== 'inactive') {
              try { recorder.stop(); } catch (err) { /* ignore */ }
            }
          }, 220);
          rafId = null;
          return;
        }
        rafId = root.requestAnimationFrame(tick);
      }

      function startRecording() {
        if (token.cancelled) {
          finish(reject, abortError());
          return;
        }
        var vw = video.videoWidth || 16;
        var vh = video.videoHeight || 9;
        picH = Math.round(OUT_WIDTH * vh / vw);
        picH = Math.max(360, Math.min(960, picH));
        picH = picH - (picH % 2);
        bandTop = picH;
        canvas.width = OUT_WIDTH;
        canvas.height = picH + BAND_HEIGHT;
        duration = duration || video.duration || 0;
        totalWall = duration + added;

        // Audio: route the hidden element into a MediaStream destination only.
        // Nothing is connected to the speakers, so the capture is silent outside.
        try {
          var AC = root.AudioContext || root.webkitAudioContext;
          if (!audioCtx && AC) {
            audioCtx = new AC();
            ownAudioCtx = true;
          }
          if (audioCtx) {
            if (audioCtx.state === 'suspended' && audioCtx.resume) {
              try { audioCtx.resume(); } catch (err) { /* ignore */ }
            }
            source = audioCtx.createMediaElementSource(video);
            gain = audioCtx.createGain();
            gain.gain.value = 1;
            dest = audioCtx.createMediaStreamDestination();
            source.connect(gain);
            gain.connect(dest);
            video.muted = false;
            video.volume = 1;
          }
        } catch (audioErr) {
          // Fall back to a video-only recording if audio routing is not allowed.
          source = null;
          gain = null;
          dest = null;
          video.muted = true;
        }

        try {
          canvasStream = canvas.captureStream(25);
        } catch (err) {
          finish(reject, new Error('This browser cannot capture the canvas. Try Chrome, Edge or Firefox.'));
          return;
        }
        var tracks = canvasStream.getVideoTracks().slice();
        if (dest && dest.stream && dest.stream.getAudioTracks().length) {
          tracks = tracks.concat(dest.stream.getAudioTracks());
        }
        var stream = new MediaStream(tracks);
        try {
          recorder = new root.MediaRecorder(stream, {
            mimeType: mime,
            videoBitsPerSecond: 4000000,
            audioBitsPerSecond: 128000
          });
        } catch (err) {
          finish(reject, new Error('This browser cannot start the recorder.'));
          return;
        }
        var chunks = [];
        recorder.ondataavailable = function (ev) {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorder.onerror = function () {
          finish(reject, new Error('Recording failed in this browser.'));
        };
        recorder.onstop = function () {
          if (settled) return;
          settled = true;
          cleanup();
          var blob = new Blob(chunks, { type: mime.split(';')[0] || 'video/webm' });
          resolve(blob);
        };

        drawFrame(0, null, 0, false);
        try {
          recorder.start(1000);
        } catch (err) {
          finish(reject, new Error('This browser cannot start the recorder.'));
          return;
        }
        startWall = root.performance ? root.performance.now() : Date.now();
        onProgress({ elapsed: 0, total: totalWall, remaining: totalWall, fraction: 0, holding: false });
        var playPromise = video.play();
        if (playPromise && playPromise.catch) {
          playPromise.catch(function () {
            finish(reject, new Error('The video could not play for recording. Press Make a re-timed copy again.'));
          });
        }
        rafId = root.requestAnimationFrame(tick);
      }

      document.body.appendChild(video);
      video.addEventListener('loadedmetadata', function () {
        if (settled) return;
        if (token.cancelled) {
          finish(reject, abortError());
          return;
        }
        startRecording();
      }, { once: true });
      video.addEventListener('error', function () {
        var code = video.error && video.error.code;
        var detail = code === 4 ? 'the format is not supported' : 'the browser could not read it';
        finish(reject, new Error('This video cannot be recorded (' + detail + ').'));
      });
      video.src = options.src;
      try { video.load(); } catch (err) {
        finish(reject, new Error('This video cannot be recorded.'));
      }

      if (typeof options.onCancelReady === 'function') options.onCancelReady(function () { token.cancel(); });
    });
  }

  root.EyesUpRecorder = {
    isSupported: isSupported,
    recordRetimed: recordRetimed
  };
})(window);
