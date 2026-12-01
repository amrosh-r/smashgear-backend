import { Router } from "express";
import { body, validationResult } from "express-validator";
import {
  getUserProfile,
  updateUserProfile,
  changePassword,
  requestEmailChange,
  verifyEmailChange,
  getAllUsers,
  toggleBlockUser,
} from "../controllers/userController.js";
import { protect, restrictTo } from "../middlewares/authMiddleware.js";
import { otpLimiter } from "../middlewares/rateLimiter.js";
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

router.get("/profile", getUserProfile);

router.patch(
  "/profile",
  [
    body("full_name")
      .optional()
      .trim()
      .isLength({ min: 2, max: 100 })
      .withMessage("Full name must be between 2 and 100 characters"),
    body("phone")
      .optional({ values: "falsy" })
      .matches(/^[6-9][0-9]{9}$/)
      .withMessage("Enter a valid 10-digit Indian mobile number"),
    body("profile_image_url")
      .optional({ values: "falsy" })
      .isURL()
      .withMessage("Enter a valid image URL"),
  ],
  validate,
  updateUserProfile
);

router.patch(
  "/change-password",
  [
    body("current_password").notEmpty().withMessage("Current password is required"),
    body("new_password")
      .isLength({ min: 8 })
      .withMessage("New password must be at least 8 characters"),
  ],
  validate,
  changePassword
);

router.post(
  "/request-email-change",
  otpLimiter,
  [body("new_email").isEmail().withMessage("Valid new email is required")],
  validate,
  requestEmailChange
);

router.post(
  "/verify-email-change",
  otpLimiter,
  [
    body("new_email").isEmail().withMessage("Valid new email is required"),
    body("otp").isLength({ min: 6, max: 6 }).withMessage("6-digit OTP is required"),
  ],
  validate,
  verifyEmailChange
);

// Admin user management routes
router.get("/", restrictTo("ADMIN"), getAllUsers);
router.patch("/:id/block", restrictTo("ADMIN"), toggleBlockUser);

export default router;