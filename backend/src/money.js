import Decimal from 'decimal.js';

// Exact RON arithmetic. MySQL DECIMAL values arrive as strings; responses use two-decimal strings.
export const Money = Decimal.clone({ precision: 40 });
export const money = value => new Money(value).toFixed(2);
