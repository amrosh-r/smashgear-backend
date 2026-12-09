import mongoose from "mongoose";
import Order from "../models/Order.js";
import Cart from "../models/Cart.js";
import Product from "../models/Product.js";
import Address from "../models/Address.js";
import { AppError } from "../utils/AppError.js";

const MAX_QTY_PER_ITEM = 10;

const generateOrderNumber = () => {
  const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  const randomPart = Math.floor(100000 + Math.random() * 900000);
  return `SG-${datePart}-${randomPart}`;
};

const isProductPurchasable = (product) =>
  Boolean(
    product &&
      product.is_active !== false &&
      product.is_published !== false &&
      product.is_deleted !== true
  );

// POST /api/orders/checkout
export const placeOrder = async (req, res, next) => {
  const deductedItems = [];

  try {
    const { address_id, payment_method = "COD", notes = "" } = req.body;

    let address = null;
    if (address_id) {
      if (!mongoose.Types.ObjectId.isValid(address_id)) {
        throw new AppError("Invalid address ID.", 400);
      }
      address = await Address.findOne({
        _id: address_id,
        user_id: req.user._id,
      });
    } else {
      address = await Address.findOne({
        user_id: req.user._id,
        is_default: true,
      });
    }

    if (!address) {
      throw new AppError(
        "Shipping address not found. Please add or select a valid address.",
        400
      );
    }

    const cart = await Cart.findOne({ user_id: req.user._id }).populate(
      "items.product_id"
    );

    if (!cart || cart.items.length === 0) {
      throw new AppError("Your cart is empty.", 400);
    }

    const orderItems = [];
    let subtotal = 0;

    for (const item of cart.items) {
      const product = item.product_id;

      if (!isProductPurchasable(product)) {
        throw new AppError(
          "One or more items in your cart are unavailable or have been removed.",
          400
        );
      }

      if (item.quantity < 1 || item.quantity > MAX_QTY_PER_ITEM) {
        throw new AppError(
          `Invalid quantity for "${product.name}". Maximum ${MAX_QTY_PER_ITEM} allowed per item.`,
          400
        );
      }

      const liveStock = Number(product.stock || 0);
      if (liveStock < item.quantity) {
        throw new AppError(
          `Insufficient stock for "${product.name}". Only ${liveStock} left.`,
          400
        );
      }

      const basePrice = Number(product.price || 0);
      const hasDiscount =
        product.discount_price !== null &&
        product.discount_price !== undefined &&
        Number(product.discount_price) < basePrice;
      const unitPrice = hasDiscount ? Number(product.discount_price) : basePrice;

      const lineTotal = unitPrice * item.quantity;
      subtotal += lineTotal;

      orderItems.push({
        product_id: product._id,
        name: product.name,
        brand: product.brand,
        image: product.images?.[0] || "",
        unit_price: unitPrice,
        quantity: item.quantity,
        string_tension_lbs: item.string_tension_lbs || null,
        line_total: lineTotal,
      });
    }

    for (const item of orderItems) {
      const updated = await Product.findOneAndUpdate(
        {
          _id: item.product_id,
          is_active: { $ne: false },
          is_published: { $ne: false },
          is_deleted: { $ne: true },
          stock: { $gte: item.quantity },
        },
        { $inc: { stock: -item.quantity } },
        { new: true }
      );

      if (!updated) {
        throw new AppError(
          `Stock or availability changed while processing "${item.name}". Please review your cart.`,
          409
        );
      }

      deductedItems.push({
        product_id: item.product_id,
        quantity: item.quantity,
      });
    }

    const shippingFee = subtotal >= 1500 ? 0 : 99;
    const totalAmount = subtotal + shippingFee;

    const order = await Order.create({
      order_number: generateOrderNumber(),
      user_id: req.user._id,
      items: orderItems,
      shipping_address: {
        full_name: address.full_name,
        phone: address.phone,
        address_line1: address.address_line1,
        address_line2: address.address_line2 || "",
        city: address.city,
        state: address.state,
        postal_code: address.postal_code || address.pincode || address.zip_code,
        country: address.country || "India",
        label: address.label || "HOME",
      },
      pricing: {
        subtotal,
        shipping_fee: shippingFee,
        total_amount: totalAmount,
      },
      payment_method,
      payment_status: "PENDING",
      order_status: "PLACED",
      notes,
    });

    cart.items = [];
    await cart.save();

    return res.status(201).json({
      success: true,
      message: "Order placed successfully.",
      order,
    });
  } catch (err) {
    if (deductedItems.length > 0) {
      await Promise.all(
        deductedItems.map((d) =>
          Product.findByIdAndUpdate(d.product_id, {
            $inc: { stock: d.quantity },
          })
        )
      );
    }
    next(err);
  }
};

// GET /api/orders/my
export const getMyOrders = async (req, res, next) => {
  try {
    const orders = await Order.find({ user_id: req.user._id }).sort({
      created_at: -1,
    });

    return res.status(200).json({
      success: true,
      count: orders.length,
      orders,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/orders/:id
export const getOrderById = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const order = await Order.findById(id).populate(
      "user_id",
      "full_name email phone"
    );

    if (!order) {
      throw new AppError("Order not found.", 404);
    }

    const isOwner = order.user_id._id.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== "ADMIN") {
      throw new AppError("You do not have permission to view this order.", 403);
    }

    return res.status(200).json({
      success: true,
      order,
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/orders/:id/cancel (Customer)
export const cancelOrder = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { reason = "Cancelled by customer" } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const order = await Order.findOne({
      _id: id,
      user_id: req.user._id,
    });

    if (!order) {
      throw new AppError("Order not found.", 404);
    }

    if (!["PLACED", "CONFIRMED"].includes(order.order_status)) {
      throw new AppError(
        `Cannot cancel an order that is already ${order.order_status}.`,
        400
      );
    }

    order.order_status = "CANCELLED";
    order.cancelled_reason = reason;
    await order.save();

    await Promise.all(
      order.items.map((item) =>
        Product.findByIdAndUpdate(item.product_id, {
          $inc: { stock: item.quantity },
        })
      )
    );

    return res.status(200).json({
      success: true,
      message: "Order cancelled and stock restored.",
      order,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/orders (Admin)
export const getAllOrders = async (req, res, next) => {
  try {
    const { status, page = 1, limit = 20 } = req.query;
    const filter = {};
    if (status) filter.order_status = String(status).toUpperCase();

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 20));
    const skip = (pageNum - 1) * limitNum;

    const [orders, total] = await Promise.all([
      Order.find(filter)
        .populate("user_id", "full_name email phone")
        .sort({ created_at: -1 })
        .skip(skip)
        .limit(limitNum),
      Order.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.max(1, Math.ceil(total / limitNum)),
      orders,
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/orders/:id/status (Admin)
export const updateOrderStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { order_status, payment_status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid order ID.", 400);
    }

    const order = await Order.findById(id);
    if (!order) {
      throw new AppError("Order not found.", 404);
    }

    if (order.order_status === "CANCELLED") {
      throw new AppError("Cancelled orders cannot be modified.", 400);
    }

    if (order_status) {
      if (order_status === "CANCELLED") {
        await Promise.all(
          order.items.map((item) =>
            Product.findByIdAndUpdate(item.product_id, {
              $inc: { stock: item.quantity },
            })
          )
        );
      }
      order.order_status = order_status;
      if (order_status === "DELIVERED") {
        order.delivered_at = new Date();
        if (order.payment_method === "COD") {
          order.payment_status = "PAID";
        }
      }
    }

    if (payment_status) {
      order.payment_status = payment_status;
    }

    await order.save();

    return res.status(200).json({
      success: true,
      message: "Order status updated.",
      order,
    });
  } catch (err) {
    next(err);
  }
};