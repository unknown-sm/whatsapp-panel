const IMAGE_DIRECTIVE = /\[\[IMAGEN:\s*(https?:\/\/[^\s\]]+)\s*\]\]/gi;
const HANDOFF_DIRECTIVE = /\[\[DERIVAR_HUMANO\]\]/gi;
const ORDER_DIRECTIVE = /\[\[PEDIDO_CONFIRMADO:\s*([^\]]+)\]\]/gi;
const CATALOG_REQUEST = /\b(cat[aá]logo|varios|varias|muchos|muchas|todos|todas|comparar|compara|opciones|ver m[aá]s|otros productos|otras opciones)\b/i;
const VISUAL_REQUEST = /\b(foto|fotos|imagen|im[aá]genes|ver|mostr[aá]|mostrame)\b/i;
const GENERIC_PRODUCT_TOKENS = new Set([
  "de", "del", "el", "la", "y", "con", "combo", "producto",
  "caps", "capsulas", "mg", "ml", "gr", "unidad", "unidades", "frasco", "frascos", "precio", "promo",
]);

export type ConversationMessage = { role: string; content: string };
type ProductMedia = { name: string; pageUrl: string; imageUrl: string };
export type ConfirmedOrderData = { summary: string; value: number; city?: string };

export type PreparedBotResponse = {
  text: string;
  imageUrl: string | null;
  catalogRequested: boolean;
  escalateToHuman: boolean;
  confirmedOrder: ConfirmedOrderData | null;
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

/**
 * Convierte la respuesta de IA en texto + una imagen como máximo.
 * Solo acepta imágenes presentes en el conocimiento importado: la IA no puede
 * inventar una URL y hacer que el bot la envíe a un cliente.
 */
export function prepareBotResponse(
  response: string,
  userMessage: string,
  knowledge: string,
  history: ConversationMessage[] = [],
  options?: { activePromoName?: string },
): PreparedBotResponse {
  const catalogRequested = CATALOG_REQUEST.test(userMessage);
  const directives = [...response.matchAll(IMAGE_DIRECTIVE)];
  const candidate = directives[0]?.[1] || null;
  const knownImage = candidate && knowledge.includes(candidate) ? candidate : null;
  const products = productMediaFromKnowledge(knowledge);
  const lastAssistant = [...history].reverse().find((message) => message.role === "assistant");
  const selectedProduct = productFromNumberedList(userMessage, history, products)
    || (VISUAL_REQUEST.test(userMessage)
      ? (bestProductMatch(userMessage, products)
        || (!options?.activePromoName && lastAssistant ? bestProductMatch(lastAssistant.content, products) : null))
      : null);
  const catalogUrl = knowledge.match(/^PAGINA_ORIGEN:\s*(https?:\/\/\S+)\s*$/m)?.[1] || null;

  const escalateToHuman = HANDOFF_DIRECTIVE.test(response);
  let confirmedOrder: ConfirmedOrderData | null = null;
  const orderMatch = [...response.matchAll(ORDER_DIRECTIVE)][0];
  if (orderMatch?.[1]) {
    const [rawSummary = "", rawValue = "", rawCity = ""] = orderMatch[1].split("|");
    const summary = rawSummary.trim();
    const value = Number(rawValue.replace(/[^\d]/g, "")) || 0;
    const city = rawCity.trim() || undefined;
    if (summary) {
      confirmedOrder = { summary, value, ...(city ? { city } : {}) };
    }
  }
  let text = stripOverusedSmiley(
    response
      .replace(IMAGE_DIRECTIVE, "")
      .replace(HANDOFF_DIRECTIVE, "")
      .replace(ORDER_DIRECTIVE, ""),
  )
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (catalogRequested && catalogUrl && !text.includes(catalogUrl)) {
    text = `${text}${text ? "\n\n" : ""}Podés ver todos los productos y sus fotos acá: ${catalogUrl}`;
  }

  return {
    text,
    imageUrl: catalogRequested ? null : selectedProduct?.imageUrl || knownImage,
    catalogRequested,
    escalateToHuman,
    confirmedOrder,
  };
}
