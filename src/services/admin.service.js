import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { Store } from "../models/Store.js";
import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const slugify = (text) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "store";

const generateUniqueStoreSlug = async (name) => {
  const baseSlug = slugify(name);
  let candidate = baseSlug;
  let counter = 1;

  while (await Store.exists({ slug: candidate })) {
    counter += 1;
    candidate = `${baseSlug}-${counter}`;
  }

  return candidate;
};

const formatManagerDTO = (user) => ({
  id: user._id?.toString() || user.id,
  name: user.name,
  email: user.email,
  photoURL: user.photoURL || "",
  role: user.role,
  status: user.status,
  assignedStore: user.assignedStore
    ? {
        id: user.assignedStore._id?.toString() || user.assignedStore.id || String(user.assignedStore),
        name: user.assignedStore.name || null,
        slug: user.assignedStore.slug || null,
        isActive: user.assignedStore.isActive ?? null,
      }
    : null,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
});

const formatAdminStoreDTO = (store) => ({
  id: store._id?.toString() || store.id,
  name: store.name,
  slug: store.slug,
  description: store.description || "",
  logo: store.logo || "",
  address: store.address || {},
  contact: store.contact || {},
  isActive: Boolean(store.isActive),
  manager: store.manager
    ? {
        id: store.manager._id?.toString() || store.manager.id || String(store.manager),
        name: store.manager.name || null,
        email: store.manager.email || null,
        status: store.manager.status || null,
      }
    : null,
  createdAt: store.createdAt,
  updatedAt: store.updatedAt,
});

/**
 * Computes Admin Dashboard overview metrics via MongoDB aggregation pipelines.
 * Order and Payment metrics return null with module readiness flags until those
 * models are implemented in their dedicated phases.
 */
export const getAdminOverviewStats = async () => {
  const [userAgg, storeAgg, productAgg, categoryAgg] = await Promise.all([
    User.aggregate([
      { $match: { role: { $in: ["customer", "store_manager"] } } },
      {
        $group: {
          _id: { role: "$role", status: "$status" },
          count: { $sum: 1 },
        },
      },
    ]),
    Store.aggregate([
      {
        $group: {
          _id: "$isActive",
          count: { $sum: 1 },
        },
      },
    ]),
    Product.aggregate([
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
        },
      },
    ]),
    Product.aggregate([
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
          count: { $sum: 1 },
        },
      },
      { $sort: { count: -1, _id: 1 } },
      {
        $project: {
          _id: 0,
          category: "$_id",
          products: "$count",
        },
      },
    ]),
  ]);

  let totalCustomers = 0;
  let totalStoreManagers = 0;
  const managerStatusBreakdown = {
    active: 0,
    pending: 0,
    inactive: 0,
  };

  for (const row of userAgg) {
    const role = row._id?.role;
    const status = row._id?.status;
    const count = row.count || 0;

    if (role === "customer") {
      totalCustomers += count;
    } else if (role === "store_manager") {
      totalStoreManagers += count;
      if (status in managerStatusBreakdown) {
        managerStatusBreakdown[status] += count;
      }
    }
  }

  let activeStores = 0;
  let inactiveStores = 0;
  for (const row of storeAgg) {
    if (row._id === true) activeStores += row.count || 0;
    else inactiveStores += row.count || 0;
  }
  const totalStores = activeStores + inactiveStores;

  const productStats = productAgg[0] || {
    totalProducts: 0,
    availableProducts: 0,
  };

  const OrderModel = mongoose.models.Order;
  const PaymentModel = mongoose.models.Payment;

  let totalOrders = null;
  let pendingOrders = null;
  let deliveredOrders = null;
  let totalRevenue = null;

  if (OrderModel) {
    const orderAgg = await OrderModel.aggregate([
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          pendingOrders: {
            $sum: {
              $cond: [{ $eq: ["$orderStatus", "pending"] }, 1, 0],
            },
          },
          deliveredOrders: {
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
      deliveredOrders: 0,
    };
    totalOrders = orderSummary.totalOrders;
    pendingOrders = orderSummary.pendingOrders;
    deliveredOrders = orderSummary.deliveredOrders;
  }

  if (PaymentModel) {
    const paymentAgg = await PaymentModel.aggregate([
      { $match: { paymentStatus: "paid" } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: "$amount" },
        },
      },
    ]);
    totalRevenue = paymentAgg[0]?.totalRevenue || 0;
  }

  return {
    metrics: {
      totalCustomers,
      totalStoreManagers,
      totalStores,
      activeStores,
      inactiveStores,
      totalProducts: productStats.totalProducts,
      availableProducts: productStats.availableProducts,
      totalOrders,
      pendingOrders,
      deliveredOrders,
      totalRevenue,
    },
    charts: {
      productsByCategory: categoryAgg,
      storeManagerStatus: [
        { status: "Active", count: managerStatusBreakdown.active },
        { status: "Pending", count: managerStatusBreakdown.pending },
        { status: "Inactive", count: managerStatusBreakdown.inactive },
      ],
      storeStatus: [
        { status: "Active", count: activeStores },
        { status: "Inactive", count: inactiveStores },
      ],
    },
    modules: {
      ordersReady: Boolean(OrderModel),
      paymentsReady: Boolean(PaymentModel),
    },
  };
};

export const listStoreManagers = async ({ search, status, page, limit }) => {
  const filter = { role: "store_manager" };

  if (status && status !== "all") {
    filter.status = status;
  }

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [{ name: safePattern }, { email: safePattern }];
  }

  const totalManagers = await User.countDocuments(filter);
  const totalPages = totalManagers === 0 ? 0 : Math.ceil(totalManagers / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const managers = await User.find(filter)
    .populate("assignedStore", "name slug isActive")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    managers: managers.map(formatManagerDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalManagers,
      limit,
    },
  };
};

export const updateStoreManagerStatus = async (managerId, status) => {
  const manager = await User.findById(managerId).populate(
    "assignedStore",
    "name slug isActive"
  );

  if (!manager || manager.role !== "store_manager") {
    throw new ApiError(404, "Store Manager not found.");
  }

  manager.status = status;
  await manager.save();

  return formatManagerDTO(manager);
};

/**
 * Safely updates bidirectional Store <-> Store Manager assignment so neither
 * store nor manager ends up with conflicting references.
 */
const syncStoreAndManagerAssignment = async ({ storeId, managerId }) => {
  let targetStore = null;
  let targetManager = null;

  if (storeId) {
    targetStore = await Store.findById(storeId);
    if (!targetStore) {
      throw new ApiError(404, "Target store not found.");
    }
  }

  if (managerId) {
    targetManager = await User.findById(managerId);
    if (!targetManager || targetManager.role !== "store_manager") {
      throw new ApiError(
        400,
        "Assigned manager must be an existing user with role store_manager."
      );
    }
  }

  // Unassign any previous manager from targetStore
  if (
    targetStore?.manager &&
    (!targetManager ||
      targetStore.manager.toString() !== targetManager._id.toString())
  ) {
    await User.findByIdAndUpdate(targetStore.manager, {
      $set: { assignedStore: null },
    });
  }

  // Unassign targetManager from any other previously assigned store
  if (
    targetManager?.assignedStore &&
    (!targetStore ||
      targetManager.assignedStore.toString() !== targetStore._id.toString())
  ) {
    await Store.findByIdAndUpdate(targetManager.assignedStore, {
      $set: { manager: null },
    });
  }

  if (targetStore) {
    targetStore.manager = targetManager ? targetManager._id : null;
    await targetStore.save();
  }

  if (targetManager) {
    targetManager.assignedStore = targetStore ? targetStore._id : null;
    await targetManager.save();
  }

  return { targetStore, targetManager };
};

export const assignStoreToManager = async (
  managerId,
  { storeId, activate = false }
) => {
  const manager = await User.findById(managerId);
  if (!manager || manager.role !== "store_manager") {
    throw new ApiError(404, "Store Manager not found.");
  }

  if (storeId === null) {
    if (manager.assignedStore) {
      await Store.findByIdAndUpdate(manager.assignedStore, {
        $set: { manager: null },
      });
    }
    manager.assignedStore = null;
    await manager.save();
  } else {
    await syncStoreAndManagerAssignment({
      storeId,
      managerId: manager._id.toString(),
    });
  }

  if (activate) {
    await User.findByIdAndUpdate(manager._id, {
      $set: { status: "active" },
    });
  }

  const updated = await User.findById(manager._id)
    .populate("assignedStore", "name slug isActive")
    .lean();

  return formatManagerDTO(updated);
};

export const listAdminStores = async ({ search, status, page, limit }) => {
  const filter = {};

  if (status === "active") filter.isActive = true;
  else if (status === "inactive") filter.isActive = false;

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { name: safePattern },
      { "address.area": safePattern },
      { "address.city": safePattern },
    ];
  }

  const totalStores = await Store.countDocuments(filter);
  const totalPages = totalStores === 0 ? 0 : Math.ceil(totalStores / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const stores = await Store.find(filter)
    .populate("manager", "name email status")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    stores: stores.map(formatAdminStoreDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalStores,
      limit,
    },
  };
};

export const createAdminStore = async (payload) => {
  const { managerId, ...storeFields } = payload;

  if (managerId) {
    const candidate = await User.findById(managerId).select("role");
    if (!candidate || candidate.role !== "store_manager") {
      throw new ApiError(
        400,
        "Assigned manager must be an existing user with role store_manager."
      );
    }
  }

  const slug = await generateUniqueStoreSlug(storeFields.name);
  const store = await Store.create({
    ...storeFields,
    slug,
    manager: null,
  });

  if (managerId) {
    await syncStoreAndManagerAssignment({
      storeId: store._id.toString(),
      managerId,
    });
  }

  const hydrated = await Store.findById(store._id)
    .populate("manager", "name email status")
    .lean();

  return formatAdminStoreDTO(hydrated);
};

export const updateAdminStore = async (storeId, payload) => {
  const store = await Store.findById(storeId);
  if (!store) {
    throw new ApiError(404, "Store not found.");
  }

  const { managerId, ...updatableFields } = payload;

  if (updatableFields.name !== undefined) store.name = updatableFields.name;
  if (updatableFields.description !== undefined)
    store.description = updatableFields.description;
  if (updatableFields.logo !== undefined) store.logo = updatableFields.logo;
  if (updatableFields.address !== undefined) {
    store.address = { ...store.address?.toObject?.(), ...updatableFields.address };
  }
  if (updatableFields.contact !== undefined) {
    store.contact = { ...store.contact?.toObject?.(), ...updatableFields.contact };
  }
  if (updatableFields.isActive !== undefined) {
    store.isActive = updatableFields.isActive;
  }

  await store.save();

  if (managerId !== undefined) {
    if (managerId === null) {
      if (store.manager) {
        await User.findByIdAndUpdate(store.manager, {
          $set: { assignedStore: null },
        });
      }
      store.manager = null;
      await store.save();
    } else {
      await syncStoreAndManagerAssignment({
        storeId: store._id.toString(),
        managerId,
      });
    }
  }

  const hydrated = await Store.findById(store._id)
    .populate("manager", "name email status")
    .lean();

  return formatAdminStoreDTO(hydrated);
};

export const updateAdminStoreStatus = async (storeId, isActive) => {
  const store = await Store.findById(storeId).populate(
    "manager",
    "name email status"
  );
  if (!store) {
    throw new ApiError(404, "Store not found.");
  }

  store.isActive = isActive;
  await store.save();

  return formatAdminStoreDTO(store);
};

export const listAdminTransactions = async ({
  status,
  method,
  search,
  page,
  limit,
}) => {
  const PaymentModel = mongoose.models.Payment;

  if (!PaymentModel) {
    return {
      transactions: [],
      pagination: {
        currentPage: page,
        totalPages: 0,
        totalTransactions: 0,
        limit,
      },
      moduleReady: false,
      refundSupported: false,
    };
  }

  const filter = {};
  if (status && status !== "all") {
    filter.paymentStatus = status;
  }
  if (method && method !== "all") {
    filter.paymentMethod = method;
  }

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    filter.$or = [
      { transactionId: safePattern },
      { checkoutGroupId: safePattern },
    ];
  }

  const totalTransactions = await PaymentModel.countDocuments(filter);
  const totalPages =
    totalTransactions === 0 ? 0 : Math.ceil(totalTransactions / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await PaymentModel.find(filter)
    .populate("customer", "name email")
    .populate("orders", "orderNumber orderStatus")
    .sort({ createdAt: -1 })
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    transactions: docs.map((tx) => ({
      id: tx._id?.toString() || tx.id,
      transactionId: tx.transactionId,
      checkoutGroupId: tx.checkoutGroupId,
      orderNumbers: Array.isArray(tx.orders)
        ? tx.orders.map((o) => o?.orderNumber).filter(Boolean)
        : [],
      customerName: tx.customer?.name || "Customer",
      customerEmail: tx.customer?.email || "",
      paymentMethod: tx.paymentMethod,
      amount: tx.amount,
      currency: tx.currency || "BDT",
      paymentStatus: tx.paymentStatus,
      paidAt: tx.paidAt || null,
      createdAt: tx.createdAt,
    })),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalTransactions,
      limit,
    },
    moduleReady: true,
    refundSupported: false,
  };
};

export const updateAdminProfile = async (adminUserId, updates) => {
  const adminUser = await User.findById(adminUserId);
  if (!adminUser || adminUser.role !== "admin") {
    throw new ApiError(404, "Admin user not found.");
  }

  if (updates.name !== undefined) {
    adminUser.name = updates.name;
  }
  if (updates.photoURL !== undefined) {
    adminUser.photoURL = updates.photoURL;
  }

  await adminUser.save();
  return adminUser.toSafeObject();
};
