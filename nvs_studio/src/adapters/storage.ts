// ProjectStorageAdapter implementations conforming to src/contracts.ts.
import type { ProjectStorageAdapter } from '../contracts';

const PREFIX = 'nvs.project.v1:';

/** Browser localStorage-backed ProjectStorageAdapter (safe fallback when no desktop FS exists). */
export class BrowserProjectStorageAdapter implements ProjectStorageAdapter {
  constructor(private storage: Pick<Storage, 'getItem' | 'setItem' | 'key' | 'length'> = globalThis.localStorage) {}

  async save(name: string, json: string): Promise<void> {
    const clean = name.trim();
    if (!clean) throw new Error('Tên dự án không được để trống.');
    this.storage.setItem(PREFIX + clean, json);
  }

  async load(name: string): Promise<string> {
    const value = this.storage.getItem(PREFIX + name.trim());
    if (value === null) throw new Error(`Không tìm thấy dự án đã lưu: ${name}`);
    return value;
  }

  async list(): Promise<string[]> {
    const names: string[] = [];
    for (let i = 0; i < this.storage.length; i++) {
      const k = this.storage.key(i);
      if (k && k.startsWith(PREFIX)) names.push(k.slice(PREFIX.length));
    }
    return names.sort();
  }
}

/** In-memory ProjectStorageAdapter for deterministic unit/integration testing. */
export class MemoryProjectStorageAdapter implements ProjectStorageAdapter {
  private map = new Map<string, string>();
  async save(name: string, json: string): Promise<void> {
    const clean = name.trim();
    if (!clean) throw new Error('Tên dự án không được để trống.');
    this.map.set(clean, json);
  }
  async load(name: string): Promise<string> {
    const value = this.map.get(name.trim());
    if (value === undefined) throw new Error(`Không tìm thấy dự án: ${name}`);
    return value;
  }
  async list(): Promise<string[]> {
    return [...this.map.keys()].sort();
  }
}
