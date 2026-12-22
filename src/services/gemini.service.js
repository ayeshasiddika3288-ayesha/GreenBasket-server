import { GoogleGenAI, Type } from "@google/genai";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export const FALLBACK_GEMINI_MODEL = "gemini-3.5-flash-lite";
const MAX_TRANSIENT_RETRIES_PER_MODEL = 1;
const DEFAULT_RETRY_DELAY_MS = 350;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 8000;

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

class AttemptTimeoutError extends Error {
  constructor(message = "The AI model attempt timed out.") {
    super(message);
    this.name = "AttemptTimeoutError";
  }
}

const isAttemptTimeoutError = (error) =>
  error instanceof AttemptTimeoutError || error?.name === "AbortError";

const createOverallTimeoutError = () =>
  new ApiError(504, "The AI grocery assistant timed out.");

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

const invokeAttemptWithTimeout = async ({
  client,
  modelName,
  contents,
  baseConfig,
  attemptTimeoutMs,
}) => {
  if (attemptTimeoutMs <= 0) {
    throw createOverallTimeoutError();
  }

  const attemptController = new AbortController();
  let attemptTimeoutHandle = null;
  let attemptTimedOut = false;

  const attemptTimeoutPromise = new Promise((_, reject) => {
    attemptTimeoutHandle = setTimeout(() => {
      attemptTimedOut = true;
      attemptController.abort();
      reject(new AttemptTimeoutError());
    }, attemptTimeoutMs);
  });

  const generationPromise = Promise.resolve().then(() =>
    client.models.generateContent({
      model: modelName,
      contents,
      config: {
        ...baseConfig,
        abortSignal: attemptController.signal,
      },
    })
  );

  // Prevent unhandled rejection if attemptTimeoutPromise settles first.
  generationPromise.catch(() => {});

  try {
    return await Promise.race([generationPromise, attemptTimeoutPromise]);
  } catch (error) {
    if (attemptTimedOut || error?.name === "AbortError") {
      throw new AttemptTimeoutError();
    }
    throw error;
  } finally {
    if (attemptTimeoutHandle) {
      clearTimeout(attemptTimeoutHandle);
    }
  }
};

const executeModelWithBoundedRetry = async ({
  client,
  modelName,
  contents,
  baseConfig,
  retryDelayMs,
  attemptTimeoutMs,
  deadline,
  reservedBudgetMs = 0,
}) => {
  const minUsefulRetryMs = Math.min(1000, Math.floor(attemptTimeoutMs * 0.5));
  let lastError = null;

  for (let attempt = 0; attempt <= MAX_TRANSIENT_RETRIES_PER_MODEL; attempt += 1) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      throw createOverallTimeoutError();
    }

    if (attempt > 0) {
      const waitMs = Math.min(retryDelayMs, remainingMs);
      const availableAfterWait = remainingMs - waitMs - reservedBudgetMs;
      if (availableAfterWait < minUsefulRetryMs) {
        throw lastError;
      }

      console.info(
        `[gemini] transient retry ${JSON.stringify({
          model: modelName,
          attempt,
          delayMs: waitMs,
        })}`
      );
      if (waitMs > 0) {
        await sleepMs(waitMs);
      }
      if (deadline - Date.now() <= 0) {
        throw createOverallTimeoutError();
      }
    }

    const postWaitRemainingMs = deadline - Date.now();
    const usableBudgetMs =
      attempt > 0
        ? Math.max(0, postWaitRemainingMs - reservedBudgetMs)
        : postWaitRemainingMs;
    const effectiveAttemptTimeoutMs = Math.min(attemptTimeoutMs, usableBudgetMs);

    if (effectiveAttemptTimeoutMs <= 0) {
      throw lastError || createOverallTimeoutError();
    }

    try {
      const response = await invokeAttemptWithTimeout({
        client,
        modelName,
        contents,
        baseConfig,
        attemptTimeoutMs: effectiveAttemptTimeoutMs,
      });

      return {
        parsed: parseStructuredResponse(response?.text),
        attempts: attempt + 1,
      };
    } catch (error) {
      lastError = error;

      if (deadline - Date.now() <= 0) {
        throw createOverallTimeoutError();
      }

      const canRetry =
        isTransientUnavailableError(error) &&
        attempt < MAX_TRANSIENT_RETRIES_PER_MODEL &&
        deadline - Date.now() - retryDelayMs - reservedBudgetMs >=
          minUsefulRetryMs;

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
    totalTimeoutMs = env.geminiTimeoutMs,
    attemptTimeoutMs = DEFAULT_ATTEMPT_TIMEOUT_MS,
  }) {
    const client = clientOverride || getGeminiClient();
    const deadline = Date.now() + totalTimeoutMs;

    const baseConfig = {
      systemInstruction,
      maxOutputTokens: env.geminiMaxOutputTokens,
      temperature: env.geminiTemperature,
      responseMimeType: "application/json",
      responseSchema: ASSISTANT_RESPONSE_SCHEMA,
    };

    const primaryModel = env.geminiModel;
    const fallbackModel = FALLBACK_GEMINI_MODEL;
    const hasFallback = Boolean(fallbackModel && fallbackModel !== primaryModel);
    const perAttemptCapMs = Math.min(attemptTimeoutMs, totalTimeoutMs);
    const reservedFallbackBudgetMs = hasFallback
      ? Math.min(perAttemptCapMs, Math.floor(totalTimeoutMs * 0.4))
      : 0;

    try {
      const primaryResult = await executeModelWithBoundedRetry({
        client,
        modelName: primaryModel,
        contents,
        baseConfig,
        retryDelayMs,
        attemptTimeoutMs: perAttemptCapMs,
        deadline,
        reservedBudgetMs: reservedFallbackBudgetMs,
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
      if (primaryError instanceof ApiError && primaryError.statusCode === 504) {
        throw primaryError;
      }

      const remainingAfterPrimary = deadline - Date.now();
      if (remainingAfterPrimary <= 0) {
        throw createOverallTimeoutError();
      }

      const primaryTimedOut = isAttemptTimeoutError(primaryError);
      const primaryTransient503 = isTransientUnavailableError(primaryError);
      const shouldFallback =
        hasFallback && (primaryTimedOut || primaryTransient503);

      if (!shouldFallback) {
        if (primaryTimedOut) {
          throw createOverallTimeoutError();
        }
        throw mapProviderError(primaryError, primaryModel);
      }

      console.warn(
        `[gemini] model fallback ${JSON.stringify({
          primaryModel,
          fallbackModel,
          status: primaryTimedOut
            ? 504
            : (extractProviderStatus(primaryError) ?? 503),
          reason: primaryTimedOut
            ? "primary_attempt_timeout"
            : "transient_503_unavailable",
        })}`
      );

      const fallbackWaitMs = Math.min(
        retryDelayMs,
        Math.max(0, deadline - Date.now())
      );
      if (fallbackWaitMs > 0 && deadline - Date.now() > fallbackWaitMs) {
        await sleepMs(fallbackWaitMs);
      }

      if (deadline - Date.now() <= 0) {
        throw createOverallTimeoutError();
      }

      try {
        const fallbackResult = await executeModelWithBoundedRetry({
          client,
          modelName: fallbackModel,
          contents,
          baseConfig,
          retryDelayMs,
          attemptTimeoutMs: perAttemptCapMs,
          deadline,
          reservedBudgetMs: 0,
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
        if (
          isAttemptTimeoutError(fallbackError) ||
          (fallbackError instanceof ApiError &&
            fallbackError.statusCode === 504) ||
          deadline - Date.now() <= 0
        ) {
          throw createOverallTimeoutError();
        }
        throw mapProviderError(fallbackError, fallbackModel);
      }
    }
  },
};
