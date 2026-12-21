module main

import os
import vulpi.bundler

fn arg_value(args []string, flag string, fallback string) string {
	for i in 0 .. args.len {
		if args[i] == flag && i + 1 < args.len {
			return args[i + 1]
		}
		if args[i].starts_with('${flag}=') {
			return args[i].all_after('=')
		}
	}
	return fallback
}

fn ensure_exec_bit(path string) {
	$if !windows {
		if os.is_file(path) {
			os.chmod(path, 0o755) or {}
		}
	}
}

fn main() {
	args := os.args[1..]
	if args.len == 0 || '--help' in args {
		println('Usage: package_vulpi_bundler.v --project-dir <dir> --version <ver> --format <deb|appimage|dmg|nsis> [--arch <arch>] [--binary <rel>] [--out-dir <rel>] [--stage-only]')
		return
	}
	stage_only := '--stage-only' in args
	project_dir := os.abs_path(arg_value(args, '--project-dir', os.getwd()))
	version := arg_value(args, '--version', '1.47.5')
	format := arg_value(args, '--format', 'deb')
	binary := arg_value(args, '--binary', $if windows {
		'target/release/veasel-desktop.exe'
	} $else {
		'target/release/veasel-desktop'
	})
	out_dir := os.join_path(project_dir, arg_value(args, '--out-dir', 'release'))
	stage_root := os.join_path(project_dir, 'target', 'package')
	default_arch := $if macos {
		'arm64'
	} $else {
		'x86_64'
	}
	arch := arg_value(args, '--arch', default_arch)
	pkg_arch := if arch == 'arm64' || arch == 'aarch64' { 'arm64' } else { 'amd64' }

	icon_rel := if os.is_file(os.join_path(project_dir, 'build', 'icon.png')) {
		'build/icon.png'
	} else {
		''
	}
	resources_rel := if os.is_dir(os.join_path(project_dir, 'resources')) {
		'resources'
	} else {
		''
	}
	wv2_loader := if os.is_file(os.join_path(project_dir, 'target', 'release', 'WebView2Loader.dll')) {
		'target/release/WebView2Loader.dll'
	} else {
		''
	}

	cfg := bundler.PackageConfig{
		name:              'veasel-desktop'
		version:           version
		binary:            binary
		icon:              icon_rel
		description:       'Open-source agentic platform (Focus, Code IDE, World & Studios)'
		webview2_loader:   wv2_loader
		architecture:      pkg_arch
		maintainer:        'ulises-jeremias <https://github.com/veasel-labs/veasel>'
		bundle_id:         'com.veasel.desktop'
		app_category:      'Development'
		emit_dpi_manifest: $if windows { true } $else { false }
		license:           'MIT'
		homepage:          'https://github.com/veasel-labs/veasel'
		resources_dir:     resources_rel
	}
	cfg.validate() or {
		eprintln('invalid package config: ${err.msg()}')
		exit(1)
	}
	os.mkdir_all(out_dir) or { panic(err) }
	os.mkdir_all(stage_root) or { panic(err) }

	match format {
		'deb' {
			deb_stage := os.join_path(stage_root, 'deb-stage')
			if os.exists(deb_stage) {
				os.rmdir_all(deb_stage) or {}
			}
			cfg.materialize_deb_staging(project_dir, deb_stage) or {
				eprintln('deb staging failed: ${err.msg()}')
				exit(1)
			}
			// Polish the Linux launcher entry so desktop environments display
			// "Veasel Desktop" with proper categories, keywords, and WM class.
			desktop_entry_path := os.join_path(deb_stage, 'usr', 'share', 'applications', 'veasel-desktop.desktop')
			os.mkdir_all(os.dir(desktop_entry_path)) or { panic(err) }
			os.write_file(desktop_entry_path, '[Desktop Entry]\nType=Application\nVersion=1.0\nName=Veasel Desktop\nGenericName=Open-Source Agentic Platform\nComment=Open-source agentic platform (Focus, Code IDE, World & Studios)\nExec=veasel-desktop %U\nIcon=veasel-desktop\nTerminal=false\nCategories=Development;IDE;\nKeywords=veasel;ai;agent;coding;ide;world;studio;\nStartupWMClass=veasel-desktop\n') or {
				panic(err)
			}
			// `materialize_deb_staging` intentionally omits `resources_dir` and maintainer scripts
			// (unlike private `write_deb_extras`); stage `resources/` into `usr/share/veasel-desktop/dist`
			// so the bundled backend + catalog are packaged inside the `.deb`.
			if resources_rel != '' {
				deb_dist := os.join_path(deb_stage, 'usr', 'share', 'veasel-desktop', 'dist')
				os.mkdir_all(deb_dist) or { panic(err) }
				os.cp_all(os.join_path(project_dir, resources_rel), deb_dist, true) or {
					eprintln('deb resources copy failed: ${err.msg()}')
					exit(1)
				}
			}
			debian_dir := os.join_path(deb_stage, 'DEBIAN')
			postinst_path := os.join_path(debian_dir, 'postinst')
			prerm_path := os.join_path(debian_dir, 'prerm')
			os.write_file(postinst_path, cfg.deb_postinst_script()) or { panic(err) }
			os.write_file(prerm_path, cfg.deb_prerm_script()) or { panic(err) }
			ensure_exec_bit(postinst_path)
			ensure_exec_bit(prerm_path)
			ensure_exec_bit(os.join_path(deb_stage, 'usr', 'share', 'veasel-desktop', 'dist',
				'bin', 'veasel'))
			if stage_only {
				println(deb_stage)
				return
			}
			dpkg_deb := os.find_abs_path_of_executable('dpkg-deb') or {
				eprintln('dpkg-deb not found on PATH')
				exit(1)
			}
			out_deb := os.join_path(out_dir, 'veasel-desktop-${version}-linux-${arch}.deb')
			if os.exists(out_deb) {
				os.rm(out_deb) or {}
			}
			res := os.exec([dpkg_deb, '--root-owner-group', '--build', deb_stage, out_deb])
			if res.exit_code != 0 {
				eprintln('dpkg-deb failed: ${res.output}')
				exit(1)
			}
			println(out_deb)
		}
		'appimage' {
			appdir := os.join_path(stage_root, 'AppDir')
			if os.exists(appdir) {
				os.rmdir_all(appdir) or {}
			}
			cfg.materialize_appdir(project_dir, appdir) or {
				eprintln('appdir staging failed: ${err.msg()}')
				exit(1)
			}
			ensure_exec_bit(os.join_path(appdir, 'usr', 'share', 'veasel-desktop', 'dist', 'bin',
				'veasel'))
			if stage_only {
				println(appdir)
				return
			}
			if os.getenv('ARCH') == '' {
				appimage_arch := if pkg_arch == 'arm64' { 'aarch64' } else { 'x86_64' }
				os.setenv('ARCH', appimage_arch, false)
			}
			tool := os.find_abs_path_of_executable('appimagetool') or {
				eprintln('appimagetool not found on PATH')
				exit(1)
			}
			out_img := os.join_path(out_dir, 'veasel-desktop-${version}-linux-${arch}.AppImage')
			if os.exists(out_img) {
				os.rm(out_img) or {}
			}
			res := os.exec([tool, '--no-appstream', appdir, out_img])
			if res.exit_code != 0 {
				eprintln('appimagetool failed: ${res.output}')
				exit(1)
			}
			ensure_exec_bit(out_img)
			println(out_img)
		}
		'dmg' {
			dmg_stage := os.join_path(stage_root, 'dmg-stage')
			if os.exists(dmg_stage) {
				os.rmdir_all(dmg_stage) or {}
			}
			cfg.materialize_macos_bundle(project_dir, dmg_stage) or {
				eprintln('macOS bundle staging failed: ${err.msg()}')
				exit(1)
			}
			app_name := 'Veasel-desktop.app'
			app_path := if os.is_dir(os.join_path(dmg_stage, app_name)) {
				os.join_path(dmg_stage, app_name)
			} else {
				entries := os.ls(dmg_stage) or { []string{} }
				mut found := ''
				for e in entries {
					if e.ends_with('.app') {
						found = os.join_path(dmg_stage, e)
						break
					}
				}
				found
			}
			ensure_exec_bit(os.join_path(app_path, 'Contents', 'Resources', 'dist', 'bin',
				'veasel'))
			if stage_only {
				println(dmg_stage)
				return
			}
			hdiutil := os.find_abs_path_of_executable('hdiutil') or {
				eprintln('hdiutil not found on PATH')
				exit(1)
			}
			out_dmg := os.join_path(out_dir, 'veasel-desktop-${version}-mac-${arch}.dmg')
			if os.exists(out_dmg) {
				os.rm(out_dmg) or {}
			}
			res := os.exec([hdiutil, 'create', '-volname', 'Veasel', '-srcfolder', dmg_stage, '-ov',
				'-format', 'UDZO', out_dmg])
			if res.exit_code != 0 {
				eprintln('hdiutil failed: ${res.output}')
				exit(1)
			}
			println(out_dmg)
		}
		'nsis' {
			nsis_stage := os.join_path(stage_root, 'nsis-stage')
			if os.exists(nsis_stage) {
				os.rmdir_all(nsis_stage) or {}
			}
			cfg.materialize_windows_bundle(project_dir, nsis_stage) or {
				eprintln('windows bundle staging failed: ${err.msg()}')
				exit(1)
			}
			win_arch := if arch == 'x86_64' { 'x64' } else { arch }
			out_exe := os.join_path(out_dir, 'veasel-desktop-${version}-win-${win_arch}.exe')
			if os.exists(out_exe) {
				os.rm(out_exe) or {}
			}
			mut script := cfg.windows_nsis_script(out_exe) or {
				eprintln('nsis script failed: ${err.msg()}')
				exit(1)
			}
			// Ensure bundled resources directory (including resources/dist/bin/veasel.exe) is installed & removed cleanly.
			if os.is_dir(os.join_path(nsis_stage, 'resources')) {
				script = script.replace('  WriteUninstaller "\$INSTDIR\\Uninstall.exe"',
					'  File /r "resources"\n  WriteUninstaller "\$INSTDIR\\Uninstall.exe"')
				script = script.replace('  Delete "\$INSTDIR\\Uninstall.exe"',
					'  RMDir /r "\$INSTDIR\\resources"\n  Delete "\$INSTDIR\\Uninstall.exe"')
			}
			nsi_path := os.join_path(nsis_stage, 'installer.nsi')
			os.write_file(nsi_path, script) or { panic(err) }
			if stage_only {
				println(nsis_stage)
				return
			}
			makensis := os.find_abs_path_of_executable('makensis') or {
				eprintln('makensis not found on PATH')
				exit(1)
			}
			res := os.exec([makensis, nsi_path])
			if res.exit_code != 0 {
				eprintln('makensis failed: ${res.output}')
				exit(1)
			}
			println(out_exe)
		}
		else {
			eprintln('unsupported format: ${format}')
			exit(1)
		}
	}
}
