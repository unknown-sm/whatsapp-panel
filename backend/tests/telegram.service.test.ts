import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildTelegramBotFailureMessage,
  buildTelegramEscalationMessage,
  buildTelegramOrderMessage,
  clearConversationTelegramAlerts,
  detectTelegramChats,
  escapeTelegramHtml,
  findRecentPrivateStartInUpdates,
  findStartCodeChatInUpdates,
  maskTelegramToken,
  parseChatIds,
  parseTelegramDealCallback,
  parseTelegramIncomingCommand,
  resolveOrdersDeliveryTarget,
  sendTelegramHtml,
  shouldSendConversationTelegramAlert,
} from "../src/services/telegram.service";
import { buildOpenRouterChatPayload, isOpenRouterReasoningModel } from "../src/services/ai.service";
import { MessageBatcher } from "../src/services/message-batcher.service";

describe("telegram.service", () => {
  it("normaliza chatIds validos (incluidos grupos negativos) y oculta el token", () => {
    assert.deepEqual(parseChatIds("123456, -100987654321\n123456 invalido"), ["123456", "-100987654321"]);
    assert.equal(maskTelegramToken("123456789:AAFXWZo4yI3FSQEQ"), "1234...SQEQ");
    assert.equal(escapeTelegramHtml("<a & b>"), "&lt;a &amp; b&gt;");
  });

  it("construye alerta de derivacion con deep-link al chat en CRM y enlace wa.me", () => {
    const msg = buildTelegramEscalationMessage({
      contactName: "Luis <Cliente>",
      contactPhone: "+595 983 118 784",
      lastUserMessage: "Yo vivo en calle los caballos",
      botReply: "Anoto tu pedido y te paso con una vendedora.",
      conversationId: "conv-123",
      appUrl: "https://crm.seiva.com.py/",
    });

    assert.match(msg.html, /ATENDER CLIENTE/);
    assert.match(msg.html, /Luis &lt;Cliente&gt;/);
    assert.match(msg.html, /\+595983118784/);
    assert.equal(msg.buttons[0][0].url, "https://crm.seiva.com.py/conversations?chat=conv-123");
    assert.equal(msg.buttons[1][0].url, "https://wa.me/595983118784");
  });

  it("construye alerta de pedido confirmado con monto, ciudad y estado GPS", () => {
    const msg = buildTelegramOrderMessage({
      contactName: "Maria",
      contactPhone: "595981111222",
      summary: "3x Filtro Purificador",
      value: 300000,
      city: "Luque",
      hasGps: true,
      conversationId: "conv-999",
      appUrl: "https://crm.seiva.com.py",
    });

    assert.match(msg.html, /PEDIDO CONFIRMADO/);
    assert.match(msg.html, /300\.000 Gs\./);
    assert.match(msg.html, /Luque/);
    assert.match(msg.html, /Recibida/);
    assert.equal(msg.buttons[0][0].url, "https://crm.seiva.com.py/conversations?chat=conv-999");
  });

  it("detecta chats unicos desde getUpdates y envia mensajes HTML con inline_keyboard", async () => {
    const chats = await detectTelegramChats("fake-token", (async () =>
      new Response(
        JSON.stringify({
          ok: true,
          result: [
            {
              update_id: 1,
              message: {
                text: "hola viejo",
                chat: { id: 111222, type: "private", first_name: "Ana", last_name: "Perez", username: "anap" },
              },
            },
            {
              update_id: 2,
              message: {
                text: "hola nuevo",
                chat: { id: 111222, type: "private", first_name: "Ana", last_name: "Perez", username: "anap" },
              },
            },
            {
              update_id: 3,
              message: {
                text: "/start",
                chat: { id: -100555666, type: "supergroup", title: "Ventas Seiva" },
              },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      )) as typeof fetch);

    assert.equal(chats.length, 2);
    assert.equal(chats[0].chatId, "-100555666");
    assert.equal(chats[1].chatId, "111222");
    assert.equal(chats[1].lastText, "hola nuevo");

    let sentBody: any = null;
    const sent = await sendTelegramHtml(
      "fake-token",
      "111222",
      "<b>Hola</b>",
      [[{ text: "Abrir", url: "https://crm.seiva.com.py/conversations?chat=1" }]],
      (async (_url, init) => {
        sentBody = JSON.parse(String(init?.body || "{}"));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }) as typeof fetch,
    );
    assert.equal(sent.ok, true);
    assert.equal(sentBody.chat_id, "111222");
    assert.equal(sentBody.parse_mode, "HTML");
    assert.equal(sentBody.reply_markup.inline_keyboard[0][0].url, "https://crm.seiva.com.py/conversations?chat=1");
  });

  it("construye alerta BOT SIN RESPUESTA con tiempo, motivo y deep-link", () => {
    const msg = buildTelegramBotFailureMessage({
      contactName: "Carlos",
      contactPhone: "+595 981 000 111",
      lastUserMessage: "de capiatá",
      waitingMinutes: 4,
      reason: "OpenRouter timeout",
      conversationId: "conv-err-1",
      appUrl: "https://crm.seiva.com.py",
    });

    assert.match(msg.html, /BOT SIN RESPUESTA/);
    assert.match(msg.html, /~4 min/);
    assert.match(msg.html, /OpenRouter timeout/);
    assert.equal(msg.buttons[0][0].url, "https://crm.seiva.com.py/conversations?chat=conv-err-1");
  });

  it("configura reasoning controlado en modelos DeepSeek V4.1 y MiMo V2.6 sin afectar modelos estandar", () => {
    assert.equal(isOpenRouterReasoningModel("deepseek/deepseek-v4.1-flash-1017"), true);
    assert.equal(isOpenRouterReasoningModel("xiaomi/mimo-v2.6-flash"), true);
    assert.equal(isOpenRouterReasoningModel("openai/gpt-4o-mini"), false);

    const reasoningPayload: any = buildOpenRouterChatPayload("deepseek/deepseek-v4.1-flash-1017", [{ role: "user", content: "hola" }], 512);
    assert.equal(reasoningPayload.max_tokens, 3000);
    assert.deepEqual(reasoningPayload.reasoning, { effort: "low", exclude: true });

    const fallbackPayload: any = buildOpenRouterChatPayload("xiaomi/mimo-v2.6-flash", [{ role: "user", content: "hola" }], 120, true);
    assert.deepEqual(fallbackPayload.reasoning, { effort: "none", exclude: true });
    assert.equal(fallbackPayload.max_tokens, 120);

    const standardPayload: any = buildOpenRouterChatPayload("openai/gpt-4o-mini", [{ role: "user", content: "hola" }], 512);
    assert.equal(standardPayload.reasoning, undefined);
    assert.equal(standardPayload.max_tokens, 512);

    const batcher = new MessageBatcher<string>(5000, async () => {});
    assert.equal(batcher.hasPending("c1"), false);
    batcher.push("c1", "hola");
    assert.equal(batcher.hasPending("c1"), true);
  });

  it("findStartCodeChatInUpdates identifica el chat exacto de la vendedora con /start codigo", () => {
    const updates = [
      { message: { text: "/start", chat: { id: 1001, first_name: "Otro" } } },
      { message: { text: "/start seiva_otro", chat: { id: 1002, first_name: "Camila" } } },
      {
        message: {
          text: "/start seiva_abc123",
          chat: { id: 2005, first_name: "Sofía", last_name: "Gómez", username: "sofi_seiva" },
        },
      },
    ];

    const match = findStartCodeChatInUpdates(updates, "seiva_abc123");
    assert.deepEqual(match, {
      chatId: "2005",
      title: "Sofía Gómez",
      username: "sofi_seiva",
    });

    assert.equal(findStartCodeChatInUpdates(updates, "seiva_inexistente"), null);
  });

  it("findRecentPrivateStartInUpdates detecta un /start privado reciente aunque falte el codigo", () => {
    const nowSec = 1_765_900_000;
    const updates = [
      { message: { date: nowSec - 120, text: "/start", chat: { id: 1001, type: "private", first_name: "Viejo" } } },
      { message: { date: nowSec + 5, text: "/start", chat: { id: -100999, type: "supergroup", title: "Grupo" } } },
      {
        message: {
          date: nowSec + 8,
          text: "/start",
          chat: { id: 3007, type: "private", first_name: "Camila", last_name: "Ríos", username: "cami_ventas" },
        },
      },
    ];

    const match = findRecentPrivateStartInUpdates(updates, nowSec);
    assert.deepEqual(match, {
      chatId: "3007",
      title: "Camila Ríos",
      username: "cami_ventas",
    });
  });

  it("parseTelegramIncomingCommand distingue /start con codigo, /start o /star y texto libre", () => {
    assert.deepEqual(parseTelegramIncomingCommand("/start seiva_abc123"), {
      kind: "start_code",
      code: "seiva_abc123",
    });
    assert.deepEqual(parseTelegramIncomingCommand("/start@studiopedidos_bot seiva_xyz"), {
      kind: "start_code",
      code: "seiva_xyz",
    });
    assert.deepEqual(parseTelegramIncomingCommand("/start"), { kind: "start_or_status" });
    assert.deepEqual(parseTelegramIncomingCommand("/star"), { kind: "start_or_status" });
    assert.deepEqual(parseTelegramIncomingCommand("/estado@studiopedidos_bot"), {
      kind: "start_or_status",
    });
    assert.deepEqual(parseTelegramIncomingCommand("/ayuda"), { kind: "start_or_status" });
    assert.deepEqual(parseTelegramIncomingCommand("hola"), { kind: "other_private" });
    assert.deepEqual(parseTelegramIncomingCommand("   "), { kind: "none" });
  });

  it("aplica anti-spam persistente por conversacion para escalaciones, SLA, fallos y pedidos duplicados", () => {
    const base = new Date("2026-12-17T15:00:00Z");
    const minsAgo = (m: number) => new Date(base.getTime() - m * 60 * 1000).toISOString();

    // Escalacion: permite la primera, bloquea dentro de cooldown 60 min, permite tras 61 min
    assert.equal(shouldSendConversationTelegramAlert({ kind: "escalation", state: {}, now: base }), true);
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "escalation",
        state: { lastEscalationAt: minsAgo(20) },
        now: base,
        cooldownMinutes: 60,
      }),
      false,
    );
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "escalation",
        state: { lastEscalationAt: minsAgo(61) },
        now: base,
        cooldownMinutes: 60,
      }),
      true,
    );

    // SLA: maximo 1 recordatorio por incidente tras 30+ min de la escalacion
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "sla",
        state: { lastEscalationAt: minsAgo(15) },
        now: base,
      }),
      false,
    );
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "sla",
        state: { lastEscalationAt: minsAgo(35) },
        now: base,
      }),
      true,
    );
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "sla",
        state: { lastEscalationAt: minsAgo(200), lastSlaAt: minsAgo(160) },
        now: base,
      }),
      false,
    );

    // Pedidos: deduplica mismo pedido en <30 min pero deja pasar otro distinto
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "order",
        state: { lastOrderKey: "2x berberina|150000|concepcion", lastOrderAt: minsAgo(5) },
        orderKey: "2x berberina|150000|concepcion",
        now: base,
      }),
      false,
    );
    assert.equal(
      shouldSendConversationTelegramAlert({
        kind: "order",
        state: { lastOrderKey: "2x berberina|150000|concepcion", lastOrderAt: minsAgo(5) },
        orderKey: "2x filtro purificador|200000|luque",
        now: base,
      }),
      true,
    );

    // Limpiar alertas al responder una vendedora conserva historial reciente de pedido
    const cleaned = clearConversationTelegramAlerts({
      lastOrderKey: "2x berberina|150000|concepcion",
      tgAlerts: {
        lastEscalationAt: minsAgo(10),
        lastSlaAt: minsAgo(5),
        lastBotFailureAt: minsAgo(8),
        lastOrderKey: "2x berberina|150000|concepcion",
        lastOrderAt: minsAgo(5),
      },
    });
    assert.deepEqual(cleaned.tgAlerts, {
      lastOrderKey: "2x berberina|150000|concepcion",
      lastOrderAt: minsAgo(5),
    });
  });

  it("enruta pedidos confirmados y planilla al Bot de Pedidos dedicado cuando esta configurado", () => {
    assert.deepEqual(
      resolveOrdersDeliveryTarget({
        botToken: "alerts-tok",
        chatIds: ["111"],
        ordersBotToken: "orders-tok",
        ordersChatIds: ["222"],
      }),
      { botToken: "orders-tok", chatIds: ["222"], dedicatedOrdersBot: true },
    );

    assert.deepEqual(
      resolveOrdersDeliveryTarget({
        botToken: "alerts-tok",
        chatIds: ["111"],
        ordersBotToken: "orders-tok",
        ordersChatIds: [],
      }),
      { botToken: "orders-tok", chatIds: ["111"], dedicatedOrdersBot: true },
    );

    assert.deepEqual(
      resolveOrdersDeliveryTarget({
        botToken: "alerts-tok",
        chatIds: ["111"],
        ordersBotToken: "",
        ordersChatIds: [],
      }),
      { botToken: "alerts-tok", chatIds: ["111"], dedicatedOrdersBot: false },
    );
  });

  it("agrega botones Entregado / No entregado con callback_data <= 64 bytes y nota de auto-cierre", () => {
    const dealId = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
    const msg = buildTelegramOrderMessage({
      contactName: "Juan Perez",
      contactPhone: "595981222333",
      summary: "2x Filtro Purificador",
      value: 200000,
      city: "San Lorenzo",
      hasGps: true,
      dealId,
      autoWinHours: 48,
      conversationId: "conv-555",
      appUrl: "https://crm.seiva.com.py",
    });

    assert.match(msg.html, /Se marca ganada automáticamente en 48h/);
    assert.equal(msg.buttons[0].length, 2);
    assert.equal(msg.buttons[0][0].text, "✅ Entregado");
    assert.equal(msg.buttons[0][0].callback_data, `deal:won:${dealId}`);
    assert.equal(msg.buttons[0][1].text, "❌ No entregado");
    assert.equal(msg.buttons[0][1].callback_data, `deal:lost:${dealId}`);
    assert.ok((msg.buttons[0][0].callback_data || "").length <= 64);
    assert.ok((msg.buttons[0][1].callback_data || "").length <= 64);
    assert.equal(msg.buttons[1][0].url, "https://crm.seiva.com.py/conversations?chat=conv-555");

    assert.deepEqual(parseTelegramDealCallback(`deal:won:${dealId}`), { outcome: "WON", dealId });
    assert.deepEqual(parseTelegramDealCallback(`deal:lost:${dealId}`), { outcome: "LOST", dealId });
    assert.equal(parseTelegramDealCallback("otra:cosa"), null);
  });
});
