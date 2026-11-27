/**
 * Imported assets (CONTEXT.md → Imported asset), the file side: the office's
 * own folder for them, how an import's files reach a staging folder in it
 * (received from a browser, or copied from a path on the host in VS Code),
 * which asset a staging folder holds and the name its folder gets
 * (`findImport`), and which folder an imported entry owns.
 *
 * Every path here comes from a client and is treated as hostile: a relative
 * path that is not plain segments is refused, never sanitized; files are
 * written with exclusive creation into a staging folder this office just
 * made, so nothing written can follow a link out of it; and the sizes are
 * counted as the bytes arrive. An expected refusal is a value with its kind
 * (`ImportRefusal`), never an exception past this module. What is kept, and
 * when, is ExternalAssets' (externalAssets.ts): it loads what `findImport`
 * found with the same loader as a linked asset and moves it into place with
 * one rename.
 */

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Readable } from 'stream';

import {
  EXTERNAL_ASSET_IMPORT_MAX_BYTES,
  EXTERNAL_ASSET_IMPORT_MAX_FILES,
} from '../../core/src/constants.js';
import type { ExternalAssetKind } from '../../core/src/messages.js';
import { imageKindOf } from './assetLoader.js';
import {
  EXTERNAL_ASSET_IMPORT_MAX_LIST_BYTES,
  EXTERNAL_ASSET_IMPORT_MAX_PATH_LENGTH,
  EXTERNAL_ASSET_IMPORT_MAX_SEGMENT_LENGTH,
  IMPORTED_ASSET_NAME_MAX_LENGTH,
  IMPORTED_ASSETS_DIRECTORY_NAME,
  PIXEL_AGENTS_DIR,
} from './constants.js';
import { detectExternalAsset, MANIFEST, nothingRecognised } from './externalAssetShape.js';
import { isFile, isFolder } from './pathKey.js';

/** The office's own folder of imported assets, one folder per import. */
export function importedAssetsDirectory(): string {
  return path.join(os.homedir(), PIXEL_AGENTS_DIR, IMPORTED_ASSETS_DIRECTORY_NAME);
}

/** Why an import is refused: a malformed request, too large, or not an
 *  asset; a route answers each with its own status. */
export type ImportRefusalKind = 'malformed' | 'tooLarge' | 'notAnAsset';

/** An import refused: its kind, and the reason the office shows. */
export interface ImportRefusal {
  kind: ImportRefusalKind;
  reason: string;
}

/** What an import came to: kept (its entry's id and the name its folder goes
 *  by), refused, or a collision with an earlier import of the same name
 *  (nothing kept: the office asks, then sends it again as a confirmed
 *  replace). */
export type ImportOutcome =
  { imported: { id: string; name: string } } | { refused: ImportRefusal } | { collision: string };

/** A refusal thrown out of the receiving and the copying, where unwinding a
 *  stream callback or a recursion is the simplest thing; caught at their
 *  edge (`refusalOf`) and returned as a value. */
class ImportRefused extends Error {
  constructor(
    readonly kind: ImportRefusalKind,
    readonly reason: string,
  ) {
    super(reason);
  }
}

/** Run `step`; a refusal it throws comes back as a value, null when none. */
async function refusalOf(step: () => Promise<void>): Promise<ImportRefusal | null> {
  try {
    await step();
    return null;
  } catch (err) {
    if (err instanceof ImportRefused) return { kind: err.kind, reason: err.reason };
    throw err;
  }
}

const MiB = 1024 * 1024;
const TOO_LARGE = `Too large: an import holds at most ${String(EXTERNAL_ASSET_IMPORT_MAX_BYTES / MiB)} MB`;
const TOO_MANY = `Too many files: an import holds at most ${String(EXTERNAL_ASSET_IMPORT_MAX_FILES)}`;

/**
 * A file's relative path in an import, as its segments, or null when it is
 * anything but plain names joined by `/`: empty, absolute, a drive letter, a
 * backslash, a NUL or other control character, an empty segment, `.` or `..`,
 * or too long. Refused rather than repaired: a client that sends such a path
 * is not sending an asset.
 */
export function importPathSegments(raw: unknown): string[] | null {
  if (typeof raw !== 'string' || raw === '' || raw.length > EXTERNAL_ASSET_IMPORT_MAX_PATH_LENGTH) {
    return null;
  }
  if (/[\\\u0000-\u001f]/.test(raw) || raw.startsWith('/') || /^[A-Za-z]:/.test(raw)) {
    return null;
  }
  const segments = raw.split('/');
  for (const segment of segments) {
    if (segment === '' || segment === '.' || segment === '..') return null;
    if (segment.length > EXTERNAL_ASSET_IMPORT_MAX_SEGMENT_LENGTH) return null;
  }
  return segments;
}

/** One file of an import, as its list declares it. */
interface ImportFile {
  segments: string[];
  size: number;
}

/** The list an import's body opens with, checked whole before a byte of any
 *  file is written. */
function parseImportList(text: string): ImportFile[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new ImportRefused('malformed', 'The list of files does not parse');
  }
  const files = (parsed as { files?: unknown } | null)?.files;
  if (!Array.isArray(files) || files.length === 0) {
    throw new ImportRefused('malformed', 'No files to import');
  }
  if (files.length > EXTERNAL_ASSET_IMPORT_MAX_FILES) throw new ImportRefused('tooLarge', TOO_MANY);
  const out: ImportFile[] = [];
  const seen = new Set<string>();
  let total = 0;
  for (const file of files as unknown[]) {
    const { path: raw, size } = (file ?? {}) as { path?: unknown; size?: unknown };
    const segments = importPathSegments(raw);
    if (!segments) {
      throw new ImportRefused('malformed', `Not a path inside the import: ${JSON.stringify(raw)}`);
    }
    if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
      throw new ImportRefused('malformed', `No size for ${String(raw)}`);
    }
    // Case folded: on macOS and Windows `a.png` and `A.png` are one file.
    const key = segments.join('/').toLowerCase();
    if (seen.has(key)) throw new ImportRefused('malformed', `Two files at ${String(raw)}`);
    seen.add(key);
    total += size;
    if (total > EXTERNAL_ASSET_IMPORT_MAX_BYTES) throw new ImportRefused('tooLarge', TOO_LARGE);
    out.push({ segments, size });
  }
  // A file and a folder of one name (`a` and `a/b`) cannot both be written.
  for (const file of out) {
    for (let i = 1; i < file.segments.length; i++) {
      if (seen.has(file.segments.slice(0, i).join('/').toLowerCase())) {
        throw new ImportRefused('malformed', `Two files at ${file.segments.slice(0, i).join('/')}`);
      }
    }
  }
  return out;
}

/** A file of the import, created (exclusively) under `staging`. */
async function createFile(staging: string, segments: string[]): Promise<fs.promises.FileHandle> {
  const target = path.join(staging, ...segments);
  // Belt and braces: segments are plain names, so this always holds.
  if (!target.startsWith(staging + path.sep)) {
    throw new ImportRefused('malformed', `Not a path inside the import: ${segments.join('/')}`);
  }
  await fs.promises.mkdir(path.dirname(target), { recursive: true });
  try {
    return await fs.promises.open(target, 'wx');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'EEXIST' || code === 'ENOTDIR' || code === 'EISDIR') {
      throw new ImportRefused('malformed', `Two files at ${segments.join('/')}`);
    }
    throw err;
  }
}

/**
 * Receive an import's body into `staging` (a folder this office just made):
 * the one-line list, then each file's bytes. Refused as soon as the list is
 * too long or wrong, a file is past the caps, or the body holds more or fewer
 * bytes than the list says; what was written stays in `staging` for the
 * caller to remove. Never reads more of the body than it needs to refuse: the
 * route then answers and closes the connection.
 */
export function receiveImport(body: Readable, staging: string): Promise<ImportRefusal | null> {
  return refusalOf(() => receive(body, staging));
}

async function receive(body: Readable, staging: string): Promise<void> {
  let head: Buffer[] = [];
  let headBytes = 0;
  let files: ImportFile[] | null = null;
  let index = 0;
  let left = 0;
  let current: fs.promises.FileHandle | null = null;

  /** Open the next file (and every empty one after it). */
  const next = async (): Promise<void> => {
    while (files && index < files.length && current === null) {
      const file = files[index];
      current = await createFile(staging, file.segments);
      left = file.size;
      if (left === 0) {
        await current.close();
        current = null;
        index++;
      }
    }
  };

  const take = async (chunk: Buffer): Promise<void> => {
    let rest = chunk;
    if (!files) {
      const newline = rest.indexOf(0x0a);
      const part = newline === -1 ? rest : rest.subarray(0, newline);
      headBytes += part.length;
      if (headBytes > EXTERNAL_ASSET_IMPORT_MAX_LIST_BYTES) {
        throw new ImportRefused('tooLarge', 'The list of files is too long');
      }
      head.push(part);
      if (newline === -1) return;
      files = parseImportList(Buffer.concat(head).toString('utf-8'));
      head = [];
      rest = rest.subarray(newline + 1);
      await next();
    }
    while (rest.length > 0) {
      if (current === null)
        throw new ImportRefused('malformed', 'More bytes than the list of files says');
      const slice = rest.subarray(0, left);
      await current.write(slice);
      left -= slice.length;
      rest = rest.subarray(slice.length);
      if (left === 0) {
        await current.close();
        current = null;
        index++;
        await next();
      }
    }
  };

  try {
    await new Promise<void>((resolve, reject) => {
      let failed = false;
      const fail = (err: unknown): void => {
        if (failed) return;
        failed = true;
        body.off('data', onData);
        body.pause();
        reject(err instanceof Error ? err : new Error(String(err)));
      };
      // One chunk at a time: paused while it is written, so a large body is
      // never held in memory and a refusal stops the reading at once. By hand
      // rather than an async iterator, which would destroy the request (and
      // its socket) before the route could answer why.
      let taking: Promise<void> = Promise.resolve();
      const onData = (chunk: Buffer): void => {
        body.pause();
        taking = take(chunk).then(() => {
          if (!failed) body.resume();
        }, fail);
      };
      body.on('data', onData);
      // 'end' may come while the last chunk is still being written.
      body.once('end', () => {
        void taking.then(() => {
          if (failed) return;
          if (!files) fail(new ImportRefused('malformed', 'No list of files'));
          else if (index < files.length)
            fail(new ImportRefused('malformed', 'The upload ended early'));
          else resolve();
        });
      });
      // A request cut short: an error, or (older Node) 'aborted'. Not
      // 'close', which a request whose bytes all arrived may emit while it is
      // paused here between chunks.
      body.once('error', () => fail(new ImportRefused('malformed', 'The upload ended early')));
      body.once('aborted', () => fail(new ImportRefused('malformed', 'The upload ended early')));
    });
  } finally {
    // Close the open file before the caller removes the folder (Windows
    // won't delete an open file).
    const open = current as fs.promises.FileHandle | null;
    if (open) await open.close().catch(() => undefined);
  }
}

/**
 * Copy a file or folder on the host into `staging` under its own name, for
 * an import picked on the host (VS Code). Plain files and folders only: a
 * link anywhere inside refuses the import (a copy must not reach outside what
 * was picked), and the caps are counted as it copies.
 */
export function copyIntoStaging(source: string, staging: string): Promise<ImportRefusal | null> {
  return refusalOf(() => copyIn(source, staging));
}

async function copyIn(source: string, staging: string): Promise<void> {
  let files = 0;
  let bytes = 0;
  const copy = async (from: string, to: string): Promise<void> => {
    const stat = await fs.promises.lstat(from);
    if (stat.isSymbolicLink()) {
      throw new ImportRefused('notAnAsset', `A link inside the import: ${path.basename(from)}`);
    }
    if (stat.isDirectory()) {
      await fs.promises.mkdir(to);
      for (const name of await fs.promises.readdir(from)) {
        await copy(path.join(from, name), path.join(to, name));
      }
      return;
    }
    if (!stat.isFile()) throw new ImportRefused('notAnAsset', `Not a file: ${path.basename(from)}`);
    files++;
    bytes += stat.size;
    if (files > EXTERNAL_ASSET_IMPORT_MAX_FILES) throw new ImportRefused('tooLarge', TOO_MANY);
    if (bytes > EXTERNAL_ASSET_IMPORT_MAX_BYTES) throw new ImportRefused('tooLarge', TOO_LARGE);
    await fs.promises.copyFile(from, to, fs.constants.COPYFILE_EXCL);
  };
  if (!path.isAbsolute(source))
    throw new ImportRefused('notAnAsset', 'Not found: give its full path');
  try {
    await copy(source, path.join(staging, path.basename(source)));
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') throw new ImportRefused('notAnAsset', 'Not found');
    if (code === 'EACCES' || code === 'EPERM') {
      throw new ImportRefused('notAnAsset', `Not readable (${code})`);
    }
    throw err;
  }
}

/** Names Windows reserves for devices. */
const WINDOWS_DEVICE_NAME = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

/**
 * The folder name an import is kept under, from the validated asset's own
 * name (never a client's path as given): lower case, ASCII letters, digits,
 * `_` and `-` only (every other run of characters one `-`), no leading or
 * trailing `-`, at most IMPORTED_ASSET_NAME_MAX_LENGTH long. The same on every
 * OS, so two imports that collide do so everywhere.
 */
export function importedAssetName(raw: string, fallback: string): string {
  const safe = raw
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, IMPORTED_ASSET_NAME_MAX_LENGTH)
    .replace(/[-_]+$/, '');
  if (safe === '') return fallback;
  return WINDOWS_DEVICE_NAME.test(safe) ? `${fallback}-${safe}` : safe;
}

/**
 * The folder an imported entry owns — the first folder under the office's
 * imported-assets folder on its path — or null when its path is not inside
 * that folder (a hand-edited config): then nothing of it may be deleted.
 */
export function importedFolderOf(entryPath: string, importsDir: string): string | null {
  const relative = path.relative(importsDir, entryPath);
  if (relative === '' || path.isAbsolute(relative)) return null;
  const first = relative.split(path.sep)[0];
  if (first === '' || first === '.' || first === '..') return null;
  return path.join(importsDir, first);
}

/** An import's asset, found in its staging folder. */
export interface FoundImport {
  /** The folder that is moved into place (the staging folder, or the one
   *  folder it holds). */
  root: string;
  kind: ExternalAssetKind;
  /** An image's file, relative to `root`; null for a folder asset. */
  file: string | null;
  /** The folder it is kept under. */
  name: string;
}

function folderNames(folder: string): string[] {
  try {
    return fs.readdirSync(folder);
  } catch {
    return [];
  }
}

/** A furniture's or a pet's manifest `id`, the name it goes by, when it has one. */
function manifestId(folder: string): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(folder, MANIFEST), 'utf-8')) as {
      id?: unknown;
    };
    return typeof parsed.id === 'string' ? parsed.id : null;
  } catch {
    return null;
  }
}

/**
 * The asset an import's staging folder holds, by the same detection as a
 * linked path: the staging folder itself (files sent loose) or the one
 * folder it holds (a folder sent whole), and in either a lone character or
 * pet sheet. Refused (not an asset) when it is none of the three; the last
 * reason found is the one told.
 *
 * Its name is the asset's own: a furniture's or a pet's manifest id, else
 * the folder it was sent in, else a character sheet's file name; a pet sheet
 * sent alone (always `pet.png`) takes the folder it was picked from on the
 * host (`sentFrom`) where there is one; else the kind.
 */
export async function findImport(
  staging: string,
  sentFrom?: string,
): Promise<FoundImport | { refused: ImportRefusal }> {
  const roots = [staging];
  const top = folderNames(staging);
  if (top.length === 1 && isFolder(path.join(staging, top[0]))) {
    roots.push(path.join(staging, top[0]));
  }
  let reason = nothingRecognised('import');
  for (const root of roots) {
    let kind: ExternalAssetKind | null = null;
    let file: string | null = null;
    const shape = await detectExternalAsset(root, 'import');
    if ('kind' in shape) {
      kind = shape.kind;
    } else {
      reason = shape.refused;
      const images = folderNames(root).filter(
        (name) => imageKindOf(name) !== null && isFile(path.join(root, name)),
      );
      if (images.length === 1) {
        const image = await detectExternalAsset(path.join(root, images[0]), 'import');
        if ('kind' in image) [kind, file] = [image.kind, images[0]];
        else reason = image.refused;
      }
    }
    if (!kind) continue;
    const { raw, fallback } = importNameSource({ root, staging, kind, file }, sentFrom);
    return { root, kind, file, name: importedAssetName(raw, fallback) };
  }
  return { refused: { kind: 'notAnAsset', reason } };
}

/**
 * What a found import's name is made from (`raw`, cleaned by
 * `importedAssetName`) and the word it falls back to, by the rule in
 * `findImport`'s comment. A pack and a furniture are folders (`file` null);
 * an image is a lone sheet, a character's or a pet's.
 */
function importNameSource(
  found: { root: string; staging: string; kind: ExternalAssetKind; file: string | null },
  sentFrom: string | undefined,
): { raw: string; fallback: string } {
  const { root, staging, kind, file } = found;
  const sentFolder = root === staging ? '' : path.basename(root);
  if (kind === 'pack') return { raw: sentFolder, fallback: 'pack' };
  if (kind === 'furniture') return { raw: manifestId(root) ?? sentFolder, fallback: 'furniture' };
  if (file !== null && imageKindOf(file) === 'character') {
    return { raw: sentFolder || file.replace(/\.png$/i, ''), fallback: 'character' };
  }
  const raw = manifestId(root) ?? sentFolder;
  if (raw === '' && sentFrom && imageKindOf(path.basename(sentFrom)) === 'pet') {
    return { raw: path.basename(path.dirname(sentFrom)), fallback: 'pet' };
  }
  return { raw, fallback: 'pet' };
}
