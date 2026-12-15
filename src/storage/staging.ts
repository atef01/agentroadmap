import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

export type StagedType = 'task' | 'spec' | 'answer' | 'review';

export interface StagedItem {
  id: string;
  type: StagedType;
  operation: string;
  payload: unknown;
  status: 'pending_approval' | 'applied' | 'rejected';
  contentHash: string;
  createdAt: string;
}

export interface StageOptions {
  stageDir?: string;
}

function hashContent(payload: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');
}

function sanitizeProjectKey(project: string): string {
  return Buffer.from(project).toString('base64url');
}

export class Staging {
  dir: string;
  indexPath: string;

  constructor(dir: string) {
    this.dir = dir;
    this.indexPath = path.join(dir, 'index.json');
  }

  /** Build a Staging whose dir lives outside the given project. */
  static forProject(project: string, opts: StageOptions = {}): Staging {
    const stageDir = opts.stageDir ?? path.join(os.homedir(), '.agentroadmap', 'staging');
    return new Staging(path.join(stageDir, sanitizeProjectKey(project)));
  }

  async init(): Promise<void> {
    await fs.promises.mkdir(this.dir, { recursive: true, mode: 0o700 });
    let index: StagedItem[] = [];
    try {
      const raw = await fs.promises.readFile(this.indexPath, 'utf8');
      index = JSON.parse(raw);
      if (!Array.isArray(index)) index = [];
    } catch {
      index = [];
    }
    await fs.promises.writeFile(this.indexPath, JSON.stringify(index, null, 2), {
      mode: 0o600,
    });
  }

  private async readIndex(): Promise<StagedItem[]> {
    try {
      const raw = await fs.promises.readFile(this.indexPath, 'utf8');
      const index = JSON.parse(raw);
      return Array.isArray(index) ? index : [];
    } catch {
      return [];
    }
  }

  private async writeIndex(index: StagedItem[]): Promise<void> {
    await fs.promises.writeFile(this.indexPath, JSON.stringify(index, null, 2), {
      mode: 0o600,
    });
  }

  async list(): Promise<StagedItem[]> {
    return (await this.readIndex()).filter((i) => i.status === 'pending_approval');
  }

  async get(id: string): Promise<StagedItem | undefined> {
    const index = await this.readIndex();
    return index.find((i) => i.id === id);
  }

  async stage(item: Omit<StagedItem, 'id' | 'contentHash' | 'createdAt' | 'status'>): Promise<string> {
    await this.init();
    const index = await this.readIndex();
    const next = index.length > 0 ? Math.max(...index.map((i) => Number(i.id.replace(/^S/, '')) || 0)) + 1 : 1;
    const id = `S${String(next).padStart(3, '0')}`;
    const staged: StagedItem = {
      id,
      ...item,
      status: 'pending_approval',
      contentHash: hashContent(item.payload),
      createdAt: new Date().toISOString(),
    };
    index.push(staged);
    await this.writeIndex(index);
    await fs.promises.writeFile(path.join(this.dir, `${id}.json`), JSON.stringify(staged, null, 2), {
      mode: 0o600,
    });
    return id;
  }

  async apply(id: string): Promise<StagedItem> {
    const index = await this.readIndex();
    const item = index.find((i) => i.id === id);
    if (!item) throw new Error(`agentroadmap: no staged item ${id}`);
    if (item.status !== 'pending_approval') {
      throw new Error(`agentroadmap: staged item ${id} is ${item.status}`);
    }
    item.status = 'applied';
    await this.writeIndex(index);
    await fs.promises.writeFile(path.join(this.dir, `${id}.json`), JSON.stringify(item, null, 2), {
      mode: 0o600,
    });
    return item;
  }

  async reject(id: string): Promise<StagedItem> {
    const index = await this.readIndex();
    const item = index.find((i) => i.id === id);
    if (!item) throw new Error(`agentroadmap: no staged item ${id}`);
    if (item.status !== 'pending_approval') {
      throw new Error(`agentroadmap: staged item ${id} is ${item.status}`);
    }
    item.status = 'rejected';
    await this.writeIndex(index);
    await fs.promises.writeFile(path.join(this.dir, `${id}.json`), JSON.stringify(item, null, 2), {
      mode: 0o600,
    });
    return item;
  }
}
