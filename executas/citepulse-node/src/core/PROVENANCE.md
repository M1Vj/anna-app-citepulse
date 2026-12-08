# Core engine provenance

`errors.ts`, `input.ts`, `paper.ts`, `receipt.ts`, `sources.ts` and `tools.ts`
are byte-identical copies of `packages/core/src/` from
`M1Vj/citepulse-mcp` at commit `b56494c8b8baef56c90117042577d1aa156a9cad`
(MIT, same author).

`upstream.ts` comes from the same commit. CitePulse for Anna removes the
hard-coded Crossref contact address and sends a `mailto` query parameter only
when its caller configures one. The upstream file has SHA-256
`dc5fc2a35b16c3fa1cb08e3bb5a1a770a3ba2534fd413f3bc6c6e04da1e55397`.

They are vendored so this repository builds and runs with no sibling checkout.
`index.ts` is local and only re-exports what the Anna plugin needs; the MCP and
HTTP transports from the upstream package are not included.

`tests/plugin/core-provenance.spec.ts` pins the SHA-256 of each vendored file.
When updating the engine, carry forward the Crossref change and update the
pinned hashes after comparing all seven files with the new upstream revision.
