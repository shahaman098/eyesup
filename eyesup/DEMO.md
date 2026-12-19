# EyesUp demo script (about 2 min 30 s)

Live link: https://eyesup.vercel.app

Before you start: open the link in Chrome, wait until the lesson says its actions were found, then scroll back to the top. Caption your recording.

| Time | Do | Say |
|---|---|---|
| 0:00 | Show the top of the page | "Captions let deaf students read a lesson. But while they read, the picture keeps moving. You can't look at both." |
| 0:15 | Click **Try it, 1 minute**. Play clip 1 | "Read the caption, and try to count the blocks." Then stay quiet. |
| 0:30 | Choose **I didn't see** if you missed it. Click **Next** | "This is the problem. The words and the action happened together." |
| 0:40 | Clip 2 plays and pauses twice | "EyesUp pauses just before the picture changes. You read, then you watch." |
| 1:05 | Answer, then show the results side by side | "This is one person, one try. It shows the problem; it doesn't prove a result." |
| 1:15 | Click **Go to the lesson**. Point at the timeline, then switch between the three modes | "Pausing at every caption means 13 stops. EyesUp stops 5 times, each before an action. It adds 14 seconds." |
| 1:45 | Scroll to **Own video**. Open a Wikimedia tutorial | "It works on real videos. Load your own video and caption file; they stay on your device." |
| 2:05 | Open **For teachers** | "A teacher can adjust the pauses, then save the list, the captions or a new copy of the video." |
| 2:20 | Back to the top | "We checked 14 public tutorials. Every one had this clash. EyesUp adds a little time, only where the clash is." |

## If a judge asks

- **Does it improve learning?** Not tested yet. It removes a timing clash we can measure. The next step is testing with deaf students.
- **Does it save time?** No. It adds time, but only where it's needed, with fewer stops than pausing at every caption (5 against 13 in the sample lesson).
- **How does it find the actions?** It compares video frames in the browser, and compares when they change with how long each caption takes to read. No AI service is used.
- **Where does the 14-video figure come from?** At 220 words a minute, 63% of on-screen change fell in caption reading time. The data is at https://eyesup.vercel.app/evidence/public-videos.json
- **Does it work with YouTube?** No. YouTube doesn't let a page read its frames. Use a video file with .vtt or .srt captions.
