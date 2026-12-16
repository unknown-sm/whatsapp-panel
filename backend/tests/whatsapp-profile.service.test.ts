import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  toPublicWhatsappProfile,
  upsertProfileInList,
  type StoredWhatsappProfile,
} from "../src/services/whatsapp-profile.service";

const SAMPLE_SANDBOX: StoredWhatsappProfile = {
  id: "p-sandbox",
  label: "Pruebas",
  environment: "sandbox",
  phoneNumberId: "111222333",
  accessToken: "secret-access-token",
  verifyToken: "secret-verify-token",
  webhookUrl: "/webhook",
  isOnBizApp: false,
  platformType: "CLOUD_API",
  displayPhoneNumber: "+595 983 000 111",
  verifiedName: "Test Seiva",
  qualityRating: "GREEN",
  wabaId: "waba-1",
  metaDatasetId: null,
  metaAccessToken: "secret-capi-token",
  metaTestEventCode: null,
  updatedAt: "2026-12-16T19:00:00.000Z",
};

const SAMPLE_PROD: StoredWhatsappProfile = {
  id: "p-prod",
  label: "Produccion Seiva",
  environment: "production",
  phoneNumberId: "999888777",
  accessToken: "prod-access-token",
  verifyToken: "prod-verify-token",
  webhookUrl: "/webhook",
  isOnBizApp: true,
  platformType: "CLOUD_API",
  displayPhoneNumber: "+595 992 120 303",
  verifiedName: "Seiva Paraguay",
  qualityRating: "GREEN",
  wabaId: "waba-prod",
  metaDatasetId: "ds-123",
  metaAccessToken: "prod-capi-token",
  metaTestEventCode: null,
  updatedAt: "2026-12-16T19:10:00.000Z",
};

describe("whatsapp-profile.service", () => {
  it("oculta todos los tokens al exponer el perfil y detecta isActive y coexistence", () => {
    const pub: any = toPublicWhatsappProfile(SAMPLE_PROD, "999888777");
    assert.equal(pub.accessToken, undefined);
    assert.equal(pub.verifyToken, undefined);
    assert.equal(pub.metaAccessToken, undefined);
    assert.equal(pub.isActive, true);
    assert.equal(pub.coexistence, true);
    assert.equal(pub.hasMetaCapi, true);

    const inactive = toPublicWhatsappProfile(SAMPLE_SANDBOX, "999888777");
    assert.equal(inactive.isActive, false);
    assert.equal(inactive.coexistence, false);
    assert.equal(inactive.hasMetaCapi, false);
  });

  it("actualiza por phoneNumberId sin duplicar y ordena Produccion antes que Pruebas", () => {
    const first = upsertProfileInList([SAMPLE_SANDBOX], SAMPLE_PROD);
    assert.equal(first.length, 2);
    assert.equal(first[0].environment, "production");
    assert.equal(first[1].environment, "sandbox");

    const updated = upsertProfileInList(first, {
      ...SAMPLE_SANDBOX,
      id: "new-random-id",
      label: "Pruebas Principal",
    });
    assert.equal(updated.length, 2);
    const sb = updated.find((p) => p.phoneNumberId === SAMPLE_SANDBOX.phoneNumberId)!;
    assert.equal(sb.id, "p-sandbox");
    assert.equal(sb.label, "Pruebas Principal");
  });
});
