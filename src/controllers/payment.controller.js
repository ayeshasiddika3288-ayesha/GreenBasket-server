import { env } from "../config/env.js";
import {
  getCustomerPaymentStatusByGroup,
  handleSslcommerzCallback,
  initiateSslcommerzPayment,
  listCustomerPayments,
  selectCodPayment,
} from "../services/payment.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

const buildClientResultUrl = (path, params = {}) => {
  const base = env.clientUrl.replace(/\/+$/, "");
  const qs = new URLSearchParams(params).toString();
  return `${base}${path}${qs ? `?${qs}` : ""}`;
};

export const postInitiateSslcommerz = async (req, res) => {
  const result = await initiateSslcommerzPayment(
    req.user,
    req.validatedBody.checkoutGroupId
  );
  res
    .status(200)
    .json(new ApiResponse(200, "SSLCommerz session initiated.", result));
};

export const postSelectCod = async (req, res) => {
  const payment = await selectCodPayment(
    req.user._id.toString(),
    req.validatedBody.checkoutGroupId
  );
  res
    .status(200)
    .json(
      new ApiResponse(200, "Cash on Delivery confirmed for order(s).", {
        payment,
      })
    );
};

export const getCheckoutGroupPaymentStatus = async (req, res) => {
  const result = await getCustomerPaymentStatusByGroup(
    req.user._id.toString(),
    req.validatedParams.checkoutGroupId
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Payment status retrieved.", result));
};

export const getCustomerPaymentHistory = async (req, res) => {
  const result = await listCustomerPayments(
    req.user._id.toString(),
    req.validatedQuery
  );
  res
    .status(200)
    .json(new ApiResponse(200, "Payment history retrieved.", result));
};

const extractCallbackPayload = (req) => ({
  ...(req.query || {}),
  ...(req.body || {}),
});

export const handleSslcommerzSuccessRedirect = async (req, res) => {
  const payload = extractCallbackPayload(req);
  try {
    const result = await handleSslcommerzCallback("success", payload);
    return res.redirect(
      303,
      buildClientResultUrl("/payment/success", {
        group: result.checkoutGroupId,
      })
    );
  } catch {
    const groupParam = payload?.value_a ? { group: payload.value_a } : {};
    return res.redirect(303, buildClientResultUrl("/payment/fail", groupParam));
  }
};

export const handleSslcommerzFailRedirect = async (req, res) => {
  const payload = extractCallbackPayload(req);
  try {
    const result = await handleSslcommerzCallback("fail", payload);
    return res.redirect(
      303,
      buildClientResultUrl("/payment/fail", {
        group: result.checkoutGroupId,
      })
    );
  } catch {
    const groupParam = payload?.value_a ? { group: payload.value_a } : {};
    return res.redirect(303, buildClientResultUrl("/payment/fail", groupParam));
  }
};

export const handleSslcommerzCancelRedirect = async (req, res) => {
  const payload = extractCallbackPayload(req);
  try {
    const result = await handleSslcommerzCallback("cancel", payload);
    return res.redirect(
      303,
      buildClientResultUrl("/payment/cancel", {
        group: result.checkoutGroupId,
      })
    );
  } catch {
    const groupParam = payload?.value_a ? { group: payload.value_a } : {};
    return res.redirect(
      303,
      buildClientResultUrl("/payment/cancel", groupParam)
    );
  }
};

export const handleSslcommerzIpn = async (req, res) => {
  const payload = extractCallbackPayload(req);
  const result = await handleSslcommerzCallback("ipn", payload);
  res
    .status(200)
    .json(new ApiResponse(200, "IPN processed.", result));
};
