import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import express from "express";
import mongoose from "mongoose";
import { env } from "../src/config/env.js";
import { errorMiddleware } from "../src/middlewares/error.middleware.js";
import { Order } from "../src/models/Order.js";
import { Payment } from "../src/models/Payment.js";
import { User } from "../src/models/User.js";
import paymentRoutes from "../src/routes/payment.routes.js";
import { listAdminTransactions } from "../src/services/admin.service.js";
import { confirmManagerCodCollected } from "../src/services/manager.service.js";
import {
  handleSslcommerzCallback,
  initiateSslcommerzPayment,
  listCustomerPayments,
  selectCodPayment,
} from "../src/services/payment.service.js";
import { sslcommerzGateway } from "../src/services/sslcommerz.service.js";
import { signAccessToken } from "../src/utils/jwt.js";
import { checkoutGroupBodySchema } from "../src/validators/payment.validator.js";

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

describe("GreenBasket Step 7 — Payment Integration (SSLCommerz + COD)", () => {
  const origJwtSecret = env.jwtSecret;
  let origReadyStateDescriptor;

  before(() => {
    env.jwtSecret = "test-step7-payment-jwt-secret-123456";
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

  describe("1. Role access restrictions & Zod payload tampering protection", () => {
    it("blocks guests, admins, and store managers on customer payment routes", async () => {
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
        email: "p-cust@example.com",
        role: "customer",
        status: "active",
      });
      const admin = new User({
        name: "Adm",
        email: "p-adm@example.com",
        role: "admin",
        status: "active",
      });
      const manager = new User({
        name: "Mgr",
        email: "p-mgr@example.com",
        role: "store_manager",
        status: "active",
      });

      const userMap = new Map([
        [customer._id.toString(), customer],
        [admin._id.toString(), admin],
        [manager._id.toString(), manager],
      ]);

      const origFindById = User.findById;
      const origPaymentCount = Payment.countDocuments;
      const origPaymentFind = Payment.find;
      User.findById = async (id) => userMap.get(String(id)) || null;
      Payment.countDocuments = async () => 0;
      Payment.find = () => createChain([]);

      const testApp = express();
      testApp.use(express.json());
      testApp.use("/api/payments", paymentRoutes);
      testApp.use(errorMiddleware);

      const server = await new Promise((resolve) => {
        const s = testApp.listen(0, () => resolve(s));
      });

      try {
        const baseUrl = `http://127.0.0.1:${server.address().port}`;

        assert.equal((await fetch(`${baseUrl}/api/payments/my`)).status, 401);
        assert.equal(
          (
            await fetch(`${baseUrl}/api/payments/sslcommerz/initiate`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ checkoutGroupId: "CHK-20261217-123456" }),
            })
          ).status,
          401
        );

        for (const nonCust of [admin, manager]) {
          const token = signAccessToken(nonCust);
          assert.equal(
            (
              await fetch(`${baseUrl}/api/payments/my`, {
                headers: { Authorization: `Bearer ${token}` },
              })
            ).status,
            403
          );
          assert.equal(
            (
              await fetch(`${baseUrl}/api/payments/cod/confirm`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ checkoutGroupId: "CHK-20261217-123456" }),
              })
            ).status,
            403
          );
        }

        const custRes = await fetch(`${baseUrl}/api/payments/my`, {
          headers: { Authorization: `Bearer ${signAccessToken(customer)}` },
        });
        assert.equal(custRes.status, 200);
      } finally {
        User.findById = origFindById;
        Payment.countDocuments = origPaymentCount;
        Payment.find = origPaymentFind;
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

    it("rejects client-submitted amount, paymentStatus, or customerId in payment request body", () => {
      assert.throws(() =>
        checkoutGroupBodySchema.parse({
          checkoutGroupId: "CHK-20261217-111111",
          amount: 1,
        })
      );
      assert.throws(() =>
        checkoutGroupBodySchema.parse({
          checkoutGroupId: "CHK-20261217-111111",
          paymentStatus: "paid",
        })
      );
    });
  });

  describe("2. SSLCommerz initiation, ownership, combined amount & duplicate prevention", () => {
    it("blocks initiation for another customer's checkout group and calculates combined server amount", async () => {
      const custA = new User({
        name: "Cust A",
        email: "custa@example.com",
        role: "customer",
        status: "active",
      });
      const custB = new User({
        name: "Cust B",
        email: "custb@example.com",
        role: "customer",
        status: "active",
      });
      const groupId = "CHK-20261217-GROUP1";

      const ordersForA = [
        {
          _id: new mongoose.Types.ObjectId(),
          checkoutGroupId: groupId,
          customer: custA._id,
          orderStatus: "pending",
          paymentStatus: "unpaid",
          totalAmount: 180,
          items: [{ name: "Tomatoes" }],
          deliveryInfo: { recipientName: "Cust A", deliveryAddress: "Dhaka" },
        },
        {
          _id: new mongoose.Types.ObjectId(),
          checkoutGroupId: groupId,
          customer: custA._id,
          orderStatus: "pending",
          paymentStatus: "unpaid",
          totalAmount: 260,
          items: [{ name: "Milk" }],
          deliveryInfo: { recipientName: "Cust A", deliveryAddress: "Dhaka" },
        },
      ];

      const origOrderFind = Order.find;
      const origOrderExists = Order.exists;
      const origOrderUpdateMany = Order.updateMany;
      const origPayFindOne = Payment.findOne;
      const origPayCreate = Payment.create;

      Order.find = (q) =>
        createChain(
          String(q.customer) === custA._id.toString() ? ordersForA : []
        );
      Order.exists = async () => true;
      Order.updateMany = async () => ({ modifiedCount: 2 });

      let savedPayment = null;
      Payment.findOne = () => createChain(savedPayment);
      Payment.create = async (doc) => {
        savedPayment = { ...doc, _id: new mongoose.Types.ObjectId() };
        return savedPayment;
      };

      try {
        // Customer B blocked
        await assert.rejects(
          () => initiateSslcommerzPayment(custB, groupId),
          { statusCode: 403 }
        );

        // Provider failure bubbles 502 without marking paid
        await assert.rejects(
          () =>
            initiateSslcommerzPayment(custA, groupId, {
              async initiateSession() {
                const err = new Error("Gateway error");
                err.statusCode = 502;
                throw err;
              },
            }),
          { statusCode: 502 }
        );

        // Valid initiation computes 180 + 260 = 440 BDT
        let passedAmount = null;
        const initRes = await initiateSslcommerzPayment(custA, groupId, {
          async initiateSession(params) {
            passedAmount = params.amount;
            return {
              gatewayPageURL: "https://sandbox.sslcommerz.com/gw/session-1",
              sessionKey: "SESS-123",
            };
          },
        });
        assert.equal(passedAmount, 440);
        assert.equal(initRes.amount, 440);
        assert.equal(initRes.currency, "BDT");
        assert.equal(
          initRes.gatewayPageURL,
          "https://sandbox.sslcommerz.com/gw/session-1"
        );

        // Duplicate initiation blocked once paid
        savedPayment.paymentStatus = "paid";
        await assert.rejects(
          () => initiateSslcommerzPayment(custA, groupId),
          { statusCode: 409 }
        );
      } finally {
        Order.find = origOrderFind;
        Order.exists = origOrderExists;
        Order.updateMany = origOrderUpdateMany;
        Payment.findOne = origPayFindOne;
        Payment.create = origPayCreate;
      }
    });

    it("submits customer postcode and IPN URL to SSLCommerz, and uses fallback only for legacy orders missing postcode", async () => {
      const origFetch = global.fetch;
      const origStoreId = env.sslcommerzStoreId;
      const origStorePassword = env.sslcommerzStorePassword;
      const origServerUrl = env.serverUrl;
      const origIpnUrl = env.sslcommerzIpnUrl;

      const capturedBodies = [];
      global.fetch = async (_url, options) => {
        capturedBodies.push(new URLSearchParams(options.body));
        return new Response(
          JSON.stringify({
            status: "SUCCESS",
            GatewayPageURL: "https://sandbox.sslcommerz.com/gw/test-session",
            sessionkey: "SESS-POSTCODE",
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      };

      env.sslcommerzStoreId = "test-store";
      env.sslcommerzStorePassword = "test-password";
      env.serverUrl = "https://greenbasket-server-vhxb.onrender.com";
      env.sslcommerzIpnUrl = "";

      try {
        const res = await sslcommerzGateway.initiateSession({
          transactionId: "GB-SSL-POSTCODE-1",
          amount: 440,
          currency: "BDT",
          checkoutGroupId: "CHK-POSTCODE-1",
          customer: {
            _id: new mongoose.Types.ObjectId(),
            name: "Nadia Karim",
            email: "nadia@example.com",
          },
          deliveryInfo: {
            recipientName: "Nadia Karim",
            contactNumber: "+8801700000000",
            deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
            postcode: " 1205 ",
          },
          productNames: "Fresh Apples",
        });

        assert.equal(
          res.gatewayPageURL,
          "https://sandbox.sslcommerz.com/gw/test-session"
        );
        assert.equal(capturedBodies[0].get("ship_postcode"), "1205");
        assert.equal(capturedBodies[0].get("cus_postcode"), "1205");
        assert.equal(
          capturedBodies[0].get("ipn_url"),
          "https://greenbasket-server-vhxb.onrender.com/api/payments/sslcommerz/ipn"
        );

        const legacyDeliveryInfo = {
          recipientName: "Legacy Customer",
          contactNumber: "+8801711111111",
          deliveryAddress: "House 1, Legacy Road, Dhaka",
        };
        await sslcommerzGateway.initiateSession({
          transactionId: "GB-SSL-LEGACY-1",
          amount: 200,
          currency: "BDT",
          checkoutGroupId: "CHK-LEGACY-1",
          customer: {
            _id: new mongoose.Types.ObjectId(),
            name: "Legacy Customer",
            email: "legacy@example.com",
          },
          deliveryInfo: legacyDeliveryInfo,
          productNames: "Bananas",
        });

        assert.equal(capturedBodies[1].get("ship_postcode"), "1000");
        assert.equal(capturedBodies[1].get("cus_postcode"), "1000");
        assert.equal("postcode" in legacyDeliveryInfo, false);
      } finally {
        global.fetch = origFetch;
        env.sslcommerzStoreId = origStoreId;
        env.sslcommerzStorePassword = origStorePassword;
        env.serverUrl = origServerUrl;
        env.sslcommerzIpnUrl = origIpnUrl;
      }
    });

    it("logs sanitized metadata on successful, failed JSON, and non-JSON SSLCommerz responses without exposing secrets or PII", async () => {
      const origFetch = global.fetch;
      const origConsoleInfo = console.info;
      const origConsoleError = console.error;
      const origStoreId = env.sslcommerzStoreId;
      const origStorePassword = env.sslcommerzStorePassword;
      const origIsLive = env.sslcommerzIsLive;
      const origServerUrl = env.serverUrl;

      const infoLogs = [];
      const errorLogs = [];
      console.info = (...args) => infoLogs.push(args.join(" "));
      console.error = (...args) => errorLogs.push(args.join(" "));

      env.sslcommerzStoreId = "store_secret_id_123";
      env.sslcommerzStorePassword = "super_secret_pw_456";
      env.sslcommerzIsLive = false;
      env.serverUrl = "https://greenbasket-server-vhxb.onrender.com";

      const samplePayload = {
        transactionId: "GB-SSL-LOG-1",
        amount: 320,
        currency: "BDT",
        checkoutGroupId: "CHK-LOG-1",
        customer: {
          _id: new mongoose.Types.ObjectId(),
          name: "Nadia Karim",
          email: "nadia-secret@example.com",
        },
        deliveryInfo: {
          recipientName: "Nadia Karim",
          contactNumber: "+8801799999999",
          deliveryAddress: "House 12, Road 4, Dhanmondi, Dhaka",
          postcode: "1205",
        },
        productNames: "Fresh Mangoes",
      };

      try {
        // 1. Successful gateway response logs non-sensitive fields only
        global.fetch = async () =>
          new Response(
            JSON.stringify({
              status: "SUCCESS",
              GatewayPageURL:
                "https://sandbox.sslcommerz.com/gwprocess/v4/secret-session-url",
              sessionkey: "SESS-OK",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );

        await sslcommerzGateway.initiateSession(samplePayload);
        assert.equal(infoLogs.length, 1);
        const successJson = JSON.parse(
          infoLogs[0].replace("[sslcommerz] initiateSession succeeded ", "")
        );
        assert.deepEqual(successJson, {
          mode: "sandbox",
          httpStatus: 200,
          contentType: "application/json",
          sslStatus: "SUCCESS",
          failedreason: null,
          hasGatewayPageURL: true,
        });
        assert.equal(infoLogs[0].includes("super_secret_pw_456"), false);
        assert.equal(infoLogs[0].includes("store_secret_id_123"), false);
        assert.equal(infoLogs[0].includes("secret-session-url"), false);
        assert.equal(infoLogs[0].includes("nadia-secret@example.com"), false);

        // 2. Failed JSON response logs sanitized failedreason and throws 502 with provider message
        global.fetch = async () =>
          new Response(
            JSON.stringify({
              status: "FAILED",
              failedreason:
                "Store Credential Error for store_secret_id_123\nand super_secret_pw_456",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );

        await assert.rejects(
          () => sslcommerzGateway.initiateSession(samplePayload),
          {
            statusCode: 502,
            message:
              "Store Credential Error for store_secret_id_123\nand super_secret_pw_456",
          }
        );
        const failedJson = JSON.parse(
          errorLogs[0].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(failedJson.mode, "sandbox");
        assert.equal(failedJson.httpStatus, 200);
        assert.equal(failedJson.sslStatus, "FAILED");
        assert.equal(failedJson.hasGatewayPageURL, false);
        assert.equal(
          failedJson.failedreason,
          "Store Credential Error for [REDACTED] and [REDACTED]"
        );

        // 3. Non-JSON HTML response logs sanitized <=200-char snippet and throws default 502 message
        const longHtml =
          "<html><body>502 Bad Gateway store_passwd=super_secret_pw_456 " +
          "x".repeat(300) +
          "</body></html>";
        global.fetch = async () =>
          new Response(longHtml, {
            status: 502,
            headers: { "Content-Type": "text/html; charset=utf-8" },
          });

        await assert.rejects(
          () => sslcommerzGateway.initiateSession(samplePayload),
          {
            statusCode: 502,
            message: "Failed to initialize SSLCommerz payment session.",
          }
        );
        const htmlJson = JSON.parse(
          errorLogs[1].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(htmlJson.httpStatus, 502);
        assert.equal(htmlJson.contentType, "text/html; charset=utf-8");
        assert.equal(htmlJson.sslStatus, null);
        assert.equal(htmlJson.hasGatewayPageURL, false);
        assert.equal(typeof htmlJson.responseSnippet, "string");
        assert.equal(htmlJson.responseSnippet.length <= 200, true);
        assert.equal(
          htmlJson.responseSnippet.includes("super_secret_pw_456"),
          false
        );
        assert.equal(
          htmlJson.responseSnippet.includes("nadia-secret@example.com"),
          false
        );
      } finally {
        global.fetch = origFetch;
        console.info = origConsoleInfo;
        console.error = origConsoleError;
        env.sslcommerzStoreId = origStoreId;
        env.sslcommerzStorePassword = origStorePassword;
        env.sslcommerzIsLive = origIsLive;
        env.serverUrl = origServerUrl;
      }
    });

    it("logs jsonType, jsonKeys, normalized sslStatus, and allowlisted safeErrorMeta on valid JSON failures including null and array without leaking values", async () => {
      const origFetch = global.fetch;
      const origConsoleError = console.error;
      const origStoreId = env.sslcommerzStoreId;
      const origStorePassword = env.sslcommerzStorePassword;
      const origIsLive = env.sslcommerzIsLive;
      const origServerUrl = env.serverUrl;

      const errorLogs = [];
      console.error = (...args) => errorLogs.push(args.join(" "));

      env.sslcommerzStoreId = "store@id";
      env.sslcommerzStorePassword = "pw@secret!123";
      env.sslcommerzIsLive = false;
      env.serverUrl = "https://greenbasket-server-vhxb.onrender.com";

      const samplePayload = {
        transactionId: "GB-SSL-JSON-META-1",
        amount: 295,
        currency: "BDT",
        checkoutGroupId: "CHK-JSON-META-1",
        customer: {
          _id: new mongoose.Types.ObjectId(),
          name: "Nadia Karim",
          email: "nadia@example.com",
        },
        deliveryInfo: {
          recipientName: "Nadia Karim",
          contactNumber: "+8801700000000",
          deliveryAddress: "House 12, Road 4, Dhaka",
          postcode: "1205",
        },
        productNames: "Fresh Apples",
      };

      try {
        // 1. Object JSON failure with numeric status, allowlisted error metadata, URI-encoded secret, and sensitive keys
        const encodedPw = encodeURIComponent("pw@secret!123");
        global.fetch = async () =>
          new Response(
            JSON.stringify({
              status: 0,
              code: 4012,
              error: `Bad request with ${encodedPw}`,
              message:
                'Echo {"sessionkey":"SESS-LEAK","GatewayPageURL":"https://evil.test/gw","tran_id":"GB-SSL-JSON-META-1"}',
              sessionkey: "SESS-RAW-999",
              GatewayPageURL: "https://sandbox.sslcommerz.com/private-url",
              cus_email: "nadia@example.com",
              store_passwd: "pw@secret!123",
              desc: "Sensitive arbitrary array/string value",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );

        await assert.rejects(
          () => sslcommerzGateway.initiateSession(samplePayload),
          {
            statusCode: 502,
            message: "Failed to initialize SSLCommerz payment session.",
          }
        );

        const objMeta = JSON.parse(
          errorLogs[0].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(objMeta.httpStatus, 200);
        assert.equal(objMeta.sslStatus, "0");
        assert.equal(objMeta.failedreason, null);
        assert.equal(objMeta.jsonType, "object");
        assert.deepEqual(objMeta.jsonKeys, [
          "status",
          "code",
          "error",
          "message",
          "sessionkey",
          "GatewayPageURL",
          "cus_email",
          "store_passwd",
          "desc",
        ]);
        assert.equal(objMeta.safeErrorMeta.code, "4012");
        assert.equal(objMeta.safeErrorMeta.error, "Bad request with [REDACTED]");
        assert.equal(
          objMeta.safeErrorMeta.message.includes("SESS-LEAK"),
          false
        );
        assert.equal(
          objMeta.safeErrorMeta.message.includes("https://evil.test/gw"),
          false
        );
        assert.equal("responseSnippet" in objMeta, false);
        assert.equal(errorLogs[0].includes("SESS-RAW-999"), false);
        assert.equal(errorLogs[0].includes("private-url"), false);
        assert.equal(errorLogs[0].includes("nadia@example.com"), false);
        assert.equal(errorLogs[0].includes(encodedPw), false);
        assert.equal(errorLogs[0].includes("Sensitive arbitrary"), false);

        // 2. Valid JSON null body
        global.fetch = async () =>
          new Response("null", {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });

        await assert.rejects(
          () => sslcommerzGateway.initiateSession(samplePayload),
          {
            statusCode: 502,
            message: "Failed to initialize SSLCommerz payment session.",
          }
        );
        const nullMeta = JSON.parse(
          errorLogs[1].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(nullMeta.jsonType, "null");
        assert.equal(nullMeta.jsonKeys, null);
        assert.equal(nullMeta.sslStatus, null);
        assert.equal("responseSnippet" in nullMeta, false);

        // 3. Valid JSON array body
        global.fetch = async () =>
          new Response('["unexpected-array-secret"]', {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });

        await assert.rejects(
          () => sslcommerzGateway.initiateSession(samplePayload),
          {
            statusCode: 502,
            message: "Failed to initialize SSLCommerz payment session.",
          }
        );
        const arrayMeta = JSON.parse(
          errorLogs[2].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(arrayMeta.jsonType, "array");
        assert.equal(arrayMeta.jsonKeys, null);
        assert.equal(arrayMeta.sslStatus, null);
        assert.equal(errorLogs[2].includes("unexpected-array-secret"), false);
      } finally {
        global.fetch = origFetch;
        console.error = origConsoleError;
        env.sslcommerzStoreId = origStoreId;
        env.sslcommerzStorePassword = origStorePassword;
        env.sslcommerzIsLive = origIsLive;
        env.serverUrl = origServerUrl;
      }
    });

    it("trims and Unicode-safely truncates cus_name, ship_name, cus_add1, and ship_add1 to 50 chars without mutating inputs, and logs metaType/metaKeys safely", async () => {
      const origFetch = global.fetch;
      const origConsoleError = console.error;
      const origStoreId = env.sslcommerzStoreId;
      const origStorePassword = env.sslcommerzStorePassword;
      const origIsLive = env.sslcommerzIsLive;
      const origServerUrl = env.serverUrl;

      const capturedBodies = [];
      const errorLogs = [];
      console.error = (...args) => errorLogs.push(args.join(" "));

      env.sslcommerzStoreId = "test-store";
      env.sslcommerzStorePassword = "test-password";
      env.sslcommerzIsLive = false;
      env.serverUrl = "https://greenbasket-server-vhxb.onrender.com";

      const longUnicodeName = "  " + "🌿".repeat(25) + "Ayesha Siddika Long Recipient Name Exceeding Limit   ";
      const longUnicodeAddress = "  " + "🏡".repeat(25) + "House 12, Road 4, Dhanmondi Residential Area, Dhaka   ";
      const longEmail = "very-long-customer-email-address-over-fifty-characters@example.com";
      const phone = "+880 1700-000000";

      const originalDeliveryInfo = {
        recipientName: longUnicodeName,
        contactNumber: phone,
        deliveryAddress: longUnicodeAddress,
        postcode: "1205",
      };
      const originalCustomer = {
        _id: new mongoose.Types.ObjectId(),
        name: "Fallback Name",
        email: longEmail,
      };

      try {
        global.fetch = async (_url, options) => {
          capturedBodies.push(new URLSearchParams(options.body));
          return new Response(
            JSON.stringify({
              status: "SUCCESS",
              GatewayPageURL: "https://sandbox.sslcommerz.com/gw/unicode-ok",
              sessionkey: "SESS-UNI",
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        };

        const res = await sslcommerzGateway.initiateSession({
          transactionId: "GB-SSL-UNI-1",
          amount: 595,
          currency: "BDT",
          checkoutGroupId: "CHK-UNI-1",
          customer: originalCustomer,
          deliveryInfo: originalDeliveryInfo,
          productNames: "Apples, Oranges",
        });

        assert.equal(
          res.gatewayPageURL,
          "https://sandbox.sslcommerz.com/gw/unicode-ok"
        );

        const body = capturedBodies[0];
        for (const field of ["cus_name", "ship_name", "cus_add1", "ship_add1"]) {
          const val = body.get(field);
          assert.equal(val, val.trim());
          assert.equal(Array.from(val).length, 50);
          // Ensure no broken UTF-16 surrogate halves
          assert.equal(Buffer.from(val, "utf8").toString("utf8"), val);
        }
        assert.equal(body.get("cus_name"), body.get("ship_name"));
        assert.equal(body.get("cus_add1"), body.get("ship_add1"));
        assert.equal(body.get("cus_email"), longEmail);
        assert.equal(body.get("cus_phone"), phone);

        // Original delivery/customer objects remain unmutated
        assert.equal(originalDeliveryInfo.recipientName, longUnicodeName);
        assert.equal(originalDeliveryInfo.deliveryAddress, longUnicodeAddress);
        assert.equal(originalCustomer.email, longEmail);

        // Safe metaType / metaKeys logging when failed JSON includes { success, message, meta }
        global.fetch = async () =>
          new Response(
            JSON.stringify({
              success: false,
              message: "Server Error: An unexpected error occurred.",
              meta: {
                upstreamCode: "SQL_22001",
                secretLeak: "nested-secret-value-must-not-appear",
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );

        await assert.rejects(
          () =>
            sslcommerzGateway.initiateSession({
              transactionId: "GB-SSL-META-1",
              amount: 595,
              currency: "BDT",
              checkoutGroupId: "CHK-META-1",
              customer: originalCustomer,
              deliveryInfo: originalDeliveryInfo,
              productNames: "Apples",
            }),
          {
            statusCode: 502,
            message: "Failed to initialize SSLCommerz payment session.",
          }
        );

        const metaObjLog = JSON.parse(
          errorLogs[0].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(metaObjLog.jsonType, "object");
        assert.deepEqual(metaObjLog.jsonKeys, ["success", "message", "meta"]);
        assert.equal(metaObjLog.metaType, "object");
        assert.deepEqual(metaObjLog.metaKeys, ["upstreamCode", "secretLeak"]);
        assert.equal(
          errorLogs[0].includes("nested-secret-value-must-not-appear"),
          false
        );
        assert.equal(errorLogs[0].includes("SQL_22001"), false);

        // meta as null and array
        global.fetch = async () =>
          new Response(
            JSON.stringify({
              success: false,
              message: "Server Error: An unexpected error occurred.",
              meta: ["hidden-item"],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          );
        await assert.rejects(
          () =>
            sslcommerzGateway.initiateSession({
              transactionId: "GB-SSL-META-2",
              amount: 595,
              currency: "BDT",
              checkoutGroupId: "CHK-META-2",
              customer: originalCustomer,
              deliveryInfo: originalDeliveryInfo,
              productNames: "Apples",
            }),
          { statusCode: 502 }
        );
        const metaArrLog = JSON.parse(
          errorLogs[1].replace("[sslcommerz] initiateSession failed ", "")
        );
        assert.equal(metaArrLog.metaType, "array");
        assert.equal(metaArrLog.metaKeys, null);
        assert.equal(errorLogs[1].includes("hidden-item"), false);
      } finally {
        global.fetch = origFetch;
        console.error = origConsoleError;
        env.sslcommerzStoreId = origStoreId;
        env.sslcommerzStorePassword = origStorePassword;
        env.sslcommerzIsLive = origIsLive;
        env.serverUrl = origServerUrl;
      }
    });
  });

  describe("3. Callback & IPN verification, mismatch rejection & idempotency (mocked provider)", () => {
    it("rejects browser success without val_id, amount/currency/tran_id mismatch, and processes valid verified callback idempotently", async () => {
      const custId = new mongoose.Types.ObjectId();
      const orderIds = [
        new mongoose.Types.ObjectId(),
        new mongoose.Types.ObjectId(),
      ];
      const paymentDoc = {
        _id: new mongoose.Types.ObjectId(),
        checkoutGroupId: "CHK-20261217-GROUP2",
        customer: custId,
        orders: orderIds,
        amount: 500,
        currency: "BDT",
        paymentMethod: "sslcommerz",
        paymentStatus: "initiated",
        transactionId: "GB-SSL-20261217-TX01",
      };

      const origPayFindOne = Payment.findOne;
      const origPayFindOneAndUpdate = Payment.findOneAndUpdate;
      const origOrderCount = Order.countDocuments;
      const origOrderUpdateMany = Order.updateMany;
      const origStartSession = mongoose.startSession;

      let orderPaidUpdates = 0;

      Payment.findOne = async ({ transactionId }) =>
        transactionId === paymentDoc.transactionId ? paymentDoc : null;
      Payment.findOneAndUpdate = async (query, update) => {
        if (
          query.paymentStatus?.$ne === "paid" &&
          paymentDoc.paymentStatus === "paid"
        ) {
          return null;
        }
        Object.assign(paymentDoc, update.$set);
        return paymentDoc;
      };
      Order.countDocuments = async () => 2;
      Order.updateMany = async () => {
        orderPaidUpdates += 1;
        return { modifiedCount: 2 };
      };
      mongoose.startSession = async () => ({
        withTransaction: async (fn) => fn(),
        endSession: async () => {},
      });

      try {
        // Unknown transaction ID -> 404
        await assert.rejects(
          () => handleSslcommerzCallback("success", { tran_id: "UNKNOWN" }),
          { statusCode: 404 }
        );

        // Missing val_id on browser redirect -> 400 and does NOT mark paid
        await assert.rejects(
          () =>
            handleSslcommerzCallback("success", {
              tran_id: paymentDoc.transactionId,
            }),
          { statusCode: 400 }
        );
        assert.equal(paymentDoc.paymentStatus, "failed");
        assert.equal(orderPaidUpdates, 0);

        // Amount mismatch -> 400
        await assert.rejects(
          () =>
            handleSslcommerzCallback(
              "success",
              { tran_id: paymentDoc.transactionId, val_id: "VAL-1" },
              {
                async validateTransaction() {
                  return {
                    status: "VALID",
                    tran_id: paymentDoc.transactionId,
                    val_id: "VAL-1",
                    amount: "450.00",
                    currency: "BDT",
                  };
                },
              }
            ),
          { statusCode: 400 }
        );
        assert.equal(paymentDoc.paymentStatus, "failed");

        // Currency mismatch -> 400
        await assert.rejects(
          () =>
            handleSslcommerzCallback(
              "success",
              { tran_id: paymentDoc.transactionId, val_id: "VAL-2" },
              {
                async validateTransaction() {
                  return {
                    status: "VALID",
                    tran_id: paymentDoc.transactionId,
                    val_id: "VAL-2",
                    amount: "500.00",
                    currency: "USD",
                  };
                },
              }
            ),
          { statusCode: 400 }
        );

        // Invalid provider status -> 400
        await assert.rejects(
          () =>
            handleSslcommerzCallback(
              "success",
              { tran_id: paymentDoc.transactionId, val_id: "VAL-3" },
              {
                async validateTransaction() {
                  return {
                    status: "FAILED",
                    tran_id: paymentDoc.transactionId,
                    val_id: "VAL-3",
                    amount: "500.00",
                    currency: "BDT",
                  };
                },
              }
            ),
          { statusCode: 400 }
        );

        // Failed & cancelled callbacks keep retry eligibility without marking paid
        const cancelRes = await handleSslcommerzCallback("cancel", {
          tran_id: paymentDoc.transactionId,
        });
        assert.equal(cancelRes.status, "cancelled");
        assert.equal(orderPaidUpdates, 0);

        // Valid verified SSLCommerz callback marks Payment & all Orders paid once
        const okRes = await handleSslcommerzCallback(
          "success",
          { tran_id: paymentDoc.transactionId, val_id: "VAL-OK" },
          {
            async validateTransaction() {
              return {
                status: "VALID",
                tran_id: paymentDoc.transactionId,
                val_id: "VAL-OK",
                amount: "500.00",
                currency: "BDT",
                bank_tran_id: "BANK-999",
              };
            },
          }
        );
        assert.equal(okRes.status, "paid");
        assert.equal(okRes.alreadyProcessed, false);
        assert.equal(paymentDoc.paymentStatus, "paid");
        assert.equal(orderPaidUpdates, 1);

        // Duplicate IPN callback is idempotent and does NOT repeat order updates
        const dupIpn = await handleSslcommerzCallback("ipn", {
          tran_id: paymentDoc.transactionId,
          val_id: "VAL-OK",
          status: "VALID",
        });
        assert.equal(dupIpn.status, "paid");
        assert.equal(dupIpn.alreadyProcessed, true);
        assert.equal(orderPaidUpdates, 1);
      } finally {
        Payment.findOne = origPayFindOne;
        Payment.findOneAndUpdate = origPayFindOneAndUpdate;
        Order.countDocuments = origOrderCount;
        Order.updateMany = origOrderUpdateMany;
        mongoose.startSession = origStartSession;
      }
    });
  });

  describe("4. COD lifecycle, Customer history, Admin ledger & Manager restrictions", () => {
    it("confirms COD without calling SSLCommerz and keeps orders unpaid until delivered collection", async () => {
      const custId = new mongoose.Types.ObjectId();
      const groupId = "CHK-20261217-COD01";
      const orderId = new mongoose.Types.ObjectId();
      const storeA = new mongoose.Types.ObjectId();
      const storeB = new mongoose.Types.ObjectId();

      const orderDoc = {
        _id: orderId,
        orderNumber: "GB-20261217-COD1",
        checkoutGroupId: groupId,
        customer: custId,
        store: storeA,
        items: [],
        deliveryInfo: { recipientName: "A", contactNumber: "1", deliveryAddress: "Dhaka" },
        subtotal: 200,
        discountAmount: 0,
        deliveryCharge: 60,
        totalAmount: 260,
        orderStatus: "pending",
        paymentStatus: "unpaid",
        paymentMethod: "unselected",
      };

      const origOrderFind = Order.find;
      const origOrderUpdateMany = Order.updateMany;
      const origOrderFindOne = Order.findOne;
      const origOrderFindOneAndUpdate = Order.findOneAndUpdate;
      const origOrderCount = Order.countDocuments;
      const origPayFindOne = Payment.findOne;
      const origPayCreate = Payment.create;
      const origPayFindById = Payment.findById;
      const origPayUpdate = Payment.findOneAndUpdate;

      Order.find = () => createChain([orderDoc]);
      Order.updateMany = async (_q, update) => {
        orderDoc.paymentMethod = update.$set.paymentMethod;
        orderDoc.paymentStatus = update.$set.paymentStatus;
        orderDoc.transactionId = update.$set.transactionId;
      };
      Payment.findOne = () => createChain(null);
      let createdCod = null;
      Payment.create = async (doc) => {
        createdCod = { ...doc, _id: new mongoose.Types.ObjectId() };
        return createdCod;
      };
      Payment.findById = () => createChain(createdCod);

      try {
        const codRes = await selectCodPayment(custId.toString(), groupId);
        assert.equal(codRes.paymentMethod, "cod");
        assert.equal(codRes.paymentStatus, "pending");
        assert.equal(orderDoc.paymentMethod, "cod");
        assert.equal(orderDoc.paymentStatus, "unpaid");

        // Manager from Store B cannot access Store A order
        Order.findOne = (q) =>
          createChain(
            String(q.store) === storeA.toString() ? orderDoc : null
          );

        await assert.rejects(
          () => confirmManagerCodCollected(storeB.toString(), orderId.toString()),
          { statusCode: 404 }
        );

        // Manager cannot confirm cash collected while order is still pending
        await assert.rejects(
          () => confirmManagerCodCollected(storeA.toString(), orderId.toString()),
          { statusCode: 400 }
        );

        // Manager cannot modify SSLCommerz order payment status
        orderDoc.paymentMethod = "sslcommerz";
        await assert.rejects(
          () => confirmManagerCodCollected(storeA.toString(), orderId.toString()),
          { statusCode: 403 }
        );

        // Delivered COD order can be marked collected by assigned Store Manager
        orderDoc.paymentMethod = "cod";
        orderDoc.orderStatus = "delivered";
        Order.findOneAndUpdate = () => ({
          populate() {
            return this;
          },
          then: (resolve, reject) =>
            Promise.resolve({
              ...orderDoc,
              paymentStatus: "paid",
              toObject: () => ({ ...orderDoc, paymentStatus: "paid" }),
            }).then(resolve, reject),
        });
        Order.countDocuments = async () => 0;
        let paymentMarkedPaid = false;
        Payment.findOneAndUpdate = async () => {
          paymentMarkedPaid = true;
        };

        const collected = await confirmManagerCodCollected(
          storeA.toString(),
          orderId.toString()
        );
        assert.equal(collected.paymentStatus, "paid");
        assert.equal(paymentMarkedPaid, true);
      } finally {
        Order.find = origOrderFind;
        Order.updateMany = origOrderUpdateMany;
        Order.findOne = origOrderFindOne;
        Order.findOneAndUpdate = origOrderFindOneAndUpdate;
        Order.countDocuments = origOrderCount;
        Payment.findOne = origPayFindOne;
        Payment.create = origPayCreate;
        Payment.findById = origPayFindById;
        Payment.findOneAndUpdate = origPayUpdate;
      }
    });

    it("scopes customer payment history and supports admin transaction filtering", async () => {
      const custId = new mongoose.Types.ObjectId().toString();
      const origCount = Payment.countDocuments;
      const origFind = Payment.find;

      let capturedCustomerFilter = null;
      let capturedAdminFilter = null;

      Payment.countDocuments = async (filter) => {
        if (filter.customer) capturedCustomerFilter = filter;
        else capturedAdminFilter = filter;
        return 1;
      };
      Payment.find = () =>
        createChain([
          {
            _id: new mongoose.Types.ObjectId(),
            checkoutGroupId: "CHK-1",
            transactionId: "GB-SSL-1",
            amount: 300,
            currency: "BDT",
            paymentMethod: "sslcommerz",
            paymentStatus: "paid",
            orders: [{ orderNumber: "GB-1" }],
            customer: { name: "Nadia", email: "n@example.com" },
            paidAt: new Date(),
            createdAt: new Date(),
          },
        ]);

      try {
        const custHist = await listCustomerPayments(custId, {
          status: "paid",
          method: "all",
          page: 1,
          limit: 10,
        });
        assert.equal(capturedCustomerFilter.customer, custId);
        assert.equal(custHist.payments.length, 1);

        const adminTx = await listAdminTransactions({
          status: "paid",
          method: "sslcommerz",
          search: "GB-SSL",
          page: 1,
          limit: 10,
        });
        assert.equal(capturedAdminFilter.paymentStatus, "paid");
        assert.equal(capturedAdminFilter.paymentMethod, "sslcommerz");
        assert.equal(adminTx.transactions.length, 1);
      } finally {
        Payment.countDocuments = origCount;
        Payment.find = origFind;
      }
    });
  });
});
