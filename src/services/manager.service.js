import mongoose from "mongoose";
import { env } from "../config/env.js";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";
import { Store } from "../models/Store.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { formatProductDTO } from "./catalog.service.js";
import { uploadImageToCloudinary } from "./cloudinary.service.js";
import { formatOrderDTO, restoreOrderItemsStock } from "./order.service.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const computeStockStatus = (product) => {
  const qty = Number(product.stockQuantity ?? 0);
  if (!product.isAvailable || qty <= 0) return "out_of_stock";
  if (qty <= env.lowStockThreshold) return "low_stock";
  return "in_stock";
};

const formatManagerProductDTO = (product) => {
  const base = formatProductDTO(product);
  return {
    ...base,
    stockStatus: computeStockStatus(base),
    lowStockThreshold: env.lowStockThreshold,
  };
};

const formatManagerStoreDTO = (store) => ({
  id: store._id?.toString() || store.id,
  name: store.name,
  slug: store.slug,
  description: store.description || "",
  logo: store.logo || "",
  address: store.address || {},
  contact: store.contact || {},
  isActive: Boolean(store.isActive),
  createdAt: store.createdAt,
  updatedAt: store.updatedAt,
});

/**
 * Computes Store Manager overview statistics scoped strictly to the manager's assigned store.
 */
export const getManagerOverviewStats = async (storeId) => {
  const storeObjectId = new mongoose.Types.ObjectId(storeId);
  const threshold = env.lowStockThreshold;

  const [storeDoc, productAgg, categoryAgg] = await Promise.all([
    Store.findById(storeObjectId).select("name slug isActive").lean(),
    Product.aggregate([
      { $match: { store: storeObjectId } },
      {
        $group: {
          _id: null,
          totalProducts: { $sum: 1 },
          availableProducts: {
            $sum: {
              $cond: [
                { $and: ["$isAvailable", { $gt: ["$stockQuantity", 0] }] },
                1,
                0,
              ],
            },
          },
          lowStockProducts: {
            $sum: {
              $cond: [
                {
                  $and: [
                    "$isAvailable",
                    { $gt: ["$stockQuantity", 0] },
                    { $lte: ["$stockQuantity", threshold] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          outOfStockProducts: {
            $sum: {
              $cond: [
                {
                  $or: [
                    { $eq: ["$isAvailable", false] },
                    { $lte: ["$stockQuantity", 0] },
                  ],
                },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    Product.aggregate([
      { $match: { store: storeObjectId } },
      {
        $lookup: {
          from: "categories",
          localField: "category",
          foreignField: "_id",
          as: "categoryDoc",
        },
      },
      {
        $unwind: {
          path: "$categoryDoc",
          preserveNullAndEmptyArrays: true,
        },
      },
      {
        $group: {
          _id: { $ifNull: ["$categoryDoc.name", "Uncategorized"] },
          products: { $sum: 1 },
        },
      },
      { $sort: { products: -1, _id: 1 } },
      {
        $project: {
          _id: 0,
          category: "$_id",
          products: 1,
        },
      },
    ]),
  ]);

  if (!storeDoc) {
    throw new ApiError(404, "Assigned store could not be found.");
  }

  const productSummary = productAgg[0] || {
    totalProducts: 0,
    availableProducts: 0,
    lowStockProducts: 0,
    outOfStockProducts: 0,
  };

  const OrderModel = mongoose.models.Order;
  const PaymentModel = mongoose.models.Payment;

  let totalOrders = null;
  let pendingOrders = null;
  let completedOrders = null;
  let totalSales = null;

  if (OrderModel) {
    const orderAgg = await OrderModel.aggregate([
      { $match: { store: storeObjectId } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          pendingOrders: {
            $sum: { $cond: [{ $eq: ["$orderStatus", "pending"] }, 1, 0] },
          },
          completedOrders: {
            $sum: {
              $cond: [{ $eq: ["$orderStatus", "delivered"] }, 1, 0],
            },
          },
        },
      },
    ]);

    const orderSummary = orderAgg[0] || {
      totalOrders: 0,
      pendingOrders: 0,
      completedOrders: 0,
    };
    totalOrders = orderSummary.totalOrders;
    pendingOrders = orderSummary.pendingOrders;
    completedOrders = orderSummary.completedOrders;
  }

  if (PaymentModel && OrderModel) {
    const salesAgg = await OrderModel.aggregate([
      {
        $match: {
          store: storeObjectId,
          paymentStatus: "paid",
          orderStatus: { $ne: "cancelled" },
        },
      },
      { $group: { _id: null, totalSales: { $sum: "$totalAmount" } } },
    ]);
    totalSales = salesAgg[0]?.totalSales || 0;
  }

  return {
    store: {
      id: storeDoc._id.toString(),
      name: storeDoc.name,
      slug: storeDoc.slug,
      isActive: Boolean(storeDoc.isActive),
    },
    lowStockThreshold: threshold,
    metrics: {
      totalProducts: productSummary.totalProducts,
      availableProducts: productSummary.availableProducts,
      lowStockProducts: productSummary.lowStockProducts,
      outOfStockProducts: productSummary.outOfStockProducts,
      totalOrders,
      pendingOrders,
      completedOrders,
      totalSales,
    },
    charts: {
      inventoryBreakdown: [
        {
          status: "Healthy Stock",
          count: Math.max(
            0,
            productSummary.availableProducts - productSummary.lowStockProducts
          ),
        },
        { status: "Low Stock", count: productSummary.lowStockProducts },
        { status: "Out of Stock", count: productSummary.outOfStockProducts },
      ],
      productsByCategory: categoryAgg,
    },
    modules: {
      ordersReady: Boolean(OrderModel),
      paymentsReady: Boolean(PaymentModel),
    },
  };
};

export const getAssignedStoreDetails = async (storeId) => {
  const store = await Store.findById(storeId).lean();
  if (!store) {
    throw new ApiError(404, "Assigned store not found.");
  }
  return formatManagerStoreDTO(store);
};

export const updateAssignedStoreDetails = async (storeId, payload) => {
  const store = await Store.findById(storeId);
  if (!store) {
    throw new ApiError(404, "Assigned store not found.");
  }

  if (payload.name !== undefined) store.name = payload.name;
  if (payload.description !== undefined) store.description = payload.description;
  if (payload.logo !== undefined) store.logo = payload.logo;
  if (payload.address !== undefined) {
    store.address = {
      ...store.address?.toObject?.(),
      ...payload.address,
    };
  }
  if (payload.contact !== undefined) {
    store.contact = {
      ...store.contact?.toObject?.(),
      ...payload.contact,
    };
  }

  await store.save();
  return formatManagerStoreDTO(store.toObject());
};

export const listManagerProducts = async (
  storeId,
  { search, category, availability, page, limit }
) => {
  const filter = { store: storeId };

  if (category) {
    if (!mongoose.Types.ObjectId.isValid(category)) {
      return {
        products: [],
        pagination: {
          currentPage: page,
          totalPages: 0,
          totalProducts: 0,
          limit,
        },
      };
    }
    filter.category = category;
  }

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ name: safePattern }, { description: safePattern }];
  }

  if (availability === "in_stock") {
    filter.isAvailable = true;
    filter.stockQuantity = { $gt: 0 };
  } else if (availability === "low_stock") {
    filter.isAvailable = true;
    filter.stockQuantity = { $gt: 0, $lte: env.lowStockThreshold };
  } else if (availability === "out_of_stock") {
    filter.$and = [
      ...(filter.$and || []),
      {
        $or: [{ isAvailable: false }, { stockQuantity: { $lte: 0 } }],
      },
    ];
  }

  const totalProducts = await Product.countDocuments(filter);
  const totalPages = totalProducts === 0 ? 0 : Math.ceil(totalProducts / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await Product.find(filter)
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    products: docs.map(formatManagerProductDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalProducts,
      limit,
    },
  };
};

export const getManagerProductById = async (storeId, productId) => {
  const product = await Product.findOne({ _id: productId, store: storeId })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .lean();

  if (!product) {
    throw new ApiError(404, "Product not found in your assigned store.");
  }

  return formatManagerProductDTO(product);
};

export const createManagerProduct = async (
  storeId,
  payload,
  file,
  imageUploader = uploadImageToCloudinary
) => {
  const activeCategory = await Category.findOne({
    _id: payload.category,
    isActive: true,
  }).lean();

  if (!activeCategory) {
    throw new ApiError(
      400,
      "Selected category does not exist or is currently inactive."
    );
  }

  const uploaded = await imageUploader(file);

  const isAvailable =
    payload.stockQuantity <= 0
      ? false
      : payload.isAvailable !== undefined
        ? payload.isAvailable
        : true;

  const product = await Product.create({
    name: payload.name,
    description: payload.description,
    image: uploaded.url,
    category: payload.category,
    store: storeId,
    unit: payload.unit,
    regularPrice: payload.regularPrice,
    discountPrice: payload.discountPrice ?? null,
    stockQuantity: payload.stockQuantity,
    isAvailable,
  });

  const hydrated = await Product.findOne({ _id: product._id, store: storeId })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .lean();

  return formatManagerProductDTO(hydrated);
};

export const updateManagerProduct = async (
  storeId,
  productId,
  payload,
  file,
  imageUploader = uploadImageToCloudinary
) => {
  const product = await Product.findOne({ _id: productId, store: storeId });
  if (!product) {
    throw new ApiError(404, "Product not found in your assigned store.");
  }

  if (payload.category !== undefined) {
    const activeCategory = await Category.findOne({
      _id: payload.category,
      isActive: true,
    }).lean();
    if (!activeCategory) {
      throw new ApiError(
        400,
        "Selected category does not exist or is currently inactive."
      );
    }
    product.category = payload.category;
  }

  const nextRegularPrice =
    payload.regularPrice !== undefined
      ? payload.regularPrice
      : product.regularPrice;
  const nextDiscountPrice =
    payload.discountPrice !== undefined
      ? payload.discountPrice
      : product.discountPrice;

  if (
    nextDiscountPrice !== null &&
    nextDiscountPrice !== undefined &&
    nextDiscountPrice > nextRegularPrice
  ) {
    throw new ApiError(400, "Discount price cannot exceed regular price.");
  }

  if (file) {
    const uploaded = await imageUploader(file);
    product.image = uploaded.url;
  }

  if (payload.name !== undefined) product.name = payload.name;
  if (payload.description !== undefined) product.description = payload.description;
  if (payload.unit !== undefined) product.unit = payload.unit;
  product.regularPrice = nextRegularPrice;
  product.discountPrice = nextDiscountPrice ?? null;

  if (payload.stockQuantity !== undefined) {
    product.stockQuantity = payload.stockQuantity;
    if (payload.stockQuantity <= 0) {
      product.isAvailable = false;
    } else if (payload.isAvailable !== undefined) {
      product.isAvailable = payload.isAvailable;
    }
  } else if (payload.isAvailable !== undefined) {
    product.isAvailable =
      product.stockQuantity <= 0 ? false : payload.isAvailable;
  }

  await product.save();

  const hydrated = await Product.findOne({ _id: product._id, store: storeId })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .lean();

  return formatManagerProductDTO(hydrated);
};

export const updateManagerProductStock = async (
  storeId,
  productId,
  { stockQuantity, isAvailable }
) => {
  const product = await Product.findOne({ _id: productId, store: storeId });
  if (!product) {
    throw new ApiError(404, "Product not found in your assigned store.");
  }

  product.stockQuantity = stockQuantity;
  if (stockQuantity <= 0) {
    product.isAvailable = false;
  } else {
    product.isAvailable = isAvailable !== undefined ? isAvailable : true;
  }

  await product.save();

  const hydrated = await Product.findOne({ _id: product._id, store: storeId })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .lean();

  return formatManagerProductDTO(hydrated);
};

export const deleteManagerProduct = async (storeId, productId) => {
  const deleted = await Product.findOneAndDelete({
    _id: productId,
    store: storeId,
  });

  if (!deleted) {
    throw new ApiError(404, "Product not found in your assigned store.");
  }

  return { id: deleted._id.toString() };
};

export const ALLOWED_MANAGER_ORDER_TRANSITIONS = {
  pending: ["confirmed", "cancelled"],
  confirmed: ["ready_for_delivery", "cancelled"],
  ready_for_delivery: ["out_for_delivery"],
  out_for_delivery: ["delivered"],
  delivered: [],
  cancelled: [],
};

export const listManagerOrders = async (
  storeId,
  { status, search, page, limit }
) => {
  const OrderModel = mongoose.models.Order;

  if (!OrderModel) {
    return {
      orders: [],
      pagination: {
        currentPage: page,
        totalPages: 0,
        totalOrders: 0,
        limit,
      },
      moduleReady: false,
    };
  }

  const filter = { store: storeId };
  if (status && status !== "all") {
    filter.orderStatus = status;
  }
  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ orderNumber: safePattern }];
  }

  const totalOrders = await OrderModel.countDocuments(filter);
  const totalPages = totalOrders === 0 ? 0 : Math.ceil(totalOrders / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await OrderModel.find(filter)
    .populate("customer", "name email")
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
    moduleReady: true,
  };
};

export const getManagerOrderById = async (storeId, orderId) => {
  const OrderModel = mongoose.models.Order;
  if (!OrderModel) {
    throw new ApiError(503, "Order module is unavailable.");
  }

  const order = await OrderModel.findOne({ _id: orderId, store: storeId })
    .populate("customer", "name email")
    .populate("store", "name slug logo address")
    .lean();

  if (!order) {
    throw new ApiError(404, "Order not found in your assigned store.");
  }

  return formatOrderDTO(order);
};

export const updateManagerOrderStatus = async (
  storeId,
  orderId,
  nextStatus
) => {
  const OrderModel = mongoose.models.Order;
  if (!OrderModel) {
    throw new ApiError(503, "Order module is unavailable.");
  }

  const currentOrder = await OrderModel.findOne({
    _id: orderId,
    store: storeId,
  })
    .select("orderStatus stockRestored items")
    .lean();

  if (!currentOrder) {
    throw new ApiError(404, "Order not found in your assigned store.");
  }

  const allowedNext =
    ALLOWED_MANAGER_ORDER_TRANSITIONS[currentOrder.orderStatus] || [];

  if (!allowedNext.includes(nextStatus)) {
    throw new ApiError(
      400,
      `Invalid status transition from "${currentOrder.orderStatus}" to "${nextStatus}".`
    );
  }

  if (nextStatus === "cancelled") {
    const cancelled = await OrderModel.findOneAndUpdate(
      {
        _id: orderId,
        store: storeId,
        orderStatus: currentOrder.orderStatus,
        stockRestored: false,
      },
      {
        $set: {
          orderStatus: "cancelled",
          stockRestored: true,
          cancelledAt: new Date(),
          cancelledBy: "store_manager",
        },
      },
      { new: true }
    )
      .populate("customer", "name email")
      .populate("store", "name slug logo address");

    if (!cancelled) {
      throw new ApiError(
        409,
        "Order status changed concurrently and could not be cancelled."
      );
    }

    await restoreOrderItemsStock(cancelled.items);
    return formatOrderDTO(cancelled.toObject());
  }

  const updated = await OrderModel.findOneAndUpdate(
    {
      _id: orderId,
      store: storeId,
      orderStatus: currentOrder.orderStatus,
    },
    { $set: { orderStatus: nextStatus } },
    { new: true }
  )
    .populate("customer", "name email")
    .populate("store", "name slug logo address");

  if (!updated) {
    throw new ApiError(
      409,
      "Order status changed concurrently. Please refresh and try again."
    );
  }

  return formatOrderDTO(updated.toObject());
};

/**
 * Narrowly scoped COD collection confirmation for delivered COD orders belonging
 * to the authenticated manager's assigned store. Never allows modifying online
 * (SSLCommerz) payment statuses, transaction IDs, or amounts.
 */
export const confirmManagerCodCollected = async (storeId, orderId) => {
  const OrderModel = mongoose.models.Order;
  const PaymentModel = mongoose.models.Payment;
  if (!OrderModel) {
    throw new ApiError(503, "Order module is unavailable.");
  }

  const existing = await OrderModel.findOne({ _id: orderId, store: storeId })
    .select("paymentMethod orderStatus paymentStatus checkoutGroupId")
    .lean();

  if (!existing) {
    throw new ApiError(404, "Order not found in your assigned store.");
  }

  if (existing.paymentMethod !== "cod") {
    throw new ApiError(
      403,
      "Store Managers cannot modify online payment statuses or transactions."
    );
  }

  if (existing.orderStatus !== "delivered") {
    throw new ApiError(
      400,
      "COD payment collection can only be confirmed after the order is delivered."
    );
  }

  if (existing.paymentStatus === "paid") {
    throw new ApiError(400, "This COD order has already been marked paid.");
  }

  const updated = await OrderModel.findOneAndUpdate(
    {
      _id: orderId,
      store: storeId,
      paymentMethod: "cod",
      orderStatus: "delivered",
      paymentStatus: "unpaid",
    },
    { $set: { paymentStatus: "paid" } },
    { new: true }
  )
    .populate("customer", "name email")
    .populate("store", "name slug logo address");

  if (!updated) {
    throw new ApiError(
      409,
      "Order payment status changed concurrently. Please refresh."
    );
  }

  if (PaymentModel) {
    const unpaidSiblings = await OrderModel.countDocuments({
      checkoutGroupId: updated.checkoutGroupId,
      orderStatus: { $ne: "cancelled" },
      paymentStatus: { $ne: "paid" },
    });

    if (unpaidSiblings === 0) {
      await PaymentModel.findOneAndUpdate(
        {
          checkoutGroupId: updated.checkoutGroupId,
          paymentMethod: "cod",
          paymentStatus: { $ne: "paid" },
        },
        {
          $set: {
            paymentStatus: "paid",
            paidAt: new Date(),
          },
        }
      );
    }
  }

  return formatOrderDTO(updated.toObject());
};

export const getManagerProfile = async (managerId) => {
  const user = await User.findById(managerId)
    .populate("assignedStore", "name slug isActive")
    .lean();

  if (!user || user.role !== "store_manager") {
    throw new ApiError(404, "Store Manager not found.");
  }

  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    photoURL: user.photoURL || "",
    role: user.role,
    status: user.status,
    assignedStore: user.assignedStore
      ? {
          id: user.assignedStore._id.toString(),
          name: user.assignedStore.name,
          slug: user.assignedStore.slug,
          isActive: Boolean(user.assignedStore.isActive),
        }
      : null,
  };
};

export const updateManagerProfile = async (managerId, updates) => {
  const user = await User.findById(managerId);
  if (!user || user.role !== "store_manager") {
    throw new ApiError(404, "Store Manager not found.");
  }

  if (updates.name !== undefined) user.name = updates.name;
  if (updates.photoURL !== undefined) user.photoURL = updates.photoURL;

  await user.save();
  return getManagerProfile(managerId);
};
