import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildCancelApologyMessage,
  buildDispatchOutForDeliveryMessage,
  buildRescheduleNoticeMessage,
  classifyDispatchDeals,
  computeDelayedApologyDueAt,
  formatDailyDispatch,
  isValidSendTime,
  scheduleCancelApology,
  shouldTriggerScheduledDispatch,
  type DispatchDealItem,
} from "../src/services/dispatch.service";
import { isSupplementDeal } from "../src/services/post-sale.service";
import { buildTelegramHumanSlaMessage } from "../src/services/telegram.service";

describe("dispatch.service & post-sale", () => {
  it("clasifica correctamente delivery con GPS, encomiendas al interior y falta GPS", () => {
    const deals: DispatchDealItem[] = [
      {
        id: "d1",
        name: "2x Filtro Purificador",
        value: 200000,
        tags: ["pedido-bot", "Luque"],
        contact: { name: "Luis", phone: "595983118784", latitude: -25.3259, longitude: -57.4798 },
      },
      {
        id: "d2",
        name: "1x Combo Omega 3",
        value: 170000,
        tags: ["pedido-bot", "Concepción"],
        contact: { name: "Domingo", phone: "595976832970", latitude: null, longitude: null },
      },
      {
        id: "d3",
        name: "1x Goma Sello Blanco",
        value: 80000,
        tags: ["pedido-bot", "Capiatá", "falta-gps"],
        contact: { name: "Carlos", phone: "595981222333", address: "Capiatá km 20" },
      },
    ];

    const classified = classifyDispatchDeals(deals);
    assert.equal(classified.deliveryReady.length, 1);
    assert.equal(classified.encomiendas.length, 1);
    assert.equal(classified.missingGps.length, 1);

    const formatted = formatDailyDispatch(deals, {
      dateLabel: "17/12/2026",
      appUrl: "https://crm.seiva.com.py",
    });
    assert.equal(formatted.summary.deliveryTotalGs, 200000);
    assert.equal(formatted.summary.encomiendaTotalGs, 170000);
    assert.equal(formatted.summary.missingGpsCount, 1);
    assert.match(formatted.whatsappText, /PLANILLA DE REPARTO — 17\/12\/2026/);
    assert.match(formatted.whatsappText, /https:\/\/www\.google\.com\/maps\?q=-25\.3259,-57\.4798/);
    assert.match(formatted.whatsappText, /Total a rendir delivery:\* 200\.000 Gs\./);
    assert.ok(formatted.telegramParts.length >= 1);
    assert.match(formatted.telegramParts[0], /DELIVERY ASUNCIÓN Y ALREDEDORES \(1\)/);
  });

  it("valida horario configurable HH:MM y dispara en hora Paraguay sin duplicar mismo dia", () => {
    assert.equal(isValidSendTime("13:05"), true);
    assert.equal(isValidSendTime("08:30"), true);
    assert.equal(isValidSendTime("25:00"), false);
    assert.equal(isValidSendTime("13:5"), false);

    // Jueves 17/12/2026 13:06 Paraguay = 16:06 UTC
    const thu1306 = new Date("2026-12-17T16:06:00.000Z");
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "13:05", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: null },
        thu1306,
      ),
      true,
    );

    // Antes de la hora configurada (ej: si cambiaron a 14:30) no dispara a las 13:06
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "14:30", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: null },
        thu1306,
      ),
      false,
    );

    // Si cambiaron a 11:30 y son las 11:32 Paraguay (14:32 UTC), sí dispara
    const thu1132 = new Date("2026-12-17T14:32:00.000Z");
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "11:30", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: null },
        thu1132,
      ),
      true,
    );

    // No duplica el mismo día ni corre en feriado/domingo/desactivado
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "13:05", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: "2026-12-17" },
        thu1306,
      ),
      false,
    );
    const sun1306 = new Date("2026-12-20T16:06:00.000Z");
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "13:05", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: null },
        sun1306,
      ),
      false,
    );
    const xmas1306 = new Date("2026-12-25T16:06:00.000Z");
    assert.equal(
      shouldTriggerScheduledDispatch(
        { enabled: true, sendTime: "13:05", includeDays: [1, 2, 3, 4, 5, 6], lastSentDate: null },
        xmas1306,
      ),
      false,
    );
  });

  it("distingue suplementos de hogar para recompra y construye alerta SLA humana", () => {
    assert.equal(isSupplementDeal({ name: "2x Berberina 120 capsulas" }), true);
    assert.equal(isSupplementDeal({ name: "Omega 3 Puro + Magnesio citrato" }), true);
    assert.equal(isSupplementDeal({ name: "2x Filtro Purificador de Agua" }), false);

    const sla = buildTelegramHumanSlaMessage({
      contactName: "Ana",
      contactPhone: "+595 981 555 444",
      lastUserMessage: "Hola, sigo esperando ubicación",
      waitingMinutes: 18,
      conversationId: "conv-sla-1",
      appUrl: "https://crm.seiva.com.py",
    });
    assert.match(sla.html, /CLIENTE ESPERANDO RESPUESTA/);
    assert.match(sla.html, /~18 min/);
    assert.equal(sla.buttons[0][0].text, "💬 Atender ahora en CRM");
  });

  it("separa pedidos de zona alejada (Ypane, Aregua, Itagua/Itaugua) en ZONA ALEJADA — AGRUPAR RUTA ordenados por ciudad", () => {
    const deals: DispatchDealItem[] = [
      {
        id: "z1",
        name: "1x Filtro Purificador",
        value: 150000,
        tags: ["pedido-bot", "Itaguá"],
        contact: { name: "Juan", phone: "595981111111", latitude: -25.39, longitude: -57.35 },
      },
      {
        id: "z2",
        name: "2x Potasio Citrato",
        value: 150000,
        tags: ["pedido-bot", "Ypané"],
        contact: { name: "Maria", phone: "595981222222", latitude: -25.50, longitude: -57.53 },
      },
      {
        id: "z3",
        name: "1x Berberina",
        value: 150000,
        tags: ["pedido-bot", "Areguá"],
        contact: { name: "Pedro", phone: "595981333333", latitude: -25.31, longitude: -57.38 },
      },
    ];

    const out = formatDailyDispatch(deals, {
      dateLabel: "17/12/2026",
      appUrl: "https://crm.seiva.com.py",
    });

    assert.equal(out.classification.deliveryReady.length, 0);
    assert.equal(out.classification.groupedZone.length, 3);
    assert.deepEqual(
      out.classification.groupedZone.map((d) => d.id),
      ["z3", "z1", "z2"],
    );
    assert.equal(out.summary.groupedZoneTotalGs, 450000);
    assert.match(out.whatsappText, /ZONA ALEJADA — AGRUPAR RUTA \(3\)/);
    assert.match(out.telegramParts[0], /ZONA ALEJADA — AGRUPAR RUTA \(3\)/);
  });

  it("construye avisos de salida, disculpa sin prometer prioridad y reprogramación (solo por la tarde, sin rangos de hora)", () => {
    const outMsg = buildDispatchOutForDeliveryMessage({
      contactName: "Mirian Caballero",
      productName: "2x Filtro Purificador",
    });
    assert.match(outMsg, /¡Hola Mirian!/);
    assert.doesNotMatch(outMsg, /14:30|18:30/);
    assert.match(outMsg, /por la tarde/i);
    assert.match(outMsg, /se (va a )?comunica/i);
    assert.match(outMsg, /2x Filtro Purificador/);

    const apology = buildCancelApologyMessage({
      contactName: "Graciela Rojas",
      productName: "1x Purificador",
    });
    assert.match(apology, /¡Hola Graciela!/);
    assert.doesNotMatch(apology, /descuento|10%/i);
    assert.doesNotMatch(apology, /14:30|18:30/);
    assert.match(apology, /por la tarde/i);
    assert.match(apology, /se (va a )?comunica/i);
    assert.doesNotMatch(apology, /prioridad/i);

    const noName = buildCancelApologyMessage({ contactName: "🤍", productName: "1x Purificador (revisar pedido)" });
    assert.match(noName, /^¡Hola!/);
    assert.doesNotMatch(noName, /revisar pedido/i);

    const now = new Date("2026-12-23T23:30:00Z"); // 23/12 20:30 PY
    const tomorrowMsg = buildRescheduleNoticeMessage({
      contactName: "Ignacio",
      productName: "1x Purificador",
      dateStr: "2026-12-24",
      now,
    });
    assert.match(tomorrowMsg, /\*mañana\*/);
    assert.doesNotMatch(tomorrowMsg, /14:30|18:30/);
    assert.match(tomorrowMsg, /por la tarde/i);
    assert.match(tomorrowMsg, /se (va a )?comunica/i);

    const laterMsg = buildRescheduleNoticeMessage({
      contactName: "Ignacio",
      productName: "1x Purificador",
      dateStr: "2026-12-26",
      now,
    });
    assert.match(laterMsg, /26\/12/);
    assert.doesNotMatch(laterMsg, /14:30|18:30/);
    assert.match(laterMsg, /por la tarde/i);
    assert.match(laterMsg, /se (va a )?comunica/i);
  });

  it("programa disculpas con 3h de espera respetando horario diurno PY (09:00 a 20:00)", async () => {
    const afternoon = computeDelayedApologyDueAt(new Date("2026-12-24T18:00:00Z"), 3); // 15:00 PY -> 18:00 PY
    assert.equal(afternoon.scheduledLabel, "hoy a las 18:00 hs");

    const evening = computeDelayedApologyDueAt(new Date("2026-12-24T21:30:00Z"), 3); // 18:30 PY -> 21:30 PY => mañana 09:00
    assert.equal(evening.scheduledLabel, "mañana a las 09:00 hs");

    const earlyMorning = computeDelayedApologyDueAt(new Date("2026-12-24T07:00:00Z"), 3); // 04:00 PY -> 07:00 PY => hoy 09:00
    assert.equal(earlyMorning.scheduledLabel, "hoy a las 09:00 hs");

    const blocked = await scheduleCancelApology(
      {
        dealId: "deal-bl",
        contactId: "contact-bl",
        phone: "595981000000",
        orgId: "org-1",
        text: "Disculpas",
      },
      { isBlacklisted: async () => true },
    );
    assert.deepEqual(blocked, { scheduled: false, skippedReason: "blacklisted" });
  });
});
