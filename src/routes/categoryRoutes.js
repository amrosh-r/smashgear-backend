import { Router } from "express";
import { body, validationResult } from "express-validator";
import {
  getCategories,
  createCategory,
  updateCategory,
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
router.get("/", getCategories);

// Admin only
router.post(
  "/",
  protect,
  restrictTo("ADMIN"),
  [body("name").trim().notEmpty().withMessage("Category name is required")],
  validate,
  createCategory
);

router.patch(
  "/:id",
  protect,
  restrictTo("ADMIN"),
  [body("name").optional().trim().notEmpty().withMessage("Category name cannot be empty")],
  validate,
  updateCategory
);

export default router;