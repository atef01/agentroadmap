import * as readline from 'node:readline';

const MIN_LENGTH = 12;

export function passphraseMinLength(): number {
  return MIN_LENGTH;
}

/**
 * Read a passphrase from the terminal without echoing it to the screen.
 * Requires a TTY. Puts stdin into raw mode with echo disabled so nothing the
 * user types is written to the terminal or retained in scrollback. The
 * passphrase is never accepted from arguments, environment variables, or
 * piped stdin.
 */
export async function readPassphrase(prompt: string): Promise<string> {
  const stdin = process.stdin;
  const stdout = process.stdout;
  if (!stdin.isTTY) {
    throw new Error('passphrase prompt requires an interactive terminal (TTY)');
  }
  const wasRaw = stdin.isRaw;
  stdin.setRawMode(true);
  stdin.setEncoding('utf8');

  return new Promise<string>((resolve, reject) => {
    let buf = '';
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        const code = ch.charCodeAt(0);
        // Ctrl+C
        if (code === 0x03) {
          cleanup();
          reject(new Error('interrupted'));
          return;
        }
        // Enter (CR or LF)
        if (code === 0x0d || code === 0x0a) {
          cleanup();
          stdout.write('\n');
          resolve(buf);
          return;
        }
        // Backspace / Delete
        if (code === 0x7f || code === 0x08) {
          if (buf.length > 0) {
            buf = buf.slice(0, -1);
            stdout.write('\b');
          }
          continue;
        }
        // Printable characters only
        if (code >= 0x20 && code < 0x7f) {
          buf += ch;
        }
      }
    };
    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(wasRaw);
    };
    stdout.write(prompt);
    stdin.on('data', onData);
  });
}

export function makeReadlineIO(): {
  isTTY: boolean;
  write: (text: string) => void;
  readLine: () => Promise<string>;
  close: () => void;
} {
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
