import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { uploadSingleProductImage } from "../src/middlewares/upload.middleware.js";
import { Category } from "../src/models/Category.js";
import { Order } from "../src/models/Order.js";
import { Product } from "../src/models/Product.js";
import { Store } from "../src/models/Store.js";
import { User } from "../src/models/User.js";
import managerRoutes from "../src/routes/manager.routes.js";
import { uploadImageToCloudinary } from "../src/services/cloudinary.service.js";
import {
  createManagerProduct,
  deleteManagerProduct,
  getManagerOverviewStats,
  getManagerProductById,
  updateAssignedStoreDetails,
  updateManagerProduct,
  updateManagerProductStock,
  updateManagerProfile,
} from "../src/services/manager.service.js";
import { signAccessToken } from "../src/utils/jwt.js";
import {
  createManagerProductSchema,
  updateManagerProfileSchema,
  updateManagerStoreSchema,
} from "../src/validators/manager.validator.js";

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

describe("GreenBasket Step 5 — Store Manager Dashboard APIs & Store Isolation", () => {
  const origJwtSecret = env.jwtSecret;
  let origReadyStateDescriptor;

  before(() => {
    env.jwtSecret = "test-manager-jwt-secret-123456789";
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

  describe("1. Store Manager route protection & status/store guards", () => {
    it("blocks customer, admin, pending/inactive managers, and managers without an assigned store", async () => {
      origReadyStateDescriptor = Object.getOwnPropertyDescriptor(
        mongoose.connection,
        "readyState"
      );
      Object.defineProperty(mongoose.connection, "readyState", {
        configurable: true,
        get: () => 1,
      });

      const storeId = new mongoose.Types.ObjectId();

      const customer = new User({
        name: "Cust",
        email: "c@example.com",
        role: "customer",
        status: "active",
      });
      const admin = new User({
        name: "Adm",
        email: "a@example.com",
        role: "admin",
        status: "active",
      });
      const pendingMgr = new User({
        name: "Pending",
        email: "p@example.com",
        role: "store_manager",
        status: "pending",
        assignedStore: storeId,
      });
      const inactiveMgr = new User({
        name: "Inactive",
        email: "i@example.com",
        role: "store_manager",
        status: "inactive",
        assignedStore: storeId,
      });
      const unassignedMgr = new User({
        name: "Unassigned",
        email: "u@example.com",
        role: "store_manager",
        status: "active",
        assignedStore: null,
      });
      const validMgr = new User({
        name: "Valid Mgr",
        email: "v@example.com",
        role: "store_manager",
        status: "active",
        assignedStore: storeId,
      });

      const userMap = new Map([
        [customer._id.toString(), customer],
        [admin._id.toString(), admin],
        [pendingMgr._id.toString(), pendingMgr],
        [inactiveMgr._id.toString(), inactiveMgr],
        [unassignedMgr._id.toString(), unassignedMgr],
        [validMgr._id.toString(), validMgr],
      ]);

      const origUserFindById = User.findById;
      const origStoreFindById = Store.findById;

      User.findById = (id) => ({
        populate: () => ({
          lean: async () => {
            const doc = userMap.get(String(id));
            if (!doc) return null;
            return {
              ...doc.toObject(),
              assignedStore: doc.assignedStore
                ? { _id: storeId, name: "Store A", slug: "store-a", isActive: true }
                : null,
            };
          },
        }),
        then: (resolve, reject) =>
          Promise.resolve(userMap.get(String(id)) || null).then(resolve, reject),
      });

      Store.findById = () =>
        createChain({
          _id: storeId,
          name: "Store A",
          slug: "store-a",
          isActive: true,
        });

      const testApp = express();
      testApp.use(express.json());
      testApp.use("/api/manager", managerRoutes);
      testApp.use(errorMiddleware);

      const server = await new Promise((resolve) => {
        const s = testApp.listen(0, () => resolve(s));
      });

      try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        assert.equal((await fetch(`${baseUrl}/api/manager/store`)).status, 401);

        for (const blockedUser of [
          customer,
          admin,
          pendingMgr,
          inactiveMgr,
          unassignedMgr,
        ]) {
          const res = await fetch(`${baseUrl}/api/manager/store`, {
            headers: {
              Authorization: `Bearer ${signAccessToken(blockedUser)}`,
            },
          });
          assert.equal(res.status, 403);
        }

        const okRes = await fetch(`${baseUrl}/api/manager/store`, {
          headers: { Authorization: `Bearer ${signAccessToken(validMgr)}` },
        });
        assert.equal(okRes.status, 200);
        const body = await okRes.json();
        assert.equal(body.data.store.name, "Store A");
      } finally {
        User.findById = origUserFindById;
        Store.findById = origStoreFindById;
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

  describe("2. Manager overview aggregation (mocked Mongoose)", () => {
    it("aggregates store product/inventory/order counts and paid store sales", async () => {
      const storeId = new mongoose.Types.ObjectId();
      const origStoreFindById = Store.findById;
      const origProdAgg = Product.aggregate;
      const origOrderAgg = Order.aggregate;

      let aggCall = 0;
      let orderAggCall = 0;
      Store.findById = () =>
        createChain({
          _id: storeId,
          name: "Harvest Valley",
          slug: "harvest-valley",
          isActive: true,
        });
      Product.aggregate = async () => {
        aggCall += 1;
        if (aggCall === 1) {
          return [
            {
              totalProducts: 12,
              availableProducts: 10,
              lowStockProducts: 3,
              outOfStockProducts: 2,
            },
          ];
        }
        return [{ category: "Fresh Vegetables", products: 7 }];
      };
      Order.aggregate = async () => {
        orderAggCall += 1;
        if (orderAggCall === 1) {
          return [{ totalOrders: 8, pendingOrders: 2, completedOrders: 5 }];
        }
        return [{ totalSales: 1450 }];
      };

      try {
        const overview = await getManagerOverviewStats(storeId.toString());
        assert.equal(overview.lowStockThreshold, env.lowStockThreshold);
        assert.equal(overview.metrics.totalProducts, 12);
        assert.equal(overview.metrics.availableProducts, 10);
        assert.equal(overview.metrics.lowStockProducts, 3);
        assert.equal(overview.metrics.outOfStockProducts, 2);
        assert.equal(overview.modules.ordersReady, true);
        assert.equal(overview.metrics.totalOrders, 8);
        assert.equal(overview.metrics.pendingOrders, 2);
        assert.equal(overview.metrics.completedOrders, 5);
        assert.equal(
          overview.metrics.totalSales,
          overview.modules.paymentsReady ? 1450 : null
        );
      } finally {
        Store.findById = origStoreFindById;
        Product.aggregate = origProdAgg;
        Order.aggregate = origOrderAgg;
      }
    });
  });

  describe("3. Product validation & image upload validation", () => {
    it("rejects discountPrice > regularPrice and untrusted client store fields", () => {
      assert.throws(() =>
        createManagerProductSchema.parse({
          name: "Tomato",
          description: "Fresh red tomato",
          category: new mongoose.Types.ObjectId().toString(),
          unit: "1 kg",
          regularPrice: 100,
          discountPrice: 120,
          stockQuantity: 10,
        })
      );

      assert.throws(() =>
        createManagerProductSchema.parse({
          name: "Tomato",
          description: "Fresh red tomato",
          category: new mongoose.Types.ObjectId().toString(),
          unit: "1 kg",
          regularPrice: 100,
          stockQuantity: 10,
          store: new mongoose.Types.ObjectId().toString(),
        })
      );
    });

    it("rejects unsupported file types in upload middleware and fails honestly when Cloudinary is unconfigured", async () => {
      const uploadApp = express();
      uploadApp.post("/upload", uploadSingleProductImage, (_req, res) =>
        res.json({ ok: true })
      );
      uploadApp.use(errorMiddleware);

      const server = await new Promise((resolve) => {
        const s = uploadApp.listen(0, () => resolve(s));
      });

      const origCloudName = env.cloudinaryCloudName;
      const origApiKey = env.cloudinaryApiKey;
      const origApiSecret = env.cloudinaryApiSecret;

      try {
        const form = new FormData();
        form.append(
          "image",
          new Blob(["not-an-image"], { type: "application/pdf" }),
          "doc.pdf"
        );
        const res = await fetch(
          `http://127.0.0.1:${server.address().port}/upload`,
          {
            method: "POST",
            body: form,
          }
        );
        assert.equal(res.status, 400);

        env.cloudinaryCloudName = "";
        env.cloudinaryApiKey = "";
        env.cloudinaryApiSecret = "";

        await assert.rejects(
          () =>
            uploadImageToCloudinary({
              buffer: Buffer.from("fake"),
              mimetype: "image/png",
            }),
          { statusCode: 503 }
        );
      } finally {
        env.cloudinaryCloudName = origCloudName;
        env.cloudinaryApiKey = origApiKey;
        env.cloudinaryApiSecret = origApiSecret;
        await new Promise((resolve) => server.close(resolve));
      }
    });
  });

  describe("4. Product CRUD, stock updates & cross-store isolation (mocked DB)", () => {
    it("creates, updates, updates stock, deletes own-store product, and blocks cross-store access", async () => {
      const storeA = new mongoose.Types.ObjectId();
      const categoryId = new mongoose.Types.ObjectId();
      const prodId = new mongoose.Types.ObjectId();

      const productDoc = new Product({
        _id: prodId,
        name: "Organic Carrots",
        description: "Fresh crunch carrots",
        image: "https://res.cloudinary.com/demo/image/upload/carrots.jpg",
        category: categoryId,
        store: storeA,
        unit: "1 kg",
        regularPrice: 90,
        discountPrice: 75,
        stockQuantity: 15,
        isAvailable: true,
      });
      productDoc.save = async () => productDoc;

      const origCatFindOne = Category.findOne;
      const origProdCreate = Product.create;
      const origProdFindOne = Product.findOne;
      const origProdDelete = Product.findOneAndDelete;

      Category.findOne = () => createChain({ _id: categoryId, isActive: true });
      Product.create = async (data) => {
        assert.equal(data.store, storeA.toString());
        return productDoc;
      };
      Product.findOne = (query) => {
        const matchesStore = String(query.store) === storeA.toString();
        const matchesId = String(query._id) === prodId.toString();
        if (matchesStore && matchesId) {
          return {
            populate() {
              return this;
            },
            lean: async () => productDoc.toObject(),
            then: (resolve, reject) =>
              Promise.resolve(productDoc).then(resolve, reject),
          };
        }
        return {
          populate() {
            return this;
          },
          lean: async () => null,
          then: (resolve, reject) => Promise.resolve(null).then(resolve, reject),
        };
      };
      Product.findOneAndDelete = async (query) => {
        if (
          String(query.store) === storeA.toString() &&
          String(query._id) === prodId.toString()
        ) {
          return productDoc;
        }
        return null;
      };

      try {
        const created = await createManagerProduct(
          storeA.toString(),
          {
            name: "Organic Carrots",
            description: "Fresh crunch carrots",
            category: categoryId.toString(),
            unit: "1 kg",
            regularPrice: 90,
            discountPrice: 75,
            stockQuantity: 15,
          },
          { buffer: Buffer.from("img"), mimetype: "image/jpeg" },
          async () => ({
            url: "https://res.cloudinary.com/demo/image/upload/carrots.jpg",
            publicId: "carrots",
          })
        );
        assert.equal(created.name, "Organic Carrots");
        assert.equal(created.stockStatus, "in_stock");

        // Cross-store read rejected
        const otherStore = new mongoose.Types.ObjectId().toString();
        await assert.rejects(
          () => getManagerProductById(otherStore, prodId.toString()),
          { statusCode: 404 }
        );

        // Update product
        const updated = await updateManagerProduct(
          storeA.toString(),
          prodId.toString(),
          { regularPrice: 100, discountPrice: 85 }
        );
        assert.equal(updated.regularPrice, 100);
        assert.equal(updated.discountPrice, 85);

        // Stock update -> low stock then out of stock
        const lowStock = await updateManagerProductStock(
          storeA.toString(),
          prodId.toString(),
          { stockQuantity: 5 }
        );
        assert.equal(lowStock.stockStatus, "low_stock");
        assert.equal(lowStock.isAvailable, true);

        const outStock = await updateManagerProductStock(
          storeA.toString(),
          prodId.toString(),
          { stockQuantity: 0 }
        );
        assert.equal(outStock.stockStatus, "out_of_stock");
        assert.equal(outStock.isAvailable, false);

        // Cross-store delete rejected
        await assert.rejects(
          () => deleteManagerProduct(otherStore, prodId.toString()),
          { statusCode: 404 }
        );

        // Own-store delete succeeds
        const deleted = await deleteManagerProduct(
          storeA.toString(),
          prodId.toString()
        );
        assert.equal(deleted.id, prodId.toString());
      } finally {
        Category.findOne = origCatFindOne;
        Product.create = origProdCreate;
        Product.findOne = origProdFindOne;
        Product.findOneAndDelete = origProdDelete;
      }
    });
  });

  describe("5. Store ownership & profile update restrictions", () => {
    it("prevents Store Manager from altering isActive, manager, or slug on store", async () => {
      assert.throws(() =>
        updateManagerStoreSchema.parse({ name: "My Store", isActive: false })
      );
      assert.throws(() =>
        updateManagerStoreSchema.parse({
          name: "My Store",
          manager: new mongoose.Types.ObjectId().toString(),
        })
      );

      const storeId = new mongoose.Types.ObjectId();
      const storeDoc = new Store({
        _id: storeId,
        name: "Old Name",
        slug: "old-name",
        isActive: true,
      });
      storeDoc.save = async () => storeDoc;

      const origFindById = Store.findById;
      Store.findById = async () => storeDoc;

      try {
        const updated = await updateAssignedStoreDetails(storeId.toString(), {
          name: "Fresh Mart Dhaka",
        });
        assert.equal(updated.name, "Fresh Mart Dhaka");
        assert.equal(updated.isActive, true);
      } finally {
        Store.findById = origFindById;
      }
    });

    it("prevents Store Manager profile updates from changing role, status, or assignedStore", async () => {
      assert.throws(() =>
        updateManagerProfileSchema.parse({ name: "Mgr", role: "admin" })
      );
      assert.throws(() =>
        updateManagerProfileSchema.parse({
          name: "Mgr",
          assignedStore: new mongoose.Types.ObjectId().toString(),
        })
      );

      const storeId = new mongoose.Types.ObjectId();
      const mgrDoc = new User({
        name: "Old Mgr",
        email: "mgr@example.com",
        role: "store_manager",
        status: "active",
        assignedStore: storeId,
      });
      mgrDoc.save = async () => mgrDoc;

      const origFindById = User.findById;
      User.findById = (id) => ({
        populate: () => ({
          lean: async () => ({
            ...mgrDoc.toObject(),
            assignedStore: {
              _id: storeId,
              name: "Store A",
              slug: "store-a",
              isActive: true,
            },
          }),
        }),
        then: (resolve, reject) =>
          Promise.resolve(
            String(id) === mgrDoc._id.toString() ? mgrDoc : null
          ).then(resolve, reject),
      });

      try {
        const profile = await updateManagerProfile(mgrDoc._id.toString(), {
          name: "Updated Mgr",
          photoURL: "https://example.com/mgr.png",
        });
        assert.equal(profile.name, "Updated Mgr");
        assert.equal(profile.role, "store_manager");
        assert.equal(profile.assignedStore.name, "Store A");
      } finally {
        User.findById = origFindById;
      }
    });
  });
});
