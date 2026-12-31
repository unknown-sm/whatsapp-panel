import prisma from "../lib/prisma";
import { cacheExternalProductImageLocally } from "./image-compat.service";

export const MAX_EXTRA_PROMO_IMAGES = 4;
export const MAX_PROMO_RESOURCES = 6;
export type PromoResourceType = "video" | "image" | "document";

export interface PromoResource {
  id: string;
  title: string;
  type: PromoResourceType;
  url: string;
  whenToSend: string;
  caption?: string;
}

export interface PromoLike {
  id: string;
  name: string;
  category?: string | null;
  keywords: string[];
  message: string;
  imageUrl?: string | null;
  extraImages?: string[];
  resources?: PromoResource[] | unknown;
  aiContext?: string | null;
  isActive: boolean;
  priority: number;
}

function slugifyResourceId(raw: string): string {
  const base = (raw || "recurso")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return base || "recurso";
}

function inferPromoResourceType(rawType: unknown, url: string): PromoResourceType {
  const t = String(rawType || "").trim().toLowerCase();
  if (t === "video" || t === "image" || t === "document") return t;
  const cleanUrl = url.split("?")[0].toLowerCase();
  if (/\.(mp4|mov|3gp|3gpp|webm)$/.test(cleanUrl)) return "video";
  if (/\.pdf$/.test(cleanUrl)) return "document";
  return "image";
}

export function normalizePromoResources(input?: unknown): PromoResource[] {
  if (!Array.isArray(input)) return [];
  const usedIds = new Set<string>();
  const out: PromoResource[] = [];

  for (const raw of input) {
    if (!raw || typeof raw !== "object") continue;
    const item = raw as Record<string, unknown>;
    const title = String(item.title ?? "").trim().slice(0, 100);
    const url = String(item.url ?? "").trim();
    if (!title || !url) continue;

    const baseId = slugifyResourceId(String(item.id ?? "").trim() || title);
    let id = baseId;
    let suffix = 2;
    while (usedIds.has(id)) {
      const tail = `-${suffix}`;
      id = `${baseId.slice(0, 40 - tail.length)}${tail}`;
      suffix += 1;
    }
    usedIds.add(id);

    const type = inferPromoResourceType(item.type, url);
    const whenToSend = String(item.whenToSend ?? "").trim().slice(0, 240);
    const caption = String(item.caption ?? "").trim().slice(0, 300);

    out.push({
      id,
      title,
      type,
      url,
      whenToSend,
      ...(caption ? { caption } : {}),
    });
    if (out.length >= MAX_PROMO_RESOURCES) break;
  }

  return out;
}

export function normalizeExtraImages(input?: unknown): string[] {
  const rawList = Array.isArray(input)
    ? input.map((v) => String(v ?? ""))
    : typeof input === "string"
      ? input.split(/[\r\n,]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rawList) {
    const clean = item.trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= MAX_EXTRA_PROMO_IMAGES) break;
  }
  return out;
}

function normalizeText(text: string): string {
  return (text || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function keywordMatches(normalizedText: string, rawKeyword: string): boolean {
  const kw = normalizeText(rawKeyword);
  if (!kw) return false;
  // Palabras/codigos cortos (ej. "ORE") exigen limite de palabra para evitar
  // falsos positivos dentro de palabras como "colores".
  if (!kw.includes(" ") && kw.length <= 6) {
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(kw)}([^a-z0-9]|$)`, "i");
    return pattern.test(normalizedText);
  }
  return normalizedText.includes(kw);
}

const PROMO_STOPWORDS = new Set([
  "de", "del", "la", "el", "los", "las", "un", "una", "unos", "unas",
  "y", "o", "en", "con", "sin", "por", "para", "al", "a", "su", "sus",
  "que", "es", "son", "mi", "tu", "te", "me", "se", "lo", "le", "mas",
  "promo", "promocion", "promociones", "oferta", "ofertas", "descuento",
  "combo", "combos", "pack", "packs", "kit", "kits",
  "gratis", "gratuito", "gratuita", "delivery", "envio", "envios", "encomienda",
  "asuncion", "paraguay", "interior", "alrededores",
  "nuevo", "nueva", "especial", "exclusivo", "exclusiva", "activo", "activa",
  "unidad", "unidades", "frasco", "frascos", "caja", "cajas", "par", "pares",
  "caps", "capsula", "capsulas", "comprimido", "comprimidos", "tableta", "tabletas",
  "gota", "gotas", "polvo", "liquido", "mg", "ml", "mcg", "gr", "kg", "gs", "guaranies",
  "producto", "productos", "articulo", "articulos", "hogar", "suplemento", "suplementos",
]);

function singularizeEs(token: string): string {
  if (token.length <= 4) return token;
  if (token.endsWith("ces")) return `${token.slice(0, -3)}z`;
  if (token.endsWith("es") && token.length > 5 && /[rlnzdj]es$/.test(token)) {
    return token.slice(0, -2);
  }
  if (token.endsWith("s") && !token.endsWith("ss")) {
    return token.slice(0, -1);
  }
  return token;
}

function extractProductTokens(text: string): string[] {
  const normalized = normalizeText(text);
  if (!normalized) return [];
  const rawTokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTokens) {
    if (!/[a-z]{3,}/.test(raw) || /^\d/.test(raw)) continue;
    if (PROMO_STOPWORDS.has(raw)) continue;
    const stem = singularizeEs(raw);
    if (stem.length < 3 || PROMO_STOPWORDS.has(stem)) continue;
    if (!seen.has(stem)) {
      seen.add(stem);
      out.push(stem);
    }
  }
  return out;
}

/**
 * Devuelve la promo activa con mayor prioridad/coincidencia para el mensaje.
 * Paso 1: coincidencia explícita por palabras clave (keywords) de la promo.
 * Paso 2 (respaldo por producto): si ninguna palabra clave coincidió, busca si el
 * mensaje menciona el nombre del producto de alguna promo activa, priorizando la
 * promo activa del CRM antes de caer al catálogo general de la web.
 */
export function matchBotPromo<T extends PromoLike>(text: string, promos: T[]): T | null {
  const normalized = normalizeText(text);
  if (!normalized || !promos.length) return null;

  const active = [...promos]
    .filter((p) => p.isActive)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));

  // Paso 1: coincidencia por keywords configuradas (mayor prioridad)
  for (const promo of active) {
    if (!Array.isArray(promo.keywords) || promo.keywords.length === 0) continue;
    const sortedKeywords = [...promo.keywords].sort((a, b) => b.length - a.length);
    if (sortedKeywords.some((kw) => keywordMatches(normalized, kw))) {
      return promo;
    }
  }

  // Paso 2: respaldo por nombre de producto en promos activas
  const messageTokens = new Set(extractProductTokens(normalized));
  if (messageTokens.size === 0) return null;

  let bestPromo: T | null = null;
  let bestScore = -1;

  for (const promo of active) {
    const promoTokens = extractProductTokens(promo.name);
    if (promoTokens.length === 0) continue;

    let matchedCount = 0;
    for (const token of promoTokens) {
      if (messageTokens.has(token)) matchedCount++;
    }

    const isMatch =
      promoTokens.length === 1
        ? matchedCount === 1 && promoTokens[0].length >= 4
        : matchedCount >= 2;

    if (!isMatch) continue;

    const coverage = matchedCount / promoTokens.length;
    const score = matchedCount * 100 + Math.round(coverage * 50) + (promo.priority || 0);
    if (score > bestScore) {
      bestScore = score;
      bestPromo = promo;
    }
  }

  return bestPromo;
}

export interface PromoPricingOverride {
  totalsByQty: Record<number, number>;
  giftNote?: string;
  /** true ONLY when promo offers unconditional free delivery from 1 unit */
  freeDelivery: boolean;
  /** minimum quantity required for free delivery when conditional (e.g. 3 for "Desde 3 unidades: ... + delivery gratis") */
  freeDeliveryMinQty?: number;
  /** true when promo explicitly marks lower quantities as delivery aparte / conditional */
  deliveryConditional?: boolean;
  rawRules?: string;
}

export function analyzePromoFreeDelivery(text: string): {
  freeDelivery: boolean;
  freeDeliveryMinQty?: number;
  deliveryConditional: boolean;
} {
  const plain = String(text || "").replace(/[*_`]/g, "");
  const hasFreeDeliveryMention = /delivery\s+gratis/i.test(plain);
  const hasDeliveryAparte =
    /\b(?:delivery\s+(?:aparte|adicional|no\s+incluido|con\s+costo|se\s+cobra|15[.,]?000)|sin\s+delivery\s+gratis)\b/i.test(
      plain,
    );

  const qtyCandidates: number[] = [];
  const patA =
    /(?:desde|a\s+partir\s+de|llevando|con|por|comprando)\s+(\d+)\s*(?:\+|o\s+m[aá]s)?\s*(?:unidades?|u\.?|frascos?|filtros?|gomas?|cajas?|pares?|packs?)?[^\n]{0,90}?delivery\s+gratis/gi;
  const patB =
    /delivery\s+gratis[^\n]{0,60}?(?:desde|a\s+partir\s+de|llevando|con|en)\s+(\d+)\s*(?:\+|o\s+m[aá]s)?\s*(?:unidades?|u\.?|frascos?|filtros?|gomas?|cajas?|pares?|packs?)/gi;

  for (const re of [patA, patB]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(plain)) !== null) {
      const q = Number(m[1]);
      if (Number.isInteger(q) && q >= 2 && q <= 20) qtyCandidates.push(q);
    }
  }

  if (hasDeliveryAparte) {
    for (const line of plain.split(/\r?\n/)) {
      if (!/delivery\s+gratis/i.test(line)) continue;
      const lm = line.trim().match(/^(?:[-•*]\s*)?(?:desde\s+)?(\d+)\s*(?:x|unidades?|u\.?|frascos?|filtros?|gomas?|cajas?|pares?)/i);
      if (lm?.[1]) {
        const q = Number(lm[1]);
        if (Number.isInteger(q) && q >= 2 && q <= 20) qtyCandidates.push(q);
      }
    }
  }

  const minQty = qtyCandidates.length > 0 ? Math.min(...qtyCandidates) : undefined;
  const hasAmountCondition =
    /delivery\s+gratis[^\n]{0,50}?(?:desde|a\s+partir\s+de|en\s+pedidos\s+desde)\s*(?:gs\.?\s*)?\d{2,3}[.,]?\d{3}|(?:desde|a\s+partir\s+de)\s*(?:gs\.?\s*)?\d{2,3}[.,]?\d{3}[^\n]{0,50}?delivery\s+gratis/i.test(
      plain,
    );

  if (!hasFreeDeliveryMention) {
    return { freeDelivery: false, deliveryConditional: hasDeliveryAparte };
  }
  if (minQty && minQty >= 2) {
    return { freeDelivery: false, freeDeliveryMinQty: minQty, deliveryConditional: true };
  }
  if (hasDeliveryAparte || hasAmountCondition) {
    return { freeDelivery: false, deliveryConditional: true };
  }
  return { freeDelivery: true, deliveryConditional: false };
}

function parseGsAmount(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  const milMatch = cleaned.match(/^(\d{2,3})\s*(?:mil|k)$/);
  if (milMatch) return Number(milMatch[1]) * 1000;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    const num = Number(cleaned.replace(/[.,]/g, ""));
    return num >= 10_000 ? num : null;
  }
  const twoZeroTypo = cleaned.match(/^(\d{2,3})[.,]00$/);
  if (twoZeroTypo) {
    const num = Number(twoZeroTypo[1]);
    return num >= 15 && num <= 999 ? num * 1000 : null;
  }
  if (/^\d{2,3}$/.test(cleaned)) {
    const num = Number(cleaned);
    return num >= 15 && num <= 999 ? num * 1000 : null;
  }
  if (/^\d{5,7}$/.test(cleaned)) {
    return Number(cleaned);
  }
  return null;
}

function extractQtyPricesFromChunk(chunk: string): Record<number, number> {
  const out: Record<number, number> = {};
  if (!chunk) return out;
  const plain = chunk.replace(/[*_`]/g, "");
  // Captura patrones como: "1 unidad: 120.000 Gs", "1 es 120", "2 son 220", "2 x 220.000", "2x220", "2 unidades por 220.000"
  const re =
    /(?:^|[\s•\-,(;/])([1-9]|10)\s*(?:(?:unidad(?:es)?|u\.?|frascos?|filtros?|purificadores?|cajas?|pares?)\s*(?:x|por|es|son|a|=|:)?|(?:x|por|es|son|=|:))\s*(?:gs\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{2,3}[.,]00\b|\d{2,3}\s*(?:mil|k)\b|\d{5,7}|\d{2,3})(?!\s*(?:mg|ml|mcg|g\b|kg|cm|mm|hs\b|horas?|d[ií]as?|cap|c[aá]p|%|años?))/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(plain)) !== null) {
    const qty = Number(match[1]);
    const amount = parseGsAmount(match[2]);
    if (qty >= 1 && qty <= 10 && amount && amount >= 15_000) {
      out[qty] = amount;
    }
  }
  return out;
}

/**
 * Extrae precios por cantidad, regalos y delivery gratis desde el texto de la promo activa.
 * Si el texto viene de formatActivePromoPrompt, analiza SOLO "Mensaje inicial" y "Reglas específicas"
 * (con prioridad para "Reglas específicas" sobre "Mensaje inicial") e ignora las instrucciones genéricas.
 */
export function extractPromoPricingOverrides(promoPrompt?: string | null): PromoPricingOverride | null {
  const raw = String(promoPrompt || "").trim();
  if (!raw) return null;

  let messageChunk = "";
  let rulesChunk = "";

  if (/##\s*Promoci[oó]n\s+activa/i.test(raw)) {
    const lines = raw.split(/\r?\n/);
    let section: "none" | "message" | "rules" = "none";
    const stopRe =
      /^(?:FUENTE DE VERDAD|Si este producto no aparece|Cálculo por 3 o más|El cliente YA eligió|Si el Mensaje inicial|Ritmo consultivo|Continúa atendiendo)/i;
    for (const line of lines) {
      if (/^Mensaje inicial ya enviado al cliente:/i.test(line)) {
        section = "message";
        messageChunk += `${line.replace(/^Mensaje inicial ya enviado al cliente:\s*/i, "")}\n`;
        continue;
      }
      if (/^Reglas específicas de esta promo:/i.test(line)) {
        section = "rules";
        rulesChunk += `${line.replace(/^Reglas específicas de esta promo:\s*/i, "")}\n`;
        continue;
      }
      if (stopRe.test(line.trim())) {
        section = "none";
        continue;
      }
      if (section === "message") messageChunk += `${line}\n`;
      else if (section === "rules") rulesChunk += `${line}\n`;
    }
  } else {
    rulesChunk = raw;
  }

  const combined = `${messageChunk}\n${rulesChunk}`.trim();
  if (!combined) return null;

  const totalsByQty: Record<number, number> = {
    ...extractQtyPricesFromChunk(messageChunk),
    ...extractQtyPricesFromChunk(rulesChunk),
  };

  const giftMatch = combined.match(
    /(\+\s*(?:un\s+)?regalo[^.\n,;]*|con\s+(?:un\s+)?regalo[^.\n,;]*|incluye\s+(?:un\s+)?regalo[^.\n,;]*|de\s+regalo[^.\n,;]*|obsequio[^.\n,;]*)/i,
  );
  const deliveryInfo = analyzePromoFreeDelivery(combined);
  const hasPrices = Object.keys(totalsByQty).length > 0;
  const trimmedRules = rulesChunk.trim();

  if (
    !hasPrices &&
    !giftMatch &&
    !deliveryInfo.freeDelivery &&
    !deliveryInfo.deliveryConditional &&
    !deliveryInfo.freeDeliveryMinQty &&
    !trimmedRules
  ) {
    return null;
  }

  return {
    totalsByQty,
    ...(giftMatch ? { giftNote: giftMatch[1].trim() } : {}),
    freeDelivery: deliveryInfo.freeDelivery,
    ...(deliveryInfo.freeDeliveryMinQty ? { freeDeliveryMinQty: deliveryInfo.freeDeliveryMinQty } : {}),
    ...(deliveryInfo.deliveryConditional ? { deliveryConditional: true } : {}),
    ...(trimmedRules ? { rawRules: trimmedRules } : {}),
  };
}

export function formatActivePromoPrompt(promo: {
  name: string;
  category?: string | null;
  message?: string | null;
  aiContext?: string | null;
  resources?: unknown;
  sentResourceIds?: string[];
}): string {
  const cat = (promo.category || "general").toLowerCase();
  const nicheHint =
    cat === "suplementos"
      ? "Nicho: SUPLEMENTOS (enfoque consultivo en bienestar y objetivo del cliente, sin afirmaciones médicas; hablar de frascos/presentaciones)."
      : cat === "hogar"
        ? "Nicho: PRODUCTOS PARA EL HOGAR (enfoque práctico en utilidad, medidas, colores, facilidad de uso y cantidad de unidades/ambientes/puertas)."
        : null;

  const resources = normalizePromoResources(promo.resources);
  const sentSet = new Set((promo.sentResourceIds || []).map((id) => String(id).trim().toLowerCase()).filter(Boolean));
  const unsentResources = resources.filter((r) => !sentSet.has(r.id.toLowerCase()));
  const sentResources = resources.filter((r) => sentSet.has(r.id.toLowerCase()));
  const resourceLines: string[] = [];
  if (resources.length > 0) {
    resourceLines.push("## Recursos de apoyo disponibles para esta promo");
    if (unsentResources.length > 0) {
      for (const r of unsentResources) {
        const typeLabel = r.type === "video" ? "VIDEO" : r.type === "document" ? "PDF" : "FOTO";
        resourceLines.push(
          `- [[RECURSO:${r.id}]] (${typeLabel}): ${r.title}${r.whenToSend ? ` — Enviar cuando: ${r.whenToSend}` : ""}`,
        );
      }
      resourceLines.push(
        "Regla de uso: incluí `[[RECURSO:id]]` SOLO si el cliente preguntó algo que coincide con ese recurso (nunca lo envíes sin motivo).",
      );
      resourceLines.push(
        "Si el cliente pide un video, foto real o guía que NO está en la lista, NO inventes ni prometas archivos inexistentes: respondé con texto claro si tenés la info, o derivá a una vendedora con [[DERIVAR_HUMANO]].",
      );
    }
    if (sentResources.length > 0) {
      const sentTitles = sentResources.map((r) => `"${r.title}"`).join(", ");
      resourceLines.push(
        `Recursos YA enviados en esta conversación: ${sentTitles}. NUNCA vuelvas a incluir su etiqueta [[RECURSO:...]].`,
      );
      resourceLines.push(
        "Si el cliente vuelve a preguntar lo mismo después de haber recibido ese recurso (p. ej. ignoró la foto o video): primero explicáselo en 2–3 pasos escritos muy simples; si vuelve a insistir o sigue sin entender, derivá a una vendedora con [[DERIVAR_HUMANO]].",
      );
    }
  }

  return [
    `## Promoción activa en esta conversación: ${promo.name}`,
    ...(nicheHint ? [nicheHint] : []),
    ...(promo.message ? [`Mensaje inicial ya enviado al cliente: ${promo.message}`] : []),
    ...(promo.aiContext?.trim() ? [`Reglas específicas de esta promo: ${promo.aiContext.trim()}`] : []),
    "FUENTE DE VERDAD #1: los precios, regalos, condiciones y reglas de esta promoción (en especial 'Reglas específicas de esta promo') tienen PRIORIDAD ABSOLUTA sobre la API web, el inventario y cualquier ejemplo genérico. Si la web muestra un precio viejo distinto, IGNORALO y respetá exactamente los precios y regalos de esta promo.",
    "Si este producto no aparece en el inventario de la web, SÍ lo vendemos según los precios y condiciones de esta promo.",
    "Cálculo por 3 o más unidades (SOLO del mismo producto): si la promo define precios por cantidad del mismo producto y el cliente pide más unidades (3, 4, 5...) sin un precio distinto publicado para esa cantidad, dividí el precio del pack mayor de ESTA promo por su cantidad para obtener el precio unitario promocional y multiplicalo por el total de unidades pedidas. NUNCA sumes 'pack + 1 unidad a precio lleno'. Esta regla NO aplica a combos de productos distintos ni reemplaza un precio explícito publicado para 3 o más unidades.",
    "El cliente YA eligió esta promoción: NUNCA le preguntes qué producto quiere ni le pidas que elija producto; continúa aplicando activamente el Playbook activo en bloques cortos y aireados con líneas en blanco entre ideas (nunca texto amontonado).",
    "Si el Mensaje inicial ya indicó los precios, NO vuelvas a repetir precios ni la lista del flyer salvo que el cliente pregunte el monto.",
    "Ritmo consultivo: aunque el cliente haya entrado por esta promoción, NO lo presiones pidiendo cantidad y ciudad de golpe si todavía no pidió comprar o recién saludó. Primero respondé su duda y hacé 1 pregunta breve sobre su necesidad o uso (salvo que ya haya indicado cuántas unidades quiere o de qué ciudad es).",
    "Continúa atendiendo esta promoción sin repetir innecesariamente la bienvenida ni contradecir sus condiciones.",
    ...resourceLines,
  ].join("\n");
}

async function assertBotOwnership(botId: string, orgId: string) {
  const bot = await prisma.bot.findFirst({ where: { id: botId, orgId }, select: { id: true } });
  if (!bot) throw new Error("Bot no encontrado");
}

async function resolveLocalPromoImage(url?: string | null): Promise<string | null> {
  const trimmed = url?.trim() || "";
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    const cached = await cacheExternalProductImageLocally(trimmed).catch(() => null);
    return cached || trimmed;
  }
  return trimmed;
}

async function resolveLocalPromoExtraImages(list?: string[]): Promise<string[]> {
  const normalized = normalizeExtraImages(list);
  const resolved = await Promise.all(normalized.map((u) => resolveLocalPromoImage(u)));
  return Array.from(new Set(resolved.filter((u): u is string => Boolean(u))));
}

export async function listPromos(botId: string, orgId: string) {
  await assertBotOwnership(botId, orgId);
  const promos = await prisma.botPromo.findMany({
    where: { botId },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });
  return Promise.all(
    promos.map(async (p) => {
      const hasExternalCover = Boolean(p.imageUrl && /^https?:\/\//i.test(p.imageUrl));
      const hasExternalExtras = Array.isArray(p.extraImages) && p.extraImages.some((u) => /^https?:\/\//i.test(u));
      if (!hasExternalCover && !hasExternalExtras) return p;
      const nextImageUrl = hasExternalCover ? await resolveLocalPromoImage(p.imageUrl) : p.imageUrl;
      const nextExtras = hasExternalExtras ? await resolveLocalPromoExtraImages(p.extraImages) : p.extraImages;
      const coverChanged = nextImageUrl !== p.imageUrl;
      const extrasChanged =
        hasExternalExtras && JSON.stringify(nextExtras) !== JSON.stringify(p.extraImages);
      if (coverChanged || extrasChanged) {
        prisma.botPromo
          .update({
            where: { id: p.id },
            data: {
              ...(coverChanged ? { imageUrl: nextImageUrl } : {}),
              ...(extrasChanged ? { extraImages: nextExtras } : {}),
            },
          })
          .catch(() => {});
      }
      return { ...p, imageUrl: nextImageUrl, extraImages: nextExtras };
    }),
  );
}

export async function createPromo(
  botId: string,
  orgId: string,
  data: {
    name: string;
    category?: string | null;
    keywords: string[];
    message: string;
    imageUrl?: string | null;
    extraImages?: string[];
    resources?: PromoResource[];
    aiContext?: string | null;
    isActive?: boolean;
    priority?: number;
  },
) {
  await assertBotOwnership(botId, orgId);
  const [imageUrl, extraImages] = await Promise.all([
    resolveLocalPromoImage(data.imageUrl),
    resolveLocalPromoExtraImages(data.extraImages),
  ]);
  return prisma.botPromo.create({
    data: {
      orgId,
      botId,
      name: data.name.trim(),
      category: data.category?.trim() || "general",
      keywords: data.keywords.map((k) => k.trim()).filter(Boolean),
      message: data.message.trim(),
      imageUrl,
      extraImages,
      resources: normalizePromoResources(data.resources) as any,
      aiContext: data.aiContext?.trim() || null,
      isActive: data.isActive ?? true,
      priority: Number(data.priority) || 0,
    },
  });
}

export async function updatePromo(
  botId: string,
  promoId: string,
  orgId: string,
  data: Partial<{
    name: string;
    category: string;
    keywords: string[];
    message: string;
    imageUrl: string | null;
    extraImages: string[];
    resources: PromoResource[];
    aiContext: string | null;
    isActive: boolean;
    priority: number;
  }>,
) {
  await assertBotOwnership(botId, orgId);
  const existing = await prisma.botPromo.findFirst({ where: { id: promoId, botId } });
  if (!existing) throw new Error("Promo no encontrada");

  const [imageUrl, extraImages] = await Promise.all([
    data.imageUrl !== undefined ? resolveLocalPromoImage(data.imageUrl) : Promise.resolve(undefined),
    data.extraImages !== undefined ? resolveLocalPromoExtraImages(data.extraImages) : Promise.resolve(undefined),
  ]);

  return prisma.botPromo.update({
    where: { id: promoId },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.category !== undefined ? { category: data.category?.trim() || "general" } : {}),
      ...(data.keywords !== undefined ? { keywords: data.keywords.map((k) => k.trim()).filter(Boolean) } : {}),
      ...(data.message !== undefined ? { message: data.message.trim() } : {}),
      ...(imageUrl !== undefined ? { imageUrl } : {}),
      ...(extraImages !== undefined ? { extraImages } : {}),
      ...(data.resources !== undefined ? { resources: normalizePromoResources(data.resources) as any } : {}),
      ...(data.aiContext !== undefined ? { aiContext: data.aiContext?.trim() || null } : {}),
      ...(data.isActive !== undefined ? { isActive: Boolean(data.isActive) } : {}),
      ...(data.priority !== undefined ? { priority: Number(data.priority) || 0 } : {}),
    },
  });
}

export async function deletePromo(botId: string, promoId: string, orgId: string) {
  await assertBotOwnership(botId, orgId);
  const existing = await prisma.botPromo.findFirst({ where: { id: promoId, botId } });
  if (!existing) throw new Error("Promo no encontrada");
  return prisma.botPromo.delete({ where: { id: promoId } });
}

export async function findMatchingPromoForBot(botId: string, text: string) {
  const promos = await prisma.botPromo.findMany({
    where: { botId, isActive: true },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });
  return matchBotPromo(text, promos);
}
