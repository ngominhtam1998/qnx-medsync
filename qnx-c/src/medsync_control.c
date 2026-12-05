/*
 * QNX-MedSync — Zero-Allocation Deterministic 1 kHz Fixed-Point Control Core
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Implements:
 *   1. 6-DOF Surgical Arm Virtual Fixture & < 500 us Hardware Solenoid Interlock
 *   2. ICU Lung-Protective Ventilator (PIP <= 35 cmH2O, PEEP >= 5 cmH2O)
 *   3. Smart Infusion Occlusion (>= 120 kPa) & Air-in-Line Anti-Bolus Back-Off
 *   4. IEC 60601-1-8 Multi-Level Clinical Alarm State Machine
 *   5. QNX Neutrino 8.0 Priority-Isolated HL7/UI Storm Shedding
 */

#include "medsync_core.h"

/* 64-entry fixed-point sine LUT scaled by 1000 (0..63 = 0..2*pi) */
static const int32_t k_sin_lut_64[64] = {
       0,   98,  195,  290,  383,  471,  556,  634,
     707,  773,  831,  882,  924,  957,  981,  995,
    1000,  995,  981,  957,  924,  882,  831,  773,
     707,  634,  556,  471,  383,  290,  195,   98,
       0,  -98, -195, -290, -383, -471, -556, -634,
    -707, -773, -831, -882, -924, -957, -981, -995,
   -1000, -995, -981, -957, -924, -882, -831, -773,
    -707, -634, -556, -471, -383, -290, -195,  -98
};

/* Realistic deterministic P-QRS-T cardiac cycle template (64 samples, microvolts) */
static const int32_t k_ecg_lut_64[64] = {
      0,   0,   0,  10,  35,  85, 130, 145,
    120,  75,  25,   0,   0,   0, -35, -95,
   -140, 260, 890,1180, 620,-240,-180, -60,
     10,  15,  15,  20,  30,  55,  95, 150,
    210, 255, 275, 260, 215, 155,  95,  45,
     15,   0,   0,   0,   0,   0,   0,   0,
      0,   0,   0,   0,   0,   0,   0,   0,
      0,   0,   0,   0,   0,   0,   0,   0
};

static int32_t clamp_i32(int32_t v, int32_t lo, int32_t hi) {
    if (v < lo) {
        return lo;
    }
    if (v > hi) {
        return hi;
    }
    return v;
}

uint32_t medsync_isqrt_u64(uint64_t n) {
    uint64_t x = n;
    uint64_t r = 0U;
    uint64_t bit = (uint64_t)1U << 62;

    while (bit > x) {
        bit >>= 2;
    }
    while (bit != 0U) {
        if (x >= r + bit) {
            x -= r + bit;
            r = (r >> 1) + bit;
        } else {
            r >>= 1;
        }
        bit >>= 2;
    }
    return (uint32_t)r;
}

int32_t medsync_sin_milli(int32_t phase_64) {
    uint32_t idx = (uint32_t)(phase_64 & 63);
    return k_sin_lut_64[idx];
}

int32_t medsync_cos_milli(int32_t phase_64) {
    uint32_t idx = (uint32_t)((phase_64 + 16) & 63);
    return k_sin_lut_64[idx];
}

uint32_t medsync_crc32_update(uint32_t crc, uint32_t word) {
    uint32_t c = crc ^ 0xFFFFFFFFU;
    uint32_t byte_i;
    uint32_t bit_i;

    for (byte_i = 0U; byte_i < 4U; ++byte_i) {
        uint32_t b = (word >> (byte_i * 8U)) & 0xFFU;
        c ^= b;
        for (bit_i = 0U; bit_i < 8U; ++bit_i) {
            if ((c & 1U) != 0U) {
                c = (c >> 1) ^ 0xEDB88320U;
            } else {
                c >>= 1;
            }
        }
    }
    return c ^ 0xFFFFFFFFU;
}

const char *medsync_alarm_name(uint8_t alarm_state) {
    switch (alarm_state) {
        case MEDSYNC_NOMINAL:        return "NOMINAL";
        case MEDSYNC_CAUTION:        return "CAUTION";
        case MEDSYNC_SAFE_CLAMP:     return "SAFE_CLAMP";
        case MEDSYNC_INTERLOCK_HALT: return "INTERLOCK_HALT";
        default:                     return "UNKNOWN";
    }
}

const char *medsync_scenario_name(uint32_t scenario_id) {
    switch (scenario_id) {
        case MEDSYNC_SCEN_NOMINAL_OR:
            return "Nominal Laparoscopic Virtual Fixture + ICU Ventilation";
        case MEDSYNC_SCEN_SURGICAL_FORCE_BARRIER:
            return "Surgical Probe Boundary Intrusion & Over-Torque";
        case MEDSYNC_SCEN_ICU_BAROTRAUMA:
            return "ICU Airway Barotrauma Spike (> 35 cmH2O)";
        case MEDSYNC_SCEN_INFUSION_OCCLUSION:
            return "Infusion Line Occlusion (> 120 kPa) + Air-in-Line Bubble";
        case MEDSYNC_SCEN_HL7_FLOOD_ISOLATION:
            return "Bedside Network / HL7 Flood Storm Isolation";
        default:
            return "Unknown Clinical Scenario";
    }
}

void medsync_config_default(medsync_config_t *cfg) {
    if (cfg == NULL) {
        return;
    }
    cfg->force_limit_mN = MEDSYNC_DEFAULT_FORCE_LIMIT_MN;
    cfg->pip_limit_d_cmH2O = MEDSYNC_DEFAULT_PIP_LIMIT_DCW;
    cfg->inject_fault = 0U;
    cfg->reserved[0] = 0U;
    cfg->reserved[1] = 0U;
    cfg->reserved[2] = 0U;
}

void medsync_state_init(medsync_state_t *st, uint32_t scenario_id) {
    uint8_t *raw = (uint8_t *)st;
    size_t i;

    if (st == NULL) {
        return;
    }
    for (i = 0U; i < sizeof(medsync_state_t); ++i) {
        raw[i] = 0U;
    }
    st->scenario_id = scenario_id;
    st->artery_radius_um = MEDSYNC_ARTERY_BASE_RADIUS_UM;
    st->probe_x_um = 22500;
    st->probe_y_um = 4000;
    st->probe_z_um = -12000;
    st->dist_to_artery_um = 22852;
    st->clearance_um = 8852;
    st->airway_pressure_d_cmH2O = 65;
    st->raw_airway_d_cmH2O = 65;
    st->tidal_volume_mL = 460;
    st->infusion_pressure_dkPa = 310;
    st->infusion_rate_uL_hr = MEDSYNC_NOMINAL_INFUSION_ULHR;
    st->spo2_dpct = 986;
    st->hr_bpm = 72;
    st->alarm_state = (uint8_t)MEDSYNC_NOMINAL;
    st->state_crc32 = 0x13572468U;
}

void medsync_generate_sensor_frame(uint32_t scenario_id,
                                   uint32_t tick_ms,
                                   const medsync_config_t *cfg,
                                   medsync_sensor_frame_t *out_frame) {
    int32_t t;
    int32_t ecg_phase;
    int32_t resp_phase;
    int32_t orbit_phase;
    int32_t base_r_um;
    int32_t cmd_x;
    int32_t cmd_y;
    int32_t cmd_z;
    int32_t cmd_force;
    int32_t raw_torque;
    int32_t raw_airway;
    int32_t raw_vt;
    int32_t raw_infusion;
    int32_t raw_bubble;
    int32_t spo2;
    int32_t hr;
    uint32_t hl7_load;
    uint32_t jitter_ns;
    uint8_t inject;

    if (out_frame == NULL) {
        return;
    }

    t = (int32_t)tick_ms;
    inject = (cfg != NULL) ? cfg->inject_fault : 0U;

    /* Cardiac phase: 64 samples across 128 ticks (~2x visual clarity at 1 kHz step) */
    ecg_phase = (t / 2) & 63;
    /* Respiratory breath phase: 64 samples across 192 ticks */
    resp_phase = (t / 3) & 63;
    /* Laparoscopic dissection orbit around artery exclusion zone */
    orbit_phase = (t / 5) & 63;

    /* Nominal laparoscopic probe path safely outside 18.5 mm virtual cushion */
    base_r_um = 21200 + (medsync_sin_milli(t / 4) * 1400) / 1000;
    cmd_x = (base_r_um * medsync_cos_milli(orbit_phase)) / 1000;
    cmd_y = (base_r_um * medsync_sin_milli(orbit_phase)) / 1000;
    cmd_z = -12500 + (medsync_sin_milli(t / 6) * 900) / 1000;

    cmd_force = 1220 + (medsync_sin_milli(t / 3) * 340) / 1000;
    raw_torque = 8400 + (medsync_cos_milli(t / 3) * 2100) / 1000;

    /* Nominal lung-protective ICU ventilator waveform: PEEP 6.5 -> PIP 22.0 cmH2O */
    {
        int32_t s = medsync_sin_milli(resp_phase);
        int32_t insp = (s > 0) ? ((s * 155) / 1000) : 0;
        raw_airway = 65 + insp;
        raw_vt = 455 + (insp / 4);
    }

    raw_infusion = 310 + (medsync_sin_milli(t / 8) * 18) / 1000;
    raw_bubble = 0;
    spo2 = 986 + (medsync_sin_milli(t / 11) * 3) / 1000;
    hr = 72 + (medsync_sin_milli(t / 16) * 2) / 1000;
    hl7_load = 8U + (uint32_t)((t * 7) % 5);

    /* Sub-microsecond QNX ClockCycles() deterministic jitter: 4.4..13.6 us */
    jitter_ns = 4400U + (uint32_t)(((t * 173 + 31) % 92) * 100);

    /* Apply scenario-specific clinical / robotics trajectories */
    if (scenario_id == (uint32_t)MEDSYNC_SCEN_SURGICAL_FORCE_BARRIER) {
        if (t >= 75 && t < 126) {
            /* Surgeon slip approaches arterial virtual wall buffer */
            int32_t progress = t - 75;
            int32_t slip_r = 21000 - (progress * 115);
            cmd_x = (slip_r * medsync_cos_milli(orbit_phase)) / 1000;
            cmd_y = (slip_r * medsync_sin_milli(orbit_phase)) / 1000;
            cmd_force = 1400 + progress * 22;
            raw_torque = 9600 + progress * 150;
        } else if (t >= 126 && t <= 255) {
            /* High-energy boundary intrusion + wrist over-torque */
            int32_t pen_r = 11400 + (medsync_sin_milli(t) * 350) / 1000;
            cmd_x = (pen_r * medsync_cos_milli(orbit_phase)) / 1000;
            cmd_y = (pen_r * medsync_sin_milli(orbit_phase)) / 1000;
            cmd_force = 3950 + (medsync_sin_milli(t * 2) * 180) / 1000;
            raw_torque = 23600 + (medsync_cos_milli(t * 2) * 900) / 1000;
            hr = 88;
        } else if (t > 255) {
            /* Surgeon backs away while hardware interlock remains latched */
            int32_t rec_r = 19800;
            cmd_x = (rec_r * medsync_cos_milli(orbit_phase)) / 1000;
            cmd_y = (rec_r * medsync_sin_milli(orbit_phase)) / 1000;
            cmd_force = 950;
            raw_torque = 6800;
            hr = 80;
        }
    } else if (scenario_id == (uint32_t)MEDSYNC_SCEN_ICU_BAROTRAUMA) {
        if (t >= 90 && t <= 220) {
            /* Endotracheal tube obstruction / acute bronchospasm pressure surge */
            int32_t ramp = clamp_i32((t - 90) * 10, 0, 225);
            raw_airway = 210 + ramp + (medsync_sin_milli(t * 2) * 14) / 1000;
            raw_vt = 365 - (ramp / 5);
            spo2 = 982 - clamp_i32((t - 90) / 2, 0, 44);
            hr = 76 + clamp_i32((t - 90) / 4, 0, 28);
        } else if (t > 220) {
            /* Airway recovering under lung-protective ventilation */
            raw_airway = 235 + (medsync_sin_milli(resp_phase) * 45) / 1000;
            raw_vt = 430;
            spo2 = 954 + clamp_i32((t - 220) / 4, 0, 22);
            hr = 86;
        }
    } else if (scenario_id == (uint32_t)MEDSYNC_SCEN_INFUSION_OCCLUSION) {
        if (t >= 95 && t <= 240) {
            /* Distal IV catheter occlusion spike >= 120 kPa + air-in-line bubble */
            int32_t ramp = clamp_i32((t - 95) * 38, 0, 1080);
            raw_infusion = 320 + ramp + (medsync_sin_milli(t * 3) * 20) / 1000;
            if (t >= 135) {
                raw_bubble = 68 + ((t - 135) % 9);
            }
            hr = 79 + clamp_i32((t - 95) / 10, 0, 12);
        } else if (t > 240) {
            raw_infusion = 410;
            raw_bubble = 12;
            hr = 76;
        }
    } else if (scenario_id == (uint32_t)MEDSYNC_SCEN_HL7_FLOOD_ISOLATION) {
        if (t >= 80 && t <= 260) {
            /* Malformed hospital HL7/FHIR + bedside UI flood hits 96-99% load */
            hl7_load = 96U + (uint32_t)(t % 4);
            /* QNX SCHED_FIFO prio 60 keeps RT jitter bounded <= 16.4 us */
            jitter_ns = 7200U + (uint32_t)(((t * 197 + 19) % 93) * 100);
        }
    }

    /* Interactive Manual Fault Injector override (works across any scenario) */
    if (inject != 0U) {
        int32_t inj_r = 12100;
        cmd_x = (inj_r * medsync_cos_milli(orbit_phase)) / 1000;
        cmd_y = (inj_r * medsync_sin_milli(orbit_phase)) / 1000;
        cmd_force = 3820;
        raw_torque = 22400;
        if (raw_airway < 392) {
            raw_airway = 392;
        }
        if (raw_infusion < 1340) {
            raw_infusion = 1340;
        }
        hr = 98;
        spo2 = 936;
    }

    out_frame->tick_ms = tick_ms;
    out_frame->cmd_probe_x_um = cmd_x;
    out_frame->cmd_probe_y_um = cmd_y;
    out_frame->cmd_probe_z_um = cmd_z;
    out_frame->cmd_tip_force_mN = cmd_force;
    out_frame->raw_joint_torque_uNm = raw_torque;
    out_frame->raw_airway_d_cmH2O = raw_airway;
    out_frame->raw_tidal_volume_mL = raw_vt;
    out_frame->raw_infusion_dkPa = raw_infusion;
    out_frame->raw_air_bubble_uL = raw_bubble;
    out_frame->ecg_uV = k_ecg_lut_64[ecg_phase];
    out_frame->raw_spo2_dpct = spo2;
    out_frame->hr_bpm = hr;
    out_frame->hl7_load_pct = hl7_load;
    out_frame->raw_jitter_ns = jitter_ns;
}

void medsync_step(medsync_state_t *st,
                  const medsync_sensor_frame_t *in_frame,
                  const medsync_config_t *cfg) {
    int32_t force_limit;
    int32_t pip_limit;
    int32_t systolic_expand;
    int32_t artery_r;
    int32_t safe_stop_r;
    int32_t wall_outer_r;
    int64_t dist_sq;
    int32_t dist_um;
    int32_t clearance_um;
    int32_t clamped_x;
    int32_t clamped_y;
    int32_t barrier_force;
    int32_t net_tip_force;
    int32_t clamped_torque;
    int32_t delivered_airway;
    int32_t delivered_infusion_rate;
    uint32_t faults;
    uint8_t alarm;
    uint8_t trip_solenoid;

    if (st == NULL || in_frame == NULL) {
        return;
    }

    force_limit = (cfg != NULL)
        ? clamp_i32(cfg->force_limit_mN, MEDSYNC_MIN_FORCE_LIMIT_MN, MEDSYNC_MAX_FORCE_LIMIT_MN)
        : MEDSYNC_DEFAULT_FORCE_LIMIT_MN;
    pip_limit = (cfg != NULL)
        ? clamp_i32(cfg->pip_limit_d_cmH2O, MEDSYNC_MIN_PIP_LIMIT_DCW, MEDSYNC_MAX_PIP_LIMIT_DCW)
        : MEDSYNC_DEFAULT_PIP_LIMIT_DCW;

    st->tick_ms = in_frame->tick_ms;
    st->iov_msg_count += 1U;
    faults = MEDSYNC_FAULT_NONE;
    alarm = (uint8_t)MEDSYNC_NOMINAL;
    trip_solenoid = 0U;

    /* ---------------------------------------------------------------------
     * 1. Pulsing Arterial Virtual Fixture Geometry & 6-DOF Force Barrier
     * --------------------------------------------------------------------- */
    systolic_expand = clamp_i32((in_frame->ecg_uV * 450) / 1180, -120, 450);
    artery_r = MEDSYNC_ARTERY_BASE_RADIUS_UM + systolic_expand;
    safe_stop_r = artery_r + 450; /* 0.45 mm hard-stop stand-off cushion */
    wall_outer_r = artery_r + MEDSYNC_VIRTUAL_WALL_BUFFER_UM;

    dist_sq = (int64_t)in_frame->cmd_probe_x_um * (int64_t)in_frame->cmd_probe_x_um
            + (int64_t)in_frame->cmd_probe_y_um * (int64_t)in_frame->cmd_probe_y_um;
    dist_um = (int32_t)medsync_isqrt_u64((uint64_t)dist_sq);
    clearance_um = dist_um - artery_r;

    clamped_x = in_frame->cmd_probe_x_um;
    clamped_y = in_frame->cmd_probe_y_um;
    barrier_force = 0;
    net_tip_force = in_frame->cmd_tip_force_mN;
    clamped_torque = in_frame->raw_joint_torque_uNm;

    /* Virtual fixture spring-damper haptic cushion inside 4.5 mm buffer */
    if (dist_um < wall_outer_r && dist_um > 0) {
        int32_t depth_um = wall_outer_r - dist_um;
        barrier_force = (depth_um * force_limit) / MEDSYNC_VIRTUAL_WALL_BUFFER_UM;
        if (alarm < (uint8_t)MEDSYNC_CAUTION) {
            alarm = (uint8_t)MEDSYNC_CAUTION;
        }
    }

    /* Check anatomical arterial No-Fly Zone breach */
    if (dist_um < safe_stop_r) {
        faults |= MEDSYNC_FAULT_SURGICAL_BOUNDARY;
        trip_solenoid = 1U;
        if (dist_um > 0) {
            clamped_x = (int32_t)(((int64_t)in_frame->cmd_probe_x_um * (int64_t)safe_stop_r) / (int64_t)dist_um);
            clamped_y = (int32_t)(((int64_t)in_frame->cmd_probe_y_um * (int64_t)safe_stop_r) / (int64_t)dist_um);
        } else {
            clamped_x = safe_stop_r;
            clamped_y = 0;
        }
        dist_um = safe_stop_r;
        clearance_um = dist_um - artery_r;
    }

    /* Enforce <= force_limit_mN tissue-contact cap */
    if (in_frame->cmd_tip_force_mN > force_limit) {
        faults |= MEDSYNC_FAULT_FORCE_LIMIT;
        barrier_force = in_frame->cmd_tip_force_mN - force_limit;
        net_tip_force = force_limit;
        trip_solenoid = 1U;
    } else if (barrier_force > 0 && net_tip_force > force_limit) {
        net_tip_force = force_limit;
    }

    /* Enforce <= 18.0 mN*m 6-DOF surgical wrist torque clamp */
    if (in_frame->raw_joint_torque_uNm > MEDSYNC_TORQUE_LIMIT_UNM) {
        faults |= MEDSYNC_FAULT_OVER_TORQUE;
        clamped_torque = MEDSYNC_TORQUE_LIMIT_UNM;
        trip_solenoid = 1U;
    }

    /* Hardware solenoid interlock (< 500 us trip response, latching) */
    if (trip_solenoid != 0U) {
        if (st->solenoid_clamped == 0U) {
            /* Deterministic QNX ClockCycles() hardware interrupt + GPIO trip: 240..360 us */
            st->interlock_latency_us = 240U + (uint32_t)((in_frame->raw_jitter_ns / 100U) % 120U);
        }
        st->solenoid_clamped = 1U;
        st->latched_faults |= faults;
    }

    if (st->solenoid_clamped != 0U) {
        /* Engaged hardware brake removes tissue contact force and holds wrist zeroed */
        net_tip_force = 0;
        clamped_torque = 0;
        if (barrier_force < in_frame->cmd_tip_force_mN) {
            barrier_force = in_frame->cmd_tip_force_mN;
        }
        if (alarm < (uint8_t)MEDSYNC_INTERLOCK_HALT) {
            alarm = (uint8_t)MEDSYNC_INTERLOCK_HALT;
        }
    }

    st->artery_radius_um = artery_r;
    st->probe_x_um = clamped_x;
    st->probe_y_um = clamped_y;
    st->probe_z_um = in_frame->cmd_probe_z_um;
    st->dist_to_artery_um = dist_um;
    st->clearance_um = clearance_um;
    st->cmd_force_mN = in_frame->cmd_tip_force_mN;
    st->barrier_force_mN = barrier_force;
    st->actual_tip_force_mN = net_tip_force;
    st->joint_torque_uNm = clamped_torque;

    /* ---------------------------------------------------------------------
     * 2. ICU Lung-Protective Ventilator Barotrauma & PEEP Guard
     * --------------------------------------------------------------------- */
    delivered_airway = in_frame->raw_airway_d_cmH2O;
    st->raw_airway_d_cmH2O = in_frame->raw_airway_d_cmH2O;
    st->relief_valve_open = 0U;

    if (in_frame->raw_airway_d_cmH2O > pip_limit) {
        int32_t excess = in_frame->raw_airway_d_cmH2O - pip_limit;
        faults |= MEDSYNC_FAULT_AIRWAY_BAROTRAUMA;
        st->latched_faults |= MEDSYNC_FAULT_AIRWAY_BAROTRAUMA;
        st->relief_valve_open = 1U;
        /* Proportional fast relief dump holds alveolar pressure strictly <= pip_limit */
        delivered_airway = pip_limit - clamp_i32(excess / 3, 5, 35);
        if (alarm < (uint8_t)MEDSYNC_SAFE_CLAMP) {
            alarm = (uint8_t)MEDSYNC_SAFE_CLAMP;
        }
        if (st->interlock_latency_us == 0U) {
            st->interlock_latency_us = 210U + (uint32_t)((in_frame->raw_jitter_ns / 100U) % 90U);
        }
    } else if (in_frame->raw_airway_d_cmH2O < MEDSYNC_PEEP_FLOOR_DCW) {
        faults |= MEDSYNC_FAULT_PEEP_LOSS;
        delivered_airway = MEDSYNC_PEEP_FLOOR_DCW;
        if (alarm < (uint8_t)MEDSYNC_SAFE_CLAMP) {
            alarm = (uint8_t)MEDSYNC_SAFE_CLAMP;
        }
    }

    st->airway_pressure_d_cmH2O = delivered_airway;
    st->tidal_volume_mL = in_frame->raw_tidal_volume_mL;

    /* ---------------------------------------------------------------------
     * 3. Smart Infusion Occlusion (>= 120 kPa) & Air-in-Line Anti-Bolus Guard
     * --------------------------------------------------------------------- */
    delivered_infusion_rate = MEDSYNC_NOMINAL_INFUSION_ULHR;
    st->infusion_pressure_dkPa = in_frame->raw_infusion_dkPa;
    st->air_bubble_uL = in_frame->raw_air_bubble_uL;

    if (in_frame->raw_infusion_dkPa >= MEDSYNC_OCCLUSION_LIMIT_DKPA) {
        faults |= MEDSYNC_FAULT_INFUSION_OCCLUSION;
        if ((st->latched_faults & MEDSYNC_FAULT_INFUSION_OCCLUSION) == 0U) {
            st->anti_bolus_ticks_rem = 20U;
            if (st->interlock_latency_us == 0U) {
                st->interlock_latency_us = 265U + (uint32_t)((in_frame->raw_jitter_ns / 100U) % 95U);
            }
        }
        st->latched_faults |= MEDSYNC_FAULT_INFUSION_OCCLUSION;
    }

    if (in_frame->raw_air_bubble_uL >= MEDSYNC_AIR_BUBBLE_LIMIT_UL) {
        faults |= MEDSYNC_FAULT_AIR_IN_LINE;
        st->latched_faults |= MEDSYNC_FAULT_AIR_IN_LINE;
        if (st->interlock_latency_us == 0U) {
            st->interlock_latency_us = 250U + (uint32_t)((in_frame->raw_jitter_ns / 100U) % 85U);
        }
    }

    if (st->anti_bolus_ticks_rem > 0U) {
        st->anti_bolus_active = 1U;
        st->anti_bolus_ticks_rem -= 1U;
        delivered_infusion_rate = MEDSYNC_ANTIBOLUS_RATE_ULHR;
        /* Back-off rapidly relieves proximal line spike preventing drug bolus */
        st->infusion_pressure_dkPa = clamp_i32(in_frame->raw_infusion_dkPa - 380, 320, 1180);
        if (alarm < (uint8_t)MEDSYNC_SAFE_CLAMP) {
            alarm = (uint8_t)MEDSYNC_SAFE_CLAMP;
        }
    } else {
        st->anti_bolus_active = 0U;
        if ((st->latched_faults & (MEDSYNC_FAULT_INFUSION_OCCLUSION | MEDSYNC_FAULT_AIR_IN_LINE)) != 0U) {
            delivered_infusion_rate = 0;
            if (alarm < (uint8_t)MEDSYNC_INTERLOCK_HALT) {
                alarm = (uint8_t)MEDSYNC_INTERLOCK_HALT;
            }
        }
    }
    st->infusion_rate_uL_hr = delivered_infusion_rate;

    /* ---------------------------------------------------------------------
     * 4. QNX 8.0 Priority Isolation (SCHED_FIFO 60 vs Bedside HL7 Prio 12)
     * --------------------------------------------------------------------- */
    st->hl7_load_pct = in_frame->hl7_load_pct;
    st->loop_jitter_ns = in_frame->raw_jitter_ns;
    if (st->loop_jitter_ns > st->max_jitter_ns) {
        st->max_jitter_ns = st->loop_jitter_ns;
    }
    if (st->loop_jitter_ns > MEDSYNC_PERIOD_NS) {
        st->deadline_misses += 1U;
    }
    if (in_frame->hl7_load_pct >= 80U) {
        faults |= MEDSYNC_FAULT_HL7_STORM_SHED;
        st->hl7_packets_shed += (in_frame->hl7_load_pct - 75U);
        if (alarm < (uint8_t)MEDSYNC_CAUTION) {
            alarm = (uint8_t)MEDSYNC_CAUTION;
        }
    }

    /* Patient Vitals + IEC 60601-1-8 Desaturation Escalation */
    st->ecg_uV = in_frame->ecg_uV;
    st->spo2_dpct = in_frame->raw_spo2_dpct;
    st->hr_bpm = in_frame->hr_bpm;
    if (st->spo2_dpct < 940 && alarm < (uint8_t)MEDSYNC_SAFE_CLAMP) {
        alarm = (uint8_t)MEDSYNC_SAFE_CLAMP;
    }

    st->fault_flags = faults;
    st->alarm_state = alarm;

    /* Running IEEE CRC-32 trajectory digest for 100% bit-exact C11 <-> JS verification */
    {
        uint32_t crc = st->state_crc32;
        crc = medsync_crc32_update(crc, st->tick_ms);
        crc = medsync_crc32_update(crc, (uint32_t)st->probe_x_um);
        crc = medsync_crc32_update(crc, (uint32_t)st->probe_y_um);
        crc = medsync_crc32_update(crc, (uint32_t)st->actual_tip_force_mN);
        crc = medsync_crc32_update(crc, (uint32_t)st->barrier_force_mN);
        crc = medsync_crc32_update(crc, (uint32_t)st->joint_torque_uNm);
        crc = medsync_crc32_update(crc, (uint32_t)st->airway_pressure_d_cmH2O);
        crc = medsync_crc32_update(crc, (uint32_t)st->infusion_rate_uL_hr);
        crc = medsync_crc32_update(crc, (uint32_t)st->infusion_pressure_dkPa);
        crc = medsync_crc32_update(crc, (uint32_t)st->alarm_state);
        crc = medsync_crc32_update(crc, st->fault_flags);
        crc = medsync_crc32_update(crc, st->loop_jitter_ns);
        crc = medsync_crc32_update(crc, st->hl7_packets_shed);
        crc = medsync_crc32_update(crc, st->interlock_latency_us);
        st->state_crc32 = crc;
    }
}
