# QNX-MedSync — Dual-Target Build System (QNX Neutrino 8.0 aarch64le / x86_64 + Host C11)
#
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 Ngo Minh Tam

QCC          ?= qcc
SECPOLC      ?= secpolcompile
MKIFS        ?= mkifs
HOST_CC      ?= cc

CFLAGS_COMMON := -Iinclude -O2 -Wall -Wextra -Werror
CFLAGS_QNX    := $(CFLAGS_COMMON) -std=gnu99 -DMEDSYNC_USE_SECPOL
LDFLAGS_QNX   := -lsecpol

CORE_SRC      := src/medsync_control.c
QNX_RT_SRC    := src/medsync_qnx_rt.c
HOST_CLI_SRC  := src/medsync_host_cli.c
SECPOL_SRC    := policy/medsync_iec62304.secpol

.PHONY: all qnx-aarch64 qnx-x86_64 host-test clean

all: host-test

qnx-aarch64:
	@mkdir -p build/aarch64
	$(QCC) -Vgcc_ntoaarch64le $(CFLAGS_QNX) $(CORE_SRC) $(QNX_RT_SRC) -o build/aarch64/medsync_rt_loop $(LDFLAGS_QNX)
	$(QCC) -Vgcc_ntoaarch64le $(CFLAGS_COMMON) -std=c11 $(CORE_SRC) $(HOST_CLI_SRC) -o build/aarch64/medsync_host_cli
	$(SECPOLC) -i $(SECPOL_SRC) -o build/aarch64/medsync_iec62304.secpol.bin
	$(MKIFS) -v ifs/medsync_surgical_aarch64.build build/aarch64/medsync_aarch64.ifs

qnx-x86_64:
	@mkdir -p build/x86_64
	$(QCC) -Vgcc_ntox86_64 $(CFLAGS_QNX) $(CORE_SRC) $(QNX_RT_SRC) -o build/x86_64/medsync_rt_loop $(LDFLAGS_QNX)
	$(QCC) -Vgcc_ntox86_64 $(CFLAGS_COMMON) -std=c11 $(CORE_SRC) $(HOST_CLI_SRC) -o build/x86_64/medsync_host_cli
	$(SECPOLC) -i $(SECPOL_SRC) -o build/x86_64/medsync_iec62304.secpol.bin
	$(MKIFS) -v ifs/medsync_surgical_x86_64.build build/x86_64/medsync_x86_64.ifs

host-test:
	@mkdir -p build/host
	$(HOST_CC) $(CFLAGS_COMMON) -std=c11 $(CORE_SRC) $(HOST_CLI_SRC) -o build/host/medsync_host_cli
	./build/host/medsync_host_cli --ticks 320

clean:
	rm -rf build
