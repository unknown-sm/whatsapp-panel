import axios from "axios";
import path from "path";
import fs from "fs";
import prisma from "../lib/prisma";
import { decrypt, isEncrypted } from "./crypto.service";

const UPLOADS_DIR = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

/* ── Download media from Meta Graph API ─────────────────── */

interface MetaMedia {
  url: string;
  mimeType: string;
  sha256: string;
  fileSize: number;
  id: string;
}

export async function downloadMetaMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string; size: number } | null> {
  const config = await prisma.whatsappConfig.findFirst();
  if (!config) return null;

  const accessToken = isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken;

  try {
    // Step 1: get media URL from Meta
    const metaRes = await axios.get<MetaMedia>(`https://graph.facebook.com/v21.0/${mediaId}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const { url, mime_type, file_size } = metaRes.data as any;

    // Step 2: download binary
    const fileRes = await axios.get<Buffer>(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      responseType: "arraybuffer",
      maxContentLength: 50 * 1024 * 1024, // 50MB cap
    });

    return {
      buffer: Buffer.from(fileRes.data),
      mimeType: mime_type || "application/octet-stream",
      size: file_size || fileRes.data.length,
    };
  } catch (err: any) {
    console.error("Meta media download error:", err.response?.data || err.message);
    return null;
  }
}

/* ── Save to local uploads ─────────────────────────────── */

export async function saveMediaLocally(mediaId: string, mimeType: string): Promise<{
  localPath: string;
  url: string;
  filename: string;
  size: number;
  buffer: Buffer;
  mimeType: string;
} | null> {
  const downloaded = await downloadMetaMedia(mediaId);
  if (!downloaded) return null;

  const effectiveMime = downloaded.mimeType || mimeType;
  const ext = mimeTypeToExt(effectiveMime);
  const filename = `${Date.now()}-${mediaId.slice(-6)}${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, downloaded.buffer);

  return {
    localPath: fullPath,
    url: `/uploads/${filename}`,
    filename,
    size: downloaded.size,
    buffer: downloaded.buffer,
    mimeType: effectiveMime,
  };
}

function mimeTypeToExt(mime: string): string {
  const map: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "audio/ogg": ".ogg",
    "audio/ogg; codecs=opus": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/amr": ".amr",
    "video/mp4": ".mp4",
    "video/3gpp": ".3gp",
    "application/pdf": ".pdf",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    "text/plain": ".txt",
  };
  return map[mime] || mime.split("/")[1]?.slice(0, 4) || ".bin";
}

/* ── Transcribe audio (OpenRouter STT / OpenAI Whisper) ── */

const DEFAULT_OPENROUTER_TRANSCRIBE_MODEL = "openai/whisper-large-v3-turbo";
const FALLBACK_OPENROUTER_TRANSCRIBE_MODEL = "openai/gpt-4o-mini-transcribe";

export function mimeToAudioFormat(mimeType: string): string {
  const clean = (mimeType || "").split(";")[0].trim().toLowerCase();
  const map: Record<string, string> = {
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/m4a": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/webm": "webm",
    "audio/flac": "flac",
  };
  return map[clean] || "ogg";
}

export async function transcribeViaOpenRouter(
  buffer: Buffer,
  mimeType: string,
  apiKey: string,
  model = process.env.OPENROUTER_TRANSCRIBE_MODEL?.trim() || DEFAULT_OPENROUTER_TRANSCRIBE_MODEL,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const res = await fetchImpl("https://openrouter.ai/api/v1/audio/transcriptions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      language: "es",
      input_audio: {
        data: buffer.toString("base64"),
        format: mimeToAudioFormat(mimeType),
      },
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => String(res.status));
    throw new Error(`OpenRouter STT ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = (await res.json()) as { text?: string };
  return data?.text?.trim() || null;
}

export async function transcribeAudioIfPossible(
  mediaId: string,
  predownloaded?: { buffer: Buffer; mimeType: string },
): Promise<string | null> {
  const audio = predownloaded || (await downloadMetaMedia(mediaId));
  if (!audio) return null;

  // 1) Preferir OpenRouter si esta configurado (DB o env)
  const openrouterCfg = await prisma.aIConfig.findFirst({
    where: { provider: "openrouter", isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  const openrouterKey = openrouterCfg?.apiKey
    ? (isEncrypted(openrouterCfg.apiKey) ? decrypt(openrouterCfg.apiKey) : openrouterCfg.apiKey)
    : process.env.OPENROUTER_API_KEY?.trim();

  if (openrouterKey) {
    const primaryModel = process.env.OPENROUTER_TRANSCRIBE_MODEL?.trim() || DEFAULT_OPENROUTER_TRANSCRIBE_MODEL;
    const models = primaryModel === FALLBACK_OPENROUTER_TRANSCRIBE_MODEL
      ? [primaryModel]
      : [primaryModel, FALLBACK_OPENROUTER_TRANSCRIBE_MODEL];
    for (const model of models) {
      try {
        const text = await transcribeViaOpenRouter(audio.buffer, audio.mimeType, openrouterKey, model);
        if (text) return text;
      } catch (err: any) {
        console.error(`OpenRouter STT (${model}) error:`, err.message);
      }
    }
  }

  // 2) Respaldo: OpenAI Whisper directo (DB o env)
  const openaiCfg = await prisma.aIConfig.findFirst({
    where: { provider: "openai", isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  const openaiKey = openaiCfg?.apiKey
    ? (isEncrypted(openaiCfg.apiKey) ? decrypt(openaiCfg.apiKey) : openaiCfg.apiKey)
    : process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) return null;

  try {
    const OpenAI = (await import("openai")).default;
    const openai = new OpenAI({ apiKey: openaiKey });
    const ext = mimeToAudioFormat(audio.mimeType);
    const file = new File([audio.buffer], `audio.${ext}`, { type: audio.mimeType });
    const transcription = await openai.audio.transcriptions.create({
      file: file as any,
      model: "whisper-1",
      language: "es",
    });
    return transcription.text?.trim() || null;
  } catch (err: any) {
    console.error("Whisper transcription error:", err.message);
    return null;
  }
}

/* ── Describe customer image / screenshot via Vision ────── */

const DEFAULT_OPENROUTER_VISION_MODEL = "google/gemini-2.5-flash";
const FALLBACK_OPENROUTER_VISION_MODEL = "openai/gpt-4o-mini";
const MAX_VISION_IMAGE_BYTES = 8 * 1024 * 1024;
const VISION_PROMPT =
  "Describe en 1-2 líneas breves qué producto, combo, presentación (cápsulas/mg/marca) o comprobante se ve en esta imagen enviada por un cliente de una tienda de suplementos y artículos del hogar. Si es captura de pantalla, transcribe exactamente el nombre del producto y precio visible.";

export async function describeImageViaOpenRouter(
  buffer: Buffer,
  mimeType: string,
  apiKey: string,
  model = process.env.OPENROUTER_VISION_MODEL?.trim() || DEFAULT_OPENROUTER_VISION_MODEL,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const cleanMime = (mimeType || "image/jpeg").split(";")[0].trim().toLowerCase();
  const dataUrl = `data:${cleanMime};base64,${buffer.toString("base64")}`;
  const res = await fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      max_tokens: 180,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: VISION_PROMPT },
            { type: "image_url", image_url: { url: dataUrl } },
          ],
        },
      ],
    }),
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => String(res.status));
    throw new Error(`OpenRouter Vision ${res.status}: ${errText.slice(0, 200)}`);
  }
  const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
  return data?.choices?.[0]?.message?.content?.trim() || null;
}

export async function describeInboundImageIfPossible(
  mediaId: string,
  predownloaded?: { buffer: Buffer; mimeType: string },
): Promise<string | null> {
  const image = predownloaded || (await downloadMetaMedia(mediaId));
  if (!image || !image.buffer?.length || image.buffer.length > MAX_VISION_IMAGE_BYTES) {
    return null;
  }

  const openrouterCfg = await prisma.aIConfig.findFirst({
    where: { provider: "openrouter", isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  const openrouterKey = openrouterCfg?.apiKey
    ? (isEncrypted(openrouterCfg.apiKey) ? decrypt(openrouterCfg.apiKey) : openrouterCfg.apiKey)
    : process.env.OPENROUTER_API_KEY?.trim();

  if (openrouterKey) {
    const primaryModel = process.env.OPENROUTER_VISION_MODEL?.trim() || DEFAULT_OPENROUTER_VISION_MODEL;
    const models = primaryModel === FALLBACK_OPENROUTER_VISION_MODEL
      ? [primaryModel]
      : [primaryModel, FALLBACK_OPENROUTER_VISION_MODEL];
    for (const model of models) {
      try {
        const desc = await describeImageViaOpenRouter(image.buffer, image.mimeType, openrouterKey, model);
        if (desc) return desc;
      } catch (err: any) {
        console.error(`OpenRouter Vision (${model}) error:`, err.message);
      }
    }
  }

  const openaiCfg = await prisma.aIConfig.findFirst({
    where: { provider: "openai", isActive: true },
    orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
  });
  const openaiKey = openaiCfg?.apiKey
    ? (isEncrypted(openaiCfg.apiKey) ? decrypt(openaiCfg.apiKey) : openaiCfg.apiKey)
    : process.env.OPENAI_API_KEY?.trim();
  if (!openaiKey) return null;

  try {
    const OpenAI = (await import("openai")).default;
    const openai = new OpenAI({ apiKey: openaiKey });
    const cleanMime = (image.mimeType || "image/jpeg").split(";")[0].trim().toLowerCase();
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      max_tokens: 180,
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: VISION_PROMPT },
            { type: "image_url", image_url: { url: `data:${cleanMime};base64,${image.buffer.toString("base64")}` } },
          ],
        },
      ],
    });
    return completion.choices?.[0]?.message?.content?.trim() || null;
  } catch (err: any) {
    console.error("OpenAI Vision error:", err.message);
    return null;
  }
}

/* ── Extract media info from Meta webhook payload ──────── */

export function extractMediaFromPayload(msg: any) {
  if (msg.type === "text") return null;
  const supported = ["image", "audio", "voice", "video", "document", "sticker"];
  if (!supported.includes(msg.type)) return null;

  const media = msg[msg.type]; // { id, mime_type, sha256, file_size, ... }
  return {
    type: msg.type,
    mediaId: media?.id,
    mimeType: media?.mime_type,
    sha256: media?.sha256,
    fileSize: media?.file_size,
    caption: media?.caption || "",
    filename: media?.filename,
  };
}
