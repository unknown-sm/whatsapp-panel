import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildPostSaleSystemPrompt,
  detectPostSaleIssueText,
} from "../src/services/ai.service";

describe("Modo Posventa generalista", () => {
  it("detecta reclamos y dudas de posventa de cualquier producto", () => {
    for (const msg of [
      "El filtro se puso marrón muy rápido",
      "No encaja en mi canilla y pierde agua",
      "La goma se despega de la puerta",
      "Me llegó roto el frasco",
      "Quiero hacer una devolución",
      "Ya compré y no funciona",
    ]) {
      assert.equal(detectPostSaleIssueText(msg), true, `debe detectar: ${msg}`);
    }
    assert.equal(detectPostSaleIssueText("Hola, cuánto sale el purificador?"), false);
    assert.equal(detectPostSaleIssueText("Quiero 2 frascos de berberina para Luque"), false);
  });

  it("prohibe prometer cambios, devoluciones, reembolsos o garantia y exige derivar con marcador", () => {
    const prompt = buildPostSaleSystemPrompt("enseguida");
    assert.match(prompt, /PROHIBIDO/i);
    assert.match(prompt, /devoluciones/i);
    assert.match(prompt, /reembolsos/i);
    assert.match(prompt, /cambios/i);
    assert.match(prompt, /garant[ií]a/i);
    assert.match(prompt, /\[\[DERIVAR_HUMANO\]\]/);
  });
});
