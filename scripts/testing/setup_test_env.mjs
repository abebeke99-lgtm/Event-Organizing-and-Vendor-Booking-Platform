import { execSync } from 'child_process';
import fs from 'fs';

// Set environment variables
const env = { ...process.env };
env.EVENTHUB_BENCHMARK_PROVIDER_EMAIL = 'provider-test.eventhub.test';
env.EVENTHUB_BENCHMARK_PROVIDER_PASSWORD = 'ProviderPass12345678';
env.EVENTHUB_BENCHMARK_CUSTOMER_EMAIL = 'customer-test.eventhub.test';
env.EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD = 'CustomerPass12345678';
env.EVENTHUB_BENCHMARK_ADMIN_EMAIL = 'admin-test.eventhub.test';
env.EVENTHUB_BENCHMARK_ADMIN_PASSWORD = 'AdminPass12345678';

// Write .env file for the backend
const backendEnvContent = [
  '# EventHub Benchmark Test Accounts',
  `EVENTHUB_BENCHMARK_PROVIDER_EMAIL="${env.EVENTHUB_BENCHMARK_PROVIDER_EMAIL}"`,
  `EVENTHUB_BENCHMARK_PROVIDER_PASSWORD="${env.EVENTHUB_BENCHMARK_PROVIDER_PASSWORD}"`,
  `EVENTHUB_BENCHMARK_CUSTOMER_EMAIL="${env.EVENTHUB_BENCHMARK_CUSTOMER_EMAIL}"`,
  `EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD="${env.EVENTHUB_BENCHMARK_CUSTOMER_PASSWORD}"`,
  `EVENTHUB_BENCHMARK_ADMIN_EMAIL="${env.EVENTHUB_BENCHMARK_ADMIN_EMAIL}"`,
  `EVENTHUB_BENCHMARK_ADMIN_PASSWORD="${env.EVENTHUB_BENCHMARK_ADMIN_PASSWORD}"`,
  '',
  '# Other backend config',
  'PORT=4000',
  'NODE_ENV=development',
  'WEB_ORIGIN=http://127.0.0.1:5173',
  'COOKIE_SECURE=false',
  'COOKIE_SAME_SITE=lax',
  'DB_SSL=true',
  '',
  '# Database config - using local Neon test',
  'DB_DIALECT=postgres',
  'DATABASE_URL=postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys-pooler.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require',
  'DIRECT_URL=postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require&channel_binding=require',
  '',
  '# Auth config',
  'JWT_SECRET=Jj9vRvcymhy0cy3_lLcs4oF7YHT0vMKAPjg3s93Ah2vRIBg6r1CGc9hMCkk7P_VH',
  'JWT_EXPIRES_IN=7d',
  '',
  '# SMTP (disabled for testing)',
  'SMTP_HOST=',
  'SMTP_PORT=587',
  'SMTP_USER=',
  'SMTP_PASSWORD=',
  'SMTP_FROM=EventHub <no-reply@example.com>',
  'SMTP_SECURE=',
  '',
  '# OTP config',
  'OTP_EMAIL_SECRET=',
  'OTP_EXPIRY_MINUTES=10',
  '',
  '# AI config',
  'OPENAI_API_KEY=',
  'OPENAI_MODEL=gpt-4o-mini',
  'OPENAI_CHAT_MODELS=gpt-4o-mini',
  '',
  '# Payment provider (disabled for testing)',
  'PAYMENT_PROVIDER_ADAPTER=',
  'PAYMENT_PROVIDER_ADAPTERS=',
  'CHAPA_SECRET_KEY=',
  'CHAPA_WEBHOOK_SECRET=',
  '',
  '# Optional features',
  'GOOGLE_OAUTH_ENABLED=false',
  'MICROSOFT_OAUTH_ENABLED=false',
].join('\n');

fs.writeFileSync('.env', backendEnvContent);
console.log('Backend .env written');

// Write vite .env for frontend
const frontendEnvContent = [
  '# Frontend configuration',
  'VITE_API_BASE_URL=http://127.0.0.1:4000',
  'VITE_ENABLE_API_MOCK=false',
  '',
  '# Auth config',
  'VITE_GOOGLE_OAUTH_ENABLED=false',
  'VITE_MICROSOFT_OAUTH_ENABLED=false',
  '',
  '# Payment config',
  'VITE_PAYMENT_PROVIDER_ADAPTER=',
].join('\n');

fs.writeFileSync('frontend/.env', frontendEnvContent);
console.log('Frontend .env written');

process.exit(0);