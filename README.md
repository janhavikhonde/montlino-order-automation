# MONTLINO Order Automation Studio
Practical assessment | Mock WhatsApp and stock data | No genuine customer, financial, or tax data.

## Try it
Open `index.html` in a modern browser (serve locally using `python -m http.server 8000` for the sample CSV download). No API key or external dependency is required. Browser-local storage persists demo records. Reset from the sidebar.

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
