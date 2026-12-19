# EyesUp: build brief

Build a finished, working web app in THIS folder (`eyesup/`). Do not touch anything outside it. Do not commit, push, deploy or contact any outside service. Do not install packages globally.

## The problem, in one sentence
A deaf student learning a worked procedure from a captioned video must read the caption and watch the action at the same moment, and cannot do both, so they miss steps. Hearing classmates listen while they watch.

## The product, in one sentence
EyesUp finds the moments where a caption must be read while something on screen changes, freezes the picture BEFORE the change, lets the learner finish reading, then plays the action.

## Judging (1 to 5 each, equal weight; ties go to the first)
Barrier removed. Learning value. Inclusive experience. Working prototype and explanation. Technical complexity earns nothing. Judges open a link, alone, with no guidance, for perhaps three minutes.

## Hard rules
- Static site: HTML, CSS, plain JavaScript. No framework, no bundler, no CDN, no external fonts, no network calls, no account, no key. Served by any static server.
- Never invent users, testimonials, test results or statistics. Never claim it improves comprehension. No deaf person has tested it yet; say so plainly.
- Every number on screen is computed live from the video and captions. Nothing hard-coded.
- Words: plain, short sentences. No marketing language, no emoji, no em dashes, no words like "seamless", "empower", "revolutionise". Say "deaf students", never "hearing impaired" or "suffer".

## Engine: `js/engine.js` (pure functions, no DOM; works in the browser and in `node --test`)
1. `parseCaptions(text)`: WebVTT and SRT, with CRLF, cue ids, settings, tags and multi-line cues. Clear error when nothing is found.
2. `readingSeconds(text, wpm)`: words / wpm, minimum 0.8 s.
3. `findActions(samples, opts)`: samples are `{t, share, box}` (share of pixels that changed since the previous sample, and the bounding box of the change). Returns merged intervals `{start, end, box}` of real on-screen change. Ignore tiny noise. Merge gaps under 0.4 s.
4. `conflictSeconds(cues, actions, wpm)`: for each caption the reading window is `[start, min(start + readingSeconds, end)]`; conflict is its overlap with actions.
5. `planHolds(cues, actions, wpm)`: at most one hold per caption.
   - An action begins inside the reading window: hold just before that action starts, for the reading time still left.
   - An action is already under way when the caption appears: hold at the caption start for the full reading time.
   - No conflict, but the caption is too short to read: hold just before the caption ends for the missing time (`reason: "caption too short"`).
   - Otherwise no hold. Ignore conflicts under 0.25 s.
   Each hold: `{at, seconds, reason, cueIndex, actionIndex, box}`.
6. `simulate(cues, actions, holds, wpm)`: walks the re-timed playback independently and returns the remaining conflict seconds, added seconds and number of stops. Do NOT assume the plan works; measure it.
7. `everyCaptionBaseline(cues, actions, wpm)`: the same figures for the usual approach of pausing at the END of every caption. The action has already played by then, so its conflict remains.
Write thorough tests in `tests/engine.test.js` (`node --test`), including overlapping cues, back-to-back cues, no actions, one long action, and a check that holds always land at or before the action starts.

## Frame analysis: `js/analyse.js`
Seek a hidden muted copy of the video at 5 samples a second, draw to a small canvas (about 96x54), compare greyscale pixels with the previous sample, and build `samples`. Show real progress and a Cancel button. Must handle a video that cannot be decoded with a useful message.

## Lesson clips: `tools/make_clips.py` and `media/`
Make our own footage so there is no licence problem. Write a deterministic animated stage (`tools/stage.html`, exposing `setTime(t)`), step it frame by frame at 25 fps with Playwright, and encode with ffmpeg to 1280x720 `.webm` (VP9) AND `.mp4` (H.264, yuv420p, faststart). Playwright for Python is installed for `python3`; launch Chromium with executable_path `/Users/efi/Library/Caches/ms-playwright/chromium_headless_shell-1259/chrome-headless-shell-mac-arm64/chrome-headless-shell` (read from env var `CHROMIUM` with a normal default, so the script is portable). No audio.
Subject: solving a linear equation on a balance. Two pans hold boxes marked x and unit blocks. A hand-like pointer lifts the same number of unit blocks off both pans, then splits what is left equally between the x boxes. It must look clean and be easy to follow: big shapes, no clutter, high contrast. Keep the bottom 18% of the frame empty. Between steps the stage must be COMPLETELY still: no idle pointer drift, no blinking, no long easing tails, because the analysis counts anything that moves as action.
- `lesson`: 60 to 80 s, the whole method from start to finish with a second short example.
- `try-a` and `try-b`: about 14 s each, matched: same length, same caption wording and timing, same kind of action, but DIFFERENT numbers.
Captions (`.vtt`, one per clip) are what a teacher would really say, timed at a normal speaking rate of 150 words a minute, with the action happening as the teacher says it. Do not cram captions or slow them down to make the problem look bigger. The wording must not give away the numbers, as real teachers do not: "take the same number of blocks off both sides so it stays level". The picture shows how many.

## The page: `index.html`, `css/style.css`, `js/app.js`
One page, four parts, in this order.

**1. Try it first (top of the page, no long intro).** One heading, one sentence, one button.
 - Plays `try-a` normally with captions. Then two questions answerable only by seeing the action, for example "How many blocks were taken off each side?", with number buttons plus "I didn't see". 
 - Then plays `try-b` with EyesUp. Same two questions.
 - Then shows both sets of answers side by side with the correct ones, and one line: "This is one person, one try. It shows you the problem; it does not prove a result."
 - Can be skipped and replayed. If someone gets both right the first time, say so without awkwardness.

**2. The lesson.** The player, with a switch: Original / Pause at every caption / EyesUp. Below it a timeline drawn from the data with three labelled rows: captions (with the reading part marked), on-screen action, and holds. Conflicts must be visible by pattern and label, not only colour. Beside it three live figures for each mode: seconds where you must look in two places, number of stops, added time. Include a plain-text table equivalent.
 - Reading speed: slider 100 to 350 words a minute, default 220, plus "Measure mine" (read a short passage, press when done). Everything recomputes at once.
 - During a hold: the picture is frozen, the caption stays, the words are highlighted one by one at the learner's pace, and a small label says "Paused so you can read". Just before playing again, outline the area that is about to change for about 0.6 s. Space or a "Ready" button continues early. "Hold longer" keeps it paused.
 - Captions sit below the picture, never over it, at an adjustable size.
 - "Save the pause list" downloads the holds as JSON with times, reasons and caption text, so a teacher can see where their video is too busy.

**3. Use your own video.** Choose a video file and a .vtt or .srt file. It stays on the device. Same analysis, same player. Useful errors for: no captions found, wrong file type, video cannot be read.

**4. How it works, what we know, what we don't.** Short. Include:
 - Deaf students in earlier studies looked at slides 14% of the time, against 63% for hearing students (cited in Lasecki, Kushalnagar and Bigham 2014, https://www.cs.rochester.edu/hci/pubs/pdfs/pausingPlayer_w4a.pdf). 
 - In that 2014 study pausing captions raised scores 7.3%, which was not statistically significant (10 participants); highlighting the last word read raised them 14.6%, which was (15 participants). It simulated live lectures, where a pause puts you behind. A recording can wait. EyesUp uses both.
 - W3C's Media Accessibility User Requirements asks for players that let people set a reading speed and pause to catch up (https://www.w3.org/TR/media-accessibility-reqs/).
 - Our own measurement in `evidence/public-videos.json`: read that file and compute the totals from it for the 220 wpm, 4% setting. State its limits, which are in the file.
 - Limits: no deaf student has tested this; it measures any picture change, including cuts and camera moves; reading speed is a word-count estimate; text inside the picture is not considered.

## Inclusive experience (this is a judging criterion, test it)
Full keyboard use with visible focus; correct headings, labels and landmarks; contrast at least 4.5:1; works at 320 px wide and at 200% zoom with no sideways scrolling; `prefers-reduced-motion` respected; targets at least 44 px; nothing depends on sound or colour alone; a transcript for each clip; status messages announced politely without flooding a screen reader.

## Look
Calm, confident, like a good textbook. Light background, near-black text, system font stack, generous size (18 px base). One accent for holds (deep amber with a hatch pattern) and one for action (deep blue). The picture is the hero. No gradients, no glass, no cards inside cards, no icon rows, no hero slogan, no dark neon.

If the page is opened as a `file://` address, say in plain words that it needs a local server and give the command, instead of failing silently.

## Also write
`README.md`: the problem, who it is for, a concrete before and after, how to run it (`python3 -m http.server`), how to run the tests, how the clips were made, what was built during the event, credits, AI assistance (the app was built by DeepSeek V4.1 Flash through OpenCode; Claude wrote `BRIEF.md`, `evidence/measure_public_videos.py` and `evidence/public-videos.json`, and tested the result), limitations.

## Done means
`node --test` passes; the clips exist and play; you have opened the page in headless Chromium through Playwright, gone through Try it, all three lesson modes and an own-video load, and found no console errors. In the real player, check holds start before the action, not only in the engine. Finish with a short honest list of what works and what does not.

# Part two: make it a tool people can really use

These are required, not extras. Where they conflict with part one, part two wins.

**A. Real public tutorials, one click.** In "Use your own video", offer three real captioned tutorials from Wikimedia Commons for anyone without a video to hand: "Citation Hunt Tool Tutorial", "Quarry Tool Tutorial for Beginners", "WDQS Tutorial for Beginners". Commons allows cross-origin reading, checked 18 Dec 2026. Video: `https://upload.wikimedia.org/wikipedia/commons/transcoded/d/d2/Citation_Hunt_Tool_Tutorial.webm/Citation_Hunt_Tool_Tutorial.webm.480p.vp9.webm`, `.../transcoded/0/0d/Quarry_Tool_Tutorial_for_Beginners.webm/Quarry_Tool_Tutorial_for_Beginners.webm.480p.vp9.webm`, `.../transcoded/e/ee/WDQS_Tutorial_for_Beginners.webm/WDQS_Tutorial_for_Beginners.webm.480p.vp9.webm` (use 240p for the analysis copy), with `crossOrigin="anonymous"`. Captions: `https://commons.wikimedia.org/w/api.php?origin=*&format=json&action=query&prop=revisions&rvprop=content&rvslots=main&titles=TimedText:<file name>.webm.en.srt`. Show title, creator, licence (CC BY-SA 4.0) and a link to the Commons page; take the creator from the API `extmetadata`. This is the only network use, it happens only on that click, and the page says so before the click. Nothing about the visitor's own video is ever sent. If it fails or is slow, say so and point back to the built-in lesson.

**B. Pause lists that can be reused.** "Save the pause list" writes a JSON file with a format name and version, the video's file name and duration, reading speed, captions and holds. "Open a pause list" loads it with the matching video and skips the analysis. Validate it strictly and warn clearly if the duration does not match. A teacher prepares it once; a student opens it.

**C. Edit the holds.** In the lesson view, a list of holds in time order: jump to it, make it longer or shorter by half a second, switch it off, or add a hold at the current time. Figures, timeline and saved file update. "Back to automatic" resets. Automatic detection will sometimes be wrong, and a teacher must be able to correct it.

**D. Download the re-timed video.** "Make a re-timed copy" records the EyesUp version, with the freezes built in and captions drawn in a band BELOW the picture, to a WebM using canvas `captureStream` and `MediaRecorder`, keeping the original sound when there is any (silent during holds) without playing it out loud. It runs at playback speed, so show the time left and a Cancel button, and warn that the tab must stay open. Also offer "Download re-timed captions" (.vtt with times shifted by the holds), which is instant. The shift is a pure function in the engine with tests. Where the browser cannot record, hide the button and explain.

**E. Remember settings.** Reading speed, caption size and mode persist in `localStorage`, with "Reset". Nothing else is stored.

**F. Ordinary player controls.** Play, pause, seek bar, back and forward 5 seconds, next and previous caption, volume and mute, full screen that keeps captions and the hold label visible. Seeking into a held moment must not skip or double the hold. Keyboard shortcuts are listed on the page and never fire while typing in a field.

**G. Ready for a public address.** All paths relative. Page title, description, a simple SVG favicon, `vercel.json` with security headers (a Content-Security-Policy allowing only self, `blob:`, and the two Wikimedia hosts for media and connect) and long caching for `media/`. `.vercelignore` keeps `BRIEF.md`, `tools/`, `tests/` and any scratch output off the site. `evidence/public-videos.json` must stay reachable.

# Part three: corrections after testing the engine on 14 real videos

1. **Fair baseline.** `everyCaptionBaseline` must use the same reader as the other modes: they start reading when the caption appears. So conflict stays as in the original, stops = number of captions, and added seconds = only the reading time still missing at the caption's end. It must also return `readDuringPauseSeconds`: the total reading time if the learner instead waits and reads during each pause. The page says, under the baseline: "If you wait and read during each pause, you avoid the clash but add N seconds, and you read each instruction after its action has happened." Never mix the two into one unfair figure.
2. **No flicker stops.** Never plan a hold shorter than 0.4 s: drop "caption too short" holds under 0.4 s, and lengthen conflict holds to 0.4 s.
3. Say "modelled" when showing remaining seconds: they depend on the reading-speed estimate.
