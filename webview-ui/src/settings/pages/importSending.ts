/**
 * Importing an asset from the office's own device (standalone; CONTEXT.md →
 * Imported asset): the files a pick or a drop holds, with their paths
 * relative to what was chosen, sent to the server in one request
 * (`POST EXTERNAL_ASSET_IMPORT_API_PATH`, framed as core/src/constants.ts
 * says) with its progress, and the answer read back. The page is
 * ExternalAssetImport.tsx and useBrowserImport.ts.
 */
import {
  EXTERNAL_ASSET_IMPORT_API_PATH,
  EXTERNAL_ASSET_IMPORT_MAX_BYTES,
  EXTERNAL_ASSET_IMPORT_MAX_FILES,
} from '../../../../core/src/constants.js';

/** One file of an import: its path inside the import, and its bytes. */
export interface ImportFile {
  path: string;
  file: File;
}

/** What the server answered an import. */
export type ImportAnswer =
  | { kind: 'imported'; name: string }
  | { kind: 'collision'; name: string }
  | { kind: 'refused'; reason: string };

const MiB = 1024 * 1024;

/** Why the office won't send these files, or null when it may. */
export function importTooLarge(files: readonly ImportFile[]): string | null {
  if (files.length === 0) return 'Nothing to import';
  if (files.length > EXTERNAL_ASSET_IMPORT_MAX_FILES) {
    return `Too many files: an import holds at most ${String(EXTERNAL_ASSET_IMPORT_MAX_FILES)}`;
  }
  const bytes = files.reduce((sum, f) => sum + f.file.size, 0);
  if (bytes > EXTERNAL_ASSET_IMPORT_MAX_BYTES) {
    return `Too large: an import holds at most ${String(EXTERNAL_ASSET_IMPORT_MAX_BYTES / MiB)} MB`;
  }
  return null;
}

/** The files an `<input type="file">` picked, each by its path inside the
 *  folder picked (`webkitRelativePath`), else by its name. */
export function filesOfInput(list: FileList | null): ImportFile[] {
  return Array.from(list ?? []).map((file) => ({
    path: file.webkitRelativePath || file.name,
    file,
  }));
}

function readEntries(reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => reader.readEntries(resolve, reject));
}

async function walk(entry: FileSystemEntry, prefix: string, into: ImportFile[]): Promise<void> {
  const here = prefix ? `${prefix}/${entry.name}` : entry.name;
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    into.push({ path: here, file });
    return;
  }
  if (!entry.isDirectory) return;
  const reader = (entry as FileSystemDirectoryEntry).createReader();
  // A directory reader answers in batches until it answers none.
  for (let batch = await readEntries(reader); batch.length > 0; batch = await readEntries(reader)) {
    for (const child of batch) await walk(child, here, into);
  }
}

/** The files a drop holds, a dropped folder walked whole (where the browser
 *  lets a page read one), each by its path inside what was dropped. */
export async function filesOfDrop(data: DataTransfer): Promise<ImportFile[]> {
  const entries = Array.from(data.items)
    .map((item) => (item.kind === 'file' ? item.webkitGetAsEntry?.() : null))
    .filter((entry): entry is FileSystemEntry => !!entry);
  if (entries.length === 0) return filesOfInput(data.files);
  const files: ImportFile[] = [];
  for (const entry of entries) await walk(entry, '', files);
  return files;
}

/** The body: the one-line list, a newline, each file's bytes in its order. */
function importBody(files: readonly ImportFile[]): Blob {
  const list = { files: files.map((f) => ({ path: f.path, size: f.file.size })) };
  return new Blob([`${JSON.stringify(list)}\n`, ...files.map((f) => f.file)], {
    type: 'application/octet-stream',
  });
}

/** Where an import is POSTed, carrying the token the way the terminal's file
 *  route does (the server's request log redacts it). */
function importUrl(token: string, replace: boolean): string {
  const query = new URLSearchParams({ token });
  if (replace) query.set('replace', '1');
  return `${EXTERNAL_ASSET_IMPORT_API_PATH}?${query.toString()}`;
}

/** An answer's reason, in the tab's words, when the server sent none. */
function failureReason(status: number): string {
  if (status === 401 || status === 403) return 'Not allowed from this page';
  if (status === 413) return 'Too large to import';
  return 'The office could not keep it';
}

/**
 * Send one import (a confirmed replace when `replace`), telling `onProgress`
 * the share sent so far (0 to 1). XMLHttpRequest rather than fetch: only it
 * reports an upload's progress.
 */
export function sendImport(
  files: readonly ImportFile[],
  token: string,
  replace: boolean,
  onProgress: (share: number) => void,
): Promise<ImportAnswer> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', importUrl(token, replace));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      let json: { name?: unknown; collision?: unknown; error?: unknown } = {};
      try {
        json = JSON.parse(xhr.responseText) as typeof json;
      } catch {
        // No answer to read: the status says it.
      }
      if (xhr.status === 200) resolve({ kind: 'imported', name: String(json.name ?? '') });
      else if (xhr.status === 409 && typeof json.collision === 'string') {
        resolve({ kind: 'collision', name: json.collision });
      } else {
        resolve({
          kind: 'refused',
          reason: typeof json.error === 'string' ? json.error : failureReason(xhr.status),
        });
      }
    };
    xhr.onerror = () => resolve({ kind: 'refused', reason: 'The connection to the office broke' });
    xhr.send(importBody(files));
  });
}
