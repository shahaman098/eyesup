# EyesUp

**Tagline:** Captioned lessons that wait for you to finish reading.

**Live demo:** https://eyesup.vercel.app (no account, no install; the one-minute test is at the top)

**Source:** https://github.com/shahaman098/eyesup

**Learner, task, barrier:** A deaf student wants to follow a captioned maths lesson step by step, but has to read the caption and watch the blocks move at the same moment, so they miss a step.

## Inspiration

Captions make a video lesson readable, but they create another problem. A deaf student can't read the words and watch the action at the same time. If the teacher moves something while the caption is on screen, the student has to choose which one to miss. Hearing classmates listen while they watch.

We measured this in 14 public Wikimedia Commons tutorial videos with 489 captions. Every video had the problem. At a reading speed of 220 words a minute, 63% of the on-screen change happened while a caption still needed reading. The data is public: https://eyesup.vercel.app/evidence/public-videos.json

## What it does

EyesUp finds the moments where reading and watching clash. It holds the picture just before it changes, highlights the caption at the student's reading speed, then plays the action.

- **Try it (1 minute):** watch two short clips, one with plain captions and one with EyesUp, answer two questions about what happened on screen, then compare your own answers.
- **Lesson:** switch between normal playback, pausing at every caption, and EyesUp. A timeline shows each clash and each hold, by pattern and label as well as colour.
- **Own video:** open a video with a .vtt or .srt caption file. It is analysed in the browser and never uploaded. Three real Wikimedia tutorials load with one click.
- **Reading speed:** measure yours, or set it by hand. Every figure recomputes.
- **For teachers:** adjust the holds, then save a pause list for students, re-timed captions, or a re-timed copy of the video.

## Before and after

**Before.** In the built-in balance lesson, caption 3 appears at 12.5 s: "To keep it level, take the same number of blocks off both sides." The blocks start lifting at 12.8 s, while the learner is still reading. Across the lesson, reading and on-screen change overlap for 9.3 seconds. Pausing at every caption stops 13 times, and at the stops that follow an action, the action has already played.

**After.** EyesUp holds the picture at 12.8 s, just before the blocks move. The caption stays under the picture and its words highlight while the learner reads. Just before playing again, the area that is about to change is outlined. Across the lesson, EyesUp stops 5 times instead of 13, each time before the action, and the modelled overlap falls to 0 seconds. It adds 14 seconds to a 70-second lesson. These figures are computed live on the page and change with the reading speed.

We don't claim this improves learning. It removes a timing clash we can measure.

## How to run it

Open https://eyesup.vercel.app in a current browser. To run it locally: download the source from https://github.com/shahaman098/eyesup, run `python3 -m http.server 8000` in the `eyesup` folder, and open http://localhost:8000/. Tests: `node --test`.

The lesson analysis takes about 15 seconds on first load. The page shows its progress while it runs.

## How we built it

EyesUp is plain HTML, CSS and JavaScript, with no server, no account and no AI service in the product. It samples the video five times a second on a small canvas to find when the picture changes, works out how long each caption takes to read, and plans a hold where the two overlap. A second, independent simulation then checks the plan instead of assuming it works.

The lesson clips are our own: a deterministic animated stage rendered frame by frame and encoded with ffmpeg, with captions timed at a normal speaking rate of 150 words a minute. The captions never give away the numbers, as real teachers don't.

## How we tested it

Checked on the deployed site, 19 December 2026, in headless Chromium through Playwright:
- Try it from start to finish, the lesson in EyesUp mode up to a hold, and a Wikimedia tutorial loaded under the site's security policy. No console errors.
- An axe-core accessibility scan (WCAG 2.2 A and AA rules) on desktop, on the Try it results and at 390 px wide. It found two issues, which we fixed: a label on the timeline holds, and keeping the page heading for screen readers during Try it.
- No sideways scrolling at 390 px.

Checked during the build, on a local server:
- 36 automated engine tests: caption parsing (WebVTT and SRT), hold planning, overlapping and back-to-back captions, and a check that every hold lands at or before its action.
- All three playback modes, own video, pause lists, re-timed captions and copy, keyboard shortcuts and saved settings, at 1280, 390 and 320 px wide, with reduced motion.

By design: full keyboard use with visible focus, captions below the picture at an adjustable size, a transcript for each clip, and nothing shown by colour alone.

What we have not tested: no deaf student, and no screen-reader user, has tried EyesUp yet. We have not tested in Safari or Firefox.

## Limits

- No deaf student has tested it. Nothing here claims better comprehension or scores.
- It counts any picture change, including camera moves and cuts that may not matter.
- Reading speed is an estimate from word count, so the remaining overlap is modelled.
- Text inside the picture is not considered.
- It can't open YouTube links, because YouTube doesn't let a page read its frames. Use a video file with .vtt or .srt captions.
- The re-timed video copy records in real time, so the tab must stay open.

## Challenges we ran into

- Pausing at every caption also removes the clash, so EyesUp had to do better than that: fewer stops, each one before the action.
- Our first Try it clips could be answered from the last frame alone, so we remade them.
- Some servers don't support seeking within a video, which broke the analysis until videos were loaded in full first.

## What we learned

Having captions doesn't mean a lesson is accessible. Timing matters too.

## What's next

Testing with deaf students and their teachers comes first. Then Safari and Firefox testing, and a way for teachers to share pause lists with a class.

## Built during the event, and credits

Built 18 to 19 December 2026, during AccessED Hacks: the page, the engine and its tests, the lesson clips and captions, and the measurement of the 14 public videos. No earlier code is used. All examples are synthetic or openly licensed; no learner data is used.

- Wikimedia Commons tutorials offered on the page: by AlexandraShagzhina, CC BY-SA 4.0, loaded only when clicked.
- Lasecki, Kushalnagar and Bigham (2014), "Helping Students Keep Up with Real-Time Captions by Pausing and Highlighting", for the research background.
- W3C Media Accessibility User Requirements.
- No third-party libraries in the page. ffmpeg and Playwright were used only to make the clips and test the page; axe-core only to test it.
- AI assistance: the app code was written by DeepSeek V4.1 Flash through OpenCode. Claude wrote the build brief, the public-video measurement and the tests run in the browser, made the accessibility fixes, and helped edit this write-up and take the screenshots.

## Screenshots

1. The top of the page and the one-minute test.
2. A hold: the picture is frozen, the caption stays below and its words highlight.
3. The timeline and live figures for the three playback modes.
4. A real Wikimedia tutorial loaded and analysed in the browser.
5. The Try it results (an example run by our test script, not a learner).
6. The page on a 390 px phone screen.

## Built with

html, css, javascript, webvtt, canvas, mediarecorder, playwright, ffmpeg, axe-core, vercel
