import { isUuid } from "./http.ts";

Deno.test("isUuid accepts canonical UUIDs in any case", () => {
  const id = "3f2b6c1e-8a4d-4b7e-9c1f-2d5e8a7b6c4d";
  for (const value of [id, id.toUpperCase()]) {
    if (!isUuid(value)) throw new Error(`Expected canonical UUID: ${value}`);
  }
});

Deno.test("isUuid rejects noncanonical strings and non-string inputs", () => {
  for (
    const value of [
      "",
      "abc",
      "123",
      "3f2b6c1e8a4d4b7e9c1f2d5e8a7b6c4d",
      "3f2b6c1e-8a4d-4b7e-9c1f-2d5e8a7b6c4",
      "' or 1=1 --",
      undefined,
      null,
      42,
      {},
      [],
    ]
  ) {
    if (isUuid(value)) throw new Error(`Unexpected UUID: ${value}`);
  }
});
