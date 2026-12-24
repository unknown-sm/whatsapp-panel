import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isBlacklistTagName } from "../src/services/blacklist.service";
import { sendDealNotificationWhatsApp } from "../src/services/dispatch.service";
import { schedulePostSaleForWonDeal } from "../src/services/post-sale.service";

describe("blacklist guards", () => {
  it("reconoce etiquetas de blacklist / lista negra sin importar mayúsculas ni espacios", () => {
    assert.equal(isBlacklistTagName("blacklist"), true);
    assert.equal(isBlacklistTagName("Lista negra"), true);
    assert.equal(isBlacklistTagName("  LISTA  NEGRA "), true);
    assert.equal(isBlacklistTagName("Blacklist"), true);
    assert.equal(isBlacklistTagName("Pedido confirmado"), false);
    assert.equal(isBlacklistTagName("Cliente desatendido"), false);
    assert.equal(isBlacklistTagName(""), false);
    assert.equal(isBlacklistTagName(null), false);
  });

  it("bloquea avisos de despacho/disculpa/reprogramación si el contacto está en lista negra", async () => {
    let windowCalled = false;
    let engineCalled = false;

    const result = await sendDealNotificationWhatsApp(
      {
        contactId: "contact-bl-1",
        phone: "595981000000",
        orgId: "org-1",
        text: "Mensaje de prueba",
      },
      {
        isBlacklisted: async () => true,
        canSendFreeForm: async () => {
          windowCalled = true;
          return { allowed: true } as any;
        },
        resolveEngine: () => {
          engineCalled = true;
          throw new Error("No debe llamar al motor de WhatsApp");
        },
      },
    );

    assert.deepEqual(result, { sent: false, skippedReason: "blacklisted" });
    assert.equal(windowCalled, false);
    assert.equal(engineCalled, false);
  });

  it("no agenda mensajes post-venta ni recompra para contactos en lista negra", async () => {
    const added = await schedulePostSaleForWonDeal(
      {
        id: "deal-bl-1",
        name: "2x Magnesio",
        contactId: "contact-bl-2",
        orgId: "org-1",
        contact: { name: "Juan", phone: "595981111111" },
      },
      {
        isBlacklisted: async () => true,
      },
    );

    assert.equal(added, 0);
  });
});
