import { test } from "node:test";
import assert from "node:assert/strict";
import { oilKeyFor } from "../pricing-engine.ts";

test("a BMW needs its LL-04 Euro oil, not the VW/MB one", () => {
  assert.equal(oilKeyFor("BMW", "0W-30", "LL-04"), "Euro 5W-30");
  assert.equal(oilKeyFor("BMW", "Euro 0W-30", null), "Euro 5W-30");
});
test("VW and Mercedes keep the 0W-30 Euro oil", () => {
  assert.equal(oilKeyFor("Volkswagen", "0W-30", "VW 504"), "Euro 0W-30");
  assert.equal(oilKeyFor("Mercedes-Benz", "5W-30", "MB 229.51"), "Euro 0W-30");
});
test("non-euro cars keep their grade", () => {
  assert.equal(oilKeyFor("Toyota", "0W-20", null), "0W-20");
  assert.equal(oilKeyFor("Ford", "5W-20", null), "5W-20");
});
