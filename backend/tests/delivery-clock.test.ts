import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildConversationStateGuard,
  formatParaguayDeliveryClock,
  getParaguayHumanAttentionStatus,
  normalizeHandoffPolicyConfig,
} from "../src/services/ai.service";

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

describe("buildConversationStateGuard", () => {
  it("devuelve vacio en una conversacion nueva sin pedido previo de ubicacion ni consulta horaria", () => {
    const out = buildConversationStateGuard([
      { role: "user", content: "hola quiero info del filtro" },
      { role: "assistant", content: "Hola! Sale 120.000 Gs. Con cuantas unidades te quedas?" },
    ]);
    assert.equal(out, "");
  });

  it("prohibe volver a pedir ubicacion cuando ya se pidio y el cliente pregunta por instalacion", () => {
    const out = buildConversationStateGuard([
      {
        role: "assistant",
        content: "Para dejar listo tu delivery necesito tu *ubicación por WhatsApp* (tocando el clip 📎 → Ubicación) y tu nombre 😊",
      },
      { role: "user", content: "Y quién los instala ?" },
    ]);
    assert.match(out, /PROHIBIDO volver a pedir la ubicación GPS/);
    assert.match(out, /NO vuelvas a pedir datos que el cliente ya dio/);
    assert.doesNotMatch(out, /El cliente YA escribió una dirección/);
  });

  it("indica derivar sin bromas cuando el cliente escribe una calle o referencia tras el pedido de ubicacion", () => {
    const out = buildConversationStateGuard([
      { role: "assistant", content: "Necesito tu ubicación por WhatsApp (clip 📎 → Ubicación)" },
      { role: "user", content: "Yo vivo en calle los caballos.locos" },
    ]);
    assert.match(out, /PROHIBIDO volver a pedir la ubicación GPS/);
    assert.match(out, /NO hagas bromas/);
    assert.match(out, /\[\[DERIVAR_HUMANO\]\]/);
  });

  it("no emite guardia de ubicacion pendiente si el pin GPS ya fue recibido", () => {
    const out = buildConversationStateGuard([
      { role: "assistant", content: "Necesito tu ubicación por WhatsApp (clip 📎 → Ubicación)" },
      { role: "user", content: "[Ubicación GPS de WhatsApp recibida: Casa (-25.26, -57.52)]" },
    ]);
    assert.equal(out, "");
  });

  it("bloquea promesas de horario y deriva consultas tipo antes de las X o hasta las X al delivery/vendedora", () => {
    const out = buildConversationStateGuard([
      { role: "assistant", content: "Necesito tu ubicación por WhatsApp (clip 📎 → Ubicación)" },
      { role: "user", content: "Y en Asunción antes de las 15 puede ser ?" },
    ]);
    assert.match(out, /NUNCA estimes, calcules ni prometas/);
    assert.match(out, /por la tarde/i);
    assert.match(out, /se comunica antes de llegar/i);
    assert.match(out, /PROHIBIDO mencionar rangos de hora/i);
    assert.match(out, /Tampoco prometas ni digas que "una vendedora va a consultar con el delivery/i);
    assert.match(out, /\[\[DERIVAR_HUMANO\]\]/);
  });

  it("detecta pedido natural corto de ubicacion y solo explica el clip cuando el cliente dice que no sabe enviarla", () => {
    const out = buildConversationStateGuard([
      {
        role: "assistant",
        content: "¡Genial, *Luque* entra en delivery gratis! ¿Me pasás tu *ubicación por WhatsApp* y tu nombre para agendarlo?",
      },
      { role: "user", content: "No sé cómo mandar la ubicación" },
    ]);
    assert.match(out, /PROHIBIDO volver a pedir la ubicación GPS/);
    assert.match(out, /clip 📎 → Ubicación/);
    assert.doesNotMatch(out, /El cliente YA escribió una dirección/);
  });

  it("tras confirmar resumen y pedir ubicacion, deriva a vendedora si el cliente responde sin mandar pin GPS salvo si cancela", () => {
    const out = buildConversationStateGuard([
      {
        role: "assistant",
        content: "📋 *Resumen de tu pedido:*\n• *Nombre:* Luis\n• *Ciudad:* Luque\n¿Me confirmás el pedido?",
      },
      { role: "user", content: "Sí, confirmo" },
      {
        role: "assistant",
        content: "¡Perfecto, pedido confirmado! ¿Me compartís tu *ubicación por WhatsApp*?",
      },
      { role: "user", content: "estoy trabajando ahora" },
    ]);
    assert.match(out, /NO insistas ni vuelvas a pedir la ubicación/);
    assert.match(out, /\[\[DERIVAR_HUMANO\]\]/);

    const canceledOut = buildConversationStateGuard([
      { role: "assistant", content: "📋 *Resumen de tu pedido:*\n¿Me confirmás el pedido?" },
      { role: "user", content: "Sí" },
      { role: "assistant", content: "¿Me compartís tu *ubicación por WhatsApp*?" },
      { role: "user", content: "mejor cancelá" },
    ]);
    assert.doesNotMatch(canceledOut, /\[\[DERIVAR_HUMANO\]\]/);
  });

  it("exige [[PEDIDO_CONFIRMADO:...]] cuando llega el pin GPS tras confirmar el resumen", () => {
    const out = buildConversationStateGuard([
      {
        role: "assistant",
        content: "📋 *Resumen de tu pedido:*\n• *Nombre:* Luis\n• *Ciudad:* Luque\n• *Producto:* 2x Filtro Purificador de Agua\n• *Precio:* 200.000 Gs.\n\n¿Me confirmás el pedido?",
      },
      { role: "user", content: "Si" },
      { role: "assistant", content: "¡Perfecto! ¿Me compartís tu *ubicación por WhatsApp*?" },
      { role: "user", content: "[Ubicación GPS de WhatsApp recibida: (-25.3259, -57.4798)]" },
    ]);
    assert.match(out, /\[\[PEDIDO_CONFIRMADO:/);
    assert.match(out, /acaba de enviar su ubicación GPS/);
  });

  it("prohibe adivinar o ofrecer productos cuando el cliente entra sin palabra clave con consulta generica", () => {
    const out = buildConversationStateGuard(
      [{ role: "user", content: "Quiero más información sobre el producto" }],
      { hasActivePromo: false, hasAdReferral: false },
    );
    assert.match(out, /PROHIBIDO adivinar, asumir ni ofrecer productos específicos/);
    assert.match(out, /preguntale qué producto está buscando/);

    const withPromo = buildConversationStateGuard(
      [{ role: "user", content: "Quiero más información sobre el producto" }],
      { hasActivePromo: true, hasAdReferral: false },
    );
    assert.equal(withPromo, "");

    const withNamedProduct = buildConversationStateGuard(
      [{ role: "user", content: "Quiero información sobre el filtro de agua" }],
      { hasActivePromo: false, hasAdReferral: false },
    );
    assert.equal(withNamedProduct, "");
  });
});

describe("getParaguayHumanAttentionStatus & horario comercial", () => {
  it("detecta horario cerrado a las 05:41 AM y no promete atencion enseguida", () => {
    // Martes 05:41 PY = 08:41Z
    const dawn = new Date("2026-12-15T08:41:00Z");
    const status = getParaguayHumanAttentionStatus(dawn);
    assert.equal(status.isOpen, false);
    assert.equal(status.handoffPhrase, "hoy a partir de las 08:00 hs");

    const clock = formatParaguayDeliveryClock(dawn);
    assert.match(clock, /FUERA DE HORARIO/);
    assert.match(clock, /PROHIBIDO decir "enseguida"/);

    const guard = buildConversationStateGuard(
      [
        { role: "assistant", content: "📋 *Resumen de tu pedido:*\n¿Me confirmás?" },
        { role: "user", content: "Si" },
        { role: "assistant", content: "¿Me compartís tu *ubicación por WhatsApp*?" },
        { role: "user", content: "vivo en calle palma" },
      ],
      { now: dawn },
    );
    assert.match(guard, /hoy a partir de las 08:00 hs/);
    assert.doesNotMatch(guard, /enseguida/);
  });

  it("permite decir enseguida en horario habil (10:15 AM) y salta noches, domingos y feriados", () => {
    const midMorning = getParaguayHumanAttentionStatus(new Date("2026-12-15T13:15:00Z"));
    assert.equal(midMorning.isOpen, true);
    assert.equal(midMorning.handoffPhrase, "enseguida");

    const night = getParaguayHumanAttentionStatus(new Date("2026-12-15T23:30:00Z"));
    assert.equal(night.isOpen, false);
    assert.equal(night.handoffPhrase, "mañana desde las 08:00 hs");

    const satNight = getParaguayHumanAttentionStatus(new Date("2026-12-19T23:30:00Z"));
    assert.equal(satNight.isOpen, false);
    assert.equal(satNight.handoffPhrase, "el lunes 21/12 desde las 08:00 hs");

    const xmas = getParaguayHumanAttentionStatus(new Date("2026-12-25T13:00:00Z"));
    assert.equal(xmas.isOpen, false);
    assert.equal(xmas.handoffPhrase, "mañana desde las 08:00 hs");
  });

  it("normaliza la politica configurable de reactivacion IA y respeta horario de apertura personalizado", () => {
    assert.deepEqual(normalizeHandoffPolicyConfig({}), {
      autoResumeEnabled: true,
      inactivityHours: 4,
      promoResumeHours: 2,
      humanOpenHour: 8,
      humanCloseHour: 19,
      botReplyDelaySeconds: 30,
      transferPaymentInfo: "",
      vacationEnabled: false,
      vacationStartDate: "",
      vacationReturnDate: "",
      vacationReason: "",
    });

    assert.deepEqual(
      normalizeHandoffPolicyConfig({
        autoResumeEnabled: false,
        inactivityHours: 0.1,
        promoResumeHours: -2,
        humanOpenHour: 10,
        humanCloseHour: 9,
      }),
      {
        autoResumeEnabled: false,
        inactivityHours: 0.5,
        promoResumeHours: 0,
        humanOpenHour: 10,
        humanCloseHour: 11,
        botReplyDelaySeconds: 30,
        transferPaymentInfo: "",
        vacationEnabled: false,
        vacationStartDate: "",
        vacationReturnDate: "",
        vacationReason: "",
      },
    );

    assert.equal(
      normalizeHandoffPolicyConfig({ transferPaymentInfo: "  Banco Itaú — Alias: 12345  " }).transferPaymentInfo,
      "Banco Itaú — Alias: 12345",
    );

    assert.equal(
      normalizeHandoffPolicyConfig({ inactivityHours: 999 }).inactivityHours,
      72,
    );

    // Martes 08:30 PY = 11:30Z, apertura personalizada a las 09:00
    const customClock = formatParaguayDeliveryClock(new Date("2026-12-15T11:30:00Z"), {
      openHour: 9,
      closeHour: 18,
    });
    assert.match(customClock, /09:00 a 18:00 hs/);
    assert.match(customClock, /FUERA DE HORARIO/);
    assert.match(customClock, /hoy a partir de las 09:00 hs/);
  });
});
