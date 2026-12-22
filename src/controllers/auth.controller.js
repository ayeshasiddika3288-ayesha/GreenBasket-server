import {
  authenticateWithGoogle,
  loginUser,
  registerUser,
} from "../services/auth.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { clearAuthCookie, setAuthCookie } from "../utils/cookies.js";

export const register = async (req, res) => {
  const user = await registerUser(req.validatedBody, req.file);

  const message =
    user.role === "store_manager"
      ? "Store Manager registered successfully. Your account is pending Admin approval before login."
      : "Registration successful. Please log in to continue.";

  res.status(201).json(new ApiResponse(201, message, { user }));
};

export const login = async (req, res) => {
  const { user, token } = await loginUser(req.validatedBody);
  setAuthCookie(res, token);

  res.status(200).json(new ApiResponse(200, "Login successful.", { user }));
};

export const googleLogin = async (req, res) => {
  const { user, token } = await authenticateWithGoogle(
    req.validatedBody.idToken
  );
  setAuthCookie(res, token);

  res
    .status(200)
    .json(new ApiResponse(200, "Google authentication successful.", { user }));
};

export const logout = (_req, res) => {
  clearAuthCookie(res);
  res.status(200).json(new ApiResponse(200, "Logged out successfully."));
};

export const getCurrentUser = (req, res) => {
  res.status(200).json(
    new ApiResponse(200, "Authenticated user retrieved.", {
      user: req.user.toSafeObject(),
    })
  );
};
