# Ghost Yield frontend

Next.js 16 app (App Router, React 19, TypeScript, Tailwind 4) with InterwovenKit for wallet connection and auto-signing. The project overview is in the [root README](../README.md); data flow and design decisions are in [ARCHITECTURE.md](../ARCHITECTURE.md#frontend).

## Run it

```bash
npm ci
npm run dev                 # http://localhost:3000
```

The app needs a running rollup and deployed contracts. `../scripts/deploy-local.sh` writes `.env.local`; to point at another deployment, copy [`.env.example`](.env.example) to `.env.local` and fill it in. Missing or invalid settings are listed on screen.

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint (Next.js rules plus a rule against HTML entities in JSX text) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest: `unit` (Node) and `dom` (jsdom) projects |
| `npm run test:e2e` | Playwright against the local rollup (starts the dev server if needed) |
| `npm run screenshots` | The Playwright suite, saving images to `../docs/screenshots/` |
| `npm run sync-abi` | Regenerate `lib/abi/*.ts` from the Foundry build output |

## Layout

| Path | Contents |
|---|---|
| `app/` | Layout, providers (wagmi, TanStack Query, InterwovenKit with the vault-scoped auto-sign policy), `/assetlist.json` route |
| `components/` | Dashboard, position hero, action panel, Ghost Operator panel, vault transparency, ledger, `charts/`, `ui/` primitives |
| `hooks/` | `useVaultSnapshot` (block-pinned reads), `useLedger` (event history), `useGhostSession`, `useTx` (the only place transactions are sent), `useAutoCompound` |
| `lib/` | Config validation, `bigint` amount handling, validation rules, vault maths, message builders, ledger replay and reconciliation, session assessment, error mapping, generated ABIs |
| `e2e/` | Playwright specs and an injected EIP-6963 test wallet |
| `test/` | Vitest setup and shared render helpers |

Testing details: [TESTING.md](../TESTING.md).
