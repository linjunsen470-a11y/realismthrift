// Run from nextjs with Node 24: node tests/wholesale-intake.mjs
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";

registerHooks({
  resolve(specifier, context, next) {
    return next(specifier === "./intake" ? "./intake.ts" : specifier, context);
  },
});
const { validateInquiryPayload: validate } = await import("../lib/inquiries/validation.ts");
const { clothes, bags, shoes, mixed, bales, boxes, containers, markets } =
  await import("../lib/inquiries/intake.ts");
const standard = {
  submissionId: crypto.randomUUID(), name: "Example", country: "Chile",
  whatsapp: "+1 (202) 555-0123", email: "buyer@example.invalid",
  business: "Distributor", product: clothes, quantity: "20–49",
};
function check(extra, grade) {
  const { data, error } = validate({ ...standard, ...extra });
  assert.equal(error, undefined);
  assert.ok(data.message.startsWith("[Initial review " + grade + "]"));
  return data;
}
bales.forEach((quantity, i) => {
  assert.equal(check({ quantity }, ["D", "D", "C", "B", "A", "A+", "S"][i]).quantity, quantity + " bales");
});
boxes.forEach((quantity, i) => {
  check({ product: bags, quantity, market: markets[0] }, ["B", "A", "A", "A+", "S", "S+"][i]);
  check({ product: bags, quantity, market: markets[1] }, ["D", "C", "B", "B", "A", "S"][i]);
});
check({ product: shoes, quantity: "1–99" }, "Manual review");
check({ product: mixed, quantity: "Custom mix" }, "Manual review");
check({ quantity: containers[0] }, "S+");
check({ business: "Personal buyer", quantity: containers[0] }, "Retail review");
check({ grade: "S+", market: markets[0], whatsapp: "0044 7700 900123" }, "B");
for (const extra of [
  { country: "" }, { product: "" }, { quantity: "" }, { business: "" },
  { whatsapp: "x" }, { whatsapp: "1234" }, { quantity: "1–2" },
  { product: bags }, { website: "spam" }, { business: "Fake" },
]) assert.ok(validate({ ...standard, ...extra }).error);
const json = path => JSON.parse(readFileSync("lib/i18n/" + path + ".json", "utf8"));
for (const lang of ["es", "fr", "ar", "vi", "id"]) {
  const dict = json("messages/" + lang);
  assert.deepEqual(Object.keys(dict).sort(), json("source-keys").sort());
  for (const key of json("client-keys").form) assert.ok(dict[key], key);
}
console.log("Wholesale intake and language checks passed");
