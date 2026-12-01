#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/04e68aae9e233982fcc1ade6bb3535ec39dff86660ab4d3c7ae4f5490aacaedf/contract';
import endContract from '../../snapshots/04e68aae9e233982fcc1ade6bb3535ec39dff86660ab4d3c7ae4f5490aacaedf/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a214e7f3659257f6b158170dad1d61e717c5de6c68e658852ddb68dc6bc5e673/contract';
import startContract from '../../snapshots/a214e7f3659257f6b158170dad1d61e717c5de6c68e658852ddb68dc6bc5e673/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col, fn, primaryKey, sql } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createTable({
        schema: 'public',
        table: 'Chunk',
        columns: [
          col('chunkIndex', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('content', 'text', { notNull: true, codecRef: { codecId: 'pg/text@1' } }),
          col('createdAt', 'timestamptz(3)', {
            notNull: true,
            default: fn(sql`now()`),
            codecRef: { codecId: 'pg/timestamptz-date@1', typeParams: { precision: 3 } },
          }),
          col('documentId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('embedding', 'vector(1024)', {
            notNull: true,
            codecRef: { codecId: 'pg/vector@1', typeParams: { length: 1024 } },
          }),
          col('id', 'SERIAL', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
          col('source', 'text', { codecRef: { codecId: 'pg/text@1' } }),
          col('userId', 'int4', { notNull: true, codecRef: { codecId: 'pg/int4@1' } }),
        ],
        constraints: [primaryKey(['id'])],
      }),
      this.addColumn({
        schema: 'public',
        table: 'Document',
        column: col('source', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
      this.addColumnWithTemporaryDefault({
        schema: 'public',
        table: 'Document',
        column: 'userId',
        type: 'int4',
        temporaryDefault: sql`0`,
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chunk',
        index: 'Chunk_documentId_idx_825ef746',
        columns: ['documentId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Chunk',
        index: 'Chunk_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.createIndex({
        schema: 'public',
        table: 'Document',
        index: 'Document_userId_idx_a489d58a',
        columns: ['userId'],
      }),
      this.addForeignKey({
        schema: 'public',
        table: 'Chunk',
        foreignKey: {
          name: 'Chunk_documentId_fkey',
          columns: ['documentId'],
          references: { schema: 'public', table: 'Document', columns: ['id'] },
          onDelete: 'cascade',
        },
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
