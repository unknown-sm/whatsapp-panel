import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildFarewellReply,
  buildVariedFollowUpMessage,
  detectConversationFarewell,
} from "../src/services/followup.service";

describe("followup-farewell", () => {
  it("detecta despedidas cortas y emojis de cierre", () => {
    assert.equal(detectConversationFarewell("Gracias, chau"), "farewell");
    assert.equal(detectConversationFarewell("Ok gracias"), "farewell");
    assert.equal(detectConversationFarewell("Después te aviso"), "farewell");
    assert.equal(detectConversationFarewell("Hasta luego!"), "farewell");
    assert.equal(detectConversationFarewell("👍"), "farewell");
  });

  it("detecta desinterés explícito sin confundir con nueva consulta", () => {
    assert.equal(detectConversationFarewell("No me interesa"), "disinterest");
    assert.equal(detectConversationFarewell("No gracias"), "disinterest");
    assert.equal(detectConversationFarewell("Dejá nomás"), "disinterest");
    assert.equal(detectConversationFarewell("No me escriban más"), "disinterest");

    // No debe cortar si hace una pregunta o pide otro producto
    assert.equal(detectConversationFarewell("No quiero ese, tenés otro?"), null);
    assert.equal(detectConversationFarewell("Hola buen día"), null);
    assert.equal(detectConversationFarewell("Dale quiero 2 unidades"), null);
    assert.equal(detectConversationFarewell("Cuánto sale el purificador de agua?"), null);
  });

  it("genera despedidas cálidas y personalizadas sin insistir en vender", () => {
    const bye = buildFarewellReply("farewell", "Maria Gomez");
    assert.match(bye, /Maria/);
    assert.doesNotMatch(bye, /\?/);

    const optOut = buildFarewellReply("disinterest", "+595981123456");
    assert.match(optOut, /no te molesto más/i);
    assert.doesNotMatch(optOut, /595981/);
  });

  it("varía los mensajes de seguimiento entre intentos 1, 2 y 3 usando el producto y nombre", () => {
    const base = {
      rawMessage: "Hola! Seguimos disponibles por nuestros suplementos.",
      conversationId: "conv-123",
      contactName: "Carlos Perez",
      activePromo: { name: "Purificador de Agua Promo Delivery Gratis", category: "hogar" },
      recentText: "Hola tenes purificador de agua",
    };

    const m1 = buildVariedFollowUpMessage({ ...base, attemptNumber: 1 });
    const m2 = buildVariedFollowUpMessage({ ...base, attemptNumber: 2 });
    const m3 = buildVariedFollowUpMessage({ ...base, attemptNumber: 3 });

    assert.notEqual(m1, m2);
    assert.notEqual(m2, m3);
    assert.notEqual(m1, m3);
    assert.match(m1, /Carlos/);
    assert.match(m1, /Purificador de Agua/i);
    assert.match(m3, /no te molesto|cerrada|no te escribo más/i);
  });
});
