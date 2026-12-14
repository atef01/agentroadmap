import * as path from 'path';
import type { Task } from './types.js';

const PAD = (n: number) => n.toString().padStart(3, '0');

export function taskLink(id: string) {
  return `tasks/${PAD(Number(id))}.md`;
}
export function questionLink(id: string) {
  return `questions/${PAD(Number(id))}.md`;
}
export function reportLink(id: string) {
  return `reports/${PAD(Number(id))}.md`;
}

export function renderRoadmap(tasks: Task[]) {
  const lines = ['# Roadmap', '', '| ID | Title | Status |', '|---|---|---|'];
  for (const t of tasks) {
    lines.push(`| ${t.id} | ${t.title} | ${t.status} |`);
  }
  if (tasks.length === 0) lines.push('| - | No tasks yet | - |');
  lines.push('');
  return lines.join('\n');
}

export async function writeMarkdown(dir: string, rel: string, content: string): Promise<void> {
  const { atomicWrite } = await import('./atomic.js');
  await atomicWrite(path.join(dir, rel), content);
}

export async function renderGenerated(dir: string, tasks: Task[]): Promise<void> {
  // roadmap.md is the only generated file; it is written after state.json is
  // committed so it never shows an uncommitted state.
  await writeMarkdown(dir, 'roadmap.md', renderRoadmap(tasks));
}
