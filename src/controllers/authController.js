import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { OAuth2Client } from 'google-auth-library';
import User from '../models/User.js';
import { AppError } from '../utils/AppError.js';
import { createAndSendOtp, verifyOtpCode } from '../utils/otpService.js';

const STRONG_PASSWORD_REGEX =
  /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&#])[A-Za-z\d@$!%*?&#]{8,}$/;

const STRONG_PASSWORD_MSG =
  'Password must be at least 8 characters and include 1 uppercase letter, 1 lowercase letter, 1 number, and 1 special character (@$!%*?&#).';

const googleClient = new OAuth2Client(process.env.GOOGLE_CLIENT_ID);

const signToken = (user) =>
  jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });

const sendAuthResponse = (res, user, statusCode, message) => {
  const token = signToken(user);
  const cookieName = process.env.COOKIE_NAME || 'smashgear_token';

  res.cookie(cookieName, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });

  return res.status(statusCode).json({
    success: true,
    message,
    token,
    user: {
      id: user._id,
      full_name: user.full_name,
      email: user.email,
      phone: user.phone,
      role: user.role,
      is_verified: user.is_verified,
    },
  });
};

// POST /api/auth/register
export const register = async (req, res, next) => {
  try {
    const { full_name, email, password, phone } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    if (!STRONG_PASSWORD_REGEX.test(password || '')) {
      throw new AppError(STRONG_PASSWORD_MSG, 400);
    }

    const existingUser = await User.findOne({ email: normalizedEmail });
    if (existingUser && existingUser.is_verified) {
      throw new AppError('An account with this email already exists.', 409);
    }

    let user = existingUser;
    if (!user) {
      user = await User.create({
        full_name,
        email: normalizedEmail,
        password_hash: password,
        phone: phone || undefined,
        role: 'CUSTOMER',
        is_verified: false,
      });
    } else {
      user.full_name = full_name;
      user.password_hash = password;
      if (phone) user.phone = phone;
      await user.save();
    }

    const otpMeta = await createAndSendOtp({
      userId: user._id,
      targetEmail: normalizedEmail,
      purpose: 'REGISTRATION',
    });

    return res.status(201).json({
      success: true,
      message: 'Registration started. OTP sent to your email.',
      data: {
        email: normalizedEmail,
        expires_at: otpMeta.expiresAt,
        resend_after_sec: otpMeta.resendAfterSec,
      },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/verify-registration-otp
export const verifyRegistrationOtp = async (req, res, next) => {
  try {
    const { email, otp } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    await verifyOtpCode({
      targetEmail: normalizedEmail,
      purpose: 'REGISTRATION',
      otp,
      consume: true,
    });

    const user = await User.findOneAndUpdate(
      { email: normalizedEmail },
      { $set: { is_verified: true } },
      { new: true }
    );

    if (!user) {
      throw new AppError('User not found.', 404);
    }

    return sendAuthResponse(res, user, 200, 'Account verified successfully.');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/resend-otp
export const resendRegistrationOtp = async (req, res, next) => {
  try {
    const { email } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      throw new AppError('No registration found for this email.', 404);
    }
    if (user.is_verified) {
      throw new AppError('Account is already verified.', 400);
    }

    const otpMeta = await createAndSendOtp({
      userId: user._id,
      targetEmail: normalizedEmail,
      purpose: 'REGISTRATION',
    });

    return res.status(200).json({
      success: true,
      message: 'A new registration OTP has been sent.',
      data: {
        email: normalizedEmail,
        expires_at: otpMeta.expiresAt,
        resend_after_sec: otpMeta.resendAfterSec,
      },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/login
export const login = async (req, res, next) => {
  try {
    const { email, password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail });

    if (!user || !(await user.comparePassword(password))) {
      throw new AppError('Invalid email or password.', 401);
    }

    if (!user.is_verified) {
      throw new AppError('Please verify your email with OTP before logging in.', 403);
    }

    if (user.is_blocked) {
      throw new AppError(
        user.blocked_reason || 'Your account has been blocked. Contact support.',
        403
      );
    }

    return sendAuthResponse(res, user, 200, 'Logged in successfully.');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/google
export const googleLogin = async (req, res, next) => {
  try {
    const { credential } = req.body;
    if (!credential) {
      throw new AppError('Google credential token is required.', 400);
    }

    if (!process.env.GOOGLE_CLIENT_ID) {
      throw new AppError('GOOGLE_CLIENT_ID is not configured on the server.', 500);
    }

    const ticket = await googleClient.verifyIdToken({
      idToken: credential,
      audience: process.env.GOOGLE_CLIENT_ID,
    });

    const payload = ticket.getPayload();
    const email = payload?.email?.toLowerCase().trim();
    const fullName = payload?.name || email?.split('@')[0] || 'SmashGear Player';

    if (!email || !payload?.email_verified) {
      throw new AppError('Google account email is not verified.', 400);
    }

    let user = await User.findOne({ email });

    if (!user) {
      user = await User.create({
        full_name: fullName,
        email,
        password_hash: `google_oauth_${crypto.randomUUID()}`,
        role: 'CUSTOMER',
        is_verified: true,
      });
    } else {
      if (user.is_blocked) {
        throw new AppError(
          user.blocked_reason || 'Your account has been blocked. Contact support.',
          403
        );
      }
      if (!user.is_verified) {
        user.is_verified = true;
        await user.save();
      }
    }

    return sendAuthResponse(res, user, 200, 'Logged in with Google successfully.');
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/logout
export const logout = async (req, res, next) => {
  try {
    const cookieName = process.env.COOKIE_NAME || 'smashgear_token';
    res.clearCookie(cookieName, {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
    });

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully.',
    });
  } catch (err) {
    next(err);
  }
};

// GET /api/auth/me
export const getMe = async (req, res, next) => {
  try {
    return res.status(200).json({
      success: true,
      user: req.user,
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/forgot-password
export const forgotPassword = async (req, res, next) => {
  try {
    const { email } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    const user = await User.findOne({ email: normalizedEmail });

    if (!user || !user.is_verified) {
      return res.status(200).json({
        success: true,
        message: 'If an account exists with this email, a password reset OTP has been sent.',
      });
    }

    if (user.is_blocked) {
      throw new AppError('Your account has been blocked. Contact support.', 403);
    }

    const otpMeta = await createAndSendOtp({
      userId: user._id,
      targetEmail: normalizedEmail,
      purpose: 'PASSWORD_RESET',
    });

    return res.status(200).json({
      success: true,
      message: 'Password reset OTP sent to your email.',
      data: {
        email: normalizedEmail,
        expires_at: otpMeta.expiresAt,
        resend_after_sec: otpMeta.resendAfterSec,
      },
    });
  } catch (err) {
    next(err);
  }
};

// POST /api/auth/reset-password
export const resetPassword = async (req, res, next) => {
  try {
    const { email, otp, new_password } = req.body;
    const normalizedEmail = email.toLowerCase().trim();

    if (!STRONG_PASSWORD_REGEX.test(new_password || '')) {
      throw new AppError(STRONG_PASSWORD_MSG, 400);
    }

    await verifyOtpCode({
      targetEmail: normalizedEmail,
      purpose: 'PASSWORD_RESET',
      otp,
      consume: true,
    });

    const user = await User.findOne({ email: normalizedEmail });
    if (!user) {
      throw new AppError('User not found.', 404);
    }

    user.password_hash = new_password;
    await user.save();

    return res.status(200).json({
      success: true,
      message: 'Password reset successfully. Please log in with your new password.',
    });
  } catch (err) {
    next(err);
  }
};