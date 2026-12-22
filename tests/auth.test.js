import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import app from "../src/app.js";
import { env, normalizeOriginUrl } from "../src/config/env.js";
import {
  authenticate,
  authorizeRoles,
  requireActiveAccount,
  requireAssignedStore,
} from "../src/middlewares/auth.middleware.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { uploadSingleProfilePhoto } from "../src/middlewares/upload.middleware.js";
import { Product } from "../src/models/Product.js";
import { User } from "../src/models/User.js";
import { seedInitialAdmin } from "../src/scripts/seedAdmin.js";
import {
  authenticateWithGoogle,
  loginUser,
  registerUser,
} from "../src/services/auth.service.js";
import { signAccessToken, verifyAccessToken } from "../src/utils/jwt.js";
import { hashPassword, verifyPassword } from "../src/utils/password.js";
import { registerSchema } from "../src/validators/auth.validator.js";

describe("GreenBasket Step 2 — Auth, Security & Models", () => {
  const originalJwtSecret = env.jwtSecret;
  let server;
  let baseUrl;

  before(async () => {
    env.jwtSecret = "test-only-jwt-secret-for-unit-verification-123456";
    await new Promise((resolve) => {
      server = app.listen(0, () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    env.jwtSecret = originalJwtSecret;
    await new Promise((resolve) => server.close(resolve));
  });

  describe("1. Password validation & bcrypt hashing", () => {
    it("rejects passwords without uppercase, lowercase, or < 6 chars", () => {
      assert.throws(() =>
        registerSchema.parse({
          name: "Test User",
          email: "test@example.com",
          password: "short",
          role: "customer",
        })
      );
      assert.throws(() =>
        registerSchema.parse({
          name: "Test User",
          email: "test@example.com",
          password: "alllowercase",
          role: "customer",
        })
      );
      assert.throws(() =>
        registerSchema.parse({
          name: "Test User",
          email: "test@example.com",
          password: "ALLUPPERCASE",
          role: "customer",
        })
      );
    });

    it("rejects public registration with admin role", () => {
      assert.throws(() =>
        registerSchema.parse({
          name: "Evil Admin",
          email: "evil@example.com",
          password: "Password1",
          role: "admin",
        })
      );
    });

    it("hashes passwords with bcrypt and verifies correctly", async () => {
      const hash = await hashPassword("Secret123");
      assert.notEqual(hash, "Secret123");
      assert.equal(await verifyPassword("Secret123", hash), true);
      assert.equal(await verifyPassword("Wrong123", hash), false);
    });
  });

  describe("2. JWT signing & verification", () => {
    it("signs and verifies JWT payload and rejects invalid tokens", () => {
      const fakeUser = {
        _id: new mongoose.Types.ObjectId(),
        role: "customer",
      };
      const token = signAccessToken(fakeUser);
      const decoded = verifyAccessToken(token);
      assert.equal(decoded.sub, fakeUser._id.toString());
      assert.equal(decoded.role, "customer");

      assert.throws(() => verifyAccessToken(`${token}tampered`), {
        statusCode: 401,
      });
    });
  });

  describe("3. Mongoose schema validation", () => {
    it("enforces Product discountPrice <= regularPrice", async () => {
      const product = new Product({
        name: "Organic Tomatoes",
        description: "Fresh vine tomatoes",
        image: "https://example.com/tomato.jpg",
        category: new mongoose.Types.ObjectId(),
        store: new mongoose.Types.ObjectId(),
        unit: "1 kg",
        regularPrice: 120,
        discountPrice: 150,
        stockQuantity: 10,
      });
      await assert.rejects(() => product.validate(), (err) => Boolean(err?.errors?.discountPrice));
    });
  });

  describe("4. Auth service flows (mocked User persistence)", () => {
    it("registers customer as active, store_manager as pending, rejects duplicate email and admin role", async () => {
      const store = new Map();
      const origFindOne = User.findOne;
      const origCreate = User.create;

      User.findOne = async ({ email }) => store.get(email) || null;
      User.create = async (data) => {
        const doc = new User(data);
        store.set(doc.email, doc);
        return doc;
      };

      try {
        const customer = await registerUser({
          name: "Customer One",
          email: "customer1@example.com",
          photoURL: "",
          password: "Password1",
          role: "customer",
        });
        assert.equal(customer.role, "customer");
        assert.equal(customer.status, "active");
        assert.equal("passwordHash" in customer, false);

        const manager = await registerUser({
          name: "Manager One",
          email: "manager1@example.com",
          photoURL: "",
          password: "Password1",
          role: "store_manager",
        });
        assert.equal(manager.role, "store_manager");
        assert.equal(manager.status, "pending");

        await assert.rejects(
          () =>
            registerUser({
              name: "Duplicate",
              email: "customer1@example.com",
              photoURL: "",
              password: "Password1",
              role: "customer",
            }),
          { statusCode: 409 }
        );

        await assert.rejects(
          () =>
            registerUser({
              name: "Admin Attempt",
              email: "admin-attempt@example.com",
              photoURL: "",
              password: "Password1",
              role: "admin",
            }),
          { statusCode: 403 }
        );
      } finally {
        User.findOne = origFindOne;
        User.create = origCreate;
      }
    });

    it("authenticates valid user, rejects wrong password, and blocks pending store manager", async () => {
      const passwordHash = await hashPassword("Password1");
      const activeCustomer = new User({
        name: "Active Customer",
        email: "active@example.com",
        passwordHash,
        role: "customer",
        status: "active",
      });
      activeCustomer.save = async () => activeCustomer;

      const pendingManager = new User({
        name: "Pending Manager",
        email: "pending@example.com",
        passwordHash,
        role: "store_manager",
        status: "pending",
      });
      pendingManager.save = async () => pendingManager;

      const origFindOne = User.findOne;
      User.findOne = ({ email }) => ({
        select: async () => {
          if (email === "active@example.com") return activeCustomer;
          if (email === "pending@example.com") return pendingManager;
          return null;
        },
      });

      try {
        const loginOk = await loginUser({
          email: "active@example.com",
          password: "Password1",
        });
        assert.equal(loginOk.user.email, "active@example.com");
        assert.ok(loginOk.token);

        await assert.rejects(
          () =>
            loginUser({
              email: "active@example.com",
              password: "WrongPassword1",
            }),
          { statusCode: 401 }
        );

        await assert.rejects(
          () =>
            loginUser({
              email: "pending@example.com",
              password: "Password1",
            }),
          { statusCode: 403 }
        );
      } finally {
        User.findOne = origFindOne;
      }
    });

    it("provisions customer on Google sign-in and prevents Admin Google linking", async () => {
      const origFindOne = User.findOne;
      const origCreate = User.create;
      const adminDoc = new User({
        name: "Admin",
        email: "admin@example.com",
        role: "admin",
        status: "active",
      });

      try {
        User.findOne = async () => null;
        User.create = async (data) => {
          const doc = new User(data);
          doc.save = async () => doc;
          return doc;
        };

        const googleRes = await authenticateWithGoogle("fake-token", async () => ({
          googleId: "google-sub-1",
          email: "googleuser@example.com",
          name: "Google User",
          photoURL: "https://example.com/photo.png",
        }));
        assert.equal(googleRes.user.role, "customer");
        assert.equal(googleRes.user.status, "active");

        User.findOne = async () => adminDoc;
        await assert.rejects(
          () =>
            authenticateWithGoogle("fake-token", async () => ({
              googleId: "google-sub-2",
              email: "admin@example.com",
              name: "Admin",
              photoURL: "",
            })),
          { statusCode: 403 }
        );
      } finally {
        User.findOne = origFindOne;
        User.create = origCreate;
      }
    });
  });

  describe("5. Admin seed duplicate protection", () => {
    it("creates admin once and skips duplicate creation", async () => {
      const origFindOne = User.findOne;
      const origCreate = User.create;
      let seededAdmin = null;

      User.findOne = async (query) => {
        if (!seededAdmin) return null;
        if (query.email === seededAdmin.email || query.role === "admin") {
          return seededAdmin;
        }
        return null;
      };
      User.create = async (data) => {
        seededAdmin = new User(data);
        return seededAdmin;
      };

      try {
        const first = await seedInitialAdmin({
          name: "Root Admin",
          email: "admin@greenbasket.local",
          password: "AdminPassword1",
        });
        assert.equal(first.created, true);
        assert.equal(first.admin.role, "admin");

        const second = await seedInitialAdmin({
          name: "Root Admin",
          email: "admin@greenbasket.local",
          password: "AdminPassword1",
        });
        assert.equal(second.created, false);
      } finally {
        User.findOne = origFindOne;
        User.create = origCreate;
      }
    });
  });

  describe("6. Live Express HTTP & RBAC middleware checks", () => {
    it("GET /api/health reports disconnected database when MONGODB_URI is unset", async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.database.state, "disconnected");
    });

    it("POST /api/auth/register fails gracefully with 503 when database is disconnected", async () => {
      const res = await fetch(`${baseUrl}/api/auth/register`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "Test User",
          email: "test@example.com",
          password: "Password1",
          role: "customer",
        }),
      });
      assert.equal(res.status, 503);
    });

    it("POST /api/auth/logout clears the HttpOnly cookie", async () => {
      const res = await fetch(`${baseUrl}/api/auth/logout`, {
        method: "POST",
      });
      assert.equal(res.status, 200);
      const setCookie = res.headers.get("set-cookie") || "";
      assert.match(setCookie, /gb_access_token=;/);
      assert.match(setCookie, /HttpOnly/i);
    });

    it("enforces authenticate, requireActiveAccount, authorizeRoles, and requireAssignedStore", async () => {
      const storeA = new mongoose.Types.ObjectId();
      const storeB = new mongoose.Types.ObjectId();

      const usersById = new Map();
      const customer = new User({
        name: "Cust",
        email: "cust@example.com",
        role: "customer",
        status: "active",
      });
      const manager = new User({
        name: "Mgr",
        email: "mgr@example.com",
        role: "store_manager",
        status: "active",
        assignedStore: storeA,
      });
      const admin = new User({
        name: "Adm",
        email: "adm@example.com",
        role: "admin",
        status: "active",
      });
      usersById.set(customer._id.toString(), customer);
      usersById.set(manager._id.toString(), manager);
      usersById.set(admin._id.toString(), admin);

      const origFindById = User.findById;
      User.findById = async (id) => usersById.get(String(id)) || null;

      const testApp = express();
      testApp.get(
        "/admin-only",
        authenticate,
        requireActiveAccount,
        authorizeRoles("admin"),
        (_req, res) => res.json({ ok: true })
      );
      testApp.get(
        "/stores/:storeId/manage",
        authenticate,
        requireActiveAccount,
        authorizeRoles("store_manager", "admin"),
        requireAssignedStore("storeId"),
        (req, res) => res.json({ ok: true, storeId: req.storeId || null })
      );
      testApp.use(errorMiddleware);

      const rbacServer = await new Promise((resolve) => {
        const s = testApp.listen(0, () => resolve(s));
      });

      try {
        const rbacUrl = `http://127.0.0.1:${rbacServer.address().port}`;
        const customerToken = signAccessToken(customer);
        const managerToken = signAccessToken(manager);
        const adminToken = signAccessToken(admin);

        // Unauthenticated
        const unauthRes = await fetch(`${rbacUrl}/admin-only`);
        assert.equal(unauthRes.status, 401);

        // Customer blocked from admin route
        const custAdminRes = await fetch(`${rbacUrl}/admin-only`, {
          headers: { Authorization: `Bearer ${customerToken}` },
        });
        assert.equal(custAdminRes.status, 403);

        // Admin allowed on admin route
        const admAdminRes = await fetch(`${rbacUrl}/admin-only`, {
          headers: { Authorization: `Bearer ${adminToken}` },
        });
        assert.equal(admAdminRes.status, 200);

        // Store manager blocked from Store B
        const mgrWrongStore = await fetch(
          `${rbacUrl}/stores/${storeB.toString()}/manage`,
          {
            headers: { Authorization: `Bearer ${managerToken}` },
          }
        );
        assert.equal(mgrWrongStore.status, 403);

        // Store manager allowed on assigned Store A
        const mgrOwnStore = await fetch(
          `${rbacUrl}/stores/${storeA.toString()}/manage`,
          {
            headers: { Authorization: `Bearer ${managerToken}` },
          }
        );
        assert.equal(mgrOwnStore.status, 200);
        const mgrBody = await mgrOwnStore.json();
        assert.equal(mgrBody.storeId, storeA.toString());
      } finally {
        User.findById = origFindById;
        await new Promise((resolve) => rbacServer.close(resolve));
      }
    });

    it("normalizes CORS client and server origin URLs without trailing slashes", () => {
      assert.equal(
        normalizeOriginUrl(" https://greenbasket.vercel.app/// ", "http://localhost:3000"),
        "https://greenbasket.vercel.app"
      );
      assert.equal(
        normalizeOriginUrl("", "http://localhost:3000"),
        "http://localhost:3000"
      );
    });
  });

  describe("7. Customer registration profile photo upload & validation", () => {
    it("rejects unsupported MIME types and >5MB files in uploadSingleProfilePhoto", async () => {
      const uploadApp = express();
      uploadApp.post("/test-upload", uploadSingleProfilePhoto, (req, res) => {
        res.status(200).json({ hasFile: Boolean(req.file), name: req.body?.name || "" });
      });
      uploadApp.use(errorMiddleware);

      const uploadServer = await new Promise((resolve) => {
        const s = uploadApp.listen(0, () => resolve(s));
      });

      try {
        const uploadUrl = `http://127.0.0.1:${uploadServer.address().port}/test-upload`;

        // Unsupported image format (gif) -> 400
        const gifForm = new FormData();
        gifForm.append("name", "Nadia");
        gifForm.append(
          "photo",
          new Blob(["GIF89a"], { type: "image/gif" }),
          "avatar.gif"
        );
        const gifRes = await fetch(uploadUrl, { method: "POST", body: gifForm });
        assert.equal(gifRes.status, 400);

        // Oversized (> 5 MB) -> 400
        const bigForm = new FormData();
        bigForm.append(
          "photo",
          new Blob([new Uint8Array(5 * 1024 * 1024 + 128)], {
            type: "image/jpeg",
          }),
          "huge.jpg"
        );
        const bigRes = await fetch(uploadUrl, { method: "POST", body: bigForm });
        assert.equal(bigRes.status, 400);

        // Valid WEBP under 5 MB -> 200
        const okForm = new FormData();
        okForm.append("name", "Nadia");
        okForm.append(
          "photo",
          new Blob(["webp-bytes"], { type: "image/webp" }),
          "avatar.webp"
        );
        const okRes = await fetch(uploadUrl, { method: "POST", body: okForm });
        assert.equal(okRes.status, 200);
        const okBody = await okRes.json();
        assert.equal(okBody.hasFile, true);
        assert.equal(okBody.name, "Nadia");
      } finally {
        await new Promise((resolve) => uploadServer.close(resolve));
      }
    });

    it("stores Cloudinary URL on registration and fails with 503 when Cloudinary is unconfigured", async () => {
      const origFindOne = User.findOne;
      const origCreate = User.create;
      const origCloudName = env.cloudinaryCloudName;
      const origCloudKey = env.cloudinaryApiKey;
      const origCloudSecret = env.cloudinaryApiSecret;

      User.findOne = async () => null;
      User.create = async (data) => new User(data);

      try {
        // Unconfigured Cloudinary fails honestly with 503 without creating user
        env.cloudinaryCloudName = "";
        env.cloudinaryApiKey = "";
        env.cloudinaryApiSecret = "";

        await assert.rejects(
          () =>
            registerUser(
              {
                name: "Photo Customer",
                email: "photo-cust@example.com",
                photoURL: "",
                password: "Password1",
                role: "customer",
              },
              {
                mimetype: "image/png",
                buffer: Buffer.from("png-bytes"),
              }
            ),
          { statusCode: 503 }
        );

        // Mocked Cloudinary uploader stores only resulting secure URL
        let capturedFolder = null;
        const created = await registerUser(
          {
            name: "Photo Customer",
            email: "photo-cust@example.com",
            photoURL: "",
            password: "Password1",
            role: "customer",
          },
          {
            mimetype: "image/png",
            buffer: Buffer.from("png-bytes"),
          },
          async (_file, opts) => {
            capturedFolder = opts?.folder;
            return {
              url: "https://res.cloudinary.com/demo/image/upload/v1/greenbasket/profiles/avatar.png",
              publicId: "greenbasket/profiles/avatar",
            };
          }
        );

        assert.equal(capturedFolder, "greenbasket/profiles");
        assert.equal(
          created.photoURL,
          "https://res.cloudinary.com/demo/image/upload/v1/greenbasket/profiles/avatar.png"
        );
      } finally {
        User.findOne = origFindOne;
        User.create = origCreate;
        env.cloudinaryCloudName = origCloudName;
        env.cloudinaryApiKey = origCloudKey;
        env.cloudinaryApiSecret = origCloudSecret;
      }
    });
  });
});
