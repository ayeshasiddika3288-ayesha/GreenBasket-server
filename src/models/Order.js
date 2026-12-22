import mongoose from "mongoose";

export const ORDER_STATUSES = [
  "pending",
  "confirmed",
  "cancelled",
  "ready_for_delivery",
  "out_for_delivery",
  "delivered",
];

export const PAYMENT_STATUSES = ["unpaid", "paid", "failed", "cancelled"];

export const PAYMENT_METHODS = ["unselected", "cod", "sslcommerz", "stripe"];

const orderItemSnapshotSchema = new mongoose.Schema(
  {
    product: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },
    name: { type: String, required: true, trim: true },
    image: { type: String, required: true, trim: true },
    unit: { type: String, required: true, trim: true },
    quantity: { type: Number, required: true, min: 1 },
    regularPrice: { type: Number, required: true, min: 0 },
    discountPrice: { type: Number, default: null, min: 0 },
    unitPrice: { type: Number, required: true, min: 0 },
    lineSubtotal: { type: Number, required: true, min: 0 },
    lineDiscount: { type: Number, required: true, min: 0 },
    lineTotal: { type: Number, required: true, min: 0 },
  },
  { _id: false }
);

const orderSchema = new mongoose.Schema(
  {
    orderNumber: {
      type: String,
      required: [true, "Order number is required"],
      unique: true,
      trim: true,
    },
    checkoutGroupId: {
      type: String,
      required: [true, "Checkout group ID is required"],
      trim: true,
      index: true,
    },
    idempotencyKey: {
      type: String,
      default: null,
      trim: true,
    },
    customer: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: [true, "Customer reference is required"],
      index: true,
    },
    store: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Store",
      required: [true, "Store reference is required"],
      index: true,
    },
    items: {
      type: [orderItemSnapshotSchema],
      required: true,
      validate: {
        validator: (items) => Array.isArray(items) && items.length > 0,
        message: "Order must contain at least one item",
      },
    },
    deliveryInfo: {
      recipientName: { type: String, required: true, trim: true },
      contactNumber: { type: String, required: true, trim: true },
      deliveryAddress: { type: String, required: true, trim: true },
      postcode: { type: String, default: "", trim: true },
      deliveryNotes: { type: String, default: "", trim: true },
    },
    subtotal: { type: Number, required: true, min: 0 },
    discountAmount: { type: Number, required: true, min: 0, default: 0 },
    deliveryCharge: { type: Number, required: true, min: 0, default: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    orderStatus: {
      type: String,
      enum: ORDER_STATUSES,
      default: "pending",
      index: true,
    },
    paymentStatus: {
      type: String,
      enum: PAYMENT_STATUSES,
      default: "unpaid",
      index: true,
    },
    paymentMethod: {
      type: String,
      enum: PAYMENT_METHODS,
      default: "unselected",
    },
    transactionId: {
      type: String,
      default: null,
      trim: true,
    },
    stockRestored: {
      type: Boolean,
      default: false,
    },
    cancelledAt: {
      type: Date,
      default: null,
    },
    cancelledBy: {
      type: String,
      enum: [null, "customer", "store_manager", "admin"],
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

orderSchema.index({ customer: 1, createdAt: -1 });
orderSchema.index({ store: 1, orderStatus: 1, createdAt: -1 });
orderSchema.index(
  { customer: 1, idempotencyKey: 1, store: 1 },
  {
    unique: true,
    partialFilterExpression: { idempotencyKey: { $type: "string" } },
  }
);

export const Order =
  mongoose.models.Order || mongoose.model("Order", orderSchema);
