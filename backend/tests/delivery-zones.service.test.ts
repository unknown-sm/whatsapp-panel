import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildDeliveryZoneStateGuard,
  DEFAULT_DELIVERY_ZONES_CONFIG,
  detectConversationDeliveryZone,
  formatDeliveryZonesPrompt,
  matchDeliveryZone,
  parseCityListInput,
} from "../src/services/delivery-zones.service";

describe("delivery-zones.service", () => {
  it("reconoce Ypané, Areguá e Itauguá (incluido typo 'itagua') como ruta agrupada y Limpio como disponibilidad", () => {
    assert.deepEqual(matchDeliveryZone("Soy de itagua"), { zone: "grouped", matchedCity: "Itauguá" });
    assert.deepEqual(matchDeliveryZone("Para Itauguá por favor"), { zone: "grouped", matchedCity: "Itauguá" });
    assert.deepEqual(matchDeliveryZone("En ypane centro"), { zone: "grouped", matchedCity: "Ypané" });
    assert.deepEqual(matchDeliveryZone("Areguá"), { zone: "grouped", matchedCity: "Areguá" });
    assert.deepEqual(matchDeliveryZone("Para Limpio se puede?"), { zone: "confirm", matchedCity: "Limpio" });
    assert.deepEqual(matchDeliveryZone("Luque centro"), { zone: null });
  });

  it("limpia la zona especial si el cliente cambia a una dirección en zona diaria", () => {
    const stillConfirm = detectConversationDeliveryZone([
      { role: "user", content: "Estoy en Limpio" },
      { role: "assistant", content: "Tenés otra dirección más céntrica?" },
    ]);
    assert.deepEqual(stillConfirm, { zone: "confirm", matchedCity: "Limpio" });

    const switchedToDaily = detectConversationDeliveryZone([
      { role: "user", content: "Estoy en Limpio" },
      { role: "assistant", content: "Tenés otra dirección más céntrica?" },
      { role: "user", content: "Bueno mejor mandame a mi trabajo en Luque" },
    ]);
    assert.deepEqual(switchedToDaily, { zone: null });
  });

  it("genera prompt y guardias diferenciadas para zona agrupada vs zona sujeta a disponibilidad", () => {
    const prompt = formatDeliveryZonesPrompt(DEFAULT_DELIVERY_ZONES_CONFIG);
    assert.match(prompt, /Zona alejada con ruta agrupada \(Ypané, Areguá, Itauguá\)/);
    assert.match(prompt, /sábados/);
    assert.match(prompt, /Zona sujeta a disponibilidad \(Limpio\)/);

    const groupedGuard = buildDeliveryZoneStateGuard([
      { role: "user", content: "Quiero 1 para Itagua" },
    ]);
    assert.equal(groupedGuard.length, 1);
    assert.match(groupedGuard[0], /PROHIBIDO prometer.*hoy por la tarde/);
    assert.match(groupedGuard[0], /sábados/);

    const confirmGuard = buildDeliveryZoneStateGuard([
      { role: "user", content: "Delivery a Limpio?" },
    ]);
    assert.equal(confirmGuard.length, 1);
    assert.match(confirmGuard[0], /PROHIBIDO prometer delivery gratis/);
    assert.match(confirmGuard[0], /\[\[DERIVAR_HUMANO\]\]/);

    assert.deepEqual(parseCityListInput("Ypané, Areguá, ypane\nItauguá"), ["Ypané", "Areguá", "Itauguá"]);
  });
});
