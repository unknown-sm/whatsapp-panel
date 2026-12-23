import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  applyConfirmedOrderStageTransition,
  computeNextDeliveryDate,
  detectHumanOrderFollowUpState,
  extractInTransitTimestamp,
  isPaymentReceiptMessage,
  parseRescheduleSignal,
  withDispatchTimestamp,
} from "../src/services/pipeline.service";
import { isBlacklistTagName } from "../src/services/blacklist.service";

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

  it("NO pasa a in_transit antes de la hora de corte aunque tenga autoTransitMinutes viejo", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: new Date("2026-12-23T10:40:00Z"), // 07:40 PY
      dealUpdatedAt: new Date("2026-12-23T10:40:00Z"),
      tags: ["reconfirmado-humano"],
      hasGps: true,
      humanTakeover: false,
      messages: [],
      dispatchStatus: {
        isOpenForToday: true,
        autoTransitMinutes: 15,
        isWorkingDay: true,
        isCutoffPassed: false,
        cutoffMinutes: 14 * 60,
        closedManuallyToday: false,
      },
      now: new Date("2026-12-23T12:00:00Z"), // 09:00 PY
    });
    assert.equal(res.autoStage, null);
  });

  it("pasa automáticamente a in_transit recién DESPUÉS de la hora de corte para pedidos previos al corte", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: new Date("2026-12-23T10:40:00Z"), // 07:40 PY
      dealUpdatedAt: new Date("2026-12-23T10:40:00Z"),
      tags: ["reconfirmado-humano"],
      hasGps: true,
      humanTakeover: false,
      messages: [],
      dispatchStatus: {
        isOpenForToday: false,
        autoTransitMinutes: 0,
        isWorkingDay: true,
        isCutoffPassed: true,
        cutoffMinutes: 14 * 60,
        closedManuallyToday: false,
      },
      now: new Date("2026-12-23T17:10:00Z"), // 14:10 PY
    });
    assert.equal(res.stateLabel, "auto_in_transit");
    assert.equal(res.autoStage, "in_transit");
  });

  it("NO pasa a in_transit si el pedido entró después del corte de hoy y marca scheduledForTomorrow", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: new Date("2026-12-21T17:15:00Z"), // 14:15 PY
      dealUpdatedAt: new Date("2026-12-21T17:15:00Z"),
      tags: ["reconfirmado-humano"],
      hasGps: true,
      humanTakeover: true,
      messages: [],
      dispatchStatus: {
        isOpenForToday: false,
        autoTransitMinutes: 0,
        isWorkingDay: true,
        isCutoffPassed: true,
        cutoffMinutes: 14 * 60,
        closedManuallyToday: false,
      },
      now: new Date("2026-12-21T17:30:00Z"), // 14:30 PY
    });
    assert.equal(res.autoStage, null);
    assert.equal(res.scheduledForTomorrow, true);
  });

  it("NO pasa automáticamente a in_transit si al pedido le falta GPS (ni siquiera tras el corte)", () => {
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: new Date("2026-12-23T10:40:00Z"),
      dealUpdatedAt: new Date("2026-12-23T10:40:00Z"),
      tags: ["reconfirmado-humano", "falta-gps"],
      hasGps: false,
      humanTakeover: true,
      messages: [],
      dispatchStatus: {
        isOpenForToday: false,
        autoTransitMinutes: 0,
        isWorkingDay: true,
        isCutoffPassed: true,
        cutoffMinutes: 14 * 60,
        closedManuallyToday: false,
      },
      now: new Date("2026-12-23T17:30:00Z"),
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

describe("Reprogramación con fecha, timestamps de despacho y lista negra", () => {
  it("parseRescheduleSignal distingue fechas concretas de 'otro día' sin fecha", () => {
    const monday = new Date("2026-12-21T15:00:00Z"); // Lunes 12:00 PY
    const thu = parseRescheduleSignal("mejor mandame para el jueves por favor", { fromCustomer: true, now: monday });
    assert.ok(thu && thu.kind === "dated");
    assert.equal(thu.dateKey, "2026-12-24");

    const dayAfter = parseRescheduleSignal("pasado mañana recién voy a estar", { fromCustomer: true, now: monday });
    assert.ok(dayAfter && dayAfter.kind === "dated");
    assert.equal(dayAfter.dateKey, "2026-12-23");

    const explicit = parseRescheduleSignal("para el 26/12", { fromCustomer: true, now: monday });
    assert.ok(explicit && explicit.kind === "dated");
    assert.equal(explicit.dateKey, "2026-12-26");

    const vague = parseRescheduleSignal("mejor otro día te aviso", { fromCustomer: true, now: monday });
    assert.deepEqual(vague, { kind: "undated" });

    // No disparar falso positivo desde mensaje del bot
    assert.equal(parseRescheduleSignal("te llega mañana por la tarde", { fromCustomer: false, now: monday }), null);
  });

  it("withDispatchTimestamp y extractInTransitTimestamp guardan y leen la hora exacta de despacho", () => {
    const ts = new Date("2026-12-22T17:20:00.000Z");
    const tags = withDispatchTimestamp(["pedido-bot", "en-camino", "despachado-at:2026-12-20T10:00:00.000Z"], ts);
    assert.equal(tags.filter((t) => t.startsWith("despachado-at:")).length, 1);
    assert.equal(extractInTransitTimestamp(tags)?.toISOString(), "2026-12-22T17:20:00.000Z");
  });

  it("detectHumanOrderFollowUpState frena auto-promoción para reprogramados y fechas futuras", () => {
    const monday = new Date("2026-12-21T15:00:00Z");
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: monday,
      tags: ["pedido-bot", "reprogramado"],
      expectedCloseDate: new Date("2026-12-24T15:00:00Z"),
      hasGps: true,
      humanTakeover: false,
      messages: [],
      dispatchStatus: { isOpenForToday: true, autoTransitMinutes: 15 },
      now: monday,
    });
    assert.equal(res.autoStage, null);
    assert.equal(res.stateLabel, "manual");

    const futureDateRes = detectHumanOrderFollowUpState({
      dealCreatedAt: monday,
      dealUpdatedAt: monday,
      tags: ["pedido-bot", "reconfirmado-humano"],
      expectedCloseDate: new Date("2026-12-22T15:00:00Z"),
      hasGps: true,
      humanTakeover: true,
      messages: [],
      dispatchStatus: { isOpenForToday: true, autoTransitMinutes: 15 },
      now: new Date("2026-12-21T16:00:00Z"),
    });
    assert.equal(futureDateRes.autoStage, null);
    assert.equal(futureDateRes.scheduledForTomorrow, true);

    // Un pedido del domingo (hace 2 días) NO debe marcarse "Despacho mañana" solo porque ya cerró el corte del martes
    const sundayOrder = new Date("2026-12-20T15:00:00Z");
    const tuesdayAfterCutoff = new Date("2026-12-22T17:30:00Z");
    const oldOrderRes = detectHumanOrderFollowUpState({
      dealCreatedAt: sundayOrder,
      dealUpdatedAt: sundayOrder,
      tags: ["pedido-bot", "reconfirmado-humano"],
      hasGps: true,
      humanTakeover: true,
      messages: [],
      dispatchStatus: { isOpenForToday: false, autoTransitMinutes: 0 },
      now: tuesdayAfterCutoff,
    });
    assert.notEqual(oldOrderRes.scheduledForTomorrow, true);
  });

  it("computeNextDeliveryDate salta domingos cuando despacho cerró el sábado", () => {
    const saturdayAfternoon = new Date("2026-12-19T18:00:00Z");
    const next = computeNextDeliveryDate(false, saturdayAfternoon);
    assert.equal(next.toISOString(), "2026-12-21T15:00:00.000Z"); // Lunes
  });

  it("isBlacklistTagName reconoce blacklist y lista negra sin distinguir mayúsculas ni tildes", () => {
    assert.equal(isBlacklistTagName("blacklist"), true);
    assert.equal(isBlacklistTagName("Blacklist"), true);
    assert.equal(isBlacklistTagName("Lista negra"), true);
    assert.equal(isBlacklistTagName("LISTA NEGRA"), true);
    assert.equal(isBlacklistTagName("Pedido confirmado"), false);
  });

  it("respaldo optimista con GPS pasa a Listo para Despacho salvo revision-manual y conserva lastHumanReplyAt", () => {
    const today = new Date("2026-12-22T15:00:00Z");
    const autoReady = detectHumanOrderFollowUpState({
      dealCreatedAt: today,
      tags: ["pedido-bot", "San Lorenzo"],
      hasGps: true,
      isEncomienda: false,
      humanTakeover: false,
      lastHumanReplyAt: "2026-12-22T15:10:00Z",
      messages: [],
      now: today,
    });
    assert.equal(autoReady.autoStage, "human_reconfirmed");
    assert.equal(autoReady.humanContacted, true);

    // Respeta override manual si fue devuelto a "Por coordinar"
    const manualReview = detectHumanOrderFollowUpState({
      dealCreatedAt: today,
      tags: ["pedido-bot", "revision-manual"],
      hasGps: true,
      isEncomienda: false,
      humanTakeover: false,
      lastHumanReplyAt: "2026-12-22T15:10:00Z",
      messages: [],
      now: today,
    });
    assert.equal(manualReview.autoStage, null);
    assert.equal(manualReview.humanContacted, true);
  });

  it("isPaymentReceiptMessage detecta comprobantes de transferencia sin falsos positivos", () => {
    assert.equal(isPaymentReceiptMessage("El monto de la transacción es Gs. 300.000"), true);
    assert.equal(isPaymentReceiptMessage("Te paso el comprobante de transferencia"), true);
    assert.equal(isPaymentReceiptMessage("Ya transferí recién"), true);
    assert.equal(isPaymentReceiptMessage("Hola quiero saber precio del filtro"), false);
  });

  it("coordenadas GPS reales prevalecen sobre tag viejo falta-gps", () => {
    const today = new Date("2026-12-22T15:00:00Z");
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: today,
      tags: ["pedido-bot", "falta-gps", "San Lorenzo"],
      hasGps: true,
      isEncomienda: false,
      humanTakeover: false,
      messages: [],
      now: today,
    });
    assert.equal(res.autoStage, "human_reconfirmed");
  });

  it("pedido GPS sin ficha (revision-manual + revisar-pedido) se mantiene en Por coordinar", () => {
    const today = new Date("2026-12-22T18:00:00Z");
    const res = detectHumanOrderFollowUpState({
      dealCreatedAt: today,
      tags: ["pedido-bot", "revision-manual", "revisar-pedido"],
      hasGps: true,
      isEncomienda: false,
      humanTakeover: false,
      messages: [],
      now: today,
    });
    assert.equal(res.autoStage, null);
  });
});
