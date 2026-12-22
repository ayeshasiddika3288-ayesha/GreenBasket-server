import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

const getSslcommerzBaseUrl = () =>
  env.sslcommerzIsLive
    ? "https://securepay.sslcommerz.com"
    : "https://sandbox.sslcommerz.com";

const LOG_TEXT_LIMIT = 200;
const LOG_KEY_LIMIT = 40;
const LOG_MAX_KEYS = 25;
const SAFE_ERROR_META_KEYS = [
  "error",
  "message",
  "code",
  "reason",
  "statusMessage",
  "status_code",
  "redirectGatewayURLFailedReason",
];

const sanitizeLogText = (value, maxLength = LOG_TEXT_LIMIT) => {
  if (typeof value !== "string") return null;
  let cleaned = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!cleaned) return null;

  for (const secret of [env.sslcommerzStoreId, env.sslcommerzStorePassword]) {
    if (secret) {
      cleaned = cleaned.split(secret).join("[REDACTED]");
      const encodedSecret = encodeURIComponent(secret);
      if (encodedSecret && encodedSecret !== secret) {
        cleaned = cleaned.split(encodedSecret).join("[REDACTED]");
      }
    }
  }

  cleaned = cleaned.replace(
    /\b(store_id|store_passwd|cus_name|cus_email|cus_phone|cus_add1|cus_postcode|ship_name|ship_add1|ship_postcode|GatewayPageURL|sessionkey|tran_id|val_id|bank_tran_id)=([^&\s]+)/gi,
    "$1=[REDACTED]"
  );

  cleaned = cleaned.replace(
    /(['"]?(?:store_id|store_passwd|cus_name|cus_email|cus_phone|cus_add1|cus_postcode|ship_name|ship_add1|ship_postcode|GatewayPageURL|sessionkey|tran_id|val_id|bank_tran_id)['"]?\s*:\s*)(?:"[^"]*"|'[^']*'|[^,\s}\]]+)/gi,
    "$1[REDACTED]"
  );

  return cleaned.length > maxLength ? cleaned.slice(0, maxLength) : cleaned;
};

const normalizeSslStatus = (status) => {
  if (
    typeof status === "string" ||
    typeof status === "number" ||
    typeof status === "boolean"
  ) {
    return sanitizeLogText(String(status), 50);
  }
  return null;
};

const truncateUnicodeText = (value, maxLength) =>
  Array.from(value).slice(0, maxLength).join("");

const extractSafeJsonDiagnostics = (data) => {
  const jsonType =
    data === null ? "null" : Array.isArray(data) ? "array" : typeof data;

  if (jsonType !== "object") {
    return {
      jsonType,
      jsonKeys: null,
    };
  }

  const jsonKeys = Object.keys(data)
    .slice(0, LOG_MAX_KEYS)
    .map((key) => sanitizeLogText(key, LOG_KEY_LIMIT))
    .filter(Boolean);

  const safeErrorMeta = {};
  for (const key of SAFE_ERROR_META_KEYS) {
    const val = data[key];
    if (
      typeof val === "string" ||
      typeof val === "number" ||
      typeof val === "boolean"
    ) {
      const sanitized = sanitizeLogText(String(val), LOG_TEXT_LIMIT);
      if (sanitized !== null) {
        safeErrorMeta[key] = sanitized;
      }
    }
  }

  let metaDiagnostics = {};
  if (Object.prototype.hasOwnProperty.call(data, "meta")) {
    const metaVal = data.meta;
    const metaType =
      metaVal === null
        ? "null"
        : Array.isArray(metaVal)
          ? "array"
          : typeof metaVal;
    const metaKeys =
      metaType === "object"
        ? Object.keys(metaVal)
            .slice(0, LOG_MAX_KEYS)
            .map((key) => sanitizeLogText(key, LOG_KEY_LIMIT))
            .filter(Boolean)
        : null;
    metaDiagnostics = { metaType, metaKeys };
  }

  return {
    jsonType,
    jsonKeys,
    ...metaDiagnostics,
    ...(Object.keys(safeErrorMeta).length > 0 ? { safeErrorMeta } : {}),
  };
};

export const isSslcommerzConfigured = () =>
  Boolean(env.sslcommerzStoreId && env.sslcommerzStorePassword);

export const getCallbackUrls = () => {
  const base = env.serverUrl.replace(/\/+$/, "");
  return {
    successUrl:
      env.sslcommerzSuccessUrl || `${base}/api/payments/sslcommerz/success`,
    failUrl: env.sslcommerzFailUrl || `${base}/api/payments/sslcommerz/fail`,
    cancelUrl:
      env.sslcommerzCancelUrl || `${base}/api/payments/sslcommerz/cancel`,
    ipnUrl: env.sslcommerzIpnUrl || `${base}/api/payments/sslcommerz/ipn`,
  };
};

export const sanitizeProviderMetadata = (raw = {}) => ({
  status: raw.status || null,
  valId: raw.val_id || null,
  bankTranId: raw.bank_tran_id || null,
  cardBrand: raw.card_brand || null,
  cardIssuer: raw.card_issuer || null,
  cardType: raw.card_type || null,
  storeAmount: raw.store_amount ? Number(raw.store_amount) : null,
  tranDate: raw.tran_date || null,
  error: raw.error || raw.failedreason || null,
});

export const sslcommerzGateway = {
  async initiateSession({
    transactionId,
    amount,
    currency = "BDT",
    checkoutGroupId,
    customer,
    deliveryInfo,
    productNames,
  }) {
    if (!isSslcommerzConfigured()) {
      throw new ApiError(
        503,
        "SSLCommerz payment gateway is not configured on the server. Please set SSLCOMMERZ_STORE_ID and SSLCOMMERZ_STORE_PASSWORD."
      );
    }

    const urls = getCallbackUrls();
    const trimmedPostcode = deliveryInfo?.postcode?.trim();
    // Legacy unpaid orders created before postcode was persisted lack deliveryInfo.postcode;
    // keep saved DB records untouched while satisfying SSLCommerz Courier ship_postcode.
    const sessionPostcode = trimmedPostcode || "1000";

    const rawGatewayName =
      deliveryInfo?.recipientName?.trim() ||
      customer.name?.trim() ||
      "Customer";
    const gatewayName = truncateUnicodeText(rawGatewayName, 50);

    const rawGatewayAddress =
      deliveryInfo?.deliveryAddress?.trim() || "Dhaka";
    const gatewayAddress = truncateUnicodeText(rawGatewayAddress, 50);

    const formBody = new URLSearchParams({
      store_id: env.sslcommerzStoreId,
      store_passwd: env.sslcommerzStorePassword,
      total_amount: String(Number(amount).toFixed(2)),
      currency,
      tran_id: transactionId,
      success_url: urls.successUrl,
      fail_url: urls.failUrl,
      cancel_url: urls.cancelUrl,
      ipn_url: urls.ipnUrl,
      shipping_method: "Courier",
      product_name: (productNames || "GreenBasket Groceries").slice(0, 250),
      product_category: "Groceries",
      product_profile: "general",
      cus_name: gatewayName,
      cus_email: customer.email || "customer@greenbasket.local",
      cus_add1: gatewayAddress,
      cus_city: "Dhaka",
      cus_postcode: sessionPostcode,
      cus_country: "Bangladesh",
      cus_phone: deliveryInfo?.contactNumber || "01700000000",
      ship_name: gatewayName,
      ship_add1: gatewayAddress,
      ship_city: "Dhaka",
      ship_postcode: sessionPostcode,
      ship_country: "Bangladesh",
      value_a: checkoutGroupId,
      value_b: customer._id?.toString?.() || String(customer.id),
    });

    const response = await fetch(
      `${getSslcommerzBaseUrl()}/gwprocess/v4/api.php`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: formBody.toString(),
      }
    );

    const rawText = await response.text().catch(() => "");
    let data = null;
    let jsonParseFailed = false;

    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        jsonParseFailed = true;
      }
    } else {
      jsonParseFailed = true;
    }

    const logMeta = {
      mode: env.sslcommerzIsLive ? "live" : "sandbox",
      httpStatus: response.status,
      contentType: response.headers?.get?.("content-type") || null,
      sslStatus: normalizeSslStatus(data?.status),
      failedreason: sanitizeLogText(data?.failedreason, LOG_TEXT_LIMIT),
      hasGatewayPageURL: Boolean(data?.GatewayPageURL),
    };

    if (
      !response.ok ||
      !data ||
      data.status !== "SUCCESS" ||
      !data.GatewayPageURL
    ) {
      const failureMeta = {
        ...logMeta,
        ...(jsonParseFailed
          ? {
              responseSnippet:
                sanitizeLogText(rawText, LOG_TEXT_LIMIT) || "",
            }
          : extractSafeJsonDiagnostics(data)),
      };

      console.error(
        "[sslcommerz] initiateSession failed",
        JSON.stringify(failureMeta)
      );
      throw new ApiError(
        502,
        data?.failedreason ||
          "Failed to initialize SSLCommerz payment session."
      );
    }

    console.info(
      "[sslcommerz] initiateSession succeeded",
      JSON.stringify(logMeta)
    );

    return {
      gatewayPageURL: data.GatewayPageURL,
      sessionKey: data.sessionkey || null,
    };
  },

  async validateTransaction(valId) {
    if (!isSslcommerzConfigured()) {
      throw new ApiError(
        503,
        "SSLCommerz payment gateway is not configured on the server."
      );
    }

    const params = new URLSearchParams({
      val_id: valId,
      store_id: env.sslcommerzStoreId,
      store_passwd: env.sslcommerzStorePassword,
      format: "json",
    });

    const response = await fetch(
      `${getSslcommerzBaseUrl()}/validator/api/validationserverAPI.php?${params.toString()}`,
      { method: "GET" }
    );

    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      throw new ApiError(
        502,
        "Failed to validate transaction with SSLCommerz."
      );
    }

    return data;
  },
};
