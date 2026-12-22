import crypto from "node:crypto";
import mongoose from "mongoose";
import { Cart } from "../models/Cart.js";
import { Order } from "../models/Order.js";
import { Product } from "../models/Product.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { calculateStoreDeliveryCharge } from "./cart.service.js";
import { uploadImageToCloudinary } from "./cloudinary.service.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const generateCheckoutGroupId = () => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `CHK-${datePart}-${rand}`;
};

const generateOrderNumber = () => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(3).toString("hex").toUpperCase();
  return `GB-${datePart}-${rand}`;
};

const isTransactionUnsupportedError = (err) => {
  const msg = err?.message || "";
  return (
    err?.code === 20 ||
    msg.includes("Transaction numbers are only allowed") ||
    msg.includes("does not support transactions")
  );
};

export const formatOrderDTO = (order) => ({
  id: order._id?.toString() || order.id,
  orderNumber: order.orderNumber,
  checkoutGroupId: order.checkoutGroupId,
  customer: order.customer?._id
    ? {
        id: order.customer._id.toString(),
        name: order.customer.name,
        email: order.customer.email,
      }
    : order.customer?.toString?.() || order.customer,
  store: order.store?._id
    ? {
        id: order.store._id.toString(),
        name: order.store.name,
        slug: order.store.slug || "",
        logo: order.store.logo || "",
        address: order.store.address || {},
      }
    : order.store?.toString?.() || order.store,
  items: (order.items || []).map((item) => ({
    productId: item.product?.toString?.() || item.product,
    name: item.name,
    image: item.image,
    unit: item.unit,
    quantity: item.quantity,
    regularPrice: item.regularPrice,
    discountPrice: item.discountPrice,
    unitPrice: item.unitPrice,
    lineSubtotal: item.lineSubtotal,
    lineDiscount: item.lineDiscount,
    lineTotal: item.lineTotal,
  })),
  deliveryInfo: order.deliveryInfo,
  subtotal: order.subtotal,
  discountAmount: order.discountAmount,
  deliveryCharge: order.deliveryCharge,
  totalAmount: order.totalAmount,
  orderStatus: order.orderStatus,
  paymentStatus: order.paymentStatus,
  paymentMethod: order.paymentMethod,
  transactionId: order.transactionId || null,
  cancelledAt: order.cancelledAt || null,
  cancelledBy: order.cancelledBy || null,
  createdAt: order.createdAt,
  updatedAt: order.updatedAt,
});

/**
 * Restores product stock quantities for a cancelled order once.
 */
export const restoreOrderItemsStock = async (items, session = null) => {
  for (const item of items) {
    const productId = item.product?._id || item.product;
    const options = session ? { session, new: true } : { new: true };
    await Product.findByIdAndUpdate(
      productId,
      {
        $inc: { stockQuantity: item.quantity },
        $set: { isAvailable: true },
      },
      options
    );
  }
};

export const getCustomerOverviewStats = async (customerId) => {
  const customerObjectId = new mongoose.Types.ObjectId(customerId);

  const [orderAgg, recentOrders] = await Promise.all([
    Order.aggregate([
      { $match: { customer: customerObjectId } },
      {
        $group: {
          _id: "$orderStatus",
          count: { $sum: 1 },
        },
      },
    ]),
    Order.find({ customer: customerObjectId })
      .populate("store", "name slug logo")
      .sort({ createdAt: -1 })
      .limit(5)
      .lean(),
  ]);

  const counts = {
    pending: 0,
    confirmed: 0,
    ready_for_delivery: 0,
    out_for_delivery: 0,
    delivered: 0,
    cancelled: 0,
  };

  let totalOrders = 0;
  for (const row of orderAgg) {
    const status = row._id;
    const count = row.count || 0;
    totalOrders += count;
    if (status in counts) {
      counts[status] = count;
    }
  }

  return {
    metrics: {
      totalOrders,
      pendingOrders: counts.pending,
      deliveredOrders: counts.delivered,
      cancelledOrders: counts.cancelled,
      inProgressOrders:
        counts.confirmed + counts.ready_for_delivery + counts.out_for_delivery,
    },
    recentOrders: recentOrders.map(formatOrderDTO),
  };
};

const buildStoreOrderPayloads = async (customerId, deliveryInfo, idempotencyKey) => {
  const cart = await Cart.findOne({ customer: customerId }).lean();
  if (!cart || !cart.items || cart.items.length === 0) {
    throw new ApiError(400, "Your shopping cart is empty.");
  }

  const productIds = cart.items.map((item) => item.product);
  const products = await Product.find({ _id: { $in: productIds } })
    .populate("store", "name slug isActive")
    .populate("category", "name slug isActive")
    .lean();

  const productMap = new Map(products.map((p) => [p._id.toString(), p]));
  const storeGroupsMap = new Map();

  for (const cartItem of cart.items) {
    const product = productMap.get(cartItem.product.toString());
    if (!product) {
      throw new ApiError(
        400,
        "One or more items in your cart no longer exist. Please update your cart."
      );
    }
    if (!product.store || !product.store.isActive) {
      throw new ApiError(
        400,
        `Store for "${product.name}" is currently inactive.`
      );
    }
    if (!product.category || !product.category.isActive) {
      throw new ApiError(
        400,
        `Category for "${product.name}" is currently inactive.`
      );
    }
    if (!product.isAvailable || product.stockQuantity <= 0) {
      throw new ApiError(
        400,
        `"${product.name}" is currently out of stock. Remove it to continue checkout.`
      );
    }
    if (product.stockQuantity < cartItem.quantity) {
      throw new ApiError(
        409,
        `Insufficient stock for "${product.name}". Only ${product.stockQuantity} left.`
      );
    }

    const regularPrice = Number(product.regularPrice);
    const hasDiscount =
      product.discountPrice !== null &&
      product.discountPrice !== undefined &&
      Number(product.discountPrice) < regularPrice;
    const discountPrice = hasDiscount ? Number(product.discountPrice) : null;
    const unitPrice = hasDiscount ? discountPrice : regularPrice;

    const lineSubtotal = Number((regularPrice * cartItem.quantity).toFixed(2));
    const lineDiscount = Number(
      ((regularPrice - unitPrice) * cartItem.quantity).toFixed(2)
    );
    const lineTotal = Number((unitPrice * cartItem.quantity).toFixed(2));

    const storeId = product.store._id.toString();
    if (!storeGroupsMap.has(storeId)) {
      storeGroupsMap.set(storeId, {
        storeId,
        store: product.store._id,
        items: [],
        stockAdjustments: [],
        subtotal: 0,
        discountAmount: 0,
      });
    }

    const group = storeGroupsMap.get(storeId);
    group.items.push({
      product: product._id,
      name: product.name,
      image: product.image,
      unit: product.unit,
      quantity: cartItem.quantity,
      regularPrice,
      discountPrice,
      unitPrice,
      lineSubtotal,
      lineDiscount,
      lineTotal,
    });
    group.stockAdjustments.push({
      productId: product._id,
      name: product.name,
      quantity: cartItem.quantity,
    });
    group.subtotal = Number((group.subtotal + lineSubtotal).toFixed(2));
    group.discountAmount = Number(
      (group.discountAmount + lineDiscount).toFixed(2)
    );
  }

  const checkoutGroupId = generateCheckoutGroupId();
  const orderPayloads = [];
  const allStockAdjustments = [];

  for (const group of storeGroupsMap.values()) {
    const netSubtotal = Number(
      (group.subtotal - group.discountAmount).toFixed(2)
    );
    const deliveryCharge = calculateStoreDeliveryCharge(netSubtotal);
    const totalAmount = Number((netSubtotal + deliveryCharge).toFixed(2));

    orderPayloads.push({
      orderNumber: generateOrderNumber(),
      checkoutGroupId,
      idempotencyKey: idempotencyKey || null,
      customer: customerId,
      store: group.store,
      items: group.items,
      deliveryInfo,
      subtotal: group.subtotal,
      discountAmount: group.discountAmount,
      deliveryCharge,
      totalAmount,
      orderStatus: "pending",
      paymentStatus: "unpaid",
      paymentMethod: "unselected",
      transactionId: null,
    });

    allStockAdjustments.push(...group.stockAdjustments);
  }

  return { checkoutGroupId, orderPayloads, allStockAdjustments };
};

const decrementProductStockAtomically = async (
  { productId, name, quantity },
  session = null
) => {
  const options = session ? { session, new: true } : { new: true };
  const updated = await Product.findOneAndUpdate(
    {
      _id: productId,
      isAvailable: true,
      stockQuantity: { $gte: quantity },
    },
    { $inc: { stockQuantity: -quantity } },
    options
  );

  if (!updated) {
    throw new ApiError(
      409,
      `Insufficient stock for "${name}" while placing your order.`
    );
  }

  if (updated.stockQuantity <= 0 && updated.isAvailable) {
    await Product.findByIdAndUpdate(
      productId,
      { $set: { isAvailable: false } },
      session ? { session } : {}
    );
  }

  return updated;
};

/**
 * Executes multi-store checkout atomically using MongoDB transactions when supported,
 * with a documented compensation rollback fallback if the MongoDB deployment does not
 * support multi-document transactions (e.g., standalone server).
 */
export const checkoutCustomerCart = async (
  customerId,
  { recipientName, contactNumber, deliveryAddress, postcode, deliveryNotes = "", idempotencyKey }
) => {
  if (idempotencyKey) {
    const existingOrders = await Order.find({
      customer: customerId,
      idempotencyKey,
    })
      .populate("store", "name slug logo address")
      .sort({ createdAt: 1 })
      .lean();

    if (existingOrders.length > 0) {
      return {
        checkoutGroupId: existingOrders[0].checkoutGroupId,
        orders: existingOrders.map(formatOrderDTO),
        duplicatePrevented: true,
        transactionMode: "idempotent_replay",
      };
    }
  }

  const deliveryInfo = {
    recipientName,
    contactNumber,
    deliveryAddress,
    postcode,
    deliveryNotes,
  };

  const { checkoutGroupId, orderPayloads, allStockAdjustments } =
    await buildStoreOrderPayloads(customerId, deliveryInfo, idempotencyKey);

  let createdOrderIds = [];
  let transactionMode = "mongodb_transaction";

  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const adj of allStockAdjustments) {
        await decrementProductStockAtomically(adj, session);
      }

      const createdDocs = await Order.insertMany(orderPayloads, { session });
      createdOrderIds = createdDocs.map((d) => d._id);

      await Cart.findOneAndUpdate(
        { customer: customerId },
        { $set: { items: [] } },
        { session }
      );
    });
  } catch (err) {
    if (!isTransactionUnsupportedError(err)) {
      throw err;
    }

    // Compensated fallback when MongoDB does not support replica-set transactions
    transactionMode = "compensated_fallback";
    const decremented = [];
    const insertedIds = [];

    try {
      for (const adj of allStockAdjustments) {
        await decrementProductStockAtomically(adj, null);
        decremented.push(adj);
      }

      const createdDocs = await Order.insertMany(orderPayloads);
      for (const doc of createdDocs) {
        insertedIds.push(doc._id);
      }

      await Cart.findOneAndUpdate(
        { customer: customerId },
        { $set: { items: [] } }
      );

      createdOrderIds = insertedIds;
    } catch (fallbackErr) {
      if (insertedIds.length > 0) {
        await Order.deleteMany({ _id: { $in: insertedIds } });
      }
      if (decremented.length > 0) {
        await restoreOrderItemsStock(
          decremented.map((d) => ({
            product: d.productId,
            quantity: d.quantity,
          }))
        );
      }
      throw fallbackErr;
    }
  } finally {
    await session.endSession();
  }

  const hydratedOrders = await Order.find({ _id: { $in: createdOrderIds } })
    .populate("store", "name slug logo address")
    .sort({ createdAt: 1 })
    .lean();

  return {
    checkoutGroupId,
    orders: hydratedOrders.map(formatOrderDTO),
    duplicatePrevented: false,
    transactionMode,
  };
};

export const listCustomerOrders = async (
  customerId,
  { search, status, page, limit }
) => {
  const filter = { customer: customerId };

  if (status && status !== "all") {
    filter.orderStatus = status;
  }

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { orderNumber: safePattern },
      { checkoutGroupId: safePattern },
    ];
  }

  const totalOrders = await Order.countDocuments(filter);
  const totalPages = totalOrders === 0 ? 0 : Math.ceil(totalOrders / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await Order.find(filter)
    .populate("store", "name slug logo address")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    orders: docs.map(formatOrderDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalOrders,
      limit,
    },
  };
};

export const getCustomerOrderById = async (customerId, orderId) => {
  const order = await Order.findOne({ _id: orderId, customer: customerId })
    .populate("store", "name slug logo address contact")
    .lean();

  if (!order) {
    throw new ApiError(404, "Order not found.");
  }

  const siblingOrders = await Order.find({
    customer: customerId,
    checkoutGroupId: order.checkoutGroupId,
    _id: { $ne: order._id },
  })
    .populate("store", "name slug")
    .select("orderNumber store orderStatus totalAmount")
    .lean();

  return {
    order: formatOrderDTO(order),
    siblingOrders: siblingOrders.map((sib) => ({
      id: sib._id.toString(),
      orderNumber: sib.orderNumber,
      storeName: sib.store?.name || "Partner Store",
      orderStatus: sib.orderStatus,
      totalAmount: sib.totalAmount,
    })),
  };
};

export const cancelCustomerOrder = async (customerId, orderId) => {
  const existing = await Order.findOne({ _id: orderId, customer: customerId })
    .select("orderStatus stockRestored")
    .lean();

  if (!existing) {
    throw new ApiError(404, "Order not found.");
  }

  if (existing.orderStatus === "cancelled") {
    throw new ApiError(400, "Order has already been cancelled.");
  }

  if (existing.orderStatus !== "pending") {
    throw new ApiError(
      400,
      `Only pending orders can be cancelled by the customer. Current status: ${existing.orderStatus}.`
    );
  }

  // Atomic guard prevents duplicate cancellation & double stock restoration
  const updated = await Order.findOneAndUpdate(
    {
      _id: orderId,
      customer: customerId,
      orderStatus: "pending",
      stockRestored: false,
    },
    {
      $set: {
        orderStatus: "cancelled",
        stockRestored: true,
        cancelledAt: new Date(),
        cancelledBy: "customer",
      },
    },
    { new: true }
  ).populate("store", "name slug logo address");

  if (!updated) {
    throw new ApiError(
      409,
      "Order could not be cancelled because its status changed concurrently."
    );
  }

  await restoreOrderItemsStock(updated.items);

  return formatOrderDTO(updated.toObject());
};

export const updateCustomerProfile = async (
  customerId,
  updates,
  photoFile = null,
  photoUploader = uploadImageToCloudinary
) => {
  const user = await User.findById(customerId);
  if (!user || user.role !== "customer") {
    throw new ApiError(404, "Customer account not found.");
  }

  if (updates.name !== undefined) user.name = updates.name;

  if (photoFile) {
    const uploaded = await photoUploader(photoFile, {
      folder: "greenbasket/profiles",
    });
    user.photoURL = uploaded.url;
  } else if (updates.photoURL !== undefined) {
    user.photoURL = updates.photoURL;
  }

  await user.save();
  return user.toSafeObject();
};
