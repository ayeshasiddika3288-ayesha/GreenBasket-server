import {
  cancelCustomerOrder,
  checkoutCustomerCart,
  getCustomerOrderById,
  getCustomerOverviewStats,
  listCustomerOrders,
  updateCustomerProfile,
} from "../services/order.service.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const getOverview = async (req, res) => {
  const overview = await getCustomerOverviewStats(req.user._id.toString());
  res
    .status(200)
    .json(new ApiResponse(200, "Customer overview retrieved.", overview));
};

export const postCheckout = async (req, res) => {
  const result = await checkoutCustomerCart(
    req.user._id.toString(),
    req.validatedBody
  );
  res
    .status(201)
    .json(new ApiResponse(201, "Order placed successfully.", result));
};

export const getOrders = async (req, res) => {
  const result = await listCustomerOrders(
    req.user._id.toString(),
    req.validatedQuery
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Customer orders retrieved.", result));
};

export const getOrderById = async (req, res) => {
  const result = await getCustomerOrderById(
    req.user._id.toString(),
    req.validatedParams.id
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Order details retrieved.", result));
};

export const patchCancelOrder = async (req, res) => {
  const order = await cancelCustomerOrder(
    req.user._id.toString(),
    req.validatedParams.id
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Order cancelled successfully.", { order }));
};

export const getProfile = (req, res) => {
  res.status(200).json(
    new ApiResponse(200, "Customer profile retrieved.", {
      profile: req.user.toSafeObject(),
    })
  );
};

export const patchProfile = async (req, res) => {
  if (
    !req.file &&
    req.validatedBody.name === undefined &&
    req.validatedBody.photoURL === undefined
  ) {
    throw new ApiError(
      400,
      "At least one updatable field (name, photoURL, or photo file) is required."
    );
  }

  const profile = await updateCustomerProfile(
    req.user._id.toString(),
    req.validatedBody,
    req.file
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Customer profile updated.", { profile }));
};
