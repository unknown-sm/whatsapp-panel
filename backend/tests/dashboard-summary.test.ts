import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeDashboardCommercialRates,
  computeFollowUpConversionStats,
  computeRatePercent,
  resolveDashboardRangeStart,
} from "../src/services/analytics.service";

describe("dashboard-summary helpers", () => {
  it("resolveDashboardRangeStart calcula inicio de hoy, 7d, 30d y all en hora Paraguay", () => {
    // 2026-12-22 14:30 PY = 2026-12-22 17:30 UTC
    const now = new Date("2026-12-22T17:30:00.000Z");

    assert.equal(
      resolveDashboardRangeStart("today", now)?.toISOString(),
      "2026-12-22T03:00:00.000Z",
    );
    assert.equal(
      resolveDashboardRangeStart("7d", now)?.toISOString(),
      "2026-12-16T03:00:00.000Z",
    );
    assert.equal(
      resolveDashboardRangeStart("30d", now)?.toISOString(),
      "2026-11-23T03:00:00.000Z",
    );
    assert.equal(resolveDashboardRangeStart("all", now), null);
  });

  it("resolveDashboardRangeStart respeta el cambio de día en Paraguay de noche", () => {
    // 2026-12-22 23:30 PY = 2026-12-23 02:30 UTC (en Paraguay sigue siendo 22/12)
    const latePy = new Date("2026-12-23T02:30:00.000Z");
    assert.equal(
      resolveDashboardRangeStart("today", latePy)?.toISOString(),
      "2026-12-22T03:00:00.000Z",
    );
  });

  it("computeRatePercent evita división por cero y redondea porcentajes", () => {
    assert.equal(computeRatePercent(0, 0), 0);
    assert.equal(computeRatePercent(5, 0), 0);
    assert.equal(computeRatePercent(1, 3), 33);
    assert.equal(computeRatePercent(2, 3), 67);
    assert.equal(computeRatePercent(10, 10), 100);
  });

  it("computeDashboardCommercialRates separa cierre chat->pedido de efectividad de entrega", () => {
    const rates = computeDashboardCommercialRates({
      inboundConversations: 165,
      openDeals: 8,
      wonDeals: 10,
      lostDeals: 2,
      wonValue: 1_665_000,
    });
    assert.equal(rates.validDeals, 18);
    assert.equal(rates.chatToOrderRate, 11);
    assert.equal(rates.chatToWonRate, 6);
    assert.equal(rates.deliveryRate, 83);
    assert.equal(rates.avgTicketWon, 166_500);
  });

  it("computeFollowUpConversionStats atribuye solo pedidos válidos creados dentro de 7 días tras el seguimiento", () => {
    const t0 = new Date("2026-12-10T15:00:00Z");
    const t1 = new Date("2026-12-11T15:00:00Z");
    const attempts = [
      { contactId: "c1", sentAt: t0, replied: true },
      { contactId: "c1", sentAt: t1, replied: true }, // mismo cliente, 2 intentos
      { contactId: "c2", sentAt: t0, replied: true },
      { contactId: "c3", sentAt: t0, replied: false },
      { contactId: "c4", sentAt: t0, replied: true },
    ];
    const deals = [
      { id: "d-before", contactId: "c1", status: "WON", value: 99_000, createdAt: new Date("2026-12-09T12:00:00Z") }, // previo: no cuenta
      { id: "d-c1-won", contactId: "c1", status: "WON", value: 120_000, createdAt: new Date("2026-12-12T10:00:00Z") }, // cuenta (WON)
      { id: "d-c2-open", contactId: "c2", status: "OPEN", value: 220_000, createdAt: new Date("2026-12-15T10:00:00Z") }, // cuenta (OPEN)
      { id: "d-c3-lost", contactId: "c3", status: "LOST", value: 150_000, createdAt: new Date("2026-12-11T18:00:00Z") }, // cancelado: no cuenta
      { id: "d-c4-late", contactId: "c4", status: "WON", value: 100_000, createdAt: new Date("2026-12-25T15:00:00Z") }, // > 7 días: no cuenta
    ];

    const stats = computeFollowUpConversionStats(attempts, deals, 7);
    assert.equal(stats.uniqueContacts, 4);
    assert.equal(stats.repliedContacts, 3);
    assert.equal(stats.convertedDeals, 2);
    assert.equal(stats.convertedContacts, 2);
    assert.equal(stats.wonDeals, 1);
    assert.equal(stats.convertedValue, 340_000);
    assert.equal(stats.wonValue, 120_000);
    assert.equal(stats.conversionRateOfContacts, 50);
    assert.equal(stats.conversionRateOfReplied, 67);
  });
});
