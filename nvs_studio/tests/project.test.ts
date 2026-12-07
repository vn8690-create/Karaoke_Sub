import { describe, expect, it } from 'vitest';
import {
  deserializeProject,
  legacyClipsToLines,
  linesToTimelineClips,
  serializeProject,
  type NvsKaraokeSnapshot,
} from '../src/project';
import { MemoryProjectStorageAdapter } from '../src/adapters/storage';
import { DEFAULT_STYLE } from '../src/components/karaokeDraw';
import { toASS, toLRC, toSRT } from '../src/formats';
import { lEnd, lStart, lText, makeLine, moveEdge } from '../src/karaoke';
import { useKaraoke } from '../src/karaokeStore';
import { useStudio, type Clip, type Track } from '../src/store';

const TRACKS: Track[] = [
  { id: 'V1', name: 'Video / Ảnh', kind: 'video', mute: false, lock: false, hide: false },
  { id: 'A1', name: 'Nhạc', kind: 'audio', mute: false, lock: false, hide: false },
  { id: 'VOC', name: 'Giọng hát', kind: 'vocal', mute: false, lock: false, hide: false },
  { id: 'LYR', name: 'Lời Karaoke', kind: 'lyrics', mute: false, lock: false, hide: false },
  { id: 'FX', name: 'Hiệu ứng', kind: 'fx', mute: false, lock: false, hide: false },
];

describe('Canonical lyric model & .nvs.json v1 backward compatibility', () => {
  it('migrates legacy .nvs.json v1 (lyric clips only, no karaoke section) without losing line timing or non-lyric clips', () => {
    const legacyV1Json = JSON.stringify({
      version: 1,
      tracks: TRACKS,
      clips: [
        { id: 'a1', track: 'A1', start: 0, dur: 120, off: 0, label: 'song.mp3', kind: 'audio', x: 0.5, y: 0.5, scale: 1, opacity: 1 },
        { id: 'lyr2', track: 'LYR', start: 5.5, dur: 3.2, off: 0, label: 'Câu thứ hai', kind: 'lyrics', text: 'Câu thứ hai', x: 0.5, y: 0.82, scale: 1, opacity: 1 },
        { id: 'lyr1', track: 'LYR', start: 1.0, dur: 3.5, off: 0, label: 'Xin chào Việt Nam', kind: 'lyrics', text: 'Xin chào Việt Nam', x: 0.5, y: 0.82, scale: 1, opacity: 1 },
      ],
    });

    const hydrated = deserializeProject(legacyV1Json);
    expect(hydrated.migratedLegacyLyrics).toBe(true);
    // Non-lyric clips preserved untouched
    expect(hydrated.clips).toHaveLength(1);
    expect(hydrated.clips[0].id).toBe('a1');
    // Lyric clips migrated in chronological order with exact line bounds
    expect(hydrated.karaoke.lines).toHaveLength(2);
    expect(hydrated.karaoke.source).toBe('file');
    expect(lText(hydrated.karaoke.lines[0])).toBe('Xin chào Việt Nam');
    expect(lStart(hydrated.karaoke.lines[0])).toBeCloseTo(1.0, 3);
    expect(lEnd(hydrated.karaoke.lines[0])).toBeCloseTo(4.5, 3);
    expect(hydrated.karaoke.lines[0].est).toBe(true);
    expect(lText(hydrated.karaoke.lines[1])).toBe('Câu thứ hai');
    expect(lStart(hydrated.karaoke.lines[1])).toBeCloseTo(5.5, 3);
    expect(lEnd(hydrated.karaoke.lines[1])).toBeCloseTo(8.7, 3);
  });

  it('supports full round-trip: load legacy -> edit word timing & style -> save v1 -> reopen -> export ASS/LRC/SRT losslessly', async () => {
    const storage = new MemoryProjectStorageAdapter();
    const legacyV1Json = JSON.stringify({
      version: 1,
      tracks: TRACKS,
      clips: [
        { id: 'v1', track: 'V1', start: 0, dur: 30, off: 0, label: 'bg.png', kind: 'video', x: 0.5, y: 0.5, scale: 1, opacity: 1 },
        { id: 'l1', track: 'LYR', start: 2.0, dur: 4.0, off: 0, label: 'Một hai ba bốn', kind: 'lyrics', text: 'Một hai ba bốn', x: 0.5, y: 0.82, scale: 1, opacity: 1 },
      ],
    });

    // 1. Load legacy v1
    const first = deserializeProject(legacyV1Json);
    expect(first.karaoke.lines).toHaveLength(1);

    // 2. Edit word-level edge, offset, style, countdown, backend metadata
    const editedLines = moveEdge(first.karaoke.lines, first.karaoke.lines[0].id, 1, 2.75);
    const snapshot: NvsKaraokeSnapshot = {
      ...first.karaoke,
      lines: editedLines,
      source: 'backend',
      offset: 0.25,
      style: { ...DEFAULT_STYLE, effect: 'glow', fill: '#ff00aa', unsung: '#eeeeee', y: 0.75, size: 8.5 },
      projectId: '0123456789abcdef0123456789abcdef',
      duration: 185.5,
      title: 'Bài hát thử nghiệm',
      referenceDraft: '[Verse]\nMột hai ba bốn',
      countdown: true,
    };

    // 3. Save to ProjectStorageAdapter as .nvs.json version 1
    const savedObj = serializeProject({ tracks: first.tracks, clips: first.clips }, snapshot);
    expect(savedObj.version).toBe(1);
    expect(savedObj.tracks).toHaveLength(TRACKS.length);
    // Backward-compat: legacy v1 readers still see both V1 clip and mirrored LYR clip
    expect(savedObj.clips.some((c) => c.id === 'v1')).toBe(true);
    const mirroredLyr = savedObj.clips.find((c) => c.track === 'LYR');
    expect(mirroredLyr).toBeDefined();
    expect(mirroredLyr!.start).toBeCloseTo(2.25, 3); // 2.0 + 0.25 offset
    expect(mirroredLyr!.text).toBe('Một hai ba bốn');

    await storage.save('bai-hat-1', JSON.stringify(savedObj));
    expect(await storage.list()).toEqual(['bai-hat-1']);

    // 4. Reopen and verify zero loss of word-level timing, style, offset, or metadata
    const reopened = deserializeProject(await storage.load('bai-hat-1'));
    expect(reopened.migratedLegacyLyrics).toBe(false);
    expect(reopened.clips).toHaveLength(1);
    expect(reopened.clips[0].id).toBe('v1');
    expect(reopened.karaoke.lines).toEqual(editedLines);
    expect(reopened.karaoke.lines[0].words[0].end).toBeCloseTo(2.75, 3);
    expect(reopened.karaoke.lines[0].est).toBe(false);
    expect(reopened.karaoke.offset).toBeCloseTo(0.25, 3);
    expect(reopened.karaoke.style).toEqual(snapshot.style);
    expect(reopened.karaoke.projectId).toBe(snapshot.projectId);
    expect(reopened.karaoke.duration).toBe(185.5);
    expect(reopened.karaoke.title).toBe('Bài hát thử nghiệm');
    expect(reopened.karaoke.referenceDraft).toBe('[Verse]\nMột hai ba bốn');
    expect(reopened.karaoke.countdown).toBe(true);

    // 5. Export formats match byte-for-byte before and after reopen
    expect(toASS(reopened.karaoke.lines, reopened.karaoke.offset)).toBe(toASS(snapshot.lines, snapshot.offset));
    expect(toLRC(reopened.karaoke.lines, reopened.karaoke.offset, true)).toBe(toLRC(snapshot.lines, snapshot.offset, true));
    expect(toSRT(reopened.karaoke.lines, reopened.karaoke.offset)).toBe(toSRT(snapshot.lines, snapshot.offset));
  });

  it('preserves Japanese CJK lines without inserting spaces during round-trip and projection', () => {
    const jp = makeLine('お母さんは怖いですね', 1.2, 5.4, 'ja')!;
    const saved = serializeProject({ tracks: TRACKS, clips: [] }, {
      lines: [jp],
      source: 'backend',
      offset: 0,
      style: DEFAULT_STYLE,
    });
    const reopened = deserializeProject(JSON.stringify(saved));
    expect(reopened.karaoke.lines[0].sep).toBe('');
    expect(lText(reopened.karaoke.lines[0])).toBe('お母さんは怖いですね');
    const projected = linesToTimelineClips(reopened.karaoke.lines);
    expect(projected[0].text).toBe('お母さんは怖いですね');
  });

  it('handles overlapping legacy clips monotonically and rejects malformed JSON or unsupported versions', () => {
    const overlapping: Clip[] = [
      { id: 'c1', track: 'LYR', start: 1, dur: 5, off: 0, label: 'A', kind: 'lyrics', text: 'A', x: 0.5, y: 0.8, scale: 1, opacity: 1 },
      { id: 'c2', track: 'LYR', start: 3, dur: 4, off: 0, label: 'B', kind: 'lyrics', text: 'B', x: 0.5, y: 0.8, scale: 1, opacity: 1 },
    ];
    const migrated = legacyClipsToLines(overlapping);
    expect(lStart(migrated[1])).toBeGreaterThanOrEqual(lEnd(migrated[0]));

    expect(() => deserializeProject('not json')).toThrow(/JSON/);
    expect(() => deserializeProject(JSON.stringify({ version: 2, tracks: [], clips: [] }))).toThrow(/phiên bản/);
    expect(() => deserializeProject(JSON.stringify({ version: 1, tracks: 'bad', clips: [] }))).toThrow(/thiếu danh sách/);
    expect(() => deserializeProject(JSON.stringify({ version: 1, tracks: [null], clips: [] }))).toThrow(/track hợp lệ/);

    // Sanitizes corrupt/null clip entries without throwing NaN/TypeError
    const partial = deserializeProject(JSON.stringify({
      version: 1,
      tracks: [null, TRACKS[0], TRACKS[1]],
      clips: [null, { id: 'bad', track: 'A1', kind: 'audio', start: 'x', dur: 5 }, { id: 'ok', track: 'A1', kind: 'audio', start: 1, dur: 4, off: 0, label: 'a', x: 0.5, y: 0.5, scale: 1, opacity: 1 }],
    }));
    expect(partial.tracks).toHaveLength(2);
    expect(partial.clips).toHaveLength(1);
    expect(partial.clips[0].id).toBe('ok');
  });

  it('store-level canonical flow: insertAt, edit, hydrate, undo/redo and zero duplicate lyric clips in useStudio', () => {
    useStudio.getState().reset();
    useKaraoke.getState().clear();
    expect(useStudio.getState().clips).toHaveLength(0);

    const r1 = useKaraoke.getState().insertAt(1.0, 'Câu đầu tiên', 3.0);
    expect(r1.ok).toBe(true);
    const r2 = useKaraoke.getState().insertAt(6.0, 'Câu thứ ba', 3.0);
    expect(r2.ok).toBe(true);
    // Insert chronologically between line 1 (1..4) and line 3 (6..9)
    const rMid = useKaraoke.getState().insertAt(4.2, 'Câu ở giữa', 3.0);
    expect(rMid.ok).toBe(true);
    expect(useKaraoke.getState().lines.map(lText)).toEqual(['Câu đầu tiên', 'Câu ở giữa', 'Câu thứ ba']);
    expect(lEnd(useKaraoke.getState().lines[1])).toBeLessThanOrEqual(lStart(useKaraoke.getState().lines[2]));

    // Reject inserting inside an existing line
    const overlap = useKaraoke.getState().insertAt(2.0, 'Chồng lời', 2.0);
    expect(overlap.ok).toBe(false);

    // Undo restores prior state cleanly
    useKaraoke.getState().undo();
    expect(useKaraoke.getState().lines.map(lText)).toEqual(['Câu đầu tiên', 'Câu thứ ba']);

    // Serialize -> clear -> deserialize -> hydrate preserves exact store state
    const k = useKaraoke.getState();
    const json = JSON.stringify(serializeProject(useStudio.getState(), {
      lines: k.lines, source: k.source, offset: 0.15, style: k.style, countdown: true, title: 'Demo',
    }));
    useStudio.getState().reset();
    useKaraoke.getState().clear();
    const hydrated = deserializeProject(json);
    useStudio.getState().set({ tracks: hydrated.tracks, clips: hydrated.clips });
    useKaraoke.getState().hydrate(hydrated.karaoke);

    expect(useStudio.getState().clips).toHaveLength(0);
    expect(useKaraoke.getState().lines.map(lText)).toEqual(['Câu đầu tiên', 'Câu thứ ba']);
    expect(useKaraoke.getState().offset).toBeCloseTo(0.15, 3);
    expect(useKaraoke.getState().countdown).toBe(true);
    expect(useKaraoke.getState().title).toBe('Demo');
  });
});
