import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeAutoWinDeadline,
  DEFAULT_ORDER_AUTO_WIN_CONFIG,
  isDealEligibleForAutoWin,
  normalizeOrderAutoWinConfig,
} from "../src/services/order-auto-win.service";

describe("order-auto-win.service", () => {
  it("normaliza configuracion con defaults y limites entre 12 y 168 horas", () => {
    assert.deepEqual(normalizeOrderAutoWinConfig(null), DEFAULT_ORDER_AUTO_WIN_CONFIG);
    assert.deepEqual(
      normalizeOrderAutoWinConfig({ enabled: false, delayHours: 4, skipSundays: false }),
      { enabled: false, delayHours: 12, skipSundays: false },
    );
    assert.deepEqual(
      normalizeOrderAutoWinConfig({ enabled: true, delayHours: 300, skipSundays: true }),
      { enabled: true, delayHours: 168, skipSundays: true },
    );
  });

  it("calcula deadline normal y suma +24h si el plazo cruza domingo en Paraguay", () => {
    // Miercoles 2026-12-16 14:00 PY (17:00 UTC) + 48h = Viernes 2026-12-18 14:00 PY (no cruza domingo)
    const wed = new Date("2026-12-16T17:00:00Z");
    const wedDeadline = computeAutoWinDeadline(wed, DEFAULT_ORDER_AUTO_WIN_CONFIG);
    assert.equal(wedDeadline.toISOString(), "2026-12-18T17:00:00.000Z");

    // Sabado 2026-12-19 15:00 PY (18:00 UTC) + 48h = Lunes 15:00 PY, pero cruza domingo -> +24h = Martes 15:00 PY
    const sat = new Date("2026-12-19T18:00:00Z");
    const satSkip = computeAutoWinDeadline(sat, { enabled: true, delayHours: 48, skipSundays: true });
    assert.equal(satSkip.toISOString(), "2026-12-22T18:00:00.000Z");

    const satNoSkip = computeAutoWinDeadline(sat, { enabled: true, delayHours: 48, skipSundays: false });
    assert.equal(satNoSkip.toISOString(), "2026-12-21T18:00:00.000Z");
  });

  it("valida elegibilidad: bloquea Falta GPS, deals no OPEN, desactivado o antes del plazo", () => {
    const createdAt = new Date("2026-12-14T15:00:00Z"); // Lunes
    const beforeDeadline = new Date("2026-12-16T14:59:00Z"); // 47h 59m
    const afterDeadline = new Date("2026-12-16T15:01:00Z"); // 48h 01m

    const baseDeal = {
      status: "OPEN",
      source: "whatsapp_bot",
      tags: ["pedido-bot", "Luque"],
      createdAt,
      contactId: "contact-1",
    };

    assert.equal(isDealEligibleForAutoWin(baseDeal, afterDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG), true);
    assert.equal(isDealEligibleForAutoWin(baseDeal, beforeDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG), false);
    assert.equal(
      isDealEligibleForAutoWin(baseDeal, afterDeadline, { ...DEFAULT_ORDER_AUTO_WIN_CONFIG, enabled: false }),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin({ ...baseDeal, status: "WON" }, afterDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "falta-gps"] },
        afterDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "Falta GPS"] },
        afterDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, source: "manual", tags: [] },
        afterDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, contact: { phone: "+595983118784" } },
        afterDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
  });
});
