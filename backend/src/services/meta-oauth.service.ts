import axios from "axios";
import prisma from "../lib/prisma";
import { encrypt } from "./crypto.service";

/* ── Meta Embedded Signup OAuth flow ─────────────────── */

const META_GRAPH_URL = "https://graph.facebook.com/v21.0";
const META_OAUTH_URL = "https://graph.facebook.com/v21.0/oauth/access_token";
const META_CAPI_GRAPH_URL = "https://graph.facebook.com/v22.0";

export async function exchangeForLongLivedToken(shortLivedToken: string): Promise<string> {
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!appId || !appSecret || !shortLivedToken) return shortLivedToken;
  try {
    const res = await axios.get(`${META_CAPI_GRAPH_URL}/oauth/access_token`, {
      params: {
        grant_type: "fb_exchange_token",
        client_id: appId,
        client_secret: appSecret,
        fb_exchange_token: shortLivedToken,
      },
      timeout: 10000,
    });
    return res.data?.access_token || shortLivedToken;
  } catch {
    return shortLivedToken;
  }
}

export function extractWabaIdFromWebhookPayload(payload: any): string | null {
  const raw = payload?.entry?.[0]?.id;
  if (typeof raw === "string" && raw.trim()) return raw.trim();
  if (typeof raw === "number") return String(raw);
  return null;
}

export function extractWabaIdsFromDebugToken(debugData: any): string[] {
  const scopes = debugData?.data?.granular_scopes || debugData?.granular_scopes || [];
  if (!Array.isArray(scopes)) return [];
  const ids = new Set<string>();
  for (const s of scopes) {
    if (
      (s?.scope === "whatsapp_business_management" || s?.scope === "whatsapp_business_messaging") &&
      Array.isArray(s?.target_ids)
    ) {
      for (const tid of s.target_ids) {
        if (typeof tid === "string" && tid.trim()) ids.add(tid.trim());
      }
    }
  }
  return [...ids];
}

export async function discoverWabaId(
  accessToken: string,
  phoneNumberId?: string | null,
): Promise<{ wabaId: string; wabaName?: string; wabas: Array<{ id: string; name?: string }> } | null> {
  // Strategy A: /me/businesses -> owned_whatsapp_business_accounts
  try {
    const res = await axios.get(`${META_CAPI_GRAPH_URL}/me/businesses`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: { fields: "id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number}}" },
      timeout: 10000,
    });
    const businesses = res.data?.data || [];
    const wabas: Array<{ id: string; name?: string; phones?: any[] }> = [];
    for (const b of businesses) {
      const owned = b.owned_whatsapp_business_accounts?.data || [];
      for (const w of owned) {
        wabas.push({ id: String(w.id), name: w.name, phones: w.phone_numbers?.data || [] });
      }
    }
    if (wabas.length > 0) {
      const matched =
        (phoneNumberId && wabas.find((w) => w.phones?.some((p: any) => String(p.id) === String(phoneNumberId)))) ||
        wabas[0];
      return {
        wabaId: matched.id,
        wabaName: matched.name,
        wabas: wabas.map(({ id, name }) => ({ id, name })),
      };
    }
  } catch {}

  // Strategy B: /debug_token granular_scopes (System User tokens)
  try {
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;
    const appAccessToken = appId && appSecret ? `${appId}|${appSecret}` : accessToken;
    const res = await axios.get(`${META_CAPI_GRAPH_URL}/debug_token`, {
      params: { input_token: accessToken, access_token: appAccessToken },
      timeout: 10000,
    });
    const ids = extractWabaIdsFromDebugToken(res.data);
    if (ids.length > 0) {
      let chosenId = ids[0];
      if (phoneNumberId && ids.length > 1) {
        for (const id of ids) {
          try {
            const phones = await getPhoneNumbers(id, accessToken);
            if (phones.some((p) => String(p.id) === String(phoneNumberId))) {
              chosenId = id;
              break;
            }
          } catch {}
        }
      }
      return {
        wabaId: chosenId,
        wabas: ids.map((id) => ({ id })),
      };
    }
  } catch {}

  // Strategy C1: Stored WebhookEvent payloads (Meta sends entry[0].id = WABA ID on every message)
  try {
    let events = await prisma.webhookEvent.findMany({
      where: phoneNumberId ? { phoneNumberId: String(phoneNumberId) } : undefined,
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { payload: true },
    });
    if (events.length === 0 && phoneNumberId) {
      events = await prisma.webhookEvent.findMany({
        orderBy: { createdAt: "desc" },
        take: 5,
        select: { payload: true },
      });
    }
    for (const ev of events) {
      const wabaFromWebhook = extractWabaIdFromWebhookPayload(ev.payload);
      if (wabaFromWebhook) {
        return { wabaId: wabaFromWebhook, wabas: [{ id: wabaFromWebhook }] };
      }
    }
  } catch {}

  // Strategy C2: DB AdAttribution or env fallback
  const attr = await prisma.adAttribution.findFirst({
    where: { wabaId: { not: null } },
    orderBy: { createdAt: "desc" },
    select: { wabaId: true },
  });
  const fallbackId = (attr?.wabaId || process.env.META_WABA_ID || "").trim();
  if (fallbackId) {
    return { wabaId: fallbackId, wabas: [{ id: fallbackId }] };
  }
  return null;
}

export async function getOrCreateWabaDataset(
  wabaId: string,
  accessToken: string,
  autoCreate = true,
): Promise<{ datasetId: string; name?: string; created: boolean }> {
  const getRes = await axios.get(`${META_CAPI_GRAPH_URL}/${wabaId}/dataset`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    timeout: 10000,
  });
  const existing = getRes.data?.data?.[0];
  if (existing?.id) {
    return { datasetId: String(existing.id), name: existing.name, created: false };
  }

  if (!autoCreate) {
    throw new Error("Esta cuenta WABA todavía no tiene un Dataset vinculado en Meta.");
  }

  const postRes = await axios.post(
    `${META_CAPI_GRAPH_URL}/${wabaId}/dataset`,
    {},
    { headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" }, timeout: 10000 },
  );
  const createdId = postRes.data?.id || postRes.data?.data?.[0]?.id;
  if (!createdId) {
    throw new Error("Meta no devolvió un Dataset ID al intentar crearlo para esta WABA.");
  }
  return { datasetId: String(createdId), name: postRes.data?.name, created: true };
}

export async function verifyMetaDataset(
  wabaId: string,
  datasetId: string,
  accessToken: string,
): Promise<{ ok: true; datasetId: string; datasetName?: string; wabaId: string }> {
  try {
    const res = await axios.get(`${META_CAPI_GRAPH_URL}/${wabaId}/dataset`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10000,
    });
    const list: any[] = res.data?.data || [];
    const found = list.find((d) => String(d.id) === String(datasetId));
    if (found) {
      return { ok: true, datasetId: String(found.id), datasetName: found.name, wabaId };
    }
  } catch {}

  const dsRes = await axios.get(`${META_CAPI_GRAPH_URL}/${datasetId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { fields: "id,name" },
    timeout: 10000,
  });
  return {
    ok: true,
    datasetId: String(dsRes.data?.id || datasetId),
    datasetName: dsRes.data?.name,
    wabaId,
  };
}

interface ExchangeResult {
  accessToken: string;
  expiresIn: number;
  tokenType: string;
}

interface PhoneNumber {
  id: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string;
  codeVerificationStatus: string;
  /** Coexistence: el numero tambien esta en uso con la WhatsApp Business App */
  isOnBizApp: boolean;
  /** "CLOUD_API" | "WHATSAPP_BUSINESS_APP" */
  platformType: string | null;
}

/** Campos que Meta expone para detectar Coexistence (numero en App + Cloud API a la vez). */
const PHONE_FIELDS =
  "id,display_phone_number,verified_name,quality_rating,code_verification_status,is_on_biz_app,platform_type";

function toPhoneNumber(p: any): PhoneNumber {
  return {
    id: p.id,
    displayPhoneNumber: p.display_phone_number,
    verifiedName: p.verified_name,
    qualityRating: p.quality_rating,
    codeVerificationStatus: p.code_verification_status,
    isOnBizApp: p.is_on_biz_app === true,
    platformType: p.platform_type ?? null,
  };
}

/** Devuelve la URL publica donde Meta debe enviarnos los webhooks (ej. https://crm.seiva.com.py). */
function requireWebhookBaseUrl(): string {
  const base = (process.env.WEBHOOK_BASE_URL || "").replace(/\/+$/, "");
  if (!base) {
    throw new Error(
      "WEBHOOK_BASE_URL no configurada (env var). Definila con el dominio publico del CRM, ej. https://crm.seiva.com.py"
    );
  }
  return base;
}

/* ── 1. Exchange code for access token ─────────────────── */

export async function exchangeCodeForToken(data: {
  code: string;
  appId?: string;
  appSecret?: string;
  redirectUri?: string;
}): Promise<ExchangeResult> {
  const appId = data.appId || process.env.META_APP_ID;
  const appSecret = data.appSecret || process.env.META_APP_SECRET;
  const redirectUri = data.redirectUri || process.env.META_REDIRECT_URI;

  if (!appId || !appSecret) {
    throw new Error("META_APP_ID y META_APP_SECRET no configurados (env vars)");
  }

  const params = new URLSearchParams();
  params.set("client_id", appId);
  params.set("client_secret", appSecret);
  params.set("code", data.code);
  // Meta exige que coincida con el redirect_uri usado en el paso de autorizacion.
  if (redirectUri) params.set("redirect_uri", redirectUri);

  const res = await axios.post(META_OAUTH_URL, params.toString(), {
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
  });

  if (!res.data?.access_token) {
    throw new Error("Meta no devolvió access_token: " + JSON.stringify(res.data));
  }

  return {
    accessToken: res.data.access_token,
    expiresIn: res.data.expires_in || 0,
    tokenType: res.data.token_type || "bearer",
  };
}

/* ── 2. Get WABA (WhatsApp Business Account) IDs ──────── */

export async function getWABAs(accessToken: string) {
  const res = await axios.get(`${META_GRAPH_URL}/me/businesses`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { fields: "id,name,owned_whatsapp_business_accounts" },
  });

  // /me/businesses devuelve NEGOCIOS, y las WABAs cuelgan de cada uno en
  // owned_whatsapp_business_accounts. Aplanamos para que wabaId sea el ID
  // real de la WhatsApp Business Account (no el del negocio).
  const businesses = res.data.data || [];
  const wabas: any[] = [];
  for (const b of businesses) {
    const owned = b.owned_whatsapp_business_accounts?.data || [];
    for (const w of owned) wabas.push({ ...w, businessId: b.id, businessName: b.name });
  }
  // Fallback: si no hay WABAs anidadas, devolver los negocios (comportamiento viejo)
  return wabas.length > 0 ? wabas : businesses;
}

export async function getWABA(wabaId: string, accessToken: string) {
  const res = await axios.get(`${META_GRAPH_URL}/${wabaId}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { fields: `id,name,phone_numbers{ ${PHONE_FIELDS} }` },
  });
  return res.data;
}

/* ── 3. List phone numbers for a WABA ─────────────────── */

export async function getPhoneNumbers(wabaId: string, accessToken: string): Promise<PhoneNumber[]> {
  const res = await axios.get(`${META_GRAPH_URL}/${wabaId}/phone_numbers`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    params: { fields: PHONE_FIELDS },
  });
  return (res.data.data || []).map(toPhoneNumber);
}

/* ── 3b. Detalle de un numero (incluye Coexistence) ─────── */

export interface PhoneNumberDetails extends PhoneNumber {
  coexistence: boolean;
}

/**
 * Lee el estado de Coexistence de un numero.
 * is_on_biz_app=true + platform_type=CLOUD_API => el numero corre a la vez en la
 * WhatsApp Business App (celular) y en Cloud API (este CRM).
 *
 * Los campos is_on_biz_app/platform_type no existen en todas las versiones de la
 * Graph API, asi que si la peticion falla reintentamos sin ellos: detectar
 * Coexistence es "nice to have" y nunca debe romper la conexion.
 */
export async function getPhoneNumberDetails(
  phoneNumberId: string,
  accessToken: string
): Promise<PhoneNumberDetails> {
  const headers = { Authorization: `Bearer ${accessToken}` };
  let data: any;
  try {
    const res = await axios.get(`${META_GRAPH_URL}/${phoneNumberId}`, {
      headers,
      params: { fields: PHONE_FIELDS },
    });
    data = res.data;
  } catch {
    const res = await axios.get(`${META_GRAPH_URL}/${phoneNumberId}`, {
      headers,
      params: {
        fields: "id,display_phone_number,verified_name,quality_rating,code_verification_status",
      },
    });
    data = res.data;
  }
  const base = toPhoneNumber(data);
  return { ...base, coexistence: base.isOnBizApp && base.platformType === "CLOUD_API" };
}

/* ── 4. Subscribe webhook to a phone number ────────────── */

export async function subscribeWebhook(phoneNumberId: string, accessToken: string, callbackUrl: string, verifyToken: string) {
  const res = await axios.post(
    `${META_GRAPH_URL}/${phoneNumberId}/subscribed_apps`,
    {
      webhook_url: callbackUrl,
      verify_token: verifyToken,
    },
    { headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" } }
  );
  return res.data;
}

/* ── 5. Full Embedded Signup flow ─────────────────────── */

export async function completeEmbeddedSignup(data: {
  code?: string;
  /** Reutiliza un access token ya canjeado (fase 2 del flujo con selector de numero). */
  accessToken?: string;
  wabaId?: string;
  phoneNumberId?: string;
  verifyToken?: string;
  orgId?: string;
}) {
  // 1. Resolve token. El `code` de OAuth solo puede canjearse UNA vez, asi que el
  //    flujo con selector de numero lo canjea primero (POST /exchange) y aca se
  //    reutiliza el accessToken.
  let accessToken = data.accessToken;
  if (!accessToken) {
    if (!data.code) throw new Error("code o accessToken requerido");
    accessToken = (await exchangeCodeForToken({ code: data.code })).accessToken;
  }

  // 2. List available WABAs
  const wabas = await getWABAs(accessToken);
  if (wabas.length === 0) {
    throw new Error("No se encontraron WhatsApp Business Accounts asociados a este usuario");
  }

  // 3. Pick WABA (use provided or first)
  const waba = data.wabaId ? wabas.find((w: any) => w.id === data.wabaId) : wabas[0];
  if (!waba) throw new Error("WABA no encontrada");

  // 4. List phone numbers
  const phoneNumbers = await getPhoneNumbers(waba.id, accessToken);
  if (phoneNumbers.length === 0) {
    throw new Error("WABA no tiene numeros de telefono");
  }

  // 5. Pick the requested number, or the first verified one
  const phone =
    (data.phoneNumberId && phoneNumbers.find((p) => p.id === data.phoneNumberId)) ||
    phoneNumbers.find((p) => p.codeVerificationStatus === "VERIFIED") ||
    phoneNumbers[0];

  // 6. Generate verify token
  const verifyToken = data.verifyToken || `wpp-${Math.random().toString(36).slice(2, 10)}`;

  // 7. Subscribe webhook.
  //    Meta exige la URL completa publica. Ruta real: POST /webhook (ver whatsapp.routes.ts).
  //    Antes apuntaba a /webhook/incoming (404) y el fallo se tragaba con console.warn,
  //    lo que dejaba al signup "exitoso" pero sin webhooks.
  const callbackUrl = `${requireWebhookBaseUrl()}/webhook`;
  let webhookSubscribed = false;
  let webhookError: string | null = null;
  try {
    await subscribeWebhook(phone.id, accessToken, callbackUrl, verifyToken);
    webhookSubscribed = true;
  } catch (err: any) {
    // No fatal: el config se guarda igual y el usuario puede suscribir el webhook
    // a mano en Meta. Pero el error se propaga a la UI en vez de perderse.
    webhookError = err.response?.data?.error?.message || err.response?.data?.error?.error_user_msg || err.message;
    console.error("[EMBEDDED-SIGNUP] subscribeWebhook fallo:", err.response?.status, webhookError);
  }

  // 7b. Leer estado de Coexistence del numero elegido
  let details: PhoneNumberDetails | null = null;
  try {
    details = await getPhoneNumberDetails(phone.id, accessToken);
  } catch (err: any) {
    console.warn("[EMBEDDED-SIGNUP] No se pudo leer is_on_biz_app/platform_type:", err.message);
  }
  const coexistence = details?.coexistence ?? false;

  // 7c. Intentar obtener o crear el Dataset de Conversiones API de la WABA
  let metaDatasetId: string | null = null;
  try {
    const ds = await getOrCreateWabaDataset(waba.id, accessToken, true);
    metaDatasetId = ds.datasetId;
  } catch (dsErr: any) {
    console.warn("[EMBEDDED-SIGNUP] No se pudo obtener/crear Dataset CAPI:", dsErr.response?.data?.error?.message || dsErr.message);
  }

  // 8. Save config (encrypted)
  const encryptedToken = encrypt(accessToken);
  const encryptedVerify = encrypt(verifyToken);

  const existing = await prisma.whatsappConfig.findFirst({
    where: data.orgId ? { orgId: data.orgId } : {},
  });
  const configData = {
    orgId: data.orgId,
    phoneNumberId: phone.id,
    accessToken: encryptedToken,
    verifyToken: encryptedVerify,
    webhookUrl: callbackUrl,
    status: "online" as const,
    lastPing: new Date(),
    isOnBizApp: details?.isOnBizApp ?? false,
    platformType: details?.platformType ?? null,
    displayPhoneNumber: details?.displayPhoneNumber ?? phone.displayPhoneNumber ?? null,
    verifiedName: details?.verifiedName ?? phone.verifiedName ?? null,
    qualityRating: details?.qualityRating ?? phone.qualityRating ?? null,
    wabaId: waba.id,
    metaDatasetId: metaDatasetId ?? existing?.metaDatasetId ?? null,
  };
  const config = existing
    ? await prisma.whatsappConfig.update({ where: { id: existing.id }, data: configData })
    : await prisma.whatsappConfig.create({ data: configData });

  return {
    success: true,
    config: {
      id: config.id,
      phoneNumberId: phone.id,
      status: config.status,
      webhookUrl: callbackUrl,
    },
    waba: {
      id: waba.id,
      name: waba.name,
      phoneNumbers: phoneNumbers.map((p) => ({
        id: p.id,
        displayPhoneNumber: p.displayPhoneNumber,
        verifiedName: p.verifiedName,
        qualityRating: p.qualityRating,
        codeVerificationStatus: p.codeVerificationStatus,
        isOnBizApp: p.isOnBizApp,
        platformType: p.platformType,
      })),
    },
    phoneNumber: {
      id: phone.id,
      displayPhoneNumber: details?.displayPhoneNumber ?? phone.displayPhoneNumber,
      verifiedName: details?.verifiedName ?? phone.verifiedName,
      qualityRating: details?.qualityRating ?? phone.qualityRating,
    },
    coexistence,
    webhookUrl: callbackUrl,
    webhookSubscribed,
    webhookError,
  };
}

export interface DiscoveredMetaPhone {
  phoneNumberId: string;
  displayPhoneNumber: string;
  verifiedName: string;
  qualityRating: string | null;
  codeVerificationStatus: string | null;
  wabaId: string;
  wabaName: string | null;
  isOnBizApp: boolean;
  platformType: string | null;
  isTestNumber: boolean;
}

export function isLikelyTestPhone(
  displayPhoneNumber?: string | null,
  verifiedName?: string | null,
): boolean {
  const name = String(verifiedName || "").toLowerCase();
  const digits = String(displayPhoneNumber || "").replace(/\s+/g, "");
  return name.includes("test") || digits.startsWith("+1555");
}

/** Suscribe la app al WABA para recibir webhooks de ese numero. */
export async function subscribeWabaWebhook(wabaId: string, accessToken: string): Promise<boolean> {
  await axios.post(
    `${META_GRAPH_URL}/${wabaId}/subscribed_apps`,
    {},
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      timeout: 10000,
    },
  );
  return true;
}

/**
 * Descubre todos los numeros de WhatsApp accesibles por un Access Token en Meta
 * combinando /me/businesses (owned + client WABAs), /debug_token granular_scopes
 * y WABA IDs conocidos, ordenando los numeros reales antes que los de prueba.
 */
export async function discoverAllMetaPhoneNumbers(
  accessToken: string,
  knownWabaIds: string[] = [],
  dependencies: { get?: any } = {},
): Promise<DiscoveredMetaPhone[]> {
  const get = dependencies.get || axios.get;
  const headers = { Authorization: `Bearer ${accessToken}` };
  const phoneFields = "id,display_phone_number,verified_name,quality_rating,code_verification_status";

  const byPhoneId = new Map<string, DiscoveredMetaPhone>();
  const populatedWabas = new Set<string>();
  const wabaNames = new Map<string, string | null>();
  const wabaIdsToQuery = new Set<string>(
    knownWabaIds.map((id) => String(id || "").trim()).filter(Boolean),
  );

  const upsertPhone = (raw: any, wabaId: string, wabaName: string | null) => {
    const id = String(raw?.id || "").trim();
    if (!id) return;
    const prev = byPhoneId.get(id);
    const displayPhoneNumber = String(raw.display_phone_number || prev?.displayPhoneNumber || "").trim();
    const verifiedName = String(raw.verified_name || prev?.verifiedName || "").trim();
    byPhoneId.set(id, {
      phoneNumberId: id,
      displayPhoneNumber,
      verifiedName,
      qualityRating: raw.quality_rating ?? prev?.qualityRating ?? null,
      codeVerificationStatus: raw.code_verification_status ?? prev?.codeVerificationStatus ?? null,
      wabaId: wabaId || prev?.wabaId || "",
      wabaName: wabaName ?? prev?.wabaName ?? null,
      isOnBizApp: Boolean(raw.is_on_biz_app ?? prev?.isOnBizApp ?? false),
      platformType: raw.platform_type ?? prev?.platformType ?? null,
      isTestNumber: isLikelyTestPhone(displayPhoneNumber, verifiedName),
    });
  };

  // Estrategia 1: /me/businesses -> owned + client WABAs con sus phone_numbers
  try {
    const res = await get(`${META_CAPI_GRAPH_URL}/me/businesses`, {
      headers,
      params: {
        fields: `id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{${phoneFields}}},client_whatsapp_business_accounts{id,name,phone_numbers{${phoneFields}}}`,
      },
      timeout: 12000,
    });
    const businesses = res.data?.data || [];
    for (const b of businesses) {
      const lists = [
        ...(b.owned_whatsapp_business_accounts?.data || []),
        ...(b.client_whatsapp_business_accounts?.data || []),
      ];
      for (const w of lists) {
        const wId = String(w?.id || "").trim();
        if (!wId) continue;
        const wName = w.name || null;
        wabaNames.set(wId, wName);
        wabaIdsToQuery.add(wId);
        const phones = w.phone_numbers?.data;
        if (Array.isArray(phones)) {
          populatedWabas.add(wId);
          for (const p of phones) upsertPhone(p, wId, wName);
        }
      }
    }
  } catch {}

  // Estrategia 2: /debug_token granular_scopes (System User tokens / granular permissions)
  try {
    const appId = process.env.META_APP_ID;
    const appSecret = process.env.META_APP_SECRET;
    const appAccessToken = appId && appSecret ? `${appId}|${appSecret}` : accessToken;
    const res = await get(`${META_CAPI_GRAPH_URL}/debug_token`, {
      params: { input_token: accessToken, access_token: appAccessToken },
      timeout: 10000,
    });
    for (const id of extractWabaIdsFromDebugToken(res.data)) {
      wabaIdsToQuery.add(id);
    }
  } catch {}

  // Estrategia 3: consultar /{wabaId}/phone_numbers de WABAs pendientes (debug_token + knownWabaIds)
  for (const wId of wabaIdsToQuery) {
    if (populatedWabas.has(wId)) continue;
    try {
      const res = await get(`${META_GRAPH_URL}/${wId}/phone_numbers`, {
        headers,
        params: { fields: phoneFields },
        timeout: 10000,
      });
      const wName = wabaNames.get(wId) ?? null;
      for (const p of res.data?.data || []) {
        upsertPhone(p, wId, wName);
      }
    } catch {}
  }

  return [...byPhoneId.values()].sort((a, b) => {
    if (a.isTestNumber !== b.isTestNumber) return a.isTestNumber ? 1 : -1;
    return (a.displayPhoneNumber || a.phoneNumberId).localeCompare(
      b.displayPhoneNumber || b.phoneNumberId,
      "es",
    );
  });
}
