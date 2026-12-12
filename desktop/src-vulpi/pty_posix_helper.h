#ifndef VEASEL_PTY_POSIX_HELPER_H
#define VEASEL_PTY_POSIX_HELPER_H

#ifndef _WIN32
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/wait.h>
#include <termios.h>
#include <unistd.h>

static int veasel_pty_spawn(const char* cmd, char* const argv[], const char* cwd, int cols, int rows, int* out_master, int* out_pid) {
    if (!cmd || !out_master || !out_pid) return -1;
    int master = posix_openpt(O_RDWR | O_NOCTTY);
    if (master < 0) return -2;

#ifdef FD_CLOEXEC
    fcntl(master, F_SETFD, FD_CLOEXEC);
#endif

    if (grantpt(master) != 0 || unlockpt(master) != 0) {
        close(master);
        return -3;
    }

    const char* pts = ptsname(master);
    if (!pts) {
        close(master);
        return -4;
    }
    char slave_name[256];
    size_t pts_len = strlen(pts);
    if (pts_len == 0 || pts_len >= sizeof(slave_name)) {
        close(master);
        return -4;
    }
    memcpy(slave_name, pts, pts_len + 1);

    struct winsize ws;
    memset(&ws, 0, sizeof(ws));
    ws.ws_col = (unsigned short)(cols > 0 ? cols : 120);
    ws.ws_row = (unsigned short)(rows > 0 ? rows : 30);
    ioctl(master, TIOCSWINSZ, &ws);

    pid_t pid = fork();
    if (pid < 0) {
        close(master);
        return -5;
    }

    if (pid == 0) {
        close(master);
        setsid();
        int slave = open(slave_name, O_RDWR);
        if (slave < 0) {
            _exit(126);
        }
#ifdef TIOCSCTTY
        ioctl(slave, TIOCSCTTY, 0);
#endif
        ioctl(slave, TIOCSWINSZ, &ws);

        dup2(slave, STDIN_FILENO);
        dup2(slave, STDOUT_FILENO);
        dup2(slave, STDERR_FILENO);
        if (slave > STDERR_FILENO) {
            close(slave);
        }

        setenv("TERM", "xterm-256color", 1);
        if (cwd && cwd[0] != '\0') {
            if (chdir(cwd) != 0) {
                _exit(126);
            }
        }
        execvp(cmd, argv);
        _exit(127);
    }

    *out_master = master;
    *out_pid = (int)pid;
    return 0;
}

static int veasel_pty_resize(int master_fd, int cols, int rows) {
    if (master_fd < 0) return -1;
    struct winsize ws;
    memset(&ws, 0, sizeof(ws));
    ws.ws_col = (unsigned short)(cols > 0 ? cols : 120);
    ws.ws_row = (unsigned short)(rows > 0 ? rows : 30);
    return ioctl(master_fd, TIOCSWINSZ, &ws) == 0 ? 0 : -1;
}

static int veasel_pty_read(int master_fd, void* buf, int cap) {
    if (master_fd < 0 || !buf || cap <= 0) return -1;
    for (;;) {
        ssize_t n = read(master_fd, buf, (size_t)cap);
        if (n < 0 && errno == EINTR) continue;
        return (int)n;
    }
}

static int veasel_pty_write(int master_fd, const void* buf, int len) {
    if (master_fd < 0 || (!buf && len > 0)) return -1;
    const char* p = (const char*)buf;
    int left = len;
    while (left > 0) {
        ssize_t n = write(master_fd, p, (size_t)left);
        if (n < 0) {
            if (errno == EINTR) continue;
            return -1;
        }
        p += n;
        left -= (int)n;
    }
    return 0;
}

static int veasel_pty_wait(int pid) {
    if (pid <= 0) return -1;
    int status = 0;
    for (;;) {
        pid_t rc = waitpid((pid_t)pid, &status, 0);
        if (rc < 0 && errno == EINTR) continue;
        if (rc <= 0) return -1;
        if (WIFEXITED(status)) return WEXITSTATUS(status);
        if (WIFSIGNALED(status)) return 128 + WTERMSIG(status);
        return -1;
    }
}

static int veasel_pty_signal(int pid, int sig) {
    if (pid <= 0) return -1;
    if (kill((pid_t)(-pid), sig) == 0) return 0;
    return kill((pid_t)pid, sig) == 0 ? 0 : -1;
}

static void veasel_pty_close_fd(int fd) {
    if (fd >= 0) close(fd);
}
#endif /* !_WIN32 */

#endif /* VEASEL_PTY_POSIX_HELPER_H */
