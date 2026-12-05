/*
 * QNX-MedSync — Portable Host C11/C99 Verification CLI
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Compiles with zero warnings under MSVC `cl /W4 /WX /std:c11` and GCC/Clang
 * `-std=c99 -Wall -Wextra -Werror`. Runs all 5 IEC 62304 Class C clinical &
 * surgical robotics scenarios deterministically and outputs bit-exact JSON
 * for cross-verification against docs/medsync_engine.js.
 */

#include "medsync_core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static void print_tick_json(const medsync_state_t *st, int is_last) {
    printf("{\"t\":%u,\"px\":%d,\"py\":%d,\"ar\":%d,\"cl\":%d,\"cf\":%d,\"bf\":%d,"
           "\"af\":%d,\"tq\":%d,\"aw\":%d,\"raw\":%d,\"vt\":%d,\"ip\":%d,\"ir\":%d,"
           "\"ab\":%d,\"ecg\":%d,\"sp\":%d,\"hr\":%d,\"sol\":%u,\"rv\":%u,\"abo\":%u,"
           "\"al\":%u,\"ff\":%u,\"lf\":%u,\"lat\":%u,\"jit\":%u,\"hl7\":%u,\"sh\":%u,"
           "\"dm\":%u,\"iov\":%u,\"crc\":%u}%s\n",
           st->tick_ms,
           st->probe_x_um,
           st->probe_y_um,
           st->artery_radius_um,
           st->clearance_um,
           st->cmd_force_mN,
           st->barrier_force_mN,
           st->actual_tip_force_mN,
           st->joint_torque_uNm,
           st->airway_pressure_d_cmH2O,
           st->raw_airway_d_cmH2O,
           st->tidal_volume_mL,
           st->infusion_pressure_dkPa,
           st->infusion_rate_uL_hr,
           st->air_bubble_uL,
           st->ecg_uV,
           st->spo2_dpct,
           st->hr_bpm,
           (unsigned)st->solenoid_clamped,
           (unsigned)st->relief_valve_open,
           (unsigned)st->anti_bolus_active,
           (unsigned)st->alarm_state,
           st->fault_flags,
           st->latched_faults,
           st->interlock_latency_us,
           st->loop_jitter_ns,
           st->hl7_load_pct,
           st->hl7_packets_shed,
           st->deadline_misses,
           st->iov_msg_count,
           st->state_crc32,
           is_last ? "" : ",");
}

static void run_scenario_json(uint32_t scenario_id,
                              uint32_t ticks,
                              const medsync_config_t *cfg,
                              int emit_trace,
                              int is_last_scenario) {
    medsync_state_t st;
    medsync_sensor_frame_t frame;
    uint32_t t;
    int32_t peak_tip_force = 0;
    int32_t peak_airway = 0;
    int32_t peak_torque = 0;
    uint8_t peak_alarm = 0U;

    medsync_state_init(&st, scenario_id);

    printf("  {\n");
    printf("    \"scenario_id\": %u,\n", scenario_id);
    printf("    \"name\": \"%s\",\n", medsync_scenario_name(scenario_id));
    printf("    \"ticks\": %u,\n", ticks);
    if (emit_trace) {
        printf("    \"trace\": [\n");
    }

    for (t = 0U; t < ticks; ++t) {
        medsync_generate_sensor_frame(scenario_id, t, cfg, &frame);
        medsync_step(&st, &frame, cfg);
        if (st.actual_tip_force_mN > peak_tip_force) {
            peak_tip_force = st.actual_tip_force_mN;
        }
        if (st.airway_pressure_d_cmH2O > peak_airway) {
            peak_airway = st.airway_pressure_d_cmH2O;
        }
        if (st.joint_torque_uNm > peak_torque) {
            peak_torque = st.joint_torque_uNm;
        }
        if (st.alarm_state > peak_alarm) {
            peak_alarm = st.alarm_state;
        }
        if (emit_trace) {
            print_tick_json(&st, (t + 1U == ticks) ? 1 : 0);
        }
    }

    if (emit_trace) {
        printf("    ],\n");
    }
    printf("    \"final_crc32\": %u,\n", st.state_crc32);
    printf("    \"max_jitter_ns\": %u,\n", st.max_jitter_ns);
    printf("    \"deadline_misses\": %u,\n", st.deadline_misses);
    printf("    \"interlock_latency_us\": %u,\n", st.interlock_latency_us);
    printf("    \"solenoid_clamped\": %u,\n", (unsigned)st.solenoid_clamped);
    printf("    \"peak_tip_force_mN\": %d,\n", peak_tip_force);
    printf("    \"peak_joint_torque_uNm\": %d,\n", peak_torque);
    printf("    \"peak_airway_d_cmH2O\": %d,\n", peak_airway);
    printf("    \"hl7_packets_shed\": %u,\n", st.hl7_packets_shed);
    printf("    \"peak_alarm\": \"%s\",\n", medsync_alarm_name(peak_alarm));
    printf("    \"latched_faults\": %u\n", st.latched_faults);
    printf("  }%s\n", is_last_scenario ? "" : ",");
}

int main(int argc, char **argv) {
    medsync_config_t cfg;
    uint32_t ticks = MEDSYNC_SCENARIO_TICKS;
    int emit_trace = 0;
    int i;
    uint32_t s;

    medsync_config_default(&cfg);

    for (i = 1; i < argc; ++i) {
        if (strcmp(argv[i], "--trace") == 0) {
            emit_trace = 1;
        } else if (strcmp(argv[i], "--ticks") == 0 && (i + 1) < argc) {
            long v = strtol(argv[++i], NULL, 10);
            if (v > 0 && v <= 10000) {
                ticks = (uint32_t)v;
            }
        } else if (strcmp(argv[i], "--force-limit") == 0 && (i + 1) < argc) {
            cfg.force_limit_mN = (int32_t)strtol(argv[++i], NULL, 10);
        } else if (strcmp(argv[i], "--pip-limit") == 0 && (i + 1) < argc) {
            cfg.pip_limit_d_cmH2O = (int32_t)strtol(argv[++i], NULL, 10);
        } else if (strcmp(argv[i], "--inject") == 0) {
            cfg.inject_fault = 1U;
        }
    }

    printf("{\n");
    printf("  \"engine\": \"QNX-MedSync-C11\",\n");
    printf("  \"control_hz\": %u,\n", MEDSYNC_CONTROL_HZ);
    printf("  \"force_limit_mN\": %d,\n", cfg.force_limit_mN);
    printf("  \"pip_limit_d_cmH2O\": %d,\n", cfg.pip_limit_d_cmH2O);
    printf("  \"inject_fault\": %u,\n", (unsigned)cfg.inject_fault);
    printf("  \"scenarios\": [\n");
    for (s = 0U; s < (uint32_t)MEDSYNC_SCEN_COUNT; ++s) {
        run_scenario_json(s, ticks, &cfg, emit_trace, (s + 1U == (uint32_t)MEDSYNC_SCEN_COUNT) ? 1 : 0);
    }
    printf("  ]\n");
    printf("}\n");
    return 0;
}
