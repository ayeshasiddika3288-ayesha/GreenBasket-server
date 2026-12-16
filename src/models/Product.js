import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
      minlength: [2, "Product name must be at least 2 characters"],
      maxlength: [150, "Product name cannot exceed 150 characters"],
      index: true,
    },
    description: {
      type: String,
      required: [true, "Product description is required"],
      trim: true,
      maxlength: [2000, "Description cannot exceed 2000 characters"],
    },
    image: {
      type: String,
      required: [true, "Product image is required"],
      trim: true,
    },
    category: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Category",
      required: [true, "Category reference is required"],
      index: true,
    },
    store: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      required: [true, "Store reference is required"],
      index: true,
    },
    unit: {
      type: String,
      required: [true, "Product unit is required"],
      trim: true,
      maxlength: [40, "Unit cannot exceed 40 characters"],
    },
    regularPrice: {
      type: Number,
      required: [true, "Regular price is required"],
      min: [0, "Regular price cannot be negative"],
    },
    discountPrice: {
      type: Number,
      default: null,
      min: [0, "Discount price cannot be negative"],
      validate: {
        validator: function (value) {
          return value === null || value === undefined || value <= this.regularPrice;
        },
        message: "Discount price cannot exceed regular price",
      },
    },
    stockQuantity: {
      type: Number,
      required: [true, "Stock quantity is required"],
      min: [0, "Stock quantity cannot be negative"],
      default: 0,
    },
    isAvailable: {
      type: Boolean,
      default: true,
      index: true,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.__v;
        return ret;
      },
    },
  }
);

productSchema.index({ store: 1, category: 1, isAvailable: 1 });
productSchema.index({ name: "text", description: "text" });

productSchema.pre("save", async function () {
  if (this.stockQuantity <= 0) {
    this.isAvailable = false;
  }

  const Category = mongoose.models.Category;
  if (Category && this.isModified("category")) {
    const categoryExists = await Category.exists({ _id: this.category });
    if (!categoryExists) {
      throw new Error("Referenced category does not exist");
    }
  }

  const Store = mongoose.models.Store;
  if (Store && this.isModified("store")) {
    const storeExists = await Store.exists({ _id: this.store });
    if (!storeExists) {
      throw new Error("Referenced store does not exist");
    }
  }
});

export const Product =
  mongoose.models.Product || mongoose.model("Product", productSchema);
