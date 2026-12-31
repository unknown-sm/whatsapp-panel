import { assertSafePublicUrl } from "./knowledge.service";

export interface StorePriceTier {
  min_cantidad: number;
  max_cantidad?: number | null;
  descuento: number;
}

export interface StoreBrandDiscount {
  marca_nombre?: string | null;
  min_cantidad: number;
  max_cantidad?: number | null;
  tipo_descuento: string;
  valor: number;
  etiqueta?: string | null;
}

export interface StoreVariant {
  nombre: string;
  precio: number;
  stock: number;
}

export interface StoreProduct {
  id: number;
  nombre: string;
  sku?: string | null;
  precio: number;
  precio_anterior?: number | null;
  stock: number;
  activo: boolean;
  marca?: string | null;
  categoria?: string | null;
  subcategoria?: string | null;
  slug?: string | null;
  imagen?: string | null;
  descripcion?: string | null;
  delivery_gratis?: boolean | number;
  etiquetas?: string[];
  price_tiers?: StorePriceTier[];
  marca_descuento?: StoreBrandDiscount | null;
  variantes?: StoreVariant[] | null;
  crosssell?: number[];
  upsell?: number[];
}

export function getStoreProductVariants(p: StoreProduct): StoreVariant[] {
  if (!Array.isArray(p.variantes)) return [];
  return p.variantes
    .filter((v) => v && typeof v.nombre === "string" && v.nombre.trim())
    .map((v) => ({
      nombre: v.nombre.trim(),
      precio: Number(v.precio) || 0,
      stock: Number(v.stock ?? 0),
    }));
}

const CACHE_TTL_MS = 30_000;
const FETCH_TIMEOUT_MS = 5_000;
const MAX_MATCHED_PRODUCTS = 15;

const META_RESTRICTED_PATTERNS = [
  /\b(ozempic|semaglutid\w*|dhea|chitosan|quitosano|efedra|ephedra|comfrey|consuelda|hgh|esteroide\w*|steroid\w*|anabol\w*|sarm\w*|sibutramin\w*|cbd|cannabis|thc|kratom|yohimb\w*|dmaa|dmha|sildenafil|tadalafil|viagra)\b/i,
  /\b(testosteron\w*|testo\s*booster|libidrol|potenciador\w*\s+sexual\w*|lugol)\b/i,
];

export function getExcludedStoreSlugs(raw = process.env.STORE_EXCLUDED_SLUGS): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(",")
    .map((item) => normalize(item.trim()))
    .filter(Boolean);
}

export function isMetaRestrictedProduct(
  product: StoreProduct,
  extraExcluded: string[] = getExcludedStoreSlugs(),
): boolean {
  const normalizedName = normalize(product.nombre || "");
  const normalizedSlug = normalize(product.slug || "");
  const slugifiedName = normalizedName.replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const haystack = normalize(
    `${product.nombre || ""} ${product.slug || ""} ${product.categoria || ""} ${product.subcategoria || ""}`,
  );
  if (META_RESTRICTED_PATTERNS.some((re) => re.test(haystack))) {
    return true;
  }
  const productId = String(product.id);
  return extraExcluded.some(
    (ex) =>
      ex === productId ||
      (normalizedSlug && (ex === normalizedSlug || normalizedSlug.includes(ex))) ||
      normalizedName.includes(ex) ||
      slugifiedName.includes(ex),
  );
}

function scoreMatchingProducts(products: StoreProduct[], terms: string[]) {
  return products
    .filter((p) => p && p.activo !== false && typeof p.nombre === "string")
    .map((p) => {
      const variantText = getStoreProductVariants(p)
        .map((v) => v.nombre)
        .join(" ");
      const haystack = normalize(
        `${p.nombre} ${p.sku || ""} ${p.marca || ""} ${p.categoria || ""} ${p.subcategoria || ""} ${p.slug || ""} ${variantText}`,
      );
      const hits = terms.reduce((acc, term) => acc + (termMatches(term, haystack) ? 1 : 0), 0);
      return { product: p, hits };
    })
    .filter((item) => item.hits > 0);
}

const STOPWORDS = new Set([
  "hola", "buenas", "buenos", "dias", "tardes", "noches", "como", "estas",
  "tienes", "tenes", "tienen", "hay", "quiero", "necesito", "busco", "precio",
  "precios", "cuanto", "cuesta", "vale", "disponible", "disponibilidad", "stock",
  "agotado", "para", "con", "sin", "por", "favor", "gracias", "que", "cual",
  "cuales", "ese", "esa", "eso", "este", "esta", "esto", "los", "las", "una",
  "uno", "unos", "unas", "del", "sobre", "info", "informacion", "producto",
  "productos", "opcion", "opciones", "capsula", "capsulas", "mg", "ml", "gs",
]);

export interface StoreDeliveryTariffItem {
  ciudad: string;
  departamento?: string;
  costo: number;
  costo_formato?: string;
}

export interface StoreFreeDeliveryProduct {
  id: number;
  nombre: string;
  precio: number;
}

export interface StoreDeliveryInfo {
  fuente?: string;
  moneda?: string;
  actualizado?: string;
  envio_minimo_gratis: number;
  delivery: StoreDeliveryTariffItem[];
  encomienda?: StoreDeliveryTariffItem[];
  productos_con_delivery_gratis?: StoreFreeDeliveryProduct[];
}

export const DEFAULT_STORE_DELIVERY_INFO: StoreDeliveryInfo = {
  fuente: "https://seiva.com.py",
  moneda: "PYG",
  envio_minimo_gratis: 150_000,
  delivery: [
    { ciudad: "Asunción", departamento: "Capital", costo: 15_000, costo_formato: "Gs. 15.000" },
    { ciudad: "Fernando de la Mora", departamento: "Central", costo: 15_000, costo_formato: "Gs. 15.000" },
    { ciudad: "Lambaré", departamento: "Central", costo: 15_000, costo_formato: "Gs. 15.000" },
    { ciudad: "San Lorenzo", departamento: "Central", costo: 15_000, costo_formato: "Gs. 15.000" },
    { ciudad: "Capiatá", departamento: "Central", costo: 20_000, costo_formato: "Gs. 20.000" },
    { ciudad: "Luque", departamento: "Central", costo: 20_000, costo_formato: "Gs. 20.000" },
    { ciudad: "Mariano Roque Alonso", departamento: "Central", costo: 20_000, costo_formato: "Gs. 20.000" },
    { ciudad: "Villa Elisa", departamento: "Central", costo: 20_000, costo_formato: "Gs. 20.000" },
    { ciudad: "Ñemby", departamento: "Central", costo: 20_000, costo_formato: "Gs. 20.000" },
    { ciudad: "Itauguá", departamento: "Central", costo: 25_000, costo_formato: "Gs. 25.000" },
    { ciudad: "Limpio", departamento: "Central", costo: 30_000, costo_formato: "Gs. 30.000" },
  ],
  productos_con_delivery_gratis: [],
};

const DELIVERY_CACHE_TTL_MS = 5 * 60_000;
let cache: { baseUrl: string; products: StoreProduct[]; fetchedAt: number } | null = null;
let inflight: Promise<StoreProduct[]> | null = null;
let deliveryCache: { baseUrl: string; info: StoreDeliveryInfo; fetchedAt: number } | null = null;
let deliveryInflight: Promise<StoreDeliveryInfo> | null = null;

export function resetStoreInventoryCacheForTests(): void {
  cache = null;
  inflight = null;
  deliveryCache = null;
  deliveryInflight = null;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function levenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(
        prev[j] + 1,
        cur[j - 1] + 1,
        prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    prev = cur;
  }
  return prev[n];
}

function termMatches(term: string, haystack: string): boolean {
  const words = haystack.split(/[^a-z0-9]+/).filter(Boolean);
  if (/\d/.test(term) || term.length <= 3) {
    return words.includes(term);
  }
  if (haystack.includes(term)) return true;
  const maxDist = term.length >= 6 ? 2 : 1;
  for (const word of words) {
    if (Math.abs(word.length - term.length) > maxDist) continue;
    if (levenshtein(word, term) <= maxDist) return true;
  }
  return false;
}

const SHORT_SUPPLEMENT_CODE_RE = /^(?:b\d{1,2}|d3|k2|q10|coq10)$/i;

function tokenizeInventoryTerms(source: string): string[] {
  return normalize(source)
    .split(/[^a-z0-9]+/)
    .filter(
      (t) =>
        (t.length >= 3 || SHORT_SUPPLEMENT_CODE_RE.test(t)) &&
        !STOPWORDS.has(t) &&
        !/^\d+$/.test(t),
    );
}

function extractSearchTerms(messages: { role: string; content: string }[]): string[] {
  const recent = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-4);
  const lastUser = [...recent].reverse().find((m) => m.role === "user");
  const lastUserTokens = lastUser ? tokenizeInventoryTerms(lastUser.content) : [];
  if (lastUserTokens.length > 0) {
    return [...new Set(tokenizeInventoryTerms(recent.filter((m) => m.role === "user").map((m) => m.content).join(" ")))];
  }
  const combinedTokens = tokenizeInventoryTerms(recent.map((m) => m.content).join(" "));
  return [...new Set(combinedTokens)];
}

function formatPriceGs(price: number): string {
  return `${Math.round(Number(price) || 0).toLocaleString("es-PY")} Gs.`;
}

function formatQuantityRange(min: number, max?: number | null): string {
  if (max && max === min) return `${min} unidades`;
  if (max && max > min) return `${min} a ${max} unidades`;
  return `${min} o más unidades`;
}

const FREE_DELIVERY_MIN_GS = 150_000;

function formatDeliveryRule(p: StoreProduct): string {
  if (p.delivery_gratis) {
    return "Delivery / Encomienda: puede tener delivery gratis SOLO en Asunción y alrededores (consultar ciudad antes de confirmarlo; al interior va por encomienda)";
  }
  const basePrice = Number(p.precio) || 0;
  if (basePrice >= FREE_DELIVERY_MIN_GS) {
    return "Delivery / Encomienda: puede calificar para delivery gratis desde 1 unidad SOLO en Asunción y alrededores (consultar ciudad antes de confirmarlo)";
  }
  const tiers = Array.isArray(p.price_tiers)
    ? [...p.price_tiers].filter((t) => t && Number(t.min_cantidad) > 0).sort((a, b) => a.min_cantidad - b.min_cantidad)
    : [];
  let freeAtQty: number | null = null;
  let freeAtTotal = 0;
  for (let qty = 2; qty <= 10; qty++) {
    const tier = [...tiers].reverse().find((t) => qty >= t.min_cantidad && (!t.max_cantidad || qty <= t.max_cantidad));
    const unit = tier ? Math.max(0, basePrice - Number(tier.descuento)) : basePrice;
    const total = unit * qty;
    if (total >= FREE_DELIVERY_MIN_GS) {
      freeAtQty = qty;
      freeAtTotal = total;
      break;
    }
  }
  if (freeAtQty) {
    return `Delivery / Encomienda: 1 unidad no tiene delivery gratis; desde ${freeAtQty} unidades (${formatPriceGs(freeAtTotal)}) puede calificar para delivery gratis SOLO si está en Asunción y alrededores (preguntar ciudad antes de prometerlo)`;
  }
  return "Delivery / Encomienda: en pedidos desde 150.000 Gs. puede calificar para delivery gratis SOLO en Asunción y alrededores (consultar ciudad antes de confirmarlo)";
}

function formatPromotions(p: StoreProduct): string[] {
  const promos: string[] = [];
  const basePrice = Number(p.precio) || 0;

  if (p.precio_anterior && Number(p.precio_anterior) > basePrice) {
    promos.push(`Precio oferta (antes ${formatPriceGs(p.precio_anterior)})`);
  }

  const tiers = Array.isArray(p.price_tiers)
    ? [...p.price_tiers].filter((t) => t && Number(t.min_cantidad) > 0 && Number(t.descuento) > 0)
        .sort((a, b) => a.min_cantidad - b.min_cantidad)
    : [];

  if (tiers.length) {
    const tierText = tiers.map((t) => {
      const unitPrice = Math.max(0, basePrice - Number(t.descuento));
      const range = formatQuantityRange(t.min_cantidad, t.max_cantidad);
      const totalAtMin = unitPrice * t.min_cantidad;
      return `${range}: ${formatPriceGs(unitPrice)} c/u (${t.min_cantidad} unidades = ${formatPriceGs(totalAtMin)})`;
    }).join("; ");
    promos.push(`Promociones por cantidad: ${tierText}`);
  }
  if (p.marca_descuento && Number(p.marca_descuento.min_cantidad) > 0 && Number(p.marca_descuento.valor) > 0) {
    const md = p.marca_descuento;
    const brandName = (md.marca_nombre || p.marca || "UniErvas").trim();
    const unitPrice = md.tipo_descuento === "porcentaje"
      ? Math.max(0, Math.round(basePrice * (1 - Number(md.valor) / 100)))
      : Math.max(0, basePrice - Number(md.valor));
    const savings = Math.max(0, basePrice - unitPrice);
    if (savings > 0) {
      promos.push(
        `Descuento combinable marca ${brandName} (aplica llevando ${md.min_cantidad}+ artículos de ${brandName}, incluso combinando productos distintos o sumando un frasco individual ${brandName} a un combo ${brandName}): queda en ${formatPriceGs(unitPrice)} c/u en vez de ${formatPriceGs(basePrice)} (ahorro de ${formatPriceGs(savings)} por unidad; mencioná explícitamente este descuento al cliente)`,
      );
    }
  }

  if (p.delivery_gratis) {
    promos.push("Delivery gratis incluido");
  }
  promos.push(formatDeliveryRule(p));

  return promos;
}

export interface StoreInventoryOptions {
  fetchImpl?: typeof fetch;
  validateUrl?: (rawUrl: string) => Promise<URL>;
}

export async function fetchStoreProducts(
  storeUrl = process.env.STORE_API_URL,
  options: StoreInventoryOptions = {},
): Promise<StoreProduct[]> {
  const rawBase = storeUrl?.trim();
  if (!rawBase) return [];

  const validateUrl = options.validateUrl ?? ((u: string) => assertSafePublicUrl(u));
  const fetchImpl = options.fetchImpl ?? fetch;

  const parsed = await validateUrl(rawBase);
  const baseUrl = parsed.toString().replace(/\/+$/, "");

  const now = Date.now();
  if (cache && cache.baseUrl === baseUrl && now - cache.fetchedAt < CACHE_TTL_MS) {
    return cache.products;
  }
  if (inflight) return inflight;

  inflight = fetchImpl(`${baseUrl}/api/productos`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Store API responded ${res.status}`);
      const data: any = await res.json();
      if (!Array.isArray(data)) throw new Error("Store API did not return an array");
      const products = data as StoreProduct[];
      cache = { baseUrl, products, fetchedAt: Date.now() };
      return products;
    })
    .finally(() => {
      inflight = null;
    });

  return inflight;
}

export interface StoreSearchHit {
  product: StoreProduct;
  hits: number;
}

/** Búsqueda determinista por texto libre (misma lógica que el inventario en vivo). */
export function searchStoreProducts(
  products: StoreProduct[],
  query: string,
  options: { allowCombos?: boolean; includeOutOfStock?: boolean; limit?: number; hitsFirst?: boolean } = {},
): { results: StoreSearchHit[]; restrictedMatch: boolean } {
  const terms = [...new Set(tokenizeInventoryTerms(query || ""))];
  if (!terms.length) return { results: [], restrictedMatch: false };
  const extra = getExcludedStoreSlugs();
  const active = products.filter((p) => p && p.activo !== false && typeof p.nombre === "string");
  const allowed = active.filter((p) => !isMetaRestrictedProduct(p, extra));
  const restricted = active.filter((p) => isMetaRestrictedProduct(p, extra));
  const asksCombo = options.allowCombos ?? /\b(combo|pack|kit)\b|\+/i.test(query || "");
  let scored = scoreMatchingProducts(allowed, terms);
  if (!options.includeOutOfStock) {
    const inStock = scored.filter((s) => Number(s.product.stock ?? 0) > 0);
    if (inStock.length) scored = inStock;
  }
  scored.sort(
    (a, b) =>
      (options.hitsFirst ? b.hits - a.hits : 0) ||
      ((b.product.stock ?? 0) > 0 ? 1 : 0) - ((a.product.stock ?? 0) > 0 ? 1 : 0) ||
      (!asksCombo ? (isComboProduct(a.product.nombre) ? 1 : 0) - (isComboProduct(b.product.nombre) ? 1 : 0) : 0) ||
      b.hits - a.hits ||
      b.product.id - a.product.id,
  );
  return {
    results: scored.slice(0, options.limit ?? 5),
    restrictedMatch: scoreMatchingProducts(restricted, terms).length > 0,
  };
}

export function resolveProductImageUrl(p: StoreProduct, baseUrl: string): string | null {
  const img = p.imagen?.trim();
  const base = (baseUrl || "").replace(/\/+$/, "");
  if (!img) return null;
  if (/^https?:\/\//i.test(img)) return img;
  if (!base) return null;
  return img.startsWith("/") ? `${base}${img}` : `${base}/img/productos/${img}`;
}

export function isComboProduct(name: string): boolean {
  return /\b(combo|pack|kit)\b|\+/i.test(name || "");
}

function userExplicitlyAskedForCombo(messages: { role: string; content: string }[]): boolean {
  const recentUsers = messages
    .filter((m) => m.role === "user")
    .slice(-4)
    .map((m) => normalize(m.content || ""))
    .join(" ");
  if (!recentUsers) return false;
  if (/\b(combo|pack|kit)\b|\+/i.test(recentUsers)) return true;
  if (recentUsers.includes("magnesio") && recentUsers.includes("omega")) return true;
  return false;
}

export function formatMatchingInventory(
  products: StoreProduct[],
  messages: { role: string; content: string }[],
  baseUrl?: string,
  extraExcluded: string[] = getExcludedStoreSlugs(),
): string {
  const terms = extractSearchTerms(messages);
  if (!terms.length || !products.length) return "";

  const activeProducts = products.filter((p) => p && p.activo !== false && typeof p.nombre === "string");
  const allowedProducts = activeProducts.filter((p) => !isMetaRestrictedProduct(p, extraExcluded));
  const restrictedProducts = activeProducts.filter((p) => isMetaRestrictedProduct(p, extraExcluded));

  const scored = scoreMatchingProducts(allowedProducts, terms);
  const restrictedMatch = scoreMatchingProducts(restrictedProducts, terms).length > 0;

  if (!scored.length && !restrictedMatch) return "";

  if (!scored.length && restrictedMatch) {
    return [
      "## Cumplimiento de políticas de WhatsApp (Producto no comercializable en este canal)",
      "El cliente consultó por un artículo que NO se comercializa ni promociona por WhatsApp por políticas de la plataforma.",
      "NO ofrezcas ese producto, NO envíes su foto ni su enlace, ni des precios de ese artículo.",
      "Responde brevemente con amabilidad que ese artículo no se gestiona por WhatsApp y ofrece ayuda con nuestras opciones generales de bienestar (vitaminas, minerales o suplementos nutricionales estándar) o artículos del hogar.",
    ].join("\n");
  }

  const asksForCombo = userExplicitlyAskedForCombo(messages);

  scored.sort(
    (a, b) =>
      ((b.product.stock ?? 0) > 0 ? 1 : 0) - ((a.product.stock ?? 0) > 0 ? 1 : 0) ||
      (!asksForCombo
        ? (isComboProduct(a.product.nombre) ? 1 : 0) - (isComboProduct(b.product.nombre) ? 1 : 0)
        : 0) ||
      b.hits - a.hits ||
      b.product.id - a.product.id,
  );

  const productById = new Map<number, StoreProduct>();
  for (const p of allowedProducts) {
    if (typeof p.id === "number") {
      productById.set(p.id, p);
    }
  }

  const cleanBase = baseUrl?.replace(/\/+$/, "") || "";
  const lines = scored.slice(0, MAX_MATCHED_PRODUCTS).map(({ product: p }) => {
    const stock = Number(p.stock ?? 0);
    const status = stock > 0 ? "DISPONIBLE" : "AGOTADO";
    const parts = [`- ${p.nombre} | Precio unitario: ${formatPriceGs(p.precio)} | Estado: ${status}`];
    if (isComboProduct(p.nombre)) {
      parts.push(
        "  ⚠️ PRODUCTO COMBO (contiene 2 productos distintos): NO lo cotices ni lo sumes al pedido si el cliente pidió un producto individual y NO pidió combo ni el segundo producto.",
      );
    }
    for (const promo of formatPromotions(p)) {
      parts.push(`  ${promo}`);
    }
    const variants = getStoreProductVariants(p);
    if (variants.length) {
      const varText = variants
        .map((v) => `${v.nombre} (${formatPriceGs(v.precio)}, ${v.stock > 0 ? "DISPONIBLE" : "AGOTADO"})`)
        .join("; ");
      parts.push(`  Variantes / repuestos / presentaciones: ${varText}`);
    }
    if (p.descripcion?.trim()) {
      parts.push(`  Descripción: ${p.descripcion.trim().slice(0, 200)}`);
    }
    const relatedIds = [...new Set([...(p.upsell || []), ...(p.crosssell || [])])].filter((id) => id !== p.id);
    const relatedAvailable = relatedIds
      .map((id) => productById.get(id))
      .filter((rel): rel is StoreProduct => Boolean(rel && Number(rel.stock ?? 0) > 0))
      .slice(0, 3);
    if (relatedAvailable.length) {
      const relText = relatedAvailable
        .map((rel) => `${rel.nombre} (${formatPriceGs(rel.precio)})`)
        .join("; ");
      parts.push(`  Complementos/alternativas disponibles (cross-sell/upsell): ${relText}`);
    }
    if (cleanBase) {
      parts.push(`  PRODUCTO: ${p.nombre}`);
      parts.push(`  FICHA_PRODUCTO: ${cleanBase}/producto/${p.slug || p.id}`);
      const img = p.imagen?.trim();
      if (img) {
        const imageUrl = /^https?:\/\//i.test(img)
          ? img
          : img.startsWith("/")
            ? `${cleanBase}${img}`
            : `${cleanBase}/img/productos/${img}`;
        parts.push(`  IMAGEN_PRODUCTO: ${imageUrl}`);
      }
    }
    return parts.join("\n");
  });

  return [
    "## Inventario en tiempo real de la tienda (FUENTE DE VERDAD)",
    "Usa EXCLUSIVAMENTE estos datos de stock, precios y promociones por cantidad para los productos listados aquí. Si un producto figura aquí como Estado: DISPONIBLE, ESTÁ EN STOCK aunque cualquier documento o PDF anterior del conocimiento diga 'agotado'.",
    "Indica si está disponible o agotado, pero NO menciones al cliente la cantidad exacta de unidades en stock.",
    "Si el producto tiene 'Promociones por cantidad', menciónala **una sola vez** recién cuando el cliente pida precio o muestre intención de comprar mostrando el precio total de la promo (ej: '*2 unidades por 150.000 Gs.*' y opcionalmente el unitario). No la menciones mientras solo hace preguntas de beneficios/uso, ni insistas si ya eligió 1 unidad.",
    "Regla de descuento combinable marca UniErvas (UE): si el cliente lleva 2 o más artículos UniErvas (por ejemplo un combo UniErvas + otro frasco UniErvas adicional, o 2 productos UniErvas distintos como Citrato de Magnesio UE + Potasio Citrato UE), aplicá el 'Descuento combinable marca UniErvas' a cada frasco individual elegible (ej: el Potasio Citrato UE adicional queda en *75.000 Gs.* en vez de 85.000 Gs.) y decile expresamente al cliente que le estás aplicando ese descuento combinable.",
    "Si el producto tiene 'Complementos/alternativas disponibles', sugiere uno de forma natural cuando ayude al objetivo del cliente o si el producto consultado está agotado.",
    "Regla de delivery: NUNCA digas 'envío gratis' ni prometas delivery gratis sin saber primero su ciudad. Si aún no dijo su ciudad, menciona siempre 'delivery gratis en Asunción y alrededores' (en pedidos desde 150.000 Gs. o productos con promo incluida) y pregúntale de qué ciudad es. Recién cuando confirme su ciudad: si está en Asunción o alrededores confirma si califica; si es del interior del país, aclara que se envía por encomienda (costo a cargo del cliente según la transportadora, y el pedido se abona previo al despacho).",
    "Si un producto figura como AGOTADO, di claramente que está agotado o sin stock; nunca lo ofrezcas como disponible.",
    "Regla anti-combo: PROHIBIDO sustituir un producto individual por un COMBO. Si el cliente pide un producto individual (ej. 'omega 3 puro de 1000mg' o 'espirulina') SIN pedir 'combo' ni nombrar el segundo producto (ej. 'magnesio'), cotizá SIEMPRE el frasco individual correspondiente (ej. *Omega 3 120 capsulas DPA-DHA 1000mg UE* a 100.000 Gs.), NUNCA un combo con Magnesio.",
    "Si el cliente consulta por un producto específico y solo hay UNA opción DISPONIBLE (aunque otras presentaciones estén agotadas), incluye de una vez su [[IMAGEN:url_exacta]] usando su IMAGEN_PRODUCTO.",
    ...(restrictedMatch
      ? [
          "IMPORTANTE (Política de WhatsApp): Si algún término de la consulta corresponde a un producto restringido (hormonas, potenciadores sexuales, imitaciones de medicamentos recetados, Lugol oral), NO lo menciones, cotices ni envíes su enlace.",
        ]
      : []),
    ...lines,
  ].join("\n");
}

export async function getLiveInventoryContext(
  messages: { role: string; content: string }[],
  storeUrl = process.env.STORE_API_URL,
  options: StoreInventoryOptions = {},
): Promise<string> {
  if (!storeUrl?.trim()) return "";
  try {
    const products = await fetchStoreProducts(storeUrl, options);
    const cleanBase = storeUrl.trim().replace(/\/+$/, "");
    return formatMatchingInventory(products, messages, cleanBase);
  } catch (err) {
    console.warn("[STORE_INVENTORY] No se pudo consultar stock en vivo:", (err as Error).message);
    return "";
  }
}

export interface StorePromoProductDraft {
  id: number;
  name: string;
  price: number;
  stock: number;
  inStock: boolean;
  category: "suplementos" | "hogar" | "general";
  imageUrl: string;
  productUrl: string;
  suggestedKeywords: string;
  suggestedMessage: string;
  suggestedAiContext: string;
}

const SUPPLEMENT_CATEGORY_KEYWORDS = [
  "suplement", "vitamin", "mineral", "magnes", "colagen", "creatin", "prote",
  "omega", "probiot", "berberin", "ashwagand", "capsul", "melatonin", "electrolit",
  "zinc", "hierro", "calcio", "curcum", "glutamin", "bcaa", "nutric",
];

const HOME_CATEGORY_KEYWORDS = [
  "hogar", "casa", "cocina", "bano", "puerta", "ventana", "goma", "sello",
  "organizador", "limpieza", "jardin", "herramienta", "electro", "decora",
  "iluminacion", "lampara",
];

const KEYWORD_STOPWORDS = new Set([
  "de", "del", "la", "el", "los", "las", "para", "con", "sin", "en", "por",
  "un", "una", "unos", "unas", "y", "o", "al", "mg", "mcg", "ml", "gr", "g",
  "capsulas", "capsula", "comprimidos", "unidades", "unidad", "pack",
]);

function inferPromoCategory(p: StoreProduct): "suplementos" | "hogar" | "general" {
  const haystack = normalize([p.categoria, p.subcategoria, p.nombre, ...(p.etiquetas || [])].filter(Boolean).join(" "));
  if (SUPPLEMENT_CATEGORY_KEYWORDS.some((kw) => haystack.includes(kw))) return "suplementos";
  if (HOME_CATEGORY_KEYWORDS.some((kw) => haystack.includes(kw))) return "hogar";
  return "general";
}

function resolveStoreImageUrl(imagen: string | null | undefined, cleanBase: string): string {
  const img = imagen?.trim() || "";
  if (!img) return "";
  if (/^https?:\/\//i.test(img)) return img;
  if (!cleanBase) return img;
  return img.startsWith("/") ? `${cleanBase}${img}` : `${cleanBase}/img/productos/${img}`;
}

function buildSuggestedKeywords(name: string): string {
  const normalized = normalize(name).replace(/[^a-z0-9\s]/g, " ");
  const words = normalized
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !KEYWORD_STOPWORDS.has(w) && !/^\d+$/.test(w));
  const uniqueWords = Array.from(new Set(words)).slice(0, 4);
  const shortPhrase = words.slice(0, 2).join(" ");
  const keywords = Array.from(new Set([shortPhrase, ...uniqueWords].filter(Boolean)));
  return keywords.join(", ");
}

export function buildPromoDraftFromStoreProduct(
  p: StoreProduct,
  baseUrl = process.env.STORE_API_URL || "",
): StorePromoProductDraft {
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  const name = p.nombre.trim();
  const category = inferPromoCategory(p);
  const imageUrl = resolveStoreImageUrl(p.imagen, cleanBase);
  const slug = p.slug?.trim();
  const productUrl = cleanBase && slug ? `${cleanBase}/producto/${slug}` : "";
  const promos = formatPromotions(p);
  const inStock = p.stock > 0;

  const promoLine = promos.length > 0 ? `\n✨ ${promos[0]}` : "";
  const suggestedMessage =
    `¡Hola! Te paso info de *${name}*.\n` +
    `💰 Precio: ${formatPriceGs(p.precio)}${promoLine}\n` +
    `¿Te gustaría saber más detalles o consultar por el envío?`;

  const contextLines = [
    `Producto de tienda: ${name}${p.marca ? ` (Marca: ${p.marca})` : ""}.`,
    `Precio lista: ${formatPriceGs(p.precio)}.`,
    `Estado de stock al importar: ${inStock ? "Disponible" : "Sin stock momentáneo (confirmar disponibilidad actual)"}.`,
  ];
  if (promos.length > 0) {
    contextLines.push(`Promociones vigentes: ${promos.join(" | ")}.`);
  }
  if (productUrl) {
    contextLines.push(`Enlace web: ${productUrl}`);
  }
  contextLines.push(
    "Usar tono cercano y claro; no realizar afirmaciones médicas, curativas ni promesas de resultados garantizados.",
  );

  return {
    id: p.id,
    name,
    price: p.precio,
    stock: p.stock,
    inStock,
    category,
    imageUrl,
    productUrl,
    suggestedKeywords: buildSuggestedKeywords(name),
    suggestedMessage,
    suggestedAiContext: contextLines.join("\n"),
  };
}

export async function searchStoreProductsForPromo(
  query: string,
  storeUrl = process.env.STORE_API_URL,
  options: StoreInventoryOptions = {},
): Promise<StorePromoProductDraft[]> {
  if (!storeUrl?.trim()) return [];
  const products = await fetchStoreProducts(storeUrl, options);
  const cleanBase = storeUrl.trim().replace(/\/+$/, "");
  const activeSafe = products.filter((p) => p.activo !== false && !isMetaRestrictedProduct(p));
  const q = normalize(query || "");

  if (!q) {
    return activeSafe
      .slice()
      .sort((a, b) => Number(b.stock > 0) - Number(a.stock > 0) || b.id - a.id)
      .slice(0, 12)
      .map((p) => buildPromoDraftFromStoreProduct(p, cleanBase));
  }

  const rawTokens = q.split(/\s+/).filter((t) => t.length >= 2);
  const tokens = rawTokens.length > 0 ? rawTokens : [q];

  return activeSafe
    .map((p) => {
      const haystack = normalize(
        [p.nombre, p.marca, p.categoria, p.subcategoria, p.sku, p.slug, ...(p.etiquetas || [])]
          .filter(Boolean)
          .join(" "),
      );
      let hits = 0;
      for (const token of tokens) {
        if (termMatches(token, haystack)) hits += 1;
      }
      if (hits > 0 && normalize(p.nombre).includes(q)) {
        hits += 2;
      }
      return { p, hits };
    })
    .filter((item) => item.hits > 0)
    .sort((a, b) => b.hits - a.hits || Number(b.p.stock > 0) - Number(a.p.stock > 0) || b.p.id - a.p.id)
    .slice(0, 12)
    .map((item) => buildPromoDraftFromStoreProduct(item.p, cleanBase));
}

function normalizeTariffCity(text: string): string {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[.,;:/\-()]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function fetchStoreDeliveryInfo(
  storeUrl = process.env.STORE_API_URL,
  options: StoreInventoryOptions = {},
): Promise<StoreDeliveryInfo> {
  const rawBase = storeUrl?.trim();
  if (!rawBase) return DEFAULT_STORE_DELIVERY_INFO;

  const validateUrl = options.validateUrl ?? ((u: string) => assertSafePublicUrl(u));
  const fetchImpl = options.fetchImpl ?? fetch;

  let baseUrl: string;
  try {
    const parsed = await validateUrl(rawBase);
    baseUrl = parsed.toString().replace(/\/+$/, "");
  } catch {
    return deliveryCache?.info || DEFAULT_STORE_DELIVERY_INFO;
  }

  const now = Date.now();
  if (deliveryCache && deliveryCache.baseUrl === baseUrl && now - deliveryCache.fetchedAt < DELIVERY_CACHE_TTL_MS) {
    return deliveryCache.info;
  }
  if (deliveryInflight) return deliveryInflight;

  deliveryInflight = fetchImpl(`${baseUrl}/api/delivery-info`, {
    headers: { accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
    .then(async (res) => {
      if (!res.ok) throw new Error(`Delivery info API responded ${res.status}`);
      const data: any = await res.json();
      if (!Array.isArray(data?.delivery) || data.delivery.length === 0) {
        throw new Error("Delivery info API returned invalid payload");
      }
      const delivery: StoreDeliveryTariffItem[] = data.delivery
        .filter((item: any) => item && typeof item.ciudad === "string" && item.ciudad.trim())
        .map((item: any) => ({
          ciudad: String(item.ciudad).trim(),
          ...(item.departamento ? { departamento: String(item.departamento).trim() } : {}),
          costo: Math.max(0, Math.round(Number(item.costo) || 0)),
          ...(item.costo_formato ? { costo_formato: String(item.costo_formato).trim() } : {}),
        }));
      const freeProducts: StoreFreeDeliveryProduct[] = Array.isArray(data?.productos_con_delivery_gratis)
        ? data.productos_con_delivery_gratis
            .filter((p: any) => p && typeof p.nombre === "string" && p.nombre.trim())
            .map((p: any) => ({
              id: Number(p.id) || 0,
              nombre: String(p.nombre).trim(),
              precio: Math.max(0, Math.round(Number(p.precio) || 0)),
            }))
        : [];
      const info: StoreDeliveryInfo = {
        fuente: typeof data?.fuente === "string" ? data.fuente : baseUrl,
        moneda: typeof data?.moneda === "string" ? data.moneda : "PYG",
        actualizado: typeof data?.actualizado === "string" ? data.actualizado : undefined,
        envio_minimo_gratis: Math.max(0, Math.round(Number(data?.envio_minimo_gratis) || 150_000)),
        delivery,
        ...(Array.isArray(data?.encomienda) ? { encomienda: data.encomienda } : {}),
        productos_con_delivery_gratis: freeProducts,
      };
      deliveryCache = { baseUrl, info, fetchedAt: Date.now() };
      return info;
    })
    .catch(() => deliveryCache?.info || DEFAULT_STORE_DELIVERY_INFO)
    .finally(() => {
      deliveryInflight = null;
    });

  return deliveryInflight;
}

export function resolveCityDeliveryCostGs(
  city: string | undefined,
  deliveryInfo?: StoreDeliveryInfo | null,
): number {
  const info =
    deliveryInfo && Array.isArray(deliveryInfo.delivery) && deliveryInfo.delivery.length > 0
      ? deliveryInfo
      : DEFAULT_STORE_DELIVERY_INFO;
  const norm = normalizeTariffCity(city || "");
  if (!norm) return 15_000;

  const findCostByKey = (key: string): number | null => {
    const hit = info.delivery.find((item) => normalizeTariffCity(item.ciudad) === key);
    return hit && hit.costo > 0 ? hit.costo : null;
  };

  if (/\b(?:j\s*augusto\s+saldivar|julian\s+augusto\s+saldivar|augusto\s+saldivar|j\s*a\s+saldivar)\b/.test(norm)) {
    return findCostByKey("capiata") ?? 20_000;
  }

  for (const item of info.delivery) {
    const key = normalizeTariffCity(item.ciudad);
    if (!key) continue;
    if (norm === key) return item.costo > 0 ? item.costo : 15_000;
  }
  for (const item of info.delivery) {
    const key = normalizeTariffCity(item.ciudad);
    if (!key) continue;
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`).test(norm)) {
      return item.costo > 0 ? item.costo : 15_000;
    }
  }

  if (/\bsan\s+antonio\b/.test(norm)) return 20_000;
  if (/\b(?:ypane|aregua)\b/.test(norm)) return findCostByKey("itaugua") ?? 25_000;

  return findCostByKey("asuncion") ?? 15_000;
}

export function formatDeliveryTariffPrompt(deliveryInfo?: StoreDeliveryInfo | null): string {
  const info =
    deliveryInfo && Array.isArray(deliveryInfo.delivery) && deliveryInfo.delivery.length > 0
      ? deliveryInfo
      : DEFAULT_STORE_DELIVERY_INFO;
  const minFree = Math.round(Number(info.envio_minimo_gratis) || 150_000).toLocaleString("es-PY");
  const lines = info.delivery.map((item) => {
    const cost = Math.round(Number(item.costo) || 0).toLocaleString("es-PY");
    return `  • ${item.ciudad}: ${cost} Gs.`;
  });
  const capiataCost = Math.round(resolveCityDeliveryCostGs("Capiatá", info)).toLocaleString("es-PY");
  return [
    "## Tarifario VIGENTE de delivery por ciudad (sincronizado con seiva.com.py)",
    ...lines,
    `  • J. Augusto Saldívar (zona Capiatá): ${capiataCost} Gs.`,
    "Orden estricto de prioridad (sin contradicciones):",
    `  1) Si la **Promoción activa** incluye delivery gratis desde 1 unidad (ej. Aceite de Orégano 1x 100.000 Gs., Purificador 120.000 Gs.), O el producto está marcado con delivery gratis, O el subtotal alcanza *${minFree} Gs.* o más → **Delivery GRATIS (0 Gs.)** en Asunción y alrededores.`,
    "  2) Si **NO** califica para delivery gratis (ej. pedido menor al mínimo sin promo gratis, o menos unidades del mínimo exigido en promos con *delivery aparte* como Goma Sello) → usá **EXACTAMENTE** la tarifa de la ciudad de esta tabla (ej. Asunción/San Lorenzo 15.000 Gs., Luque/Capiatá/J. Augusto Saldívar/MRA/Villa Elisa/Ñemby 20.000 Gs., Itauguá 25.000 Gs., Limpio 30.000 Gs.). NUNCA inventes 15.000 Gs. en una ciudad con otra tarifa.",
    "  3) Las zonas agrupadas (Ypané, Areguá, Itauguá), Limpio y la aclaración de barrios sin ciudad siguen aplicando normalmente.",
  ].join("\n");
}
