import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { buildBusinessMessagingPayload, isExcludedTestContact, isTestPhoneExcludedFromMeta, sendPurchaseEvent } from "../src/services/meta-conversions.service";
import { extractWabaIdFromWebhookPayload, extractWabaIdsFromDebugToken } from "../src/services/meta-oauth.service";
import { inferStageKind } from "../src/services/pipeline.service";

describe("meta-conversions.service (Business Messaging CAPI)", () => {
  it("construye payload de WhatsApp Business Messaging para Purchase con ctwa_clid sin hashear y PYG", () => {
    const res = buildBusinessMessagingPayload({
      eventName: "Purchase",
      ctwaClid: "ARAkLkA8rmlFeiCktEJQ-test",
      wabaId: "103172896143334",
      value: 120000,
      currency: "PYG",
      contentName: "2x Goma Sello Blanco",
      eventTime: 1733660000,
      attributedAt: new Date(1733660000 * 1000 - 24 * 60 * 60 * 1000),
    });

    assert.equal(res.ok, true);
    if (!res.ok) return;
    const ev = res.payload.data[0];
    assert.equal(ev.event_name, "Purchase");
    assert.equal(ev.action_source, "business_messaging");
    assert.equal(ev.messaging_channel, "whatsapp");
    assert.equal(ev.user_data.whatsapp_business_account_id, "103172896143334");
    assert.equal(ev.user_data.ctwa_clid, "ARAkLkA8rmlFeiCktEJQ-test");
    assert.equal(ev.custom_data.currency, "PYG");
    assert.equal(ev.custom_data.value, 120000);
    assert.equal(ev.custom_data.content_name, "2x Goma Sello Blanco");
  });

  it("soporta OrderCreated y OrderCanceled dentro de la ventana de 7 dias", () => {
    const created = buildBusinessMessagingPayload({
      eventName: "OrderCreated",
      ctwaClid: "clid-order-1",
      wabaId: "103172896143334",
      value: 150000,
    });
    assert.equal(created.ok, true);
    if (created.ok) {
      assert.equal(created.payload.data[0].event_name, "OrderCreated");
      assert.equal(created.payload.data[0].custom_data.currency, "PYG");
    }

    const canceled = buildBusinessMessagingPayload({
      eventName: "OrderCanceled",
      ctwaClid: "clid-order-2",
      wabaId: "103172896143334",
      value: 150000,
    });
    assert.equal(canceled.ok, true);
    if (canceled.ok) {
      assert.equal(canceled.payload.data[0].event_name, "OrderCanceled");
    }
  });

  it("rechaza si falta ctwa_clid, wabaId o expiro la ventana de 7 dias", () => {
    const noClid = buildBusinessMessagingPayload({
      eventName: "Purchase",
      ctwaClid: "",
      wabaId: "103172896143334",
    });
    assert.deepEqual(noClid, { ok: false, reason: "missing_ctwa_clid" });

    const prevWaba = process.env.META_WABA_ID;
    delete process.env.META_WABA_ID;
    try {
      const noWaba = buildBusinessMessagingPayload({
        eventName: "Purchase",
        ctwaClid: "clid-123",
        wabaId: "",
      });
      assert.deepEqual(noWaba, { ok: false, reason: "missing_waba_id" });
    } finally {
      if (prevWaba !== undefined) process.env.META_WABA_ID = prevWaba;
    }

    const expired = buildBusinessMessagingPayload({
      eventName: "Purchase",
      ctwaClid: "clid-123",
      wabaId: "103172896143334",
      eventTime: 1733660000,
      attributedAt: new Date(1733660000 * 1000 - 8 * 24 * 60 * 60 * 1000),
    });
    assert.deepEqual(expired, { ok: false, reason: "window_expired" });
  });

  it("inferStageKind detecta kind explicito o por nombre de etapa", () => {
    assert.equal(inferStageKind({ name: "Cualquier", kind: "won" }), "won");
    assert.equal(inferStageKind({ name: "Cerrado Ganado", kind: null }), "won");
    assert.equal(inferStageKind({ name: "Cerrado Perdido", kind: null }), "lost");
    assert.equal(inferStageKind({ name: "Cancelado", kind: null }), "lost");
    assert.equal(inferStageKind({ name: "Pedido por Entregar", kind: null }), "open");
  });

  it("extractWabaIdsFromDebugToken extrae WABA IDs unicos de granular_scopes", () => {
    const ids = extractWabaIdsFromDebugToken({
      data: {
        granular_scopes: [
          { scope: "whatsapp_business_management", target_ids: ["103172896143334", "1991302835005549"] },
          { scope: "whatsapp_business_messaging", target_ids: ["103172896143334"] },
          { scope: "pages_show_list", target_ids: ["999999"] },
        ],
      },
    });
    assert.deepEqual(ids, ["103172896143334", "1991302835005549"]);
    assert.deepEqual(extractWabaIdsFromDebugToken({}), []);
  });

  it("extractWabaIdFromWebhookPayload extrae el WABA ID desde entry[0].id", () => {
    assert.equal(
      extractWabaIdFromWebhookPayload({ entry: [{ id: "103172896143334", changes: [] }] }),
      "103172896143334",
    );
    assert.equal(extractWabaIdFromWebhookPayload({}), null);
  });

  it("excluye el numero personal de pruebas de Luis Salazar (+595983118784) y telefonos configurados de eventos Meta", async () => {
    assert.equal(isTestPhoneExcludedFromMeta("+595 983 118784"), true);
    assert.equal(isTestPhoneExcludedFromMeta("595983118784"), true);
    assert.equal(isTestPhoneExcludedFromMeta("0983118784"), true);
    assert.equal(isTestPhoneExcludedFromMeta("595981222333"), false);
    assert.equal(
      isTestPhoneExcludedFromMeta("595971000111", { META_EXCLUDED_PHONES: "595971000111" }),
      true,
    );
    assert.equal(
      isExcludedTestContact({ phone: "595981222333", customFields: { excludeFromMeta: true } }),
      true,
    );

    const res = await sendPurchaseEvent({
      ctwaClid: "clid-test-luis",
      wabaId: "103172896143334",
      dealValue: 120000,
      contactPhone: "+595983118784",
    });
    assert.deepEqual(res, { sent: false, eventName: "Purchase", reason: "test_contact_excluded" });
  });
});
