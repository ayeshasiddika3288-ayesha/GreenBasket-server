import mongoose from "mongoose";

export const USER_ROLES = ["customer", "store_manager", "admin"];
export const USER_STATUSES = ["active", "inactive", "pending"];
export const AUTH_PROVIDERS = ["local", "google"];

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Name is required"],
      trim: true,
      minlength: [2, "Name must be at least 2 characters"],
      maxlength: [100, "Name cannot exceed 100 characters"],
    },
    email: {
      type: String,
      required: [true, "Email is required"],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, "Please provide a valid email address"],
    },
    passwordHash: {
      type: String,
      default: null,
      select: false,
    },
    photoURL: {
      type: String,
      trim: true,
      default: "",
    },
    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: "Invalid user role",
      },
      default: "customer",
      index: true,
    },
    status: {
      type: String,
      enum: {
        values: USER_STATUSES,
        message: "Invalid account status",
      },
      default: function () {
        return this.role === "store_manager" ? "pending" : "active";
      },
      index: true,
    },
    assignedStore: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      default: null,
      index: true,
    },
    googleId: {
      type: String,
      default: undefined,
      unique: true,
      sparse: true,
    },
    authProviders: {
      type: [String],
      enum: AUTH_PROVIDERS,
      default: ["local"],
    },
    lastLoginAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform: (_doc, ret) => {
        delete ret.passwordHash;
        delete ret.__v;
        return ret;
      },
    },
  }
);

userSchema.pre("save", async function () {
  if (this.assignedStore && this.isModified("assignedStore")) {
    const Store = mongoose.models.Store;
    if (Store) {
      const storeExists = await Store.exists({ _id: this.assignedStore });
      if (!storeExists) {
        throw new Error("Referenced assignedStore does not exist");
      }
    }
  }
});

userSchema.methods.toSafeObject = function () {
  return {
    id: this._id.toString(),
    name: this.name,
    email: this.email,
    photoURL: this.photoURL,
    role: this.role,
    status: this.status,
    assignedStore: this.assignedStore ? this.assignedStore.toString() : null,
    authProviders: this.authProviders,
    createdAt: this.createdAt,
    updatedAt: this.updatedAt,
  };
};

export const User = mongoose.models.User || mongoose.model("User", userSchema);
