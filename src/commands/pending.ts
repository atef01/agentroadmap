import * as path from 'node:path';
import { Staging } from '../storage/staging.js';

export interface PendingOptions {
  project?: string;
  stageDir?: string;
}

export async function pending(opts: PendingOptions = {}): Promise<void> {
  const project = path.resolve(opts.project ?? process.cwd());
  const staging = Staging.forProject(project, { stageDir: opts.stageDir });
  await staging.init();
  const items = await staging.list();
  const lines: string[] = [];
  lines.push(`Pending approval items for ${project}`);
  lines.push(`Count: ${items.length}`);
  lines.push('');
  for (const item of items) {
    lines.push(`=== ${item.id} [${item.type}] ===`);
    lines.push(`operation: ${item.operation}`);
    lines.push(`created: ${item.createdAt}`);
    lines.push(`content hash: ${item.contentHash}`);
    lines.push('content:');
    lines.push(JSON.stringify(item.payload, null, 2));
    lines.push('');
  }
  console.log(lines.join('\n'));
}
