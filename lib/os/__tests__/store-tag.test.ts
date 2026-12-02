import { test } from "node:test";
import assert from "node:assert/strict";
import { tag, storeFromNumber } from "../store-tag.ts";

test("PartSource numbers are not labelled NAPA when no store is known", () => {
  assert.equal(tag("CCH10246", {}, "NAPA"), "PartSource CCH10246");
  assert.equal(tag("1175353", {}, "NAPA"), "PartSource 1175353");
});
test("a store we know still wins over the shape of the number", () => {
  assert.equal(tag("CCH10246", { CCH10246: "NAPA" }, "NAPA"), "NAPA CCH10246");
});
test("NAPA-style numbers keep the NAPA fallback", () => {
  assert.equal(tag("27356", {}, "NAPA"), "NAPA 27356");
  assert.equal(storeFromNumber("2100164"), null);
});
