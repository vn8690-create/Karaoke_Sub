// Canonical project persistence & legacy .nvs.json v1 migration layer.
// Preserves .nvs.json version 1 contract ({ version: 1, tracks, clips }) while
// adding an optional lossless `karaoke` payload so word-level timestamps, styles,
// offsets, and metadata are never silently lost on save/reopen.
import {
  DEFAULT_STYLE,
  EFFECTS,
  type Effect,
  type KStyle,
} from './components/karaokeDraw';
import {
  clamp,
  guessSep,
  lEnd,
  lid,
  lStart,
  lText,
  makeLine,
  r3,
  type KLine,
  type KWord,
} from './karaoke';
import type { Source } from './karaokeStore';
import type { Clip, Track } from './store';

export type StoredClip = Omit<Clip, 'src' | 'peaks'>;

export interface NvsKaraokeSnapshot {
  lines: KLine[];
  source: Source;
  offset: number;
  style: KStyle;
  projectId?: string;
  duration?: number;
  title?: string;
  referenceDraft?: string;
  countdown?: boolean;
}

export interface NvsProjectV1 {
  version: 1;
  tracks: Track[];
  clips: StoredClip[];
  karaoke?: NvsKaraokeSnapshot;
}

export interface HydratedProject {
  tracks: Track[];
  clips: Clip[];
  karaoke: NvsKaraokeSnapshot;
  migratedLegacyLyrics: boolean;
}

const VALID_SOURCES = new Set<Source>(['none', 'file', 'mock', 'backend']);
const VALID_EFFECTS = new Set<Effect>(Object.keys(EFFECTS) as Effect[]);
const VALID_KINDS = new Set<Clip['kind']>(['video', 'audio', 'vocal', 'lyrics', 'fx']);

function sanitizeTracks(raw: unknown[]): Track[] {
  const out: Track[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const t = item as Partial<Track>;
    if (typeof t.id !== 'string' || !t.id.trim() || typeof t.name !== 'string' || typeof t.kind !== 'string' || !VALID_KINDS.has(t.kind as Clip['kind'])) continue;
    out.push({ id: t.id, name: t.name, kind: t.kind as Clip['kind'], mute: Boolean(t.mute), lock: Boolean(t.lock), hide: Boolean(t.hide) });
  }
  return out;
}

function sanitizeClips(raw: unknown[]): Clip[] {
  const out: Clip[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const c = item as Partial<Clip>;
    if (typeof c.id !== 'string' || !c.id.trim() || typeof c.track !== 'string' || !c.track.trim()) continue;
    if (typeof c.kind !== 'string' || !VALID_KINDS.has(c.kind as Clip['kind'])) continue;
    if (typeof c.start !== 'number' || !Number.isFinite(c.start) || typeof c.dur !== 'number' || !Number.isFinite(c.dur) || c.dur <= 0) continue;
    const off = typeof c.off === 'number' && Number.isFinite(c.off) ? Math.max(0, c.off) : 0;
    const x = typeof c.x === 'number' && Number.isFinite(c.x) ? clamp(c.x, 0, 1) : 0.5;
    const y = typeof c.y === 'number' && Number.isFinite(c.y) ? clamp(c.y, 0, 1) : 0.5;
    const scale = typeof c.scale === 'number' && Number.isFinite(c.scale) ? clamp(c.scale, 0.3, 3) : 1;
    const opacity = typeof c.opacity === 'number' && Number.isFinite(c.opacity) ? clamp(c.opacity, 0, 1) : 1;
    out.push({
      id: c.id,
      track: c.track,
      start: Math.max(0, c.start),
      dur: c.dur,
      off,
      label: typeof c.label === 'string' ? c.label : '',
      kind: c.kind as Clip['kind'],
      ...(typeof c.text === 'string' ? { text: c.text } : {}),
      x, y, scale, opacity,
    });
  }
  return out;
}

function sanitizeStyle(raw: unknown): KStyle {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_STYLE };
  const s = raw as Partial<KStyle>;
  return {
    font: typeof s.font === 'string' && s.font.trim() ? s.font : DEFAULT_STYLE.font,
    size: typeof s.size === 'number' && Number.isFinite(s.size) ? clamp(s.size, 3, 12) : DEFAULT_STYLE.size,
    fill: typeof s.fill === 'string' && /^#[0-9a-f]{6}$/i.test(s.fill) ? s.fill : DEFAULT_STYLE.fill,
    unsung: typeof s.unsung === 'string' && /^#[0-9a-f]{6}$/i.test(s.unsung) ? s.unsung : DEFAULT_STYLE.unsung,
    outline: typeof s.outline === 'string' && /^#[0-9a-f]{6}$/i.test(s.outline) ? s.outline : DEFAULT_STYLE.outline,
    y: typeof s.y === 'number' && Number.isFinite(s.y) ? clamp(s.y, 0.1, 0.98) : DEFAULT_STYLE.y,
    effect: typeof s.effect === 'string' && VALID_EFFECTS.has(s.effect as Effect) ? (s.effect as Effect) : DEFAULT_STYLE.effect,
    next: typeof s.next === 'boolean' ? s.next : DEFAULT_STYLE.next,
  };
}

function sanitizeWords(raw: unknown): KWord[] {
  if (!Array.isArray(raw)) return [];
  const out: KWord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const w = item as Partial<KWord>;
    const text = typeof w.text === 'string' ? w.text.trim() : '';
    const start = typeof w.start === 'number' && Number.isFinite(w.start) ? Math.max(0, r3(w.start)) : NaN;
    const end = typeof w.end === 'number' && Number.isFinite(w.end) ? Math.max(0, r3(w.end)) : NaN;
    if (!text || Number.isNaN(start) || Number.isNaN(end) || end <= start) continue;
    out.push({ text, start, end });
  }
  return out;
}

function sanitizeLines(raw: unknown): KLine[] {
  if (!Array.isArray(raw)) return [];
  const out: KLine[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const l = item as Partial<KLine>;
    const words = sanitizeWords(l.words);
    if (!words.length) continue;
    const id = typeof l.id === 'string' && l.id.trim() ? l.id : lid();
    const sep = typeof l.sep === 'string' ? l.sep : guessSep(words.map((w) => w.text));
    const line: KLine = { id, words, sep };
    if (typeof l.est === 'boolean') line.est = l.est;
    out.push(line);
  }
  return out;
}

/** Convert legacy Timeline lyric clips (`kind === 'lyrics'`) to canonical `KLine[]`.
 * Preserves line-level start/end timestamps and text without silent loss.
 */
export function legacyClipsToLines(clips: Pick<Clip, 'id' | 'kind' | 'start' | 'dur' | 'text' | 'label'>[]): KLine[] {
  const lyricClips = clips
    .filter((c) => c.kind === 'lyrics' && (c.text ?? c.label ?? '').trim().length > 0)
    .sort((a, b) => a.start - b.start);

  const lines: KLine[] = [];
  let cursor = 0;
  for (const clip of lyricClips) {
    const text = (clip.text ?? clip.label ?? '').trim();
    const start = Math.max(cursor, Math.max(0, r3(clip.start)));
    const rawEnd = Math.max(start + 0.04, r3(clip.start + Math.max(0.04, clip.dur)));
    const built = makeLine(text, start, rawEnd);
    if (!built) continue;
    lines.push({ ...built, id: clip.id || built.id, est: true });
    cursor = lEnd(built);
  }
  return lines;
}

/** Project canonical `KLine[]` into Timeline clips on track `LYR` (for display and
 * v1 backward-compatible serialization). Never mutates `lines`.
 */
export function linesToTimelineClips(lines: KLine[], offset = 0, styleY = DEFAULT_STYLE.y): StoredClip[] {
  return lines.map((l) => {
    const start = r3(Math.max(0, lStart(l) + offset));
    const end = r3(Math.max(start + 0.04, lEnd(l) + offset));
    const text = lText(l);
    return {
      id: l.id,
      track: 'LYR',
      start,
      dur: r3(end - start),
      off: 0,
      label: text,
      kind: 'lyrics',
      text,
      x: 0.5,
      y: styleY,
      scale: 1,
      opacity: 1,
    };
  });
}

/** Serialize studio timeline + canonical karaoke state to `.nvs.json` version 1.
 * Keeps top-level `{ version: 1, tracks, clips }` intact and mirrors canonical lyrics
 * onto track `LYR` inside `clips` so legacy v1 readers still see line timing.
 */
export function serializeProject(
  studio: { tracks: Track[]; clips: Clip[] },
  karaoke: NvsKaraokeSnapshot,
): NvsProjectV1 {
  const nonLyricClips: StoredClip[] = studio.clips
    .filter((c) => c.kind !== 'lyrics')
    .map(({ src: _s, peaks: _p, ...rest }) => ({ ...rest }));

  const lyricClips = karaoke.lines.length
    ? linesToTimelineClips(karaoke.lines, karaoke.offset, karaoke.style.y)
    : studio.clips
        .filter((c) => c.kind === 'lyrics')
        .map(({ src: _s, peaks: _p, ...rest }) => ({ ...rest }));

  const snapshot: NvsKaraokeSnapshot = {
    lines: karaoke.lines.map((l) => ({
      id: l.id,
      sep: l.sep,
      ...(l.est !== undefined ? { est: l.est } : {}),
      words: l.words.map((w) => ({ text: w.text, start: w.start, end: w.end })),
    })),
    source: karaoke.source,
    offset: Number.isFinite(karaoke.offset) ? r3(karaoke.offset) : 0,
    style: { ...karaoke.style },
    ...(karaoke.projectId ? { projectId: karaoke.projectId } : {}),
    ...(karaoke.duration !== undefined && Number.isFinite(karaoke.duration) ? { duration: karaoke.duration } : {}),
    ...(karaoke.title ? { title: karaoke.title } : {}),
    ...(karaoke.referenceDraft ? { referenceDraft: karaoke.referenceDraft } : {}),
    ...(karaoke.countdown !== undefined ? { countdown: karaoke.countdown } : {}),
  };

  return {
    version: 1,
    tracks: studio.tracks.map((t) => ({ ...t })),
    clips: [...nonLyricClips, ...lyricClips],
    karaoke: snapshot,
  };
}

/** Parse and migrate `.nvs.json` (version 1, legacy or extended) into canonical state.
 * Throws a clear Vietnamese Error on malformed input without mutating callers.
 */
export function deserializeProject(jsonText: string): HydratedProject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('File dự án không phải JSON hợp lệ.');
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Cấu trúc file dự án không hợp lệ.');
  }
  const doc = parsed as Partial<NvsProjectV1> & { version?: unknown };
  if (doc.version !== undefined && doc.version !== 1) {
    throw new Error(`Chưa hỗ trợ phiên bản file dự án: ${String(doc.version)}.`);
  }
  if (!Array.isArray(doc.tracks) || !Array.isArray(doc.clips)) {
    throw new Error('File dự án thiếu danh sách track hoặc clip.');
  }

  const tracks = sanitizeTracks(doc.tracks);
  if (!tracks.length) {
    throw new Error('File dự án không có track hợp lệ.');
  }
  const allClips = sanitizeClips(doc.clips);
  const nonLyricClips = allClips.filter((c) => c.kind !== 'lyrics');
  const legacyLyricClips = allClips.filter((c) => c.kind === 'lyrics');

  if (doc.karaoke && typeof doc.karaoke === 'object') {
    const k = doc.karaoke;
    const lines = sanitizeLines(k.lines);
    const source: Source = typeof k.source === 'string' && VALID_SOURCES.has(k.source as Source)
      ? (k.source as Source)
      : (lines.length ? 'file' : 'none');
    return {
      tracks,
      clips: nonLyricClips,
      karaoke: {
        lines,
        source,
        offset: typeof k.offset === 'number' && Number.isFinite(k.offset) ? r3(k.offset) : 0,
        style: sanitizeStyle(k.style),
        projectId: typeof k.projectId === 'string' && k.projectId ? k.projectId : undefined,
        duration: typeof k.duration === 'number' && Number.isFinite(k.duration) ? k.duration : undefined,
        title: typeof k.title === 'string' && k.title ? k.title : undefined,
        referenceDraft: typeof k.referenceDraft === 'string' && k.referenceDraft ? k.referenceDraft : undefined,
        countdown: typeof k.countdown === 'boolean' ? k.countdown : false,
      },
      migratedLegacyLyrics: false,
    };
  }

  // Legacy .nvs.json v1 without `karaoke`: migrate `kind === 'lyrics'` clips into canonical KLine[].
  const migrated = legacyClipsToLines(legacyLyricClips);
  return {
    tracks,
    clips: nonLyricClips,
    karaoke: {
      lines: migrated,
      source: migrated.length ? 'file' : 'none',
      offset: 0,
      style: { ...DEFAULT_STYLE },
      countdown: false,
    },
    migratedLegacyLyrics: migrated.length > 0,
  };
}
