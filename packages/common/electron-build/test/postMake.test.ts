/**
 * Copyright (c) 2025 Bytedance, Inc. and its affiliates.
 * SPDX-License-Identifier: Apache-2.0
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import yaml from 'js-yaml';
import { postMake } from '../src/hooks/postMake';

describe('postMake', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('hashes the exact binary artifact bytes in the update manifest', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'post-make-'));
    try {
      fs.mkdirSync(path.join(dir, 'out'));
      const artifact = path.join(dir, 'test artifact.exe');
      fs.writeFileSync(artifact, Buffer.from([0, 255, 128, 65, 66, 67, 0]));
      vi.spyOn(process, 'cwd').mockReturnValue(dir);

      await postMake(
        {} as never,
        [
          {
            artifacts: [artifact],
            platform: 'win32',
            arch: 'x64',
            packageJSON: { version: '1.0.0' },
          },
        ] as never,
      );

      const manifest = yaml.load(
        fs.readFileSync(path.join(dir, 'latest.yml'), 'utf8'),
      ) as { files: { url: string; sha512: string; size: number }[] };
      expect(manifest.files).toEqual([
        {
          url: 'test-artifact.exe',
          sha512:
            'cNRYUa3BTacpV0BdM+rD0RuhjJRz+HNUqtHPQ08sbR0D6p++En60ErKy2S89PfCKV+a4nLbCBFW7f39Igx4irQ==',
          size: 7,
        },
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
