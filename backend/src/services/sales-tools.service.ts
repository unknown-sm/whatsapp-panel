import {
  DEFAULT_STORE_DELIVERY_INFO,
  fetchStoreDeliveryInfo,
  fetchStoreProducts,
  getStoreProductVariants,
  isComboProduct,
  resolveCityDeliveryCostGs,
  resolveProductImageUrl,
  searchStoreProducts,
  type StoreDeliveryInfo,
  type StoreProduct,
} from "./store-inventory.service";
import {
  DEFAULT_DELIVERY_ZONES_CONFIG,
  matchDeliveryZone,
  matchesDailyDeliveryBarrio,
  matchesInteriorParaguayCity,
  normalizeCityText,
  type DeliveryZonesConfig,
} from "./delivery-zones.service";
import type { PromoPricingOverride } from "./promo.service";

export const FREE_DELIVERY_MIN_GS = 150_000;
export const PAID_DELIVERY_GS = 15_000;

const DAILY_CITIES = [
  "asuncion", "san lorenzo", "luque", "fernando de la mora", "lambare",
  "capiata", "j augusto saldivar", "julian augusto saldivar", "augusto saldivar", "j a saldivar", "ja saldivar",
  "mariano roque alonso", "villa elisa", "nemby", "san antonio",
];

export type DeliveryType =
  | "free_daily"
  | "paid_daily"
  | "grouped_far_zone"
  | "confirm_coverage"
  | "encomienda"
  | "city_required"
  | "city_clarification_needed";

export interface QuoteItemInput {
  producto: string;
  cantidad: number;
}

export interface QuoteLine {
  producto: string;
  productoId: number;
  cantidad: number;
  precioListaGs: number;
  precioUnitarioAplicadoGs: number;
  totalLineaGs: number;
  descuento?: string;
  disponible: boolean;
  esCombo: boolean;
}

export interface QuoteResult {
  ok: boolean;
  error?: string;
  lineas: QuoteLine[];
  subtotalGs: number;
  ahorroTotalGs: number;
  deliveryType: DeliveryType;
  deliveryGs: number;
  faltaParaDeliveryGratisGs: number;
  totalGs: number;
  entrega: string;
  pago: string;
  avisos: string[];
  instruccionParaElBot: string;
}

const fmt = (n: number) => `${Math.round(n).toLocaleString("es-PY")} Gs.`;

function norm(s: string) {
  return normalizeCityText(s);
}

export function classifyCity(
  city: string | undefined,
  zones: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
): { type: "unknown" | "daily" | "grouped" | "confirm" | "interior" | "ambiguous_place"; city?: string } {
  const c = norm(city || "");
  if (!c) return { type: "unknown" };
  const z = matchDeliveryZone(c, zones);
  if (z.zone === "grouped") return { type: "grouped", city: z.matchedCity };
  if (z.zone === "confirm") return { type: "confirm", city: z.matchedCity };
  const cClean = c.replace(/\./g, " ").replace(/\s+/g, " ").trim();
  if (DAILY_CITIES.some((d) => new RegExp(`\\b${d}\\b`).test(cClean))) return { type: "daily", city };
  if (matchesDailyDeliveryBarrio(cClean)) return { type: "daily", city };
  if (matchesInteriorParaguayCity(cClean)) return { type: "interior", city };
  return { type: "ambiguous_place", city };
}

function tierUnitPrice(p: StoreProduct, qty: number): number | null {
  const tiers = (Array.isArray(p.price_tiers) ? p.price_tiers : [])
    .filter((t) => t && Number(t.min_cantidad) > 0 && Number(t.descuento) > 0)
    .sort((a, b) => a.min_cantidad - b.min_cantidad);
  const hit = [...tiers].reverse().find((t) => qty >= t.min_cantidad && (!t.max_cantidad || qty <= t.max_cantidad));
  return hit ? Math.max(0, Number(p.precio) - Number(hit.descuento)) : null;
}

function brandUnitPrice(p: StoreProduct): number | null {
  const md = p.marca_descuento;
  if (!md || !(Number(md.min_cantidad) > 0) || !(Number(md.valor) > 0)) return null;
  const base = Number(p.precio) || 0;
  return md.tipo_descuento === "porcentaje"
    ? Math.max(0, Math.round(base * (1 - Number(md.valor) / 100)))
    : Math.max(0, base - Number(md.valor));
}

export function resolveProduct(products: StoreProduct[], ref: string): StoreProduct | null {
  const q = String(ref || "").trim();
  if (!q) return null;
  const active = products.filter((p) => p && p.activo !== false);
  if (/^\d+$/.test(q)) {
    const byId = active.find((p) => p.id === Number(q));
    if (byId) return byId;
  }
  const nq = norm(q);
  const exact = active.find((p) => norm(p.nombre) === nq || (p.sku && norm(p.sku) === nq));
  if (exact) return exact;

  // Si coincide específicamente con una variante (ej. "Filtro de Repuesto para el purificador" o "repuesto"),
  // y la consulta menciona términos propios de la variante que NO están en el nombre del producto padre,
  // devolvemos un producto virtual con el nombre, precio y stock de esa variante.
  const qTokens = nq.split(/\s+/).filter((t) => t.length >= 3);
  for (const p of active) {
    const np = norm(p.nombre);
    for (const v of getStoreProductVariants(p)) {
      const nv = norm(v.nombre);
      if (nv === nq) {
        return { ...p, nombre: v.nombre, precio: v.precio, stock: v.stock, price_tiers: [], variantes: [] };
      }
      const hasVariantSpecificToken = qTokens.some((t) => nv.includes(t) && !np.includes(t));
      if (hasVariantSpecificToken && qTokens.every((t) => nv.includes(t) || np.includes(t))) {
        return { ...p, nombre: v.nombre, precio: v.precio, stock: v.stock, price_tiers: [], variantes: [] };
      }
    }
  }

  return searchStoreProducts(active, q, { limit: 1, includeOutOfStock: true, hitsFirst: true }).results[0]?.product ?? null;
}

function resolvePromoLinePrice(
  p: StoreProduct,
  qty: number,
  promoPricing?: PromoPricingOverride | null,
): { unit: number; total: number; list: number } | null {
  if (!promoPricing) return null;
  const entries = Object.entries(promoPricing.totalsByQty || {})
    .map(([k, v]) => [Number(k), Number(v)] as const)
    .filter(([k, v]) => Number.isFinite(k) && k >= 1 && Number.isFinite(v) && v > 0);
  if (!entries.length) return null;

  // No pisar el precio de un repuesto/variante con el precio del producto principal de la promo
  if (/repuesto|recambio/i.test(p.nombre) && !/repuesto|recambio/i.test(promoPricing.rawRules || "")) {
    return null;
  }

  const byQty = new Map<number, number>(entries);
  const list = byQty.get(1) ?? (Number(p.precio) || 0);
  const exactTotal = byQty.get(qty);
  if (exactTotal !== undefined) {
    return { total: exactTotal, unit: Math.round(exactTotal / qty), list: list || Math.round(exactTotal / qty) };
  }

  if (qty >= 3) {
    const highestLower = [...byQty.keys()].filter((q) => q < qty).sort((a, b) => b - a)[0];
    if (highestLower !== undefined) {
      const unit = Math.round(byQty.get(highestLower)! / highestLower);
      return { total: unit * qty, unit, list: list || unit };
    }
  }

  if (byQty.has(1)) {
    const unit = byQty.get(1)!;
    return { total: unit * qty, unit, list: unit };
  }
  return null;
}

export function quoteOrder(
  products: StoreProduct[],
  items: QuoteItemInput[],
  city?: string,
  zones: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
  opts?: {
    promoFreeDelivery?: boolean;
    promoPricing?: PromoPricingOverride | null;
    deliveryInfo?: StoreDeliveryInfo | null;
  },
): QuoteResult {
  const avisos: string[] = [];
  const resolved: { p: StoreProduct; qty: number }[] = [];
  for (const it of items || []) {
    const qty = Math.max(1, Math.min(50, Math.floor(Number(it.cantidad) || 1)));
    const p = resolveProduct(products, it.producto);
    if (!p) {
      avisos.push(`No encontré "${it.producto}" en el catálogo: no lo cotices, preguntale al cliente cuál es.`);
      continue;
    }
    const existing = resolved.find((r) => r.p.id === p.id);
    if (existing) existing.qty += qty;
    else resolved.push({ p, qty });
  }

  if (!resolved.length) {
    return {
      ok: false,
      error: "Ningún producto reconocido",
      lineas: [],
      subtotalGs: 0,
      ahorroTotalGs: 0,
      deliveryType: "city_required",
      deliveryGs: 0,
      faltaParaDeliveryGratisGs: 0,
      totalGs: 0,
      entrega: "",
      pago: "",
      avisos,
      instruccionParaElBot: "No cotices nada. Preguntale al cliente qué producto busca.",
    };
  }

  const brandUnits = resolved.reduce(
    (acc, r) => (brandUnitPrice(r.p) !== null ? acc + r.qty : acc),
    0,
  );

  let appliedPromoOverride = false;
  const lineas: QuoteLine[] = resolved.map(({ p, qty }) => {
    const combo = isComboProduct(p.nombre);
    const promoLine = !combo ? resolvePromoLinePrice(p, qty, opts?.promoPricing) : null;
    let list = Number(p.precio) || 0;
    let unit = list;
    let totalLinea = unit * qty;
    let descuento: string | undefined;

    if (promoLine) {
      appliedPromoOverride = true;
      list = promoLine.list;
      unit = promoLine.unit;
      totalLinea = promoLine.total;
      if (unit < list) {
        descuento = `Precio promoción activa: ${fmt(unit)} c/u (${qty} u = ${fmt(totalLinea)})`;
      }
    } else {
      const tier = tierUnitPrice(p, qty);
      if (tier !== null && tier < unit) {
        unit = tier;
        descuento = `Promo por cantidad: ${fmt(tier)} c/u llevando ${qty}`;
      }
      const bu = brandUnitPrice(p);
      if (!combo && bu !== null && brandUnits >= Number(p.marca_descuento!.min_cantidad) && bu < unit) {
        unit = bu;
        descuento = `Descuento combinable ${p.marca_descuento!.marca_nombre || "de marca"} (-${fmt(list - bu)} por unidad) por llevar 2+ artículos de la marca`;
      }
      totalLinea = unit * qty;
    }

    const disponible = Number(p.stock ?? 0) > 0;
    if (!disponible) avisos.push(`"${p.nombre}" está AGOTADO: avisale al cliente, no lo ofrezcas como disponible.`);
    if (combo) avisos.push(`"${p.nombre}" es un COMBO de 2 productos: confirmá que el cliente pidió el combo.`);
    return {
      producto: p.nombre,
      productoId: p.id,
      cantidad: qty,
      precioListaGs: list,
      precioUnitarioAplicadoGs: unit,
      totalLineaGs: totalLinea,
      descuento,
      disponible,
      esCombo: combo,
    };
  });

  if (appliedPromoOverride && opts?.promoPricing?.giftNote) {
    avisos.push(`Promoción activa incluye beneficio/regalo (${opts.promoPricing.giftNote}): respetá exactamente las reglas de la promoción activa.`);
  }

  const subtotal = lineas.reduce((a, l) => a + l.totalLineaGs, 0);
  const totalQty = lineas.reduce((a, l) => a + l.cantidad, 0);
  const ahorro = lineas.reduce((a, l) => a + Math.max(0, l.precioListaGs * l.cantidad - l.totalLineaGs), 0);
  const freeDeliveryMinGs = Number(opts?.deliveryInfo?.envio_minimo_gratis) || FREE_DELIVERY_MIN_GS;
  const freeProductIds = new Set(
    (opts?.deliveryInfo?.productos_con_delivery_gratis || []).map((fp) => Number(fp.id)).filter(Boolean),
  );
  const freeProductNames = new Set(
    (opts?.deliveryInfo?.productos_con_delivery_gratis || []).map((fp) => norm(fp.nombre)).filter(Boolean),
  );
  const anyFreeFlag = resolved.some(
    (r) =>
      Boolean(r.p.delivery_gratis) ||
      freeProductIds.has(Number(r.p.id)) ||
      freeProductNames.has(norm(r.p.nombre)),
  );
  const zone = classifyCity(city, zones);
  const paidDeliveryGs = resolveCityDeliveryCostGs(zone.city || city, opts?.deliveryInfo);
  const promoConditionalDelivery = Boolean(
    opts?.promoPricing?.deliveryConditional || opts?.promoPricing?.freeDeliveryMinQty,
  );
  const qualifies = promoConditionalDelivery
    ? opts?.promoPricing?.freeDeliveryMinQty
      ? totalQty >= opts.promoPricing.freeDeliveryMinQty || subtotal >= freeDeliveryMinGs
      : subtotal >= freeDeliveryMinGs
    : subtotal >= freeDeliveryMinGs ||
      anyFreeFlag ||
      Boolean(opts?.promoFreeDelivery) ||
      Boolean(opts?.promoPricing?.freeDelivery);

  let deliveryType: DeliveryType;
  let deliveryGs = 0;
  let entrega = "";
  let pago = "Pagás al recibir (efectivo o transferencia).";
  let falta = 0;
  let instr = "";

  switch (zone.type) {
    case "unknown":
      deliveryType = "city_required";
      entrega = "Falta la ciudad";
      instr = qualifies
        ? "Si el cliente ya está por confirmar o preguntó envío, preguntale recién su ciudad (ya tiene delivery gratis en Asunción y alrededores desde 1 unidad; PROHIBIDO decir 'desde 150.000 Gs.'). Si solo consultó dudas/uso, no pidas ciudad ni cantidad todavía."
        : "Si el cliente ya pidió cotizar envío o comprar, preguntale su ciudad (delivery gratis en Asunción y alrededores desde 150.000 Gs.). Si solo consultó beneficios/uso, respondé primero sin apurar ciudad ni cantidad.";
      break;
    case "daily":
      if (qualifies) {
        deliveryType = "free_daily";
        entrega = "Delivery GRATIS con la próxima salida disponible (ver reloj de delivery del prompt)";
        instr = "El delivery es GRATIS (0 Gs.). PROHIBIDO cobrar costo de delivery.";
      } else {
        deliveryType = "paid_daily";
        deliveryGs = paidDeliveryGs;
        falta = Math.max(0, freeDeliveryMinGs - subtotal);
        entrega = `Delivery ${fmt(paidDeliveryGs)} con la próxima salida disponible`;
        instr = opts?.promoPricing?.freeDeliveryMinQty
          ? `Delivery ${fmt(paidDeliveryGs)} (tarifa exacta para ${zone.city || city}; en esta promo el delivery gratis aplica recién desde ${opts.promoPricing.freeDeliveryMinQty} unidades). Si el cliente YA dijo la cantidad, NO la vuelvas a preguntar ni le ofrezcas otra cantidad: avanzá con el resumen cobrando ${fmt(paidDeliveryGs)} de delivery. Solo si aún no definió cantidad podés mencionar que desde ${opts.promoPricing.freeDeliveryMinQty} unidades el delivery es gratis.`
          : `Delivery ${fmt(paidDeliveryGs)} (tarifa exacta para ${zone.city || city}). Si el cliente YA dijo la cantidad, NO la vuelvas a preguntar ni le ofrezcas otra cantidad: avanzá con el resumen cobrando ${fmt(paidDeliveryGs)} de delivery. Solo si aún no definió cantidad podés mencionar que faltan ${fmt(falta)} para delivery gratis.`;
      }
      break;
    case "grouped":
      deliveryType = "grouped_far_zone";
      entrega = `Zona alejada (${zone.city}): ruta agrupada ${zones.groupedDefaultDay}, antes si se juntan pedidos`;
      if (!qualifies) {
        deliveryGs = paidDeliveryGs;
        falta = Math.max(0, freeDeliveryMinGs - subtotal);
      }
      instr = "NUNCA prometas entrega hoy ni mañana: se coordina por ruta agrupada y avisás el día.";
      break;
    case "confirm":
      deliveryType = "confirm_coverage";
      entrega = `Cobertura variable (${zone.city}): hay que consultar disponibilidad`;
      instr = "NO prometas delivery gratis ni fecha. Ofrecé alternativa de dirección cercana o derivá a una vendedora.";
      break;
    case "ambiguous_place":
      deliveryType = "city_clarification_needed";
      entrega = `Falta confirmar la ciudad de "${zone.city}"`;
      pago = "Depende de la ciudad confirmada (al recibir en Asunción y alrededores, o previo por transferencia/QR si es encomienda al interior).";
      instr = `PROHIBIDO asumir que "${zone.city}" es encomienda al interior, hablar de transferencia previa o prometer "delivery gratis" todavía. Preguntá con calidez en 1 sola frase neutra: "¡Gracias! 🙌 Disculpá la pregunta para no confundirme: *${zone.city}* sería el barrio, ¿verdad? ¿De qué *ciudad* nos escribís así te confirmo la forma de entrega?" (o "así te confirmo bien cómo te lo hacemos llegar?"). Si el cliente responde con otra referencia y le cuesta precisar la ciudad, ofrecé amablemente que comparta su ubicación o derivá a una vendedora con [[DERIVAR_HUMANO]].`;
      break;
    case "interior":
    default:
      deliveryType = "encomienda";
      entrega = "Encomienda al interior (costo del envío por cuenta del cliente, tarifa de la transportadora)";
      pago = "Se abona ANTES del despacho por transferencia o QR. No hay pago al recibir.";
      instr = "NO pidas ubicación GPS. Pedí agencia preferida y nombre completo.";
  }

  const total = subtotal + deliveryGs;
  if (ahorro > 0) instr += ` Mencioná al cliente el ahorro total de ${fmt(ahorro)}.`;

  return {
    ok: true,
    lineas,
    subtotalGs: subtotal,
    ahorroTotalGs: ahorro,
    deliveryType,
    deliveryGs,
    faltaParaDeliveryGratisGs: falta,
    totalGs: total,
    entrega,
    pago,
    avisos,
    instruccionParaElBot: instr.trim(),
  };
}

export function searchProductsTool(
  products: StoreProduct[],
  query: string,
  baseUrl = "",
  opts?: {
    promoFreeDelivery?: boolean;
    promoPricing?: PromoPricingOverride | null;
    deliveryInfo?: StoreDeliveryInfo | null;
  },
) {
  const { results, restrictedMatch } = searchStoreProducts(products, query, { limit: 5 });
  if (!results.length) {
    return restrictedMatch
      ? { resultados: [], nota: "Ese artículo no se comercializa por WhatsApp. No lo menciones ni des precios." }
      : {
          resultados: [],
          nota: "No figura como artículo separado en la API web. Si el cliente consulta por repuestos, accesorios, características o un artículo de la Promoción activa o Conocimiento del negocio, respondé directamente con esa información (NO digas que no sabés si ya figura ahí).",
        };
  }
  const promoEntries = Object.entries(opts?.promoPricing?.totalsByQty || {})
    .map(([k, v]) => [Number(k), Number(v)] as const)
    .filter(([k, v]) => Number.isFinite(k) && k >= 1 && Number.isFinite(v) && v > 0)
    .sort((a, b) => a[0] - b[0]);
  const promoTierLabels = promoEntries.map(([q, total]) =>
    q === 1 ? `1 u: ${fmt(total)}` : `${q} u: ${fmt(total)} (${fmt(Math.round(total / q))} c/u)`,
  );
  const notaPromoParts: string[] = [];
  if (opts?.promoFreeDelivery || opts?.promoPricing?.freeDelivery) {
    notaPromoParts.push(
      "La promoción activa incluye delivery gratis en Asunción y alrededores desde 1 unidad; respetá el nombre y condiciones de la promo.",
    );
  } else if (opts?.promoPricing?.freeDeliveryMinQty) {
    notaPromoParts.push(
      `En esta promoción el delivery es APARTE (tarifa según ciudad, ej. Asunción/San Lorenzo 15.000 Gs., Luque/Capiatá 20.000 Gs.) por debajo de ${opts.promoPricing.freeDeliveryMinQty} unidades y GRATIS recién desde ${opts.promoPricing.freeDeliveryMinQty} unidades.`,
    );
  }
  if (promoTierLabels.length > 0) {
    notaPromoParts.push(
      `PRECIOS VIGENTES DE LA PROMOCIÓN ACTIVA (PRIORIDAD ABSOLUTA sobre la web): ${promoTierLabels.join(" | ")}${opts?.promoPricing?.giftNote ? ` (${opts.promoPricing.giftNote})` : ""}.`,
    );
  }
  return {
    ...(notaPromoParts.length > 0 ? { notaPromo: notaPromoParts.join(" ") } : {}),
    resultados: results.map(({ product: p }) => {
      const isVariantLike = /repuesto|recambio/i.test(p.nombre);
      const usePromoTiers = promoTierLabels.length > 0 && !isVariantLike && !isComboProduct(p.nombre);
      const tiers = usePromoTiers
        ? promoTierLabels
        : (p.price_tiers || [])
            .filter((t) => Number(t.descuento) > 0)
            .map((t) => `${t.min_cantidad}+ u: ${fmt(Number(p.precio) - Number(t.descuento))} c/u`);
      const bu = brandUnitPrice(p);
      const variants = getStoreProductVariants(p).map((v) => ({
        nombre: v.nombre,
        precioGs: v.precio,
        disponible: v.stock > 0,
      }));
      return {
        id: p.id,
        nombre: p.nombre,
        precioGs: usePromoTiers && opts?.promoPricing?.totalsByQty?.[1] ? opts.promoPricing.totalsByQty[1] : Number(p.precio) || 0,
        disponible: Number(p.stock ?? 0) > 0,
        esCombo: isComboProduct(p.nombre),
        ...(p.descripcion?.trim() ? { descripcion: p.descripcion.trim().slice(0, 180) } : {}),
        ...(variants.length ? { variantes: variants } : {}),
        promosPorCantidad: tiers,
        descuentoMarca:
          bu !== null && p.marca_descuento
            ? `${p.marca_descuento.marca_nombre || "Marca"}: ${fmt(bu)} c/u llevando ${p.marca_descuento.min_cantidad}+ artículos de la marca`
            : undefined,
        imagen: resolveProductImageUrl(p, baseUrl) || undefined,
      };
    }),
  };
}

// ---- Definiciones de tools (formato OpenAI / OpenRouter) ----
export const SALES_TOOLS_OPENAI = [
  {
    type: "function",
    function: {
      name: "buscar_productos",
      description:
        "Busca productos reales del catálogo (precio, stock, promos por cantidad, descuento de marca, imagen). Usala SIEMPRE antes de dar un precio.",
      parameters: {
        type: "object",
        properties: { consulta: { type: "string", description: "Nombre o descripción del producto, ej. 'omega 3 1000mg'" } },
        required: ["consulta"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "cotizar_pedido",
      description:
        "Calcula el total EXACTO del pedido (descuentos, promos, UniErvas, delivery según ciudad). NUNCA calcules precios a mano: usá esta herramienta y copiá sus números.",
      parameters: {
        type: "object",
        properties: {
          items: {
            type: "array",
            items: {
              type: "object",
              properties: {
                producto: { type: "string", description: "Nombre exacto o id del producto" },
                cantidad: { type: "integer", minimum: 1 },
              },
              required: ["producto", "cantidad"],
            },
          },
          ciudad: { type: "string", description: "Ciudad del cliente si ya la dijo" },
        },
        required: ["items"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "derivar_vendedora",
      description: "Pasa la conversación a una vendedora (el bot se pausa). No cierres con pregunta de venta en ese mensaje.",
      parameters: { type: "object", properties: { motivo: { type: "string" } }, required: ["motivo"] },
    },
  },
  {
    type: "function",
    function: {
      name: "enviar_pruebas_encomienda",
      description: "Envía fotos reales de encomiendas despachadas a un cliente del interior que desconfía o pide referencias.",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function",
    function: {
      name: "registrar_pedido_confirmado",
      description:
        "Registra el pedido SOLO cuando el cliente ya confirmó todo (en delivery, ya envió el pin GPS; en encomienda, ya dio ciudad/agencia).",
      parameters: {
        type: "object",
        properties: {
          producto: { type: "string", description: "Producto y cantidad, ej. '2x Filtro Purificador'" },
          totalGs: { type: "integer" },
          ciudad: { type: "string" },
          nombreCliente: { type: "string", description: "Nombre y apellido real del cliente si lo indicó en el chat (sin emojis)" },
        },
        required: ["producto", "totalGs", "ciudad"],
      },
    },
  },
] as const;

export interface SalesToolContext {
  products: StoreProduct[];
  baseUrl: string;
  zones: DeliveryZonesConfig;
  markers: string[];
  promoFreeDelivery?: boolean;
  promoPricing?: PromoPricingOverride | null;
  deliveryInfo?: StoreDeliveryInfo | null;
}

export function executeSalesTool(name: string, rawArgs: any, ctx: SalesToolContext): unknown {
  const args = rawArgs && typeof rawArgs === "object" ? rawArgs : {};
  switch (name) {
    case "buscar_productos":
      return searchProductsTool(ctx.products, String(args.consulta || ""), ctx.baseUrl, {
        promoFreeDelivery: ctx.promoFreeDelivery,
        promoPricing: ctx.promoPricing,
      });
    case "cotizar_pedido":
      return quoteOrder(ctx.products, Array.isArray(args.items) ? args.items : [], args.ciudad, ctx.zones, {
        promoFreeDelivery: ctx.promoFreeDelivery,
        promoPricing: ctx.promoPricing,
        deliveryInfo: ctx.deliveryInfo,
      });
    case "derivar_vendedora":
      if (!ctx.markers.includes("[[DERIVAR_HUMANO]]")) ctx.markers.push("[[DERIVAR_HUMANO]]");
      return { ok: true, nota: "Derivación registrada. Despedite brevemente indicando que una vendedora lo atiende (respetando el horario)." };
    case "enviar_pruebas_encomienda":
      if (!ctx.markers.includes("[[ENVIAR_PRUEBAS_ENCOMIENDA]]")) ctx.markers.push("[[ENVIAR_PRUEBAS_ENCOMIENDA]]");
      return { ok: true, nota: "Se enviarán las fotos. Avisale al cliente que se las compartís ahora." };
    case "registrar_pedido_confirmado": {
      const total = Math.max(0, Math.round(Number(args.totalGs) || 0));
      const clean = (s: unknown) => String(s || "").replace(/[|\[\]\n]/g, " ").trim();
      const customerNamePart = clean(args.nombreCliente);
      ctx.markers.push(
        customerNamePart
          ? `[[PEDIDO_CONFIRMADO: ${clean(args.producto)} | ${total} | ${clean(args.ciudad)} | ${customerNamePart}]]`
          : `[[PEDIDO_CONFIRMADO: ${clean(args.producto)} | ${total} | ${clean(args.ciudad)}]]`,
      );
      return { ok: true, nota: "Pedido registrado. Confirmá el cierre al cliente." };
    }
    default:
      return { error: `Herramienta desconocida: ${name}` };
  }
}

export async function buildSalesToolContext(
  zones: DeliveryZonesConfig = DEFAULT_DELIVERY_ZONES_CONFIG,
  promoFreeDelivery = false,
  promoPricing: PromoPricingOverride | null = null,
): Promise<SalesToolContext | null> {
  const base = process.env.STORE_API_URL?.trim();
  if (!base) return null;
  try {
    const [products, deliveryInfo] = await Promise.all([
      fetchStoreProducts(base),
      fetchStoreDeliveryInfo(base).catch(() => DEFAULT_STORE_DELIVERY_INFO),
    ]);
    if (!products.length) return null;
    return {
      products,
      baseUrl: base.replace(/\/+$/, ""),
      zones,
      markers: [],
      promoFreeDelivery,
      promoPricing,
      deliveryInfo,
    };
  } catch {
    return null;
  }
}
