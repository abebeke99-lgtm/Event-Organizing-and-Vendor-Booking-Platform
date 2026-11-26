import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContactInfo,
  getContactSubmissionFieldErrors,
  getContactSubmissionReference,
  INQUIRY_TYPES,
  normalizeContactForm,
  validateContactForm,
} from '../src/contactUtils.js';

test('normalizeContactForm trims values and lowercases email', () => {
  const form = normalizeContactForm({
    full_name: '  Ada Lovelace  ',
    email: ' ADA@EXAMPLE.COM ',
    phone: ' +251 911 000 000 ',
    subject: '  Support request  ',
    message: '  Hello world  ',
  });

  assert.equal(form.full_name, 'Ada Lovelace');
  assert.equal(form.email, 'ada@example.com');
  assert.equal(form.phone, '+251 911 000 000');
  assert.equal(form.subject, 'Support request');
  assert.equal(form.inquiry_type, 'general_inquiry');
  assert.equal(form.message, 'Hello world');
});

test('validateContactForm rejects invalid email and short messages', () => {
  const result = validateContactForm({
    full_name: 'A',
    email: 'invalid',
    subject: 'Hi',
    message: 'Too short',
  });

  assert.equal(result.errors.full_name, 'Full name is required.');
  assert.equal(result.errors.email, 'Please enter a valid email address.');
  assert.equal('inquiry_type' in result.errors, false);
  assert.match(result.errors.subject, /between 4 and 200/);
  assert.match(result.errors.message, /between 20 and 2500/);
});

test('validateContactForm returns Amharic validation messages when selected', () => {
  const { errors } = validateContactForm({ full_name: '', email: 'bad', subject: 'a', message: 'short' }, 'am');
  assert.equal(errors.full_name, 'ሙሉ ስም ያስፈልጋል።');
  assert.equal(errors.email, 'ትክክለኛ የኢሜይል አድራሻ ያስገቡ።');
});

test('buildContactInfo excludes empty settings', () => {
  const info = buildContactInfo({ email: '', phone: '', address: '', hours: '', socials: [] });
  assert.equal(info.email, '');
  assert.equal(info.phone, '');
  assert.deepEqual(info.socials, []);
});

test('inquiry types include the supported contact categories', () => {
  assert.equal(INQUIRY_TYPES.length, 10);
  assert.ok(INQUIRY_TYPES.some((entry) => entry.value === 'partnership_inquiry'));
  assert.ok(INQUIRY_TYPES.some((entry) => entry.value === 'technical_support'));
  assert.ok(INQUIRY_TYPES.some((entry) => entry.value === 'payment_billing'));
});

test('contact validation accepts a valid form without an inquiry type', () => {
  const { normalized, errors } = validateContactForm({
    full_name: 'Ada Lovelace',
    email: 'ada@example.com',
    subject: 'Event support',
    message: 'Please help me with my event booking.',
  });

  assert.deepEqual(errors, {});
  assert.equal(normalized.inquiry_type, 'general_inquiry');
});

test('contact success requires an accepted saved response from the API', () => {
  const response = {
    status: 201,
    data: { success: true, data: { reference: 'EH-1234' } },
  };
  assert.equal(getContactSubmissionReference(response), 'EH-1234');
  assert.equal(getContactSubmissionReference({ ...response, status: 200 }), '');
  assert.equal(getContactSubmissionReference({
    ...response,
    data: { ...response.data, success: false },
  }), '');
  assert.equal(getContactSubmissionReference({
    ...response,
    data: { success: true, data: {} },
  }), '');
});

test('backend contact validation details are mapped only to supported form fields', () => {
  assert.deepEqual(getContactSubmissionFieldErrors([
    { field: 'email', message: 'Enter a valid address.' },
    { field: 'message', message: 'Message is too short.' },
    { field: 'reference', message: 'Not a form field.' },
    { field: 'subject', message: 123 },
  ]), {
    email: 'Enter a valid address.',
    message: 'Message is too short.',
  });
  assert.deepEqual(getContactSubmissionFieldErrors(null), {});
});

test('buildContactInfo ignores unsafe social links', () => {
  const info = buildContactInfo({
    socials: [
      { label: 'EventHub', url: 'https://example.com' },
      { label: 'Unsafe', url: 'javascript:alert(1)' },
    ],
  });
  assert.deepEqual(info.socials, []);
  assert.ok(!info.socials.some((entry) => entry.url === 'javascript:alert(1)'));
});
