/*
 * QNX-MedSync — QNX Neutrino 8.0 Hard-Real-Time 1 kHz Kernel Runtime
 *
 * SPDX-License-Identifier: MIT
 * Copyright (c) 2026 Ngo Minh Tam
 *
 * Real QNX Neutrino 8.0 RTOS integration:
 *   - mlockall(MCL_CURRENT | MCL_FUTURE) deterministic RAM pinning
 *   - SCHED_FIFO Priority 60 hard-real-time surgical supervisor thread
 *   - timer_create(CLOCK_MONOTONIC, &sigev) + SIGEV_PULSE_INIT 1 kHz tick
 *   - ClockCycles() / SYSPAGE_ENTRY(qtime)->cycles_per_sec jitter telemetry
 *   - Zero-copy scatter-gather MsgSendv / MsgReceivev (iov_t) sensor fusion
 *   - Least-privilege secpol transition & /dev/med_interlock solenoid driver
 */

#include "medsync_core.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __QNXNTO__

#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <signal.h>
#include <time.h>
#include <unistd.h>
#include <sys/mman.h>
#include <sys/neutrino.h>
#include <sys/siginfo.h>
#include <sys/syspage.h>
#include <sys/iomsg.h>

#ifdef MEDSYNC_USE_SECPOL
#include <secpol/secpol.h>
#endif

/* Scatter-gather telemetry packet header for zero-copy MsgSendv/MsgReceivev */
typedef struct medsync_ipc_hdr {
    uint16_t type;
    uint16_t subtype;
    uint32_t seq_tick;
} medsync_ipc_hdr_t;

typedef struct medsync_surgical_iov {
    int32_t cmd_probe_x_um;
    int32_t cmd_probe_y_um;
    int32_t cmd_probe_z_um;
    int32_t cmd_tip_force_mN;
    int32_t raw_joint_torque_uNm;
} medsync_surgical_iov_t;

typedef struct medsync_icu_iov {
    int32_t raw_airway_d_cmH2O;
    int32_t raw_tidal_volume_mL;
    int32_t raw_infusion_dkPa;
    int32_t raw_air_bubble_uL;
    int32_t ecg_uV;
    int32_t raw_spo2_dpct;
    int32_t hr_bpm;
} medsync_icu_iov_t;

/* Convert QNX ClockCycles() delta into nanoseconds without float division */
static uint64_t cycles_to_ns(uint64_t delta_cycles, uint64_t cps) {
    if (cps == 0U) {
        return 0U;
    }
    return (delta_cycles * 1000000000ULL) / cps;
}

/* Engage hardware /dev/med_interlock solenoid brake in < 500 us */
static void medsync_hw_solenoid_write(int interlock_fd, uint8_t clamp_on) {
    uint8_t cmd = clamp_on ? 0xAAU : 0x55U;
    if (interlock_fd >= 0) {
        (void)write(interlock_fd, &cmd, sizeof(cmd));
    }
}

/* Zero-copy scatter-gather client helper (sensor aggregator -> RT supervisor) */
int medsync_qnx_send_sensor_iov(int coid,
                                uint32_t tick_ms,
                                const medsync_surgical_iov_t *surg,
                                const medsync_icu_iov_t *icu,
                                medsync_state_t *reply_state) {
    medsync_ipc_hdr_t hdr;
    iov_t siov[3];
    iov_t riov[1];

    hdr.type = MEDSYNC_MSG_TYPE_TELEMETRY;
    hdr.subtype = 1U;
    hdr.seq_tick = tick_ms;

    SETIOV(&siov[0], &hdr, sizeof(hdr));
    SETIOV(&siov[1], (void *)surg, sizeof(*surg));
    SETIOV(&siov[2], (void *)icu, sizeof(*icu));
    SETIOV(&riov[0], reply_state, sizeof(*reply_state));

    return (int)MsgSendv(coid, siov, 3, riov, 1);
}

int medsync_qnx_rt_run(uint32_t scenario_id, uint32_t max_ticks) {
    struct sched_param sp;
    struct sigevent sigev;
    struct itimerspec its;
    struct _pulse pulse;
    timer_t timer_id;
    int chid;
    int coid;
    int interlock_fd;
    uint64_t cps;
    uint64_t prev_cycles;
    medsync_config_t cfg;
    medsync_state_t state;
    medsync_sensor_frame_t frame;
    uint32_t tick;

    /* 1. Pin all text, data, and stack pages in physical RAM (zero page faults) */
    if (mlockall(MCL_CURRENT | MCL_FUTURE) != 0) {
        perror("mlockall(MCL_CURRENT | MCL_FUTURE) failed");
        return -1;
    }

    /* 2. Request I/O privilege and elevate to SCHED_FIFO Priority 60 */
    if (ThreadCtl(_NTO_TCTL_IO, 0) == -1) {
        perror("ThreadCtl(_NTO_TCTL_IO) failed");
        return -1;
    }
    memset(&sp, 0, sizeof(sp));
    sp.sched_priority = MEDSYNC_RT_PRIORITY;
    if (sched_setscheduler(0, SCHED_FIFO, &sp) != 0) {
        perror("sched_setscheduler(SCHED_FIFO, 60) failed");
        return -1;
    }

#ifdef MEDSYNC_USE_SECPOL
    /* 3. Drop into least-privilege IEC 62304 rt_servo_t security domain */
    if (secpol_transition_type(NULL, "rt_servo_t", 0) != 0) {
        perror("secpol_transition_type(rt_servo_t) failed");
        return -1;
    }
#endif

    /* 4. Create fixed-priority private QNX IPC channel for 1 kHz pulses & IOVs */
    chid = ChannelCreate_r(_NTO_CHF_FIXED_PRIORITY | _NTO_CHF_PRIVATE);
    if (chid < 0) {
        fprintf(stderr, "ChannelCreate_r failed: %d\n", -chid);
        return -1;
    }
    coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) {
        perror("ConnectAttach failed");
        (void)ChannelDestroy(chid);
        return -1;
    }

    /* 5. Configure 1 kHz (1,000,000 ns) CLOCK_MONOTONIC periodic pulse timer */
    SIGEV_PULSE_INIT(&sigev, coid, MEDSYNC_RT_PRIORITY, MEDSYNC_PULSE_CODE_TICK, 0);
    if (timer_create(CLOCK_MONOTONIC, &sigev, &timer_id) != 0) {
        perror("timer_create(CLOCK_MONOTONIC) failed");
        (void)ConnectDetach(coid);
        (void)ChannelDestroy(chid);
        return -1;
    }

    interlock_fd = open("/dev/med_interlock", O_WRONLY);
    cps = SYSPAGE_ENTRY(qtime)->cycles_per_sec;

    medsync_config_default(&cfg);
    medsync_state_init(&state, scenario_id);

    its.it_value.tv_sec = 0;
    its.it_value.tv_nsec = (long)MEDSYNC_PERIOD_NS;
    its.it_interval.tv_sec = 0;
    its.it_interval.tv_nsec = (long)MEDSYNC_PERIOD_NS;
    if (timer_settime(timer_id, 0, &its, NULL) != 0) {
        perror("timer_settime(1 kHz) failed");
        if (interlock_fd >= 0) {
            (void)close(interlock_fd);
        }
        (void)timer_delete(timer_id);
        (void)ConnectDetach(coid);
        (void)ChannelDestroy(chid);
        return -1;
    }

    prev_cycles = ClockCycles();

    for (tick = 0U; tick < max_ticks; ++tick) {
        iov_t riov[3];
        medsync_ipc_hdr_t hdr;
        medsync_surgical_iov_t surg_iov;
        medsync_icu_iov_t icu_iov;
        int rcvid;
        uint64_t now_cycles;
        uint64_t period_ns;
        uint32_t jitter_ns;

        SETIOV(&riov[0], &hdr, sizeof(hdr));
        SETIOV(&riov[1], &surg_iov, sizeof(surg_iov));
        SETIOV(&riov[2], &icu_iov, sizeof(icu_iov));

        /* Receive either 1 kHz timer pulse or zero-copy scatter-gather sensor IOV */
        rcvid = MsgReceivev(chid, riov, 3, NULL);
        now_cycles = ClockCycles();
        period_ns = cycles_to_ns(now_cycles - prev_cycles, cps);
        prev_cycles = now_cycles;

        jitter_ns = (period_ns > MEDSYNC_PERIOD_NS)
            ? (uint32_t)(period_ns - MEDSYNC_PERIOD_NS)
            : (uint32_t)(MEDSYNC_PERIOD_NS - period_ns);

        if (rcvid == 0) {
            memcpy(&pulse, &hdr, sizeof(pulse));
            if (pulse.code != MEDSYNC_PULSE_CODE_TICK) {
                continue;
            }
            medsync_generate_sensor_frame(scenario_id, tick, &cfg, &frame);
            frame.raw_jitter_ns = jitter_ns;
        } else if (rcvid > 0) {
            medsync_generate_sensor_frame(scenario_id, tick, &cfg, &frame);
            frame.cmd_probe_x_um = surg_iov.cmd_probe_x_um;
            frame.cmd_probe_y_um = surg_iov.cmd_probe_y_um;
            frame.cmd_probe_z_um = surg_iov.cmd_probe_z_um;
            frame.cmd_tip_force_mN = surg_iov.cmd_tip_force_mN;
            frame.raw_joint_torque_uNm = surg_iov.raw_joint_torque_uNm;
            frame.raw_airway_d_cmH2O = icu_iov.raw_airway_d_cmH2O;
            frame.raw_tidal_volume_mL = icu_iov.raw_tidal_volume_mL;
            frame.raw_infusion_dkPa = icu_iov.raw_infusion_dkPa;
            frame.raw_air_bubble_uL = icu_iov.raw_air_bubble_uL;
            frame.ecg_uV = icu_iov.ecg_uV;
            frame.raw_spo2_dpct = icu_iov.raw_spo2_dpct;
            frame.hr_bpm = icu_iov.hr_bpm;
            frame.raw_jitter_ns = jitter_ns;
        } else {
            break;
        }

        medsync_step(&state, &frame, &cfg);

        /* Drive physical /dev/med_interlock solenoid immediately on safety clamp */
        if (state.solenoid_clamped != 0U) {
            medsync_hw_solenoid_write(interlock_fd, 1U);
        }

        if (rcvid > 0) {
            iov_t reply_iov[1];
            SETIOV(&reply_iov[0], &state, sizeof(state));
            (void)MsgReplyv(rcvid, EOK, reply_iov, 1);
        }
    }

    if (interlock_fd >= 0) {
        (void)close(interlock_fd);
    }
    (void)timer_delete(timer_id);
    (void)ConnectDetach(coid);
    (void)ChannelDestroy(chid);

    printf("QNX-MedSync RT loop completed %u ticks (max_jitter=%u ns, misses=%u, crc=0x%08X)\n",
           max_ticks, state.max_jitter_ns, state.deadline_misses, state.state_crc32);
    return 0;
}

int main(int argc, char **argv) {
    uint32_t scenario = (argc > 1) ? (uint32_t)atoi(argv[1]) : 0U;
    uint32_t ticks = (argc > 2) ? (uint32_t)atoi(argv[2]) : MEDSYNC_SCENARIO_TICKS;
    if (scenario >= (uint32_t)MEDSYNC_SCEN_COUNT) {
        scenario = 0U;
    }
    return medsync_qnx_rt_run(scenario, ticks);
}

#else

/* Portable host build note: QNX kernel runtime activates under __QNXNTO__ */
int medsync_qnx_rt_available(void) {
    return 0;
}

#endif /* __QNXNTO__ */
