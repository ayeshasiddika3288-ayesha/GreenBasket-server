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

const mapProviderError = (error) => {
  if (error instanceof ApiError) return error;

  const status = error?.status || error?.statusCode;
  const msg = String(error?.message || "");

  if (error?.name === "AbortError" || msg.toLowerCase().includes("timeout")) {
    return new ApiError(
      504,
      "The AI grocery assistant timed out. Please try again."
    );
  }

  if (
    status === 429 ||
    msg.toLowerCase().includes("quota") ||
    msg.toLowerCase().includes("rate limit") ||
    msg.includes("RESOURCE_EXHAUSTED")
  ) {
    return new ApiError(
      429,
      "AI assistant quota limit reached temporarily. Please try again shortly."
    );
  }

  if (
    status === 404 ||
    msg.toLowerCase().includes("model") ||
    msg.toLowerCase().includes("not found")
  ) {
    return new ApiError(
      503,
      "The configured AI model is currently unavailable. Please contact support."
    );
  }

  if (status === 401 || status === 403 || msg.toLowerCase().includes("api key")) {
    return new ApiError(
      503,
      "AI assistant service credentials are unavailable or invalid."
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
