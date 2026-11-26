// Zero-dependency Node runtime shim for DOM, Canvas2D, MediaStream, Worker, RAF, and Storage.
// Used by opaque-box E2E tests running in Vitest's `environment: 'node'`.

export interface RecordedCanvasCall {
  op: string;
  args: unknown[];
  strokeStyle: string | CanvasGradient | CanvasPattern;
  fillStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  globalAlpha: number;
}

export class FakeCanvasRenderingContext2D {
  calls: RecordedCanvasCall[] = [];
  strokeStyle: string | CanvasGradient | CanvasPattern = '#000000';
  fillStyle: string | CanvasGradient | CanvasPattern = '#000000';
  lineWidth = 1;
  lineCap: CanvasLineCap = 'butt';
  lineJoin: CanvasLineJoin = 'miter';
  globalAlpha = 1;
  font = '10px sans-serif';
  textAlign: CanvasTextAlign = 'start';
  textBaseline: CanvasTextBaseline = 'alphabetic';

  private record(op: string, ...args: unknown[]): void {
    this.calls.push({
      op,
      args,
      strokeStyle: this.strokeStyle,
      fillStyle: this.fillStyle,
      lineWidth: this.lineWidth,
      globalAlpha: this.globalAlpha
    });
  }

  clearRect(x: number, y: number, w: number, h: number): void {
    this.record('clearRect', x, y, w, h);
  }
  fillRect(x: number, y: number, w: number, h: number): void {
    this.record('fillRect', x, y, w, h);
  }
  strokeRect(x: number, y: number, w: number, h: number): void {
    this.record('strokeRect', x, y, w, h);
  }
  beginPath(): void {
    this.record('beginPath');
  }
  closePath(): void {
    this.record('closePath');
  }
  moveTo(x: number, y: number): void {
    this.record('moveTo', x, y);
  }
  lineTo(x: number, y: number): void {
    this.record('lineTo', x, y);
  }
  arc(x: number, y: number, r: number, startAngle: number, endAngle: number, counterclockwise?: boolean): void {
    this.record('arc', x, y, r, startAngle, endAngle, counterclockwise);
  }
  rect(x: number, y: number, w: number, h: number): void {
    this.record('rect', x, y, w, h);
  }
  stroke(): void {
    this.record('stroke');
  }
  fill(): void {
    this.record('fill');
  }
  save(): void {
    this.record('save');
  }
  restore(): void {
    this.record('restore');
  }
  scale(x: number, y: number): void {
    this.record('scale', x, y);
  }
  translate(x: number, y: number): void {
    this.record('translate', x, y);
  }
  setLineDash(segments: number[]): void {
    this.record('setLineDash', [...segments]);
  }
  fillText(text: string, x: number, y: number, maxWidth?: number): void {
    this.record('fillText', text, x, y, maxWidth);
  }
  strokeText(text: string, x: number, y: number, maxWidth?: number): void {
    this.record('strokeText', text, x, y, maxWidth);
  }
  drawImage(...args: unknown[]): void {
    this.record('drawImage', ...args);
  }
  measureText(text: string): { width: number } {
    return { width: text.length * 7 };
  }
  createLinearGradient(): { addColorStop: () => void } {
    return { addColorStop: () => {} };
  }
}

export class FakeMediaStreamTrack {
  kind: 'video' | 'audio';
  readyState: 'live' | 'ended' = 'live';
  stopCount = 0;

  constructor(kind: 'video' | 'audio' = 'video') {
    this.kind = kind;
  }

  stop(): void {
    this.readyState = 'ended';
    this.stopCount++;
  }
}

export class FakeMediaStream {
  private tracks: FakeMediaStreamTrack[];

  constructor(tracks: FakeMediaStreamTrack[] = [new FakeMediaStreamTrack('video')]) {
    this.tracks = tracks;
  }

  getTracks(): FakeMediaStreamTrack[] {
    return [...this.tracks];
  }

  getVideoTracks(): FakeMediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === 'video');
  }

  getAudioTracks(): FakeMediaStreamTrack[] {
    return this.tracks.filter((t) => t.kind === 'audio');
  }
}

export class FakeWorker {
  url: string | URL;
  postedMessages: Array<{ data: unknown; transfer?: unknown[] }> = [];
  terminated = false;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;

  constructor(url: string | URL) {
    this.url = url;
    if (activeEnv?.workerShouldThrow) {
      throw new Error('Simulated Worker instantiation failure');
    }
    activeEnv?.workers.push(this);
  }

  postMessage(data: unknown, transfer?: unknown[]): void {
    this.postedMessages.push({ data, transfer });
  }

  terminate(): void {
    this.terminated = true;
  }

  emitMessage(data: unknown): void {
    if (this.onmessage) {
      this.onmessage({ data } as MessageEvent);
    }
  }
}

class FakeClassList {
  private classes: Set<string> = new Set();
  private owner: FakeElement;

  constructor(owner: FakeElement) {
    this.owner = owner;
  }

  syncFromString(raw: string): void {
    this.classes.clear();
    for (const token of raw.split(/\s+/)) {
      if (token) this.classes.add(token);
    }
  }

  toString(): string {
    return Array.from(this.classes).join(' ');
  }

  add(...tokens: string[]): void {
    for (const t of tokens) {
      if (t) this.classes.add(t);
    }
    this.owner.syncClassAttr();
  }

  remove(...tokens: string[]): void {
    for (const t of tokens) {
      this.classes.delete(t);
    }
    this.owner.syncClassAttr();
  }

  toggle(token: string, force?: boolean): boolean {
    if (force === true) {
      this.classes.add(token);
      this.owner.syncClassAttr();
      return true;
    }
    if (force === false) {
      this.classes.delete(token);
      this.owner.syncClassAttr();
      return false;
    }
    if (this.classes.has(token)) {
      this.classes.delete(token);
      this.owner.syncClassAttr();
      return false;
    }
    this.classes.add(token);
    this.owner.syncClassAttr();
    return true;
  }

  contains(token: string): boolean {
    return this.classes.has(token);
  }
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function toCamelCase(kebab: string): string {
  return kebab.replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
}

function toKebabCase(camel: string): string {
  return camel.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

const VOID_TAGS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
]);

export class FakeElement {
  nodeType = 1;
  tagName: string;
  id = '';
  classList: FakeClassList;
  style: Record<string, string> = {};
  attributes: Map<string, string> = new Map();
  children: FakeElement[] = [];
  parentElement: FakeElement | null = null;
  disabled = false;
  value = '';
  checked = false;
  files: FileList | File[] | null = null;
  private textNodeContent: string | null = null;
  private listeners: Map<string, Set<(e: unknown) => void>> = new Map();

  dataset: Record<string, string>;

  get childNodes(): FakeElement[] {
    return this.children;
  }

  getAttributeNames(): string[] {
    return Array.from(this.attributes.keys());
  }

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
    this.classList = new FakeClassList(this);
    const self = this;
    this.dataset = new Proxy<Record<string, string>>(
      {},
      {
        get(_target, prop: string | symbol) {
          if (typeof prop !== 'string') return undefined;
          return self.attributes.get(`data-${toKebabCase(prop)}`);
        },
        set(_target, prop: string | symbol, val: string) {
          if (typeof prop !== 'string') return false;
          self.attributes.set(`data-${toKebabCase(prop)}`, String(val));
          return true;
        },
        has(_target, prop: string | symbol) {
          if (typeof prop !== 'string') return false;
          return self.attributes.has(`data-${toKebabCase(prop)}`);
        }
      }
    );
  }

  get className(): string {
    return this.classList.toString();
  }

  set className(val: string) {
    this.classList.syncFromString(val);
    this.syncClassAttr();
  }

  syncClassAttr(): void {
    const str = this.classList.toString();
    if (str) {
      this.attributes.set('class', str);
    } else {
      this.attributes.delete('class');
    }
  }

  get clientWidth(): number {
    if (this.tagName === 'CANVAS') return 500;
    return 1440;
  }

  get clientHeight(): number {
    if (this.tagName === 'CANVAS') return 72;
    return 800;
  }

  getBoundingClientRect(): { left: number; top: number; width: number; height: number; right: number; bottom: number } {
    const w = this.clientWidth;
    const h = this.clientHeight;
    return { left: 0, top: 0, width: w, height: h, right: w, bottom: h };
  }

  setAttribute(name: string, val: string): void {
    const lower = name.toLowerCase();
    this.attributes.set(lower, String(val));
    if (lower === 'id') {
      this.id = String(val);
    } else if (lower === 'class') {
      this.classList.syncFromString(String(val));
    } else if (lower === 'disabled') {
      this.disabled = true;
    } else if (lower === 'value') {
      this.value = String(val);
    } else if (lower === 'checked') {
      this.checked = true;
    } else if (lower === 'style') {
      for (const decl of String(val).split(';')) {
        const colon = decl.indexOf(':');
        if (colon !== -1) {
          const prop = toCamelCase(decl.slice(0, colon).trim());
          const v = decl.slice(colon + 1).trim();
          if (prop) this.style[prop] = v;
        }
      }
    }
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name.toLowerCase()) ?? null;
  }

  hasAttribute(name: string): boolean {
    return this.attributes.has(name.toLowerCase());
  }

  removeAttribute(name: string): void {
    const lower = name.toLowerCase();
    this.attributes.delete(lower);
    if (lower === 'disabled') this.disabled = false;
    if (lower === 'id') this.id = '';
  }

  appendChild<T extends FakeElement>(child: T): T {
    if (child.parentElement) {
      child.parentElement.removeChild(child);
    }
    child.parentElement = this;
    this.children.push(child);
    this.textNodeContent = null;
    return child;
  }

  removeChild<T extends FakeElement>(child: T): T {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
    return child;
  }

  remove(): void {
    if (this.parentElement) {
      this.parentElement.removeChild(this);
    }
  }

  contains(other: FakeElement | null): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  addEventListener(type: string, listener: (e: unknown) => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (e: unknown) => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatchEvent(event: Record<string, unknown>): boolean {
    const type = String(event.type || '');
    if (!('target' in event)) {
      event.target = this;
    }
    if (!('currentTarget' in event)) {
      event.currentTarget = this;
    }
    if (typeof event.preventDefault !== 'function') {
      event.preventDefault = () => {};
    }
    const set = this.listeners.get(type);
    if (set) {
      for (const listener of Array.from(set)) {
        listener(event);
      }
    }
    return true;
  }

  click(): void {
    if (this.disabled) return;
    this.dispatchEvent({ type: 'click', target: this });
  }

  get textContent(): string {
    if (this.textNodeContent !== null && this.children.length === 0) {
      return this.textNodeContent;
    }
    return this.children.map((c) => c.textContent).join('');
  }

  set textContent(val: string | null) {
    this.children = [];
    this.textNodeContent = val === null ? '' : String(val);
  }

  get innerHTML(): string {
    if (this.children.length === 0) {
      return this.textNodeContent ? escapeHtmlText(this.textNodeContent) : '';
    }
    return this.children.map((c) => c.outerHTML).join('');
  }

  get outerHTML(): string {
    const tag = this.tagName.toLowerCase();
    const attrs: string[] = [];
    for (const [k, v] of this.attributes.entries()) {
      attrs.push(`${k}="${escapeHtmlText(v)}"`);
    }
    const attrStr = attrs.length > 0 ? ` ${attrs.join(' ')}` : '';
    if (VOID_TAGS.has(tag)) {
      return `<${tag}${attrStr}>`;
    }
    return `<${tag}${attrStr}>${this.innerHTML}</${tag}>`;
  }

  set innerHTML(html: string) {
    this.children = [];
    this.textNodeContent = null;
    if (!html) return;
    parseHtmlIntoElement(html, this);
  }

  querySelector(selector: string): FakeElement | null {
    const list = this.querySelectorAll(selector);
    return list.length > 0 ? list[0] : null;
  }

  querySelectorAll(selector: string): FakeElement[] {
    const branches = selector
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const results: FakeElement[] = [];
    const seen = new Set<FakeElement>();

    const walk = (node: FakeElement, ancestors: FakeElement[]): void => {
      for (const child of node.children) {
        if (child.tagName !== '#TEXT') {
          for (const branch of branches) {
            if (matchesSelectorBranch(child, ancestors, branch) && !seen.has(child)) {
              seen.add(child);
              results.push(child);
              break;
            }
          }
          walk(child, [...ancestors, child]);
        }
      }
    };

    walk(this, [this]);
    return results;
  }
}

export class FakeCanvasElement extends FakeElement {
  width = 300;
  height = 150;
  private ctx2d: FakeCanvasRenderingContext2D | null = null;

  constructor() {
    super('canvas');
  }

  getContext(contextId: string): FakeCanvasRenderingContext2D | null {
    if (contextId !== '2d') return null;
    if (!this.ctx2d) {
      this.ctx2d = new FakeCanvasRenderingContext2D();
    }
    return this.ctx2d;
  }

  captureStream(): FakeMediaStream {
    return new FakeMediaStream([new FakeMediaStreamTrack('video')]);
  }
}

export class FakeVideoElement extends FakeElement {
  srcObject: FakeMediaStream | null = null;
  readyState = 4;
  videoWidth = 640;
  videoHeight = 360;
  playCount = 0;
  pauseCount = 0;

  constructor() {
    super('video');
  }

  play(): Promise<void> {
    this.playCount++;
    return Promise.resolve();
  }

  pause(): void {
    this.pauseCount++;
  }
}

function createFakeElementByTag(tag: string): FakeElement {
  const lower = tag.toLowerCase();
  if (lower === 'canvas') return new FakeCanvasElement();
  if (lower === 'video') return new FakeVideoElement();
  return new FakeElement(lower);
}

function parseAttributes(attrSource: string, target: FakeElement): void {
  const attrRegex = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrSource)) !== null) {
    const name = match[1];
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    target.setAttribute(name, value);
  }
}

function parseHtmlIntoElement(html: string, root: FakeElement): void {
  const stripped = html.replace(/<!--[\s\S]*?-->/g, '');
  const stack: FakeElement[] = [root];
  const tokenRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(stripped)) !== null) {
    const full = match[0];
    const tag = match[1];
    const rawAttrs = match[2] ?? '';
    const textChunk = match[3];
    const parent = stack[stack.length - 1];

    if (textChunk !== undefined) {
      if (textChunk.length > 0) {
        const textEl = new FakeElement('#TEXT');
        textEl.textContent = textChunk;
        parent.appendChild(textEl);
      }
      continue;
    }

    if (full.startsWith('</')) {
      const closingTag = tag.toUpperCase();
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tagName === closingTag) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const el = createFakeElementByTag(tag);
    const selfClosing = rawAttrs.trim().endsWith('/') || VOID_TAGS.has(tag.toLowerCase());
    const cleanedAttrs = rawAttrs.replace(/\/\s*$/, '');
    parseAttributes(cleanedAttrs, el);
    parent.appendChild(el);

    if (!selfClosing) {
      stack.push(el);
    }
  }
}

function matchesSimpleSelector(el: FakeElement, simple: string): boolean {
  let rest = simple.trim();
  if (!rest) return false;

  // Attribute selectors: [attr] or [attr="val"] or [attr='val']
  const attrMatches: Array<{ name: string; value?: string }> = [];
  rest = rest.replace(/\[([^\]]+)\]/g, (_, inner: string) => {
    const eq = inner.indexOf('=');
    if (eq === -1) {
      attrMatches.push({ name: inner.trim().toLowerCase() });
    } else {
      const name = inner.slice(0, eq).trim().toLowerCase();
      let val = inner.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      attrMatches.push({ name, value: val });
    }
    return '';
  });

  // Tag prefix if any
  const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }

  // ID and class tokens
  const tokens = rest.match(/[#.][^#.]+/g) ?? [];
  if (rest.length > 0 && tokens.join('') !== rest) {
    return false;
  }

  for (const tok of tokens) {
    if (tok.startsWith('#')) {
      if (el.id !== tok.slice(1)) return false;
    } else if (tok.startsWith('.')) {
      if (!el.classList.contains(tok.slice(1))) return false;
    }
  }

  for (const attr of attrMatches) {
    if (!el.hasAttribute(attr.name)) return false;
    if (attr.value !== undefined && el.getAttribute(attr.name) !== attr.value) return false;
  }

  return true;
}

function matchesSelectorBranch(el: FakeElement, ancestors: FakeElement[], branch: string): boolean {
  const parts = branch.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return false;
  if (!matchesSimpleSelector(el, parts[parts.length - 1])) return false;

  let ancIdx = ancestors.length - 1;
  for (let p = parts.length - 2; p >= 0; p--) {
    let matched = false;
    while (ancIdx >= 0) {
      if (matchesSimpleSelector(ancestors[ancIdx], parts[p])) {
        matched = true;
        ancIdx--;
        break;
      }
      ancIdx--;
    }
    if (!matched) return false;
  }
  return true;
}

class FakeDocument {
  body: FakeElement;

  constructor() {
    this.body = new FakeElement('body');
  }

  createElement(tag: string): FakeElement {
    return createFakeElementByTag(tag);
  }

  getElementById(id: string): FakeElement | null {
    return this.body.querySelector(`#${id}`);
  }

  querySelector(selector: string): FakeElement | null {
    return this.body.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.body.querySelectorAll(selector);
  }
}

export interface BrowserShimEnv {
  storage: Map<string, string>;
  createdStreams: FakeMediaStream[];
  getUserMediaCalls: number;
  getUserMediaMode: 'grant' | 'deny' | 'not-found';
  workers: FakeWorker[];
  workerShouldThrow: boolean;
  storageShouldThrow: boolean;
  reducedMotion: boolean;
  windowListeners: Map<string, Set<(ev: unknown) => void>>;
  rafCallbacks: Map<number, FrameRequestCallback>;
  activeIntervals: Set<ReturnType<typeof setInterval>>;
  document: FakeDocument;
  flushAnimationFrame: (timestamp?: number) => number;
  dispatchWindowEvent: (type: string, eventInit?: Record<string, unknown>) => void;
  reset: () => void;
}

const PATCHED_KEYS = [
  'window',
  'document',
  'navigator',
  'localStorage',
  'Worker',
  'createImageBitmap',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'setInterval',
  'clearInterval',
  'HTMLElement',
  'HTMLCanvasElement',
  'HTMLVideoElement'
] as const;

let savedDescriptors: Map<string, PropertyDescriptor | undefined> | null = null;
let activeEnv: BrowserShimEnv | null = null;

export function installBrowserShims(): BrowserShimEnv {
  if (activeEnv) {
    return activeEnv;
  }

  const nativeSetInterval = globalThis.setInterval.bind(globalThis);
  const nativeClearInterval = globalThis.clearInterval.bind(globalThis);

  savedDescriptors = new Map();
  for (const key of PATCHED_KEYS) {
    savedDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key));
  }

  const storage = new Map<string, string>();
  const createdStreams: FakeMediaStream[] = [];
  const workers: FakeWorker[] = [];
  const windowListeners = new Map<string, Set<(ev: unknown) => void>>();
  const rafCallbacks = new Map<number, FrameRequestCallback>();
  const activeIntervals = new Set<ReturnType<typeof setInterval>>();
  const fakeDoc = new FakeDocument();
  let nextRafId = 1;

  const trackedSetInterval = ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]): ReturnType<typeof setInterval> => {
    const id = nativeSetInterval(fn, ms, ...args);
    activeIntervals.add(id);
    return id;
  }) as typeof globalThis.setInterval;

  const trackedClearInterval = ((id?: ReturnType<typeof setInterval>): void => {
    if (id !== undefined) {
      activeIntervals.delete(id);
      nativeClearInterval(id);
    }
  }) as typeof globalThis.clearInterval;

  const env: BrowserShimEnv = {
    storage,
    createdStreams,
    getUserMediaCalls: 0,
    getUserMediaMode: 'grant',
    workers,
    workerShouldThrow: false,
    storageShouldThrow: false,
    reducedMotion: false,
    windowListeners,
    rafCallbacks,
    activeIntervals,
    document: fakeDoc,
    flushAnimationFrame(timestamp = 16): number {
      const entries = Array.from(rafCallbacks.entries());
      rafCallbacks.clear();
      for (const [, cb] of entries) {
        cb(timestamp);
      }
      return entries.length;
    },
    dispatchWindowEvent(type: string, eventInit: Record<string, unknown> = {}): void {
      const set = windowListeners.get(type);
      if (!set) return;
      const evt = { type, ...eventInit };
      for (const fn of Array.from(set)) {
        fn(evt);
      }
    },
    reset(): void {
      storage.clear();
      createdStreams.length = 0;
      env.getUserMediaCalls = 0;
      env.getUserMediaMode = 'grant';
      env.workerShouldThrow = false;
      env.storageShouldThrow = false;
      env.reducedMotion = false;
      // Preserve singleton Worker references created at module-load time, just clear message logs
      for (const w of workers) {
        w.postedMessages.length = 0;
      }
      windowListeners.clear();
      rafCallbacks.clear();
      for (const id of Array.from(activeIntervals)) {
        nativeClearInterval(id);
      }
      activeIntervals.clear();
      fakeDoc.body.innerHTML = '';
    }
  };
  activeEnv = env;

  const fakeLocalStorage = {
    get length(): number {
      return storage.size;
    },
    clear(): void {
      if (env.storageShouldThrow) throw new Error('QuotaExceededError');
      storage.clear();
    },
    getItem(key: string): string | null {
      if (env.storageShouldThrow) throw new Error('SecurityError');
      return storage.has(key) ? storage.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      if (env.storageShouldThrow) throw new Error('QuotaExceededError');
      storage.set(key, String(value));
    },
    removeItem(key: string): void {
      if (env.storageShouldThrow) throw new Error('SecurityError');
      storage.delete(key);
    },
    key(index: number): string | null {
      return Array.from(storage.keys())[index] ?? null;
    }
  };

  const fakeNavigator = {
    mediaDevices: {
      async getUserMedia(): Promise<FakeMediaStream> {
        env.getUserMediaCalls++;
        if (env.getUserMediaMode === 'deny') {
          const err = new Error('Permission denied');
          err.name = 'NotAllowedError';
          throw err;
        }
        if (env.getUserMediaMode === 'not-found') {
          const err = new Error('Requested device not found');
          err.name = 'NotFoundError';
          throw err;
        }
        const stream = new FakeMediaStream([new FakeMediaStreamTrack('video')]);
        createdStreams.push(stream);
        return stream;
      }
    }
  };

  const fakeWindow = {
    devicePixelRatio: 1,
    addEventListener(type: string, listener: (ev: unknown) => void): void {
      let set = windowListeners.get(type);
      if (!set) {
        set = new Set();
        windowListeners.set(type, set);
      }
      set.add(listener);
    },
    removeEventListener(type: string, listener: (ev: unknown) => void): void {
      windowListeners.get(type)?.delete(listener);
    },
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    matchMedia(query: string): { matches: boolean; media: string } {
      const isReduced = query.includes('prefers-reduced-motion') && env.reducedMotion;
      return { matches: isReduced, media: query };
    },
    dispatchEvent(evt: { type: string } & Record<string, unknown>): boolean {
      env.dispatchWindowEvent(evt.type, evt);
      return true;
    }
  };

  const fakeRaf = (cb: FrameRequestCallback): number => {
    const id = nextRafId++;
    rafCallbacks.set(id, cb);
    return id;
  };

  const fakeCancelRaf = (id: number): void => {
    rafCallbacks.delete(id);
  };

  const fakeCreateImageBitmap = async (): Promise<{ width: number; height: number; close: () => void }> => ({
    width: 640,
    height: 360,
    close: () => {}
  });

  const defs: Record<(typeof PATCHED_KEYS)[number], unknown> = {
    window: fakeWindow,
    document: fakeDoc,
    navigator: fakeNavigator,
    localStorage: fakeLocalStorage,
    Worker: FakeWorker,
    createImageBitmap: fakeCreateImageBitmap,
    requestAnimationFrame: fakeRaf,
    cancelAnimationFrame: fakeCancelRaf,
    setInterval: trackedSetInterval,
    clearInterval: trackedClearInterval,
    HTMLElement: FakeElement,
    HTMLCanvasElement: FakeCanvasElement,
    HTMLVideoElement: FakeVideoElement
  };

  for (const key of PATCHED_KEYS) {
    Object.defineProperty(globalThis, key, {
      value: defs[key],
      configurable: true,
      writable: true,
      enumerable: true
    });
  }

  return env;
}

export function getBrowserShimEnv(): BrowserShimEnv | null {
  return activeEnv;
}

export function teardownBrowserShims(): void {
  if (activeEnv) {
    activeEnv.reset();
    activeEnv = null;
  }
  if (savedDescriptors) {
    for (const key of PATCHED_KEYS) {
      const desc = savedDescriptors.get(key);
      if (desc) {
        Object.defineProperty(globalThis, key, desc);
      } else {
        Reflect.deleteProperty(globalThis, key);
      }
    }
    savedDescriptors = null;
  }
}
