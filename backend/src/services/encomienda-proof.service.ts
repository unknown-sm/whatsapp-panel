import crypto from "crypto";
import fs from "fs/promises";
import path from "path";
import prisma from "../lib/prisma";
import { matchesDailyDeliveryBarrio } from "./delivery-zones.service";

export interface EncomiendaProofItem {
  id: string;
  imageUrl: string;
  city?: string;
  caption?: string;
  active: boolean;
  createdAt: string;
}

export interface EncomiendaProofConfig {
  enabled: boolean;
  maxPhotosPerChat: number;
  items: EncomiendaProofItem[];
}

export const DEFAULT_ENCOMIENDA_PROOF_CONFIG: EncomiendaProofConfig = {
  enabled: true,
  maxPhotosPerChat: 4,
  items: [],
};

const SETTING_PREFIX = "encomienda_proofs_";
const MAX_PROOF_ITEMS = 30;

export const PARAGUAY_INTERIOR_CITIES = [
  "Concepción",
  "Encarnación",
  "Ciudad del Este",
  "CDE",
  "Pedro Juan",
  "Coronel Oviedo",
  "Caaguazú",
  "Villarrica",
  "Pilar",
  "Salto del Guairá",
  "Caacupé",
  "Paraguarí",
  "San Pedro",
  "Horqueta",
  "San Ignacio",
  "Santa Rita",
  "Hernandarias",
  "Minga Guazú",
  "Presidente Franco",
  "Itapúa",
  "Alto Paraná",
  "Amambay",
  "Boquerón",
  "Filadelfia",
  "Loma Plata",
  "Ayolas",
  "Carapeguá",
  "Piribebuy",
  "Santaní",
  "San Estanislao",
  "Curuguaty",
  "Yby Yaú",
  "Caazapá",
  "Coronel Bogado",
  "Hohenau",
  "Obligado",
  "Bella Vista",
  "Vallemí",
] as const;

const INTERIOR_HINT_RE = /\b(encomienda|interior|agencia|transportadora|abono\s+previo|pago\s+previo|transferencia\s+previa)\b/i;

const DISTRUST_SIGNAL_RE =
  /\b(estafa\w*|carceler[oa]s?|truch[oa]s?|fals[oa]s?|mentira|enga[ñn]\w*|robar|me\s+van\s+a\s+robar|desconfi\w*|no\s+confi\w*|miedo|dud[ao]\w*|seguro\s+que\s+llega|seguro\s+llega|es\s+seguro|son\s+de\s+verdad|son\s+reales|existen|garant[ií]a|c[oó]mo\s+s[eé])\b/i;

const REFERENCE_SIGNAL_RE =
  /\b(referencia\w*|comprobante\w*|boleta\w*|gu[ií]a\w*|prueba\w*|testimonio\w*|env[ií]os?\s+anteriores|encomiendas?\s+anteriores|clientes?\s+anteriores)\b|fotos?\s+(?:de\s+)?(?:encomienda|env[ií]o|paquete|entrega)/i;

const PREPAY_HESITATION_RE =
  /\b(no\s+pago\s+antes|pagar\s+antes|no\s+transfiero|transferir\s+antes|pagar\s+al\s+retirar|al\s+recibir\s+no\s+se\s+puede|contra\s*entrega|primero\s+recibir|cuando\s+llegue\s+pago|por\s+qu[eé]\s+(?:antes|previo))\b/i;

function normalizeText(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

const NORMALIZED_INTERIOR_CITIES = PARAGUAY_INTERIOR_CITIES.map((label) => ({
  label,
  normalized: normalizeText(label),
}));

function matchInteriorCity(text: string): string | undefined {
  const norm = normalizeText(text);
  if (!norm) return undefined;
  for (const city of NORMALIZED_INTERIOR_CITIES) {
    const escaped = city.normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(norm)) {
      return city.label;
    }
  }
  return undefined;
}

const LOCAL_DELIVERY_CITY_RE =
  /\b(?:asuncion|luque|san\s+lorenzo|fernando\s+de\s+la\s+mora|lambare|capiata|j\.?\s*augusto\s+saldivar|julian\s+augusto\s+saldivar|augusto\s+saldivar|j\.?\s*a\.?\s*saldivar|mariano\s+roque\s+alonso|villa\s+elisa|nemby|san\s+antonio|ypane|aregua|itaugua|itagua|limpio)\b/i;

export function stripPromoInteriorBoilerplate(text: string): string {
  return String(text || "")
    .replace(
      /(?:hacemos|realizamos|contamos\s+con)?\s*env[ií]os?\s+(?:para|al)\s+(?:el\s+)?interior(?:\s+del\s+pa[ií]s)?(?:\s+tambi[eé]n)?/gi,
      "",
    )
    .replace(
      /(?:para|al)\s+(?:el\s+)?interior(?:\s+del\s+pa[ií]s)?\s+(?:va|se\s+env[ií]a)?\s*(?:por\s+)?encomienda/gi,
      "",
    );
}

function isLocalDeliveryCityText(text: string): boolean {
  const norm = normalizeText(text);
  if (!norm) return false;
  return LOCAL_DELIVERY_CITY_RE.test(norm) || Boolean(matchesDailyDeliveryBarrio(norm));
}

function isLikelyPromoFlyerMessage(content: string): boolean {
  const raw = String(content || "");
  return /delivery\s+gratis\s+en\s+asunci[oó]n/i.test(raw) && /env[ií]os?\s+(?:para|al)\s+(?:el\s+)?interior/i.test(raw);
}

/**
 * Detecta si la conversación corresponde a encomienda/interior y si el cliente
 * expresó duda sobre pagar por adelantado, pidió referencias o mostró desconfianza.
 */
export function detectInteriorTrustNeed(
  messages: { role: string; content: string }[],
): { isInterior: boolean; needsTrust: boolean; cityHint?: string } {
  const relevant = messages.filter((m) => (m.role === "user" || m.role === "assistant") && m.content?.trim());
  const userMsgs = relevant.filter((m) => m.role === "user");

  // Si el último mensaje del usuario con ciudad indica delivery local (ej. cambió de Areguá -> Asunción),
  // nunca tratar la conversación como interior/encomienda.
  for (let i = userMsgs.length - 1; i >= 0; i -= 1) {
    const content = userMsgs[i].content;
    const hasInterior = Boolean(matchInteriorCity(content));
    const hasLocal = isLocalDeliveryCityText(content);
    if (hasLocal && !hasInterior) {
      return { isInterior: false, needsTrust: false };
    }
    if (hasInterior) break;
  }

  let cityHint: string | undefined;
  for (let i = userMsgs.length - 1; i >= 0; i -= 1) {
    const found = matchInteriorCity(userMsgs[i].content);
    if (found) {
      cityHint = found;
      break;
    }
  }
  if (!cityHint) {
    for (let i = relevant.length - 1; i >= 0; i -= 1) {
      const m = relevant[i];
      if (m.role === "assistant" && isLikelyPromoFlyerMessage(m.content)) continue;
      const found = matchInteriorCity(stripPromoInteriorBoilerplate(m.content));
      if (found) {
        cityHint = found;
        break;
      }
    }
  }

  const sanitizedForInterior = relevant
    .filter((m) => !(m.role === "assistant" && isLikelyPromoFlyerMessage(m.content)))
    .map((m) => (m.role === "assistant" ? stripPromoInteriorBoilerplate(m.content) : m.content))
    .join("\n");
  const isInterior = Boolean(cityHint || INTERIOR_HINT_RE.test(sanitizedForInterior));
  if (!isInterior) {
    return { isInterior: false, needsTrust: false };
  }

  const lastUser = userMsgs[userMsgs.length - 1]?.content || "";
  const recentUsers =
    lastUser.trim().length < 25 ? userMsgs.slice(-2).map((m) => m.content).join("\n") : lastUser;

  const hasTrustSignal =
    DISTRUST_SIGNAL_RE.test(recentUsers) ||
    REFERENCE_SIGNAL_RE.test(recentUsers) ||
    PREPAY_HESITATION_RE.test(recentUsers);

  return {
    isInterior: true,
    needsTrust: hasTrustSignal,
    ...(cityHint ? { cityHint } : {}),
  };
}

/**
 * Selecciona hasta `maxPhotosPerChat` (1..6, por defecto 4) fotos activas de encomiendas pasadas,
 * priorizando primero las que coinciden con la ciudad del cliente.
 */
export function selectEncomiendaProofPhotos(
  config: EncomiendaProofConfig,
  options?: { cityHint?: string; maxCount?: number },
): EncomiendaProofItem[] {
  if (!config?.enabled) return [];
  const active = (config.items || []).filter((item) => item && item.active && item.imageUrl?.trim());
  if (!active.length) return [];

  const limit = Math.min(6, Math.max(1, Math.round(options?.maxCount ?? config.maxPhotosPerChat ?? 4)));
  const normHint = options?.cityHint ? normalizeText(options.cityHint) : "";

  const sorted = [...active].sort((a, b) => {
    if (normHint) {
      const aMatch =
        normalizeText(a.city || "").includes(normHint) || normalizeText(a.caption || "").includes(normHint) ? 1 : 0;
      const bMatch =
        normalizeText(b.city || "").includes(normHint) || normalizeText(b.caption || "").includes(normHint) ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    return new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime();
  });

  return sorted.slice(0, limit);
}

function settingKey(orgId?: string | null): string {
  return `${SETTING_PREFIX}${orgId || "default"}`;
}

function normalizeConfig(raw: any): EncomiendaProofConfig {
  const enabled = typeof raw?.enabled === "boolean" ? raw.enabled : DEFAULT_ENCOMIENDA_PROOF_CONFIG.enabled;
  const maxRaw = Number(raw?.maxPhotosPerChat);
  const maxPhotosPerChat = Number.isFinite(maxRaw)
    ? Math.min(6, Math.max(1, Math.round(maxRaw)))
    : DEFAULT_ENCOMIENDA_PROOF_CONFIG.maxPhotosPerChat;
  const items: EncomiendaProofItem[] = Array.isArray(raw?.items)
    ? raw.items
        .filter((i: any) => i && typeof i.id === "string" && typeof i.imageUrl === "string" && i.imageUrl.trim())
        .slice(0, MAX_PROOF_ITEMS)
        .map((i: any) => ({
          id: i.id,
          imageUrl: String(i.imageUrl).trim(),
          ...(typeof i.city === "string" && i.city.trim() ? { city: i.city.trim() } : {}),
          ...(typeof i.caption === "string" && i.caption.trim() ? { caption: i.caption.trim() } : {}),
          active: typeof i.active === "boolean" ? i.active : true,
          createdAt: typeof i.createdAt === "string" ? i.createdAt : new Date().toISOString(),
        }))
    : [];
  return { enabled, maxPhotosPerChat, items };
}

async function writeConfig(orgId: string | null | undefined, cfg: EncomiendaProofConfig): Promise<EncomiendaProofConfig> {
  const key = settingKey(orgId);
  const clean = normalizeConfig(cfg);
  await prisma.setting.upsert({
    where: { key },
    create: { key, value: JSON.stringify(clean) },
    update: { value: JSON.stringify(clean) },
  });
  return clean;
}

export async function getEncomiendaProofConfig(orgId?: string | null): Promise<EncomiendaProofConfig> {
  const row = await prisma.setting.findUnique({ where: { key: settingKey(orgId) } }).catch(() => null);
  if (!row?.value) return { ...DEFAULT_ENCOMIENDA_PROOF_CONFIG, items: [] };
  try {
    return normalizeConfig(JSON.parse(row.value));
  } catch {
    return { ...DEFAULT_ENCOMIENDA_PROOF_CONFIG, items: [] };
  }
}

export async function saveEncomiendaProofSettings(
  orgId: string,
  input: { enabled?: boolean; maxPhotosPerChat?: number },
): Promise<EncomiendaProofConfig> {
  const current = await getEncomiendaProofConfig(orgId);
  return writeConfig(orgId, {
    ...current,
    ...(typeof input.enabled === "boolean" ? { enabled: input.enabled } : {}),
    ...(input.maxPhotosPerChat !== undefined ? { maxPhotosPerChat: Number(input.maxPhotosPerChat) } : {}),
  });
}

export async function addEncomiendaProofItem(
  orgId: string,
  input: { imageUrl: string; city?: string; caption?: string },
): Promise<{ item: EncomiendaProofItem; config: EncomiendaProofConfig }> {
  const current = await getEncomiendaProofConfig(orgId);
  const item: EncomiendaProofItem = {
    id: crypto.randomUUID(),
    imageUrl: input.imageUrl.trim(),
    ...(input.city?.trim() ? { city: input.city.trim() } : {}),
    ...(input.caption?.trim() ? { caption: input.caption.trim() } : {}),
    active: true,
    createdAt: new Date().toISOString(),
  };
  const nextItems = [item, ...current.items].slice(0, MAX_PROOF_ITEMS);
  const config = await writeConfig(orgId, { ...current, items: nextItems });
  return { item, config };
}

export async function updateEncomiendaProofItem(
  orgId: string,
  itemId: string,
  patch: { city?: string; caption?: string; active?: boolean },
): Promise<EncomiendaProofConfig> {
  const current = await getEncomiendaProofConfig(orgId);
  const nextItems = current.items.map((item) => {
    if (item.id !== itemId) return item;
    return {
      ...item,
      ...(patch.city !== undefined ? { city: patch.city.trim() || undefined } : {}),
      ...(patch.caption !== undefined ? { caption: patch.caption.trim() || undefined } : {}),
      ...(typeof patch.active === "boolean" ? { active: patch.active } : {}),
    };
  });
  return writeConfig(orgId, { ...current, items: nextItems });
}

export async function deleteEncomiendaProofItem(orgId: string, itemId: string): Promise<EncomiendaProofConfig> {
  const current = await getEncomiendaProofConfig(orgId);
  const target = current.items.find((i) => i.id === itemId);
  const nextItems = current.items.filter((i) => i.id !== itemId);
  const saved = await writeConfig(orgId, { ...current, items: nextItems });

  if (target?.imageUrl?.startsWith("/uploads/encomienda-")) {
    const filePath = path.resolve(process.cwd(), "uploads", path.basename(target.imageUrl));
    await fs.unlink(filePath).catch(() => {});
  }
  return saved;
}
