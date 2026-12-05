/*
 * QNX-MedSync — IEC 62304 Class C Hard-Real-Time 1 kHz Surgical Robotics
 * Force-Barrier & Closed-Loop ICU Infusion/Ventilator Supervisor
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Zero-allocation, strictly deterministic fixed-point C99/C11 control core.
 * Designed for QNX Neutrino 8.0 RTOS (aarch64le / x86_64) and bit-exact
 * host verification.
 */

#ifndef MEDSYNC_CORE_H
#define MEDSYNC_CORE_H

#include <stdint.h>
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

/* =========================================================================
 * Timing & Safety Engineering Constants (IEC 62304 Class C / IEC 60601-1-8)
 * ========================================================================= */

#define MEDSYNC_CONTROL_HZ             1000U      /* 1 kHz hard-RT control loop */
#define MEDSYNC_PERIOD_US              1000U      /* 1,000 us exact period */
#define MEDSYNC_PERIOD_NS              1000000U   /* 1,000,000 ns */
#define MEDSYNC_MAX_INTERLOCK_US       500U       /* < 500 us hardware solenoid trip */
#define MEDSYNC_SCENARIO_TICKS         320U       /* 320 ms deterministic trace/scenario */

/* Surgical 6-DOF Virtual Fixture Limits (fixed-point integers) */
#define MEDSYNC_DEFAULT_FORCE_LIMIT_MN 2500       /* 2.50 N tissue force cap */
#define MEDSYNC_MIN_FORCE_LIMIT_MN     1500       /* 1.50 N slider min */
#define MEDSYNC_MAX_FORCE_LIMIT_MN     4000       /* 4.00 N slider max */
#define MEDSYNC_TORQUE_LIMIT_UNM       18000      /* 18.0 mN*m 6-DOF wrist clamp */
#define MEDSYNC_ARTERY_BASE_RADIUS_UM  14000      /* 14.000 mm arterial exclusion zone */
#define MEDSYNC_VIRTUAL_WALL_BUFFER_UM 4500       /* 4.500 mm haptic cushion zone */

/* ICU Lung-Protective Ventilator Limits (0.1 cmH2O units) */
#define MEDSYNC_DEFAULT_PIP_LIMIT_DCW  350        /* 35.0 cmH2O barotrauma ceiling */
#define MEDSYNC_MIN_PIP_LIMIT_DCW      280        /* 28.0 cmH2O slider min */
#define MEDSYNC_MAX_PIP_LIMIT_DCW      420        /* 42.0 cmH2O slider max */
#define MEDSYNC_PEEP_FLOOR_DCW         50         /* 5.0 cmH2O minimum PEEP floor */

/* Smart Infusion Pump Safety Thresholds */
#define MEDSYNC_OCCLUSION_LIMIT_DKPA   1200       /* 120.0 kPa occlusion cutoff */
#define MEDSYNC_AIR_BUBBLE_LIMIT_UL    50         /* 50 uL ultrasonic air-in-line trip */
#define MEDSYNC_NOMINAL_INFUSION_ULHR  12000      /* 12.0 mL/hr nominal infusion */
#define MEDSYNC_ANTIBOLUS_RATE_ULHR    (-1500)    /* -1.5 mL/hr negative pressure back-off */

/* QNX Neutrino 8.0 Priority & IPC Constants */
#define MEDSYNC_RT_PRIORITY            60         /* SCHED_FIFO hard-RT supervisor */
#define MEDSYNC_UI_PRIORITY            12         /* Isolated bedside UI / HL7 bridge */
#define MEDSYNC_PULSE_CODE_TICK        10         /* 1 kHz timer_create pulse code */
#define MEDSYNC_MSG_TYPE_TELEMETRY     0x4D53U    /* 'MS' scatter-gather MsgSendv ID */

/* =========================================================================
 * IEC 60601-1-8 Clinical Alarm State Machine
 * ========================================================================= */

typedef enum medsync_alarm_state {
    MEDSYNC_NOMINAL        = 0,  /* All surgical & ICU envelopes nominal */
    MEDSYNC_CAUTION        = 1,  /* IEC Low/Medium: virtual wall proximity or HL7 storm */
    MEDSYNC_SAFE_CLAMP     = 2,  /* IEC Medium/High: active force/PIP/anti-bolus clamp */
    MEDSYNC_INTERLOCK_HALT = 3   /* IEC High Latching: < 500 us hardware solenoid stop */
} medsync_alarm_state_t;

/* Clinical & Robotics Fault Bitmask */
#define MEDSYNC_FAULT_NONE               0x0000U
#define MEDSYNC_FAULT_SURGICAL_BOUNDARY  0x0001U  /* Probe breached arterial No-Fly wall */
#define MEDSYNC_FAULT_FORCE_LIMIT        0x0002U  /* Tip force exceeded configured cap */
#define MEDSYNC_FAULT_OVER_TORQUE        0x0004U  /* 6-DOF wrist torque > 18.0 mN*m */
#define MEDSYNC_FAULT_AIRWAY_BAROTRAUMA  0x0008U  /* Ventilator PIP > configured ceiling */
#define MEDSYNC_FAULT_PEEP_LOSS          0x0010U  /* Ventilator PEEP < 5.0 cmH2O */
#define MEDSYNC_FAULT_INFUSION_OCCLUSION 0x0020U  /* IV line pressure >= 120.0 kPa */
#define MEDSYNC_FAULT_AIR_IN_LINE        0x0040U  /* Ultrasonic air bubble >= 50 uL */
#define MEDSYNC_FAULT_HL7_STORM_SHED     0x0080U  /* Bedside HL7 flood shed by QNX prio */

/* 5 Verification Scenarios */
typedef enum medsync_scenario {
    MEDSYNC_SCEN_NOMINAL_OR            = 0,
    MEDSYNC_SCEN_SURGICAL_FORCE_BARRIER = 1,
    MEDSYNC_SCEN_ICU_BAROTRAUMA        = 2,
    MEDSYNC_SCEN_INFUSION_OCCLUSION    = 3,
    MEDSYNC_SCEN_HL7_FLOOD_ISOLATION   = 4,
    MEDSYNC_SCEN_COUNT                 = 5
} medsync_scenario_t;

/* =========================================================================
 * Zero-Allocation Deterministic Configuration, Sensor Frame & Supervisor State
 * ========================================================================= */

typedef struct medsync_config {
    int32_t  force_limit_mN;       /* 1500..4000 mN (default 2500) */
    int32_t  pip_limit_d_cmH2O;    /* 280..420 deci-cmH2O (default 350) */
    uint8_t  inject_fault;         /* Manual fault injector override (0/1) */
    uint8_t  reserved[3];
} medsync_config_t;

/* Scatter-Gather Multi-Sensor Input Frame (iov_t payload #1..#3 in QNX) */
typedef struct medsync_sensor_frame {
    uint32_t tick_ms;
    int32_t  cmd_probe_x_um;
    int32_t  cmd_probe_y_um;
    int32_t  cmd_probe_z_um;
    int32_t  cmd_tip_force_mN;
    int32_t  raw_joint_torque_uNm;
    int32_t  raw_airway_d_cmH2O;
    int32_t  raw_tidal_volume_mL;
    int32_t  raw_infusion_dkPa;
    int32_t  raw_air_bubble_uL;
    int32_t  ecg_uV;
    int32_t  raw_spo2_dpct;
    int32_t  hr_bpm;
    uint32_t hl7_load_pct;
    uint32_t raw_jitter_ns;
} medsync_sensor_frame_t;

/* Supervisor Output & Latching Safety State */
typedef struct medsync_state {
    uint32_t tick_ms;
    uint32_t scenario_id;

    /* Surgical 6-DOF Virtual Fixture */
    int32_t  artery_radius_um;     /* Pulsing arterial boundary radius */
    int32_t  probe_x_um;           /* Safe clamped X coordinate */
    int32_t  probe_y_um;           /* Safe clamped Y coordinate */
    int32_t  probe_z_um;
    int32_t  dist_to_artery_um;
    int32_t  clearance_um;         /* dist_to_artery_um - artery_radius_um */
    int32_t  cmd_force_mN;
    int32_t  barrier_force_mN;     /* Haptic virtual wall counter-force */
    int32_t  actual_tip_force_mN;  /* Net force delivered to patient tissue */
    int32_t  joint_torque_uNm;     /* Clamped 6-DOF wrist torque */
    uint8_t  solenoid_clamped;     /* 1 = hardware solenoid brake engaged */
    uint8_t  relief_valve_open;    /* 1 = ICU ventilator relief valve open */
    uint8_t  anti_bolus_active;    /* 1 = infusion anti-bolus retraction active */
    uint8_t  alarm_state;          /* medsync_alarm_state_t */
    uint32_t interlock_latency_us; /* Hardware trip latency (< 500 us) */

    /* ICU Ventilator & Smart Infusion */
    int32_t  airway_pressure_d_cmH2O;
    int32_t  raw_airway_d_cmH2O;
    int32_t  tidal_volume_mL;
    int32_t  infusion_pressure_dkPa;
    int32_t  infusion_rate_uL_hr;
    int32_t  air_bubble_uL;

    /* Patient Vitals */
    int32_t  ecg_uV;
    int32_t  spo2_dpct;
    int32_t  hr_bpm;

    /* QNX 8.0 Hard-RT Kernel Telemetry */
    uint32_t loop_jitter_ns;
    uint32_t max_jitter_ns;
    uint32_t hl7_load_pct;
    uint32_t hl7_packets_shed;
    uint32_t deadline_misses;
    uint32_t iov_msg_count;
    uint32_t fault_flags;
    uint32_t latched_faults;
    uint32_t anti_bolus_ticks_rem;
    uint32_t state_crc32;
} medsync_state_t;

/* Core Deterministic API */
void     medsync_config_default(medsync_config_t *cfg);
void     medsync_state_init(medsync_state_t *st, uint32_t scenario_id);
void     medsync_generate_sensor_frame(uint32_t scenario_id,
                                       uint32_t tick_ms,
                                       const medsync_config_t *cfg,
                                       medsync_sensor_frame_t *out_frame);
void     medsync_step(medsync_state_t *st,
                      const medsync_sensor_frame_t *in_frame,
                      const medsync_config_t *cfg);

/* Utilities */
uint32_t medsync_isqrt_u64(uint64_t n);
int32_t  medsync_sin_milli(int32_t phase_64);
int32_t  medsync_cos_milli(int32_t phase_64);
uint32_t medsync_crc32_update(uint32_t crc, uint32_t word);
const char *medsync_alarm_name(uint8_t alarm_state);
const char *medsync_scenario_name(uint32_t scenario_id);

#ifdef __cplusplus
}
#endif

#endif /* MEDSYNC_CORE_H */
