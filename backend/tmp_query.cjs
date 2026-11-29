const {Client}=require('pg');
const c=new Client({connectionString:'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require'});
const sql = "SELECT p.permission_key FROM role_permissions rp JOIN roles r ON r.id=rp.role_id JOIN permissions p ON p.id=rp.permission_id WHERE LOWER(r.name)='provider' ORDER BY p.permission_key";
c.connect().then(()=>c.query(sql)).then(r=>{console.log(r.rows.map(x=>x.permission_key).join(', '));c.end();}).catch(e=>{console.error(e);process.exit(1);});
