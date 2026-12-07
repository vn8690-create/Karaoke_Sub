// Local Studio backend client. Dev requests use Vite /api proxy; production is same-origin /api.
import { fromSegments, toSegments, type KLine, type Segment } from './karaoke';
export interface BackendBackgroundInfo {
  provider?: string;
  title?: string;
  source_url?: string | null;
  author?: string;
  license?: string;
  license_url?: string | null;
}
export interface BackendSmartSyncMeta {
  can_undo: boolean;
  applied_sha?: string;
  changed_lines?: number;
  estimated?: boolean;
  unresolved_lines?: number;
}
export interface BackendProject {
  id: string;
  title?: string;
  status: string;
  progress?: number;
  message?: string;
  error?: string | null;
  duration: number;
  segments?: Segment[];
  files: Record<string, string>;
  reference_lyrics?: { text?: string; raw_text?: string; lines?: string[]; ignored_lines?: number };
  smart_sync?: BackendSmartSyncMeta;
  background_info?: BackendBackgroundInfo;
  subtitle_style?: Record<string, unknown>;
  last_render?: Record<string, unknown>;
}
export interface BackendSystemInfo {
  ffmpeg: boolean;
  ffprobe: boolean;
  torch: boolean;
  cuda: boolean;
  gpu: string | null;
  vram_total_mb?: number | null;
  vram_free_mb?: number | null;
  ram_total_mb?: number | null;
  ram_free_mb?: number | null;
  cpu_threads?: number;
  python_version?: string;
  model_cache?: string;
}
export interface SmartSyncRow {
  id: string;
  old_index: number | null;
  reference_index: number | null;
  start?: number;
  end?: number;
  old_text: string;
  new_text: string;
  old_count?: number;
  new_count?: number;
  status: 'safe' | 'review' | 'blocked' | 'same';
  score: number;
  estimated_words?: number;
  reason: string;
}
export interface SmartSyncPreviewResult {
  revision: string;
  project_id: string;
  items: SmartSyncRow[];
  counts: { safe: number; review: number; blocked: number; same: number };
}
export interface BackgroundProvider {
  id: 'commons' | 'pexels' | string;
  name: string;
  configured: boolean;
  requires_key: boolean;
}
export interface BackgroundAsset {
  id: string;
  provider: string;
  title?: string;
  author?: string;
  license?: string;
  license_url?: string | null;
  source_url?: string | null;
  preview_url?: string | null;
  width?: number;
  height?: number;
  duration?: number;
  size?: number;
}
export interface BackgroundApplyRequest {
  mode: 'selected' | 'local' | 'online';
  asset_id?: string;
  folder?: string;
  recursive?: boolean;
  provider?: 'commons' | 'pexels';
  query?: string;
}
export class BackendError extends Error { constructor(public status: number, message: string) { super(message); this.name = 'BackendError'; } }
export type Language = 'vi' | 'en' | 'ja' | 'auto';
export interface AlignOptions { text?: string; language: Language; model?: 'tiny' | 'base' | 'small' | 'medium' | 'large-v3'; device?: 'auto' | 'cuda' | 'cpu'; separate?: boolean }
export interface RenderOptions {
  audio_mode: 'original' | 'instrumental' | 'silent';
  resolution: '720p' | '1080p';
  font_size?: number;
  font_family?: 'Arial' | 'Tahoma' | 'Segoe UI' | 'Times New Roman';
  text_color?: string; highlight_color?: string; position?: 'bottom' | 'center' | 'top'; margin_percent?: number;
  countdown?: boolean;
}
export type SubtitleOptions = Omit<RenderOptions, 'audio_mode'>;

export class BackendClient {
  constructor(private base = '', private f: typeof fetch = (...a) => fetch(...a)) {}
  private async response<T>(method: string, path: string, body?: BodyInit, json = false, signal?: AbortSignal): Promise<T> {
    let r: Response;
    try { r = await this.f(this.base + path, { method, headers: json ? { 'Content-Type': 'application/json' } : undefined, body, signal }); }
    catch { if (signal?.aborted) throw new DOMException('Đã hủy', 'AbortError'); throw new BackendError(0, 'Không kết nối được backend local_studio. Hãy chạy windows\\start.bat rồi thử lại.'); }
    if (!r.ok) {
      let msg = r.statusText || 'Backend báo lỗi';
      try { const j = await r.json(); msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail ?? j); } catch { /* keep HTTP status */ }
      throw new BackendError(r.status, msg);
    }
    return r.json() as Promise<T>;
  }
  private req<T>(method: string, path: string, body?: unknown, signal?: AbortSignal) {
    return this.response<T>(method, path, body === undefined ? undefined : JSON.stringify(body), body !== undefined, signal);
  }
  health = (signal?: AbortSignal) => this.req<Record<string, unknown>>('GET', '/api/health', undefined, signal);
  system = (signal?: AbortSignal) => this.req<BackendSystemInfo>('GET', '/api/system', undefined, signal);
  projects = (signal?: AbortSignal) => this.req<BackendProject[]>('GET', '/api/projects', undefined, signal);
  project = (id: string, signal?: AbortSignal) => this.req<BackendProject>('GET', '/api/projects/' + encodeURIComponent(id), undefined, signal);

  createProject(source: File, title?: string, signal?: AbortSignal): Promise<BackendProject> {
    if (!source || !source.size) return Promise.reject(new Error('Hãy chọn file nhạc không rỗng.'));
    const data = new FormData();
    data.append('source', source, source.name);
    data.append('title', title?.trim() || source.name.replace(/\.[^.]+$/, ''));
    return this.response<BackendProject>('POST', '/api/projects', data, false, signal);
  }

  importBackup(archive: File, signal?: AbortSignal): Promise<BackendProject> {
    if (!archive || !archive.size) return Promise.reject(new Error('Hãy chọn file ZIP sao lưu hợp lệ.'));
    const data = new FormData();
    data.append('backup', archive, archive.name);
    return this.response<BackendProject>('POST', '/api/projects/import-backup', data, false, signal);
  }

  saveLyrics = (id: string, lines: KLine[], offset = 0) => this.req<BackendProject>('PUT', '/api/projects/' + encodeURIComponent(id) + '/lyrics', { segments: toSegments(lines, offset) });
  saveReference = (id: string, text: string, signal?: AbortSignal) => this.req<BackendProject>('PUT', '/api/projects/' + encodeURIComponent(id) + '/reference', { text }, signal);
  smartSyncPreview = (id: string, signal?: AbortSignal) => this.req<SmartSyncPreviewResult>('POST', '/api/projects/' + encodeURIComponent(id) + '/smart-sync/preview', undefined, signal);
  smartSyncApply = (id: string, revision: string, selected: string[], signal?: AbortSignal) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/smart-sync/apply', { revision, selected }, signal);
  smartSyncUndo = (id: string, signal?: AbortSignal) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/smart-sync/undo', undefined, signal);

  backgroundProviders = (signal?: AbortSignal) => this.req<{ providers: BackgroundProvider[] }>('GET', '/api/backgrounds/providers', undefined, signal);
  saveBackgroundSettings = (pexelsApiKey: string, signal?: AbortSignal) => this.req<{ providers: BackgroundProvider[] }>('PUT', '/api/backgrounds/settings', { pexels_api_key: pexelsApiKey }, signal);
  scanLocalBackgrounds = (folder: string, recursive = false, signal?: AbortSignal) => this.req<{ assets: BackgroundAsset[] }>('POST', '/api/backgrounds/local/scan', { folder, recursive }, signal);
  searchOnlineBackgrounds = (query: string, provider: 'commons' | 'pexels' = 'commons', limit = 6, signal?: AbortSignal) => this.req<{ assets: BackgroundAsset[] }>('POST', '/api/backgrounds/search', { query, provider, limit }, signal);
  applyBackground = (id: string, body: BackgroundApplyRequest, signal?: AbortSignal) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/background', body, signal);

  shift = (id: string, offsetSeconds: number) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/timing', { offset_seconds: offsetSeconds });
  align = (id: string, o: AlignOptions & { text: string }) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/align', { model: 'small', device: 'auto', separate: true, ...o });
  transcribe = (id: string, o: AlignOptions) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/transcribe', { model: 'small', device: 'auto', separate: true, ...o });
  subtitles = (id: string, o: SubtitleOptions, signal?: AbortSignal) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/subtitles', o, signal);
  render = (id: string, o: RenderOptions, signal?: AbortSignal) => this.req<BackendProject>('POST', '/api/projects/' + encodeURIComponent(id) + '/render', o, signal);
  cancelRender = (id: string) => this.req<{ status: string; message: string }>('POST', '/api/projects/' + encodeURIComponent(id) + '/render/cancel');
  quality = (id: string) => this.req<{ ok: boolean; issues: { code: string; message: string }[] }>('GET', '/api/projects/' + encodeURIComponent(id) + '/quality');
  fileUrl = (id: string, name: string) => this.base + '/api/projects/' + encodeURIComponent(id) + '/files/' + encodeURIComponent(name);
  backupUrl = (id: string) => this.base + '/api/projects/' + encodeURIComponent(id) + '/backup';

  /** Poll until ready/error/cancelled. Abort only stops polling, not the backend AI job. */
  async wait(id: string, onTick: (p: BackendProject) => void, signal?: AbortSignal, every = 1000): Promise<BackendProject> {
    for (;;) {
      if (signal?.aborted) throw new DOMException('Đã hủy', 'AbortError');
      const p = await this.req<BackendProject>('GET', '/api/projects/' + encodeURIComponent(id), undefined, signal);
      onTick(p);
      if (p.status === 'error') throw new BackendError(500, p.error || p.message || 'Backend báo lỗi.');
      if (p.status === 'cancelled') throw new DOMException('Backend đã hủy', 'AbortError');
      if (p.status === 'ready') return p;
      await new Promise<void>((resolve, reject) => {
        if (signal?.aborted) { reject(new DOMException('Đã hủy', 'AbortError')); return; }
        const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
        const timer = setTimeout(finish, every);
        const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(new DOMException('Đã hủy', 'AbortError')); };
        signal?.addEventListener('abort', abort, { once: true });
      });
    }
  }
  linesOf = (p: BackendProject) => fromSegments(p.segments ?? []);
}
