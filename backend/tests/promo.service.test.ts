import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { extractPromoPricingOverrides, formatActivePromoPrompt, matchBotPromo, normalizeExtraImages, normalizePromoResources, type PromoLike } from "../src/services/promo.service";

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
});
