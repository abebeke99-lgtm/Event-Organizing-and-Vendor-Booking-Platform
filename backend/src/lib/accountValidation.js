import { z } from 'zod';
import { normalizeEmail } from './authFlow.js';

export const usernameSchema = z.string()
  .trim()
  .min(3, 'Username must be at least 3 characters.')
  .max(32, 'Username must be 32 characters or fewer.')
  .regex(/^[A-Za-z0-9_]+$/, 'Use only letters, numbers, and underscores in your username.')
  .transform((username) => username.toLowerCase());

export function normalizePhoneNumber(value) {
  const phone = String(value ?? '').trim();
  const compact = phone.replace(/[\s().-]/g, '');
  if (/^0[79]\d{8}$/.test(compact)) return `+251${compact.slice(1)}`;
  if (/^251[79]\d{8}$/.test(compact)) return `+${compact}`;
  return compact;
}

const isValidPhoneNumber = (phone) =>
  /^\+(?:251[79]\d{8}|(?!251)[1-9]\d{7,14})$/.test(phone);

export const phoneSchema = z.string()
  .trim()
  .max(40)
  .transform(normalizePhoneNumber)
  .refine((phone) => !phone || isValidPhoneNumber(phone), 'Enter a valid phone number.')
  .optional();

export const registrationPhoneSchema = z.string()
  .trim()
  .max(24)
  .transform(normalizePhoneNumber)
  .refine((phone) => /^\+251[79]\d{8}$/.test(phone), 'Enter a valid Ethiopian phone number.');

const loginPhoneSchema = z.string()
  .trim()
  .max(24)
  .transform(normalizePhoneNumber)
  .refine(isValidPhoneNumber, 'Enter a valid phone number.');

export const emailSchema = z.string()
  .trim()
  .email('Enter a valid email address.')
  .max(254, 'Email address must be 254 characters or fewer.')
  .transform(normalizeEmail);

export const strongPasswordSchema = z.string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be 128 characters or fewer.')
  .refine((password) => /[A-Z]/.test(password), {
    message: 'Password must include an uppercase letter.',
  })
  .refine((password) => /[a-z]/.test(password), {
    message: 'Password must include a lowercase letter.',
  })
  .refine((password) => /\d/.test(password), {
    message: 'Password must include a number.',
  })
  .refine((password) => /[^A-Za-z0-9]/.test(password), {
    message: 'Password must include a special character.',
  })
  .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'Password must use 72 UTF-8 bytes or fewer.',
  });

export const publicRegistrationPasswordSchema = z.string()
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be 128 characters or fewer.')
  .refine((password) => /[A-Z]/.test(password), {
    message: 'Password must include an uppercase letter.',
  })
  .refine((password) => /[a-z]/.test(password), {
    message: 'Password must include a lowercase letter.',
  })
  .refine((password) => /\d/.test(password), {
    message: 'Password must include a number.',
  })
  .refine((password) => Buffer.byteLength(password, 'utf8') <= 72, {
    message: 'Password must use 72 UTF-8 bytes or fewer.',
  });

const optionalRegistrationNameSchema = z.preprocess(
  (value) => value === null || (typeof value === 'string' && !value.trim()) ? undefined : value,
  z.string().trim().min(2, 'Enter your full name using at least 2 characters.').max(160).optional(),
).transform((value) => value ?? null);

const publicRegistrationRoleSchema = z.preprocess(
  (value) => {
    if (typeof value !== 'string') return value;
    const role = value.trim().toLowerCase();
    return role;
  },
  z.enum(['customer', 'provider']).default('customer'),
);

export const publicRegistrationSchema = z.object({
  fullName: optionalRegistrationNameSchema,
  username: usernameSchema.optional(),
  email: emailSchema,
  phone: registrationPhoneSchema,
  password: publicRegistrationPasswordSchema,
  confirmPassword: z.string().min(1, 'Confirm your password.').max(128),
  accountType: publicRegistrationRoleSchema,
  acceptedTerms: z.literal(true, {
    error: 'You must accept the Terms and Conditions.',
  }),
}).strict().superRefine((account, context) => {
  if (account.password !== account.confirmPassword) {
    context.addIssue({
      code: 'custom',
      path: ['confirmPassword'],
      message: 'Passwords do not match.',
    });
  }
  if (account.accountType === 'customer' && !account.fullName) {
    context.addIssue({
      code: 'custom',
      path: ['fullName'],
      message: 'Full Name is required for customer accounts.',
    });
  }
});

export function parseLoginPhoneIdentifier(value) {
  const parsed = loginPhoneSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

export function parseLoginIdentifier(value) {
  const identifier = String(value ?? '').trim();
  if (identifier.includes('@')) {
    const parsedEmail = emailSchema.safeParse(identifier);
    return parsedEmail.success ? parsedEmail.data : null;
  }
  const parsedUsername = usernameSchema.safeParse(identifier);
  return parsedUsername.success ? parsedUsername.data : parseLoginPhoneIdentifier(identifier);
}
