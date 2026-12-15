import { readFileSync } from "node:fs";
import { mountBundle, type MockHandler, type MockMap, type MountedHarness } from "@anna-ai/cli/test";
import { JSDOM } from "jsdom";
import { startApp } from "../../bundle/ui.js";
import type { FetchLike } from "../../executas/citepulse-node/src/core/index.ts";
import { invokeTool } from "../../executas/citepulse-node/src/dispatch.ts";
import { offlineFetch } from "./registry.mjs";

export const manifest = JSON.parse(readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"));
const html = readFileSync(new URL("../../bundle/index.html", import.meta.url), "utf8");
const fetchImpl: FetchLike = offlineFetch;

type Bridge = NonNullable<NonNullable<Parameters<typeof startApp>[0]>["anna"]>;
type BridgeOptions = Pick<Bridge, "theme" | "entryPayload">;

function invokeFromHarness(request: unknown) {
  const { method, args } = request as Parameters<Bridge["tools"]["invoke"]>[0];
  return invokeTool(method, args, { fetchImpl });
}

/** How Anna production answers `tools.invoke`: the bare plugin payload, or a rejection carrying a code. */
export const productionTool: MockHandler = async (request) => {
  const outcome = await invokeFromHarness(request);
  if (outcome.success) return outcome.data;
  throw Object.assign(new Error(outcome.error), { code: "tool_failed" });
};

/** How the local harness answers: the plugin's own `{ success, data }` envelope. */
export const envelopeTool: MockHandler = invokeFromHarness;

/** Anna Persistent Storage answers `{ value, exists }`; the default harness mocks answer with the bare value. */
export function productionStorage(): MockMap {
  const rows = new Map<string, unknown>();
  return {
    "storage.get": (args) => {
      const { key } = args as { key: string };
      return rows.has(key) ? { value: rows.get(key), exists: true, etag: `W/"1-${key.length}"`, generation: 1 } : { value: null, exists: false };
    },
    "storage.set": (args) => {
      const { key, value } = args as { key: string; value: unknown };
      rows.set(key, structuredClone(value));
      return { etag: 'W/"1"', generation: 1, size_bytes: JSON.stringify(value).length };
    },
    "storage.delete": (args) => {
      const { key } = args as { key: string };
      if (!rows.delete(key)) throw Object.assign(new Error("not found"), { code: "not_found" });
      return { deleted: true };
    },
  };
}

/** The real SDK exposes namespaces that take one args object; the harness exposes `call`. Bridge them. */
export function sdk(harness: MountedHarness, extras: BridgeOptions = {}): Bridge {
  const { runtime } = harness;
  const via = (ns: string, method: string) => (args: unknown) => runtime.call(ns, method, args);
  return {
    theme: "light",
    entryPayload: null,
    tools: { invoke: via("tools", "invoke") },
    storage: { get: via("storage", "get"), set: via("storage", "set"), delete: via("storage", "delete") },
    window: { set_title: via("window", "set_title") },
    on: (name: string, listener: (payload: unknown) => void) => runtime.on(name, listener),
    onThemeChange: (listener: (payload: unknown) => void) => runtime.on("theme_changed", listener),
    ...extras,
  };
}

export interface Page {
  dom: JSDOM;
  document: Document;
  app: ReturnType<typeof startApp>;
  $: <T extends HTMLElement = HTMLElement>(id: string) => T;
  all: (selector: string) => HTMLElement[];
  click: (target: string | Element) => void;
  type: (id: string, value: string) => void;
  submit: (id: string) => void;
  text: (id: string) => string;
  buttonIn: (scope: string | Element, label: string) => HTMLButtonElement;
}

export function open(anna: Bridge | null, connect?: () => Promise<Bridge | null>): Page {
  const dom = new JSDOM(html, { url: "https://anna.test/apps/citepulse/index.html", pretendToBeVisual: true });
  const { window } = dom;
  Object.defineProperty(window, "crypto", { value: globalThis.crypto, configurable: true });
  const document = window.document;
  const app = startApp({ anna, connect, document, window });
  const $ = <T extends HTMLElement>(id: string) => {
    const node = document.getElementById(id);
    if (!node) throw new Error(`No element #${id}`);
    return node as T;
  };
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)];
  const resolve = (target: string | Element) => (typeof target === "string" ? $(target) : target);
  const buttonIn = (scope: string | Element, label: string) => {
    const found = [...resolve(scope).querySelectorAll("button")].find((node) => node.textContent?.trim() === label);
    if (!found) throw new Error(`No "${label}" button`);
    return found;
  };
  return {
    dom, document, app, $, all, buttonIn,
    click: (target) => (resolve(target) as HTMLElement).click(),
    type(id, value) {
      const field = $<HTMLInputElement | HTMLTextAreaElement>(id);
      field.value = value;
      field.dispatchEvent(new window.Event("input", { bubbles: true }));
    },
    submit: (id) => { $(id).dispatchEvent(new window.Event("submit", { bubbles: true, cancelable: true })); },
    text: (id) => $(id).textContent ?? "",
  };
}

export async function mount(options: { mocks?: MockMap; anna?: BridgeOptions } = {}) {
  const harness = await mountBundle({ manifest, mocks: { "tools.invoke": productionTool, ...options.mocks } });
  return { harness, page: open(sdk(harness, options.anna)) };
}
