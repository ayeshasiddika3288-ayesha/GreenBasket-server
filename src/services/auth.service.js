import { User } from "../models/User.js";
import { ApiError } from "../utils/ApiError.js";
import { signAccessToken } from "../utils/jwt.js";
import { hashPassword, verifyPassword } from "../utils/password.js";
import { uploadImageToCloudinary } from "./cloudinary.service.js";
import { verifyGoogleIdToken } from "./googleAuth.service.js";

const assertAccountCanSignIn = (user) => {
  if (user.status === "pending") {
    throw new ApiError(
      403,
      "Your Store Manager account is pending administrator approval and store assignment."
    );
  }
  if (user.status !== "active") {
    throw new ApiError(
      403,
      "Your account is inactive. Please contact an administrator."
    );
  }
};

export const registerUser = async (
  { name, email, photoURL, password, role },
  photoFile = null,
  photoUploader = uploadImageToCloudinary
) => {
  if (role === "admin") {
    throw new ApiError(403, "Public registration as Admin is not permitted.");
  }

  const normalizedEmail = email.toLowerCase().trim();
  const existingUser = await User.findOne({ email: normalizedEmail });
  if (existingUser) {
    throw new ApiError(409, "An account with this email already exists.");
  }

  let resolvedPhotoURL = photoURL || "";
  if (photoFile) {
    const uploaded = await photoUploader(photoFile, {
      folder: "greenbasket/profiles",
    });
    resolvedPhotoURL = uploaded.url;
  }

  const passwordHash = await hashPassword(password);
  const initialStatus = role === "store_manager" ? "pending" : "active";

  const user = await User.create({
    name,
    email: normalizedEmail,
    photoURL: resolvedPhotoURL,
    passwordHash,
    role,
    status: initialStatus,
    assignedStore: null,
    authProviders: ["local"],
  });

  return user.toSafeObject();
};

export const loginUser = async ({ email, password }) => {
  const normalizedEmail = email.toLowerCase().trim();
  const user = await User.findOne({ email: normalizedEmail }).select(
    "+passwordHash"
  );

  if (!user) {
    throw new ApiError(401, "Invalid email or password.");
  }

  if (!user.passwordHash) {
    throw new ApiError(
      401,
      "This account uses Google Sign-In. Please continue with Google."
    );
  }

  const isPasswordValid = await verifyPassword(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new ApiError(401, "Invalid email or password.");
  }

  assertAccountCanSignIn(user);

  user.lastLoginAt = new Date();
  await user.save();

  const token = signAccessToken(user);

  return {
    user: user.toSafeObject(),
    token,
  };
};

export const authenticateWithGoogle = async (
  idToken,
  tokenVerifier = verifyGoogleIdToken
) => {
  const googleProfile = await tokenVerifier(idToken);

  let user = await User.findOne({
    $or: [{ googleId: googleProfile.googleId }, { email: googleProfile.email }],
  });

  if (user) {
    if (user.role === "admin") {
      throw new ApiError(
        403,
        "Admin accounts cannot authenticate or be linked via Google Sign-In."
      );
    }

    if (user.googleId && user.googleId !== googleProfile.googleId) {
      throw new ApiError(
        409,
        "This email is already linked to a different Google account."
      );
    }

    assertAccountCanSignIn(user);

    let updated = false;
    if (!user.googleId) {
      user.googleId = googleProfile.googleId;
      updated = true;
    }
    if (!user.authProviders.includes("google")) {
      user.authProviders.push("google");
      updated = true;
    }
    if (!user.photoURL && googleProfile.photoURL) {
      user.photoURL = googleProfile.photoURL;
      updated = true;
    }
    user.lastLoginAt = new Date();
    if (updated || user.isModified("lastLoginAt")) {
      await user.save();
    }
  } else {
    // Public Google sign-in always provisions a standard active customer account.
    user = await User.create({
      name: googleProfile.name,
      email: googleProfile.email,
      photoURL: googleProfile.photoURL,
      passwordHash: null,
      role: "customer",
      status: "active",
      assignedStore: null,
      googleId: googleProfile.googleId,
      authProviders: ["google"],
      lastLoginAt: new Date(),
    });
  }

  const token = signAccessToken(user);

  return {
    user: user.toSafeObject(),
    token,
  };
};
