import { Router } from 'express';
import Decimal from 'decimal.js';
import { HttpError } from '../errors.js';
import { sortOrders } from './store.js';
import { pathId } from '../validation.js';

export const pageSize = 24;
const maxPage = 10000;

function listQuery(query) {
  const allowed = ['page', 'categoryId', 'minPrice', 'maxPrice', 'availability', 'sort'];
  if (Object.keys(query).some(key => !allowed.includes(key))) throw new HttpError(400, 'Unsupported query parameter.');
  let page = 1;
  if (query.page !== undefined) {
    if (typeof query.page !== 'string' || !/^[1-9]\d{0,4}$/.test(query.page) || Number(query.page) > maxPage) {
      throw new HttpError(400, `page must be an integer between 1 and ${maxPage}.`);
    }
    page = Number(query.page);
  }
  const categoryId = query.categoryId === undefined ? undefined : pathId(query.categoryId, 'category');
  const { minPrice, maxPrice, availability, sort } = query;
  for (const price of [minPrice, maxPrice]) {
    if (price !== undefined && (typeof price !== 'string' || !/^\d{1,8}(?:\.\d{1,2})?$/.test(price))) {
      throw new HttpError(400, 'Enter a non-negative RON price with up to two decimal places.');
    }
  }
  if (minPrice !== undefined && maxPrice !== undefined && new Decimal(minPrice).gt(maxPrice)) {
    throw new HttpError(400, 'Minimum price cannot exceed maximum price.');
  }
  if (availability !== undefined && !['in-stock', 'out-of-stock'].includes(availability)) {
    throw new HttpError(400, 'Invalid availability filter.');
  }
  if (sort !== undefined && (typeof sort !== 'string' || !Object.hasOwn(sortOrders, sort))) {
    throw new HttpError(400, 'Invalid product sort order.');
  }
  return { page, categoryId, minPrice, maxPrice, availability, sort };
}

const money = value => new Decimal(value).toFixed(2);
const category = row => ({ id: row.categoryId, name: row.categoryName });

function summary(row) {
  return {
    id: row.id, name: row.name, price: money(row.price), currency: 'RON',
    averageRating: row.averageRating == null ? null : Number(row.averageRating), reviewCount: Number(row.reviewCount ?? 0),
    stockQuantity: row.stockQuantity, isAvailable: row.stockQuantity > 0, category: category(row),
    image: row.imageUrl ? { url: row.imageUrl, altText: row.imageAlt } : null
  };
}

export function createCatalogRoutes({ store }) {
  const router = Router();
  router.get('/categories', async (req, res) => {
    res.json({ categories: await store.listCategories() });
  });
  router.get('/categories/:categoryId', async (req, res) => {
    const found = await store.findCategory(pathId(req.params.categoryId, 'category'));
    if (!found) throw new HttpError(404, 'Category not found.');
    res.json({ category: found });
  });
  async function sendProductPage(res, { page, ...filters }, searchTerm) {
    if (filters.categoryId && !await store.findCategory(filters.categoryId)) throw new HttpError(404, 'Category not found.');
    const { rows, total } = await store.listProducts({ ...filters, searchTerm, limit: pageSize, offset: (page - 1) * pageSize });
    res.json({
      products: rows.map(summary),
      pagination: { page, pageSize, totalItems: total, totalPages: Math.ceil(total / pageSize) }
    });
  }
  router.get('/products', (req, res) => sendProductPage(res, listQuery(req.query)));
  router.get('/products/search', (req, res) => {
    const { q, ...filters } = req.query;
    const term = typeof q === 'string' ? q.trim() : '';
    if (!term || [...term].length > 200) throw new HttpError(400, 'Enter a product name between 1 and 200 characters.');
    return sendProductPage(res, listQuery(filters), term);
  });
  router.get('/products/:productId', async (req, res) => {
    const row = await store.findProduct(pathId(req.params.productId));
    if (!row) throw new HttpError(404, 'Product not found.');
    const { image, ...rest } = summary(row);
    res.json({ product: { ...rest, description: row.description, images: row.images } });
  });
  return router;
}
