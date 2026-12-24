// The one way a definition of done is written to disk: validated first, then swapped in atomically, so a crash or a
// bad edit never leaves a file the tool itself cannot read, and an existing file is never clobbered by accident.

import { randomBytes } from 'node:crypto';
import { existsSync, linkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CONFIG_FILE, parseConfig } from './load.ts';

const exists = () => new Error(`${CONFIG_FILE} already exists, so I left it alone.`);

/** Throws an Error with a plain-language message if the file would be unreadable, or exists and `overwrite` is not set. */
export function writeDefinition(root: string, doc: Record<string, unknown>, opts: { overwrite?: boolean } = {}): void {
  const target = join(root, CONFIG_FILE);
  try {
    parseConfig(JSON.stringify(doc)); // never write something the tool itself would refuse to read
  } catch (e) {
    throw new Error(`That would leave ${CONFIG_FILE} unusable, so I did not save it: ${(e as Error).message}`);
  }
  if (!opts.overwrite && existsSync(target)) throw exists();
  const tmp = `${target}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(tmp, JSON.stringify(doc, null, 2) + '\n', { flag: 'wx' });
  try {
    if (opts.overwrite) renameSync(tmp, target);
    else {
      try {
        linkSync(tmp, target); // fails with EEXIST if someone created the file since we looked
        unlinkSync(tmp);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'EEXIST') throw exists();
        // This filesystem cannot hard-link: fall back to a checked rename.
        if (existsSync(target)) throw exists();
        renameSync(tmp, target);
      }
    }
  } catch (e) {
    try {
      unlinkSync(tmp);
    } catch {
      // already gone
    }
    throw e;
  }
}
