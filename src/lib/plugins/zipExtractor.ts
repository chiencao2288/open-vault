import type { PluginManifest } from '../../types';
import { parsePluginManifest } from './manifest';

export interface ExtractedPluginZip {
  manifest: PluginManifest;
  files: Map<string, Uint8Array>;
  stylesCss: string;
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

const utf8Decoder = new TextDecoder('utf-8');

function normalizeZipPath(rawName: string): string | null {
  const cleaned = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleaned || cleaned.endsWith('/')) return null;

  const segments = cleaned.split('/').filter(Boolean);
  if (segments.length === 0) return null;

  for (const seg of segments) {
    if (seg === '..' || seg === '.' || seg.includes('\0') || seg.includes(':')) {
      return null;
    }
  }

  // Ignore OS archive metadata junk
  if (
    segments[0] === '__MACOSX' ||
    segments[segments.length - 1] === '.DS_Store' ||
    segments[segments.length - 1] === 'Thumbs.db'
  ) {
    return null;
  }

  return segments.join('/');
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Trình duyệt / WebView hiện tại không hỗ trợ giải nén ZIP (DecompressionStream).');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  const buffer = await new Response(stream).arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * Extracts raw files from a standard ZIP archive (Stored method 0 and Deflate method 8)
 * with zero external dependencies.
 *
 * @param input - Raw `.zip` bytes.
 * @returns Map of sanitized archive-relative file paths to file bytes.
 */
export async function unpackZipArchive(
  input: ArrayBuffer | Uint8Array
): Promise<Map<string, Uint8Array>> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 22) {
    throw new Error('Tệp ZIP không hợp lệ hoặc bị hỏng.');
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory (EOCD) record
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset < 0) {
    throw new Error('Không tìm thấy cấu trúc ZIP hợp lệ. Vui lòng chọn đúng tệp .zip.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (cdOffset >= bytes.byteLength) {
    throw new Error('Cấu trúc thư mục trong tệp ZIP bị lỗi.');
  }

  const extracted = new Map<string, Uint8Array>();
  let pos = cdOffset;

  for (let i = 0; i < totalEntries; i++) {
    if (pos + 46 > bytes.byteLength || view.getUint32(pos, true) !== CD_SIG) {
      throw new Error('Không thể đọc danh sách tệp trong gói ZIP.');
    }

    const method = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const rawName = utf8Decoder.decode(bytes.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const safePath = normalizeZipPath(rawName);
    if (!safePath) continue;

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== LOCAL_SIG
    ) {
      throw new Error(`Không thể đọc dữ liệu của tệp "${safePath}" trong gói ZIP.`);
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;

    if (dataEnd > bytes.byteLength) {
      throw new Error(`Dữ liệu tệp "${safePath}" trong gói ZIP bị thiếu.`);
    }

    const payload = bytes.subarray(dataStart, dataEnd);
    if (method === 0) {
      const out = new Uint8Array(payload.byteLength);
      out.set(payload);
      extracted.set(safePath, out);
    } else if (method === 8) {
      extracted.set(safePath, await inflateRaw(payload));
    } else {
      throw new Error(`Phương thức nén ZIP (${method}) chưa được hỗ trợ cho "${safePath}".`);
    }
  }

  return extracted;
}

/**
 * Unpacks a plugin `.zip` archive, locates `manifest.json` (at root or inside a top-level folder),
 * validates the plugin manifest and entry script, and returns all files ready to be written into
 * `.vaultshell/plugins/<manifest.id>/`.
 *
 * @param input - Raw `.zip` file bytes.
 * @returns Validated {@link ExtractedPluginZip}.
 */
export async function extractPluginZip(
  input: ArrayBuffer | Uint8Array
): Promise<ExtractedPluginZip> {
  const rawFiles = await unpackZipArchive(input);
  if (rawFiles.size === 0) {
    throw new Error('Tệp ZIP trống, không có dữ liệu plugin.');
  }

  // Find manifest.json (prefer root, otherwise shallowest nested folder)
  const manifestCandidates = Array.from(rawFiles.keys())
    .filter((p) => p === 'manifest.json' || p.endsWith('/manifest.json'))
    .sort((a, b) => a.split('/').length - b.split('/').length);

  if (manifestCandidates.length === 0) {
    throw new Error('Tệp ZIP không chứa manifest.json.');
  }

  const manifestEntryPath = manifestCandidates[0];
  const rootPrefix = manifestEntryPath === 'manifest.json'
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
    throw new Error('Không thể đọc manifest.json từ tệp ZIP.');
  }
  const manifest = parsePluginManifest(utf8Decoder.decode(manifestBytes));

  const mainRel = manifest.main.replace(/^\/+/, '');
  if (!normalizedFiles.has(mainRel)) {
    throw new Error(`Tệp ZIP thiếu tệp thực thi chính "${mainRel}".`);
  }

  const stylesRel = (manifest.styles || 'styles.css').replace(/^\/+/, '');
  const stylesBytes = normalizedFiles.get(stylesRel);
  const stylesCss = stylesBytes ? utf8Decoder.decode(stylesBytes) : '';

  return {
    manifest,
    files: normalizedFiles,
    stylesCss,
  };
}
