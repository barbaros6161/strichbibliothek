import { defineConfig, type Plugin } from 'vite';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { createHash } from 'node:crypto';

/**
 * Erzeugt beim Build einen Service Worker (sw.js), der alle Build-Dateien
 * vorab cached. Damit läuft die App nach dem ersten Laden komplett offline.
 */
function serviceWorker(): Plugin {
  let publicDir = '';
  return {
    name: 'strichbibliothek-sw',
    apply: 'build',
    configResolved(cfg) {
      publicDir = cfg.publicDir;
    },
    generateBundle(_opts, bundle) {
      const files = new Set<string>(Object.keys(bundle).filter((f) => !f.endsWith('.map')));
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.add(relative(publicDir, full).split('\\').join('/'));
        }
      };
      try {
        walk(publicDir);
      } catch {
        /* kein public-Ordner */
      }
      files.delete('sw.js');
      const list = ['./', ...[...files].sort().map((f) => './' + f)];
      const version = createHash('sha1').update(list.join('|')).digest('hex').slice(0, 10);
      const source = `// automatisch erzeugt – nicht bearbeiten
const CACHE = 'strichbibliothek-${version}';
const PRECACHE = ${JSON.stringify(list)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('strichbibliothek-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // Seite: erst Netz (für Updates), offline aus dem Cache
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put('./', copy));
          return res;
        })
        .catch(() => caches.match('./', { ignoreSearch: true }).then((r) => r || caches.match('./index.html')))
    );
    return;
  }
  // Assets haben Hash-Namen: Cache zuerst
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
    )
  );
});
`;
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // relative Pfade: funktioniert auf GitHub Pages (Unterordner) und lokal
  base: './',
  plugins: [serviceWorker()],
  build: {
    target: ['es2020', 'safari15'],
    chunkSizeWarningLimit: 2500,
  },
  server: {
    port: 5173,
  },
});
