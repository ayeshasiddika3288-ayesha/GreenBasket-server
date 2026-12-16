import mongoose from "mongoose";

export const PAYMENT_GATEWAY_METHODS = ["sslcommerz", "cod"];
export const TRANSACTION_STATUSES = [
  "initiated",
  "pending",
  "paid",
  "failed",
  "cancelled",
  "refunded",
];

const paymentSchema = new mongoose.Schema(
  {
    checkoutGroupId: {
      type: String,
      required: [true, "Checkout group ID is required"],
      unique: true,
      trim: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Customer reference is required"],
      index: true,
    },
    orders: {
      type: [
        {
          type: mongoose.Schema.Types.ObjectId,
          ref: "Order",
          required: true,
        },
      ],
      validate: {
        validator: (arr) => Array.isArray(arr) && arr.length > 0,
        message: "Payment must reference at least one order",
      },
    },
    amount: {
      type: Number,
      required: [true, "Payment amount is required"],
      min: [0, "Payment amount cannot be negative"],
    },
    currency: {
      type: String,
      enum: ["BDT"],
      default: "BDT",
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_GATEWAY_METHODS,
      required: [true, "Payment method is required"],
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: TRANSACTION_STATUSES,
      default: "initiated",
      index: true,
    },
    transactionId: {
      type: String,
      required: [true, "Transaction ID is required"],
      unique: true,
      trim: true,
    },
    providerSessionKey: {
      type: String,
      default: null,
      trim: true,
    },
    valId: {
      type: String,
      default: null,
      trim: true,
    },
    providerResponse: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    attemptCount: {
      type: Number,
      default: 1,
      min: 1,
    },
    paidAt: {
      type: Date,
      default: null,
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

paymentSchema.index({ customer: 1, createdAt: -1 });
paymentSchema.index({ paymentStatus: 1, paymentMethod: 1, createdAt: -1 });
paymentSchema.index({ orders: 1 });

export const Payment =
  mongoose.models.Payment || mongoose.model("Payment", paymentSchema);
