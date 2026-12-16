import crypto from "node:crypto";
import mongoose from "mongoose";
import { Order } from "../models/Order.js";
import { Payment } from "../models/Payment.js";
import { ApiError } from "../utils/ApiError.js";
import {
  sanitizeProviderMetadata,
  sslcommerzGateway,
} from "./sslcommerz.service.js";

const generateTransactionId = (prefix = "GB-TXN") => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(4).toString("hex").toUpperCase();
  return `${prefix}-${datePart}-${rand}`;
};

const isTransactionUnsupportedError = (err) => {
  const msg = err?.message || "";
  return (
    err?.code === 20 ||
    msg.includes("Transaction numbers are only allowed") ||
    msg.includes("does not support transactions")
  );
};

export const formatCustomerPaymentDTO = (payment) => ({
  id: payment._id?.toString() || payment.id,
  checkoutGroupId: payment.checkoutGroupId,
  amount: payment.amount,
  currency: payment.currency,
  paymentMethod: payment.paymentMethod,
  paymentStatus: payment.paymentStatus,
  transactionId: payment.transactionId,
  paidAt: payment.paidAt || null,
  orders: (payment.orders || []).map((ord) =>
    ord?._id
      ? {
          id: ord._id.toString(),
          orderNumber: ord.orderNumber,
          orderStatus: ord.orderStatus,
          paymentStatus: ord.paymentStatus,
          totalAmount: ord.totalAmount,
        }
      : ord?.toString?.() || ord
  ),
  createdAt: payment.createdAt,
  updatedAt: payment.updatedAt,
});

const loadEligibleCheckoutGroup = async (customerId, checkoutGroupId) => {
  const orders = await Order.find({
    checkoutGroupId,
    customer: customerId,
  }).lean();

  if (orders.length === 0) {
    const existsForAnother = await Order.exists({ checkoutGroupId });
    if (existsForAnother) {
      throw new ApiError(
        403,
        "Access denied: this checkout group belongs to another customer."
      );
    }
    throw new ApiError(404, "Checkout group orders were not found.");
  }

  const eligibleOrders = orders.filter((o) => o.orderStatus !== "cancelled");
  if (eligibleOrders.length === 0) {
    throw new ApiError(
      400,
      "All orders in this checkout group have been cancelled."
    );
  }

  if (eligibleOrders.some((o) => o.paymentStatus === "paid")) {
    throw new ApiError(
      409,
      "Orders in this checkout group have already been paid."
    );
  }

  const combinedAmount = Number(
    eligibleOrders
      .reduce((sum, order) => sum + Number(order.totalAmount || 0), 0)
      .toFixed(2)
  );

  return {
    orders: eligibleOrders,
    orderIds: eligibleOrders.map((o) => o._id),
    combinedAmount,
  };
};

/**
 * Initiates an SSLCommerz hosted payment session for an entire checkout group.
 */
export const initiateSslcommerzPayment = async (
  customerUser,
  checkoutGroupId,
  gateway = sslcommerzGateway
) => {
  const customerId = customerUser._id.toString();
  const { orders, orderIds, combinedAmount } = await loadEligibleCheckoutGroup(
    customerId,
    checkoutGroupId
  );

  if (combinedAmount <= 0) {
    throw new ApiError(400, "Payable amount must be greater than zero.");
  }

  const existingPayment = await Payment.findOne({ checkoutGroupId }).lean();
  if (existingPayment) {
    if (existingPayment.customer.toString() !== customerId) {
      throw new ApiError(403, "Access denied to this payment record.");
    }
    if (existingPayment.paymentStatus === "paid") {
      throw new ApiError(
        409,
        "Payment has already been completed for this checkout group."
      );
    }
  }

  const transactionId = generateTransactionId("GB-SSL");
  const productNames = orders
    .flatMap((o) => (o.items || []).map((i) => i.name))
    .slice(0, 5)
    .join(", ");

  const sessionInfo = await gateway.initiateSession({
    transactionId,
    amount: combinedAmount,
    currency: "BDT",
    checkoutGroupId,
    customer: customerUser,
    deliveryInfo: orders[0]?.deliveryInfo,
    productNames,
  });

  if (existingPayment) {
    await Payment.findOneAndUpdate(
      { _id: existingPayment._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          orders: orderIds,
          amount: combinedAmount,
          currency: "BDT",
          paymentMethod: "sslcommerz",
          paymentStatus: "initiated",
          transactionId,
          providerSessionKey: sessionInfo.sessionKey || null,
          valId: null,
          providerResponse: {},
        },
        $inc: { attemptCount: 1 },
      },
      { new: true }
    );
  } else {
    await Payment.create({
      checkoutGroupId,
      customer: customerId,
      orders: orderIds,
      amount: combinedAmount,
      currency: "BDT",
      paymentMethod: "sslcommerz",
      paymentStatus: "initiated",
      transactionId,
      providerSessionKey: sessionInfo.sessionKey || null,
      providerResponse: {},
      attemptCount: 1,
    });
  }

  await Order.updateMany(
    {
      _id: { $in: orderIds },
      customer: customerId,
      orderStatus: { $ne: "cancelled" },
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: {
        paymentMethod: "sslcommerz",
        transactionId,
      },
    }
  );

  return {
    checkoutGroupId,
    transactionId,
    amount: combinedAmount,
    currency: "BDT",
    gatewayPageURL: sessionInfo.gatewayPageURL,
  };
};

/**
 * Selects Cash on Delivery (COD) for a checkout group without calling SSLCommerz
 * and keeps order paymentStatus as "unpaid" until collected on delivery.
 */
export const selectCodPayment = async (customerId, checkoutGroupId) => {
  const { orderIds, combinedAmount } = await loadEligibleCheckoutGroup(
    customerId,
    checkoutGroupId
  );

  const existingPayment = await Payment.findOne({ checkoutGroupId }).lean();
  if (existingPayment) {
    if (existingPayment.customer.toString() !== customerId) {
      throw new ApiError(403, "Access denied to this payment record.");
    }
    if (existingPayment.paymentStatus === "paid") {
      throw new ApiError(
        409,
        "Payment has already been completed for this checkout group."
      );
    }
  }

  const transactionId =
    existingPayment?.paymentMethod === "cod" && existingPayment?.transactionId
      ? existingPayment.transactionId
      : generateTransactionId("GB-COD");

  let paymentDoc;
  if (existingPayment) {
    paymentDoc = await Payment.findOneAndUpdate(
      { _id: existingPayment._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          orders: orderIds,
          amount: combinedAmount,
          currency: "BDT",
          paymentMethod: "cod",
          paymentStatus: "pending",
          transactionId,
          providerSessionKey: null,
          valId: null,
        },
      },
      { new: true }
    )
      .populate("orders", "orderNumber orderStatus paymentStatus totalAmount")
      .lean();
  } else {
    const created = await Payment.create({
      checkoutGroupId,
      customer: customerId,
      orders: orderIds,
      amount: combinedAmount,
      currency: "BDT",
      paymentMethod: "cod",
      paymentStatus: "pending",
      transactionId,
    });
    paymentDoc = await Payment.findById(created._id)
      .populate("orders", "orderNumber orderStatus paymentStatus totalAmount")
      .lean();
  }

  await Order.updateMany(
    {
      _id: { $in: orderIds },
      customer: customerId,
      orderStatus: { $ne: "cancelled" },
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: {
        paymentMethod: "cod",
        paymentStatus: "unpaid",
        transactionId,
      },
    }
  );

  return formatCustomerPaymentDTO(paymentDoc);
};

const markPaymentAndOrdersPaid = async (payment, validationData) => {
  const sanitizedMeta = sanitizeProviderMetadata(validationData);
  const paidAt = new Date();
  let updatedPayment = null;

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      updatedPayment = await Payment.findOneAndUpdate(
        {
          _id: payment._id,
          paymentStatus: { $ne: "paid" },
        },
        {
          $set: {
            paymentStatus: "paid",
            valId: validationData.val_id,
            paidAt,
            providerResponse: sanitizedMeta,
          },
        },
        { session, new: true }
      );

      if (!updatedPayment) {
        return;
      }

      await Order.updateMany(
        {
          _id: { $in: payment.orders },
          checkoutGroupId: payment.checkoutGroupId,
          customer: payment.customer,
          orderStatus: { $ne: "cancelled" },
        },
        {
          $set: {
            paymentStatus: "paid",
            paymentMethod: "sslcommerz",
            transactionId: payment.transactionId,
          },
        },
        { session }
      );
    });
  } catch (err) {
    if (!isTransactionUnsupportedError(err)) {
      throw err;
    }

    updatedPayment = await Payment.findOneAndUpdate(
      {
        _id: payment._id,
        paymentStatus: { $ne: "paid" },
      },
      {
        $set: {
          paymentStatus: "paid",
          valId: validationData.val_id,
          paidAt,
          providerResponse: sanitizedMeta,
        },
      },
      { new: true }
    );

    if (updatedPayment) {
      await Order.updateMany(
        {
          _id: { $in: payment.orders },
          checkoutGroupId: payment.checkoutGroupId,
          customer: payment.customer,
          orderStatus: { $ne: "cancelled" },
        },
        {
          $set: {
            paymentStatus: "paid",
            paymentMethod: "sslcommerz",
            transactionId: payment.transactionId,
          },
        }
      );
    }
  } finally {
    await session.endSession();
  }

  return updatedPayment;
};

/**
 * Handles SSLCommerz browser callbacks (success/fail/cancel) and IPN notifications
 * idempotently, verifying successful payments exclusively via SSLCommerz's server validation API.
 */
export const handleSslcommerzCallback = async (
  outcome,
  payload,
  gateway = sslcommerzGateway
) => {
  const tranId = (payload?.tran_id || "").trim();
  if (!tranId) {
    throw new ApiError(400, "Transaction ID (tran_id) is missing in callback.");
  }

  const payment = await Payment.findOne({ transactionId: tranId });
  if (!payment) {
    throw new ApiError(404, "Payment record not found for this transaction.");
  }

  if (payment.paymentMethod !== "sslcommerz") {
    throw new ApiError(400, "Invalid payment method for SSLCommerz callback.");
  }

  // Idempotent guard: never overwrite or replay an already paid payment
  if (payment.paymentStatus === "paid") {
    return {
      status: "paid",
      alreadyProcessed: true,
      checkoutGroupId: payment.checkoutGroupId,
      transactionId: payment.transactionId,
    };
  }

  const providerReportedStatus = (payload?.status || "").toUpperCase();
  const effectiveOutcome =
    outcome === "ipn"
      ? providerReportedStatus === "VALID" ||
        providerReportedStatus === "VALIDATED"
        ? "success"
        : providerReportedStatus === "CANCELLED"
          ? "cancel"
          : "fail"
      : outcome;

  if (effectiveOutcome === "fail" || effectiveOutcome === "cancel") {
    const nextStatus = effectiveOutcome === "cancel" ? "cancelled" : "failed";
    await Payment.findOneAndUpdate(
      { _id: payment._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: nextStatus,
          providerResponse: sanitizeProviderMetadata(payload),
        },
      }
    );

    return {
      status: nextStatus,
      alreadyProcessed: false,
      checkoutGroupId: payment.checkoutGroupId,
      transactionId: payment.transactionId,
    };
  }

  // Success path MUST validate server-side with SSLCommerz validation API
  const valId = (payload?.val_id || "").trim();
  if (!valId) {
    await Payment.findOneAndUpdate(
      { _id: payment._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "failed",
          providerResponse: { error: "Missing val_id in success callback" },
        },
      }
    );
    throw new ApiError(
      400,
      "Payment validation failed: missing SSLCommerz val_id."
    );
  }

  const validation = await gateway.validateTransaction(valId);
  const valStatus = (validation?.status || "").toUpperCase();
  const isStatusValid = valStatus === "VALID" || valStatus === "VALIDATED";
  const isTranIdMatch = validation?.tran_id === payment.transactionId;
  const validatedAmount = Number(validation?.amount);
  const isAmountMatch =
    Number.isFinite(validatedAmount) &&
    Math.abs(validatedAmount - Number(payment.amount)) < 0.01;
  const validatedCurrency = (validation?.currency || "BDT").toUpperCase();
  const isCurrencyMatch = validatedCurrency === payment.currency;

  if (
    !isStatusValid ||
    !isTranIdMatch ||
    !isAmountMatch ||
    !isCurrencyMatch
  ) {
    await Payment.findOneAndUpdate(
      { _id: payment._id, paymentStatus: { $ne: "paid" } },
      {
        $set: {
          paymentStatus: "failed",
          providerResponse: {
            ...sanitizeProviderMetadata(validation),
            mismatchReason: !isStatusValid
              ? "Invalid validation status"
              : !isTranIdMatch
                ? "Transaction ID mismatch"
                : !isAmountMatch
                  ? "Amount mismatch"
                  : "Currency mismatch",
          },
        },
      }
    );

    throw new ApiError(
      400,
      "SSLCommerz transaction validation failed due to mismatched or invalid data."
    );
  }

  // Verify associated orders still belong to customer & group
  const linkedOrdersCount = await Order.countDocuments({
    _id: { $in: payment.orders },
    checkoutGroupId: payment.checkoutGroupId,
    customer: payment.customer,
  });

  if (linkedOrdersCount !== payment.orders.length) {
    throw new ApiError(
      400,
      "Associated orders verification failed for this payment."
    );
  }

  const paidDoc = await markPaymentAndOrdersPaid(payment, validation);

  return {
    status: "paid",
    alreadyProcessed: !paidDoc,
    checkoutGroupId: payment.checkoutGroupId,
    transactionId: payment.transactionId,
  };
};

export const getCustomerPaymentStatusByGroup = async (
  customerId,
  checkoutGroupId
) => {
  const payment = await Payment.findOne({
    checkoutGroupId,
    customer: customerId,
  })
    .populate("orders", "orderNumber orderStatus paymentStatus totalAmount")
    .lean();

  if (!payment) {
    const orders = await Order.find({
      checkoutGroupId,
      customer: customerId,
    })
      .select("orderNumber orderStatus paymentStatus paymentMethod totalAmount")
      .lean();

    if (orders.length === 0) {
      throw new ApiError(404, "Checkout group payment details not found.");
    }

    return {
      payment: null,
      orders: orders.map((o) => ({
        id: o._id.toString(),
        orderNumber: o.orderNumber,
        orderStatus: o.orderStatus,
        paymentStatus: o.paymentStatus,
        paymentMethod: o.paymentMethod,
        totalAmount: o.totalAmount,
      })),
    };
  }

  return {
    payment: formatCustomerPaymentDTO(payment),
    orders: (payment.orders || []).map((o) => ({
      id: o._id.toString(),
      orderNumber: o.orderNumber,
      orderStatus: o.orderStatus,
      paymentStatus: o.paymentStatus,
      totalAmount: o.totalAmount,
    })),
  };
};

export const listCustomerPayments = async (
  customerId,
  { status, method, page, limit }
) => {
  const filter = { customer: customerId };
  if (status && status !== "all") filter.paymentStatus = status;
  if (method && method !== "all") filter.paymentMethod = method;

  const totalPayments = await Payment.countDocuments(filter);
  const totalPages =
    totalPayments === 0 ? 0 : Math.ceil(totalPayments / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await Payment.find(filter)
    .populate("orders", "orderNumber orderStatus paymentStatus totalAmount")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    payments: docs.map(formatCustomerPaymentDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalPayments,
      limit,
    },
  };
};
