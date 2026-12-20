import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { selectFollowUpRuleForWindow } from "../src/services/followup.service";
import { computeSalesInsights } from "../src/services/analytics.service";

describe("selectFollowUpRuleForWindow (72h CTWA vs 24h orgánico)", () => {
  const rules = [
    { id: "r-24", delayHours: 3, maxAttempts: 2, windowScope: "window_24h" },
    { id: "r-72", delayHours: 12, maxAttempts: 3, windowScope: "fep_72h" },
    { id: "r-all", delayHours: 6, maxAttempts: 2, windowScope: "all" },
  ];

  it("prioriza reglas fep_72h para clientes de anuncios CTWA (72h)", () => {
    const picked = selectFollowUpRuleForWindow(rules, {}, true);
    assert.equal(picked?.id, "r-72");
  });

  it("prioriza reglas window_24h para clientes orgánicos (24h)", () => {
    const picked = selectFollowUpRuleForWindow(rules, {}, false);
    assert.equal(picked?.id, "r-24");
  });

  it("usa la regla general (all) como respaldo cuando se agotan los intentos de la específica", () => {
    const picked = selectFollowUpRuleForWindow(rules, { "r-72": 3 }, true);
    assert.equal(picked?.id, "r-all");
  });

  it("no aplica una regla exclusiva de 24h a un cliente de 72h si no hay regla general", () => {
    const only24 = [{ id: "r-24", delayHours: 3, maxAttempts: 2, windowScope: "window_24h" }];
    assert.equal(selectFollowUpRuleForWindow(only24, {}, true), undefined);
  });
});

describe("computeSalesInsights (Bot vs Humano, Follow-up y 72h vs 24h)", () => {
  it("atribuye correctamente ventas 100% Bot, Humano asistido y recuperadas por seguimiento", () => {
    const t0 = new Date("2026-12-10T14:00:00Z");
    const tFollowUp = new Date("2026-12-10T20:00:00Z");
    const tClosed = new Date("2026-12-11T15:00:00Z");

    const result = computeSalesInsights({
      days: 30,
      conversations: [
        {
          id: "conv-bot",
          contactId: "c1",
          status: "active",
          humanTakeover: false,
          createdAt: t0,
          contextVars: { activePromo: { name: "Promo Purificador" } },
          messageCount: 6,
          isAd72h: true,
          hasConfirmedTag: true,
          followUps: [{ attemptNumber: 1, sentAt: tFollowUp, replied: true, status: "sent" }],
        },
        {
          id: "conv-human",
          contactId: "c2",
          status: "active",
          humanTakeover: true,
          assignedAgentId: "agent-1",
          createdAt: t0,
          contextVars: { activePromo: { name: "Promo Berberina" } },
          messageCount: 10,
          isAd72h: false,
          hasConfirmedTag: true,
          followUps: [],
        },
        {
          id: "conv-optout",
          contactId: "c3",
          status: "active",
          humanTakeover: false,
          createdAt: t0,
          contextVars: { optedOutFollowUp: true },
          messageCount: 3,
          isAd72h: true,
          hasConfirmedTag: false,
          followUps: [{ attemptNumber: 1, sentAt: tFollowUp, replied: false, status: "sent" }],
        },
      ],
      deals: [
        { contactId: "c1", status: "WON", value: 250000, updatedAt: tClosed },
        { contactId: "c2", status: "WON", value: 180000, updatedAt: tClosed },
      ],
    });

    assert.equal(result.botVsHuman.totalOrders, 2);
    assert.equal(result.botVsHuman.botOnly.orders, 1);
    assert.equal(result.botVsHuman.botOnly.revenue, 250000);
    assert.equal(result.botVsHuman.humanAssisted.orders, 1);
    assert.equal(result.botVsHuman.humanAssisted.revenue, 180000);

    assert.equal(result.followUpImpact.totalSent, 2);
    assert.equal(result.followUpImpact.totalReplied, 1);
    assert.equal(result.followUpImpact.replyRatePct, 50);
    assert.equal(result.followUpImpact.recoveredOrders, 1);
    assert.equal(result.followUpImpact.recoveredRevenue, 250000);

    const ad72 = result.windowComparison.find((w) => w.key === "fep_72h");
    const org24 = result.windowComparison.find((w) => w.key === "window_24h");
    assert.equal(ad72?.conversations, 2);
    assert.equal(ad72?.orders, 1);
    assert.equal(org24?.conversations, 1);
    assert.equal(org24?.orders, 1);

    assert.equal(result.operationalHealth.farewellOptOutCount, 1);
    assert.equal(result.operationalHealth.topPromos[0]?.name, "Promo Purificador");
  });
});
