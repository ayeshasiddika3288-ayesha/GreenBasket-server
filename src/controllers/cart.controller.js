import {
  addCartItem,
  clearCustomerCart,
  getCustomerCart,
  removeCartItem,
  updateCartItemQuantity,
} from "../services/cart.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const getCart = async (req, res) => {
  const cart = await getCustomerCart(req.user._id.toString());
  res.status(200).json(new ApiResponse(200, "Cart retrieved.", { cart }));
};

export const postCartItem = async (req, res) => {
  const cart = await addCartItem(req.user._id.toString(), req.validatedBody);
  res
    .status(201)
    .json(new ApiResponse(201, "Item added to shopping cart.", { cart }));
};

export const patchCartItem = async (req, res) => {
  const cart = await updateCartItemQuantity(
    req.user._id.toString(),
    req.validatedParams.productId,
    req.validatedBody.quantity
  );
  res.status(200).json(new ApiResponse(200, "Cart quantity updated.", { cart }));
};

export const deleteCartItem = async (req, res) => {
  const cart = await removeCartItem(
    req.user._id.toString(),
    req.validatedParams.productId
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Item removed from cart.", { cart }));
};

export const deleteCart = async (req, res) => {
  const cart = await clearCustomerCart(req.user._id.toString());
  res.status(200).json(new ApiResponse(200, "Shopping cart cleared.", { cart }));
};
