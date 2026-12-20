import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatActivePromoPrompt, matchBotPromo, normalizeExtraImages, type PromoLike } from "../src/services/promo.service";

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
    assert.match(text, /3 x 300\.000 Gs/);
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
});
