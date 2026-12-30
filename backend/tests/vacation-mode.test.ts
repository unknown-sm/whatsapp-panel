import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildVacationPromptNotice,
  expandVacationHolidayDates,
  formatParaguayDeliveryClock,
  getParaguayHumanAttentionStatus,
  DEFAULT_HANDOFF_POLICY,
} from "../src/services/ai.service";
import {
  getDispatchWindowStatus,
  shouldTriggerScheduledDispatch,
} from "../src/services/dispatch.service";
import { computeNextDeliveryDate } from "../src/services/pipeline.service";

describe("Modo Cerrado / Vacaciones / Feriado", () => {
  const newYearPolicy = {
    ...DEFAULT_HANDOFF_POLICY,
    vacationEnabled: true,
    vacationStartDate: "2026-12-31",
    vacationReturnDate: "2027-01-02",
    vacationReason: "feriado de Año Nuevo",
  };

  it("expande fechas cerradas desde inicio hasta el dia previo al regreso", () => {
    assert.deepEqual(expandVacationHolidayDates(newYearPolicy), [
      "2026-12-31",
      "2027-01-01",
    ]);
    assert.deepEqual(
      expandVacationHolidayDates({ ...newYearPolicy, vacationEnabled: false }),
      [],
    );
  });

  it("agenda entregas y atencion humana para el sabado 02/01 tras el corte del 30/12", () => {
    const holidays = expandVacationHolidayDates(newYearPolicy);
    const clockText = formatParaguayDeliveryClock(new Date("2026-12-30T19:30:00Z"), {
      extraHolidays: holidays,
    });
    assert.match(clockText, /sábado 02\/01 por la tarde/i);
    assert.doesNotMatch(clockText, /mañana por la tarde/i);

    const attention = getParaguayHumanAttentionStatus(new Date("2026-12-31T13:00:00Z"), {
      extraHolidays: holidays,
    });
    assert.equal(attention.isOpen, false);
    assert.match(attention.handoffPhrase, /02\/01/);
    assert.match(attention.handoffPhrase, /08:00/);

    const nextDate = computeNextDeliveryDate(false, new Date("2026-12-30T19:30:00Z"), holidays);
    assert.equal(nextDate.toISOString().slice(0, 10), "2027-01-02");
  });

  it("bloquea planilla y despacho en dias cerrados y genera aviso para el bot sin MotoBolt", () => {
    const holidays = expandVacationHolidayDates(newYearPolicy);
    const win = getDispatchWindowStatus(
      {
        cutoffTime: "13:00",
        autoTransitMinutes: 0,
        includeDays: [1, 2, 3, 4, 5, 6],
        closedDate: null,
        closedAt: null,
      },
      new Date("2026-12-31T13:00:00Z"),
      holidays,
    );
    assert.equal(win.isWorkingDay, false);
    assert.equal(win.isOpenForToday, false);
    assert.equal(
      shouldTriggerScheduledDispatch(
        {
          enabled: true,
          sendTime: "13:05",
          includeDays: [1, 2, 3, 4, 5, 6],
          lastSentDate: null,
        },
        new Date("2026-12-31T16:10:00Z"),
        holidays,
      ),
      false,
    );

    const notice = buildVacationPromptNotice(newYearPolicy, new Date("2026-12-30T19:30:00Z"));
    assert.match(notice, /sábado 02\/01/i);
    assert.match(notice, /MotoBolt/i);
    assert.match(notice, /PROHIBIDO/i);
  });
});
