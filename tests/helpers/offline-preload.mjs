import { offlineFetch } from "./registry.mjs";

globalThis.fetch = offlineFetch;
