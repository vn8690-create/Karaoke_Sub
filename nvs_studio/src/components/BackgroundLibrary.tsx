import { useEffect, useMemo, useRef, useState } from 'react';
import { FolderSearch, Globe, KeyRound, Loader2, X } from 'lucide-react';
import {
  BackendClient,
  type BackgroundAsset,
  type BackgroundProvider,
  type BackendBackgroundInfo,
} from '../backend';
import { useKaraoke } from '../karaokeStore';
import { useStudio } from '../store';

function safeHttpUrl(value?: string | null): string | null {
  if (!value) return null;
  try {
    const u = new URL(value, window.location.origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch { return null; }
}

export default function BackgroundLibrary() {
  const studio = useStudio();
  const karaoke = useKaraoke();
  const client = useMemo(() => new BackendClient(), []);
  const ctl = useRef<AbortController | null>(null);

  const [mode, setMode] = useState<'online' | 'local'>('online');
  const [provider, setProvider] = useState<'commons' | 'pexels'>('commons');
  const [providers, setProviders] = useState<BackgroundProvider[]>([]);
  const [query, setQuery] = useState('nature landscape');
  const [folder, setFolder] = useState('');
  const [recursive, setRecursive] = useState(false);
  const [pexelsKey, setPexelsKey] = useState('');
  const [assets, setAssets] = useState<BackgroundAsset[]>([]);
  const [currentBg, setCurrentBg] = useState<BackendBackgroundInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  const pid = karaoke.projectId;
  const providerReady = provider === 'commons' || Boolean(providers.find((p) => p.id === provider)?.configured);

  useEffect(() => {
    const ac = new AbortController();
    client.backgroundProviders(ac.signal)
      .then((res) => setProviders(res.providers || []))
      .catch(() => setProviders([]));
    if (pid) {
      client.project(pid, ac.signal)
        .then((p) => setCurrentBg(p.background_info ?? null))
        .catch(() => undefined);
    } else {
      setCurrentBg(null);
    }
    return () => ac.abort();
  }, [client, pid]);

  useEffect(() => {
    return () => {
      const active = ctl.current;
      ctl.current = null;
      active?.abort();
    };
  }, [pid]);

  const cancel = () => {
    const active = ctl.current;
    ctl.current = null;
    active?.abort();
    setBusy(false);
    setStatus('Đã hủy tác vụ tìm/gắn nền.');
  };

  const saveKey = async () => {
    if (!pexelsKey.trim() || busy) return;
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatus('Đang lưu khóa Pexels cục bộ…');
    try {
      const res = await client.saveBackgroundSettings(pexelsKey.trim(), ac.signal);
      if (ctl.current !== ac) return;
      setProviders(res.providers || []);
      setPexelsKey('');
      setStatus('Đã lưu Pexels API key vào cấu hình cục bộ.');
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name !== 'AbortError') setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const searchOnline = async () => {
    if (!query.trim() || busy) return;
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatus('Đang tìm video nền online…');
    try {
      const res = await client.searchOnlineBackgrounds(query.trim(), provider, 6, ac.signal);
      if (ctl.current !== ac) return;
      setAssets(res.assets || []);
      setStatus(res.assets?.length ? `Tìm thấy ${res.assets.length} clip nền.` : 'Không tìm thấy video phù hợp.');
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatus('Đã hủy tìm kiếm.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const scanLocal = async () => {
    if (!folder.trim() || busy) return;
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatus('Đang quét thư mục video local…');
    try {
      const res = await client.scanLocalBackgrounds(folder.trim(), recursive, ac.signal);
      if (ctl.current !== ac) return;
      setAssets(res.assets || []);
      setStatus(res.assets?.length ? `Tìm thấy ${res.assets.length} tệp nền local.` : 'Thư mục không có video hợp lệ.');
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatus('Đã hủy quét thư mục.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const attachAsset = async (assetId: string) => {
    if (!pid) { setError('Cần mở dự án backend trước khi gắn nền.'); return; }
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatus('Đang tải và kiểm tra video nền cho dự án…');
    try {
      await client.applyBackground(pid, { mode: 'selected', asset_id: assetId }, ac.signal);
      const done = await client.wait(pid, (p) => { if (ctl.current === ac) setStatus(p.message || 'Đang chuẩn bị nền…'); }, ac.signal, 500);
      if (ctl.current !== ac) return;
      setCurrentBg(done.background_info ?? null);
      setStatus('Đã gắn nền cho dự án backend thành công.');
      studio.notify('Đã cập nhật video nền cho dự án backend.');
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatus('Đã hủy chờ gắn nền.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  return (
    <div className="p-2 flex flex-col gap-2 min-h-0 flex-1 overflow-auto text-xs">
      <div className="flex gap-1">
        <button className={`btn flex-1 justify-center !py-1 ${mode === 'online' ? '!border-cy text-cy' : ''}`} onClick={() => setMode('online')}><Globe size={13} />Online</button>
        <button className={`btn flex-1 justify-center !py-1 ${mode === 'local' ? '!border-cy text-cy' : ''}`} onClick={() => setMode('local')}><FolderSearch size={13} />Thư mục máy</button>
      </div>

      {!pid && <p className="text-amber-300 text-[11px]">Mở dự án trong Auto Karaoke → Backend để gắn nền cho bản xuất MP4.</p>}

      {currentBg && (
        <div className="p-2 rounded-lg bg-pane2 border border-line text-[11px]">
          <div className="font-bold text-cy truncate">Nền đang dùng: {currentBg.title || 'Video nền'}</div>
          <div className="text-mute truncate">{[currentBg.provider, currentBg.author, currentBg.license].filter(Boolean).join(' · ')}</div>
        </div>
      )}

      {mode === 'online' ? (
        <div className="flex flex-col gap-1.5">
          <select value={provider} disabled={busy} onChange={(e) => setProvider(e.target.value as 'commons' | 'pexels')} className="bg-ink border border-line rounded px-2 py-1">
            <option value="commons">Wikimedia Commons (không cần key)</option>
            <option value="pexels">Pexels {providers.find((p) => p.id === 'pexels')?.configured ? '(đã có key)' : '(cần API key)'}</option>
          </select>
          {provider === 'pexels' && (
            <div className="flex gap-1">
              <input type="password" value={pexelsKey} disabled={busy} onChange={(e) => setPexelsKey(e.target.value)} placeholder="Nhập Pexels API key…" className="flex-1 min-w-0 bg-ink border border-line rounded px-2 py-1" />
              <button className="btn !px-2" disabled={busy || !pexelsKey.trim()} onClick={() => void saveKey()} title="Lưu key vào máy"><KeyRound size={12} /></button>
            </div>
          )}
          <div className="flex gap-1">
            <input value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && void searchOnline()} placeholder="Từ khóa video nền…" className="flex-1 min-w-0 bg-ink border border-line rounded px-2 py-1" />
            <button className="btn pri !px-2" disabled={busy || !query.trim() || !providerReady} onClick={() => void searchOnline()}>Tìm</button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <input value={folder} disabled={busy} onChange={(e) => setFolder(e.target.value)} placeholder="Đường dẫn thư mục video trên máy…" className="bg-ink border border-line rounded px-2 py-1" />
          <label className="flex items-center gap-1.5 text-[11px] text-mute"><input type="checkbox" checked={recursive} disabled={busy} onChange={(e) => setRecursive(e.target.checked)} /> Quét cả thư mục con</label>
          <button className="btn pri justify-center" disabled={busy || !folder.trim()} onClick={() => void scanLocal()}>Quét thư mục</button>
        </div>
      )}

      {(busy || status) && (
        <div className="flex items-center gap-1.5 text-[11px] text-mute">
          {busy && <Loader2 size={12} className="animate-spin text-cy shrink-0" />}
          <span className="flex-1">{status}</span>
          {busy && <button className="btn !p-0.5" onClick={cancel} title="Hủy"><X size={12} /></button>}
        </div>
      )}
      {error && <div role="alert" className="text-pink-300 text-[11px]">{error}</div>}

      <div className="flex flex-col gap-2">
        {assets.map((asset) => {
          const preview = safeHttpUrl(asset.preview_url);
          const source = safeHttpUrl(asset.source_url);
          return (
            <article key={asset.id} className="rounded-lg bg-pane2 border border-line p-2 flex flex-col gap-1.5">
              {preview && (asset.provider === 'local'
                ? <video src={preview} muted preload="none" controls className="w-full h-24 rounded object-cover bg-ink" />
                : <img src={preview} alt={asset.title || 'Video nền'} loading="lazy" className="w-full h-24 rounded object-cover bg-ink" />)}
              <div className="font-semibold truncate" title={asset.title}>{asset.title || 'Video nền'}</div>
              <div className="text-[10px] text-mute truncate">{[asset.author, asset.license].filter(Boolean).join(' · ') || asset.provider}</div>
              <div className="flex items-center gap-1.5">
                <button className="btn pri flex-1 justify-center !py-1" disabled={busy || !pid} onClick={() => void attachAsset(asset.id)}>Dùng nền này</button>
                {source && <a href={source} target="_blank" rel="noopener noreferrer" className="btn !py-1 !px-2 text-[10px]">Nguồn</a>}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
