import mongoose from "mongoose";
import { Category } from "../models/Category.js";
import { Product } from "../models/Product.js";
import { Store } from "../models/Store.js";
import { ApiError } from "../utils/ApiError.js";

const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SORT_MAP = {
  newest: { createdAt: -1 },
  price_asc: { regularPrice: 1, createdAt: -1 },
  price_desc: { regularPrice: -1, createdAt: -1 },
  discount_desc: { discountPrice: 1, regularPrice: -1, createdAt: -1 },
  name_asc: { name: 1 },
};

const effectivePriceExpression = {
  $cond: [
    {
      $and: [
        { $ne: ["$discountPrice", null] },
        { $lt: ["$discountPrice", "$regularPrice"] },
      ],
    },
    "$discountPrice",
    "$regularPrice",
  ],
};

export const formatProductDTO = (product) => {
  const regularPrice = Number(product.regularPrice ?? 0);
  const rawDiscount =
    product.discountPrice === null || product.discountPrice === undefined
      ? null
      : Number(product.discountPrice);
  const hasDiscount =
    rawDiscount !== null && rawDiscount >= 0 && rawDiscount < regularPrice;
  const effectivePrice = hasDiscount ? rawDiscount : regularPrice;
  const discountPercentage =
    hasDiscount && regularPrice > 0
      ? Math.round(((regularPrice - rawDiscount) / regularPrice) * 100)
      : 0;
  const stockQuantity = Number(product.stockQuantity ?? 0);
  const inStock = Boolean(product.isAvailable) && stockQuantity > 0;

  return {
    id: product._id?.toString() || product.id,
    name: product.name,
    description: product.description,
    image: product.image,
    unit: product.unit,
    regularPrice,
    discountPrice: hasDiscount ? rawDiscount : null,
    effectivePrice,
    hasDiscount,
    discountPercentage,
    stockQuantity,
    isAvailable: Boolean(product.isAvailable),
    inStock,
    category: product.category
      ? {
          id: product.category._id?.toString() || product.category.id,
          name: product.category.name,
          slug: product.category.slug,
          image: product.category.image || "",
        }
      : null,
    store: product.store
      ? {
          id: product.store._id?.toString() || product.store.id,
          name: product.store.name,
          slug: product.store.slug,
          logo: product.store.logo || "",
          address: product.store.address || {},
          contact: product.store.contact || {},
        }
      : null,
    createdAt: product.createdAt,
    updatedAt: product.updatedAt,
  };
};

export const formatStoreDTO = (store) => ({
  id: store._id?.toString() || store.id,
  name: store.name,
  slug: store.slug,
  description: store.description || "",
  logo: store.logo || "",
  address: store.address || {},
  contact: store.contact || {},
  isActive: Boolean(store.isActive),
});

export const formatCategoryDTO = (category) => ({
  id: category._id?.toString() || category.id,
  name: category.name,
  slug: category.slug,
  image: category.image || "",
  description: category.description || "",
  isActive: Boolean(category.isActive),
});

const resolveActiveEntityIds = async () => {
  const [activeCategories, activeStores] = await Promise.all([
    Category.find({ isActive: true }).select("_id slug").lean(),
    Store.find({ isActive: true }).select("_id slug").lean(),
  ]);

  return { activeCategories, activeStores };
};

const matchEntityId = (entities, identifier) => {
  if (!identifier) return null;
  const trimmed = identifier.trim();
  const isObjectId = mongoose.Types.ObjectId.isValid(trimmed);

  const match = entities.find(
    (item) =>
      (isObjectId && item._id.toString() === trimmed) ||
      item.slug?.toLowerCase() === trimmed.toLowerCase()
  );

  return match ? match._id : false;
};

export const listPublicProducts = async (params) => {
  const {
    search,
    category,
    store,
    minPrice,
    maxPrice,
    availability,
    onOffer,
    sort,
    page,
    limit,
  } = params;

  const { activeCategories, activeStores } = await resolveActiveEntityIds();

  const emptyResult = {
    products: [],
    pagination: {
      currentPage: page,
      totalPages: 0,
      totalProducts: 0,
      limit,
    },
  };

  if (activeCategories.length === 0 || activeStores.length === 0) {
    return emptyResult;
  }

  const matchedCategoryId = matchEntityId(activeCategories, category);
  if (matchedCategoryId === false) {
    return emptyResult;
  }

  const matchedStoreId = matchEntityId(activeStores, store);
  if (matchedStoreId === false) {
    return emptyResult;
  }

  const filter = {
    category: matchedCategoryId || {
      $in: activeCategories.map((c) => c._id),
    },
    store: matchedStoreId || {
      $in: activeStores.map((s) => s._id),
    },
  };

  const andConditions = [];

  if (search) {
    const safePattern = new RegExp(escapeRegex(search), "i");
    andConditions.push({
      $or: [{ name: safePattern }, { description: safePattern }],
    });
  }

  if (availability === "in_stock") {
    filter.isAvailable = true;
    filter.stockQuantity = { $gt: 0 };
  } else if (availability === "out_of_stock") {
    andConditions.push({
      $or: [{ isAvailable: false }, { stockQuantity: { $lte: 0 } }],
    });
  }

  if (onOffer) {
    filter.discountPrice = { $ne: null };
    andConditions.push({
      $expr: { $lt: ["$discountPrice", "$regularPrice"] },
    });
  }

  if (minPrice !== undefined) {
    andConditions.push({
      $expr: { $gte: [effectivePriceExpression, minPrice] },
    });
  }

  if (maxPrice !== undefined) {
    andConditions.push({
      $expr: { $lte: [effectivePriceExpression, maxPrice] },
    });
  }

  if (andConditions.length > 0) {
    filter.$and = andConditions;
  }

  const totalProducts = await Product.countDocuments(filter);
  const totalPages = totalProducts === 0 ? 0 : Math.ceil(totalProducts / limit);
  const safePage = totalPages > 0 ? Math.min(page, totalPages) : page;
  const skip = (safePage - 1) * limit;

  const docs = await Product.find(filter)
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .sort(SORT_MAP[sort] || SORT_MAP.newest)
    .skip(skip)
    .limit(limit)
    .lean();

  return {
    products: docs.map(formatProductDTO),
    pagination: {
      currentPage: safePage,
      totalPages,
      totalProducts,
      limit,
    },
  };
};

export const listFeaturedProducts = async (limit = 8) => {
  const { activeCategories, activeStores } = await resolveActiveEntityIds();
  if (activeCategories.length === 0 || activeStores.length === 0) {
    return [];
  }

  const docs = await Product.find({
    category: { $in: activeCategories.map((c) => c._id) },
    store: { $in: activeStores.map((s) => s._id) },
    isAvailable: true,
    stockQuantity: { $gt: 0 },
  })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .sort({ createdAt: -1, stockQuantity: -1 })
    .limit(limit)
    .lean();

  return docs.map(formatProductDTO);
};

export const listOfferProducts = async (limit = 6) => {
  const { activeCategories, activeStores } = await resolveActiveEntityIds();
  if (activeCategories.length === 0 || activeStores.length === 0) {
    return [];
  }

  const docs = await Product.find({
    category: { $in: activeCategories.map((c) => c._id) },
    store: { $in: activeStores.map((s) => s._id) },
    isAvailable: true,
    stockQuantity: { $gt: 0 },
    discountPrice: { $ne: null },
    $expr: { $lt: ["$discountPrice", "$regularPrice"] },
  })
    .populate("category", "name slug image")
    .populate("store", "name slug logo address")
    .sort({ createdAt: -1 })
    .limit(limit * 2)
    .lean();

  return docs
    .map(formatProductDTO)
    .filter((item) => item.hasDiscount)
    .sort((a, b) => b.discountPercentage - a.discountPercentage)
    .slice(0, limit);
};

export const getPublicProductById = async (productId) => {
  const product = await Product.findById(productId)
    .populate("category", "name slug image isActive")
    .populate("store", "name slug logo description address contact isActive")
    .lean();

  if (
    !product ||
    !product.category ||
    !product.category.isActive ||
    !product.store ||
    !product.store.isActive
  ) {
    throw new ApiError(404, "Product not found or currently unavailable.");
  }

  return formatProductDTO(product);
};

export const listPublicCategories = async () => {
  const categories = await Category.find({ isActive: true })
    .select("name slug image description isActive")
    .sort({ name: 1 })
    .lean();

  return categories.map(formatCategoryDTO);
};

export const listPublicStores = async () => {
  const stores = await Store.find({ isActive: true })
    .select("name slug description logo address contact isActive")
    .sort({ name: 1 })
    .lean();

  return stores.map(formatStoreDTO);
};

export const getPublicStoreById = async (storeId) => {
  const store = await Store.findOne({ _id: storeId, isActive: true })
    .select("name slug description logo address contact isActive")
    .lean();

  if (!store) {
    throw new ApiError(404, "Store not found or currently inactive.");
  }

  return formatStoreDTO(store);
};
