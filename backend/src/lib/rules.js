import { HttpError } from './http.js';

export const PAGE_SIZE = 10;
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const UPLOAD_TYPES = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg'
};

export const CATEGORIES = [
    'Fiction', 'Science', 'Technology', 'History',
    'Business', 'Self-Help', 'Kids', 'Biography'
];

export const FLOW = {
    REQUESTED: ['APPROVED', 'CANCELLED'],
    APPROVED: ['ISSUED', 'CANCELLED'],
    ISSUED: ['RETURNED'],
    RETURNED: [],
    CANCELLED: []
};

export function validateMobile(mobile) {
    const clean = String(mobile || '').trim();
    if (!/^[6-9]\d{9}$/.test(clean)) {
        throw new HttpError(400, 'Enter a valid 10-digit mobile number');
    }
    return clean;
}

export function validateText(val, field, min = 2, max = 120) {
    const clean = String(val || '').trim();
    if (clean.length < min || clean.length > max) {
        throw new HttpError(400, `${field} must be between ${min} and ${max} characters`);
    }
    return clean;
}

export function validateCopies(val) {
    const num = Number(val);
    if (!Number.isInteger(num) || num < 1 || num > 1000) {
        throw new HttpError(400, 'Total copies must be a whole number between 1 and 1000');
    }
    return num;
}

export function paginate(items, pageParam) {
    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const page = Math.min(Math.max(1, parseInt(pageParam, 10) || 1), totalPages);
    const start = (page - 1) * PAGE_SIZE;
    return {
        items: items.slice(start, start + PAGE_SIZE),
        page,
        pageSize: PAGE_SIZE,
        total,
        totalPages
    };
}
