import { HttpError } from '../errors.js';
import { object, positiveInteger, text } from '../validation.js';

export const orderStatuses = ['new', 'paid', 'shipped', 'delivered', 'cancelled'];
const maxStock = 1000000;

function finish(result, fields) {
  if (Object.keys(fields).length) throw new HttpError(400, 'Validation failed.', fields);
  if (!Object.keys(result).length) throw new HttpError(400, 'Send at least one field to change.');
  return result;
}

function flag(value, name, fields) {
  if (typeof value !== 'boolean') fields[name] = 'Must be true or false.';
  return value;
}

export function categoryInput(body, creating) {
  object(body, ['name', 'isActive']);
  const fields = {}, result = {};
  if (creating || body.name !== undefined) result.name = text(body.name, 'name', 100, fields);
  if (body.isActive !== undefined) result.isActive = flag(body.isActive, 'isActive', fields);
  return finish(result, fields);
}

export function productInput(body, creating) {
  object(body, ['categoryId', 'name', 'description', 'price', 'stockQuantity', 'isActive']);
  const fields = {}, result = {};
  const has = name => creating || body[name] !== undefined;
  if (has('categoryId')) {
    try { result.categoryId = positiveInteger(body.categoryId, 'categoryId'); } catch { fields.categoryId = 'Choose a category.'; }
  }
  if (has('name')) result.name = text(body.name, 'name', 200, fields);
  if (has('description')) result.description = text(body.description, 'description', 5000, fields);
  if (has('price')) {
    // Money is exchanged as a decimal string, exactly as the catalog API returns it.
    if (typeof body.price !== 'string' || !/^\d{1,8}(\.\d{1,2})?$/.test(body.price.trim())) {
      fields.price = 'Enter a price in RON such as 199.99 (up to 99999999.99).';
    } else result.price = body.price.trim();
  }
  if (has('stockQuantity')) {
    if (!Number.isSafeInteger(body.stockQuantity) || body.stockQuantity < 0 || body.stockQuantity > maxStock) {
      fields.stockQuantity = `Enter a whole number from 0 to ${maxStock}.`;
    } else result.stockQuantity = body.stockQuantity;
  }
  if (body.isActive !== undefined) result.isActive = flag(body.isActive, 'isActive', fields);
  return finish(result, fields);
}

export function altTextInput(value, fallback) {
  if (value === undefined || value === '') return fallback;
  const fields = {};
  const result = text(value, 'altText', 255, fields);
  if (Object.keys(fields).length) throw new HttpError(400, 'Validation failed.', fields);
  return result;
}

const allowedListQuery = (query, allowed) => {
  if (Object.keys(query).some(key => !allowed.includes(key))) throw new HttpError(400, 'Unsupported query parameter.');
  for (const key of allowed) {
    if (query[key] !== undefined && typeof query[key] !== 'string') throw new HttpError(400, `Invalid ${key}.`);
  }
};

export function pageNumber(value) {
  if (value === undefined) return 1;
  if (!/^[1-9]\d{0,4}$/.test(value)) throw new HttpError(400, 'page must be an integer between 1 and 10000.');
  const page = Number(value);
  if (page > 10000) throw new HttpError(400, 'page must be an integer between 1 and 10000.');
  return page;
}

export function productListQuery(query) {
  allowedListQuery(query, ['q', 'categoryId', 'page']);
  const q = query.q?.trim() || undefined;
  if (q && [...q].length > 200) throw new HttpError(400, 'Search for up to 200 characters.');
  let categoryId;
  if (query.categoryId !== undefined && query.categoryId !== '') {
    if (!/^[1-9]\d{0,9}$/.test(query.categoryId)) throw new HttpError(400, 'Invalid category ID.');
    categoryId = positiveInteger(Number(query.categoryId), 'categoryId');
  }
  return { q, categoryId, page: pageNumber(query.page) };
}

export function orderListQuery(query) {
  allowedListQuery(query, ['status', 'page']);
  const status = query.status || undefined;
  if (status && !orderStatuses.includes(status)) throw new HttpError(400, `status must be one of ${orderStatuses.join(', ')}.`);
  return { status, page: pageNumber(query.page) };
}
