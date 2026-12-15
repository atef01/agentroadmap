import { Memory } from '../../src/storage/index.js';

const dir = process.argv[2];
const title = process.argv[3];
const criteria = process.argv.slice(4).map((t) => ({ text: t }));

async function main() {
  const m = new Memory(dir);
  await m.init();
  const id = await m.sendTask(title, `body for ${title}`, criteria);
  await m.lock.release();
  console.log(id);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
