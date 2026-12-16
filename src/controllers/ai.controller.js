import { askGroceryAssistant } from "../services/ai.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";

export const postGroceryAssistant = async (req, res) => {
  const result = await askGroceryAssistant(req.validatedBody);
  res
    .status(200)
    .json(new ApiResponse(200, "Grocery assistant response generated.", result));
};
