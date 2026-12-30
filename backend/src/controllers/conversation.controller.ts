import { Request, Response } from "express";
import path from "path";
import fs from "fs";
import crypto from "crypto";
import { execFile } from "child_process";
import { promisify } from "util";
import multer from "multer";
import * as convService from "../services/conversation.service";
import * as templateService from "../services/template.service";
import { addScoreByCondition } from "../services/leadscore.service";
import { resolveEngine } from "../services/whatsapp-engine";
import { clearConversationTelegramAlerts } from "../services/telegram.service";
import { normalizePromoResources } from "../services/promo.service";
import { isGenericOrEmojiContactName } from "../services/bot-response.service";
import { normalizeParaguayPhone, parseContactsText } from "../services/contact-import.service";
import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import { z } from "zod";
import { requireOrgId } from "../lib/tenant";

const UPLOADS_DIR = path.resolve(process.cwd(), "uploads");
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const execFileAsync = promisify(execFile);

export function normalizeUploadedMime(mime: string): string {
  return String(mime || "").split(";")[0].trim().toLowerCase();
}

export function shouldConvertAudioToOgg(baseMime: string, isVoiceNote: boolean): boolean {
  const clean = normalizeUploadedMime(baseMime);
  if (["audio/webm", "audio/wav", "audio/x-wav", "audio/x-m4a"].includes(clean)) return true;
  if (isVoiceNote && clean !== "audio/ogg") return true;
  return false;
}

/* Allowlist de MIME aceptados (incluye audio de grabacion web convertido a OGG Opus) */
const ALLOWED_MIME = new Set([
  "image/jpeg", "image/png", "image/webp", "image/gif",
  "video/mp4", "video/3gpp", "video/quicktime", "video/webm",
  "audio/ogg", "audio/mpeg", "audio/mp4", "audio/amr", "audio/webm", "audio/wav", "audio/x-wav", "audio/aac", "audio/x-m4a",
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "text/plain",
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOADS_DIR,
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase().slice(0, 10) || "";
      cb(null, `${Date.now()}-${crypto.randomBytes(16).toString("hex")}${ext}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    const cleanMime = normalizeUploadedMime(file.mimetype);
    if (ALLOWED_MIME.has(cleanMime)) return cb(null, true);
    cb(new Error(`Tipo de archivo no permitido: ${file.mimetype}`));
  },
  limits: { fileSize: 50 * 1024 * 1024 }, // 50MB
});

export async function listConversations(req: Request, res: Response) {
  try {
    const { status, botId, agentId, search, tagId, blacklist, page, pageSize } = req.query;
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const result = await convService.getConversations({
      status: status as string,
      botId: botId as string,
      agentId: agentId as string,
      search: search as string,
      tagId: tagId as string,
      onlyBlacklist: blacklist === "true",
      page: page ? parseInt(page as string) : undefined,
      pageSize: pageSize ? parseInt(pageSize as string) : undefined,
      orgId,
    });
    res.json(result);
  } catch {
    res.status(500).json({ error: "Error al obtener conversaciones" });
  }
}

export async function getConversation(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const conv = await convService.getConversation(req.params.id, orgId);
    if (!conv) return res.status(404).json({ error: "Conversacion no encontrada" });
    res.json({ conversation: conv });
  } catch {
    res.status(500).json({ error: "Error al obtener conversacion" });
  }
}

export async function sendMessage(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedConversation(req.params.id, orgId);
    if (!owned) return res.status(404).json({ error: "Conversacion no encontrada" });
    const { content } = z.object({ content: z.string().min(1) }).parse(req.body);
    const message = await convService.sendMessage(req.params.id, content, "outbound", (req as any).user?.id);
    getIo().to(req.params.id).emit("message:new", message);
    getIo().emit("conversation:updated", { id: req.params.id, humanTakeover: true, updatedAt: new Date() });
    // Lead scoring: MESSAGE_SENT
    try {
      const conv = await prisma.conversation.findUnique({ where: { id: req.params.id }, select: { contactId: true } });
      if (conv?.contactId) {
        addScoreByCondition((req as any).user?.orgId || "", conv.contactId, "MESSAGE_SENT", "Mensaje enviado por agente").catch(() => {});
      }
    } catch {}
    res.json({ message });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    if (error?.code === "WINDOW_CLOSED") {
      return res.status(400).json({
        error: "La ventana de 24 horas está cerrada. Meta solo permite responder con un template aprobado.",
        code: "WINDOW_CLOSED",
      });
    }
    res.status(500).json({ error: "Error al enviar mensaje" });
  }
}

/** Envía una plantilla real a Meta y solo entonces la registra en el inbox. */
export async function sendTemplate(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { templateId, variables } = z.object({
      templateId: z.string().uuid(),
      variables: z.array(z.string().trim().min(1).max(1024)).max(20).optional().default([]),
    }).parse(req.body);

    const conversation = await prisma.conversation.findFirst({
      where: { id: req.params.id, orgId },
      include: { contact: { select: { id: true, phone: true } } },
    });
    if (!conversation) return res.status(404).json({ error: "Conversacion no encontrada" });

    const template = await templateService.getTemplate(templateId, orgId);
    if (!template) return res.status(404).json({ error: "Template no encontrado" });
    if (template.status !== "APPROVED") return res.status(400).json({ error: "Template no aprobado" });

    const result = await templateService.sendTemplate(conversation.contact.phone, templateId, variables, orgId);
    const content = `[Plantilla: ${template.name}] ${template.bodyText.replace(/\{\{(\d+)\}\}/g, (placeholder, index) => variables[Number(index) - 1] || placeholder)}`;
    const agentId = (req as any).user?.id as string | undefined;
    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: "outbound",
        type: "template",
        content,
        variables: { templateId: template.id, values: variables },
        externalId: result.messages?.[0]?.id || null,
      },
    });

    const updatedAt = new Date();
    const prevVars = clearConversationTelegramAlerts(conversation.contextVars);
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        updatedAt,
        ...(conversation.status === "waiting_agent" ? { status: "active" } : {}),
        humanTakeover: true,
        contextVars: { ...prevVars, humanTakeoverAt: updatedAt.toISOString() },
        ...(agentId && !conversation.assignedAgentId ? { assignedAgentId: agentId } : {}),
      },
    });
    prisma.contactTags
      .deleteMany({
        where: {
          contactId: conversation.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});

    const { trackOutbound } = await import("../services/session.service");
    const { cancelPendingBotReply } = await import("../services/whatsapp.service");
    cancelPendingBotReply(conversation.id);
    await trackOutbound(conversation.contact.id).catch(() => {});
    const { refreshFollowUpSchedule } = await import("../services/followup.service");
    await refreshFollowUpSchedule(conversation.id).catch(() => {});

    getIo().to(conversation.id).emit("message:new", { ...message, timestamp: message.timestamp.toISOString() });
    getIo().emit("conversation:updated", { id: conversation.id, updatedAt, humanTakeover: true });
    addScoreByCondition(orgId, conversation.contactId, "MESSAGE_SENT", "Template enviado por agente").catch(() => {});
    res.json({ message });
  } catch (error: any) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: "Template o variables inválidas" });
    if (["Template no encontrado", "Template no aprobado", "WhatsApp no configurado"].includes(error?.message)) {
      return res.status(400).json({ error: error.message });
    }
    console.error("sendTemplate error:", error?.response?.data?.error?.message || error?.message);
    res.status(502).json({ error: "Meta rechazó la plantilla. Verifica su estado, idioma y variables; no se guardó como enviada." });
  }
}

// Reinicia la memoria del bot (testing): flujo al paso 0, takeover liberado,
// y la IA solo ve mensajes posteriores al reset. Por defecto también limpia el
// pedido abierto, ubicación de prueba y etiquetas automáticas para re-testear.
export async function resetBot(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedConversation(req.params.id, orgId);
    if (!owned) return res.status(404).json({ error: "Conversacion no encontrada" });
    const clearOrder = req.body?.clearOrder !== false;
    const { conversation: conv, deletedOpenDeals } = await convService.resetBotMemory(req.params.id, {
      clearOrder,
    });
    getIo().emit("conversation:updated", {
      id: conv.id,
      status: conv.status,
      humanTakeover: false,
      botReset: true,
    });
    if (deletedOpenDeals > 0) {
      getIo().emit("deal:updated", { contactId: conv.contactId });
    }
    res.json({ conversation: conv, deletedOpenDeals });
  } catch {
    res.status(500).json({ error: "Error al reiniciar el bot" });
  }
}

export async function assignAgent(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedConversation(req.params.id, orgId);
    if (!owned) return res.status(404).json({ error: "Conversacion no encontrada" });
    const { agentId } = z.object({ agentId: z.string().uuid() }).parse(req.body);
    const conv = await convService.assignAgent(req.params.id, agentId);
    getIo().emit("agent:assigned", { conversationId: req.params.id, agentId });
    res.json({ conversation: conv });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    res.status(500).json({ error: "Error al asignar agente" });
  }
}

export async function updateStatus(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedConversation(req.params.id, orgId);
    if (!owned) return res.status(404).json({ error: "Conversacion no encontrada" });
    const { status } = z.object({ status: z.string() }).parse(req.body);
    const agentId = (req as any).user?.id as string | undefined;
    const conv = await convService.updateStatus(req.params.id, status, agentId);
    getIo().emit("conversation:updated", {
      id: req.params.id,
      status: conv.status,
      humanTakeover: conv.humanTakeover,
      assignedAgentId: conv.assignedAgentId,
    });

    // Lead scoring: CONVERSATION_CLOSED
    if (status === "closed" && conv?.contactId) {
      addScoreByCondition((req as any).user?.orgId || "", conv.contactId, "CONVERSATION_CLOSED", "Conversacion cerrada").catch(() => {});
    }

    res.json({ conversation: conv });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    res.status(500).json({ error: "Error al actualizar estado" });
  }
}

export async function postSaleHandoff(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedConversation(req.params.id, orgId);
    if (!owned) return res.status(404).json({ error: "Conversacion no encontrada" });
    const { triggerPostSaleAiForConversation } = await import("../services/whatsapp.service");
    const result = await triggerPostSaleAiForConversation(req.params.id);
    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }
    res.json({ ok: true, conversation: result.conversation });
  } catch (error: any) {
    console.error("postSaleHandoff error:", error?.message || error);
    res.status(500).json({ error: "Error al activar Modo Posventa" });
  }
}

export async function addNote(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedContact(req.params.contactId, orgId);
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    const { content } = z.object({ content: z.string().min(1) }).parse(req.body);
    const agentId = (req as any).user?.id;
    const note = await convService.addNote(req.params.contactId, content, agentId);
    res.status(201).json({ note });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    res.status(500).json({ error: "Error al agregar nota" });
  }
}

export async function addTag(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedContact(req.params.contactId, orgId);
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    const { tagId } = z.object({ tagId: z.string().uuid() }).parse(req.body);
    await convService.addTag(req.params.contactId, tagId);

    // Lead scoring: TAG_ADDED
    addScoreByCondition((req as any).user?.orgId || "", req.params.contactId, "TAG_ADDED", "Tag agregado al contacto").catch(() => {});

    res.json({ message: "Tag agregado" });
  } catch (error) {
    if (error instanceof z.ZodError) return res.status(400).json({ error: error.errors });
    res.status(500).json({ error: "Error al agregar tag" });
  }
}

export async function removeTag(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await convService.getOwnedContact(req.params.contactId, orgId);
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    await convService.removeTag(req.params.contactId, req.params.tagId);
    res.json({ message: "Tag eliminado" });
  } catch {
    res.status(500).json({ error: "Error al eliminar tag" });
  }
}

export async function listContacts(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { search, page, pageSize } = req.query;
    const result = await convService.getContacts(
      search as string,
      page ? parseInt(page as string) : undefined,
      pageSize ? parseInt(pageSize as string) : undefined,
      orgId,
    );
    res.json(result);
  } catch {
    res.status(500).json({ error: "Error al obtener contactos" });
  }
}

export async function exportContacts(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const data = await convService.exportContacts(orgId);
    // Neutralizar CSV injection: prefijar valores que empiezan con = + - @
    const safe = (v: string) => (/^[=+\-@]/.test(v) ? `'${v}` : v).replace(/"/g, '""');
    const csv = [
      "Telefono,Nombre,Primer Contacto,Ultima Actividad,Tags",
      ...data.map((c) => `"${safe(c.phone)}","${safe(c.name)}","${c.firstContact}","${c.lastActivity}","${safe(c.tags)}"`),
    ].join("\n");

    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=contactos.csv");
    res.send(csv);
  } catch {
    res.status(500).json({ error: "Error al exportar" });
  }
}

/* ── Outbound media (upload + send) ───────────────── */

const MIME_TO_TYPE: Record<string, "image" | "video" | "document" | "audio"> = {
  "image/jpeg": "image", "image/png": "image", "image/webp": "image", "image/gif": "image",
  "video/mp4": "video", "video/3gpp": "video", "video/quicktime": "video",
  "audio/ogg": "audio", "audio/mpeg": "audio", "audio/mp4": "audio", "audio/amr": "audio",
  "audio/webm": "audio", "audio/wav": "audio", "audio/x-wav": "audio", "audio/aac": "audio", "audio/x-m4a": "audio",
  "application/pdf": "document",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "document",
  "text/plain": "document",
};

export { upload };

export async function sendMedia(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { caption, type: typeOverride, voiceNote } = req.body as { caption?: string; type?: string; voiceNote?: string };
    const file = (req as any).file;

    if (!file) return res.status(400).json({ error: "archivo requerido" });

    const conversation = await prisma.conversation.findFirst({
      where: { id: req.params.id, orgId },
      include: { contact: true },
    });
    if (!conversation) return res.status(404).json({ error: "Conversacion no encontrada" });

    let finalMime = normalizeUploadedMime(file.mimetype || "application/octet-stream");
    const mediaType = (typeOverride as any) || MIME_TO_TYPE[finalMime] || "document";
    let finalPath = file.path;
    let finalFilename = file.originalname;
    let finalSize = file.size;

    // Gate de la ventana de 24h: media también requiere ventana abierta
    const { canSendFreeForm, trackOutbound } = await import("../services/session.service");
    const { cancelPendingBotReply } = await import("../services/whatsapp.service");
    cancelPendingBotReply(conversation.id);
    const window = await canSendFreeForm(conversation.contact.id);
    if (!window.allowed) {
      try { fs.unlinkSync(file.path); } catch {}
      return res.status(400).json({
        error: "La ventana de 24 horas está cerrada. Meta solo permite responder con un template aprobado.",
        code: "WINDOW_CLOSED",
      });
    }

    if (mediaType === "audio" && shouldConvertAudioToOgg(finalMime, voiceNote === "true")) {
      const convertedName = `${path.basename(file.path, path.extname(file.path))}.ogg`;
      const convertedPath = path.join(UPLOADS_DIR, convertedName);
      try {
        await execFileAsync("ffmpeg", [
          "-y",
          "-i", file.path,
          "-vn",
          "-c:a", "libopus",
          "-b:a", "24k",
          "-ac", "1",
          "-ar", "16000",
          convertedPath,
        ]);
        try { fs.unlinkSync(file.path); } catch {}
        finalPath = convertedPath;
        finalMime = "audio/ogg";
        finalFilename = `${path.basename(file.originalname, path.extname(file.originalname)) || "nota-voz"}.ogg`;
        finalSize = fs.statSync(convertedPath).size;
      } catch (convErr: any) {
        console.warn("[MEDIA] No se pudo convertir audio con ffmpeg:", convErr?.message || convErr);
        try { fs.unlinkSync(convertedPath); } catch {}
        if (!["audio/ogg", "audio/mpeg", "audio/mp4", "audio/amr", "audio/aac"].includes(finalMime)) {
          try { fs.unlinkSync(file.path); } catch {}
          return res.status(500).json({
            error: "No se pudo convertir la nota de voz a formato OGG compatible con WhatsApp.",
          });
        }
      }
    }

    const engine = resolveEngine();
    const buffer = fs.readFileSync(finalPath);
    const ok = await engine.sendMedia(
      conversation.contact.phone,
      buffer,
      finalMime,
      mediaType,
      caption,
      finalFilename
    );
    if (ok) trackOutbound(conversation.contact.id).catch(() => {});

    if (!ok) {
      // Cleanup file
      try { fs.unlinkSync(finalPath); } catch {}
      return res.status(500).json({ error: "Meta rechazo el envio. Verifica que el numero esta registrado en Meta." });
    }

    // Save message
    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: "outbound",
        type: mediaType,
        content: caption || `[${mediaType}]`,
        mediaUrl: `/uploads/${path.basename(finalPath)}`,
        mediaLocalPath: finalPath,
        mediaMimeType: finalMime,
        mediaFilename: finalFilename,
        mediaSize: finalSize,
      },
    });

    const prevMediaVars = clearConversationTelegramAlerts(conversation.contextVars);
    await prisma.conversation.update({
      where: { id: conversation.id },
      // Media enviada por un humano: también frena el bot
      data: {
        updatedAt: new Date(),
        ...(conversation.status === "waiting_agent" ? { status: "active" } : {}),
        humanTakeover: true,
        contextVars: { ...prevMediaVars, humanTakeoverAt: new Date().toISOString() },
      },
    });
    prisma.contactTags
      .deleteMany({
        where: {
          contactId: conversation.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});

    getIo().to(conversation.id).emit("message:new", {
      ...message,
      timestamp: message.timestamp.toISOString(),
    });
    getIo().emit("conversation:updated", { id: conversation.id, humanTakeover: true, updatedAt: new Date() });

    res.json({ success: true, message });
  } catch (err: any) {
    console.error("sendMedia error:", err);
    res.status(500).json({ error: err.message });
  }
}

export async function listConversationPromoResources(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const conversation = await prisma.conversation.findFirst({
      where: { id: req.params.id, orgId },
      select: { id: true, botId: true, contextVars: true },
    });
    if (!conversation) return res.status(404).json({ error: "Conversacion no encontrada" });

    const vars = (conversation.contextVars as Record<string, any>) || {};
    const activePromoId: string | null = vars.activePromo?.id || null;
    const sentResourceIds: string[] = Array.isArray(vars.sentPromoResources)
      ? vars.sentPromoResources.map(String)
      : [];

    const promos = await prisma.botPromo.findMany({
      where: {
        orgId,
        isActive: true,
        ...(conversation.botId ? { botId: conversation.botId } : {}),
      },
      select: { id: true, name: true, resources: true, priority: true },
      orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
    });

    const flattened = promos
      .flatMap((p) => {
        const list = normalizePromoResources(p.resources);
        return list.map((r) => ({
          ...r,
          promoId: p.id,
          promoName: p.name,
          isActivePromo: p.id === activePromoId,
        }));
      })
      .sort((a, b) => Number(b.isActivePromo) - Number(a.isActivePromo));

    res.json({ activePromoId, sentResourceIds, resources: flattened });
  } catch (err: any) {
    res.status(500).json({ error: err.message || "Error al cargar recursos" });
  }
}

export async function sendConversationPromoResource(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { promoId, resourceId } = (req.body || {}) as { promoId?: string; resourceId?: string };
    if (!promoId || !resourceId) {
      return res.status(400).json({ error: "promoId y resourceId son requeridos" });
    }

    const conversation = await prisma.conversation.findFirst({
      where: { id: req.params.id, orgId },
      include: { contact: true },
    });
    if (!conversation) return res.status(404).json({ error: "Conversacion no encontrada" });

    const promo = await prisma.botPromo.findFirst({
      where: { id: promoId, orgId },
      select: { id: true, name: true, resources: true },
    });
    if (!promo) return res.status(404).json({ error: "Promo no encontrada" });

    const resource = normalizePromoResources(promo.resources).find((r) => r.id === resourceId);
    if (!resource) return res.status(404).json({ error: "Recurso no encontrado" });

    const { canSendFreeForm, trackOutbound } = await import("../services/session.service");
    const { cancelPendingBotReply, sendPromoResourceMedia } = await import("../services/whatsapp.service");
    cancelPendingBotReply(conversation.id);
    const window = await canSendFreeForm(conversation.contact.id);
    if (!window.allowed) {
      return res.status(400).json({
        error: "La ventana de 24 horas está cerrada. Meta solo permite responder con un template aprobado.",
        code: "WINDOW_CLOSED",
      });
    }

    const engine = resolveEngine();
    const sendRes = await sendPromoResourceMedia(engine, conversation.contact.phone, resource);
    if (!sendRes.ok) {
      return res.status(500).json({ error: "No se pudo enviar el recurso por WhatsApp." });
    }
    trackOutbound(conversation.contact.id).catch(() => {});

    const message = await prisma.message.create({
      data: {
        conversationId: conversation.id,
        direction: "outbound",
        type: resource.type,
        content: resource.caption || resource.title || `[${resource.type}]`,
        mediaUrl: resource.url,
        mediaMimeType: sendRes.mimeType,
        mediaFilename: sendRes.filename,
        mediaSize: sendRes.size,
      },
    });

    const prevVars = clearConversationTelegramAlerts(conversation.contextVars);
    const prevSent = Array.isArray((prevVars as any).sentPromoResources)
      ? (prevVars as any).sentPromoResources.map(String)
      : [];
    const sentResourceIds = Array.from(new Set([...prevSent, resource.id]));
    const nowIso = new Date().toISOString();

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: {
        updatedAt: new Date(),
        ...(conversation.status === "waiting_agent" ? { status: "active" } : {}),
        humanTakeover: true,
        contextVars: {
          ...prevVars,
          humanTakeoverAt: nowIso,
          lastHumanReplyAt: nowIso,
          sentPromoResources: sentResourceIds,
        },
      },
    });
    prisma.contactTags
      .deleteMany({
        where: {
          contactId: conversation.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});

    getIo().to(conversation.id).emit("message:new", {
      ...message,
      timestamp: message.timestamp.toISOString(),
    });
    getIo().emit("conversation:updated", { id: conversation.id, humanTakeover: true, updatedAt: new Date() });

    res.json({ success: true, message, sentResourceIds });
  } catch (err: any) {
    console.error("sendConversationPromoResource error:", err);
    res.status(500).json({ error: err.message || "Error al enviar recurso" });
  }
}

/* Bulk contacts import (.vcf vCard / CSV) */
export async function importContacts(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const { contacts: rawContacts, rawText, overwriteExisting } = req.body as {
      contacts?: { phone: string; name?: string }[];
      rawText?: string;
      overwriteExisting?: boolean;
    };

    const parsedFromText = typeof rawText === "string" && rawText.trim() ? parseContactsText(rawText) : [];
    const contacts = Array.isArray(rawContacts) && rawContacts.length > 0 ? rawContacts : parsedFromText;

    if (!contacts || contacts.length === 0) {
      return res.status(400).json({ error: "No se encontraron contactos válidos (.vcf o .csv con nombre y teléfono)" });
    }
    if (contacts.length > 5000) {
      return res.status(400).json({ error: "Maximo 5000 contactos por carga" });
    }

    let created = 0;
    let updated = 0;
    let skipped = 0;
    const errors: string[] = [];

    for (const item of contacts) {
      try {
        const phone = normalizeParaguayPhone(item.phone);
        if (!phone) {
          errors.push(`Telefono invalido: ${item.phone}`);
          skipped++;
          continue;
        }
        const cleanName = typeof item.name === "string" ? item.name.trim().slice(0, 100) : "";
        const existing = await prisma.contact.findUnique({ where: { phone } });
        if (existing) {
          if (existing.orgId && existing.orgId !== orgId) {
            skipped++;
            continue;
          }
          const canUpdateName =
            Boolean(cleanName) &&
            !isGenericOrEmojiContactName(cleanName) &&
            (Boolean(overwriteExisting) || isGenericOrEmojiContactName(existing.name));
          if (canUpdateName && existing.name !== cleanName) {
            await prisma.contact.update({
              where: { id: existing.id },
              data: { name: cleanName, ...(!existing.orgId ? { orgId } : {}) },
            });
            updated++;
          } else {
            skipped++;
          }
          continue;
        }
        await prisma.contact.create({ data: { phone, name: cleanName || null, orgId } });
        created++;
      } catch (err: any) {
        errors.push(`${item.phone}: ${err.message}`);
        skipped++;
      }
    }

    if (created > 0 || updated > 0) {
      getIo().emit("conversation:updated", { contactsImported: true });
    }

    res.json({ created, updated, skipped, errors: errors.slice(0, 10), total: contacts.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function updateContactName(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const rawName = typeof req.body?.name === "string" ? req.body.name.trim().slice(0, 100) : "";
    if (!rawName) {
      return res.status(400).json({ error: "El nombre no puede estar vacío" });
    }
    const existing = await prisma.contact.findFirst({
      where: { id: req.params.id, orgId },
      select: { id: true },
    });
    if (!existing) return res.status(404).json({ error: "Contacto no encontrado" });
    const contact = await prisma.contact.update({
      where: { id: existing.id },
      data: { name: rawName },
    });
    getIo().emit("conversation:updated", { contactId: contact.id, name: rawName });
    res.json({ contact });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

export async function deleteContact(req: Request, res: Response) {
  try {
    const orgId = requireOrgId(req, res);
    if (!orgId) return;
    const owned = await prisma.contact.findFirst({ where: { id: req.params.id, orgId }, select: { id: true } });
    if (!owned) return res.status(404).json({ error: "Contacto no encontrado" });
    await prisma.message.deleteMany({ where: { conversation: { contactId: req.params.id } } });
    await prisma.conversation.deleteMany({ where: { contactId: req.params.id } });
    await prisma.contactTags.deleteMany({ where: { contactId: req.params.id } });
    await prisma.contactNote.deleteMany({ where: { contactId: req.params.id } });
    await prisma.contact.delete({ where: { id: req.params.id } });
    res.json({ ok: true });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}
