import mongoose from "mongoose";
import Cart from "../models/Cart.js";
import Product from "../models/Product.js";
import { AppError } from "../utils/AppError.js";

const buildCartResponse = async (userId) => {
  let cart = await Cart.findOne({ user_id: userId }).populate({
    path: "items.product_id",
    select: "name slug brand price discount_price stock images specs is_active",
  });

  if (!cart) {
    return {
      items: [],
      item_count: 0,
      mrp_total: 0,
      discount_total: 0,
      subtotal: 0,
    };
  }

  // Remove any items whose product was deleted or deactivated
  const validItems = cart.items.filter(
    (item) => item.product_id && item.product_id.is_active
  );

  if (validItems.length !== cart.items.length) {
    cart.items = validItems;
    await cart.save();
  }

  let itemCount = 0;
  let mrpTotal = 0;
  let subtotal = 0;

  const formattedItems = validItems.map((item) => {
    const product = item.product_id;
    const effectivePrice =
      product.discount_price !== null && product.discount_price < product.price
        ? product.discount_price
        : product.price;

    const lineMrp = product.price * item.quantity;
    const lineTotal = effectivePrice * item.quantity;

    itemCount += item.quantity;
    mrpTotal += lineMrp;
    subtotal += lineTotal;

    return {
      item_id: item._id,
      product: {
        id: product._id,
        name: product.name,
        slug: product.slug,
        brand: product.brand,
        price: product.price,
        discount_price: product.discount_price,
        effective_price: effectivePrice,
        stock: product.stock,
        image: product.images?.[0] || "",
        specs: product.specs,
      },
      quantity: item.quantity,
      string_tension_lbs: item.string_tension_lbs,
      line_total: lineTotal,
      in_stock: product.stock >= item.quantity,
    };
  });

  return {
    items: formattedItems,
    item_count: itemCount,
    mrp_total: mrpTotal,
    discount_total: mrpTotal - subtotal,
    subtotal,
  };
};

// GET /api/cart
export const getCart = async (req, res, next) => {
  try {
    const cartSummary = await buildCartResponse(req.user._id);
    return res.status(200).json({
      success: true,
      cart: cartSummary,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/cart/items
export const addToCart = async (req, res, next) => {
  try {
    const { product_id, quantity = 1, string_tension_lbs = null } = req.body;

    if (!mongoose.Types.ObjectId.isValid(product_id)) {
      throw new AppError("Invalid product ID.", 400);
    }

    const product = await Product.findOne({ _id: product_id, is_active: true });
    if (!product) {
      throw new AppError("Product not found or unavailable.", 404);
    }

    if (product.stock < 1) {
      throw new AppError("This product is currently out of stock.", 400);
    }

    const qtyToAdd = Number(quantity);
    if (string_tension_lbs && product.specs?.max_tension_lbs) {
      if (Number(string_tension_lbs) > product.specs.max_tension_lbs) {
        throw new AppError(
          `Requested tension exceeds this racket's max tension (${product.specs.max_tension_lbs} lbs).`,
          400
        );
      }
    }

    let cart = await Cart.findOne({ user_id: req.user._id });
    if (!cart) {
      cart = new Cart({ user_id: req.user._id, items: [] });
    }

    const existingIndex = cart.items.findIndex(
      (item) =>
        item.product_id.toString() === product_id &&
        (item.string_tension_lbs || null) === (string_tension_lbs || null)
    );

    if (existingIndex > -1) {
      const updatedQty = cart.items[existingIndex].quantity + qtyToAdd;
      if (updatedQty > product.stock) {
        throw new AppError(
          `Only ${product.stock} unit(s) available in stock.`,
          400
        );
      }
      cart.items[existingIndex].quantity = updatedQty;
    } else {
      if (qtyToAdd > product.stock) {
        throw new AppError(
          `Only ${product.stock} unit(s) available in stock.`,
          400
        );
      }
      cart.items.push({
        product_id,
        quantity: qtyToAdd,
        string_tension_lbs: string_tension_lbs ? Number(string_tension_lbs) : null,
      });
    }

    await cart.save();
    const cartSummary = await buildCartResponse(req.user._id);

    return res.status(200).json({
      success: true,
      message: "Item added to cart.",
      cart: cartSummary,
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/cart/items/:itemId
export const updateCartItem = async (req, res, next) => {
  try {
    const { itemId } = req.params;
    const { quantity, string_tension_lbs } = req.body;

    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      throw new AppError("Invalid cart item ID.", 400);
    }

    const cart = await Cart.findOne({ user_id: req.user._id });
    if (!cart) {
      throw new AppError("Cart not found.", 404);
    }

    const item = cart.items.id(itemId);
    if (!item) {
      throw new AppError("Item not found in cart.", 404);
    }

    const product = await Product.findOne({
      _id: item.product_id,
      is_active: true,
    });
    if (!product) {
      throw new AppError("Product is no longer available.", 404);
    }

    if (quantity !== undefined) {
      const nextQty = Number(quantity);
      if (nextQty <= 0) {
        item.deleteOne();
      } else {
        if (nextQty > product.stock) {
          throw new AppError(
            `Only ${product.stock} unit(s) available in stock.`,
            400
          );
        }
        item.quantity = nextQty;
      }
    }

    if (string_tension_lbs !== undefined && item.parent()) {
      if (
        string_tension_lbs !== null &&
        product.specs?.max_tension_lbs &&
        Number(string_tension_lbs) > product.specs.max_tension_lbs
      ) {
        throw new AppError(
          `Requested tension exceeds this racket's max tension (${product.specs.max_tension_lbs} lbs).`,
          400
        );
      }
      item.string_tension_lbs =
        string_tension_lbs === null ? null : Number(string_tension_lbs);
    }

    await cart.save();
    const cartSummary = await buildCartResponse(req.user._id);

    return res.status(200).json({
      success: true,
      message: "Cart updated.",
      cart: cartSummary,
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/cart/items/:itemId
export const removeCartItem = async (req, res, next) => {
  try {
    const { itemId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      throw new AppError("Invalid cart item ID.", 400);
    }

    const cart = await Cart.findOne({ user_id: req.user._id });
    if (!cart) {
      throw new AppError("Cart not found.", 404);
    }

    const item = cart.items.id(itemId);
    if (!item) {
      throw new AppError("Item not found in cart.", 404);
    }

    item.deleteOne();
    await cart.save();

    const cartSummary = await buildCartResponse(req.user._id);

    return res.status(200).json({
      success: true,
      message: "Item removed from cart.",
      cart: cartSummary,
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/cart
export const clearCart = async (req, res, next) => {
  try {
    await Cart.findOneAndUpdate(
      { user_id: req.user._id },
      { $set: { items: [] } }
    );

    const cartSummary = await buildCartResponse(req.user._id);

    return res.status(200).json({
      success: true,
      message: "Cart cleared.",
      cart: cartSummary,
    });
  } catch (err) {
    next(err);
  }
};