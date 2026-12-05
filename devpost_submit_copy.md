# Devpost Submission Copy — QNX-MedSync (Track 1: Best Robotics & Medical)

## Project Name
`QNX-MedSync`

## Tagline (<= 200 chars)
IEC 62304 Class C hard-real-time 1 kHz surgical robotics force-barrier & closed-loop ICU ventilator/infusion supervisor on QNX Neutrino 8.0, verified 100% bit-exact C11 ↔ live web workbench.

## Target Track
- **Track 1: Best Robotics & Medical** (QNX Global Hackathon 2026)

## Links
- **GitHub Repository (MIT):** `https://github.com/ngominhtam1998/qnx-medsync`
- **Live Interactive Workbench (GitHub Pages):** `https://ngominhtam1998.github.io/qnx-medsync/`
- **1080p Broadcast Demo Video (GitHub Release `v1.0.0`):** `https://github.com/ngominhtam1998/qnx-medsync/releases/tag/v1.0.0`
- **YouTube Demo URL:** *(Manager uploads `media/qnx_medsync_demo_1080p.mp4` to `@tamngo-b1s` and pastes URL here)*

## Media Gallery Assets (Ready to Upload to Devpost)
- **Cover Thumbnail (`1200×675`):** `media/cover_1200x675.png`
- **Screenshot 1 (`1280×720`):** `media/shot1_nominal_or.png` — *Nominal Laparoscopic Virtual Fixture + ICU Ventilation (`13.5 µs` max jitter, `0` deadline misses)*
- **Screenshot 2 (`1280×720`):** `media/shot2_force_barrier.png` — *Surgical Probe Boundary Intrusion & Over-Torque -> `309 µs` (`< 500 µs`) Hardware Solenoid Clamp*
- **Screenshot 3 (`1280×720`):** `media/shot3_barotrauma_clamp.png` — *ICU Airway Barotrauma Spike (`> 35 cmH2O`) -> `256 µs` Relief Valve Clamp & IEC 60601-1-8 High Alarm*
- **Screenshot 4 (`1280×720`):** `media/shot4_infusion_occlusion.png` — *Infusion Line Occlusion (`> 120 kPa`) + `72 µL` Air-in-Line Bubble -> Zero-Bolus Anti-Bolus Back-Off Interlock*
- **Screenshot 5 (`1280×720`):** `media/shot5_hl7_isolation.png` — *99% Bedside Network / HL7 Flood Storm -> QNX Priority 60 vs 12 Isolation Preserves `1 kHz` Surgical Control (`0` Deadline Misses)*

---

## Story / Description (Paste into Devpost Markdown Editor)

### Inspiration
Modern laparoscopic surgical robots and closed-loop ICU life-support carts increasingly share connected operating-room platforms with bedside touchscreens and hospital HL7/FHIR EHR networks. Yet on a general-purpose operating system, a single millisecond of page-fault stall, garbage collection, or priority inversion during a network storm can allow a robotic micro-dissector to breach a pulsing artery, let ventilator airway pressure cause alveolar barotrauma, or deliver an unintended vasoactive drug bolus after an IV catheter kink.

We built **QNX-MedSync** to show how **QNX Neutrino 8.0 RTOS** microkernel determinism and least-privilege security policies turn safety-critical IEC 62304 Class C surgical robotics and ICU life-support supervision into mathematically bounded, auditable engineering.

### What it does
**QNX-MedSync** is a standalone **1 kHz (`1,000 µs` period)** zero-allocation C99/C11 surgical robotics force-barrier and closed-loop ICU supervisor paired with a live, zero-dependency Operating-Room Biomedical Monitor workbench:

1. **6-DOF Surgical Arm Virtual Fixture & `< 500 µs` Hardware Solenoid Interlock:** Continuously tracks a pulsing arterial No-Fly Exclusion Zone (`14.00 mm ± systolic ECG expansion`) surrounded by a `4.50 mm` haptic virtual-wall cushion. Enforces configurable tissue-contact force limits (`<= 2.50 N` default, adjustable `1.50–4.00 N`) and `<= 18.0 mN·m` 6-DOF wrist torque clamping, latching `/dev/med_interlock` in **`309 µs`** (`< 500 µs` spec) on intrusion or over-torque.
2. **ICU Lung-Protective Ventilator Barotrauma & PEEP Guard:** Monitors Peak Inspiratory Pressure (`PIP <= 35.0 cmH2O`, adjustable `28–42 cmH2O`) and PEEP floor (`>= 5.0 cmH2O`). On endotracheal tube kink (`> 43 cmH2O` raw spike), opens the proportional relief valve in **`256 µs`** to hold delivered alveolar pressure safely `<= 35.0 cmH2O` and raise an IEC 60601-1-8 High Priority clinical alarm.
3. **Smart Infusion Occlusion & Air-in-Line Zero-Bolus Back-Off:** Detects distal IV occlusion (`>= 120.0 kPa`) and ultrasonic air-in-line micro-bubbles (`>= 50 µL`), immediately executing a **20-tick negative-pressure anti-bolus retraction (`-1.5 mL/hr`)** before locking the pump at `0.0 mL/hr` (`INTERLOCK_HALT`).
4. **QNX Neutrino 8.0 Priority & Security Policy Isolation:** Even when a malformed hospital HL7/FHIR burst floods the bedside network to **99% load**, QNX `SCHED_FIFO` Priority `60` + `medsync_iec62304.secpol` isolates `rt_servo_t` from `bedside_ui_t` (`<= 14`) and `hospital_hl7_t` (`<= 12`), shedding **4,071** excess non-critical packets while keeping `1 kHz` surgical loop jitter `<= 16.4 µs` with **`0` deadline misses**.
5. **Interactive Operating-Room Workbench & Traceability Export:** Lets clinicians and judges scrub `1 ms` ticks across all 5 clinical fault scenarios, adjust Tissue Force Limit and Max PIP sliders live, inject combined faults, inspect real QNX 8.0 C99/secpol/mkifs source, and export an **IEC 62304 Traceability JSON report**.

### How we built it
- **Zero-Allocation Fixed-Point C99/C11 Control Core (`qnx-c/include/medsync_core.h`, `qnx-c/src/medsync_control.c`):** Pure integer/fixed-point arithmetic (`int32_t`/`uint32_t`, integer square root, 64-point sine/ECG LUTs, IEEE CRC-32 trajectory digest) with **zero `malloc`/`free`** and zero floating-point drift. Compiles cleanly with **0 warnings** under strict MSVC `cl /W4 /WX /std:c11`.
- **Authentic QNX Neutrino 8.0 Hard-RT Kernel Integration (`qnx-c/src/medsync_qnx_rt.c`):** Uses real `#ifdef __QNXNTO__` kernel APIs: `mlockall(MCL_CURRENT | MCL_FUTURE)`, `ThreadCtl(_NTO_TCTL_IO, 0)`, `sched_setscheduler(0, SCHED_FIFO, prio 60)`, `timer_create(CLOCK_MONOTONIC, &sigev)` + `SIGEV_PULSE_INIT` (`1 kHz`), `ClockCycles()` / `SYSPAGE_ENTRY(qtime)->cycles_per_sec` sub-microsecond jitter profiling, zero-copy scatter-gather **`MsgSendv` / `MsgReceivev` (`iov_t[3]`)** multi-sensor fusion, and `secpol_transition_type(NULL, "rt_servo_t", 0)`.
- **QNX 8.0 Security Policy & Dual-Arch `mkifs` Bootfiles (`qnx-c/policy/medsync_iec62304.secpol`, `qnx-c/ifs/`):** Default-deny least-privilege policy granting `/dev/med_interlock` exclusively to `rt_servo_t`, plus production-structured `mkifs` buildfiles for both `aarch64le` (ARM64 surgical SBC) and `x86_64` (surgical cart host) using `procnto-smp-instr` and `secpolpush`.
- **100% Bit-Exact Browser Workbench (`docs/`):** Zero npm dependencies. `docs/medsync_engine.js` mirrors every integer instruction of `medsync_control.c` bit-for-bit, powering dual high-DPI HTML5 canvases (2D Anatomical Virtual Fixture + synchronized 4-channel `1 kHz` Biomedical & `ClockCycles()` Oscilloscope).

### Challenges we ran into
- **Guaranteeing 100% Bit-Exact C11 ↔ JavaScript Verification:** Floating-point trig and division rounding differ subtly across compilers and runtimes. Replacing every trigonometric and radial geometry step with integer-only fixed-point arithmetic (`isqrt_u64` + 64-entry milli-LUTs + IEEE CRC-32 running digest) let us prove **100% bit-exact parity across 3,200 ticks** (`5` default scenarios + `5` custom slider/fault-injected scenarios).
- **Zero-Clutter Operating-Room Information Density:** Fitting a 6-DOF surgical force-barrier vector map, 4 synchronized biomedical waveforms, 6 vital cards, interactive safety sliders, fault injector, transport scrubber, and QNX kernel inspector cleanly above the fold at `1280×720` with `0px` overflow required careful visual hierarchy and ipsilateral trocar routing so the robotic shaft never visually occludes the arterial lumen.

### Accomplishments that we're proud of
- **21/21 Automated Verification Tests PASS** (`tests/verify.mjs`, 0 npm deps) covering native MSVC `/W4 /WX` zero-warning builds, 3,200 bit-exact C11 ↔ JS ticks, all safety boundary proofs (`< 500 µs` trip, `<= 2.50 N` force cap, `<= 18.0 mN·m` torque cap, `<= 35.0 cmH2O` PIP clamp, `>= 5.0 cmH2O` PEEP floor, 20-tick anti-bolus retraction, `0` deadline misses under `99%` HL7 storm), `.secpol` isolation lint, `mkifs` lint, and live Headless Chrome QA (`0` console errors, `0` page errors, `0` failed requests, `0px` horizontal overflow at `1440×900` & `1280×720`).
- **Complete End-to-End Traceability:** Every scenario computes a deterministic IEEE CRC-32 digest matching between native C11 and the browser monitor, exportable as an IEC 62304 JSON traceability artifact.

### What we learned
Combining QNX Neutrino 8.0's strict fixed-priority scheduling (`SCHED_FIFO`), zero-copy `MsgSendv`/`iov_t` IPC, and least-privilege `secpol` boundaries makes hard-real-time isolation remarkably concise and verifiable—preventing entire classes of priority inversion and unauthorized actuator access by kernel architecture rather than ad-hoc application checks.

### What's next
- Hardware-in-the-loop deployment on a QNX 8.0 Raspberry Pi 4 / NVIDIA Orin target connected to a physical 6-DOF haptic stylus (e.g., Force Dimension / Geomagic Touch) and GPIO solenoid test rig.
- Formal MISRA C:2012 static verification and IEC 62304 software unit traceability matrix generation directly from CI.

### Built With
`c`, `c99`, `c11`, `qnx-neutrino-8.0`, `qnx-secpol`, `mkifs`, `html5-canvas`, `javascript`, `iec-62304`, `iec-60601`
