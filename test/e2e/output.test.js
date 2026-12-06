// @ts-check
// Saves a large output through the page, as render does after encoding (issue #2).
// A byte-array POST body above about 100 MB made Playwright crash with ERR_STRING_TOO_LONG.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withMovie } from '../../lib/browser.js';
import { fixture } from './helpers.js';

const SIZE = 150 * 1024 * 1024;
/** Bytes that are mostly not ASCII, like an MP4's, and that the test can check. */
const byteAt = (i) => (Math.imul(i, 2654435761) >>> 24) ^ (i >>> 20);

test('an output larger than 100 MB is saved whole', { timeout: 300_000 }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vvv-output-'));
  try {
    const dest = join(dir, 'big.mp4');
    await withMovie(fixture('sync'), async (page, server) => {
      server.setOutput(dest);
      await page.evaluate(async (size) => {
        const bytes = new Uint8Array(size);
        // The same as byteAt above.
        for (let i = 0; i < size; i++) bytes[i] = (Math.imul(i, 2654435761) >>> 24) ^ (i >>> 20);
        const { postOutput } = await import('/runtime/output.js');
        await postOutput(bytes);
      }, SIZE);
    });
    const got = await readFile(dest);
    assert.equal(got.length, SIZE);
    for (let i = 0; i < SIZE; i += 4093) assert.equal(got[i], byteAt(i), `byte ${i}`);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
