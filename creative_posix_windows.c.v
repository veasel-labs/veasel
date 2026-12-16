module main

fn available_disk_bytes(dir_path string) !u64 {
	_ = dir_path
	return u64(10) * 1024 * 1024 * 1024
}

fn kill_process_group(pgid int, sig int) bool {
	_ = pgid
	_ = sig
	return false
}
