import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeDashboardCommercialRates,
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
});
