import {
  matchesDailyDeliveryBarrio,
  matchesInteriorParaguayCity,
  normalizeCityText,
} from "./delivery-zones.service";

export type ConversationStage = "discovery" | "quoting" | "closing" | "support";
export type ConversationZone = "unknown" | "daily" | "interior";

const DAILY_RE =
  /\b(asuncion|luque|san lorenzo|fernando de la mora|lambare|capiata|j\.?\s*augusto\s+saldivar|julian\s+augusto\s+saldivar|augusto\s+saldivar|j\.?\s*a\.?\s*saldivar|mariano roque alonso|villa elisa|nemby|san antonio|ypane|aregua|itaugua|itagua|limpio)\b/;
const INTERIOR_RE = /\b(encomienda|interior|agencia|transportadora|giro|concepcion|encarnacion|ciudad del este|pedro juan|coronel oviedo|caaguazu|villarrica|pilar|caacupe|paraguari)\b/;

export function detectStageAndZone(messages: { role: string; content: string }[]): {
  stage: ConversationStage;
  zone: ConversationZone;
} {
  const user = messages
    .filter((m) => m.role === "user")
    .map((m) => normalizeCityText(m.content || ""))
    .join(" \n ");
  const all = normalizeCityText(messages.map((m) => m.content || "").join(" \n "));
  const interior = INTERIOR_RE.test(user) || Boolean(matchesInteriorParaguayCity(user));
  const daily = DAILY_RE.test(user) || Boolean(matchesDailyDeliveryBarrio(user));
  const zone: ConversationZone = interior && !daily ? "interior" : daily && !interior ? "daily" : "unknown";

  let stage: ConversationStage = "discovery";
  if (/resumen de tu pedido|me confirmas el pedido/.test(all)) stage = "closing";
  else if (zone !== "unknown" || /\b\d{2,3}\.\d{3}\b/.test(all)) stage = "quoting";
  if (/\b(reclamo|estafa|desconf|no me llego|devolu)/.test(user)) stage = "support";
  return { stage, zone };
}

type Drop = { startsWith: string };

const DROP_WHEN_DAILY: Drop[] = [
  { startsWith: "- PAGOS EN ENCOMIENDA" },
  { startsWith: "- DATOS EN ENCOMIENDA" },
  { startsWith: "- **Desconfianza en pago previo" },
];

const DROP_WHEN_INTERIOR: Drop[] = [
  { startsWith: "- **DELIVERY GRATIS OBLIGATORIO" },
  { startsWith: "- PAGOS EN DELIVERY" },
  { startsWith: "- UBICACIÓN EN DELIVERY" },
];

const DROP_SECTIONS_WHEN_INTERIOR = ["## Reglas de horarios de delivery y MotoBolt"];

/**
 * Quita del prompt las reglas de la zona que NO aplica (p. ej. encomienda si el cliente es de
 * San Lorenzo, o delivery/MotoBolt si es del interior). Solo recorta cuando la zona es clara.
 */
export function pruneSystemPromptForZone(prompt: string, zone: ConversationZone): string {
  if (zone === "unknown") return prompt;
  const drops = zone === "daily" ? DROP_WHEN_DAILY : DROP_WHEN_INTERIOR;
  const dropSections = zone === "interior" ? DROP_SECTIONS_WHEN_INTERIOR : [];
  const lines = prompt.split(/\r?\n/);
  const out: string[] = [];
  let skipping: "bullet" | "section" | null = null;
  for (const line of lines) {
    if (skipping === "section") {
      if (line.startsWith("## ")) skipping = null;
      else continue;
    }
    if (skipping === "bullet") {
      if (/^\s+\S/.test(line) && !line.startsWith("- ")) continue;
      skipping = null;
    }
    if (dropSections.some((h) => line.startsWith(h))) {
      skipping = "section";
      continue;
    }
    if (drops.some((d) => line.startsWith(d.startsWith))) {
      skipping = "bullet";
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

const DROP_SECTIONS_IN_DISCOVERY = [
  "## Reglas de horarios de delivery y MotoBolt",
  "## Secuencia obligatoria de cierre",
  "## Reglas de pago y dirección para el cierre",
  "## Registro automático de pedido confirmado",
];

/** En etapa de consulta inicial (sin señal de compra), quita bloques de cierre/GPS/delivery para evitar que el bot empuje la venta antes de tiempo. */
export function pruneSystemPromptForDiscovery(prompt: string): string {
  const lines = prompt.split(/\r?\n/);
  const out: string[] = [];
  let skipping = false;
  for (const line of lines) {
    if (skipping) {
      if (line.startsWith("## ")) skipping = false;
      else continue;
    }
    if (DROP_SECTIONS_IN_DISCOVERY.some((h) => line.startsWith(h))) {
      skipping = true;
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

const BUYING_INTENT_RE =
  /\b(?:quiero\s*\d+|llevo\s*\d+|dame\s*\d+|\d+\s*(?:quiero|llevo|unidad|unidades|frasco|frascos)|el\s+de\s+\d+|pack\s+de\s+\d+|voy\s+a\s+llevar|me\s+(?:llevo|interesa\s+llevar)|quiero\s+(?:comprar|pedir|el\s+combo|uno|una)|hacer\s+(?:un|el)\s+pedido|c[oó]mo\s+(?:hago\s+para\s+pedir|pido|hacemos|se\s+pide|compro)|mandame|enviame|agendame|pasame\s+(?:uno|una|tu)|confirm[oa]|resumen|dale\s+me\s+sirve|hacen\s+(?:env[ií]o|delivery)|cu[aá]nto\s+(?:cuesta|sale|vale|es)|(?:qu[eé]\s+)?precio|se\s+paga\s+al\s+recibir|formas?\s+de\s+pago|para\s+(?:asuncion|san\s+lorenzo|luque|lambare|fernando|capiata|saldivar|ypane|itaugua|itagua|aregua|limpio|encarnacion|ciudad\s+del\s+este|concepcion|pedro\s+juan|villarrica|coronel\s+oviedo|caaguazu|pilar|caacupe|paraguari))\b/i;

const EXPLICIT_ORDER_DATA_RE =
  /\b(?:quiero\s*\d+|llevo\s*\d+|dame\s*\d+|\d+\s*(?:quiero|llevo|unidad|unidades)|para\s+(?:asuncion|san\s+lorenzo|luque|lambare|fernando|capiata|saldivar|ypane|itaugua|itagua|aregua|limpio|encarnacion|ciudad\s+del\s+este|concepcion|pedro\s+juan|villarrica|coronel\s+oviedo|caaguazu|pilar|caacupe|paraguari)|hacen\s+(?:env[ií]o|delivery)|cu[aá]nto\s+sale\s+el\s+(?:env[ií]o|delivery)|se\s+paga\s+al\s+recibir)\b/i;

const SHORT_QTY_OR_CONFIRM_RE = /^\s*(?:\d{1,2}|uno|una|dos|tres|si|sí|dale|ok|confirmo|listo)\b/i;

/** Devuelve true si el cliente expresó en ese mensaje cantidad, ciudad, logística o intención explícita de pedido/envío. */
export function hasExplicitOrderOrDeliverySignal(text: string): boolean {
  const norm = normalizeCityText(text || "");
  if (!norm) return false;
  return (
    EXPLICIT_ORDER_DATA_RE.test(norm) ||
    DAILY_RE.test(norm) ||
    INTERIOR_RE.test(norm) ||
    Boolean(matchesDailyDeliveryBarrio(norm)) ||
    Boolean(matchesInteriorParaguayCity(norm))
  );
}

/**
 * Devuelve true cuando el cliente está consultando, saludando o preguntando dudas sin haber
 * expresado todavía señal clara de querer comprar/cotizar (entrar en venta solo cuando esté listo).
 */
export function isConsultativeDiscoveryTurn(
  messages: { role: string; content: string }[],
  hasActivePromo = false,
): boolean {
  const userMsgs = messages.filter((m) => m.role === "user" && m.content?.trim());
  if (!userMsgs.length) return false;
  const lastUser = normalizeCityText(userMsgs[userMsgs.length - 1].content || "");
  if (!lastUser) return false;

  // Si ya envió pin GPS o pide foto real (debe derivar a vendedora), no aplicar fase consultiva
  if (/ubicacion gps de whatsapp recibida/i.test(lastUser)) return false;
  if (/\b(?:foto|fotos|imagen|video)\s+(?:real|reales|casera|propia)|\bsin\s+(?:ia|inteligencia\s+artificial)\b/i.test(lastUser)) {
    return false;
  }

  // En el primer mensaje (cuando recién toca el anuncio o saluda con plantilla de Meta tipo
  // "quiero hacer un pedido con delivery"), solo salimos de consulta si ya dijo ciudad, cantidad numérica o preguntó cómo pedir/comprar.
  if (userMsgs.length === 1) {
    if (hasExplicitOrderOrDeliverySignal(lastUser)) return false;
    if (/\b(?:c[oó]mo\s+(?:hago\s+para\s+pedir|pido|hacemos|se\s+pide|compro)|dale\s+me\s+sirve|quiero\s+comprar)\b/i.test(lastUser)) {
      return false;
    }
    if (!hasActivePromo && /\b(?:cu[aá]nto\s+(?:cuesta|sale|vale)|precio)\b/i.test(lastUser)) return false;
    return true;
  }

  if (BUYING_INTENT_RE.test(lastUser)) return false;

  const { stage, zone } = detectStageAndZone(messages);
  if (stage === "closing" || zone !== "unknown") return false;

  // Respuesta corta numérica o confirmación después de que el bot preguntó algo concreto
  if (userMsgs.length >= 2 && SHORT_QTY_OR_CONFIRM_RE.test(lastUser) && !/\?/.test(lastUser)) {
    return false;
  }

  // Preguntas de uso, beneficios, repuestos, ingredientes, cómo funciona, etc.
  if (
    /\?|sirve|funciona|beneficio|como\s+(?:se\s+usa|se\s+instala|tomo|toma)|repuesto|material|dura|garant|recomiend|ayuda|sirve\s+para|quiero\s+saber|info/i.test(
      lastUser,
    )
  ) {
    return true;
  }

  return false;
}

export function buildConsultativeSalesGuidance(
  messages: { role: string; content: string }[],
  hasActivePromo = false,
): string {
  if (!isConsultativeDiscoveryTurn(messages, hasActivePromo)) return "";
  return [
    "## Ritmo de conversación consultiva (PRIORIDAD ABSOLUTA — NO desesperar por vender)",
    "- El cliente todavía NO dijo si quiere comprar ni pidió coordinar entrega: recién está consultando o mirando.",
    "- Respondé cualquier duda que tenga con calidez y explicá **1 o 2 beneficios concretos y útiles** del producto (practicidad, facilidad de uso o bienestar diario sin afirmaciones médicas).",
    "- Preguntale con naturalidad qué necesita saber, cómo lo piensa usar o **en qué lo podés ayudar** (ej.: *'¿Tenés alguna duda sobre cómo funciona o en qué te puedo ayudar?'*).",
    "- **ESTRICTAMENTE PROHIBIDO** en este mensaje pedir *'decime tu zona o dirección'*, *'¿de qué ciudad sos?'*, *'¿cuántos te llevás?'*, ofrecer pack de 2, o decir *'lo coordinamos para el envío'*: recién entrá en venta cuando el cliente pida precio, envío, ciudad o diga que quiere llevar.",
  ].join("\n");
}
