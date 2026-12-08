/** Galerie: alle Varianten ansehen und einzelne löschen. */
import { store } from '../core/store';
import { CHAR_NAMES } from '../core/defaults';
import type { Glyph } from '../core/types';
import { drawGlyphThumb } from '../render/glyphThumb';
import { clear, h, segmented, toast } from '../ui/dom';

export class GalleryView {
  readonly el: HTMLElement;
  private grid = h('div', { class: 'gallery-grid' });
  private detail = h('div', { class: 'gallery-detail' });
  private filter: 'char' | 'word' = 'char';
  private selected = '';
  private dirty = true;
  private visible = false;

  constructor(private onRecord: (key: string) => void) {
    const search = h('input', { type: 'search', placeholder: 'Suchen …', 'aria-label': 'Zeichen suchen', autocapitalize: 'off' }) as HTMLInputElement;
    search.setAttribute('autocorrect', 'off');
    search.addEventListener('input', () => {
      const q = search.value.trim();
      if (q && this.keys().includes(q)) this.select(q);
      this.renderGrid(q);
    });
    this.el = h(
      'section',
      { class: 'view gallery-view', 'aria-label': 'Galerie' },
      h(
        'div',
        { class: 'view-head' },
        h('h2', null, 'Galerie'),
        segmented<'char' | 'word'>(
          [
            { label: 'Zeichen', value: 'char' },
            { label: 'Wörter', value: 'word' },
          ],
          this.filter,
          (v) => {
            this.filter = v;
            this.selected = '';
            this.render();
          },
          'Filter'
        ).el,
        search
      ),
      this.detail,
      this.grid
    );
    store.on('glyphs', () => {
      this.dirty = true;
      if (this.visible) this.render();
    });
  }

  private keys(): string[] {
    const list = this.filter === 'char' ? store.charList() : store.wordList();
    const isWord = (k: string) => Array.from(k).length > 1;
    const extra = store
      .keys()
      .filter((k) => !list.includes(k) && (this.filter === 'word' ? isWord(k) : !isWord(k)))
      .sort();
    return [...list, ...extra];
  }

  show(): void {
    this.visible = true;
    if (this.dirty) this.render();
  }

  hide(): void {
    this.visible = false;
  }

  private select(key: string): void {
    this.selected = key;
    this.renderDetail();
    this.grid.querySelectorAll('.gal-tile').forEach((t) => t.classList.toggle('active', (t as HTMLElement).dataset.key === key));
  }

  private render(): void {
    this.dirty = false;
    this.renderGrid('');
    this.renderDetail();
  }

  private renderGrid(q: string): void {
    clear(this.grid);
    const pRef = store.pressureRef();
    for (const k of this.keys()) {
      if (q && !k.includes(q)) continue;
      const list = store.variants(k);
      const sample = list[list.length - 1];
      const tile = h(
        'button',
        {
          type: 'button',
          class: 'gal-tile' + (k === this.selected ? ' active' : '') + (list.length ? '' : ' empty'),
          dataset: { key: k },
          onclick: () => this.select(k),
          'aria-label': `${k}, ${list.length} Varianten`,
        },
        h('span', { class: 'gal-key' }, k),
        h('span', { class: 'gal-count' }, String(list.length))
      );
      if (sample) {
        const c = h('canvas', { class: 'gal-thumb' });
        drawGlyphThumb(c, sample, 44, { guides: false, pRef, minW: 0.6 });
        tile.insertBefore(c, tile.firstChild);
      }
      this.grid.append(tile);
    }
  }

  private renderDetail(): void {
    clear(this.detail);
    const key = this.selected;
    if (!key) {
      this.detail.append(h('p', { class: 'muted' }, 'Zeichen antippen, um alle Varianten zu sehen.'));
      return;
    }
    const list = [...store.variants(key)].sort((a, b) => a.created - b.created);
    const pRef = store.pressureRef();
    const cards = list.map((g, i) => {
      const c = h('canvas', { class: 'thumb' });
      drawGlyphThumb(c, g, 110, { pRef });
      return h(
        'div',
        { class: 'thumb-card big' },
        c,
        h('span', { class: 'thumb-meta' }, `#${i + 1} · Laufweite ${g.advance.toFixed(2)}`),
        h('button', { class: 'thumb-del', type: 'button', 'aria-label': 'Variante löschen', onclick: () => void this.remove(g) }, '×')
      );
    });
    this.detail.append(
      h(
        'div',
        { class: 'detail-head' },
        h('span', { class: 'detail-key' }, key),
        h('span', { class: 'muted' }, [CHAR_NAMES[key], `${list.length} Varianten`].filter(Boolean).join(' · ')),
        h('span', { class: 'spacer' }),
        h('button', { class: 'btn', type: 'button', onclick: () => this.onRecord(key) }, 'Aufnehmen'),
        list.length
          ? h('button', { class: 'btn btn-danger-quiet', type: 'button', onclick: () => void this.removeAll(key) }, 'Alle löschen')
          : null
      ),
      list.length ? h('div', { class: 'detail-cards' }, cards) : h('p', { class: 'muted' }, 'Noch keine Aufnahme.')
    );
  }

  private async remove(g: Glyph): Promise<void> {
    await store.deleteGlyph(g.id);
    toast(`Variante von „${g.key}“ gelöscht.`, { action: { label: 'Rückgängig', fn: () => void store.addGlyphs([g]) } });
  }

  private async removeAll(key: string): Promise<void> {
    const removed = await store.deleteKey(key);
    toast(`${removed.length} Varianten von „${key}“ gelöscht.`, { action: { label: 'Rückgängig', fn: () => void store.addGlyphs(removed) } });
  }
}
