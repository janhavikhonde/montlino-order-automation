# MONTLINO Order Automation Studio
Practical assessment | Mock WhatsApp and stock data | No genuine customer, financial, or tax data.

## Try it
Open the Vercel demo in a modern browser or run `npm run demo` (Node 24) and open localhost:8080. No API key or external dependency is required. The public connected demo stores an encrypted server-issued session token in the browser. To run locally with SQLite, use npm run demo rather than a static file server. Reset from the sidebar.

1. Click **Start guided order** / **Sample order** then **Process incoming order**.
2. Review extracted codes, available stock, reserved stock and the automatically drafted PI. View/download PDF.
3. Load and process the **sample payment message**. PI number, UTR and amount are extracted; Accounts receives a simulated notification.
4. An Accounts employee verifies the bank receipt using the explicit simulated approval. Cutting is notified automatically with the PI.
5. Cutting employee confirms completion; final invoice is generated once and reserved stock consumed. Download the PDF.
6. Inspect channel messages, stock and audit log.
7. Try insufficient stock, unknown code, duplicate webhook, repeated order, mismatched payment or a notification failure. Retry delivery from Notifications.

## Automation boundary
| Automatic | Employee approval |
|---|---|
| Inbound parsing, stock lookup, reservation, draft PI, routing notifications, state tracking, retry, final invoice after gates | Ambiguous or duplicate orders, stock discrepancies, bank receipt verification, cutting completion, cancellation/refund, tax configuration |

## Production architecture
Authorized WhatsApp webhook -> verify signature and idempotency key -> deterministic parser / optional structured LLM extraction with validation -> transactional stock reservation -> PI generator -> outbox -> permitted customer channel -> incoming payment message -> Accounts verification -> Cutting work queue -> completion confirmation -> commercial invoice -> reconciliation.
Existing ordinary WhatsApp groups cannot be assumed to be accessible via official APIs. Validate eligibility with Meta. Use permitted 1:1 messaging and approved internal queues (ERP/email/eligible group) when groups are unsupported. Respect consent/template rules. Sample stock CSV mirrors the columns of a Google Sheet; the production adapter reads/writes an authorized Sheets API range. Use a database and locks for atomic reservations; Sheets is not a transaction store.
Use unique webhook keys, payment references and invoice numbers, transactional outbox, delivery callbacks, backoff/retry/dead letter queue, role permissions and encrypted credentials. Payment reference alone is not proof. Prices and sample tax (5%) are illustrative, not accounting advice or tax-valid invoices.
Prototype uses HTML, CSS, JavaScript, browser storage, a dependency-free PDF generator, and simulated delivery adapters. Real AI/API calls are NOT performed.

## Persistent backend (v2)
The Vercel demo now calls the server-side /api/demo route (see v3 below). A separate Node.js 24 backend provides a durable **simulated** API on a single host. It is tested, not connected to Vercel, WhatsApp, a bank, or actual customer systems.

```
npm test
npm run setup
npm start
```

Setup creates a private .env.local with random per-role credentials and webhook secret (never commit it). The service defaults to localhost. Use Node 24+, a persistent writable disk and a TLS reverse proxy before exposing a protected deployment. Dockerfile is provided; mount a writable /data directory owned by container user node, inject credentials securely, and terminate TLS outside the container. Do not deploy SQLite to an ephemeral serverless filesystem. Do not run with actual customer data. Live mode intentionally refuses startup.

### API
- GET /health: database health (no credential).
- POST /webhooks/inbound: HMAC-SHA256 over timestamp + "." + exact raw JSON body; headers x-webhook-timestamp (Unix seconds), x-webhook-signature (hex), maximum age 5 minutes. This is a simulated normalized webhook contract, **not Meta's official signature protocol**. Payload examples: {"type":"order","eventId":"sample-1","customer":"Atlas Tailoring","message":"WLS-27 2 m"} and {"type":"payment","eventId":"pay-1","orderId":"ORD-0001","customer":"Atlas Tailoring","message":"PI-0001 paid INR 3045.00. UTR: DEMO-123456"}.
- GET /api/orders, /api/stock, /api/outbox, /api/audit: Bearer tokens and role-specific access. Accounts see payment orders; Cutting sees only released work; inventory sees stock.
- GET /api/orders/ORD-0001/pi.pdf or final.pdf: role-controlled PDF download, sample only.
- POST /api/action: Bearer token plus unique Idempotency-Key. JSON action values: repeat, recheck, cancel (sales); stock (inventory: code, quantity), importStock (inventory: csv); verify (accounts: orderId, confirmedBankCheck:true), correct (accounts); finish (cutting: orderId, confirmedCutting:true); retry (admin: key), simulateFailure (admin: channel). Admin can act as any role. Bank check remains a human simulation. No real transaction or tax-valid invoice.
- Request size max 64 KiB; in-process rate limits; transactional updates and idempotency conflict detection. All successful action changes and outbox entries persist atomically. The API stores a hash-linked audit sequence of actor/action/revision (tamper-evident against accidental modification, not immutable or externally anchored). Back up with SQLite online backup API; restore and validate before using real data.

### Verified
Run npm test: 19 engine tests + 29 HTTP/SQLite tests. Results in test-results.txt. Includes signature/replay checks, concurrency stock reservation, authorization, payment gates, retry, PDF access, audit, backup and restart. No independent security penetration test or real workload/load test has been performed.

### Remaining go-live gates
Production adapters (official WhatsApp API eligibility and templates, authorized Google Sheets access and reconciliation, actual bank verification or finance integration), production-grade identity provider/MFA, trusted secret storage/rotation, TLS, managed persistent database for multiple replicas, queue delivery callbacks and backoff/dead-letter processing, observability/alerts, recovery drills, privacy review and accounting-approved GST details. Live transport remains intentionally disabled. This repository is a production-oriented sandbox, not a certified production system.

## v3 — connected frontend / backend
All order, stock, payment, approval, failure/retry and PDF actions now POST to /api/demo. The frontend renders the returned server state and displays the API connection/revision. There is no local fallback that silently runs order mutations in the browser.

- Public Vercel deployment: Node function api/demo.js invokes the shared server-side demo-api.cjs engine. AES-256-GCM encrypted session snapshots are issued by the backend and carried in browser storage. Session encryption key is configured in the hosting environment, never in source. This permits a zero-infrastructure-cost synthetic demo without a shared cloud database. Reload preserves the session. Visitors are isolated, but old tokens can be replayed/forked; no distributed locking or production-grade authorization in this public sandbox. All role controls on this public demo are intentionally simulated; do not enter real data.
- Self-host connected persistent demo: `npm run demo` starts demo-server.cjs and serves exactly the same frontend at http://127.0.0.1:8080. The API stores each workspace in SQLite with revision compare-and-swap; reloads and process restarts preserve records. The browser holds an opaque random session token instead of server data. Intended for isolated assessment use, not production authentication. The separate authenticated server.cjs remains the role-protected API for deployment engineering.
- `npm test` runs 19 engine + 29 role-protected HTTP/SQLite + 33 connected transport tests = 81 automated checks. Public sealed storage and SQLite paths are both tested; live WhatsApp, bank and Google Sheets are still simulated.

For actual production, migrate to a shared transactional database and verified external connectors, and connect the interface to the role-protected identity layer. No actual payment or commercial invoice is produced.
