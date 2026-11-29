import('./src/db.js').then(async mod => {
  const {pool} = mod;
  try {
    const t = await pool.query("SELECT id, phone FROM users WHERE phone IS NOT NULL AND BTRIM(phone) <> ''");
    console.log('Users with phones:', JSON.stringify(t.rows));
    const normalized = t.rows.map(r => ({ id: r.id, phone: r.phone.replace(/[^0-9+]/g, '') }));
    const phoneCounts = {};
    normalized.forEach(n => {
      const key = n.phone;
      phoneCounts[key] = (phoneCounts[key] || 0) + 1;
    });
    const duplicates = normalized.filter(n => phoneCounts[n.phone] > 1);
    console.log('Duplicate normalized phones:', JSON.stringify(duplicates));
    const totalDuplicates = normalized.length - new Set(normalized.map(n => n.phone)).size;
    console.log('Total users with phones:', normalized.length);
    console.log('Unique normalized phones:', new Set(normalized.map(n => n.phone)).size);
    console.log('Duplicate count:', totalDuplicates);
  } catch(e) {
    console.error('Error:', e.message);
  }
})