/*
 * QNX-MedSync — Headless Chrome 1280x720 Screenshot & 1200x675 Cover Generator
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DOCS_DIR = path.join(ROOT, 'docs');
const MEDIA_DIR = path.join(ROOT, 'media');
const CHROME_EXE = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';

fs.mkdirSync(MEDIA_DIR, { recursive: true });

const COVER_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 1200px;
    height: 675px;
    overflow: hidden;
    background: radial-gradient(circle at 74% 48%, #0b3347 0%, #051824 46%, #030d14 100%);
    font-family: 'Segoe UI', system-ui, sans-serif;
    color: #eaf6fb;
    position: relative;
  }
  .grid-bg {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(34,211,238,0.065) 1px, transparent 1px),
      linear-gradient(90deg, rgba(34,211,238,0.065) 1px, transparent 1px);
    background-size: 36px 36px;
  }
  .frame {
    position: relative;
    z-index: 2;
    width: 100%;
    height: 100%;
    padding: 46px 52px;
    display: grid;
    grid-template-columns: 1.12fr 0.88fr;
    gap: 32px;
    align-items: center;
  }
  .left {
    display: flex;
    flex-direction: column;
    gap: 18px;
  }
  .eyebrow {
    display: inline-flex;
    align-items: center;
    gap: 10px;
    padding: 7px 14px;
    width: fit-content;
    border-radius: 999px;
    background: rgba(34,211,238,0.12);
    border: 1px solid rgba(34,211,238,0.45);
    font-family: 'Cascadia Mono', Consolas, monospace;
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: #67e8f9;
  }
  .eyebrow .dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: #10b981;
    box-shadow: 0 0 10px #10b981;
  }
  h1 {
    font-size: 74px;
    font-weight: 800;
    line-height: 1.0;
    letter-spacing: -0.02em;
    color: #f4fdff;
    text-shadow: 0 4px 28px rgba(34,211,238,0.22);
  }
  h1 span {
    color: #22d3ee;
  }
  .subtitle {
    font-size: 21px;
    line-height: 1.42;
    color: #b7d7e6;
    max-width: 590px;
  }
  .subtitle strong {
    color: #ecfdf5;
    font-weight: 700;
  }
  .metrics {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    margin-top: 8px;
  }
  .metric {
    padding: 13px 16px;
    border-radius: 11px;
    background: rgba(7, 27, 38, 0.88);
    border: 1px solid rgba(34,211,238,0.28);
    border-left-width: 4px;
  }
  .m-red { border-left-color: #f43f5e; }
  .m-ecg { border-left-color: #10b981; }
  .m-sky { border-left-color: #60a5fa; }
  .m-gold { border-left-color: #fbbf24; }
  .metric-val {
    font-family: 'Cascadia Mono', Consolas, monospace;
    font-size: 24px;
    font-weight: 800;
    line-height: 1.1;
  }
  .m-red .metric-val { color: #fb7185; }
  .m-ecg .metric-val { color: #34d399; }
  .m-sky .metric-val { color: #93c5fd; }
  .m-gold .metric-val { color: #fde68a; }
  .metric-lbl {
    margin-top: 4px;
    font-family: 'Cascadia Mono', Consolas, monospace;
    font-size: 11.5px;
    color: #8eb5c8;
    letter-spacing: 0.03em;
  }
  .footer-pills {
    display: flex;
    gap: 10px;
    flex-wrap: wrap;
    margin-top: 4px;
  }
  .fpill {
    padding: 6px 11px;
    border-radius: 6px;
    background: rgba(4, 17, 24, 0.85);
    border: 1px solid #194860;
    font-family: 'Cascadia Mono', Consolas, monospace;
    font-size: 12px;
    color: #7dd3fc;
  }
  .right-card {
    background: rgba(5, 20, 29, 0.92);
    border: 1px solid rgba(34,211,238,0.36);
    border-radius: 16px;
    padding: 18px;
    box-shadow: 0 20px 55px rgba(0, 0, 0, 0.55);
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .rc-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-family: 'Cascadia Mono', Consolas, monospace;
    font-size: 11.5px;
    color: #67e8f9;
    padding-bottom: 10px;
    border-bottom: 1px solid #153c50;
  }
  .rc-badge {
    padding: 3px 9px;
    border-radius: 5px;
    background: rgba(244,63,94,0.22);
    border: 1px solid #f43f5e;
    color: #ffe4e6;
    font-weight: 700;
  }
  .wave-box {
    background: #030d14;
    border: 1px solid #13374a;
    border-radius: 10px;
    padding: 10px 12px;
  }
</style>
</head>
<body>
  <div class="grid-bg"></div>
  <div class="frame">
    <div class="left">
      <div class="eyebrow"><span class="dot"></span>QNX GLOBAL HACKATHON 2026 &middot; ROBOTICS &amp; MEDICAL</div>
      <h1>QNX-<span>MedSync</span></h1>
      <p class="subtitle">
        <strong>IEC 62304 Class C</strong> Hard-Real-Time <strong>1 kHz</strong> Surgical Robotics Force-Barrier &amp; Closed-Loop ICU Ventilator / Infusion Supervisor on <strong>QNX Neutrino 8.0</strong>.
      </p>
      <div class="metrics">
        <div class="metric m-red">
          <div class="metric-val">&lt; 500 &mu;s</div>
          <div class="metric-lbl">SOLENOID INTERLOCK TRIP</div>
        </div>
        <div class="metric m-ecg">
          <div class="metric-val">13.5 &mu;s Max</div>
          <div class="metric-lbl">1 kHz ClockCycles() JITTER</div>
        </div>
        <div class="metric m-sky">
          <div class="metric-val">0 Misses</div>
          <div class="metric-lbl">PRIO 60 vs 99% HL7 FLOOD</div>
        </div>
        <div class="metric m-gold">
          <div class="metric-val">100% Parity</div>
          <div class="metric-lbl">BIT-EXACT C11 /W4 /WX &harr; JS</div>
        </div>
      </div>
      <div class="footer-pills">
        <span class="fpill">ClockCycles()</span>
        <span class="fpill">MsgSendv / iov_t</span>
        <span class="fpill">mlockall()</span>
        <span class="fpill">IEC 60601-1-8</span>
        <span class="fpill">medsync_iec62304.secpol</span>
      </div>
    </div>

    <div class="right-card">
      <div class="rc-head">
        <span>6-DOF VIRTUAL FIXTURE &middot; ARTERY GUARD</span>
        <span class="rc-badge">CLAMP 309 &mu;s</span>
      </div>
      <svg viewBox="0 0 430 290" width="430" height="290">
        <defs>
          <radialGradient id="artGrad" cx="45%" cy="42%" r="58%">
            <stop offset="0%" stop-color="#9f1239"/>
            <stop offset="70%" stop-color="#be123c"/>
            <stop offset="100%" stop-color="#f43f5e"/>
          </radialGradient>
          <radialGradient id="cushGrad" cx="50%" cy="50%" r="50%">
            <stop offset="55%" stop-color="rgba(251,191,36,0.34)"/>
            <stop offset="100%" stop-color="rgba(251,191,36,0.03)"/>
          </radialGradient>
        </defs>
        <rect x="0" y="0" width="430" height="290" rx="10" fill="#030d14" stroke="#13374a"/>
        <!-- Calibrated rings -->
        <circle cx="195" cy="150" r="126" fill="none" stroke="rgba(34,211,238,0.16)" stroke-width="1"/>
        <circle cx="195" cy="150" r="102" fill="url(#cushGrad)" stroke="#fbbf24" stroke-width="1.6" stroke-dasharray="7 5"/>
        <line x1="55" y1="150" x2="335" y2="150" stroke="rgba(34,211,238,0.15)" stroke-dasharray="4 4"/>
        <line x1="195" y1="18" x2="195" y2="282" stroke="rgba(34,211,238,0.15)" stroke-dasharray="4 4"/>
        <!-- Pulsing Artery -->
        <circle cx="195" cy="150" r="72" fill="url(#artGrad)" stroke="#fff1f2" stroke-width="2.5"/>
        <circle cx="195" cy="150" r="50" fill="rgba(69,10,26,0.74)"/>
        <text x="195" y="146" text-anchor="middle" fill="#ffe4e6" font-family="Consolas, monospace" font-size="13" font-weight="700">ARTERIAL NO-FLY</text>
        <text x="195" y="164" text-anchor="middle" fill="#fda4af" font-family="Consolas, monospace" font-size="11.5">R = 14.00 mm</text>
        <!-- Blocked surgeon intrusion vector -->
        <line x1="255" y1="106" x2="225" y2="128" stroke="#f43f5e" stroke-width="2" stroke-dasharray="4 3"/>
        <circle cx="225" cy="128" r="6" fill="none" stroke="#f43f5e" stroke-width="2"/>
        <!-- 6-DOF Surgical Robotic Arm -->
        <rect x="348" y="20" width="54" height="24" rx="6" fill="#0d2f42" stroke="#22d3ee" stroke-width="1.6"/>
        <text x="375" y="36" text-anchor="middle" fill="#22d3ee" font-family="Consolas, monospace" font-size="11" font-weight="700">6-DOF</text>
        <line x1="366" y1="44" x2="294" y2="78" stroke="#38bdf8" stroke-width="7" stroke-linecap="round"/>
        <line x1="294" y1="78" x2="255" y2="106" stroke="#f8fafc" stroke-width="4" stroke-linecap="round"/>
        <circle cx="294" cy="78" r="6.5" fill="#22d3ee"/>
        <!-- Outward Haptic Virtual Wall Repulsion Arrow -->
        <line x1="255" y1="106" x2="302" y2="71" stroke="#fbbf24" stroke-width="3.2"/>
        <polygon points="309,66 296,68 303,77" fill="#fbbf24"/>
        <text x="309" y="102" fill="#fde68a" font-family="Consolas, monospace" font-size="11.5" font-weight="700">F_wall 2.50 N</text>
        <!-- Clamped Safe Surgical Tip -->
        <circle cx="255" cy="106" r="7.5" fill="#10b981" stroke="#ffffff" stroke-width="2"/>
        <text x="195" y="36" text-anchor="middle" fill="#fbbf24" font-family="Consolas, monospace" font-size="11" font-weight="700">HAPTIC VIRTUAL WALL (+4.5 mm CUSHION)</text>
        <text x="195" y="274" text-anchor="middle" fill="#6ee7b7" font-family="Consolas, monospace" font-size="11" font-weight="700">ARTERY PROTECTED &middot; TORQUE CLAMPED &le; 18.0 mN&middot;m</text>
      </svg>

      <div class="wave-box">
        <svg viewBox="0 0 404 128" width="404" height="128">
          <text x="2" y="14" fill="#10b981" font-family="Consolas, monospace" font-size="10.5" font-weight="700">ECG 72 bpm · SpO2 98.6%</text>
          <path d="M2,34 L45,34 L54,28 L62,34 L72,34 L77,42 L83,10 L90,46 L96,34 L112,34 L124,24 L138,34 L195,34 L204,28 L212,34 L222,34 L227,42 L233,10 L240,46 L246,34 L262,34 L274,24 L288,34 L348,34 L357,28 L365,34 L375,34 L380,42 L386,10 L393,46 L402,34" fill="none" stroke="#10b981" stroke-width="2.2"/>
          <text x="2" y="64" fill="#60a5fa" font-family="Consolas, monospace" font-size="10.5" font-weight="700">ICU AIRWAY PIP &le; 35.0 cmH2O (RELIEF CLAMPED)</text>
          <line x1="2" y1="73" x2="402" y2="73" stroke="rgba(244,63,94,0.65)" stroke-dasharray="4 4"/>
          <path d="M2,93 Q50,92 85,78 Q120,68 160,92 L215,92 Q255,60 288,75 L340,76 Q375,92 402,92" fill="none" stroke="#60a5fa" stroke-width="2.2"/>
          <text x="2" y="110" fill="#22d3ee" font-family="Consolas, monospace" font-size="10.5" font-weight="700">QNX 1 kHz JITTER: 4.4–13.5 &mu;s · 0 DEADLINE MISSES</text>
          <path d="M2,122 L38,120 L74,123 L112,119 L148,121 L188,118 L228,122 L268,119 L308,121 L352,118 L402,121" fill="none" stroke="#22d3ee" stroke-width="2"/>
        </svg>
      </div>
    </div>
  </div>
</body>
</html>`;

function startServer() {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
  };
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath === '/__cover.html') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(COVER_HTML);
        return;
      }
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const abs = path.resolve(DOCS_DIR, rel);
      if (!abs.startsWith(DOCS_DIR) || !fs.existsSync(abs)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': mime[path.extname(abs)] || 'application/octet-stream' });
      fs.createReadStream(abs).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` }));
  });
}

async function launchChrome() {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qnx-medsync-shot-'));
  const proc = spawn(
    CHROME_EXE,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => reject(new Error('Chrome WS timeout')), 15000);
    proc.stderr.on('data', (c) => {
      buf += c.toString('utf8');
      const m = buf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve(m[1]);
      }
    });
  });

  const baseHttp = wsUrl.replace(/^ws:\/\//, 'http://').replace(/\/devtools\/browser\/.*$/, '');
  const targets = await (await fetch(`${baseHttp}/json/list`)).json();
  const ws = new WebSocket((targets.find((t) => t.type === 'page') || targets[0]).webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', rej, { once: true });
  });

  let idSeq = 1;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(String(ev.data));
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message));
      else p.resolve(msg.result);
    }
  });

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = idSeq++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const close = async () => {
    try { ws.close(); } catch {}
    try { proc.kill('SIGTERM'); } catch {}
    await new Promise((r) => setTimeout(r, 250));
    try { fs.rmSync(profileDir, { recursive: true, force: true }); } catch {}
  };

  return { send, close };
}

const { server, baseUrl } = await startServer();
const chrome = await launchChrome();

try {
  await chrome.send('Page.enable');

  // 1. Capture 5 live 1280x720 scenario screenshots
  await chrome.send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 720,
    deviceScaleFactor: 1,
    mobile: false,
  });

  const shots = [
    { file: 'shot1_nominal_or.png', query: '?scenario=0&tick=218&paused=1&tab=clockcycles' },
    { file: 'shot2_force_barrier.png', query: '?scenario=1&tick=155&paused=1&tab=msgsendv' },
    { file: 'shot3_barotrauma_clamp.png', query: '?scenario=2&tick=175&paused=1&tab=clockcycles' },
    { file: 'shot4_infusion_occlusion.png', query: '?scenario=3&tick=148&paused=1&tab=mkifs' },
    { file: 'shot5_hl7_isolation.png', query: '?scenario=4&tick=205&paused=1&tab=secpol' },
  ];

  for (const s of shots) {
    await chrome.send('Page.navigate', { url: `${baseUrl}/${s.query}` });
    await new Promise((r) => setTimeout(r, 750));
    const cap = await chrome.send('Page.captureScreenshot', { format: 'png' });
    const outPath = path.join(MEDIA_DIR, s.file);
    fs.writeFileSync(outPath, Buffer.from(cap.data, 'base64'));
    console.log(`Captured ${s.file} (1280x720)`);
  }

  // 2. Capture 1200x675 Cover Graphic
  await chrome.send('Emulation.setDeviceMetricsOverride', {
    width: 1200,
    height: 675,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await chrome.send('Page.navigate', { url: `${baseUrl}/__cover.html` });
  await new Promise((r) => setTimeout(r, 500));
  const cov = await chrome.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(MEDIA_DIR, 'cover_1200x675.png'), Buffer.from(cov.data, 'base64'));
  console.log('Captured cover_1200x675.png (1200x675)');
} finally {
  await chrome.close();
  server.close();
}
