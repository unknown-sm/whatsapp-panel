import { Request, Response } from "express";
import crypto from "crypto";
import * as mediaService from "../services/media.service";
import * as metaOAuth from "../services/meta-oauth.service";
import {
  getMissedRecoveryStatus,
  listMissedUnansweredConversations,
  startMissedConversationsRecovery,
} from "../services/whatsapp.service";
import { encrypt, decrypt, isEncrypted } from "../services/crypto.service";
import prisma from "../lib/prisma";

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) {
    // Compare against itself to keep the timing profile flat
    crypto.timingSafeEqual(ba, ba);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

let warnedUnsigned = 0;

/**
 * Meta signs every webhook POST with X-Hub-Signature-256 = "sha256=" + HMAC-SHA256(appSecret, rawBody).
 * Fail-closed: en producción, sin META_APP_SECRET el payload se RECHAZA (un webhook
 * sin firma acepta mensajes forjados de cualquiera). Solo en dev se acepta con warning.
 */
function isSignatureValid(req: Request): boolean {
  const appSecret = process.env.META_APP_SECRET;
  if (!appSecret) {
    if (process.env.NODE_ENV === "production") {
      if (Date.now() - warnedUnsigned > 60_000) {
        warnedUnsigned = Date.now();
        console.error("[WEBHOOK] META_APP_SECRET no configurada: payload RECHAZADO. Configurala en App Dashboard > Settings > App secret.");
      }
      return false;
    }
    console.warn("[WEBHOOK] META_APP_SECRET no configurada (dev): payload aceptado sin verificar firma");
    return true;
  }
  const header = req.headers["x-hub-signature-256"];
  if (typeof header !== "string" || !header.startsWith("sha256=")) return false;
  const raw = (req as any).rawBody;
  if (!raw || !Buffer.isBuffer(raw)) return false;
  const expected = "sha256=" + crypto.createHmac("sha256", appSecret).update(raw).digest("hex");
  return timingSafeEqualStr(header, expected);
}

export async function webhookVerify(req: Request, res: Response) {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  const config = await prisma.whatsappConfig.findFirst();
  const storedToken = config?.verifyToken && isEncrypted(config.verifyToken) ? decrypt(config.verifyToken) : config?.verifyToken;

  if (mode === "subscribe" && !!storedToken && !!token && timingSafeEqualStr(String(token), storedToken)) {
    if (config) {
      await prisma.whatsappConfig.update({
        where: { id: config.id },
        data: { status: "online", lastPing: new Date() },
      });
    }
    return res.status(200).send(String(challenge));
  }

  res.sendStatus(403);
}

export async function webhookIncoming(req: Request, res: Response) {
  if (!isSignatureValid(req)) {
    return res.status(401).send("Invalid signature");
  }

  try {
    const payload = req.body;
    const rawBody = (req as any).rawBody;
    if (!payload?.entry || !Buffer.isBuffer(rawBody)) {
      return res.sendStatus(200);
    }

    // Extract CTWA ref parameter and metadata from Meta webhook
    const change = payload.entry?.[0]?.changes?.[0];
    const msg = change?.value?.messages?.[0];
    if (msg?.ref) payload.ref = msg.ref;
    if (change?.value?.metadata) payload.metadata = change.value.metadata;

    // Persistir antes del ACK. Si PostgreSQL falla, 503 obliga a Meta a
    // reintentar; nunca confirmamos un evento que no pudimos guardar.
    const { enqueueWebhookEvent, processWebhookEvent } = await import("../services/webhook-event.service");
    const { event, isNew } = await enqueueWebhookEvent({ payload, rawBody });
    res.sendStatus(200);

    if (isNew || event.status === "pending") {
      setImmediate(() => processWebhookEvent(event.id).catch((err) => console.error("[WEBHOOK-EVENT] Error:", err)));
    }
  } catch (error) {
    console.error("Webhook persistence error:", error);
    if (!res.headersSent) res.sendStatus(503);
  }
}

export async function getStatus(req: Request, res: Response) {
  const orgId = (req as any).user?.orgId as string | undefined;
  if (!orgId) return res.status(400).json({ error: "Usuario sin organización" });
  const config = await prisma.whatsappConfig.findFirst({ where: { orgId } });
  res.json({
    status: config?.status || "offline",
    lastPing: config?.lastPing,
    configured: !!config,
    phoneNumberId: config?.phoneNumberId,
    displayPhoneNumber: config?.displayPhoneNumber ?? null,
    verifiedName: config?.verifiedName ?? null,
    qualityRating: config?.qualityRating ?? null,
    // Coexistence: true = el numero corre tambien en la WhatsApp Business App del celular
    coexistence: !!(config?.isOnBizApp && config?.platformType === "CLOUD_API"),
    isOnBizApp: config?.isOnBizApp ?? false,
    platformType: config?.platformType ?? null,
  });
}

export async function testConnection(req: Request, res: Response) {
  const orgId = (req as any).user?.orgId as string | undefined;
  if (!orgId) return res.status(400).json({ error: "Usuario sin organización" });
  const config = await prisma.whatsappConfig.findFirst({ where: { orgId } });
  if (!config) {
    return res.status(400).json({ error: "WhatsApp no configurado" });
  }

  const accessToken = isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken;

  try {
    // Pedimos is_on_biz_app + platform_type: si el token o la version de la Graph API
    // no los soportan, getPhoneNumberDetails reintenta sin ellos y devuelve coexistence=false.
    const details = await metaOAuth.getPhoneNumberDetails(config.phoneNumberId, accessToken);
    await prisma.whatsappConfig.update({
      where: { id: config.id },
      data: {
        status: "online",
        lastPing: new Date(),
        isOnBizApp: details.isOnBizApp,
        platformType: details.platformType,
        displayPhoneNumber: details.displayPhoneNumber ?? config.displayPhoneNumber,
        verifiedName: details.verifiedName ?? config.verifiedName,
        qualityRating: details.qualityRating ?? config.qualityRating,
      },
    });
    res.json({
      status: "ok",
      message: details.coexistence
        ? "Token valido. Conexion exitosa (Coexistence activo: el numero tambien esta en la app del celular)"
        : "Token valido. Conexion exitosa con Meta.",
      checkedAt: new Date().toISOString(),
      displayPhoneNumber: details.displayPhoneNumber,
      verifiedName: details.verifiedName,
      qualityRating: details.qualityRating,
      coexistence: details.coexistence,
      isOnBizApp: details.isOnBizApp,
      platformType: details.platformType,
    });
  } catch (err: any) {
    await prisma.whatsappConfig.update({ where: { id: config.id }, data: { status: "offline" } });
    // Devolver el motivo real: sin esto solo se ve "No se pudo conectar" y no se
    // puede distinguir token vencido de phoneNumberId malo o de un bloqueo de red.
    const metaError = err.response?.data?.error;
    const apiDetail =
      metaError?.error_user_msg ||
      metaError?.message ||
      metaError?.migrate_message ||
      err.message ||
      "error desconocido";
    console.error("Meta testConnection error:", err.response?.status, apiDetail);
    res.status(500).json({
      error: metaError?.code === 190 ? "Token invalido o vencido" : "No se pudo conectar a WhatsApp",
      detail: apiDetail,
      metaCode: metaError?.code || null,
      metaType: metaError?.type || null,
      httpStatus: err.response?.status || null,
      checkedAt: new Date().toISOString(),
    });
  }
}

export async function updateConfig(req: Request, res: Response) {
  const { phoneNumberId, accessToken, verifyToken } = req.body;
  const orgId = (req as any).user?.orgId as string | undefined;
  if (!orgId) return res.status(400).json({ error: "Usuario sin organización" });

  if (!phoneNumberId?.trim()) return res.status(400).json({ error: "Phone Number ID requerido" });

  const existing = await prisma.whatsappConfig.findFirst({ where: { orgId } });

  if (existing) {
    // Un campo vacio conserva la credencial anterior; nunca devolvemos el secreto al navegador.
    const config = await prisma.whatsappConfig.update({
      where: { id: existing.id },
      data: {
        orgId,
        phoneNumberId: phoneNumberId.trim(),
        accessToken: accessToken?.trim() ? encrypt(accessToken.trim()) : existing.accessToken,
        verifyToken: verifyToken?.trim() ? encrypt(verifyToken.trim()) : existing.verifyToken,
      },
    });
    return res.json({ config: { id: config.id, phoneNumberId: config.phoneNumberId, status: config.status, configured: true } });
  }

  if (!accessToken?.trim() || !verifyToken?.trim()) {
    return res.status(400).json({ error: "Access Token y Verify Token requeridos para la primera configuracion" });
  }

  const config = await prisma.whatsappConfig.create({
    data: {
      orgId,
      phoneNumberId: phoneNumberId.trim(),
      accessToken: encrypt(accessToken.trim()),
      verifyToken: encrypt(verifyToken.trim()),
      webhookUrl: "/webhook",
    },
  });
  res.status(201).json({ config: { id: config.id, phoneNumberId: config.phoneNumberId, status: config.status, configured: true } });
}

export async function getUnansweredChats(req: Request, res: Response) {
  const orgId = (req as any).user?.orgId as string | undefined;
  const hoursBack = Math.min(48, Math.max(1, Math.round(Number(req.query.hours) || 18)));
  try {
    const items = await listMissedUnansweredConversations(orgId, hoursBack);
    const status = getMissedRecoveryStatus(orgId);
    res.json({
      count: items.length,
      hoursBack,
      status,
      items: items.slice(0, 20).map(({ conversation: _c, combinedText: _t, ...rest }) => rest),
    });
  } catch (err: any) {
    console.error("getUnansweredChats error:", err?.message || err);
    res.status(500).json({ error: "No se pudieron listar los chats pendientes" });
  }
}

export async function recoverUnansweredChats(req: Request, res: Response) {
  const orgId = (req as any).user?.orgId as string | undefined;
  const hoursBack = Math.min(48, Math.max(1, Math.round(Number(req.body?.hours) || 18)));
  try {
    const result = await startMissedConversationsRecovery(orgId, hoursBack);
    if (!result.ok) {
      return res.status(400).json({ error: result.error, status: result.status });
    }
    res.json(result);
  } catch (err: any) {
    console.error("recoverUnansweredChats error:", err?.message || err);
    res.status(500).json({ error: "No se pudo iniciar la recuperación de chats" });
  }
}
