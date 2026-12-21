# Security Specification — Robert's Grill Firestore

## 1. Data Invariants
1. Public storefront catalog collections (`storeSettings`, `categories`, `menuItems`, `neighborhoods`) are readable by all customers and writable ONLY by verified administrators (`isAdmin()`).
2. Orders (`orders`) contain customer PII (`customerName`, `customerPhone`, `address`). Reading (`get`, `list`), updating, and deleting orders are strictly restricted to `isAdmin()`.
3. Guest customers can create delivery orders (`source == 'delivery'`, `status == 'recebido'`) ONLY when every field conforms to strict schema, numeric bounds, bounded items array (`1 <= items.size() <= 40`), and server timestamp equality (`createdAt == request.time`, `updatedAt == request.time`).
4. POS counter orders (`source == 'pdv'`) can only be created by `isAdmin()`.
5. Order status transitions by admins are validated against the allowlisted enum `['recebido', 'preparando', 'saiu_entrega', 'entregue', 'cancelado']`, and `createdAt`, `code`, `source` remain immutable.
6. `cashClosings` documents are strictly restricted to `isAdmin()` for all reads and creates, with `closedByUid == request.auth.uid` and `createdAt == request.time`.
7. `admins/{uid}` documents are never writable from clients (`allow write: if false`).
8. All document IDs are validated with `isValidId(id)` matching `^[a-zA-Z0-9_\-]+$`, length `<= 128`.
9. Email-based admin authorization requires `request.auth.token.email_verified == true`.

## 2. Dirty Dozen Malicious Payloads
1. Unauthenticated `list` on `/orders` (PII scraping attack) -> DENIED.
2. Unauthenticated `get` on `/orders/{orderId}` (PII leak) -> DENIED.
3. Guest creating an order with `status: 'entregue'` (state shortcutting) -> DENIED.
4. Guest creating an order with `source: 'pdv'` (POS spoofing) -> DENIED.
5. Guest creating an order with shadow field `isPaid: true` -> DENIED.
6. Guest creating an order with spoofed `createdAt` timestamp (not `request.time`) -> DENIED.
7. Guest creating an order with negative `total` or `deliveryFee` -> DENIED.
8. Guest creating an order with 100 items array (Denial of Wallet / bloat) -> DENIED.
9. Unverified email matching admin email (`email_verified: false`) writing `/menuItems` -> DENIED.
10. Non-admin updating delivery fee on `/neighborhoods/centro` -> DENIED.
11. Client attempting self-elevation via write to `/admins/{uid}` -> DENIED.
12. Creating `/menuItems` with oversized `id` (>128 chars) or invalid characters -> DENIED.
