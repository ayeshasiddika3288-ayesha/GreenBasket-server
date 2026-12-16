import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import adminRoutes from "../src/routes/admin.routes.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { Product } from "../src/models/Product.js";
import { Order } from "../src/models/Order.js";
import { Payment } from "../src/models/Payment.js";
import { Store } from "../src/models/Store.js";
import { User } from "../src/models/User.js";
import { env } from "../src/config/env.js";
import {
  assignStoreToManager,
  createAdminStore,
  getAdminOverviewStats,
  listAdminTransactions,
  listStoreManagers,
  updateAdminProfile,
  updateAdminStoreStatus,
  updateStoreManagerStatus,
} from "../src/services/admin.service.js";
import { signAccessToken } from "../src/utils/jwt.js";
import { updateAdminProfileSchema } from "../src/validators/admin.validator.js";

const createChain = (result) => ({
  populate() {
    return this;
  },
  select() {
    return this;
  },
  sort() {
    return this;
  },
  skip() {
    return this;
  },
  limit() {
    return this;
  },
  lean: async () => result,
});

describe("GreenBasket Step 4 — Admin Dashboard APIs & RBAC", () => {
  const origJwtSecret = env.jwtSecret;
  let origReadyStateDescriptor;

  before(() => {
    env.jwtSecret = "test-admin-jwt-secret-123456789";
  });

  after(() => {
    env.jwtSecret = origJwtSecret;
    if (origReadyStateDescriptor) {
      Object.defineProperty(
        mongoose.connection,
        "readyState",
        origReadyStateDescriptor
      );
    }
  });

  describe("1. Admin-only route protection & unauthorized access rejection", () => {
    it("blocks unauthenticated, customer, store_manager, and inactive admin requests while allowing active admin", async () => {
      origReadyStateDescriptor = Object.getOwnPropertyDescriptor(
        mongoose.connection,
        "readyState"
      );
      Object.defineProperty(mongoose.connection, "readyState", {
        configurable: true,
        get: () => 1,
      });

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
      });
      const inactiveAdmin = new User({
        name: "Inactive Admin",
        email: "inadmin@example.com",
        role: "admin",
        status: "inactive",
      });
      const activeAdmin = new User({
        name: "Active Admin",
        email: "admin@example.com",
        role: "admin",
        status: "active",
      });

      const userMap = new Map([
        [customer._id.toString(), customer],
        [manager._id.toString(), manager],
        [inactiveAdmin._id.toString(), inactiveAdmin],
        [activeAdmin._id.toString(), activeAdmin],
      ]);

      const origFindById = User.findById;
      User.findById = async (id) => userMap.get(String(id)) || null;

      const testApp = express();
      testApp.use(express.json());
      testApp.use("/api/admin", adminRoutes);
      testApp.use(errorMiddleware);

      const server = await new Promise((resolve) => {
        const s = testApp.listen(0, () => resolve(s));
      });

      try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        const unauth = await fetch(`${baseUrl}/api/admin/profile`);
        assert.equal(unauth.status, 401);

        const custRes = await fetch(`${baseUrl}/api/admin/profile`, {
          headers: { Authorization: `Bearer ${signAccessToken(customer)}` },
        });
        assert.equal(custRes.status, 403);

        const mgrRes = await fetch(`${baseUrl}/api/admin/profile`, {
          headers: { Authorization: `Bearer ${signAccessToken(manager)}` },
        });
        assert.equal(mgrRes.status, 403);

        const inactRes = await fetch(`${baseUrl}/api/admin/profile`, {
          headers: { Authorization: `Bearer ${signAccessToken(inactiveAdmin)}` },
        });
        assert.equal(inactRes.status, 403);

        const adminRes = await fetch(`${baseUrl}/api/admin/profile`, {
          headers: { Authorization: `Bearer ${signAccessToken(activeAdmin)}` },
        });
        assert.equal(adminRes.status, 200);
        const body = await adminRes.json();
        assert.equal(body.data.profile.role, "admin");
      } finally {
        User.findById = origFindById;
        if (origReadyStateDescriptor) {
          Object.defineProperty(
            mongoose.connection,
            "readyState",
            origReadyStateDescriptor
          );
          origReadyStateDescriptor = null;
        }
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });

  describe("2. Overview aggregation logic (mocked Mongoose aggregations)", () => {
    it("aggregates user roles, stores, products, orders, and paid payment revenue", async () => {
      const origUserAgg = User.aggregate;
      const origStoreAgg = Store.aggregate;
      const origProductAgg = Product.aggregate;
      const origOrderAgg = Order.aggregate;
      const origPaymentAgg = Payment.aggregate;

      let productAggCalls = 0;
      User.aggregate = async () => [
        { _id: { role: "customer", status: "active" }, count: 24 },
        { _id: { role: "store_manager", status: "active" }, count: 3 },
        { _id: { role: "store_manager", status: "pending" }, count: 2 },
      ];
      Store.aggregate = async () => [
        { _id: true, count: 4 },
        { _id: false, count: 1 },
      ];
      Product.aggregate = async () => {
        productAggCalls += 1;
        if (productAggCalls === 1) {
          return [{ totalProducts: 40, availableProducts: 35 }];
        }
        return [
          { category: "Fresh Vegetables", products: 18 },
          { category: "Dairy & Eggs", products: 12 },
        ];
      };
      Order.aggregate = async () => [
        { totalOrders: 15, pendingOrders: 4, deliveredOrders: 9 },
      ];
      Payment.aggregate = async () => [{ totalRevenue: 4250 }];

      try {
        const overview = await getAdminOverviewStats();
        assert.equal(overview.metrics.totalCustomers, 24);
        assert.equal(overview.metrics.totalStoreManagers, 5);
        assert.equal(overview.metrics.totalStores, 5);
        assert.equal(overview.metrics.activeStores, 4);
        assert.equal(overview.metrics.inactiveStores, 1);
        assert.equal(overview.metrics.totalProducts, 40);
        assert.equal(overview.metrics.availableProducts, 35);
        assert.equal(overview.modules.ordersReady, true);
        assert.equal(overview.modules.paymentsReady, true);
        assert.equal(overview.metrics.totalOrders, 15);
        assert.equal(overview.metrics.pendingOrders, 4);
        assert.equal(overview.metrics.deliveredOrders, 9);
        assert.equal(overview.metrics.totalRevenue, 4250);
        assert.equal(overview.charts.productsByCategory.length, 2);
      } finally {
        User.aggregate = origUserAgg;
        Store.aggregate = origStoreAgg;
        Product.aggregate = origProductAgg;
        Order.aggregate = origOrderAgg;
        Payment.aggregate = origPaymentAgg;
      }
    });
  });

  describe("3. Store Manager listing, status & store assignment (mocked DB)", () => {
    it("lists and filters store managers without leaking passwordHash", async () => {
      const origCount = User.countDocuments;
      const origFind = User.find;
      let capturedFilter = null;

      User.countDocuments = async (filter) => {
        capturedFilter = filter;
        return 1;
      };
      User.find = () =>
        createChain([
          {
            _id: new mongoose.Types.ObjectId(),
            name: "Tariq Hasan",
            email: "tariq@store.com",
            role: "store_manager",
            status: "pending",
            assignedStore: null,
          },
        ]);

      try {
        const result = await listStoreManagers({
          search: "tariq",
          status: "pending",
          page: 1,
          limit: 10,
        });
        assert.equal(capturedFilter.role, "store_manager");
        assert.equal(capturedFilter.status, "pending");
        assert.equal(result.managers.length, 1);
        assert.equal("passwordHash" in result.managers[0], false);
      } finally {
        User.countDocuments = origCount;
        User.find = origFind;
      }
    });

    it("activates/deactivates a store manager and rejects non-manager users", async () => {
      const managerId = new mongoose.Types.ObjectId();
      const customerId = new mongoose.Types.ObjectId();
      const managerDoc = new User({
        _id: managerId,
        name: "Mgr",
        email: "mgr@store.com",
        role: "store_manager",
        status: "pending",
      });
      managerDoc.save = async () => managerDoc;

      const customerDoc = new User({
        _id: customerId,
        name: "Cust",
        email: "cust@store.com",
        role: "customer",
        status: "active",
      });

      const origFindById = User.findById;
      User.findById = (id) => ({
        populate: async () => {
          if (String(id) === managerId.toString()) return managerDoc;
          if (String(id) === customerId.toString()) return customerDoc;
          return null;
        },
      });

      try {
        const activated = await updateStoreManagerStatus(
          managerId.toString(),
          "active"
        );
        assert.equal(activated.status, "active");

        const deactivated = await updateStoreManagerStatus(
          managerId.toString(),
          "inactive"
        );
        assert.equal(deactivated.status, "inactive");

        await assert.rejects(
          () => updateStoreManagerStatus(customerId.toString(), "active"),
          { statusCode: 404 }
        );
      } finally {
        User.findById = origFindById;
      }
    });

    it("assigns a store safely and clears conflicting prior manager/store links", async () => {
      const store1Id = new mongoose.Types.ObjectId();
      const store2Id = new mongoose.Types.ObjectId();
      const mgr1Id = new mongoose.Types.ObjectId();
      const prevMgrId = new mongoose.Types.ObjectId();

      const mgr1 = new User({
        _id: mgr1Id,
        name: "Mgr 1",
        email: "mgr1@store.com",
        role: "store_manager",
        status: "pending",
        assignedStore: store1Id,
      });
      mgr1.save = async () => mgr1;

      const store2 = new Store({
        _id: store2Id,
        name: "Store Two",
        slug: "store-two",
        manager: prevMgrId,
        isActive: true,
      });
      store2.save = async () => store2;

      const updatesLog = [];
      const origUserFindById = User.findById;
      const origUserUpdate = User.findByIdAndUpdate;
      const origStoreFindById = Store.findById;
      const origStoreUpdate = Store.findByIdAndUpdate;

      User.findById = (id) => {
        const key = String(id);
        const doc = key === mgr1Id.toString() ? mgr1 : null;
        return {
          populate: () => ({
            lean: async () => ({
              ...mgr1.toObject(),
              assignedStore: {
                _id: store2Id,
                name: "Store Two",
                slug: "store-two",
                isActive: true,
              },
            }),
          }),
          then: (resolve, reject) => Promise.resolve(doc).then(resolve, reject),
        };
      };
      User.findByIdAndUpdate = async (id, update) => {
        updatesLog.push({ model: "User", id: String(id), update });
        if (String(id) === mgr1Id.toString() && update.$set?.status) {
          mgr1.status = update.$set.status;
        }
      };
      Store.findById = async (id) =>
        String(id) === store2Id.toString() ? store2 : null;
      Store.findByIdAndUpdate = async (id, update) => {
        updatesLog.push({ model: "Store", id: String(id), update });
      };

      try {
        const result = await assignStoreToManager(mgr1Id.toString(), {
          storeId: store2Id.toString(),
          activate: true,
        });

        assert.equal(result.assignedStore.name, "Store Two");
        assert.equal(store2.manager.toString(), mgr1Id.toString());
        assert.equal(mgr1.assignedStore.toString(), store2Id.toString());
        assert.equal(mgr1.status, "active");
        // Verified previous manager on store2 and previous store on mgr1 were cleared
        assert.ok(
          updatesLog.some(
            (u) => u.model === "User" && u.id === prevMgrId.toString()
          )
        );
        assert.ok(
          updatesLog.some(
            (u) => u.model === "Store" && u.id === store1Id.toString()
          )
        );
      } finally {
        User.findById = origUserFindById;
        User.findByIdAndUpdate = origUserUpdate;
        Store.findById = origStoreFindById;
        Store.findByIdAndUpdate = origStoreUpdate;
      }
    });
  });

  describe("4. Store creation, status updates, profile restrictions & transactions", () => {
    it("creates a store with unique slug and updates store active status", async () => {
      const storeId = new mongoose.Types.ObjectId();
      const createdDoc = new Store({
        _id: storeId,
        name: "Fresh Corner",
        slug: "fresh-corner",
        isActive: true,
      });
      createdDoc.save = async () => createdDoc;

      const origExists = Store.exists;
      const origCreate = Store.create;
      const origFindById = Store.findById;

      Store.exists = async () => false;
      Store.create = async (data) => {
        createdDoc.name = data.name;
        createdDoc.slug = data.slug;
        return createdDoc;
      };
      Store.findById = () => createChain(createdDoc.toObject());

      try {
        const store = await createAdminStore({
          name: "Fresh Corner",
          description: "Neighborhood store",
          isActive: true,
        });
        assert.equal(store.name, "Fresh Corner");
        assert.equal(store.slug, "fresh-corner");

        Store.findById = () => ({
          populate: async () => createdDoc,
        });
        const toggled = await updateAdminStoreStatus(storeId.toString(), false);
        assert.equal(toggled.isActive, false);
      } finally {
        Store.exists = origExists;
        Store.create = origCreate;
        Store.findById = origFindById;
      }
    });

    it("prevents Admin profile update from modifying role, status, or assignedStore", async () => {
      assert.throws(() =>
        updateAdminProfileSchema.parse({
          name: "Admin",
          role: "customer",
        })
      );
      assert.throws(() =>
        updateAdminProfileSchema.parse({
          name: "Admin",
          status: "inactive",
        })
      );

      const adminDoc = new User({
        name: "Old Admin",
        email: "admin@greenbasket.local",
        role: "admin",
        status: "active",
      });
      adminDoc.save = async () => adminDoc;

      const origFindById = User.findById;
      User.findById = async () => adminDoc;

      try {
        const updated = await updateAdminProfile(adminDoc._id.toString(), {
          name: "Updated Admin",
          photoURL: "https://example.com/admin.png",
        });
        assert.equal(updated.name, "Updated Admin");
        assert.equal(updated.photoURL, "https://example.com/admin.png");
        assert.equal(updated.role, "admin");
        assert.equal(updated.status, "active");
      } finally {
        User.findById = origFindById;
      }
    });

    it("filters transactions by paymentStatus, paymentMethod, and search", async () => {
      const origCount = Payment.countDocuments;
      const origFind = Payment.find;
      let capturedFilter = null;

      Payment.countDocuments = async (filter) => {
        capturedFilter = filter;
        return 1;
      };
      Payment.find = () =>
        createChain([
          {
            _id: new mongoose.Types.ObjectId(),
            transactionId: "GB-SSL-20261217-AABBCCDD",
            checkoutGroupId: "CHK-20261217-112233",
            orders: [{ orderNumber: "GB-20261217-01" }],
            customer: { name: "Nadia", email: "nadia@example.com" },
            paymentMethod: "sslcommerz",
            amount: 450,
            currency: "BDT",
            paymentStatus: "paid",
            paidAt: new Date("2026-12-16T10:00:00Z"),
            createdAt: new Date("2026-12-16T09:59:00Z"),
          },
        ]);

      try {
        const filtered = await listAdminTransactions({
          status: "paid",
          method: "sslcommerz",
          search: "GB-SSL",
          page: 1,
          limit: 10,
        });
        assert.equal(filtered.moduleReady, true);
        assert.equal(capturedFilter.paymentStatus, "paid");
        assert.equal(capturedFilter.paymentMethod, "sslcommerz");
        assert.equal(filtered.transactions.length, 1);
        assert.equal(
          filtered.transactions[0].transactionId,
          "GB-SSL-20261217-AABBCCDD"
        );
      } finally {
        Payment.countDocuments = origCount;
        Payment.find = origFind;
      }
    });
  });
});
