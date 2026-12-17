import { Router } from 'express';
import multer from 'multer';
import { withTransaction } from '../database.js';
import { HttpError } from '../errors.js';
import { money } from '../money.js';
import { availableStock, reservedStock } from '../stock/store.js';
import { object, pathId } from '../validation.js';
import { detectImageType, maxImageBytes, removeProductImage, saveProductImage } from '../uploads.js';
import { altTextInput, categoryInput, productInput, productListQuery } from './validation.js';

export const adminPageSize = 25;
const maxImagesPerProduct = 8;

const categoryColumns = `c.id, c.name, c.is_active AS isActive,
  (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS productCount`;

function formatCategory(row) {
  return { id: row.id, name: row.name, isActive: Boolean(row.isActive), productCount: Number(row.productCount) };
}

const productColumns = `p.id, p.name, p.description, p.price, p.stock_quantity AS stockQuantity, p.is_active AS isActive,
  ${availableStock} AS availableQuantity, ${reservedStock} AS reservedQuantity,
  c.id AS categoryId, c.name AS categoryName, c.is_active AS categoryActive,
  (SELECT image.url FROM product_images image WHERE image.product_id = p.id ORDER BY image.sort_order, image.id LIMIT 1) AS imageUrl`;

function formatProduct(row) {
  return {
    id: row.id, name: row.name, description: row.description, price: money(row.price), currency: 'RON',
    stockQuantity: row.stockQuantity, reservedQuantity: Number(row.reservedQuantity), availableQuantity: Number(row.availableQuantity),
    isActive: Boolean(row.isActive),
    category: { id: row.categoryId, name: row.categoryName, isActive: Boolean(row.categoryActive) },
    imageUrl: row.imageUrl
  };
}

async function findProduct(connection, productId) {
  const [[row]] = await connection.execute(`SELECT ${productColumns}
    FROM products p JOIN categories c ON c.id = p.category_id WHERE p.id = ?`, [productId]);
  if (!row) return null;
  const [images] = await connection.execute(`SELECT id, url, alt_text AS altText, sort_order AS sortOrder
    FROM product_images WHERE product_id = ? ORDER BY sort_order, id`, [productId]);
  return { ...formatProduct(row), images };
}

async function lockProduct(tx, productId) {
  const [[product]] = await tx.execute('SELECT id, name FROM products WHERE id = ? FOR UPDATE', [productId]);
  if (!product) throw new HttpError(404, 'Product not found.');
  return product;
}

async function requireCategory(connection, categoryId) {
  const [[category]] = await connection.execute('SELECT id FROM categories WHERE id = ? FOR SHARE', [categoryId]);
  if (!category) throw new HttpError(400, 'Validation failed.', { categoryId: 'Choose an existing category.' });
}

function duplicateName(error) {
  if (error.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'A category with this name already exists.');
  throw error;
}

export function createAdminCatalogStore(db, uploadDir) {
  return {
    async listCategories() {
      const [rows] = await db.execute(`SELECT ${categoryColumns} FROM categories c ORDER BY c.name`);
      return rows.map(formatCategory);
    },
    async findCategory(categoryId) {
      const [[row]] = await db.execute(`SELECT ${categoryColumns} FROM categories c WHERE c.id = ?`, [categoryId]);
      if (!row) throw new HttpError(404, 'Category not found.');
      return formatCategory(row);
    },
    async createCategory({ name, isActive = true }) {
      const [result] = await db.execute('INSERT INTO categories (name, is_active) VALUES (?, ?)', [name, isActive]).catch(duplicateName);
      return { id: result.insertId, name, isActive, productCount: 0 };
    },
    async updateCategory(categoryId, changes) {
      const columns = { name: 'name', isActive: 'is_active' };
      const entries = Object.entries(changes);
      const [result] = await db.execute(`UPDATE categories SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')} WHERE id = ?`,
        [...entries.map(([, value]) => value), categoryId]).catch(duplicateName);
      if (!result.affectedRows) throw new HttpError(404, 'Category not found.');
      return this.findCategory(categoryId);
    },
    async deleteCategory(categoryId) {
      try {
        const [result] = await db.execute('DELETE FROM categories WHERE id = ?', [categoryId]);
        if (!result.affectedRows) throw new HttpError(404, 'Category not found.');
      } catch (error) {
        if (error.code === 'ER_ROW_IS_REFERENCED_2') {
          throw new HttpError(409, 'Move or delete all products in this category first, including hidden ones.');
        }
        throw error;
      }
    },
    async listProducts({ q, categoryId, page }) {
      const conditions = [], params = [];
      if (categoryId) { conditions.push('p.category_id = ?'); params.push(categoryId); }
      if (q) { conditions.push('LOCATE(?, p.name) > 0'); params.push(q); }
      const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
      const from = `FROM products p JOIN categories c ON c.id = p.category_id ${where}`;
      const [[{ total }]] = await db.execute(`SELECT COUNT(*) AS total ${from}`, params);
      const [rows] = await db.execute(`SELECT ${productColumns} ${from} ORDER BY p.id LIMIT ? OFFSET ?`,
        [...params, String(adminPageSize), String((page - 1) * adminPageSize)]);
      return {
        products: rows.map(formatProduct),
        pagination: { page, pageSize: adminPageSize, totalItems: Number(total), totalPages: Math.ceil(Number(total) / adminPageSize) }
      };
    },
    findProduct: productId => findProduct(db, productId),
    async createProduct({ categoryId, name, description, price, stockQuantity, isActive = true }) {
      return withTransaction(db, async tx => {
        await requireCategory(tx, categoryId);
        const [result] = await tx.execute(`INSERT INTO products (category_id, name, description, price, stock_quantity, is_active)
          VALUES (?, ?, ?, ?, ?, ?)`, [categoryId, name, description, price, stockQuantity, isActive]);
        return findProduct(tx, result.insertId);
      });
    },
    async updateProduct(productId, changes) {
      return withTransaction(db, async tx => {
        // The same product lock as cart, checkout and payment, so holds cannot change underneath this check.
        await lockProduct(tx, productId);
        if (changes.categoryId) await requireCategory(tx, changes.categoryId);
        if (changes.stockQuantity !== undefined) {
          const [[{ reserved }]] = await tx.execute(`SELECT ${reservedStock} AS reserved FROM products p WHERE p.id = ?`, [productId]);
          if (changes.stockQuantity < Number(reserved)) {
            throw new HttpError(409, `${reserved} units are reserved by open orders. Stock cannot go below ${reserved}.`,
              { stockQuantity: `Enter at least ${reserved}.` });
          }
        }
        const columns = { categoryId: 'category_id', name: 'name', description: 'description', price: 'price',
          stockQuantity: 'stock_quantity', isActive: 'is_active' };
        const entries = Object.entries(changes);
        await tx.execute(`UPDATE products SET ${entries.map(([key]) => `${columns[key]} = ?`).join(', ')} WHERE id = ?`,
          [...entries.map(([, value]) => value), productId]);
        return findProduct(tx, productId);
      }, { readCommitted: true });
    },
    async deleteProduct(productId) {
      const images = await withTransaction(db, async tx => {
        await lockProduct(tx, productId);
        const [rows] = await tx.execute('SELECT url FROM product_images WHERE product_id = ?', [productId]);
        // Foreign keys protect all order lines and cascade removal to cart and image rows.
        try {
          await tx.execute('DELETE FROM products WHERE id = ?', [productId]);
        } catch (error) {
          if (error.code === 'ER_ROW_IS_REFERENCED_2') {
            throw new HttpError(409, 'This product belongs to an order. Uncheck “Visible in the store” and save to hide it instead.');
          }
          throw error;
        }
        return rows;
      });
      // Only remove uploaded files once the deletion has committed.
      for (const { url } of images) {
        await removeProductImage(uploadDir, url).catch(error => console.warn('Product image cleanup failed', error.code));
      }
    },
    async addImage(productId, buffer, extension, altText) {
      const url = await saveProductImage(uploadDir, buffer, extension);
      try {
        return await withTransaction(db, async tx => {
          const product = await lockProduct(tx, productId);
          const [[{ count, next }]] = await tx.execute(`SELECT COUNT(*) AS count, COALESCE(MAX(sort_order) + 1, 0) AS next
            FROM product_images WHERE product_id = ?`, [productId]);
          if (Number(count) >= maxImagesPerProduct) throw new HttpError(409, `A product can have at most ${maxImagesPerProduct} images.`);
          await tx.execute('INSERT INTO product_images (product_id, url, alt_text, sort_order) VALUES (?, ?, ?, ?)',
            [productId, url, altText ?? `Photo of ${product.name}`.slice(0, 255), Number(next)]);
          return findProduct(tx, productId);
        });
      } catch (error) {
        await removeProductImage(uploadDir, url);
        throw error;
      }
    },
    async makeImagePrimary(productId, imageId) {
      return withTransaction(db, async tx => {
        await lockProduct(tx, productId);
        const [[image]] = await tx.execute('SELECT sort_order AS sortOrder FROM product_images WHERE id = ? AND product_id = ?',
          [imageId, productId]);
        if (!image) throw new HttpError(404, 'Image not found.');
        if (image.sortOrder !== 0) {
          // Move the chosen image aside, shift the earlier ones down by one, then place it first. Keeps sort orders unique.
          await tx.execute('UPDATE product_images SET sort_order = 65535 WHERE id = ?', [imageId]);
          await tx.execute(`UPDATE product_images SET sort_order = sort_order + 1
            WHERE product_id = ? AND sort_order < ? ORDER BY sort_order DESC`, [productId, image.sortOrder]);
          await tx.execute('UPDATE product_images SET sort_order = 0 WHERE id = ?', [imageId]);
        }
        return findProduct(tx, productId);
      });
    },
    async removeImage(productId, imageId) {
      const { product, url } = await withTransaction(db, async tx => {
        await lockProduct(tx, productId);
        const [[image]] = await tx.execute('SELECT url FROM product_images WHERE id = ? AND product_id = ?', [imageId, productId]);
        if (!image) throw new HttpError(404, 'Image not found.');
        await tx.execute('DELETE FROM product_images WHERE id = ?', [imageId]);
        return { product: await findProduct(tx, productId), url: image.url };
      });
      await removeProductImage(uploadDir, url);
      return product;
    }
  };
}

function receiveImage(req, res, next) {
  if (!req.is('multipart/form-data')) throw new HttpError(415, 'Upload the image as multipart/form-data.');
  const upload = multer({ storage: multer.memoryStorage(),
    limits: { fileSize: maxImageBytes, files: 1, fields: 1, fieldSize: 1024, parts: 2 } }).single('image');
  upload(req, res, error => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return next(new HttpError(413, 'Images must be 2 MB or smaller.'));
    if (error instanceof multer.MulterError) return next(new HttpError(400, 'Send one image file in the "image" field and an optional "altText".'));
    next(error);
  });
}

function permanentDelete(query) {
  if (!Object.keys(query).length) return false;
  if (Object.keys(query).length === 1 && query.permanent === 'true') return true;
  throw new HttpError(400, 'Use permanent=true to delete permanently or omit it to hide.');
}

export function adminCatalogRoutes({ store, security }) {
  const router = Router();
  const json = security.requireJsonWrite;
  router.get('/categories', async (req, res) => res.json({ categories: await store.listCategories() }));
  router.post('/categories', json, async (req, res) => {
    res.status(201).json({ category: await store.createCategory(categoryInput(req.body, true)) });
  });
  router.get('/categories/:id', async (req, res) => {
    res.json({ category: await store.findCategory(pathId(req.params.id, 'category')) });
  });
  router.patch('/categories/:id', json, async (req, res) => {
    res.json({ category: await store.updateCategory(pathId(req.params.id, 'category'), categoryInput(req.body, false)) });
  });
  // Existing clients use DELETE to hide. Permanent deletion requires explicit opt-in.
  router.delete('/categories/:id', async (req, res) => {
    const id = pathId(req.params.id, 'category');
    if (!permanentDelete(req.query)) return res.json({ category: await store.updateCategory(id, { isActive: false }) });
    await store.deleteCategory(id);
    res.sendStatus(204);
  });
  router.get('/products', async (req, res) => res.json(await store.listProducts(productListQuery(req.query))));
  router.post('/products', json, async (req, res) => {
    res.status(201).json({ product: await store.createProduct(productInput(req.body, true)) });
  });
  router.get('/products/:id', async (req, res) => {
    const product = await store.findProduct(pathId(req.params.id));
    if (!product) throw new HttpError(404, 'Product not found.');
    res.json({ product });
  });
  router.patch('/products/:id', json, async (req, res) => {
    res.json({ product: await store.updateProduct(pathId(req.params.id), productInput(req.body, false)) });
  });
  router.delete('/products/:id', async (req, res) => {
    const id = pathId(req.params.id);
    if (!permanentDelete(req.query)) return res.json({ product: await store.updateProduct(id, { isActive: false }) });
    await store.deleteProduct(id);
    res.sendStatus(204);
  });
  router.post('/products/:id/images', receiveImage, async (req, res) => {
    const productId = pathId(req.params.id);
    if (!req.file) throw new HttpError(400, 'Choose an image file to upload.');
    const extension = detectImageType(req.file.buffer);
    if (!extension) throw new HttpError(415, 'Upload a PNG, JPEG or WebP image.');
    const altText = altTextInput(req.body?.altText, undefined);
    res.status(201).json({ product: await store.addImage(productId, req.file.buffer, extension, altText) });
  });
  router.post('/products/:id/images/:imageId/primary', json, async (req, res) => {
    object(req.body, []);
    res.json({ product: await store.makeImagePrimary(pathId(req.params.id), pathId(req.params.imageId, 'image')) });
  });
  router.delete('/products/:id/images/:imageId', async (req, res) => {
    res.json({ product: await store.removeImage(pathId(req.params.id), pathId(req.params.imageId, 'image')) });
  });
  return router;
}
