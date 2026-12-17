import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatPlaybookPrompt } from "../src/services/playbook.service";

describe("playbook.service", () => {
  it("formatea las etapas del playbook en orden para el bot", () => {
    const prompt = formatPlaybookPrompt({
      name: "AIDA - Venta Suplementos",
      methodology: "AIDA",
      description: "Venta directa por WhatsApp",
      stages: [
        { order: 2, name: "Interes", prompt: "Destaca la promo por 2 unidades." },
        { order: 1, name: "Atencion", prompt: "Confirma stock y precio real." },
      ],
    });

    assert.match(prompt, /Estrategia de venta activa \(AIDA — AIDA - Venta Suplementos\)/);
    assert.match(prompt, /máximo 2–4 líneas/);
    assert.match(prompt, /proactiva beneficios concretos/);
    assert.ok(prompt.indexOf("1. Atencion:") < prompt.indexOf("2. Interes:"));
  });
});
