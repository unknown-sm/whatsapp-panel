import prisma from "../lib/prisma";
import axios from "axios";
import { decrypt, isEncrypted } from "./crypto.service";
import { discoverWabaId } from "./meta-oauth.service";

export interface TemplateVariableDef {
  key?: "contact_name" | "product_name" | "product_price" | string;
  label: string;
  example: string;
}

export interface StarterTemplateDef {
  name: string;
  title: string;
  description: string;
  category: "MARKETING" | "UTILITY";
  language: string;
  bodyText: string;
  footerText: string;
  variables: TemplateVariableDef[];
}

export const STARTER_TEMPLATES: StarterTemplateDef[] = [
  {
    name: "seguimiento_consulta_producto",
    title: "Seguimiento de consulta (Producto + Precio)",
    description: "Ideal para retomar clientes que preguntaron por un producto o promo hace más de 24h.",
    category: "MARKETING",
    language: "es",
    bodyText:
      "Hola {{1}}, te escribimos por tu consulta sobre {{2}} ({{3}}). Seguimos con disponibilidad y pago al recibir. ¿Te gustaría que coordinemos tu pedido?",
    footerText: "Responde NO para dejar de recibir avisos",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "María" },
      { key: "product_name", label: "Producto", example: "Filtro purificador de agua" },
      { key: "product_price", label: "Precio / Promo", example: "120.000 Gs. con delivery gratis" },
    ],
  },
  {
    name: "recordatorio_promo_disponible",
    title: "Recordatorio de promo vigente",
    description: "Para reactivar interesados cuando una promo sigue disponible con entrega o envío.",
    category: "MARKETING",
    language: "es",
    bodyText:
      "Hola {{1}}, te avisamos que sigue disponible {{2}} a {{3}} con entrega en Asunción, Gran Asunción y envíos al interior. ¿Querés que te reservemos el tuyo?",
    footerText: "Responde NO para dejar de recibir avisos",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "Carlos" },
      { key: "product_name", label: "Producto", example: "Goma Sello para puertas" },
      { key: "product_price", label: "Precio / Promo", example: "2 x 100.000 Gs." },
    ],
  },
  {
    name: "confirmacion_pedido_entrega",
    title: "Confirmación de pedido agendado",
    description: "Aviso operativo (Utility) para confirmar producto y total del pedido antes del reparto.",
    category: "UTILITY",
    language: "es",
    bodyText:
      "Hola {{1}}, te confirmamos que tu pedido de {{2}} por {{3}} ya está registrado para la próxima salida de entrega. Si necesitás ajustar algún dato, podés responder este mensaje.",
    footerText: "Seiva - Atencion de pedidos",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "Ana" },
      { key: "product_name", label: "Producto y cantidad", example: "2 filtros purificadores de agua" },
      { key: "product_price", label: "Total en Gs.", example: "200.000 Gs." },
    ],
  },
  {
    name: "solicitud_ubicacion_pedido",
    title: "Solicitud de ubicación para despacho",
    description: "Aviso operativo (Utility) cuando falta la ubicación o referencia para despachar.",
    category: "UTILITY",
    language: "es",
    bodyText:
      "Hola {{1}}, tenemos registrado tu pedido de {{2}} ({{3}}). Para poder despacharlo con el delivery, ¿podés compartirnos tu ubicación por WhatsApp o una referencia de tu zona?",
    footerText: "Seiva - Coordinacion de entrega",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "Jorge" },
      { key: "product_name", label: "Producto y cantidad", example: "1 filtro purificador de agua" },
      { key: "product_price", label: "Total en Gs.", example: "120.000 Gs." },
    ],
  },
  {
    name: "envio_encomienda_interior",
    title: "Envío por encomienda al interior",
    description: "Para retomar clientes del interior que consultaron y cerrar su compra con envío por agencia de encomiendas.",
    category: "MARKETING",
    language: "es",
    bodyText:
      "Hola {{1}}, te escribimos por tu consulta sobre {{2}} ({{3}}). Hacemos envíos por encomienda a todo el interior del país. ¿Te gustaría que coordinemos tu envío?",
    footerText: "Responde NO para dejar de recibir avisos",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "Luis" },
      { key: "product_name", label: "Producto", example: "Filtro purificador de agua" },
      { key: "product_price", label: "Precio / Promo", example: "120.000 Gs." },
    ],
  },
  {
    name: "consulta_post_entrega",
    title: "Confirmación post-entrega",
    description: "Aviso operativo (Utility) para confirmar que el pedido llegó bien; al responder el cliente se abre la ventana gratuita de 24h para soporte o recompra.",
    category: "UTILITY",
    language: "es",
    bodyText:
      "Hola {{1}}, queríamos confirmar si ya recibiste bien tu pedido de {{2}} ({{3}}). Si tenés alguna duda o necesitás ayuda, podés responder este mensaje.",
    footerText: "Seiva - Atencion al cliente",
    variables: [
      { key: "contact_name", label: "Nombre del cliente", example: "Sofía" },
      { key: "product_name", label: "Producto", example: "Filtro purificador de agua" },
      { key: "product_price", label: "Total en Gs.", example: "120.000 Gs." },
    ],
  },
];

const VALID_CATEGORIES = new Set(["MARKETING", "UTILITY", "AUTHENTICATION"]);

export function getStarterTemplates(): StarterTemplateDef[] {
  return STARTER_TEMPLATES;
}

/** Normaliza el nombre al formato requerido por Meta: minúsculas, dígitos y guiones bajos. */
export function normalizeTemplateName(name: string): string {
  const clean = String(name || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 512);
  if (!clean) {
    throw new Error("El nombre del template debe contener letras o números (ej: seguimiento_consulta_producto).");
  }
  return clean;
}

/** Extrae en orden único los índices numéricos `{{1}}`, `{{2}}`, ... presentes en el texto. */
export function extractTemplateVariableIndexes(bodyText: string): number[] {
  return [...new Set([...String(bodyText || "").matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
}

/** Limpia saltos de línea/tabs (Meta rechaza newlines en parámetros de templates). */
export function sanitizeTemplateParam(value: string, fallback = "cliente"): string {
  const cleaned = String(value || "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 1024);
  return cleaned || fallback;
}

export function formatMetaTemplateError(err: any): string {
  return (
    err?.response?.data?.error?.error_user_msg ||
    err?.response?.data?.error?.message ||
    err?.message ||
    "Error al comunicarse con Meta"
  );
}

/** Construye y valida el payload oficial de Meta Graph API (`/{wabaId}/message_templates`). */
export function buildMetaTemplatePayload(input: {
  name: string;
  category: string;
  language?: string;
  bodyText: string;
  headerType?: string | null;
  headerText?: string | null;
  footerText?: string | null;
  variables?: TemplateVariableDef[] | null;
  examples?: string[];
}) {
  const name = normalizeTemplateName(input.name);
  const category = String(input.category || "UTILITY").toUpperCase().trim();
  if (!VALID_CATEGORIES.has(category)) {
    throw new Error(`Categoría inválida: ${category}. Debe ser MARKETING, UTILITY o AUTHENTICATION.`);
  }

  const bodyText = String(input.bodyText || "").trim();
  if (!bodyText) {
    throw new Error("El cuerpo del mensaje es obligatorio.");
  }

  const indexes = extractTemplateVariableIndexes(bodyText);
  if (indexes.length > 0) {
    for (let i = 0; i < indexes.length; i++) {
      if (indexes[i] !== i + 1) {
        throw new Error(
          `Las variables del cuerpo deben ser secuenciales empezando en {{1}} (encontrado {{${indexes[i]}}} en lugar de {{${i + 1}}}).`,
        );
      }
    }
    if (/^\s*\{\{\d+\}\}/.test(bodyText) || /\{\{\d+\}\}\s*$/.test(bodyText)) {
      throw new Error(
        "Meta no permite que el mensaje empiece o termine directamente con una variable {{n}}. Agregá texto antes y después.",
      );
    }
  }

  const exampleValues = indexes.map((idx, pos) => {
    const raw =
      input.examples?.[pos] ??
      (Array.isArray(input.variables) ? input.variables[pos]?.example : undefined) ??
      "";
    const trimmed = sanitizeTemplateParam(String(raw), "");
    if (!trimmed) {
      throw new Error(`Falta un texto de ejemplo para la variable {{${idx}}} (Meta lo exige para aprobar).`);
    }
    return trimmed;
  });

  const components: any[] = [];
  if (input.headerText && input.headerText.trim()) {
    components.push({
      type: "HEADER",
      format: "TEXT",
      text: input.headerText.trim().slice(0, 60),
    });
  }

  const bodyComponent: any = {
    type: "BODY",
    text: bodyText,
  };
  if (exampleValues.length > 0) {
    bodyComponent.example = { body_text: [exampleValues] };
  }
  components.push(bodyComponent);

  if (input.footerText && input.footerText.trim()) {
    components.push({
      type: "FOOTER",
      text: input.footerText.trim().slice(0, 60),
    });
  }

  return {
    name,
    category,
    language: (input.language || "es").trim() || "es",
    components,
  };
}

/** Extrae el primer precio o promo reconocible en guaraníes desde un texto libre. */
export function extractPriceFromText(text?: string | null): string | null {
  if (!text) return null;
  const comboMatch = text.match(/\b\d+\s*x\s*\d{1,3}(?:[.\s]\d{3})+\s*(?:gs\.?|guaran[ií]es)(?!\w)/i);
  if (comboMatch) return sanitizeTemplateParam(comboMatch[0], "");
  const gsAfterMatch = text.match(/\b\d{1,3}(?:[.\s]\d{3})+\s*(?:gs\.?|guaran[ií]es|g\b)(?!\w)/i);
  if (gsAfterMatch) return sanitizeTemplateParam(gsAfterMatch[0], "");
  const gsBeforeMatch = text.match(/(?:gs\.?|₲)\s*\d{1,3}(?:[.\s]\d{3})+/i);
  if (gsBeforeMatch) return sanitizeTemplateParam(gsBeforeMatch[0], "");
  return null;
}

function cleanHumanFirstName(name?: string | null): string | null {
  if (!name) return null;
  const trimmed = name.trim();
  if (!trimmed || /^\+?\d[\d\s-]{5,}$/.test(trimmed)) return null;
  const firstWord = trimmed.split(/\s+/)[0]?.replace(/[^a-zA-ZÁÉÍÓÚáéíóúÑñüÜ-]/g, "");
  return firstWord && firstWord.length >= 2 ? firstWord : null;
}

/** Resuelve variables dinámicas para templates de follow-up sin dejar placeholders vacíos. */
export function resolveFollowUpTemplateVariables(
  template: { bodyText: string; variables?: any },
  ctx: {
    contactName?: string | null;
    activePromo?: { name?: string | null; message?: string | null; aiContext?: string | null } | null;
    deal?: { name?: string | null; value?: number | null } | null;
  },
): string[] {
  const indexes = extractTemplateVariableIndexes(template.bodyText || "");
  if (indexes.length === 0) return [];

  const defs: TemplateVariableDef[] = Array.isArray(template.variables) ? template.variables : [];
  const dealProduct = ctx.deal?.name
    ? ctx.deal.name.replace(/^(Pedido|Oportunidad)\s*-\s*/i, "").trim()
    : null;
  const promoPrice =
    extractPriceFromText(ctx.activePromo?.message) || extractPriceFromText(ctx.activePromo?.aiContext);
  const formattedDealPrice =
    ctx.deal?.value && ctx.deal.value > 0
      ? `${Math.round(ctx.deal.value).toLocaleString("es-PY")} Gs.`
      : null;

  return indexes.map((idx, pos) => {
    const def = defs[pos];
    const key =
      def?.key ||
      (idx === 1 ? "contact_name" : idx === 2 ? "product_name" : idx === 3 ? "product_price" : "");

    if (key === "contact_name") {
      return sanitizeTemplateParam(cleanHumanFirstName(ctx.contactName) || "cliente", "cliente");
    }
    if (key === "product_name") {
      const product = ctx.activePromo?.name || (dealProduct && dealProduct !== ctx.contactName ? dealProduct : null);
      return sanitizeTemplateParam(product || "tu consulta", "tu consulta");
    }
    if (key === "product_price") {
      return sanitizeTemplateParam(
        formattedDealPrice || promoPrice || "precio promocional vigente",
        "precio promocional vigente",
      );
    }
    return sanitizeTemplateParam(def?.example || "consulta", "consulta");
  });
}

async function resolveWhatsappForTemplates(orgId: string, db: any = prisma) {
  const config =
    (orgId ? await db.whatsappConfig.findFirst({ where: { orgId } }) : null) ||
    (await db.whatsappConfig.findFirst());
  if (!config) {
    throw new Error("WhatsApp no configurado");
  }

  const accessToken = isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken;
  let wabaId = String(config.wabaId || "").trim();

  if (!wabaId && db === prisma) {
    const discovered = await discoverWabaId(accessToken, config.phoneNumberId).catch(() => null);
    if (discovered?.wabaId) {
      wabaId = discovered.wabaId;
      await prisma.whatsappConfig
        .update({ where: { id: config.id }, data: { wabaId } })
        .catch(() => {});
    }
  }

  if (!wabaId) {
    throw new Error(
      "Falta el WABA ID de WhatsApp. Configuralo en Configuracion -> WhatsApp antes de enviar o sincronizar templates.",
    );
  }

  return { config, accessToken, wabaId };
}

function normalizeVariableDefs(
  bodyText: string,
  variables?: TemplateVariableDef[] | null,
  examples?: string[],
): TemplateVariableDef[] | undefined {
  const indexes = extractTemplateVariableIndexes(bodyText);
  if (indexes.length === 0) return Array.isArray(variables) ? variables : undefined;
  return indexes.map((idx, pos) => {
    const existing = Array.isArray(variables) ? variables[pos] : undefined;
    const defaultKey =
      idx === 1 ? "contact_name" : idx === 2 ? "product_name" : idx === 3 ? "product_price" : undefined;
    return {
      key: existing?.key || defaultKey,
      label: existing?.label || `Variable ${idx}`,
      example: sanitizeTemplateParam(examples?.[pos] ?? existing?.example ?? "", "ejemplo"),
    };
  });
}

/* ── List / Get ─────────────────────────────────────── */

export async function listTemplates(orgId: string) {
  return prisma.messageTemplate.findMany({ where: { orgId }, orderBy: { createdAt: "desc" } });
}

export async function getTemplate(id: string, orgId: string) {
  return prisma.messageTemplate.findFirst({ where: { id, orgId } });
}

export async function listApprovedTemplates(orgId: string) {
  return prisma.messageTemplate.findMany({
    where: { status: "APPROVED", orgId },
    orderBy: { name: "asc" },
  });
}

/* ── CRUD & Meta Submit ──────────────────────────────── */

export async function createTemplate(
  data: {
    name: string;
    category: string;
    language?: string;
    bodyText: string;
    headerType?: string;
    headerText?: string;
    footerText?: string;
    variables?: TemplateVariableDef[];
    examples?: string[];
    buttons?: any;
    submitToMeta?: boolean;
    orgId: string;
  },
  dependencies: { db?: any; post?: any } = {},
) {
  const db = dependencies.db || prisma;
  const post = dependencies.post || axios.post;
  const payload = buildMetaTemplatePayload(data);
  const variableDefs = normalizeVariableDefs(payload.components.find((c) => c.type === "BODY")?.text || data.bodyText, data.variables, data.examples);

  let metaTemplateId: string | null = null;
  let status = "PENDING";
  let category = payload.category;

  if (data.submitToMeta !== false) {
    const { accessToken, wabaId } = await resolveWhatsappForTemplates(data.orgId, db);
    const url = `https://graph.facebook.com/v21.0/${wabaId}/message_templates`;
    try {
      const res = await post(url, payload, {
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        timeout: 15000,
      });
      metaTemplateId = res.data?.id ? String(res.data.id) : null;
      status = String(res.data?.status || "PENDING").toUpperCase();
      category = String(res.data?.category || payload.category).toUpperCase();
    } catch (err: any) {
      throw new Error(formatMetaTemplateError(err));
    }
  }

  const recordData = {
    name: payload.name,
    category,
    language: payload.language,
    bodyText: data.bodyText.trim(),
    headerType: data.headerText?.trim() ? "TEXT" : data.headerType || null,
    headerText: data.headerText?.trim() || null,
    footerText: data.footerText?.trim() || null,
    variables: (variableDefs as any) ?? null,
    buttons: (data.buttons as any) ?? null,
    metaTemplateId,
    status,
    orgId: data.orgId,
  };

  const existing = await db.messageTemplate.findFirst({ where: { name: payload.name } });
  if (existing) {
    return db.messageTemplate.update({ where: { id: existing.id }, data: recordData });
  }
  return db.messageTemplate.create({ data: recordData });
}

export async function submitTemplateToMeta(
  id: string,
  orgId: string,
  dependencies: { db?: any; post?: any } = {},
) {
  const db = dependencies.db || prisma;
  const post = dependencies.post || axios.post;

  const existing = await db.messageTemplate.findFirst({ where: { id, orgId } });
  if (!existing) throw new Error("Template no encontrado");

  const payload = buildMetaTemplatePayload({
    name: existing.name,
    category: existing.category,
    language: existing.language,
    bodyText: existing.bodyText,
    headerType: existing.headerType,
    headerText: existing.headerText,
    footerText: existing.footerText,
    variables: Array.isArray(existing.variables) ? (existing.variables as TemplateVariableDef[]) : undefined,
  });

  const { accessToken, wabaId } = await resolveWhatsappForTemplates(orgId, db);
  const url = `https://graph.facebook.com/v21.0/${wabaId}/message_templates`;
  try {
    const res = await post(url, payload, {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      timeout: 15000,
    });
    return db.messageTemplate.update({
      where: { id: existing.id },
      data: {
        metaTemplateId: res.data?.id ? String(res.data.id) : existing.metaTemplateId,
        status: String(res.data?.status || "PENDING").toUpperCase(),
        category: String(res.data?.category || payload.category).toUpperCase(),
      },
    });
  } catch (err: any) {
    throw new Error(formatMetaTemplateError(err));
  }
}

export async function installStarterTemplates(
  orgId: string,
  options: { submitToMeta?: boolean; names?: string[] } = {},
  dependencies: { db?: any; post?: any } = {},
) {
  const selectedNames = Array.isArray(options.names) && options.names.length > 0 ? new Set(options.names) : null;
  const pack = selectedNames
    ? STARTER_TEMPLATES.filter((t) => selectedNames.has(t.name))
    : STARTER_TEMPLATES;

  const results: Array<{ name: string; ok: boolean; status?: string; metaTemplateId?: string | null; error?: string }> = [];
  for (const tpl of pack) {
    try {
      const saved = await createTemplate(
        {
          name: tpl.name,
          category: tpl.category,
          language: tpl.language,
          bodyText: tpl.bodyText,
          footerText: tpl.footerText,
          variables: tpl.variables,
          submitToMeta: options.submitToMeta !== false,
          orgId,
        },
        dependencies,
      );
      results.push({
        name: tpl.name,
        ok: true,
        status: saved.status,
        metaTemplateId: saved.metaTemplateId,
      });
    } catch (err: any) {
      results.push({
        name: tpl.name,
        ok: false,
        error: err?.message || "Error al crear template",
      });
    }
  }

  const succeeded = results.filter((r) => r.ok).length;
  return {
    results,
    summary: {
      total: results.length,
      succeeded,
      failed: results.length - succeeded,
    },
  };
}

export async function updateTemplate(
  id: string,
  data: Partial<{
    name: string;
    category: string;
    bodyText: string;
    status: string;
    metaTemplateId: string;
    qualityRating: string;
  }> &
    Record<string, any>,
  orgId: string,
) {
  const owned = await prisma.messageTemplate.findFirst({ where: { id, orgId }, select: { id: true } });
  if (!owned) return null;
  return prisma.messageTemplate.update({ where: { id }, data });
}

export async function deleteTemplate(id: string, orgId: string) {
  const result = await prisma.messageTemplate.deleteMany({ where: { id, orgId } });
  return result.count > 0;
}

/* ── Meta Sync ───────────────────────────────────────── */

export async function syncWithMeta(orgId: string, dependencies: { db?: any; get?: any } = {}) {
  const db = dependencies.db || prisma;
  const get = dependencies.get || axios.get;
  const { accessToken, wabaId } = await resolveWhatsappForTemplates(orgId, db);

  const url = `https://graph.facebook.com/v21.0/${wabaId}/message_templates`;
  let res: any;
  try {
    res = await get(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      params: { limit: 100 },
      timeout: 15000,
    });
  } catch (err: any) {
    throw new Error(formatMetaTemplateError(err));
  }

  const remoteTemplates = res.data?.data || [];
  let synced = 0;
  let created = 0;

  for (const t of remoteTemplates) {
    const status = (t.status || "PENDING").toUpperCase();
    const qualityScore = t.quality_score?.score || null;
    const bodyComp = t.components?.find((c: any) => c.type === "BODY");
    const headerComp = t.components?.find((c: any) => c.type === "HEADER");
    const footerComp = t.components?.find((c: any) => c.type === "FOOTER");

    const existing = await db.messageTemplate.findFirst({
      where: { name: t.name },
    });

    const commonData = {
      category: t.category || "UTILITY",
      language: t.language || "es",
      bodyText: bodyComp?.text || existing?.bodyText || "",
      headerType: headerComp?.format ?? existing?.headerType ?? null,
      headerText: headerComp?.text ?? existing?.headerText ?? null,
      footerText: footerComp?.text ?? existing?.footerText ?? null,
      status: status as any,
      qualityRating: qualityScore as any,
      lastQualityUpdate: new Date(),
      metaTemplateId: t.id ? String(t.id) : null,
      orgId,
    };

    if (existing) {
      await db.messageTemplate.update({
        where: { id: existing.id },
        data: commonData,
      });
      synced++;
    } else {
      await db.messageTemplate.create({
        data: {
          name: t.name,
          ...commonData,
        },
      });
      created++;
    }
  }

  return { synced, created, total: remoteTemplates.length };
}

/* ── Send template (reopen 24h window) ──────────────── */

export async function sendTemplate(
  phone: string,
  templateId: string,
  variables: string[] = [],
  orgId: string,
  dependencies: { db?: any; post?: any } = {},
) {
  const db = dependencies.db || prisma;
  const post = dependencies.post || axios.post;
  const config =
    (orgId ? await db.whatsappConfig.findFirst({ where: { orgId } }) : null) ||
    (await db.whatsappConfig.findFirst());
  if (!config) throw new Error("WhatsApp no configurado");

  const accessToken = isEncrypted(config.accessToken) ? decrypt(config.accessToken) : config.accessToken;

  const template = await db.messageTemplate.findFirst({ where: { id: templateId, orgId } });
  if (!template) throw new Error("Template no encontrado");
  if (template.status !== "APPROVED") throw new Error("Template no aprobado");

  const url = `https://graph.facebook.com/v21.0/${config.phoneNumberId}/messages`;
  const body: any = {
    messaging_product: "whatsapp",
    to: phone,
    type: "template",
    template: {
      name: template.name,
      language: { code: template.language },
    },
  };

  // Meta espera un único componente BODY con todos los parámetros en orden.
  if (variables.length > 0) {
    body.template.components = [
      {
        type: "body",
        parameters: variables.map((text) => ({ type: "text", text: sanitizeTemplateParam(text, "-") })),
      },
    ];
  }

  const res = await post(url, body, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
  });

  return res.data;
}
