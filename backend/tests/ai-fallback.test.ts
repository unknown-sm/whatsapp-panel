import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { isMaskedApiKey, selectFallbackAIConfigs } from "../src/services/ai.service";

describe("ai fallback and key guards", () => {
  it("isMaskedApiKey detecta claves enmascaradas (•••• y ****) sin bloquear claves reales", () => {
    assert.equal(isMaskedApiKey("••••1234"), true);
    assert.equal(isMaskedApiKey("****"), true);
    assert.equal(isMaskedApiKey("  ****  "), true);
    assert.equal(isMaskedApiKey("sk-or-v1-abc123def456"), false);
    assert.equal(isMaskedApiKey(""), false);
  });

  it("selectFallbackAIConfigs excluye la fallida, inactivas y sin clave, devolviendo respaldo activo", () => {
    const configs = [
      { id: "deepseek", isActive: true, isDefault: true, apiKey: "enc-1", updatedAt: "2026-12-22T12:00:00Z" },
      { id: "mimo", isActive: true, isDefault: false, apiKey: "enc-2", updatedAt: "2026-12-21T12:00:00Z" },
      { id: "inactive", isActive: false, isDefault: false, apiKey: "enc-3", updatedAt: "2026-12-22T15:00:00Z" },
      { id: "empty", isActive: true, isDefault: false, apiKey: "   ", updatedAt: "2026-12-22T16:00:00Z" },
    ];
    const backups = selectFallbackAIConfigs(configs, "deepseek");
    assert.deepEqual(
      backups.map((b) => b.id),
      ["mimo"],
    );
  });
});
