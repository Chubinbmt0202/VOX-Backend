const assert = require("node:assert/strict");
const { test } = require("node:test");
const { isTokenVersionValid } = require("../src/shared/middleware/authenticate");

test("token version accepts current and legacy tokens until a logout", () => {
  assert.equal(isTokenVersionValid(0, 0), true);
  assert.equal(isTokenVersionValid(undefined, 0), true);
  assert.equal(isTokenVersionValid(0, 1), false);
});

test("token version rejects invalid claims", () => {
  assert.equal(isTokenVersionValid("1", 1), false);
  assert.equal(isTokenVersionValid(-1, 0), false);
});
