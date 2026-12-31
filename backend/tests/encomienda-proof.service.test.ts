import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  detectInteriorTrustNeed,
  selectEncomiendaProofPhotos,
  type EncomiendaProofConfig,
} from "../src/services/encomienda-proof.service";

describe("encomienda-proof.service", () => {
  it("detecta desconfianza o pedido de referencias en clientes del interior (y no en Asuncion/Luque)", () => {
    const concepcionDistrust = detectInteriorTrustNeed([
      { role: "user", content: "Para concepcion" },
      { role: "assistant", content: "En encomienda el pago es previo al despacho por transferencia o QR." },
      { role: "user", content: "Ja ja ja carceleros son por qué no atienden" },
    ]);
    assert.deepEqual(concepcionDistrust, {
      isInterior: true,
      needsTrust: true,
      cityHint: "Concepción",
    });

    const encarnacionRefs = detectInteriorTrustNeed([
      { role: "user", content: "envian a encarnacion?" },
      { role: "assistant", content: "Sí, enviamos por encomienda con pago previo." },
      { role: "user", content: "tienen referencias o fotos de envios anteriores?" },
    ]);
    assert.equal(encarnacionRefs.isInterior, true);
    assert.equal(encarnacionRefs.needsTrust, true);
    assert.equal(encarnacionRefs.cityHint, "Encarnación");

    const luqueNormal = detectInteriorTrustNeed([
      { role: "user", content: "Soy de Luque, es seguro?" },
    ]);
    assert.equal(luqueNormal.isInterior, false);
    assert.equal(luqueNormal.needsTrust, false);

    const interiorNoDoubt = detectInteriorTrustNeed([
      { role: "user", content: "Para concepcion" },
      { role: "user", content: "Quiero 2 berberinas" },
    ]);
    assert.equal(interiorNoDoubt.isInterior, true);
    assert.equal(interiorNoDoubt.needsTrust, false);
  });

  it("no confunde flyers con 'envío al interior' ni clientes de Asunción/Areguá (caso Sonia Avalos)", () => {
    const soniaChat = detectInteriorTrustNeed([
      { role: "user", content: "Sello ¡Hola! Quiero hacer un pedido." },
      {
        role: "assistant",
        content:
          "Desde 3 unidades: Gs. 150.000 + delivery gratis en Asunción y alrededores\nHacemos envio para el interior también 🇵🇾",
      },
      { role: "user", content: "Areguá, Central, PY" },
      { role: "user", content: "En asunción" },
      {
        role: "assistant",
        content: "📋 Resumen:\n• Ciudad: Asunción\n• Pago: al recibir (efectivo o transferencia)",
      },
    ]);
    assert.equal(soniaChat.isInterior, false);
    assert.equal(soniaChat.needsTrust, false);
    assert.equal(soniaChat.cityHint, undefined);
  });

  it("prioriza fotos de la misma ciudad respetando maxPhotosPerChat y el flag activo", () => {
    const cfg: EncomiendaProofConfig = {
      enabled: true,
      maxPhotosPerChat: 2,
      items: [
        { id: "1", imageUrl: "/uploads/encomienda-a.jpg", city: "Encarnación", active: true, createdAt: "2026-12-16T10:00:00Z" },
        { id: "2", imageUrl: "/uploads/encomienda-b.jpg", city: "Concepción", active: false, createdAt: "2026-12-16T12:00:00Z" },
        { id: "3", imageUrl: "/uploads/encomienda-c.jpg", city: "Concepción", active: true, createdAt: "2026-12-15T10:00:00Z" },
        { id: "4", imageUrl: "/uploads/encomienda-d.jpg", city: "Ciudad del Este", active: true, createdAt: "2026-12-17T08:00:00Z" },
      ],
    };

    const selected = selectEncomiendaProofPhotos(cfg, { cityHint: "Concepción" });
    assert.deepEqual(
      selected.map((i) => i.id),
      ["3", "4"],
    );

    assert.deepEqual(selectEncomiendaProofPhotos({ ...cfg, enabled: false }, { cityHint: "Concepción" }), []);

    const cfgFour: EncomiendaProofConfig = {
      enabled: true,
      maxPhotosPerChat: 4,
      items: [
        ...cfg.items,
        { id: "5", imageUrl: "/uploads/encomienda-e.jpg", city: "Villarrica", active: true, createdAt: "2026-12-17T09:00:00Z" },
      ],
    };
    assert.deepEqual(
      selectEncomiendaProofPhotos(cfgFour, { cityHint: "Concepción" }).map((i) => i.id),
      ["3", "5", "4", "1"],
    );
  });
});
