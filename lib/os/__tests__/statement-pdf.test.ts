import { test } from "node:test";
import assert from "node:assert/strict";
import { parseStatement, type Row } from "../statement-pdf.ts";

const row = (y: number, cells: [number, string][]): Row => ({ page: 1, y, items: cells.map(([x, str]) => ({ x, str })) });

test("chequing: withdrawals, deposits and the balance column", () => {
  const rows = [
    row(700, [[40, "Date"], [90, "Description"], [330, "Amounts deducted ($)"], [430, "Amounts added ($)"], [520, "Balance ($)"]]),
    row(685, [[40, "Oct 01"], [90, "Opening balance"], [550, "1,200.00"]]),
    row(670, [[40, "Oct 03"], [90, "Debit Card Purchase, NAPA"], [370, "45.67"], [550, "1,154.33"]]),
    row(655, [[40, "Oct 05"], [90, "INTERAC e-Transfer From: JOHN"], [470, "110.00"], [550, "1,264.33"]]),
  ];
  const r = parseStatement(rows, "BMO Everyday Banking period ending October 31, 2026");
  assert.deepEqual(r.lines.map((l) => [l.date, l.amount]), [["2026-10-03", -45.67], ["2026-10-05", 110]]);
});

test("credit card: two dates, CR is a payment, December on a January statement is last year", () => {
  const rows = [
    row(700, [[40, "Trans date"], [100, "Post date"], [160, "Description"], [500, "Amount ($)"]]),
    row(685, [[40, "Dec 28"], [100, "Dec 29"], [160, "COSTCO WHOLESALE"], [540, "212.45"]]),
    row(670, [[40, "Jan 02"], [100, "Jan 03"], [160, "PAYMENT THANK YOU"], [540, "500.00 CR"]]),
  ];
  const r = parseStatement(rows, "CIBC Mastercard Statement period Dec 24, 2026 to Jan 23, 2027 credit limit");
  assert.equal(r.isCreditCard, true);
  assert.deepEqual(r.lines, [
    { date: "2026-12-28", amount: -212.45, description: "COSTCO WHOLESALE" },
    { date: "2027-01-02", amount: 500, description: "PAYMENT THANK YOU" },
  ]);
});

test("BMO business chequing: the amount is the debit or credit column, never the balance", () => {
  const rows = [
    row(700, [[40, "Date"], [150, "Description"], [560, "Amounts"], [600, "debited"], [700, "Amounts"], [740, "credited"], [900, "Balance ($)"]]),
    row(685, [[40, "Oct 31"], [150, "Opening balance"], [900, "2,037.83"]]),
    row(670, [[40, "Nov 02"], [150, "INTERAC e-Transfer Sent"], [600, "397.93"], [900, "1,639.90"]]),
    row(655, [[40, "Nov 02"], [150, "INTERAC e-Transfer Received"], [740, "125.40"], [900, "1,765.30"]]),
    row(640, [[40, "Nov 02"], [150, "Debit Card Purchase, GOOGLE ADS"], [600, "663.81"], [900, "1,131.25"]]),
  ];
  const r = parseStatement(rows, "Business Banking statement For the period ending November 30, 2026 BMO Business Banking Essential Plan");
  assert.deepEqual(r.lines.map((l) => [l.description, l.amount]), [
    ["INTERAC e-Transfer Sent", -397.93],
    ["INTERAC e-Transfer Received", 125.4],
    ["Debit Card Purchase, GOOGLE ADS", -663.81],
  ]);
});

test("BMO November layout: headings on their own lines, amounts by right edge, a 0.01 deposit, no footer text, 2026 not 2027", () => {
  const r2 = (y: number, cells: { x: number; str: string; w: number }[]): Row => ({ page: 1, y, items: cells });
  const rows = [
    r2(349, [{ x: 309, str: "Amounts debited", w: 62 }, { x: 395, str: "Amounts credited", w: 63 }]),
    r2(340, [{ x: 62, str: "Date", w: 20 }, { x: 102, str: "Description", w: 60 }, { x: 292, str: "from your account ($)", w: 78 }, { x: 390, str: "to your account ($)", w: 68 }, { x: 493, str: "Balance ($)", w: 41 }]),
    r2(256, [{ x: 62, str: "Oct 31", w: 21 }, { x: 102, str: "Opening balance", w: 70 }, { x: 504, str: "2,037.83", w: 29 }]),
    r2(242, [{ x: 62, str: "Nov 02", w: 23 }, { x: 102, str: "INTERAC e-Transfer Sent", w: 110 }, { x: 348, str: "397.93", w: 22 }, { x: 506, str: "1,639.90", w: 28 }]),
    r2(228, [{ x: 62, str: "Nov 02", w: 23 }, { x: 102, str: "INTERAC e-Transfer Received", w: 120 }, { x: 436, str: "125.40", w: 22 }, { x: 506, str: "1,765.30", w: 28 }]),
    r2(214, [{ x: 62, str: "Nov 05", w: 23 }, { x: 102, str: "Direct Deposit, ELAVON MRCH SVC MSP/DIV", w: 200 }, { x: 452, str: "0.01", w: 14 }, { x: 506, str: "1,417.30", w: 28 }]),
    r2(200, [{ x: 62, str: "Nov 30", w: 23 }, { x: 102, str: "Closing totals", w: 60 }, { x: 348, str: "8,551.03", w: 30 }, { x: 436, str: "6,886.95", w: 30 }]),
    r2(186, [{ x: 40, str: "Continued", w: 50 }, { x: 40, str: "Page 2 of 3", w: 50 }]),
  ];
  const full = "Business Banking statement For the period ending November 30, 2026 BMO Business Banking Essential Plan We're making changes effective February 1, 2027";
  const r = parseStatement(rows, full);
  assert.deepEqual(r.lines.map((l) => [l.date, l.amount, l.description]), [
    ["2026-11-02", -397.93, "INTERAC e-Transfer Sent"],
    ["2026-11-02", 125.4, "INTERAC e-Transfer Received"],
    ["2026-11-05", 0.01, "Direct Deposit, ELAVON MRCH SVC MSP/DIV"],
  ]);
});
