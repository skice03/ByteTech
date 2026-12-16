import Decimal from 'decimal.js';
import { HttpError } from './errors.js';

// Exact RON arithmetic. MySQL DECIMAL values arrive as strings; responses use two-decimal strings.
export const Money = Decimal.clone({ precision: 40 });
export const money = value => new Money(value).toFixed(2);

// Checkout and payment must agree before the cart is cleared or stock is held.
export function assertPayableTotal(value) {
  const total = new Money(value);
  if (!total.isFinite() || total.decimalPlaces() > 2 || total.lt('0.01') || total.gt('999999.99')) {
    throw new HttpError(409, 'Order total including delivery must be between 0.01 and 999999.99 RON.');
  }
}
