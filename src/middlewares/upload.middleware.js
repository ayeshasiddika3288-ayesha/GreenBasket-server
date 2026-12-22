import multer from "multer";
import { ApiError } from "../utils/ApiError.js";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
];

export const ALLOWED_PROFILE_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
];

export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const storage = multer.memoryStorage();

const createSingleImageUpload = ({
  fieldName,
  allowedMimeTypes,
  unsupportedFormatMessage,
  fileTooLargeMessage,
}) => {
  const uploader = multer({
    storage,
    limits: {
      fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
      files: 1,
    },
    fileFilter: (_req, file, cb) => {
      if (!allowedMimeTypes.includes(file.mimetype)) {
        cb(new ApiError(400, unsupportedFormatMessage));
        return;
      }
      cb(null, true);
    },
  });

  return (req, res, next) => {
    uploader.single(fieldName)(req, res, (err) => {
      if (!err) return next();

      if (err instanceof multer.MulterError) {
        if (err.code === "LIMIT_FILE_SIZE") {
          return next(new ApiError(400, fileTooLargeMessage));
        }
        return next(new ApiError(400, err.message));
      }

      return next(err);
    });
  };
};

export const uploadSingleProductImage = createSingleImageUpload({
  fieldName: "image",
  allowedMimeTypes: ALLOWED_IMAGE_MIME_TYPES,
  unsupportedFormatMessage:
    "Unsupported image format. Allowed formats: JPEG, PNG, WebP, or AVIF.",
  fileTooLargeMessage: "Product image cannot exceed 5 MB in size.",
});

export const uploadSingleProfilePhoto = createSingleImageUpload({
  fieldName: "photo",
  allowedMimeTypes: ALLOWED_PROFILE_IMAGE_MIME_TYPES,
  unsupportedFormatMessage:
    "Unsupported image format. Allowed formats: JPG, JPEG, PNG, or WEBP.",
  fileTooLargeMessage: "Profile photo cannot exceed 5 MB in size.",
});
