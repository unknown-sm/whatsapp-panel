import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyConfirmedOrderStageTransition } from "../src/services/pipeline.service";

describe("applyConfirmedOrderStageTransition (Pedidos Confirmados)", () => {
  it("marca reconfirmado-humano preservando etiquetas previas como falta-gps", () => {
    const next = applyConfirmedOrderStageTransition(["falta-gps", "delivery"], "human_reconfirmed");
    assert.deepEqual(next, ["falta-gps", "delivery", "reconfirmado-humano"]);
  });

  it("marca en-camino manteniendo reconfirmado-humano sin duplicados", () => {
    const next = applyConfirmedOrderStageTransition(
      ["delivery", "reconfirmado-humano"],
      "in_transit",
    );
    assert.deepEqual(next, ["delivery", "reconfirmado-humano", "en-camino"]);
  });

  it("al pasar a delivered quita en-camino pero conserva reconfirmado-humano", () => {
    const next = applyConfirmedOrderStageTransition(
      ["delivery", "reconfirmado-humano", "en-camino"],
      "delivered",
    );
    assert.deepEqual(next, ["delivery", "reconfirmado-humano"]);
  });

  it("al volver a bot_confirmed limpia reconfirmado-humano y en-camino", () => {
    const next = applyConfirmedOrderStageTransition(
      ["falta-gps", "reconfirmado-humano", "en-camino"],
      "bot_confirmed",
    );
    assert.deepEqual(next, ["falta-gps"]);
  });
});
