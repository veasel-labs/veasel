module main

const embedded_mobile_ui_html = $embed_file('static/mobile.html').to_string()

fn mobile_ui_html() string {
	return embedded_mobile_ui_html
}
