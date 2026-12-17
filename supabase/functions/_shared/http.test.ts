import { assertEquals } from "https://deno.land/std@0.177.0/testing/asserts.ts";
import { isUuid } from "./http.ts";

Deno.test("isUuid accepts canonical UUIDs in any case", () => {
  assertEquals(isUuid("3f2b6c1e-8a4d-4b7e-9c1f-2d5e8a7b6c4d"), true);
  assertEquals(isUuid("3F2B6C1E-8A4D-4B7E-9C1F-2D5E8A7B6C4D"), true);
});

Deno.test("isUuid rejects malformed codes that Postgres would reject (22P02)", () => {
  for (const bad of ["", "abc", "123", "3f2b6c1e8a4d4b7e9c1f2d5e8a7b6c4d", "3f2b6c1e-8a4d-4b7e-9c1f-2d5e8a7b6c4", "' or 1=1 --"]) {
    assertEquals(isUuid(bad), false, bad);
  }
  assertEquals(isUuid(undefined), false);
  assertEquals(isUuid(42), false);
  assertEquals(isUuid({}), false);
});
