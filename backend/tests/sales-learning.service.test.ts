import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  anonymizeTranscriptText,
  checkMetaPolicySafety,
  classifyConversationOutcome,
  parseSalesLearningJson,
} from "../src/services/sales-learning.service";
import { buildTelegramWeeklyLearningMessage } from "../src/services/telegram.service";

describe("sales-learning.service", () => {
  it("anonimiza telefonos paraguayos, correos y GPS preservando precios en Gs.", () => {
    const raw =
      "Cliente (+595 983 118 784 / 0981 555 222, correo test@seiva.com.py) en -25.2637,-57.5759 dijo que 300.000 Gs. le cierra si llega hoy.";
    const clean = anonymizeTranscriptText(raw);
    assert.doesNotMatch(clean, /983\s*118/);
    assert.doesNotMatch(clean, /0981\s*555/);
    assert.doesNotMatch(clean, /test@seiva\.com\.py/);
    assert.doesNotMatch(clean, /-25\.2637/);
    assert.match(clean, /\[TEL\]/);
    assert.match(clean, /\[EMAIL\]/);
    assert.match(clean, /\[GPS\]/);
    assert.match(clean, /300\.000 Gs\./);
  });

  it("clasifica correctamente ganadas, perdidas, abandonadas (>24h con 3+ msgs) e ignoradas", () => {
    const now = new Date("2026-12-16T18:00:00Z");
    assert.equal(
      classifyConversationOutcome({ dealStatus: "WON", messageCount: 2, lastMessageAt: now, now }),
      "won",
    );
    assert.equal(
      classifyConversationOutcome({ dealStatus: "LOST", messageCount: 5, lastMessageAt: now, now }),
      "lost",
    );
    assert.equal(
      classifyConversationOutcome({
        dealStatus: null,
        messageCount: 4,
        lastMessageAt: new Date("2026-12-15T10:00:00Z"),
        now,
      }),
      "abandoned",
    );
    assert.equal(
      classifyConversationOutcome({
        dealStatus: null,
        messageCount: 4,
        lastMessageAt: new Date("2026-12-16T10:00:00Z"),
        now,
      }),
      "ignore",
    );
  });

  it("verifica cumplimiento de politicas Meta bloqueando afirmaciones medicas y aprobando bienestar/utilidad", () => {
    const safe = checkMetaPolicySafety(
      "Mostrar comparativa anual de botellones vs 120.000 Gs. del filtro y ofrecer entrega en trabajo o casa.",
    );
    assert.equal(safe.safe, true);
    assert.deepEqual(safe.flaggedTerms, []);

    const unsafe = checkMetaPolicySafety(
      "Decir al cliente que el suplemento cura la diabetes y ayuda a bajar 10 kilos rapido.",
    );
    assert.equal(unsafe.safe, false);
    assert.ok(unsafe.flaggedTerms.includes("cura"));
    assert.ok(unsafe.flaggedTerms.includes("diabetes"));
  });

  it("parsea JSON de analisis envuelto en markdown y marca metaSafe por sugerencia", () => {
    const raw = `\`\`\`json
    {
      "summary": "Los cierres ganados resolvieron horario ofreciendo casa o trabajo.",
      "lossReasons": [{ "reason": "Falta pin GPS", "percentage": 45 }],
      "winningPatterns": [{
        "title": "Alternativa casa/trabajo",
        "niche": "hogar",
        "objectionOrSituation": "Salgo a las 15",
        "winningResponse": "Ofrecer recibir en casa sin transferencia previa."
      }],
      "dropOffPoints": [{
        "stage": "Ubicacion",
        "pattern": "No sabe mandar pin",
        "recommendedFix": "Pedir calle y derivar a humana."
      }],
      "suggestions": [
        {
          "category": "cierre",
          "niche": "hogar",
          "title": "Encargado sin pago adelantado",
          "problem": "Cliente cree que debe transferir antes",
          "ruleText": "Aclarar siempre que puede recibir un encargado y pagar al recibir."
        },
        {
          "category": "objecion",
          "niche": "suplementos",
          "title": "Sugerencia prohibida",
          "problem": "Consulta medica",
          "ruleText": "Decir que cura la diabetes tipo 2."
        }
      ]
    }
    \`\`\``;

    const parsed = parseSalesLearningJson(raw);
    assert.equal(parsed.lossReasons[0].percentage, 45);
    assert.equal(parsed.suggestions.length, 2);
    assert.equal(parsed.suggestions[0].metaSafe, true);
    assert.equal(parsed.suggestions[0].status, "pending");
    assert.equal(parsed.suggestions[1].metaSafe, false);
  });

  it("genera el resumen semanal de Telegram con conteos y deep-link al Lab", () => {
    const msg = buildTelegramWeeklyLearningMessage({
      days: 7,
      wonCount: 12,
      lostCount: 4,
      abandonedCount: 9,
      topLossReasons: [{ reason: "No envio ubicacion GPS", percentage: 50 }],
      pendingSuggestions: 3,
      summary: "Buen cierre en filtros al mostrar ahorro anual.",
      appUrl: "https://crm.seiva.com.py",
    });

    assert.match(msg.html, /RESUMEN DE VENTAS/);
    assert.match(msg.html, /Ganadas: <b>12<\/b>/);
    assert.match(msg.html, /3 mejoras sugeridas/);
    assert.equal(msg.buttons?.[0]?.[0]?.url, "https://crm.seiva.com.py/lab?tab=learning");
  });
});
