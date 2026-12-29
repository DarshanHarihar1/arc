import { describe, it, expect, vi, beforeEach } from "vitest";

// In-memory stand-ins for the Dexie tables and the Supabase client, so the
// pull logic can be exercised without IndexedDB or a network.
const state = vi.hoisted(() => ({
  local: new Map<string, Map<string, Record<string, unknown>>>(),
  server: new Map<string, { data: unknown; error: unknown; status: number; count?: number | null }>(),
}));

vi.mock("@/db/db", () => ({
  db: {
    table(name: string) {
      if (!state.local.has(name)) state.local.set(name, new Map());
      const rows = state.local.get(name)!;
      return {
        get: async (id: string) => rows.get(id),
        put: async (row: Record<string, unknown> & { id: string }) => {
          rows.set(row.id, row);
        },
        delete: async (id: string) => {
          rows.delete(id);
        },
        toArray: async () => [...rows.values()],
      };
    },
    transaction: async (_mode: string, _table: unknown, fn: () => Promise<void>) => fn(),
  },
}));

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from(table: string) {
      return {
        select: async () => {
          const res = state.server.get(table) ?? { data: [], error: null, status: 200 };
          return { count: Array.isArray(res.data) ? res.data.length : null, ...res };
        },
      };
    },
    auth: { refreshSession: async () => ({}) },
  },
}));

import { pullAll } from "./pull";

function seed(table: string, rows: Array<Record<string, unknown> & { id: string }>) {
  state.local.set(table, new Map(rows.map((r) => [r.id, r])));
}
function ids(table: string) {
  return [...(state.local.get(table)?.keys() ?? [])].sort();
}

beforeEach(() => {
  state.local.clear();
  state.server.clear();
  // Node's navigator has no onLine; pullAll treats that as offline.
  vi.stubGlobal("navigator", { onLine: true });
});

describe("pullAll", () => {
  it("deletes non-dirty local rows missing from the server, keeps dirty ones", async () => {
    seed("food_logs", [
      { id: "kept", _dirty: 0 },
      { id: "deleted-elsewhere", _dirty: 0 },
      { id: "unsynced-edit", _dirty: 1 },
    ]);
    state.server.set("food_logs", {
      data: [{ id: "kept", title: "from server" }],
      error: null,
      status: 200,
    });

    await pullAll();

    expect(ids("food_logs")).toEqual(["kept", "unsynced-edit"]);
    expect(state.local.get("food_logs")!.get("kept")).toMatchObject({
      title: "from server",
      _dirty: 0,
    });
  });

  it("clears non-dirty local rows when the server table is empty", async () => {
    seed("food_logs", [
      { id: "gone", _dirty: 0 },
      { id: "unsynced", _dirty: 1 },
    ]);
    // food_logs (and every other table) returns no rows.
    await pullAll();

    expect(ids("food_logs")).toEqual(["unsynced"]);
  });

  it("does not delete anything when the pull for a table fails", async () => {
    seed("food_logs", [{ id: "still-here", _dirty: 0 }]);
    state.server.set("food_logs", {
      data: null,
      error: { code: "500" },
      status: 500,
    });

    await pullAll();

    expect(ids("food_logs")).toEqual(["still-here"]);
  });

  it("does not delete when the response is truncated (count exceeds rows)", async () => {
    seed("food_logs", [
      { id: "a", _dirty: 0 },
      { id: "b", _dirty: 0 },
    ]);
    state.server.set("food_logs", {
      data: [{ id: "a" }],
      error: null,
      status: 200,
      count: 2,
    });

    await pullAll();

    expect(ids("food_logs")).toEqual(["a", "b"]);
  });

  it("does not clobber a dirty local row that also exists on the server", async () => {
    seed("food_logs", [{ id: "a", title: "local edit", _dirty: 1 }]);
    state.server.set("food_logs", {
      data: [{ id: "a", title: "server copy" }],
      error: null,
      status: 200,
    });

    await pullAll();

    expect(state.local.get("food_logs")!.get("a")).toMatchObject({
      title: "local edit",
      _dirty: 1,
    });
  });
});
