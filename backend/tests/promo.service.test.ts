import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractPromoPricingOverrides, formatActivePromoPrompt, matchBotPromo, normalizeExtraImages, normalizePromoResources, type PromoLike } from "../src/services/promo.service";
import { quoteOrder } from "../src/services/sales-tools.service";
import { sanitizeLiveInventoryForActivePromo } from "../src/services/ai.service";
import { resolveCityDeliveryCostGs } from "../src/services/store-inventory.service";

const PROMOS: PromoLike[] = [
  {
    id: "p1",
    name: "Oregano 60 caps Delivery Gratis",
    keywords: ["ORE", "promo oregano"],
    message: "Hola! Promo Oregano con delivery gratis en Asuncion y alrededores.",
    imageUrl: "/uploads/promo-oregano.jpg",
    aiContext: "Delivery gratis en Asuncion y alrededores desde 1 unidad.",
    isActive: true,
    priority: 10,
  },
  {
    id: "p2",
    name: "Berberina 2x150",
    keywords: ["BERB", "berberina 2x150"],
    message: "Promo Berberina 2 unidades por 150.000 Gs.",
    isActive: true,
    priority: 5,
  },
];

describe("promo.service", () => {
  it("detecta codigos cortos al inicio como 'ORE !hola quiero hacer un pedido...'", () => {
    const match = matchBotPromo("ORE !hola quiero hacer un pedido con delivery grtatis", PROMOS);
    assert.equal(match?.id, "p1");
  });

  it("no da falso positivo de codigo corto dentro de otra palabra", () => {
    const match = matchBotPromo("tienen suplementos de colores?", PROMOS);
    assert.equal(match, null);
  });

  it("formatea el contexto de promo activa para el AI_AGENT", () => {
    const text = formatActivePromoPrompt(PROMOS[0]);
    assert.match(text, /Promoción activa en esta conversación: Oregano 60 caps Delivery Gratis/);
    assert.match(text, /Delivery gratis en Asuncion y alrededores desde 1 unidad/);
    assert.doesNotMatch(text, /200\.000|300\.000/);
    assert.match(text, /dividí el precio del pack mayor/i);
    assert.match(text, /NUNCA sumes/);
    assert.match(text, /mismo producto/);
  });

  it("incluye guia de nicho para suplementos y hogar", () => {
    const sup = formatActivePromoPrompt({ ...PROMOS[0], category: "suplementos" });
    assert.match(sup, /Nicho: SUPLEMENTOS/);
    assert.match(sup, /Playbook activo/);

    const hogar = formatActivePromoPrompt({ ...PROMOS[1], name: "Goma Sello", category: "hogar" });
    assert.match(hogar, /Nicho: PRODUCTOS PARA EL HOGAR/);
    assert.match(hogar, /enfoque práctico/i);
  });

  it("normalizeExtraImages limpia, deduplica y limita a 4 fotos extra", () => {
    const normalized = normalizeExtraImages([
      " /uploads/a.jpg ",
      "",
      "/uploads/b.jpg",
      "/uploads/a.jpg",
      "/uploads/c.jpg",
      "/uploads/d.jpg",
      "/uploads/e.jpg",
    ]);
    assert.deepEqual(normalized, ["/uploads/a.jpg", "/uploads/b.jpg", "/uploads/c.jpg", "/uploads/d.jpg"]);
    assert.deepEqual(normalizeExtraImages(" /uploads/1.jpg, /uploads/2.jpg \n /uploads/1.jpg "), [
      "/uploads/1.jpg",
      "/uploads/2.jpg",
    ]);
  });

  it("prioriza una promo activa por nombre de producto si no coincide ninguna keyword", () => {
    const promosWithWater: PromoLike[] = [
      ...PROMOS,
      {
        id: "p3",
        name: "Purificador de Agua 7 Etapas Promo Delivery Gratis",
        keywords: ["PURI7"],
        message: "Promo Purificador de Agua con delivery gratis!",
        isActive: true,
        priority: 8,
      },
      {
        id: "p4",
        name: "Purificador de Agua Inactivo",
        keywords: [],
        message: "Promo vieja",
        isActive: false,
        priority: 99,
      },
    ];

    assert.equal(matchBotPromo("Hola, tenés purificador de agua?", promosWithWater)?.id, "p3");
    assert.equal(matchBotPromo("Quiero 2 purificadores de agua", promosWithWater)?.id, "p3");
    assert.equal(matchBotPromo("Precio de la berberina?", promosWithWater)?.id, "p2");
    assert.equal(matchBotPromo("Hola, toman agua?", promosWithWater), null);
    assert.equal(matchBotPromo("Hola quiero info de productos", promosWithWater), null);
  });

  it("normalizePromoResources genera slugs únicos, infiere tipo y limita a 6", () => {
    const res = normalizePromoResources([
      { title: "Video de instalación", url: "/uploads/instalar.mp4", whenToSend: "Cuando pregunte cómo instalar" },
      { title: "Video de instalación", url: "/uploads/instalar2.mp4", whenToSend: "Segunda versión" },
      { title: "Guía rápida", url: "/uploads/guia.pdf" },
      { title: "Foto rosca", url: "/uploads/rosca.jpg" },
      { title: "", url: "/uploads/sin-titulo.jpg" },
      { title: "Extra 1", url: "/uploads/1.jpg" },
      { title: "Extra 2", url: "/uploads/2.jpg" },
      { title: "Extra 3", url: "/uploads/3.jpg" },
    ]);
    assert.equal(res.length, 6);
    assert.equal(res[0].id, "video-de-instalacion");
    assert.equal(res[0].type, "video");
    assert.equal(res[1].id, "video-de-instalacion-2");
    assert.equal(res[2].type, "document");
    assert.equal(res[3].type, "image");
  });

  it("formatActivePromoPrompt omite recursos vacíos y evita reenviar los ya enviados", () => {
    const withoutRes = formatActivePromoPrompt(PROMOS[0]);
    assert.doesNotMatch(withoutRes, /RECURSO:/);

    const resources = [
      { id: "video-inst", title: "Video instalación", type: "video" as const, url: "/uploads/v.mp4", whenToSend: "Si pregunta cómo se instala" },
      { id: "guia-pdf", title: "Guía PDF", type: "document" as const, url: "/uploads/g.pdf", whenToSend: "Si pide manual" },
    ];
    const withRes = formatActivePromoPrompt({ ...PROMOS[0], resources, sentResourceIds: ["video-inst"] });
    assert.match(withRes, /\[\[RECURSO:guia-pdf\]\]/);
    assert.doesNotMatch(withRes, /\[\[RECURSO:video-inst\]\]/);
    assert.match(withRes, /Recursos YA enviados en esta conversación: "Video instalación"/);
    assert.match(withRes, /DERIVAR_HUMANO/);
  });

  it("extractPromoPricingOverrides tolera error de tipeo de dos ceros (ej. 2 x 220.00 Gs)", () => {
    const overrides = extractPromoPricingOverrides(
      "1 x120.000 Gs delivery gratis + un repuesto Adicional gratis\n2 x 220.00 Gs delivery gratis + un repuesto Adicional gratis",
    );
    assert.ok(overrides);
    assert.equal(overrides.totalsByQty[1], 120000);
    assert.equal(overrides.totalsByQty[2], 220000);
  });

  it("respeta delivery condicional en promo Goma Sello (gratis recién desde 3 unidades, aparte en 1 y 2)", () => {
    const gomaMessage = [
      "Goma, Sello para puertas.",
      "1 unidad: Gs. 55.000 (delivery aparte)",
      "2 unidades: Gs. 100.000 (delivery aparte)",
      "Desde 3 unidades: Gs. 150.000 + delivery gratis en Asunción y alrededores 🎉",
      "Hacemos envio para el interior también 🇵🇾",
    ].join("\n");
    const promoPrompt = formatActivePromoPrompt({
      name: "Goma Sello 367",
      category: "hogar",
      message: gomaMessage,
    });
    const overrides = extractPromoPricingOverrides(promoPrompt);
    assert.ok(overrides);
    assert.equal(overrides.totalsByQty[1], 55000);
    assert.equal(overrides.totalsByQty[2], 100000);
    assert.equal(overrides.totalsByQty[3], 150000);
    assert.equal(overrides.freeDelivery, false);
    assert.equal(overrides.deliveryConditional, true);
    assert.equal(overrides.freeDeliveryMinQty, 3);

    const products = [
      {
        id: 77,
        nombre: "Goma Sello para puertas 367",
        precio: 55000,
        stock: 50,
        activo: true,
        delivery_gratis: true, // incluso si la API web lo marca gratis
      },
    ];
    const q1 = quoteOrder(products as any, [{ producto: "goma sello", cantidad: 1 }], "Luque", undefined, {
      promoFreeDelivery: false,
      promoPricing: overrides,
    });
    assert.equal(q1.deliveryType, "paid_daily");
    assert.equal(q1.deliveryGs, 20000);
    assert.equal(q1.totalGs, 75000);

    const q2 = quoteOrder(products as any, [{ producto: "goma sello", cantidad: 2 }], "Luque", undefined, {
      promoFreeDelivery: false,
      promoPricing: overrides,
    });
    assert.equal(q2.deliveryType, "paid_daily");
    assert.equal(q2.deliveryGs, 20000);
    assert.equal(q2.totalGs, 120000);

    const q2Asuncion = quoteOrder(products as any, [{ producto: "goma sello", cantidad: 2 }], "Asunción", undefined, {
      promoFreeDelivery: false,
      promoPricing: overrides,
    });
    assert.equal(q2Asuncion.deliveryType, "paid_daily");
    assert.equal(q2Asuncion.deliveryGs, 15000);
    assert.equal(q2Asuncion.totalGs, 115000);

    const q3 = quoteOrder(products as any, [{ producto: "goma sello", cantidad: 3 }], "Luque", undefined, {
      promoFreeDelivery: false,
      promoPricing: overrides,
    });
    assert.equal(q3.deliveryType, "free_daily");
    assert.equal(q3.deliveryGs, 0);
    assert.equal(q3.totalGs, 150000);

    const liveInv = "  Delivery / Encomienda: en pedidos desde 150.000 Gs. puede calificar para delivery gratis";
    const sanitizedGoma = sanitizeLiveInventoryForActivePromo(liveInv, promoPrompt);
    assert.doesNotMatch(sanitizedGoma, /desde 1 unidad/i);
    assert.match(sanitizedGoma, /3 unidades/i);

    const oreganoPrompt = formatActivePromoPrompt({
      name: "Aceite de Oregano y coco 60 caps 1000mg FB",
      message: "Precio: 100.000 Gs.\nDelivery gratis incluido",
    });
    const oreganoOverrides = extractPromoPricingOverrides(oreganoPrompt);
    assert.equal(oreganoOverrides?.freeDelivery, true);
    const sanitizedOregano = sanitizeLiveInventoryForActivePromo(liveInv, oreganoPrompt);
    assert.match(sanitizedOregano, /desde 1 unidad/i);

    const oreganoCatalog = [
      { id: 240, nombre: "Aceite de Oregano y coco 60 caps 1000mg FB", precio: 100000, stock: 10, activo: true },
    ];
    const qOregano = quoteOrder(oreganoCatalog as any, [{ producto: "oregano", cantidad: 1 }], "Luque", undefined, {
      promoFreeDelivery: true,
      promoPricing: oreganoOverrides,
    });
    assert.equal(qOregano.deliveryType, "free_daily");
    assert.equal(qOregano.deliveryGs, 0);
    assert.equal(qOregano.totalGs, 100000);

    // Tarifario por ciudad (seiva.com.py)
    assert.equal(resolveCityDeliveryCostGs("Asunción"), 15000);
    assert.equal(resolveCityDeliveryCostGs("San Lorenzo"), 15000);
    assert.equal(resolveCityDeliveryCostGs("Luque"), 20000);
    assert.equal(resolveCityDeliveryCostGs("Capiatá"), 20000);
    assert.equal(resolveCityDeliveryCostGs("J. Augusto Saldívar"), 20000);
    assert.equal(resolveCityDeliveryCostGs("Itauguá"), 25000);
    assert.equal(resolveCityDeliveryCostGs("Limpio"), 30000);
  });
});
