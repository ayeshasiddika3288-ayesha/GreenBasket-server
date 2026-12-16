import {
  getPublicProductById,
  getPublicStoreById,
  listFeaturedProducts,
  listOfferProducts,
  listPublicCategories,
  listPublicProducts,
  listPublicStores,
} from "../services/catalog.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const getProducts = async (req, res) => {
  const result = await listPublicProducts(req.validatedQuery);
  res
    .status(200)
    .json(new ApiResponse(200, "Products retrieved successfully.", result));
};

export const getFeaturedProducts = async (req, res) => {
  const products = await listFeaturedProducts(req.validatedQuery.limit);
  res.status(200).json(
    new ApiResponse(200, "Featured products retrieved successfully.", {
      products,
    })
  );
};

export const getOfferProducts = async (req, res) => {
  const products = await listOfferProducts(req.validatedQuery.limit);
  res.status(200).json(
    new ApiResponse(200, "Special offer products retrieved successfully.", {
      products,
    })
  );
};

export const getProductById = async (req, res) => {
  const product = await getPublicProductById(req.validatedParams.id);
  res.status(200).json(
    new ApiResponse(200, "Product details retrieved successfully.", {
      product,
    })
  );
};

export const getCategories = async (_req, res) => {
  const categories = await listPublicCategories();
  res.status(200).json(
    new ApiResponse(200, "Categories retrieved successfully.", {
      categories,
    })
  );
};

export const getStores = async (_req, res) => {
  const stores = await listPublicStores();
  res.status(200).json(
    new ApiResponse(200, "Stores retrieved successfully.", {
      stores,
    })
  );
};

export const getStoreById = async (req, res) => {
  const store = await getPublicStoreById(req.validatedParams.id);
  res.status(200).json(
    new ApiResponse(200, "Store details retrieved successfully.", {
      store,
    })
  );
};
