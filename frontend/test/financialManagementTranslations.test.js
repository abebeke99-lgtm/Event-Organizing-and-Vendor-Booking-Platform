import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { financialManagementMessages } from '../src/i18n/modules/financialManagement.js';
import { translateText } from '../src/language.js';

const financePages = [
  new URL('../src/AdminFinancialManagement.jsx', import.meta.url),
  new URL('../src/AdminBankTransfers.jsx', import.meta.url),
  new URL('../src/ProviderFinancialManagement.jsx', import.meta.url),
  new URL('../src/CustomerPayments.jsx', import.meta.url),
];

test('financial management English and Amharic catalogs have matching keys', () => {
  assert.deepEqual(
    Object.keys(financialManagementMessages.en).sort(),
    Object.keys(financialManagementMessages.am).sort(),
  );
});

test('financial dashboard translation calls resolve to Amharic', async () => {
  for (const page of financePages) {
    const source = await readFile(page, 'utf8');
    const labels = [...source.matchAll(/\bt\(['"]([^'"]+)['"]\)/g)].map((match) => match[1]);
    const untranslated = [...new Set(labels.filter((label) => translateText(label, 'am') === label))];
    assert.deepEqual(untranslated, [], `${page.pathname} has untranslated finance labels`);
  }
});

test('financial requirements labels have Amharic translations', () => {
  const examples = new Map([
    ['Financial Management', 'የፋይናንስ አስተዳደር'],
    ['Total Received', 'ጠቅላላ የተቀበለው ገንዘብ'],
    ['Total Transferred', 'ጠቅላላ የተላለፈው ገንዘብ'],
    ['Payments', 'ክፍያዎች'],
    ['Transactions', 'ግብይቶች'],
    ['Account Balance', 'የሂሳብ ቀሪ ሂሳብ'],
    ['Notifications', 'ማሳወቂያዎች'],
    ['Download', 'አውርድ'],
    ['Payment History', 'የክፍያ ታሪክ'],
    ['Completed', 'ተጠናቋል'],
    ['Pending', 'በመጠባበቅ ላይ'],
    ['Failed', 'አልተሳካም'],
    ['Send Payment', 'ክፍያ ላክ'],
    ['Account Details', 'የሂሳብ ዝርዝሮች'],
  ]);
  for (const [english, amharic] of examples) {
    assert.equal(translateText(english, 'am'), amharic);
  }
});
