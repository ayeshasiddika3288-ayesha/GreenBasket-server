import { env } from "../config/env.js";
import { Cart } from "../models/Cart.js";
import { Product } from "../models/Product.js";
import { ApiError } from "../utils/ApiError.js";

export const calculateStoreDeliveryCharge = (netSubtotal) => {
  if (netSubtotal <= 0) return 0;
  if (
    env.freeDeliveryThreshold > 0 &&
    netSubtotal >= env.freeDeliveryThreshold
  ) {
    return 0;
  }
  return env.deliveryChargePerStore;
};

const evaluateProductPricing = (product) => {
  const regularPrice = Number(product.regularPrice ?? 0);
  const rawDiscount =
    product.discountPrice === null || product.discountPrice === undefined
      ? null
      : Number(product.discountPrice);
  const hasDiscount =
    rawDiscount !== null && rawDiscount >= 0 && rawDiscount < regularPrice;
  const unitPrice = hasDiscount ? rawDiscount : regularPrice;
  const discountPerUnit = hasDiscount ? regularPrice - rawDiscount : 0;

  return {
    regularPrice,
    discountPrice: hasDiscount ? rawDiscount : null,
    unitPrice,
    discountPerUnit,
    hasDiscount,
  };
};

/**
 * Hydrates a Cart document using authoritative database Product, Store, and Category records.
 */
export const hydrateCartDTO = (cartDoc) => {
  const rawItems = cartDoc?.items || [];
  const items = [];
  const storeGroupMap = new Map();

  let totalItemsCount = 0;
  let subtotal = 0;
  let discountAmount = 0;
  let hasUnavailableItems = false;

  for (const entry of rawItems) {
    const product = entry.product;
    const quantity = Number(entry.quantity ?? 0);

    if (!product || !product._id) {
      hasUnavailableItems = true;
      continue;
    }

    const store = product.store;
    const category = product.category;
    const storeActive = Boolean(store && store.isActive !== false);
    const categoryActive = Boolean(category && category.isActive !== false);
    const stockQuantity = Number(product.stockQuantity ?? 0);

    let itemAvailable = true;
    let unavailableReason = null;

    if (!store || !storeActive) {
      itemAvailable = false;
      unavailableReason = "Store is currently inactive";
    } else if (!category || !categoryActive) {
      itemAvailable = false;
      unavailableReason = "Category is currently inactive";
    } else if (!product.isAvailable || stockQuantity <= 0) {
      itemAvailable = false;
      unavailableReason = "Product is currently out of stock";
    } else if (stockQuantity < quantity) {
      itemAvailable = false;
      unavailableReason = `Only ${stockQuantity} left in stock`;
    }

    if (!itemAvailable) {
      hasUnavailableItems = true;
    }

    const pricing = evaluateProductPricing(product);
    const lineSubtotal = Number((pricing.regularPrice * quantity).toFixed(2));
    const lineDiscount = Number((pricing.discountPerUnit * quantity).toFixed(2));
    const lineTotal = Number((pricing.unitPrice * quantity).toFixed(2));

    totalItemsCount += quantity;
    subtotal += lineSubtotal;
    discountAmount += lineDiscount;

    const storeId = store?._id?.toString() || "unknown";
    const storeName = store?.name || "Unavailable Store";

    const hydratedItem = {
      productId: product._id.toString(),
      name: product.name,
      image: product.image,
      unit: product.unit,
      quantity,
      regularPrice: pricing.regularPrice,
      discountPrice: pricing.discountPrice,
      unitPrice: pricing.unitPrice,
      hasDiscount: pricing.hasDiscount,
      lineSubtotal,
      lineDiscount,
      lineTotal,
      stockQuantity,
      isAvailable: Boolean(product.isAvailable),
      itemAvailable,
      unavailableReason,
      store: store
        ? {
            id: storeId,
            name: storeName,
            slug: store.slug || "",
            isActive: storeActive,
          }
        : null,
    };

    items.push(hydratedItem);

    if (!storeGroupMap.has(storeId)) {
      storeGroupMap.set(storeId, {
        storeId,
        storeName,
        storeSlug: store?.slug || "",
        items: [],
        subtotal: 0,
        discountAmount: 0,
        netSubtotal: 0,
        deliveryCharge: 0,
        totalAmount: 0,
      });
    }

    const group = storeGroupMap.get(storeId);
    group.items.push(hydratedItem);
    group.subtotal = Number((group.subtotal + lineSubtotal).toFixed(2));
    group.discountAmount = Number(
      (group.discountAmount + lineDiscount).toFixed(2)
    );
    group.netSubtotal = Number(
      (group.subtotal - group.discountAmount).toFixed(2)
    );
  }

  let totalDeliveryCharge = 0;
  const storeGroups = [];
  for (const group of storeGroupMap.values()) {
    group.deliveryCharge = calculateStoreDeliveryCharge(group.netSubtotal);
    group.totalAmount = Number(
      (group.netSubtotal + group.deliveryCharge).toFixed(2)
    );
    totalDeliveryCharge += group.deliveryCharge;
    storeGroups.push(group);
  }

  const roundedSubtotal = Number(subtotal.toFixed(2));
  const roundedDiscount = Number(discountAmount.toFixed(2));
  const roundedDelivery = Number(totalDeliveryCharge.toFixed(2));
  const totalPayable = Number(
    (roundedSubtotal - roundedDiscount + roundedDelivery).toFixed(2)
  );

  return {
    items,
    storeGroups,
    summary: {
      totalItemsCount,
      uniqueItemsCount: items.length,
      storeCount: storeGroups.length,
      subtotal: roundedSubtotal,
      discountAmount: roundedDiscount,
      deliveryCharge: roundedDelivery,
      deliveryRule: {
        perStoreCharge: env.deliveryChargePerStore,
        freeDeliveryThreshold: env.freeDeliveryThreshold,
      },
      totalPayable,
      hasUnavailableItems,
    },
  };
};

const loadPopulatedCart = async (customerId) => {
  const cart = await Cart.findOne({ customer: customerId })
    .populate({
      path: "items.product",
      select:
        "name image unit regularPrice discountPrice stockQuantity isAvailable store category",
      populate: [
        { path: "store", select: "name slug isActive" },
        { path: "category", select: "name slug isActive" },
      ],
    })
    .lean();

  return hydrateCartDTO(cart);
};

const assertPurchasableProduct = async (productId, targetQuantity) => {
  const product = await Product.findById(productId)
    .populate("store", "name slug isActive")
    .populate("category", "name slug isActive")
    .lean();

  if (!product) {
    throw new ApiError(404, "Product not found.");
  }
  if (!product.store || !product.store.isActive) {
    throw new ApiError(400, "This product's store is currently inactive.");
  }
  if (!product.category || !product.category.isActive) {
    throw new ApiError(400, "This product's category is currently inactive.");
  }
  if (!product.isAvailable || product.stockQuantity <= 0) {
    throw new ApiError(400, `"${product.name}" is currently out of stock.`);
  }
  if (product.stockQuantity < targetQuantity) {
    throw new ApiError(
      400,
      `Only ${product.stockQuantity} unit(s) of "${product.name}" are available.`
    );
  }

  return product;
};

export const getCustomerCart = async (customerId) => {
  return loadPopulatedCart(customerId);
};

export const addCartItem = async (customerId, { productId, quantity }) => {
  let cart = await Cart.findOne({ customer: customerId });
  if (!cart) {
    cart = new Cart({ customer: customerId, items: [] });
  }

  const existingIndex = cart.items.findIndex(
    (item) => item.product.toString() === productId
  );

  const nextQuantity =
    existingIndex >= 0
      ? cart.items[existingIndex].quantity + quantity
      : quantity;

  await assertPurchasableProduct(productId, nextQuantity);

  if (existingIndex >= 0) {
    cart.items[existingIndex].quantity = nextQuantity;
  } else {
    cart.items.push({ product: productId, quantity: nextQuantity });
  }

  await cart.save();
  return loadPopulatedCart(customerId);
};

export const updateCartItemQuantity = async (
  customerId,
  productId,
  quantity
) => {
  const cart = await Cart.findOne({ customer: customerId });
  if (!cart) {
    throw new ApiError(404, "Shopping cart not found.");
  }

  const existingIndex = cart.items.findIndex(
    (item) => item.product.toString() === productId
  );

  if (existingIndex === -1) {
    throw new ApiError(404, "Product not found in your cart.");
  }

  await assertPurchasableProduct(productId, quantity);

  cart.items[existingIndex].quantity = quantity;
  await cart.save();

  return loadPopulatedCart(customerId);
};

export const removeCartItem = async (customerId, productId) => {
  const cart = await Cart.findOne({ customer: customerId });
  if (!cart) {
    return hydrateCartDTO(null);
  }

  const beforeLen = cart.items.length;
  cart.items = cart.items.filter(
    (item) => item.product.toString() !== productId
  );

  if (cart.items.length !== beforeLen) {
    await cart.save();
  }

  return loadPopulatedCart(customerId);
};

export const clearCustomerCart = async (customerId) => {
  await Cart.findOneAndUpdate(
    { customer: customerId },
    { $set: { items: [] } },
    { new: true }
  );

  return hydrateCartDTO(null);
};
