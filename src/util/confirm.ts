import * as crypto from 'node:crypto';
import * as readline from 'node:readline';

export interface ConfirmGateIO {
  isTTY: boolean;
  write: (text: string) => void;
  readLine: () => Promise<string>;
  close?: () => void;
}

export function contentHash(content: string): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function randomCode(length = 6): string {
  return crypto.randomBytes(length).toString('hex').slice(0, length).toUpperCase();
}

export function stdioIO(): ConfirmGateIO {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return {
    isTTY: Boolean(process.stdin.isTTY),
    write: (text: string) => process.stdout.write(text),
    readLine: () =>
      new Promise<string>((resolve) => {
        rl.question('', (answer) => resolve(answer));
      }),
    close: () => rl.close(),
  };
}

/**
 * Interactive approval gate. Requires a TTY. Displays the full content and the
 * first 8 characters of its sha256 hash, a random confirmation code, then
 * requires the caller to type the code back. Resolves true only when the code
 * matches. Rejects when stdin is not a TTY.
 */
export async function confirmGate(
  io: ConfirmGateIO,
  { content, hashPreview }: { content: string; hashPreview: string }
): Promise<boolean> {
  if (!io.isTTY) {
    throw new Error('agentroadmap: approve/reject require an interactive terminal (TTY)');
  }
  io.write('\n--- Content pending approval ---\n');
  io.write(content.endsWith('\n') ? content : content + '\n');
  io.write('--- End content ---\n');
  io.write(`Content hash (sha256, first 8): ${hashPreview}\n`);
  const code = randomCode();
  io.write(`Confirmation code: ${code}\n`);
  io.write('Type the confirmation code: ');
  const enteredCode = (await io.readLine()).trim();
  io.close?.();
  return enteredCode === code;
}
