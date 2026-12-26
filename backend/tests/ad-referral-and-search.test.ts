import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { applyAdReferralToContextVars } from "../src/services/whatsapp.service";
import { buildContactSearchWhere } from "../src/services/conversation.service";

describe("CTWA ad referral promo switching", () => {
  it("limpia activePromo y sentPromoResources cuando llega un anuncio con distinto source_id", () => {
    const prev = {
      currentStepIndex: 2,
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-25T12:00:00.000Z" },
      sentPromoResources: ["video-instalacion"],
      adReferral: { sourceId: "ad-filtro-1", headline: "Filtro Purificador" },
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-oregano-2", headline: "Óleo de Orégano", body: "Combinación natural" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.currentStepIndex, 2);
    assert.equal(next.activePromo, undefined);
    assert.equal(next.sentPromoResources, undefined);
    assert.deepEqual(next.previousPromo, {
      id: "promo-filtro",
      activatedAt: "2026-12-25T12:00:00.000Z",
    });
    assert.equal(next.adReferral.sourceId, "ad-oregano-2");
    assert.equal(next.adReferral.headline, "Óleo de Orégano");
  });

  it("conserva activePromo y sentPromoResources cuando vuelve del mismo source_id", () => {
    const prev = {
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-26T10:00:00.000Z" },
      sentPromoResources: ["video-instalacion"],
      adReferral: { sourceId: "ad-filtro-1", headline: "Filtro Purificador" },
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-filtro-1", headline: "Filtro Purificador" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.activePromo.id, "promo-filtro");
    assert.deepEqual(next.sentPromoResources, ["video-instalacion"]);
  });

  it("limpia promo previa por keyword cuando entra un nuevo anuncio sin adReferral previo", () => {
    const prev = {
      activePromo: { id: "promo-filtro", name: "Filtro Purificador", activatedAt: "2026-12-25T12:00:00.000Z" },
      sentPromoResources: ["foto-repuesto"],
    };
    const next = applyAdReferralToContextVars(
      prev,
      { source_id: "ad-oregano-2", headline: "Óleo de Orégano" },
      new Date("2026-12-26T14:00:00.000Z"),
    );

    assert.equal(next.activePromo, undefined);
    assert.equal(next.sentPromoResources, undefined);
    assert.equal(next.previousPromo.id, "promo-filtro");
  });
});

describe("buildContactSearchWhere", () => {
  it("normaliza teléfonos con espacios, guiones o 0 inicial", () => {
    const withSpace = buildContactSearchWhere("985 533778") || [];
    assert.ok(withSpace.some((c) => c.phone?.contains === "985533778"));

    const withZero = buildContactSearchWhere("0985-533-778") || [];
    assert.ok(withZero.some((c) => c.phone?.contains === "985533778"));
    assert.ok(withZero.some((c) => c.phone?.contains === "595985533778"));
  });

  it("agrega variante sin tildes para búsquedas por nombre", () => {
    const clauses = buildContactSearchWhere("José") || [];
    assert.ok(clauses.some((c) => c.name?.contains === "José" && c.name?.mode === "insensitive"));
    assert.ok(clauses.some((c) => c.name?.contains === "Jose" && c.name?.mode === "insensitive"));
  });
});
