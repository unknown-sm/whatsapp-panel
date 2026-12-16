import test from "node:test";
import assert from "node:assert/strict";
import {
  sendTemplate,
  buildMetaTemplatePayload,
  STARTER_TEMPLATES,
  createTemplate,
  syncWithMeta,
  resolveFollowUpTemplateVariables,
} from "../src/services/template.service";

function fakeDb(status = "APPROVED") {
  return {
    whatsappConfig: {
      findFirst: async () => ({ phoneNumberId: "phone-number-1", accessToken: "EAA-test-token" }),
    },
    messageTemplate: {
      findFirst: async () => ({
        id: "template-1",
        name: "seguimiento_cliente",
        language: "es_PY",
        status,
      }),
    },
  };
}

test("envía nombre, idioma y un único componente body con todas las variables", async () => {
  let request: any;
  const post = async (url: string, body: any, config: any) => {
    request = { url, body, config };
    return { data: { messages: [{ id: "wamid.test" }] } };
  };

  const result = await sendTemplate("595981000000", "template-1", ["Ana", "250000"], "org-1", { db: fakeDb(), post });

  assert.equal(result.messages[0].id, "wamid.test");
  assert.equal(request.url, "https://graph.facebook.com/v21.0/phone-number-1/messages");
  assert.deepEqual(request.body, {
    messaging_product: "whatsapp",
    to: "595981000000",
    type: "template",
    template: {
      name: "seguimiento_cliente",
      language: { code: "es_PY" },
      components: [{
        type: "body",
        parameters: [
          { type: "text", text: "Ana" },
          { type: "text", text: "250000" },
        ],
      }],
    },
  });
  assert.equal(request.config.headers.Authorization, "Bearer EAA-test-token");
});

test("rechaza un template no aprobado sin llamar a Meta", async () => {
  let metaCalls = 0;
  const post = async () => {
    metaCalls++;
    return { data: {} };
  };

  await assert.rejects(
    sendTemplate("595981000000", "template-1", [], "org-1", { db: fakeDb("PENDING"), post }),
    /Template no aprobado/,
  );
  assert.equal(metaCalls, 0);
});

test("propaga el rechazo de Meta para que el inbox no persista el envío", async () => {
  const metaError = Object.assign(new Error("Request failed with status code 400"), {
    response: { data: { error: { code: 132001 } } },
  });
  const post = async () => { throw metaError; };

  await assert.rejects(
    sendTemplate("595981000000", "template-1", [], "org-1", { db: fakeDb(), post }),
    (error) => error === metaError,
  );
});

test("buildMetaTemplatePayload genera BODY con example.body_text 2D + FOOTER y valida bordes", () => {
  const payload = buildMetaTemplatePayload({
    name: "Seguimiento Promo Águila",
    category: "MARKETING",
    language: "es",
    bodyText: "Hola {{1}}, te escribimos por {{2}} ({{3}}). ¿Coordinamos?",
    footerText: "Responde NO para dejar de recibir avisos",
    examples: ["María", "Filtro de agua", "120.000 Gs."],
  });

  assert.equal(payload.name, "seguimiento_promo_aguila");
  assert.equal(payload.category, "MARKETING");
  assert.equal(payload.language, "es");
  assert.deepEqual(payload.components, [
    {
      type: "BODY",
      text: "Hola {{1}}, te escribimos por {{2}} ({{3}}). ¿Coordinamos?",
      example: { body_text: [["María", "Filtro de agua", "120.000 Gs."]] },
    },
    {
      type: "FOOTER",
      text: "Responde NO para dejar de recibir avisos",
    },
  ]);

  assert.throws(
    () =>
      buildMetaTemplatePayload({
        name: "mal_inicio",
        category: "UTILITY",
        bodyText: "{{1}}, tu pedido está listo",
        examples: ["Ana"],
      }),
    /empiece o termine/i,
  );

  assert.throws(
    () =>
      buildMetaTemplatePayload({
        name: "salto_variable",
        category: "UTILITY",
        bodyText: "Hola {{1}}, tu pedido {{3}} va hoy.",
        examples: ["Ana", "Filtro"],
      }),
    /secuenciales/i,
  );
});

test("STARTER_TEMPLATES generan payloads válidos para Meta sin términos médicos prohibidos", () => {
  const forbidden = /\b(cura|sana|diabetes|ozempic|testosterona)\b/i;
  assert.equal(STARTER_TEMPLATES.length, 6);

  for (const tpl of STARTER_TEMPLATES) {
    assert.equal(forbidden.test(tpl.bodyText), false, `Término prohibido en ${tpl.name}`);
    for (const v of tpl.variables) {
      assert.equal(forbidden.test(v.example), false, `Término prohibido en ejemplo de ${tpl.name}`);
    }
    const payload = buildMetaTemplatePayload(tpl);
    assert.equal(payload.name, tpl.name);
    const bodyComp = payload.components.find((c: any) => c.type === "BODY");
    assert.ok(Array.isArray(bodyComp.example?.body_text?.[0]));
    assert.equal(bodyComp.example.body_text[0].length, tpl.variables.length);
  }
});

test("createTemplate envía el template a POST /{wabaId}/message_templates y guarda metaTemplateId y status", async () => {
  let posted: any = null;
  let createdRecord: any = null;
  const db = {
    whatsappConfig: {
      findFirst: async () => ({
        id: "wa-1",
        phoneNumberId: "phone-1",
        wabaId: "waba-999",
        accessToken: "EAA-live-token",
      }),
    },
    messageTemplate: {
      findFirst: async () => null,
      create: async ({ data }: any) => {
        createdRecord = { id: "tpl-new", ...data };
        return createdRecord;
      },
      update: async ({ data }: any) => ({ id: "tpl-new", ...data }),
    },
  };
  const post = async (url: string, body: any) => {
    posted = { url, body };
    return { data: { id: "meta-tpl-123", status: "PENDING", category: "MARKETING" } };
  };

  const saved = await createTemplate(
    {
      name: "promo_producto_precio",
      category: "MARKETING",
      language: "es",
      bodyText: "Hola {{1}}, sigue vigente {{2}} a {{3}}. ¿Te reservamos?",
      examples: ["Luis", "Goma Sello", "2 x 100.000 Gs."],
      orgId: "org-1",
    },
    { db, post },
  );

  assert.equal(posted.url, "https://graph.facebook.com/v21.0/waba-999/message_templates");
  assert.equal(saved.metaTemplateId, "meta-tpl-123");
  assert.equal(saved.status, "PENDING");
  assert.equal(createdRecord.metaTemplateId, "meta-tpl-123");
});

test("syncWithMeta consulta GET /{wabaId}/message_templates en lugar de phoneNumberId", async () => {
  let requestedUrl = "";
  const db = {
    whatsappConfig: {
      findFirst: async () => ({
        id: "wa-1",
        phoneNumberId: "phone-111",
        wabaId: "waba-222",
        accessToken: "EAA-live-token",
      }),
    },
    messageTemplate: {
      findFirst: async () => null,
      create: async ({ data }: any) => data,
      update: async ({ data }: any) => data,
    },
  };
  const get = async (url: string) => {
    requestedUrl = url;
    return {
      data: {
        data: [
          {
            id: "meta-1",
            name: "seguimiento_consulta_producto",
            category: "MARKETING",
            language: "es",
            status: "APPROVED",
            quality_score: { score: "GREEN" },
            components: [{ type: "BODY", text: "Hola {{1}}, te escribimos por {{2}} ({{3}})." }],
          },
        ],
      },
    };
  };

  const res = await syncWithMeta("org-1", { db, get });
  assert.equal(requestedUrl, "https://graph.facebook.com/v21.0/waba-222/message_templates");
  assert.equal(res.created, 1);
  assert.equal(res.total, 1);
});

test("resolveFollowUpTemplateVariables completa nombre, producto y precio desde promo/deal con fallbacks limpios", () => {
  const tpl = STARTER_TEMPLATES[0];

  const withPromoAndDeal = resolveFollowUpTemplateVariables(tpl, {
    contactName: "María\nLópez",
    activePromo: { name: "Filtro Purificador", message: "1 por 120.000 Gs. o 2 x 200.000 Gs." },
    deal: { name: "Pedido - Filtro Purificador", value: 200000 },
  });
  assert.deepEqual(withPromoAndDeal, ["María", "Filtro Purificador", "200.000 Gs."]);

  const withPromoOnly = resolveFollowUpTemplateVariables(tpl, {
    contactName: "+595981222333",
    activePromo: { name: "Goma Sello", message: "Promo 2 x 100.000 Gs. envío gratis" },
    deal: null,
  });
  assert.deepEqual(withPromoOnly, ["cliente", "Goma Sello", "2 x 100.000 Gs."]);

  const withFallbacks = resolveFollowUpTemplateVariables(tpl, {
    contactName: null,
    activePromo: null,
    deal: null,
  });
  assert.deepEqual(withFallbacks, ["cliente", "tu consulta", "precio promocional vigente"]);
});
