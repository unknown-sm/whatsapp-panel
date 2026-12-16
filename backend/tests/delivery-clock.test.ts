import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatParaguayDeliveryClock } from "../src/services/ai.service";

describe("formatParaguayDeliveryClock (America/Asuncion)", () => {
  it("antes del corte de las 13:00 en dia habil programa para hoy por la tarde", () => {
    // 2026-12-15 10:15 America/Asuncion (UTC-3 => 13:15Z)
    const out = formatParaguayDeliveryClock(new Date("2026-12-15T13:15:00Z"));
    assert.match(out, /martes 15\/12 10:15 hs/);
    assert.match(out, /\*hoy por la tarde\*/);
  });

  it("despues del corte de las 13:00 en dia habil programa para mañana por la tarde", () => {
    // 2026-12-15 14:30 America/Asuncion (UTC-3 => 17:30Z)
    const out = formatParaguayDeliveryClock(new Date("2026-12-15T17:30:00Z"));
    assert.match(out, /\*mañana por la tarde\*/);
    assert.match(out, /corte de las 13:00 hs/);
  });

  it("sabado despues del corte salta el domingo hasta el lunes", () => {
    // 2026-12-19 15:00 America/Asuncion (sabado)
    const out = formatParaguayDeliveryClock(new Date("2026-12-19T18:00:00Z"));
    assert.match(out, /\*el lunes 21\/12 por la tarde\*/);
  });

  it("domingo programa para el lunes por la tarde", () => {
    // 2026-12-20 10:00 America/Asuncion (domingo)
    const out = formatParaguayDeliveryClock(new Date("2026-12-20T13:00:00Z"));
    assert.match(out, /\*mañana por la tarde\*/);
    assert.match(out, /hoy es domingo/);
  });

  it("salta feriados nacionales de Paraguay como Navidad 25/12", () => {
    // 2026-12-24 15:00 America/Asuncion (jueves despues del corte -> salta viernes 25/12 Navidad -> sabado 26/12)
    const eve = formatParaguayDeliveryClock(new Date("2026-12-24T18:00:00Z"));
    assert.match(eve, /\*el sábado 26\/12 por la tarde\*/);

    // 2026-12-25 10:00 America/Asuncion (Navidad)
    const xmas = formatParaguayDeliveryClock(new Date("2026-12-25T13:00:00Z"));
    assert.match(xmas, /\*mañana por la tarde\*/);
    assert.match(xmas, /hoy es feriado/);
  });

  it("respeta feriados adicionales configurables en DELIVERY_HOLIDAYS", () => {
    // Martes 15/12 15:00 con 2026-12-16 marcado como feriado extra -> salta al jueves 17/12
    const out = formatParaguayDeliveryClock(new Date("2026-12-15T18:00:00Z"), {
      extraHolidays: ["2026-12-16"],
    });
    assert.match(out, /\*el jueves 17\/12 por la tarde\*/);
  });
});
