import './lib/environment.js';
import express from 'express';
import { readdir } from 'node:fs/promises';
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
import { createMaintenanceMiddleware } from './middleware/maintenance.js';
import {
  requirePlatformRole,
  requirePlatformRoleOrProviderCapability,
  requireProviderCapability,
} from './middleware/requirePlatformUser.js';
import { requirePlatformAvailable } from './middleware/rbac.js';
import {
  getAdminRoutesWithoutPermissionPolicies,
  getSystemLockState,
} from './lib/rbac.js';
import { loadSystemSettings, updateSystemSettingsCache } from './lib/systemSettings.js';
import { requestContextMiddleware } from './lib/requestContext.js';
import { localizationMiddleware } from './lib/localization.js';
import { adminRouter as adminAboutRoutes } from './routes/about.js';
import { createAiChatRouter } from './routes/aiChat.js';
import { loadPostgresAiChatContext } from './lib/aiChatContext.js';
import { getPostgresErrorCause, isTransientPostgresError } from './lib/postgresRetry.js';
import { getFailedPostgresQuery } from './lib/postgresAdapter.js';
import { formatPostgresError, getPostgresErrorDiagnostics } from './postgresDb.js';
import { createPostgresAuthRouter } from './routes/postgresAuth.js';
import { createPostgresOAuthRouter } from './routes/postgresOAuth.js';
import { createAuthOAuthRouter } from './routes/authOAuth.js';
import { createPostgresPublicEventsRouter } from './routes/postgresPublicEvents.js';
import { createPostgresEventTicketsRouter } from './routes/postgresEventTickets.js';
import { createPostgresMarketplaceRouter } from './routes/postgresMarketplace.js';
import { createPostgresBookingRouters } from './routes/postgresBookings.js';
import { createPostgresVendorRouter } from './routes/postgresVendor.js';
import { createPostgresProfilePhotoRouter } from './routes/postgresProfilePhoto.js';
import { createPostgresCustomerAccountRouter } from './routes/postgresCustomerAccount.js';
import { createPostgresCustomerSettingsRouter } from './routes/postgresCustomerSettings.js';
import { createPostgresCustomerEventsRouter } from './routes/postgresCustomerEvents.js';
import { createPostgresProviderEventsRouter } from './routes/postgresProviderEvents.js';
import { createPostgresProviderFinancialManagementRouter } from './routes/postgresProviderFinancialManagement.js';
import { createPostgresCustomerSupportRouter } from './routes/postgresCustomerSupport.js';
import { createPostgresPlatformAccountRouter } from './routes/postgresPlatformAccount.js';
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
import { createPostgresAdminBackupsRouter } from './routes/postgresAdminBackups.js';
import { createPostgresPublicMaintenanceRouter } from './routes/postgresMaintenance.js';
import { createPostgresAdminLoyaltyRouter } from './routes/postgresAdminLoyalty.js';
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
import { createPostgresAdminContentManagementRouter } from './routes/postgresAdminContentManagement.js';
import { createPostRouters } from './routes/postPosts.js';
import { createPostgresCustomerPaymentsRouter } from './routes/postgresCustomerPayments.js';
import { createPostgresCustomerDashboardRouter } from './routes/postgresCustomerDashboard.js';
import { createPostgresProviderDashboardRouter } from './routes/postgresProviderDashboard.js';
import { createPostgresProviderBookingsRouter } from './routes/postgresProviderBookings.js';
import { createPostgresCustomerDiscoverRouter } from './routes/postgresCustomerDiscover.js';
import { createPostgresCustomerEngagementRouter } from './routes/postgresCustomerEngagement.js';
import { createPostgresProductMarketplaceRouters } from './routes/postgresProductMarketplace.js';
import paymentWebhookRoutes from './routes/paymentWebhook.js';
import userAvatarRoutes from './routes/userAvatar.js';
import contactRoutes from './routes/contact.js';
import {
  adminRouter as adminContactRoutes,
  createPostgresContactAdminRouter,
} from './routes/contact.js';

export const REQUIRED_HEALTH_SCHEMA = Object.freeze({
  users: ['id', 'email', 'username', 'phone', 'password_hash', 'status', 'last_login_at', 'city', 'bio'],
  roles: ['id', 'name', 'is_admin', 'is_super_admin', 'main_role', 'is_active'],
  user_roles: ['user_id', 'role_id'],
  permissions: ['id', 'permission_key'],
  role_permissions: ['role_id', 'permission_id'],
  system_settings: ['setting_key', 'setting_value'],
  system_login_attempts: ['identifier_hash', 'failed_attempts', 'locked_until', 'updated_at'],
  user_sessions: ['token_hash', 'user_id', 'expires_at'],
  customer_settings: [
    'user_id', 'notification_preferences', 'default_currency', 'date_format', 'timezone', 'updated_at',
  ],
  admin_sessions: ['token_hash', 'user_id', 'expires_at'],
  audit_logs: ['actor_id', 'action', 'entity_type', 'entity_id', 'details', 'ip_address'],
  events: ['ticket_price', 'currency', 'archived_at'],
});
import adminPaymentRoutes from './routes/adminPayments.js';
import createPostgresBankTransfersRouter from './routes/postgresBankTransfers.js';
import { createAdminFinancialManagementRouter } from './routes/adminFinancialManagement.js';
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
  const registeredAdminRouters = [];
  const useAdminRouter = (mountPath, ...handlers) => {
    app.use(mountPath, ...handlers);
    for (const handler of handlers) {
      if (Array.isArray(handler?.stack)) {
        registeredAdminRouters.push({ mountPath, router: handler });
      }
    }
  };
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
  const clientOrigins = (process.env.CLIENT_URL || '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
  const verifiedProductionOrigins = process.env.NODE_ENV === 'production'
    ? ['https://infobekele.netlify.app']
    : [];
  const localDevelopmentOrigins = process.env.NODE_ENV === 'production'
    ? []
    : ['http://127.0.0.1:5173', 'http://localhost:5173'];
  const allowedOrigins = new Set([
    ...configuredOrigins,
    ...clientOrigins,
    ...verifiedProductionOrigins,
    ...localDevelopmentOrigins,
  ]);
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
  app.use('/api', createMaintenanceMiddleware({ database: normalizedDatabase }));
  app.get('/', (req, res) => res.json({
    status: 'ok',
    service: 'event-organizing-and-vendor-booking-api',
  }));
  app.get('/api/version', (req, res) => res.json({
    commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || 'unknown',
    environment: process.env.NODE_ENV || 'development',
  }));
  const checkDatabaseReadiness = async (_req, res) => {
    const databaseMode = process.env.NODE_ENV === 'production'
      ? 'production'
      : process.env.EVENTHUB_DEV_DATABASE_MODE === 'neon-test'
        ? 'neon-test'
        : null;
    const environmentMode = databaseMode
      || (process.env.NODE_ENV === 'test' ? 'test' : 'development');
    const provider = databaseDialect === 'postgres'
      ? 'postgresql'
      : databaseDialect === 'mysql' ? 'mysql' : 'unknown';
    const healthResponse = (databaseConnected, latencyMs, schema = 'outdated', missingMigrations = []) => ({
      status: databaseConnected && schema === 'ok' ? 'ok' : 'error',
      service: 'EventHub API',
      database: databaseConnected,
      databaseStatus: databaseConnected ? 'connected' : 'unavailable',
      schema,
      missingMigrations,
      ...(databaseMode ? { databaseMode } : {}),
      backend: { connected: true },
      databaseConnection: {
        connected: databaseConnected,
        provider,
        environmentMode,
        latencyMs,
      },
      timestamp: new Date().toISOString(),
    });

    const checkedAt = Date.now();
    let databaseConnected = false;
    try {
      await database.query('SELECT 1');
      databaseConnected = true;
      const requiredTables = Object.keys(REQUIRED_HEALTH_SCHEMA);
      const migrationDirectory = fileURLToPath(new URL('./database/migrations/', import.meta.url));
      const availableMigrations = (await readdir(migrationDirectory))
        .filter((name) => /^\d+_.+\.sql$/i.test(name) && !/\.down\.sql$/i.test(name))
        .sort();
      const columns = await database.query(
        `SELECT table_name, column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
        [requiredTables],
      );
      const existingColumns = new Set((columns.rows || [])
        .map((row) => `${row.table_name}.${row.column_name}`));
      const missingColumns = Object.entries(REQUIRED_HEALTH_SCHEMA)
        .flatMap(([table, names]) => names
          .filter((column) => !existingColumns.has(`${table}.${column}`))
          .map((column) => `${table}.${column}`));
      const migrationTable = await database.query(
        "SELECT to_regclass('public.schema_migrations') AS table_name",
      );
      let appliedMigrations = [];
      if (migrationTable.rows?.[0]?.table_name) {
        const applied = await database.query(
          'SELECT migration_name FROM public.schema_migrations',
        );
        appliedMigrations = (applied.rows || []).map((row) => row.migration_name);
      }
      const appliedSet = new Set(appliedMigrations);
      const missingMigrations = availableMigrations.filter((name) => !appliedSet.has(name));
      const schema = missingColumns.length || missingMigrations.length ? 'outdated' : 'ok';
      const response = healthResponse(true, Date.now() - checkedAt, schema, missingMigrations);
      response.missingColumns = missingColumns;
      return res.status(schema === 'ok' ? 200 : 503).json(response);
    } catch (error) {
      if (databaseDialect === 'postgres') {
        const diagnostics = getPostgresErrorDiagnostics(error);
        console.error('Database health check failed:', diagnostics);
      } else {
        console.error('Database health check failed:', formatDatabaseError(error));
      }
      return res.status(503).json(healthResponse(
        databaseConnected,
        Date.now() - checkedAt,
        'outdated',
        [],
      ));
    }
  };
  app.get('/api/health/live', asyncHandler(async (_req, res) => {
    const startedAt = Date.now();
    let databaseConnected = false;
    let timeoutHandle;
    try {
      await Promise.race([
        database.query('SELECT 1'),
        new Promise((_, reject) => {
          timeoutHandle = setTimeout(
            () => reject(new Error('Database liveness check timed out.')),
            2500,
          );
          timeoutHandle.unref?.();
        }),
      ]);
      databaseConnected = true;
    } catch (error) {
      if (databaseDialect === 'postgres') {
        console.error('Database liveness check failed:', getPostgresErrorDiagnostics(error));
      } else {
        console.error('Database liveness check failed:', formatDatabaseError(error));
      }
    } finally {
      clearTimeout(timeoutHandle);
    }
    return res.status(200).json({
      status: 'ok',
      backend: { connected: true },
      database: databaseConnected ? 'connected' : 'unavailable',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    });
  }));
  app.get('/api/health', asyncHandler(checkDatabaseReadiness));
  app.get('/api/ready', asyncHandler(checkDatabaseReadiness));
  app.use('/api/public', createPostgresPublicMaintenanceRouter({ database: normalizedDatabase }));
  app.use('/api/users/me/avatar', userAvatarRoutes);
  app.use('/api/contact/location/search', requirePlatformAvailable,
    createPublicLocationSearchRouter());
  app.use('/api/contact/location', requirePlatformAvailable,
    createPublicOfficeLocationRouter({ database: normalizedDatabase }));
  app.use('/api/contact', requirePlatformAvailable, contactRoutes);
  if (!isLegacyCompatibilityAdapter) {
    useAdminRouter('/api/admin/contact', requireAdmin, createPostgresContactAdminRouter({
      database: normalizedDatabase,
    }));
  }
  useAdminRouter('/api/admin', createPostgresAdminProfileRouter({ database: normalizedDatabase }));
  app.use('/api/admin', requireAdmin);
  useAdminRouter('/api/admin/location', createPostgresAdminOfficeLocationRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminEventsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminBookingsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminNotificationsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminAuditLogRouter({ database: normalizedDatabase }));
  if (databaseDialect === 'postgres' && isLegacyCompatibilityAdapter) {
    app.use('/api/platform/organizer', requirePlatformAvailable, requireProviderCapability('events'), organizerRoutes);
    app.use('/api/platform', requirePlatformAvailable, platformRoutes);
    app.use('/api/about', requirePlatformAvailable, aboutRoutes);
    app.use('/api/vendor', requirePlatformAvailable, requireProviderCapability('services'), vendorRoutes);
    app.use('/api/customer', requirePlatformAvailable, requirePlatformRole('customer'), customerRoutes);
    useAdminRouter('/api/admin/about', requireAdmin, adminAboutRoutes);
    useAdminRouter('/api/admin/contact', requireAdmin, adminContactRoutes);
    useAdminRouter('/api/admin/hero-slides', requireHeroSlideAdmin, adminHeroSlidesRoutes);
    app.use('/api/admin', requireAdmin);
    useAdminRouter('/api/admin', adminAuditLogRoutes);
    useAdminRouter('/api/admin', adminPaymentRoutes);
    useAdminRouter('/api/admin/reports', adminReportsRoutes);
    useAdminRouter('/api/admin', adminReviewsComplaintsRoutes);
    useAdminRouter('/api/admin', adminNotificationsRoutes);
    useAdminRouter('/api/admin', adminRoutes);
  }
  useAdminRouter('/api/admin/about', requireAdmin, adminAboutRoutes);
  useAdminRouter('/api/admin/hero-slides', requireHeroSlideAdmin, adminHeroSlidesRoutes);
  app.use('/api/admin', requireAdmin);
  useAdminRouter('/api/admin/profile/photo', createPostgresProfilePhotoRouter({
    database: normalizedDatabase,
    administrator: true,
    storage,
  }));
  const postgresBookingRouters = createPostgresBookingRouters({ database: normalizedDatabase, storage });
  const postgresEventTicketsRouter = createPostgresEventTicketsRouter({ database: normalizedDatabase });
  const postgresCustomerPaymentsRouter = createPostgresCustomerPaymentsRouter({
    database: normalizedDatabase,
    paymentProviders: app.locals.paymentProviders,
  });
  const postgresProductMarketplaceRouters = createPostgresProductMarketplaceRouters({
    database: normalizedDatabase,
    paymentProviders: app.locals.paymentProviders,
    storage,
  });
  app.use('/api/customer/dashboard', requirePlatformAvailable,
    createPostgresCustomerDashboardRouter({ database: normalizedDatabase }));
  app.use('/api/provider/dashboard', requirePlatformAvailable, requirePlatformRole('provider'),
    createPostgresProviderDashboardRouter({ database: normalizedDatabase }));
  app.use('/api/provider/bookings', requirePlatformAvailable, requirePlatformRole('provider'),
    requireProviderCapability('services'),
    createPostgresProviderBookingsRouter({ database: normalizedDatabase }));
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
  const postRouters = createPostRouters({ database: normalizedDatabase, storage });
  app.use('/api/public', postRouters.publicRouter);
  const contentManagementRouters = createPostgresAdminContentManagementRouter({ database: normalizedDatabase });
  app.use('/api', contentManagementRouters.publicRouter);
  app.use('/api/customer/posts', requirePlatformRole('customer'), postRouters.customerRouter);
  app.use('/api/provider/support', requirePlatformAvailable,
    createPostgresCustomerSupportRouter({ database: normalizedDatabase, role: 'provider' }));
  app.use('/api/provider/financial-management', requirePlatformAvailable,
    requirePlatformRole('provider'), requireProviderCapability('services'),
    createPostgresProviderFinancialManagementRouter({ database: normalizedDatabase }));
  app.use('/api/provider/events', requirePlatformAvailable, requireProviderCapability('events'),
    createPostgresProviderEventsRouter({ database: normalizedDatabase, storage }));
  app.use('/api/provider', requirePlatformRole('provider'), postRouters.providerRouter);
  const homepageContentRouters = createPostgresHomepageContentRouters({ database: normalizedDatabase });
  app.use('/api', homepageContentRouters.publicRouter);
  app.use('/api', requirePlatformAvailable, createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api', requirePlatformAvailable, postgresProductMarketplaceRouters.publicRouter);
  app.use('/api/admin', requireAdmin);
  useAdminRouter('/api/admin', postRouters.adminRouter);
  useAdminRouter('/api/admin', contentManagementRouters.router);
  useAdminRouter('/api/admin', homepageContentRouters.adminRouter);
  useAdminRouter('/api/admin', createPostgresAdminRouter({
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
  useAdminRouter('/api/admin', createPostgresAdminCatalogRouter({ database: normalizedDatabase, storage }));
  useAdminRouter('/api/admin', postgresProductMarketplaceRouters.adminRouter);
  useAdminRouter('/api/admin', createPostgresAdminReportsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminReviewsComplaintsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminPaymentsRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createAdminFinancialManagementRouter({ database: normalizedDatabase }));
  app.use('/api/bank-transfers', requireAdmin,
    createPostgresBankTransfersRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminLoyaltyRouter({ database: normalizedDatabase }));
  useAdminRouter('/api/admin', createPostgresAdminSettingsRouter({ database: normalizedDatabase, storage }));
  useAdminRouter('/api/admin', createPostgresAdminBackupsRouter({ database: normalizedDatabase, storage }));
  app.use('/api/platform', requirePlatformAvailable, createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api/platform', requirePlatformAvailable, postgresProductMarketplaceRouters.publicRouter);
  app.use('/api/platform', requirePlatformAvailable, createPostgresPublicEventsRouter({ database: normalizedDatabase }));
  app.use('/api/platform/event-planning', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresEventGuestsRouter({
      database: normalizedDatabase,
      emailSender: notificationEmailSender,
      frontendUrl: guestInvitationFrontendUrl,
    }));
  app.use('/api/platform', requirePlatformAvailable, postgresBookingRouters.platform);
  app.use('/api/platform', requirePlatformAvailable, postgresEventTicketsRouter);
  app.use('/api/vendor', requirePlatformAvailable, requireProviderCapability('services'), postgresBookingRouters.vendor);
  app.use('/api/vendor', requirePlatformAvailable,
    createPostgresVendorRouter({ database: normalizedDatabase, storage }));
  app.use('/api/vendor', requirePlatformAvailable, requireProviderCapability('services'),
    postgresProductMarketplaceRouters.providerRouter);
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresCustomerDiscoverRouter({ database: normalizedDatabase }));
  app.use('/api/customer/support', requirePlatformAvailable,
    createPostgresCustomerSupportRouter({ database: normalizedDatabase }));
  app.use('/api/customer/events', requirePlatformAvailable,
    createPostgresCustomerEventsRouter({ database: normalizedDatabase }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresMarketplaceRouter({ database: normalizedDatabase }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresCustomerEngagementRouter({ database: normalizedDatabase }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    postgresCustomerPaymentsRouter);
  app.use('/api/customer', requirePlatformAvailable,
    postgresProductMarketplaceRouters.customerRouter);
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'), postgresBookingRouters.customer);
  app.use('/api/customer', requirePlatformAvailable,
    createPostgresCustomerSettingsRouter({ database: normalizedDatabase, storage }));
  app.use('/api/customer', requirePlatformAvailable,
    requirePlatformRoleOrProviderCapability('customer', 'events'),
    createPostgresCustomerAccountRouter({ database: normalizedDatabase }));
  app.use('/api/platform/account', requirePlatformAvailable,
    createPostgresPlatformAccountRouter({ database: normalizedDatabase }));
  app.use('/api/platform/organizer', requirePlatformAvailable, requireProviderCapability('events'),
    createPostgresOrganizerPlanningRouter({ database: normalizedDatabase }));
  app.use('/api/platform/profile/photo', requirePlatformAvailable,
    createPostgresProfilePhotoRouter({ database: normalizedDatabase, storage }));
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
  app.use('/api/auth', createAuthOAuthRouter({
    database: normalizedDatabase,
    enableProviderRoutes: false,
  }));
  app.use('/api/auth', createPostgresAuthRouter({ database: normalizedDatabase, adminNamespace: true }));
  if (process.env.NODE_ENV === 'development') {
    const missingPolicies = getAdminRoutesWithoutPermissionPolicies(registeredAdminRouters);
    if (missingPolicies.length > 0) {
      console.warn(
        `[RBAC] Admin routes without permission policies (${missingPolicies.length}):\n${missingPolicies
          .map(({ method, path: routePath }) => `  - ${method} ${routePath}`)
          .join('\n')}`,
      );
    }
  }
  app.use((req, res) => res.status(404).json({ error: 'Endpoint not found.' }));
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = Number.isInteger(error.status) ? error.status : 500;
    const databaseUnavailable = databaseDialect === 'postgres' && isTransientPostgresError(error);
    const formattedError = databaseDialect === 'postgres'
      ? formatPostgresError(error)
      : formatDatabaseError(error);
    const rootError = databaseDialect === 'postgres' ? getPostgresErrorCause(error) : error;
    const errorCode = typeof rootError?.code === 'string'
      ? rootError.code
      : typeof error.code === 'string'
        ? error.code
        : status >= 500 ? 'INTERNAL_SERVER_ERROR' : undefined;
    const databaseErrorCode = errorCode ? ` [${errorCode}]` : '';
    const safePath = String(req.path || req.originalUrl || '').split('?')[0];
    const development = process.env.NODE_ENV !== 'production';
    const postgresDiagnostics = databaseDialect === 'postgres'
      ? getPostgresErrorDiagnostics(error)
      : null;
    const diagnosticMessage = development && postgresDiagnostics?.message
      ? postgresDiagnostics.message
      : development && rootError?.message
        ? rootError.message
      : formattedError;
    console.error(`Request failed: ${req.method} ${safePath}${databaseErrorCode}: ${diagnosticMessage}`);
    if (status >= 500) {
      if (!development) {
        console.error(`Unhandled request error [${error.code || error.name || 'ERROR'}]`);
      } else {
        const failingQuery = postgresDiagnostics?.query || getFailedPostgresQuery(rootError);
        if (failingQuery) console.error(`Failing SQL: ${failingQuery}`);
        console.error(postgresDiagnostics?.stack || error.stack || error);
      }
    }
    if (databaseUnavailable) {
      return res.status(503).json({
        message: 'Database is waking up, please retry',
        code: errorCode || 'DATABASE_UNAVAILABLE',
      });
    }
    res.status(status).json({
      message: error.expose ? error.message : 'The request could not be completed.',
      ...(errorCode ? { code: errorCode } : {}),
    });
  });

  return app;
}
