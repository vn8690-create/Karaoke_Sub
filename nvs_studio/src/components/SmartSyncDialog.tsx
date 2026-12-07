import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Loader2, Play, RotateCcw, Sparkles, X } from 'lucide-react';
import { BackendClient, type BackendProject, type SmartSyncPreviewResult, type SmartSyncRow } from '../backend';
import { useKaraoke } from '../karaokeStore';
import { useStudio } from '../store';

const STATUS_META: Record<SmartSyncRow['status'], { label: string; badge: string; box: string }> = {
  safe: { label: 'Xanh · giữ mốc', badge: 'bg-emerald-700 text-white', box: 'border-emerald-700/70 bg-emerald-950/20' },
  review: { label: 'Vàng · cần duyệt', badge: 'bg-amber-600 text-white', box: 'border-amber-600/70 bg-amber-950/20' },
  blocked: { label: 'Đỏ · chưa ghép', badge: 'bg-rose-700 text-white', box: 'border-rose-700/70 bg-rose-950/20' },
  same: { label: 'Không đổi', badge: 'bg-slate-600 text-white', box: 'border-line bg-pane2' },
};

export default function SmartSyncDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const karaoke = useKaraoke();
  const studio = useStudio();
  const client = useMemo(() => new BackendClient(), []);
  const ctl = useRef<AbortController | null>(null);

  const [project, setProject] = useState<BackendProject | null>(null);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<SmartSyncPreviewResult | null>(null);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [error, setError] = useState('');

  const pid = karaoke.projectId;

  useEffect(() => {
    if (!open || !pid) return;
    setError('');
    setStatusMsg('Đang tải trạng thái dự án từ backend…');
    setPreview(null);
    setSelected({});
    const ac = new AbortController();
    ctl.current?.abort();
    ctl.current = ac;
    setBusy(true);
    client.project(pid, ac.signal)
      .then((p) => {
        if (ctl.current !== ac) return;
        setProject(p);
        setText(useKaraoke.getState().referenceDraft || p.reference_lyrics?.raw_text || '');
        setStatusMsg(p.smart_sync?.can_undo ? 'Có thể hoàn tác bản Smart Sync gần nhất.' : 'Nhập hoặc tải TXT chuẩn rồi bấm Xem trước.');
      })
      .catch((e) => {
        if (ctl.current !== ac) return;
        if ((e as Error).name !== 'AbortError') setError((e as Error).message);
      })
      .finally(() => {
        if (ctl.current === ac) { setBusy(false); ctl.current = null; }
      });
    return () => {
      ac.abort();
      if (ctl.current === ac) ctl.current = null;
    };
  }, [open, pid, client]);

  if (!open) return null;

  const cancel = () => {
    const active = ctl.current;
    ctl.current = null;
    active?.abort();
    setBusy(false);
    setStatusMsg('Đã hủy thao tác đang chờ.');
  };

  const close = () => {
    cancel();
    onClose();
  };

  const importTxt = async (file?: File) => {
    if (!file) return;
    try {
      const content = await file.text();
      if (!content.trim() || content.includes('\uFFFD')) throw new Error('TXT rỗng hoặc không phải UTF-8. Hãy lưu dạng UTF-8 rồi thử lại.');
      setText(content);
      karaoke.set({ referenceDraft: content });
      setPreview(null);
      setError('');
      setStatusMsg(`Đã nạp ${file.name}. Nhấn "Xem trước Smart Sync" để so khớp.`);
    } catch (e) { setError((e as Error).message); }
  };

  const runPreview = async () => {
    if (!pid) return;
    if (karaoke.dirty || karaoke.offset !== 0) {
      setError('Hãy bấm "Lưu backend" trong Karaoke Editor trước khi chạy Smart Sync.');
      return;
    }
    if (!text.trim()) {
      setError('Hãy nhập hoặc tải lên lời chuẩn TXT trước.');
      return;
    }
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatusMsg('Đang lưu lời chuẩn và phân tích so khớp…');
    try {
      const saved = await client.saveReference(pid, text, ac.signal);
      if (ctl.current !== ac) return;
      setProject(saved);
      karaoke.set({ referenceDraft: text });
      const res = await client.smartSyncPreview(pid, ac.signal);
      if (ctl.current !== ac) return;
      setPreview(res);
      const initial: Record<string, boolean> = {};
      for (const row of res.items) if (row.status === 'safe') initial[row.id] = true;
      setSelected(initial);
      setStatusMsg(
        `Xong: ${res.counts.safe} câu xanh · ${res.counts.review} câu vàng · ${res.counts.blocked} câu đỏ · ${res.counts.same} không đổi.`,
      );
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatusMsg('Đã hủy xem trước Smart Sync.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const selectedIds = preview ? preview.items.filter((r) => (r.status === 'safe' || r.status === 'review') && selected[r.id]).map((r) => r.id) : [];

  const runApply = async () => {
    if (!pid || !preview || !selectedIds.length) return;
    const reviewCount = preview.items.filter((r) => r.status === 'review' && selected[r.id]).length;
    if (reviewCount > 0 && !window.confirm(`Bạn đã chọn ${reviewCount} câu VÀNG có thể ước lượng cục bộ mốc từ. Áp dụng rồi nghe kiểm tra lại?`)) return;
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatusMsg('Đang áp dụng các câu đã duyệt lên backend…');
    try {
      const updated = await client.smartSyncApply(pid, preview.revision, selectedIds, ac.signal);
      if (ctl.current !== ac) return;
      setProject(updated);
      setPreview(null);
      setSelected({});
      karaoke.load(client.linesOf(updated), 'backend', { projectId: updated.id, duration: updated.duration, title: updated.title });
      karaoke.set({ referenceDraft: text });
      studio.notify(`Smart Sync đã cập nhật ${selectedIds.length} câu; có thể hoàn tác nếu cần.`);
      setStatusMsg(`Đã áp dụng ${selectedIds.length} câu thành công.`);
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatusMsg('Đã hủy theo dõi áp dụng.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const runUndo = async () => {
    if (!pid || !project?.smart_sync?.can_undo) return;
    ctl.current?.abort();
    const ac = new AbortController(); ctl.current = ac;
    setBusy(true); setError(''); setStatusMsg('Đang hoàn tác Smart Sync trên backend…');
    try {
      const restored = await client.smartSyncUndo(pid, ac.signal);
      if (ctl.current !== ac) return;
      setProject(restored);
      setPreview(null);
      karaoke.load(client.linesOf(restored), 'backend', { projectId: restored.id, duration: restored.duration, title: restored.title });
      studio.notify('Đã hoàn tác Smart Sync và khôi phục mốc thời gian trước đó.');
      setStatusMsg('Đã hoàn tác Smart Sync thành công.');
    } catch (e) {
      if (ctl.current !== ac) return;
      if ((e as Error).name === 'AbortError') setStatusMsg('Đã hủy thao tác hoàn tác.');
      else setError((e as Error).message);
    } finally { if (ctl.current === ac) { setBusy(false); ctl.current = null; } }
  };

  const auditionAt = (start?: number, end?: number) => {
    if (start === undefined) return;
    studio.set({ playhead: Math.max(0, start + karaoke.offset - 0.2), playing: true });
    if (end !== undefined) karaoke.set({ auditionEnd: end + karaoke.offset + 0.2 });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 grid place-items-center p-4" role="presentation">
      <section role="dialog" aria-modal="true" aria-label="Smart Lyrics Sync" className="w-[820px] max-w-full max-h-[90vh] bg-pane border border-line rounded-xl shadow-2xl flex flex-col">
        <div className="flex items-center gap-2 px-4 py-3 border-b border-line">
          <Sparkles size={16} className="text-cy" />
          <h2 className="font-bold text-base">Smart Lyrics Sync (ghép TXT giữ nguyên mốc cũ)</h2>
          <span className="flex-1" />
          <button className="btn !p-1" onClick={close} title="Đóng"><X size={16} /></button>
        </div>
        <div className="p-4 overflow-auto flex-1 flex flex-col gap-3">
          {!pid && <p role="alert" className="text-amber-400 text-xs">Chưa có dự án backend. Hãy mở dự án qua Auto Karaoke → Backend trước.</p>}
          {(karaoke.dirty || karaoke.offset !== 0) && (
            <p role="alert" className="text-amber-300 text-xs">Lời đang chỉnh chưa lưu lên backend. Bấm "Lưu backend" trong Karaoke Editor trước khi dùng Smart Sync.</p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="btn cursor-pointer">
              Nạp TXT UTF-8
              <input type="file" accept=".txt,text/plain" hidden disabled={busy} onChange={(e) => { void importTxt(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <button className="btn pri" disabled={busy || !pid || !text.trim() || karaoke.dirty || karaoke.offset !== 0} onClick={() => void runPreview()}>
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Xem trước Smart Sync
            </button>
            {project?.smart_sync?.can_undo && (
              <button className="btn" disabled={busy || karaoke.dirty || karaoke.offset !== 0} onClick={() => void runUndo()}>
                <RotateCcw size={13} /> Hoàn tác Smart Sync
              </button>
            )}
            {busy && <button className="btn" onClick={cancel}>Hủy</button>}
          </div>
          <textarea
            value={text}
            disabled={busy}
            onChange={(e) => { setText(e.target.value); setPreview(null); }}
            placeholder="Dán hoặc nạp lời chuẩn TXT (mỗi câu một dòng; nhãn [Verse]/[Chorus] sẽ tự bỏ qua)."
            className="h-28 bg-ink border border-line rounded-lg p-2 text-xs"
          />
          {statusMsg && <div className="text-xs text-mute flex items-center gap-2">{busy && <Loader2 size={13} className="animate-spin text-cy" />}{statusMsg}</div>}
          {error && <div role="alert" className="p-2.5 rounded-lg border border-mag text-pink-200 text-xs">{error}</div>}
          {preview && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="px-2 py-0.5 rounded bg-emerald-700">Xanh: {preview.counts.safe}</span>
                <span className="px-2 py-0.5 rounded bg-amber-600">Vàng: {preview.counts.review}</span>
                <span className="px-2 py-0.5 rounded bg-rose-700">Đỏ: {preview.counts.blocked}</span>
                <span className="px-2 py-0.5 rounded bg-slate-600">Đúng sẵn: {preview.counts.same}</span>
                <span className="flex-1" />
                <button className="btn pri" disabled={busy || !selectedIds.length} onClick={() => void runApply()}>
                  <Check size={13} /> Áp dụng {selectedIds.length} câu đã chọn
                </button>
              </div>
              <div className="flex flex-col gap-2 max-h-72 overflow-auto pr-1">
                {preview.items.map((row) => {
                  const meta = STATUS_META[row.status];
                  const canCheck = row.status === 'safe' || row.status === 'review';
                  return (
                    <article key={row.id} className={`rounded-lg border p-2.5 text-xs ${meta.box}`}>
                      <div className="flex items-center gap-2 mb-1.5">
                        <span className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${meta.badge}`}>{meta.label}</span>
                        {row.old_index !== null && row.start !== undefined && (
                          <button className="btn !py-0.5 !px-1.5 text-[11px]" onClick={() => auditionAt(row.start, row.end)} title="Nghe thử đoạn này">
                            <Play size={11} /> {row.start.toFixed(2)}s
                          </button>
                        )}
                        <span className="flex-1 text-mute text-[11px]">{row.score ? `Tương đồng ${row.score}%` : ''}</span>
                        {canCheck && (
                          <label className="flex items-center gap-1 cursor-pointer">
                            <input type="checkbox" checked={!!selected[row.id]} onChange={(e) => setSelected((prev) => ({ ...prev, [row.id]: e.target.checked }))} />
                            Chọn sửa
                          </label>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div className="bg-ink/70 rounded p-1.5"><div className="text-[10px] text-mute">Hiện tại</div><div>{row.old_text || '(Chưa có câu)'}</div></div>
                        <div className="bg-ink/70 rounded p-1.5"><div className="text-[10px] text-mute">TXT chuẩn</div><div>{row.new_text || '(Không khớp TXT)'}</div></div>
                      </div>
                      <p className="text-[11px] text-mute mt-1">{row.reason}</p>
                    </article>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
