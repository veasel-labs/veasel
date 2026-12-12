#ifndef VEASEL_PTY_WINDOWS_HELPER_H
#define VEASEL_PTY_WINDOWS_HELPER_H

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#include <stdlib.h>
#include <string.h>

#ifndef PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE
#define PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE 0x00020016
#endif

typedef HANDLE VeaselHPCON;
typedef HRESULT (WINAPI *PFN_CreatePseudoConsole)(COORD size, HANDLE hInput, HANDLE hOutput, DWORD dwFlags, VeaselHPCON* phPC);
typedef HRESULT (WINAPI *PFN_ResizePseudoConsole)(VeaselHPCON hPC, COORD size);
typedef VOID (WINAPI *PFN_ClosePseudoConsole)(VeaselHPCON hPC);

typedef struct VeaselWinPty {
    VeaselHPCON hpc;
    HANDLE h_process;
    HANDLE h_in_write;
    HANDLE h_out_read;
    PFN_ResizePseudoConsole pfn_resize;
    PFN_ClosePseudoConsole pfn_close;
} VeaselWinPty;

static int veasel_win_utf8_to_wide(const char* src, LPWSTR* out_wide) {
    if (!src) {
        *out_wide = NULL;
        return 0;
    }
    int needed = MultiByteToWideChar(CP_UTF8, 0, src, -1, NULL, 0);
    if (needed <= 0) return -1;
    LPWSTR buf = (LPWSTR)calloc((size_t)needed, sizeof(WCHAR));
    if (!buf) return -1;
    if (MultiByteToWideChar(CP_UTF8, 0, src, -1, buf, needed) <= 0) {
        free(buf);
        return -1;
    }
    *out_wide = buf;
    return 0;
}

static VeaselWinPty* veasel_win_pty_spawn(const char* cmdline, const char* cwd, int cols, int rows) {
    if (!cmdline) return NULL;
    HMODULE k32 = GetModuleHandleW(L"kernel32.dll");
    if (!k32) return NULL;
    PFN_CreatePseudoConsole p_create = (PFN_CreatePseudoConsole)(void*)GetProcAddress(k32, "CreatePseudoConsole");
    PFN_ResizePseudoConsole p_resize = (PFN_ResizePseudoConsole)(void*)GetProcAddress(k32, "ResizePseudoConsole");
    PFN_ClosePseudoConsole p_close = (PFN_ClosePseudoConsole)(void*)GetProcAddress(k32, "ClosePseudoConsole");
    if (!p_create || !p_resize || !p_close) return NULL;

    HANDLE in_read = NULL, in_write = NULL, out_read = NULL, out_write = NULL;
    if (!CreatePipe(&in_read, &in_write, NULL, 0)) return NULL;
    if (!CreatePipe(&out_read, &out_write, NULL, 0)) {
        CloseHandle(in_read);
        CloseHandle(in_write);
        return NULL;
    }

    COORD size;
    size.X = (SHORT)(cols > 0 ? cols : 120);
    size.Y = (SHORT)(rows > 0 ? rows : 30);
    VeaselHPCON hpc = NULL;
    if (FAILED(p_create(size, in_read, out_write, 0, &hpc))) {
        CloseHandle(in_read);
        CloseHandle(in_write);
        CloseHandle(out_read);
        CloseHandle(out_write);
        return NULL;
    }

    CloseHandle(in_read);
    CloseHandle(out_write);

    SIZE_T attr_size = 0;
    InitializeProcThreadAttributeList(NULL, 1, 0, &attr_size);
    LPPROC_THREAD_ATTRIBUTE_LIST attr_list = (LPPROC_THREAD_ATTRIBUTE_LIST)calloc(1, attr_size);
    if (!attr_list || !InitializeProcThreadAttributeList(attr_list, 1, 0, &attr_size)) {
        if (attr_list) free(attr_list);
        p_close(hpc);
        CloseHandle(in_write);
        CloseHandle(out_read);
        return NULL;
    }
    if (!UpdateProcThreadAttribute(attr_list, 0, PROC_THREAD_ATTRIBUTE_PSEUDOCONSOLE, hpc, sizeof(hpc), NULL, NULL)) {
        DeleteProcThreadAttributeList(attr_list);
        free(attr_list);
        p_close(hpc);
        CloseHandle(in_write);
        CloseHandle(out_read);
        return NULL;
    }

    LPWSTR w_cmd = NULL;
    LPWSTR w_cwd = NULL;
    if (veasel_win_utf8_to_wide(cmdline, &w_cmd) != 0 || (cwd && cwd[0] != '\0' && veasel_win_utf8_to_wide(cwd, &w_cwd) != 0)) {
        if (w_cmd) free(w_cmd);
        if (w_cwd) free(w_cwd);
        DeleteProcThreadAttributeList(attr_list);
        free(attr_list);
        p_close(hpc);
        CloseHandle(in_write);
        CloseHandle(out_read);
        return NULL;
    }

    STARTUPINFOEXW si;
    memset(&si, 0, sizeof(si));
    si.StartupInfo.cb = sizeof(si);
    si.lpAttributeList = attr_list;

    PROCESS_INFORMATION pi;
    memset(&pi, 0, sizeof(pi));
    SetEnvironmentVariableW(L"TERM", L"xterm-256color");

    BOOL ok = CreateProcessW(
        NULL,
        w_cmd,
        NULL,
        NULL,
        FALSE,
        EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT,
        NULL,
        w_cwd,
        &si.StartupInfo,
        &pi
    );

    free(w_cmd);
    if (w_cwd) free(w_cwd);
    DeleteProcThreadAttributeList(attr_list);
    free(attr_list);

    if (!ok) {
        p_close(hpc);
        CloseHandle(in_write);
        CloseHandle(out_read);
        return NULL;
    }

    CloseHandle(pi.hThread);
    VeaselWinPty* ctx = (VeaselWinPty*)calloc(1, sizeof(VeaselWinPty));
    if (!ctx) {
        TerminateProcess(pi.hProcess, 1);
        CloseHandle(pi.hProcess);
        p_close(hpc);
        CloseHandle(in_write);
        CloseHandle(out_read);
        return NULL;
    }
    ctx->hpc = hpc;
    ctx->h_process = pi.hProcess;
    ctx->h_in_write = in_write;
    ctx->h_out_read = out_read;
    ctx->pfn_resize = p_resize;
    ctx->pfn_close = p_close;
    return ctx;
}

static int veasel_win_pty_read(VeaselWinPty* ctx, void* buf, int cap) {
    if (!ctx || !ctx->h_out_read || !buf || cap <= 0) return -1;
    DWORD read_bytes = 0;
    if (!ReadFile(ctx->h_out_read, buf, (DWORD)cap, &read_bytes, NULL)) {
        return -1;
    }
    return (int)read_bytes;
}

static int veasel_win_pty_write(VeaselWinPty* ctx, const void* buf, int len) {
    if (!ctx || !ctx->h_in_write) return -1;
    DWORD written = 0;
    const char* p = (const char*)buf;
    int left = len;
    while (left > 0) {
        if (!WriteFile(ctx->h_in_write, p, (DWORD)left, &written, NULL)) return -1;
        p += written;
        left -= (int)written;
    }
    return 0;
}

static int veasel_win_pty_resize(VeaselWinPty* ctx, int cols, int rows) {
    if (!ctx || !ctx->hpc || !ctx->pfn_resize) return -1;
    COORD size;
    size.X = (SHORT)(cols > 0 ? cols : 120);
    size.Y = (SHORT)(rows > 0 ? rows : 30);
    return SUCCEEDED(ctx->pfn_resize(ctx->hpc, size)) ? 0 : -1;
}

static int veasel_win_pty_wait(VeaselWinPty* ctx) {
    if (!ctx || !ctx->h_process) return -1;
    WaitForSingleObject(ctx->h_process, INFINITE);
    DWORD code = 0;
    if (!GetExitCodeProcess(ctx->h_process, &code)) return -1;
    return (int)code;
}

static int veasel_win_pty_kill(VeaselWinPty* ctx) {
    if (!ctx || !ctx->h_process) return -1;
    return TerminateProcess(ctx->h_process, 1) ? 0 : -1;
}

static void veasel_win_pty_close(VeaselWinPty* ctx) {
    if (!ctx) return;
    if (ctx->hpc && ctx->pfn_close) {
        ctx->pfn_close(ctx->hpc);
        ctx->hpc = NULL;
    }
    if (ctx->h_in_write) {
        CloseHandle(ctx->h_in_write);
        ctx->h_in_write = NULL;
    }
    if (ctx->h_out_read) {
        CloseHandle(ctx->h_out_read);
        ctx->h_out_read = NULL;
    }
    if (ctx->h_process) {
        CloseHandle(ctx->h_process);
        ctx->h_process = NULL;
    }
    free(ctx);
}
#endif /* _WIN32 */

#endif /* VEASEL_PTY_WINDOWS_HELPER_H */
