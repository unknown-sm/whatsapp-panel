import { Request, Response } from "express";
import * as metaOAuth from "../services/meta-oauth.service";
import * as metaConversions from "../services/meta-conversions.service";
import * as whatsappProfiles from "../services/whatsapp-profile.service";
import prisma from "../lib/prisma";
import { decrypt, encrypt, isEncrypted } from "../services/crypto.service";

/* ── Step 1: Intercambiar code por token (preview) ──────── */

export async function exchangeCode(req: Request, res: Response) {
  try {
    const { code, redirectUri } = req.body;
    if (!code) return res.status(400).json({ error: "code requerido" });

    const result = await metaOAuth.exchangeCodeForToken({ code, redirectUri });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── Step 2: Listar WABAs disponibles (preview) ─────────── */

export async function listWABAs(req: Request, res: Response) {
  try {
    const { accessToken } = req.body;
    if (!accessToken) return res.status(400).json({ error: "accessToken requerido" });
    const wabas = await metaOAuth.getWABAs(accessToken);
    res.json({ wabas });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── Step 3: Listar phone numbers de una WABA (preview) ──── */

export async function listPhoneNumbers(req: Request, res: Response) {
  try {
    const { accessToken, wabaId } = req.body;
    if (!accessToken || !wabaId) return res.status(400).json({ error: "accessToken y wabaId requeridos" });
    const phones = await metaOAuth.getPhoneNumbers(wabaId, accessToken);
    res.json({ phones });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── FULL: Embedded Signup (todo el flujo en un solo call) ─ */

export async function completeSignup(req: Request, res: Response) {
  try {
    const { code, accessToken, wabaId, phoneNumberId, verifyToken } = req.body;
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organización" });
    if (!code && !accessToken) return res.status(400).json({ error: "code o accessToken requerido" });

    const result = await metaOAuth.completeEmbeddedSignup({
      code,
      accessToken,
      wabaId,
      phoneNumberId,
      verifyToken,
      orgId,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── Get current config (sanitizado) ──────────────────── */

export async function getCurrentConfig(req: Request, res: Response) {
  try {
    const config = await prisma.whatsappConfig.findFirst();
    if (!config) return res.json({ configured: false });

    // Don't expose encrypted tokens
    res.json({
      configured: true,
      id: config.id,
      phoneNumberId: config.phoneNumberId,
      status: config.status,
      lastPing: config.lastPing,
      webhookUrl: config.webhookUrl,
      displayPhoneNumber: config.displayPhoneNumber ?? null,
      verifiedName: config.verifiedName ?? null,
      qualityRating: config.qualityRating ?? null,
      coexistence: !!(config.isOnBizApp && config.platformType === "CLOUD_API"),
      isOnBizApp: config.isOnBizApp ?? false,
      platformType: config.platformType ?? null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── Disconnect (conservar credenciales cifradas para reconectar) ── */

export async function disconnect(req: Request, res: Response) {
  try {
    const config = await prisma.whatsappConfig.findFirst();
    if (!config) return res.json({ success: true, message: "Sin config" });
    await prisma.whatsappConfig.update({ where: { id: config.id }, data: { status: "offline" } });
    res.json({ success: true, message: "Desconectado. La configuracion se conservo para reconectar." });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}
/* ── Signup config pública para el FB SDK (appId + configId) ── */

export async function signupConfig(req: Request, res: Response) {
  const appId = process.env.META_APP_ID;
  const configId = process.env.META_CONFIG_ID;
  if (!appId || !configId) {
    return res.json({
      available: false,
      message: "META_APP_ID y/o META_CONFIG_ID no configuradas; usar el pegado manual del code.",
    });
  }
  res.json({ available: true, appId, configId });
}

async function findWhatsappConfigForOrg(orgId?: string) {
  return (
    (orgId ? await prisma.whatsappConfig.findFirst({ where: { orgId } }) : null) ||
    (await prisma.whatsappConfig.findFirst())
  );
}

/* ── Meta Conversions API (WhatsApp CTWA): leer config sanitizada ── */

export async function getMetaCapiConfig(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    const [config, creds] = await Promise.all([
      findWhatsappConfigForOrg(orgId),
      metaConversions.resolveMetaCapiCredentials(orgId),
    ]);

    res.json({
      configured: Boolean(creds.datasetId && creds.accessToken),
      source: creds.source,
      wabaId: creds.wabaId || "",
      datasetId: creds.datasetId || "",
      testEventCode: creds.testEventCode || "",
      hasCustomToken: Boolean(config?.metaAccessToken),
      usesWhatsappToken: Boolean(config?.metaDatasetId && !config?.metaAccessToken && config?.accessToken),
      whatsappConfigured: Boolean(config?.accessToken),
      fbLoginAvailable: Boolean(process.env.META_APP_ID),
      appId: process.env.META_APP_ID || null,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
}

/* ── Meta CAPI: autodetectar WABA + Dataset en 1 clic ── */

export async function connectMetaCapi(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    const { accessToken: incomingToken, wabaId: requestedWabaId, autoCreateDataset } = req.body || {};

    const config = await findWhatsappConfigForOrg(orgId);
    if (!config) {
      return res.status(400).json({ error: "Primero conecta un numero de WhatsApp en esta seccion." });
    }

    let token = "";
    const trimmedIncoming = typeof incomingToken === "string" ? incomingToken.trim() : "";
    if (trimmedIncoming) {
      token = await metaOAuth.exchangeForLongLivedToken(trimmedIncoming);
    } else if (config.accessToken) {
      token = isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken;
    }

    if (!token) {
      return res.status(400).json({ error: "No hay un Access Token disponible. Guarda tu token de WhatsApp o conecta con Meta." });
    }

    let wabaId = typeof requestedWabaId === "string" ? requestedWabaId.trim() : "";
    if (!wabaId) {
      const discovered = await metaOAuth.discoverWabaId(token, config.phoneNumberId);
      wabaId = discovered?.wabaId || config.wabaId || "";
    }

    if (!wabaId) {
      return res.status(400).json({
        error: "No se pudo detectar automaticamente el WABA ID con este token. Pega tu WABA ID en Opciones avanzadas o inicia sesion con Meta.",
      });
    }

    const ds = await metaOAuth.getOrCreateWabaDataset(wabaId, token, autoCreateDataset !== false);

    await prisma.whatsappConfig.update({
      where: { id: config.id },
      data: {
        wabaId,
        metaDatasetId: ds.datasetId,
        ...(trimmedIncoming ? { metaAccessToken: encrypt(token) } : {}),
      },
    });

    res.json({
      success: true,
      wabaId,
      datasetId: ds.datasetId,
      datasetName: ds.name || null,
      created: ds.created,
      usedWhatsappToken: !trimmedIncoming,
    });
  } catch (err: any) {
    const detail = err?.response?.data?.error?.message || err?.message || "No se pudo conectar Meta Conversiones API";
    res.status(400).json({ error: detail });
  }
}

/* ── Meta CAPI: edicion manual / test_event_code ── */

export async function updateMetaCapiConfig(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    const config = await findWhatsappConfigForOrg(orgId);
    if (!config) {
      return res.status(400).json({ error: "Primero conecta un numero de WhatsApp en esta seccion." });
    }

    const { wabaId, datasetId, testEventCode, accessToken } = req.body || {};
    const updateData: any = {};
    if (wabaId !== undefined) updateData.wabaId = String(wabaId || "").trim() || null;
    if (datasetId !== undefined) updateData.metaDatasetId = String(datasetId || "").trim() || null;
    if (testEventCode !== undefined) updateData.metaTestEventCode = String(testEventCode || "").trim() || null;
    if (accessToken !== undefined) {
      const cleanToken = String(accessToken || "").trim();
      updateData.metaAccessToken = cleanToken ? encrypt(cleanToken) : null;
    }

    await prisma.whatsappConfig.update({ where: { id: config.id }, data: updateData });
    res.json({ success: true });
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

/* ── Meta CAPI: probar que el Dataset responde con el token activo ── */

export async function testMetaCapi(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    const creds = await metaConversions.resolveMetaCapiCredentials(orgId);
    if (!creds.datasetId || !creds.accessToken || !creds.wabaId) {
      return res.status(400).json({
        error: "Falta configurar WABA ID, Dataset ID o Access Token de Meta Conversiones API.",
      });
    }
    const result = await metaOAuth.verifyMetaDataset(creds.wabaId, creds.datasetId, creds.accessToken);
    res.json(result);
  } catch (err: any) {
    const detail = err?.response?.data?.error?.message || err?.message || "No se pudo verificar el Dataset de Meta";
    res.status(400).json({ error: detail });
  }
}

/* ── Perfiles de WhatsApp (Produccion / Pruebas en 1 clic) ── */

export async function listWhatsappProfiles(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const data = await whatsappProfiles.listWhatsappProfiles(orgId);
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function saveCurrentWhatsappProfile(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const { label, environment } = req.body || {};
    const data = await whatsappProfiles.saveCurrentWhatsappAsProfile(orgId, {
      label,
      environment,
    });
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function activateWhatsappProfile(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const data = await whatsappProfiles.activateWhatsappProfile(orgId, req.params.profileId);
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function deleteWhatsappProfile(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const data = await whatsappProfiles.deleteWhatsappProfile(orgId, req.params.profileId);
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function discoverWhatsappNumbers(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const data = await whatsappProfiles.discoverNumbersForProfiles(orgId, req.body?.accessToken);
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}

export async function connectDiscoveredWhatsappNumber(req: Request, res: Response) {
  try {
    const orgId = (req as any).user?.orgId as string | undefined;
    if (!orgId) return res.status(400).json({ error: "Usuario sin organizacion" });
    const { phoneNumberId, wabaId, accessToken, label, environment } = req.body || {};
    if (!phoneNumberId) {
      return res.status(400).json({ error: "phoneNumberId requerido" });
    }
    const data = await whatsappProfiles.connectDiscoveredWhatsappNumber(orgId, {
      phoneNumberId,
      wabaId,
      accessToken,
      label,
      environment,
    });
    res.json(data);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
}
