import crypto from "crypto";
import prisma from "../lib/prisma";
import { decrypt, encrypt, isEncrypted } from "./crypto.service";
import {
  discoverAllMetaPhoneNumbers,
  discoverWabaId,
  getOrCreateWabaDataset,
  getPhoneNumberDetails,
  isLikelyTestPhone,
  subscribeWabaWebhook,
} from "./meta-oauth.service";

export type WhatsappProfileEnv = "production" | "sandbox";

export interface StoredWhatsappProfile {
  id: string;
  label: string;
  environment: WhatsappProfileEnv;
  phoneNumberId: string;
  accessToken: string;
  verifyToken: string;
  webhookUrl: string;
  isOnBizApp: boolean;
  platformType: string | null;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  wabaId: string | null;
  metaDatasetId: string | null;
  metaAccessToken: string | null;
  metaTestEventCode: string | null;
  updatedAt: string;
}

export interface PublicWhatsappProfile {
  id: string;
  label: string;
  environment: WhatsappProfileEnv;
  phoneNumberId: string;
  displayPhoneNumber: string | null;
  verifiedName: string | null;
  qualityRating: string | null;
  wabaId: string | null;
  isOnBizApp: boolean;
  coexistence: boolean;
  hasMetaCapi: boolean;
  isActive: boolean;
  updatedAt: string;
}

const SETTING_PREFIX = "whatsapp_profiles_";

function profilesKey(orgId: string): string {
  return `${SETTING_PREFIX}${orgId || "default"}`;
}

function ensureEncrypted(value: string | null | undefined): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return isEncrypted(trimmed) ? trimmed : encrypt(trimmed);
}

export function toPublicWhatsappProfile(
  profile: StoredWhatsappProfile,
  activePhoneNumberId?: string | null,
): PublicWhatsappProfile {
  return {
    id: profile.id,
    label: profile.label,
    environment: profile.environment,
    phoneNumberId: profile.phoneNumberId,
    displayPhoneNumber: profile.displayPhoneNumber ?? null,
    verifiedName: profile.verifiedName ?? null,
    qualityRating: profile.qualityRating ?? null,
    wabaId: profile.wabaId ?? null,
    isOnBizApp: Boolean(profile.isOnBizApp),
    coexistence: Boolean(profile.isOnBizApp && profile.platformType === "CLOUD_API"),
    hasMetaCapi: Boolean(profile.metaDatasetId && (profile.wabaId || profile.metaAccessToken)),
    isActive: Boolean(activePhoneNumberId && profile.phoneNumberId === activePhoneNumberId),
    updatedAt: profile.updatedAt,
  };
}

export function upsertProfileInList(
  profiles: StoredWhatsappProfile[],
  incoming: StoredWhatsappProfile,
): StoredWhatsappProfile[] {
  const existing = profiles.find((p) => p.phoneNumberId === incoming.phoneNumberId);
  const merged: StoredWhatsappProfile = existing
    ? { ...incoming, id: existing.id }
    : incoming;

  const rest = profiles.filter((p) => p.phoneNumberId !== incoming.phoneNumberId);
  return [...rest, merged].sort((a, b) => {
    if (a.environment !== b.environment) {
      return a.environment === "production" ? -1 : 1;
    }
    return a.label.localeCompare(b.label, "es");
  });
}

async function readProfiles(orgId: string): Promise<StoredWhatsappProfile[]> {
  const row = await prisma.setting.findUnique({ where: { key: profilesKey(orgId) } });
  if (!row?.value) return [];
  try {
    const parsed = JSON.parse(row.value);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function writeProfiles(orgId: string, profiles: StoredWhatsappProfile[]): Promise<void> {
  await prisma.setting.upsert({
    where: { key: profilesKey(orgId) },
    create: { key: profilesKey(orgId), value: JSON.stringify(profiles) },
    update: { value: JSON.stringify(profiles) },
  });
}

async function findActiveWhatsappConfig(orgId: string) {
  return (
    (orgId ? await prisma.whatsappConfig.findFirst({ where: { orgId } }) : null) ||
    (await prisma.whatsappConfig.findFirst())
  );
}

export async function listWhatsappProfiles(orgId: string) {
  const [stored, activeConfig] = await Promise.all([
    readProfiles(orgId),
    findActiveWhatsappConfig(orgId),
  ]);
  const currentPhoneNumberId = activeConfig?.phoneNumberId || null;
  const profiles = stored.map((p) => toPublicWhatsappProfile(p, currentPhoneNumberId));
  const activeProfile = profiles.find((p) => p.isActive) || null;
  return { profiles, activeProfile, currentPhoneNumberId };
}

export async function saveCurrentWhatsappAsProfile(
  orgId: string,
  input: { label?: string; environment?: WhatsappProfileEnv },
) {
  const activeConfig = await findActiveWhatsappConfig(orgId);
  if (!activeConfig) {
    throw new Error("No hay ningun numero de WhatsApp conectado actualmente para guardar.");
  }

  const environment: WhatsappProfileEnv = input.environment === "production" ? "production" : "sandbox";
  const label =
    (input.label || "").trim() ||
    (environment === "production" ? "Produccion" : "Pruebas");

  const stored = await readProfiles(orgId);
  const profile: StoredWhatsappProfile = {
    id: crypto.randomUUID(),
    label,
    environment,
    phoneNumberId: activeConfig.phoneNumberId,
    accessToken: ensureEncrypted(activeConfig.accessToken) || activeConfig.accessToken,
    verifyToken: ensureEncrypted(activeConfig.verifyToken) || activeConfig.verifyToken,
    webhookUrl: activeConfig.webhookUrl || "/webhook",
    isOnBizApp: activeConfig.isOnBizApp,
    platformType: activeConfig.platformType ?? null,
    displayPhoneNumber: activeConfig.displayPhoneNumber ?? null,
    verifiedName: activeConfig.verifiedName ?? null,
    qualityRating: activeConfig.qualityRating ?? null,
    wabaId: activeConfig.wabaId ?? null,
    metaDatasetId: activeConfig.metaDatasetId ?? null,
    metaAccessToken: ensureEncrypted(activeConfig.metaAccessToken),
    metaTestEventCode: activeConfig.metaTestEventCode ?? null,
    updatedAt: new Date().toISOString(),
  };

  const next = upsertProfileInList(stored, profile);
  await writeProfiles(orgId, next);
  return listWhatsappProfiles(orgId);
}

export async function activateWhatsappProfile(orgId: string, profileId: string) {
  const stored = await readProfiles(orgId);
  const target = stored.find((p) => p.id === profileId);
  if (!target) {
    throw new Error("Perfil de WhatsApp no encontrado.");
  }

  const activeConfig = await findActiveWhatsappConfig(orgId);
  let nextStored = stored;

  // Respalda cambios recientes (CAPI, rating, verifiedName, token) en el perfil activo anterior si existe
  if (activeConfig) {
    const activeSaved = stored.find((p) => p.phoneNumberId === activeConfig.phoneNumberId);
    if (activeSaved && activeSaved.id !== target.id) {
      nextStored = upsertProfileInList(stored, {
        ...activeSaved,
        accessToken: ensureEncrypted(activeConfig.accessToken) || activeConfig.accessToken,
        verifyToken: ensureEncrypted(activeConfig.verifyToken) || activeConfig.verifyToken,
        webhookUrl: activeConfig.webhookUrl || activeSaved.webhookUrl || "/webhook",
        isOnBizApp: activeConfig.isOnBizApp,
        platformType: activeConfig.platformType ?? null,
        displayPhoneNumber: activeConfig.displayPhoneNumber ?? activeSaved.displayPhoneNumber,
        verifiedName: activeConfig.verifiedName ?? activeSaved.verifiedName,
        qualityRating: activeConfig.qualityRating ?? activeSaved.qualityRating,
        wabaId: activeConfig.wabaId ?? activeSaved.wabaId,
        metaDatasetId: activeConfig.metaDatasetId ?? activeSaved.metaDatasetId,
        metaAccessToken: ensureEncrypted(activeConfig.metaAccessToken) ?? activeSaved.metaAccessToken,
        metaTestEventCode: activeConfig.metaTestEventCode ?? activeSaved.metaTestEventCode,
        updatedAt: new Date().toISOString(),
      });
      await writeProfiles(orgId, nextStored);
    }
  }

  const configData = {
    orgId,
    phoneNumberId: target.phoneNumberId,
    accessToken: ensureEncrypted(target.accessToken) || target.accessToken,
    verifyToken: ensureEncrypted(target.verifyToken) || target.verifyToken,
    webhookUrl: target.webhookUrl || "/webhook",
    status: "online",
    lastPing: new Date(),
    isOnBizApp: target.isOnBizApp,
    platformType: target.platformType,
    displayPhoneNumber: target.displayPhoneNumber,
    verifiedName: target.verifiedName,
    qualityRating: target.qualityRating,
    wabaId: target.wabaId,
    metaDatasetId: target.metaDatasetId,
    metaAccessToken: ensureEncrypted(target.metaAccessToken),
    metaTestEventCode: target.metaTestEventCode,
  };

  if (activeConfig) {
    await prisma.whatsappConfig.update({ where: { id: activeConfig.id }, data: configData });
  } else {
    await prisma.whatsappConfig.create({ data: configData });
  }

  const listResult = await listWhatsappProfiles(orgId);
  const activated = listResult.profiles.find((p) => p.id === target.id) || toPublicWhatsappProfile(target, target.phoneNumberId);
  return { activated, ...listResult };
}

export async function deleteWhatsappProfile(orgId: string, profileId: string) {
  const stored = await readProfiles(orgId);
  const next = stored.filter((p) => p.id !== profileId);
  await writeProfiles(orgId, next);
  return listWhatsappProfiles(orgId);
}

function buildStoredFromConfig(
  activeConfig: any,
  label: string,
  environment: WhatsappProfileEnv,
  existingId?: string,
): StoredWhatsappProfile {
  return {
    id: existingId || crypto.randomUUID(),
    label,
    environment,
    phoneNumberId: activeConfig.phoneNumberId,
    accessToken: ensureEncrypted(activeConfig.accessToken) || activeConfig.accessToken,
    verifyToken: ensureEncrypted(activeConfig.verifyToken) || activeConfig.verifyToken,
    webhookUrl: activeConfig.webhookUrl || "/webhook",
    isOnBizApp: Boolean(activeConfig.isOnBizApp),
    platformType: activeConfig.platformType ?? null,
    displayPhoneNumber: activeConfig.displayPhoneNumber ?? null,
    verifiedName: activeConfig.verifiedName ?? null,
    qualityRating: activeConfig.qualityRating ?? null,
    wabaId: activeConfig.wabaId ?? null,
    metaDatasetId: activeConfig.metaDatasetId ?? null,
    metaAccessToken: ensureEncrypted(activeConfig.metaAccessToken),
    metaTestEventCode: activeConfig.metaTestEventCode ?? null,
    updatedAt: new Date().toISOString(),
  };
}

/** Lista todos los números accesibles en Meta para el token activo o uno nuevo, indicando cuál está activo/guardado. */
export async function discoverNumbersForProfiles(orgId: string, overrideAccessToken?: string) {
  const [stored, activeConfig] = await Promise.all([
    readProfiles(orgId),
    findActiveWhatsappConfig(orgId),
  ]);

  const customToken = typeof overrideAccessToken === "string" ? overrideAccessToken.trim() : "";
  const token =
    customToken ||
    (activeConfig?.accessToken
      ? isEncrypted(activeConfig.accessToken)
        ? decrypt(activeConfig.accessToken)
        : activeConfig.accessToken
      : "");

  if (!token) {
    throw new Error("No hay ningún Access Token conectado ni ingresado para buscar números en Meta.");
  }

  const knownWabaIds = [
    activeConfig?.wabaId,
    ...stored.map((p) => p.wabaId),
  ].filter((id): id is string => Boolean(id && id.trim()));

  const discovered = await discoverAllMetaPhoneNumbers(token, knownWabaIds);
  const numbers = discovered.map((item) => ({
    ...item,
    isActive: Boolean(activeConfig?.phoneNumberId && item.phoneNumberId === activeConfig.phoneNumberId),
    savedProfileId: stored.find((p) => p.phoneNumberId === item.phoneNumberId)?.id || null,
  }));

  return { numbers, usedCustomToken: Boolean(customToken) };
}

/** Conecta un número descubierto en Meta, respaldando antes el número actual y autodetectando WABA/Dataset/Webhook. */
export async function connectDiscoveredWhatsappNumber(
  orgId: string,
  input: {
    phoneNumberId: string;
    wabaId?: string;
    accessToken?: string;
    label?: string;
    environment?: WhatsappProfileEnv;
  },
) {
  const phoneNumberId = String(input.phoneNumberId || "").trim();
  if (!phoneNumberId) {
    throw new Error("phoneNumberId requerido");
  }

  const [stored, activeConfig] = await Promise.all([
    readProfiles(orgId),
    findActiveWhatsappConfig(orgId),
  ]);

  const customToken = typeof input.accessToken === "string" ? input.accessToken.trim() : "";
  const token =
    customToken ||
    (activeConfig?.accessToken
      ? isEncrypted(activeConfig.accessToken)
        ? decrypt(activeConfig.accessToken)
        : activeConfig.accessToken
      : "");

  if (!token) {
    throw new Error("No hay un Access Token disponible para conectar este número.");
  }

  let details;
  try {
    details = await getPhoneNumberDetails(phoneNumberId, token);
  } catch (err: any) {
    const detail =
      err?.response?.data?.error?.error_user_msg ||
      err?.response?.data?.error?.message ||
      err?.message ||
      "No se pudo verificar el número en Meta";
    throw new Error(detail);
  }

  let wabaId = typeof input.wabaId === "string" ? input.wabaId.trim() : "";
  if (!wabaId) {
    const discoveredWaba = await discoverWabaId(token, phoneNumberId).catch(() => null);
    wabaId = discoveredWaba?.wabaId || activeConfig?.wabaId || "";
  }

  // Respaldar automáticamente el número previo si no estaba guardado como perfil
  let nextStored = stored;
  if (activeConfig && activeConfig.phoneNumberId !== phoneNumberId) {
    const alreadySaved = stored.find((p) => p.phoneNumberId === activeConfig.phoneNumberId);
    if (!alreadySaved) {
      const prevEnv: WhatsappProfileEnv = isLikelyTestPhone(
        activeConfig.displayPhoneNumber,
        activeConfig.verifiedName,
      )
        ? "sandbox"
        : "production";
      const prevLabel = prevEnv === "sandbox" ? "Pruebas" : activeConfig.verifiedName || "Produccion";
      nextStored = upsertProfileInList(nextStored, buildStoredFromConfig(activeConfig, prevLabel, prevEnv));
    }
  }

  let webhookSubscribed = false;
  if (wabaId) {
    try {
      webhookSubscribed = await subscribeWabaWebhook(wabaId, token);
    } catch {}
  }

  let metaDatasetId: string | null = null;
  if (wabaId) {
    try {
      const ds = await getOrCreateWabaDataset(wabaId, token, true);
      metaDatasetId = ds.datasetId;
    } catch {}
  }

  const verifyTokenRaw = activeConfig?.verifyToken
    ? activeConfig.verifyToken
    : encrypt(`wpp-${crypto.randomBytes(6).toString("hex")}`);
  const webhookUrl = activeConfig?.webhookUrl || "/webhook";
  const encryptedToken = encrypt(token);

  const configData = {
    orgId,
    phoneNumberId: details.id,
    accessToken: encryptedToken,
    verifyToken: ensureEncrypted(verifyTokenRaw) || verifyTokenRaw,
    webhookUrl,
    status: "online",
    lastPing: new Date(),
    isOnBizApp: Boolean(details.isOnBizApp),
    platformType: details.platformType ?? null,
    displayPhoneNumber: details.displayPhoneNumber ?? null,
    verifiedName: details.verifiedName ?? null,
    qualityRating: details.qualityRating ?? null,
    wabaId: wabaId || null,
    metaDatasetId,
  };

  const savedConfig = activeConfig
    ? await prisma.whatsappConfig.update({ where: { id: activeConfig.id }, data: configData })
    : await prisma.whatsappConfig.create({ data: configData });

  const inferredEnv: WhatsappProfileEnv =
    input.environment ||
    (isLikelyTestPhone(details.displayPhoneNumber, details.verifiedName) ? "sandbox" : "production");
  const label =
    (input.label || "").trim() ||
    (inferredEnv === "production" ? details.verifiedName || "Produccion" : "Pruebas");

  nextStored = upsertProfileInList(
    nextStored,
    buildStoredFromConfig(savedConfig, label, inferredEnv),
  );
  await writeProfiles(orgId, nextStored);

  const listResult = await listWhatsappProfiles(orgId);
  const connected = listResult.profiles.find((p) => p.phoneNumberId === details.id) || null;
  return { connected, webhookSubscribed, metaDatasetId, ...listResult };
}
