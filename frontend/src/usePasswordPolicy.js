import { useEffect, useState } from 'react';
import apiClient from './api/axios.js';

export function usePasswordPolicy() {
  const [policy, setPolicy] = useState({ rules: null, loading: true, error: '' });

  useEffect(() => {
    const controller = new AbortController();
    apiClient.get('/platform/password-policy', { signal: controller.signal })
      .then(({ data }) => {
        const rules = data?.rules;
        if (!rules || !Number.isInteger(rules.minLength) || !Number.isInteger(rules.maxLength)) {
          throw new Error('The password policy response was invalid.');
        }
        setPolicy({ rules, loading: false, error: '' });
      })
      .catch((issue) => {
        if (!controller.signal.aborted) {
          setPolicy({
            rules: null,
            loading: false,
            error: issue.message || 'Password requirements could not be loaded.',
          });
        }
      });
    return () => controller.abort();
  }, []);

  return policy;
}
