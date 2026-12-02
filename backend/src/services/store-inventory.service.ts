import { assertSafePublicUrl } from "./knowledge.service";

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
}

const CACHE_TTL_MS = 30_000;
const FETCH_TIMEOUT_MS = 5_000;
const MAX_MATCHED_PRODUCTS = 15;

const STOPWORDS = new Set([
  "hola", "buenas", "buenos", "dias", "tardes", "noches", "como", "estas",
  "tienes", "tenes", "tienen", "hay", "quiero", "necesito", "busco", "precio",
  "precios", "cuanto", "cuesta", "vale", "disponible", "disponibilidad", "stock",
  "agotado", "para", "con", "sin", "por", "favor", "gracias", "que", "cual",
  "cuales", "ese", "esa", "eso", "este", "esta", "esto", "los", "las", "una",
  "uno", "unos", "unas", "del", "sobre", "info", "informacion", "producto",
  "productos", "opcion", "opciones", "capsula", "capsulas", "mg", "ml", "gs",
]);

let cache: { baseUrl: string; products: StoreProduct[]; fetchedAt: number } | null = null;
let inflight: Promise<StoreProduct[]> | null = null;

export function resetStoreInventoryCacheForTests(): void {
  cache = null;
  inflight = null;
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
  if (haystack.includes(term)) return true;
  const maxDist = term.length >= 6 ? 2 : 1;
  for (const word of haystack.split(/[^a-z0-9]+/)) {
    if (!word || Math.abs(word.length - term.length) > maxDist) continue;
    if (levenshtein(word, term) <= maxDist) return true;
  }
  return false;
}

function extractSearchTerms(messages: { role: string; content: string }[]): string[] {
  const recent = messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(-4);
  const userTexts = recent.filter((m) => m.role === "user").map((m) => m.content);
  const source = userTexts.length ? userTexts.join(" ") : recent.map((m) => m.content).join(" ");

  const tokens = normalize(source)
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t));

  return [...new Set(tokens)];
}

function formatPriceGs(price: number): string {
  return `${Math.round(Number(price) || 0).toLocaleString("es-PY")} Gs.`;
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
      const data = await res.json();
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

export function formatMatchingInventory(
  products: StoreProduct[],
  messages: { role: string; content: string }[],
  baseUrl?: string,
): string {
  const terms = extractSearchTerms(messages);
  if (!terms.length || !products.length) return "";

  const scored = products
    .filter((p) => p && p.activo !== false && typeof p.nombre === "string")
    .map((p) => {
      const haystack = normalize(
        `${p.nombre} ${p.sku || ""} ${p.marca || ""} ${p.categoria || ""} ${p.subcategoria || ""} ${p.slug || ""}`,
      );
      const hits = terms.reduce((acc, term) => acc + (termMatches(term, haystack) ? 1 : 0), 0);
      return { product: p, hits };
    })
    .filter((item) => item.hits > 0);

  if (!scored.length) return "";

  scored.sort(
    (a, b) =>
      b.hits - a.hits ||
      ((b.product.stock ?? 0) > 0 ? 1 : 0) - ((a.product.stock ?? 0) > 0 ? 1 : 0) ||
      b.product.id - a.product.id,
  );

  const cleanBase = baseUrl?.replace(/\/+$/, "") || "";
  const lines = scored.slice(0, MAX_MATCHED_PRODUCTS).map(({ product: p }) => {
    const stock = Number(p.stock ?? 0);
    const status = stock > 0 ? "DISPONIBLE" : "AGOTADO";
    const parts = [`- ${p.nombre} | Precio: ${formatPriceGs(p.precio)} | Estado: ${status}`];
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
    "Usa EXCLUSIVAMENTE estos datos de stock y precio para los productos listados aquí. Tienen prioridad absoluta sobre cualquier conocimiento o documento previo.",
    "Indica si está disponible o agotado, pero NO menciones al cliente la cantidad exacta de unidades en stock.",
    "Si un producto figura como AGOTADO, di claramente que está agotado o sin stock; nunca lo ofrezcas como disponible.",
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
