import { describe, expect, it } from "vitest";
import {
  applyEdits,
  inventory,
  type McpTool,
  StrapiContentError,
  type StrapiMcp,
  setAt,
  writable,
} from "./strapi-content.ts";

type Doc = Record<string, unknown>;
const clone = <T>(v: T): T => structuredClone(v);

const FILES: Record<number, Doc> = {
  78: {
    id: 78,
    documentId: "f78",
    name: "cover.jpg",
    url: "/uploads/cover.jpg",
    mime: "image/jpeg",
  },
  42: {
    id: 42,
    documentId: "f42",
    name: "banner.png",
    url: "/uploads/banner.png",
    mime: "image/png",
  },
};

/**
 * Production's Strapi as its MCP behaves: a write replaces the whole draft (a field left out is
 * gone), files go in as ids and come out as objects, status says whether the draft differs from
 * what is published. `lossy` makes writes drop one field, like a broken write would.
 */
function fakeStrapi(opts: { lossy?: string } = {}) {
  const page: Doc = {
    id: 17,
    documentId: "home",
    slug: "homepage",
    locale: "en",
    seo: { id: 25, metaTitle: "Home", metaImage: FILES[78], keywords: null },
    dynamic_zone: [
      {
        id: 5,
        __component: "dynamic-zone.hero",
        heading: "Launch",
        CTAs: [
          { id: 49, text: "Get Started", URL: "/sign-up" },
          { id: 50, text: "Know more", URL: "#features" },
        ],
      },
      {
        id: 9,
        __component: "dynamic-zone.brands",
        heading: "Brands",
        logos: [{ documentId: "l1" }, { documentId: "l2" }],
      },
    ],
  };
  const global: Doc = { id: 3, documentId: "g", locale: "en", add_to_cart: "Add to cart" };
  const store: Record<string, { draft: Doc; published: Doc }> = {
    "page/home/en": { draft: clone(page), published: clone(page) },
    "global//en": { draft: clone(global), published: clone(global) },
  };
  const calls: string[] = [];
  const key = (type: string, args: Record<string, unknown>) =>
    `${type}/${(args.documentId as string) ?? ""}/${args.locale}`;
  const status = (e: { draft: Doc; published: Doc }) =>
    JSON.stringify(e.draft) === JSON.stringify(e.published) ? "published" : "modified";
  const hydrate = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(hydrate);
    if (v && typeof v === "object") {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, hydrate(x)]));
    }
    return v;
  };
  const tool = (name: string, props: string[]): McpTool => ({
    name,
    inputSchema: { properties: Object.fromEntries(props.map((p) => [p, {}])) },
  });
  const mcp: StrapiMcp = {
    async tools() {
      return [
        tool("get_page", ["documentId", "locale", "status"]),
        tool("update_page", ["documentId", "data", "locale"]),
        tool("publish_page", ["documentId", "locale"]),
        tool("discard_page_draft", ["documentId", "locale"]),
        tool("get_global", ["locale", "status"]),
        tool("write_global", ["data", "locale"]),
        tool("publish_global", ["locale"]),
        tool("discard_global_draft", ["locale"]),
      ];
    },
    async call(name, args) {
      calls.push(name);
      const [, verb, type] = /^(get|update|write|publish|discard)_([a-z]+)/.exec(name) ?? [];
      const entry = store[key(type as string, args)];
      if (!entry) throw new Error(`${name}: not found`);
      if (verb === "get") {
        const doc = args.status === "published" ? entry.published : entry.draft;
        return { data: { ...clone(doc), status: status(entry) } };
      }
      if (verb === "update" || verb === "write") {
        const data = clone(args.data as Doc);
        if (opts.lossy) setAt(data as never, opts.lossy, []);
        const files = (v: unknown): unknown =>
          typeof v === "number" && FILES[v]
            ? FILES[v]
            : Array.isArray(v)
              ? v.map(files)
              : v && typeof v === "object"
                ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, files(x)]))
                : v;
        const doc = files(data) as Doc;
        const sys = Object.fromEntries(
          ["id", "documentId", "locale"].map((k) => [k, entry.draft[k]]),
        );
        // a field the write leaves out is gone, like Strapi's own write
        entry.draft = { ...sys, ...(hydrate(doc) as Doc) };
        return { data: entry.draft };
      }
      if (verb === "publish") entry.published = clone(entry.draft);
      if (verb === "discard") entry.draft = clone(entry.published);
      return { data: {} };
    },
  };
  return { mcp, store, calls };
}

const cta = (value: string) => [
  { type: "page", document_id: "home", locale: "en", path: "dynamic_zone.0.CTAs.1.text", value },
];

describe("writable", () => {
  it("drops what a write refuses and keeps relations and files by reference", () => {
    const out = writable({
      id: 1,
      documentId: "d",
      status: "published",
      title: "T",
      empty: null,
      seo: { id: 2, metaImage: FILES[78] as never, keywords: null },
      zone: [{ id: 3, __component: "c", logos: [{ documentId: "l1", locale: "en", name: "x" }] }],
    });
    expect(out).toEqual({
      title: "T",
      seo: { metaImage: 78 },
      zone: [{ __component: "c", logos: [{ documentId: "l1", locale: "en" }] }],
    });
  });
});

describe("inventory", () => {
  it("lists every relation and file by its path", () => {
    const { store } = fakeStrapi();
    const found = inventory(store["page/home/en"]?.draft as never);
    expect(Object.fromEntries(found)).toEqual({
      "seo.metaImage": "file:78",
      "dynamic_zone.1.logos": "l1,l2",
    });
  });
});

describe("applyEdits", () => {
  it("changes the field, keeps every relation and file, and publishes", async () => {
    const { mcp, store, calls } = fakeStrapi();
    const done = await applyEdits(mcp, cta("Learn more"));
    expect(done).toEqual([
      { type: "page", document_id: "home", locale: "en", paths: ["dynamic_zone.0.CTAs.1.text"] },
    ]);
    const live = store["page/home/en"]?.published as never;
    expect(Object.fromEntries(inventory(live))).toEqual({
      "seo.metaImage": "file:78",
      "dynamic_zone.1.logos": "l1,l2",
    });
    expect(JSON.stringify(live)).toContain("Learn more");
    expect(calls).toEqual(["get_page", "update_page", "get_page", "publish_page", "get_page"]);
  });

  it("sets an image by its file id", async () => {
    const { mcp, store } = fakeStrapi();
    await applyEdits(mcp, [
      { type: "page", document_id: "home", locale: "en", path: "seo.metaImage", value: 42 },
    ]);
    expect((store["page/home/en"]?.published.seo as Doc).metaImage).toMatchObject({ id: 42 });
  });

  it("edits a single type with its write tool and no documentId", async () => {
    const { mcp, store, calls } = fakeStrapi();
    await applyEdits(mcp, [{ type: "global", locale: "en", path: "add_to_cart", value: "Buy" }]);
    expect(store["global//en"]?.published.add_to_cart).toBe("Buy");
    expect(calls).toContain("write_global");
  });

  it("discards the draft and fails when the write loses a relation", async () => {
    const { mcp, store, calls } = fakeStrapi({ lossy: "dynamic_zone.1.logos" });
    const before = clone(store["page/home/en"]?.published);
    await expect(applyEdits(mcp, cta("Learn more"))).rejects.toThrow(/dynamic_zone\.1\.logos/);
    expect(calls).toContain("discard_page_draft");
    expect(calls).not.toContain("publish_page");
    expect(store["page/home/en"]?.published).toEqual(before);
    expect(store["page/home/en"]?.draft).toEqual(before);
  });

  it("refuses an entry with unpublished changes of its own", async () => {
    const { mcp, store, calls } = fakeStrapi();
    (store["page/home/en"]?.draft as Doc).slug = "half-done";
    await expect(applyEdits(mcp, cta("Learn more"))).rejects.toThrow(/unpublished changes/);
    expect(calls).toEqual(["get_page"]);
  });

  it("refuses a field the entry does not have", async () => {
    const { mcp, calls } = fakeStrapi();
    await expect(
      applyEdits(mcp, [
        {
          type: "page",
          document_id: "home",
          locale: "en",
          path: "dynamic_zone.0.nope",
          value: "x",
        },
      ]),
    ).rejects.toThrow(StrapiContentError);
    await expect(
      applyEdits(mcp, [
        {
          type: "page",
          document_id: "home",
          locale: "en",
          path: "dynamic_zone.0.CTAs.5.text",
          value: "x",
        },
      ]),
    ).rejects.toThrow(/no item 5/);
    expect(calls).not.toContain("update_page");
  });
});
