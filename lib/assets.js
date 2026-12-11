// @ts-check
// Third-party assets that VVV downloads, each pinned by URL and SHA-256.
// They live in the cache directory, never in the repository.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CACHE = process.env.VVV_CACHE ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'vvv');

export const FONT = {
  dir: join(CACHE, 'fonts'),
  file: 'NotoSansJP-VF.ttf',
  path: join(CACHE, 'fonts', 'NotoSansJP-VF.ttf'),
  url: 'https://raw.githubusercontent.com/google/fonts/66a36c8c94b1a5d992ee4e7f392fccfe4945767c/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf',
  sha256: 'c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f',
};

/** Download url, check its SHA-256, and write it to dest. dest appears only when the whole file is good. */
async function download(url, sha256, dest, log) {
  log(`downloading ${url}`);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
  const body = new Uint8Array(await res.arrayBuffer());
  const got = createHash('sha256').update(body).digest('hex');
  if (got !== sha256) throw new Error(`SHA-256 mismatch for ${url}: expected ${sha256}, got ${got}`);
  const tmp = `${dest}.part`;
  await writeFile(tmp, body);
  await rename(tmp, dest);
}

/** Download and verify everything that is missing. Safe to run repeatedly. */
export async function setup(log = console.error) {
  await mkdir(CACHE, { recursive: true });

  await mkdir(FONT.dir, { recursive: true });
  if (!existsSync(FONT.path)) await download(FONT.url, FONT.sha256, FONT.path, log);
  log(`assets are ready in ${CACHE}`);
}
