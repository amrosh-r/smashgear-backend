import Wishlist from '../models/Wishlist.js';
import Product from '../models/Product.js';

// GET /api/wishlist
export const getWishlist = async (req, res, next) => {
  try {
    const wishlist = await Wishlist.findOne({ user_id: req.user._id }).populate(
      'products'
    );

    const products = wishlist?.products || [];
    return res.status(200).json({
      success: true,
      products,
      wishlist: {
        _id: wishlist?._id || null,
        products,
      },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/wishlist/toggle
export const toggleWishlistItem = async (req, res, next) => {
  try {
    const { product_id } = req.body;
    if (!product_id) {
      return res.status(400).json({
        success: false,
        message: 'product_id is required.',
      });
    }

    const productExists = await Product.exists({ _id: product_id });
    if (!productExists) {
      return res.status(404).json({
        success: false,
        message: 'Product not found.',
      });
    }

    let wishlist = await Wishlist.findOne({ user_id: req.user._id });
    if (!wishlist) {
      wishlist = await Wishlist.create({
        user_id: req.user._id,
        products: [product_id],
      });
      await wishlist.populate('products');
      return res.status(200).json({
        success: true,
        added: true,
        message: 'Added to wishlist.',
        products: wishlist.products,
      });
    }

    const existsIndex = wishlist.products.findIndex(
      (id) => String(id) === String(product_id)
    );

    let added = false;
    if (existsIndex >= 0) {
      wishlist.products.splice(existsIndex, 1);
      added = false;
    } else {
      wishlist.products.push(product_id);
      added = true;
    }

    await wishlist.save();
    await wishlist.populate('products');

    return res.status(200).json({
      success: true,
      added,
      message: added ? 'Added to wishlist.' : 'Removed from wishlist.',
      products: wishlist.products,
    });
  } catch (err) {
    next(err);
  }
};