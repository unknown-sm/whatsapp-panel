import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isMetaTokenAuthError } from "../src/services/whatsapp-engine";
import { extractTrailingMissedInboundText } from "../src/services/whatsapp.service";

describe("isMetaTokenAuthError", () => {
  it("devuelve false para errores OAuthException comunes que no son de token vencido", () => {
    for (const code of [100, 131047, 131026, 131053, 131000]) {
      const err = {
        response: {
          data: {
            error: {
              type: "OAuthException",
              code,
              message: `Meta error ${code}`,
            },
          },
        },
      };
      assert.equal(isMetaTokenAuthError(err), false, `code ${code} no debe marcar offline`);
    }
    assert.equal(isMetaTokenAuthError(null), false);
    assert.equal(isMetaTokenAuthError(new Error("ECONNRESET")), false);
  });

  it("devuelve true unicamente cuando code es 190", () => {
    assert.equal(
      isMetaTokenAuthError({
        response: { data: { error: { type: "OAuthException", code: 190, error_subcode: 463 } } },
      }),
      true,
    );
    assert.equal(
      isMetaTokenAuthError({
        response: { data: { error: { code: "190" } } },
      }),
      true,
    );
  });
});

describe("extractTrailingMissedInboundText", () => {
  it("concatena mensajes entrantes consecutivos en orden cronologico y se detiene en el ultimo saliente", () => {
    const out = extractTrailingMissedInboundText([
      { direction: "inbound", type: "text", content: "Precio del filtro" },
      { direction: "inbound", type: "text", content: "¡Hola! Quiero más información" },
      { direction: "outbound", type: "text", content: "Respuesta anterior" },
      { direction: "inbound", type: "text", content: "Mensaje viejo" },
    ]);
    assert.equal(out.skipReason, undefined);
    assert.equal(out.combinedText, "¡Hola! Quiero más información\nPrecio del filtro");
  });

  it("ignora stickers y reacciones dentro de la rafaga entrante", () => {
    const out = extractTrailingMissedInboundText([
      { direction: "inbound", type: "reaction", content: "[reaction]" },
      { direction: "inbound", type: "sticker", content: "[sticker]" },
      { direction: "inbound", type: "text", content: "Hola, cuanto sale la berberina?" },
    ]);
    assert.equal(out.skipReason, undefined);
    assert.equal(out.combinedText, "Hola, cuanto sale la berberina?");
  });

  it("omite cuando el ultimo mensaje es saliente, comando o despedida/reaccion sola", () => {
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "outbound", type: "text", content: "Hola!" },
      ]).skipReason,
      "no_inbound",
    );
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "text", content: "/start" },
      ]).skipReason,
      "command",
    );
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "text", content: "Gracias" },
      ]).skipReason,
      "trivial_or_farewell",
    );
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "text", content: "Chau" },
      ]).skipReason,
      "trivial_or_farewell",
    );
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "reaction", content: "[reaction]" },
      ]).skipReason,
      "trivial_or_farewell",
    );
  });

  it("conserva confirmaciones cortas reales como Si o Confirmo", () => {
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "text", content: "Sí" },
      ]).combinedText,
      "Sí",
    );
    assert.equal(
      extractTrailingMissedInboundText([
        { direction: "inbound", type: "text", content: "Confirmo" },
      ]).combinedText,
      "Confirmo",
    );
  });
});
