import { Router } from "express";
import { body, validationResult } from "express-validator";
import {
  placeOrder,
  getMyOrders,
  getOrderById,
  cancelOrder,
  getAllOrders,
  updateOrderStatus,
} from "../controllers/orderController.js";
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

router.use(protect);

// Customer routes
router.post(
  "/checkout",
  [
    body("payment_method")
      .optional()
      .isIn(["COD", "ONLINE"])
      .withMessage("Payment method must be COD or ONLINE"),
    body("notes")
      .optional()
      .isLength({ max: 300 })
      .withMessage("Notes cannot exceed 300 characters"),
  ],
  validate,
  placeOrder
);

router.get("/my", getMyOrders);
router.patch("/:id/cancel", cancelOrder);

// Admin routes
router.get("/", restrictTo("ADMIN"), getAllOrders);

router.patch(
  "/:id/status",
  restrictTo("ADMIN"),
  [
    body("order_status")
      .optional()
      .isIn(["PLACED", "CONFIRMED", "SHIPPED", "DELIVERED", "CANCELLED"])
      .withMessage("Invalid order status"),
    body("payment_status")
      .optional()
      .isIn(["PENDING", "PAID", "FAILED", "REFUNDED"])
      .withMessage("Invalid payment status"),
  ],
  validate,
  updateOrderStatus
);

// Shared customer/admin single-order lookup
router.get("/:id", getOrderById);

export default router;