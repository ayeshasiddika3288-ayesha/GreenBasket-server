# GreenBasket Server — Smart Grocery Marketplace & Delivery API

Express.js 5 and MongoDB Atlas backend API powering the **GreenBasket** online grocery marketplace, role-based dashboards, multi-store checkout, SSLCommerz Sandbox & Cash on Delivery (COD) payments, Cloudinary media uploads, and the Gemini AI grocery shopping assistant.

## Purpose

- Enforce secure authentication, `HttpOnly` JWT cookie sessions (`gb_access_token`), Google OAuth ID-token verification, and role-based access control (`customer`, `store_manager`, `admin`).
- Serve dynamic marketplace catalogs with server-side search, category/store/price/availability/offer filtering, sorting, and pagination.
- Isolate Store Manager inventory, product management, Cloudinary uploads, and order fulfillment strictly to each manager's assigned store.
- Handle persistent shopping carts, atomic multi-store checkout grouping, validated delivery postcodes, server-side price/delivery/discount calculation, and pending-order cancellations with stock restoration.
- Verify SSLCommerz online payments via server-to-server validation API and support Cash on Delivery (COD) workflows.
- Ground Google Gemini AI shopping recommendations exclusively in active, in-stock MongoDB catalog items.

## Key Features & Integrations

- **Auth & RBAC**: Register/login (`bcryptjs`, `jsonwebtoken`), Google OAuth ID-token verification (`google-auth-library` with `GOOGLE_CLIENT_ID`), account status enforcement (`active` / `pending` / `inactive`), assigned-store isolation (`requireAssignedStore`), and auth rate limiting.
- **Public Catalog APIs**: `GET /api/products`, `GET /api/products/featured`, `GET /api/products/offers`, `GET /api/products/:id`, `GET /api/categories`, `GET /api/stores`, `GET /api/stores/:id`, and `GET /api/health`.
- **Admin APIs**: `/api/admin/overview`, `/api/admin/store-managers`, `/api/admin/stores`, `/api/admin/transactions`, `/api/admin/profile`.
- **Store Manager APIs**: `/api/manager/overview`, `/api/manager/store`, `/api/manager/products` (with `multer` + Cloudinary), `/api/manager/orders`, `/api/manager/orders/:id/cod-collected`, `/api/manager/profile`.
- **Customer Cart, Orders & Checkout**:
  - `/api/cart/*` and `/api/customer/*`
  - `POST /api/customer/checkout` requires a validated `postcode` (`^[A-Za-z0-9\s-]{3,12}$`) alongside `recipientName`, `contactNumber`, and `deliveryAddress`, persisting `deliveryInfo.postcode` across multi-store `Order` records.
- **Cloudinary Image Uploads (`multer` memory storage + `cloudinary`)**:
  - **Store Manager Product Images**: `POST /api/manager/products` and `PATCH /api/manager/products/:id` (multipart field `image`) support `JPEG`, `PNG`, `WebP`, or `AVIF` up to **5 MB**, uploaded to `CLOUDINARY_FOLDER` (default `greenbasket/products`).
  - **Customer Profile Photos**: `POST /api/auth/register` and `PATCH /api/customer/profile` (optional multipart field `photo`, or manual `photoURL` update/reset) support `JPG`, `JPEG`, `PNG`, or `WEBP` (`image/jpeg`, `image/png`, `image/webp`) up to **5 MB**, uploaded to Cloudinary folder **`greenbasket/profiles`**.
- **SSLCommerz Sandbox & COD Payments**:
  - `POST /api/payments/sslcommerz/initiate`, `POST /api/payments/cod/confirm`, `GET /api/payments/status/:checkoutGroupId`, `GET /api/payments/my`, `POST/GET /api/payments/sslcommerz/success|fail|cancel`, and `POST /api/payments/sslcommerz/ipn`.
  - Session initialization sends `cus_postcode` and `ship_postcode` from the persisted order postcode (falling back in-memory to `"1000"` only for legacy pre-fix orders missing `deliveryInfo.postcode`), applies Unicode-safe 50-character truncation (`Array.from`) to `cus_name`, `ship_name`, `cus_add1`, and `ship_add1`, and emits sanitized diagnostic logs without exposing credentials or customer PII.
- **Gemini AI Grocery Assistant (`POST /api/ai/grocery-assistant`)**:
  - Uses `@google/genai` with primary model `GEMINI_MODEL` (default **`gemini-3.8-flash`**) and automatic fallback to **`gemini-3.5-flash-lite`** on eligible transient `503` / `UNAVAILABLE` / high-demand errors or per-attempt timeouts (never retrying or falling back on `400`, `401`, `403`, `404`, `429`, or `504`).
  - Enforces a fresh `AbortController` per attempt (max **8,000 ms** per attempt), bounded by the overall request deadline (`GEMINI_TIMEOUT_MS`, default **20,000 ms**), with up to **1** transient retry (`350 ms` delay) per model while reserving time for fallback, returning HTTP `504` if the overall deadline expires.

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

## Environment Variables (`server/src/config/env.js`)

Copy `.env.example` to `.env` for local development and configure real values in your hosting environment (never commit `.env` files or expose secrets).

### Core Runtime & Database

| Variable | Required | Default / Notes |
| --- | --- | --- |
| `NODE_ENV` | Optional | `development` (`production` on Render) |
| `PORT` | Optional | `5000` (managed automatically by Render) |
| `SERVER_URL` | Required in production | `http://localhost:5000` (Render HTTPS origin in production; used for default SSLCommerz callbacks) |
| `CLIENT_URL` | Required | `http://localhost:3000` (Vercel HTTPS origin in production; used for CORS & payment redirects) |
| `MONGODB_URI` | Required | MongoDB Atlas connection string |

### Authentication & Admin Seed

| Variable | Required | Default / Notes |
| --- | --- | --- |
| `JWT_SECRET` | Required | Secret used to sign and verify JWTs |
| `JWT_EXPIRES_IN` | Optional | `7d` |
| `JWT_COOKIE_NAME` | Optional | `gb_access_token` |
| `COOKIE_SECURE` | Optional | `true` when `NODE_ENV=production`, else `false` |
| `GOOGLE_CLIENT_ID` | Optional (for Google OAuth) | Google OAuth Web Client ID (must match client `NEXT_PUBLIC_GOOGLE_CLIENT_ID`) |
| `ADMIN_SEED_EMAIL` | Required for `seed:admin` | Initial Admin email used by `npm run seed:admin` |
| `ADMIN_SEED_PASSWORD` | Required for `seed:admin` | Initial Admin password used by `npm run seed:admin` |
| `ADMIN_SEED_NAME` | Optional | `GreenBasket Admin` |

### Cloudinary, Store & Delivery Settings

| Variable | Required | Default / Notes |
| --- | --- | --- |
| `CLOUDINARY_CLOUD_NAME` | Required for uploads | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Required for uploads | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Required for uploads | Cloudinary API secret |
| `CLOUDINARY_FOLDER` | Optional | `greenbasket/products` (profile photos always use `greenbasket/profiles`) |
| `LOW_STOCK_THRESHOLD` | Optional | `10` |
| `DELIVERY_CHARGE_PER_STORE` | Optional | `60` |
| `FREE_DELIVERY_THRESHOLD` | Optional | `1000` |

### SSLCommerz & Gemini AI

| Variable | Required | Default / Notes |
| --- | --- | --- |
| `SSLCOMMERZ_STORE_ID` | Required for SSLCommerz | SSLCommerz store ID |
| `SSLCOMMERZ_STORE_PASSWORD` | Required for SSLCommerz | SSLCommerz store password |
| `SSLCOMMERZ_IS_LIVE` | Optional | `false` (`false` = Sandbox, `true` = Live) |
| `SSLCOMMERZ_SUCCESS_URL` | Optional | Defaults to `${SERVER_URL}/api/payments/sslcommerz/success` |
| `SSLCOMMERZ_FAIL_URL` | Optional | Defaults to `${SERVER_URL}/api/payments/sslcommerz/fail` |
| `SSLCOMMERZ_CANCEL_URL` | Optional | Defaults to `${SERVER_URL}/api/payments/sslcommerz/cancel` |
| `SSLCOMMERZ_IPN_URL` | Optional | Defaults to `${SERVER_URL}/api/payments/sslcommerz/ipn` |
| `GEMINI_API_KEY` | Required for AI assistant | Google AI Studio API key |
| `GEMINI_MODEL` | Optional | `gemini-3.8-flash` |
| `GEMINI_MAX_OUTPUT_TOKENS` | Optional | `1024` |
| `GEMINI_TEMPERATURE` | Optional | `0.4` |
| `GEMINI_TIMEOUT_MS` | Optional | `20000` |

## Setup & Scripts

Prerequisites: **Node.js `>= 20.0.0`**

```bash
cp .env.example .env
npm install
npm run seed:admin
```

- **Development server**: `npm run dev` (`node --watch src/server.js`)
- **Production server**: `npm start` (`node src/server.js`)
- **Automated test suite**: `npm test` (`node --test tests/*.test.js` — 67 unit/integration tests across 7 test files)
- **Dev-only catalog seed**: `npm run seed:catalog` (development/non-production only; blocked when `NODE_ENV=production`)
- **Health check endpoint**: `GET /api/health`

## Live Deployment

- **Server API URL**: https://greenbasket-server-vhxb.onrender.com
- **Server Health Check**: https://greenbasket-server-vhxb.onrender.com/api/health
- **Client Live URL**: https://green-basket-client-mauve.vercel.app

## Repositories

- **Client Repository**: https://github.com/ayeshasiddika3288-ayesha/GreenBasket-client
- **Server Repository**: https://github.com/ayeshasiddika3288-ayesha/GreenBasket-server
