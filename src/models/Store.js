import mongoose from "mongoose";

const storeSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Store name is required"],
      trim: true,
      minlength: [2, "Store name must be at least 2 characters"],
      maxlength: [120, "Store name cannot exceed 120 characters"],
      index: true,
    },
    slug: {
      type: String,
      required: [true, "Store slug is required"],
      unique: true,
      lowercase: true,
      trim: true,
    },
    description: {
      type: String,
      trim: true,
      default: "",
      maxlength: [1000, "Description cannot exceed 1000 characters"],
    },
    logo: {
      type: String,
      trim: true,
      default: "",
    },
    address: {
      street: { type: String, trim: true, default: "" },
      area: { type: String, trim: true, default: "" },
      city: { type: String, trim: true, default: "" },
      postalCode: { type: String, trim: true, default: "" },
      country: { type: String, trim: true, default: "Bangladesh" },
    },
    contact: {
      phone: { type: String, trim: true, default: "" },
      email: { type: String, trim: true, lowercase: true, default: "" },
    },
    manager: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      default: null,
      index: true,
    },
    isActive: {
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

storeSchema.pre("save", async function () {
  if (this.manager && this.isModified("manager")) {
    const User = mongoose.models.User;
    if (User) {
      const managerUser = await User.findById(this.manager).select("role");
      if (!managerUser) {
        throw new Error("Referenced store manager does not exist");
      }
      if (managerUser.role !== "store_manager") {
        throw new Error("Store manager reference must have role store_manager");
      }
    }
  }
});

export const Store =
  mongoose.models.Store || mongoose.model("Store", storeSchema);
