import type { PluginManifest } from '../types';
import { parsePluginManifest } from './manifest';

/**
 * Validated plugin archive extracted from a `.zip` package.
 */
export interface ExtractedPluginZip {
  manifest: PluginManifest;
  files: Map<string, Uint8Array>;
  stylesCss: string;
  mainJs: string;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/** Maximum uncompressed payload budget across all entries in a plugin archive (32 MiB). */
const MAX_TOTAL_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;

/** Maximum file entry count permitted inside a single plugin ZIP archive. */
const MAX_ZIP_ENTRIES = 500;

const utf8Decoder = new TextDecoder('utf-8');

function normalizeZipPath(rawName: string): string | null {
  if (/[\x00-\x1f\x7f]/.test(rawName)) {
    throw new Error(`ZIP archive contains illegal control characters in entry path: "${rawName}".`);
  }
  const normalized = rawName.replace(/\\/g, '/');
  if (normalized.startsWith('/') || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`ZIP archive contains absolute path (Zip Slip blocked): "${rawName}".`);
  }
  if (!normalized || normalized.endsWith('/')) {
    // Check directory entries for traversal too before ignoring them
    const dirSegments = normalized.split('/').filter(Boolean);
    if (dirSegments.some((seg) => seg === '..')) {
      throw new Error(`ZIP archive contains path traversal (Zip Slip blocked): "${rawName}".`);
    }
    return null;
  }

  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '..' || seg.includes(':')) {
      throw new Error(`ZIP archive contains path traversal (Zip Slip blocked): "${rawName}".`);
    }
    if (seg === '.') {
      continue;
    }
  }

  const cleanSegments = segments.filter((seg) => seg !== '.');
  if (cleanSegments.length === 0) return null;

  if (
    cleanSegments[0] === '__MACOSX' ||
    cleanSegments[cleanSegments.length - 1] === '.DS_Store' ||
    cleanSegments[cleanSegments.length - 1] === 'Thumbs.db'
  ) {
    return null;
  }

  return cleanSegments.join('/');
}

async function inflateRawBounded(
  compressed: Uint8Array,
  remainingBudget: number
): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Current runtime does not support ZIP decompression (DecompressionStream).');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > remainingBudget) {
      await reader.cancel();
      throw new Error('ZIP archive exceeds the 32 MiB maximum uncompressed size limit (Zip Bomb guard).');
    }
    chunks.push(value);
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Extracts raw files from a standard ZIP archive (Stored method 0 and Deflate method 8)
 * with strict Zip Bomb protection (maximum 500 entries and 32 MiB total uncompressed bytes).
 *
 * @param  input
 *         Raw `.zip` bytes.
 * @returns Map of sanitized archive-relative paths to file byte arrays.
 * @throws {Error}
 *         If the archive is corrupt, uses unsupported compression, or exceeds safety limits.
 */
export async function unpackZipArchive(
  input: ArrayBuffer | Uint8Array
): Promise<Map<string, Uint8Array>> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22) {
    throw new Error('Invalid or corrupted ZIP archive.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error('Could not locate a valid ZIP directory structure.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  if (totalEntries === 0xffff) {
    throw new Error('ZIP64 archives are not supported for plugin packages.');
  }
  if (totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`ZIP archive contains ${totalEntries} entries (limit is ${MAX_ZIP_ENTRIES}).`);
  }

  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset === 0xffffffff || cdOffset >= bytes.byteLength) {
    throw new Error('ZIP central directory offset is out of range.');
  }

  const extracted = new Map<string, Uint8Array>();
  let totalUncompressed = 0;
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== CD_SIG) {
      throw new Error('Failed reading ZIP central directory header.');
    }

    const versionMadeBy = view.getUint16(pos + 4, true);
    const flags = view.getUint16(pos + 8, true);
    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const declaredUncompressed = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const externalAttr = view.getUint32(pos + 38, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    if (pos + 46 + nameLen + extraLen + commentLen > bytes.byteLength) {
      throw new Error('Truncated ZIP central directory entry.');
    }

    const rawName = utf8Decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    if ((flags & 0x0001) !== 0) {
      throw new Error(`Encrypted ZIP entry "${rawName}" is not supported.`);
    }

    // Reject Unix symbolic links inside ZIP archives (POSIX S_IFLNK = 0o120000).
    const hostOs = versionMadeBy >>> 8;
    const unixMode = (externalAttr >>> 16) & 0o170000;
    if (hostOs === 3 && unixMode === 0o120000) {
      throw new Error(`ZIP archive contains a symbolic link ("${rawName}"), which is not permitted.`);
    }

    const safePath = normalizeZipPath(rawName);
    if (!safePath) continue;

    if (compressedSize === 0xffffffff || declaredUncompressed === 0xffffffff) {
      throw new Error(`ZIP64 entry "${safePath}" is not supported.`);
    }

    if (totalUncompressed + declaredUncompressed > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error('ZIP archive exceeds the 32 MiB maximum uncompressed size limit.');
    }

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== LOCAL_SIG
    ) {
      throw new Error(`Cannot read local header for "${safePath}" in ZIP archive.`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataStart > bytes.byteLength || dataEnd < dataStart || dataEnd > bytes.byteLength) {
      throw new Error(`Truncated data for "${safePath}" in ZIP archive.`);
    }

    const payload = bytes.subarray(dataStart, dataEnd);
    const remainingBudget = MAX_TOTAL_UNCOMPRESSED_BYTES - totalUncompressed;

    if (method === 0) {
      if (payload.byteLength > remainingBudget) {
        throw new Error('ZIP archive exceeds the 32 MiB maximum uncompressed size limit.');
      }
      const out = new Uint8Array(payload.byteLength);
      out.set(payload);
      totalUncompressed += out.byteLength;
      extracted.set(safePath, out);
    } else if (method === 8) {
      const inflated = await inflateRawBounded(payload, remainingBudget);
      totalUncompressed += inflated.byteLength;
      extracted.set(safePath, inflated);
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for "${safePath}".`);
    }
  }

  return extracted;
}

/**
 * Unpacks a plugin `.zip` archive, locates and validates `manifest.json`, verifies that
 * `manifest.main` exists (and `manifest.styles` is safe), and returns normalized files
 * ready for staging and installation.
 *
 * @param  input
 *         Raw `.zip` archive bytes.
 * @returns Validated {@link ExtractedPluginZip}.
 */
export async function extractPluginZip(
  input: ArrayBuffer | Uint8Array
): Promise<ExtractedPluginZip> {
  const rawFiles = await unpackZipArchive(input);
  if (rawFiles.size === 0) {
    throw new Error('ZIP archive is empty.');
  }

  const manifestCandidates = Array.from(rawFiles.keys())
    .filter((p) => p === 'manifest.json' || p.endsWith('/manifest.json'))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  if (manifestCandidates.length === 0) {
    throw new Error('ZIP archive does not contain manifest.json.');
  }

  const manifestEntryPath = manifestCandidates[0];
  const rootPrefix =
    manifestEntryPath === 'manifest.json'
      ? ''
      : manifestEntryPath.slice(0, -'manifest.json'.length);

  const normalizedFiles = new Map<string, Uint8Array>();
  for (const [fullPath, data] of rawFiles.entries()) {
    if (rootPrefix) {
      if (!fullPath.startsWith(rootPrefix)) continue;
      const rel = fullPath.slice(rootPrefix.length);
      if (rel) normalizedFiles.set(rel, data);
    } else {
      normalizedFiles.set(fullPath, data);
    }
  }

  const manifestBytes = normalizedFiles.get('manifest.json');
  if (!manifestBytes) {
    throw new Error('Unable to read manifest.json from ZIP archive.');
  }
  const manifest = parsePluginManifest(utf8Decoder.decode(manifestBytes));

  const mainBytes = normalizedFiles.get(manifest.main);
  if (!mainBytes) {
    throw new Error(`ZIP archive is missing entry script "${manifest.main}".`);
  }
  const mainJs = utf8Decoder.decode(mainBytes);

  const stylesRel = manifest.styles || 'styles.css';
  const stylesBytes = normalizedFiles.get(stylesRel);
  const stylesCss = stylesBytes ? utf8Decoder.decode(stylesBytes) : '';

  return {
    manifest,
    files: normalizedFiles,
    stylesCss,
    mainJs,
  };
}
