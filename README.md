# GreenBasket Server — Smart Grocery Marketplace & Delivery API

Express.js 5 and MongoDB Atlas backend API powering the **GreenBasket** online grocery marketplace, role-based dashboards, multi-store checkout, SSLCommerz & Cash on Delivery payments, and the Gemini AI grocery shopping assistant.

## Purpose

- Enforce secure authentication, HttpOnly JWT sessions, Google ID token verification, and role-based access control (`customer`, `store_manager`, `admin`).
- Serve dynamic marketplace catalogs with server-side search, filtering, sorting, and pagination.
- Isolate Store Manager inventory, product management, Cloudinary uploads, and order fulfillment strictly to each manager's assigned store.
- Handle persistent shopping carts, atomic multi-store checkout grouping, server-side price/delivery/discount calculation, and order cancellations.
- Verify SSLCommerz online payments via server-to-server validation API and support Cash on Delivery workflows.
- Ground Google Gemini AI shopping recommendations exclusively in active in-stock MongoDB catalog items.

## Key Features

- **Auth & RBAC**: Register/login (`bcryptjs`, `jsonwebtoken`), Google OAuth verification (`google-auth-library`), account status enforcement (`active`/`pending`/`inactive`), assigned-store isolation (`requireAssignedStore`), and rate limiting.
- **Public Catalog APIs**: `/api/products`, `/api/products/featured`, `/api/products/offers`, `/api/products/:id`, `/api/categories`, `/api/stores`.
- **Admin APIs**: `/api/admin/overview`, `/api/admin/store-managers`, `/api/admin/stores`, `/api/admin/transactions`, `/api/admin/profile`.
- **Store Manager APIs**: `/api/manager/overview`, `/api/manager/store`, `/api/manager/products` (with `multer` + `cloudinary`), `/api/manager/orders`, `/api/manager/profile`.
- **Customer Cart, Orders & Payments**: `/api/cart/*`, `/api/customer/*`, `/api/payments/sslcommerz/*`, `/api/payments/cod/confirm`, `/api/payments/status/:checkoutGroupId`, `/api/payments/my`.
- **AI Assistant**: `POST /api/ai/grocery-assistant` backed by `@google/genai` (`gemini-3.8-flash` default) with structured JSON schema and catalog validation.

## npm Packages Used

- `express` (`^5.3.0`)
- `mongoose` (`^9.13.6`)
- `zod` (`^4.6.7`)
- `jsonwebtoken` (`^9.0.3`)
- `bcryptjs` (`^3.0.3`)
- `google-auth-library` (`^11.4.1`)
- `cloudinary` (`^2.12.0`)
- `multer` (`^2.5.0`)
- `@google/genai` (`^3.11.0`)
- `cors` (`^2.8.6`)
- `cookie-parser` (`^1.4.7`)
- `express-rate-limit` (`^8.7.6`)
- `dotenv` (`^18.0.10`)

## Setup & Scripts

```bash
cp .env.example .env
npm install
npm run seed:admin
npm run dev
```

- Run automated test suite: `npm test`
- Health check endpoint: `GET /api/health`

## Live Deployment

- **Live API URL**: _To be added upon deployment_
