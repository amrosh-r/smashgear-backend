import mongoose from "mongoose";
import Category from "../models/Category.js";
import Product from "../models/Product.js";
import { AppError } from "../utils/AppError.js";

const toSlug = (text) =>
  text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

// GET /api/categories
export const getCategories = async (req, res, next) => {
  try {
    const categories = await Category.find({ is_active: true }).sort({ name: 1 });
    return res.status(200).json({
      success: true,
      count: categories.length,
      categories,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/categories (Admin)
export const createCategory = async (req, res, next) => {
  try {
    const { name, description, image_url } = req.body;
    const slug = toSlug(name);

    const existing = await Category.findOne({ $or: [{ name }, { slug }] });
    if (existing) {
      throw new AppError("A category with this name already exists.", 409);
    }

    const category = await Category.create({
      name: name.trim(),
      slug,
      description: description || "",
      image_url: image_url || "",
    });

    return res.status(201).json({
      success: true,
      message: "Category created successfully.",
      category,
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/categories/:id (Admin)
export const updateCategory = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid category ID.", 400);
    }

    const category = await Category.findById(id);
    if (!category) {
      throw new AppError("Category not found.", 404);
    }

    const { name, description, image_url, is_active } = req.body;
    if (name !== undefined) {
      category.name = name.trim();
      category.slug = toSlug(name);
    }
    if (description !== undefined) category.description = description;
    if (image_url !== undefined) category.image_url = image_url;
    if (is_active !== undefined) category.is_active = Boolean(is_active);

    await category.save();

    return res.status(200).json({
      success: true,
      message: "Category updated successfully.",
      category,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/products
export const getProducts = async (req, res, next) => {
  try {
    const {
      category,
      brand,
      weight_class,
      grip_size,
      balance,
      flex,
      featured,
      search,
      min_price,
      max_price,
      sort = "newest",
      page = 1,
      limit = 12,
    } = req.query;

    const filter = { is_active: true };

    if (category) {
      if (mongoose.Types.ObjectId.isValid(category)) {
        filter.category_id = category;
      } else {
        const catDoc = await Category.findOne({ slug: category.toLowerCase().trim() });
        if (!catDoc) {
          return res.status(200).json({
            success: true,
            total: 0,
            page: Number(page),
            pages: 0,
            products: [],
          });
        }
        filter.category_id = catDoc._id;
      }
    }

    if (brand) filter.brand = new RegExp(`^${brand.trim()}$`, "i");
    if (weight_class) filter["specs.weight_class"] = weight_class.toUpperCase();
    if (grip_size) filter["specs.grip_size"] = grip_size.toUpperCase();
    if (balance) filter["specs.balance"] = balance;
    if (flex) filter["specs.flex"] = flex;
    if (featured === "true") filter.is_featured = true;

    if (min_price !== undefined || max_price !== undefined) {
      filter.price = {};
      if (min_price !== undefined) filter.price.$gte = Number(min_price);
      if (max_price !== undefined) filter.price.$lte = Number(max_price);
    }

    if (search && search.trim()) {
      filter.$text = { $search: search.trim() };
    }

    const sortMap = {
      newest: { created_at: -1 },
      price_asc: { price: 1 },
      price_desc: { price: -1 },
      name_asc: { name: 1 },
    };
    const sortOption = sortMap[sort] || sortMap.newest;

    const pageNum = Math.max(1, Number(page) || 1);
    const limitNum = Math.min(50, Math.max(1, Number(limit) || 12));
    const skip = (pageNum - 1) * limitNum;

    const [products, total] = await Promise.all([
      Product.find(filter)
        .populate("category_id", "name slug")
        .sort(sortOption)
        .skip(skip)
        .limit(limitNum),
      Product.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      total,
      page: pageNum,
      pages: Math.ceil(total / limitNum),
      products,
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/products/:idOrSlug
export const getProductByIdOrSlug = async (req, res, next) => {
  try {
    const { idOrSlug } = req.params;
    const query = mongoose.Types.ObjectId.isValid(idOrSlug)
      ? { _id: idOrSlug, is_active: true }
      : { slug: idOrSlug.toLowerCase().trim(), is_active: true };

    const product = await Product.findOne(query).populate("category_id", "name slug");
    if (!product) {
      throw new AppError("Product not found.", 404);
    }

    return res.status(200).json({
      success: true,
      product,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/products (Admin)
export const createProduct = async (req, res, next) => {
  try {
    const {
      name,
      category_id,
      brand,
      description,
      price,
      discount_price,
      stock,
      images,
      specs,
      is_featured,
    } = req.body;

    if (!mongoose.Types.ObjectId.isValid(category_id)) {
      throw new AppError("Invalid category ID.", 400);
    }

    const categoryExists = await Category.findById(category_id);
    if (!categoryExists) {
      throw new AppError("Category not found.", 404);
    }

    const baseSlug = toSlug(name);
    const existingSlug = await Product.findOne({ slug: baseSlug });
    const slug = existingSlug ? `${baseSlug}-${Date.now().toString().slice(-4)}` : baseSlug;

    const product = await Product.create({
      name: name.trim(),
      slug,
      category_id,
      brand: brand.trim(),
      description: description || "",
      price: Number(price),
      discount_price: discount_price !== undefined ? Number(discount_price) : null,
      stock: stock !== undefined ? Number(stock) : 0,
      images: Array.isArray(images) ? images : [],
      specs: specs || {},
      is_featured: Boolean(is_featured),
    });

    return res.status(201).json({
      success: true,
      message: "Product created successfully.",
      product,
    });
  } catch (err) {
    next(err);
  }
};

// PATCH /api/products/:id (Admin)
export const updateProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid product ID.", 400);
    }

    const product = await Product.findById(id);
    if (!product) {
      throw new AppError("Product not found.", 404);
    }

    const allowedFields = [
      "name",
      "category_id",
      "brand",
      "description",
      "price",
      "discount_price",
      "stock",
      "images",
      "is_featured",
      "is_active",
    ];

    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        product[field] = req.body[field];
      }
    }

    if (req.body.name) {
      product.slug = toSlug(req.body.name);
    }

    if (req.body.specs && typeof req.body.specs === "object") {
      product.specs = {
        ...product.specs.toObject?.(),
        ...product.specs,
        ...req.body.specs,
      };
    }

    await product.save();

    return res.status(200).json({
      success: true,
      message: "Product updated successfully.",
      product,
    });
  } catch (err) {
    next(err);
  }
};

// DELETE /api/products/:id (Admin - soft delete)
export const deleteProduct = async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      throw new AppError("Invalid product ID.", 400);
    }

    const product = await Product.findByIdAndUpdate(
      id,
      { $set: { is_active: false } },
      { new: true }
    );

    if (!product) {
      throw new AppError("Product not found.", 404);
    }

    return res.status(200).json({
      success: true,
      message: "Product removed from active catalog.",
    });
  } catch (err) {
    next(err);
  }
};