const {Client}=require('pg');
const c=new Client({connectionString:'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require'});
const sql = "UPDATE users SET status='suspended', deleted_at=COALESCE(deleted_at, CURRENT_TIMESTAMP) WHERE (email LIKE '%example.invalid%' OR email LIKE '%example.com%') AND deleted_at IS NULL";
c.connect().then(()=>c.query(sql)).then(r=>{console.log('updated', r.rowCount); c.end();}).catch(e=>{console.error(e);process.exit(1);});
