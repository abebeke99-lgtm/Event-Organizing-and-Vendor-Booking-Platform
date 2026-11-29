const {Client}=require('pg');
const c=new Client({connectionString:'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require'});
const sql = "SELECT COUNT(*) FROM role_permissions WHERE role_id = (SELECT id FROM roles WHERE LOWER(TRIM(name))='provider')";
c.connect().then(()=>c.query(sql)).then(r=>{console.log('count', r.rows[0].count); c.end();}).catch(e=>{console.error(e);process.exit(1);});
