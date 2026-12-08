/** Bibliothek: Statistik, Backup (Export/Import), Speicherstatus, Hinweise. */
import { store } from '../core/store';
import { canShareFiles, choose, clear, downloadBlob, formatBytes, h, pickFile, shareFile, toast } from '../ui/dom';
import { applyBackup, createBackup, markBackedUp, parseBackup } from './backup';

export class LibraryView {
  readonly el: HTMLElement;
  private stats = h('div', { class: 'stats' });
  private storage = h('div', { class: 'storage' });
  private backupInfo = h('p', { class: 'muted' });
  private backupResult = h('div', { class: 'export-result' });
  private visible = false;

  constructor() {
    this.el = h(
      'section',
      { class: 'view library-view', 'aria-label': 'Bibliothek' },
      h('div', { class: 'view-head' }, h('h2', null, 'Bibliothek & Backup')),
      h('div', { class: 'card' }, h('h3', null, 'Inhalt'), this.stats),
      h(
        'div',
        { class: 'card card-accent' },
        h('h3', null, 'Backup'),
        h(
          'p',
          null,
          'Safari löscht Website-Daten nach längerer Nichtnutzung, wenn die App nicht auf dem Home-Bildschirm liegt. Sichere deine Bibliothek deshalb regelmäßig als Datei (z. B. in iCloud Drive).'
        ),
        this.backupInfo,
        h(
          'div',
          { class: 'button-row' },
          h('button', { class: 'btn btn-primary', type: 'button', onclick: () => void this.backup() }, 'Backup erstellen'),
          h('button', { class: 'btn', type: 'button', onclick: () => void this.import() }, 'Backup importieren')
        ),
        this.backupResult
      ),
      h('div', { class: 'card' }, h('h3', null, 'Speicher'), this.storage),
      h(
        'div',
        { class: 'card' },
        h('h3', null, 'Auf dem iPad installieren'),
        h(
          'ol',
          null,
          h('li', null, 'Die App in Safari öffnen.'),
          h('li', null, 'Teilen-Symbol (Quadrat mit Pfeil) → „Zum Home-Bildschirm“.'),
          h('li', null, 'Ab jetzt die App über das Symbol starten – sie läuft dann auch offline.')
        ),
        h(
          'p',
          { class: 'muted small' },
          'Wichtig: Die Home-Bildschirm-App hat einen eigenen Speicher, getrennt von Safari. Aufnahmen aus Safari per Backup exportieren und in der installierten App importieren.'
        )
      ),
      h(
        'div',
        { class: 'card card-danger' },
        h('h3', null, 'Zurücksetzen'),
        h('button', { class: 'btn btn-danger-quiet', type: 'button', onclick: () => void this.wipe() }, 'Alle Aufnahmen löschen')
      )
    );
    store.on('glyphs', () => this.visible && this.render());
    store.on('papers', () => this.visible && this.render());
    store.on('settings', () => this.visible && this.renderBackupInfo());
  }

  show(): void {
    this.visible = true;
    this.render();
  }

  hide(): void {
    this.visible = false;
  }

  private render(): void {
    clear(this.stats);
    const keys = store.keys();
    const words = keys.filter((k) => Array.from(k).length > 1);
    const chars = keys.length - words.length;
    const listChars = store.charList();
    const complete = listChars.filter((k) => store.count(k) >= store.target(k, 'char')).length;
    const stat = (n: string | number, label: string) => h('div', { class: 'stat' }, h('strong', null, String(n)), h('span', null, label));
    this.stats.append(
      stat(store.glyphCount, 'Aufnahmen'),
      stat(chars, 'Zeichen'),
      stat(words.length, 'Wörter'),
      stat(`${complete}/${listChars.length}`, 'Zeichen vollständig'),
      stat(store.papers.length, 'Papiervorlagen')
    );
    this.renderBackupInfo();
    void this.renderStorage();
  }

  private renderBackupInfo(): void {
    const s = store.settings;
    if (!s.lastBackupAt) this.backupInfo.textContent = 'Noch kein Backup erstellt.';
    else {
      const days = Math.floor((Date.now() - s.lastBackupAt) / 86400000);
      const when = days === 0 ? 'heute' : days === 1 ? 'gestern' : `vor ${days} Tagen`;
      this.backupInfo.textContent = `Letztes Backup: ${when}${s.changedSinceBackup ? ' – seitdem gab es Änderungen.' : ' – aktuell.'}`;
    }
  }

  private async renderStorage(): Promise<void> {
    clear(this.storage);
    const rows: HTMLElement[] = [];
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.usage !== undefined) rows.push(h('p', null, `Belegt: ${formatBytes(est.usage)}${est.quota ? ` von ca. ${formatBytes(est.quota)}` : ''}`));
    } catch {
      /* nicht verfügbar */
    }
    let persisted: boolean | null = null;
    try {
      persisted = (await navigator.storage?.persisted?.()) ?? null;
    } catch {
      persisted = null;
    }
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    rows.push(h('p', null, standalone ? '✓ Läuft als installierte App.' : 'Läuft im Browser (nicht installiert).'));
    if (persisted !== null) {
      rows.push(
        h(
          'p',
          null,
          persisted ? '✓ Dauerhafter Speicher ist aktiv.' : 'Speicher ist nicht als dauerhaft markiert. ',
          persisted
            ? null
            : h('button', {
                class: 'btn btn-small',
                type: 'button',
                onclick: async () => {
                  const ok = await navigator.storage.persist().catch(() => false);
                  toast(ok ? 'Dauerhafter Speicher aktiviert.' : 'Der Browser hat abgelehnt – Backups sind umso wichtiger.');
                  void this.renderStorage();
                },
              }, 'Dauerhaft anfragen')
        )
      );
    }
    if (!window.isSecureContext) {
      rows.push(h('p', { class: 'warn' }, 'Unsichere Verbindung (http): Offline-Modus, Teilen und dauerhafter Speicher sind nicht verfügbar. Für den Alltag die HTTPS-Version (GitHub Pages) nutzen.'));
    }
    this.storage.append(...rows);
  }

  private async backup(): Promise<void> {
    clear(this.backupResult);
    try {
      const file = await createBackup();
      const share = canShareFiles(file);
      this.backupResult.append(
        h('p', { class: 'small' }, `✓ ${file.name} · ${formatBytes(file.size)}`),
        h(
          'div',
          { class: 'button-row' },
          share
            ? h('button', {
                class: 'btn btn-primary',
                type: 'button',
                onclick: async () => {
                  try {
                    if (await shareFile(file)) {
                      markBackedUp();
                      toast('Backup geteilt.');
                    }
                  } catch (e) {
                    toast('Teilen nicht möglich: ' + (e as Error).message, { kind: 'error' });
                  }
                },
              }, 'Teilen … (In Dateien sichern)')
            : null,
          h('button', {
            class: 'btn',
            type: 'button',
            onclick: () => {
              downloadBlob(file, file.name);
              markBackedUp();
            },
          }, 'Herunterladen')
        )
      );
    } catch (e) {
      toast('Backup fehlgeschlagen: ' + (e as Error).message, { kind: 'error' });
    }
  }

  private async import(): Promise<void> {
    const file = await pickFile('application/json,.json');
    if (!file) return;
    try {
      const parsed = await parseBackup(file);
      const mode = await choose(
        'Backup importieren',
        `${parsed.glyphs} Aufnahmen und ${parsed.papers} Papiervorlagen gefunden. Zusammenführen ergänzt fehlende Aufnahmen. Ersetzen überschreibt die aktuelle Bibliothek komplett.`,
        [
          { label: 'Ersetzen', value: 'replace', kind: 'danger' },
          { label: 'Zusammenführen', value: 'merge', kind: 'primary' },
        ]
      );
      if (!mode) return;
      const res = await applyBackup(parsed, mode);
      if (mode === 'replace') {
        // Oberfläche mit den importierten Einstellungen neu aufbauen
        sessionStorage.setItem('strichbib-toast', `Import fertig: ${res.glyphs} Aufnahmen, ${res.papers} Papiere.`);
        location.reload();
        return;
      }
      toast(`Import fertig: ${res.glyphs} Aufnahmen, ${res.papers} Papiere übernommen.`);
      this.render();
    } catch (e) {
      toast('Import fehlgeschlagen: ' + (e as Error).message, { kind: 'error', ms: 6000 });
    }
  }

  private async wipe(): Promise<void> {
    const ok = await choose('Alle Aufnahmen löschen?', `${store.glyphCount} Aufnahmen werden endgültig gelöscht. Papiervorlagen und Einstellungen bleiben erhalten. Vorher ein Backup erstellen!`, [
      { label: 'Endgültig löschen', value: 'yes', kind: 'danger' },
    ]);
    if (ok !== 'yes') return;
    await store.clearGlyphs();
    toast('Alle Aufnahmen gelöscht.');
  }
}
