const {Client}=require('pg');
const c=new Client({connectionString:'postgresql://neondb_owner:npg_WTUjZlB5D7AX@ep-delicate-wave-be0gphys.c-9.us-east-2.aws.neon.tech/eventhub?sslmode=require'});
const sql = "SELECT setting_key, updated_by, (SELECT COUNT(*) FROM users u WHERE u.id=s.updated_by) AS user_exists FROM system_settings s";
c.connect().then(()=>c.query(sql)).then(r=>{console.log(JSON.stringify(r.rows));c.end();}).catch(e=>{console.error(e);process.exit(1);});
