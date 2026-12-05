import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const sessionSchema = 'CREATE TABLE IF NOT EXISTS login_sessions (id TEXT PRIMARY KEY, username TEXT NOT NULL, expires BIGINT NOT NULL)';
const bindPostgres = sql => {
  let index = 0;
  return sql.replaceAll('?', () => '$'+(++index));
};
function postgresStatement(sql) {
  return bindPostgres(sql
    .replace('ORDER BY rowid','ORDER BY kind,id')
    .replace("json_extract(value,'$.kind'),json_extract(value,'$.id'),json_extract(value,'$.data')", "value->>'kind',value->>'id',value->>'data'")
    .replace('json_each(?)','jsonb_array_elements(?::jsonb)'));
}

export async function openDatabase({ connectionString, dataDir }) {
  if (connectionString) {
    const { Pool } = await import('pg');
    const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000 });
    pool.on('error', error => console.error('Idle database connection failed:',error.code || 'connection error'));
    async function transaction(run, begin = 'BEGIN') {
      const client = await pool.connect();
      try {
        await client.query(begin);
        const result = await run(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK').catch(()=>{});
        throw error;
      } finally {
        client.release();
      }
    }
    await transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(612051)");
      await client.query('CREATE TABLE IF NOT EXISTS ledger (id INTEGER PRIMARY KEY CHECK (id=1), revision INTEGER NOT NULL DEFAULT 0, token TEXT)');
      await client.query('INSERT INTO ledger (id) VALUES (1) ON CONFLICT (id) DO NOTHING');
      await client.query('CREATE TABLE IF NOT EXISTS records (kind TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (kind,id))');
      await client.query(sessionSchema);
    });
    const query=(sql,args)=>pool.query(bindPostgres(sql),args);
    function prepare(sql,args=[]) {
      const statement=postgresStatement(sql);
      return {
        readOnly: /^\s*SELECT\b/i.test(sql),
        bind(...values){return prepare(sql,values)},
        async first(){return (await pool.query(statement,args)).rows[0]},
        async execute(client){
          const result=await client.query(statement,args);
          return { results:result.rows,meta:{changes:result.rowCount} };
        }
      };
    }
    return {
      async one(sql,...args){return (await query(sql,args)).rows[0]},
      run(sql,...args){return query(sql,args)},
      ledger:{
        prepare,
        batch(statements){
          const begin=statements.every(s=>s.readOnly)?'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY':'BEGIN';
          return transaction(async client=>{
            const results=[];
            for(const statement of statements)results.push(await statement.execute(client));
            return results;
          },begin);
        }
      }
    };
  }

  mkdirSync(dataDir,{recursive:true});
  const db=new DatabaseSync(join(dataDir,'ledger.sqlite'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
  function transaction(run){
    db.exec('BEGIN');
    try { const result=run(); db.exec('COMMIT'); return result; }
    catch(error){db.exec('ROLLBACK');throw error}
  }
  if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='ledger'").get()){
    transaction(()=>db.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8')));
  }
  db.exec(sessionSchema);
  function prepare(sql,args=[]){
    return {
      bind(...values){return prepare(sql,values)},
      first(){return db.prepare(sql).get(...args)},
      execute(){
        const query=db.prepare(sql);
        return /^\s*SELECT\b/i.test(sql)?{results:query.all(...args)}:{meta:query.run(...args)};
      }
    };
  }
  return {
    one(sql,...args){return db.prepare(sql).get(...args)},
    run(sql,...args){return db.prepare(sql).run(...args)},
    ledger:{prepare,batch(statements){return transaction(()=>statements.map(s=>s.execute()))}}
  };
}
