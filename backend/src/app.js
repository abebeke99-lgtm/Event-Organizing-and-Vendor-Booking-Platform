import './lib/environment.js';
import express from 'express';
import { resolveOtpEmailSecret } from './lib/passwordResetEmail.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import helmet from 'helmet';

import { createAuthRouter } from './routes/auth.js';
import adminRoutes from './routes/admin.js';
import platformRoutes from './routes/platform.js';
import organizerRoutes from './routes/organizer.js';
import vendorRoutes from './routes/vendor.js';
import customerRoutes from './routes/customer.js';
import aboutRoutes from './routes/about.js';
import { normalizeDatabaseAdapter, pool, databaseDialect as defaultDatabaseDialect } from './db.js';
import { formatDatabaseError, getDatabaseFailureCode } from './db.js';
import { asyncHandler } from './middleware/asyncHandler.js';
import { requireAdmin } from './middleware/requireAdmin.js';
import {
  requirePlatformRole,
  requirePlatformRoleOrProviderCapability,
  requireProviderCapability,
} from './middleware/requirePlatformUser.js';
import { requirePlatformAvailable } from './middleware/rbac.js';
import { getSystemLockState } from './lib/rbac.js';
import { loadSystemSettings, updateSystemSettingsCache } from './lib/systemSettings.js';
import { requestContextMiddleware } from './lib/requestContext.js';
import { localizationMiddleware } from './lib/localization.js';
import { adminRouter as adminAboutRoutes } from './routes/about.js';
import { createAiChatRouter } from './routes/aiChat.js';
import { loadPostgresAiChatContext } from './lib/aiChatContext.js';
import { getPostgresErrorCause, isTransientPostgresError } from './lib/postgresRetry.js';
import { formatPostgresError } from './postgresDb.js';
import { createPostgresAuthRouter } from './routes/postgresAuth.js';
import { createPostgresOAuthRouter } from './routes/postgresOAuth.js';
import { createPostgresPublicEventsRouter } from './routes/postgresPublicEvents.js';
import { createPostgresMarketplaceRouter } from './routes/postgresMarketplace.js';
import { createPostgresBookingRouters } from './routes/postgresBookings.js';
import { createPostgresVendorRouter } from './routes/postgresVendor.js';
import { createPostgresProfilePhotoRouter } from './routes/postgresProfilePhoto.js';
import { createPostgresCustomerAccountRouter } from './routes/postgresCustomerAccount.js';
import { createPostgresOrganizerPlanningRouter } from './routes/postgresOrganizerPlanning.js';
import { createPostgresEventGuestsRouter, createPublicGuestRsvpRouter } from './routes/postgresEventGuests.js';
import { createPostgresAdminRouter } from './routes/postgresAdmin.js';
import { createPostgresAdminEventsRouter } from './routes/postgresAdminEvents.js';
import { createPostgresAdminBookingsRouter } from './routes/postgresAdminBookings.js';
import { createPostgresAdminCatalogRouter } from './routes/postgresAdminCatalog.js';
import { createPostgresAdminReportsRouter } from './routes/postgresAdminReports.js';
import { createPostgresAdminReviewsComplaintsRouter } from './routes/postgresAdminReviewsComplaints.js';
import { createPostgresAdminAuditLogRouter } from './routes/postgresAdminAuditLogs.js';
import { createPostgresAdminSettingsRouter } from './routes/postgresAdminSettings.js';
import {
  createPostgresAdminOfficeLocationRouter,
  createPublicOfficeLocationRouter,
  createPublicLocationSearchRouter,
} from './routes/officeLocation.js';
import { createPostgresAdminPaymentsRouter } from './routes/postgresAdminPayments.js';
import { createPostgresAdminNotificationsRouter } from './routes/postgresAdminNotifications.js';
import { createPostgresAdminProfileRouter } from './routes/postgresAdminProfile.js';
import { createPostgresHomepageRouter } from './routes/postgresHomepage.js';
import { createPostgresHomepageContentRouters } from './routes/postgresHomepageContent.js';
import { createPostRouters } from './routes/postPosts.js';
import { createPostgresCustomerPaymentsRouter } from './routes/postgresCustomerPayments.js';
import paymentWebhookRoutes from './routes/paymentWebhook.js';
import userAvatarRoutes from './routes/userAvatar.js';
import contactRoutes from './routes/contact.js';
import {
  adminRouter as adminContactRoutes,
  createPostgresContactAdminRouter,
} from './routes/contact.js';
import adminPaymentRoutes from './routes/adminPayments.js';
import adminReviewsComplaintsRoutes from './routes/adminReviewsComplaints.js';
import adminNotificationsRoutes from './routes/adminNotifications.js';
import adminReportsRoutes from './routes/adminReports.js';
import adminAuditLogRoutes from './routes/adminAuditLogs.js';
import {
  adminRouter as adminHeroSlidesRoutes,
  requireHeroSlideAdmin,
} from './routes/heroSlides.js';

export function createApp({
  database = pool,
  databaseDialect = defaultDatabaseDialect,
  emailConfigured,
  emailSender,
  invitationEmailConfigured,
  invitationEmailSender,
  emailChangeEmailConfigured,
  emailChangeEmailSender,
  emailChangeNoticeSender,
  emailChangeOtpGenerator,
  emailChangeOtpHasher,
  emailChangeOtpVerifier,
  notificationEmailConfigured,
  notificationEmailSender,
  guestInvitationFrontendUrl = process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
  passwordHasher,
  otpGenerator,
  otpHasher,
  otpVerifier,
  accountVerificationEmailSender,
  accountVerificationEmailConfiguration,
  verificationOtpGenerator,
  verificationTokenGenerator,
  verificationOtpHmacSecret = resolveOtpEmailSecret(),
  verificationOtpExpiryMinutes = process.env.OTP_EXPIRY_MINUTES,
  accountVerificationFrontendUrl = process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
  paymentProvider = null,
  paymentProviders = null,
  storage = null,
  aiProviderFetch = globalThis.fetch,
  aiClient = null,
  aiChatServices = {},
  heroSlidesDirectory,
} = {}) {
  const app = express();
  const hasLegacyExecuteAdapter = database?.dialect !== 'postgres'
    && typeof database?.execute === 'function';
  const isLegacyCompatibilityAdapter = hasLegacyExecuteAdapter
    && typeof normalizeDatabaseAdapter(database)?.query === 'function';
  const normalizedDatabase = normalizeDatabaseAdapter(database);
  if (normalizedDatabase && normalizedDatabase.dialect !== databaseDialect) {
    normalizedDatabase.dialect = databaseDialect;
  }
  app.use(requestContextMiddleware);
  app.use(localizationMiddleware);
  app.locals.database = normalizedDatabase;
  app.locals.databaseDialect = databaseDialect;
  app.locals.heroSlidesDirectory = heroSlidesDirectory;
  app.locals.passwordReset = { emailConfigured, emailSender, otpGenerator, otpHasher };
  app.locals.adminEmailChange = {
    emailConfigured: emailChangeEmailConfigured,
    emailSender: emailChangeEmailSender,
    noticeSender: emailChangeNoticeSender,
    otpGenerator: emailChangeOtpGenerator,
    otpHasher: emailChangeOtpHasher,
    otpVerifier: emailChangeOtpVerifier,
  };
  app.locals.notificationServices = {
    emailConfigured: notificationEmailConfigured,
    emailSender: notificationEmailSender,
  };
  app.locals.paymentProvider = paymentProvider;
  app.locals.paymentProviders = {
    ...(paymentProvider?.name ? { [paymentProvider.name.toLowerCase()]: paymentProvider } : {}),
    ...(paymentProviders || {}),
  };
  app.locals.r2Storage = storage;
  const configuredOrigins = (process.env.WEB_ORIGIN || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const verifiedProductionOrigins = process.env.NODE_ENV === 'production'
    ? ['https://infobekele.netlify.app']
    : [];
  const localDevelopmentOrigins = process.env.NODE_ENV === 'production'
    ? []
    : ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const allowedOrigins = new Set([...configuredOrigins, ...verifiedProductionOrigins, ...localDevelopmentOrigins]);
  const isAllowedOrigin = (requestOrigin) => !requestOrigin || allowedOrigins.has(requestOrigin);
  app.locals.systemSettings = {
    platform_status: process.env.PLATFORM_STATUS || 'open',
    maintenance_mode: process.env.MAINTENANCE_MODE === 'true',
  };
  app.locals.moduleLocks = {};
  app.set('trust proxy', 1);
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        imgSrc: ["'self'", 'data:', 'https:'],
        scriptSrc: ["'self'", 'https://maps.googleapis.com', 'https://maps.gstatic.com'],
        frameSrc: ["'self'", 'https://www.google.com', 'https://maps.google.com', 'https://*.google.com'],
      },
    },
  }));
  app.use(cors({
    origin(requestOrigin, callback) {
      callback(null, isAllowedOrigin(requestOrigin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Accept-Language', 'X-Language'],
  }));
  app.use(cookieParser());
  app.use((req, res, next) => {
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method) && !isAllowedOrigin(req.headers.origin)) {
      return res.status(403).json({ error: 'Request origin is not allowed.' });
    }
    next();
  });
  app.use('/api/payments/webhook', paymentWebhookRoutes);
  app.use('/uploads', express.static(path.resolve(fileURLToPath(new URL('../uploads/', import.meta.url)))));
  app.use(express.json({ limit: '100kb' }));
  app.get('/', (req, res) => res.json({
    status: 'ok',
    service: 'event-organizing-and-vendor-booking-api',
  }));
  app.get('/api/version', (req, res) => res.json({
    commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || 'unknown',
    environment: process.env.NODE_ENV || 'development',
  }));
  const checkDatabaseReadiness = async (_req, res) => {
    try {
      await database.query('SELECT 1');
      const databaseMode = process.env.NODE_ENV === 'production'
        ? 'production'
        : process.env.EVENTHUB_DEV_DATABASE_MODE === 'neon-test'
          ? 'neon-test'
          : null;
      return res.json({
        status: 'ok',
        database: 'connected',
        ...(databaseMode ? { databaseMode } : {}),
      });
    } catch (error) {
      console.error('Database health check failed:', databaseDialect === 'postgres'
        ? formatPostgresError(error)
        : formatDatabaseError(error));
      return res.status(503).json({ status: 'error', database: 'unavailable' });
    }
  };
  app.get('/api/health', asyncHandler(checkDatabaseReadiness));
  app.get('/api/ready', asyncHandler(checkDatabaseReadiness));
  app.use('/api/users/me/avatar', userAvatarRoutes);
  app.use('/api/contact/location/search', requirePlatformAvailable,
    createPublicLocationSearchRouter());
  app.use('/api/contact/location', requirePlatformAvailable,
    createPublicOfficeLocationRouter({ database: normalizedDatabase }));
  app.use('/api/contact', requirePlatformAvailable, contactRoutes);
  if (!isLegacyCompatibilityAdapter) {
    app.use('/api/admin/contact', requireAdmin, createPostgresContactAdminRouter({
      database: normalizedDatabase,
    }));
  }
  app.use('/api/admin', createPostgresAdminProfileRouter({ database: normalizedDatabase }));
  app.use('/api/admin', requireAdmin);
  app.use('/api/admin/location', createPostgresAdminOfficeLocationRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminEventsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminBookingsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminNotificationsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminAuditLogRouter({ database: normalizedDatabase }));
  if (databaseDialect === 'postgres' && isLegacyCompatibilityAdapter) {
    app.use('/api/platform/organizer', requirePlatformAvailable, requireProviderCapability('events'), organizerRoutes);
    app.use('/api/platform', requirePlatformAvailable, platformRoutes);
    app.use('/api/about', requirePlatformAvailable, aboutRoutes);
    app.use('/api/vendor', requirePlatformAvailable, requireProviderCapability('services'), vendorRoutes);
    app.use('/api/customer', requirePlatformAvailable, requirePlatformRole('customer'), customerRoutes);
    app.use('/api/admin/about', requireAdmin, adminAboutRoutes);
    app.use('/api/admin/contact', requireAdmin, adminContactRoutes);
    app.use('/api/admin/hero-slides', requireHeroSlideAdmin, adminHeroSlidesRoutes);
    app.use('/api/admin', requireAdmin);
    app.use('/api/admin', adminAuditLogRoutes);
    app.use('/api/admin', adminPaymentRoutes);
    app.use('/api/admin/reports', adminReportsRoutes);
    app.use('/api/admin', adminReviewsComplaintsRoutes);
    app.use('/api/admin', adminNotificationsRoutes);
    app.use('/api/admin', adminRoutes);
  }
  app.use('/api/admin/about', requireAdmin, adminAboutRoutes);
  app.use('/api/admin/hero-slides', requireHeroSlideAdmin, adminHeroSlidesRoutes);
  app.use('/api/admin', requireAdmin);
  app.use('/api/admin/profile/photo', createPostgresProfilePhotoRouter({
    database: normalizedDatabase,
    administrator: true,
    storage,
  }));
  const postgresBookingRouters = createPostgresBookingRouters({ database: normalizedDatabase, storage });
  const postgresCustomerPaymentsRouter = createPostgresCustomerPaymentsRouter({
    database: normalizedDatabase,
    paymentProviders: app.locals.paymentProviders,
  });
  app.use('/api/ai', requirePlatformAvailable, createAiChatRouter({
    ...aiChatServices,
    database: normalizedDatabase,
    databaseDialect,
    client: aiClient,
    providerFetch: aiProviderFetch,
    loadContext: aiChatServices.loadContext || loadPostgresAiChatContext,
  }));
  app.use('/api', createPostgresHomepageRouter({ database: normalizedDatabase }));
  app.use('/api/public', createPublicGuestRsvpRouter({ database: normalizedDatabase }));
  const postRouters = createPostRouters({ database: normalizedDatabase });
  app.use('/api/public', postRouters.publicRouter);
  app.use('/api/customer/posts', requirePlatformRole('customer'), postRouters.customerRouter);
  app.use('/api/provider', requirePlatformRole('provider'), postRouters.providerRouter);
  const homepageContentRouters = createPostgresHomepageContentRouters({ database: normalizedDatabase });
  app.use('/api', homepageContentRouters.publicRouter);
  app.use('/api', requirePlatformAvailable, createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api/admin', requireAdmin);
  app.use('/api/admin', postRouters.adminRouter);
  app.use('/api/admin', homepageContentRouters.adminRouter);
  app.use('/api/admin', createPostgresAdminRouter({
    database: normalizedDatabase,
    storage,
    emailConfigured: invitationEmailConfigured,
    emailSender: invitationEmailSender,
    accountVerificationEmailSender,
    emailConfiguration: accountVerificationEmailConfiguration,
    verificationOtpGenerator,
    verificationTokenGenerator,
    otpHmacSecret: verificationOtpHmacSecret,
    otpExpiryMinutes: verificationOtpExpiryMinutes,
    frontendUrl: process.env.FRONTEND_URL || process.env.WEB_ORIGIN,
  }));
  app.use('/api/admin', createPostgresAdminCatalogRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminReportsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminReviewsComplaintsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminPaymentsRouter({ database: normalizedDatabase }));
  app.use('/api/admin', createPostgresAdminSettingsRouter({ database: normalizedDatabase }));
  app.use('/api/platform', requirePlatformAvailable, createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api/platform/event-planning', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresEventGuestsRouter({
      database: normalizedDatabase,
      emailSender: notificationEmailSender,
      frontendUrl: guestInvitationFrontendUrl,
    }));
  app.use('/api/platform', requirePlatformAvailable, postgresBookingRouters.platform);
  app.use('/api/vendor', requirePlatformAvailable, requireProviderCapability('services'), postgresBookingRouters.vendor);
  app.use('/api/vendor', requirePlatformAvailable,
    createPostgresVendorRouter({ database: normalizedDatabase, storage }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'), postgresBookingRouters.customer);
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    postgresCustomerPaymentsRouter);
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresCustomerAccountRouter({ database: normalizedDatabase }));
  app.use('/api/platform/organizer', requirePlatformAvailable, requireProviderCapability('events'),
    createPostgresOrganizerPlanningRouter({ database: normalizedDatabase }));
  app.use('/api/platform/profile/photo', requirePlatformAvailable,
    createPostgresProfilePhotoRouter({ database: normalizedDatabase, storage }));
  app.use('/api/platform', requirePlatformAvailable, createPostgresPublicEventsRouter({ database: normalizedDatabase }));
  app.use('/api/platform', requirePlatformAvailable,
    createPostgresAuthRouter({
      database: normalizedDatabase,
      accountVerificationEmailSender,
      emailConfiguration: accountVerificationEmailConfiguration,
      verificationOtpGenerator,
      verificationTokenGenerator,
      verificationFrontendUrl: accountVerificationFrontendUrl,
      otpHmacSecret: verificationOtpHmacSecret,
      otpExpiryMinutes: verificationOtpExpiryMinutes,
    }));
  app.use('/api/platform/oauth', requirePlatformAvailable,
    createPostgresOAuthRouter({ database: normalizedDatabase }));
  app.use('/api/auth', createPostgresAuthRouter({ database: normalizedDatabase, adminNamespace: true }));
  app.use((req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) ? error.status : 500;
    const databaseUnavailable = databaseDialect === 'postgres' && isTransientPostgresError(error);
    const formattedError = databaseDialect === 'postgres'
      ? formatPostgresError(error)
      : formatDatabaseError(error);
    const rootError = databaseDialect === 'postgres' ? getPostgresErrorCause(error) : error;
    const databaseErrorCode = typeof rootError?.code === 'string' ? ` [${rootError.code}]` : '';
    const safePath = String(req.path || req.originalUrl || '').split('?')[0];
    console.error(`Request failed: ${req.method} ${safePath}${databaseErrorCode}: ${formattedError}`);
    if (status >= 500) {
      if (process.env.NODE_ENV === 'production') {
        console.error(`Unhandled request error [${error.code || error.name || 'ERROR'}]`);
      } else {
        console.error(error.stack || error);
      }
    }
    if (databaseUnavailable) {
      return res.status(503).json({ message: 'Database is waking up, please retry' });
    }
    res.status(status).json({ message: error.expose ? error.message : 'The request could not be completed.' });
  });

  return app;
}
