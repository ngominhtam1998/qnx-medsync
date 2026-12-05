/*
 * QNX-MedSync — Interactive Operating-Room Biomedical Monitor UI
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Zero external dependencies. Runs bit-exact fixed-point C11 mirror
 * from ./medsync_engine.js and renders dual Operating-Room canvases.
 */

import {
  MEDSYNC_CONST,
  ALARM_STATE,
  SCENARIOS,
  INSPECTOR_SNIPPETS,
  alarmName,
  faultBitNames,
  defaultConfig,
  runScenarioTrace,
} from './medsync_engine.js';

const COLORS = {
  bg: '#030c12',
  grid: 'rgba(34, 211, 238, 0.08)',
  gridStrong: 'rgba(34, 211, 238, 0.16)',
  text: '#eaf6fb',
  muted: '#84adc0',
  ecg: '#10b981',
  cyan: '#22d3ee',
  airway: '#60a5fa',
  gold: '#fbbf24',
  red: '#f43f5e',
};

const dom = {
  alarmBanner: document.getElementById('alarmBanner'),
  alarmBannerLabel: document.getElementById('alarmBannerLabel'),
  alarmBannerMeta: document.getElementById('alarmBannerMeta'),
  crcBadge: document.getElementById('crcBadge'),
  downloadReportBtn: document.getElementById('downloadReportBtn'),
  scenBtns: Array.from(document.querySelectorAll('.scen-btn')),
  scenarioSummaryBadge: document.getElementById('scenarioSummaryBadge'),
  solenoidPill: document.getElementById('solenoidPill'),
  surgicalCanvas: document.getElementById('surgicalCanvas'),
  scopeCanvas: document.getElementById('scopeCanvas'),
  playPauseBtn: document.getElementById('playPauseBtn'),
  stepBackBtn: document.getElementById('stepBackBtn'),
  stepFwdBtn: document.getElementById('stepFwdBtn'),
  resetBtn: document.getElementById('resetBtn'),
  tickScrubber: document.getElementById('tickScrubber'),
  tickLabel: document.getElementById('tickLabel'),
  iovLabel: document.getElementById('iovLabel'),
  valHr: document.getElementById('valHr'),
  valSpo2: document.getElementById('valSpo2'),
  subVitals: document.getElementById('subVitals'),
  valForce: document.getElementById('valForce'),
  valForceCap: document.getElementById('valForceCap'),
  subTorque: document.getElementById('subTorque'),
  valAirway: document.getElementById('valAirway'),
  subAirway: document.getElementById('subAirway'),
  valInfusionP: document.getElementById('valInfusionP'),
  subInfusion: document.getElementById('subInfusion'),
  valJitter: document.getElementById('valJitter'),
  subJitter: document.getElementById('subJitter'),
  valLatency: document.getElementById('valLatency'),
  subHl7: document.getElementById('subHl7'),
  activeFaultsBadge: document.getElementById('activeFaultsBadge'),
  forceSlider: document.getElementById('forceSlider'),
  forceSliderVal: document.getElementById('forceSliderVal'),
  pipSlider: document.getElementById('pipSlider'),
  pipSliderVal: document.getElementById('pipSliderVal'),
  faultToggle: document.getElementById('faultToggle'),
  faultToggleText: document.getElementById('faultToggleText'),
  tabBtns: Array.from(document.querySelectorAll('.tab-btn')),
  codeInspector: document.getElementById('codeInspector'),
};

const appState = {
  scenarioId: 0,
  tickIdx: 0,
  playing: true,
  activeTab: 'clockcycles',
  cfg: defaultConfig(),
  run: null,
  lastFrameMs: 0,
  accumMs: 0,
};

function setupHiDpiCanvas(canvas, logicalW, logicalH) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(logicalW * dpr);
  canvas.height = Math.round(logicalH * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

const surgCtx = setupHiDpiCanvas(dom.surgicalCanvas, 820, 274);
const scopeCtx = setupHiDpiCanvas(dom.scopeCanvas, 820, 212);

function recomputeTrace() {
  appState.run = runScenarioTrace(appState.scenarioId, MEDSYNC_CONST.SCENARIO_TICKS, appState.cfg);
  dom.tickScrubber.max = String(appState.run.trace.length - 1);
  if (appState.tickIdx >= appState.run.trace.length) {
    appState.tickIdx = appState.run.trace.length - 1;
  }
  const sc = SCENARIOS[appState.scenarioId];
  dom.scenarioSummaryBadge.textContent = sc.name;
  dom.crcBadge.textContent = `CRC32: 0x${appState.run.final_crc32.toString(16).toUpperCase().padStart(8, '0')}`;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function drawMiniBar(ctx, x, y, w, h, ratio, color, thresholdRatio = null) {
  ctx.fillStyle = '#061a24';
  drawRoundedRect(ctx, x, y, w, h, 3);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34,211,238,0.22)';
  ctx.lineWidth = 1;
  ctx.stroke();

  const fillW = Math.max(0, Math.min(1, ratio)) * w;
  if (fillW > 0) {
    ctx.fillStyle = color;
    drawRoundedRect(ctx, x, y, fillW, h, 3);
    ctx.fill();
  }
  if (thresholdRatio !== null) {
    const tx = x + Math.max(0, Math.min(1, thresholdRatio)) * w;
    ctx.strokeStyle = COLORS.red;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(tx, y - 2);
    ctx.lineTo(tx, y + h + 2);
    ctx.stroke();
  }
}

function renderSurgicalCanvas(sample) {
  const ctx = surgCtx;
  const W = 820;
  const H = 274;
  ctx.clearRect(0, 0, W, H);

  // Subtle surgical radar grid background
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = COLORS.grid;
  ctx.lineWidth = 1;
  for (let gx = 0; gx < W; gx += 32) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = 0; gy < H; gy += 32) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }

  // Center calibrated anatomical plane (1 mm = 4.6 px)
  const cx = 408;
  const cy = 148;
  const pxPerUm = 4.6 / 1000;
  const arteryRpx = sample.ar * pxPerUm;
  const cushionRpx = (sample.ar + MEDSYNC_CONST.VIRTUAL_WALL_BUFFER_UM) * pxPerUm;

  // Outer calibrated millimeter rings (24 mm & 27 mm)
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
  ctx.lineWidth = 1;
  for (const mm of [23.5, 27]) {
    ctx.beginPath();
    ctx.arc(cx, cy, mm * 4.6, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Crosshair axes
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.16)';
  ctx.setLineDash([4, 4]);
  ctx.beginPath();
  ctx.moveTo(cx - 134, cy);
  ctx.lineTo(cx + 134, cy);
  ctx.moveTo(cx, cy - 118);
  ctx.lineTo(cx, cy + 118);
  ctx.stroke();
  ctx.setLineDash([]);

  // Virtual fixture haptic cushion zone (14.0 -> 18.5 mm)
  const inCushion = sample.cl < MEDSYNC_CONST.VIRTUAL_WALL_BUFFER_UM;
  const cushionGrad = ctx.createRadialGradient(cx, cy, arteryRpx, cx, cy, cushionRpx);
  cushionGrad.addColorStop(0, inCushion ? 'rgba(251, 191, 36, 0.34)' : 'rgba(251, 191, 36, 0.16)');
  cushionGrad.addColorStop(1, 'rgba(251, 191, 36, 0.03)');
  ctx.fillStyle = cushionGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, cushionRpx, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = inCushion ? COLORS.gold : 'rgba(251, 191, 36, 0.52)';
  ctx.lineWidth = inCushion ? 1.8 : 1.2;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.arc(cx, cy, cushionRpx, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Pulsing cross-sectional Carotid Artery No-Fly Exclusion Zone
  const artGrad = ctx.createRadialGradient(cx - 10, cy - 10, 6, cx, cy, arteryRpx);
  artGrad.addColorStop(0, '#9f1239');
  artGrad.addColorStop(0.68, '#be123c');
  artGrad.addColorStop(1, '#f43f5e');
  ctx.fillStyle = artGrad;
  ctx.beginPath();
  ctx.arc(cx, cy, arteryRpx, 0, Math.PI * 2);
  ctx.fill();

  // Inner lumen gloss & arterial wall ring
  ctx.fillStyle = 'rgba(69, 10, 26, 0.72)';
  ctx.beginPath();
  ctx.arc(cx, cy, arteryRpx * 0.72, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = sample.sol ? '#fff1f2' : '#fb7185';
  ctx.lineWidth = sample.sol ? 2.6 : 1.9;
  ctx.beginPath();
  ctx.arc(cx, cy, arteryRpx, 0, Math.PI * 2);
  ctx.stroke();

  // Artery center label
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffe4e6';
  ctx.font = '700 10px Consolas, monospace';
  ctx.fillText('ARTERIAL NO-FLY', cx, cy - 4);
  ctx.fillStyle = '#fda4af';
  ctx.font = '600 9.5px Consolas, monospace';
  ctx.fillText(`R = ${(sample.ar / 1000).toFixed(2)} mm`, cx, cy + 9);

  // Virtual cushion ring annotation (bottom of ring, never collides with top banner)
  ctx.fillStyle = 'rgba(251, 191, 36, 0.9)';
  ctx.font = '600 9px Consolas, monospace';
  ctx.fillText('HAPTIC VIRTUAL WALL (+4.5 mm CUSHION)', cx, cy + cushionRpx + 13);

  // Breadcrumb trajectory trail (last 44 ticks)
  const trace = appState.run.trace;
  const startTrail = Math.max(0, appState.tickIdx - 44);
  if (appState.tickIdx > startTrail) {
    ctx.beginPath();
    for (let i = startTrail; i <= appState.tickIdx; i++) {
      const pt = trace[i];
      const tx = cx + pt.px * pxPerUm;
      const ty = cy - pt.py * pxPerUm;
      if (i === startTrail) ctx.moveTo(tx, ty);
      else ctx.lineTo(tx, ty);
    }
    ctx.strokeStyle = sample.sol ? 'rgba(244, 63, 94, 0.75)' : 'rgba(16, 185, 129, 0.72)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  // Probe coordinates (clamped safe tip vs raw surgeon command)
  const tipX = cx + sample.px * pxPerUm;
  const tipY = cy - sample.py * pxPerUm;
  const cmdX = cx + sample.cmdX * pxPerUm;
  const cmdY = cy - sample.cmdY * pxPerUm;

  // If surgeon command attempted arterial breach, show blocked ghost vector
  const blockedDist = Math.hypot(cmdX - tipX, cmdY - tipY);
  if (blockedDist > 2) {
    ctx.strokeStyle = 'rgba(244, 63, 94, 0.9)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(cmdX, cmdY);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.strokeStyle = '#ff6b8b';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cmdX, cmdY, 5, 0, Math.PI * 2);
    ctx.stroke();

    // Place BLOCKED SLIP badge cleanly below center text inside lower lumen band
    ctx.fillStyle = '#ffe4e6';
    ctx.font = '700 8.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('BLOCKED SLIP', cx, cy + 28);
  }

  // 6-DOF Robotic Surgical End-Effector Arm from ipsilateral trocar port (never crosses artery!)
  const portX = tipX >= cx ? 560 : 256;
  const portY = tipY >= cy ? 242 : 48;
  const wristX = tipX + (portX - tipX) * 0.34;
  const wristY = tipY + (portY - tipY) * 0.34;

  // Trocar port collar
  ctx.fillStyle = '#0f3042';
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, portX - 18, portY - 9, 36, 18, 5);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = COLORS.cyan;
  ctx.font = '700 8.5px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('6-DOF', portX, portY + 3);

  // Outer shaft
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 4.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(portX, tipY >= cy ? portY - 9 : portY + 9);
  ctx.lineTo(wristX, wristY);
  ctx.stroke();

  // Articulated wrist & micro-dissector shaft
  ctx.strokeStyle = sample.sol ? COLORS.red : '#e2f5fb';
  ctx.lineWidth = 2.8;
  ctx.beginPath();
  ctx.moveTo(wristX, wristY);
  ctx.lineTo(tipX, tipY);
  ctx.stroke();

  // Wrist torque joint indicator
  ctx.fillStyle = sample.sol ? COLORS.red : COLORS.cyan;
  ctx.beginPath();
  ctx.arc(wristX, wristY, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // Force-barrier repulsion vector arrow pointing radially outward from artery
  if (sample.bf > 0) {
    const radLen = Math.hypot(tipX - cx, tipY - cy) || 1;
    const ux = (tipX - cx) / radLen;
    const uy = (tipY - cy) / radLen;
    const arrowLen = Math.min(44, 15 + sample.bf / 120);
    const ax = tipX + ux * arrowLen;
    const ay = tipY + uy * arrowLen;

    ctx.strokeStyle = COLORS.gold;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(ax, ay);
    ctx.stroke();

    const angle = Math.atan2(ay - tipY, ax - tipX);
    ctx.fillStyle = COLORS.gold;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - 8 * Math.cos(angle - 0.45), ay - 8 * Math.sin(angle - 0.45));
    ctx.lineTo(ax - 8 * Math.cos(angle + 0.45), ay - 8 * Math.sin(angle + 0.45));
    ctx.closePath();
    ctx.fill();

    // Clamp F_wall label safely within central canvas arena [232..584]
    const lblText = `F_wall ${(sample.bf / 1000).toFixed(2)}N`;
    const lx = Math.max(264, Math.min(552, ax + ux * 10));
    const ly = Math.max(46, Math.min(256, ay + (uy >= 0 ? 13 : -7)));
    ctx.fillStyle = 'rgba(4, 17, 24, 0.85)';
    drawRoundedRect(ctx, lx - 38, ly - 10, 76, 15, 3);
    ctx.fill();
    ctx.fillStyle = COLORS.gold;
    ctx.font = '700 9.2px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(lblText, lx, ly + 1);
  }

  // End-effector surgical tip node
  ctx.fillStyle = sample.sol ? COLORS.red : COLORS.ecg;
  ctx.beginPath();
  ctx.arc(tipX, tipY, 5.8, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 1.6;
  ctx.stroke();

  // -------------------------------------------------------------------------
  // Left HUD Card: 6-DOF Robotics Force & Solenoid Status
  // -------------------------------------------------------------------------
  ctx.fillStyle = 'rgba(7, 27, 38, 0.90)';
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.28)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, 10, 10, 206, 254, 8);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'left';
  ctx.fillStyle = COLORS.cyan;
  ctx.font = '700 10px Consolas, monospace';
  ctx.fillText('SURGICAL 6-DOF ENVELOPE', 20, 27);

  const forceCapN = appState.cfg.force_limit_mN / 1000;
  const cmdForceN = sample.cf / 1000;
  const actForceN = sample.af / 1000;
  const torqueMnM = sample.tq / 1000;
  const clrMm = sample.cl / 1000;

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText(`Tissue Tip Force (Cap ${forceCapN.toFixed(2)} N)`, 20, 47);
  ctx.fillStyle = sample.sol ? COLORS.red : COLORS.ecg;
  ctx.font = '700 12.5px Consolas, monospace';
  ctx.fillText(`${actForceN.toFixed(2)} N`, 20, 62);
  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText(`cmd ${cmdForceN.toFixed(2)} N`, 96, 62);
  drawMiniBar(ctx, 20, 68, 186, 8, actForceN / 4.2, sample.sol ? COLORS.red : COLORS.ecg, forceCapN / 4.2);

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText('6-DOF Wrist Torque (Cap 18.0 mN*m)', 20, 94);
  ctx.fillStyle = torqueMnM > 15 ? COLORS.gold : COLORS.cyan;
  ctx.font = '700 12.5px Consolas, monospace';
  ctx.fillText(`${torqueMnM.toFixed(1)} mN*m`, 20, 109);
  drawMiniBar(ctx, 20, 115, 186, 8, torqueMnM / 25, torqueMnM > 16 ? COLORS.gold : COLORS.cyan, 18 / 25);

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText('Arterial Wall Clearance', 20, 141);
  ctx.fillStyle = clrMm < 1.0 ? COLORS.red : clrMm < 4.5 ? COLORS.gold : COLORS.ecg;
  ctx.font = '700 12.5px Consolas, monospace';
  ctx.fillText(`${clrMm.toFixed(2)} mm`, 20, 156);
  drawMiniBar(ctx, 20, 162, 186, 8, clrMm / 12, clrMm < 1.0 ? COLORS.red : clrMm < 4.5 ? COLORS.gold : COLORS.ecg, 4.5 / 12);

  // Solenoid hardware interlock box
  const solColor = sample.sol ? 'rgba(244, 63, 94, 0.25)' : 'rgba(16, 185, 129, 0.14)';
  const solBorder = sample.sol ? COLORS.red : COLORS.ecg;
  ctx.fillStyle = solColor;
  ctx.strokeStyle = solBorder;
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, 20, 182, 186, 72, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = sample.sol ? '#ffe4e6' : '#a7f3d0';
  ctx.font = '700 10px Consolas, monospace';
  ctx.fillText(sample.sol ? 'SOLENOID BRAKE: LATCHED' : 'SOLENOID BRAKE: ARMED', 29, 199);
  ctx.fillStyle = COLORS.text;
  ctx.font = '600 9.4px Consolas, monospace';
  ctx.fillText('Device: /dev/med_interlock', 29, 215);
  ctx.fillText(
    sample.lat > 0 ? `Trip Latency: ${sample.lat} us (< 500 us)` : 'Trip Spec: < 500 us hard-RT',
    29,
    231
  );
  ctx.fillStyle = COLORS.muted;
  ctx.fillText(`Probe Z: ${((sample.pz ?? -12500) / 1000).toFixed(2)} mm`, 29, 246);

  // -------------------------------------------------------------------------
  // Right HUD Card: Synchronized ICU Ventilator, Smart Infusion & QNX Iso
  // -------------------------------------------------------------------------
  ctx.fillStyle = 'rgba(7, 27, 38, 0.90)';
  ctx.strokeStyle = 'rgba(96, 165, 250, 0.28)';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, 602, 10, 208, 254, 8);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = COLORS.airway;
  ctx.font = '700 10px Consolas, monospace';
  ctx.fillText('CLOSED-LOOP ICU LIFE SUPPORT', 612, 27);

  const pipLimit = appState.cfg.pip_limit_d_cmH2O / 10;
  const airwayVal = sample.aw / 10;
  const rawAirway = sample.raw / 10;

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText(`Ventilator PIP (Cap ${pipLimit.toFixed(1)} cmH2O)`, 612, 47);
  ctx.fillStyle = sample.rv ? COLORS.red : COLORS.airway;
  ctx.font = '700 12.5px Consolas, monospace';
  ctx.fillText(`${airwayVal.toFixed(1)} cmH2O`, 612, 62);
  if (sample.rv) {
    ctx.fillStyle = '#fda4af';
    ctx.font = '700 9px Consolas, monospace';
    ctx.fillText(`RAW ${rawAirway.toFixed(1)} DUMPED`, 704, 62);
  }
  drawMiniBar(ctx, 612, 68, 186, 8, airwayVal / 46, sample.rv ? COLORS.red : COLORS.airway, pipLimit / 46);

  const infKpa = sample.ip / 10;
  const infRate = sample.ir / 1000;
  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText('Infusion Line (Cap 120.0 kPa)', 612, 94);
  ctx.fillStyle = sample.abo || sample.ir <= 0 ? COLORS.red : COLORS.cyan;
  ctx.font = '700 12.5px Consolas, monospace';
  ctx.fillText(`${infKpa.toFixed(1)} kPa`, 612, 109);
  ctx.fillStyle = sample.abo ? COLORS.gold : COLORS.muted;
  ctx.font = '700 9.2px Consolas, monospace';
  ctx.fillText(`${infRate.toFixed(1)} mL/h`, 708, 109);
  drawMiniBar(ctx, 612, 115, 186, 8, infKpa / 150, infKpa >= 110 ? COLORS.red : COLORS.cyan, 120 / 150);

  ctx.fillStyle = COLORS.muted;
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText('Ultrasonic Air-in-Line (Trip 50 uL)', 612, 141);
  ctx.fillStyle = sample.ab >= 50 ? COLORS.red : COLORS.ecg;
  ctx.font = '700 12px Consolas, monospace';
  ctx.fillText(`${sample.ab} uL  ${sample.abo ? '[ANTI-BOLUS]' : sample.ir === 0 ? '[HALTED]' : '[CLEAR]'}`, 612, 156);

  // QNX Priority Isolation Box
  const hl7Storm = sample.hl7 >= 80;
  ctx.fillStyle = hl7Storm ? 'rgba(251, 191, 36, 0.16)' : 'rgba(16, 185, 129, 0.12)';
  ctx.strokeStyle = hl7Storm ? COLORS.gold : 'rgba(34, 211, 238, 0.4)';
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, 612, 174, 186, 80, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = hl7Storm ? '#fde68a' : '#67e8f9';
  ctx.font = '700 9.8px Consolas, monospace';
  ctx.fillText('QNX 8.0 PRIORITY ISOLATION', 621, 191);
  ctx.fillStyle = '#6ee7b7';
  ctx.font = '600 9.2px Consolas, monospace';
  ctx.fillText(`rt_servo_t   PRIO 60 | ${(sample.jit / 1000).toFixed(1)} us`, 621, 207);
  ctx.fillStyle = hl7Storm ? '#fda4af' : COLORS.muted;
  ctx.fillText(`hospital_hl7 PRIO 12 | Load ${sample.hl7}%`, 621, 222);
  ctx.fillStyle = COLORS.text;
  ctx.fillText(`Shed: ${sample.sh} pkts | Misses: ${sample.dm}`, 621, 237);
  drawMiniBar(ctx, 621, 242, 168, 6, sample.hl7 / 100, hl7Storm ? COLORS.gold : COLORS.cyan, 0.8);

  // Top-center floating emergency banner cleanly centered above trocar & ring
  if (sample.sol || sample.rv || sample.abo || sample.ir === 0) {
    let alertMsg = '';
    if (sample.sol) {
      alertMsg = `SOLENOID INTERLOCK LATCHED (${sample.lat} us) — ARTERY PROTECTED`;
    } else if (sample.rv) {
      alertMsg = `BAROTRAUMA RELIEF VALVE OPEN — PIP CLAMPED <= ${pipLimit.toFixed(1)} cmH2O`;
    } else if (sample.abo) {
      alertMsg = 'ZERO-BOLUS ANTI-BOLUS RETRACTION (-1.5 mL/h) ENGAGED';
    } else {
      alertMsg = 'INFUSION INTERLOCK HALT — OCCLUSION / AIR EMBOLISM BLOCKED';
    }
    ctx.fillStyle = 'rgba(136, 19, 55, 0.94)';
    ctx.strokeStyle = COLORS.red;
    ctx.lineWidth = 1.4;
    drawRoundedRect(ctx, 224, 8, 368, 22, 6);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fff1f2';
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(alertMsg, 408, 22.5);
  }
}

function renderScopeCanvas(sample) {
  const ctx = scopeCtx;
  const W = 820;
  const H = 212;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  const trace = appState.run.trace;
  const N = trace.length;
  const padL = 78;
  const padR = 112;
  const plotW = W - padL - padR;

  const lanes = [
    { y: 5, h: 46, title: 'ECG / SpO2', color: COLORS.ecg, unit: `${sample.hr} bpm · ${(sample.sp / 10).toFixed(1)}%` },
    { y: 57, h: 46, title: 'AIRWAY PIP', color: COLORS.airway, unit: `${(sample.aw / 10).toFixed(1)} cmH2O` },
    { y: 109, h: 46, title: 'TIP FORCE', color: COLORS.gold, unit: `${(sample.af / 1000).toFixed(2)} N` },
    { y: 161, h: 46, title: 'QNX JITTER', color: COLORS.cyan, unit: `${(sample.jit / 1000).toFixed(1)} us · ${sample.dm} miss` },
  ];

  const xOf = (idx) => padL + (idx / Math.max(1, N - 1)) * plotW;

  // Lane backgrounds & subtle vertical time grid
  for (const lane of lanes) {
    ctx.fillStyle = 'rgba(7, 27, 38, 0.52)';
    ctx.fillRect(padL, lane.y, plotW, lane.h);
    ctx.strokeStyle = 'rgba(34, 211, 238, 0.14)';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL, lane.y, plotW, lane.h);

    ctx.textAlign = 'right';
    ctx.fillStyle = lane.color;
    ctx.font = '700 9.5px Consolas, monospace';
    ctx.fillText(lane.title, padL - 7, lane.y + 26);

    ctx.textAlign = 'left';
    ctx.fillStyle = lane.color;
    ctx.font = '700 10px Consolas, monospace';
    ctx.fillText(lane.unit, padL + plotW + 7, lane.y + 26);
  }

  // Vertical 40 ms gridlines
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.08)';
  ctx.lineWidth = 1;
  for (let ms = 40; ms < N; ms += 40) {
    const gx = xOf(ms);
    ctx.beginPath();
    ctx.moveTo(gx, 6);
    ctx.lineTo(gx, H - 6);
    ctx.stroke();
  }

  const endIdx = appState.tickIdx;

  // CH1: ECG Lead II (-300 .. 1300 uV)
  const yEcg = (v) => lanes[0].y + lanes[0].h - 6 - ((v + 300) / 1600) * (lanes[0].h - 12);
  ctx.strokeStyle = COLORS.ecg;
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yEcg(trace[i].ecg);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // CH2: Airway Pressure (0 .. 46 cmH2O)
  const yAir = (dCm) => lanes[1].y + lanes[1].h - 5 - (Math.min(460, Math.max(0, dCm)) / 460) * (lanes[1].h - 10);
  // PIP ceiling dashed line
  const yPipLim = yAir(appState.cfg.pip_limit_d_cmH2O);
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(padL, yPipLim);
  ctx.lineTo(padL + plotW, yPipLim);
  ctx.stroke();
  ctx.setLineDash([]);

  // Raw unclamped airway spike (ghost dashed red)
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.55)';
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yAir(trace[i].raw);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Clamped delivered airway pressure
  ctx.strokeStyle = COLORS.airway;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yAir(trace[i].aw);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // CH3: Surgical Tip Force (0 .. 4500 mN)
  const yForce = (mN) => lanes[2].y + lanes[2].h - 5 - (Math.min(4500, Math.max(0, mN)) / 4500) * (lanes[2].h - 10);
  const yForceLim = yForce(appState.cfg.force_limit_mN);
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.65)';
  ctx.setLineDash([4, 4]);
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(padL, yForceLim);
  ctx.lineTo(padL + plotW, yForceLim);
  ctx.stroke();
  ctx.setLineDash([]);

  // Commanded tip force (dashed magenta)
  ctx.strokeStyle = 'rgba(244, 63, 94, 0.52)';
  ctx.setLineDash([3, 3]);
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yForce(trace[i].cf);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.setLineDash([]);

  // Actual clamped tissue contact force
  ctx.strokeStyle = COLORS.gold;
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yForce(trace[i].af);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // CH4: QNX ClockCycles() Loop Jitter (0 .. 25 us) + HL7 storm region shading
  const yJit = (ns) => lanes[3].y + lanes[3].h - 5 - (Math.min(25000, ns) / 25000) * (lanes[3].h - 10);
  for (let i = 0; i <= endIdx; i++) {
    if (trace[i].hl7 >= 80) {
      const x = xOf(i);
      ctx.fillStyle = 'rgba(244, 63, 94, 0.16)';
      ctx.fillRect(x, lanes[3].y + 1, Math.max(2, plotW / N + 0.8), lanes[3].h - 2);
    }
  }
  ctx.strokeStyle = COLORS.cyan;
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  for (let i = 0; i <= endIdx; i++) {
    const x = xOf(i);
    const y = yJit(trace[i].jit);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // Live cursor playhead
  const curX = xOf(endIdx);
  ctx.strokeStyle = 'rgba(234, 246, 251, 0.72)';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.moveTo(curX, 6);
  ctx.lineTo(curX, H - 6);
  ctx.stroke();

  // Playhead bright dots
  const dots = [
    [yEcg(sample.ecg), COLORS.ecg],
    [yAir(sample.aw), COLORS.airway],
    [yForce(sample.af), COLORS.gold],
    [yJit(sample.jit), COLORS.cyan],
  ];
  for (const [dy, col] of dots) {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(curX, dy, 3.2, 0, Math.PI * 2);
    ctx.fill();
  }
}

function updateTelemetryDom(sample) {
  // Header Alarm Banner
  const alName = alarmName(sample.al);
  dom.alarmBanner.className = 'alarm-banner ' + (
    sample.al === ALARM_STATE.NOMINAL ? 'alarm-nominal' :
    sample.al === ALARM_STATE.CAUTION ? 'alarm-caution' :
    sample.al === ALARM_STATE.SAFE_CLAMP ? 'alarm-clamp' :
    'alarm-halt'
  );

  const iecPriority =
    sample.al === ALARM_STATE.INTERLOCK_HALT ? 'HIGH LATCHING' :
    sample.al === ALARM_STATE.SAFE_CLAMP ? 'HIGH PRIORITY' :
    sample.al === ALARM_STATE.CAUTION ? 'LOW / MEDIUM' : 'NOMINAL';
  dom.alarmBannerLabel.textContent = `IEC 60601-1-8: ${alName} (${iecPriority})`;
  dom.alarmBannerMeta.textContent = sample.lat > 0
    ? `TRIP ${sample.lat} us | ${sample.dm} MISSES`
    : `${sample.dm} DEADLINE MISSES`;

  // Solenoid pill
  if (sample.sol) {
    dom.solenoidPill.textContent = `SOLENOID: LATCHED (${sample.lat} us)`;
    dom.solenoidPill.className = 'mini-pill pill-danger';
  } else if (sample.rv || sample.abo) {
    dom.solenoidPill.textContent = sample.rv ? 'RELIEF VALVE: OPEN' : 'ANTI-BOLUS: ACTIVE';
    dom.solenoidPill.className = 'mini-pill pill-warn';
  } else {
    dom.solenoidPill.textContent = 'SOLENOID: ARMED';
    dom.solenoidPill.className = 'mini-pill pill-ok';
  }

  // Vitals Grid
  dom.valHr.textContent = String(sample.hr);
  dom.valSpo2.textContent = (sample.sp / 10).toFixed(1);
  dom.subVitals.textContent = sample.sp < 940
    ? 'Desaturation Alert · O2 Guard'
    : sample.hr > 85 ? 'Elevated HR · Active Monitoring' : 'Sinus Rhythm · Normoxemia';

  dom.valForce.textContent = (sample.af / 1000).toFixed(2);
  dom.valForce.className = sample.sol ? 'num-red' : sample.bf > 0 ? 'num-gold' : 'num-emerald';
  dom.valForceCap.textContent = `/ ${(appState.cfg.force_limit_mN / 1000).toFixed(2)} N`;
  dom.subTorque.textContent = `Wrist ${(sample.tq / 1000).toFixed(1)} mN·m · Clr ${(sample.cl / 1000).toFixed(2)} mm`;

  dom.valAirway.textContent = (sample.aw / 10).toFixed(1);
  dom.valAirway.className = sample.rv ? 'num-red' : 'num-sky';
  dom.subAirway.textContent = `Vt ${sample.vt} mL · Valve ${sample.rv ? 'OPEN DUMP' : 'CLOSED'}`;

  dom.valInfusionP.textContent = (sample.ip / 10).toFixed(1);
  dom.valInfusionP.className = (sample.abo || sample.ir === 0) ? 'num-red' : 'num-cyan';
  dom.subInfusion.textContent = `${(sample.ir / 1000).toFixed(1)} mL/hr · Air ${sample.ab} uL`;

  dom.valJitter.textContent = (sample.jit / 1000).toFixed(1);
  dom.subJitter.textContent = `Max ${(sample.maxJit / 1000).toFixed(1)} us · ${sample.dm} Misses`;

  dom.valLatency.textContent = sample.lat > 0 ? `${sample.lat} us` : 'STANDBY';
  dom.valLatency.className = sample.lat > 0 ? 'num-red' : 'num-emerald';
  dom.subHl7.textContent = `HL7 ${sample.hl7}% · Shed ${sample.sh} pkts`;

  // Active fault badge
  const faultNames = faultBitNames(sample.ff | sample.lf);
  if (faultNames.length === 0) {
    dom.activeFaultsBadge.textContent = 'FAULTS: NONE';
    dom.activeFaultsBadge.className = 'mini-pill pill-ok';
  } else {
    dom.activeFaultsBadge.textContent = faultNames.slice(0, 2).join(' + ');
    dom.activeFaultsBadge.className = sample.al >= ALARM_STATE.SAFE_CLAMP
      ? 'mini-pill pill-danger'
      : 'mini-pill pill-warn';
  }

  // Transport scrubber & labels
  dom.tickScrubber.value = String(appState.tickIdx);
  dom.tickLabel.textContent = `t = ${String(sample.t).padStart(3, '0')} ms`;
  dom.iovLabel.textContent = `MsgSendv #${String(sample.iov).padStart(3, '0')}`;
}

function renderAll() {
  const sample = appState.run.trace[appState.tickIdx];
  updateTelemetryDom(sample);
  renderSurgicalCanvas(sample);
  renderScopeCanvas(sample);
}

function selectScenario(id, startTick = 0) {
  appState.scenarioId = id;
  appState.tickIdx = startTick;
  dom.scenBtns.forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.scen) === id);
  });
  recomputeTrace();
  renderAll();
}

function selectInspectorTab(tabKey) {
  appState.activeTab = tabKey;
  dom.tabBtns.forEach((btn) => {
    const isActive = btn.dataset.tab === tabKey;
    btn.classList.toggle('active', isActive);
    btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
  });
  dom.codeInspector.textContent = INSPECTOR_SNIPPETS[tabKey] || '';
}

function downloadTraceabilityJson() {
  const allScenarios = SCENARIOS.map((sc) => {
    const r = runScenarioTrace(sc.id, MEDSYNC_CONST.SCENARIO_TICKS, appState.cfg);
    return {
      scenario_id: r.scenario_id,
      name: r.name,
      ticks: r.ticks,
      final_crc32_hex: `0x${r.final_crc32.toString(16).toUpperCase().padStart(8, '0')}`,
      max_jitter_us: Number((r.max_jitter_ns / 1000).toFixed(2)),
      deadline_misses: r.deadline_misses,
      interlock_latency_us: r.interlock_latency_us,
      solenoid_clamped: Boolean(r.solenoid_clamped),
      peak_tip_force_N: Number((r.peak_tip_force_mN / 1000).toFixed(3)),
      peak_joint_torque_mNm: Number((r.peak_joint_torque_uNm / 1000).toFixed(3)),
      peak_airway_cmH2O: Number((r.peak_airway_d_cmH2O / 10).toFixed(1)),
      hl7_packets_shed: r.hl7_packets_shed,
      peak_alarm: r.peak_alarm,
      latched_faults: faultBitNames(r.latched_faults),
    };
  });

  const payload = {
    standard: 'IEC 62304 Class C / IEC 60601-1-8 Traceability Report',
    system: 'QNX-MedSync (QNX Neutrino 8.0 Hard-RT 1 kHz Supervisor)',
    generated_at: new Date().toISOString(),
    configuration: {
      force_limit_N: appState.cfg.force_limit_mN / 1000,
      pip_limit_cmH2O: appState.cfg.pip_limit_d_cmH2O / 10,
      inject_fault: Boolean(appState.cfg.inject_fault),
      control_hz: MEDSYNC_CONST.CONTROL_HZ,
      max_interlock_us: MEDSYNC_CONST.MAX_INTERLOCK_US,
    },
    qnx_isolation: {
      rt_domain: 'rt_servo_t (SCHED_FIFO Priority 60, mlockall, /dev/med_interlock ALLOW)',
      isolated_domains: ['bedside_ui_t (Priority <= 14, RO)', 'hospital_hl7_t (Priority <= 12, RO)'],
      secpol_file: 'qnx-c/policy/medsync_iec62304.secpol',
    },
    scenarios: allScenarios,
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `qnx-medsync-iec62304-traceability-s${appState.scenarioId}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// Event Bindings
dom.scenBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectScenario(Number(btn.dataset.scen), 0);
  });
});

dom.tabBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    selectInspectorTab(btn.dataset.tab);
  });
});

dom.playPauseBtn.addEventListener('click', () => {
  appState.playing = !appState.playing;
  dom.playPauseBtn.textContent = appState.playing ? 'Pause' : 'Play';
});

dom.stepBackBtn.addEventListener('click', () => {
  appState.playing = false;
  dom.playPauseBtn.textContent = 'Play';
  appState.tickIdx = Math.max(0, appState.tickIdx - 1);
  renderAll();
});

dom.stepFwdBtn.addEventListener('click', () => {
  appState.playing = false;
  dom.playPauseBtn.textContent = 'Play';
  appState.tickIdx = Math.min(appState.run.trace.length - 1, appState.tickIdx + 1);
  renderAll();
});

dom.resetBtn.addEventListener('click', () => {
  appState.tickIdx = 0;
  renderAll();
});

dom.tickScrubber.addEventListener('input', (e) => {
  appState.playing = false;
  dom.playPauseBtn.textContent = 'Play';
  appState.tickIdx = Number(e.target.value);
  renderAll();
});

dom.forceSlider.addEventListener('input', (e) => {
  const val = Number(e.target.value);
  appState.cfg.force_limit_mN = val;
  dom.forceSliderVal.textContent = `${(val / 1000).toFixed(2)} N`;
  recomputeTrace();
  renderAll();
});

dom.pipSlider.addEventListener('input', (e) => {
  const val = Number(e.target.value);
  appState.cfg.pip_limit_d_cmH2O = val;
  dom.pipSliderVal.textContent = `${(val / 10).toFixed(1)} cmH2O`;
  recomputeTrace();
  renderAll();
});

dom.faultToggle.addEventListener('change', (e) => {
  appState.cfg.inject_fault = e.target.checked ? 1 : 0;
  dom.faultToggleText.textContent = e.target.checked ? 'ON' : 'OFF';
  recomputeTrace();
  renderAll();
});

dom.downloadReportBtn.addEventListener('click', downloadTraceabilityJson);

// Animation Loop (~28 ticks/sec smooth surgical telemetry visualization)
function frameLoop(nowMs) {
  if (!appState.lastFrameMs) appState.lastFrameMs = nowMs;
  const dt = Math.min(100, nowMs - appState.lastFrameMs);
  appState.lastFrameMs = nowMs;

  if (appState.playing) {
    appState.accumMs += dt;
    const stepPeriodMs = 34;
    if (appState.accumMs >= stepPeriodMs) {
      const steps = Math.floor(appState.accumMs / stepPeriodMs);
      appState.accumMs -= steps * stepPeriodMs;
      appState.tickIdx = (appState.tickIdx + steps) % appState.run.trace.length;
      renderAll();
    }
  }
  requestAnimationFrame(frameLoop);
}

// Hydrate optional URL parameters for deterministic deep-links / QA screenshots
function initFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const scenParam = Number(params.get('scenario'));
  const tickParam = Number(params.get('tick'));
  const pausedParam = params.get('paused');
  const tabParam = params.get('tab');

  if (Number.isInteger(scenParam) && scenParam >= 0 && scenParam < SCENARIOS.length) {
    appState.scenarioId = scenParam;
  }
  if (tabParam && Object.prototype.hasOwnProperty.call(INSPECTOR_SNIPPETS, tabParam)) {
    appState.activeTab = tabParam;
  }
  if (pausedParam === '1' || pausedParam === 'true') {
    appState.playing = false;
    dom.playPauseBtn.textContent = 'Play';
  }

  selectInspectorTab(appState.activeTab);
  selectScenario(
    appState.scenarioId,
    Number.isInteger(tickParam) && tickParam >= 0 && tickParam < MEDSYNC_CONST.SCENARIO_TICKS ? tickParam : 0
  );
  requestAnimationFrame(frameLoop);
}

// Expose deterministic inspection hook for automated headless QA
window.__QNX_MEDSYNC__ = {
  getState: () => ({
    scenarioId: appState.scenarioId,
    tickIdx: appState.tickIdx,
    finalCrc32: appState.run?.final_crc32 ?? 0,
    sample: appState.run?.trace[appState.tickIdx] ?? null,
    cfg: { ...appState.cfg },
  }),
  selectScenario,
  setTick: (t) => {
    appState.playing = false;
    dom.playPauseBtn.textContent = 'Play';
    appState.tickIdx = Math.max(0, Math.min(appState.run.trace.length - 1, t));
    renderAll();
  },
};

initFromUrl();
