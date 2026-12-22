import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { Cart } from "../src/models/Cart.js";
import { Order } from "../src/models/Order.js";
import { Product } from "../src/models/Product.js";
import { User } from "../src/models/User.js";
import cartRoutes from "../src/routes/cart.routes.js";
import customerRoutes from "../src/routes/customer.routes.js";
import {
  addCartItem,
  hydrateCartDTO,
  removeCartItem,
  updateCartItemQuantity,
} from "../src/services/cart.service.js";
import {
  getManagerOrderById,
  updateManagerOrderStatus,
} from "../src/services/manager.service.js";
import {
  cancelCustomerOrder,
  checkoutCustomerCart,
  getCustomerOrderById,
  updateCustomerProfile,
} from "../src/services/order.service.js";
import { signAccessToken } from "../src/utils/jwt.js";
import { addCartItemSchema } from "../src/validators/cart.validator.js";
import {
  checkoutSchema,
  updateCustomerProfileSchema,
} from "../src/validators/customer.validator.js";
import { updateManagerOrderStatusSchema } from "../src/validators/manager.validator.js";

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

describe("GreenBasket Step 6 — Customer Dashboard, Persistent Cart & Multi-Store Orders", () => {
  const origJwtSecret = env.jwtSecret;
  let origReadyStateDescriptor;

  before(() => {
    env.jwtSecret = "test-step6-jwt-secret-123456789";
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

  describe("1. Role access restrictions on /api/cart and /api/customer", () => {
    it("allows only active customers and blocks guests, admins, and store managers", async () => {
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
        email: "cust6@example.com",
        role: "customer",
        status: "active",
      });
      const admin = new User({
        name: "Adm",
        email: "adm6@example.com",
        role: "admin",
        status: "active",
      });
      const manager = new User({
        name: "Mgr",
        email: "mgr6@example.com",
        role: "store_manager",
        status: "active",
      });

      const userMap = new Map([
        [customer._id.toString(), customer],
        [admin._id.toString(), admin],
        [manager._id.toString(), manager],
      ]);

      const origFindById = User.findById;
      const origCartFindOne = Cart.findOne;
      User.findById = async (id) => userMap.get(String(id)) || null;
      Cart.findOne = () => createChain(null);

      const testApp = express();
      testApp.use(express.json());
      testApp.use("/api/cart", cartRoutes);
      testApp.use("/api/customer", customerRoutes);
      testApp.use(errorMiddleware);

      const server = await new Promise((resolve) => {
        const s = testApp.listen(0, () => resolve(s));
      });

      try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        assert.equal((await fetch(`${baseUrl}/api/cart`)).status, 401);
        assert.equal(
          (await fetch(`${baseUrl}/api/customer/overview`)).status,
          401
        );

        for (const nonCust of [admin, manager]) {
          const token = signAccessToken(nonCust);
          assert.equal(
            (
              await fetch(`${baseUrl}/api/cart`, {
                headers: { Authorization: `Bearer ${token}` },
              })
            ).status,
            403
          );
          assert.equal(
            (
              await fetch(`${baseUrl}/api/customer/profile`, {
                headers: { Authorization: `Bearer ${token}` },
              })
            ).status,
            403
          );
        }

        const custRes = await fetch(`${baseUrl}/api/cart`, {
          headers: { Authorization: `Bearer ${signAccessToken(customer)}` },
        });
        assert.equal(custRes.status, 200);
        const body = await custRes.json();
        assert.equal(body.data.cart.summary.totalItemsCount, 0);
      } finally {
        User.findById = origFindById;
        Cart.findOne = origCartFindOne;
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

  describe("2. Cart validation, CRUD, stock checks & server-side pricing", () => {
    it("rejects invalid productIds and invalid quantities via Zod", () => {
      assert.throws(() =>
        addCartItemSchema.parse({ productId: "bad-id", quantity: 1 })
      );
      assert.throws(() =>
        addCartItemSchema.parse({
          productId: new mongoose.Types.ObjectId().toString(),
          quantity: 0,
        })
      );
    });

    it("adds, merges duplicates, updates quantity, removes items, and rejects insufficient stock", async () => {
      const customerId = new mongoose.Types.ObjectId().toString();
      const prodId = new mongoose.Types.ObjectId();
      const storeId = new mongoose.Types.ObjectId();
      const catId = new mongoose.Types.ObjectId();

      const productDoc = {
        _id: prodId,
        name: "Organic Tomatoes",
        image: "https://example.com/t.jpg",
        unit: "1 kg",
        regularPrice: 120,
        discountPrice: 100,
        stockQuantity: 4,
        isAvailable: true,
        store: { _id: storeId, name: "Store A", slug: "store-a", isActive: true },
        category: { _id: catId, name: "Veg", slug: "veg", isActive: true },
      };

      const cartDoc = new Cart({ customer: customerId, items: [] });
      cartDoc.save = async () => cartDoc;

      const origCartFindOne = Cart.findOne;
      const origProdFindById = Product.findById;

      Cart.findOne = () => ({
        populate: () => ({
          lean: async () => ({
            ...cartDoc.toObject(),
            items: cartDoc.items.map((it) => ({
              product: productDoc,
              quantity: it.quantity,
            })),
          }),
        }),
        then: (resolve, reject) => Promise.resolve(cartDoc).then(resolve, reject),
      });
      Product.findById = () => createChain(productDoc);

      try {
        const afterAdd = await addCartItem(customerId, {
          productId: prodId.toString(),
          quantity: 2,
        });
        assert.equal(afterAdd.summary.totalItemsCount, 2);
        assert.equal(afterAdd.summary.subtotal, 240);
        assert.equal(afterAdd.summary.discountAmount, 40);

        // Adding same product merges quantity instead of duplicating row
        const afterMerge = await addCartItem(customerId, {
          productId: prodId.toString(),
          quantity: 1,
        });
        assert.equal(afterMerge.items.length, 1);
        assert.equal(afterMerge.summary.totalItemsCount, 3);

        // Exceeding stock fails
        await assert.rejects(
          () => updateCartItemQuantity(customerId, prodId.toString(), 5),
          { statusCode: 400 }
        );

        const afterRemove = await removeCartItem(customerId, prodId.toString());
        assert.equal(afterRemove.items.length, 0);
      } finally {
        Cart.findOne = origCartFindOne;
        Product.findById = origProdFindById;
      }
    });

    it("calculates store-grouped subtotals, discounts, delivery charges, and unavailable flags", () => {
      const store1 = new mongoose.Types.ObjectId();
      const store2 = new mongoose.Types.ObjectId();
      const cat = { _id: new mongoose.Types.ObjectId(), name: "Food", slug: "food", isActive: true };

      const hydrated = hydrateCartDTO({
        items: [
          {
            quantity: 2,
            product: {
              _id: new mongoose.Types.ObjectId(),
              name: "Rice 5kg",
              image: "https://example.com/r.jpg",
              unit: "5 kg",
              regularPrice: 600,
              discountPrice: 550, // net 1100 >= 1000 -> free delivery for store1
              stockQuantity: 10,
              isAvailable: true,
              store: { _id: store1, name: "Store One", slug: "s1", isActive: true },
              category: cat,
            },
          },
          {
            quantity: 1,
            product: {
              _id: new mongoose.Types.ObjectId(),
              name: "Fresh Milk",
              image: "https://example.com/m.jpg",
              unit: "1 L",
              regularPrice: 110,
              discountPrice: null, // net 110 < 1000 -> 60 delivery for store2
              stockQuantity: 5,
              isAvailable: true,
              store: { _id: store2, name: "Store Two", slug: "s2", isActive: true },
              category: cat,
            },
          },
        ],
      });

      assert.equal(hydrated.storeGroups.length, 2);
      assert.equal(hydrated.summary.subtotal, 1310);
      assert.equal(hydrated.summary.discountAmount, 100);
      assert.equal(hydrated.summary.deliveryCharge, 60);
      assert.equal(hydrated.summary.totalPayable, 1270);
      assert.equal(hydrated.summary.hasUnavailableItems, false);
    });
  });

  describe("3. Multi-store checkout, atomicity, stock decrement & idempotency", () => {
    it("creates separate store orders sharing checkoutGroupId, decrements stock, and clears cart only on success", async () => {
      const customerId = new mongoose.Types.ObjectId().toString();
      const store1Id = new mongoose.Types.ObjectId();
      const store2Id = new mongoose.Types.ObjectId();
      const prod1Id = new mongoose.Types.ObjectId();
      const prod2Id = new mongoose.Types.ObjectId();
      const catId = new mongoose.Types.ObjectId();

      const prod1 = {
        _id: prod1Id,
        name: "Store1 Apples",
        image: "https://example.com/a.jpg",
        unit: "1 kg",
        regularPrice: 200,
        discountPrice: 180,
        stockQuantity: 2,
        isAvailable: true,
        store: { _id: store1Id, name: "Store 1", slug: "s1", isActive: true },
        category: { _id: catId, name: "Fruits", slug: "fruits", isActive: true },
      };
      const prod2 = {
        _id: prod2Id,
        name: "Store2 Milk",
        image: "https://example.com/m.jpg",
        unit: "1 L",
        regularPrice: 100,
        discountPrice: null,
        stockQuantity: 5,
        isAvailable: true,
        store: { _id: store2Id, name: "Store 2", slug: "s2", isActive: true },
        category: { _id: catId, name: "Dairy", slug: "dairy", isActive: true },
      };

      const origCartFindOne = Cart.findOne;
      const origCartUpdate = Cart.findOneAndUpdate;
      const origProdFind = Product.find;
      const origProdFindOneAndUpdate = Product.findOneAndUpdate;
      const origProdFindByIdAndUpdate = Product.findByIdAndUpdate;
      const origOrderFind = Order.find;
      const origOrderInsertMany = Order.insertMany;
      const origStartSession = mongoose.startSession;

      let insertedOrders = [];
      let cartCleared = false;

      Cart.findOne = () =>
        createChain({
          customer: customerId,
          items: [
            { product: prod1Id, quantity: 2 },
            { product: prod2Id, quantity: 1 },
          ],
        });
      Cart.findOneAndUpdate = async () => {
        cartCleared = true;
        return { customer: customerId, items: [] };
      };
      Product.find = () => createChain([prod1, prod2]);
      Product.findOneAndUpdate = async (query, update) => {
        const target =
          String(query._id) === prod1Id.toString() ? prod1 : prod2;
        const dec = Math.abs(update.$inc.stockQuantity);
        if (target.stockQuantity < dec) return null;
        target.stockQuantity -= dec;
        return target;
      };
      Product.findByIdAndUpdate = async (id, update) => {
        if (String(id) === prod1Id.toString() && update.$set) {
          prod1.isAvailable = update.$set.isAvailable;
        }
      };

      let orderFindCalls = 0;
      Order.find = () => {
        orderFindCalls += 1;
        // 1st call: idempotency check -> empty; 2nd call: return inserted orders; 3rd call: idempotent replay
        if (orderFindCalls === 1) return createChain([]);
        return createChain(insertedOrders);
      };
      Order.insertMany = async (payloads) => {
        insertedOrders = payloads.map((p) => ({
          ...p,
          _id: new mongoose.Types.ObjectId(),
          createdAt: new Date(),
          updatedAt: new Date(),
        }));
        return insertedOrders;
      };
      mongoose.startSession = async () => ({
        withTransaction: async (fn) => fn(),
        endSession: async () => {},
      });

      try {
        const res = await checkoutCustomerCart(customerId, {
          recipientName: "Nadia Karim",
          contactNumber: "+8801700000000",
          deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
          postcode: "1205",
          deliveryNotes: "Ring bell",
          idempotencyKey: "chk-unique-key-1234",
        });

        assert.equal(res.orders.length, 2);
        assert.equal(
          res.orders[0].checkoutGroupId,
          res.orders[1].checkoutGroupId
        );
        assert.equal(res.orders[0].deliveryInfo.postcode, "1205");
        assert.equal(res.orders[1].deliveryInfo.postcode, "1205");
        assert.notEqual(res.orders[0].orderNumber, res.orders[1].orderNumber);
        assert.equal(res.orders[0].orderStatus, "pending");
        assert.equal(res.orders[0].paymentStatus, "unpaid");
        assert.equal(prod1.stockQuantity, 0);
        assert.equal(prod1.isAvailable, false);
        assert.equal(prod2.stockQuantity, 4);
        assert.equal(cartCleared, true);

        // Idempotent replay prevents duplicate orders & double stock decrement
        const replay = await checkoutCustomerCart(customerId, {
          recipientName: "Nadia Karim",
          contactNumber: "+8801700000000",
          deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
          postcode: "1205",
          idempotencyKey: "chk-unique-key-1234",
        });
        assert.equal(replay.duplicatePrevented, true);
        assert.equal(prod2.stockQuantity, 4);
      } finally {
        Cart.findOne = origCartFindOne;
        Cart.findOneAndUpdate = origCartUpdate;
        Product.find = origProdFind;
        Product.findOneAndUpdate = origProdFindOneAndUpdate;
        Product.findByIdAndUpdate = origProdFindByIdAndUpdate;
        Order.find = origOrderFind;
        Order.insertMany = origOrderInsertMany;
        mongoose.startSession = origStartSession;
      }
    });

    it("rolls back stock and preserves cart when compensated fallback encounters failure", async () => {
      const customerId = new mongoose.Types.ObjectId().toString();
      const store1Id = new mongoose.Types.ObjectId();
      const prod1Id = new mongoose.Types.ObjectId();
      const prod1 = {
        _id: prod1Id,
        name: "Bananas",
        image: "https://example.com/b.jpg",
        unit: "1 dozen",
        regularPrice: 120,
        discountPrice: null,
        stockQuantity: 5,
        isAvailable: true,
        store: { _id: store1Id, name: "Store 1", slug: "s1", isActive: true },
        category: { _id: new mongoose.Types.ObjectId(), name: "Fruit", slug: "f", isActive: true },
      };

      const origCartFindOne = Cart.findOne;
      const origCartUpdate = Cart.findOneAndUpdate;
      const origProdFind = Product.find;
      const origProdFindOneAndUpdate = Product.findOneAndUpdate;
      const origProdFindByIdAndUpdate = Product.findByIdAndUpdate;
      const origOrderInsertMany = Order.insertMany;
      const origStartSession = mongoose.startSession;

      let cartCleared = false;
      Cart.findOne = () =>
        createChain({
          customer: customerId,
          items: [{ product: prod1Id, quantity: 2 }],
        });
      Cart.findOneAndUpdate = async () => {
        cartCleared = true;
      };
      Product.find = () => createChain([prod1]);
      Product.findOneAndUpdate = async (_q, update) => {
        prod1.stockQuantity += update.$inc.stockQuantity;
        return prod1;
      };
      Product.findByIdAndUpdate = async (_id, update) => {
        if (update.$inc?.stockQuantity) {
          prod1.stockQuantity += update.$inc.stockQuantity;
        }
        if (update.$set?.isAvailable !== undefined) {
          prod1.isAvailable = update.$set.isAvailable;
        }
      };
      mongoose.startSession = async () => ({
        withTransaction: async () => {
          const err = new Error(
            "Transaction numbers are only allowed on a replica set member or mongos"
          );
          err.code = 20;
          throw err;
        },
        endSession: async () => {},
      });
      Order.insertMany = async () => {
        throw new Error("Simulated insert failure");
      };

      try {
        await assert.rejects(() =>
          checkoutCustomerCart(customerId, {
            recipientName: "Nadia",
            contactNumber: "+8801700000000",
            deliveryAddress: "House 12, Road 4, Dhaka",
            postcode: "1205",
          })
        );
        // Stock restored to 5 and cart NOT cleared
        assert.equal(prod1.stockQuantity, 5);
        assert.equal(cartCleared, false);
      } finally {
        Cart.findOne = origCartFindOne;
        Cart.findOneAndUpdate = origCartUpdate;
        Product.find = origProdFind;
        Product.findOneAndUpdate = origProdFindOneAndUpdate;
        Product.findByIdAndUpdate = origProdFindByIdAndUpdate;
        Order.insertMany = origOrderInsertMany;
        mongoose.startSession = origStartSession;
      }
    });

    it("requires and validates postcode in checkoutSchema for all new checkouts", () => {
      const missing = checkoutSchema.safeParse({
        recipientName: "Nadia Karim",
        contactNumber: "+8801700000000",
        deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
      });
      assert.equal(missing.success, false);

      const invalid = checkoutSchema.safeParse({
        recipientName: "Nadia Karim",
        contactNumber: "+8801700000000",
        deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
        postcode: "12",
      });
      assert.equal(invalid.success, false);

      const valid = checkoutSchema.safeParse({
        recipientName: "Nadia Karim",
        contactNumber: "+8801700000000",
        deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
        postcode: " 1205 ",
      });
      assert.equal(valid.success, true);
      assert.equal(valid.data.postcode, "1205");
    });
  });

  describe("4. Customer order ownership, pending-only cancel, Manager status transitions & profile safety", () => {
    it("enforces customer order ownership and single stock restoration on pending cancel", async () => {
      const custA = new mongoose.Types.ObjectId();
      const custB = new mongoose.Types.ObjectId();
      const orderId = new mongoose.Types.ObjectId();
      const prodId = new mongoose.Types.ObjectId();
      let prodStock = 3;

      const orderDoc = {
        _id: orderId,
        orderNumber: "GB-20261217-AAAAAA",
        checkoutGroupId: "CHK-20261217-111111",
        customer: custA,
        store: new mongoose.Types.ObjectId(),
        items: [{ product: prodId, quantity: 2 }],
        deliveryInfo: {
          recipientName: "Cust A",
          contactNumber: "01700000000",
          deliveryAddress: "Dhaka",
        },
        subtotal: 200,
        discountAmount: 0,
        deliveryCharge: 60,
        totalAmount: 260,
        orderStatus: "pending",
        paymentStatus: "unpaid",
        stockRestored: false,
      };

      const origOrderFindOne = Order.findOne;
      const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
      const origProdFindByIdAndUpdate = Product.findByIdAndUpdate;

      Order.findOne = (query) => {
        const match =
          String(query._id) === orderId.toString() &&
          String(query.customer) === custA.toString();
        return createChain(match ? orderDoc : null);
      };
      Order.findOneAndUpdate = (query) => {
        if (
          String(query._id) === orderId.toString() &&
          String(query.customer) === custA.toString() &&
          query.orderStatus === "pending" &&
          orderDoc.stockRestored === false
        ) {
          orderDoc.orderStatus = "cancelled";
          orderDoc.stockRestored = true;
          return {
            populate: async () => ({
              ...orderDoc,
              toObject: () => orderDoc,
            }),
          };
        }
        return { populate: async () => null };
      };
      Product.findByIdAndUpdate = async (_id, update) => {
        prodStock += update.$inc.stockQuantity;
      };

      try {
        // Customer B cannot access Customer A's order
        await assert.rejects(
          () => getCustomerOrderById(custB.toString(), orderId.toString()),
          { statusCode: 404 }
        );

        // Customer A cancels pending order -> stock restored once
        const cancelled = await cancelCustomerOrder(
          custA.toString(),
          orderId.toString()
        );
        assert.equal(cancelled.orderStatus, "cancelled");
        assert.equal(prodStock, 5);

        // Second cancel rejected without double stock restoration
        await assert.rejects(
          () => cancelCustomerOrder(custA.toString(), orderId.toString()),
          { statusCode: 400 }
        );
        assert.equal(prodStock, 5);
      } finally {
        Order.findOne = origOrderFindOne;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        Product.findByIdAndUpdate = origProdFindByIdAndUpdate;
      }
    });

    it("enforces store isolation and valid status transitions for Store Manager orders", async () => {
      const storeA = new mongoose.Types.ObjectId();
      const storeB = new mongoose.Types.ObjectId();
      const orderId = new mongoose.Types.ObjectId();

      const orderDoc = {
        _id: orderId,
        orderNumber: "GB-20261217-BBBBBB",
        checkoutGroupId: "CHK-20261217-222222",
        customer: new mongoose.Types.ObjectId(),
        store: storeA,
        items: [{ product: new mongoose.Types.ObjectId(), quantity: 1 }],
        deliveryInfo: {
          recipientName: "Customer",
          contactNumber: "01711111111",
          deliveryAddress: "Gulshan, Dhaka",
        },
        subtotal: 100,
        discountAmount: 0,
        deliveryCharge: 60,
        totalAmount: 160,
        orderStatus: "pending",
        paymentStatus: "unpaid",
        stockRestored: false,
      };

      const origOrderFindOne = Order.findOne;
      const origOrderUpdate = Order.findOneAndUpdate;

      Order.findOne = (query) => {
        const match =
          String(query._id) === orderId.toString() &&
          String(query.store) === storeA.toString();
        return createChain(match ? orderDoc : null);
      };
      Order.findOneAndUpdate = (query, update) => {
        if (
          String(query._id) === orderId.toString() &&
          String(query.store) === storeA.toString()
        ) {
          orderDoc.orderStatus = update.$set.orderStatus;
          return {
            populate() {
              return this;
            },
            then: (resolve, reject) =>
              Promise.resolve({
                ...orderDoc,
                toObject: () => orderDoc,
              }).then(resolve, reject),
          };
        }
        return {
          populate() {
            return this;
          },
          then: (resolve, reject) => Promise.resolve(null).then(resolve, reject),
        };
      };

      try {
        // Cross-store read rejected
        await assert.rejects(
          () => getManagerOrderById(storeB.toString(), orderId.toString()),
          { statusCode: 404 }
        );

        // Invalid transition pending -> delivered rejected
        await assert.rejects(
          () =>
            updateManagerOrderStatus(
              storeA.toString(),
              orderId.toString(),
              "delivered"
            ),
          { statusCode: 400 }
        );

        // Valid transition pending -> confirmed succeeds
        const confirmed = await updateManagerOrderStatus(
          storeA.toString(),
          orderId.toString(),
          "confirmed"
        );
        assert.equal(confirmed.orderStatus, "confirmed");

        // Schema rejects manager tampering with paymentStatus or totalAmount
        assert.throws(() =>
          updateManagerOrderStatusSchema.parse({
            orderStatus: "confirmed",
            paymentStatus: "paid",
          })
        );
      } finally {
        Order.findOne = origOrderFindOne;
        Order.findOneAndUpdate = origOrderUpdate;
      }
    });

    it("rejects customer profile privilege escalation attempts", () => {
      assert.throws(() =>
        updateCustomerProfileSchema.parse({ name: "User", role: "admin" })
      );
      assert.throws(() =>
        updateCustomerProfileSchema.parse({
          name: "User",
          status: "inactive",
        })
      );
      assert.throws(() =>
        updateCustomerProfileSchema.parse({
          name: "User",
          assignedStore: new mongoose.Types.ObjectId().toString(),
        })
      );
    });

    it("updates customer profile photo via Cloudinary, allows reset, and fails 503 if unconfigured", async () => {
      const origFindById = User.findById;
      const origCloudName = env.cloudinaryCloudName;
      const origCloudKey = env.cloudinaryApiKey;
      const origCloudSecret = env.cloudinaryApiSecret;

      const customerDoc = new User({
        name: "Ayesha",
        email: "ayesha-profile@example.com",
        role: "customer",
        status: "active",
        photoURL: "https://example.com/old.jpg",
      });
      customerDoc.save = async () => customerDoc;

      User.findById = async () => customerDoc;

      try {
        env.cloudinaryCloudName = "";
        env.cloudinaryApiKey = "";
        env.cloudinaryApiSecret = "";

        await assert.rejects(
          () =>
            updateCustomerProfile(
              customerDoc._id.toString(),
              { name: "Ayesha" },
              {
                mimetype: "image/jpeg",
                buffer: Buffer.from("jpg-bytes"),
              }
            ),
          { statusCode: 503 }
        );
        assert.equal(customerDoc.photoURL, "https://example.com/old.jpg");

        // Successful upload updates photoURL to Cloudinary URL
        const updated = await updateCustomerProfile(
          customerDoc._id.toString(),
          { name: "Ayesha Rahman" },
          {
            mimetype: "image/jpeg",
            buffer: Buffer.from("jpg-bytes"),
          },
          async () => ({
            url: "https://res.cloudinary.com/demo/image/upload/v1/greenbasket/profiles/new.jpg",
            publicId: "greenbasket/profiles/new",
          })
        );
        assert.equal(updated.name, "Ayesha Rahman");
        assert.equal(
          updated.photoURL,
          "https://res.cloudinary.com/demo/image/upload/v1/greenbasket/profiles/new.jpg"
        );

        // Removing / resetting photo clears photoURL to empty string
        const reset = await updateCustomerProfile(customerDoc._id.toString(), {
          photoURL: "",
        });
        assert.equal(reset.photoURL, "");
      } finally {
        User.findById = origFindById;
        env.cloudinaryCloudName = origCloudName;
        env.cloudinaryApiKey = origCloudKey;
        env.cloudinaryApiSecret = origCloudSecret;
      }
    });
  });
});
