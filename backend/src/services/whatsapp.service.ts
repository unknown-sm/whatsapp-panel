import axios from "axios";
import fs from "fs/promises";
import path from "path";
import prisma from "../lib/prisma";
import { getIo } from "../lib/socket";
import {
  generateResponse,
  classifyIntent,
  getHandoffPolicyConfig,
  detectPostSaleIssueText,
  expandVacationHolidayDates,
  buildVacationPromptNotice,
  isDateInVacation,
} from "./ai.service";
import { resolveEngine } from "./whatsapp-engine";
import { findBotByKeyword } from "./bot.service";
import { addScoreByCondition } from "./leadscore.service";
import { isBlacklisted } from "./blacklist.service";
import * as sessionService from "./session.service";
import * as attributionService from "./attribution.service";
import * as mediaService from "./media.service";
import * as locationService from "./location.service";
import * as npsService from "./nps.service";
import { getKnowledgeContent } from "./knowledge.service";
import { getLiveInventoryContext } from "./store-inventory.service";
import { getPlaybookPromptForContact } from "./playbook.service";
import { findMatchingPromoForBot, formatActivePromoPrompt, normalizePromoResources, type PromoResource } from "./promo.service";
import { detectConversationFarewell, buildFarewellReply } from "./followup.service";
import { hasExplicitOrderOrDeliverySignal, isConsultativeDiscoveryTurn } from "./prompt-context.service";
import {
  prepareBotResponse,
  sanitizePromoOpenerText,
  isGenericOrEmojiContactName,
  extractCustomerNameFromMessage,
  shouldUpgradeContactName,
} from "./bot-response.service";
import { normalizeParaguayPhone } from "./contact-import.service";
import { MessageBatcher } from "./message-batcher.service";
import {
  applyInboundPaymentReceiptToOpenDeals,
  applyInboundRescheduleToOpenDeals,
  createOrUpdateOrderDealForContact,
  createReviewDealForUnlinkedGps,
  dispatchOrderCreatedToMeta,
  markOpenDealInTransitFromHumanMessage,
  parseRescheduleSignal,
  promoteGpsReceivedDealsForContact,
} from "./pipeline.service";
import { getDispatchConfig, getDispatchWindowStatus, getParaguayClockNow, isEncomiendaText } from "./dispatch.service";
import { detectInteriorTrustNeed, getEncomiendaProofConfig, selectEncomiendaProofPhotos } from "./encomienda-proof.service";
import { classifyCity } from "./sales-tools.service";
import { cacheExternalProductImageLocally } from "./image-compat.service";
import {
  DEFAULT_DELIVERY_ZONES_CONFIG,
  detectConversationDeliveryZone,
  detectParaguayCityLabel,
  getDeliveryZonesConfig,
  matchDeliveryZone,
} from "./delivery-zones.service";
import { autoAssignAgent } from "./routing.service";
import {
  clearConversationTelegramAlerts,
  notifyTelegramBotFailure,
  notifyTelegramEscalation,
  notifyTelegramHumanSla,
  notifyTelegramOrder,
  resolveAppUrl,
} from "./telegram.service";

async function ensureContactTag(contactId: string, name: string, color: string) {
  const tag = await prisma.tag.upsert({
    where: { name },
    create: { name, color },
    update: {},
  });
  await prisma.contactTags.upsert({
    where: { contactId_tagId: { contactId, tagId: tag.id } },
    create: { contactId, tagId: tag.id },
    update: {},
  });
}

async function removeContactTagByName(contactId: string, name: string) {
  await prisma.contactTags.deleteMany({
    where: { contactId, tag: { name } },
  });
}

const engine = resolveEngine();

const lastBotErrorByConv = new Map<string, { message: string; at: number }>();
const watchdogTracker = new Map<string, { attempts: number; alerted: boolean; lastAt: number }>();
const lastAnsweredInboundTsByConv = new Map<string, number>();

const botMessageBatcher = new MessageBatcher<{ text: string; inboundMessageId?: string; timestampMs?: number }>(
  30_000,
  async (conversationId, batch) => {
    const maxBatchTs = batch.reduce((max, item) => Math.max(max, item.timestampMs || 0), 0);
    if (maxBatchTs > 0 && (lastAnsweredInboundTsByConv.get(conversationId) || 0) >= maxBatchTs) {
      console.log(`[BOT] Tanda ya respondida omitida para ${conversationId}`);
      return;
    }
    // Releer al vencer la espera: un agente pudo tomar la conversación mientras
    // el cliente escribía y en ese caso el bot no debe responder.
    const conversation = await prisma.conversation.findUnique({ where: { id: conversationId } });
    if (!conversation?.botId || conversation.status !== "active" || conversation.humanTakeover) return;
    if (await isBlacklisted(conversation.contactId)) return;
    const userMessage = batch.map((item) => item.text).filter(Boolean).join("\n");
    try {
      await processBotFlowHumanized(
        conversation,
        userMessage,
        batch[batch.length - 1]?.inboundMessageId,
      );
      lastBotErrorByConv.delete(conversationId);
    } catch (err: any) {
      lastBotErrorByConv.set(conversationId, {
        message: String(err?.message || err || "Error ejecutando IA"),
        at: Date.now(),
      });
      throw err;
    }
  },
);

export function cancelPendingBotReply(conversationId: string): boolean {
  return botMessageBatcher.cancel(conversationId);
}

export interface ParsedSmbMessageEcho {
  externalId?: string;
  customerPhone: string;
  type: string;
  text: string;
  media: ReturnType<typeof mediaService.extractMediaFromPayload>;
  timestampMs?: number;
}

export function extractSmbMessageEchoes(change: any): ParsedSmbMessageEcho[] {
  const value = change?.value;
  const echoes = value?.message_echoes;
  if (change?.field !== "smb_message_echoes" && !Array.isArray(echoes)) return [];
  if (!Array.isArray(echoes)) return [];

  const out: ParsedSmbMessageEcho[] = [];
  for (const echo of echoes) {
    if (!echo || typeof echo !== "object") continue;
    const customerPhone = normalizeParaguayPhone(echo.to || echo.recipient_id);
    if (!customerPhone) continue;
    const media = mediaService.extractMediaFromPayload(echo);
    const rawType = typeof echo.type === "string" ? echo.type.toLowerCase() : "text";
    const type = rawType || "text";
    const bodyText =
      (typeof echo.text?.body === "string" ? echo.text.body : "") ||
      media?.caption ||
      (typeof echo[type]?.caption === "string" ? echo[type].caption : "") ||
      (typeof echo.interactive?.body?.text === "string" ? echo.interactive.body.text : "");
    const text = (bodyText || `[${type}]`).trim();
    const externalId = typeof echo.id === "string" && echo.id.trim() ? echo.id.trim() : undefined;
    const tsSec = Number(echo.timestamp || 0);
    out.push({
      ...(externalId ? { externalId } : {}),
      customerPhone,
      type,
      text,
      media,
      ...(Number.isFinite(tsSec) && tsSec > 0 ? { timestampMs: tsSec * 1000 } : {}),
    });
  }
  return out;
}

export async function sendWhatsAppMessage(phoneNumber: string, message: string): Promise<boolean> {
  return engine.sendText(phoneNumber, message);
}

export async function sendWhatsAppMediaById(phoneNumber: string, mediaId: string, type: "image" | "video" | "document" | "audio" | "sticker", caption?: string, filename?: string): Promise<boolean> {
  return engine.sendMediaById(phoneNumber, mediaId, type, caption, filename);
}

export async function sendWhatsAppMedia(phoneNumber: string, buffer: Buffer, mimeType: string, type: "image" | "video" | "document" | "audio" | "sticker", caption?: string, filename?: string): Promise<boolean> {
  return engine.sendMedia(phoneNumber, buffer, mimeType, type, caption, filename);
}

function inferMimeFromUrl(url: string, type: PromoResource["type"]): string {
  const clean = url.split("?")[0].toLowerCase();
  if (clean.endsWith(".mp4")) return "video/mp4";
  if (clean.endsWith(".mov")) return "video/quicktime";
  if (clean.endsWith(".3gp") || clean.endsWith(".3gpp")) return "video/3gpp";
  if (clean.endsWith(".pdf")) return "application/pdf";
  if (clean.endsWith(".png")) return "image/png";
  if (clean.endsWith(".webp")) return "image/webp";
  if (type === "video") return "video/mp4";
  if (type === "document") return "application/pdf";
  return "image/jpeg";
}

export async function sendPromoResourceMedia(
  mediaEngine: ReturnType<typeof resolveEngine>,
  phone: string,
  resource: PromoResource,
): Promise<{ ok: boolean; mimeType: string; filename: string; size: number }> {
  let buffer: Buffer;
  let mimeType = inferMimeFromUrl(resource.url, resource.type);
  const rawName = path.basename(resource.url.split("?")[0] || "recurso");
  const filename = rawName || `${resource.id}${resource.type === "video" ? ".mp4" : resource.type === "document" ? ".pdf" : ".jpg"}`;

  if (resource.url.startsWith("/uploads/")) {
    const filePath = path.resolve(process.cwd(), "uploads", path.basename(resource.url));
    buffer = await fs.readFile(filePath);
  } else {
    const resp = await axios.get(resource.url, { responseType: "arraybuffer", timeout: 20000 });
    buffer = Buffer.from(resp.data);
    const headerMime = String(resp.headers?.["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (headerMime && headerMime !== "application/octet-stream") {
      mimeType = headerMime;
    }
  }

  const ok = await mediaEngine.sendMedia(
    phone,
    buffer,
    mimeType,
    resource.type,
    resource.caption || undefined,
    filename,
  );
  return { ok, mimeType, filename, size: buffer.length };
}

/** Formatea el mensaje o foto citada por el cliente en WhatsApp ("responder a..."). */
export function formatQuotedReplyPrefix(
  quoted?: { type?: string | null; content?: string | null; transcription?: string | null } | null,
): string {
  if (!quoted) return "";
  const transcript = quoted.transcription?.trim();
  if (quoted.type === "image" && transcript) {
    return `[Respondiendo a foto anterior: "${transcript.slice(0, 180)}"]`;
  }
  const cleanContent = quoted.content?.trim();
  if (cleanContent && cleanContent !== "[image]") {
    return `[Respondiendo al mensaje anterior: "${cleanContent.slice(0, 180)}"]`;
  }
  return "";
}

/** Combina el texto del mensaje con ubicacion GPS o transcripcion de voz para que la IA entienda todo. */
export function formatInboundContentForAI(
  content: string,
  transcription?: string | null,
  location?: { type?: string | null; latitude?: number | null; longitude?: number | null },
): string {
  if (location?.type === "location" || (location?.latitude != null && location?.longitude != null)) {
    const label = (content || "").trim() || "Ubicación compartida";
    const coords =
      location?.latitude != null && location?.longitude != null
        ? ` (${location.latitude}, ${location.longitude})`
        : "";
    return `[Ubicación GPS de WhatsApp recibida: ${label}${coords}]`;
  }
  const cleanTranscript = transcription?.trim();
  if (!cleanTranscript) return content;
  const cleanContent = (content || "").trim();
  if (location?.type === "image") {
    if (!cleanContent || cleanContent === "[image]") {
      return `[Imagen enviada por el cliente]: ${cleanTranscript}`;
    }
    return `${cleanContent}\n[Imagen enviada por el cliente]: ${cleanTranscript}`;
  }
  if (!cleanContent || cleanContent === "[audio]" || cleanContent === "[voice]") {
    return `[Nota de voz]: ${cleanTranscript}`;
  }
  return `${cleanContent}\n[Nota de voz]: ${cleanTranscript}`;
}

export async function processIncomingMessage(data: any, organizationId?: string) {
  const entry = data.entry?.[0];
  if (!entry) return;

  const changes = entry.changes || [];
  for (const change of changes) {
    const value = change.value;
    if (change.field === "tracking_events") {
      const eventCount = Array.isArray(value?.events) ? value.events.length : 0;
      console.log(`[META_TRACKING_EVENT] Recibido (${eventCount} eventos)`);
      continue;
    }
    if (change.field === "smb_app_state_sync" && Array.isArray(value?.state_sync)) {
      const orgId = organizationId || null;
      let syncedCount = 0;
      if (orgId) {
        for (const syncItem of value.state_sync) {
          if (syncItem?.type !== "contact" || syncItem?.action === "remove") continue;
          const rawPhone = syncItem?.contact?.phone_number || syncItem?.metadata?.phone_number;
          const rawFullName =
            syncItem?.contact?.full_name ||
            [syncItem?.contact?.first_name, syncItem?.contact?.last_name].filter(Boolean).join(" ").trim();
          const phone = normalizeParaguayPhone(rawPhone);
          const cleanName = typeof rawFullName === "string" ? rawFullName.trim() : "";
          if (!phone || !cleanName || isGenericOrEmojiContactName(cleanName)) continue;
          try {
            const existing = await prisma.contact.findUnique({ where: { phone } });
            if (!existing) {
              await prisma.contact.create({ data: { phone, name: cleanName, orgId } });
              syncedCount += 1;
            } else if ((!existing.orgId || existing.orgId === orgId) && existing.name !== cleanName) {
              const updatedContact = await prisma.contact.update({
                where: { id: existing.id },
                data: { name: cleanName, ...(!existing.orgId ? { orgId } : {}) },
              });
              syncedCount += 1;
              getIo().emit("conversation:updated", { contactId: updatedContact.id, phone });
            }
          } catch {}
        }
      }
      if (syncedCount > 0) {
        console.log(`[COEXISTENCE] smb_app_state_sync: ${syncedCount} contactos sincronizados`);
      }
      continue;
    }
    const smbEchoes = extractSmbMessageEchoes(change);
    if (smbEchoes.length > 0) {
      const orgId = organizationId || null;
      for (const echo of smbEchoes) {
        if (echo.externalId) {
          const alreadySaved = await prisma.message.findFirst({
            where: { externalId: echo.externalId },
            select: { id: true },
          });
          if (alreadySaved) continue;
        }
        let contact = await prisma.contact.findFirst({
          where: {
            phone: echo.customerPhone,
            ...(orgId ? { orgId } : {}),
          },
        });
        if (!contact) {
          const existingByPhone = await prisma.contact.findUnique({ where: { phone: echo.customerPhone } });
          if (existingByPhone) {
            if (existingByPhone.orgId && orgId && existingByPhone.orgId !== orgId) continue;
            contact = existingByPhone;
          } else {
            contact = await prisma.contact.create({
              data: { phone: echo.customerPhone, orgId: orgId || undefined },
            });
          }
        }
        let conv = await prisma.conversation.findFirst({
          where: {
            contactId: contact.id,
            status: { in: ["active", "waiting_agent"] },
          },
          orderBy: { updatedAt: "desc" },
        });
        const now = new Date();
        if (!conv) {
          const defaultBot = await findBotByKeyword("");
          conv = await prisma.conversation.create({
            data: {
              contactId: contact.id,
              botId: defaultBot?.id || null,
              status: "active",
              humanTakeover: true,
              orgId: contact.orgId || orgId || undefined,
              contextVars: { humanTakeoverAt: now.toISOString() },
            },
          });
        }

        cancelPendingBotReply(conv.id);

        let savedEchoMedia: {
          localPath: string;
          url: string;
          filename: string;
          size: number;
          buffer: Buffer;
          mimeType: string;
        } | null = null;
        let echoTranscription: string | null = null;
        if (echo.media?.mediaId) {
          try {
            savedEchoMedia = await mediaService.saveMediaLocally(
              echo.media.mediaId,
              echo.media.mimeType || "application/octet-stream",
            );
            if (echo.media.type === "audio" || echo.media.type === "voice") {
              echoTranscription = await mediaService
                .transcribeAudioIfPossible(
                  echo.media.mediaId,
                  savedEchoMedia
                    ? { buffer: savedEchoMedia.buffer, mimeType: savedEchoMedia.mimeType }
                    : undefined,
                )
                .catch(() => null);
            }
          } catch (echoMediaErr) {
            console.warn(
              `[COEXISTENCE] No se pudo descargar media de eco ${echo.media.mediaId}:`,
              (echoMediaErr as Error).message,
            );
          }
        }

        const echoMsg = await prisma.message.create({
          data: {
            conversationId: conv.id,
            direction: "outbound",
            externalId: echo.externalId || null,
            type: echo.type,
            content: echo.text,
            mediaUrl: savedEchoMedia?.url,
            mediaLocalPath: savedEchoMedia?.localPath,
            mediaMimeType: echo.media?.mimeType,
            mediaFilename: savedEchoMedia?.filename,
            mediaSize: savedEchoMedia?.size,
            transcription: echoTranscription,
          },
        });
        const { unattendedTagAppliedAt: _u, ...cleanVars } = clearConversationTelegramAlerts(conv.contextVars);
        await prisma.conversation.update({
          where: { id: conv.id },
          data: {
            updatedAt: now,
            ...(conv.status === "waiting_agent" ? { status: "active" } : {}),
            humanTakeover: true,
            contextVars: { ...cleanVars, humanTakeoverAt: now.toISOString() },
          },
        });
        removeContactTagByName(contact.id, "Atender humano").catch(() => {});
        removeContactTagByName(contact.id, "Cliente desatendido").catch(() => {});
        markOpenDealInTransitFromHumanMessage(contact.id, echo.text || echoTranscription || "").catch(() => {});
        sessionService.trackOutbound(contact.id).catch(() => {});
        import("./followup.service").then((m) => m.refreshFollowUpSchedule(conv.id)).catch(() => {});
        getIo().emit("message:new", { ...echoMsg, timestamp: echoMsg.timestamp.toISOString() });
        getIo().emit("conversation:updated", {
          id: conv.id,
          contactId: contact.id,
          status: conv.status === "waiting_agent" ? "active" : conv.status,
          humanTakeover: true,
          updatedAt: now.toISOString(),
        });
        console.log(`[HUMAN_TAKEOVER] Intervención humana desde WhatsApp App en ${conv.id} (${echo.customerPhone}); bot pausado`);
      }
      continue;
    }
    const statuses = value.statuses || [];
    for (const st of statuses) {
      if (st?.status === "failed") {
        console.error(
          "[META_STATUS_FAILED]",
          st.recipient_id,
          st.id,
          JSON.stringify(st.errors || []),
        );
      }
    }
    const messages = value.messages || [];

    for (const msg of messages) {
      const phone = msg.from;

      // Defensa adicional: la deduplicación principal y atómica ocurre en
      // WebhookEvent antes de llamar a este procesador.
      if (msg.id) {
        const dup = await prisma.message.findFirst({ where: { externalId: msg.id }, select: { id: true } });
        if (dup) {
          console.log(`[WEBHOOK] Duplicado ignorado: ${msg.id}`);
          continue;
        }
      }

      // Extract media and location info if present
      const media = mediaService.extractMediaFromPayload(msg);
      const rawText = msg.text?.body || media?.caption || "";
      const location =
        locationService.extractLocationFromPayload(msg) ||
        locationService.extractLocationFromGoogleMapsText(rawText);
      const locationText = location ? locationService.formatLocationContent(location) : "";
      const quotedExternalId = typeof msg.context?.id === "string" ? msg.context.id : null;
      const quotedMsg = quotedExternalId
        ? await prisma.message
            .findFirst({
              where: { externalId: quotedExternalId },
              select: { type: true, content: true, transcription: true },
            })
            .catch(() => null)
        : null;
      const quotePrefix = formatQuotedReplyPrefix(quotedMsg);
      const baseText = rawText || locationText || (media ? `[${media.type}]` : "");
      const text = quotePrefix && baseText ? `${quotePrefix}\n${baseText}` : baseText;
      // Get contact name from Meta webhook
      const contactName = value.contacts?.[0]?.profile?.name || null;

      if (!text && !media && !location) continue;
      const orgId = organizationId || null;
      if (!orgId) throw new Error("Evento de WhatsApp sin organización asociada");
      let contact = await prisma.contact.findUnique({ where: { phone } });
      if (!contact) {
        contact = await prisma.contact.create({ data: { phone, name: contactName, orgId: orgId || undefined } });
      } else {
        const update: any = {};
        if (!contact.orgId && orgId) update.orgId = orgId;
        if (contactName && !contact.name) update.name = contactName;
        if (Object.keys(update).length > 0) {
          contact = await prisma.contact.update({ where: { id: contact.id }, data: update });
        }
      }

      const now = new Date();
      contact = await prisma.contact.update({
        where: { id: contact.id },
        data: {
          lastActivity: now,
          ...(location ? {
            latitude: location.latitude,
            longitude: location.longitude,
            locationUpdatedAt: now,
            // Un pin nuevo sin texto no debe borrar el nombre/dirección anterior.
            ...(location.name ? { locationName: location.name } : {}),
            ...(location.address ? { address: location.address } : {}),
          } : {}),
        },
      });

      // Meta CTWA: el mensaje inbound trae `referral` cuando viene de un
      // Click-to-WhatsApp ad o del botón CTA de una Facebook Page.
      const referral = msg.referral;
      const fromAd = !!referral && (referral.source_type === "ad" || referral.source_type === "post" || !!referral.ctwa_clid);

      // Session Manager: track 24h window (+ plazo FEP si viene de anuncio)
      sessionService.trackInbound(contact.id, { fromAd }).catch(() => {});

      // Attribution: referral CTWA (ctwa_clid + IDs de campaña) o ref legacy
      const wabaId = typeof entry.id === "string" ? entry.id : undefined;
      if (wabaId && value?.metadata?.phone_number_id) {
        prisma.whatsappConfig.updateMany({
          where: { phoneNumberId: String(value.metadata.phone_number_id), wabaId: null },
          data: { wabaId },
        }).catch(() => {});
      }
      const ctwaClid = typeof referral?.ctwa_clid === "string" ? referral.ctwa_clid : undefined;
      const ref = ctwaClid || data.ref || data.entry?.[0]?.changes?.[0]?.value?.ref;
      if (ref || referral) {
        attributionService.parseRefAndTrack(contact.id, ref, {
          ...data.metadata,
          ad_id: referral?.source_id,
          source: referral?.source_url || "facebook",
          headline: referral?.headline,
          ctwa_clid: ctwaClid,
          waba_id: wabaId,
          from_ctwa: Boolean(ctwaClid),
        }).catch(() => {});
      }

      // El cliente respondió: los follow-ups pendientes para esta conversación
      // se marcan como re-engaged (se hace luego de crear/encontrar la conversación).

      let conversation = await prisma.conversation.findFirst({
        where: { contactId: contact.id, status: { in: ["active", "waiting_agent"] } },
        orderBy: { updatedAt: "desc" },
      });

      if (!conversation) {
        const matchedBot = await findBotByKeyword(text);

        conversation = await prisma.conversation.create({
          data: { contactId: contact.id, botId: matchedBot?.id || null, status: matchedBot ? "active" : "waiting_agent", orgId: contact.orgId },
        });
      } else if (!conversation.botId && !conversation.assignedAgentId && !conversation.humanTakeover) {
        // La conversacion pudo haberse creado antes de que existiera ningun bot activo
        // (o sin bot por defecto). Sin reintentar aqui, botId quedaria en null para
        // siempre y el gate de processBotFlow (linea ~185) nunca se cumpliria.
        const matchedBot = await findBotByKeyword(text);
        if (matchedBot) {
          conversation = await prisma.conversation.update({
            where: { id: conversation.id },
            data: {
              botId: matchedBot.id,
              // waiting_agent significa "ningun bot la tomo"; si ahora si hay, activarla.
              // No toca conversaciones con agente asignado ni silenciadas (silencedUntil
              // las sigue frenando en isBlacklisted).
              ...(conversation.status === "waiting_agent" ? { status: "active" } : {}),
            },
          });
        }
      }

      // Guardar titulo/texto del anuncio CTWA en contextVars para identificar el producto aunque el cliente no escriba keyword
      if (referral && (referral.headline || referral.body || referral.source_url || referral.source_id || referral.ctwa_clid)) {
        const prevVars = (conversation.contextVars as any) || {};
        const nextVars = applyAdReferralToContextVars(prevVars, referral, now);
        conversation = await prisma.conversation.update({
          where: { id: conversation.id },
          data: { contextVars: nextVars },
        });
      }

      // Download + save media locally (if any)
      let savedMedia: { localPath: string; url: string; filename: string; size: number; buffer: Buffer; mimeType: string } | null = null;
      let transcription: string | null = null;
      if (media) {
        try {
          savedMedia = await mediaService.saveMediaLocally(media.mediaId, media.mimeType || "application/octet-stream");
          if (media.type === "audio" || media.type === "voice") {
            transcription = await mediaService.transcribeAudioIfPossible(
              media.mediaId,
              savedMedia ? { buffer: savedMedia.buffer, mimeType: savedMedia.mimeType } : undefined,
            );
          } else if (media.type === "image") {
            transcription = await mediaService.describeInboundImageIfPossible(
              media.mediaId,
              savedMedia ? { buffer: savedMedia.buffer, mimeType: savedMedia.mimeType } : undefined,
            ).catch(() => null);
          }
        } catch (mediaErr) {
          console.error(`[MEDIA] No se pudo descargar archivo ${media.mediaId}:`, mediaErr);
        }
      }

      const savedInbound = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: "inbound",
          externalId: msg.id || null,
          type: location ? "location" : media?.type || "text",
          content: text,
          mediaUrl: savedMedia?.url,
          mediaLocalPath: savedMedia?.localPath,
          mediaMimeType: media?.mimeType,
          mediaFilename: savedMedia?.filename,
          mediaSize: savedMedia?.size,
          transcription,
          locationName: location?.name,
          locationAddress: location?.address,
          latitude: location?.latitude,
          longitude: location?.longitude,
        },
      });

      // Follow-up: si hay attempts pendientes sin responder, marcar como replied
      try {
        const pendingAttempts = await prisma.followUpAttempt.findMany({
          where: { conversationId: conversation.id, replied: false },
          orderBy: { sentAt: "desc" },
          take: 1,
        });
        if (pendingAttempts.length > 0) {
          await prisma.followUpAttempt.update({
            where: { id: pendingAttempts[0].id },
            data: { replied: true },
          });
          // Lead scoring: FOLLOW_UP_REPLIED
          addScoreByCondition(contact.orgId || "", contact.id, "FOLLOW_UP_REPLIED", "Respondio un follow-up").catch(() => {});
        }
      } catch {}

      // Reprogramar el próximo follow-up a partir de esta actividad
      // (import dinámico: followup.service ya importa este módulo)
      const conversationId = conversation.id;
      import("./followup.service").then((m) => m.refreshFollowUpSchedule(conversationId)).catch(() => {});

      // Lead scoring: MESSAGE_RECEIVED
      addScoreByCondition(contact.orgId || "", contact.id, "MESSAGE_RECEIVED", "Mensaje recibido por WhatsApp").catch(() => {});

      // Lead scoring: KEYWORD_MATCHED if bot matched
      if (conversation.botId) {
        addScoreByCondition(contact.orgId || "", contact.id, "KEYWORD_MATCHED", `Keyword detectada: "${text.substring(0, 50)}"`).catch(() => {});
      }

      // NPS: detectar si es respuesta a una pregunta NPS (numero 0-10)
      try {
        if (media?.type === undefined && /^\d{1,2}$/.test(text.trim())) {
          const npsResult = await npsService.recordNpsResponse(contact.id, text);
          if (npsResult.recorded) {
            console.log(`NPS response recorded for contact ${contact.id}: ${text}`);
          }
        }
      } catch {}

      getIo().emit("message:new", {
        conversationId: conversation.id,
        phone,
        content: text,
        direction: "inbound",
        type: location ? "location" : media?.type || "text",
        mediaUrl: savedMedia?.url,
        mediaMimeType: media?.mimeType,
        transcription,
        locationName: location?.name,
        locationAddress: location?.address,
        latitude: location?.latitude,
        longitude: location?.longitude,
        timestamp: new Date().toISOString(),
      });

      getIo().emit("conversation:updated", {
        id: conversation.id,
        contactId: contact.id,
        phone,
        lastMessage: text,
        updatedAt: new Date().toISOString(),
      });

      // Comando de testing: "/reset" solo para telefonos autorizados o cuando ALLOW_CHAT_RESET=true
      // Se evalua antes del bloqueo por humanTakeover/waiting_agent para que el tester siempre pueda reiniciar.
      if (text.trim().toLowerCase() === "/reset" && canUseChatReset(phone)) {
        const { resetBotMemory } = await import("./conversation.service");
        await resetBotMemory(conversation.id, { clearOrder: true });
        await sendWhatsAppMessage(phone, "Memoria del bot y pedido de prueba reiniciados. Empezamos de cero: escribi tu consulta.");
        continue;
      }

      // Siempre que llegue un pin GPS: limpiar Falta GPS, promover pedido de delivery a Listo para Despacho (salvo reprogramado) y marcar GPS recibido si NO es encomienda.
      if (location) {
        removeContactTagByName(contact.id, "Falta GPS").catch(() => {});
        const [contactTagRows, openDealsForGps] = await Promise.all([
          prisma.contactTags.findMany({ where: { contactId: contact.id }, include: { tag: true } }).catch(() => []),
          prisma.deal
            .findMany({
              where: { contactId: contact.id, status: "OPEN" },
              select: { id: true, name: true, notes: true, tags: true },
            })
            .catch(() => []),
        ]);
        const isContactEncomienda =
          contactTagRows.some((ct) => /encomienda/i.test(ct.tag.name)) ||
          openDealsForGps.some(
            (d) =>
              (d.tags || []).some((t) => /encomienda/i.test(t)) ||
              isEncomiendaText(`${d.name || ""} ${d.notes || ""}`),
          );
        if (!isContactEncomienda) {
          ensureContactTag(contact.id, "GPS recibido", "#10B981").catch(() => {});
        }
        promoteGpsReceivedDealsForContact(contact.id, conversation.orgId || contact.orgId || orgId).catch(() => {});
        if (!isContactEncomienda && openDealsForGps.length === 0) {
          const convVars = (conversation.contextVars as any) || {};
          const lastHumanMs = convVars.lastHumanReplyAt ? new Date(convVars.lastHumanReplyAt).getTime() : NaN;
          const recentHumanActivity =
            conversation.humanTakeover ||
            conversation.status === "waiting_agent" ||
            (Number.isFinite(lastHumanMs) && Date.now() - lastHumanMs < 24 * 60 * 60 * 1000);
          if (recentHumanActivity) {
            createReviewDealForUnlinkedGps({
              contactId: contact.id,
              contactName: contact.name,
              contactPhone: contact.phone,
              orgId: conversation.orgId || contact.orgId || orgId,
              productHint: convVars.activePromo?.name || null,
              locationLabel: location.name || location.address || null,
              reason: "Cliente envió GPS tras intervención humana sin pedido registrado. Revisar chat para confirmar producto y monto.",
            }).catch(() => {});
            ensureContactTag(contact.id, "Revisar pedido", "#F97316").catch(() => {});
          }
        }
        if (conversation.humanTakeover || conversation.status === "waiting_agent") {
          notifyTelegramEscalation(conversation.orgId || contact.orgId || orgId, {
            contactName: contact.name,
            contactPhone: contact.phone,
            lastUserMessage: `📍 Ubicación GPS recibida (${location.latitude.toFixed(5)}, ${location.longitude.toFixed(5)})`,
            botReply: "El cliente envió su pin GPS mientras esperaba atención humana.",
            conversationId: conversation.id,
            appUrl: resolveAppUrl(),
          }).catch(() => {});
        }
      }

      // Detectar si el cliente pide reprogramar un pedido abierto ("para el jueves", "otro día", etc.)
      if (!location && text.trim()) {
        applyInboundRescheduleToOpenDeals(contact.id, text).catch(() => {});
        if (!/delivery\s+gratis\s+en\s+asunci[oó]n/i.test(text)) {
          const detectedCity = detectParaguayCityLabel(text);
          if (detectedCity) {
            if (!contact.address?.trim()) {
              prisma.contact
                .update({ where: { id: contact.id }, data: { address: detectedCity } })
                .then(() => {
                  contact.address = detectedCity;
                })
                .catch(() => {});
            }
            prisma.deal
              .findMany({
                where: { contactId: contact.id, status: "OPEN" },
                select: { id: true, notes: true },
              })
              .then(async (openDeals) => {
                for (const d of openDeals) {
                  const notesStr = d.notes || "";
                  if (/\bciudad\s*:/i.test(notesStr) || detectParaguayCityLabel(notesStr)) continue;
                  const nextNotes = notesStr.trim()
                    ? `${notesStr.trim()} Ciudad: ${detectedCity}.`
                    : `Ciudad: ${detectedCity}.`;
                  await prisma.deal.update({
                    where: { id: d.id },
                    data: { notes: nextNotes },
                  });
                  getIo().emit("deal:updated", { contactId: contact.id, dealId: d.id });
                }
              })
              .catch(() => {});
          }
        }
        const curName = String(contact.name || "").trim();
        const curWords = curName.split(/\s+/).filter(Boolean);
        const canUpgradeName =
          !curName ||
          isGenericOrEmojiContactName(curName) ||
          curWords.length === 1 ||
          /\p{Extended_Pictographic}/u.test(curName);
        const rawInboundTrim = text.trim();
        const transTrim = String(transcription || "").trim();
        const isBarePlaceholder = /^\[(?:audio|voice|image|imagen|video|sticker|documento|reacci[oó]n)\]$/i.test(rawInboundTrim);
        const inboundTextForName =
          transTrim && (!rawInboundTrim || isBarePlaceholder) ? transTrim : rawInboundTrim;
        if (canUpgradeName && inboundTextForName && inboundTextForName.length <= 500) {
          const convId = conversation.id;
          prisma.message
            .findMany({
              where: { conversationId: convId },
              orderBy: { timestamp: "desc" },
              take: 8,
              select: { direction: true, content: true, transcription: true },
            })
            .then(async (recent) => {
              const history = recent
                .slice(1)
                .reverse()
                .map((m) => {
                  const mc = String(m.content || "").trim();
                  const mt = String(m.transcription || "").trim();
                  const placeholder = /^\[(?:audio|voice|image|imagen|video|sticker|documento|reacci[oó]n)\]$/i.test(mc);
                  return {
                    role: (m.direction === "inbound" ? "user" : "assistant") as "user" | "assistant",
                    content: mt && (!mc || placeholder) ? mt : mt && mc ? `${mc}\n${mt}` : mc,
                  };
                });
              const extracted = extractCustomerNameFromMessage(inboundTextForName, history, {
                allowSingleWord: isGenericOrEmojiContactName(curName),
              });
              if (extracted && shouldUpgradeContactName(contact.name, extracted)) {
                await prisma.contact.update({
                  where: { id: contact.id },
                  data: { name: extracted },
                });
                contact.name = extracted;
                getIo().emit("conversation:updated", {
                  id: convId,
                  contactId: contact.id,
                });
              }
            })
            .catch(() => {});
        }
      }
      // Detectar comprobante de transferencia para marcar pago-recibido en pedidos abiertos
      const receiptText = `${text || ""} ${transcription || ""}`.trim();
      if (receiptText) {
        applyInboundPaymentReceiptToOpenDeals(
          contact.id,
          receiptText,
          conversation.orgId || contact.orgId || orgId,
        ).catch(() => {});
      }

      // Auto-reactivación inteligente de la IA tras inactividad humana o entrada por nueva promo/anuncio
      if (
        conversation.botId &&
        (conversation.humanTakeover || conversation.status === "waiting_agent") &&
        conversation.status !== "silenced" &&
        conversation.status !== "closed"
      ) {
        const existingVars =
          conversation.contextVars && typeof conversation.contextVars === "object"
            ? (conversation.contextVars as Record<string, any>)
            : {};
        let lastHumanActivityAt: Date | null = null;
        if (typeof existingVars.humanTakeoverAt === "string") {
          const parsedTakeover = new Date(existingVars.humanTakeoverAt);
          if (!Number.isNaN(parsedTakeover.getTime())) lastHumanActivityAt = parsedTakeover;
        }
        if (!lastHumanActivityAt) {
          const lastOutbound = await prisma.message.findFirst({
            where: { conversationId: conversation.id, direction: "outbound" },
            orderBy: { timestamp: "desc" },
            select: { timestamp: true },
          });
          lastHumanActivityAt = lastOutbound?.timestamp || conversation.updatedAt;
        }
        const matchedPromo =
          !referral && text.trim()
            ? await findMatchingPromoForBot(conversation.botId, text).catch(() => null)
            : null;
        const handoffPolicy = await getHandoffPolicyConfig(conversation.orgId || contact.orgId || orgId);
        const decision = shouldAutoResumeAI({
          status: conversation.status,
          humanTakeover: conversation.humanTakeover,
          lastHumanActivityAt,
          now,
          hasNewAdReferral: Boolean(referral),
          matchedPromo: Boolean(matchedPromo),
          autoResumeEnabled: handoffPolicy.autoResumeEnabled,
          inactivityHours: handoffPolicy.inactivityHours,
          promoResumeHours: handoffPolicy.promoResumeHours,
        });
        if (decision.resume) {
          const { humanTakeoverAt: _drop, ...restVars } = clearConversationTelegramAlerts(existingVars);
          conversation = await prisma.conversation.update({
            where: { id: conversation.id },
            data: { status: "active", humanTakeover: false, contextVars: restVars },
          });
          removeContactTagByName(contact.id, "Atender humano").catch(() => {});
          getIo().emit("conversation:updated", {
            id: conversation.id,
            status: "active",
            humanTakeover: false,
          });
          console.log(`[AI AUTO-RESUME] Conversación ${conversation.id} reactivada (${decision.reason})`);
        }
      }

      if (conversation.botId && conversation.status === "active" && !conversation.humanTakeover) {
        const blocked = await isBlacklisted(contact.id);
        if (!blocked) {
          const replyPolicy = await getHandoffPolicyConfig(conversation.orgId || contact.orgId || orgId).catch(() => null);
          const waitMs = (replyPolicy?.botReplyDelaySeconds ?? 30) * 1000;
          const maxWaitMs = Math.min(waitMs + 20_000, 150_000);
          const botInputText = formatInboundContentForAI(text, transcription);
          botMessageBatcher.push(
            conversation.id,
            {
              text: botInputText,
              inboundMessageId: msg.id,
              timestampMs: savedInbound.timestamp.getTime(),
            },
            { waitMs, maxWaitMs },
          );
        }
      }
    }
  }
}

export function shouldAutoSendEncomiendaProofsOnReply(params: {
  replyText: string;
  isInteriorConversation: boolean;
  isConfirmedEncomiendaOrder: boolean;
  isLocalDeliveryOrder?: boolean;
}): boolean {
  if (params.isLocalDeliveryOrder) return false;
  if (params.isConfirmedEncomiendaOrder) return true;
  if (!params.isInteriorConversation) return false;
  const cleanedReply = String(params.replyText || "").replace(
    /(?:pag[aá]s?\s+)?al\s+recibir\s*\([^)]*\)|efectivo\s+o\s+transferencia/gi,
    "",
  );
  return /\b(?:alias|cuenta|titular|banco|ita[uú]|familiar|eko|comprobante|transferencia\s+previa|abono\s+previo|datos\s+para\s+la\s+transferencia)\b/i.test(
    cleanedReply,
  );
}

export function applyAdReferralToContextVars(
  prevVars: Record<string, any> | null | undefined,
  referral: any,
  now = new Date(),
): Record<string, any> {
  const base = { ...(prevVars || {}) };
  const nextSourceId =
    typeof referral?.source_id === "string" && referral.source_id.trim()
      ? referral.source_id.trim()
      : null;
  const prevSourceId =
    typeof base.adReferral?.sourceId === "string" && base.adReferral.sourceId.trim()
      ? base.adReferral.sourceId.trim()
      : null;
  const sameSourceId = Boolean(nextSourceId && prevSourceId && nextSourceId === prevSourceId);

  const adReferral = {
    headline: typeof referral?.headline === "string" ? referral.headline : null,
    body: typeof referral?.body === "string" ? referral.body : null,
    sourceUrl: typeof referral?.source_url === "string" ? referral.source_url : null,
    sourceId: nextSourceId,
    receivedAt: now.toISOString(),
  };

  if (sameSourceId) {
    return { ...base, adReferral };
  }

  const previousPromo = base.activePromo?.id
    ? {
        id: base.activePromo.id,
        activatedAt: base.activePromo.activatedAt || null,
      }
    : base.previousPromo;

  const { activePromo: _dropPromo, sentPromoResources: _dropRes, ...rest } = base;
  return {
    ...rest,
    adReferral,
    ...(previousPromo ? { previousPromo } : {}),
  };
}

export const DEFAULT_AI_AUTO_RESUME_HOURS = 4;
export const PROMO_AUTO_RESUME_HOURS = 2;

export function shouldAutoResumeAI(params: {
  status: string;
  humanTakeover: boolean;
  lastHumanActivityAt: Date | null;
  now?: Date;
  hasNewAdReferral?: boolean;
  matchedPromo?: boolean;
  autoResumeEnabled?: boolean;
  inactivityHours?: number;
  promoResumeHours?: number;
}): { resume: boolean; reason?: "inactivity_timeout" | "new_promo_entry" } {
  if (params.autoResumeEnabled === false) {
    return { resume: false };
  }
  if (params.status === "silenced" || params.status === "closed") {
    return { resume: false };
  }
  if (!params.humanTakeover && params.status !== "waiting_agent") {
    return { resume: false };
  }
  const nowMs = (params.now || new Date()).getTime();
  const inactivityHours =
    params.inactivityHours ??
    (Number(process.env.AI_AUTO_RESUME_HOURS) > 0
      ? Number(process.env.AI_AUTO_RESUME_HOURS)
      : DEFAULT_AI_AUTO_RESUME_HOURS);
  const promoHours = params.promoResumeHours ?? PROMO_AUTO_RESUME_HOURS;
  const elapsedMs = params.lastHumanActivityAt
    ? Math.max(0, nowMs - params.lastHumanActivityAt.getTime())
    : Infinity;

  if ((params.hasNewAdReferral || params.matchedPromo) && elapsedMs >= promoHours * 60 * 60 * 1000) {
    return { resume: true, reason: "new_promo_entry" };
  }
  if (elapsedMs >= inactivityHours * 60 * 60 * 1000) {
    return { resume: true, reason: "inactivity_timeout" };
  }
  return { resume: false };
}

const REPEAT_ORDER_SIGNAL_RE =
  /\b((?:el|la|lo)\s+de\s+siempre|soy\s+(?:tu\s+)?cliente|ya\s+(?:te|les)?\s*compr[eé]|como\s+(?:siempre|la\s+vez\s+pasada|la\s+otra\s+vez)|el\s+mismo\s+de\s+(?:siempre|antes|la\s+otra\s+vez)|mandame\s+de\s+nuevo|volver\s+a\s+pedir)\b/i;

export function isRepeatOrderRequest(text?: string | null): boolean {
  return REPEAT_ORDER_SIGNAL_RE.test(String(text || ""));
}

export function buildReturningCustomerPrompt(params: {
  contactName?: string | null;
  address?: string | null;
  locationName?: string | null;
  hasGps?: boolean;
  pastDeals?: { name: string; value: number; status: string; createdAt: Date; notes?: string | null }[];
  totalOrders?: number;
  totalSpent?: number;
  recentNotes?: string[];
  userMessage?: string | null;
}): string {
  const realName = !isGenericOrEmojiContactName(params.contactName) ? params.contactName!.trim() : "";
  const savedLocation = (params.locationName || params.address || "").trim();
  const deals = (params.pastDeals || []).slice(0, 3);
  const notes = (params.recentNotes || [])
    .map((n) => String(n || "").replace(/\s+/g, " ").trim())
    .filter((n) => n.length >= 4)
    .slice(0, 2)
    .map((n) => (n.length > 140 ? `${n.slice(0, 137)}...` : n));
  const totalOrders = Math.max(0, Number(params.totalOrders) || 0);
  const totalSpent = Math.max(0, Math.round(Number(params.totalSpent) || 0));
  const repeatSignal = isRepeatOrderRequest(params.userMessage);

  if (!realName && !savedLocation && !params.hasGps && deals.length === 0 && notes.length === 0 && !repeatSignal) {
    return "";
  }

  const lines = ["## Ficha CRM del cliente (datos ya guardados)"];
  if (realName) lines.push(`- Nombre guardado: ${realName}`);
  if (savedLocation || params.hasGps) {
    lines.push(
      `- Ubicación/dirección guardada: ${savedLocation || "Pin GPS registrado"} (GPS guardado: ${params.hasGps ? "Sí" : "No"})`,
    );
  }
  if (totalOrders > 0 || totalSpent > 0) {
    lines.push(
      `- Historial acumulado: ${totalOrders} pedido${totalOrders === 1 ? "" : "s"} ganado${totalOrders === 1 ? "" : "s"} · Gasto total: ${totalSpent.toLocaleString("es-PY")} Gs.`,
    );
  }
  if (deals.length > 0) {
    lines.push("- Pedidos anteriores en CRM:");
    for (const d of deals) {
      const dd = String(d.createdAt.getDate()).padStart(2, "0");
      const mm = String(d.createdAt.getMonth() + 1).padStart(2, "0");
      const statusLabel = d.status === "WON" ? "Ganado" : "En curso";
      lines.push(
        `  • ${d.name} (${Math.round(Number(d.value) || 0).toLocaleString("es-PY")} Gs. · ${statusLabel} · ${dd}/${mm})`,
      );
    }
    lines.push(
      '- Si el cliente dice "lo de siempre" o repite compra y tiene pedidos anteriores arriba, ofrecé confirmar ese mismo producto/cantidad y verificá si va a la misma dirección/agencia sin pedirle todo de cero.',
    );
  } else {
    lines.push(
      '- No hay pedidos anteriores registrados en el CRM (pudo haber comprado antes de usar este sistema). Si dice "soy cliente" o pide "lo de siempre": NO inventes su compra anterior ni lo derives enseguida a un humano; saludalo con calidez, explicá brevemente que renovamos el sistema y no figura su último pedido acá, y preguntale qué producto y cantidad llevaba siempre para preparárselo rápido. Solo derivá a humano si el cliente insiste en buscar un registro antiguo o pide hablar con una persona.',
    );
  }
  if (notes.length > 0) {
    lines.push("- Notas guardadas del cliente:");
    for (const note of notes) {
      lines.push(`  • ${note}`);
    }
  }
  return lines.join("\n");
}

/** Permite /reset desde WhatsApp solo si esta habilitado o el telefono es de prueba. */
export function canUseChatReset(phone: string, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ALLOW_CHAT_RESET === "true") return true;
  const rawList = env.RESET_ALLOWED_PHONES?.trim();
  if (!rawList) return false;
  const normalizedPhone = phone.replace(/\D/g, "");
  if (!normalizedPhone) return false;
  const allowed = rawList
    .split(",")
    .map((p) => p.replace(/\D/g, ""))
    .filter(Boolean);
  return allowed.includes(normalizedPhone);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Envuelve el flujo del bot con comportamiento humano:
 * 1. Manda "escribiendo..." de inmediato (tambien marca leido: doble tilde azul).
 * 2. Tras los 6s de agrupación, espera 4-9s: la respuesta sale 10-15s
 *    después del último mensaje del cliente.
 * 3. Mantiene el indicador vivo cada 20s mientras la IA piensa (Meta lo apaga
 *    a los 25s o cuando llega la respuesta).
 */
async function processBotFlowHumanized(conversation: any, userMessage: string, inboundMessageId?: string) {
  let typingTimer: ReturnType<typeof setInterval> | null = null;
  if (inboundMessageId) {
    engine.sendTyping(inboundMessageId).catch(() => {});
    typingTimer = setInterval(() => {
      engine.sendTyping(inboundMessageId).catch(() => {});
    }, 20000);
  }
  try {
    await sleep(4000 + Math.random() * 5000);
    const fresh = await prisma.conversation.findUnique({
      where: { id: conversation.id },
      select: { status: true, humanTakeover: true },
    });
    if (!fresh || fresh.status !== "active" || fresh.humanTakeover) return;
    await processBotFlow(conversation, userMessage);
  } finally {
    if (typingTimer) clearInterval(typingTimer);
  }
}

async function sendSinglePromoImage(
  engine: ReturnType<typeof resolveEngine>,
  phone: string,
  imageUrl: string,
  caption?: string,
): Promise<boolean> {
  if (imageUrl.startsWith("/uploads/")) {
    try {
      const filename = path.basename(imageUrl);
      const buffer = await fs.readFile(path.resolve(process.cwd(), "uploads", filename));
      const ext = path.extname(filename).toLowerCase();
      const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      return await engine.sendMedia(phone, buffer, mime, "image", caption, filename);
    } catch {
      return false;
    }
  }
  return engine.sendImageByUrl(phone, imageUrl, caption);
}

async function processBotFlow(conversation: any, userMessage: string) {
  const bot = await prisma.bot.findUnique({
    where: { id: conversation.botId },
    include: {
      flowSteps: {
        orderBy: { order: "asc" },
        include: { httpRoutes: true, intentRoutes: true },
      },
    },
  });

  if (!bot || bot.flowSteps.length === 0) return;

  const contextVars = (conversation.contextVars as any) || {};
  const isLocationPayloadMessage = /^\[Ubicación GPS de WhatsApp recibida:/i.test(userMessage || "");

  // Si el cliente se despide o indica que no le interesa / no quiere seguir hablando:
  // responder UNA sola despedida breve y cálida, cancelar seguimientos y no volver a responder
  // a mensajes repetidos de despedida ("chau", "gracias", "👍").
  const farewellKind = !isLocationPayloadMessage ? detectConversationFarewell(userMessage) : null;
  if (farewellKind) {
    const prevFarewellAt = typeof contextVars.farewellSentAt === "string" ? new Date(contextVars.farewellSentAt).getTime() : 0;
    const alreadySaidGoodbyeRecently = prevFarewellAt > 0 && Date.now() - prevFarewellAt < 2 * 60 * 60 * 1000;
    const nextVars = {
      ...contextVars,
      farewellSentAt: alreadySaidGoodbyeRecently ? contextVars.farewellSentAt : new Date().toISOString(),
      optedOutFollowUp: true,
    };
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { nextFollowUpDueAt: null, contextVars: nextVars },
    });

    if (alreadySaidGoodbyeRecently) {
      console.log(`[BOT] Despedida ya enviada recientemente en ${conversation.id}; silencio aplicado.`);
      return;
    }

    const contact = await prisma.contact.findUnique({ where: { id: conversation.contactId } });
    if (contact) {
      const reply = buildFarewellReply(farewellKind, contact.name);
      const engine = resolveEngine();
      const sent = await engine.sendText(contact.phone, reply);
      if (sent) {
        const msg = await prisma.message.create({
          data: {
            conversationId: conversation.id,
            direction: "outbound",
            type: "text",
            content: reply,
          },
        });
        getIo().emit("message:new", { ...msg, timestamp: msg.timestamp.toISOString() });
        sessionService.trackOutbound(contact.id).catch(() => {});
      }
    }
    return;
  }

  // Si el cliente vuelve más adelante con una consulta real, limpiar la marca de despedida previa
  if (contextVars.optedOutFollowUp || contextVars.farewellSentAt) {
    const { optedOutFollowUp: _o, farewellSentAt: _f, ...restVars } = contextVars;
    Object.assign(contextVars, restVars);
    delete contextVars.optedOutFollowUp;
    delete contextVars.farewellSentAt;
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { contextVars: restVars },
    }).catch(() => {});
  }

  // Si el mensaje coincide con una promo por palabra clave (ej. "ORE !hola quiero..."),
  // o si no hay promo activa todavía y el título/texto del anuncio CTWA coincide,
  // envia la imagen + texto inicial de esa promo, guarda la promo activa para la IA y
  // deja posicionado el flujo en AI_AGENT para los siguientes mensajes.
  const promoLookupText = isLocationPayloadMessage
    ? ""
    : [
        userMessage,
        !contextVars.activePromo ? contextVars.adReferral?.headline : "",
        !contextVars.activePromo ? contextVars.adReferral?.body : "",
      ]
        .filter(Boolean)
        .join(" ")
        .trim();
  const candidatePromo = promoLookupText ? await findMatchingPromoForBot(bot.id, promoLookupText) : null;
  const prevPromoId = contextVars.previousPromo?.id;
  const prevPromoAtMs = contextVars.previousPromo?.activatedAt
    ? new Date(contextVars.previousPromo.activatedAt).getTime()
    : 0;
  const isSamePromoRecentlySent =
    Boolean(candidatePromo && !contextVars.activePromo && prevPromoId && candidatePromo.id === prevPromoId) &&
    prevPromoAtMs > 0 &&
    Date.now() - prevPromoAtMs < 24 * 60 * 60 * 1000;

  if (isSamePromoRecentlySent && candidatePromo) {
    const restoredActivePromo = {
      id: candidatePromo.id,
      name: candidatePromo.name,
      category: candidatePromo.category || "general",
      message: candidatePromo.message,
      aiContext: candidatePromo.aiContext || null,
      activatedAt: contextVars.previousPromo.activatedAt,
    };
    const { previousPromo: _dropPrev, ...restVars } = contextVars;
    const nextVars = { ...restVars, activePromo: restoredActivePromo };
    Object.assign(contextVars, nextVars);
    delete contextVars.previousPromo;
    await prisma.conversation
      .update({
        where: { id: conversation.id },
        data: { contextVars: nextVars },
      })
      .catch(() => {});
  }

  const matchedPromo =
    !isSamePromoRecentlySent && candidatePromo && candidatePromo.id !== contextVars.activePromo?.id
      ? candidatePromo
      : null;
  if (matchedPromo) {
    const prePromoCheck = await prisma.conversation.findUnique({
      where: { id: conversation.id },
      select: { status: true, humanTakeover: true },
    });
    if (!prePromoCheck || prePromoCheck.status !== "active" || prePromoCheck.humanTakeover) {
      console.log(`[BOT] Promo cancelada porque un humano intervino en ${conversation.id}`);
      return;
    }
    const contact = await prisma.contact.findUnique({ where: { id: conversation.contactId } });
    if (contact) {
      const engine = resolveEngine();
      let sent = false;
      let sentMediaUrl: string | null = matchedPromo.imageUrl || null;
      if (matchedPromo.imageUrl) {
        sent = await sendSinglePromoImage(engine, contact.phone, matchedPromo.imageUrl, matchedPromo.message);
        if (!sent) {
          sent = await engine.sendText(contact.phone, matchedPromo.message);
          if (sent) sentMediaUrl = null;
        }
      } else {
        sent = await engine.sendText(contact.phone, matchedPromo.message);
      }

      if (!sent) {
        console.error(`[BOT] Meta rechazó envío de promo ${matchedPromo.name} (conversación ${conversation.id})`);
        return;
      }

      sessionService.trackOutbound(contact.id).catch(() => {});
      const promoMsg = await prisma.message.create({
        data: {
          conversationId: conversation.id,
          direction: "outbound",
          type: sentMediaUrl ? "image" : "text",
          content: matchedPromo.message,
          mediaUrl: sentMediaUrl,
        },
      });
      getIo().emit("message:new", { ...promoMsg, timestamp: promoMsg.timestamp.toISOString() });
      addScoreByCondition(conversation.orgId || "", conversation.contactId, "MESSAGE_SENT", `Promo enviada: ${matchedPromo.name}`).catch(() => {});

      // Galeria opcional adicional (hasta 4 fotos extra despues de la imagen principal)
      const gallery = Array.isArray(matchedPromo.extraImages)
        ? matchedPromo.extraImages.filter((u: string) => Boolean(u && u !== matchedPromo.imageUrl)).slice(0, 4)
        : [];
      let sentExtraCount = 0;
      for (const extraUrl of gallery) {
        await new Promise((r) => setTimeout(r, 800));
        const extraSent = await sendSinglePromoImage(engine, contact.phone, extraUrl);
        if (extraSent) {
          sentExtraCount += 1;
          sessionService.trackOutbound(contact.id).catch(() => {});
          const extraMsg = await prisma.message.create({
            data: {
              conversationId: conversation.id,
              direction: "outbound",
              type: "image",
              content: "[image]",
              mediaUrl: extraUrl,
            },
          });
          getIo().emit("message:new", { ...extraMsg, timestamp: extraMsg.timestamp.toISOString() });
        } else {
          console.warn(`[BOT] No se pudo enviar imagen extra de promo ${matchedPromo.name}: ${extraUrl}`);
        }
      }

      const aiIndex = bot.flowSteps.findIndex((s) => s.stepType === "AI_AGENT");
      const nextStepIdx = aiIndex !== -1 ? aiIndex : contextVars.currentStepIndex || 0;
      const activePromo = {
        id: matchedPromo.id,
        name: matchedPromo.name,
        category: matchedPromo.category || "general",
        message: matchedPromo.message,
        aiContext: matchedPromo.aiContext || null,
        activatedAt: new Date().toISOString(),
      };
      const { previousPromo: _dropPrevPromo, ...baseVarsForPromo } = contextVars;
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: {
          contextVars: {
            ...baseVarsForPromo,
            currentStepIndex: nextStepIdx,
            activePromo,
          },
          currentStepId: bot.flowSteps[nextStepIdx]?.id || null,
        },
      });

      // Intervencion automatica de apertura de venta tras enviar la foto+texto de la promo
      if (aiIndex !== -1) {
        const aiStep = bot.flowSteps[aiIndex];
        const cfg = (aiStep.config as any) || {};
        let configId = cfg.configId;
        if (!configId) {
          const defaultConfig = await prisma.aIConfig.findFirst({ where: { isDefault: true, isActive: true } });
          configId = defaultConfig?.id;
        }
        if (configId) {
          try {
            const totalImgs = sentExtraCount + (sentMediaUrl ? 1 : 0);
            const sentLead = sentExtraCount > 0
              ? `ACABAS DE ENVIAR las ${totalImgs} imágenes de la galería y el texto inicial de arriba al cliente.`
              : "ACABAS DE ENVIAR la imagen y el texto inicial de arriba al cliente.";
            const [knowledge, playbookPrompt, deliveryZones] = await Promise.all([
              getKnowledgeContent(bot.id),
              getPlaybookPromptForContact(conversation.contactId).catch(() => ""),
              getDeliveryZonesConfig(conversation.orgId).catch(() => DEFAULT_DELIVERY_ZONES_CONFIG),
            ]);
            const clientGaveOrderSignal = hasExplicitOrderOrDeliverySignal(userMessage);
            let rawOpener = "";
            if (!clientGaveOrderSignal) {
              const cat = String(activePromo.category || "").toLowerCase();
              const nicheRule =
                cat === "suplementos"
                  ? "Nicho: SUPLEMENTOS. Hablá con enfoque de bienestar diario y constancia (CERO afirmaciones médicas de curar/tratar/prevenir enfermedades). Ejemplo de cierre: 'Ahí te pasé la info 🌿 Contame, ¿para qué objetivo lo buscás o tenés alguna duda en particular?'"
                  : "Nicho: HOGAR / PRODUCTOS PRÁCTICOS. Destacá 1 beneficio útil (ej. facilidad de uso, practicidad, ahorro en casa) que sume valor a la foto. Ejemplo de cierre: 'Ahí te pasé las fotos para que lo veas bien 💧 Va directo en minutos sin herramientas. ¿Tenés alguna duda de cómo funciona o en qué te puedo ayudar?'";
              const dedicatedOpenerPrompt = [
                "Sos una asesora cálida y humana de Seiva (Paraguay) atendiendo por WhatsApp.",
                `El cliente acaba de recibir la foto, el texto inicial y ${totalImgs} imagen(es) de la promo: *${activePromo.name}*.`,
                activePromo.aiContext?.trim() ? `Detalles clave de este producto: ${activePromo.aiContext.trim()}` : "",
                knowledge ? `Información oficial del producto (usala solo si preguntan dudas concretas, sin copiar precios):\n${knowledge.slice(0, 2000)}` : "",
                nicheRule,
                "REGLAS ESTRICTAS (OBLIGATORIO):",
                "- Escribí SOLO 1 o 2 líneas cortas, amables y aireadas.",
                "- Si el cliente ya hizo una pregunta puntual en su primer mensaje (ej. instalación, cómo funciona, repuestos), respondé esa duda primero con claridad.",
                "- Si solo saludó o vino desde el anuncio sin preguntar algo puntual: hablá brevemente de 1 beneficio real y preguntale cómo podés ayudarlo o qué necesita saber.",
                "- **PROHIBIDO** mencionar precios, montos en Gs., packs de 1 o 2 unidades, delivery gratis, ni preguntar '¿cuántos te llevás?' o '¿de qué ciudad sos?'. Todavía no está comprando.",
                `- **PROHIBIDO** preguntar '¿qué producto te interesa?' ni '¿cuál buscás?': el cliente YA eligió *${activePromo.name}*.`,
                "- Formato WhatsApp: *negrita* con 1 asterisco, 1 a 2 emojis variados (prohibido 😊).",
              ]
                .filter(Boolean)
                .join("\n\n");
              rawOpener = await generateResponse(configId, [{ role: "user", content: userMessage }], {
                systemPrompt: dedicatedOpenerPrompt,
                maxTokens: 160,
              });
            } else {
              const openerInstruction = [
                formatActivePromoPrompt(activePromo),
                sentLead,
                "El cliente ya indicó cantidad, ciudad o envío en su primer mensaje: respondé con calidez avanzando directo con lo que pidió.",
              ].join("\n");
              const openerMessages: { role: string; content: string }[] = [];
              const sys = bot.systemPrompt || cfg.systemPrompt;
              if (sys) openerMessages.push({ role: "system", content: sys });
              openerMessages.push({ role: "user", content: userMessage });
              rawOpener = await generateResponse(configId, openerMessages, {
                botId: bot.id,
                knowledge,
                liveInventory: "",
                playbookPrompt,
                promoPrompt: openerInstruction,
                hasActivePromo: true,
                deliveryZones,
                disableTools: false,
                maxTokens: 220,
              });
            }
            if (rawOpener) {
              const preparedOpener = prepareBotResponse(rawOpener, userMessage, knowledge, [{ role: "user", content: userMessage }]);
              const safeOpenerText = sanitizePromoOpenerText(preparedOpener.text, {
                userMessage,
                category: activePromo.category,
              });
              if (safeOpenerText) {
                const sentOpener = await engine.sendText(contact.phone, safeOpenerText);
                if (sentOpener) {
                  const openerMsg = await prisma.message.create({
                    data: {
                      conversationId: conversation.id,
                      direction: "outbound",
                      type: "text",
                      content: safeOpenerText,
                    },
                  });
                  getIo().emit("message:new", { ...openerMsg, timestamp: openerMsg.timestamp.toISOString() });
                }
              }
            }
          } catch (err) {
            console.warn("[BOT] No se pudo enviar pregunta de apertura tras promo:", (err as Error).message);
          }
        }
      }
      return;
    }
  }

  let currentStepIndex = contextVars.currentStepIndex || 0;

  if (currentStepIndex >= bot.flowSteps.length) return;

  // Si el primer paso es un saludo fijo TEXT y el cliente ya arranco con una
  // consulta concreta (no solo "hola"), pasamos directo al AI_AGENT siguiente
  // para no obligarlo a preguntar dos veces.
  const isPureGreeting = /^(hola|buenas|buen d[ií]a|buenas tardes|buenas noches|hey|hi|hello|que tal|como estas)[!.?\s]*$/i.test(
    (userMessage || "").trim(),
  );
  if (
    currentStepIndex === 0 &&
    bot.flowSteps[0]?.stepType === "TEXT" &&
    bot.flowSteps[1]?.stepType === "AI_AGENT" &&
    userMessage?.trim() &&
    !isPureGreeting
  ) {
    currentStepIndex = 1;
    contextVars.currentStepIndex = 1;
  }

  const step = bot.flowSteps[currentStepIndex];

  if (step.responseCapture && userMessage) {
    contextVars[step.responseCapture] = userMessage;
  }

  switch (step.stepType) {
    case "TEXT":
      if (step.message) {
        const preTextCheck = await prisma.conversation.findUnique({
          where: { id: conversation.id },
          select: { status: true, humanTakeover: true },
        });
        if (!preTextCheck || preTextCheck.status !== "active" || preTextCheck.humanTakeover) {
          console.log(`[BOT] Mensaje fijo cancelado porque un humano intervino en ${conversation.id}`);
          return;
        }
        const contact = await prisma.contact.findUnique({ where: { id: conversation.contactId } });
        if (contact) {
          const sent = await sendWhatsAppMessage(contact.phone, step.message);
          if (!sent) {
            console.error(`[BOT] Meta rechazó el envío; no se guardará como enviado ni se avanzará el flujo (conversación ${conversation.id})`);
            return;
          }
          sessionService.trackOutbound(contact.id).catch(() => {});
          await prisma.message.create({
            data: { conversationId: conversation.id, direction: "outbound", type: "text", content: step.message },
          });
          getIo().emit("message:new", {
            conversationId: conversation.id,
            content: step.message,
            direction: "outbound",
            timestamp: new Date().toISOString(),
          });
          // Lead scoring: MESSAGE_SENT
          addScoreByCondition(conversation.orgId || "", conversation.contactId, "MESSAGE_SENT", "Mensaje enviado por bot").catch(() => {});
        }
      }
      break;

    case "SILENCE": {
      const silenceUntil = new Date(Date.now() + step.waitSeconds * 1000);
      await prisma.conversation.update({
        where: { id: conversation.id },
        data: { status: "silenced", silencedUntil: silenceUntil },
      });
      getIo().emit("conversation:updated", {
        id: conversation.id,
        status: "silenced",
        silencedUntil: silenceUntil.toISOString(),
      });
      return;
    }

    case "AI_AGENT": {
      const cfg = (step.config as any) || {};
      let configId = cfg.configId;
      if (!configId) {
        const defaultConfig = await prisma.aIConfig.findFirst({ where: { isDefault: true, isActive: true } });
        if (!defaultConfig) break;
        configId = defaultConfig.id;
      }

      // Si se reinicio la memoria (boton/comando /reset), la IA solo ve lo
      // posterior al corte. El historial visible del CRM no se toca.
      const resetAt = contextVars.memoryResetAt ? new Date(contextVars.memoryResetAt) : null;
      const recentMessages = await prisma.message.findMany({
        where: {
          conversationId: conversation.id,
          ...(resetAt ? { timestamp: { gt: resetAt } } : {}),
        },
        orderBy: { timestamp: "desc" },
        take: 50,
      });
      const messages = recentMessages.reverse();
      const maxInboundTs = messages
        .filter((m) => m.direction === "inbound")
        .reduce((max, m) => Math.max(max, m.timestamp.getTime()), 0);

      const aiMessages: { role: string; content: string }[] = [];

      const systemPrompt = bot.systemPrompt || cfg.systemPrompt;
      if (systemPrompt) {
        aiMessages.push({ role: "system", content: systemPrompt });
      }

      for (const msg of messages) {
        aiMessages.push({
          role: msg.direction === "inbound" ? "user" : "assistant",
          content: msg.direction === "inbound"
            ? formatInboundContentForAI(msg.content, msg.transcription, {
                type: msg.type,
                latitude: msg.latitude,
                longitude: msg.longitude,
              })
            : msg.content,
        });
      }

      if (userMessage?.trim() && !aiMessages.some((m) => m.role === "user")) {
        aiMessages.push({ role: "user", content: userMessage.trim() });
      }

      const sentResourceIds: string[] = Array.isArray(contextVars.sentPromoResources)
        ? contextVars.sentPromoResources.map(String)
        : [];
      const adRefForInventory = !contextVars.activePromo
        ? [contextVars.adReferral?.headline, contextVars.adReferral?.body].filter(Boolean).join(" ").trim()
        : "";
      const inventoryMessages = adRefForInventory
        ? [...aiMessages, { role: "user", content: adRefForInventory }]
        : aiMessages;
      const [
        knowledge,
        liveInventory,
        playbookPrompt,
        handoffPolicy,
        deliveryZones,
        dispatchConfig,
        encomiendaProofConfig,
        contactRecord,
        pastDeals,
        wonDealsAgg,
        contactNotes,
        livePromoRow,
      ] = await Promise.all([
        getKnowledgeContent(bot.id),
        getLiveInventoryContext(inventoryMessages),
        getPlaybookPromptForContact(conversation.contactId).catch(() => ""),
        getHandoffPolicyConfig(conversation.orgId),
        getDeliveryZonesConfig(conversation.orgId).catch(() => DEFAULT_DELIVERY_ZONES_CONFIG),
        getDispatchConfig(conversation.orgId).catch(() => null),
        getEncomiendaProofConfig(conversation.orgId).catch(() => null),
        prisma.contact.findUnique({ where: { id: conversation.contactId } }),
        prisma.deal.findMany({
          where: { contactId: conversation.contactId, status: { in: ["WON", "OPEN"] } },
          orderBy: { createdAt: "desc" },
          take: 3,
          select: { name: true, value: true, status: true, createdAt: true, notes: true },
        }),
        prisma.deal
          .aggregate({
            where: { contactId: conversation.contactId, status: "WON" },
            _count: { id: true },
            _sum: { value: true },
          })
          .catch(() => ({ _count: { id: 0 }, _sum: { value: 0 } })),
        prisma.contactNote
          .findMany({
            where: { contactId: conversation.contactId },
            orderBy: { createdAt: "desc" },
            take: 3,
            select: { content: true },
          })
          .catch(() => []),
        contextVars.activePromo?.id
          ? prisma.botPromo
              .findUnique({
                where: { id: contextVars.activePromo.id },
                select: {
                  name: true,
                  category: true,
                  message: true,
                  aiContext: true,
                  resources: true,
                  isActive: true,
                },
              })
              .catch(() => null)
          : Promise.resolve(null),
      ]);
      const effectiveActivePromo = contextVars.activePromo
        ? {
            ...contextVars.activePromo,
            ...(livePromoRow
              ? {
                  name: livePromoRow.name,
                  category: livePromoRow.category || contextVars.activePromo.category || "general",
                  message: livePromoRow.message,
                  aiContext: livePromoRow.aiContext,
                }
              : {}),
          }
        : null;
      const activePromoResources = normalizePromoResources(
        livePromoRow?.resources ?? contextVars.activePromo?.resources,
      );
      const promoPrompt = effectiveActivePromo
        ? formatActivePromoPrompt({
            ...effectiveActivePromo,
            resources: activePromoResources,
            sentResourceIds,
          })
        : "";
      const adRef = contextVars.adReferral;
      const adReferralPrompt =
        !effectiveActivePromo && (adRef?.headline || adRef?.body)
          ? [
              "## Anuncio de Meta desde el que llegó el cliente",
              ...(adRef.headline ? [`Título del anuncio: ${adRef.headline}`] : []),
              ...(adRef.body ? [`Texto del anuncio: ${adRef.body}`] : []),
              "IMPORTANTE: El cliente acaba de entrar desde ESTE anuncio nuevo. Ignorá cualquier otro producto que haya consultado en días anteriores. Si el anuncio menciona un producto concreto, respondé sobre ESE producto; si el texto del anuncio no especifica qué producto es (porque solo estaba en la imagen), preguntale amablemente sobre cuál producto del anuncio consulta en vez de asumir uno anterior.",
            ].join("\n")
          : "";
      const combinedPromoPrompt = [promoPrompt, adReferralPrompt].filter(Boolean).join("\n\n");
      const customerContextPrompt = contactRecord
        ? buildReturningCustomerPrompt({
            contactName: contactRecord.name,
            address: contactRecord.address,
            locationName: contactRecord.locationName,
            hasGps: contactRecord.latitude !== null && contactRecord.latitude !== undefined,
            pastDeals,
            totalOrders: wonDealsAgg._count.id || 0,
            totalSpent: Number(wonDealsAgg._sum.value || 0),
            recentNotes: contactNotes.map((n) => n.content),
            userMessage,
          })
        : "";
      const hasActiveProofs = Boolean(encomiendaProofConfig?.enabled && encomiendaProofConfig.items.some((i) => i.active));
      const proofsAlreadySent = Boolean(contextVars.encomiendaProofsSentAt);
      const combinedKnowledge = [knowledge, liveInventory].filter(Boolean).join("\n\n");
      const vacationHolidays = expandVacationHolidayDates(handoffPolicy);
      const vacationNotice = buildVacationPromptNotice(handoffPolicy);
      const isPostSaleContext =
        Boolean(contextVars.postSaleMode) ||
        ((wonDealsAgg._count.id || 0) > 0 && detectPostSaleIssueText(userMessage));
      const response = await generateResponse(configId, aiMessages, {
        botId: bot.id,
        knowledge,
        liveInventory,
        playbookPrompt,
        promoPrompt: combinedPromoPrompt,
        customerContextPrompt,
        hasActivePromo: Boolean(contextVars.activePromo),
        hasAdReferral: Boolean(adRef?.headline || adRef?.body),
        humanOpenHour: handoffPolicy.humanOpenHour,
        humanCloseHour: handoffPolicy.humanCloseHour,
        dispatchCutoffTime: dispatchConfig?.cutoffTime,
        dispatchClosedManuallyToday: dispatchConfig ? getDispatchWindowStatus(dispatchConfig, new Date(), vacationHolidays).closedManuallyToday : false,
        dispatchClosedAtLabel: dispatchConfig ? getDispatchWindowStatus(dispatchConfig, new Date(), vacationHolidays).closedAtLabel : null,
        deliveryZones,
        hasEncomiendaProofs: hasActiveProofs,
        encomiendaProofsAlreadySent: proofsAlreadySent,
        transferPaymentInfo: handoffPolicy.transferPaymentInfo,
        postSaleMode: isPostSaleContext,
        extraHolidays: vacationHolidays,
        vacationNotice,
      });
      if (response) {
        const preSendCheck = await prisma.conversation.findUnique({
          where: { id: conversation.id },
          select: { status: true, humanTakeover: true },
        });
        if (!preSendCheck || preSendCheck.status !== "active" || preSendCheck.humanTakeover) {
          console.log(`[BOT] Respuesta IA cancelada porque un humano intervino durante la generación en ${conversation.id}`);
          return;
        }
        let contact = contactRecord;
        if (contact) {
          const prepared = prepareBotResponse(response, userMessage, combinedKnowledge, aiMessages, {
            activePromoName: effectiveActivePromo?.name,
            availableResourceIds: activePromoResources.map((r) => r.id),
            sentResourceIds,
            currentContactName: contact.name,
            humanOpenHour: handoffPolicy.humanOpenHour,
            humanCloseHour: handoffPolicy.humanCloseHour,
          });
          if (!prepared.escalateToHuman && isConsultativeDiscoveryTurn(aiMessages, Boolean(effectiveActivePromo))) {
            prepared.text = sanitizePromoOpenerText(prepared.text, {
              userMessage,
              category: effectiveActivePromo?.category,
            });
          }
          if (prepared.customerName && shouldUpgradeContactName(contact.name, prepared.customerName)) {
            const fallbackContact = contact;
            contact = await prisma.contact
              .update({
                where: { id: contact.id },
                data: { name: prepared.customerName },
              })
              .catch(() => fallbackContact);
            getIo().emit("conversation:updated", { id: conversation.id, contactId: contact.id });
          }
          let sent = false;
          let sentWamid: string | undefined;
          let sentMediaUrl: string | null = prepared.imageUrl;
          let splitLongCaptionText = false;
          if (prepared.imageUrl) {
            const localDisplayUrl =
              (prepared.imageUrl.startsWith("http")
                ? await cacheExternalProductImageLocally(prepared.imageUrl).catch(() => null)
                : null) || prepared.imageUrl;
            sentMediaUrl = localDisplayUrl;
            const captionTooLong = Boolean(prepared.text && prepared.text.length > 1000);
            if (captionTooLong) {
              const imgRes = await engine.sendImageByUrlWithId(contact.phone, prepared.imageUrl);
              if (imgRes.ok) {
                splitLongCaptionText = true;
                sessionService.trackOutbound(contact.id).catch(() => {});
                const imgMsg = await prisma.message.create({
                  data: {
                    conversationId: conversation.id,
                    direction: "outbound",
                    externalId: imgRes.wamid || null,
                    type: "image",
                    content: "[image]",
                    mediaUrl: localDisplayUrl,
                  },
                });
                getIo().emit("message:new", { ...imgMsg, timestamp: imgMsg.timestamp.toISOString() });
                await sleep(500);
              }
              const textRes = await engine.sendTextWithId(contact.phone, prepared.text);
              sent = textRes.ok;
              sentWamid = textRes.wamid;
              if (sent) sentMediaUrl = null;
            } else {
              const imgRes = await engine.sendImageByUrlWithId(contact.phone, prepared.imageUrl, prepared.text || undefined);
              sent = imgRes.ok;
              sentWamid = imgRes.wamid;
              if (!sent && prepared.text) {
                const textRes = await engine.sendTextWithId(contact.phone, prepared.text);
                sent = textRes.ok;
                sentWamid = textRes.wamid;
                if (sent) sentMediaUrl = null;
              }
            }
          } else if (prepared.text) {
            const textRes = await engine.sendTextWithId(contact.phone, prepared.text);
            sent = textRes.ok;
            sentWamid = textRes.wamid;
          }
          if (!sent) {
            console.error(`[BOT] Meta rechazó el envío; no se guardará como enviado ni se avanzará el flujo (conversación ${conversation.id})`);
            return;
          }
          sessionService.trackOutbound(contact.id).catch(() => {});
          const message = await prisma.message.create({
            data: {
              conversationId: conversation.id,
              direction: "outbound",
              externalId: sentWamid || null,
              type: !splitLongCaptionText && sentMediaUrl ? "image" : "text",
              content: prepared.text || "[image]",
              mediaUrl: splitLongCaptionText ? null : sentMediaUrl,
            },
          });
          getIo().emit("message:new", { ...message, timestamp: message.timestamp.toISOString() });
          if (Array.isArray(prepared.extraImageUrls) && prepared.extraImageUrls.length > 0) {
            for (const extraUrl of prepared.extraImageUrls.slice(0, 1)) {
              await sleep(700);
              const extraRes = await engine.sendImageByUrlWithId(contact.phone, extraUrl);
              if (extraRes.ok) {
                const localExtraUrl =
                  (extraUrl.startsWith("http")
                    ? await cacheExternalProductImageLocally(extraUrl).catch(() => null)
                    : null) || extraUrl;
                sessionService.trackOutbound(contact.id).catch(() => {});
                const extraImgMsg = await prisma.message.create({
                  data: {
                    conversationId: conversation.id,
                    direction: "outbound",
                    externalId: extraRes.wamid || null,
                    type: "image",
                    content: "[image]",
                    mediaUrl: localExtraUrl,
                  },
                });
                getIo().emit("message:new", { ...extraImgMsg, timestamp: extraImgMsg.timestamp.toISOString() });
              }
            }
          }
          if (maxInboundTs > 0) {
            lastAnsweredInboundTsByConv.set(
              conversation.id,
              Math.max(lastAnsweredInboundTsByConv.get(conversation.id) || 0, maxInboundTs),
            );
          }
          // Lead scoring: MESSAGE_SENT
          addScoreByCondition(conversation.orgId || "", conversation.contactId, "MESSAGE_SENT", "Mensaje enviado por IA").catch(() => {});

          // Pruebas reales de encomiendas pasadas: si es cliente del interior con desconfianza o pedido de referencias
          if (prepared.requestedResourceIds.length > 0 && activePromoResources.length > 0) {
            const newlySentResourceIds: string[] = [];
            for (const reqId of prepared.requestedResourceIds) {
              const resource = activePromoResources.find((r) => r.id.toLowerCase() === reqId.toLowerCase());
              if (!resource || sentResourceIds.includes(resource.id)) continue;
              await sleep(900);
              try {
                const resSend = await sendPromoResourceMedia(engine, contact.phone, resource);
                if (resSend.ok) {
                  sessionService.trackOutbound(contact.id).catch(() => {});
                  const resMsg = await prisma.message.create({
                    data: {
                      conversationId: conversation.id,
                      direction: "outbound",
                      type: resource.type,
                      content: resource.caption || resource.title || `[${resource.type}]`,
                      mediaUrl: resource.url,
                      mediaMimeType: resSend.mimeType,
                      mediaFilename: resSend.filename,
                      mediaSize: resSend.size,
                    },
                  });
                  getIo().emit("message:new", { ...resMsg, timestamp: resMsg.timestamp.toISOString() });
                  newlySentResourceIds.push(resource.id);
                }
              } catch (resErr) {
                console.warn("[BOT] No se pudo enviar recurso de promo:", resource.id, (resErr as Error).message);
              }
            }
            if (newlySentResourceIds.length > 0) {
              contextVars.sentPromoResources = Array.from(new Set([...sentResourceIds, ...newlySentResourceIds]));
              await prisma.conversation
                .update({
                  where: { id: conversation.id },
                  data: { contextVars },
                })
                .catch(() => {});
            }
          }

          const confirmedCity = prepared.confirmedOrder?.city || "";
          const confirmedCityType = confirmedCity ? classifyCity(confirmedCity, deliveryZones).type : "unknown";
          const isConfirmedLocalDelivery =
            confirmedCityType === "daily" ||
            confirmedCityType === "grouped" ||
            confirmedCityType === "confirm";

          if (!proofsAlreadySent && hasActiveProofs && !isConfirmedLocalDelivery) {
            const trustCheck = detectInteriorTrustNeed(aiMessages);
            const isConfirmedEncomienda = Boolean(
              prepared.confirmedOrder &&
                !isConfirmedLocalDelivery &&
                (confirmedCityType === "interior" ||
                  isEncomiendaText(`${confirmedCity} ${prepared.confirmedOrder.summary || ""}`)),
            );
            const isInteriorConv = isConfirmedEncomienda || trustCheck.isInterior;
            const autoProofOnPayment = shouldAutoSendEncomiendaProofsOnReply({
              replyText: prepared.text,
              isInteriorConversation: isInteriorConv,
              isConfirmedEncomiendaOrder: isConfirmedEncomienda,
              isLocalDeliveryOrder: isConfirmedLocalDelivery,
            });
            if (isInteriorConv && (prepared.sendEncomiendaProofs || trustCheck.needsTrust || autoProofOnPayment)) {
              const selectedProofs = selectEncomiendaProofPhotos(encomiendaProofConfig!, {
                cityHint: confirmedCity || trustCheck.cityHint,
              });
              if (selectedProofs.length > 0) {
                contextVars.encomiendaProofsSentAt = new Date().toISOString();
                await prisma.conversation
                  .update({
                    where: { id: conversation.id },
                    data: { contextVars },
                  })
                  .catch(() => {});

                for (const proof of selectedProofs) {
                  await sleep(1200);
                  const caption =
                    proof.caption?.trim() ||
                    (proof.city ? `Encomienda enviada a ${proof.city} 📦` : "Encomienda enviada recientemente 📦");
                  const proofSent = await sendSinglePromoImage(engine, contact.phone, proof.imageUrl, caption);
                  if (proofSent) {
                    const proofMsg = await prisma.message.create({
                      data: {
                        conversationId: conversation.id,
                        direction: "outbound",
                        type: "image",
                        content: caption,
                        mediaUrl: proof.imageUrl,
                      },
                    });
                    getIo().emit("message:new", { ...proofMsg, timestamp: proofMsg.timestamp.toISOString() });
                  }
                }
              }
            }
          }

          if (prepared.confirmedOrder) {
            const orderZone = matchDeliveryZone(prepared.confirmedOrder.city || "", deliveryZones);
            const isGroupedZone = orderZone.zone === "grouped";
            const isEncomiendaOrder = isEncomiendaText(`${prepared.confirmedOrder.city || ""} ${prepared.confirmedOrder.summary || ""}`);
            removeContactTagByName(contact.id, "Falta GPS").catch(() => {});
            ensureContactTag(contact.id, "Pedido confirmado", "#10B981").catch(() => {});
            if (isEncomiendaOrder) {
              ensureContactTag(contact.id, "Encomienda", "#6366F1").catch(() => {});
              removeContactTagByName(contact.id, "GPS recibido").catch(() => {});
            }
            prisma.conversation
              .update({ where: { id: conversation.id }, data: { nextFollowUpDueAt: null } })
              .catch(() => {});
            if (isGroupedZone && !isEncomiendaOrder) {
              ensureContactTag(contact.id, "Zona alejada", "#F59E0B").catch(() => {});
            } else if (!isGroupedZone) {
              removeContactTagByName(contact.id, "Zona alejada").catch(() => {});
            }
            const confirmedExtraTags = [
              ...(isEncomiendaOrder ? ["encomienda"] : []),
              ...(isGroupedZone && !isEncomiendaOrder ? ["zona-alejada"] : []),
            ];
            let createdDealId: string | undefined;
            try {
              const effectiveOrgId = conversation.orgId || contact.orgId || "";
              const freshContact = await prisma.contact
                .findUnique({ where: { id: contact.id }, select: { latitude: true } })
                .catch(() => null);
              const latestLat = freshContact?.latitude ?? contact.latitude;
              const hasGpsNow = latestLat !== null && latestLat !== undefined;
              const dispatchCfgForOrder = effectiveOrgId
                ? await getDispatchConfig(effectiveOrgId).catch(() => null)
                : null;
              const dispatchOpenForToday = dispatchCfgForOrder
                ? getDispatchWindowStatus(dispatchCfgForOrder, new Date(), vacationHolidays).isOpenForToday
                : true;
              let rescheduleSignal = null;
              for (const m of [...aiMessages].reverse()) {
                if (m.role !== "user") continue;
                const s = parseRescheduleSignal(m.content || "", { fromCustomer: true });
                if (s) {
                  rescheduleSignal = s;
                  break;
                }
              }
              const { deal } = await createOrUpdateOrderDealForContact({
                contactId: contact.id,
                contactName: contact.name,
                contactPhone: contact.phone,
                orgId: conversation.orgId,
                summary: prepared.confirmedOrder.summary,
                value: prepared.confirmedOrder.value,
                city: prepared.confirmedOrder.city,
                hasGps: hasGpsNow,
                reschedule: rescheduleSignal,
                dispatchOpenForToday,
                ...(confirmedExtraTags.length > 0 ? { extraTags: confirmedExtraTags } : {}),
              });
              createdDealId = deal.id;
              if (!deal.metaOrderEventSentAt) {
                dispatchOrderCreatedToMeta(deal).catch(() => {});
              }
              getIo().emit("deal:updated", { contactId: contact.id, dealId: deal.id });
            } catch (orderErr) {
              console.error("[PIPELINE] Error creando deal automatico desde IA:", orderErr);
            }
            notifyTelegramOrder(conversation.orgId || contact.orgId || "", {
              contactName: contact.name,
              contactPhone: contact.phone,
              summary: prepared.confirmedOrder.summary,
              value: prepared.confirmedOrder.value,
              city: prepared.confirmedOrder.city,
              hasGps: contact.latitude !== null && contact.latitude !== undefined,
              ...(isGroupedZone
                ? {
                    deliveryNote: `Zona alejada (${orderZone.matchedCity || prepared.confirmedOrder.city}) · agrupar ruta (${deliveryZones.groupedDefaultDay})`,
                  }
                : {}),
              dealId: createdDealId,
              conversationId: conversation.id,
              appUrl: resolveAppUrl(),
            }).catch(() => {});
          }

          if (prepared.pendingOrder && !prepared.confirmedOrder) {
            const pendingZone = matchDeliveryZone(prepared.pendingOrder.city || "", deliveryZones);
            const isGroupedPending = pendingZone.zone === "grouped";
            const isEncomiendaPending = isEncomiendaText(`${prepared.pendingOrder.city || ""} ${prepared.pendingOrder.summary || ""}`);
            const [freshPendingContact, existingOpenDeal] = await Promise.all([
              prisma.contact
                .findUnique({ where: { id: contact.id }, select: { latitude: true } })
                .catch(() => null),
              prisma.deal
                .findFirst({
                  where: {
                    contactId: contact.id,
                    status: "OPEN",
                    createdAt: { gte: new Date(Date.now() - 12 * 60 * 60 * 1000) },
                  },
                  orderBy: { createdAt: "desc" },
                  select: { id: true, tags: true },
                })
                .catch(() => null),
            ]);
            const latestPendingLat = freshPendingContact?.latitude ?? contact.latitude;
            const contactAlreadyHasGps = latestPendingLat !== null && latestPendingLat !== undefined;
            const existingDealAlreadyConfirmed = Boolean(
              existingOpenDeal &&
                !(existingOpenDeal.tags || []).some((t) => /falta[- ]?gps/i.test(t)),
            );

            if (!isEncomiendaPending && (contactAlreadyHasGps || existingDealAlreadyConfirmed)) {
              if (contactAlreadyHasGps) {
                removeContactTagByName(contact.id, "Falta GPS").catch(() => {});
              }
            } else {
              if (isEncomiendaPending) {
                ensureContactTag(contact.id, "Encomienda", "#6366F1").catch(() => {});
                removeContactTagByName(contact.id, "Falta GPS").catch(() => {});
              } else {
                ensureContactTag(contact.id, "Falta GPS", "#F59E0B").catch(() => {});
              }
              if (isGroupedPending && !isEncomiendaPending) {
                ensureContactTag(contact.id, "Zona alejada", "#F59E0B").catch(() => {});
              }
              const pendingExtraTags = isEncomiendaPending
                ? ["encomienda"]
                : isGroupedPending
                  ? ["falta-gps", "zona-alejada"]
                  : ["falta-gps"];
              try {
                const { deal } = await createOrUpdateOrderDealForContact({
                  contactId: contact.id,
                  contactName: contact.name,
                  contactPhone: contact.phone,
                  orgId: conversation.orgId,
                  summary: prepared.pendingOrder.summary,
                  value: prepared.pendingOrder.value,
                  city: prepared.pendingOrder.city,
                  extraTags: pendingExtraTags,
                  notePrefix: `Pedido confirmado (${prepared.pendingOrder.reason})`,
                });
                getIo().emit("deal:updated", { contactId: contact.id, dealId: deal.id });
              } catch (pendingErr) {
                console.error("[PIPELINE] Error creando pedido pendiente de GPS:", pendingErr);
              }
            }
          }

          if (
            !prepared.confirmedOrder &&
            !prepared.pendingOrder &&
            /\[Ubicación GPS de WhatsApp recibida:/i.test(userMessage)
          ) {
            const existingForGps = await prisma.deal
              .findFirst({ where: { contactId: contact.id, status: "OPEN" }, select: { id: true } })
              .catch(() => null);
            const isEncomiendaContact = await prisma.contactTags
              .findFirst({ where: { contactId: contact.id, tag: { name: { equals: "Encomienda", mode: "insensitive" } } }, select: { contactId: true } })
              .catch(() => null);
            if (!existingForGps && !isEncomiendaContact) {
              createReviewDealForUnlinkedGps({
                contactId: contact.id,
                contactName: contact.name,
                contactPhone: contact.phone,
                orgId: conversation.orgId || contact.orgId || null,
                productHint: contextVars.activePromo?.name || null,
                locationLabel: contact.locationName || contact.address || null,
                reason: "Cliente envió GPS en el chat sin cierre automático de pedido. Revisar chat para confirmar producto y monto.",
              }).catch(() => {});
              ensureContactTag(contact.id, "Revisar pedido", "#F97316").catch(() => {});
            }
          }

          if (prepared.escalateToHuman) {
            await ensureContactTag(contact.id, "Atender humano", "#EF4444").catch(() => {});
            const escalatedZone = detectConversationDeliveryZone(aiMessages, deliveryZones);
            if (escalatedZone.zone === "confirm") {
              ensureContactTag(contact.id, "Consultar cobertura", "#6366F1").catch(() => {});
            }
            let assignedAgentId: string | null = conversation.assignedAgentId || null;
            if (!assignedAgentId) {
              assignedAgentId = await autoAssignAgent(contact.id, {
                tags: ["Atender humano"],
                orgId: conversation.orgId || contact.orgId || undefined,
              }).catch(() => null);
            }
            const nextEscalateVars = {
              ...(contextVars && typeof contextVars === "object" ? contextVars : {}),
              humanTakeoverAt: new Date().toISOString(),
            };
            await prisma.conversation.update({
              where: { id: conversation.id },
              data: {
                status: "waiting_agent",
                humanTakeover: true,
                contextVars: nextEscalateVars,
                ...(assignedAgentId ? { assignedAgentId } : {}),
              },
            });
            getIo().emit("conversation:updated", {
              id: conversation.id,
              status: "waiting_agent",
              humanTakeover: true,
              ...(assignedAgentId ? { assignedAgentId } : {}),
            });
            const escalationReply = prepared.pendingOrder
              ? `${prepared.text}\n[Pedido: ${prepared.pendingOrder.summary}${prepared.pendingOrder.value ? ` · Gs. ${Math.round(prepared.pendingOrder.value).toLocaleString("es-PY")}` : ""}${prepared.pendingOrder.city ? ` · ${prepared.pendingOrder.city}` : ""} — ${prepared.pendingOrder.reason}]`
              : prepared.text;
            notifyTelegramEscalation(conversation.orgId || contact.orgId || "", {
              contactName: contact.name,
              contactPhone: contact.phone,
              lastUserMessage: userMessage,
              botReply: escalationReply,
              conversationId: conversation.id,
              assignedAgentId,
              appUrl: resolveAppUrl(),
            }).catch(() => {});
            return;
          }
        }
      }
      break;
    }

    case "HTTP_REQUEST": {
      const http = step.httpRoutes;
      if (!http) break;
      const replaceVars = (str: string) => str.replace(/\{\{(\w+)\}\}/g, (_, key: string) => contextVars[key] || "");
      const url = replaceVars(http.url);
      const headers: Record<string, string> = {};
      if (http.headers) {
        const raw = http.headers as Record<string, string>;
        for (const key of Object.keys(raw)) {
          headers[key] = replaceVars(String(raw[key]));
        }
      }
      let body: any = undefined;
      if (http.body) {
        body = JSON.parse(JSON.stringify(http.body));
        for (const key of Object.keys(body)) {
          if (typeof body[key] === "string") body[key] = replaceVars(body[key]);
        }
      }
      try {
        const res = await axios({ method: http.method.toLowerCase(), url, headers, data: body, timeout: http.timeout || 10000 });
        if (http.variableMap) {
          const varMap = http.variableMap as Record<string, string>;
          for (const [key, path] of Object.entries(varMap)) {
            contextVars[key] = path.split(".").reduce((obj: any, p: string) => obj?.[p], res.data);
          }
        }
      } catch (error: any) {
        console.error("HTTP_REQUEST error:", error.message);
      }
      break;
    }

    case "INTENT": {
      const routes = step.intentRoutes;
      if (!routes || routes.length === 0) break;
      const aiConfig = await prisma.aIConfig.findFirst({ where: { isDefault: true, isActive: true } });
      if (!aiConfig) break;
      const result = await classifyIntent(aiConfig.id, userMessage, routes.map((r) => ({ label: r.label, samples: r.samples })));
      const matched = routes.find((r) => r.label === result.label);
      if (matched && matched.nextStepId && result.confidence >= 0.3) {
        const idx = bot.flowSteps.findIndex((s) => s.id === matched.nextStepId);
        if (idx !== -1) {
          contextVars.currentStepIndex = idx;
          await prisma.conversation.update({ where: { id: conversation.id }, data: { contextVars } });
          return;
        }
      }
      break;
    }

    case "FORWARD": {
      const cfg = (step.config as any) || {};
      const updateData: any = { status: "waiting_agent", contextVars, humanTakeover: true };
      if (cfg.agentId) updateData.assignedAgentId = cfg.agentId;
      await prisma.conversation.update({ where: { id: conversation.id }, data: updateData });
      getIo().emit("conversation:updated", { id: conversation.id, status: "waiting_agent", assignedAgentId: cfg.agentId || null });
      return;
    }
  }

  // AI_AGENT es un paso "pegajoso": el agente IA atiende todos los mensajes de la
  // conversacion en lugar de consumirse. Sin esto, avanzaria al siguiente paso tras la
  // primera respuesta y el bot dejaria de responder (no hay reset de currentStepIndex).
  if (step.stepType === "AI_AGENT") {
    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { contextVars },
    });
    return;
  }

  const nextIndex = currentStepIndex + 1;
  await prisma.conversation.update({
    where: { id: conversation.id },
    data: {
      contextVars: { ...contextVars, currentStepIndex: nextIndex },
      currentStepId: bot.flowSteps[nextIndex]?.id || null,
    },
  });
}

const WATCHDOG_TRACK_TTL_MS = 60 * 60_000;

/** Reintenta responder mensajes entrantes que quedaron sin respuesta (reinicio/deploy o fallo IA) y alerta por Telegram. */
export async function recoverUnansweredConversations(options?: {
  now?: Date;
  minAgeMs?: number;
  maxAgeMs?: number;
}): Promise<{ checked: number; retried: number; alerted: number }> {
  const nowMs = (options?.now || new Date()).getTime();
  const minAgeMs = options?.minAgeMs ?? 45_000;
  const maxAgeMs = options?.maxAgeMs ?? 30 * 60_000;

  for (const [k, v] of watchdogTracker.entries()) {
    if (nowMs - v.lastAt > WATCHDOG_TRACK_TTL_MS) watchdogTracker.delete(k);
  }
  for (const [k, v] of lastBotErrorByConv.entries()) {
    if (nowMs - v.at > WATCHDOG_TRACK_TTL_MS) lastBotErrorByConv.delete(k);
  }
  for (const [k, ts] of lastAnsweredInboundTsByConv.entries()) {
    if (nowMs - ts > WATCHDOG_TRACK_TTL_MS) lastAnsweredInboundTsByConv.delete(k);
  }

  const candidates = await prisma.conversation.findMany({
    where: {
      status: "active",
      humanTakeover: false,
      botId: { not: null },
      updatedAt: {
        gte: new Date(nowMs - maxAgeMs),
        lte: new Date(nowMs - minAgeMs),
      },
    },
    include: {
      contact: true,
      messages: { orderBy: { timestamp: "desc" }, take: 1 },
    },
    orderBy: { updatedAt: "asc" },
    take: 25,
  });

  let checked = 0;
  let retried = 0;
  let alerted = 0;

  for (const conv of candidates) {
    const lastMsg = conv.messages[0];
    if (!lastMsg || lastMsg.direction !== "inbound") continue;
    if ((lastMsg.content || "").trim().startsWith("/")) continue;

    const ageMs = nowMs - lastMsg.timestamp.getTime();
    if (ageMs < minAgeMs || ageMs > maxAgeMs) continue;
    if (botMessageBatcher.hasPending(conv.id)) continue;
    if (options?.minAgeMs === undefined) {
      const orgPolicy = await getHandoffPolicyConfig(conv.orgId).catch(() => null);
      const dynamicMinAgeMs = Math.max(minAgeMs, (orgPolicy?.botReplyDelaySeconds ?? 30) * 1000 + 30_000);
      if (ageMs < dynamicMinAgeMs) continue;
    }
    if (await isBlacklisted(conv.contactId)) continue;

    checked += 1;
    const state = watchdogTracker.get(lastMsg.id) || { attempts: 0, alerted: false, lastAt: nowMs };

    if (state.attempts < 2) {
      state.attempts += 1;
      state.lastAt = nowMs;
      watchdogTracker.set(lastMsg.id, state);
      retried += 1;

      try {
        await processBotFlowHumanized(
          conv,
          formatInboundContentForAI(lastMsg.content, lastMsg.transcription || undefined),
          lastMsg.externalId || lastMsg.id,
        );
        lastBotErrorByConv.delete(conv.id);
      } catch (err: any) {
        lastBotErrorByConv.set(conv.id, {
          message: String(err?.message || err || "Error ejecutando IA"),
          at: Date.now(),
        });
      }

      const replied = await prisma.message.findFirst({
        where: {
          conversationId: conv.id,
          direction: "outbound",
          timestamp: { gte: lastMsg.timestamp },
        },
        select: { id: true },
      });
      if (replied) {
        watchdogTracker.delete(lastMsg.id);
        continue;
      }
    }

    if (state.attempts >= 2 && !state.alerted) {
      state.alerted = true;
      state.lastAt = nowMs;
      watchdogTracker.set(lastMsg.id, state);
      alerted += 1;

      const waitingMinutes = Math.max(1, Math.round((nowMs - lastMsg.timestamp.getTime()) / 60000));
      const reason =
        lastBotErrorByConv.get(conv.id)?.message ||
        "El bot no respondió tras 2 reintentos automáticos (posible error de IA o rechazo de Meta)";

      await notifyTelegramBotFailure(conv.orgId || "", {
        contactName: conv.contact.name,
        contactPhone: conv.contact.phone,
        lastUserMessage: lastMsg.content,
        waitingMinutes,
        reason,
        conversationId: conv.id,
        appUrl: resolveAppUrl(),
      });
    }
  }

  return { checked, retried, alerted };
}

const humanSlaAlertedConvs = new Map<string, number>();

export async function checkHumanSlaAlerts(
  now = new Date(),
  thresholdMinutes = 30,
): Promise<{ checked: number; alerted: number }> {
  const clock = getParaguayClockNow(now);
  if (clock.weekdayIndex === 0) {
    return { checked: 0, alerted: 0 };
  }

  const nowMs = now.getTime();
  for (const [convId, ts] of humanSlaAlertedConvs.entries()) {
    if (nowMs - ts > 6 * 60 * 60 * 1000) humanSlaAlertedConvs.delete(convId);
  }

  const cutoffMax = new Date(nowMs - thresholdMinutes * 60 * 1000);
  const cutoffMin = new Date(nowMs - 4 * 60 * 60 * 1000);

  const waitingConvs = await prisma.conversation.findMany({
    where: {
      status: "waiting_agent",
      updatedAt: { gte: cutoffMin },
    },
    include: {
      contact: { select: { id: true, name: true, phone: true, orgId: true } },
      messages: {
        orderBy: { timestamp: "desc" },
        take: 1,
      },
    },
    take: 50,
  });

  let checked = 0;
  let alerted = 0;

  for (const conv of waitingConvs) {
    const lastMsg = conv.messages[0];
    if (!lastMsg || lastMsg.direction !== "inbound") continue;
    const convOrgId = conv.orgId || conv.contact?.orgId || "";
    if (convOrgId) {
      const policy = await getHandoffPolicyConfig(convOrgId).catch(() => null);
      if (policy && isDateInVacation(clock.dateKey, policy, now)) continue;
    }
    if (lastMsg.timestamp < cutoffMin || lastMsg.timestamp > cutoffMax) continue;

    const orgId = conv.orgId || conv.contact.orgId || "";
    const policy = await getHandoffPolicyConfig(orgId).catch(() => null);
    const openHour = policy?.humanOpenHour ?? 8;
    const closeHour = policy?.humanCloseHour ?? 19;
    if (clock.hour < openHour || clock.hour >= closeHour) continue;

    checked += 1;

    if (humanSlaAlertedConvs.has(conv.id)) continue;
    humanSlaAlertedConvs.set(conv.id, nowMs);
    alerted += 1;

    const waitingMinutes = Math.max(thresholdMinutes, Math.round((nowMs - lastMsg.timestamp.getTime()) / 60000));
    await notifyTelegramHumanSla(orgId, {
      contactName: conv.contact.name,
      contactPhone: conv.contact.phone,
      lastUserMessage: lastMsg.content,
      waitingMinutes,
      conversationId: conv.id,
      assignedAgentId: conv.assignedAgentId,
      appUrl: resolveAppUrl(),
    }).catch(() => {});
  }

  return { checked, alerted };
}

export type HumanHandoffTimeoutAction = "release_to_ai" | "mark_unattended" | "keep";

/**
 * Decide qué hacer con una conversación en atención humana tras la ventana de inactividad:
 * - Si el último mensaje fue de la vendedora ("outbound") y el cliente ya no contestó -> libera a IA ("release_to_ai").
 * - Si el último mensaje fue del cliente ("inbound") y ninguna vendedora respondió -> marca "Cliente desatendido".
 */
export function evaluateHumanHandoffTimeout(params: {
  status: string;
  humanTakeover: boolean;
  lastMessageDirection: "inbound" | "outbound" | null;
  lastActivityAt: Date | null;
  now?: Date;
  autoResumeEnabled?: boolean;
  inactivityHours?: number;
  alreadyTaggedUnattended?: boolean;
}): HumanHandoffTimeoutAction {
  if (params.autoResumeEnabled === false) return "keep";
  if (params.status === "silenced" || params.status === "closed") return "keep";
  if (!params.humanTakeover && params.status !== "waiting_agent") return "keep";
  if (!params.lastActivityAt) return "keep";

  const nowMs = (params.now || new Date()).getTime();
  const hours = params.inactivityHours ?? DEFAULT_AI_AUTO_RESUME_HOURS;
  const elapsedMs = Math.max(0, nowMs - params.lastActivityAt.getTime());
  if (elapsedMs < hours * 60 * 60 * 1000) return "keep";

  if (params.lastMessageDirection === "outbound") {
    return "release_to_ai";
  }
  if (params.lastMessageDirection === "inbound" && !params.alreadyTaggedUnattended) {
    return "mark_unattended";
  }
  return "keep";
}

/**
 * Cron periódico en segundo plano:
 * - Libera a la IA las conversaciones donde la vendedora ya atendió y pasaron X horas sin respuesta.
 * - Etiqueta como "Cliente desatendido" las que pasaron X horas esperando sin respuesta de vendedora.
 */
export async function checkHumanHandoffTimeouts(
  now = new Date(),
): Promise<{ checked: number; releasedToAi: number; markedUnattended: number }> {
  const candidates = await prisma.conversation.findMany({
    where: {
      status: { notIn: ["silenced", "closed"] },
      OR: [{ status: "waiting_agent" }, { humanTakeover: true }],
    },
    include: {
      contact: { select: { id: true, orgId: true } },
      messages: {
        orderBy: { timestamp: "desc" },
        take: 1,
        select: { direction: true, timestamp: true },
      },
    },
    take: 100,
  });

  const policyCache = new Map<string, Awaited<ReturnType<typeof getHandoffPolicyConfig>>>();
  let releasedToAi = 0;
  let markedUnattended = 0;

  for (const conv of candidates) {
    const orgId = conv.orgId || conv.contact.orgId || "";
    let policy = policyCache.get(orgId);
    if (!policy) {
      policy = await getHandoffPolicyConfig(orgId);
      policyCache.set(orgId, policy);
    }

    const vars =
      conv.contextVars && typeof conv.contextVars === "object"
        ? (conv.contextVars as Record<string, any>)
        : {};
    const lastMsg = conv.messages[0];
    const lastDir =
      lastMsg?.direction === "outbound"
        ? "outbound"
        : lastMsg?.direction === "inbound"
          ? "inbound"
          : null;
    const lastActivityAt = lastMsg?.timestamp || conv.updatedAt;

    const action = evaluateHumanHandoffTimeout({
      status: conv.status,
      humanTakeover: conv.humanTakeover,
      lastMessageDirection: lastDir,
      lastActivityAt,
      now,
      autoResumeEnabled: policy.autoResumeEnabled,
      inactivityHours: policy.inactivityHours,
      alreadyTaggedUnattended: Boolean(vars.unattendedTagAppliedAt),
    });

    if (action === "release_to_ai") {
      const { humanTakeoverAt, unattendedTagAppliedAt: _u, ...restVars } = clearConversationTelegramAlerts(vars);
      const savedHumanReplyAt =
        typeof humanTakeoverAt === "string" ? humanTakeoverAt : lastActivityAt.toISOString();
      await prisma.conversation.update({
        where: { id: conv.id },
        data: {
          status: "active",
          humanTakeover: false,
          contextVars: { ...restVars, lastHumanReplyAt: savedHumanReplyAt },
        },
      });
      await Promise.all([
        removeContactTagByName(conv.contactId, "Atender humano").catch(() => {}),
        removeContactTagByName(conv.contactId, "Cliente desatendido").catch(() => {}),
      ]);
      getIo().emit("conversation:updated", {
        id: conv.id,
        contactId: conv.contactId,
        status: "active",
        humanTakeover: false,
      });
      releasedToAi += 1;
    } else if (action === "mark_unattended") {
      await ensureContactTag(conv.contactId, "Cliente desatendido", "#F97316").catch(() => {});
      await prisma.conversation.update({
        where: { id: conv.id },
        data: {
          contextVars: { ...vars, unattendedTagAppliedAt: now.toISOString() },
        },
      });
      getIo().emit("conversation:updated", {
        id: conv.id,
        contactId: conv.contactId,
      });
      markedUnattended += 1;
    }
  }

  return { checked: candidates.length, releasedToAi, markedUnattended };
}

const TRIVIAL_ACK_RE =
  /^(?:(?:ok|okay|okey|dale|listo|perfecto|genial|bueno|si|sí|gracias|muchas gracias|mil gracias|excelente|entendido|bien|barbaro|bárbaro|esta bien|está bien|de nada|igualmente|👍|👌|🙏|❤️|🥰|😊|👏|🤝|✨|🫶|🙌|✅)+[!.,\s]*)+$/i;

export function isTrivialInboundAck(content?: string | null, type?: string | null): boolean {
  const lowerType = String(type || "").toLowerCase();
  if (lowerType === "reaction" || lowerType === "sticker") return true;
  const trimmed = String(content || "").trim();
  if (!trimmed) return true;
  if (/^\[(?:reaction|sticker)\]$/i.test(trimmed)) return true;
  if (detectConversationFarewell(trimmed)) return true;
  return TRIVIAL_ACK_RE.test(trimmed);
}

/**
 * Opción B: si una conversación ya fue atendida por humana (status=active, humanTakeover=true),
 * el cliente manda un mensaje real (no sticker/reacción/"ok"/"gracias") y pasan >= 15 min
 * sin respuesta de una vendedora, vuelve a marcarse como `waiting_agent` + "Atender humano".
 */
export function shouldReopenHumanAttention(params: {
  status: string;
  humanTakeover: boolean;
  lastMessageDirection: "inbound" | "outbound" | null;
  lastMessageContent?: string | null;
  lastMessageType?: string | null;
  lastMessageAt: Date | null;
  now?: Date;
  delayMinutes?: number;
}): boolean {
  if (params.status !== "active" || !params.humanTakeover) return false;
  if (params.lastMessageDirection !== "inbound" || !params.lastMessageAt) return false;
  if (isTrivialInboundAck(params.lastMessageContent, params.lastMessageType)) return false;

  const nowMs = (params.now || new Date()).getTime();
  const elapsedMs = Math.max(0, nowMs - params.lastMessageAt.getTime());
  const delayMs = Math.max(1, params.delayMinutes ?? 15) * 60 * 1000;
  return elapsedMs >= delayMs && elapsedMs <= 24 * 60 * 60 * 1000;
}

export async function reopenUnansweredHumanConversations(
  now = new Date(),
  delayMinutes = 15,
): Promise<{ checked: number; reopened: number }> {
  const since = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const candidates = await prisma.conversation.findMany({
    where: {
      status: "active",
      humanTakeover: true,
      updatedAt: { gte: since },
    },
    include: {
      messages: {
        orderBy: { timestamp: "desc" },
        take: 1,
        select: { direction: true, content: true, type: true, timestamp: true },
      },
    },
    take: 100,
  });

  let reopened = 0;
  for (const conv of candidates) {
    const lastMsg = conv.messages[0];
    if (!lastMsg) continue;
    const lastDir =
      lastMsg.direction === "inbound"
        ? "inbound"
        : lastMsg.direction === "outbound"
          ? "outbound"
          : null;
    if (
      !shouldReopenHumanAttention({
        status: conv.status,
        humanTakeover: conv.humanTakeover,
        lastMessageDirection: lastDir,
        lastMessageContent: lastMsg.content,
        lastMessageType: lastMsg.type,
        lastMessageAt: lastMsg.timestamp,
        now,
        delayMinutes,
      })
    ) {
      continue;
    }
    if (await isBlacklisted(conv.contactId)) continue;

    await prisma.conversation.update({
      where: { id: conv.id },
      data: { status: "waiting_agent" },
    });
    await ensureContactTag(conv.contactId, "Atender humano", "#EF4444").catch(() => {});
    getIo().emit("conversation:updated", {
      id: conv.id,
      contactId: conv.contactId,
      status: "waiting_agent",
      humanTakeover: true,
    });
    reopened += 1;
  }

  return { checked: candidates.length, reopened };
}

export async function cleanupStaleHumanAttentionTags(
  now = new Date(),
  delayMinutes = 15,
): Promise<{ checked: number; cleaned: number }> {
  const tagged = await prisma.contactTags.findMany({
    where: { tag: { name: "Atender humano" } },
    select: { contactId: true },
    take: 200,
  });

  let cleaned = 0;
  for (const { contactId } of tagged) {
    const conv = await prisma.conversation.findFirst({
      where: { contactId },
      orderBy: { updatedAt: "desc" },
      include: {
        messages: {
          orderBy: { timestamp: "desc" },
          take: 1,
          select: { direction: true, content: true, type: true, timestamp: true },
        },
      },
    });
    if (!conv || conv.status !== "active" || !conv.humanTakeover) continue;
    const lastMsg = conv.messages[0];
    const lastDir =
      lastMsg?.direction === "inbound"
        ? "inbound"
        : lastMsg?.direction === "outbound"
          ? "outbound"
          : null;
    if (
      shouldReopenHumanAttention({
        status: conv.status,
        humanTakeover: conv.humanTakeover,
        lastMessageDirection: lastDir,
        lastMessageContent: lastMsg?.content,
        lastMessageType: lastMsg?.type,
        lastMessageAt: lastMsg?.timestamp || null,
        now,
        delayMinutes,
      })
    ) {
      continue;
    }
    await removeContactTagByName(contactId, "Atender humano").catch(() => {});
    getIo().emit("conversation:updated", { id: conv.id, contactId });
    cleaned += 1;
  }

  return { checked: tagged.length, cleaned };
}

export interface MissedRecoveryProgress {
  running: boolean;
  hoursBack: number;
  total: number;
  processed: number;
  replied: number;
  failed: number;
  skipped: number;
  startedAt: string | null;
  finishedAt: string | null;
  lastError: string | null;
}

const missedRecoveryByOrg = new Map<string, MissedRecoveryProgress>();

function defaultRecoveryProgress(hoursBack = 18): MissedRecoveryProgress {
  return {
    running: false,
    hoursBack,
    total: 0,
    processed: 0,
    replied: 0,
    failed: 0,
    skipped: 0,
    startedAt: null,
    finishedAt: null,
    lastError: null,
  };
}

export function getMissedRecoveryStatus(orgId?: string): MissedRecoveryProgress {
  const key = orgId || "default";
  return { ...(missedRecoveryByOrg.get(key) || defaultRecoveryProgress()) };
}

export function extractTrailingMissedInboundText(
  messagesDesc: Array<{
    direction: string;
    content?: string | null;
    transcription?: string | null;
    type?: string | null;
  }>,
): { combinedText: string; skipReason?: "no_inbound" | "command" | "trivial_or_farewell" } {
  if (!messagesDesc || messagesDesc.length === 0 || messagesDesc[0].direction !== "inbound") {
    return { combinedText: "", skipReason: "no_inbound" };
  }

  const trailingInbound: typeof messagesDesc = [];
  for (const msg of messagesDesc) {
    if (msg.direction !== "inbound") break;
    trailingInbound.push(msg);
  }
  trailingInbound.reverse();

  const parts: string[] = [];
  for (const msg of trailingInbound) {
    const lowerType = String(msg.type || "").toLowerCase();
    if (lowerType === "reaction" || lowerType === "sticker") continue;
    const formatted = formatInboundContentForAI(msg.content || "", msg.transcription || undefined).trim();
    if (!formatted || /^\[(?:reaction|sticker)\]$/i.test(formatted)) continue;
    parts.push(formatted);
  }

  const combinedText = parts.join("\n").trim();
  if (!combinedText) {
    return { combinedText: "", skipReason: "trivial_or_farewell" };
  }
  if (combinedText.startsWith("/")) {
    return { combinedText: "", skipReason: "command" };
  }
  if (detectConversationFarewell(combinedText)) {
    return { combinedText: "", skipReason: "trivial_or_farewell" };
  }
  return { combinedText };
}

export async function listMissedUnansweredConversations(orgId?: string, hoursBack = 18) {
  const clampedHours = Math.min(48, Math.max(1, Math.round(Number(hoursBack) || 18)));
  const nowMs = Date.now();
  const candidates = await prisma.conversation.findMany({
    where: {
      status: "active",
      humanTakeover: false,
      botId: { not: null },
      ...(orgId ? { orgId } : {}),
      updatedAt: {
        gte: new Date(nowMs - clampedHours * 3600_000),
        lte: new Date(nowMs - 90_000),
      },
    },
    include: {
      contact: true,
      messages: { orderBy: { timestamp: "desc" }, take: 10 },
    },
    orderBy: { updatedAt: "asc" },
    take: 80,
  });

  const results: Array<{
    conversation: any;
    conversationId: string;
    contactName: string;
    contactPhone: string;
    lastMessageAt: Date;
    combinedText: string;
    preview: string;
  }> = [];

  for (const conv of candidates) {
    if (botMessageBatcher.hasPending(conv.id)) continue;
    const extracted = extractTrailingMissedInboundText(conv.messages);
    if (extracted.skipReason) continue;
    if (await isBlacklisted(conv.contactId)) continue;
    const windowCheck = await sessionService.canSendFreeForm(conv.contactId);
    if (!windowCheck.allowed) continue;

    results.push({
      conversation: conv,
      conversationId: conv.id,
      contactName: conv.contact?.name || conv.contact?.phone || "Cliente",
      contactPhone: conv.contact?.phone || "",
      lastMessageAt: conv.messages[0].timestamp,
      combinedText: extracted.combinedText,
      preview: extracted.combinedText.slice(0, 120),
    });
    if (results.length >= 60) break;
  }

  return results;
}

export async function startMissedConversationsRecovery(orgId?: string, hoursBack = 18) {
  const clampedHours = Math.min(48, Math.max(1, Math.round(Number(hoursBack) || 18)));
  const key = orgId || "default";

  const waCfg = await prisma.whatsappConfig.findFirst({ where: orgId ? { orgId } : {} });
  if (!waCfg || waCfg.status !== "online") {
    return {
      ok: false as const,
      error: "WhatsApp está desconectado. Reconectá primero en Configuración → WhatsApp.",
      status: getMissedRecoveryStatus(orgId),
    };
  }

  const current = missedRecoveryByOrg.get(key);
  if (current?.running) {
    return {
      ok: true as const,
      alreadyRunning: true,
      started: false,
      total: current.total,
      status: { ...current },
    };
  }

  const candidates = await listMissedUnansweredConversations(orgId, clampedHours);
  if (candidates.length === 0) {
    const emptyState: MissedRecoveryProgress = {
      ...defaultRecoveryProgress(clampedHours),
      finishedAt: new Date().toISOString(),
    };
    missedRecoveryByOrg.set(key, emptyState);
    return {
      ok: true as const,
      alreadyRunning: false,
      started: false,
      total: 0,
      status: { ...emptyState },
    };
  }

  const state: MissedRecoveryProgress = {
    running: true,
    hoursBack: clampedHours,
    total: candidates.length,
    processed: 0,
    replied: 0,
    failed: 0,
    skipped: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    lastError: null,
  };
  missedRecoveryByOrg.set(key, state);

  (async () => {
    try {
      for (const candidate of candidates) {
        try {
          const fresh = await prisma.conversation.findUnique({
            where: { id: candidate.conversationId },
            select: {
              status: true,
              humanTakeover: true,
              messages: {
                orderBy: { timestamp: "desc" },
                take: 1,
                select: { direction: true, timestamp: true },
              },
            },
          });
          const latestMsg = fresh?.messages?.[0];
          if (
            !fresh ||
            fresh.status !== "active" ||
            fresh.humanTakeover ||
            !latestMsg ||
            latestMsg.direction !== "inbound"
          ) {
            state.skipped += 1;
            continue;
          }

          await processBotFlow(candidate.conversation, candidate.combinedText);

          const outboundReply = await prisma.message.findFirst({
            where: {
              conversationId: candidate.conversationId,
              direction: "outbound",
              timestamp: { gte: candidate.lastMessageAt },
            },
            select: { id: true },
          });
          if (outboundReply) {
            state.replied += 1;
          } else {
            state.failed += 1;
          }
        } catch (err: any) {
          state.failed += 1;
          state.lastError = String(err?.message || err || "Error procesando chat");
          console.error(`[RECOVERY] Error en conversación ${candidate.conversationId}:`, state.lastError);
        } finally {
          state.processed += 1;
        }
        await sleep(2500);
      }
    } finally {
      state.running = false;
      state.finishedAt = new Date().toISOString();
    }
  })();

  return {
    ok: true as const,
    alreadyRunning: false,
    started: true,
    total: candidates.length,
    status: { ...state },
  };
}

export async function triggerPostSaleAiForConversation(conversationId: string): Promise<
  | { ok: false; error: string }
  | { ok: true; conversation: any }
> {
  const conv = await prisma.conversation.findUnique({
    where: { id: conversationId },
    include: {
      contact: true,
      messages: { orderBy: { timestamp: "desc" }, take: 12 },
    },
  });
  if (!conv) return { ok: false, error: "Conversación no encontrada" };

  const waCfg = await prisma.whatsappConfig.findFirst({ where: conv.orgId ? { orgId: conv.orgId } : {} });
  if (!waCfg || waCfg.status !== "online") {
    return { ok: false, error: "WhatsApp está desconectado. Reconectá primero en Configuración → WhatsApp." };
  }

  let botId = conv.botId;
  if (!botId) {
    const defaultBot = await prisma.bot.findFirst({
      where: { ...(conv.orgId ? { orgId: conv.orgId } : {}), isActive: true },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });
    botId = defaultBot?.id || null;
  }
  if (!botId) {
    return { ok: false, error: "No hay un bot activo disponible para atender posventa." };
  }

  const prevVars = (conv.contextVars as Record<string, any>) || {};
  const { humanTakeoverAt: _h, unattendedTagAppliedAt: _u, ...cleanVars } =
    clearConversationTelegramAlerts(prevVars);
  const nextVars = {
    ...cleanVars,
    postSaleMode: true,
    postSaleActivatedAt: new Date().toISOString(),
  };

  const updatedConv = await prisma.conversation.update({
    where: { id: conv.id },
    data: {
      status: "active",
      humanTakeover: false,
      botId,
      contextVars: nextVars,
    },
    include: {
      contact: true,
      assignedAgent: { select: { id: true, name: true, email: true } },
    },
  });

  if (conv.contactId) {
    await ensureContactTag(conv.contactId, "Posventa", "#F59E0B").catch(() => {});
    await prisma.contactTags
      .deleteMany({
        where: {
          contactId: conv.contactId,
          tag: { name: { in: ["Atender humano", "Cliente desatendido"] } },
        },
      })
      .catch(() => {});
  }

  getIo().emit("conversation:updated", {
    id: updatedConv.id,
    status: "active",
    humanTakeover: false,
    contactId: updatedConv.contactId,
  });

  const extracted = extractTrailingMissedInboundText(conv.messages);
  let inputText = extracted.combinedText;
  if (!inputText) {
    const latestInbound = conv.messages.find((m) => m.direction === "inbound");
    inputText = latestInbound
      ? formatInboundContentForAI(latestInbound.content || "", latestInbound.transcription || undefined).trim()
      : "";
  }
  if (!inputText) {
    inputText = "Necesito ayuda de posventa con mi pedido.";
  }

  setImmediate(() => {
    processBotFlow(updatedConv, inputText).catch((err) => {
      console.error(`[POST_SALE] Error respondiendo conversación ${updatedConv.id}:`, err);
    });
  });

  return { ok: true, conversation: updatedConv };
}
