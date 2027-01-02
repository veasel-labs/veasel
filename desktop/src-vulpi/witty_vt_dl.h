#ifndef VEASEL_WITTY_VT_DL_H
#define VEASEL_WITTY_VT_DL_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#ifndef WIN32_LEAN_AND_MEAN
#define WIN32_LEAN_AND_MEAN
#endif
#include <windows.h>
#else
#include <dlfcn.h>
#endif

#if defined(__linux__) && !defined(VEASEL_SKIP_V_SYNC_TLS_SHIM)
#include <pthread.h>
/*
 * Weak compatibility shims for V-built libwitty-vt.so shared libraries that
 * reference V's internal TLS helpers without linking thread_helper.c directly.
 * Strong definitions from V's own sync module take precedence automatically.
 */
__attribute__((weak)) int v_sync_tls_create(void *storage) {
	return pthread_key_create((pthread_key_t *)storage, NULL);
}
__attribute__((weak)) int v_sync_tls_set(void *storage, void *value) {
	return pthread_setspecific(*(pthread_key_t *)storage, value);
}
#endif

typedef struct {
	int32_t tag;
	uint32_t pad;
	uint64_t words[8];
} VeaselWittySgrAttrRaw;

typedef struct VeaselWittySgrOut {
	int32_t kind;
	uint8_t a;
	uint8_t b;
	uint8_t c;
	uint8_t pad;
} VeaselWittySgrOut;

typedef int32_t (*veasel_witty_sgr_new_fn)(const void *, void **);
typedef void (*veasel_witty_sgr_free_fn)(void *);
typedef void (*veasel_witty_sgr_reset_fn)(void *);
typedef int32_t (*veasel_witty_sgr_set_params_fn)(void *, const uint16_t *, const char *, uint32_t);
typedef bool (*veasel_witty_sgr_next_fn)(void *, VeaselWittySgrAttrRaw *);

typedef int32_t (*veasel_witty_osc_new_fn)(const void *, void **);
typedef void (*veasel_witty_osc_free_fn)(void *);
typedef void (*veasel_witty_osc_reset_fn)(void *);
typedef void (*veasel_witty_osc_next_fn)(void *, uint8_t);
typedef void *(*veasel_witty_osc_end_fn)(void *, uint8_t);
typedef int32_t (*veasel_witty_osc_command_type_fn)(void *);
typedef bool (*veasel_witty_osc_command_data_fn)(void *, int32_t, void *);

typedef int32_t (*veasel_witty_key_event_new_fn)(const void *, void **);
typedef void (*veasel_witty_key_event_free_fn)(void *);
typedef void (*veasel_witty_key_event_set_action_fn)(void *, int32_t);
typedef void (*veasel_witty_key_event_set_key_fn)(void *, int32_t);
typedef void (*veasel_witty_key_event_set_mods_fn)(void *, uint16_t);
typedef void (*veasel_witty_key_event_set_consumed_mods_fn)(void *, uint16_t);
typedef void (*veasel_witty_key_event_set_composing_fn)(void *, bool);
typedef void (*veasel_witty_key_event_set_utf8_fn)(void *, const char *, uint32_t);
typedef void (*veasel_witty_key_event_set_unshifted_cp_fn)(void *, uint32_t);

typedef int32_t (*veasel_witty_key_encoder_new_fn)(const void *, void **);
typedef void (*veasel_witty_key_encoder_free_fn)(void *);
typedef void (*veasel_witty_key_encoder_setopt_fn)(void *, int32_t, const void *);
typedef int32_t (*veasel_witty_key_encoder_encode_fn)(void *, void *, uint8_t *, uint32_t, void *);

typedef bool (*veasel_witty_paste_is_safe_fn)(const char *, uint32_t);
typedef uint32_t (*veasel_witty_vt_abi_version_fn)(void);
typedef const char *(*veasel_witty_vt_version_string_fn)(void);

typedef struct VeaselWittyLib {
	void *handle;
	int sgr_has_reset_ul_slot;
	uint32_t abi_version;
	char version_str[64];
	int terminal_abi_available;

	veasel_witty_vt_abi_version_fn vt_abi_version;
	veasel_witty_vt_version_string_fn vt_version_string;

	veasel_witty_sgr_new_fn sgr_new;
	veasel_witty_sgr_free_fn sgr_free;
	veasel_witty_sgr_reset_fn sgr_reset;
	veasel_witty_sgr_set_params_fn sgr_set_params;
	veasel_witty_sgr_next_fn sgr_next;

	veasel_witty_osc_new_fn osc_new;
	veasel_witty_osc_free_fn osc_free;
	veasel_witty_osc_reset_fn osc_reset;
	veasel_witty_osc_next_fn osc_next;
	veasel_witty_osc_end_fn osc_end;
	veasel_witty_osc_command_type_fn osc_command_type;
	veasel_witty_osc_command_data_fn osc_command_data;

	veasel_witty_key_event_new_fn key_event_new;
	veasel_witty_key_event_free_fn key_event_free;
	veasel_witty_key_event_set_action_fn key_event_set_action;
	veasel_witty_key_event_set_key_fn key_event_set_key;
	veasel_witty_key_event_set_mods_fn key_event_set_mods;
	veasel_witty_key_event_set_consumed_mods_fn key_event_set_consumed_mods;
	veasel_witty_key_event_set_composing_fn key_event_set_composing;
	veasel_witty_key_event_set_utf8_fn key_event_set_utf8;
	veasel_witty_key_event_set_unshifted_cp_fn key_event_set_unshifted_cp;

	veasel_witty_key_encoder_new_fn key_encoder_new;
	veasel_witty_key_encoder_free_fn key_encoder_free;
	veasel_witty_key_encoder_setopt_fn key_encoder_setopt;
	veasel_witty_key_encoder_encode_fn key_encoder_encode;

	veasel_witty_paste_is_safe_fn paste_is_safe;
} VeaselWittyLib;

typedef struct VeaselWittyKeyCtx {
	void *encoder;
	void *event;
} VeaselWittyKeyCtx;

static void *veasel_witty_sym(void *handle, const char *name) {
#ifdef _WIN32
	return (void *)GetProcAddress((HMODULE)handle, name);
#else
	return dlsym(handle, name);
#endif
}

static void *veasel_witty_sym_fallback(void *handle, const char *primary, const char *fallback) {
	void *sym = veasel_witty_sym(handle, primary);
	if (sym || !fallback) {
		return sym;
	}
	return veasel_witty_sym(handle, fallback);
}

static void veasel_witty_dl_close_raw(void *handle) {
	if (!handle) {
		return;
	}
#ifdef _WIN32
	FreeLibrary((HMODULE)handle);
#else
	dlclose(handle);
#endif
}

static void veasel_witty_set_err(char *err_buf, int err_cap, const char *msg) {
	if (!err_buf || err_cap <= 0) {
		return;
	}
	if (!msg) {
		err_buf[0] = '\0';
		return;
	}
	size_t n = strlen(msg);
	if (n >= (size_t)err_cap) {
		n = (size_t)err_cap - 1;
	}
	memcpy(err_buf, msg, n);
	err_buf[n] = '\0';
}

static VeaselWittyLib *veasel_witty_dl_open(const char *path, char *err_buf, int err_cap) {
	veasel_witty_set_err(err_buf, err_cap, "");
	if (!path || path[0] == '\0') {
		veasel_witty_set_err(err_buf, err_cap, "empty library path");
		return NULL;
	}
#ifdef _WIN32
	void *handle = (void *)LoadLibraryA(path);
	if (!handle) {
		veasel_witty_set_err(err_buf, err_cap, "LoadLibraryA failed");
		return NULL;
	}
#else
	void *handle = dlopen(path, RTLD_NOW | RTLD_LOCAL);
	if (!handle) {
		const char *e = dlerror();
		veasel_witty_set_err(err_buf, err_cap, e ? e : "dlopen failed");
		return NULL;
	}
#endif

	VeaselWittyLib *lib = (VeaselWittyLib *)calloc(1, sizeof(VeaselWittyLib));
	if (!lib) {
		veasel_witty_dl_close_raw(handle);
		veasel_witty_set_err(err_buf, err_cap, "out of memory");
		return NULL;
	}
	lib->handle = handle;

	lib->sgr_new = (veasel_witty_sgr_new_fn)veasel_witty_sym_fallback(handle, "witty_sgr_new", "ghostty_sgr_new");
	lib->sgr_free = (veasel_witty_sgr_free_fn)veasel_witty_sym_fallback(handle, "witty_sgr_free", "ghostty_sgr_free");
	lib->sgr_reset = (veasel_witty_sgr_reset_fn)veasel_witty_sym_fallback(handle, "witty_sgr_reset", "ghostty_sgr_reset");
	lib->sgr_set_params = (veasel_witty_sgr_set_params_fn)veasel_witty_sym_fallback(handle, "witty_sgr_set_params", "ghostty_sgr_set_params");
	lib->sgr_next = (veasel_witty_sgr_next_fn)veasel_witty_sym_fallback(handle, "witty_sgr_next", "ghostty_sgr_next");

	lib->osc_new = (veasel_witty_osc_new_fn)veasel_witty_sym_fallback(handle, "witty_osc_new", "ghostty_osc_new");
	lib->osc_free = (veasel_witty_osc_free_fn)veasel_witty_sym_fallback(handle, "witty_osc_free", "ghostty_osc_free");
	lib->osc_reset = (veasel_witty_osc_reset_fn)veasel_witty_sym_fallback(handle, "witty_osc_reset", "ghostty_osc_reset");
	lib->osc_next = (veasel_witty_osc_next_fn)veasel_witty_sym_fallback(handle, "witty_osc_next", "ghostty_osc_next");
	lib->osc_end = (veasel_witty_osc_end_fn)veasel_witty_sym_fallback(handle, "witty_osc_end", "ghostty_osc_end");
	lib->osc_command_type = (veasel_witty_osc_command_type_fn)veasel_witty_sym_fallback(handle, "witty_osc_command_type", "ghostty_osc_command_type");
	lib->osc_command_data = (veasel_witty_osc_command_data_fn)veasel_witty_sym_fallback(handle, "witty_osc_command_data", "ghostty_osc_command_data");

	lib->key_event_new = (veasel_witty_key_event_new_fn)veasel_witty_sym_fallback(handle, "witty_key_event_new", "ghostty_key_event_new");
	lib->key_event_free = (veasel_witty_key_event_free_fn)veasel_witty_sym_fallback(handle, "witty_key_event_free", "ghostty_key_event_free");
	lib->key_event_set_action = (veasel_witty_key_event_set_action_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_action", "ghostty_key_event_set_action");
	lib->key_event_set_key = (veasel_witty_key_event_set_key_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_key", "ghostty_key_event_set_key");
	lib->key_event_set_mods = (veasel_witty_key_event_set_mods_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_mods", "ghostty_key_event_set_mods");
	lib->key_event_set_consumed_mods = (veasel_witty_key_event_set_consumed_mods_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_consumed_mods", "ghostty_key_event_set_consumed_mods");
	lib->key_event_set_composing = (veasel_witty_key_event_set_composing_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_composing", "ghostty_key_event_set_composing");
	lib->key_event_set_utf8 = (veasel_witty_key_event_set_utf8_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_utf8", "ghostty_key_event_set_utf8");
	lib->key_event_set_unshifted_cp = (veasel_witty_key_event_set_unshifted_cp_fn)veasel_witty_sym_fallback(handle, "witty_key_event_set_unshifted_codepoint", "ghostty_key_event_set_unshifted_codepoint");

	lib->key_encoder_new = (veasel_witty_key_encoder_new_fn)veasel_witty_sym_fallback(handle, "witty_key_encoder_new", "ghostty_key_encoder_new");
	lib->key_encoder_free = (veasel_witty_key_encoder_free_fn)veasel_witty_sym_fallback(handle, "witty_key_encoder_free", "ghostty_key_encoder_free");
	lib->key_encoder_setopt = (veasel_witty_key_encoder_setopt_fn)veasel_witty_sym_fallback(handle, "witty_key_encoder_setopt", "ghostty_key_encoder_setopt");
	lib->key_encoder_encode = (veasel_witty_key_encoder_encode_fn)veasel_witty_sym_fallback(handle, "witty_key_encoder_encode", "ghostty_key_encoder_encode");

	lib->paste_is_safe = (veasel_witty_paste_is_safe_fn)veasel_witty_sym_fallback(handle, "witty_paste_is_safe", "ghostty_paste_is_safe");

	if (!lib->sgr_new || !lib->sgr_free || !lib->sgr_reset || !lib->sgr_set_params || !lib->sgr_next ||
	    !lib->osc_new || !lib->osc_free || !lib->osc_reset || !lib->osc_next || !lib->osc_end ||
	    !lib->osc_command_type || !lib->osc_command_data ||
	    !lib->key_event_new || !lib->key_event_free || !lib->key_event_set_action || !lib->key_event_set_key ||
	    !lib->key_event_set_mods || !lib->key_event_set_consumed_mods || !lib->key_event_set_composing ||
	    !lib->key_event_set_utf8 || !lib->key_event_set_unshifted_cp ||
	    !lib->key_encoder_new || !lib->key_encoder_free || !lib->key_encoder_setopt || !lib->key_encoder_encode ||
	    !lib->paste_is_safe) {
		veasel_witty_dl_close_raw(handle);
		free(lib);
		veasel_witty_set_err(err_buf, err_cap, "missing required libwitty-vt symbols");
		return NULL;
	}

	/*
	 * Self-probe SGR parser to verify execution and auto-detect whether the
	 * loaded library uses Witty's compact tag enum (fg_8 == 24) or Ghostty's
	 * C header enum (fg_8 == 25 with explicit reset_underline at 8).
	 */
	void *probe_sgr = NULL;
	if (lib->sgr_new(NULL, &probe_sgr) != 0 || !probe_sgr) {
		veasel_witty_dl_close_raw(handle);
		free(lib);
		veasel_witty_set_err(err_buf, err_cap, "libwitty-vt SGR self-probe failed");
		return NULL;
	}
	uint16_t probe_params[1] = {31};
	VeaselWittySgrAttrRaw probe_attr;
	memset(&probe_attr, 0, sizeof(probe_attr));
	int probe_ok = 0;
	if (lib->sgr_set_params(probe_sgr, probe_params, NULL, 1) == 0 && lib->sgr_next(probe_sgr, &probe_attr)) {
		if (probe_attr.tag == 24) {
			lib->sgr_has_reset_ul_slot = 0;
			probe_ok = 1;
		} else if (probe_attr.tag == 25) {
			lib->sgr_has_reset_ul_slot = 1;
			probe_ok = 1;
		}
	}
	lib->sgr_free(probe_sgr);
	if (!probe_ok) {
		veasel_witty_dl_close_raw(handle);
		free(lib);
		veasel_witty_set_err(err_buf, err_cap, "libwitty-vt SGR ABI tag mismatch");
		return NULL;
	}

	/*
	 * Probe optional Witty C ABI v1.0.0 introspection and full terminal APIs.
	 */
	lib->vt_abi_version = (veasel_witty_vt_abi_version_fn)veasel_witty_sym_fallback(
	    handle, "witty_vt_abi_version", "ghostty_vt_abi_version");
	if (lib->vt_abi_version) {
		lib->abi_version = lib->vt_abi_version();
	}
	lib->vt_version_string = (veasel_witty_vt_version_string_fn)veasel_witty_sym(
	    handle, "witty_vt_version_string");
	if (lib->vt_version_string) {
		const char *ver = lib->vt_version_string();
		if (ver) {
			size_t n = strlen(ver);
			if (n >= sizeof(lib->version_str)) {
				n = sizeof(lib->version_str) - 1;
			}
			memcpy(lib->version_str, ver, n);
			lib->version_str[n] = '\0';
		}
	}
	if (veasel_witty_sym(handle, "witty_vt_terminal_new") &&
	    veasel_witty_sym(handle, "witty_vt_render_state_new") &&
	    veasel_witty_sym(handle, "witty_vt_formatter_new")) {
		lib->terminal_abi_available = 1;
	}

	return lib;
}

static void veasel_witty_dl_close(VeaselWittyLib *lib) {
	if (!lib) {
		return;
	}
	veasel_witty_dl_close_raw(lib->handle);
	free(lib);
}

static int veasel_witty_dl_sgr_has_reset_ul_slot(const VeaselWittyLib *lib) {
	return lib ? lib->sgr_has_reset_ul_slot : 0;
}

static uint32_t veasel_witty_dl_abi_version(const VeaselWittyLib *lib) {
	return lib ? lib->abi_version : 0;
}

static const char *veasel_witty_dl_version_string(const VeaselWittyLib *lib) {
	return lib ? lib->version_str : "";
}

static int veasel_witty_dl_terminal_abi_available(const VeaselWittyLib *lib) {
	return lib ? lib->terminal_abi_available : 0;
}

static void *veasel_witty_sgr_new(const VeaselWittyLib *lib) {
	if (!lib) {
		return NULL;
	}
	void *parser = NULL;
	if (lib->sgr_new(NULL, &parser) != 0) {
		return NULL;
	}
	return parser;
}

static void veasel_witty_sgr_free(const VeaselWittyLib *lib, void *parser) {
	if (lib && parser) {
		lib->sgr_free(parser);
	}
}

static int veasel_witty_sgr_parse(const VeaselWittyLib *lib, void *parser, const uint16_t *params,
                                  const char *seps, uint32_t len, VeaselWittySgrOut *out, int max_out) {
	if (!lib || !parser || !out || max_out <= 0) {
		return 0;
	}
	if (lib->sgr_set_params(parser, params, seps, len) != 0) {
		return 0;
	}
	int count = 0;
	VeaselWittySgrAttrRaw attr;
	while (count < max_out && lib->sgr_next(parser, &attr)) {
		const uint8_t *val = (const uint8_t *)&attr.words[0];
		int32_t tag = attr.tag;
		VeaselWittySgrOut item;
		item.kind = -1;
		item.a = 0;
		item.b = 0;
		item.c = 0;
		item.pad = 0;

		if (tag == 0) {
			item.kind = 0; /* unset */
		} else if (tag == 2) {
			item.kind = 1; /* bold */
		} else if (tag == 3) {
			item.kind = 2; /* reset_bold */
		} else if (tag == 4) {
			item.kind = 3; /* italic */
		} else if (tag == 5) {
			item.kind = 4; /* reset_italic */
		} else if (tag == 6) {
			item.kind = 5; /* faint */
		} else if (tag == 7) {
			item.kind = 6; /* underline */
			item.a = val[0];
		} else if (lib->sgr_has_reset_ul_slot && tag == 8) {
			item.kind = 27; /* reset_underline */
		} else if (tag >= 8) {
			int32_t adj = lib->sgr_has_reset_ul_slot ? (tag - 1) : tag;
			switch (adj) {
			case 11: item.kind = 7; break;  /* overline */
			case 12: item.kind = 8; break;  /* reset_overline */
			case 13: item.kind = 9; break;  /* blink */
			case 14: item.kind = 10; break; /* reset_blink */
			case 15: item.kind = 11; break; /* inverse */
			case 16: item.kind = 12; break; /* reset_inverse */
			case 17: item.kind = 13; break; /* invisible */
			case 18: item.kind = 14; break; /* reset_invisible */
			case 19: item.kind = 15; break; /* strikethrough */
			case 20: item.kind = 16; break; /* reset_strikethrough */
			case 21:
				item.kind = 17; /* direct_color_fg */
				item.a = val[0];
				item.b = val[1];
				item.c = val[2];
				break;
			case 22:
				item.kind = 18; /* direct_color_bg */
				item.a = val[0];
				item.b = val[1];
				item.c = val[2];
				break;
			case 23:
				item.kind = 19; /* bg_8 */
				item.a = val[0];
				break;
			case 24:
				item.kind = 20; /* fg_8 */
				item.a = val[0];
				break;
			case 25: item.kind = 21; break; /* reset_fg */
			case 26: item.kind = 22; break; /* reset_bg */
			case 27:
				item.kind = 23; /* bright_bg_8 */
				item.a = val[0];
				break;
			case 28:
				item.kind = 24; /* bright_fg_8 */
				item.a = val[0];
				break;
			case 29:
				item.kind = 25; /* bg_256 */
				item.a = val[0];
				break;
			case 30:
				item.kind = 26; /* fg_256 */
				item.a = val[0];
				break;
			default:
				break;
			}
		}

		if (item.kind >= 0) {
			out[count++] = item;
		}
	}
	return count;
}

static void *veasel_witty_osc_new(const VeaselWittyLib *lib) {
	if (!lib) {
		return NULL;
	}
	void *parser = NULL;
	if (lib->osc_new(NULL, &parser) != 0) {
		return NULL;
	}
	return parser;
}

static void veasel_witty_osc_free(const VeaselWittyLib *lib, void *parser) {
	if (lib && parser) {
		lib->osc_free(parser);
	}
}

static int32_t veasel_witty_osc_parse(const VeaselWittyLib *lib, void *parser, const uint8_t *data,
                                      uint32_t len, uint8_t terminator, char *title_buf,
                                      uint32_t title_cap, uint32_t *out_title_len) {
	if (out_title_len) {
		*out_title_len = 0;
	}
	if (!lib || !parser) {
		return 0;
	}
	lib->osc_reset(parser);
	for (uint32_t i = 0; i < len; i++) {
		lib->osc_next(parser, data[i]);
	}
	void *cmd = lib->osc_end(parser, terminator);
	if (!cmd) {
		return 0;
	}
	int32_t cmd_type = lib->osc_command_type(cmd);
	if (cmd_type == 1 && title_buf && title_cap > 1) {
		const char *title_ptr = NULL;
		if (lib->osc_command_data(cmd, 1, &title_ptr) && title_ptr) {
			size_t n = strlen(title_ptr);
			if (n >= (size_t)title_cap) {
				n = (size_t)title_cap - 1;
			}
			memcpy(title_buf, title_ptr, n);
			title_buf[n] = '\0';
			if (out_title_len) {
				*out_title_len = (uint32_t)n;
			}
		}
	}
	return cmd_type;
}

static VeaselWittyKeyCtx *veasel_witty_key_ctx_new(const VeaselWittyLib *lib) {
	if (!lib) {
		return NULL;
	}
	VeaselWittyKeyCtx *ctx = (VeaselWittyKeyCtx *)calloc(1, sizeof(VeaselWittyKeyCtx));
	if (!ctx) {
		return NULL;
	}
	if (lib->key_encoder_new(NULL, &ctx->encoder) != 0 || !ctx->encoder) {
		free(ctx);
		return NULL;
	}
	if (lib->key_event_new(NULL, &ctx->event) != 0 || !ctx->event) {
		lib->key_encoder_free(ctx->encoder);
		free(ctx);
		return NULL;
	}
	return ctx;
}

static void veasel_witty_key_ctx_free(const VeaselWittyLib *lib, VeaselWittyKeyCtx *ctx) {
	if (!ctx) {
		return;
	}
	if (lib) {
		if (ctx->event) {
			lib->key_event_free(ctx->event);
		}
		if (ctx->encoder) {
			lib->key_encoder_free(ctx->encoder);
		}
	}
	free(ctx);
}

static int32_t veasel_witty_key_encode(const VeaselWittyLib *lib, VeaselWittyKeyCtx *ctx,
                                       bool cursor_app, bool alt_esc_prefix,
                                       bool modify_other_keys, uint8_t kitty_flags,
                                       int32_t action, int32_t key_code, uint16_t mods,
                                       bool composing, const char *utf8, uint32_t utf8_len,
                                       uint32_t unshifted_cp, uint8_t *out_buf, uint32_t out_cap,
                                       uint32_t *out_written) {
	if (out_written) {
		*out_written = 0;
	}
	if (!lib || !ctx || !ctx->encoder || !ctx->event) {
		return -2;
	}
	lib->key_encoder_setopt(ctx->encoder, 0, &cursor_app);
	lib->key_encoder_setopt(ctx->encoder, 3, &alt_esc_prefix);
	lib->key_encoder_setopt(ctx->encoder, 4, &modify_other_keys);
	lib->key_encoder_setopt(ctx->encoder, 5, &kitty_flags);

	lib->key_event_set_action(ctx->event, action);
	lib->key_event_set_key(ctx->event, key_code);
	lib->key_event_set_mods(ctx->event, mods);
	lib->key_event_set_consumed_mods(ctx->event, 0);
	lib->key_event_set_composing(ctx->event, composing);
	lib->key_event_set_utf8(ctx->event, utf8_len > 0 ? utf8 : NULL, utf8_len);
	lib->key_event_set_unshifted_cp(ctx->event, unshifted_cp);

	uint64_t written64 = 0;
	int32_t rc = lib->key_encoder_encode(ctx->encoder, ctx->event, out_buf, out_cap, &written64);
	if (out_written) {
		*out_written = (uint32_t)written64;
	}
	return rc;
}

static bool veasel_witty_paste_is_safe(const VeaselWittyLib *lib, const char *data, uint32_t len) {
	if (!lib || !lib->paste_is_safe) {
		return true;
	}
	return lib->paste_is_safe(data, len);
}

#endif /* VEASEL_WITTY_VT_DL_H */
