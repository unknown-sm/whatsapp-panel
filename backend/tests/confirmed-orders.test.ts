import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyConfirmedOrderStageTransition,
  detectHumanOrderFollowUpState,
} from "../src/services/pipeline.service";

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

describe("detectHumanOrderFollowUpState (detección automática sin botón)", () => {
  const dealCreatedAt = new Date("2026-12-21T12:00:00Z");

  it("marca no_contact si todavía no escribió ninguna humana después del pedido", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      humanTakeover: false,
      messages: [
        { direction: "outbound", content: "Tu pedido quedó registrado", timestamp: new Date("2026-12-21T12:01:00Z") },
      ],
    });
    assert.equal(res.stateLabel, "no_contact");
    assert.equal(res.autoStage, null);
  });

  it("marca awaiting_customer si la vendedora escribió pero el cliente aún no respondió", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      humanTakeover: true,
      humanTakeoverAt: "2026-12-21T12:10:00Z",
      messages: [
        { direction: "outbound", content: "Hola María, te escribo por tu pedido", timestamp: new Date("2026-12-21T12:10:00Z") },
      ],
    });
    assert.equal(res.stateLabel, "awaiting_customer");
    assert.equal(res.autoStage, null);
  });

  it("auto-reconfirma cuando el cliente responde 'sí dale te espero' tras el mensaje humano", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      humanTakeover: true,
      humanTakeoverAt: "2026-12-21T12:10:00Z",
      messages: [
        { direction: "outbound", content: "Hola María, te confirmo la entrega de hoy?", timestamp: new Date("2026-12-21T12:10:00Z") },
        { direction: "inbound", content: "Sí dale, te espero!", timestamp: new Date("2026-12-21T12:12:00Z") },
      ],
    });
    assert.equal(res.stateLabel, "auto_reconfirmed");
    assert.equal(res.autoStage, "human_reconfirmed");
  });

  it("no auto-reconfirma si el cliente pide cancelar después del mensaje humano", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      humanTakeover: true,
      humanTakeoverAt: "2026-12-21T12:10:00Z",
      messages: [
        { direction: "outbound", content: "Hola María, te confirmo la entrega de hoy?", timestamp: new Date("2026-12-21T12:10:00Z") },
        { direction: "inbound", content: "Perdón, prefiero cancelar por ahora", timestamp: new Date("2026-12-21T12:12:00Z") },
      ],
    });
    assert.equal(res.stateLabel, "awaiting_customer");
    assert.equal(res.autoStage, null);
  });

  it("pasa automáticamente a in_transit cuando la humana escribe 'ya salió el delivery'", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      humanTakeover: true,
      humanTakeoverAt: "2026-12-21T12:10:00Z",
      messages: [
        { direction: "outbound", content: "Hola, ya salió el delivery, va en camino!", timestamp: new Date("2026-12-21T13:00:00Z") },
      ],
    });
    assert.equal(res.stateLabel, "auto_in_transit");
    assert.equal(res.autoStage, "in_transit");
  });

  it("pasa automáticamente de reconfirmado a in_transit tras esperar los minutos configurados dentro del horario de despacho", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      dealUpdatedAt: new Date("2026-12-21T14:00:00Z"),
      tags: ["reconfirmado-humano"],
      hasGps: true,
      humanTakeover: true,
      messages: [],
      dispatchStatus: { isOpenForToday: true, autoTransitMinutes: 15 },
      now: new Date("2026-12-21T14:20:00Z"),
    });
    assert.equal(res.stateLabel, "auto_in_transit");
    assert.equal(res.autoStage, "in_transit");
  });

  it("NO pasa a in_transit si el despacho de hoy ya cerró y marca scheduledForTomorrow", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      dealUpdatedAt: new Date("2026-12-21T14:00:00Z"),
      tags: ["reconfirmado-humano"],
      hasGps: true,
      humanTakeover: true,
      messages: [],
      dispatchStatus: { isOpenForToday: false, autoTransitMinutes: 15 },
      now: new Date("2026-12-21T16:30:00Z"),
    });
    assert.equal(res.autoStage, null);
    assert.equal(res.scheduledForTomorrow, true);
  });

  it("NO pasa automáticamente a in_transit si al pedido le falta GPS", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt,
      dealUpdatedAt: new Date("2026-12-21T14:00:00Z"),
      tags: ["reconfirmado-humano", "falta-gps"],
      hasGps: false,
      humanTakeover: true,
      messages: [],
      dispatchStatus: { isOpenForToday: true, autoTransitMinutes: 15 },
      now: new Date("2026-12-21T14:30:00Z"),
    });
    assert.equal(res.autoStage, null);
  });
});

import { getDispatchWindowStatus } from "../src/services/dispatch.service";
import { formatParaguayDeliveryClock } from "../src/services/ai.service";

describe("Despacho diario: hora de cierre manual y aviso de delivery salido", () => {
  it("cierra el despacho de hoy al superar cutoffTime personalizado y se abre el día siguiente", () => {
    // 2026-12-21 12:30 PY = 15:30 UTC (lunes)
    const before = getDispatchWindowStatus(
      { cutoffTime: "14:00", autoTransitMinutes: 15, includeDays: [1, 2, 3, 4, 5, 6], closedDate: null, closedAt: null },
      new Date("2026-12-21T15:30:00Z"),
    );
    assert.equal(before.isOpenForToday, true);
    assert.equal(before.reason, "open");

    // 2026-12-21 14:05 PY = 17:05 UTC
    const after = getDispatchWindowStatus(
      { cutoffTime: "14:00", autoTransitMinutes: 15, includeDays: [1, 2, 3, 4, 5, 6], closedDate: null, closedAt: null },
      new Date("2026-12-21T17:05:00Z"),
    );
    assert.equal(after.isOpenForToday, false);
    assert.equal(after.reason, "cutoff_passed");
  });

  it("respeta el botón 'El delivery ya salió hoy' incluso antes del horario de corte y le avisa al bot", () => {
    // 2026-12-21 11:45 PY = 14:45 UTC
    const now = new Date("2026-12-21T14:45:00Z");
    const status = getDispatchWindowStatus(
      {
        cutoffTime: "13:00",
        autoTransitMinutes: 15,
        includeDays: [1, 2, 3, 4, 5, 6],
        closedDate: "2026-12-21",
        closedAt: "2026-12-21T14:30:00Z",
      },
      now,
    );
    assert.equal(status.isOpenForToday, false);
    assert.equal(status.closedManuallyToday, true);
    assert.equal(status.reason, "closed_manually");

    const prompt = formatParaguayDeliveryClock(now, {
      cutoffTime: "14:30",
      dispatchClosedManuallyToday: true,
      dispatchClosedAtLabel: "11:30",
    });
    assert.match(prompt, /corte de pedidos a las 14:30 hs/);
    assert.match(prompt, /mañana por la tarde/);
    assert.match(prompt, /El despacho de hoy YA CERRÓ/);
  });
});
