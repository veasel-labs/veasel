module main

#include <sys/statvfs.h>
#include <signal.h>
#include <unistd.h>

struct C.statvfs {
	f_bsize   u64
	f_frsize  u64
	f_blocks  u64
	f_bfree   u64
	f_bavail  u64
	f_files   u64
	f_ffree   u64
	f_favail  u64
	f_fsid    u64
	f_flag    u64
	f_namemax u64
}

fn C.statvfs(path &char, buf &C.statvfs) int
fn C.getpgid(pid i32) i32
fn C.setpgid(pid i32, pgid i32) int

fn available_disk_bytes(dir_path string) !u64 {
	mut st := C.statvfs{}
	if C.statvfs(&char(dir_path.str), &st) != 0 {
		return error('unable to inspect available disk space for ${dir_path}')
	}
	block_size := if st.f_frsize > 0 { st.f_frsize } else { st.f_bsize }
	return st.f_bavail * block_size
}

fn kill_process_group(pgid int, sig int) bool {
	if pgid <= 0 {
		return false
	}
	return C.kill(i32(-pgid), i32(sig)) == 0
}
