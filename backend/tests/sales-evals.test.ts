import test from "node:test";
import assert from "node:assert/strict";
import { quoteOrder, searchProductsTool, executeSalesTool, classifyCity } from "../src/services/sales-tools.service";
import {
  buildConsultativeSalesGuidance,
  detectStageAndZone,
  hasExplicitOrderOrDeliverySignal,
  isConsultativeDiscoveryTurn,
  pruneSystemPromptForDiscovery,
  pruneSystemPromptForZone,
} from "../src/services/prompt-context.service";
import type { StoreProduct } from "../src/services/store-inventory.service";

const UE = { marca_nombre: "UniErvas", min_cantidad: 2, tipo_descuento: "monto_fijo", valor: 10000 };

const catalog: StoreProduct[] = [
  { id: 1, nombre: "Filtro Purificador de Agua", precio: 120000, stock: 10, activo: true, price_tiers: [{ min_cantidad: 2, descuento: 20000 }], variantes: [{ nombre: "Filtro de Repuesto para el purificador", precio: 40000, stock: 20 }] },
  { id: 26, nombre: "Magnesio citrato 120caps + Potasio 120caps combo", precio: 150000, stock: 5, activo: true, price_tiers: [{ min_cantidad: 2, descuento: 10000 }], marca_descuento: UE },
  { id: 27, nombre: "Potasio citrato 120 caps UE", precio: 85000, stock: 5, activo: true, price_tiers: [{ min_cantidad: 2, descuento: 10000 }], marca_descuento: UE },
  { id: 28, nombre: "Magnesio citrato 120 caps UE", precio: 85000, stock: 5, activo: true, marca_descuento: UE },
  { id: 30, nombre: "Vitamina A-Z 60 caps", precio: 55000, stock: 5, activo: true },
  { id: 40, nombre: "Omega 3 120 capsulas DPA-DHA 1000mg UE", precio: 100000, stock: 5, activo: true, marca_descuento: UE },
  { id: 41, nombre: "Omega 3 Puro 1000mg + Magnesio citrato 120caps combo", precio: 170000, stock: 5, activo: true },
  { id: 42, nombre: "Espirulina Pura 150 capsulas", precio: 150000, stock: 5, activo: true },
  { id: 50, nombre: "Vitamina B12 Cianocobalamina 60 Cápsulas", precio: 60000, stock: 0, activo: true },
  { id: 99, nombre: "Ozempic semaglutida", precio: 500000, stock: 3, activo: true },
] as any;

test("Filtro x2 en Luque: 200k, delivery gratis", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 2 }], "Luque");
  assert.equal(q.totalGs, 200000);
  assert.equal(q.deliveryType, "free_daily");
  assert.equal(q.deliveryGs, 0);
});

test("Filtro x1 en Luque: 120k + delivery 20k y falta para gratis", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro", cantidad: 1 }], "Luque");
  assert.equal(q.deliveryType, "paid_daily");
  assert.equal(q.deliveryGs, 20000);
  assert.equal(q.totalGs, 140000);
  assert.equal(q.faltaParaDeliveryGratisGs, 30000);
});

test("Filtro x1 en Asunción: 120k + delivery 15k", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro", cantidad: 1 }], "Asunción");
  assert.equal(q.deliveryType, "paid_daily");
  assert.equal(q.deliveryGs, 15000);
  assert.equal(q.totalGs, 135000);
  assert.equal(q.faltaParaDeliveryGratisGs, 30000);
});

test("Combo UE 150k + Potasio UE extra => 75k y total 225k (Mirta/UniErvas)", () => {
  const q = quoteOrder(
    catalog,
    [{ producto: "Magnesio citrato 120caps + Potasio 120caps combo", cantidad: 1 }, { producto: "Potasio citrato 120 caps UE", cantidad: 1 }],
    "San Lorenzo",
  );
  const potasio = q.lineas.find((l) => l.productoId === 27)!;
  assert.equal(potasio.precioUnitarioAplicadoGs, 75000);
  assert.equal(q.totalGs, 225000);
  assert.equal(q.ahorroTotalGs, 10000);
  assert.equal(q.deliveryGs, 0);
});

test("2 combos UE = 280k sin doble descuento; delivery gratis", () => {
  const q = quoteOrder(catalog, [{ producto: "Magnesio citrato 120caps + Potasio 120caps combo", cantidad: 2 }], "San Lorenzo");
  assert.equal(q.totalGs, 280000);
});

test("2x Potasio UE = 150k (no apila tier + marca)", () => {
  const q = quoteOrder(catalog, [{ producto: "Potasio citrato 120 caps UE", cantidad: 2 }], "Asunción");
  assert.equal(q.subtotalGs, 150000);
});

test("Un solo UE no recibe descuento de marca", () => {
  const q = quoteOrder(catalog, [{ producto: "Magnesio citrato 120 caps UE", cantidad: 1 }], "Luque");
  assert.equal(q.subtotalGs, 85000);
});

test("Omega 3 individual + Espirulina en Encarnación = 250k, encomienda sin GPS (Paola)", () => {
  const q = quoteOrder(catalog, [{ producto: "omega 3 1000mg", cantidad: 1 }, { producto: "Espirulina Pura 150 capsulas", cantidad: 1 }], "Encarnación");
  assert.equal(q.lineas[0].esCombo, false);
  assert.equal(q.subtotalGs, 250000);
  assert.equal(q.deliveryType, "encomienda");
  assert.match(q.pago, /ANTES/);
  assert.match(q.instruccionParaElBot, /NO pidas ubicaci/);
});

test("Ypané => ruta agrupada sábados, nunca hoy", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 2 }], "Ypané");
  assert.equal(q.deliveryType, "grouped_far_zone");
  assert.match(q.entrega, /sábados/i);
});

test("Itagua (typo) también es zona agrupada", () => {
  assert.equal(classifyCity("Itagua").type, "grouped");
});

test("Limpio => consultar disponibilidad", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 2 }], "Limpio");
  assert.equal(q.deliveryType, "confirm_coverage");
});

test("Sin ciudad => city_required", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 1 }]);
  assert.equal(q.deliveryType, "city_required");
});

test("Producto agotado genera aviso", () => {
  const q = quoteOrder(catalog, [{ producto: "Vitamina B12", cantidad: 1 }], "Luque");
  assert.ok(q.avisos.some((a) => /AGOTADO/.test(a)));
});

test("Producto restringido Meta nunca aparece en la búsqueda", () => {
  const r: any = searchProductsTool(catalog, "ozempic");
  assert.equal(r.resultados.length, 0);
  assert.match(r.nota, /WhatsApp/);
});

test("Búsqueda individual no prioriza combos (anti-combo)", () => {
  const r: any = searchProductsTool(catalog, "omega 3 1000mg");
  assert.equal(r.resultados[0].esCombo, false);
});

test("Herramientas de acción generan marcadores legacy", () => {
  const ctx = { products: catalog, baseUrl: "", zones: undefined as any, markers: [] as string[] };
  executeSalesTool("derivar_vendedora", { motivo: "x" }, ctx);
  executeSalesTool("registrar_pedido_confirmado", { producto: "2x Filtro", totalGs: 200000, ciudad: "Luque" }, ctx);
  assert.deepEqual(ctx.markers, ["[[DERIVAR_HUMANO]]", "[[PEDIDO_CONFIRMADO: 2x Filtro | 200000 | Luque]]"]);
});

test("Detecta zona y poda reglas irrelevantes", () => {
  const prompt = [
    "## Reglas",
    "- PAGOS EN ENCOMIENDA (Interior): x",
    "- PAGOS EN DELIVERY: y",
    "- **DELIVERY GRATIS OBLIGATORIO ≥ 150.000**: z",
    "  * sub",
    "- otra regla",
    "",
    "## Reglas de horarios de delivery y MotoBolt",
    "- moto",
    "## Siguiente",
    "- fin",
  ].join("\n");
  const daily = pruneSystemPromptForZone(prompt, detectStageAndZone([{ role: "user", content: "soy de San Lorenzo" }]).zone);
  assert.ok(!daily.includes("PAGOS EN ENCOMIENDA"));
  assert.ok(daily.includes("PAGOS EN DELIVERY"));
  const interior = pruneSystemPromptForZone(prompt, detectStageAndZone([{ role: "user", content: "para Concepcion por encomienda" }]).zone);
  assert.ok(!interior.includes("PAGOS EN DELIVERY"));
  assert.ok(!interior.includes("* sub"));
  assert.ok(!interior.includes("MotoBolt"));
  assert.ok(interior.includes("- otra regla"));
  assert.ok(interior.includes("## Siguiente"));
  assert.equal(pruneSystemPromptForZone(prompt, "unknown"), prompt);
});

test("Promo con delivery gratis: 1 filtro en Luque queda en 120k sin delivery", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 1 }], "Luque", undefined, { promoFreeDelivery: true });
  assert.equal(q.deliveryType, "free_daily");
  assert.equal(q.totalGs, 120000);
  assert.match(q.instruccionParaElBot, /GRATIS/);
});

test("Delivery pago: instruye a no repreguntar cantidad", () => {
  const q = quoteOrder(catalog, [{ producto: "Filtro Purificador de Agua", cantidad: 1 }], "Luque");
  assert.match(q.instruccionParaElBot, /NO la vuelvas a preguntar/);
});

import {
  buildConversationStateGuard,
  sanitizeLiveInventoryForActivePromo,
  sanitizeLiveInventoryForPromoFreeDelivery,
} from "../src/services/ai.service";
import {
  adaptFollowUpMessageForContext,
  getNextFollowUpAllowedTime,
  shouldSkipFollowUpForContact,
} from "../src/services/followup.service";
import { extractPromoPricingOverrides, formatActivePromoPrompt } from "../src/services/promo.service";
import { formatMatchingInventory } from "../src/services/store-inventory.service";

test("Escalera de entrega: encargado -> MotoBolt -> vendedora", () => {
  const base = [
    { role: "user", content: "quiero 1 filtro, soy de Luque" },
    { role: "assistant", content: "Resumen de tu pedido ... ¿Me confirmás el pedido?" },
    { role: "user", content: "a que hora mañana en la tarde creo que no voy a estar" },
  ];
  const g1 = buildConversationStateGuard(base);
  assert.match(g1, /ESCALERA DE ENTREGA/);
  assert.match(g1, /encargado/);
  assert.match(g1, /NO derives todav/);
  const g2 = buildConversationStateGuard([
    ...base,
    { role: "assistant", content: "Podés dejarlo con un encargado o recibirlo en tu trabajo." },
    { role: "user", content: "no voy a estar igual" },
  ]);
  assert.match(g2, /ofrecé \*MotoBolt\*/);
  const g3 = buildConversationStateGuard([
    ...base,
    { role: "assistant", content: "Podés dejarlo con un encargado. También MotoBolt corre por tu cuenta." },
    { role: "user", content: "no voy a estar tampoco" },
  ]);
  assert.match(g3, /\[\[DERIVAR_HUMANO\]\]/);
});

test("Pregunta de retiro: somos de San Lorenzo", () => {
  const g = buildConversationStateGuard([
    { role: "assistant", content: "Resumen de tu pedido" },
    { role: "user", content: "de dond son si quiere pasar a buscar" },
  ]);
  assert.match(g, /SAN LORENZO/);
});

test("Promo con delivery gratis sin ciudad: instruye delivery gratis desde 1 unidad y prohibe decir desde 150.000", () => {
  const q = quoteOrder(
    catalog,
    [{ producto: "Filtro Purificador de Agua", cantidad: 1 }],
    undefined,
    undefined,
    { promoFreeDelivery: true },
  );
  assert.equal(q.deliveryType, "city_required");
  assert.match(q.instruccionParaElBot, /delivery gratis en Asunción y alrededores desde 1 unidad/i);
  assert.match(q.instruccionParaElBot, /PROHIBIDO decir 'desde 150\.000 Gs\.'/i);
});

test("Busqueda de accesorio sin match en web remite a Promocion activa y Conocimiento", () => {
  const r: any = searchProductsTool(catalog, "accesorio inexistente", "", { promoFreeDelivery: true });
  assert.equal(r.resultados.length, 0);
  assert.match(r.nota, /Promoción activa|Conocimiento del negocio/);
  assert.doesNotMatch(r.nota, /Preguntale al cliente qué producto busca/);
});

test("sanitizeLiveInventoryForPromoFreeDelivery reemplaza lineas de minimo 150.000 Gs.", () => {
  const raw = [
    "- Purificador de Agua 5 Capas | Precio unitario: 120.000 Gs. | Estado: DISPONIBLE",
    "  Delivery / Encomienda: 1 unidad no tiene delivery gratis; desde 2 unidades (200.000 Gs.) puede calificar",
    "  Delivery / Encomienda: en pedidos desde 150.000 Gs. puede calificar",
  ].join("\n");
  const sanitized = sanitizeLiveInventoryForPromoFreeDelivery(raw);
  assert.doesNotMatch(sanitized, /1 unidad no tiene delivery gratis/);
  assert.doesNotMatch(sanitized, /en pedidos desde 150\.000 Gs\./);
  assert.match(sanitized, /delivery GRATIS en Asunción y alrededores desde 1 unidad/);
});

test("Ritmo consultivo: frena cierre apurado cuando el cliente duda o consulta uso/repuestos", () => {
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "Hola, como se instala y tienen repuestos?" }], true),
    true,
  );
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "Para que sirve el magnesio citrato?" }], false),
    true,
  );
  const guide = buildConsultativeSalesGuidance(
    [{ role: "user", content: "Hola, quiero saber del filtro" }],
    true,
  );
  assert.match(guide, /Ritmo de conversación consultiva/);
  assert.match(guide, /ESTRICTAMENTE PROHIBIDO.*zona o dirección/is);
  assert.equal(hasExplicitOrderOrDeliverySignal("FILTRO quiero más info"), false);
  assert.equal(hasExplicitOrderOrDeliverySignal("FILTRO ¡Hola! Quiero hacer un pedido con delivery gratis"), false);
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "FILTRO ¡Hola! Quiero hacer un pedido con delivery gratis" }], true),
    true,
  );
  assert.equal(hasExplicitOrderOrDeliverySignal("Quiero 2 filtros para San Lorenzo"), true);

  const fullPrompt = [
    "## Estrategia comercial",
    "- beneficios",
    "## Reglas de horarios de delivery y MotoBolt",
    "- motobolt",
    "## Secuencia obligatoria de cierre (RESUMEN -> CONFIRMACION)",
    "- pedir direccion",
    "## Reglas de seguridad",
    "- ok",
  ].join("\n");
  const pruned = pruneSystemPromptForDiscovery(fullPrompt);
  assert.doesNotMatch(pruned, /MotoBolt|Secuencia obligatoria de cierre|pedir direccion/);
  assert.match(pruned, /Estrategia comercial/);
  assert.match(pruned, /Reglas de seguridad/);

  // Via rapida: no frena si ya pide comprar, dice ciudad o pregunta precio directo
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "Quiero 2 filtros para San Lorenzo" }], true),
    false,
  );
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "Dale me sirve, como hacemos para pedir?" }], true),
    false,
  );
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "Cuanto cuesta el magnesio?" }], false),
    false,
  );
  assert.equal(
    isConsultativeDiscoveryTurn(
      [
        { role: "user", content: "Hola, soy de Luque" },
        { role: "assistant", content: "Llevarías 1 o 2?" },
        { role: "user", content: "1 quiero" },
      ],
      true,
    ),
    false,
  );
});

test("Pedido de foto real sin IA deriva a vendedora con horario y prohibe seguir vendiendo", () => {
  const night = new Date("2026-12-18T02:20:00Z"); // 23:20 PY
  const guard = buildConversationStateGuard(
    [{ role: "user", content: "tenes una foto del producto real sin ia?" }],
    { now: night },
  );
  assert.match(guard, /foto real del producto sin IA/i);
  assert.match(guard, /mañana desde las 08:00 hs/);
  assert.match(guard, /\[\[DERIVAR_HUMANO\]\]/);
  assert.match(guard, /PROHIBIDO.*seguir vendiendo/i);
  assert.equal(
    isConsultativeDiscoveryTurn([{ role: "user", content: "quiero foto real sin ia" }], true),
    false,
  );
});

test("Variantes en API web: filtro de repuesto aparece en busqueda/inventario y cotiza a 40.000 Gs.", () => {
  const search: any = searchProductsTool(catalog, "filtro de repuesto");
  assert.equal(search.resultados.length, 1);
  assert.equal(search.resultados[0].variantes[0].nombre, "Filtro de Repuesto para el purificador");
  assert.equal(search.resultados[0].variantes[0].precioGs, 40000);

  const inv = formatMatchingInventory(catalog, [{ role: "user", content: "tienen filtro de repuesto?" }]);
  assert.match(inv, /Filtro de Repuesto para el purificador \(40\.000 Gs\., DISPONIBLE\)/);

  const q = quoteOrder(catalog, [{ producto: "Filtro de Repuesto para el purificador", cantidad: 1 }], "Luque");
  assert.equal(q.lineas[0].precioUnitarioAplicadoGs, 40000);
  assert.equal(q.subtotalGs, 40000);
});

test("Follow-up adapta 'suplementos' a Filtro Purificador y evita enviar de madrugada", () => {
  const adapted = adaptFollowUpMessageForContext(
    "Hola! Quedaste con alguna duda sobre nuestros suplementos? Contame en que te puedo ayudar.",
    { activePromo: { name: "Filtro Purificador", category: "hogar" }, recentText: "purificador de agua" },
  );
  assert.doesNotMatch(adapted, /suplementos/i);
  assert.match(adapted, /Filtro Purificador de Agua/);

  const twoAmPy = new Date("2026-12-18T05:39:00Z"); // 02:39 PY
  assert.notEqual(getNextFollowUpAllowedTime(twoAmPy), null);
  const elevenAmPy = new Date("2026-12-18T14:00:00Z"); // 11:00 PY
  assert.equal(getNextFollowUpAllowedTime(elevenAmPy), null);
});

test("Follow-up se bloquea para clientes con Pedido confirmado o pedido reciente", () => {
  assert.equal(shouldSkipFollowUpForContact({ contactTags: ["Pedido confirmado"] }), true);
  assert.equal(shouldSkipFollowUpForContact({ contactTags: ["lead", "pedido confirmado"] }), true);
  assert.equal(shouldSkipFollowUpForContact({ contactTags: [], hasConfirmedOrRecentOrder: true }), true);
  assert.equal(shouldSkipFollowUpForContact({ contactTags: ["Interesado"], hasConfirmedOrRecentOrder: false }), false);
});

test("Follow-up suaviza frases de venta desesperada manteniendo tono consultivo", () => {
  const raw = "Hola! Quedaste con alguna duda sobre nuestros suplementos? Contame en que te puedo ayudar y te paso precios y opciones de envio.";
  const filterMsg = adaptFollowUpMessageForContext(raw, {
    activePromo: { name: "Filtro Purificador", category: "hogar" },
    recentText: "purificador de agua",
  });
  assert.doesNotMatch(filterMsg, /suplementos|te paso precios|opciones de envio/i);
  assert.match(filterMsg, /Filtro Purificador de Agua/);
  assert.match(filterMsg, /en que te puedo ayudar/i);

  const suppMsg = adaptFollowUpMessageForContext(raw, {
    activePromo: { name: "Magnesio", category: "suplementos" },
    recentText: "magnesio",
  });
  assert.doesNotMatch(suppMsg, /te paso precios|opciones de envio/i);
  assert.match(suppMsg, /suplementos/i);

  const pushy = adaptFollowUpMessageForContext("Hola! Todavía querés el filtro? Cuántas unidades te llevás?", {
    activePromo: { name: "Filtro Purificador", category: "hogar" },
  });
  assert.doesNotMatch(pushy, /cu[aá]ntas unidades/i);
  assert.match(pushy, /duda|ayudar/i);
});

test("Promo activa (1=120 + regalo, 2=220) pisa precio viejo de la API web (2x200) sin pisar repuesto (40k)", () => {
  const promoPrompt = formatActivePromoPrompt({
    name: "Filtro Purificador",
    category: "hogar",
    message: "Hola! Filtro Purificador con delivery gratis.",
    aiContext: "1 es 120 + regalo y 2 son 220. Delivery gratis en Asuncion y alrededores desde 1 unidad.",
  });

  const parsed = extractPromoPricingOverrides(promoPrompt);
  assert.ok(parsed);
  assert.equal(parsed!.totalsByQty[1], 120000);
  assert.equal(parsed!.totalsByQty[2], 220000);
  assert.equal(parsed!.freeDelivery, true);
  assert.match(parsed!.giftNote || "", /regalo/i);

  // Cotizacion x2 usa 220.000 (NO el 200.000 viejo del catalogo web)
  const q2 = quoteOrder(
    catalog,
    [{ producto: "Filtro Purificador de Agua", cantidad: 2 }],
    "Luque",
    undefined,
    { promoFreeDelivery: true, promoPricing: parsed },
  );
  assert.equal(q2.subtotalGs, 220000);
  assert.equal(q2.totalGs, 220000);
  assert.equal(q2.lineas[0].precioUnitarioAplicadoGs, 110000);
  assert.equal(q2.deliveryType, "free_daily");
  assert.ok(q2.avisos.some((a) => /regalo/i.test(a)));

  // Cotizacion x3 usa 110.000 c/u = 330.000
  const q3 = quoteOrder(
    catalog,
    [{ producto: "Filtro Purificador de Agua", cantidad: 3 }],
    "Asuncion",
    undefined,
    { promoFreeDelivery: true, promoPricing: parsed },
  );
  assert.equal(q3.subtotalGs, 330000);

  // Cotizacion x1 = 120.000 + delivery gratis
  const q1 = quoteOrder(
    catalog,
    [{ producto: "Filtro Purificador de Agua", cantidad: 1 }],
    "Luque",
    undefined,
    { promoFreeDelivery: true, promoPricing: parsed },
  );
  assert.equal(q1.subtotalGs, 120000);
  assert.equal(q1.totalGs, 120000);

  // Repuesto mantiene su propio precio de 40.000 Gs.
  const qRep = quoteOrder(
    catalog,
    [{ producto: "Filtro de Repuesto para el purificador", cantidad: 1 }],
    "Luque",
    undefined,
    { promoFreeDelivery: true, promoPricing: parsed },
  );
  assert.equal(qRep.subtotalGs, 40000);

  // searchProductsTool expone los precios vigentes de la promo en lugar del 100k viejo
  const search: any = searchProductsTool(catalog, "Filtro Purificador", "", {
    promoFreeDelivery: true,
    promoPricing: parsed,
  });
  assert.match(search.notaPromo, /220\.000/);
  assert.ok(search.resultados[0].promosPorCantidad.some((t: string) => /220\.000/.test(t)));
  assert.ok(!search.resultados[0].promosPorCantidad.some((t: string) => /100\.000/.test(t)));

  // sanitizeLiveInventoryForActivePromo oculta el 2x200 viejo del bloque de inventario
  const invRaw = [
    "- Purificador de Agua 5 Capas | Precio unitario: 120.000 Gs. | Estado: DISPONIBLE",
    "  Promociones por cantidad: 2 a 10 unidades: 100.000 Gs. c/u (2 unidades = 200.000 Gs.)",
    "  Delivery / Encomienda: en pedidos desde 150.000 Gs. puede calificar",
  ].join("\n");
  const invClean = sanitizeLiveInventoryForActivePromo(invRaw, promoPrompt);
  assert.doesNotMatch(invClean, /200\.000|100\.000/);
  assert.match(invClean, /Promoción activa/);
});
