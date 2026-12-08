import './styles.css';
import { store } from './core/store';
import { CaptureView } from './capture/captureView';
import { GalleryView } from './capture/galleryView';
import { PaperView } from './paper/paperView';
import { WriteView } from './write/writeView';
import { LibraryView } from './library/libraryView';
import { h, toast } from './ui/dom';

type Route = 'aufnahme' | 'galerie' | 'papier' | 'schreiben' | 'bibliothek';

interface View {
  el: HTMLElement;
  show(): void;
  hide(): void;
  onKey?(e: KeyboardEvent): boolean;
}

const TABS: { route: Route; label: string; icon: string }[] = [
  { route: 'aufnahme', label: 'Aufnahme', icon: '✎' },
  { route: 'galerie', label: 'Galerie', icon: '▦' },
  { route: 'papier', label: 'Papier', icon: '▤' },
  { route: 'schreiben', label: 'Schreiben', icon: '¶' },
  { route: 'bibliothek', label: 'Bibliothek', icon: '⇅' },
];

async function main(): Promise<void> {
  const app = document.getElementById('app')!;
  try {
    await store.init();
  } catch (e) {
    app.append(
      h(
        'div',
        { class: 'fatal' },
        h('h1', null, 'Speicher nicht verfügbar'),
        h('p', null, 'IndexedDB konnte nicht geöffnet werden. Im privaten Modus oder bei voller Festplatte funktioniert die App nicht.'),
        h('pre', null, String((e as Error)?.message ?? e))
      )
    );
    return;
  }

  const go = (r: Route) => {
    if (location.hash !== '#' + r) location.hash = r;
    else route();
  };
  const record = (key: string) => {
    capture.focusKey(key);
    go('aufnahme');
  };

  const capture = new CaptureView();
  const views: Record<Route, View> = {
    aufnahme: capture,
    galerie: new GalleryView(record),
    papier: new PaperView(),
    schreiben: new WriteView(record),
    bibliothek: new LibraryView(),
  };

  const backupDot = h('span', { class: 'nav-dot', hidden: true, 'aria-label': 'Backup empfohlen' });
  const navButtons = TABS.map((t) =>
    h(
      'a',
      { href: '#' + t.route, class: 'nav-link', dataset: { route: t.route } },
      h('span', { class: 'nav-icon', 'aria-hidden': 'true' }, t.icon),
      h('span', { class: 'nav-label' }, t.label),
      t.route === 'bibliothek' ? backupDot : null
    )
  );
  const main = h('main', { class: 'main' }, Object.values(views).map((v) => v.el));
  app.append(
    h(
      'header',
      { class: 'topbar' },
      h('div', { class: 'brand' }, h('span', { class: 'brand-mark', 'aria-hidden': 'true' }, 'a'), h('span', null, 'Strichbibliothek')),
      h('nav', { class: 'nav', 'aria-label': 'Bereiche' }, navButtons)
    ),
    main
  );

  let current: Route | null = null;
  function route(): void {
    const r = (location.hash.slice(1) as Route) || 'aufnahme';
    const next: Route = r in views ? r : 'aufnahme';
    if (current === next) return;
    if (current) views[current].hide();
    for (const [k, v] of Object.entries(views)) v.el.hidden = k !== next;
    navButtons.forEach((b) => {
      const on = b.dataset.route === next;
      b.classList.toggle('active', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    current = next;
    views[next].show();
    window.scrollTo({ top: 0 });
  }
  window.addEventListener('hashchange', route);
  route();

  // Tastenkürzel (Laptop)
  document.addEventListener('keydown', (e) => {
    if (!current) return;
    const t = e.target as HTMLElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if (document.querySelector('dialog[open]')) return;
    if (views[current].onKey?.(e)) e.preventDefault();
  });

  // Backup-Erinnerung
  const updateDot = () => {
    const s = store.settings;
    const stale = s.changedSinceBackup && store.glyphCount > 0 && Date.now() - s.lastBackupAt > 7 * 86400000;
    backupDot.hidden = !stale;
  };
  store.on('settings', updateDot);
  store.on('glyphs', updateDot);
  updateDot();

  const pending = sessionStorage.getItem('strichbib-toast');
  if (pending) {
    sessionStorage.removeItem('strichbib-toast');
    toast(pending);
  }

  // Speicher möglichst dauerhaft machen (wirkt v. a. als installierte App)
  if (window.isSecureContext && navigator.storage?.persist) {
    navigator.storage.persisted().then((p) => (p ? undefined : navigator.storage.persist())).catch(() => undefined);
  }

  // Service Worker nur im Build und über HTTPS/localhost
  if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('Service Worker:', e));
  }

  // Beim Verlassen ausstehende Einstellungen sichern
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') void store.flushSettings();
  });
}

void main();
