import {
  confirmManagerCodCollected,
  createManagerProduct,
  deleteManagerProduct,
  getAssignedStoreDetails,
  getManagerOrderById,
  getManagerOverviewStats,
  getManagerProductById,
  getManagerProfile,
  listManagerOrders,
  listManagerProducts,
  updateAssignedStoreDetails,
  updateManagerOrderStatus,
  updateManagerProduct,
  updateManagerProductStock,
  updateManagerProfile,
} from "../services/manager.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const getOverview = async (req, res) => {
  const overview = await getManagerOverviewStats(req.storeId);
  res
    .status(200)
    .json(new ApiResponse(200, "Store Manager overview retrieved.", overview));
};

export const getStore = async (req, res) => {
  const store = await getAssignedStoreDetails(req.storeId);
  res
    .status(200)
    .json(new ApiResponse(200, "Assigned store retrieved.", { store }));
};

export const patchStore = async (req, res) => {
  const store = await updateAssignedStoreDetails(
    req.storeId,
    req.validatedBody
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Assigned store updated.", { store }));
};

export const getProducts = async (req, res) => {
  const result = await listManagerProducts(req.storeId, req.validatedQuery);
  res
    .status(200)
    .json(new ApiResponse(200, "Store products retrieved.", result));
};

export const getProductById = async (req, res) => {
  const product = await getManagerProductById(
    req.storeId,
    req.validatedParams.id
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Store product retrieved.", { product }));
};

export const postProduct = async (req, res) => {
  const product = await createManagerProduct(
    req.storeId,
    req.validatedBody,
    req.file
  );
  res
    .status(201)
    .json(new ApiResponse(201, "Product created successfully.", { product }));
};

export const patchProduct = async (req, res) => {
  const product = await updateManagerProduct(
    req.storeId,
    req.validatedParams.id,
    req.validatedBody,
    req.file
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Product updated successfully.", { product }));
};

export const patchProductStock = async (req, res) => {
  const product = await updateManagerProductStock(
    req.storeId,
    req.validatedParams.id,
    req.validatedBody
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Product stock updated.", { product }));
};

export const removeProduct = async (req, res) => {
  const deleted = await deleteManagerProduct(
    req.storeId,
    req.validatedParams.id
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Product deleted successfully.", deleted));
};

export const getOrders = async (req, res) => {
  const result = await listManagerOrders(req.storeId, req.validatedQuery);
  res
    .status(200)
    .json(new ApiResponse(200, "Store orders retrieved.", result));
};

export const getOrderById = async (req, res) => {
  const order = await getManagerOrderById(req.storeId, req.validatedParams.id);
  res
    .status(200)
    .json(new ApiResponse(200, "Store order retrieved.", { order }));
};

export const patchOrderStatus = async (req, res) => {
  const order = await updateManagerOrderStatus(
    req.storeId,
    req.validatedParams.id,
    req.validatedBody.orderStatus
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Order status updated.", { order }));
};

export const patchOrderCodCollected = async (req, res) => {
  const order = await confirmManagerCodCollected(
    req.storeId,
    req.validatedParams.id
  );
  res
    .status(200)
    .json(
      new ApiResponse(200, "COD payment collection confirmed.", { order })
    );
};

export const getProfile = async (req, res) => {
  const profile = await getManagerProfile(req.user._id.toString());
  res
    .status(200)
    .json(new ApiResponse(200, "Store Manager profile retrieved.", { profile }));
};

export const patchProfile = async (req, res) => {
  const profile = await updateManagerProfile(
    req.user._id.toString(),
    req.validatedBody
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Store Manager profile updated.", { profile }));
};
