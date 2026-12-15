module main

import os

#insert "serve_signal_helper.h"

fn C.veasel_set_shutdown_signal(sig int)
fn C.veasel_get_shutdown_signal() int
fn C.veasel_reset_shutdown_signal()

fn veasel_shutdown_signal_handler(sig os.Signal) {
	C.veasel_set_shutdown_signal(int(sig))
}
