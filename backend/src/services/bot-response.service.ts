import { getParaguayHumanAttentionStatus } from "./ai.service";
import { detectParaguayCityLabel } from "./delivery-zones.service";
import { hasExplicitOrderOrDeliverySignal } from "./prompt-context.service";

const IMAGE_DIRECTIVE = /\[\[IMAGEN:\s*(https?:\/\/[^\s\]]+)\s*\]\]/gi;
const HANDOFF_DIRECTIVE = /\[\[DERIVAR_HUMANO\]\]/gi;
const ORDER_DIRECTIVE = /\[\[PEDIDO_CONFIRMADO:\s*([^\]]+)\]\]/gi;
const ENCOMIENDA_PROOFS_DIRECTIVE = /\[\[ENVIAR_PRUEBAS_ENCOMIENDA\]\]/gi;
const RESOURCE_DIRECTIVE = /\[\[RECURSO:\s*([a-z0-9_-]+)\s*\]\]/gi;
const ORDER_SUMMARY_BLOCK_RE = /resumen\s+de\s+tu\s+pedido/i;
const GPS_MARKER_RE = /\[Ubicación GPS de WhatsApp recibida:/i;
const ASKING_LOCATION_RE = /compart[ií]s\s+tu\s+\*?ubicaci[oó]n|necesito\s+tu\s+\*?ubicaci[oó]n|pas[aá](?:me|nos)\s+tu\s+\*?ubicaci[oó]n|mand(?:a|á|ame)\s+tu\s+\*?ubicaci[oó]n/i;
const FINAL_ORDER_ACK_RE = /ubicaci[oó]n\s+recibida|tu\s+pedido\s+(?:sale|queda\s+(?:confirmado|agendado))|gracias\s+por\s+tu\s+compra|pedido\s+agendado/i;
const CATALOG_REQUEST =
  /\b(?:cat[aá]logo|ver\s+m[aá]s|ver\s+todos|ver\s+todas|todos\s+los\s+productos|todas\s+las\s+opciones|varios\s+productos|varias\s+opciones|muchos\s+productos|muchas\s+opciones|otros\s+productos|otras\s+opciones|comparar\s+(?:productos|opciones|todos)|qu[eé]\s+(?:productos|m[aá]s)\s+tienen)\b/i;
const VISUAL_REQUEST = /\b(foto|fotos|imagen|im[aá]genes|ver|mostr[aá]|mostrame)\b/i;
const GENERIC_PRODUCT_TOKENS = new Set([
  "de", "del", "el", "la", "y", "con", "combo", "producto",
  "caps", "capsulas", "mg", "ml", "gr", "unidad", "unidades", "frasco", "frascos", "precio", "promo",
]);

export type ConversationMessage = { role: string; content: string };
type ProductMedia = { name: string; pageUrl: string; imageUrl: string };
export type ConfirmedOrderData = { summary: string; value: number; city?: string };
export type PendingOrderData = ConfirmedOrderData & { reason: string };

export type PreparedBotResponse = {
  text: string;
  imageUrl: string | null;
  extraImageUrls: string[];
  catalogRequested: boolean;
  escalateToHuman: boolean;
  sendEncomiendaProofs: boolean;
  requestedResourceIds: string[];
  confirmedOrder: ConfirmedOrderData | null;
  pendingOrder: PendingOrderData | null;
  customerName?: string | null;
};

function normalize(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function productMediaFromKnowledge(knowledge: string): ProductMedia[] {
  const pattern = /^[ \t]*PRODUCTO:[ \t]*(.+?)[ \t]*\r?\n[ \t]*FICHA_PRODUCTO:[ \t]*(\S+)[ \t]*\r?\n[ \t]*IMAGEN_PRODUCTO:[ \t]*(\S+)[ \t]*$/gm;
  return [...knowledge.matchAll(pattern)].map((match) => ({
    name: match[1], pageUrl: match[2], imageUrl: match[3],
  }));
}

/** Devuelve un producto solo si hay un único ganador; exige al menos una palabra alfabética completa (no números sueltos). */
function bestProductMatch(text: string, products: ProductMedia[]): ProductMedia | null {
  const normalized = normalize(text);
  const textWords = new Set(normalized.split(" ").filter(Boolean));
  const scores = products.map((product) => {
    const tokens = Array.from(
      new Set(
        normalize(product.name)
          .split(" ")
          .filter((token) => token && !GENERIC_PRODUCT_TOKENS.has(token)),
      ),
    );
    const matched = tokens.filter((token) => textWords.has(token));
    const hasAlphaMatch = matched.some((token) => /[a-z]{3,}/.test(token));
    const score = hasAlphaMatch ? matched.length : 0;
    return { product, score };
  }).filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scores.length || (scores.length > 1 && scores[0].score === scores[1].score)) return null;
  return scores[0].product;
}

function selectedOption(userMessage: string): number | null {
  const normalized = normalize(userMessage);
  const numeric = normalized.match(/^(?:(?:el|la|opcion) )?(\d{1,2})$/);
  if (numeric) return Number(numeric[1]);
  const ordinals: Record<string, number> = { primero: 1, primera: 1, segundo: 2, segunda: 2, tercero: 3, tercera: 3 };
  const ordinal = normalized.match(/^(?:(?:el|la) )?(primero|primera|segundo|segunda|tercero|tercera)$/);
  return ordinal ? ordinals[ordinal[1]] : null;
}

/** Resuelve “1” contra la última lista numerada que vio el cliente. */
function productFromNumberedList(userMessage: string, history: ConversationMessage[], products: ProductMedia[]): ProductMedia | null {
  const option = selectedOption(userMessage);
  if (!option) return null;
  const lastAssistant = [...history].reverse().find((message) => message.role === "assistant");
  if (!lastAssistant) return null;
  for (const line of lastAssistant.content.split(/\r?\n/)) {
    const match = line.match(/^\s*[-*]*\s*(\d{1,2})(?:\s*[.)]|\uFE0F?\u20E3)/);
    if (Number(match?.[1]) === option) return bestProductMatch(line, products);
  }
  return null;
}

function stripOverusedSmiley(text: string): string {
  return text
    .replace(/([ \t]*)😊\uFE0F?([ \t]*)/g, (_m, before: string, after: string) =>
      before && after ? " " : "",
    )
    .replace(/[ \t]+([.,!?;:])/g, "$1")
    .replace(/[ \t]+\n/g, "\n");
}

function normalizeVendedoraWording(text: string): string {
  const replacement = (match: string) => (/^[UA]/.test(match) ? "Una vendedora" : "una vendedora");
  return text
    .replace(/\buna\s+vendedora\s+humana\b/gi, replacement)
    .replace(/\buna\s+persona\s+humana\b/gi, replacement)
    .replace(/\bun\s+(?:asesor|agente|representante)\s+humano\b/gi, replacement)
    .replace(/\b(?:un\s+)?asesor\s+humano\b/gi, replacement)
    .replace(/\bun\s+humano\b/gi, replacement);
}

function normalizeMarkdownBullets(text: string): string {
  return text.replace(/^([ \t]*)\*[ \t]+/gm, "$1• ");
}

function distinctiveTokens(name: string): string[] {
  return Array.from(
    new Set(
      normalize(name)
        .split(" ")
        .filter((token) => token && !GENERIC_PRODUCT_TOKENS.has(token)),
    ),
  );
}

const UNAVAILABLE_LINE_RE = /\b(?:agotad[oa]s?|sin\s+stock|no\s+(?:tenemos|hay)|no\s+est[aá]\s+disponible)\b/i;
const DISAMBIGUATION_QUESTION_RE =
  /¿[^?\n]*(?:\bcu[aá]l(?:es)?\b|\bte\s+refer[ií]s\b|\beleg[ií]\b|\bprefer[ií]s\b|\bquer[eé]s\s+ver\b)/i;
const PRICE_LINE_RE = /\d[\d.]*\s*Gs/i;

/**
 * Cuando el cliente pregunta por 1 o 2 productos concretos y la IA omite [[IMAGEN:...]],
 * detecta hasta 2 productos disponibles mencionados en la respuesta (ignorando líneas de
 * productos agotados y preguntas puras de desambiguación) sin repetir fotos ya mostradas.
 */
function extractAvailableProductsInReplyFallback(
  reply: string,
  history: ConversationMessage[],
  products: ProductMedia[],
  maxImages = 2,
): ProductMedia[] {
  if (!products.length || !reply.trim()) return [];
  if (ORDER_SUMMARY_BLOCK_RE.test(reply) || FINAL_ORDER_ACK_RE.test(reply)) {
    return [];
  }

  const cleanLines = reply
    .replace(IMAGE_DIRECTIVE, "")
    .replace(HANDOFF_DIRECTIVE, "")
    .replace(ORDER_DIRECTIVE, "")
    .replace(ENCOMIENDA_PROOFS_DIRECTIVE, "")
    .replace(RESOURCE_DIRECTIVE, "")
    .split(/\r?\n/)
    .filter((line) => line.trim() && !UNAVAILABLE_LINE_RE.test(line));

  if (!cleanLines.length) return [];

  const availableText = cleanLines.join("\n");
  // Si solo pregunta cuál opción quiere sin estar cotizando un producto disponible, no adivinar foto.
  if (DISAMBIGUATION_QUESTION_RE.test(availableText) && !PRICE_LINE_RE.test(availableText)) {
    return [];
  }

  const matchedProducts: ProductMedia[] = [];
  const seenUrls = new Set<string>();

  for (const line of cleanLines) {
    if (DISAMBIGUATION_QUESTION_RE.test(line) && !PRICE_LINE_RE.test(line)) continue;
    const lineMatch = bestProductMatch(line, products);
    if (lineMatch && !seenUrls.has(lineMatch.imageUrl)) {
      seenUrls.add(lineMatch.imageUrl);
      matchedProducts.push(lineMatch);
    }
  }

  if (matchedProducts.length === 0) {
    const singleMatch = bestProductMatch(availableText, products);
    if (singleMatch) {
      const replyWords = new Set(normalize(availableText).split(" ").filter(Boolean));
      const matchedTokens = new Set(distinctiveTokens(singleMatch.name));
      const mentionsSecondProduct = products.some((other) => {
        if (other.imageUrl === singleMatch.imageUrl) return false;
        return distinctiveTokens(other.name).some(
          (token) => token.length >= 4 && !matchedTokens.has(token) && replyWords.has(token),
        );
      });
      if (!mentionsSecondProduct) {
        matchedProducts.push(singleMatch);
      }
    }
  }

  const alreadyShowcased = new Set<string>();
  for (const msg of history) {
    if (msg.role !== "assistant") continue;
    for (const line of (msg.content || "").split(/\r?\n/)) {
      if (UNAVAILABLE_LINE_RE.test(line)) continue;
      const hit = bestProductMatch(line, products);
      if (hit) alreadyShowcased.add(hit.imageUrl);
    }
    const wholeHit = bestProductMatch(msg.content || "", products);
    if (wholeHit) alreadyShowcased.add(wholeHit.imageUrl);
  }

  return matchedProducts
    .filter((p) => !alreadyShowcased.has(p.imageUrl))
    .slice(0, maxImages);
}

const IMPLICIT_VENDEDORA_HANDOFF_RE =
  /\b(?:una|nuestra)\s+vendedora\s+(?:te|le|se)\s+(?:lo\s+)?(?:va\s+a\s+)?(?:pasar|pasa|pasar[aá]|enviar|env[ií]a|enviar[aá]|mandar|manda|mandar[aá]|ayudar|ayuda|ayudar[aá]|atender|atiende|atender[aá]|escribir|escribe|escribir[aá]|contactar|contacta|contactar[aá]|confirmar|confirma|confirmar[aá]|responder|responde|responder[aá]|continuar[aá]\s+atendi[eé]ndote|cont[aá]ctate)\b|\b(?:una|nuestra)\s+vendedora\s+continuar[aá]\s+atendi[eé]ndote\b/i;
const CONDITIONAL_VENDEDORA_OFFER_RE =
  /¿\s*(?:quer[eé]s|dese[aá]s|te\s+gustar[ií]a|prefer[ií]s)\s+que\s+(?:una|nuestra)\s+vendedora|\bsi\s+(?:quer[eé]s|prefer[ií]s|necesit[aá]s)[^.\n]*\bvendedora\b|\bav[ií]same\s+si\s+quer[eé]s\b/i;
const TRAILING_SALES_QUESTION_RE =
  /(?:mientras\s+tanto[^?\n]*\?|\b(?:cu[aá]ntas?\s+(?:unidades|frascos)|de\s+qu[eé]\s+ciudad|te\s+dejo\s+anotad|me\s+confirm[aá]s\s+(?:el\s+pedido|para)|confirm[aá]s\s+el\s+pedido|me\s+pas[aá]s\s+tu\s+\*?nombre|nombre\s+y\s+apellido|quer[eé]s\s+llevar|te\s+llev[aá]s|llev[aá]s\s+1\s+o\s+2|para\s+agendar(?:lo|te)?|cerramos\s+el\s+pedido)[^?\n]*\?)/i;

function inferImplicitHandoff(normalizedText: string): boolean {
  if (!IMPLICIT_VENDEDORA_HANDOFF_RE.test(normalizedText)) return false;
  if (CONDITIONAL_VENDEDORA_OFFER_RE.test(normalizedText)) return false;
  return true;
}

/** Cuando ya derivó a una vendedora, elimina preguntas finales de venta/cierre para no seguir insistiendo. */
function stripTrailingSalesPushOnHandoff(text: string, escalateToHuman: boolean): string {
  if (!escalateToHuman || !text.includes("?")) return text;
  const paragraphs = text.split(/\n{2,}/);
  const kept: string[] = [];
  for (let i = 0; i < paragraphs.length; i += 1) {
    let p = paragraphs[i];
    if (i >= paragraphs.length - 2 && TRAILING_SALES_QUESTION_RE.test(p)) {
      p = p
        .replace(/\s*(?:mientras\s+tanto[,:\s]*)?¿[^?]*\b(?:ciudad|unidad(?:es)?|frascos?|anotad[oa]|confirm[aá]s|nombre|llevar|llev[aá]s|agendar|pedido)\b[^?]*\?/gi, "")
        .replace(/\s*¿[^?]*\?/g, (q) => (TRAILING_SALES_QUESTION_RE.test(q) ? "" : q))
        .replace(/\s*\n+\s*$/, "")
        .trim();
    }
    if (p) kept.push(p);
  }
  return kept.join("\n\n").trim();
}

const OPENER_PUSH_SENTENCE_RE =
  /(?:el\s+delivery\s+gratis\s+ya\s+va\s+incluido[^.\n!?]*[.!?]?|delivery\s+gratis\s+(?:desde\s+1|en\s+asunci[oó]n)[^.\n!?]*[.!?]?|¡?qu[eé]\s+bueno(?:,\s*|\s+que\s+)(?:quer[eé]s\s+llevarte|lo\s+coordinamos)[^.\n!?]*[.!?]?|(?:decime|pasame|indicame|mandame)\s+tu\s+(?:zona|direcci[oó]n|ciudad|ubicaci[oó]n)[^.\n!?]*[.!?]?|[^.\n!?]*\b(?:te\s+confirmo\s+todo\s+para\s+el\s+env[ií]o|coordinamos\s+al\s+toque)\b[^.\n!?]*[.!?]?|\([^)]*(?:pack\s+de\s+2|1\s+o\s+(?:el\s+)?(?:pack\s+de\s+)?2|ahorro)[^)]*\))/gi;
const OPENER_PUSH_QUESTION_RE =
  /¿[^?]*\b(?:cu[aá]ntos?|cu[aá]ntas?|te\s+gustar[ií]a\s+llevar|te\s+llev[aá]s|quer[eé]s\s+llevar|1\s+o\s+2|pack\s+de\s+2|de\s+qu[eé]\s+ciudad|desde\s+qu[eé]\s+ciudad|qu[eé]\s+zona|cu[aá]l\s+es\s+tu\s+(?:zona|direcci[oó]n|ciudad))\b[^?]*\?/gi;

/**
 * Evita que el bot suene apurado por vender (p. ej. "Decime tu zona o dirección",
 * "¿Cuántos te gustaría llevar?", "Tenés el de 1 o el pack de 2") cuando el cliente aún no dio señal de compra.
 */
export function sanitizePromoOpenerText(
  text: string,
  options: { userMessage: string; category?: string | null },
): string {
  const raw = String(text || "").trim();
  if (!raw || hasExplicitOrderOrDeliverySignal(options.userMessage)) return raw;

  const hadPush = OPENER_PUSH_SENTENCE_RE.test(raw) || OPENER_PUSH_QUESTION_RE.test(raw);
  OPENER_PUSH_SENTENCE_RE.lastIndex = 0;
  OPENER_PUSH_QUESTION_RE.lastIndex = 0;
  if (!hadPush) return raw;

  let cleaned = raw
    .replace(OPENER_PUSH_SENTENCE_RE, "")
    .replace(OPENER_PUSH_QUESTION_RE, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  // Si solo quedó un saludo corto con emojis ("¡Hola! 🎉 🚚") sin contenido útil, reemplazar por saludo consultivo real
  const withoutGreetingAndEmoji = cleaned
    .replace(/^[¡!]?\s*(?:hola|buenas?|buen\s+d[ií]a|buenas\s+(?:tardes|noches))\b[!.¡?\s]*/gi, "")
    .replace(/[\p{Emoji_Presentation}\p{Extended_Pictographic}\s.,!?;:🚚🎉👋💧🌿✨]+/gu, "")
    .trim();
  if (!withoutGreetingAndEmoji) {
    cleaned = "";
  }

  const cat = String(options.category || "").toLowerCase();
  const gentleFollowUp =
    cat === "suplementos"
      ? "¿Tenés alguna duda o para qué objetivo puntual lo buscás? 🌿"
      : "¿Tenés alguna duda sobre cómo funciona o en qué te puedo ayudar? 💧";

  if (!cleaned) {
    return cat === "suplementos"
      ? `¡Hola! Ahí te pasé toda la info para que la veas tranquila.\n\n${gentleFollowUp}`
      : `¡Hola! Ahí te pasé las fotos para que lo veas bien.\n\n${gentleFollowUp}`;
  }
  if (!/\?/.test(cleaned)) {
    return `${cleaned}\n\n${gentleFollowUp}`;
  }
  return cleaned;
}

function normalizeOffHoursHandoffTiming(
  text: string,
  escalateToHuman: boolean,
  options?: { now?: Date; humanOpenHour?: number; humanCloseHour?: number },
): string {
  if (!escalateToHuman) return text;
  const attn = getParaguayHumanAttentionStatus(options?.now, {
    openHour: options?.humanOpenHour,
    closeHour: options?.humanCloseHour,
  });
  if (attn.isOpen) return text;
  return text.replace(
    /\b(?:enseguida|en\s+seguida|ahora\s+mismo|en\s+unos\s+minutos|en\s+breve)\b/gi,
    attn.handoffPhrase,
  );
}

function cleanMarkdownField(raw: string): string {
  return raw.replace(/\*/g, "").trim();
}

const GENERIC_CONTACT_NAME_RE =
  /^(?:ubicacion compartida|ubicacion recibida|ubicacion gps|pin gps|enlace de google maps|google maps|sin nombre|cliente|desconocido|contacto|imagen|imagen recibida|foto|audio|audio recibido|mensaje de voz|video|video recibido|sticker|sticker recibido|documento|documento recibido|archivo|comprobante|reaccion|pago al recibir|delivery gratis|pedido confirmado)$/;

export function isGenericOrEmojiContactName(name?: string | null): boolean {
  const clean = (name || "").trim();
  if (!clean) return true;
  if (/^[\d\s+\-()]+$/.test(clean)) return true;
  if (!/[a-zA-ZÀ-ÿ]{2,}/.test(clean)) return true;
  const norm = normalize(clean).replace(/\s+/g, " ").trim();
  return GENERIC_CONTACT_NAME_RE.test(norm);
}

export function extractCustomerNameFromOrderSummary(text: string): string | null {
  const match = String(text || "").match(/^[•*\-\s]*\*?\s*Nombre(?:\s+y\s+apellido)?\s*:?\s*\*?\s*(.+)$/im);
  if (!match?.[1]) return null;
  const cleaned = cleanMarkdownField(match[1]).replace(/^[<\[("']+|[>\]"']+$/g, "").trim();
  if (!cleaned || cleaned.length > 80) return null;
  if (/^(nombre|cliente|sin\s+nombre|no\s+indicado|pendiente)$/i.test(cleaned)) return null;
  if (isGenericOrEmojiContactName(cleaned)) return null;
  return cleaned;
}

const NAME_PARTICLES = new Set(["de", "del", "la", "las", "los", "da", "dos"]);

const NAME_STOPWORDS = new Set([
  "de", "del", "la", "el", "los", "las", "da", "dos", "en", "para", "por", "con", "sin",
  "cliente", "asuncion", "luque", "capiata", "augusto", "saldivar", "san", "lorenzo", "lambare",
  "fernando", "mora", "mariano", "roque", "alonso", "nemby", "villa", "elisa",
  "limpio", "itagua", "itaugua", "ypane", "aregua", "encarnacion", "concepcion",
  "ciudad", "este", "oviedo", "villarrica", "caaguazu", "quiero", "necesito",
  "busco", "precio", "cuanto", "cuesta", "si", "no", "dale", "ok", "buenas", "buen",
  "dia", "dias", "tardes", "noches", "perfecto", "genial", "excelente", "claro", "bueno",
  "listo", "hecho", "enviado", "asimismo", "exacto", "correcto", "entiendo", "espero",
  "favor", "muchas", "saludos", "bendiciones", "qr", "alias", "banco", "cuenta", "agencia",
  "retiro", "retirar", "centro", "ruta", "cuadra", "esquina", "frente", "cerca", "porton",
  "color", "dpto", "piso", "ayer", "quien", "recibe", "mismo", "misma", "nombre", "apellido",
  "celular", "telefono",
  "hola", "confirmo", "confirmado", "gracias", "delivery", "encomienda",
  "efectivo", "transferencia", "unidades", "unidad", "combo", "combos",
  "potasio", "magnesio", "vitamina", "omega", "espirulina", "berberina", "filtro",
  "casa", "trabajo", "tarde", "manana", "hoy", "lunes", "martes", "miercoles",
  "jueves", "viernes", "sabado", "domingo", "porque", "tengo", "estoy", "soy",
  "ubicacion", "compartida", "compartido", "recibida", "recibido", "gps", "mapa",
  "maps", "google", "enlace", "link", "direccion", "barrio", "calle", "imagen",
  "foto", "audio", "video", "sticker", "documento", "archivo", "comprobante",
  "reaccion", "voz", "mensaje", "envio", "pago", "recibir", "gratis", "pedido",
  "producto", "purificador", "repuesto", "capsulas", "frasco", "caja", "pack",
  "promo", "descuento", "noche", "horario", "despues", "antes", "ahora", "luego",
]);

const NAME_QUESTION_RE =
  /(?:nombre\s+y\s+apellido|nombre\s+completo|a\s+nombre\s+de\s+qui[eé]n|c[oó]mo\s+te\s+llam[aá]s|(?:tu|su|el)\s+\*?nombre|pas[aá](?:me|s)?\s+(?:tu\s+|su\s+|el\s+)?(?:ubicaci[oó]n\s+y\s+(?:tu\s+|el\s+)?)?nombre|nombre\s+(?:para\s+anotar|de\s+qui[eé]n\s+recibe|y\s+(?:ubicaci[oó]n|ciudad|tel[eé]fono|cel|direcci[oó]n))|qui[eé]n\s+recibe)/i;

function stripEmojiAndControls(text: string): string {
  return String(text || "")
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isCleanPersonNamePhrase(candidate: string, allowSingleWord = false): boolean {
  const cleaned = stripEmojiAndControls(candidate);
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length === 1) {
    if (!allowSingleWord) return false;
    const w = words[0];
    if (!/^[A-Za-zÀ-ÿ'-]{3,20}$/.test(w)) return false;
    const normW = normalize(w);
    return !NAME_STOPWORDS.has(normW) && !NAME_PARTICLES.has(normW);
  }
  if (words.length < 2 || words.length > 5) return false;
  if (/[?\d@/\\[\]{}]/.test(cleaned)) return false;
  let nonParticleCount = 0;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!/^[A-Za-zÀ-ÿ'-]{2,25}$/.test(w)) return false;
    const normW = normalize(w);
    const isInterior = i > 0 && i < words.length - 1;
    if (NAME_PARTICLES.has(normW)) {
      if (!isInterior) return false;
      continue;
    }
    if (NAME_STOPWORDS.has(normW)) return false;
    nonParticleCount += 1;
  }
  return nonParticleCount >= 2 && nonParticleCount <= 4;
}

function formatPersonNameCase(raw: string): string {
  const words = stripEmojiAndControls(raw).split(/\s+/).filter(Boolean);
  return words
    .map((w, idx) => {
      const normW = normalize(w);
      if (idx > 0 && idx < words.length - 1 && NAME_PARTICLES.has(normW)) {
        return w.toLowerCase();
      }
      return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
    })
    .join(" ");
}

function stripTrailingParaguayCity(candidate: string): string {
  const words = candidate.split(/\s+/).filter(Boolean);
  const maxTail = Math.min(4, words.length - 2);
  for (let tailLen = maxTail; tailLen >= 1; tailLen -= 1) {
    const tail = words.slice(words.length - tailLen).join(" ");
    if (detectParaguayCityLabel(tail)) {
      return words.slice(0, words.length - tailLen).join(" ").trim();
    }
  }
  return candidate;
}

function cleanNameCandidate(raw: string): string {
  return stripEmojiAndControls(raw)
    .replace(/\*/g, "")
    .replace(/^(?:es|a\s+nombre\s+de|soy|nombre(?:\s+y\s+apellido|\s+completo)?|cliente)\s*:?\s*/i, "")
    .replace(/\s*(?:cel\.?|tel\.?|ci\.?|c\.i\.?|n[úu]mero)\s*[:.]?\s*\d.*$/i, "")
    .replace(/\s+(?:\+?595|0?9\d{2})[\d\s\-]{5,}$/i, "")
    .replace(/[.,;:!]+$/g, "")
    .trim();
}

/**
 * Extrae nombre y apellido desde el mensaje del cliente cuando:
 * 1) Incluye línea estructurada ("Nombre: María González")
 * 2) Se presenta explícitamente ("Me llamo Juan Pérez", "Soy María González")
 * 3) Responde tras pedirle el nombre (aunque haya habido mensajes intermedios como GPS o ciudad)
 */
export function extractCustomerNameFromMessage(
  userMessage: string,
  history: ConversationMessage[] = [],
  options?: { allowSingleWord?: boolean },
): string | null {
  const raw = String(userMessage || "").trim();
  if (!raw || raw.length > 500) return null;
  if (/^\[?(?:ubicaci[oó]n|audio|imagen|foto|video|sticker|documento|reacci[oó]n)\s*\]?$/i.test(raw)) return null;
  if (/^\[Ubicación GPS de WhatsApp recibida:/i.test(raw)) return null;

  const allowSingle = Boolean(options?.allowSingleWord);

  // 1) Línea explícita "Nombre: ..." en cualquier mensaje (no requiere pregunta previa)
  const labelMatch = raw.match(
    /^[•*\-\s]*\*?\s*(?:nombre(?:\s+y\s+apellido|\s+completo)?|a\s+nombre\s+de)\s*:\s*\*?\s*(.+)$/im,
  );
  if (labelMatch?.[1]) {
    const base = cleanNameCandidate(labelMatch[1].split(/[,;\-/|]+/)[0] || labelMatch[1]);
    const withoutCity = stripTrailingParaguayCity(base);
    for (const cand of [base, withoutCity]) {
      if (cand && isCleanPersonNamePhrase(cand, allowSingle)) {
        const formatted = formatPersonNameCase(cand);
        if (!isGenericOrEmojiContactName(formatted)) return formatted;
      }
    }
  }

  // 2) Presentación explícita ("Me llamo ...", "Mi nombre es ...", "Soy ...")
  const explicitMatch = raw.match(
    /\b(?:me\s+llamo|mi\s+nombre(?:\s+y\s+apellido|\s+completo)?\s+es|soy)\s+([A-ZÁÉÍÓÚÑa-záéíóúñ]{2,}(?:\s+[A-ZÁÉÍÓÚÑa-záéíóúñ]{2,}){0,4})/i,
  );
  if (explicitMatch?.[1]) {
    const candidate = cleanNameCandidate(explicitMatch[1]);
    const withoutCity = stripTrailingParaguayCity(candidate);
    for (const cand of [candidate, withoutCity]) {
      if (cand && isCleanPersonNamePhrase(cand, allowSingle)) {
        const formatted = formatPersonNameCase(cand);
        if (!isGenericOrEmojiContactName(formatted)) return formatted;
      }
    }
  }

  // 3) Respuesta tras pregunta de nombre en los últimos 3 mensajes del asistente
  const recentAssistantMessages = history
    .filter((m) => m.role === "assistant")
    .slice(-3);
  if (!recentAssistantMessages.some((m) => NAME_QUESTION_RE.test(m.content || ""))) {
    return null;
  }

  const firstLine = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l && !/^\[?(?:ubicaci[oó]n|audio|imagen|foto|video|sticker|documento|reacci[oó]n)\b/i.test(l));
  if (!firstLine) return null;

  const fullCand = cleanNameCandidate(firstLine);
  const firstPart = cleanNameCandidate(firstLine.split(/[,;\-/|]+/)[0] || "");
  const fullNoCity = fullCand ? stripTrailingParaguayCity(fullCand) : "";
  const firstNoCity = firstPart ? stripTrailingParaguayCity(firstPart) : "";

  const candidates: Array<{ value: string; allowSingle: boolean }> = [
    { value: fullCand, allowSingle },
    { value: firstPart, allowSingle },
  ];
  if (fullNoCity && fullNoCity !== fullCand) {
    candidates.push({ value: fullNoCity, allowSingle: false });
  }
  if (firstNoCity && firstNoCity !== firstPart) {
    candidates.push({ value: firstNoCity, allowSingle: false });
  }

  for (const { value: cand, allowSingle: allowOne } of candidates) {
    if (!cand) continue;
    if (isCleanPersonNamePhrase(cand, allowOne)) {
      const formatted = formatPersonNameCase(cand);
      if (!isGenericOrEmojiContactName(formatted)) return formatted;
    }
  }
  return null;
}

const BIO_OR_BUSINESS_NAME_RE =
  /\b(?:dios|jesus|cristo|bendecid[oa]|fe|amor|corazon|nada\s+mas|solo\s+dios|familia|hogar|eventos|decoracion\w*|tienda|store|shop|novedades|comercial|importadora|distribuidora|ferreteria|farmacia|peluqueria|estetica|consultorio|clinica|estudio|servicios|construccion|repuestos|taller|barberia|salon|spa|bazar|mercado|minimarket|despensa|bodega|restaurant\w*|pizzeria|hamburgueseria|boutique|moda|calzados|joyeria|celulares|electronica|import|s\.?a\.?|s\.?r\.?l\.?|oficial|py|paraguay|asuncion|luque|capiata|san\s+lorenzo)\b/i;

const BIO_PHRASE_CONNECTOR_RE = /\b(?:y|e|sin|con|mas|nada|solo|todo|para|por|mi|tu|su)\b/;

export function isWhatsAppBioOrBusinessName(name?: string | null): boolean {
  const clean = (name || "").trim();
  if (!clean) return false;
  if (/\p{Extended_Pictographic}/u.test(clean)) return true;
  const norm = normalize(clean).replace(/\s+/g, " ").trim();
  if (BIO_OR_BUSINESS_NAME_RE.test(norm)) return true;
  const words = norm.split(/\s+/).filter(Boolean);
  if (words.length >= 4 && BIO_PHRASE_CONNECTOR_RE.test(norm)) return true;
  return false;
}

/**
 * Decide si actualizar el nombre guardado del contacto en el CRM:
 * - Siempre si el nombre actual es genérico, vacío, solo números o emojis (ej. ".", "🤍", "Ubicación Compartida").
 * - Si el nombre actual es una sola palabra / apodo de WhatsApp (ej. "Selva", "franky")
 *   y el nuevo es un nombre completo de 2+ palabras.
 * - Si el perfil de WhatsApp es una frase/bio, negocio o trae emojis (ej. "Solo Dios Y Nada Más.", "Sady Eventos", "Nathy B 💋")
 *   y el nuevo es un nombre completo de 2+ palabras.
 * - Nunca sobreescribe un nombre completo ya guardado (ej. "Paola Ríos").
 */
export function shouldUpgradeContactName(
  currentName?: string | null,
  extractedName?: string | null,
): boolean {
  const next = (extractedName || "").trim();
  if (!next || isGenericOrEmojiContactName(next)) return false;

  const cur = (currentName || "").trim();
  if (isGenericOrEmojiContactName(cur)) return true;

  const curWords = normalize(cur).split(/\s+/).filter(Boolean);
  const nextWords = normalize(next).split(/\s+/).filter(Boolean);
  if (curWords.length === 1 && nextWords.length >= 2) {
    return true;
  }
  if (nextWords.length >= 2 && isWhatsAppBioOrBusinessName(cur)) {
    return true;
  }

  return false;
}

function parseOrderSummaryFields(text: string): ConfirmedOrderData | null {
  const productMatch = text.match(/^[•*\-\s]*\*?\s*Producto\s*:?\s*\*?\s*(.+)$/im);
  if (!productMatch?.[1]) return null;
  const summary = cleanMarkdownField(productMatch[1]);
  if (!summary) return null;

  const cityMatch = text.match(/^[•*\-\s]*\*?\s*Ciudad\s*:?\s*\*?\s*(.+)$/im);
  const city = cityMatch?.[1] ? cleanMarkdownField(cityMatch[1]).replace(/[.)]+$/, "").trim() : undefined;

  const priceMatch = text.match(/^[•*\-\s]*\*?\s*Precio\s*:?\s*\*?\s*(.+)$/im);
  let value = 0;
  if (priceMatch?.[1]) {
    const numMatch = priceMatch[1].match(/(\d[\d.]*)/);
    if (numMatch?.[1]) {
      value = Number(numMatch[1].replace(/\./g, "")) || 0;
    }
  }

  return { summary, value, ...(city ? { city } : {}) };
}

/**
 * Respaldo determinista: si el LLM confirma el cierre tras recibir la ubicación GPS
 * pero olvida emitir [[PEDIDO_CONFIRMADO:...]], reconstruye el pedido desde el
 * último "Resumen de tu pedido" confirmado en el historial.
 */
function inferConfirmedOrderFromHistory(
  response: string,
  userMessage: string,
  history: ConversationMessage[],
  escalateToHuman: boolean,
): ConfirmedOrderData | null {
  if (escalateToHuman || ASKING_LOCATION_RE.test(response) || !FINAL_ORDER_ACK_RE.test(response)) {
    return null;
  }

  let summaryIdx = -1;
  let parsedSummary: ConfirmedOrderData | null = null;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (msg.role !== "assistant" || !ORDER_SUMMARY_BLOCK_RE.test(msg.content || "")) continue;
    const parsed = parseOrderSummaryFields(msg.content || "");
    if (parsed) {
      summaryIdx = i;
      parsedSummary = parsed;
      break;
    }
  }
  if (!parsedSummary || summaryIdx === -1) return null;

  const hasGpsInCurrentOrPostSummary =
    GPS_MARKER_RE.test(userMessage) ||
    history.slice(summaryIdx + 1).some((m) => m.role === "user" && GPS_MARKER_RE.test(m.content || ""));

  return hasGpsInCurrentOrPostSummary ? parsedSummary : null;
}

function inferPendingOrderOnEscalation(
  userMessage: string,
  history: ConversationMessage[],
  escalateToHuman: boolean,
  confirmedOrder: ConfirmedOrderData | null,
): PendingOrderData | null {
  if (!escalateToHuman || confirmedOrder) return null;

  if (
    GPS_MARKER_RE.test(userMessage) ||
    history.some((m) => m.role === "user" && GPS_MARKER_RE.test(m.content || ""))
  ) {
    return null;
  }

  for (let i = history.length - 1; i >= 0; i -= 1) {
    const msg = history[i];
    if (msg.role !== "assistant" || !ORDER_SUMMARY_BLOCK_RE.test(msg.content || "")) continue;
    const parsed = parseOrderSummaryFields(msg.content || "");
    if (parsed) {
      return { ...parsed, reason: "Falta ubicación GPS" };
    }
  }
  return null;
}

function resolveCatalogUrl(knowledge: string): string | null {
  const raw = knowledge.match(/^PAGINA_ORIGEN:\s*(https?:\/\/\S+)\s*$/m)?.[1] || null;
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (/^\/product(?:o|os)?\//i.test(parsed.pathname)) {
      return parsed.origin;
    }
    return raw;
  } catch {
    return raw;
  }
}

const DAILY_FREE_DELIVERY_CITY_RE =
  /^(?:asunci[oó]n|san\s+lorenzo|luque|fernando\s+de\s+la\s+mora|lambar[eé]|capiat[aá]|mariano\s+roque\s+alonso|villa\s+elisa|[ñn]emby|san\s+antonio)\b/i;

function enforceFreeDeliveryInOrderSummary(text: string): string {
  if (!ORDER_SUMMARY_BLOCK_RE.test(text)) return text;
  const parsed = parseOrderSummaryFields(text);
  if (!parsed || parsed.value < 150_000 || !parsed.city) return text;
  const normCity = parsed.city.trim();
  if (!DAILY_FREE_DELIVERY_CITY_RE.test(normCity)) return text;
  return text.replace(
    /delivery\s+(?:de\s+)?(?:gs\.?\s*)?(?:15|20|25|30)[.,]?000(?:\s*gs\.?)?/gi,
    "delivery gratis",
  );
}

/**
 * Convierte la respuesta de IA en texto + hasta 2 imágenes de productos como máximo.
 * Solo acepta imágenes presentes en el conocimiento importado: la IA no puede
 * inventar una URL y hacer que el bot la envíe a un cliente.
 */
export function prepareBotResponse(
  response: string,
  userMessage: string,
  knowledge: string,
  history: ConversationMessage[] = [],
  options?: {
    activePromoName?: string;
    availableResourceIds?: string[];
    sentResourceIds?: string[];
    currentContactName?: string | null;
    now?: Date;
    humanOpenHour?: number;
    humanCloseHour?: number;
  },
): PreparedBotResponse {
  const catalogRequested = CATALOG_REQUEST.test(userMessage);
  const isSummaryOrFinalAck = ORDER_SUMMARY_BLOCK_RE.test(response) || FINAL_ORDER_ACK_RE.test(response);
  const directives = [...response.matchAll(IMAGE_DIRECTIVE)];
  const validDirectiveUrls = isSummaryOrFinalAck
    ? []
    : Array.from(
        new Set(
          directives
            .map((d) => d[1])
            .filter((url): url is string => Boolean(url && knowledge.includes(url))),
        ),
      ).slice(0, 2);
  const knownImage = validDirectiveUrls[0] || null;
  const directiveExtras = validDirectiveUrls.slice(1);

  const products = productMediaFromKnowledge(knowledge);
  const lastAssistant = [...history].reverse().find((message) => message.role === "assistant");
  const selectedProduct = productFromNumberedList(userMessage, history, products)
    || (VISUAL_REQUEST.test(userMessage)
      ? (bestProductMatch(userMessage, products)
        || (!options?.activePromoName && lastAssistant ? bestProductMatch(lastAssistant.content, products) : null))
      : null);
  const catalogUrl = resolveCatalogUrl(knowledge);

  const normalizedTextDraft = normalizeVendedoraWording(response);
  const escalateToHuman = HANDOFF_DIRECTIVE.test(response) || inferImplicitHandoff(normalizedTextDraft);
  const sendEncomiendaProofs = ENCOMIENDA_PROOFS_DIRECTIVE.test(response);
  const allowedResourceSet = Array.isArray(options?.availableResourceIds)
    ? new Set(options.availableResourceIds.map((id) => id.trim().toLowerCase()).filter(Boolean))
    : null;
  const sentResourceSet = new Set(
    (options?.sentResourceIds || []).map((id) => id.trim().toLowerCase()).filter(Boolean),
  );
  const requestedResourceIds = Array.from(
    new Set(
      [...response.matchAll(RESOURCE_DIRECTIVE)]
        .map((m) => String(m[1] || "").trim().toLowerCase())
        .filter((id) => Boolean(id && (!allowedResourceSet || allowedResourceSet.has(id)) && !sentResourceSet.has(id))),
    ),
  ).slice(0, 2);
  let confirmedOrder: ConfirmedOrderData | null = null;
  let directiveCustomerName: string | null = null;
  const orderMatch = [...response.matchAll(ORDER_DIRECTIVE)][0];
  if (orderMatch?.[1]) {
    const [rawSummary = "", rawValue = "", rawCity = "", rawCustomerName = ""] = orderMatch[1].split("|");
    const summary = rawSummary.trim();
    const value = Number(rawValue.replace(/[^\d]/g, "")) || 0;
    const city = rawCity.trim() || undefined;
    if (summary) {
      confirmedOrder = { summary, value, ...(city ? { city } : {}) };
    }
    const cleanDirectiveName = stripEmojiAndControls(rawCustomerName);
    if (cleanDirectiveName && !isGenericOrEmojiContactName(cleanDirectiveName)) {
      directiveCustomerName = cleanDirectiveName;
    }
  }
  const customerName =
    directiveCustomerName ||
    extractCustomerNameFromOrderSummary(response) ||
    extractCustomerNameFromMessage(userMessage, history, {
      allowSingleWord: isGenericOrEmojiContactName(options?.currentContactName),
    });
  if (!confirmedOrder) {
    confirmedOrder = inferConfirmedOrderFromHistory(response, userMessage, history, escalateToHuman);
  }
  const pendingOrder = inferPendingOrderOnEscalation(userMessage, history, escalateToHuman, confirmedOrder);
  let text = stripTrailingSalesPushOnHandoff(
    enforceFreeDeliveryInOrderSummary(
      normalizeMarkdownBullets(
        normalizeOffHoursHandoffTiming(
          normalizeVendedoraWording(
            stripOverusedSmiley(
              response
                .replace(IMAGE_DIRECTIVE, "")
                .replace(HANDOFF_DIRECTIVE, "")
                .replace(ORDER_DIRECTIVE, "")
                .replace(ENCOMIENDA_PROOFS_DIRECTIVE, "")
                .replace(RESOURCE_DIRECTIVE, ""),
            ),
          ),
          escalateToHuman,
          options,
        ),
      )
        .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
        .replace(/\n{3,}/g, "\n\n")
        .trim(),
    ),
    escalateToHuman,
  );
  if (catalogRequested && catalogUrl && !text.includes(catalogUrl)) {
    text = `${text}${text ? "\n\n" : ""}Podés ver todos los productos y sus fotos acá: ${catalogUrl}`;
  }

  const autoMatchedProducts =
    !catalogRequested && !isSummaryOrFinalAck && !escalateToHuman && !knownImage && !selectedProduct && !options?.activePromoName
      ? extractAvailableProductsInReplyFallback(response, history, products, 2)
      : [];

  const primaryImage = catalogRequested || isSummaryOrFinalAck
    ? null
    : selectedProduct?.imageUrl || knownImage || autoMatchedProducts[0]?.imageUrl || null;
  const rawExtras = catalogRequested || isSummaryOrFinalAck
    ? []
    : knownImage
      ? directiveExtras
      : !selectedProduct
        ? autoMatchedProducts.slice(1).map((p) => p.imageUrl)
        : [];
  const extraImageUrls = rawExtras.filter((u) => Boolean(u && u !== primaryImage)).slice(0, 1);

  return {
    text,
    imageUrl: primaryImage,
    extraImageUrls,
    catalogRequested,
    escalateToHuman,
    sendEncomiendaProofs,
    requestedResourceIds,
    confirmedOrder,
    pendingOrder,
    customerName,
  };
}
