import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  assertCanModifyUser,
  createUserSchema,
  sanitizeUser,
  updateUserSchema,
} from "../src/services/user.service";

describe("user.service", () => {
  it("sanitizeUser oculta password y expone conteo de chats y estado de Telegram", () => {
    const raw: any = {
      id: "u-1",
      name: "Camila",
      email: "camila@seiva.com.py",
      password: "$2b$12$secret-bcrypt-hash",
      role: "AGENT",
      isActive: true,
      createdAt: "2026-12-16T20:00:00.000Z",
      _count: { assignedConversations: 4 },
    };

    const pub: any = sanitizeUser(raw, { active: true, title: "Camila Seiva" });
    assert.equal(pub.password, undefined);
    assert.equal(pub.assignedConversationsCount, 4);
    assert.equal(pub.telegramLinked, true);
    assert.equal(pub.telegramChatTitle, "Camila Seiva");

    const unlinked = sanitizeUser(raw, { active: false, title: "Viejo" });
    assert.equal(unlinked.telegramLinked, false);
    assert.equal(unlinked.telegramChatTitle, null);
  });

  it("valida email, longitud minima de clave y bloquea autodesactivacion o autoeliminacion", () => {
    assert.throws(() =>
      createUserSchema.parse({ name: "Camila", email: "no-es-email", password: "Seiva123", role: "AGENT" }),
    );
    assert.throws(() =>
      createUserSchema.parse({ name: "Camila", email: "camila@seiva.com.py", password: "123", role: "AGENT" }),
    );

    const parsed = createUserSchema.parse({
      name: "  Camila  ",
      email: "CAMILA@SEIVA.COM.PY",
      password: "Seiva123",
    });
    assert.equal(parsed.name, "Camila");
    assert.equal(parsed.email, "camila@seiva.com.py");
    assert.equal(parsed.role, "AGENT");

    assert.throws(() => updateUserSchema.parse({ password: "123" }));

    assert.throws(
      () => assertCanModifyUser("admin-1", "admin-1", { isActive: false }),
      /No podés desactivar/,
    );
    assert.throws(
      () => assertCanModifyUser("admin-1", "admin-1", { role: "AGENT" }),
      /quitar permisos/,
    );
    assert.throws(
      () => assertCanModifyUser("admin-1", "admin-1", { deleting: true }),
      /eliminar tu propia cuenta/,
    );

    assert.doesNotThrow(() => assertCanModifyUser("admin-1", "agent-2", { isActive: false }));
  });
});
