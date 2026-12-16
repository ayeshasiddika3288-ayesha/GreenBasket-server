import multer from "multer";
import { ApiError } from "../utils/ApiError.js";

export const ALLOWED_IMAGE_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/avif",
];

export const MAX_IMAGE_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const storage = multer.memoryStorage();

const imageUpload = multer({
  storage,
  limits: {
    fileSize: MAX_IMAGE_FILE_SIZE_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.mimetype)) {
      cb(
        new ApiError(
          400,
          "Unsupported image format. Allowed formats: JPEG, PNG, WebP, or AVIF."
        )
      );
      return;
    }
    cb(null, true);
  },
});

export const uploadSingleProductImage = (req, res, next) => {
  imageUpload.single("image")(req, res, (err) => {
    if (!err) return next();

    if (err instanceof multer.MulterError) {
      if (err.code === "LIMIT_FILE_SIZE") {
        return next(
          new ApiError(400, "Product image cannot exceed 5 MB in size.")
        );
      }
      return next(new ApiError(400, err.message));
    }

    return next(err);
  });
};
