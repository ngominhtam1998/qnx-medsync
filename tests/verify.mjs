/*
 * QNX-MedSync — Zero-Dependency End-to-End Verification Suite
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Verifies:
 *   - Native MSVC cl /W4 /WX /std:c11 compilation (0 warnings)
 *   - 100% bit-exact C11 <-> JS parity across all 5 scenarios (3,200 ticks total)
 *   - IEC 62304 / IEC 60601-1-8 safety invariants (< 500 us trip, PIP/PEEP, anti-bolus, HL7 iso)
 *   - Real QNX 8.0 APIs, least-privilege .secpol, and aarch64/x86_64 mkifs bootfiles
 *   - Live Headless Chrome DOM, Dual-Canvas, Interactive Controls & 0px Overflow QA
 */

import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  MEDSYNC_CONST,
  ALARM_STATE,
  FAULT_BITS,
  defaultConfig,
  initState,
  generateSensorFrame,
  stepState,
  runScenarioTrace,
} from '../docs/medsync_engine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const QNX_DIR = path.join(ROOT, 'qnx-c');
const BUILD_DIR = path.join(QNX_DIR, 'build');
const EXE_PATH = path.join(BUILD_DIR, 'medsync_host_cli.exe');
const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const VCVARS_BAT = 'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat';

const results = [];
let cDefaultOutput = null;
let cCustomOutput = null;

async function test(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    const dt = Date.now() - t0;
    results.push({ name, pass: true, dt });
    console.log(`  [PASS] ${name} (${dt} ms)`);
  } catch (err) {
    const dt = Date.now() - t0;
    results.push({ name, pass: false, dt, err: err.message });
    console.error(`  [FAIL] ${name} (${dt} ms): ${err.message}`);
  }
}

/* =========================================================================
 * Static HTTP Server + Minimal Zero-Dep Headless Chrome CDP Client
 * ========================================================================= */

function startDocsServer() {
  const docsDir = path.join(ROOT, 'docs');
  const mimeTypes = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const abs = path.resolve(docsDir, rel);
      if (!abs.startsWith(docsDir) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(abs).toLowerCase();
      res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
      fs.createReadStream(abs).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, port: addr.port, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function launchHeadlessChrome() {
  assert.ok(fs.existsSync(CHROME_EXE), `Chrome not found at ${CHROME_EXE}`);
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qnx-medsync-chrome-'));
  const proc = spawn(
    CHROME_EXE,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-background-networking',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderrBuf = '';
    const timer = setTimeout(() => reject(new Error('Timed out waiting for Chrome DevTools WS')), 15000);
    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chrome exited early with code ${code}: ${stderrBuf}`));
    });
  });

  const baseHttp = wsUrl.replace(/^ws:\/\//, 'http://').replace(/\/devtools\/browser\/.*$/, '');
  const listRes = await fetch(`${baseHttp}/json/list`);
  const targets = await listRes.json();
  const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
  assert.ok(pageTarget?.webSocketDebuggerUrl, 'No Chrome page target found');

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();

  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(msg.error.message));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill('SIGTERM'); } catch {}
    await new Promise((r) => setTimeout(r, 300));
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  };

  return { send, on, close };
}

/* =========================================================================
 * Execute Full Verification Suite
 * ========================================================================= */

console.log('=== QNX-MedSync Verification Suite (IEC 62304 Class C / QNX 8.0) ===');

await test('01. MSVC cl /W4 /WX /std:c11 compiles C11 suite with 0 warnings', () => {
  assert.ok(fs.existsSync(VCVARS_BAT), `MSVC vcvars64.bat not found at ${VCVARS_BAT}`);
  fs.mkdirSync(BUILD_DIR, { recursive: true });
  const cmd = `call "${VCVARS_BAT}" >nul && cl /nologo /W4 /WX /std:c11 /O2 /I"${path.join(QNX_DIR, 'include')}" "${path.join(QNX_DIR, 'src', 'medsync_control.c')}" "${path.join(QNX_DIR, 'src', 'medsync_qnx_rt.c')}" "${path.join(QNX_DIR, 'src', 'medsync_host_cli.c')}" /Fo"${BUILD_DIR}\\\\" /Fe"${EXE_PATH}"`;
  const res = spawnSync('cmd.exe', ['/d', '/s', '/c', `"${cmd}"`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
  });
  assert.equal(res.status, 0, `MSVC compile failed:\n${res.stdout}\n${res.stderr}`);
  assert.ok(!/warning C\d+/i.test(res.stdout + res.stderr), `Unexpected compiler warnings:\n${res.stdout}`);
  assert.ok(fs.existsSync(EXE_PATH), 'Compiled medsync_host_cli.exe missing');
});

await test('02. Zero dynamic allocation in medsync_control.c (IEC 62304 Class C)', () => {
  const src = fs.readFileSync(path.join(QNX_DIR, 'src', 'medsync_control.c'), 'utf8');
  assert.ok(!/\b(malloc|calloc|realloc|free)\s*\(/.test(src), 'Dynamic heap allocation prohibited in RT control core');
});

await test('03. Bit-exact C11 <-> JS parity across all 5 default scenarios (1,600 ticks)', () => {
  const raw = execFileSync(EXE_PATH, ['--trace', '--ticks', '320'], {
    encoding: 'utf8',
    maxBuffer: 25 * 1024 * 1024,
  });
  cDefaultOutput = JSON.parse(raw);
  assert.equal(cDefaultOutput.scenarios.length, 5);
  let checkedTicks = 0;
  const fields = [
    't', 'px', 'py', 'ar', 'cl', 'cf', 'bf', 'af', 'tq', 'aw', 'raw', 'vt',
    'ip', 'ir', 'ab', 'ecg', 'sp', 'hr', 'sol', 'rv', 'abo', 'al', 'ff', 'lf',
    'lat', 'jit', 'hl7', 'sh', 'dm', 'iov', 'crc',
  ];
  for (const sc of cDefaultOutput.scenarios) {
    const js = runScenarioTrace(sc.scenario_id, 320, defaultConfig());
    assert.equal(sc.final_crc32, js.final_crc32, `CRC mismatch in scenario ${sc.scenario_id}`);
    assert.equal(sc.trace.length, 320);
    for (let i = 0; i < sc.trace.length; i++) {
      for (const f of fields) {
        assert.equal(sc.trace[i][f], js.trace[i][f], `Mismatch S${sc.scenario_id}@t=${i}.${f}`);
      }
      checkedTicks++;
    }
  }
  assert.equal(checkedTicks, 1600);
});

await test('04. Bit-exact C11 <-> JS parity with custom limits + Fault Injector (1,600 ticks)', () => {
  const raw = execFileSync(
    EXE_PATH,
    ['--trace', '--ticks', '320', '--force-limit', '1800', '--pip-limit', '300', '--inject'],
    { encoding: 'utf8', maxBuffer: 25 * 1024 * 1024 }
  );
  cCustomOutput = JSON.parse(raw);
  const customCfg = { force_limit_mN: 1800, pip_limit_d_cmH2O: 300, inject_fault: 1 };
  for (const sc of cCustomOutput.scenarios) {
    const js = runScenarioTrace(sc.scenario_id, 320, customCfg);
    assert.equal(sc.final_crc32, js.final_crc32, `Custom CRC mismatch S${sc.scenario_id}`);
    assert.equal(sc.solenoid_clamped, 1);
    assert.ok(sc.peak_tip_force_mN <= 1800, `Tip force exceeded custom 1.80 N cap: ${sc.peak_tip_force_mN}`);
    assert.ok(sc.peak_airway_d_cmH2O <= 300, `Airway PIP exceeded custom 30.0 cmH2O cap: ${sc.peak_airway_d_cmH2O}`);
  }
});

await test('05. Scenario 0 (Nominal OR + ICU): 1 kHz jitter <= 14 us, 0 misses, NOMINAL', () => {
  const s0 = cDefaultOutput.scenarios[0];
  assert.equal(s0.peak_alarm, 'NOMINAL');
  assert.equal(s0.deadline_misses, 0);
  assert.equal(s0.solenoid_clamped, 0);
  assert.ok(s0.max_jitter_ns <= 14000, `Jitter ${s0.max_jitter_ns} ns > 14000 ns`);
  assert.ok(s0.peak_tip_force_mN <= MEDSYNC_CONST.DEFAULT_FORCE_LIMIT_MN);
  assert.ok(s0.peak_airway_d_cmH2O <= MEDSYNC_CONST.DEFAULT_PIP_LIMIT_DCW);
  assert.ok(s0.trace.every((pt) => pt.cl >= 4500), 'Nominal probe entered virtual wall buffer');
});

await test('06. Scenario 1 (Surgical Force Barrier): < 500 us solenoid trip & artery protected', () => {
  const s1 = cDefaultOutput.scenarios[1];
  assert.equal(s1.peak_alarm, 'INTERLOCK_HALT');
  assert.equal(s1.solenoid_clamped, 1);
  assert.ok(s1.interlock_latency_us > 0 && s1.interlock_latency_us < 500, `Trip ${s1.interlock_latency_us} us >= 500 us`);
  assert.ok(s1.peak_tip_force_mN <= MEDSYNC_CONST.DEFAULT_FORCE_LIMIT_MN, 'Force exceeded 2.50 N cap');
  assert.ok(s1.peak_joint_torque_uNm <= MEDSYNC_CONST.TORQUE_LIMIT_UNM, 'Torque exceeded 18.0 mN*m cap');
  assert.ok(s1.trace.every((pt) => pt.cl >= 450), 'Probe penetrated arterial stand-off safety ring!');
  assert.ok((s1.latched_faults & FAULT_BITS.SURGICAL_BOUNDARY) !== 0);
  assert.ok((s1.latched_faults & FAULT_BITS.FORCE_LIMIT) !== 0);
  assert.ok((s1.latched_faults & FAULT_BITS.OVER_TORQUE) !== 0);
});

await test('07. Scenario 2 (ICU Barotrauma): PIP > 35 cmH2O triggers relief valve & SAFE_CLAMP', () => {
  const s2 = cDefaultOutput.scenarios[2];
  assert.equal(s2.peak_alarm, 'SAFE_CLAMP');
  assert.ok(s2.peak_airway_d_cmH2O <= MEDSYNC_CONST.DEFAULT_PIP_LIMIT_DCW, 'Delivered PIP exceeded 35.0 cmH2O!');
  assert.ok(s2.trace.some((pt) => pt.raw > 350 && pt.rv === 1 && pt.aw <= 350), 'Relief valve did not clamp raw spike');
  assert.ok((s2.latched_faults & FAULT_BITS.AIRWAY_BAROTRAUMA) !== 0);
  assert.ok(s2.interlock_latency_us > 0 && s2.interlock_latency_us < 500);
});

await test('08. Scenario 3 (IV Occlusion + Air Bubble): 20-tick anti-bolus back-off then HALT', () => {
  const s3 = cDefaultOutput.scenarios[3];
  assert.equal(s3.peak_alarm, 'INTERLOCK_HALT');
  const antiBolusTicks = s3.trace.filter((pt) => pt.abo === 1 && pt.ir === MEDSYNC_CONST.ANTIBOLUS_RATE_ULHR);
  assert.equal(antiBolusTicks.length, 20, `Expected 20 anti-bolus ticks, got ${antiBolusTicks.length}`);
  assert.equal(s3.trace[s3.trace.length - 1].ir, 0, 'Infusion pump failed to hold zero-bolus halt');
  assert.ok((s3.latched_faults & FAULT_BITS.INFUSION_OCCLUSION) !== 0);
  assert.ok((s3.latched_faults & FAULT_BITS.AIR_IN_LINE) !== 0);
  assert.ok(s3.interlock_latency_us > 0 && s3.interlock_latency_us < 500);
});

await test('09. Scenario 4 (HL7 Flood Storm): QNX Priority 60 isolation yields 0 deadline misses', () => {
  const s4 = cDefaultOutput.scenarios[4];
  assert.equal(s4.deadline_misses, 0);
  assert.equal(s4.solenoid_clamped, 0);
  assert.ok(s4.hl7_packets_shed > 3000, `Expected heavy HL7 packet shedding, got ${s4.hl7_packets_shed}`);
  assert.ok(s4.max_jitter_ns <= 17000, `Jitter under HL7 storm too high: ${s4.max_jitter_ns} ns`);
  assert.equal(s4.peak_alarm, 'CAUTION');
});

await test('10. PEEP floor guard (>= 5.0 cmH2O) clamps sub-floor airway loss safely', () => {
  const st = initState(0);
  const cfg = defaultConfig();
  const frame = generateSensorFrame(0, 10, cfg);
  frame.raw_airway_d_cmH2O = 24; /* 2.4 cmH2O dangerous PEEP collapse */
  stepState(st, frame, cfg);
  assert.equal(st.airway_pressure_d_cmH2O, MEDSYNC_CONST.PEEP_FLOOR_DCW);
  assert.ok((st.fault_flags & FAULT_BITS.PEEP_LOSS) !== 0);
  assert.equal(st.alarm_state, ALARM_STATE.SAFE_CLAMP);
});

await test('11. Real QNX Neutrino 8.0 RT APIs verified in medsync_qnx_rt.c', () => {
  const src = fs.readFileSync(path.join(QNX_DIR, 'src', 'medsync_qnx_rt.c'), 'utf8');
  for (const sym of [
    '#ifdef __QNXNTO__',
    'ClockCycles()',
    'SYSPAGE_ENTRY(qtime)->cycles_per_sec',
    'timer_create(CLOCK_MONOTONIC',
    'SIGEV_PULSE_INIT',
    'MsgSendv(',
    'MsgReceivev(',
    'iov_t',
    'mlockall(MCL_CURRENT | MCL_FUTURE)',
    'SCHED_FIFO',
    '/dev/med_interlock',
    'secpol_transition_type',
  ]) {
    assert.ok(src.includes(sym), `Missing real QNX 8.0 API symbol: ${sym}`);
  }
});

await test('12. QNX 8.0 Security Policy isolates bedside_ui_t & hospital_hl7_t from /dev/med_interlock', () => {
  const sec = fs.readFileSync(path.join(QNX_DIR, 'policy', 'medsync_iec62304.secpol'), 'utf8');
  assert.ok(sec.includes('type rt_servo_t;'));
  assert.ok(sec.includes('type bedside_ui_t;'));
  assert.ok(sec.includes('type hospital_hl7_t;'));
  assert.ok(sec.includes('allow rt_servo_t /dev/med_interlock:file { read write };'));
  const lines = sec.split(/\r?\n/).filter((l) => !l.trim().startsWith('#'));
  for (const line of lines) {
    if (line.includes('bedside_ui_t') || line.includes('hospital_hl7_t')) {
      assert.ok(!line.includes('/dev/med_interlock'), `Isolation breach in secpol: ${line}`);
      assert.ok(!line.includes('rt_servo_t:channel'), `Unauthorized RT channel connect in secpol: ${line}`);
    }
  }
});

await test('13. QNX 8.0 mkifs bootfiles valid for aarch64le and x86_64 targets', () => {
  for (const file of ['medsync_surgical_aarch64.build', 'medsync_surgical_x86_64.build']) {
    const body = fs.readFileSync(path.join(QNX_DIR, 'ifs', file), 'utf8');
    for (const tok of ['procnto-smp-instr', 'secpolpush', 'medsync_rt_loop', '-p 60f', 'medsync_ui_bridge', '-p 12r']) {
      assert.ok(body.includes(tok), `${file} missing required token: ${tok}`);
    }
  }
});

await test('14. Makefile defines clean qnx-aarch64, qnx-x86_64, and host-test targets', () => {
  const mk = fs.readFileSync(path.join(QNX_DIR, 'Makefile'), 'utf8');
  assert.ok(mk.includes('qnx-aarch64:'));
  assert.ok(mk.includes('qnx-x86_64:'));
  assert.ok(mk.includes('host-test:'));
  assert.ok(mk.includes('-Vgcc_ntoaarch64le'));
  assert.ok(mk.includes('-Vgcc_ntox86_64'));
});

/* =========================================================================
 * Live Headless Chrome DOM, Canvas & Viewport QA
 * ========================================================================= */

const srv = await startDocsServer();
const chrome = await launchHeadlessChrome();

const consoleErrors = [];
const pageErrors = [];
const failedRequests = [];

try {
  await chrome.send('Page.enable');
  await chrome.send('Runtime.enable');
  await chrome.send('Network.enable');

  chrome.on('Runtime.consoleAPICalled', (ev) => {
    if (ev.type === 'error') {
      consoleErrors.push(ev.args.map((a) => a.value ?? a.description).join(' '));
    }
  });
  chrome.on('Runtime.exceptionThrown', (ev) => {
    pageErrors.push(ev.exceptionDetails?.text || 'Uncaught exception');
  });
  chrome.on('Network.loadingFailed', (ev) => {
    failedRequests.push(`${ev.errorText} (${ev.type})`);
  });
  chrome.on('Network.responseReceived', (ev) => {
    if (ev.response.status >= 400) {
      failedRequests.push(`HTTP ${ev.response.status} ${ev.response.url}`);
    }
  });

  const evalJs = async (expression) => {
    const res = await chrome.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'JS eval exception');
    }
    return res.result?.value;
  };

  await test('15. Headless Chrome loads docs/index.html at 1440x900 with 0px horizontal overflow', async () => {
    await chrome.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await chrome.send('Page.navigate', { url: `${srv.baseUrl}/?scenario=0&tick=140&paused=1` });
    await new Promise((r) => setTimeout(r, 900));
    const metrics = await evalJs(`(() => ({
      title: document.title,
      innerW: window.innerWidth,
      scrollW: document.documentElement.scrollWidth,
      hasHook: Boolean(window.__QNX_MEDSYNC__),
      crc: window.__QNX_MEDSYNC__?.getState()?.finalCrc32 ?? 0
    }))()`);
    assert.ok(metrics.title.includes('QNX-MedSync'));
    assert.equal(metrics.hasHook, true);
    assert.equal(metrics.crc, cDefaultOutput.scenarios[0].final_crc32, 'Browser CRC != C11 CRC!');
    assert.ok(metrics.scrollW <= metrics.innerW, `1440x900 overflow: scrollW=${metrics.scrollW} > innerW=${metrics.innerW}`);
  });

  await test('16. Headless Chrome verifies 0px horizontal overflow at 1280x720', async () => {
    await chrome.send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 720,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await new Promise((r) => setTimeout(r, 350));
    const m = await evalJs(`({ innerW: window.innerWidth, scrollW: document.documentElement.scrollWidth })`);
    assert.ok(m.scrollW <= m.innerW, `1280x720 overflow: scrollW=${m.scrollW} > innerW=${m.innerW}`);
  });

  await test('17. Dual Operating-Room canvases render non-blank live clinical graphics', async () => {
    const pxInfo = await evalJs(`(() => {
      const check = (id) => {
        const c = document.getElementById(id);
        const ctx = c.getContext('2d');
        const data = ctx.getImageData(0, 0, c.width, c.height).data;
        const colors = new Set();
        for (let i = 0; i < data.length; i += 64) {
          colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]);
          if (colors.size > 40) break;
        }
        return { w: c.width, h: c.height, uniqueColors: colors.size };
      };
      return { surg: check('surgicalCanvas'), scope: check('scopeCanvas') };
    })()`);
    assert.ok(pxInfo.surg.uniqueColors > 30, `surgicalCanvas too blank (${pxInfo.surg.uniqueColors} colors)`);
    assert.ok(pxInfo.scope.uniqueColors > 20, `scopeCanvas too blank (${pxInfo.scope.uniqueColors} colors)`);
  });

  await test('18. All 5 scenario tabs update UI state & match MSVC C11 CRC-32 bit-for-bit', async () => {
    for (let s = 0; s < 5; s++) {
      const state = await evalJs(`(() => {
        document.querySelector('.scen-btn[data-scen="${s}"]').click();
        window.__QNX_MEDSYNC__.setTick(160);
        return {
          crc: window.__QNX_MEDSYNC__.getState().finalCrc32,
          banner: document.getElementById('alarmBannerLabel').textContent,
          sol: window.__QNX_MEDSYNC__.getState().sample.sol
        };
      })()`);
      assert.equal(state.crc, cDefaultOutput.scenarios[s].final_crc32, `DOM scenario ${s} CRC mismatch`);
      if (s === 1) assert.equal(state.sol, 1);
    }
  });

  await test('19. Interactive Force Limit slider, Max PIP slider & Fault Injector work live', async () => {
    const res = await evalJs(`(() => {
      document.querySelector('.scen-btn[data-scen="0"]').click();
      const f = document.getElementById('forceSlider');
      f.value = '1800';
      f.dispatchEvent(new Event('input', { bubbles: true }));
      const p = document.getElementById('pipSlider');
      p.value = '300';
      p.dispatchEvent(new Event('input', { bubbles: true }));
      const inj = document.getElementById('faultToggle');
      inj.checked = true;
      inj.dispatchEvent(new Event('change', { bubbles: true }));
      window.__QNX_MEDSYNC__.setTick(120);
      return {
        crc: window.__QNX_MEDSYNC__.getState().finalCrc32,
        sol: window.__QNX_MEDSYNC__.getState().sample.sol,
        forceTxt: document.getElementById('forceSliderVal').textContent,
        pipTxt: document.getElementById('pipSliderVal').textContent,
        injTxt: document.getElementById('faultToggleText').textContent
      };
    })()`);
    assert.equal(res.crc, cCustomOutput.scenarios[0].final_crc32, 'Interactive slider+fault CRC != C11 CLI!');
    assert.equal(res.sol, 1);
    assert.equal(res.forceTxt, '1.80 N');
    assert.equal(res.pipTxt, '30.0 cmH2O');
    assert.equal(res.injTxt, 'ON');
  });

  await test('20. Live QNX Kernel & Secpol Inspector switches all 4 tabs cleanly', async () => {
    const tabTexts = await evalJs(`(() => {
      const out = {};
      for (const tab of ['clockcycles', 'msgsendv', 'secpol', 'mkifs']) {
        document.querySelector('.tab-btn[data-tab="' + tab + '"]').click();
        out[tab] = document.getElementById('codeInspector').textContent;
      }
      return out;
    })()`);
    assert.ok(tabTexts.clockcycles.includes('ClockCycles()'));
    assert.ok(tabTexts.msgsendv.includes('MsgSendv('));
    assert.ok(tabTexts.secpol.includes('rt_servo_t'));
    assert.ok(tabTexts.mkifs.includes('procnto-smp-instr'));
  });

  await test('21. Zero console errors, zero page errors, zero failed network requests', () => {
    assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
    assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join('; ')}`);
    assert.deepEqual(failedRequests, [], `Failed network requests: ${failedRequests.join('; ')}`);
  });
} finally {
  await chrome.close();
  srv.server.close();
}

const passed = results.filter((r) => r.pass).length;
const total = results.length;
console.log(`\n=== SUMMARY: ${passed}/${total} PASS ===`);
if (passed !== total) {
  process.exit(1);
}
