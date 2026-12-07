import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cpu, Download, FilePlus, FolderOpen, Redo2, RefreshCw, Save, Settings, Undo2, Wand2 } from 'lucide-react';
import { useStudio } from '../store';
import { t } from '../i18n';
import { useKaraoke } from '../karaokeStore';
import { BackendClient, type BackendSystemInfo } from '../backend';
import { deserializeProject, serializeProject } from '../project';

export function saveProject() {
  const s = useStudio.getState();
  const k = useKaraoke.getState();
  const data = serializeProject(s, {
    lines: k.lines,
    source: k.source,
    offset: k.offset,
    style: k.style,
    projectId: k.projectId,
    duration: k.duration,
    title: k.title,
    referenceDraft: k.referenceDraft,
    countdown: k.countdown,
  });
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  const a = document.createElement('a'); a.href = url; a.download = 'du-an.nvs.json'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  s.notify('Đã lưu dự án .nvs.json (gồm timeline và toàn bộ lời Karaoke).');
}
function formatTelemetry(info: BackendSystemInfo): string {
  const gpuPart = info.cuda && info.gpu
    ? `${info.gpu}${info.vram_total_mb ? ` (${info.vram_free_mb ?? '?'} / ${info.vram_total_mb} MB VRAM)` : ''}`
    : info.torch ? 'CPU (chưa bật CUDA)' : 'Chưa cài AI';
  const ramPart = info.ram_total_mb
    ? ` · RAM ${info.ram_free_mb !== null && info.ram_free_mb !== undefined ? (info.ram_free_mb / 1024).toFixed(1) : '?'}/${(info.ram_total_mb / 1024).toFixed(1)} GB`
    : '';
  const cpuPart = info.cpu_threads ? ` · ${info.cpu_threads} luồng` : '';
  const ffPart = info.ffmpeg && info.ffprobe ? '' : ' · THIẾU FFmpeg';
  return `${gpuPart}${ramPart}${cpuPart}${ffPart}`;
}
export default function TopBar() {
  const s = useStudio(); const k = useKaraoke(); const open = useRef<HTMLInputElement>(null);
  const client = useMemo(() => new BackendClient(), []);
  const sysCtl = useRef<AbortController | null>(null);
  const [sysState, setSysState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [sysInfo, setSysInfo] = useState<BackendSystemInfo | null>(null);
  const [sysError, setSysError] = useState('');
  const refreshSystem = useCallback(async () => {
    sysCtl.current?.abort();
    const ac = new AbortController();
    sysCtl.current = ac;
    setSysState('loading'); setSysError('');
    try {
      const info = await client.system(ac.signal);
      if (sysCtl.current !== ac) return;
      setSysInfo(info); setSysState('ok');
    } catch (e) {
      if (sysCtl.current !== ac || (e as Error).name === 'AbortError') return;
      setSysInfo(null); setSysState('error'); setSysError((e as Error).message);
    } finally {
      if (sysCtl.current === ac) sysCtl.current = null;
    }
  }, [client]);
  useEffect(() => {
    void refreshSystem();
    return () => { sysCtl.current?.abort(); sysCtl.current = null; };
  }, [refreshSystem]);
  const useKarUndo = s.bottomTab === 'karaoke' || (s.sel === undefined && k.sel !== undefined);
  const canUndo = useKarUndo ? k.past.length > 0 : s.past.length > 0;
  const canRedo = useKarUndo ? k.future.length > 0 : s.future.length > 0;
  const doUndo = () => (useKarUndo ? k.undo() : s.undo());
  const doRedo = () => (useKarUndo ? k.redo() : s.redo());
  const nope = (what: string) => s.notify(`${what}: ${t('unsupported')}`);
  const onOpen = async (f?: File) => {
    if (!f) return;
    try {
      const hydrated = deserializeProject(await f.text());
      s.set({ tracks: hydrated.tracks, clips: hydrated.clips, past: [], future: [], playhead: 0, playing: false, sel: undefined });
      useKaraoke.getState().hydrate(hydrated.karaoke);
      s.notify(
        hydrated.migratedLegacyLyrics
          ? `Đã mở dự án v1 cũ và chuyển ${hydrated.karaoke.lines.length} câu lời sang Karaoke Editor.`
          : 'Đã mở dự án .nvs.json (giữ nguyên lời Karaoke và timeline).',
      );
    } catch (e) { s.notify((e as Error).message || 'Không mở được file dự án này.'); }
  };
  return (
    <header className="flex items-center gap-2 px-3 h-12 bg-pane border-b border-line">
      <div className="flex items-center gap-2 mr-3"><div className="w-7 h-7 rounded-lg bg-gradient-to-br from-vio to-mag grid place-items-center font-black text-xs">N</div>
        <div className="leading-tight"><b className="tracking-wide">NVS Karaoke Studio</b> <span className="text-cy text-[10px] font-bold">PRO</span></div></div>
      <button className="btn" title="Dự án mới" onClick={() => { s.reset(); useKaraoke.getState().clear(); s.notify('Đã tạo dự án mới.'); }}><FilePlus size={15} />{t('tb.new')}</button>
      <button className="btn" title="Mở dự án (.nvs.json)" onClick={() => open.current?.click()}><FolderOpen size={15} />{t('tb.open')}</button>
      <input ref={open} type="file" accept=".json" hidden onChange={(e) => { void onOpen(e.target.files?.[0]); e.target.value = ''; }} />
      <button className="btn" title="Lưu (Ctrl+S)" onClick={saveProject}><Save size={15} />{t('tb.save')}</button>
      <span className="w-px h-6 bg-line mx-1" />
      <button className="btn" title="Hoàn tác (Ctrl+Z)" disabled={!canUndo} onClick={doUndo}><Undo2 size={15} /></button>
      <button className="btn" title="Làm lại (Ctrl+Y)" disabled={!canRedo} onClick={doRedo}><Redo2 size={15} /></button>
      <span className="w-px h-6 bg-line mx-1" />
      <button className="btn" title="Auto Karaoke Wizard (engine MOCK hoặc backend local_studio)" onClick={() => s.set({ wizard: true })}><Wand2 size={15} />{t('tb.auto')}</button>
      <div className="flex-1" />
      <div className="flex items-center gap-1.5 text-[11px]" title={sysInfo ? `Backend Python ${sysInfo.python_version ?? ''} · Cache: ${sysInfo.model_cache ?? ''}` : (sysError || 'Đang truy vấn /api/system từ backend local_studio')}>
        <Cpu size={14} className={sysState === 'ok' ? 'text-cy' : sysState === 'error' ? 'text-amber-400' : 'text-mute'} />
        <span className={sysState === 'error' ? 'text-amber-300' : 'text-mute'}>
          {sysState === 'loading' ? 'Đang kiểm tra hệ thống…' : sysState === 'ok' && sysInfo ? formatTelemetry(sysInfo) : 'Backend chưa kết nối (chạy windows\\start.bat)'}
        </span>
        <button className="btn !p-1" title="Cập nhật thông số phần cứng từ backend (/api/system)" disabled={sysState === 'loading'} onClick={() => void refreshSystem()}><RefreshCw size={12} className={sysState === 'loading' ? 'animate-spin' : ''} /></button>
      </div>
      <button className="btn" title="Xuất MP4, phụ đề và backup qua local_studio" onClick={() => s.set({ renderDialog: true })}><Download size={15} />{t('tb.export')}</button>
      <button className="btn" title="Cài đặt" onClick={() => nope('Cài đặt')}><Settings size={15} /></button>
    </header>
  );
}
