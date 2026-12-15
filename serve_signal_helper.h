#ifndef VEASEL_SERVE_SIGNAL_HELPER_H
#define VEASEL_SERVE_SIGNAL_HELPER_H

#include <signal.h>

static volatile sig_atomic_t veasel_shutdown_requested = 0;

static void veasel_set_shutdown_signal(int sig) {
	veasel_shutdown_requested = (sig_atomic_t)(sig != 0 ? sig : 1);
}

static int veasel_get_shutdown_signal(void) {
	return (int)veasel_shutdown_requested;
}

static void veasel_reset_shutdown_signal(void) {
	veasel_shutdown_requested = 0;
}

#endif
