import { pool, validateDatabaseEnvironment } from '../../backend/src/db.js';
import {
  AdministratorProvisioningError,
  getAdministratorBootstrapConfig,
  provisionAdministrator,
} from '../../backend/src/lib/adminProvisioning.js';

try {
  validateDatabaseEnvironment();
  const credentials = getAdministratorBootstrapConfig();
  await provisionAdministrator(pool, credentials);
  console.log(
    credentials.superAdmin
      ? 'Initial Super Administrator provisioned successfully.'
      : 'Initial administrator provisioned with the ordinary Admin role.',
  );
} catch (error) {
  if (error instanceof AdministratorProvisioningError) {
    console.error(error.message);
  } else {
    console.error('Administrator provisioning failed. Check database connectivity and migrations; no credentials were logged.');
  }
  process.exitCode = 1;
} finally {
  await pool.end();
}
