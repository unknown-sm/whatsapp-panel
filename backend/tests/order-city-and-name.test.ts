import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { detectParaguayCityLabel } from "../src/services/delivery-zones.service";
import {
  extractCityFromChat,
  extractCustomerNameFromChat,
  inferOrderDetailsFromChat,
} from "../src/services/pipeline.service";
import {
  extractCustomerNameFromMessage,
  shouldUpgradeContactName,
} from "../src/services/bot-response.service";

describe("detectParaguayCityLabel", () => {
  it("detecta ciudades diarias, interior y J. Augusto Saldivar sin falsos positivos con 'ita'", () => {
    assert.equal(detectParaguayCityLabel("Asuncion"), "Asunción");
    assert.equal(detectParaguayCityLabel("Vivo en J. Augusto Saldívar"), "J. Augusto Saldívar");
    assert.equal(detectParaguayCityLabel("para CDE"), "Ciudad del Este");
    assert.equal(detectParaguayCityLabel("Soy de Itá"), "Itá");
    assert.equal(detectParaguayCityLabel("En Areguà"), "Areguá");
    assert.equal(detectParaguayCityLabel("Capiatá"), "Capiatá");
    assert.equal(detectParaguayCityLabel("el cliente necesita mas info"), null);
  });
});

describe("extractCityFromChat y extractCustomerNameFromChat", () => {
  it("ignora el texto generico de promos y extrae la ciudad del resumen o del cliente", () => {
    const cityFromSummary = extractCityFromChat([
      { direction: "outbound", content: "Delivery GRATIS en Asunción y alrededores" },
      {
        direction: "outbound",
        content: "📋 *Resumen de tu pedido:*\n• *Nombre:* Nicolasa Giménez\n• *Ciudad:* Fernando de la Mora\n• *Producto:* 1x Filtro\n• *Precio:* 120.000 Gs.",
      },
    ]);
    assert.equal(cityFromSummary, "Fernando de la Mora");

    const cityFromInbound = extractCityFromChat([
      { direction: "outbound", content: "Delivery GRATIS en Asunción y alrededores" },
      { direction: "inbound", content: "Luque, cerca del hospital" },
    ]);
    assert.equal(cityFromInbound, "Luque");
  });

  it("extrae nombre completo desde resumen o respuesta compuesta tras pregunta de nombre", () => {
    assert.equal(
      extractCustomerNameFromMessage("Nicolasa Giménez, Luque", [
        { role: "assistant", content: "¿Me pasás tu nombre y apellido?" },
      ]),
      "Nicolasa Giménez",
    );
    assert.equal(
      extractCustomerNameFromMessage("Nicolasa Benítez - 0984729830", [
        { role: "assistant", content: "¿Cuál es tu nombre completo?" },
      ]),
      "Nicolasa Benítez",
    );
    assert.equal(
      extractCustomerNameFromChat([
        { direction: "outbound", content: "¿Me pasás tu nombre y apellido?" },
        { direction: "inbound", content: "Myriam Raquel López" },
      ]),
      "Myriam Raquel López",
    );
    const inferred = inferOrderDetailsFromChat({
      messages: [
        {
          direction: "outbound",
          content: "📋 *Resumen de tu pedido:*\n• *Nombre:* Nicolasa Giménez\n• *Ciudad:* San Lorenzo\n• *Producto:* 1x Filtro Purificador\n• *Precio:* 120.000 Gs.",
        },
      ],
    });
    assert.equal(inferred.city, "San Lorenzo");
    assert.equal(inferred.customerName, "Nicolasa Giménez");
    assert.equal(inferred.value, 120000);
  });

  it("actualiza apodos de una palabra y nombres con emojis", () => {
    assert.equal(shouldUpgradeContactName("Nico", "Nicolasa Giménez"), true);
    assert.equal(shouldUpgradeContactName("Myriam Raquel 🥰", "Myriam Raquel López"), true);
  });
});
