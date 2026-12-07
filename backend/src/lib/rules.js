import { HttpError } from './http.js';

export const PAGE_SIZE = 10;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024; // 2 MB
export const UPLOAD_TYPES = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg' };

export const CATEGORIES = [
    'Fiction',
    'Science',
    'Technology',
    'History',
    'Business',
    'Self-Help',
    'Kids',
    'Biography',
];

// TRAP 4 (Status Flow) - the only moves allowed. Anything else is a "jump".
export const FLOW = {
    REQUESTED: ['APPROVED', 'CANCELLED'],
    APPROVED: ['ISSUED', 'CANCELLED'],
    ISSUED: ['RETURNED'],
    RETURNED: [],
    CANCELLED: [],
};

export const isMobile = (v) => typeof v === 'string' && /^[6-9]\d{9}$/.test(v);

export function text(value, label, min = 1, max = 120) {
    const v = typeof value === 'string' ? value.trim() : '';
    if (v.length < min || v.length > max) {
        throw new HttpError(400, `${label} must be ${min}-${max} characters`);
    }
    return v;
}

export function wholeNumber(value, label, min, max) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < min || n > max) {
        throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}`);
    }
    return n;
}

export function paginate(items, pageParam) {
    const totalPages = Math.max(1, Math.ceil(items.length / PAGE_SIZE));
    const page = Math.min(Math.max(1, parseInt(pageParam ?? '1', 10) || 1), totalPages);
    const start = (page - 1) * PAGE_SIZE;
    return {
        items: items.slice(start, start + PAGE_SIZE),
        page,
        pageSize: PAGE_SIZE,
        total: items.length,
        totalPages,
    };
}