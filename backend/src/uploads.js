import { randomUUID } from 'node:crypto';
import { mkdir, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';

// Uploaded product photos live outside Git in backend/uploads (or UPLOAD_DIR) and are served at /uploads.
export const defaultUploadDir = fileURLToPath(new URL('../uploads', import.meta.url));
export const maxImageBytes = 2 * 1024 * 1024;
export const productImagePrefix = '/uploads/products/';

// Trust the file's bytes, never its name or the browser's declared type. SVG is refused because it can carry script.
export function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpg';
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export async function saveProductImage(uploadDir, buffer, extension) {
  const directory = path.join(uploadDir, 'products');
  await mkdir(directory, { recursive: true });
  const name = `${randomUUID()}.${extension}`;
  await writeFile(path.join(directory, name), buffer, { flag: 'wx' });
  return productImagePrefix + name;
}

export async function removeProductImage(uploadDir, url) {
  const match = /^\/uploads\/products\/([0-9a-f-]{36}\.(?:png|jpg|webp))$/.exec(url ?? '');
  if (!match) return; // Seeded illustrations are served by the React app and are never deleted here.
  await unlink(path.join(uploadDir, 'products', match[1])).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export function serveUploads(uploadDir) {
  const router = express.Router();
  router.use('/products', express.static(path.join(uploadDir, 'products'), {
    dotfiles: 'deny', index: false, redirect: false, maxAge: '7d', immutable: true,
    setHeaders(res) { res.set('Content-Security-Policy', "default-src 'none'"); }
  }));
  return router;
}
