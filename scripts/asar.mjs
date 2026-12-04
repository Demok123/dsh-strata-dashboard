// Minimal ASAR reader: list entries and extract one file, no dependencies.
import { readFileSync } from 'node:fs';

const file = process.argv[2];
const buf = readFileSync(file);

const headerSize = buf.readUInt32LE(4);
const jsonSize = buf.readUInt32LE(12);
const json = JSON.parse(buf.subarray(16, 16 + jsonSize).toString('utf8'));
const base = 8 + headerSize; // start of file contents

function* walk(node, prefix = '') {
  for (const [name, value] of Object.entries(node.files || {})) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (value.files) yield* walk(value, path);
    else yield { path, size: value.size, offset: Number(value.offset) };
  }
}

const [mode, arg, out] = process.argv.slice(3);
const entries = [...walk(json)];
if (mode === 'list') {
  const re = new RegExp(arg || '.', 'i');
  for (const e of entries) if (re.test(e.path)) console.log(`${e.size}\t${e.path}`);
} else if (mode === 'cat') {
  const hit = entries.find((e) => e.path === arg || e.path.endsWith('/' + arg));
  if (!hit) {
    console.error('not found');
    process.exit(1);
  }
  const data = buf.subarray(base + hit.offset, base + hit.offset + hit.size);
  if (out) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(out, data);
    console.log(`wrote ${out} (${hit.size} bytes)`);
  } else {
    process.stdout.write(data.toString('utf8'));
  }
}
