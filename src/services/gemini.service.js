import { GoogleGenAI, Type } from "@google/genai";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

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

export const mapProviderError = (error) => {
  if (error instanceof ApiError) return error;

  const status = extractProviderStatus(error);
  const msg = String(error?.message || "");
  const lowerMsg = msg.toLowerCase();

  const logPayload = {
    model: String(env.geminiModel || "unknown"),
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

export const geminiGateway = {
  async generateGroceryAdvice({ systemInstruction, contents, client: clientOverride }) {
    const client = clientOverride || getGeminiClient();
    const controller = new AbortController();
    let timeoutHandle = null;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutHandle = setTimeout(() => {
        controller.abort();
        reject(new ApiError(504, "The AI grocery assistant timed out."));
      }, env.geminiTimeoutMs);
    });

    try {
      const generationPromise = client.models.generateContent({
        model: env.geminiModel,
        contents,
        config: {
          systemInstruction,
          maxOutputTokens: env.geminiMaxOutputTokens,
          temperature: env.geminiTemperature,
          responseMimeType: "application/json",
          responseSchema: ASSISTANT_RESPONSE_SCHEMA,
          abortSignal: controller.signal,
        },
      });

      const response = await Promise.race([generationPromise, timeoutPromise]);
      const rawText = response?.text;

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
    } catch (error) {
      throw mapProviderError(error);
    } finally {
      if (timeoutHandle) clearTimeout(timeoutHandle);
    }
  },
};
