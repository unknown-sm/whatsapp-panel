import axios from "axios";
import prisma from "../lib/prisma";
import { decrypt, isEncrypted } from "./crypto.service";

export type BusinessMessagingEventName =
  | "OrderCreated"
  | "Purchase"
  | "OrderCanceled"
  | "LeadSubmitted"
  | "QualifiedLead"
  | "CartAbandoned";

export interface MetaEventResult {
  sent: boolean;
  eventName?: BusinessMessagingEventName;
  reason?: string;
  error?: string;
}

const DEFAULT_TEST_PHONES = ["595983118784"];

function normalizeComparablePhone(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  // Paraguay: 595983118784 y 0983118784 comparten los ultimos 9 digitos (983118784)
  return digits.length >= 9 ? digits.slice(-9) : digits;
}

/**
 * Devuelve true si el telefono corresponde a un numero de pruebas (Luis Salazar +595983118784
 * o configurados en META_EXCLUDED_PHONES / RESET_ALLOWED_PHONES) que NO debe enviarse a Meta ni contar como venta.
 */
export function isTestPhoneExcludedFromMeta(
  phone?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const target = normalizeComparablePhone(phone || "");
  if (!target) return false;
  const extraRaw = [env.META_EXCLUDED_PHONES, env.RESET_ALLOWED_PHONES].filter(Boolean).join(",");
  const all = [
    ...DEFAULT_TEST_PHONES,
    ...extraRaw.split(",").map((s) => s.trim()).filter(Boolean),
  ];
  return all.some((candidate) => {
    const norm = normalizeComparablePhone(candidate);
    return Boolean(norm) && norm === target;
  });
}

export function isExcludedTestContact(
  contact?: { phone?: string | null; customFields?: any } | null,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!contact) return false;
  if (contact.customFields && typeof contact.customFields === "object" && (contact.customFields as any).excludeFromMeta === true) {
    return true;
  }
  return isTestPhoneExcludedFromMeta(contact.phone, env);
}

export interface BusinessMessagingEventParams {
  eventName: BusinessMessagingEventName;
  ctwaClid?: string | null;
  wabaId?: string | null;
  attributedAt?: Date | string | null;
  value?: number;
  currency?: string;
  contentName?: string;
  eventTime?: number;
  testEventCode?: string;
  orgId?: string | null;
  contactPhone?: string | null;
}

function unwrapToken(raw?: string | null): string {
  if (!raw?.trim()) return "";
  try {
    return (isEncrypted(raw) ? decrypt(raw) : raw).trim();
  } catch {
    return "";
  }
}

export async function resolveMetaCapiCredentials(orgId?: string | null): Promise<{
  datasetId: string;
  accessToken: string;
  wabaId: string;
  testEventCode?: string;
  source: "db" | "env" | "none";
}> {
  let config = null;
  try {
    config =
      (orgId ? await prisma.whatsappConfig.findFirst({ where: { orgId } }) : null) ||
      (await prisma.whatsappConfig.findFirst());
  } catch {}

  const envDatasetId = (process.env.META_DATASET_ID || process.env.META_PIXEL_ID || "").trim();
  const envAccessToken = (process.env.META_ACCESS_TOKEN || "").trim();
  const envWabaId = (process.env.META_WABA_ID || "").trim();
  const envTestCode = (process.env.META_TEST_EVENT_CODE || "").trim() || undefined;

  if (config?.metaDatasetId?.trim()) {
    const accessToken =
      unwrapToken(config.metaAccessToken) ||
      unwrapToken(config.accessToken) ||
      envAccessToken;
    const wabaId = (config.wabaId || envWabaId).trim();
    const testEventCode = (config.metaTestEventCode || "").trim() || envTestCode;
    return {
      datasetId: config.metaDatasetId.trim(),
      accessToken,
      wabaId,
      ...(testEventCode ? { testEventCode } : {}),
      source: "db",
    };
  }

  return {
    datasetId: envDatasetId,
    accessToken: envAccessToken,
    wabaId: (config?.wabaId || envWabaId).trim(),
    ...((config?.metaTestEventCode || "").trim() || envTestCode
      ? { testEventCode: (config?.metaTestEventCode || "").trim() || envTestCode }
      : {}),
    source: envDatasetId && envAccessToken ? "env" : "none",
  };
}

const API_VERSION = "v22.0";
const ATTRIBUTION_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function buildBusinessMessagingPayload(params: BusinessMessagingEventParams):
  | {
      ok: true;
      payload: {
        data: Array<{
          event_name: BusinessMessagingEventName;
          event_time: number;
          action_source: "business_messaging";
          messaging_channel: "whatsapp";
          user_data: {
            whatsapp_business_account_id: string;
            ctwa_clid: string;
          };
          custom_data: {
            currency: string;
            value?: number;
            content_name?: string;
          };
        }>;
        test_event_code?: string;
      };
    }
  | { ok: false; reason: "missing_ctwa_clid" | "missing_waba_id" | "window_expired" } {
  const ctwaClid = params.ctwaClid?.trim();
  if (!ctwaClid) {
    return { ok: false, reason: "missing_ctwa_clid" };
  }

  const wabaId = (params.wabaId || process.env.META_WABA_ID || "").trim();
  if (!wabaId) {
    return { ok: false, reason: "missing_waba_id" };
  }

  if (params.attributedAt) {
    const attributedMs =
      params.attributedAt instanceof Date
        ? params.attributedAt.getTime()
        : new Date(params.attributedAt).getTime();
    const nowMs = params.eventTime ? params.eventTime * 1000 : Date.now();
    if (Number.isFinite(attributedMs) && nowMs - attributedMs > ATTRIBUTION_WINDOW_MS) {
      return { ok: false, reason: "window_expired" };
    }
  }

  const eventTime = params.eventTime ?? Math.floor(Date.now() / 1000);
  const currency = (params.currency || "PYG").trim().toUpperCase() || "PYG";
  const customData: { currency: string; value?: number; content_name?: string } = { currency };
  if (params.value !== undefined && Number.isFinite(params.value)) {
    customData.value = Math.round(params.value);
  }
  if (params.contentName?.trim()) {
    customData.content_name = params.contentName.trim();
  }

  const testEventCode = (params.testEventCode || process.env.META_TEST_EVENT_CODE || "").trim();

  return {
    ok: true,
    payload: {
      data: [
        {
          event_name: params.eventName,
          event_time: eventTime,
          action_source: "business_messaging",
          messaging_channel: "whatsapp",
          user_data: {
            whatsapp_business_account_id: wabaId,
            ctwa_clid: ctwaClid,
          },
          custom_data: customData,
        },
      ],
      ...(testEventCode ? { test_event_code: testEventCode } : {}),
    },
  };
}

export async function sendBusinessMessagingEvent(
  params: BusinessMessagingEventParams,
): Promise<MetaEventResult> {
  if (isTestPhoneExcludedFromMeta(params.contactPhone)) {
    console.log(`[Meta] Evento ${params.eventName} omitido (numero de pruebas: ${params.contactPhone})`);
    return { sent: false, eventName: params.eventName, reason: "test_contact_excluded" };
  }

  const creds = await resolveMetaCapiCredentials(params.orgId);

  if (!creds.datasetId || !creds.accessToken) {
    console.log("[Meta] Dataset ID o Access Token no configurados (DB/env), evento ignorado");
    return { sent: false, eventName: params.eventName, reason: "not_configured" };
  }

  const built = buildBusinessMessagingPayload({
    ...params,
    wabaId: params.wabaId || creds.wabaId,
    testEventCode: params.testEventCode || creds.testEventCode,
  });
  if (!built.ok) {
    console.log(`[Meta] Evento ${params.eventName} omitido (${built.reason})`);
    return { sent: false, eventName: params.eventName, reason: built.reason };
  }

  try {
    const url = `https://graph.facebook.com/${API_VERSION}/${creds.datasetId}/events?access_token=${encodeURIComponent(creds.accessToken)}`;
    await axios.post(url, built.payload, { timeout: 10000 });
    console.log(`[Meta] Evento ${params.eventName} enviado correctamente`);
    return { sent: true, eventName: params.eventName };
  } catch (err: any) {
    const detail = err?.response?.data?.error?.message || err?.response?.data || err?.message || "unknown_error";
    const errorMsg = typeof detail === "string" ? detail : JSON.stringify(detail);
    console.error(`[Meta] Error enviando ${params.eventName}:`, errorMsg);
    return { sent: false, eventName: params.eventName, reason: "api_error", error: errorMsg };
  }
}

export interface OutcomeEventInput {
  ctwaClid?: string | null;
  wabaId?: string | null;
  attributedAt?: Date | string | null;
  dealValue?: number;
  dealName?: string;
  currency?: string;
  orgId?: string | null;
  contactPhone?: string | null;
}

export async function sendOrderCreatedEvent(input: OutcomeEventInput): Promise<MetaEventResult> {
  return sendBusinessMessagingEvent({
    eventName: "OrderCreated",
    ctwaClid: input.ctwaClid,
    wabaId: input.wabaId,
    attributedAt: input.attributedAt,
    value: input.dealValue,
    currency: input.currency || "PYG",
    contentName: input.dealName,
    orgId: input.orgId,
    contactPhone: input.contactPhone,
  });
}

export async function sendPurchaseEvent(input: OutcomeEventInput): Promise<MetaEventResult> {
  return sendBusinessMessagingEvent({
    eventName: "Purchase",
    ctwaClid: input.ctwaClid,
    wabaId: input.wabaId,
    attributedAt: input.attributedAt,
    value: input.dealValue,
    currency: input.currency || "PYG",
    contentName: input.dealName,
    orgId: input.orgId,
    contactPhone: input.contactPhone,
  });
}

export async function sendOrderCanceledEvent(input: OutcomeEventInput): Promise<MetaEventResult> {
  return sendBusinessMessagingEvent({
    eventName: "OrderCanceled",
    ctwaClid: input.ctwaClid,
    wabaId: input.wabaId,
    attributedAt: input.attributedAt,
    value: input.dealValue,
    currency: input.currency || "PYG",
    contentName: input.dealName,
    orgId: input.orgId,
    contactPhone: input.contactPhone,
  });
}

export async function sendLeadEvent(input: {
  ctwaClid?: string | null;
  wabaId?: string | null;
  attributedAt?: Date | string | null;
  dealName?: string;
  currency?: string;
  orgId?: string | null;
  contactPhone?: string | null;
}): Promise<MetaEventResult> {
  return sendBusinessMessagingEvent({
    eventName: "LeadSubmitted",
    ctwaClid: input.ctwaClid,
    wabaId: input.wabaId,
    attributedAt: input.attributedAt,
    currency: input.currency || "PYG",
    contentName: input.dealName,
    orgId: input.orgId,
    contactPhone: input.contactPhone,
  });
}
