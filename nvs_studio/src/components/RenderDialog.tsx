import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Loader2, Upload, X } from 'lucide-react';
import { BackendClient, type BackendProject, type RenderOptions, type SubtitleOptions } from '../backend';
import { useKaraoke } from '../karaokeStore';
import { attachBackendAudio } from '../media';
import { useStudio } from '../store';

export default function RenderDialog() {
  const studio = useStudio(), karaoke = useKaraoke(), client = useMemo(() => new BackendClient(), []);
  const [project, setProject] = useState<BackendProject | null>(null);
  const [resolution, setResolution] = useState<'720p' | '1080p'>('1080p');
  const [mode, setMode] = useState<'original' | 'instrumental' | 'silent'>('original');
  const [busy, setBusy] = useState(false), [rendering, setRendering] = useState(false), [error, setError] = useState('');
  const [progress, setProgress] = useState(0), [message, setMessage] = useState('');
  const [completed, setCompleted] = useState(false);
  const control = useRef<AbortController | null>(null);
  const pid = karaoke.projectId;

  const loadedId = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!studio.renderDialog || !pid) return;
    if (loadedId.current === pid) return;
    const ac = new AbortController();
    setError(''); setCompleted(false); setProgress(0); setMessage('Đang kiểm tra dự án backend…');
    client.project(pid, ac.signal).then((p) => {
      if (ac.signal.aborted) return;
      loadedId.current = p.id;
      setProject(p); setMessage(p.status === 'ready' ? 'Đã kết nối backend.' : (p.message || p.status));
      setMode(p.files.instrumental ? 'instrumental' : 'original');
    }).catch((e) => {
      if (!ac.signal.aborted) setError((e as Error).message);
    });
    return () => ac.abort();
  }, [client, pid, studio.renderDialog]);

  useEffect(() => {
    if (!studio.renderDialog) loadedId.current = undefined;
  }, [studio.renderDialog]);

  if (!studio.renderDialog) return null;

  const styleOptions = (): SubtitleOptions => ({
    resolution,
    font_size: 54, font_family: 'Arial',
    text_color: karaoke.style.unsung, highlight_color: karaoke.style.fill,
    position: karaoke.style.y <= 0.38 ? 'top' : karaoke.style.y < 0.63 ? 'center' : 'bottom',
    margin_percent: 9,
    countdown: karaoke.countdown,
  });

  const restoreZip = async (file?: File) => {
    if (!file || busy) return;
    const ac = new AbortController();
    control.current = ac;
    setError(''); setCompleted(false); setBusy(true); setMessage('Đang khôi phục dự án từ file ZIP…');
    try {
      const restored = await client.importBackup(file, ac.signal);
      if (control.current !== ac) return;
      loadedId.current = restored.id;
      setProject(restored);
      setMode(restored.files.instrumental ? 'instrumental' : 'original');
      karaoke.load(client.linesOf(restored), 'backend', { projectId: restored.id, duration: restored.duration, title: restored.title });
      try { await attachBackendAudio(client, restored, ac.signal); } catch (audioErr) {
        if ((audioErr as Error).name === 'AbortError' || ac.signal.aborted) throw audioErr;
        studio.notify((audioErr as Error).message);
      }
      if (control.current !== ac || ac.signal.aborted) return;
      setMessage(`Đã khôi phục dự án "${restored.title || restored.id}" từ ZIP và nạp lại âm thanh.`);
      studio.notify('Đã khôi phục dự án ZIP trên backend.');
    } catch (e) {
      if (control.current !== ac) return;
      setError((e as Error).name === 'AbortError' ? 'Đã hủy khôi phục ZIP.' : (e as Error).message);
    } finally { if (control.current === ac) { setBusy(false); control.current = null; } }
  };

  const check = () => {
    if (!pid) throw new Error('Chưa có dự án backend. Mở Auto Karaoke → Backend để tạo hoặc chọn bài hát trước.');
    if (karaoke.source === 'mock') throw new Error('Lời đang là MOCK. Không thể xuất video từ dữ liệu AI giả lập.');
    if (karaoke.dirty || karaoke.offset !== 0) throw new Error('Hãy bấm Lưu backend trong Karaoke Editor trước khi xuất video.');
    if (!karaoke.lines.length) throw new Error('Dự án chưa có lời Karaoke. Hãy căn lời hoặc nhập lời rồi lưu backend.');
    if (!project?.files.audio) throw new Error('Dự án backend không có file audio.');
    return pid;
  };

  const render = async () => {
    setError(''); setCompleted(false); setProgress(0);
    let id: string;
    try { id = check(); } catch (e) { setError((e as Error).message); return; }
    const ac = new AbortController();
    control.current = ac;
    setBusy(true); setRendering(true);
    try {
      setMessage('Gửi yêu cầu xuất MP4…');
      await client.render(id, { ...styleOptions(), audio_mode: mode }, ac.signal);
      const result = await client.wait(id, (p) => {
        if (control.current !== ac) return;
        setProgress(Math.round(p.progress || 0));
        setMessage(p.message || p.status);
      }, ac.signal, 600);
      if (control.current !== ac) return;
      setProject(result);
      if (!result.files.video) throw new Error('Backend báo hoàn tất nhưng không có file MP4.');
      const quality = await client.quality(id);
      if (!quality.ok) throw new Error('Video cần kiểm tra: ' + quality.issues.map((i) => i.message).join('; '));
      setCompleted(true); setMessage('Đã xuất MP4 và kiểm tra chất lượng thành công.');
    } catch (e) {
      if (control.current === ac) setError((e as Error).name === 'AbortError' ? 'Đã dừng theo dõi tác vụ.' : (e as Error).message);
    } finally { if (control.current === ac) { setBusy(false); setRendering(false); control.current = null; } }
  };

  const subtitles = async () => {
    setError(''); setCompleted(false);
    let id: string;
    try { id = check(); } catch (e) { setError((e as Error).message); return; }
    const ac = new AbortController();
    control.current = ac;
    setBusy(true);
    try {
      setMessage('Đang tạo LRC, SRT, ASS…');
      const p = await client.subtitles(id, styleOptions(), ac.signal);
      if (control.current !== ac) return;
      setProject(p); setMessage('Đã xuất phụ đề trên backend.');
    } catch (e) {
      if (control.current === ac) setError((e as Error).name === 'AbortError' ? 'Đã hủy tạo phụ đề.' : (e as Error).message);
    } finally { if (control.current === ac) { setBusy(false); control.current = null; } }
  };

  const cancel = async () => {
    if (!pid || !rendering) return;
    try {
      setMessage('Đang gửi lệnh hủy FFmpeg…');
      await client.cancelRender(pid);
      // Keep polling until backend reports cancelled, then allow retry.
    } catch (e) { setError((e as Error).message); }
  };

  const close = () => {
    if (busy) { setError('Đang xử lý. Hãy hủy render hoặc đợi hoàn tất trước khi đóng.'); return; }
    studio.set({ renderDialog: false });
  };
  const url = (name?: string) => pid && name ? client.fileUrl(pid, name) : undefined;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-label="Xuất video từ backend" className="w-[640px] max-w-full bg-pane border border-line rounded-xl shadow-2xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between"><h2 className="font-bold text-lg">Xuất Karaoke bằng FFmpeg thật</h2><button className="btn" onClick={close} disabled={busy} title="Đóng"><X size={15}/></button></div>
        {!pid && <p role="alert" className="text-amber-400">Chưa mở dự án backend. Nhấn Auto Karaoke, chọn Backend local_studio và tạo/mở dự án trước.</p>}
        {pid && <p className="text-xs text-mute">Dự án: {project?.title || karaoke.title || pid} · {project?.duration?.toFixed(1) || '?'} giây · {project?.status || 'đang kiểm tra'}</p>}
        <div className="flex flex-wrap gap-3 items-end">
          <label className="flex flex-col gap-1 text-xs">Độ phân giải<select className="bg-ink border border-line rounded p-2" disabled={busy} value={resolution} onChange={(e) => setResolution(e.target.value as '720p' | '1080p')}><option value="720p">1280×720</option><option value="1080p">1920×1080</option></select></label>
          <label className="flex flex-col gap-1 text-xs">Âm thanh<select className="bg-ink border border-line rounded p-2" disabled={busy} value={mode} onChange={(e) => setMode(e.target.value as RenderOptions['audio_mode'])}><option value="original">Nhạc gốc</option><option value="instrumental" disabled={!project?.files.instrumental}>Nhạc beat đã tách</option><option value="silent">Không tiếng</option></select></label>
          <label className="flex items-center gap-2 text-xs pb-2 cursor-pointer">
            <input type="checkbox" disabled={busy} checked={karaoke.countdown} onChange={(e) => karaoke.set({ countdown: e.target.checked })} />
            3 nốt nhạc vào lời (♪ ♪ ♪)
          </label>
        </div>
        <p className="text-xs text-mute">Backend hiện xuất chữ Karaoke tô quét theo từng từ (ASS). Các hiệu ứng phóng to, nhún và glow trên canvas chưa được kết xuất vào MP4.</p>
        <div className="h-2 rounded bg-ink"><div className="h-2 rounded bg-gradient-to-r from-vio to-mag" style={{width: String(progress) + '%'}} /></div>
        <div className="min-h-6 text-xs flex items-center gap-2">{busy && <Loader2 size={15} className="animate-spin" />}{message}</div>
        {error && <p role="alert" className="text-pink-300 text-xs">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <button className="btn pri" disabled={busy || !pid} onClick={() => void render()}>Xuất MP4</button>
          <button className="btn" disabled={busy || !pid} onClick={() => void subtitles()}>Tạo LRC / SRT / ASS</button>
          {rendering && <button className="btn" onClick={() => void cancel()}>Hủy render</button>}
          {busy && !rendering && <button className="btn" onClick={() => control.current?.abort()}>Hủy</button>}
          {completed && project?.files.video && <a className="btn pri" href={url(project.files.video)} download><Download size={14}/> Tải MP4</a>}
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          {!!project && (['ass', 'srt', 'lrc'] as const).map((kind) => project.files[kind] && <a key={kind} className="btn" href={url(project.files[kind])} download>Tải {kind.toUpperCase()}</a>)}
          {!!project && <a className="btn" href={client.backupUrl(project.id)} download>Tải ZIP dự án</a>}
          <label className={`btn cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}>
            <Upload size={13} /> Khôi phục ZIP dự án
            <input type="file" accept=".zip,application/zip" hidden disabled={busy} onChange={(e) => { void restoreZip(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
      </section>
    </div>
  );
}
