import axios from "axios";
import FormData from "form-data";
import prisma from "../lib/prisma";
import { decrypt, isEncrypted } from "./crypto.service";
import {
  ensureWhatsAppCompatibleImageBuffer,
  fetchAndPrepareImageForWhatsApp,
  isWhatsAppSupportedImageMime,
  needsImageConversionForWhatsApp,
} from "./image-compat.service";

/* Helper: get decrypted config. Offline bloquea envios pero conserva las claves. */
async function getDecryptedConfig(requireOnline = true) {
  const config = await prisma.whatsappConfig.findFirst();
  if (!config || (requireOnline && config.status !== "online")) return null;
  return {
    ...config,
    accessToken: isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken,
    verifyToken: config.verifyToken && isEncrypted(config.verifyToken) ? decrypt(config.verifyToken) : config.verifyToken,
  };
}

/** Un token rechazado por Meta debe reflejarse en el panel sin esperar otra prueba manual. */
async function markOfflineIfAuthFailed(configId: string, error: any) {
  const metaError = error?.response?.data?.error;
  if (metaError?.code !== 190 && metaError?.type !== "OAuthException") return;
  try {
    await prisma.whatsappConfig.update({ where: { id: configId }, data: { status: "offline" } });
  } catch (dbError: any) {
    console.error("Meta: no se pudo actualizar el estado de conexion:", dbError.message);
  }
}

export type MediaType = "image" | "video" | "document" | "audio" | "sticker";

export interface SendWithIdResult {
  ok: boolean;
  wamid?: string;
}

export interface IWhatsAppEngine {
  sendText(phone: string, message: string): Promise<boolean>;
  sendTextWithId(phone: string, message: string): Promise<SendWithIdResult>;
  sendImageByUrl(phone: string, imageUrl: string, caption?: string): Promise<boolean>;
  sendImageByUrlWithId(phone: string, imageUrl: string, caption?: string): Promise<SendWithIdResult>;
  sendMediaById(phone: string, mediaId: string, type: MediaType, caption?: string, filename?: string): Promise<boolean>;
  uploadMedia(buffer: Buffer, mimeType: string, filename: string): Promise<string | null>;
  sendMedia(phone: string, buffer: Buffer, mimeType: string, type: MediaType, caption?: string, filename?: string): Promise<boolean>;
  getStatus(): Promise<{ status: string; lastPing: string | null; configured: boolean }>;
  /** "escribiendo..." en el chat del cliente. Requiere el wamid del mensaje entrante. */
  sendTyping(inboundMessageId: string): Promise<boolean>;
}

export function resolveEngine(): IWhatsAppEngine {
  // Un solo canal: Meta Cloud API. OpenWA fue eliminado del stack.
  return new MetaEngine();
}

class MetaEngine implements IWhatsAppEngine {
  async sendText(phone: string, message: string): Promise<boolean> {
    const res = await this.sendTextWithId(phone, message);
    return res.ok;
  }

  async sendTextWithId(phone: string, message: string): Promise<SendWithIdResult> {
    const config = await getDecryptedConfig();
    if (!config) {
      console.error("Meta: WhatsApp config not found");
      return { ok: false };
    }
    try {
      const url = `https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`;
      const res = await axios.post(url, {
        messaging_product: "whatsapp",
        to: phone,
        type: "text",
        text: { body: message },
      }, {
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      });
      const wamid = res.data?.messages?.[0]?.id;
      return { ok: true, ...(typeof wamid === "string" ? { wamid } : {}) };
    } catch (error: any) {
      console.error("Meta send error:", error.response?.data || error.message);
      await markOfflineIfAuthFailed(config.id, error);
      return { ok: false };
    }
  }

  async sendTyping(inboundMessageId: string): Promise<boolean> {
    const config = await getDecryptedConfig();
    if (!config) return false;
    try {
      const url = `https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`;
      await axios.post(url, {
        messaging_product: "whatsapp",
        status: "read",
        message_id: inboundMessageId,
        typing_indicator: { type: "text" },
      }, {
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      });
      return true;
    } catch (error: any) {
      console.error("Meta typing error:", error.response?.data || error.message);
      await markOfflineIfAuthFailed(config.id, error);
      return false;
    }
  }

  async uploadMedia(buffer: Buffer, mimeType: string, filename: string): Promise<string | null> {
    const config = await getDecryptedConfig();
    if (!config) return null;
    try {
      const form = new FormData();
      form.append("file", buffer, { contentType: mimeType, filename });
      form.append("messaging_product", "whatsapp");
      form.append("type", mimeType);

      const res = await axios.post(
        `https://graph.facebook.com/v21.0/${config.phoneNumberId}/media`,
        form,
        {
          headers: {
            Authorization: `Bearer ${config.accessToken}`,
            ...form.getHeaders(),
          },
          maxContentLength: 100 * 1024 * 1024,
        }
      );
      return res.data?.id || null;
    } catch (err: any) {
      console.error("Meta uploadMedia error:", err.response?.data || err.message);
      await markOfflineIfAuthFailed(config.id, err);
      return null;
    }
  }

  async sendImageByUrl(phone: string, imageUrl: string, caption?: string): Promise<boolean> {
    const res = await this.sendImageByUrlWithId(phone, imageUrl, caption);
    return res.ok;
  }

  async sendImageByUrlWithId(phone: string, imageUrl: string, caption?: string): Promise<SendWithIdResult> {
    if (needsImageConversionForWhatsApp(imageUrl)) {
      try {
        const prepared = await fetchAndPrepareImageForWhatsApp(imageUrl);
        return await this.sendMediaWithId(
          phone,
          prepared.buffer,
          prepared.mimeType,
          "image",
          caption,
          prepared.filename,
        );
      } catch (err: any) {
        console.error(
          "[MEDIA] Error preparando/convirtiendo imagen para WhatsApp:",
          imageUrl,
          err?.message || err,
        );
        return { ok: false };
      }
    }
    const config = await getDecryptedConfig();
    if (!config) return { ok: false };
    try {
      const res = await axios.post(`https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`, {
        messaging_product: "whatsapp",
        to: phone,
        type: "image",
        image: { link: imageUrl, ...(caption ? { caption } : {}) },
      }, {
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      });
      const wamid = res.data?.messages?.[0]?.id;
      return { ok: true, ...(typeof wamid === "string" ? { wamid } : {}) };
    } catch (err: any) {
      console.error("Meta sendImageByUrl error:", err.response?.data || err.message);
      await markOfflineIfAuthFailed(config.id, err);
      return { ok: false };
    }
  }

  async sendMediaById(phone: string, mediaId: string, type: MediaType, caption?: string, filename?: string): Promise<boolean> {
    const res = await this.sendMediaByIdWithId(phone, mediaId, type, caption, filename);
    return res.ok;
  }

  private async sendMediaByIdWithId(phone: string, mediaId: string, type: MediaType, caption?: string, filename?: string): Promise<SendWithIdResult> {
    const config = await getDecryptedConfig();
    if (!config) return { ok: false };
    try {
      const url = `https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`;
      const mediaObj: any = { id: mediaId };
      if (filename && type === "document") mediaObj.filename = filename;
      if (caption && (type === "image" || type === "video" || type === "document")) mediaObj.caption = caption;

      const res = await axios.post(url, {
        messaging_product: "whatsapp",
        to: phone,
        type,
        [type]: mediaObj,
      }, {
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
      });
      const wamid = res.data?.messages?.[0]?.id;
      return { ok: true, ...(typeof wamid === "string" ? { wamid } : {}) };
    } catch (err: any) {
      console.error("Meta sendMediaById error:", err.response?.data || err.message);
      await markOfflineIfAuthFailed(config.id, err);
      return { ok: false };
    }
  }

  async sendMedia(phone: string, buffer: Buffer, mimeType: string, type: MediaType, caption?: string, filename?: string): Promise<boolean> {
    const res = await this.sendMediaWithId(phone, buffer, mimeType, type, caption, filename);
    return res.ok;
  }

  private async sendMediaWithId(phone: string, buffer: Buffer, mimeType: string, type: MediaType, caption?: string, filename?: string): Promise<SendWithIdResult> {
    let finalBuffer = buffer;
    let finalMime = mimeType;
    let finalFilename = filename || "file";
    if (type === "image" && (!isWhatsAppSupportedImageMime(mimeType) || buffer.length > 4_800_000)) {
      try {
        const prepared = await ensureWhatsAppCompatibleImageBuffer(buffer, mimeType, finalFilename);
        finalBuffer = prepared.buffer;
        finalMime = prepared.mimeType;
        finalFilename = prepared.filename;
      } catch (err: any) {
        console.error(
          "[MEDIA] Error convirtiendo buffer de imagen para WhatsApp:",
          finalFilename,
          err?.message || err,
        );
        return { ok: false };
      }
    }
    const mediaId = await this.uploadMedia(finalBuffer, finalMime, finalFilename);
    if (!mediaId) return { ok: false };
    return this.sendMediaByIdWithId(phone, mediaId, type, caption, finalFilename);
  }

  async getStatus() {
    const config = await getDecryptedConfig(false);
    return { status: config?.status || "offline", lastPing: config?.lastPing?.toISOString() || null, configured: !!config?.phoneNumberId };
  }
}
