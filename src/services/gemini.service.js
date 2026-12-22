import { GoogleGenAI, Type } from "@google/genai";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export const FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite";
const MAX_TRANSIENT_RETRIES_PER_MODEL = 1;
const DEFAULT_RETRY_DELAY_MS = 350;

export const isGeminiConfigured = () => Boolean(env.geminiApiKey);

export const ASSISTANT_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    reply: {
      type: Type.STRING,
      description:
        "Concise, helpful grocery shopping response in English or Bangla matching the user's message.",
    },
    recommendedProductIds: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description:
        "Array of product IDs selected strictly from the provided TRUSTED_CATALOG_CONTEXT. Empty array if none apply.",
    },
  },
  required: ["reply", "recommendedProductIds"],
};

let cachedClient = null;
let cachedApiKey = "";

const getGeminiClient = () => {
  if (!isGeminiConfigured()) {
    throw new ApiError(
      503,
      "Gemini AI Grocery Assistant is not configured on the server. Please set GEMINI_API_KEY."
    );
  }

  if (!cachedClient || cachedApiKey !== env.geminiApiKey) {
    cachedClient = new GoogleGenAI({ apiKey: env.geminiApiKey });
    cachedApiKey = env.geminiApiKey;
  }

  return cachedClient;
};

const extractProviderStatus = (error) => {
  const raw = error?.status ?? error?.statusCode ?? error?.error?.code ?? null;
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string" && /^\d{3}$/.test(raw.trim())) {
    return Number(raw.trim());
  }
  return null;
};

const sanitizeProviderLogMessage = (rawMessage = "") =>
  String(rawMessage)
    .replace(/([?&]key=)[^&\s"']+/gi, "$1<redacted>")
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, "<redacted-api-key>")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1<redacted>")
    .replace(/((?:cookie|set-cookie)\s*:\s*)[^\r\n]+/gi, "$1<redacted>")
    .replace(
      /((?:x-goog-api-key|api[_-]?key|gb_access_token|cookie|token|password)\s*[:=]\s*["']?)[^\s"',;]+/gi,
      "$1<redacted>"
    )
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "<redacted-email>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 400);

export const mapProviderError = (error, modelName = env.geminiModel) => {
  if (error instanceof ApiError) return error;

  const status = extractProviderStatus(error);
  const msg = String(error?.message || "");
  const lowerMsg = msg.toLowerCase();

  const logPayload = {
    model: String(modelName || "unknown"),
    status: status ?? "unknown",
    name: String(error?.name || "Error").slice(0, 80),
    message: sanitizeProviderLogMessage(msg) || "No error message provided",
  };

  console.error(`[gemini] provider error ${JSON.stringify(logPayload)}`);

  if (
    error?.name === "AbortError" ||
    status === 504 ||
    lowerMsg.includes("timeout")
  ) {
    return new ApiError(
      504,
      "The AI grocery assistant timed out. Please try again."
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    lowerMsg.includes("api key") ||
    lowerMsg.includes("permission denied") ||
    lowerMsg.includes("unauthorized") ||
    lowerMsg.includes("unauthenticated")
  ) {
    return new ApiError(
      503,
      "AI assistant service credentials are unavailable or invalid."
    );
  }

  if (
    status === 429 ||
    lowerMsg.includes("quota") ||
    lowerMsg.includes("rate limit") ||
    msg.includes("RESOURCE_EXHAUSTED")
  ) {
    return new ApiError(
      429,
      "AI assistant quota limit reached temporarily. Please try again shortly."
    );
  }

  if (
    status === 404 ||
    (status !== 400 &&
      (lowerMsg.includes("not found") ||
        lowerMsg.includes("is not supported for generatecontent")))
  ) {
    return new ApiError(
      503,
      "The configured AI model is currently unavailable. Please contact support."
    );
  }

  if (
    (typeof status === "number" && status >= 500 && status <= 599) ||
    lowerMsg.includes("service unavailable") ||
    lowerMsg.includes("internal error") ||
    lowerMsg.includes("overloaded")
  ) {
    return new ApiError(
      503,
      "The AI grocery assistant is temporarily unavailable. Please try again shortly."
    );
  }

  return new ApiError(
    502,
    "Unable to reach the AI grocery assistant right now. Please try again."
  );
};

const isTransientUnavailableError = (error) => {
  if (error instanceof ApiError || error?.name === "AbortError") {
    return false;
  }

  const status = extractProviderStatus(error);
  if (
    status === 400 ||
    status === 401 ||
    status === 403 ||
    status === 404 ||
    status === 429 ||
    status === 504
  ) {
    return false;
  }

  const msg = String(error?.message || "");
  const lowerMsg = msg.toLowerCase();

  return (
    status === 503 ||
    msg.includes("UNAVAILABLE") ||
    lowerMsg.includes("high demand") ||
    lowerMsg.includes("overloaded") ||
    lowerMsg.includes("service unavailable")
  );
};

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const parseStructuredResponse = (rawText) => {
  if (!rawText || typeof rawText !== "string") {
    throw new ApiError(
      502,
      "Received an empty response from the AI grocery assistant."
    );
  }

  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    parsed = { reply: rawText.trim(), recommendedProductIds: [] };
  }

  return {
    reply:
      typeof parsed.reply === "string" && parsed.reply.trim()
        ? parsed.reply.trim()
        : "I could not generate a complete answer right now. Please try rephrasing your grocery question.",
    recommendedProductIds: Array.isArray(parsed.recommendedProductIds)
      ? parsed.recommendedProductIds.filter((id) => typeof id === "string")
      : [],
  };
};

const executeModelWithBoundedRetry = async ({
  client,
  modelName,
  contents,
  requestConfig,
  retryDelayMs,
  isTimedOut,
}) => {
  let lastError = null;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES_PER_MODEL; attempt += 1) {
    if (isTimedOut()) {
      throw new ApiError(504, "The AI grocery assistant timed out.");
    }

    if (attempt > 0) {
      console.info(
        `[gemini] transient retry ${JSON.stringify({
          model: modelName,
          attempt,
          delayMs: retryDelayMs,
        })}`
      );
      if (retryDelayMs > 0) {
        await sleepMs(retryDelayMs);
      }
      if (isTimedOut()) {
        throw new ApiError(504, "The AI grocery assistant timed out.");
      }
    }

    try {
      const response = await client.models.generateContent({
        model: modelName,
        contents,
        config: requestConfig,
      });

      return {
        parsed: parseStructuredResponse(response?.text),
        attempts: attempt + 1,
      };
    } catch (error) {
      lastError = error;
      const canRetry =
        isTransientUnavailableError(error) &&
        attempt < MAX_TRANSIENT_RETRIES_PER_MODEL &&
        !isTimedOut();

      if (!canRetry) {
        throw error;
      }
    }
  }

  throw lastError;
};

export const geminiGateway = {
  async generateGroceryAdvice({
    systemInstruction,
    contents,
    client: clientOverride,
    retryDelayMs = DEFAULT_RETRY_DELAY_MS,
  }) {
    const client = clientOverride || getGeminiClient();
    const controller = new AbortController();
    let timeoutHandle = null;
    let timedOut = false;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new ApiError(504, "The AI grocery assistant timed out."));
      }, env.geminiTimeoutMs);
    });

    const requestConfig = {
      systemInstruction,
      maxOutputTokens: env.geminiMaxOutputTokens,
      temperature: env.geminiTemperature,
      responseMimeType: "application/json",
      responseSchema: ASSISTANT_RESPONSE_SCHEMA,
      abortSignal: controller.signal,
    };

    const primaryModel = env.geminiModel;
    const fallbackModel = FALLBACK_GEMINI_MODEL;

    const runWithFallback = async () => {
      try {
        const primaryResult = await executeModelWithBoundedRetry({
          client,
          modelName: primaryModel,
          contents,
          requestConfig,
          retryDelayMs,
          isTimedOut: () => timedOut,
        });

        console.info(
          `[gemini] generation succeeded ${JSON.stringify({
            model: primaryModel,
            fallbackUsed: false,
            attempts: primaryResult.attempts,
          })}`
        );

        return primaryResult.parsed;
      } catch (primaryError) {
        const shouldFallback =
          !timedOut &&
          isTransientUnavailableError(primaryError) &&
          Boolean(fallbackModel) &&
          fallbackModel !== primaryModel;

        if (!shouldFallback) {
          throw mapProviderError(primaryError, primaryModel);
        }

        console.warn(
          `[gemini] model fallback ${JSON.stringify({
            primaryModel,
            fallbackModel,
            status: extractProviderStatus(primaryError) ?? 503,
            reason: "transient_503_unavailable",
          })}`
        );

        if (retryDelayMs > 0) {
          await sleepMs(retryDelayMs);
        }

        if (timedOut) {
          throw new ApiError(504, "The AI grocery assistant timed out.");
        }

        try {
          const fallbackResult = await executeModelWithBoundedRetry({
            client,
            modelName: fallbackModel,
            contents,
            requestConfig,
            retryDelayMs,
            isTimedOut: () => timedOut,
          });

          console.info(
            `[gemini] generation succeeded ${JSON.stringify({
              model: fallbackModel,
              fallbackUsed: true,
              attempts: fallbackResult.attempts,
            })}`
          );

          return fallbackResult.parsed;
        } catch (fallbackError) {
          throw mapProviderError(fallbackError, fallbackModel);
        }
      }
    };

    try {
      return await Promise.race([runWithFallback(), timeoutPromise]);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  },
};
