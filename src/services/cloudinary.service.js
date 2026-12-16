import { v2 as cloudinary } from "cloudinary";
import { env } from "../config/env.js";
import { ApiError } from "../utils/ApiError.js";

export const isCloudinaryConfigured = () =>
  Boolean(
    env.cloudinaryCloudName && env.cloudinaryApiKey && env.cloudinaryApiSecret
  );

const configureCloudinary = () => {
  if (!isCloudinaryConfigured()) {
    throw new ApiError(
      503,
      "Cloudinary image upload is not configured on the server. Please set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
    );
  }

  cloudinary.config({
    cloud_name: env.cloudinaryCloudName,
    api_key: env.cloudinaryApiKey,
    api_secret: env.cloudinaryApiSecret,
    secure: true,
  });
};

/**
 * Uploads an image buffer to Cloudinary and returns the secure URL.
 */
export const uploadImageToCloudinary = async (file) => {
  if (!file || !file.buffer) {
    throw new ApiError(400, "Product image file is required.");
  }

  configureCloudinary();

  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: env.cloudinaryFolder,
        resource_type: "image",
      },
      (error, result) => {
        if (error || !result?.secure_url) {
          reject(
            new ApiError(
              502,
              error?.message || "Failed to upload product image to Cloudinary."
            )
          );
          return;
        }
        resolve({
          url: result.secure_url,
          publicId: result.public_id,
        });
      }
    );

    stream.end(file.buffer);
  });
};
