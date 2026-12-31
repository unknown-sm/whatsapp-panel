import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyAdReferralToContextVars,
  shouldAutoSendEncomiendaProofsOnReply,
  shouldReopenHumanAttention,
} from "../src/services/whatsapp.service";
import { buildContactSearchWhere } from "../src/services/conversation.service";
import { computeGpsReviewDealTags, inferOrderDetailsFromChat } from "../src/services/pipeline.service";
import { classifyCity } from "../src/services/sales-tools.service";
import { detectStageAndZone } from "../src/services/prompt-context.service";
import { stripLegacyBankLinesWhenOverrideSet } from "../src/services/ai.service";

describe("CTWA ad referral promo switching", () => {
  it("limpia activePromo y sentPromoResources cuando llega un anuncio con distinto source_id", () => {
    const prev = {
      currentStepIndex: 2,
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-25T12:00:00.000Z" },
      sentPromoResources: ["video-instalacion"],
      adReferral: { sourceId: "ad-filtro-1", headline: "Filtro Purificador" },
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-oregano-2", headline: "Óleo de Orégano", body: "Combinación natural" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.currentStepIndex, 2);
    assert.equal(next.activePromo, undefined);
    assert.equal(next.sentPromoResources, undefined);
    assert.deepEqual(next.previousPromo, {
      id: "promo-filtro",
      activatedAt: "2026-12-25T12:00:00.000Z",
    });
    assert.equal(next.adReferral.sourceId, "ad-oregano-2");
    assert.equal(next.adReferral.headline, "Óleo de Orégano");
  });

  it("conserva activePromo y sentPromoResources cuando vuelve del mismo source_id", () => {
    const prev = {
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-26T10:00:00.000Z" },
      sentPromoResources: ["video-instalacion"],
      adReferral: { sourceId: "ad-filtro-1", headline: "Filtro Purificador" },
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-filtro-1", headline: "Filtro Purificador" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.activePromo.id, "promo-filtro");
    assert.deepEqual(next.sentPromoResources, ["video-instalacion"]);
  });

  it("limpia promo previa por keyword cuando entra un nuevo anuncio sin adReferral previo", () => {
    const prev = {
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-25T12:00:00.000Z" },
      sentPromoResources: ["foto-repuesto"],
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-oregano-2", headline: "Óleo de Orégano" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.activePromo, undefined);
    assert.equal(next.sentPromoResources, undefined);
    assert.equal(next.previousPromo.id, "promo-filtro");
  });
});

describe("buildContactSearchWhere", () => {
  it("normaliza teléfonos con espacios, guiones o 0 inicial", () => {
    const withSpace = buildContactSearchWhere("985 533778") || [];
    assert.ok(withSpace.some((c) => c.phone?.contains === "985533778"));

    const withZero = buildContactSearchWhere("0985-533-778") || [];
    assert.ok(withZero.some((c) => c.phone?.contains === "985533778"));
    assert.ok(withZero.some((c) => c.phone?.contains === "595985533778"));
  });

  it("agrega variante sin tildes para búsquedas por nombre", () => {
    const clauses = buildContactSearchWhere("José") || [];
    assert.ok(clauses.some((c) => c.name?.contains === "José" && c.name?.mode === "insensitive"));
    assert.ok(clauses.some((c) => c.name?.contains === "Jose" && c.name?.mode === "insensitive"));
  });
});

describe("inferOrderDetailsFromChat", () => {
  it("extrae monto y producto exactos desde un Resumen de tu pedido del bot", () => {
    const res = inferOrderDetailsFromChat({
      messages: [
        {
          direction: "outbound",
          content: "📋 *Resumen de tu pedido:*\n• *Producto:* 2x Filtro Purificador\n• *Precio:* 220.000 Gs.\n• *Ciudad:* Asunción",
        },
        { direction: "inbound", content: "[Ubicación GPS]" },
      ],
    });
    assert.equal(res.value, 220_000);
    assert.equal(res.productName, "2x Filtro Purificador");
    assert.equal(res.source, "summary");
  });

  it("extrae el total acordado en chat e ignora flyers multi-precio", () => {
    const res = inferOrderDetailsFromChat({
      messages: [
        {
          direction: "outbound",
          content: "Promo: 1x 100.000 Gs. | 2x 180.000 Gs.",
        },
        { direction: "outbound", content: "Perfecto, 2 frascos serían 180.000 Gs." },
      ],
      fallbackProductName: "Aceite de Oregano y coco 60 caps 1000mg FB",
    });
    assert.equal(res.value, 180_000);
    assert.equal(res.source, "chat_price");
  });

  it("usa precio de la promo activa según la cantidad pedida por el cliente", () => {
    const res = inferOrderDetailsFromChat({
      messages: [
        { direction: "outbound", content: "¿Cuántos querés llevar?" },
        { direction: "inbound", content: "Quiero 2" },
      ],
      activePromo: {
        name: "Aceite de Oregano y coco 60 caps 1000mg FB",
        message: "💰 Precio: 100.000 Gs. | 2x 180.000 Gs.",
        aiContext: "1x 100.000 Gs. o 2x 180.000 Gs.",
      },
    });
    assert.equal(res.value, 180_000);
    assert.equal(res.qty, 2);
    assert.equal(res.productName, "2x Aceite de Oregano y coco 60 caps 1000mg FB");
    assert.equal(res.source, "promo_qty");
  });

  it("usa 1x de la promo activa cuando no se mencionó cantidad", () => {
    const res = inferOrderDetailsFromChat({
      messages: [{ direction: "inbound", content: "[Ubicación GPS de WhatsApp recibida]" }],
      activePromo: {
        name: "Aceite de Oregano y coco 60 caps 1000mg FB",
        message: "1 unidad: 100.000 Gs. / 2 unidades: 180.000 Gs.",
      },
    });
    assert.equal(res.value, 100_000);
    assert.equal(res.qty, 1);
    assert.equal(res.source, "promo_default_1x");
  });

  it("devuelve 0 si no hay resumen, precio ni promo activa", () => {
    const res = inferOrderDetailsFromChat({
      messages: [{ direction: "inbound", content: "Hola, aquí mi ubicación" }],
    });
    assert.equal(res.value, 0);
    assert.equal(res.source, "none");
  });
});

describe("J. Augusto Saldívar, alias override y pruebas de encomienda automáticas", () => {
  it("clasifica J. Augusto Saldívar y variantes como delivery diario (zona Capiatá)", () => {
    assert.equal(classifyCity("J. Augusto Saldívar").type, "daily");
    assert.equal(classifyCity("Julián Augusto Saldívar").type, "daily");
    assert.equal(classifyCity("Augusto Saldivar").type, "daily");
    assert.equal(
      detectStageAndZone([{ role: "user", content: "Para J. Augusto Saldívar" }]).zone,
      "daily",
    );
  });

  it("filtra líneas bancarias viejas (Ueno Bank) cuando transferPaymentInfo está configurado", () => {
    const oldKnowledge = [
      "Somos Seiva Paraguay.",
      "🏦 UENO Bank — Alias: 8980486 · Cuenta: 619188393",
      "Banco Familiar Eko — Alias: 0983118784",
      "Delivery gratis desde 150.000 Gs.",
    ].join("\n");

    const filtered = stripLegacyBankLinesWhenOverrideSet(oldKnowledge, "Banco Itaú — Alias: 999999");
    assert.doesNotMatch(filtered, /UENO|Familiar|8980486/i);
    assert.match(filtered, /Delivery gratis desde 150\.000 Gs\./);
    assert.equal(stripLegacyBankLinesWhenOverrideSet(oldKnowledge, ""), oldKnowledge);
  });

  it("dispara pruebas de encomienda automáticamente al confirmar encomienda o pasar datos bancarios al interior", () => {
    assert.equal(
      shouldAutoSendEncomiendaProofsOnReply({
        replyText: "Te paso los datos para la transferencia: Banco Itaú Alias 123",
        isInteriorConversation: true,
        isConfirmedEncomiendaOrder: false,
      }),
      true,
    );
    assert.equal(
      shouldAutoSendEncomiendaProofsOnReply({
        replyText: "Pedido confirmado a Ciudad del Este",
        isInteriorConversation: true,
        isConfirmedEncomiendaOrder: true,
      }),
      true,
    );
    assert.equal(
      shouldAutoSendEncomiendaProofsOnReply({
        replyText: "Te confirmo tu pedido con delivery gratis en Asunción",
        isInteriorConversation: false,
        isConfirmedEncomiendaOrder: false,
      }),
      false,
    );
    assert.equal(
      shouldAutoSendEncomiendaProofsOnReply({
        replyText: "• Pago: al recibir (efectivo o transferencia)",
        isInteriorConversation: true,
        isConfirmedEncomiendaOrder: false,
      }),
      false,
    );
    assert.equal(
      shouldAutoSendEncomiendaProofsOnReply({
        replyText: "Te paso los datos para la transferencia: Banco Itaú Alias 123",
        isInteriorConversation: true,
        isConfirmedEncomiendaOrder: true,
        isLocalDeliveryOrder: true,
      }),
      false,
    );
  });
});

describe("shouldReopenHumanAttention (Opción B: 15 min)", () => {
  const now = new Date("2026-12-28T14:00:00Z");
  const tenMinAgo = new Date("2026-12-28T13:50:00Z");
  const twentyMinAgo = new Date("2026-12-28T13:40:00Z");

  it("no reabre antes de los 15 minutos", () => {
    assert.equal(
      shouldReopenHumanAttention({
        status: "active",
        humanTakeover: true,
        lastMessageDirection: "inbound",
        lastMessageContent: "Me pasás el precio?",
        lastMessageType: "text",
        lastMessageAt: tenMinAgo,
        now,
      }),
      false,
    );
  });

  it("reabre a los 15+ min si el cliente mandó un mensaje real sin respuesta", () => {
    assert.equal(
      shouldReopenHumanAttention({
        status: "active",
        humanTakeover: true,
        lastMessageDirection: "inbound",
        lastMessageContent: "Disculpe, a qué hora llegan hoy?",
        lastMessageType: "text",
        lastMessageAt: twentyMinAgo,
        now,
      }),
      true,
    );
    assert.equal(
      shouldReopenHumanAttention({
        status: "active",
        humanTakeover: true,
        lastMessageDirection: "inbound",
        lastMessageContent: "[audio]",
        lastMessageType: "audio",
        lastMessageAt: twentyMinAgo,
        now,
      }),
      true,
    );
  });

  it("no reabre por stickers, reacciones o cierres cortos (gracias/ok)", () => {
    for (const [content, type] of [
      ["[reaction]", "reaction"],
      ["[sticker]", "sticker"],
      ["Gracias 🙏", "text"],
      ["Ok", "text"],
      ["👍", "text"],
    ] as const) {
      assert.equal(
        shouldReopenHumanAttention({
          status: "active",
          humanTakeover: true,
          lastMessageDirection: "inbound",
          lastMessageContent: content,
          lastMessageType: type,
          lastMessageAt: twentyMinAgo,
          now,
        }),
        false,
      );
    }
  });

  it("no reabre si el último mensaje fue saliente o no está en humanTakeover", () => {
    assert.equal(
      shouldReopenHumanAttention({
        status: "active",
        humanTakeover: true,
        lastMessageDirection: "outbound",
        lastMessageContent: "Listo!",
        lastMessageType: "text",
        lastMessageAt: twentyMinAgo,
        now,
      }),
      false,
    );
    assert.equal(
      shouldReopenHumanAttention({
        status: "active",
        humanTakeover: false,
        lastMessageDirection: "inbound",
        lastMessageContent: "Hola",
        lastMessageType: "text",
        lastMessageAt: twentyMinAgo,
        now,
      }),
      false,
    );
  });
});

describe("computeGpsReviewDealTags (auto Listo para Despacho)", () => {
  it("pasa directo a Listo para Despacho cuando hay GPS + monto de resumen/chat en zona diaria", () => {
    const tags = computeGpsReviewDealTags({
      existingTags: ["pedido-bot", "revision-manual", "revisar-pedido", "falta-gps"],
      value: 100_000,
      inferredSource: "summary",
      hasGps: true,
      isEncomienda: false,
      isGroupedZone: false,
      isRescheduled: false,
    });
    assert.ok(tags.includes("reconfirmado-humano"));
    assert.ok(!tags.includes("revision-manual"));
    assert.ok(!tags.includes("revisar-pedido"));
    assert.ok(!tags.includes("falta-gps"));
  });

  it("mantiene en Por coordinar si el monto es solo default 1x sin confirmación", () => {
    const tags = computeGpsReviewDealTags({
      existingTags: ["pedido-bot", "revision-manual", "revisar-pedido"],
      value: 100_000,
      inferredSource: "promo_default_1x",
      hasGps: true,
    });
    assert.ok(!tags.includes("reconfirmado-humano"));
    assert.ok(tags.includes("revision-manual"));
    assert.ok(tags.includes("revisar-pedido"));
  });

  it("mantiene en Por coordinar si monto es 0, es encomienda o está reprogramado", () => {
    for (const opts of [
      { value: 0, hasGps: true },
      { value: 100_000, hasGps: true, isEncomienda: true },
      { value: 100_000, hasGps: true, isRescheduled: true },
      { value: 100_000, hasGps: false },
    ]) {
      const tags = computeGpsReviewDealTags(opts);
      assert.ok(tags.includes("revision-manual"));
      assert.ok(tags.includes("revisar-pedido"));
      assert.ok(!tags.includes("reconfirmado-humano"));
    }
  });
});
