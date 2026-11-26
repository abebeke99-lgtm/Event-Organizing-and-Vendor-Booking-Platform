const ADAPTER_NAME_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

async function loadProvider(name) {
  if (!ADAPTER_NAME_PATTERN.test(name)) {
    throw new Error('PAYMENT_PROVIDER_ADAPTER must be a provider module name using letters, numbers, underscores, or hyphens.');
  }

  const providerModule = await import(new URL(`../providers/${name}.js`, import.meta.url));
  if (typeof providerModule.createPaymentProvider !== 'function') {
    throw new Error('The configured payment provider module must export createPaymentProvider().');
  }
  const provider = await providerModule.createPaymentProvider();
  if (!provider || typeof provider.name !== 'string' || !provider.name.trim()
    || typeof provider.initiatePayment !== 'function'
    || typeof provider.verifyPayment !== 'function'
    || typeof provider.verifyWebhook !== 'function'
    || typeof provider.refundPayment !== 'function') {
    throw new Error('The configured payment provider must implement name, initiatePayment(), verifyPayment(), verifyWebhook(), and refundPayment().');
  }
  return provider;
}

export async function loadPaymentProviders(
  adapterNames = process.env.PAYMENT_PROVIDER_ADAPTERS || process.env.PAYMENT_PROVIDER_ADAPTER,
) {
  const names = [...new Set(String(adapterNames || '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean))];
  const providers = {};
  for (const name of names) {
    const provider = await loadProvider(name);
    const providerName = provider.name.trim().toLowerCase();
    if (providers[providerName]) throw new Error(`Payment provider "${providerName}" is configured more than once.`);
    providers[providerName] = provider;
  }
  return providers;
}

export async function loadPaymentProvider(adapterName = process.env.PAYMENT_PROVIDER_ADAPTER) {
  if (!String(adapterName || '').trim()) return null;
  const providers = await loadPaymentProviders(adapterName);
  return Object.values(providers)[0] || null;
}
