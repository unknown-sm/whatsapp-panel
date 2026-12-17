import { execFile } from "child_process";
import crypto from "crypto";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { promisify } from "util";
import { assertSafePublicUrl } from "./knowledge.service";

const execFileAsync = promisify(execFile);

const MAX_WHATSAPP_IMAGE_BYTES = 4_800_000;
const MAX_DOWNLOAD_IMAGE_BYTES = 12 * 1024 * 1024;
const DIRECT_URL_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png"]);

export type ExecFileFn = (
  file: string,
  args: string[],
) => Promise<{ stdout: string | Buffer; stderr: string | Buffer }>;

export function isWhatsAppSupportedImageMime(mimeType?: string | null): boolean {
  if (!mimeType) return false;
  const normalized = mimeType.split(";")[0].trim().toLowerCase();
  return normalized === "image/jpeg" || normalized === "image/jpg" || normalized === "image/png";
}

export function detectImageMimeFromMagicBytes(buf: Buffer): string | null {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return "image/jpeg";
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return "image/png";
  }
  // WebP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString("ascii") === "RIFF" &&
    buf.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  // GIF: GIF8
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return "image/gif";
  }
  // AVIF / HEIC (ISO BMFF ftyp)
  if (buf.length >= 12 && buf.subarray(4, 8).toString("ascii") === "ftyp") {
    const brand = buf.subarray(8, 12).toString("ascii").toLowerCase();
    if (brand.startsWith("avif") || brand === "avis") return "image/avif";
    if (["heic", "heix", "hevc", "mif1"].includes(brand)) return "image/heic";
  }
  return null;
}

export function needsImageConversionForWhatsApp(
  urlOrFilename: string,
  mimeType?: string | null,
): boolean {
  if (mimeType) {
    return !isWhatsAppSupportedImageMime(mimeType);
  }
  let pathname = urlOrFilename || "";
  try {
    if (/^https?:\/\//i.test(pathname)) {
      pathname = new URL(pathname).pathname;
    } else {
      pathname = pathname.split("?")[0].split("#")[0];
    }
  } catch {
    pathname = pathname.split("?")[0].split("#")[0];
  }
  const ext = path.extname(pathname).toLowerCase();
  if (!ext) return true;
  return !DIRECT_URL_IMAGE_EXTS.has(ext);
}

export async function convertImageBufferToJpeg(
  buffer: Buffer,
  options?: { execFileImpl?: ExecFileFn },
): Promise<Buffer> {
  const id = `${Date.now()}-${crypto.randomUUID()}`;
  const inPath = path.join(os.tmpdir(), `wa-img-in-${id}`);
  const outPath = path.join(os.tmpdir(), `wa-img-out-${id}.jpg`);
  const runExecFile = options?.execFileImpl ?? ((file, args) => execFileAsync(file, args));

  await fs.writeFile(inPath, buffer);
  try {
    await runExecFile("ffmpeg", [
      "-y",
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      inPath,
      "-vf",
      "scale='min(1600,iw)':-1",
      "-frames:v",
      "1",
      "-q:v",
      "3",
      outPath,
    ]);
    const outBuffer = await fs.readFile(outPath);
    if (!outBuffer.length) {
      throw new Error("ffmpeg generó un archivo JPEG vacío");
    }
    return outBuffer;
  } finally {
    await fs.unlink(inPath).catch(() => {});
    await fs.unlink(outPath).catch(() => {});
  }
}

function replaceExtensionWithJpg(filename?: string): string {
  const base = path.basename((filename || "image").split("?")[0].split("#")[0]);
  const stem = base.replace(/\.[^.]+$/, "") || "image";
  return `${stem}.jpg`;
}

export async function ensureWhatsAppCompatibleImageBuffer(
  buffer: Buffer,
  mimeType: string,
  filename?: string,
  options?: { convertFn?: (buf: Buffer) => Promise<Buffer> },
): Promise<{ buffer: Buffer; mimeType: "image/jpeg" | "image/png"; filename: string }> {
  const detectedMime = detectImageMimeFromMagicBytes(buffer);
  const rawMime = (detectedMime || mimeType || "").split(";")[0].trim().toLowerCase();
  const isJpegOrPng = rawMime === "image/jpeg" || rawMime === "image/jpg" || rawMime === "image/png";
  const cleanName = path.basename((filename || "image").split("?")[0].split("#")[0]) || "image";

  if (isJpegOrPng && buffer.length <= MAX_WHATSAPP_IMAGE_BYTES) {
    const normalizedMime: "image/jpeg" | "image/png" = rawMime === "image/png" ? "image/png" : "image/jpeg";
    const defaultExt = normalizedMime === "image/png" ? ".png" : ".jpg";
    const finalName = path.extname(cleanName) ? cleanName : `${cleanName}${defaultExt}`;
    return { buffer, mimeType: normalizedMime, filename: finalName };
  }

  const convert = options?.convertFn ?? ((b: Buffer) => convertImageBufferToJpeg(b));
  const converted = await convert(buffer);
  return {
    buffer: converted,
    mimeType: "image/jpeg",
    filename: replaceExtensionWithJpg(cleanName),
  };
}

export async function fetchAndPrepareImageForWhatsApp(
  imageUrl: string,
  options?: {
    validateUrl?: (rawUrl: string) => Promise<URL>;
    fetchImpl?: typeof fetch;
    convertFn?: (buf: Buffer) => Promise<Buffer>;
  },
): Promise<{ buffer: Buffer; mimeType: "image/jpeg" | "image/png"; filename: string }> {
  const validateUrl = options?.validateUrl ?? ((u: string) => assertSafePublicUrl(u));
  const fetchImpl = options?.fetchImpl ?? fetch;

  const parsed = await validateUrl(imageUrl);
  const res = await fetchImpl(parsed.toString(), {
    headers: { accept: "image/*,*/*;q=0.8" },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    throw new Error(`Error descargando imagen (${res.status})`);
  }

  const contentLength = Number(res.headers.get("content-length") || 0);
  if (contentLength > MAX_DOWNLOAD_IMAGE_BYTES) {
    throw new Error(`Imagen demasiado pesada (${contentLength} bytes)`);
  }

  const arrayBuffer = await res.arrayBuffer();
  const rawBuffer = Buffer.from(arrayBuffer);
  if (!rawBuffer.length) {
    throw new Error("Imagen vacía");
  }
  if (rawBuffer.length > MAX_DOWNLOAD_IMAGE_BYTES) {
    throw new Error(`Imagen descargada excede límite (${rawBuffer.length} bytes)`);
  }

  const headerMime = res.headers.get("content-type") || "image/webp";
  const pathname = parsed.pathname || "";
  const urlFilename = path.basename(pathname) || "product-image";

  return ensureWhatsAppCompatibleImageBuffer(rawBuffer, headerMime, urlFilename, {
    convertFn: options?.convertFn,
  });
}

/**
 * Descarga (y convierte a JPEG/PNG) una imagen externa del catálogo y la guarda en
 * `/uploads/prod-<hash>.<ext>` para que el navegador del CRM pueda mostrarla en
 * same-origin aunque el servidor de la tienda envíe `Cross-Origin-Resource-Policy: same-origin`.
 */
export async function cacheExternalProductImageLocally(
  imageUrl: string,
  uploadsDir = path.resolve(process.cwd(), "uploads"),
  options?: {
    prepareFn?: (
      url: string,
    ) => Promise<{ buffer: Buffer; mimeType: "image/jpeg" | "image/png"; filename: string }>;
  },
): Promise<string | null> {
  if (!/^https?:\/\//i.test(imageUrl || "")) return null;
  try {
    const hash = crypto.createHash("sha1").update(imageUrl.trim()).digest("hex").slice(0, 16);
    await fs.mkdir(uploadsDir, { recursive: true });
    for (const ext of [".jpg", ".png"]) {
      const candidate = `prod-${hash}${ext}`;
      try {
        await fs.access(path.join(uploadsDir, candidate));
        return `/uploads/${candidate}`;
      } catch {}
    }

    const prepared = await (options?.prepareFn
      ? options.prepareFn(imageUrl)
      : fetchAndPrepareImageForWhatsApp(imageUrl));
    const ext = prepared.mimeType === "image/png" ? ".png" : ".jpg";
    const filename = `prod-${hash}${ext}`;
    await fs.writeFile(path.join(uploadsDir, filename), prepared.buffer);
    return `/uploads/${filename}`;
  } catch {
    return null;
  }
}
