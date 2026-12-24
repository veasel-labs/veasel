module main

import veb

const embedded_mobile_ui_html = $embed_file('static/mobile.html').to_string()

const mobile_pwa_manifest_json = '{
  "name": "Veasel Mobile Triage",
  "short_name": "Veasel",
  "description": "End-to-end encrypted mobile companion for Veasel triage and approvals.",
  "start_url": "/mobile",
  "scope": "/mobile",
  "display": "standalone",
  "orientation": "portrait-primary",
  "background_color": "#0d101d",
  "theme_color": "#0d101d",
  "icons": [
    {
      "src": "data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 192 192\'%3E%3Crect width=\'192\' height=\'192\' rx=\'40\' fill=\'%2314192b\' stroke=\'%23f5a623\' stroke-width=\'8\'/%3E%3Cpath d=\'M48 60l48 80 48-80h-24l-24 42-24-42z\' fill=\'%23f5a623\'/%3E%3Ccircle cx=\'96\' cy=\'52\' r=\'8\' fill=\'%2334d399\'/%3E%3C/svg%3E",
      "sizes": "192x192",
      "type": "image/svg+xml",
      "purpose": "any maskable"
    }
  ]
}'

const mobile_service_worker_js = "const CACHE_NAME = 'veasel-mobile-shell-v1';
const SHELL_URLS = ['/mobile', '/mobile/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('veasel-mobile-shell-') && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname !== '/mobile' && url.pathname !== '/mobile/manifest.webmanifest') return;

  event.respondWith(
    fetch(event.request)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(url.pathname, copy));
        }
        return res;
      })
      .catch(() => caches.match(url.pathname).then((cached) => cached || Response.error()))
  );
});
"

fn mobile_ui_html() string {
	return embedded_mobile_ui_html
}

fn mobile_manifest_json() string {
	return mobile_pwa_manifest_json
}

fn mobile_service_worker_script() string {
	return mobile_service_worker_js
}

@['/mobile/manifest.webmanifest'; get]
pub fn (app &App) mobile_manifest_route(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-cache') or {}
	ctx.res.header.set_custom('X-Content-Type-Options', 'nosniff') or {}
	ctx.res.header.set_custom('Referrer-Policy', 'no-referrer') or {}
	return ctx.send_response_to_client('application/manifest+json; charset=utf-8', mobile_manifest_json())
}

@['/mobile/sw.js'; get]
pub fn (app &App) mobile_service_worker_route(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-cache') or {}
	ctx.res.header.set_custom('X-Content-Type-Options', 'nosniff') or {}
	ctx.res.header.set_custom('Referrer-Policy', 'no-referrer') or {}
	ctx.res.header.set_custom('Service-Worker-Allowed', '/mobile') or {}
	return ctx.send_response_to_client('application/javascript; charset=utf-8', mobile_service_worker_script())
}
