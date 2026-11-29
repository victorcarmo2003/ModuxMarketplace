// Monta o pacote npm do CLI (.tgz) em memória, para instalar com: npm i -g <site>/cli/modux-cli.tgz
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { config } from './config.js';

const CLI_DIR = path.join(config.root, 'cli');

function tarHeader(name, size, mode) {
  const h = Buffer.alloc(512);
  const put = (str, off, len) => h.write(str, off, len, 'utf8');
  const oct = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';
  put(name, 0, 100);
  put(oct(mode, 8), 100, 8);
  put(oct(0, 8), 108, 8);
  put(oct(0, 8), 116, 8);
  put(oct(size, 12), 124, 12);
  put(oct(Math.floor(Date.now() / 1000), 12), 136, 12);
  h.fill(' ', 148, 156);
  put('0', 156, 1);
  put('ustar\0', 257, 6);
  put('00', 263, 2);
  let sum = 0;
  for (const b of h) sum += b;
  put(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8);
  return h;
}

let cache = null;
export function cliTarball() {
  if (cache) return cache;
  const parts = [];
  for (const f of ['package.json', 'modux.mjs']) {
    const data = fs.readFileSync(path.join(CLI_DIR, f));
    parts.push(tarHeader(`package/${f}`, data.length, f.endsWith('.mjs') ? 0o755 : 0o644), data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  cache = zlib.gzipSync(Buffer.concat(parts));
  return cache;
}

export const cliScriptPath = path.join(CLI_DIR, 'modux.mjs');
export const cliVersion = () => JSON.parse(fs.readFileSync(path.join(CLI_DIR, 'package.json'), 'utf8')).version;
