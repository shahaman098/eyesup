# EyesUp

EyesUp is a static web page that pauses a captioned lesson video just before something on screen changes. The learner finishes reading, the words highlight in time, then the action plays.

## The problem

A deaf student learning a worked procedure from a captioned video has to read the caption and watch the action at the same moment. The eyes cannot do both at once, so steps get missed. Hearing classmates listen while they watch.

## Who it is for

Deaf and hard of hearing students learning from recorded lessons, and the teachers who make or share those videos. It can also help anyone who reads captions slowly, including students learning in a second language.

## A concrete before and after

The figures below are the live lesson figures at the default 220 words a minute. They come from the page's own frame analysis and engine, and update in the browser when the reading speed or the holds change.

Before: in the built-in balance lesson, caption 3 appears at 12.5 s: "To keep it level, take the same number of blocks off both sides." The blocks start lifting at 12.8 s while the learner is still reading. In Original mode the table shows 9.3 s where reading and picture change overlap, and 0 stops. In "Pause at every caption" mode the table still shows 9.3 s of modelled overlap if the learner reads while the picture plays. If the learner waits and reads during each of the 13 pauses instead, the clash is avoided but 41.2 s is added and each instruction is read after its action has happened.

After: in EyesUp mode the picture freezes just before each change. The lesson plans 5 holds, at 12.8 s, 24.2 s, 39.8 s, 45.0 s and 49.6 s, each at or before its action starts. At the first hold the picture stays frozen for about 3.2 s while the caption stays under it and the words highlight. Just before playing again, the area about to change is outlined for about 0.6 s. At 220 words a minute the table shows 0.0 s of modelled overlap and 14.0 s added, and the page states: "EyesUp stops 5 times instead of 13, each time before the action, and adds 14 seconds." This does not claim the learner will learn faster or score higher.

## How to run it

Serve the folder with any static server. No framework, bundler, CDN, account or key is used.

```sh
python3 -m http.server 8000
```

Then open `http://localhost:8000/`.

Opening `index.html` directly as a `file://` address shows a plain message explaining that a local server is needed, with the command above.

## Tests

```sh
node --test
```

The engine tests in `tests/engine.test.js` use Node's built-in test runner. They cover WebVTT and SRT parsing, reading time, frame-change intervals, conflict measurement, hold planning (including overlapping cues, back-to-back cues, no actions, one long action, and holds at or before the action starts), simulation, the fair pause-at-every-caption baseline, caption re-timing, VTT output, and a full fixture.

The page was also opened and tested in headless Chromium through Playwright at 1280 by 720, 390 by 844 and 320 by 640, plus lesson checks at 1280 by 640, 1280 by 900 and 1366 by 768. The checks covered:
- Try it from start to finish, including the hold, the questions, the results, Exit and restored page.
- Clip 2 analysis starting in the background while clip 1 plays, and clip 2 starting at once when clip 1 answers are submitted.
- All three lesson modes and their notes, the timeline positions against the engine at 1280 px and 320 px, live figures, the computed sentence, and the collapsed teachers disclosure with keyboard Enter and Space.
- Hold editing, pause list save and open, mismatch warning, invalid file error, re-timed captions download, re-timed copy recording, own video loading, Wikimedia tutorial loading, keyboard shortcuts, and saved settings with Reset.
- An axe-core scan (WCAG 2.2 A and AA rules) of the page on desktop, on the Try it results and at 390 px: no violations after two fixes (a label on the timeline holds, and keeping the page's h1 for screen readers during Try it).
- Layout checks that picture, hold label, caption strip and play button fit in the window together, no sideways scrolling, and reduced-motion scrolling without smooth animation.

## How the clips were made

`tools/stage.html` is a deterministic animated stage for solving a linear equation on a balance. `tools/make_clips.py` steps `setTime(t)` frame by frame at 25 fps in headless Chromium through Playwright, reuses unchanged frames, and pipes them to ffmpeg. It writes 1280x720 VP9 `.webm` and H.264 `.mp4` (yuv420p, faststart) with no audio for:

- `media/lesson` (70 s, the whole method with a second short example),
- `media/try-a` and `media/try-b` (12.8 s each, matched captions and kind of action, different numbers).

The captions are WebVTT timed at a normal speaking rate of 150 words a minute. `media/clips.json` holds the try-it questions and answers and the recorded action times.

## What is in the page

- `index.html`, `css/style.css`, `js/app.js`: one calm page with the opening question, the Try it area, the lesson, own video and about. Nothing is stored except reading speed, caption size and mode in `localStorage`, with Reset.
- `js/engine.js` and `tests/engine.test.js`: pure functions for parsing captions, reading time, action detection, conflicts, hold planning, simulation, the every-caption baseline, re-timing and WebVTT output.
- `js/analyse.js`: samples a hidden muted copy of the video five times a second on a 96x54 canvas and reports progress with Cancel.
- `js/player.js`: Original, Pause at every caption and EyesUp modes; caption below the picture; word highlighting; the "Paused so you can read" panel with Ready and Hold longer; the about-to-change outline; seek, back and forward 5 s, previous and next caption, volume, mute, full screen and keyboard shortcuts.
- `js/recorder.js`: canvas and MediaRecorder re-timed WebM copy, with a caption band below the picture and silent sound capture.
- Try it keeps one balance on screen at a time, hides the rest of the page while running, and shows Pause and Exit during clips and Exit on questions and results.
- The lesson puts the playback mode switch directly above the picture with a line explaining the chosen mode. The timeline is full width and shows each caption block at its true position, dark for reading, light for the rest, and hatched only where reading overlaps action. Below the table are the plain computed sentence and the every-caption baseline explanation.
- "For teachers: edit, save and export" is one closed keyboard-accessible disclosure containing hold editing, pause list save and open, re-timed captions download, and re-timed copy recording.
- "Use your own video" loads local video and WebVTT or SRT files in the browser, and offers three Wikimedia Commons tutorials fetched only when clicked.
- `evidence/public-videos.json` and `evidence/measure_public_videos.py`: the public video measurement, with totals computed live in the About section.
- `favicon.svg`, `vercel.json` (Content-Security-Policy and security headers, one-hour must-revalidate cache for `media/`) and `.vercelignore` (keeps notes, tests, tools, scratch and git files off the deployment).

## Built during the event

Everything in this folder was made on 18 and 19 December 2026, during AccessED Hacks 2026: the page (`index.html`, `css/`, `js/`), the engine and its tests, the lesson clips and their captions (`tools/`, `media/`), and the public video measurement (`evidence/`). No code from before the event is used.

Not made by us: the three Wikimedia Commons tutorials (loaded only when clicked), the 2014 study and the W3C requirements quoted on the page (see Credits). The older "Campus FAQ Router" code in the parent folder of this repository is not part of this entry.

## Credits

- Lasecki, Kushalnagar and Bigham (2014), "Helping Students Keep Up with Real-Time Captions by Pausing and Highlighting": https://www.cs.rochester.edu/hci/pubs/pdfs/pausingPlayer_w4a.pdf . The 14% and 63% slide-looking figures quoted on the page come from earlier work that this paper cites.
- W3C Media Accessibility User Requirements: https://www.w3.org/TR/media-accessibility-reqs/
- Wikimedia Commons tutorials offered in "Use your own video", all by AlexandraShagzhina and licensed CC BY-SA 4.0:
  - Citation Hunt Tool Tutorial: https://commons.wikimedia.org/wiki/File:Citation_Hunt_Tool_Tutorial.webm
  - Quarry Tool Tutorial for Beginners: https://commons.wikimedia.org/wiki/File:Quarry_Tool_Tutorial_for_Beginners.webm
  - WDQS Tutorial for Beginners: https://commons.wikimedia.org/wiki/File:WDQS_Tutorial_for_Beginners.webm
- The page uses system fonts and no third-party libraries. ffmpeg and Playwright were used only to make the clips and test the page.
- The public-video measurement in `evidence/public-videos.json` was made with `evidence/measure_public_videos.py`.

## AI assistance

The app was built by DeepSeek V4.1 Flash through OpenCode. Claude wrote `BRIEF.md`, `evidence/measure_public_videos.py` and `evidence/public-videos.json`, and tested the result. The fixes listed in `FIXES.md` were then applied and tested in headless Chromium through Playwright. Claude later fixed two accessibility findings from an axe-core scan (a role on the timeline holds, and keeping the page's h1 for screen readers during Try it), added link preview tags and `og.png`, and helped edit the Devpost write-up.

## Limits

- No deaf student has tested EyesUp yet. Nothing here claims it improves comprehension or test scores.
- It measures any picture change, including cuts and camera moves that may not matter for a lesson.
- Reading speed is an estimate from word count, not a measure of each learner. Remaining seconds and added time are modelled from that estimate.
- Text inside the picture is not considered by the analysis.
- The video analysis needs the video fetched into a local blob first so seeking works on simple static servers such as `python3 -m http.server`.
- The re-timed video is recorded in real time, so the tab must stay open. WebM files made by MediaRecorder may not carry a duration header in every player.
- Loading a Wikimedia tutorial fetches the video and captions from Wikimedia Commons. That is the only network use, it happens only on that click, and the visitor's own files are never sent anywhere.
