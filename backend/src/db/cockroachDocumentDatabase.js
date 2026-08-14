import { BSON, ObjectId } from 'mongodb';
import { Aggregator, Query, update as applyUpdate } from 'mingo';
import pg from 'pg';

const { Pool } = pg;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS app_documents (
  collection_name TEXT NOT NULL,
  document_id TEXT NOT NULL,
  document JSONB NOT NULL,
  expires_at TIMESTAMPTZ NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_name, document_id)
);
CREATE INDEX IF NOT EXISTS app_documents_collection_updated_idx
  ON app_documents (collection_name, updated_at DESC);
CREATE INDEX IF NOT EXISTS app_documents_json_idx
  ON app_documents USING GIN (document);
CREATE INDEX IF NOT EXISTS app_documents_refresh_job_active_idx
  ON app_documents (
    (document #>> '{type}'),
    (document #>> '{asin}'),
    (document #>> '{marketplace}'),
    (document #>> '{mode}'),
    (document #>> '{status}')
  )
  WHERE collection_name = 'refresh_jobs';
CREATE INDEX IF NOT EXISTS app_documents_refresh_job_priority_idx
  ON app_documents (
    (document #>> '{status}'),
    ((document #>> '{priority}')::INT) DESC
  )
  WHERE collection_name = 'refresh_jobs';
CREATE INDEX IF NOT EXISTS app_documents_products_bestseller_global_idx
  ON app_documents (
    (document #>> '{category}'),
    (document #>> '{amazonBestSeller,catalogGroup}'),
    ((document #>> '{amazonBestSeller,best,rank,$numberInt}')::DECIMAL),
    (document #>> '{featured}') DESC,
    ((document #>> '{updatedAt,$date,$numberLong}')::DECIMAL) DESC
  )
  WHERE collection_name = 'products';
CREATE INDEX IF NOT EXISTS app_documents_products_bestseller_de_idx
  ON app_documents (
    (document #>> '{category}'),
    (document #>> '{amazonBestSeller,catalogGroup}'),
    ((document #>> '{amazonBestSeller,byMarketplace,DE,rank,$numberInt}')::DECIMAL),
    (document #>> '{featured}') DESC,
    ((document #>> '{updatedAt,$date,$numberLong}')::DECIMAL) DESC
  )
  WHERE collection_name = 'products';
CREATE INDEX IF NOT EXISTS app_documents_products_bestseller_it_idx
  ON app_documents (
    (document #>> '{category}'),
    (document #>> '{amazonBestSeller,catalogGroup}'),
    ((document #>> '{amazonBestSeller,byMarketplace,IT,rank,$numberInt}')::DECIMAL),
    (document #>> '{featured}') DESC,
    ((document #>> '{updatedAt,$date,$numberLong}')::DECIMAL) DESC
  )
  WHERE collection_name = 'products';
CREATE INDEX IF NOT EXISTS app_documents_products_bestseller_fr_idx
  ON app_documents (
    (document #>> '{category}'),
    (document #>> '{amazonBestSeller,catalogGroup}'),
    ((document #>> '{amazonBestSeller,byMarketplace,FR,rank,$numberInt}')::DECIMAL),
    (document #>> '{featured}') DESC,
    ((document #>> '{updatedAt,$date,$numberLong}')::DECIMAL) DESC
  )
  WHERE collection_name = 'products';
CREATE INDEX IF NOT EXISTS app_documents_products_bestseller_es_idx
  ON app_documents (
    (document #>> '{category}'),
    (document #>> '{amazonBestSeller,catalogGroup}'),
    ((document #>> '{amazonBestSeller,byMarketplace,ES,rank,$numberInt}')::DECIMAL),
    (document #>> '{featured}') DESC,
    ((document #>> '{updatedAt,$date,$numberLong}')::DECIMAL) DESC
  )
  WHERE collection_name = 'products';
`;

function encodeDocument(document) {
  return BSON.EJSON.serialize(document, { relaxed: false });
}

function decodeDocument(document) {
  // Decode numeric BSON wrappers to native JS numbers so Mongo update and
  // aggregation operators retain their normal arithmetic semantics. Dates
  // and ObjectIds remain typed under relaxed EJSON decoding.
  return BSON.EJSON.deserialize(document, { relaxed: true });
}

function cloneDocument(document) {
  return decodeDocument(encodeDocument(document));
}

function documentKey(id) {
  if (id instanceof ObjectId) return id.toHexString();
  return String(id);
}

function jsonPathExpression(path, root = 'document', allowArrayTraversal = false) {
  const parts = path.split('.');
  if (!parts.every((part) => /^[A-Za-z0-9_]+$/.test(part))) return null;
  // Mongo dot notation traverses array elements. Cockroach's #>> operator
  // does not, so these predicates must stay in the compatibility evaluator
  // unless an explicit SQL unwind is added.
  if (!allowArrayTraversal && root === 'document' && parts.length > 1 && parts[0] === 'prices') return null;
  return `${root} #>> '{${parts.join(',')}}'`;
}

function wrappedJsonPathExpression(path, root, ...wrapperParts) {
  const parts = [...path.split('.'), ...wrapperParts];
  if (!parts.every((part) => /^[A-Za-z0-9_$]+$/.test(part))) return null;
  return `${root} #>> '{${parts.join(',')}}'`;
}

function dateJsonExpression(path, root = 'document') {
  return wrappedJsonPathExpression(path, root, '$date', '$numberLong');
}

function numberJsonExpression(path, root = 'document') {
  const wrappers = ['$numberInt', '$numberLong', '$numberDouble', '$numberDecimal'];
  return `COALESCE(${wrappers.map((wrapper) => `(${wrappedJsonPathExpression(path, root, wrapper)})::DECIMAL`).join(', ')})`;
}

function comparisonExpression(path, operand, root = 'document') {
  if (operand instanceof Date) {
    return { expression: `(${dateJsonExpression(path, root)})::DECIMAL`, value: String(operand.getTime()) };
  }
  if (typeof operand === 'number' && Number.isFinite(operand)) {
    return { expression: numberJsonExpression(path, root), value: String(operand) };
  }
  if (operand instanceof ObjectId) {
    return { expression: wrappedJsonPathExpression(path, root, '$oid'), value: operand.toHexString() };
  }
  if (typeof operand === 'string' || typeof operand === 'boolean') {
    return { expression: jsonPathExpression(path, root, true), value: String(operand) };
  }
  return null;
}

function compileSqlSort(sort) {
  if (!sort || Object.keys(sort).length === 0) return null;
  const clauses = [];
  for (const [path, direction] of Object.entries(sort)) {
    if (direction !== 1 && direction !== -1) return null;
    let expression;
    if (/(?:At|Date|Time|For|timestamp)$/i.test(path)) expression = `(${dateJsonExpression(path)})::DECIMAL`;
    else if (/(?:^|\.)(?:priority|score|price|missCount|attempts?|count|rank|position)$/i.test(path)) expression = numberJsonExpression(path);
    else expression = jsonPathExpression(path);
    if (!expression) return null;
    clauses.push(`${expression} ${direction === -1 ? 'DESC' : 'ASC'} NULLS LAST`);
  }
  return clauses.join(', ');
}

function compileSqlFilter(filter, startIndex = 2) {
  const values = [];
  const parameter = (value) => {
    values.push(value);
    return `$${startIndex + values.length - 1}`;
  };

  function compileField(path, condition) {
    const isPricesElement = path.startsWith('prices.');
    const scalarPath = isPricesElement ? path.slice('prices.'.length) : path;
    const root = isPricesElement ? 'array_item' : 'document';
    const expression = jsonPathExpression(scalarPath, root, isPricesElement);
    const wrap = (sql) => isPricesElement
      ? `EXISTS (SELECT 1 FROM jsonb_array_elements(document->'prices') AS array_item WHERE ${sql})`
      : sql;
    if (!expression) return { sql: null, exact: false };
    if (condition instanceof RegExp) {
      return { sql: wrap(`${expression} ${condition.flags.includes('i') ? '~*' : '~'} ${parameter(condition.source)}`), exact: true };
    }
    if (condition === null) {
      return isPricesElement ? { sql: null, exact: false } : { sql: `${expression} IS NULL`, exact: true };
    }
    const directComparison = comparisonExpression(scalarPath, condition, root);
    if (directComparison) {
      return { sql: wrap(`${directComparison.expression} = ${parameter(directComparison.value)}`), exact: true };
    }
    if (!condition || typeof condition !== 'object') {
      return { sql: null, exact: false };
    }

    const parts = [];
    let exact = true;
    for (const [operator, operand] of Object.entries(condition)) {
      if (operator === '$in' && Array.isArray(operand) && operand.every((value) => ['string', 'boolean'].includes(typeof value))) {
        parts.push(`${expression} = ANY(${parameter(operand.map(String))}::STRING[])`);
      } else if (isPricesElement && ['$ne', '$nin', '$exists'].includes(operator)) {
        exact = false;
      } else if (operator === '$ne' && operand === null) {
        parts.push(`${expression} IS NOT NULL`);
      } else if (operator === '$ne') {
        const comparison = comparisonExpression(scalarPath, operand, root);
        if (comparison) parts.push(`(${comparison.expression} IS NULL OR ${comparison.expression} <> ${parameter(comparison.value)})`);
        else exact = false;
      } else if (operator === '$nin' && Array.isArray(operand) && operand.every((value) => ['string', 'boolean'].includes(typeof value))) {
        parts.push(`(${expression} IS NULL OR NOT (${expression} = ANY(${parameter(operand.map(String))}::STRING[])))`);
      } else if (operator === '$exists') {
        parts.push(`${expression} IS ${operand ? 'NOT ' : ''}NULL`);
      } else if (operator === '$regex') {
        const regex = operand instanceof RegExp ? operand : new RegExp(String(operand), condition.$options || '');
        parts.push(`${expression} ${regex.flags.includes('i') ? '~*' : '~'} ${parameter(regex.source)}`);
      } else if (['$eq', '$lt', '$lte', '$gt', '$gte'].includes(operator)) {
        const comparison = comparisonExpression(scalarPath, operand, root);
        const sqlOperator = { $eq: '=', $lt: '<', $lte: '<=', $gt: '>', $gte: '>=' }[operator];
        if (comparison) parts.push(`${comparison.expression} ${sqlOperator} ${parameter(comparison.value)}`);
        else exact = false;
      } else if (operator !== '$options') {
        exact = false;
      }
    }
    const sql = parts.length > 0 ? parts.join(' AND ') : null;
    return { sql: sql ? wrap(sql) : null, exact: exact && parts.length > 0 };
  }

  function compileNode(node) {
    const parts = [];
    let exact = true;
    for (const [key, condition] of Object.entries(node || {})) {
      if (key === '$and') {
        const children = condition.map(compileNode);
        const usable = children.filter((child) => child.sql);
        if (usable.length > 0) parts.push(`(${usable.map((child) => child.sql).join(' AND ')})`);
        if (usable.length !== children.length || children.some((child) => !child.exact)) exact = false;
      } else if (key === '$or') {
        const children = condition.map(compileNode);
        if (children.every((child) => child.sql)) {
          parts.push(`(${children.map((child) => child.sql).join(' OR ')})`);
          if (children.some((child) => !child.exact)) exact = false;
        } else {
          exact = false;
        }
      } else if (key.startsWith('$')) {
        exact = false;
      } else {
        const compiled = compileField(key, condition);
        if (compiled.sql) parts.push(`(${compiled.sql})`);
        if (!compiled.exact) exact = false;
      }
    }
    return { sql: parts.length > 0 ? parts.join(' AND ') : null, exact };
  }

  return { ...compileNode(filter), values };
}

function projectionPipeline(projection) {
  return projection && Object.keys(projection).length > 0 ? [{ $project: projection }] : [];
}

function sortPipeline(sort) {
  return sort && Object.keys(sort).length > 0 ? [{ $sort: sort }] : [];
}

function equalitySeed(filter) {
  const seed = {};
  for (const [key, value] of Object.entries(filter || {})) {
    if (key.startsWith('$') || (value && typeof value === 'object' && !(value instanceof Date) && !(value instanceof ObjectId))) continue;
    const parts = key.split('.');
    let target = seed;
    for (const part of parts.slice(0, -1)) target = target[part] ||= {};
    target[parts.at(-1)] = cloneDocument(value);
  }
  return seed;
}

function prepareModifier(modifier, inserting) {
  if (Array.isArray(modifier)) return modifier;
  const prepared = cloneDocument(modifier);
  const setOnInsert = prepared.$setOnInsert;
  delete prepared.$setOnInsert;
  if (inserting && setOnInsert) prepared.$set = { ...setOnInsert, ...(prepared.$set || {}) };
  return prepared;
}

function mutateDocument(document, modifier, { inserting = false, arrayFilters, filter } = {}) {
  if (Array.isArray(modifier)) return new Aggregator(modifier).run([document])[0];
  if (!Object.keys(modifier).some((key) => key.startsWith('$'))) {
    return { ...cloneDocument(modifier), _id: document._id };
  }
  const prepared = prepareModifier(modifier, inserting);
  if (Object.keys(prepared).length > 0) {
    applyUpdate(document, prepared, arrayFilters, filter, { cloneMode: 'deep' });
  }
  return document;
}

class CockroachCursor {
  constructor(load, { filter = null, pipeline = [], projection = null } = {}) {
    this.load = load;
    this.filter = filter;
    this.pipeline = [...pipeline];
    this.projection = projection;
    this.sortSpec = null;
    this.skipCount = 0;
    this.limitCount = null;
    this.cached = null;
  }

  sort(spec) { this.sortSpec = spec; return this; }
  skip(count) { this.skipCount = count; return this; }
  limit(count) { this.limitCount = count; return this; }
  project(spec) { this.projection = spec; return this; }

  async toArray() {
    const documents = await this.load({ limit: this.limitCount, sort: this.sortSpec });
    const pipeline = [
      ...(this.filter ? [{ $match: this.filter }] : []),
      ...this.pipeline,
      ...sortPipeline(this.sortSpec),
      ...(this.skipCount > 0 ? [{ $skip: this.skipCount }] : []),
      ...(this.limitCount !== null ? [{ $limit: this.limitCount }] : []),
      ...projectionPipeline(this.projection),
    ];
    return new Aggregator(pipeline).run(documents).map(cloneDocument);
  }

  async next() {
    this.cached ||= await this.toArray();
    return this.cached.shift() ?? null;
  }
}

class CockroachAggregateCursor {
  constructor(run) {
    this.run = run;
  }

  async toArray() {
    return this.run();
  }

  async next() {
    return (await this.toArray())[0] ?? null;
  }
}

function compareAggregationValues(left, right) {
  const leftValue = left instanceof Date ? left.getTime() : left;
  const rightValue = right instanceof Date ? right.getTime() : right;
  if (leftValue === rightValue) return 0;
  if (leftValue === undefined || leftValue === null) return -1;
  if (rightValue === undefined || rightValue === null) return 1;
  return leftValue < rightValue ? -1 : 1;
}

function mergeGroupedRows(target, rows, stage) {
  const groupSpec = stage.$group || stage.$bucket;
  const accumulators = stage.$group
    ? Object.fromEntries(Object.entries(groupSpec).filter(([field]) => field !== '_id'))
    : (groupSpec.output || { count: { $sum: 1 } });

  for (const row of rows) {
    const key = JSON.stringify(encodeDocument(row._id));
    const current = target.get(key);
    if (!current) {
      target.set(key, cloneDocument(row));
      continue;
    }
    for (const [field, accumulator] of Object.entries(accumulators)) {
      if ('$sum' in accumulator) current[field] = Number(current[field] || 0) + Number(row[field] || 0);
      else if ('$min' in accumulator && compareAggregationValues(row[field], current[field]) < 0) current[field] = cloneDocument(row[field]);
      else if ('$max' in accumulator && compareAggregationValues(row[field], current[field]) > 0) current[field] = cloneDocument(row[field]);
      else if ('$push' in accumulator) current[field] = [...(current[field] || []), ...(row[field] || [])];
      else if ('$addToSet' in accumulator) current[field] = [...new Set([...(current[field] || []), ...(row[field] || [])])];
      // $first deliberately keeps the value from the first document-id batch.
    }
  }
}

class CockroachCollection {
  constructor(database, name) {
    this.database = database;
    this.name = name;
  }

  async _load(client = this.database.pool, filter = {}, lock = false, queryOptions = {}) {
    const lockClause = lock ? ' FOR UPDATE' : '';
    const directId = filter?._id;
    if (directId && !(directId && typeof directId === 'object' && !(directId instanceof ObjectId))) {
      const result = await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1 AND document_id = $2${lockClause}`,
        [this.name, documentKey(directId)]
      );
      return result.rows.map((row) => decodeDocument(row.document));
    }

    if (directId?.$in && Array.isArray(directId.$in)) {
      const result = await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1 AND document_id = ANY($2::STRING[])${lockClause}`,
        [this.name, directId.$in.map(documentKey)]
      );
      return result.rows.map((row) => decodeDocument(row.document));
    }

    const compiled = compileSqlFilter(filter);
    if (compiled.sql) {
      const canPushLimit = compiled.exact && Number.isInteger(queryOptions.limit) && queryOptions.limit > 0;
      const compiledSort = compiled.exact ? compileSqlSort(queryOptions.sort) : null;
      const orderClause = compiledSort ? ` ORDER BY ${compiledSort}` : '';
      const limitClause = canPushLimit ? ` LIMIT ${queryOptions.limit}` : '';
      const result = await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1 AND ${compiled.sql}${orderClause}${limitClause}${lockClause}`,
        [this.name, ...compiled.values]
      );
      return result.rows.map((row) => decodeDocument(row.document));
    }

    if (Object.keys(filter || {}).length === 0 && Number.isInteger(queryOptions.limit) && queryOptions.limit > 0) {
      const compiledSort = compileSqlSort(queryOptions.sort);
      const orderClause = compiledSort ? ` ORDER BY ${compiledSort}` : '';
      const result = await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1${orderClause} LIMIT ${queryOptions.limit}${lockClause}`,
        [this.name]
      );
      return result.rows.map((row) => decodeDocument(row.document));
    }

    const seed = equalitySeed(filter);
    delete seed._id;
    const seedKeys = Object.keys(seed);
    const result = seedKeys.length > 0
      ? await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1 AND document @> $2::JSONB${lockClause}`,
        [this.name, JSON.stringify(encodeDocument(seed))]
      )
      : await client.query(
        `SELECT document FROM app_documents WHERE collection_name = $1${lockClause}`,
        [this.name]
      );
    return result.rows.map((row) => decodeDocument(row.document));
  }

  async _save(client, document) {
    const doc = cloneDocument(document);
    doc._id ||= new ObjectId();
    await client.query(
      `UPSERT INTO app_documents
       (collection_name, document_id, document, updated_at)
       VALUES ($1, $2, $3::JSONB, now())`,
      [this.name, documentKey(doc._id), JSON.stringify(encodeDocument(doc))]
    );
    return doc;
  }

  async _writeMany(client, documents, { upsert = false } = {}) {
    const prepared = documents.map((document) => {
      const doc = cloneDocument(document);
      doc._id ||= new ObjectId();
      return doc;
    });
    if (prepared.length === 0) return prepared;

    const values = [];
    const placeholders = prepared.map((document, index) => {
      const offset = index * 3;
      values.push(this.name, documentKey(document._id), JSON.stringify(encodeDocument(document)));
      return `($${offset + 1}, $${offset + 2}, $${offset + 3}::JSONB)`;
    });
    const conflictClause = upsert
      ? ' ON CONFLICT (collection_name, document_id) DO UPDATE SET document = EXCLUDED.document, updated_at = now()'
      : '';
    await client.query(
      `INSERT INTO app_documents (collection_name, document_id, document) VALUES ${placeholders.join(', ')}${conflictClause}`,
      values
    );
    return prepared;
  }

  find(filter = {}, options = {}) {
    const cursor = new CockroachCursor((queryOptions) => this._load(this.database.pool, filter, false, queryOptions), { filter, projection: options.projection });
    if (options.sort) cursor.sort(options.sort);
    if (options.skip) cursor.skip(options.skip);
    if (options.limit !== undefined) cursor.limit(options.limit);
    return cursor;
  }

  aggregate(pipeline = []) {
    return new CockroachAggregateCursor(() => this._aggregatePipeline(pipeline));
  }

  async *_iterate(filter = {}, batchSize = 1000) {
    let lastDocumentId = '';
    const compiled = compileSqlFilter(filter, 3);
    for (;;) {
      const whereClause = compiled.sql ? ` AND ${compiled.sql}` : '';
      const result = await this.database.pool.query(
        `SELECT document_id, document FROM app_documents
         WHERE collection_name = $1 AND document_id > $2${whereClause}
         ORDER BY document_id ASC LIMIT ${batchSize}`,
        [this.name, lastDocumentId, ...compiled.values]
      );
      if (result.rows.length === 0) return;
      lastDocumentId = result.rows.at(-1).document_id;
      yield result.rows.map((row) => decodeDocument(row.document));
    }
  }

  async _aggregatePipeline(pipeline = []) {
    if (pipeline.length === 0) {
      const documents = [];
      for await (const batch of this._iterate()) documents.push(...batch);
      return documents;
    }

    const sqlResult = await this._trySqlAggregate(pipeline);
    if (sqlResult) return sqlResult;

    if (pipeline.length === 1 && pipeline[0].$facet) {
      const result = {};
      for (const [name, facetPipeline] of Object.entries(pipeline[0].$facet)) {
        result[name] = await this._aggregatePipeline(facetPipeline);
      }
      return [result];
    }

    const firstMatch = pipeline[0]?.$match || {};
    const reductionIndex = pipeline.findIndex((stage) => stage.$group || stage.$count || stage.$bucket);
    const sortIndex = pipeline.findIndex((stage) => stage.$sort);
    const sampleIndex = pipeline.findIndex((stage) => stage.$sample);
    const limitIndex = pipeline.findIndex((stage) => stage.$limit);
    let batchPipeline = pipeline;
    let suffixPipeline = [];
    let stopAt = null;
    if (reductionIndex >= 0) {
      batchPipeline = pipeline.slice(0, reductionIndex + 1);
      suffixPipeline = pipeline.slice(reductionIndex + 1);
    } else if (sortIndex >= 0 && limitIndex > sortIndex) {
      // Keep only each page's top N candidates, then re-sort and limit the
      // union to obtain the global top N without retaining the whole corpus.
      batchPipeline = pipeline.slice(0, limitIndex + 1);
      suffixPipeline = pipeline.slice(sortIndex);
    } else if (sampleIndex >= 0) {
      batchPipeline = pipeline.slice(0, sampleIndex + 1);
      suffixPipeline = pipeline.slice(sampleIndex);
    } else if (limitIndex >= 0) {
      batchPipeline = pipeline.slice(0, limitIndex + 1);
      suffixPipeline = pipeline.slice(limitIndex);
      stopAt = Number(pipeline[limitIndex].$limit);
    }
    const reduced = new Map();
    const collected = [];
    let totalCount = 0;

    for await (const batch of this._iterate(firstMatch)) {
      const rows = new Aggregator(batchPipeline).run(batch);
      const stage = reductionIndex >= 0 ? pipeline[reductionIndex] : null;
      if (stage?.$count) {
        totalCount += Number(rows[0]?.[stage.$count] || 0);
      } else if (stage?.$group || stage?.$bucket) {
        mergeGroupedRows(reduced, rows, stage);
      } else {
        collected.push(...rows);
        if (Number.isFinite(stopAt) && collected.length >= stopAt) break;
      }
    }

    let merged;
    const reductionStage = reductionIndex >= 0 ? pipeline[reductionIndex] : null;
    if (reductionStage?.$count) {
      merged = totalCount > 0 ? [{ [reductionStage.$count]: totalCount }] : [];
    } else if (reductionStage?.$group || reductionStage?.$bucket) {
      merged = [...reduced.values()];
    } else {
      merged = collected;
    }
    return suffixPipeline.length > 0 ? new Aggregator(suffixPipeline).run(merged) : merged;
  }

  async _trySqlAggregate(pipeline) {
    const hasInitialMatch = Boolean(pipeline[0]?.$match);
    const match = hasInitialMatch ? pipeline[0].$match : {};
    const aggregateIndex = hasInitialMatch ? 1 : 0;
    const aggregateStage = pipeline[aggregateIndex];
    const compiled = compileSqlFilter(match);
    if (Object.keys(match).length > 0 && (!compiled.sql || !compiled.exact)) return null;
    const whereClause = compiled.sql ? ` AND ${compiled.sql}` : '';

    if (aggregateStage?.$count && pipeline.length === aggregateIndex + 1) {
      const result = await this.database.pool.query(
        `SELECT count(*)::INT AS count FROM app_documents WHERE collection_name = $1${whereClause}`,
        [this.name, ...compiled.values]
      );
      const count = Number(result.rows[0].count);
      return count > 0 ? [{ [aggregateStage.$count]: count }] : [];
    }

    const group = aggregateStage?.$group;
    const groupEntries = group && Object.entries(group).filter(([field]) => field !== '_id');
    const groupField = typeof group?._id === 'string' && group._id.startsWith('$') ? group._id.slice(1) : null;
    const groupExpression = groupField ? jsonPathExpression(groupField) : null;
    const countField = groupEntries?.length === 1 && groupEntries[0][1]?.$sum === 1 ? groupEntries[0][0] : null;
    const remaining = pipeline.slice(aggregateIndex + 1);
    if (groupExpression && countField && remaining.every((stage) => stage.$sort || stage.$limit)) {
      const result = await this.database.pool.query(
        `SELECT ${groupExpression} AS group_key, count(*)::INT AS count
         FROM app_documents WHERE collection_name = $1${whereClause}
         GROUP BY 1`,
        [this.name, ...compiled.values]
      );
      const grouped = result.rows.map((row) => ({ _id: row.group_key, [countField]: Number(row.count) }));
      return remaining.length > 0 ? new Aggregator(remaining).run(grouped) : grouped;
    }

    return null;
  }

  async findOne(filter = {}, options = {}) {
    return (await this.find(filter, options).limit(1).toArray())[0] ?? null;
  }

  async countDocuments(filter = {}) {
    const compiled = compileSqlFilter(filter);
    if (Object.keys(filter || {}).length === 0 || (compiled.sql && compiled.exact)) {
      const whereClause = compiled.sql ? ` AND ${compiled.sql}` : '';
      const result = await this.database.pool.query(
        `SELECT count(*)::INT AS count FROM app_documents WHERE collection_name = $1${whereClause}`,
        [this.name, ...compiled.values]
      );
      return Number(result.rows[0].count);
    }

    const query = new Query(filter);
    let count = 0;
    for await (const batch of this._iterate(filter)) {
      count += batch.filter((document) => query.test(document)).length;
    }
    return count;
  }

  async estimatedDocumentCount() {
    const result = await this.database.pool.query(
      'SELECT count(*)::INT AS count FROM app_documents WHERE collection_name = $1',
      [this.name]
    );
    return Number(result.rows[0].count);
  }

  async insertOne(document) {
    const doc = cloneDocument(document);
    doc._id ||= new ObjectId();
    await this.database.pool.query(
      `INSERT INTO app_documents (collection_name, document_id, document)
       VALUES ($1, $2, $3::JSONB)`,
      [this.name, documentKey(doc._id), JSON.stringify(encodeDocument(doc))]
    );
    return { acknowledged: true, insertedId: doc._id };
  }

  async insertMany(documents) {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const saved = await this._writeMany(client, documents);
      await client.query('COMMIT');
      return {
        acknowledged: true,
        insertedCount: saved.length,
        insertedIds: Object.fromEntries(saved.map((document, index) => [index, document._id])),
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertMany(documents) {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const saved = await this._writeMany(client, documents, { upsert: true });
      await client.query('COMMIT');
      return { acknowledged: true, upsertedCount: saved.length };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async _update(filter, modifier, options = {}, many = false) {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const documents = await this._load(client, filter, true, {
        limit: many ? null : 1,
        sort: options.sort,
      });
      const query = new Query(filter);
      const matches = documents.filter((document) => query.test(document));
      const orderedMatches = options.sort
        ? new Aggregator([{ $sort: options.sort }]).run(matches)
        : matches;
      const selected = many ? orderedMatches : orderedMatches.slice(0, 1);

      if (selected.length === 0 && options.upsert) {
        const inserted = mutateDocument(equalitySeed(filter), modifier, {
          inserting: true,
          arrayFilters: options.arrayFilters,
          filter,
        });
        inserted._id ||= new ObjectId();
        await this._save(client, inserted);
        await client.query('COMMIT');
        return { acknowledged: true, matchedCount: 0, modifiedCount: 0, upsertedCount: 1, upsertedId: inserted._id, _before: null, _after: cloneDocument(inserted) };
      }

      const before = selected[0] ? cloneDocument(selected[0]) : null;
      let after = null;
      for (const document of selected) {
        const changed = mutateDocument(document, modifier, {
          arrayFilters: options.arrayFilters,
          filter,
        });
        await this._save(client, changed);
        after ||= cloneDocument(changed);
      }
      await client.query('COMMIT');
      return { acknowledged: true, matchedCount: selected.length, modifiedCount: selected.length, upsertedCount: 0, upsertedId: null, _before: before, _after: after };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  updateOne(filter, modifier, options = {}) { return this._update(filter, modifier, options, false); }
  updateMany(filter, modifier, options = {}) { return this._update(filter, modifier, options, true); }

  async findOneAndUpdate(filter, modifier, options = {}) {
    const result = await this.updateOne(filter, modifier, options);
    return cloneDocument(options.returnDocument === 'after' ? result._after : result._before);
  }

  async deleteMany(filter = {}) {
    const documents = await this.find(filter).toArray();
    if (documents.length === 0) return { acknowledged: true, deletedCount: 0 };
    const keys = documents.map((document) => documentKey(document._id));
    await this.database.pool.query(
      'DELETE FROM app_documents WHERE collection_name = $1 AND document_id = ANY($2::TEXT[])',
      [this.name, keys]
    );
    return { acknowledged: true, deletedCount: keys.length };
  }

  async deleteOne(filter = {}) {
    const document = await this.findOne(filter);
    if (!document) return { acknowledged: true, deletedCount: 0 };
    await this.database.pool.query(
      'DELETE FROM app_documents WHERE collection_name = $1 AND document_id = $2',
      [this.name, documentKey(document._id)]
    );
    return { acknowledged: true, deletedCount: 1 };
  }

  async deleteIds(ids) {
    let deletedCount = 0;
    for (let offset = 0; offset < ids.length; offset += 1000) {
      const keys = ids.slice(offset, offset + 1000).map(documentKey);
      const result = await this.database.pool.query(
        'DELETE FROM app_documents WHERE collection_name = $1 AND document_id = ANY($2::TEXT[])',
        [this.name, keys]
      );
      deletedCount += result.rowCount || 0;
    }
    return { acknowledged: true, deletedCount };
  }

  async bulkWrite(operations, { ordered = true } = {}) {
    let insertedCount = 0;
    let matchedCount = 0;
    let modifiedCount = 0;
    let deletedCount = 0;
    let upsertedCount = 0;
    const executeOperation = async (operation) => {
      if (operation.insertOne) {
        await this.insertOne(operation.insertOne.document);
        return { insertedCount: 1 };
      } else if (operation.updateOne) {
        const { filter, update, ...options } = operation.updateOne;
        const result = await this.updateOne(filter, update, options);
        return result;
      } else if (operation.updateMany) {
        const { filter, update, ...options } = operation.updateMany;
        const result = await this.updateMany(filter, update, options);
        return result;
      } else if (operation.deleteOne) {
        return this.deleteOne(operation.deleteOne.filter);
      } else if (operation.deleteMany) {
        return this.deleteMany(operation.deleteMany.filter);
      } else {
        throw new Error(`Unsupported Cockroach bulk operation: ${Object.keys(operation)[0]}`);
      }
    };
    const collect = (result) => {
      insertedCount += result?.insertedCount || 0;
      matchedCount += result?.matchedCount || 0;
      modifiedCount += result?.modifiedCount || 0;
      deletedCount += result?.deletedCount || 0;
      upsertedCount += result?.upsertedCount || 0;
    };

    if (ordered) {
      for (const operation of operations) {
        collect(await executeOperation(operation));
      }
    } else {
      (await Promise.all(operations.map(executeOperation))).forEach(collect);
    }
    return { acknowledged: true, insertedCount, matchedCount, modifiedCount, deletedCount, upsertedCount };
  }

  async distinct(field, filter = {}) {
    const documents = await this.find(filter).toArray();
    return [...new Set(documents.map((document) => field.split('.').reduce((value, key) => value?.[key], document)).flat().filter((value) => value !== undefined))];
  }

  async createIndex(_keys, options = {}) { return options.name || `${this.name}_compat_index`; }
  async drop() { await this.deleteMany({}); return true; }
}

export class CockroachDocumentDatabase {
  constructor(pool) {
    this.pool = pool;
  }

  collection(name) {
    return new CockroachCollection(this, name);
  }

  async initialize() {
    await this.pool.query(SCHEMA_SQL);
    return this;
  }

  async close() {
    await this.pool.end();
  }
}

export async function connectCockroachDocumentDatabase(connectionString) {
  const url = connectionString || process.env.POSTGRES_URL || process.env.DATABASE_URL || process.env.COCKROACH_DATABASE_URL;
  if (!url) throw new Error('Database connection URL (POSTGRES_URL, DATABASE_URL, or COCKROACH_DATABASE_URL) is required for PostgreSQL/CockroachDB');
  const pool = new Pool({
    connectionString: url,
    max: Number.parseInt(process.env.POSTGRES_POOL_SIZE || process.env.COCKROACH_POOL_SIZE || '10', 10),
    min: 0,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
  const database = new CockroachDocumentDatabase(pool);
  await database.initialize();
  return database;
}

export { compileSqlFilter, compileSqlSort, decodeDocument, encodeDocument, equalitySeed, mutateDocument, SCHEMA_SQL };
