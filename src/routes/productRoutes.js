import { Router } from "express";
import { body, validationResult } from "express-validator";
import {
  getProducts,
  getProductByIdOrSlug,
  createProduct,
  updateProduct,
  deleteProduct,
} from "../controllers/catalogController.js";
import { protect, restrictTo } from "../middlewares/authMiddleware.js";
import { AppError } from "../utils/AppError.js";

const router = Router();

const validate = (req, res, next) => {
  const result = validationResult(req);
  if (!result.isEmpty()) {
    return next(
      new AppError(
        "Validation failed",
        400,
        result.array().map((e) => ({ field: e.path, message: e.msg }))
      )
    );
  }
  next();
};

// Public
router.get("/", getProducts);
router.get("/:idOrSlug", getProductByIdOrSlug);

// Admin only
router.post(
  "/",
  protect,
  restrictTo("ADMIN"),
  [
    body("name").trim().notEmpty().withMessage("Product name is required"),
    body("category_id").notEmpty().withMessage("Category ID is required"),
    body("brand").trim().notEmpty().withMessage("Brand is required"),
    body("price").isFloat({ min: 0 }).withMessage("Valid price is required"),
    body("stock").optional().isInt({ min: 0 }).withMessage("Stock must be a non-negative integer"),
  ],
  validate,
  createProduct
);

router.patch(
  "/:id",
  protect,
  restrictTo("ADMIN"),
  [
    body("price").optional().isFloat({ min: 0 }).withMessage("Price must be non-negative"),
    body("stock").optional().isInt({ min: 0 }).withMessage("Stock must be a non-negative"),
  ],
  validate,
  updateProduct
);

router.delete("/:id", protect, restrictTo("ADMIN"), deleteProduct);

export default router;