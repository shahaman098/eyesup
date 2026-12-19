/*
 * EyesUp frame analysis.
 * Seeks a hidden, muted copy of the video five times a second, draws each
 * frame to a 96x54 canvas, compares greyscale pixels with the previous
 * sample, and builds samples { t, share, box }.
 * Boxes are normalised to the frame: { x, y, w, h } in 0..1.
 */
(function (root) {
  'use strict';

  var WIDTH = 96;
  var HEIGHT = 54;
  var STEP = 0.2;
  var PIXEL_THRESHOLD = 18;

  function abortError() {
    var err = new Error('Analysis cancelled.');
    err.name = 'AbortError';
    return err;
  }

  function createToken() {
    return {
      cancelled: false,
      cancel: function () {
        this.cancelled = true;
      }
    };
  }

  function waitForEvent(el, name, timeoutMs, token) {
    return new Promise(function (resolve, reject) {
      var timer = null;
      function cleanup() {
        el.removeEventListener(name, onDone);
        el.removeEventListener('error', onError);
        if (timer) clearTimeout(timer);
      }
      function onDone() {
        cleanup();
        if (token && token.cancelled) reject(abortError());
        else resolve();
      }
      function onError() {
        cleanup();
        var code = el.error && el.error.code;
        var detail = code === 4 ? 'the format is not supported or the file is damaged' :
          code === 3 ? 'the browser could not decode it' :
          code === 2 ? 'the file could not be loaded' : 'the browser could not read it';
        reject(new Error('This video cannot be read (' + detail + '). Try a WebM or MP4 file.'));
      }
      el.addEventListener(name, onDone, { once: true });
      el.addEventListener('error', onError, { once: true });
      timer = setTimeout(function () {
        cleanup();
        if (token && token.cancelled) reject(abortError());
        else reject(new Error('This video took too long to respond. It may be damaged or the connection may be slow.'));
      }, timeoutMs);
    });
  }

  function waitUntilLoaded(video, token, timeoutMs) {
    if (video.readyState >= 1 && Number.isFinite(video.duration)) {
      return Promise.resolve();
    }
    return waitForEvent(video, 'loadedmetadata', timeoutMs || 20000, token);
  }

  function seekTo(video, t, token, timeoutMs) {
    if (Math.abs(video.currentTime - t) < 0.0005 && video.readyState >= 2) {
      return Promise.resolve();
    }
    var done = waitForEvent(video, 'seeked', timeoutMs || 8000, token);
    try {
      video.currentTime = t;
    } catch (err) {
      return Promise.reject(new Error('This video cannot be read. Seeking inside it failed.'));
    }
    return done;
  }

  /*
   * Fetching the file into a blob URL makes seeking work on every static
   * server, including `python3 -m http.server`, which does not support
   * HTTP range requests. Blob URLs are already seekable and are kept as is.
   */
  function prepareSource(src, token) {
    if (typeof src !== 'string' || /^(blob:|data:)/i.test(src)) {
      return Promise.resolve({ url: src, objectUrl: null });
    }
    if (token.cancelled) return Promise.reject(abortError());
    return fetch(src).then(function (res) {
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.blob();
    }).then(function (blob) {
      if (token.cancelled) throw abortError();
      if (!blob || !blob.size) throw new Error('the file is empty');
      return { url: URL.createObjectURL(blob), objectUrl: true };
    }).catch(function (err) {
      if (err && err.name === 'AbortError') throw err;
      if (token.cancelled) throw abortError();
      throw new Error('This video cannot be loaded (' + ((err && err.message) || 'the file could not be fetched') + '). Check that the file exists and can be played in this browser.');
    });
  }

  function analyseVideo(src, options) {
    options = options || {};
    var token = options.token || createToken();
    return prepareSource(src, token).then(function (prepared) {
      if (token.cancelled) {
        if (prepared.objectUrl) URL.revokeObjectURL(prepared.url);
        throw abortError();
      }
      return analyseSource(prepared.url, options, token, prepared.objectUrl);
    });
  }

  function analyseSource(src, options, token, revokeObjectUrl) {
    var onProgress = typeof options.onProgress === 'function' ? options.onProgress : function () {};
    var crossOrigin = options.crossOrigin || null;

    var video = document.createElement('video');
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.setAttribute('aria-hidden', 'true');
    video.tabIndex = -1;
    if (crossOrigin) video.crossOrigin = crossOrigin;
    video.style.position = 'fixed';
    video.style.left = '-10000px';
    video.style.top = '0';
    video.style.width = '2px';
    video.style.height = '2px';
    video.style.opacity = '0';
    video.style.pointerEvents = 'none';

    var canvas = document.createElement('canvas');
    canvas.width = WIDTH;
    canvas.height = HEIGHT;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      if (revokeObjectUrl) {
        try { URL.revokeObjectURL(src); } catch (err) { /* ignore */ }
      }
      return Promise.reject(new Error('This browser cannot analyse video frames on a canvas.'));
    }

    return new Promise(function (resolve, reject) {
      var settled = false;
      var previousGrey = null;
      var samples = [];

      function finish(fn, value) {
        if (settled) return;
        settled = true;
        try {
          video.pause();
          video.removeAttribute('src');
          video.load();
        } catch (err) { /* ignore cleanup errors */ }
        if (video.parentNode) video.parentNode.removeChild(video);
        if (revokeObjectUrl) {
          try { URL.revokeObjectURL(src); } catch (err) { /* ignore */ }
        }
        fn(value);
      }

      function checkCancelled() {
        if (token.cancelled) throw abortError();
      }

      function sampleFrame(t, index, total, duration) {
        return seekTo(video, t, token).then(function () {
          checkCancelled();
          if (!video.videoWidth || !video.videoHeight) {
            throw new Error('This video cannot be read: it has no picture.');
          }
          ctx.drawImage(video, 0, 0, WIDTH, HEIGHT);
          var data = ctx.getImageData(0, 0, WIDTH, HEIGHT).data;
          var grey = new Float32Array(WIDTH * HEIGHT);
          for (var p = 0, q = 0; p < data.length; p += 4, q += 1) {
            grey[q] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
          }

          var sample = { t: t, share: 0, box: null };
          if (previousGrey) {
            var changed = 0;
            var minX = WIDTH, minY = HEIGHT, maxX = -1, maxY = -1;
            for (var y = 0; y < HEIGHT; y += 1) {
              for (var x = 0; x < WIDTH; x += 1) {
                var i = y * WIDTH + x;
                if (Math.abs(grey[i] - previousGrey[i]) > PIXEL_THRESHOLD) {
                  changed += 1;
                  if (x < minX) minX = x;
                  if (x > maxX) maxX = x;
                  if (y < minY) minY = y;
                  if (y > maxY) maxY = y;
                }
              }
            }
            sample.share = changed / (WIDTH * HEIGHT);
            if (changed > 0) {
              sample.box = {
                x: minX / WIDTH,
                y: minY / HEIGHT,
                w: (maxX - minX + 1) / WIDTH,
                h: (maxY - minY + 1) / HEIGHT
              };
            }
          }
          previousGrey = grey;
          samples.push(sample);
          onProgress({
            done: index + 1,
            total: total,
            seconds: duration,
            sampleTime: t,
            progress: total ? (index + 1) / total : 1
          });
        });
      }

      video.addEventListener('error', function () {
        var code = video.error && video.error.code;
        var detail = code === 4 ? 'the format is not supported or the file is damaged' :
          code === 3 ? 'the browser could not decode it' :
          code === 2 ? 'the file could not be loaded' : 'the browser could not read it';
        finish(reject, new Error('This video cannot be read (' + detail + '). Try a WebM or MP4 file.'));
      });

      document.body.appendChild(video);
      video.src = src;
      try { video.load(); } catch (err) { /* ignore */ }

      Promise.resolve()
        .then(function () {
          return waitUntilLoaded(video, token, options.loadTimeoutMs || 20000);
        })
        .then(function () {
          checkCancelled();
          var duration = Number(video.duration);
          if (!Number.isFinite(duration) || duration <= 0) {
            throw new Error('This video cannot be read: its duration is unknown.');
          }
          var times = [];
          var last = -1;
          var count = Math.max(1, Math.ceil(duration / STEP));
          for (var i = 0; i < count; i += 1) {
            var t = Math.min(i * STEP, Math.max(0, duration - 0.05));
            if (t < 0) t = 0;
            if (t - last > 0.001) {
              times.push(t);
              last = t;
            }
          }
          if (duration > 0.15 && (!times.length || duration - 0.05 - times[times.length - 1] > 0.03)) {
            times.push(Math.max(0, duration - 0.05));
          }
          onProgress({ done: 0, total: times.length, seconds: duration, sampleTime: 0, progress: 0 });

          var chain = Promise.resolve();
          times.forEach(function (time, index) {
            chain = chain.then(function () {
              checkCancelled();
              return sampleFrame(time, index, times.length, duration);
            });
          });
          return chain.then(function () {
            checkCancelled();
            return {
              samples: samples,
              duration: duration,
              width: video.videoWidth || 0,
              height: video.videoHeight || 0,
              step: STEP
            };
          });
        })
        .then(function (result) {
          finish(resolve, result);
        })
        .catch(function (err) {
          finish(reject, err);
        });
    });
  }

  root.EyesUpAnalyse = {
    analyseVideo: analyseVideo,
    createToken: createToken,
    STEP: STEP,
    WIDTH: WIDTH,
    HEIGHT: HEIGHT
  };
})(typeof window !== 'undefined' ? window : globalThis);
