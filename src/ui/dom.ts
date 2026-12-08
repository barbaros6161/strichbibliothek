/** Kleine DOM-Helfer ohne Framework. */

type Child = Node | string | number | null | undefined | false;
type Attrs = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs | null = null,
  ...children: (Child | Child[])[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v === undefined || v === null || v === false) continue;
      if (k.startsWith('on') && typeof v === 'function') {
        el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
      } else if (k === 'class') {
        el.className = String(v);
      } else if (k === 'style') {
        el.style.cssText = String(v);
      } else if (k === 'dataset' && typeof v === 'object') {
        Object.assign(el.dataset, v);
      } else if (k in el && k !== 'list' && k !== 'form') {
        (el as unknown as Record<string, unknown>)[k] = v;
      } else {
        el.setAttribute(k, v === true ? '' : String(v));
      }
    }
  }
  append(el, children);
  return el;
}

function append(el: Node, children: (Child | Child[])[]): void {
  for (const c of children) {
    if (Array.isArray(c)) append(el, c);
    else if (c === null || c === undefined || c === false) continue;
    else el.appendChild(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
}

export function clear(el: Element): void {
  while (el.firstChild) el.removeChild(el.firstChild);
}

// ---------- Toast ----------

let toastHost: HTMLDivElement | null = null;

export function toast(msg: string, opts: { action?: { label: string; fn: () => void }; ms?: number; kind?: 'info' | 'error' } = {}): void {
  if (!toastHost) {
    toastHost = h('div', { class: 'toast-host', role: 'status', 'aria-live': 'polite' });
    document.body.appendChild(toastHost);
  }
  const el = h(
    'div',
    { class: 'toast' + (opts.kind === 'error' ? ' toast-error' : '') },
    h('span', null, msg),
    opts.action &&
      h('button', {
        class: 'btn btn-small btn-ghost-light',
        type: 'button',
        onclick: () => {
          opts.action!.fn();
          el.remove();
        },
        textContent: opts.action.label,
      })
  );
  toastHost.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-out');
    setTimeout(() => el.remove(), 250);
  }, opts.ms ?? (opts.action ? 6000 : 3200));
}

// ---------- Dialog ----------

export function choose<T extends string>(
  title: string,
  text: string,
  buttons: { label: string; value: T; kind?: 'primary' | 'danger' | 'plain' }[]
): Promise<T | null> {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dialog' }) as HTMLDialogElement;
    const finish = (v: T | null) => {
      dlg.close();
      dlg.remove();
      resolve(v);
    };
    dlg.append(
      h('h2', null, title),
      h('p', null, text),
      h(
        'div',
        { class: 'dialog-actions' },
        h('button', { class: 'btn', type: 'button', onclick: () => finish(null) }, 'Abbrechen'),
        buttons.map((b) =>
          h('button', { class: 'btn ' + (b.kind === 'danger' ? 'btn-danger' : b.kind === 'primary' ? 'btn-primary' : ''), type: 'button', onclick: () => finish(b.value) }, b.label)
        )
      )
    );
    dlg.addEventListener('cancel', (e) => {
      e.preventDefault();
      finish(null);
    });
    document.body.appendChild(dlg);
    if (typeof dlg.showModal === 'function') dlg.showModal();
    else {
      dlg.remove();
      resolve(window.confirm(`${title}\n\n${text}`) ? buttons[buttons.length - 1].value : null);
    }
  });
}

// ---------- Dateien ----------

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, style: 'display:none' });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function canShareFiles(file: File): boolean {
  try {
    return !!navigator.canShare && navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/** Teilen-Menü (iPad: „In GoodNotes öffnen“, „In Dateien sichern“ …) */
export async function shareFile(file: File): Promise<boolean> {
  try {
    await navigator.share({ files: [file], title: file.name });
    return true;
  } catch (e) {
    if ((e as DOMException)?.name === 'AbortError') return false;
    throw e;
  }
}

export function pickFile(accept: string): Promise<File | null> {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept, style: 'display:none' });
    input.addEventListener('change', () => {
      resolve(input.files?.[0] ?? null);
      input.remove();
    });
    // iOS braucht das Element im Dokument
    document.body.appendChild(input);
    input.click();
  });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export function dateStamp(d = new Date()): string {
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// ---------- Formular-Bausteine ----------

export interface RangeField {
  el: HTMLElement;
  set(v: number): void;
}

/** Schieberegler mit Beschriftung und Wertanzeige */
export function rangeField(o: {
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  format?: (v: number) => string;
  hint?: string;
  onInput: (v: number) => void;
}): RangeField {
  const fmt = o.format ?? ((v: number) => String(v));
  const out = h('output', null, fmt(o.value));
  const input = h('input', { type: 'range', min: o.min, max: o.max, step: o.step, value: o.value }) as HTMLInputElement;
  input.addEventListener('input', () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    o.onInput(v);
  });
  const el = h('label', { class: 'field range-field', title: o.hint ?? '' }, h('span', { class: 'field-row' }, h('span', null, o.label), out), input);
  return {
    el,
    set(v: number) {
      input.value = String(v);
      out.textContent = fmt(v);
    },
  };
}

export interface NumField {
  el: HTMLElement;
  set(v: number): void;
}

/** Zahlenfeld mit −/+ für feine Schritte (Kalibrierung) */
export function numField(o: {
  label: string;
  value: number;
  step: number;
  min?: number;
  max?: number;
  unit?: string;
  onChange: (v: number) => void;
  onFocus?: () => void;
}): NumField {
  const clamp = (v: number) => Math.min(o.max ?? Infinity, Math.max(o.min ?? -Infinity, v));
  const round = (v: number) => Math.round(v * 1000) / 1000;
  const input = h('input', { type: 'number', inputMode: 'decimal', step: o.step, value: o.value }) as HTMLInputElement;
  const commit = (v: number) => {
    if (!Number.isFinite(v)) return;
    v = round(clamp(v));
    input.value = String(v);
    o.onChange(v);
  };
  input.addEventListener('change', () => commit(Number(input.value.replace(',', '.'))));
  input.addEventListener('focus', () => o.onFocus?.());
  const btn = (label: string, d: number) =>
    h('button', {
      class: 'btn btn-icon',
      type: 'button',
      'aria-label': `${o.label} ${d > 0 ? 'erhöhen' : 'verringern'}`,
      onclick: () => {
        o.onFocus?.();
        commit(Number(input.value) + d);
      },
    }, label);
  const el = h(
    'div',
    { class: 'field num-field' },
    h('span', { class: 'field-label' }, o.label),
    h('div', { class: 'num-row' }, btn('−', -o.step), input, o.unit ? h('span', { class: 'unit' }, o.unit) : null, btn('+', o.step))
  );
  return {
    el,
    set(v: number) {
      if (document.activeElement !== input) input.value = String(round(v));
    },
  };
}

export function toggleField(label: string, value: boolean, onChange: (v: boolean) => void, hint?: string): HTMLElement {
  const input = h('input', { type: 'checkbox', checked: value }) as HTMLInputElement;
  input.addEventListener('change', () => onChange(input.checked));
  return h('label', { class: 'field toggle-field' }, input, h('span', null, label, hint ? h('small', null, hint) : null));
}

export function segmented<T extends string | number>(
  options: { label: string; value: T }[],
  value: T,
  onChange: (v: T) => void,
  ariaLabel: string
): { el: HTMLElement; set(v: T): void } {
  const buttons = options.map((o) =>
    h('button', {
      type: 'button',
      class: 'seg-btn' + (o.value === value ? ' active' : ''),
      'aria-pressed': String(o.value === value),
      onclick: () => {
        set(o.value);
        onChange(o.value);
      },
    }, o.label)
  );
  const set = (v: T) => {
    buttons.forEach((b, i) => {
      const on = options[i].value === v;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', String(on));
    });
  };
  return { el: h('div', { class: 'seg', role: 'group', 'aria-label': ariaLabel }, buttons), set };
}

export function isSecure(): boolean {
  return window.isSecureContext;
}
