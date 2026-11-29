const {Client}=require('pg');
const c=new Client({connectionString:'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require'});
const sql = "SELECT r.id, r.name, r.is_active, r.main_role, (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id=r.id) AS perm_count FROM roles r WHERE LOWER(TRIM(r.name))='provider'";
c.connect().then(()=>c.query(sql)).then(r=>{console.log(JSON.stringify(r.rows));c.end();}).catch(e=>{console.error(e);process.exit(1);});
