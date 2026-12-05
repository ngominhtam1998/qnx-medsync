"""
QNX-MedSync — Broadcast 1080p 30fps Demo Video Production Pipeline

SPDX-License-Identifier: MIT
Copyright (c) 2026 Ngo Minh Tam

Features:
  - 100% FREE Microsoft Edge TTS (en-US-BrianMultilingualNeural)
  - Gate-2 local faster-whisper ASR audit on every narration beat
  - Subtle subordinate ambient synth bed + 2-pass linear FFmpeg loudnorm (-14 LUFS, <= -1.0 dBFS)
  - Bright Frame 0 at t = 0.00s (ZERO black fade-in!)
  - Smooth 1080p 30fps Ken Burns motion + crisp Operating-Room HUD overlays
  - Extracts media/frame0_real_encoded.jpg & media/contact_sheet.jpg directly from final MP4
  - Cleans up all temporary build artifacts automatically upon verification
"""

import asyncio
import json
import math
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path

import edge_tts
import numpy as np
from faster_whisper import WhisperModel
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
MEDIA_DIR = ROOT / "media"
TMP_DIR = ROOT / "tmp_video"
OUT_MP4 = MEDIA_DIR / "qnx_medsync_demo_1080p.mp4"
FRAME0_JPG = MEDIA_DIR / "frame0_real_encoded.jpg"
CONTACT_JPG = MEDIA_DIR / "contact_sheet.jpg"

VOICE = "en-US-BrianMultilingualNeural"
FPS = 30
W, H = 1920, 1080

BEATS = [
    {
        "id": "b0_hook",
        "title": "QNX-MedSync · IEC 62304 Class C Medical Robotics",
        "subtitle": "1 kHz Hard-Real-Time Surgical Force-Barrier & Closed-Loop ICU Supervisor on QNX Neutrino 8.0",
        "source": "cover",
        "zoom": (1.00, 1.045),
        "pan": (0.0, 0.0),
        "text": (
            "In a modern operating room, one millisecond of scheduler jitter can turn a surgical robot into a hazard. "
            "Meet QNX MedSync: an IEC 62304 Class C, one-kilohertz surgical force-barrier and closed-loop ICU supervisor "
            "built for QNX Neutrino 8.0."
        ),
    },
    {
        "id": "b1_nominal",
        "title": "Scenario 1 · Nominal Laparoscopic Dissection & ICU Ventilation",
        "subtitle": "1 kHz Loop · 13.5 us Max ClockCycles() Jitter · 0 Deadline Misses · All Vitals Nominal",
        "source": "shot1_nominal_or.png",
        "zoom": (1.00, 1.045),
        "pan": (-0.15, -0.05),
        "text": (
            "Under nominal operating-room conditions, our six-axis laparoscopic probe orbits safely outside a pulsing "
            "arterial exclusion zone while lung-protective ventilation and infusion run in lockstep. "
            "QNX ClockCycles profiling holds loop jitter under fourteen microseconds with zero deadline misses."
        ),
    },
    {
        "id": "b2_force",
        "title": "Scenario 2 · Arterial Boundary Intrusion & < 500 us Force Barrier",
        "subtitle": "Blocked Surgeon Slip · 2.50 N Tissue Cap · 18.0 mN*m Wrist Clamp · 309 us Solenoid Trip",
        "source": "shot2_force_barrier.png",
        "zoom": (1.01, 1.06),
        "pan": (-0.25, -0.18),
        "text": (
            "When surgeon tremor drives the probe into the carotid exclusion zone with nearly four newtons of force "
            "and twenty-three point six millinewton-meters of torque, virtual-wall repulsion ramps immediately, and the "
            "hardware solenoid interlock latches in three hundred nine microseconds—protecting the artery completely."
        ),
    },
    {
        "id": "b3_barotrauma",
        "title": "Scenario 3 · ICU Airway Barotrauma Guard (> 35 cmH2O)",
        "subtitle": "Instant Relief Valve Dump · Alveolar PIP Clamped <= 35.0 cmH2O · IEC 60601-1-8 High Alarm",
        "source": "shot3_barotrauma_clamp.png",
        "zoom": (1.01, 1.055),
        "pan": (0.18, -0.10),
        "text": (
            "Simultaneously, MedSync guards the ICU ventilator. When an endotracheal kink pushes raw airway pressure "
            "past forty-three centimeters of water, the relief valve opens in two hundred fifty-six microseconds, "
            "clamping alveolar pressure below thirty-five centimeters of water with an IEC 60601 high alarm."
        ),
    },
    {
        "id": "b4_infusion",
        "title": "Scenario 4 · Smart Infusion Occlusion & Air-in-Line Guard",
        "subtitle": "> 120 kPa Line Spike + 72 uL Micro-Bubble · 20-Tick Anti-Bolus Back-Off (-1.5 mL/hr) -> Halt",
        "source": "shot4_infusion_occlusion.png",
        "zoom": (1.01, 1.055),
        "pan": (0.20, 0.06),
        "text": (
            "On the vasoactive infusion line, a catheter occlusion spikes pressure past one hundred twenty kilopascals "
            "alongside a seventy-two microliter air bubble. MedSync immediately executes a twenty-millisecond "
            "anti-bolus retraction before locking the pump at zero flow."
        ),
    },
    {
        "id": "b5_hl7",
        "title": "Scenario 5 · Bedside Network & HL7 Flood Storm Isolation",
        "subtitle": "rt_servo_t SCHED_FIFO Prio 60 vs hospital_hl7_t Prio 12 · 4,071 Packets Shed · 0 Misses",
        "source": "shot5_hl7_isolation.png",
        "zoom": (1.01, 1.055),
        "pan": (0.12, 0.20),
        "text": (
            "Next, we flood the bedside network with a ninety-nine percent hospital H-L-7 telemetry storm. "
            "Because QNX Neutrino 8.0 pins the real-time servo at SCHED FIFO priority sixty and sandboxes the gateway "
            "at priority twelve via secpol, over four thousand excess packets are shed with zero missed deadlines."
        ),
    },
    {
        "id": "b6_arch",
        "title": "Real QNX Neutrino 8.0 C99/C11 Architecture & Bit-Exact Verification",
        "subtitle": "MSVC /W4 /WX Zero Warnings · 3,200 Bit-Exact C11 <-> JS Ticks · 21/21 Automated Tests PASS",
        "source": "arch_slide",
        "zoom": (1.00, 1.03),
        "pan": (0.0, 0.0),
        "text": (
            "Under the hood, QNX MedSync ships zero-allocation C99 and C11 code with real QNX kernel APIs: "
            "mlockall memory pinning, monotonic one-kilohertz timer pulses, zero-copy MsgSendv scatter-gather sensor fusion, "
            "least-privilege secpol, and ARM64 plus x86-64 bootfiles—verified bit-exact across three thousand two hundred ticks."
        ),
    },
    {
        "id": "b7_outro",
        "title": "Try QNX-MedSync Live · Open-Source MIT Release",
        "subtitle": "github.com/ngominhtam1998/qnx-medsync · ngominhtam1998.github.io/qnx-medsync",
        "source": "outro_slide",
        "zoom": (1.00, 1.03),
        "pan": (0.0, 0.0),
        "text": (
            "Explore all five clinical scenarios, adjust safety limits, inject live faults, and export IEC 62304 "
            "traceability reports right in your browser. QNX MedSync: deterministic real-time safety for surgical robotics and critical care."
        ),
    },
]


def load_font(size: int, bold: bool = False, mono: bool = False):
    candidates = []
    if mono:
        candidates = [
            "C:/Windows/Fonts/consolab.ttf" if bold else "C:/Windows/Fonts/consola.ttf",
            "C:/Windows/Fonts/CascadiaMono.ttf",
        ]
    else:
        candidates = [
            "C:/Windows/Fonts/segoeuib.ttf" if bold else "C:/Windows/Fonts/segoeui.ttf",
            "C:/Windows/Fonts/arialbd.ttf" if bold else "C:/Windows/Fonts/arial.ttf",
        ]
    for p in candidates:
        if os.path.exists(p):
            return ImageFont.truetype(p, size)
    return ImageFont.load_default()


def run_cmd(args, check=True, capture=True):
    return subprocess.run(
        args,
        check=check,
        stdout=subprocess.PIPE if capture else None,
        stderr=subprocess.PIPE if capture else None,
        text=True,
    )


def ffprobe_duration(path: Path) -> float:
    out = run_cmd([
        "ffprobe", "-v", "error", "-show_entries", "format=duration",
        "-of", "default=noprint_wrappers=1:nokey=1", str(path),
    ]).stdout.strip()
    return float(out)


def render_arch_slide(dest: Path):
    img = Image.new("RGB", (W, H), (4, 17, 24))
    draw = ImageDraw.Draw(img)

    # Subtle surgical grid
    for gx in range(0, W, 48):
        draw.line([(gx, 0), (gx, H)], fill=(12, 38, 52), width=1)
    for gy in range(0, H, 48):
        draw.line([(0, gy), (W, gy)], fill=(12, 38, 52), width=1)

    f_eyebrow = load_font(22, bold=True, mono=True)
    f_h1 = load_font(54, bold=True)
    f_card_t = load_font(26, bold=True, mono=True)
    f_code = load_font(21, bold=False, mono=True)
    f_stat_v = load_font(44, bold=True, mono=True)
    f_stat_l = load_font(19, bold=True, mono=True)

    # Header
    draw.rounded_rectangle([(72, 54), (710, 96)], radius=20, fill=(10, 42, 56), outline=(34, 211, 238), width=2)
    draw.text((96, 62), "QNX NEUTRINO 8.0  ·  IEC 62304 CLASS C ARCHITECTURE", font=f_eyebrow, fill=(103, 232, 249))
    draw.text((72, 114), "Zero-Allocation C99/C11 Core & Verified Parity", font=f_h1, fill=(240, 253, 255))

    # Left Card: Real QNX 8.0 RT Runtime
    draw.rounded_rectangle([(72, 206), (945, 738)], radius=16, fill=(7, 27, 38), outline=(34, 211, 238), width=2)
    draw.text((104, 230), "qnx-c/src/medsync_qnx_rt.c  (SCHED_FIFO Prio 60)", font=f_card_t, fill=(34, 211, 238))
    code_left = [
        "mlockall(MCL_CURRENT | MCL_FUTURE);",
        "ThreadCtl(_NTO_TCTL_IO, 0);",
        "sp.sched_priority = MEDSYNC_RT_PRIORITY; /* Prio 60 */",
        "sched_setscheduler(0, SCHED_FIFO, &sp);",
        "secpol_transition_type(NULL, \"rt_servo_t\", 0);",
        "",
        "SIGEV_PULSE_INIT(&sigev, coid, 60, PULSE_TICK, 0);",
        "timer_create(CLOCK_MONOTONIC, &sigev, &timer_id);",
        "its.it_interval.tv_nsec = 1000000L; /* Exact 1 kHz */",
        "",
        "/* Zero-Copy Scatter-Gather Sensor Fusion */",
        "SETIOV(&siov[0], &hdr,  sizeof(hdr));",
        "SETIOV(&siov[1], &surg, sizeof(surg)); /* 6-DOF Arm */",
        "SETIOV(&siov[2], &icu,  sizeof(icu));  /* Vent + IV */",
        "MsgReceivev(chid, riov, 3, NULL);",
        "dt_ns = (ClockCycles() - prev) * 1e9 / cycles_per_sec;",
        "if (state.solenoid_clamped) write(interlock_fd, &cmd, 1);",
    ]
    cy = 282
    for line in code_left:
        col = (110, 231, 183) if line.startswith("/*") else (218, 245, 252)
        draw.text((104, cy), line, font=f_code, fill=col)
        cy += 26

    # Right Card: Least-Privilege Security Policy + Bootfiles
    draw.rounded_rectangle([(975, 206), (1848, 520)], radius=16, fill=(7, 27, 38), outline=(244, 63, 94), width=2)
    draw.text((1006, 230), "policy/medsync_iec62304.secpol  (Isolation)", font=f_card_t, fill=(251, 113, 133))
    code_right = [
        "allow rt_servo_t /dev/med_interlock:file { read write };",
        "allow rt_servo_t self:ability { PROCMGR_AID_PRIORITY:55-62 };",
        "",
        "allow bedside_ui_t   /dev/medsync/telemetry_ro:file { read };",
        "allow hospital_hl7_t self:ability { PROCMGR_AID_PRIORITY:1-12 };",
        "# DENIED: UI & HL7 CANNOT open /dev/med_interlock!",
        "# Dual mkifs: aarch64le (RPi4/Orin) + x86_64 Surgical Cart",
    ]
    cy = 282
    for line in code_right:
        col = (253, 164, 175) if line.startswith("#") else (218, 245, 252)
        draw.text((1006, cy), line, font=f_code, fill=col)
        cy += 30

    # Bottom-Right Verification Scoreboard Cards (2x2)
    cards = [
        ((975, 545, 1398, 738), "0 Warnings", "MSVC cl /W4 /WX /std:c11", (16, 185, 129)),
        ((1424, 545, 1848, 738), "3,200 Ticks", "100% BIT-EXACT C11 <-> JS", (34, 211, 238)),
        ((72, 766, 638, 926), "21 / 21 PASS", "AUTOMATED + HEADLESS CHROME QA", (16, 185, 129)),
        ((668, 766, 1244, 926), "309 us Trip", "SOLENOID INTERLOCK (< 500 us)", (244, 63, 94)),
        ((1274, 766, 1848, 926), "0 Misses", "1 kHz UNDER 99% HL7 FLOOD", (251, 191, 36)),
    ]
    for box, val, lbl, accent in cards:
        draw.rounded_rectangle([(box[0], box[1]), (box[2], box[3])], radius=14, fill=(10, 34, 48), outline=accent, width=2)
        draw.text((box[0] + 28, box[1] + 32), val, font=f_stat_v, fill=accent)
        draw.text((box[0] + 28, box[1] + 94), lbl, font=f_stat_l, fill=(175, 215, 232))

    img.save(dest)


def render_outro_slide(dest: Path):
    base = Image.open(MEDIA_DIR / "cover_1200x675.png").convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    # Darken slightly for crisp closing CTA overlay
    overlay = Image.new("RGBA", (W, H), (4, 17, 24, 195))
    comp = Image.alpha_composite(base.convert("RGBA"), overlay).convert("RGB")
    draw = ImageDraw.Draw(comp)

    f_badge = load_font(24, bold=True, mono=True)
    f_big = load_font(82, bold=True)
    f_sub = load_font(32, bold=False)
    f_url = load_font(28, bold=True, mono=True)
    f_meta = load_font(22, bold=True, mono=True)

    cx = W // 2
    draw.rounded_rectangle([(cx - 390, 150), (cx + 390, 202)], radius=26, fill=(10, 42, 56), outline=(16, 185, 129), width=2)
    draw.text((cx, 176), "QNX GLOBAL HACKATHON 2026 · TRACK 1: ROBOTICS & MEDICAL", font=f_badge, fill=(110, 231, 183), anchor="mm")

    draw.text((cx, 305), "QNX-MedSync", font=f_big, fill=(244, 253, 255), anchor="mm")
    draw.text((cx, 392), "Hard-Real-Time 1 kHz Surgical Robotics & ICU Safety on QNX Neutrino 8.0", font=f_sub, fill=(185, 224, 240), anchor="mm")

    # Two crisp URL cards
    draw.rounded_rectangle([(240, 480), (1680, 578)], radius=16, fill=(7, 27, 38), outline=(34, 211, 238), width=2)
    draw.text((cx, 529), "LIVE WORKBENCH:  https://ngominhtam1998.github.io/qnx-medsync/", font=f_url, fill=(34, 211, 238), anchor="mm")

    draw.rounded_rectangle([(240, 606), (1680, 704)], radius=16, fill=(7, 27, 38), outline=(16, 185, 129), width=2)
    draw.text((cx, 655), "MIT OPEN SOURCE:  https://github.com/ngominhtam1998/qnx-medsync", font=f_url, fill=(110, 231, 183), anchor="mm")

    draw.text((cx, 795), "21/21 Automated Tests PASS · 3,200 Bit-Exact C11 <-> JS Ticks · Zero External Dependencies", font=f_meta, fill=(253, 230, 138), anchor="mm")
    comp.save(dest)


def add_lower_third(img: Image.Image, title: str, subtitle: str) -> Image.Image:
    out = img.convert("RGBA")
    draw = ImageDraw.Draw(out)
    bar_h = 104
    y0 = H - bar_h - 22
    draw.rounded_rectangle([(34, y0), (W - 34, H - 22)], radius=14, fill=(4, 17, 24, 228), outline=(34, 211, 238, 220), width=2)
    draw.rectangle([(34, y0 + 14), (42, H - 36)], fill=(16, 185, 129, 255))
    f_t = load_font(30, bold=True)
    f_s = load_font(21, bold=False, mono=True)
    draw.text((64, y0 + 16), title, font=f_t, fill=(244, 253, 255, 255))
    draw.text((64, y0 + 58), subtitle, font=f_s, fill=(103, 232, 249, 255))
    return out.convert("RGB")


async def synthesize_beats(audio_dir: Path):
    audio_dir.mkdir(parents=True, exist_ok=True)
    paths = []
    for b in BEATS:
        mp3_path = audio_dir / f"{b['id']}.mp3"
        wav_path = audio_dir / f"{b['id']}.wav"
        comm = edge_tts.Communicate(b["text"], VOICE, rate="+6%")
        await comm.save(str(mp3_path))
        # Pad 0.35s crisp breath tail at end of each beat, convert to 48kHz stereo PCM wav
        run_cmd([
            "ffmpeg", "-y", "-i", str(mp3_path),
            "-af", "apad=pad_dur=0.35",
            "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
            str(wav_path),
        ])
        dur = ffprobe_duration(wav_path)
        paths.append((b, wav_path, dur))
        print(f"  TTS {b['id']}: {dur:.2f}s")
    return paths


def run_gate2_asr(beat_wavs):
    print("\n=== GATE 2: Local faster-whisper ASR Verification ===")
    model = WhisperModel("tiny.en", device="cpu", compute_type="int8")
    asr_report = []
    for b, wav_path, dur in beat_wavs:
        proc = subprocess.run(
            ["ffmpeg", "-v", "error", "-i", str(wav_path), "-ar", "16000", "-ac", "1", "-f", "f32le", "-"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            check=True,
        )
        audio_np = np.frombuffer(proc.stdout, dtype=np.float32)
        segments, _ = model.transcribe(audio_np, beam_size=1, vad_filter=False)
        transcript = " ".join(seg.text.strip() for seg in segments).strip()
        ref_words = set(re.findall(r"[a-z0-9]+", b["text"].lower()))
        hyp_words = set(re.findall(r"[a-z0-9]+", transcript.lower()))
        overlap = len(ref_words & hyp_words) / max(1, len(ref_words))
        print(f"  ASR [{b['id']}] overlap={overlap*100:.1f}% | \"{transcript[:95]}...\"")
        if overlap < 0.65:
            raise RuntimeError(f"Gate-2 ASR overlap too low on {b['id']}: {overlap:.2f}\nRef: {b['text']}\nHyp: {transcript}")
        asr_report.append({"id": b["id"], "dur_s": round(dur, 2), "overlap": round(overlap, 3), "transcript": transcript})
    return asr_report


def generate_ambient_bed(dest_wav: Path, total_dur: float):
    # Subtle subordinate clean clinical synth chord (C2 + G2 + D3 soft filtered sine pad, -30 dB)
    sr = 48000
    n = int(math.ceil(total_dur * sr))
    t = np.arange(n, dtype=np.float32) / sr
    sig = (
        0.45 * np.sin(2.0 * np.pi * 65.41 * t)
        + 0.30 * np.sin(2.0 * np.pi * 98.00 * t)
        + 0.18 * np.sin(2.0 * np.pi * 146.83 * t)
        + 0.07 * np.sin(2.0 * np.pi * 196.00 * t)
    )
    # Slow breathing LFO envelope + clean fade-in/out
    lfo = 0.78 + 0.22 * np.sin(2.0 * np.pi * 0.12 * t)
    env = np.ones_like(t)
    fade_n = min(n // 4, int(1.5 * sr))
    env[:fade_n] = np.linspace(0.0, 1.0, fade_n, dtype=np.float32)
    env[-fade_n:] = np.linspace(1.0, 0.0, fade_n, dtype=np.float32)
    pad = (sig * lfo * env * 0.022).astype(np.float32)
    stereo = np.stack([pad, pad], axis=1)
    pcm16 = np.clip(stereo * 32767.0, -32768, 32767).astype(np.int16)
    proc = subprocess.run(
        ["ffmpeg", "-y", "-f", "s16le", "-ar", "48000", "-ac", "2", "-i", "-", str(dest_wav)],
        input=pcm16.tobytes(),
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=True,
    )
    return proc.returncode


def two_pass_loudnorm(narration_wav: Path, bed_wav: Path, out_wav: Path):
    mixed_raw = TMP_DIR / "mixed_raw.wav"
    run_cmd([
        "ffmpeg", "-y",
        "-i", str(narration_wav),
        "-i", str(bed_wav),
        "-filter_complex", "[0:a][1:a]amix=inputs=2:duration=first:dropout_transition=0,alimiter=limit=0.95[aout]",
        "-map", "[aout]", "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
        str(mixed_raw),
    ])

    # Pass 1: Measure exact integrated loudness & true peak
    p1 = run_cmd([
        "ffmpeg", "-y", "-i", str(mixed_raw),
        "-af", "loudnorm=I=-14:TP=-1.5:LRA=9:print_format=json",
        "-f", "null", "-",
    ])
    m = re.search(r"\{[^{}]*\"input_i\"[^{}]*\}", p1.stderr, re.DOTALL)
    if not m:
        raise RuntimeError(f"loudnorm pass 1 JSON not found:\n{p1.stderr}")
    stats = json.loads(m.group(0))
    print(f"  Loudnorm Pass 1: input_i={stats['input_i']} LUFS, input_tp={stats['input_tp']} dBFS")

    # Pass 2: Exact linear broadcast normalization
    af_p2 = (
        f"loudnorm=I=-14:TP=-1.5:LRA=9:linear=true:"
        f"measured_I={stats['input_i']}:measured_LRA={stats['input_lra']}:"
        f"measured_TP={stats['input_tp']}:measured_thresh={stats['input_thresh']}:"
        f"offset={stats['target_offset']}"
    )
    run_cmd([
        "ffmpeg", "-y", "-i", str(mixed_raw),
        "-af", af_p2,
        "-ar", "48000", "-ac", "2", "-c:a", "pcm_s16le",
        str(out_wav),
    ])


def render_beat_clip(b: dict, dur: float, idx: int, slide_path: Path, clip_path: Path):
    # Prepare crisp 1080p base image (with lower-third on live app shots; full-bleed on cover/arch/outro)
    src = Image.open(slide_path).convert("RGB").resize((W, H), Image.Resampling.LANCZOS)
    if b["source"].endswith(".png"):
        src = add_lower_third(src, b["title"], b["subtitle"])
    framed_png = TMP_DIR / f"framed_{b['id']}.png"
    src.save(framed_png)

    frames = max(1, int(round(dur * FPS)))
    z0, z1 = b["zoom"]
    px, py = b["pan"]
    # Smooth deterministic Ken Burns expression (starts immediately bright at Frame 0!)
    z_expr = f"{z0:.4f}+({z1 - z0:.4f})*on/{frames}"
    x_expr = f"iw/2-(iw/zoom/2)+({px:.3f})*(iw-iw/zoom)*on/{frames}"
    y_expr = f"ih/2-(ih/zoom/2)+({py:.3f})*(ih-ih/zoom)*on/{frames}"

    vf = (
        f"scale=2048:1152:flags=lanczos,"
        f"zoompan=z='{z_expr}':x='{x_expr}':y='{y_expr}':d={frames}:s={W}x{H}:fps={FPS},"
        f"format=yuv420p"
    )
    run_cmd([
        "ffmpeg", "-y",
        "-i", str(framed_png),
        "-vf", vf,
        "-t", f"{frames / FPS:.6f}",
        "-r", str(FPS),
        "-c:v", "libx264", "-preset", "fast", "-crf", "20", "-pix_fmt", "yuv420p",
        str(clip_path),
    ])
    print(f"  CLIP {idx+1}/{len(BEATS)} {b['id']}: {frames} frames ({frames/FPS:.2f}s)")


def measure_final_mp4(mp4: Path):
    probe = json.loads(run_cmd([
        "ffprobe", "-v", "error", "-show_streams", "-show_format", "-of", "json", str(mp4)
    ]).stdout)
    v_stream = next(s for s in probe["streams"] if s["codec_type"] == "video")
    a_stream = next(s for s in probe["streams"] if s["codec_type"] == "audio")
    v_dur = float(v_stream.get("duration") or probe["format"]["duration"])
    a_dur = float(a_stream.get("duration") or probe["format"]["duration"])
    drift = abs(v_dur - a_dur)

    ebur = run_cmd(["ffmpeg", "-i", str(mp4), "-vn", "-af", "ebur128=peak=true", "-f", "null", "-"]).stderr
    i_match = re.findall(r"I:\s+(-?\d+\.\d+)\s+LUFS", ebur)
    tp_match = re.findall(r"Peak:\s+(-?\d+\.\d+)\s+dBFS", ebur)
    lufs = float(i_match[-1]) if i_match else -99.0
    peak = float(tp_match[-1]) if tp_match else 0.0

    return {
        "width": int(v_stream["width"]),
        "height": int(v_stream["height"]),
        "fps": v_stream["r_frame_rate"],
        "v_codec": v_stream["codec_name"],
        "a_codec": a_stream["codec_name"],
        "sample_rate": int(a_stream["sample_rate"]),
        "v_dur": v_dur,
        "a_dur": a_dur,
        "drift_s": drift,
        "lufs": lufs,
        "true_peak_dbfs": peak,
        "size_mb": round(mp4.stat().st_size / (1024 * 1024), 2),
    }


def extract_qa_artifacts(mp4: Path, dur: float):
    # 1. True Encoded Frame 0 directly from final MP4
    run_cmd([
        "ffmpeg", "-y", "-i", str(mp4), "-frames:v", "1", "-q:v", "2", str(FRAME0_JPG)
    ])
    # 2. 3x3 Contact Sheet sampled across the entire video
    timestamps = [0.5 + (dur - 1.5) * i / 8.0 for i in range(9)]
    tile_w, tile_h = 640, 360
    sheet = Image.new("RGB", (tile_w * 3, tile_h * 3), (4, 17, 24))
    f_ts = load_font(22, bold=True, mono=True)
    for idx, ts in enumerate(timestamps):
        t_jpg = TMP_DIR / f"cs_{idx}.jpg"
        run_cmd(["ffmpeg", "-y", "-ss", f"{ts:.2f}", "-i", str(mp4), "-frames:v", "1", "-q:v", "2", str(t_jpg)])
        tile = Image.open(t_jpg).convert("RGB").resize((tile_w, tile_h), Image.Resampling.LANCZOS)
        d = ImageDraw.Draw(tile)
        d.rounded_rectangle([(10, 10), (132, 42)], radius=6, fill=(4, 17, 24), outline=(34, 211, 238), width=2)
        d.text((22, 15), f"t={ts:05.1f}s", font=f_ts, fill=(103, 232, 249))
        sheet.paste(tile, ((idx % 3) * tile_w, (idx // 3) * tile_h))
    sheet.save(CONTACT_JPG, quality=92)
    print(f"  Extracted {FRAME0_JPG.name} and {CONTACT_JPG.name}")


def main():
    if TMP_DIR.exists():
        shutil.rmtree(TMP_DIR)
    TMP_DIR.mkdir(parents=True, exist_ok=True)
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)

    print("=== 1. Rendering Architecture & Outro 1080p Slides ===")
    arch_png = TMP_DIR / "arch_slide.png"
    outro_png = TMP_DIR / "outro_slide.png"
    render_arch_slide(arch_png)
    render_outro_slide(outro_png)

    print("\n=== 2. Synthesizing Narration (Edge TTS en-US-BrianMultilingualNeural) ===")
    audio_dir = TMP_DIR / "audio"
    beat_wavs = asyncio.run(synthesize_beats(audio_dir))

    # Gate-2 ASR audit
    asr_report = run_gate2_asr(beat_wavs)

    # Concatenate narration WAVs
    narration_list = TMP_DIR / "narration_list.txt"
    narration_list.write_text(
        "\n".join(f"file '{wav.as_posix()}'" for _, wav, _ in beat_wavs),
        encoding="utf-8",
    )
    narration_full = TMP_DIR / "narration_full.wav"
    run_cmd([
        "ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(narration_list),
        "-c", "copy", str(narration_full),
    ])
    total_audio_dur = ffprobe_duration(narration_full)
    print(f"\n  Total Narration Duration: {total_audio_dur:.2f}s")
    if total_audio_dur >= 178.0:
        raise RuntimeError(f"Video exceeds 3:00 limit: {total_audio_dur:.2f}s")

    print("\n=== 3. Mixing Subtle Ambient Bed + 2-Pass Linear Loudnorm (-14 LUFS) ===")
    bed_wav = TMP_DIR / "ambient_bed.wav"
    master_wav = TMP_DIR / "master_audio.wav"
    generate_ambient_bed(bed_wav, total_audio_dur)
    two_pass_loudnorm(narration_full, bed_wav, master_wav)

    print("\n=== 4. Rendering 1080p 30fps Video Clips ===")
    clips_dir = TMP_DIR / "clips"
    clips_dir.mkdir(parents=True, exist_ok=True)
    clip_paths = []
    for idx, (b, _, dur) in enumerate(beat_wavs):
        if b["source"] == "cover":
            src_img = MEDIA_DIR / "cover_1200x675.png"
        elif b["source"] == "arch_slide":
            src_img = arch_png
        elif b["source"] == "outro_slide":
            src_img = outro_png
        else:
            src_img = MEDIA_DIR / b["source"]
        clip_p = clips_dir / f"clip_{idx:02d}_{b['id']}.mp4"
        render_beat_clip(b, dur, idx, src_img, clip_p)
        clip_paths.append(clip_p)

    # Concat clips losslessly then mux with exact trimmed AAC 48kHz audio (|v_dur - a_dur| <= 0.02s)
    vlist = TMP_DIR / "video_list.txt"
    vlist.write_text("\n".join(f"file '{p.as_posix()}'" for p in clip_paths), encoding="utf-8")
    video_raw = TMP_DIR / "video_raw.mp4"
    run_cmd(["ffmpeg", "-y", "-f", "concat", "-safe", "0", "-i", str(vlist), "-c", "copy", str(video_raw)])
    raw_v_dur = ffprobe_duration(video_raw)

    run_cmd([
        "ffmpeg", "-y",
        "-i", str(video_raw),
        "-i", str(master_wav),
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "copy",
        "-af", f"atrim=end={raw_v_dur:.4f},asetpts=PTS-STARTPTS",
        "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
        "-movflags", "+faststart",
        str(OUT_MP4),
    ])

    print("\n=== 5. Gate-3 ffprobe, ebur128 & QA Extraction ===")
    metrics = measure_final_mp4(OUT_MP4)
    print(json.dumps(metrics, indent=2))

    # Strict Fail-Closed Broadcast Assertions
    assert metrics["width"] == 1920 and metrics["height"] == 1080, f"Bad resolution: {metrics}"
    assert metrics["sample_rate"] == 48000, f"Bad sample rate: {metrics}"
    assert metrics["drift_s"] <= 0.05, f"A/V drift {metrics['drift_s']:.4f}s > 0.05s"
    assert -14.5 <= metrics["lufs"] <= -13.5, f"LUFS out of spec: {metrics['lufs']}"
    assert metrics["true_peak_dbfs"] <= -1.0, f"True peak > -1.0 dBFS: {metrics['true_peak_dbfs']}"
    assert 120.0 <= metrics["v_dur"] <= 165.0, f"Duration out of ideal ~2:05-2:25 range: {metrics['v_dur']:.2f}s"

    extract_qa_artifacts(OUT_MP4, metrics["v_dur"])

    # Clean up temporary render folders immediately (keep frame0_real_encoded.jpg & contact_sheet.jpg in media/)
    shutil.rmtree(TMP_DIR, ignore_errors=True)
    print("\n=== VIDEO BUILD & CLEANUP COMPLETE (PASS) ===")
    print(json.dumps({"metrics": metrics, "asr_beats": len(asr_report)}, indent=2))


if __name__ == "__main__":
    main()
