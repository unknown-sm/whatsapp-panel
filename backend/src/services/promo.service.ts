import prisma from "../lib/prisma";

export const MAX_EXTRA_PROMO_IMAGES = 4;

export interface PromoLike {
  id: string;
  name: string;
  category?: string | null;
  keywords: string[];
  message: string;
  imageUrl?: string | null;
  extraImages?: string[];
  aiContext?: string | null;
  isActive: boolean;
  priority: number;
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
  freeDelivery: boolean;
  rawRules?: string;
}

function parseGsAmount(raw: string): number | null {
  const cleaned = raw.trim().toLowerCase();
  const milMatch = cleaned.match(/^(\d{2,3})\s*(?:mil|k)$/);
  if (milMatch) return Number(milMatch[1]) * 1000;
  if (/^\d{1,3}(?:[.,]\d{3})+$/.test(cleaned)) {
    const num = Number(cleaned.replace(/[.,]/g, ""));
    return num >= 10_000 ? num : null;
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
    /(?:^|[\s•\-,(;/])([1-9]|10)\s*(?:(?:unidades?|u\.?|frascos?|filtros?|purificadores?|cajas?|pares?)\s*(?:x|por|es|son|a|=|:)?|(?:x|por|es|son|=|:))\s*(?:gs\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{2,3}\s*(?:mil|k)\b|\d{5,7}|\d{2,3})(?!\s*(?:mg|ml|mcg|g\b|kg|cm|mm|hs\b|horas?|d[ií]as?|cap|c[aá]p|%|años?))/gi;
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
  const freeDelivery = /delivery\s+gratis/i.test(combined);
  const hasPrices = Object.keys(totalsByQty).length > 0;
  const trimmedRules = rulesChunk.trim();

  if (!hasPrices && !giftMatch && !freeDelivery && !trimmedRules) return null;

  return {
    totalsByQty,
    ...(giftMatch ? { giftNote: giftMatch[1].trim() } : {}),
    freeDelivery,
    ...(trimmedRules ? { rawRules: trimmedRules } : {}),
  };
}

export function formatActivePromoPrompt(promo: {
  name: string;
  category?: string | null;
  message?: string | null;
  aiContext?: string | null;
}): string {
  const cat = (promo.category || "general").toLowerCase();
  const nicheHint =
    cat === "suplementos"
      ? "Nicho: SUPLEMENTOS (enfoque consultivo en bienestar y objetivo del cliente, sin afirmaciones médicas; hablar de frascos/presentaciones)."
      : cat === "hogar"
        ? "Nicho: PRODUCTOS PARA EL HOGAR (enfoque práctico en utilidad, medidas, colores, facilidad de uso y cantidad de unidades/ambientes/puertas)."
        : null;

  return [
    `## Promoción activa en esta conversación: ${promo.name}`,
    ...(nicheHint ? [nicheHint] : []),
    ...(promo.message ? [`Mensaje inicial ya enviado al cliente: ${promo.message}`] : []),
    ...(promo.aiContext?.trim() ? [`Reglas específicas de esta promo: ${promo.aiContext.trim()}`] : []),
    "FUENTE DE VERDAD #1: los precios, regalos, condiciones y reglas de esta promoción (en especial 'Reglas específicas de esta promo') tienen PRIORIDAD ABSOLUTA sobre la API web, el inventario y cualquier ejemplo genérico. Si la web muestra un precio viejo distinto, IGNORALO y respetá exactamente los precios y regalos de esta promo.",
    "Si este producto no aparece en el inventario de la web, SÍ lo vendemos según los precios y condiciones de esta promo.",
    "Cálculo por 3 o más unidades (SOLO del mismo producto): si la promo muestra precios por cantidad de un mismo producto (ejemplo ilustrativo de la regla matemática: si fuera 1 x 120.000 Gs y 2 x 200.000 Gs = 100.000 Gs c/u, entonces 3 x 300.000 Gs, 4 x 400.000 Gs; aplicá siempre el precio unitario del tramo más alto de ESTA promo, nunca este ejemplo) y el cliente pide más unidades (3, 4, 5...) sin un precio distinto publicado para esa cantidad, aplica el precio unitario promocional del tramo más alto a TODAS las unidades. NUNCA sumes 'promo de 2 + 1 a precio lleno'. Esta regla NO aplica a combos de productos distintos ni reemplaza un precio explícito publicado para 3 o más unidades.",
    "El cliente YA eligió esta promoción: NUNCA le preguntes qué producto quiere ni le pidas que elija producto; continúa aplicando activamente el Playbook activo en bloques cortos y aireados con líneas en blanco entre ideas (nunca texto amontonado).",
    "Si el Mensaje inicial ya indicó los precios, NO vuelvas a repetir precios ni la lista del flyer salvo que el cliente pregunte el monto.",
    "Ritmo consultivo: aunque el cliente haya entrado por esta promoción, NO lo presiones pidiendo cantidad y ciudad de golpe si todavía no pidió comprar o recién saludó. Primero respondé su duda y hacé 1 pregunta breve sobre su necesidad o uso (salvo que ya haya indicado cuántas unidades quiere o de qué ciudad es).",
    "Continúa atendiendo esta promoción sin repetir innecesariamente la bienvenida ni contradecir sus condiciones.",
  ].join("\n");
}

async function assertBotOwnership(botId: string, orgId: string) {
  const bot = await prisma.bot.findFirst({ where: { id: botId, orgId }, select: { id: true } });
  if (!bot) throw new Error("Bot no encontrado");
}

export async function listPromos(botId: string, orgId: string) {
  await assertBotOwnership(botId, orgId);
  return prisma.botPromo.findMany({
    where: { botId },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });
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
    aiContext?: string | null;
    isActive?: boolean;
    priority?: number;
  },
) {
  await assertBotOwnership(botId, orgId);
  return prisma.botPromo.create({
    data: {
      orgId,
      botId,
      name: data.name.trim(),
      category: data.category?.trim() || "general",
      keywords: data.keywords.map((k) => k.trim()).filter(Boolean),
      message: data.message.trim(),
      imageUrl: data.imageUrl?.trim() || null,
      extraImages: normalizeExtraImages(data.extraImages),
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
    aiContext: string | null;
    isActive: boolean;
    priority: number;
  }>,
) {
  await assertBotOwnership(botId, orgId);
  const existing = await prisma.botPromo.findFirst({ where: { id: promoId, botId } });
  if (!existing) throw new Error("Promo no encontrada");

  return prisma.botPromo.update({
    where: { id: promoId },
    data: {
      ...(data.name !== undefined ? { name: data.name.trim() } : {}),
      ...(data.category !== undefined ? { category: data.category?.trim() || "general" } : {}),
      ...(data.keywords !== undefined ? { keywords: data.keywords.map((k) => k.trim()).filter(Boolean) } : {}),
      ...(data.message !== undefined ? { message: data.message.trim() } : {}),
      ...(data.imageUrl !== undefined ? { imageUrl: data.imageUrl?.trim() || null } : {}),
      ...(data.extraImages !== undefined ? { extraImages: normalizeExtraImages(data.extraImages) } : {}),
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
