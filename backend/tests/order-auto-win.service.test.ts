import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  computeAutoWinDeadline,
  DEFAULT_ORDER_AUTO_WIN_CONFIG,
  isDealEligibleForAutoWin,
  normalizeOrderAutoWinConfig,
} from "../src/services/order-auto-win.service";

describe("order-auto-win.service", () => {
  it("normaliza configuracion con default 24h y limites entre 12 y 168 horas", () => {
    assert.deepEqual(normalizeOrderAutoWinConfig(null), { enabled: true, delayHours: 24, skipSundays: true });
    assert.deepEqual(DEFAULT_ORDER_AUTO_WIN_CONFIG, { enabled: true, delayHours: 24, skipSundays: true });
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
    // Miercoles 2026-12-16 14:20 PY (17:20 UTC) + 24h = Jueves 2026-12-17 14:20 PY (no cruza domingo)
    const wed = new Date("2026-12-16T17:20:00Z");
    const wedDeadline = computeAutoWinDeadline(wed, DEFAULT_ORDER_AUTO_WIN_CONFIG);
    assert.equal(wedDeadline.toISOString(), "2026-12-17T17:20:00.000Z");

    // Sabado 2026-12-19 15:00 PY (18:00 UTC) + 48h = Lunes 15:00 PY, pero cruza domingo -> +24h = Martes 15:00 PY
    const sat = new Date("2026-12-19T18:00:00Z");
    const satSkip = computeAutoWinDeadline(sat, { enabled: true, delayHours: 48, skipSundays: true });
    assert.equal(satSkip.toISOString(), "2026-12-22T18:00:00.000Z");

    const satNoSkip = computeAutoWinDeadline(sat, { enabled: true, delayHours: 48, skipSundays: false });
    assert.equal(satNoSkip.toISOString(), "2026-12-21T18:00:00.000Z");
  });

  it("valida elegibilidad: cuenta 24h desde despachado-at y bloquea reprogramados, sin fecha y encomiendas sin despachar", () => {
    const createdAt = new Date("2026-12-22T12:00:00Z"); // Martes 09:00 PY
    const dispatchedAtIso = "2026-12-22T17:20:00.000Z"; // Martes 14:20 PY (salió el delivery)
    const beforeDispatchDeadline = new Date("2026-12-23T17:19:00Z"); // 23h59m desde 14:20
    const afterDispatchDeadline = new Date("2026-12-23T17:21:00Z"); // 24h01m desde 14:20

    const baseDeal = {
      status: "OPEN",
      source: "whatsapp_bot",
      tags: ["pedido-bot", "Luque", "en-camino", `despachado-at:${dispatchedAtIso}`],
      createdAt,
      contactId: "contact-1",
    };

    assert.equal(isDealEligibleForAutoWin(baseDeal, beforeDispatchDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG), false);
    assert.equal(isDealEligibleForAutoWin(baseDeal, afterDispatchDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG), true);
    assert.equal(
      isDealEligibleForAutoWin(baseDeal, afterDispatchDeadline, { ...DEFAULT_ORDER_AUTO_WIN_CONFIG, enabled: false }),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin({ ...baseDeal, status: "WON" }, afterDispatchDeadline, DEFAULT_ORDER_AUTO_WIN_CONFIG),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "falta-gps"] },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "reprogramado"] },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "otro-dia-sin-fecha"] },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, expectedCloseDate: new Date("2026-12-24T15:00:00Z") },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "encomienda"] },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, tags: ["pedido-bot", "encomienda", "en-camino", `despachado-at:${dispatchedAtIso}`] },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      true,
    );
    assert.equal(
      isDealEligibleForAutoWin(
        { ...baseDeal, contact: { phone: "+595983118784" } },
        afterDispatchDeadline,
        DEFAULT_ORDER_AUTO_WIN_CONFIG,
      ),
      false,
    );
  });
});
