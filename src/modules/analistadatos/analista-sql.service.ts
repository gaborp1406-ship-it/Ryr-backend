import { Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { Parser } from 'node-sql-parser';

const MAX_FILAS = 150;

@Injectable()
export class AnalistaSqlService {
  private readonly logger = new Logger(AnalistaSqlService.name);
  private readonly parser = new Parser();
  private readonly pool = new Pool({
    connectionString: process.env.ANALISTA_DATABASE_URL,
    max: 3,
    ssl: { rejectUnauthorized: true },
  });

  /** Valida que sea UN solo SELECT. La defensa real es el rol de solo lectura; esto es una capa extra. */
  private validar(sql: string): string {
    const limpio = (sql ?? '').trim().replace(/;+\s*$/, '');
    if (!limpio) throw new Error('El SQL está vacío');

    let ast: any;
    try {
      ast = this.parser.astify(limpio, { database: 'PostgresQL' });
    } catch {
      throw new Error('El SQL no es válido para PostgreSQL');
    }
    const stmts = Array.isArray(ast) ? ast : [ast];
    if (stmts.length !== 1 || stmts[0].type !== 'select') {
      throw new Error('Solo se permite una sentencia SELECT');
    }
    return limpio;
  }

  async ejecutar(sql: string) {
    const limpio = this.validar(sql);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query("SET LOCAL statement_timeout = '8s'");
      // Envolvemos para forzar el tope de filas aunque la IA olvide el LIMIT
      const r = await client.query(
        `SELECT * FROM (${limpio}) AS q LIMIT ${MAX_FILAS + 1}`,
      );
      await client.query('ROLLBACK');

      const truncado = r.rows.length > MAX_FILAS;
      return {
        sql: limpio,
        total_filas: Math.min(r.rows.length, MAX_FILAS),
        truncado,
        datos: truncado ? r.rows.slice(0, MAX_FILAS) : r.rows,
      };
    } catch (e: any) {
      await client.query('ROLLBACK').catch(() => undefined);
      this.logger.warn(`SQL falló: ${e?.message} | ${limpio}`);
      throw e;
    } finally {
      client.release();
    }
  }
}