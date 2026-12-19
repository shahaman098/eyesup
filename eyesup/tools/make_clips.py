#!/usr/bin/env python3
"""Render the EyesUp lesson clips from tools/stage.html.

Steps the stage frame by frame at 25 fps in headless Chromium (Playwright),
reuses the previous PNG whenever the stage has not changed, and pipes the
frames straight into ffmpeg. ffmpeg writes both a VP9 .webm and an H.264 .mp4
from the same pipe, so no frames are stored on disk.

Also writes the WebVTT captions and media/clips.json from the same step data
that drives the stage.

Usage:
    python3 tools/make_clips.py            # all three clips
    python3 tools/make_clips.py lesson     # just one
"""
import argparse
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STAGE_URI = (ROOT / "tools" / "stage.html").as_uri()
MEDIA = ROOT / "media"

FPS = 25
WIDTH, HEIGHT = 1280, 720
CLIP_ORDER = ["lesson", "try-a", "try-b"]

# The default browser path in the build environment; override with $CHROMIUM.
DEFAULT_CHROMIUM = os.path.expanduser(
    "~/Library/Caches/ms-playwright/chromium_headless_shell-1259/"
    "chrome-headless-shell-mac-arm64/chrome-headless-shell"
)

QUESTIONS = {
    "try-a": [
        {
            "id": "removed",
            "text": "How many blocks were taken off each side?",
            "options": [1, 2, 3, 4, 5, 6],
            "answer": 3,
        },
        {
            "id": "first-side",
            "text": "Which side were blocks taken from first?",
            "options": ["Left", "Right"],
            "answer": "Left",
        },
    ],
    "try-b": [
        {
            "id": "removed",
            "text": "How many blocks were taken off each side?",
            "options": [1, 2, 3, 4, 5, 6],
            "answer": 4,
        },
        {
            "id": "first-side",
            "text": "Which side were blocks taken from first?",
            "options": ["Left", "Right"],
            "answer": "Right",
        },
    ],
}


def chromium_path():
    env = os.environ.get("CHROMIUM")
    if env:
        return env
    if Path(DEFAULT_CHROMIUM).exists():
        return DEFAULT_CHROMIUM
    return None  # Playwright's own browser, if $CHROMIUM is not set


def vtt_time(t):
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}.{ms:03d}"


def png_size(data):
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise RuntimeError("screenshot is not a PNG")
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def validate_clip(name, info):
    """Catch caption or action timing mistakes before rendering."""
    caps = info["captions"]
    actions = info["actions"]
    duration = float(info["duration"])
    prev_end = 0.0
    for cue in caps:
        words = len(cue["text"].split())
        if cue["start"] < prev_end - 1e-6:
            raise ValueError(f"{name}: caption overlaps the previous one: {cue['text']!r}")
        # At 150 words a minute the caption must last at least as long as it takes to read.
        if cue["end"] - cue["start"] < words / 150.0 * 60.0 - 1e-6:
            raise ValueError(f"{name}: caption is too short for 150 wpm: {cue['text']!r}")
        prev_end = cue["end"]
    if prev_end > duration + 1e-6:
        raise ValueError(f"{name}: a caption ends after the clip")
    for act in actions:
        if not (0 <= act["start"] < act["end"] <= duration + 1e-6):
            raise ValueError(f"{name}: bad action times {act}")
        cue = next((c for c in caps if c["start"] <= act["start"] < c["end"]), None)
        if cue is None:
            raise ValueError(f"{name}: action at {act['start']}s starts outside a caption")
        words = len(cue["text"].split())
        window_end = min(cue["start"] + words / 150.0 * 60.0, cue["end"])
        if not (cue["start"] <= act["start"] < window_end):
            raise ValueError(f"{name}: action at {act['start']}s starts after the caption's reading window")


def make_vtt(info):
    lines = ["WEBVTT", ""]
    for i, cue in enumerate(info["captions"], 1):
        lines.append(str(i))
        lines.append(f"{vtt_time(cue['start'])} --> {vtt_time(cue['end'])}")
        lines.append(cue["text"])
        lines.append("")
    return "\n".join(lines)


def render_clip(page, name, info, out_webm, out_mp4):
    duration = float(info["duration"])
    actions = info["actions"]
    total_frames = int(round(duration * FPS))
    page.evaluate("n => window.useClip(n)", name)

    cmd = [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error",
        "-f", "image2pipe", "-vcodec", "png", "-framerate", str(FPS), "-i", "-",
        "-filter_complex", "[0:v]format=yuv420p,split=2[a][b]",
        "-map", "[a]", "-an",
        "-c:v", "libvpx-vp9", "-b:v", "0", "-crf", "32",
        "-row-mt", "1", "-deadline", "good", "-cpu-used", "2",
        "-r", str(FPS), str(out_webm),
        "-map", "[b]", "-an",
        "-c:v", "libx264", "-preset", "medium", "-crf", "20",
        "-pix_fmt", "yuv420p", "-r", str(FPS),
        "-movflags", "+faststart", str(out_mp4),
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)

    prev_sig = None
    prev_png = None
    rendered = 0
    reused = 0
    changed_times = []
    try:
        for i in range(total_frames):
            t = i / FPS
            sig = page.evaluate("t => window.setTimeAndSig(t)", t)
            if prev_sig is not None and sig != prev_sig:
                # Every change must sit inside one of the listed action windows.
                inside = any(
                    a["start"] - 1e-6 <= t <= a["end"] + 1.0 / FPS + 1e-6
                    for a in actions
                )
                if not inside:
                    raise RuntimeError(
                        f"{name}: picture changed at {t:.2f}s, outside every action"
                    )
            if sig != prev_sig:
                png = page.screenshot(type="png")
                if prev_png is None:
                    size = png_size(png)
                    if size != (WIDTH, HEIGHT):
                        raise RuntimeError(f"{name}: screenshot is {size}, expected {(WIDTH, HEIGHT)}")
                prev_png = png
                prev_sig = sig
                rendered += 1
                changed_times.append(round(t, 2))
            else:
                reused += 1
            proc.stdin.write(prev_png)
        proc.stdin.close()
        err = proc.stderr.read().decode("utf-8", "replace")
        code = proc.wait()
    except Exception:
        proc.kill()
        proc.wait()
        raise
    if code != 0:
        raise RuntimeError(f"ffmpeg failed for {name} ({code}):\n{err.strip()}")
    return {
        "frames": total_frames,
        "rendered": rendered,
        "reused": reused,
        "first_change": changed_times[1] if len(changed_times) > 1 else None,
        "last_change": changed_times[-1] if len(changed_times) > 1 else None,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("clips", nargs="*", help="clips to render (default: all)")
    args = parser.parse_args()
    names = args.clips or CLIP_ORDER
    for n in names:
        if n not in CLIP_ORDER:
            parser.error(f"unknown clip {n!r}; choose from {', '.join(CLIP_ORDER)}")

    from playwright.sync_api import sync_playwright

    MEDIA.mkdir(parents=True, exist_ok=True)
    exe = chromium_path()
    launch_kwargs = {"headless": True}
    if exe:
        launch_kwargs["executable_path"] = exe

    with sync_playwright() as pw:
        browser = pw.chromium.launch(**launch_kwargs)
        page = browser.new_page(viewport={"width": WIDTH, "height": HEIGHT}, device_scale_factor=1)
        page.goto(STAGE_URI)
        page.wait_for_function("() => typeof window.getClipData === 'function'")
        all_info = page.evaluate("() => window.getClipData()")

        for name in names:
            info = all_info[name]
            validate_clip(name, info)
            out_webm = MEDIA / f"{name}.webm"
            out_mp4 = MEDIA / f"{name}.mp4"
            stats = render_clip(page, name, info, out_webm, out_mp4)
            (MEDIA / f"{name}.vtt").write_text(make_vtt(info), encoding="utf-8")
            print(
                f"{name}: {stats['frames']} frames at {FPS} fps, "
                f"rendered {stats['rendered']}, reused {stats['reused']}, "
                f"motion {stats['first_change']}s to {stats['last_change']}s"
            )
        browser.close()

    # clips.json: data only. Written after every clip so all three survive.
    if all(n in names for n in CLIP_ORDER) or not (MEDIA / "clips.json").exists():
        clips = {}
        for name in CLIP_ORDER:
            entry = {
                "duration": all_info[name]["duration"],
                "actions": all_info[name]["actions"],
            }
            if name in QUESTIONS:
                entry["questions"] = QUESTIONS[name]
            clips[name] = entry
        (MEDIA / "clips.json").write_text(
            json.dumps({"clips": clips}, indent=2) + "\n", encoding="utf-8"
        )
    else:
        print("left existing media/clips.json alone; run all clips to refresh it")


if __name__ == "__main__":
    sys.exit(main())
