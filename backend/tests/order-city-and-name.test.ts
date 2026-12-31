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
  prepareBotResponse,
  shouldUpgradeContactName,
} from "../src/services/bot-response.service";
import { executeSalesTool } from "../src/services/sales-tools.service";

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
    assert.equal(shouldUpgradeContactName("💅", "Carolina"), true);
  });

  it("extrae nombre desde audios transcriptos y secuencias de varios mensajes", () => {
    const fromAudioPrompt = extractCustomerNameFromChat(
      [
        { direction: "outbound", content: "[audio]", transcription: "Pasame tu ubicación y tu nombre por favor" },
        { direction: "inbound", content: "María González" },
      ],
      { currentName: "💅" },
    );
    assert.equal(fromAudioPrompt, "María González");

    const fromMultiMessage = extractCustomerNameFromChat(
      [
        { direction: "outbound", content: "Pasame tu ubicación y tu nombre completo para agendar" },
        { direction: "inbound", content: "[Ubicación GPS de WhatsApp recibida: -25.27, -57.49]" },
        { direction: "inbound", content: "Luque" },
        { direction: "inbound", content: "Carlos Vera 0981555666" },
      ],
      { currentName: "🙂" },
    );
    assert.equal(fromMultiMessage, "Carlos Vera");
  });

  it("soporta mensajes largos con 'Nombre:', partículas de/del/los, ciudad pegada, emojis y nombre simple solo si el contacto es emoji", () => {
    const longMsg =
      "Nombre: María de los Ángeles Gómez\nCiudad: Luque\nDirección: Frente a la plaza central, portón negro, llamar antes de llegar porque el timbre no anda gracias";
    assert.equal(extractCustomerNameFromMessage(longMsg, []), "María de los Ángeles Gómez");

    assert.equal(
      extractCustomerNameFromMessage("Ana Morales Luque", [
        { role: "assistant", content: "¿Quién recibe?" },
      ]),
      "Ana Morales",
    );
    assert.equal(
      extractCustomerNameFromMessage("Laura Benítez 😊", [
        { role: "assistant", content: "Su nombre por favor" },
      ]),
      "Laura Benítez",
    );
    assert.equal(
      extractCustomerNameFromMessage("Carolina", [{ role: "assistant", content: "Su nombre por favor" }], {
        allowSingleWord: true,
      }),
      "Carolina",
    );
    assert.equal(
      extractCustomerNameFromMessage("Gracias", [{ role: "assistant", content: "Su nombre por favor" }], {
        allowSingleWord: true,
      }),
      null,
    );
    assert.equal(
      extractCustomerNameFromMessage("Soy de Luque", [], { allowSingleWord: true }),
      null,
    );
    assert.equal(shouldUpgradeContactName("Ana", "Carolina"), false);
  });

  it("incluye nombreCliente en registrar_pedido_confirmado y lo extrae en prepareBotResponse", () => {
    const ctx = {
      products: [],
      baseUrl: "https://example.com",
      zones: { groupedCities: [], groupedDefaultDay: "sábados", confirmCities: [] },
      markers: [] as string[],
    };
    executeSalesTool(
      "registrar_pedido_confirmado",
      { producto: "1x Filtro", totalGs: 120000, ciudad: "Luque", nombreCliente: "Rosa Giménez" },
      ctx,
    );
    assert.equal(ctx.markers.length, 1);
    assert.ok(ctx.markers[0].includes("Rosa Giménez"));
    const prepared = prepareBotResponse(
      `¡Gracias! Tu pedido queda confirmado.\n${ctx.markers[0]}`,
      "ok",
      "",
      [],
      { currentContactName: "💅" },
    );
    assert.equal(prepared.customerName, "Rosa Giménez");
    assert.equal(prepared.confirmedOrder?.city, "Luque");
    assert.equal(prepared.confirmedOrder?.value, 120000);
  });
});
