import { beforeEach, describe, expect, test } from "bun:test";
import {
  clearModelStoreForTest,
  getModelCatalog,
  getReplyModel,
  normalizeResponseId,
  parseModelsFromResponse,
  recordModelCapture,
  resolveModelLabel,
} from "./parseModelInfo";
import { extractPickerModelName, responseIdOfElement } from "./index";

beforeEach(() => {
  clearModelStoreForTest();
});

describe("normalizeResponseId", () => {
  test("extracts canonical r_<hex> from DOM IDs and raw hex", () => {
    expect(normalizeResponseId("r_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("message-content-id-r_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("model-response-message-contentr_eb13b992a05c9c6f")).toBe("r_eb13b992a05c9c6f");
    expect(normalizeResponseId("user-query-content-0")).toBeNull();
    expect(normalizeResponseId("")).toBeNull();
  });
});

describe("parseModelsFromResponse", () => {
  test("parses hNvQHb batchexecute turn model display name, slug, and hex ID", () => {
    const resp = new Array(32).fill(null);
    resp[14] = "e6fa609c3fa255c0";
    resp[17] = "e6fa609c3fa255c0";
    resp[21] = "4 Neon";
    resp[31] = "gemini-4-neon";

    const turn = [
      ["c_37bde2ba5e2d90a0", "r_eb13b992a05c9c6f"],
      null,
      [["prompt"], 2, null, 1, "e6fa609c3fa255c0", null, 40],
      resp,
    ];
    const inner = JSON.stringify([[turn]]);
    const body = `)]}'\n\n1234\n${JSON.stringify([["wrb.fr", "hNvQHb", inner, null, null, null, "generic"]])}\n`;

    const res = parseModelsFromResponse(
      "https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute?rpcids=hNvQHb",
      body,
    );
    expect(res.replies).toEqual([
      {
        responseId: "r_eb13b992a05c9c6f",
        modelName: "4 Neon",
        modelSlug: "gemini-4-neon",
        modelId: "e6fa609c3fa255c0",
      },
    ]);
    expect(res.catalog).toEqual([]);
  });

  test("parses otAQ7b model catalog hexId -> displayName pairs", () => {
    const payload = new Array(16).fill(null);
    payload[15] = [
      ["auto", "Auto"],
      ["56fdd199312815e2", "4 Hydrogen", "4 Hydrogen"],
      ["e6fa609c3fa255c0", "Neon", "4 Neon"],
      ["95a4c0abcba24364", "Carbon", "4 Carbon"],
    ];
    const body = `)]}'\n\n999\n${JSON.stringify([["wrb.fr", "otAQ7b", JSON.stringify(payload), null, null, null, "generic"]])}\n`;

    const res = parseModelsFromResponse(
      "https://gemini.google.com/u/1/_/BardChatUi/data/batchexecute?rpcids=otAQ7b",
      body,
    );
    expect(res.catalog).toEqual([
      ["56fdd199312815e2", "4 Hydrogen"],
      ["e6fa609c3fa255c0", "4 Neon"],
      ["95a4c0abcba24364", "4 Carbon"],
    ]);
  });

  test("resolves labels across name, used, and slug formats with catalog fallback", () => {
    recordModelCapture({
      catalog: [["56fdd199312815e2", "4 Hydrogen"]],
      replies: [
        { responseId: "r_1111111111111111", modelName: "4 Neon", modelSlug: "gemini-4-neon" },
        { responseId: "r_2222222222222222", modelId: "56fdd199312815e2" },
      ],
    });

    const cat = getModelCatalog();
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "name")).toBe("4 Neon");
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "used")).toBe("Used 4 Neon model");
    expect(resolveModelLabel(getReplyModel("r_1111111111111111"), cat, "slug")).toBe("gemini-4-neon");
    expect(resolveModelLabel(getReplyModel("2222222222222222"), cat, "used")).toBe("Used 4 Hydrogen model");
  });

  test("server-confirmed model overrides inferred picker fallback, never vice versa", () => {
    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "Neon", inferred: true }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("Neon");
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.inferred).toBe(true);

    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "4 Neon", modelSlug: "gemini-4-neon" }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("4 Neon");
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.inferred).toBe(false);

    // Later inferred update must not overwrite confirmed truth
    recordModelCapture({
      catalog: [],
      replies: [{ responseId: "r_aaaaaaaaaaaaaaaa", modelName: "Wrong Picker", inferred: true }],
    });
    expect(getReplyModel("r_aaaaaaaaaaaaaaaa")?.modelName).toBe("4 Neon");
  });

  test("extractPickerModelName strips Material Symbols ligatures and aria-hidden icon spans", () => {
    const mkBtn = (textWithIcon: string, withAriaHidden = false) => {
      const btn = {
        textContent: textWithIcon,
        innerText: textWithIcon,
        cloneNode() {
          if (!withAriaHidden) return { textContent: textWithIcon, querySelectorAll: () => [] };
          return {
            textContent: "Neon",
            querySelectorAll: () => [{ remove() {} }],
          };
        },
      };
      return btn as unknown as Element;
    };
    expect(extractPickerModelName(mkBtn("Neon keyboard_arrow_down"))).toBe("Neon");
    expect(extractPickerModelName(mkBtn("4 Neon expand_more"))).toBe("4 Neon");
    expect(extractPickerModelName(mkBtn("Pro arrow_drop_down"))).toBe("Pro");
    expect(extractPickerModelName(mkBtn("Neon keyboard_arrow_down", true))).toBe("Neon");
    expect(extractPickerModelName(mkBtn("keyboard_arrow_down"))).toBeNull();
    expect(extractPickerModelName(null)).toBeNull();
  });

  test("extractPickerModelName reads aria-label model names across English and Chinese locales", () => {
    const mkAriaBtn = (aria: string) =>
      ({
        getAttribute: (k: string) => (k === "aria-label" ? aria : null),
        textContent: "",
        cloneNode: () => ({ textContent: "", querySelectorAll: () => [] }),
      }) as unknown as Element;
    expect(extractPickerModelName(mkAriaBtn("Model currently 4 Neon"))).toBe("4 Neon");
    expect(extractPickerModelName(mkAriaBtn("当前模型：4 Hydrogen"))).toBe("4 Hydrogen");
  });

  test("responseIdOfElement resolves Neon Island turn IDs, data-response-id, and non-English ancestor containers", () => {
    const mkEl = (opts: {
      attrs?: Record<string, string>;
      id?: string;
      qMap?: Record<string, any>;
      closestMap?: Record<string, any>;
    }) =>
      ({
        id: opts.id ?? "",
        getAttribute: (k: string) => opts.attrs?.[k] ?? null,
        querySelector: (s: string) => opts.qMap?.[s] ?? null,
        closest: (s: string) => opts.closestMap?.[s] ?? null,
      }) as unknown as Element;

    // Ancestor data-model-response-turn-id
    expect(
      responseIdOfElement(
        mkEl({
          closestMap: {
            "[data-model-response-turn-id]": { getAttribute: () => "r_abcdef1234567890" },
          },
        }),
      ),
    ).toBe("r_abcdef1234567890");

    // Direct data-response-id
    expect(responseIdOfElement(mkEl({ attrs: { "data-response-id": "1234567890abcdef" } }))).toBe(
      "r_1234567890abcdef",
    );

    // Non-English ancestor container matched via general selector (no hardcoded English aria-label)
    expect(
      responseIdOfElement(
        mkEl({
          closestMap: {
            ".conversation-container[id], [data-testid='latest-turn-exchange'][id], [id*='r_'], article > div > div[id]":
              { id: "r_fedcba0987654321" },
          },
        }),
      ),
    ).toBe("r_fedcba0987654321");
  });
});
