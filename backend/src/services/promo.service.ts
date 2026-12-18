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

/** Devuelve la promo activa con mayor prioridad/coincidencia para el primer mensaje. */
export function matchBotPromo<T extends PromoLike>(text: string, promos: T[]): T | null {
  const normalized = normalizeText(text);
  if (!normalized || !promos.length) return null;

  const active = [...promos]
    .filter((p) => p.isActive && Array.isArray(p.keywords) && p.keywords.length > 0)
    .sort((a, b) => (b.priority || 0) - (a.priority || 0));

  for (const promo of active) {
    const sortedKeywords = [...promo.keywords].sort((a, b) => b.length - a.length);
    if (sortedKeywords.some((kw) => keywordMatches(normalized, kw))) {
      return promo;
    }
  }
  return null;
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
    "Si este producto no aparece en el inventario de la web, SÍ lo vendemos según los precios y condiciones de esta promo.",
    "Cálculo por 3 o más unidades (SOLO del mismo producto): si la promo muestra precios por cantidad de un mismo producto (ej. 1 x 120.000 Gs y 2 x 200.000 Gs = 100.000 Gs c/u) y el cliente pide más unidades (3, 4, 5...) sin un precio distinto publicado para esa cantidad, aplica el precio unitario promocional del tramo más alto a TODAS las unidades (ej. 3 x 300.000 Gs, 4 x 400.000 Gs). NUNCA sumes 'promo de 2 + 1 a precio lleno' (ej. 200.000 + 120.000 = 320.000). Esta regla NO aplica a combos de productos distintos ni reemplaza un precio explícito publicado para 3 o más unidades.",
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
