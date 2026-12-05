/*
 * QNX-MedSync — Bit-Exact Fixed-Point JS Mirror of qnx-c/src/medsync_control.c
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Zero external dependencies. Mirrors every integer arithmetic instruction,
 * lookup table, safety latch, and IEEE CRC-32 trajectory digest of the
 * MSVC /W4 /WX C11 & QNX Neutrino 8.0 control core.
 */

export const MEDSYNC_CONST = Object.freeze({
  CONTROL_HZ: 1000,
  PERIOD_US: 1000,
  PERIOD_NS: 1000000,
  MAX_INTERLOCK_US: 500,
  SCENARIO_TICKS: 320,

  DEFAULT_FORCE_LIMIT_MN: 2500,
  MIN_FORCE_LIMIT_MN: 1500,
  MAX_FORCE_LIMIT_MN: 4000,
  TORQUE_LIMIT_UNM: 18000,
  ARTERY_BASE_RADIUS_UM: 14000,
  VIRTUAL_WALL_BUFFER_UM: 4500,

  DEFAULT_PIP_LIMIT_DCW: 350,
  MIN_PIP_LIMIT_DCW: 280,
  MAX_PIP_LIMIT_DCW: 420,
  PEEP_FLOOR_DCW: 50,

  OCCLUSION_LIMIT_DKPA: 1200,
  AIR_BUBBLE_LIMIT_UL: 50,
  NOMINAL_INFUSION_ULHR: 12000,
  ANTIBOLUS_RATE_ULHR: -1500,

  RT_PRIORITY: 60,
  UI_PRIORITY: 12,
});

export const ALARM_STATE = Object.freeze({
  NOMINAL: 0,
  CAUTION: 1,
  SAFE_CLAMP: 2,
  INTERLOCK_HALT: 3,
});

export const FAULT_BITS = Object.freeze({
  NONE: 0x0000,
  SURGICAL_BOUNDARY: 0x0001,
  FORCE_LIMIT: 0x0002,
  OVER_TORQUE: 0x0004,
  AIRWAY_BAROTRAUMA: 0x0008,
  PEEP_LOSS: 0x0010,
  INFUSION_OCCLUSION: 0x0020,
  AIR_IN_LINE: 0x0040,
  HL7_STORM_SHED: 0x0080,
});

export const SCENARIOS = Object.freeze([
  {
    id: 0,
    shortLabel: '1. Nominal OR + ICU',
    name: 'Nominal Laparoscopic Virtual Fixture + ICU Ventilation',
    tag: '1 kHz <= 14 us',
    summary:
      'Laparoscopic probe orbits safely outside pulsing arterial exclusion zone while lung-protective ICU ventilation & infusion remain nominal.',
  },
  {
    id: 1,
    shortLabel: '2. Force Barrier',
    name: 'Surgical Probe Boundary Intrusion & Over-Torque',
    tag: '< 500 us Clamp',
    summary:
      'Surgeon slip breaches arterial virtual wall with 3.95 N tip force & 23.6 mN*m wrist torque; hardware solenoid clamps in < 500 us.',
  },
  {
    id: 2,
    shortLabel: '3. ICU Barotrauma',
    name: 'ICU Airway Barotrauma Spike (> 35 cmH2O)',
    tag: 'Relief Valve',
    summary:
      'Endotracheal obstruction drives airway pressure past 35 cmH2O; proportional relief dump protects alveoli & triggers IEC 60601 High Alarm.',
  },
  {
    id: 3,
    shortLabel: '4. IV Occlusion',
    name: 'Infusion Line Occlusion (> 120 kPa) + Air-in-Line Bubble',
    tag: 'Anti-Bolus',
    summary:
      'Distal catheter occlusion (>= 120 kPa) and 68 uL air bubble trigger negative-pressure anti-bolus retraction and zero-bolus interlock halt.',
  },
  {
    id: 4,
    shortLabel: '5. HL7 Storm Iso',
    name: 'Bedside Network / HL7 Flood Storm Isolation',
    tag: '0 Misses',
    summary:
      'Hospital EHR/HL7 burst floods bedside network to 99%; QNX SCHED_FIFO prio 60 + secpol sheds excess UI traffic with 0 RT deadline misses.',
  },
]);

const SIN_LUT_64 = new Int32Array([
     0,   98,  195,  290,  383,  471,  556,  634,
   707,  773,  831,  882,  924,  957,  981,  995,
  1000,  995,  981,  957,  924,  882,  831,  773,
   707,  634,  556,  471,  383,  290,  195,   98,
     0,  -98, -195, -290, -383, -471, -556, -634,
  -707, -773, -831, -882, -924, -957, -981, -995,
 -1000, -995, -981, -957, -924, -882, -831, -773,
  -707, -634, -556, -471, -383, -290, -195,  -98,
]);

const ECG_LUT_64 = new Int32Array([
    0,   0,   0,  10,  35,  85, 130, 145,
  120,  75,  25,   0,   0,   0, -35, -95,
 -140, 260, 890,1180, 620,-240,-180, -60,
   10,  15,  15,  20,  30,  55,  95, 150,
  210, 255, 275, 260, 215, 155,  95,  45,
   15,   0,   0,   0,   0,   0,   0,   0,
    0,   0,   0,   0,   0,   0,   0,   0,
    0,   0,   0,   0,   0,   0,   0,   0,
]);

function clampI32(v, lo, hi) {
  if (v < lo) return lo;
  if (v > hi) return hi;
  return v | 0;
}

function truncDiv(a, b) {
  return Math.trunc(a / b) | 0;
}

export function isqrtU64(n) {
  let x = BigInt(n);
  let r = 0n;
  let bit = 1n << 62n;
  while (bit > x) {
    bit >>= 2n;
  }
  while (bit !== 0n) {
    if (x >= r + bit) {
      x -= r + bit;
      r = (r >> 1n) + bit;
    } else {
      r >>= 1n;
    }
    bit >>= 2n;
  }
  return Number(r);
}

export function sinMilli(phase64) {
  return SIN_LUT_64[phase64 & 63];
}

export function cosMilli(phase64) {
  return SIN_LUT_64[(phase64 + 16) & 63];
}

export function crc32Update(crc, word) {
  let c = (crc ^ 0xffffffff) >>> 0;
  const w = word >>> 0;
  for (let byteI = 0; byteI < 4; byteI++) {
    const b = (w >>> (byteI * 8)) & 0xff;
    c = (c ^ b) >>> 0;
    for (let bitI = 0; bitI < 8; bitI++) {
      if ((c & 1) !== 0) {
        c = ((c >>> 1) ^ 0xedb88320) >>> 0;
      } else {
        c = c >>> 1;
      }
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function alarmName(state) {
  switch (state) {
    case ALARM_STATE.NOMINAL: return 'NOMINAL';
    case ALARM_STATE.CAUTION: return 'CAUTION';
    case ALARM_STATE.SAFE_CLAMP: return 'SAFE_CLAMP';
    case ALARM_STATE.INTERLOCK_HALT: return 'INTERLOCK_HALT';
    default: return 'UNKNOWN';
  }
}

export function faultBitNames(mask) {
  const names = [];
  if (mask & FAULT_BITS.SURGICAL_BOUNDARY) names.push('SURGICAL_BOUNDARY');
  if (mask & FAULT_BITS.FORCE_LIMIT) names.push('FORCE_LIMIT');
  if (mask & FAULT_BITS.OVER_TORQUE) names.push('OVER_TORQUE');
  if (mask & FAULT_BITS.AIRWAY_BAROTRAUMA) names.push('AIRWAY_BAROTRAUMA');
  if (mask & FAULT_BITS.PEEP_LOSS) names.push('PEEP_LOSS');
  if (mask & FAULT_BITS.INFUSION_OCCLUSION) names.push('INFUSION_OCCLUSION');
  if (mask & FAULT_BITS.AIR_IN_LINE) names.push('AIR_IN_LINE');
  if (mask & FAULT_BITS.HL7_STORM_SHED) names.push('HL7_STORM_SHED');
  return names;
}

export function defaultConfig() {
  return {
    force_limit_mN: MEDSYNC_CONST.DEFAULT_FORCE_LIMIT_MN,
    pip_limit_d_cmH2O: MEDSYNC_CONST.DEFAULT_PIP_LIMIT_DCW,
    inject_fault: 0,
  };
}

export function initState(scenarioId) {
  return {
    tick_ms: 0,
    scenario_id: scenarioId >>> 0,
    artery_radius_um: MEDSYNC_CONST.ARTERY_BASE_RADIUS_UM,
    probe_x_um: 22500,
    probe_y_um: 4000,
    probe_z_um: -12000,
    dist_to_artery_um: 22852,
    clearance_um: 8852,
    cmd_force_mN: 0,
    barrier_force_mN: 0,
    actual_tip_force_mN: 0,
    joint_torque_uNm: 0,
    solenoid_clamped: 0,
    relief_valve_open: 0,
    anti_bolus_active: 0,
    alarm_state: ALARM_STATE.NOMINAL,
    interlock_latency_us: 0,
    airway_pressure_d_cmH2O: 65,
    raw_airway_d_cmH2O: 65,
    tidal_volume_mL: 460,
    infusion_pressure_dkPa: 310,
    infusion_rate_uL_hr: MEDSYNC_CONST.NOMINAL_INFUSION_ULHR,
    air_bubble_uL: 0,
    ecg_uV: 0,
    spo2_dpct: 986,
    hr_bpm: 72,
    loop_jitter_ns: 0,
    max_jitter_ns: 0,
    hl7_load_pct: 0,
    hl7_packets_shed: 0,
    deadline_misses: 0,
    iov_msg_count: 0,
    fault_flags: 0,
    latched_faults: 0,
    anti_bolus_ticks_rem: 0,
    state_crc32: 0x13572468,
  };
}

export function generateSensorFrame(scenarioId, tickMs, cfg) {
  const t = tickMs | 0;
  const inject = cfg ? (cfg.inject_fault ? 1 : 0) : 0;

  const ecgPhase = truncDiv(t, 2) & 63;
  const respPhase = truncDiv(t, 3) & 63;
  const orbitPhase = truncDiv(t, 5) & 63;

  const baseRUm = 21200 + truncDiv(sinMilli(truncDiv(t, 4)) * 1400, 1000);
  let cmdX = truncDiv(baseRUm * cosMilli(orbitPhase), 1000);
  let cmdY = truncDiv(baseRUm * sinMilli(orbitPhase), 1000);
  const cmdZ = -12500 + truncDiv(sinMilli(truncDiv(t, 6)) * 900, 1000);

  let cmdForce = 1220 + truncDiv(sinMilli(truncDiv(t, 3)) * 340, 1000);
  let rawTorque = 8400 + truncDiv(cosMilli(truncDiv(t, 3)) * 2100, 1000);

  const sResp = sinMilli(respPhase);
  const insp = sResp > 0 ? truncDiv(sResp * 155, 1000) : 0;
  let rawAirway = 65 + insp;
  let rawVt = 455 + truncDiv(insp, 4);

  let rawInfusion = 310 + truncDiv(sinMilli(truncDiv(t, 8)) * 18, 1000);
  let rawBubble = 0;
  let spo2 = 986 + truncDiv(sinMilli(truncDiv(t, 11)) * 3, 1000);
  let hr = 72 + truncDiv(sinMilli(truncDiv(t, 16)) * 2, 1000);
  let hl7Load = (8 + ((t * 7) % 5)) >>> 0;
  let jitterNs = (4400 + (((t * 173 + 31) % 92) * 100)) >>> 0;

  if (scenarioId === 1) {
    if (t >= 75 && t < 126) {
      const progress = t - 75;
      const slipR = 21000 - progress * 115;
      cmdX = truncDiv(slipR * cosMilli(orbitPhase), 1000);
      cmdY = truncDiv(slipR * sinMilli(orbitPhase), 1000);
      cmdForce = 1400 + progress * 22;
      rawTorque = 9600 + progress * 150;
    } else if (t >= 126 && t <= 255) {
      const penR = 11400 + truncDiv(sinMilli(t) * 350, 1000);
      cmdX = truncDiv(penR * cosMilli(orbitPhase), 1000);
      cmdY = truncDiv(penR * sinMilli(orbitPhase), 1000);
      cmdForce = 3950 + truncDiv(sinMilli(t * 2) * 180, 1000);
      rawTorque = 23600 + truncDiv(cosMilli(t * 2) * 900, 1000);
      hr = 88;
    } else if (t > 255) {
      const recR = 19800;
      cmdX = truncDiv(recR * cosMilli(orbitPhase), 1000);
      cmdY = truncDiv(recR * sinMilli(orbitPhase), 1000);
      cmdForce = 950;
      rawTorque = 6800;
      hr = 80;
    }
  } else if (scenarioId === 2) {
    if (t >= 90 && t <= 220) {
      const ramp = clampI32((t - 90) * 10, 0, 225);
      rawAirway = 210 + ramp + truncDiv(sinMilli(t * 2) * 14, 1000);
      rawVt = 365 - truncDiv(ramp, 5);
      spo2 = 982 - clampI32(truncDiv(t - 90, 2), 0, 44);
      hr = 76 + clampI32(truncDiv(t - 90, 4), 0, 28);
    } else if (t > 220) {
      rawAirway = 235 + truncDiv(sinMilli(respPhase) * 45, 1000);
      rawVt = 430;
      spo2 = 954 + clampI32(truncDiv(t - 220, 4), 0, 22);
      hr = 86;
    }
  } else if (scenarioId === 3) {
    if (t >= 95 && t <= 240) {
      const ramp = clampI32((t - 95) * 38, 0, 1080);
      rawInfusion = 320 + ramp + truncDiv(sinMilli(t * 3) * 20, 1000);
      if (t >= 135) {
        rawBubble = 68 + ((t - 135) % 9);
      }
      hr = 79 + clampI32(truncDiv(t - 95, 10), 0, 12);
    } else if (t > 240) {
      rawInfusion = 410;
      rawBubble = 12;
      hr = 76;
    }
  } else if (scenarioId === 4) {
    if (t >= 80 && t <= 260) {
      hl7Load = (96 + (t % 4)) >>> 0;
      jitterNs = (7200 + (((t * 197 + 19) % 93) * 100)) >>> 0;
    }
  }

  if (inject !== 0) {
    const injR = 12100;
    cmdX = truncDiv(injR * cosMilli(orbitPhase), 1000);
    cmdY = truncDiv(injR * sinMilli(orbitPhase), 1000);
    cmdForce = 3820;
    rawTorque = 22400;
    if (rawAirway < 392) rawAirway = 392;
    if (rawInfusion < 1340) rawInfusion = 1340;
    hr = 98;
    spo2 = 936;
  }

  return {
    tick_ms: tickMs >>> 0,
    cmd_probe_x_um: cmdX | 0,
    cmd_probe_y_um: cmdY | 0,
    cmd_probe_z_um: cmdZ | 0,
    cmd_tip_force_mN: cmdForce | 0,
    raw_joint_torque_uNm: rawTorque | 0,
    raw_airway_d_cmH2O: rawAirway | 0,
    raw_tidal_volume_mL: rawVt | 0,
    raw_infusion_dkPa: rawInfusion | 0,
    raw_air_bubble_uL: rawBubble | 0,
    ecg_uV: ECG_LUT_64[ecgPhase] | 0,
    raw_spo2_dpct: spo2 | 0,
    hr_bpm: hr | 0,
    hl7_load_pct: hl7Load >>> 0,
    raw_jitter_ns: jitterNs >>> 0,
  };
}

export function stepState(st, inFrame, cfg) {
  const forceLimit = cfg
    ? clampI32(cfg.force_limit_mN, MEDSYNC_CONST.MIN_FORCE_LIMIT_MN, MEDSYNC_CONST.MAX_FORCE_LIMIT_MN)
    : MEDSYNC_CONST.DEFAULT_FORCE_LIMIT_MN;
  const pipLimit = cfg
    ? clampI32(cfg.pip_limit_d_cmH2O, MEDSYNC_CONST.MIN_PIP_LIMIT_DCW, MEDSYNC_CONST.MAX_PIP_LIMIT_DCW)
    : MEDSYNC_CONST.DEFAULT_PIP_LIMIT_DCW;

  st.tick_ms = inFrame.tick_ms >>> 0;
  st.iov_msg_count = (st.iov_msg_count + 1) >>> 0;
  let faults = FAULT_BITS.NONE;
  let alarm = ALARM_STATE.NOMINAL;
  let tripSolenoid = 0;

  /* 1. Pulsing Arterial Virtual Fixture & 6-DOF Force Barrier */
  const systolicExpand = clampI32(truncDiv(inFrame.ecg_uV * 450, 1180), -120, 450);
  const arteryR = MEDSYNC_CONST.ARTERY_BASE_RADIUS_UM + systolicExpand;
  const safeStopR = arteryR + 450;
  const wallOuterR = arteryR + MEDSYNC_CONST.VIRTUAL_WALL_BUFFER_UM;

  const distSq =
    BigInt(inFrame.cmd_probe_x_um) * BigInt(inFrame.cmd_probe_x_um) +
    BigInt(inFrame.cmd_probe_y_um) * BigInt(inFrame.cmd_probe_y_um);
  let distUm = isqrtU64(distSq) | 0;
  let clearanceUm = (distUm - arteryR) | 0;

  let clampedX = inFrame.cmd_probe_x_um | 0;
  let clampedY = inFrame.cmd_probe_y_um | 0;
  let barrierForce = 0;
  let netTipForce = inFrame.cmd_tip_force_mN | 0;
  let clampedTorque = inFrame.raw_joint_torque_uNm | 0;

  if (distUm < wallOuterR && distUm > 0) {
    const depthUm = wallOuterR - distUm;
    barrierForce = truncDiv(depthUm * forceLimit, MEDSYNC_CONST.VIRTUAL_WALL_BUFFER_UM);
    if (alarm < ALARM_STATE.CAUTION) {
      alarm = ALARM_STATE.CAUTION;
    }
  }

  if (distUm < safeStopR) {
    faults = (faults | FAULT_BITS.SURGICAL_BOUNDARY) >>> 0;
    tripSolenoid = 1;
    if (distUm > 0) {
      clampedX = Number((BigInt(inFrame.cmd_probe_x_um) * BigInt(safeStopR)) / BigInt(distUm)) | 0;
      clampedY = Number((BigInt(inFrame.cmd_probe_y_um) * BigInt(safeStopR)) / BigInt(distUm)) | 0;
    } else {
      clampedX = safeStopR;
      clampedY = 0;
    }
    distUm = safeStopR;
    clearanceUm = distUm - arteryR;
  }

  if (inFrame.cmd_tip_force_mN > forceLimit) {
    faults = (faults | FAULT_BITS.FORCE_LIMIT) >>> 0;
    barrierForce = inFrame.cmd_tip_force_mN - forceLimit;
    netTipForce = forceLimit;
    tripSolenoid = 1;
  } else if (barrierForce > 0 && netTipForce > forceLimit) {
    netTipForce = forceLimit;
  }

  if (inFrame.raw_joint_torque_uNm > MEDSYNC_CONST.TORQUE_LIMIT_UNM) {
    faults = (faults | FAULT_BITS.OVER_TORQUE) >>> 0;
    clampedTorque = MEDSYNC_CONST.TORQUE_LIMIT_UNM;
    tripSolenoid = 1;
  }

  if (tripSolenoid !== 0) {
    if (st.solenoid_clamped === 0) {
      st.interlock_latency_us = (240 + (Math.trunc(inFrame.raw_jitter_ns / 100) % 120)) >>> 0;
    }
    st.solenoid_clamped = 1;
    st.latched_faults = (st.latched_faults | faults) >>> 0;
  }

  if (st.solenoid_clamped !== 0) {
    netTipForce = 0;
    clampedTorque = 0;
    if (barrierForce < inFrame.cmd_tip_force_mN) {
      barrierForce = inFrame.cmd_tip_force_mN;
    }
    if (alarm < ALARM_STATE.INTERLOCK_HALT) {
      alarm = ALARM_STATE.INTERLOCK_HALT;
    }
  }

  st.artery_radius_um = arteryR;
  st.probe_x_um = clampedX;
  st.probe_y_um = clampedY;
  st.probe_z_um = inFrame.cmd_probe_z_um;
  st.dist_to_artery_um = distUm;
  st.clearance_um = clearanceUm;
  st.cmd_force_mN = inFrame.cmd_tip_force_mN;
  st.barrier_force_mN = barrierForce;
  st.actual_tip_force_mN = netTipForce;
  st.joint_torque_uNm = clampedTorque;

  /* 2. ICU Lung-Protective Ventilator Barotrauma & PEEP Guard */
  let deliveredAirway = inFrame.raw_airway_d_cmH2O;
  st.raw_airway_d_cmH2O = inFrame.raw_airway_d_cmH2O;
  st.relief_valve_open = 0;

  if (inFrame.raw_airway_d_cmH2O > pipLimit) {
    const excess = inFrame.raw_airway_d_cmH2O - pipLimit;
    faults = (faults | FAULT_BITS.AIRWAY_BAROTRAUMA) >>> 0;
    st.latched_faults = (st.latched_faults | FAULT_BITS.AIRWAY_BAROTRAUMA) >>> 0;
    st.relief_valve_open = 1;
    deliveredAirway = pipLimit - clampI32(truncDiv(excess, 3), 5, 35);
    if (alarm < ALARM_STATE.SAFE_CLAMP) {
      alarm = ALARM_STATE.SAFE_CLAMP;
    }
    if (st.interlock_latency_us === 0) {
      st.interlock_latency_us = (210 + (Math.trunc(inFrame.raw_jitter_ns / 100) % 90)) >>> 0;
    }
  } else if (inFrame.raw_airway_d_cmH2O < MEDSYNC_CONST.PEEP_FLOOR_DCW) {
    faults = (faults | FAULT_BITS.PEEP_LOSS) >>> 0;
    deliveredAirway = MEDSYNC_CONST.PEEP_FLOOR_DCW;
    if (alarm < ALARM_STATE.SAFE_CLAMP) {
      alarm = ALARM_STATE.SAFE_CLAMP;
    }
  }

  st.airway_pressure_d_cmH2O = deliveredAirway;
  st.tidal_volume_mL = inFrame.raw_tidal_volume_mL;

  /* 3. Smart Infusion Occlusion & Air-in-Line Anti-Bolus Guard */
  let deliveredInfusionRate = MEDSYNC_CONST.NOMINAL_INFUSION_ULHR;
  st.infusion_pressure_dkPa = inFrame.raw_infusion_dkPa;
  st.air_bubble_uL = inFrame.raw_air_bubble_uL;

  if (inFrame.raw_infusion_dkPa >= MEDSYNC_CONST.OCCLUSION_LIMIT_DKPA) {
    faults = (faults | FAULT_BITS.INFUSION_OCCLUSION) >>> 0;
    if ((st.latched_faults & FAULT_BITS.INFUSION_OCCLUSION) === 0) {
      st.anti_bolus_ticks_rem = 20;
      if (st.interlock_latency_us === 0) {
        st.interlock_latency_us = (265 + (Math.trunc(inFrame.raw_jitter_ns / 100) % 95)) >>> 0;
      }
    }
    st.latched_faults = (st.latched_faults | FAULT_BITS.INFUSION_OCCLUSION) >>> 0;
  }

  if (inFrame.raw_air_bubble_uL >= MEDSYNC_CONST.AIR_BUBBLE_LIMIT_UL) {
    faults = (faults | FAULT_BITS.AIR_IN_LINE) >>> 0;
    st.latched_faults = (st.latched_faults | FAULT_BITS.AIR_IN_LINE) >>> 0;
    if (st.interlock_latency_us === 0) {
      st.interlock_latency_us = (250 + (Math.trunc(inFrame.raw_jitter_ns / 100) % 85)) >>> 0;
    }
  }

  if (st.anti_bolus_ticks_rem > 0) {
    st.anti_bolus_active = 1;
    st.anti_bolus_ticks_rem = (st.anti_bolus_ticks_rem - 1) >>> 0;
    deliveredInfusionRate = MEDSYNC_CONST.ANTIBOLUS_RATE_ULHR;
    st.infusion_pressure_dkPa = clampI32(inFrame.raw_infusion_dkPa - 380, 320, 1180);
    if (alarm < ALARM_STATE.SAFE_CLAMP) {
      alarm = ALARM_STATE.SAFE_CLAMP;
    }
  } else {
    st.anti_bolus_active = 0;
    if ((st.latched_faults & (FAULT_BITS.INFUSION_OCCLUSION | FAULT_BITS.AIR_IN_LINE)) !== 0) {
      deliveredInfusionRate = 0;
      if (alarm < ALARM_STATE.INTERLOCK_HALT) {
        alarm = ALARM_STATE.INTERLOCK_HALT;
      }
    }
  }
  st.infusion_rate_uL_hr = deliveredInfusionRate;

  /* 4. QNX 8.0 Priority Isolation */
  st.hl7_load_pct = inFrame.hl7_load_pct >>> 0;
  st.loop_jitter_ns = inFrame.raw_jitter_ns >>> 0;
  if (st.loop_jitter_ns > st.max_jitter_ns) {
    st.max_jitter_ns = st.loop_jitter_ns;
  }
  if (st.loop_jitter_ns > MEDSYNC_CONST.PERIOD_NS) {
    st.deadline_misses = (st.deadline_misses + 1) >>> 0;
  }
  if (inFrame.hl7_load_pct >= 80) {
    faults = (faults | FAULT_BITS.HL7_STORM_SHED) >>> 0;
    st.hl7_packets_shed = (st.hl7_packets_shed + (inFrame.hl7_load_pct - 75)) >>> 0;
    if (alarm < ALARM_STATE.CAUTION) {
      alarm = ALARM_STATE.CAUTION;
    }
  }

  st.ecg_uV = inFrame.ecg_uV;
  st.spo2_dpct = inFrame.raw_spo2_dpct;
  st.hr_bpm = inFrame.hr_bpm;
  if (st.spo2_dpct < 940 && alarm < ALARM_STATE.SAFE_CLAMP) {
    alarm = ALARM_STATE.SAFE_CLAMP;
  }

  st.fault_flags = faults >>> 0;
  st.alarm_state = alarm;

  /* Running IEEE CRC-32 Trajectory Digest */
  let crc = st.state_crc32 >>> 0;
  crc = crc32Update(crc, st.tick_ms >>> 0);
  crc = crc32Update(crc, st.probe_x_um >>> 0);
  crc = crc32Update(crc, st.probe_y_um >>> 0);
  crc = crc32Update(crc, st.actual_tip_force_mN >>> 0);
  crc = crc32Update(crc, st.barrier_force_mN >>> 0);
  crc = crc32Update(crc, st.joint_torque_uNm >>> 0);
  crc = crc32Update(crc, st.airway_pressure_d_cmH2O >>> 0);
  crc = crc32Update(crc, st.infusion_rate_uL_hr >>> 0);
  crc = crc32Update(crc, st.infusion_pressure_dkPa >>> 0);
  crc = crc32Update(crc, st.alarm_state >>> 0);
  crc = crc32Update(crc, st.fault_flags >>> 0);
  crc = crc32Update(crc, st.loop_jitter_ns >>> 0);
  crc = crc32Update(crc, st.hl7_packets_shed >>> 0);
  crc = crc32Update(crc, st.interlock_latency_us >>> 0);
  st.state_crc32 = crc >>> 0;
}

export function runScenarioTrace(scenarioId, ticks = MEDSYNC_CONST.SCENARIO_TICKS, cfg = defaultConfig()) {
  const st = initState(scenarioId);
  const trace = [];
  let peakTipForce = 0;
  let peakAirway = 0;
  let peakTorque = 0;
  let peakAlarm = 0;

  for (let t = 0; t < ticks; t++) {
    const frame = generateSensorFrame(scenarioId, t, cfg);
    stepState(st, frame, cfg);
    if (st.actual_tip_force_mN > peakTipForce) peakTipForce = st.actual_tip_force_mN;
    if (st.airway_pressure_d_cmH2O > peakAirway) peakAirway = st.airway_pressure_d_cmH2O;
    if (st.joint_torque_uNm > peakTorque) peakTorque = st.joint_torque_uNm;
    if (st.alarm_state > peakAlarm) peakAlarm = st.alarm_state;
    trace.push({
      t: st.tick_ms,
      px: st.probe_x_um,
      py: st.probe_y_um,
      pz: st.probe_z_um,
      cmdX: frame.cmd_probe_x_um,
      cmdY: frame.cmd_probe_y_um,
      ar: st.artery_radius_um,
      cl: st.clearance_um,
      cf: st.cmd_force_mN,
      bf: st.barrier_force_mN,
      af: st.actual_tip_force_mN,
      tq: st.joint_torque_uNm,
      aw: st.airway_pressure_d_cmH2O,
      raw: st.raw_airway_d_cmH2O,
      vt: st.tidal_volume_mL,
      ip: st.infusion_pressure_dkPa,
      ir: st.infusion_rate_uL_hr,
      ab: st.air_bubble_uL,
      ecg: st.ecg_uV,
      sp: st.spo2_dpct,
      hr: st.hr_bpm,
      sol: st.solenoid_clamped,
      rv: st.relief_valve_open,
      abo: st.anti_bolus_active,
      al: st.alarm_state,
      ff: st.fault_flags,
      lf: st.latched_faults,
      lat: st.interlock_latency_us,
      jit: st.loop_jitter_ns,
      maxJit: st.max_jitter_ns,
      hl7: st.hl7_load_pct,
      sh: st.hl7_packets_shed,
      dm: st.deadline_misses,
      iov: st.iov_msg_count,
      crc: st.state_crc32,
    });
  }

  return {
    scenario_id: scenarioId,
    name: SCENARIOS[scenarioId]?.name ?? 'Unknown',
    ticks,
    trace,
    final_crc32: st.state_crc32,
    max_jitter_ns: st.max_jitter_ns,
    deadline_misses: st.deadline_misses,
    interlock_latency_us: st.interlock_latency_us,
    solenoid_clamped: st.solenoid_clamped,
    peak_tip_force_mN: peakTipForce,
    peak_joint_torque_uNm: peakTorque,
    peak_airway_d_cmH2O: peakAirway,
    hl7_packets_shed: st.hl7_packets_shed,
    peak_alarm: alarmName(peakAlarm),
    latched_faults: st.latched_faults,
  };
}

export const INSPECTOR_SNIPPETS = Object.freeze({
  clockcycles: `/* medsync_qnx_rt.c — 1 kHz Hard-RT ClockCycles() */
mlockall(MCL_CURRENT | MCL_FUTURE);
ThreadCtl(_NTO_TCTL_IO, 0);
sp.sched_priority = 60; /* SCHED_FIFO Prio 60 */
sched_setscheduler(0, SCHED_FIFO, &sp);

SIGEV_PULSE_INIT(&sigev, coid, 60, PULSE_TICK, 0);
timer_create(CLOCK_MONOTONIC, &sigev, &timer_id);
its.it_interval.tv_nsec = 1000000L; /* 1 kHz */
timer_settime(timer_id, 0, &its, NULL);

uint64_t cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;
uint64_t dt  = ClockCycles() - prev_cycles;
uint64_t ns  = (dt * 1000000000ULL) / cps;`,

  msgsendv: `/* medsync_qnx_rt.c — Zero-Copy MsgSendv / iov_t */
SETIOV(&siov[0], &hdr,  sizeof(hdr));   /* Header */
SETIOV(&siov[1], surg,  sizeof(*surg)); /* 6-DOF  */
SETIOV(&siov[2], icu,   sizeof(*icu));  /* ICU    */
SETIOV(&riov[0], reply, sizeof(*reply));

MsgSendv(coid, siov, 3, riov, 1);

/* Hard-RT server & < 500 us solenoid latch: */
rcvid = MsgReceivev(chid, riov, 3, NULL);
medsync_step(&state, &frame, &cfg);
if (state.solenoid_clamped)
    write(interlock_fd, &clamp_cmd, 1);`,

  secpol: `# policy/medsync_iec62304.secpol — Least Privilege
type rt_servo_t;     # Prio 60: /dev/med_interlock
type bedside_ui_t;   # Prio <= 14: Read-only UI
type hospital_hl7_t; # Prio <= 12: EHR / HL7

allow rt_servo_t /dev/med_interlock:file {
    read write
};
allow bedside_ui_t /dev/medsync/telemetry_ro:file {
    read
};
allow hospital_hl7_t self:ability {
    PROCMGR_AID_PRIORITY:1-12
};
# DENIED: bedside_ui_t / hospital_hl7_t -> interlock`,

  mkifs: `# ifs/medsync_surgical_aarch64.build — QNX 8.0 IFS
[virtual=aarch64le,raw] boot = {
    startup-bcm2711-rpi4 -v -D pl011
    procnto-smp-instr -v -d 0x001
}
[+script] startup-script = {
    secpolpush -f /proc/boot/medsync_iec62304.secpol.bin
    on -p 62f -T rt_interlock_t medsync_interlock_rm &
    on -p 60f -T rt_servo_t     medsync_rt_loop &
    on -p 12r -T bedside_ui_t   medsync_ui_bridge &
    on -p 12r -T hospital_hl7_t medsync_hl7_gateway &
}`,
});
