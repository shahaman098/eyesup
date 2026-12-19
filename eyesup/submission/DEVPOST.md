# EyesUp

**Tagline:** Captioned lessons that wait for you to finish reading.

**Live demo:** https://eyesup.vercel.app

## Inspiration

Captions make a video lesson readable, but they create another problem. A deaf student can't read the words and watch the action at the same time. If the teacher moves something while the caption is on screen, the student has to choose which one to miss.

We measured this in 14 public tutorial videos with 489 captions. Every video had the problem. At a reading speed of 220 words a minute, 63% of the on-screen change happened while a caption still needed reading.

## What it does

EyesUp finds the moments where reading and watching clash. It pauses just before the picture changes, highlights the caption at the student's reading speed, then plays the action.

- **Try it:** watch two short clips, one with plain captions and one with EyesUp, then compare your own answers.
- **Lesson:** switch between normal playback, pausing at every caption, and EyesUp, with a timeline showing each clash.
- **Own video:** open a video with a .vtt or .srt caption file. It is read in the browser and never uploaded.
- **Reading speed:** measure yours, or set it by hand.
- **For teachers:** adjust the pauses, then save the pause list, re-timed captions or a re-timed copy of the video.

In our sample lesson, EyesUp stops 5 times instead of 13 and adds 14 seconds.

## How we built it

EyesUp is plain HTML, CSS and JavaScript, with no server and no AI service in the product. It compares video frames in the browser to find when the picture changes, works out how long each caption takes to read, and plans a pause where the two overlap.

The app code was written with an AI coding model, DeepSeek V4.1 Flash, through OpenCode. Claude was used for the brief, the video measurements and testing.

## Challenges we ran into

- Pausing at every caption also fixes the clash, so EyesUp had to do better than that. In our sample lesson it stops 5 times instead of 13.
- Our first test clips could be answered from the last frame alone, so we remade them.
- Some public servers don't support jumping around in a video, which broke the analysis until clips were loaded in full.

## Accomplishments that we're proud of

- It works on real public videos, not only on our own lesson.
- The site shows its costs: EyesUp adds time, and the page says how much.
- It works with a keyboard and on small screens.

## What we learned

Having captions doesn't mean a lesson is accessible. Timing matters too.

## What's next

No deaf student has tested EyesUp yet, so we don't claim it improves learning. Testing with deaf students and their teachers comes first. EyesUp can't open YouTube links, because YouTube doesn't let a page read its video frames.

## Built during the event

Everything in EyesUp was made during AccessED Hacks: the page, the engine and its tests, the lesson clips and captions, and the measurement of the 14 public videos. No earlier code is used.

Not ours: the three Wikimedia Commons tutorials (by AlexandraShagzhina, CC BY-SA 4.0), the 2014 study by Lasecki, Kushalnagar and Bigham, and the W3C Media Accessibility User Requirements. All are credited on the page and in the README.

## Built with

html, css, javascript, webvtt, canvas, mediarecorder, vercel
