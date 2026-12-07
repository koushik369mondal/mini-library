import jwt from 'jsonwebtoken';
import { HttpError } from './http.js';

const SECRET = process.env.JWT_SECRET;

export function signToken(user) {
    return jwt.sign(
        { sub: user.mobile, role: user.role, name: user.name },
        SECRET,
        { algorithm: 'HS256', expiresIn: '8h' }
    );
}

export function requireUser(event) {
    const auth = event.headers?.authorization || event.headers?.Authorization || '';
    if (!auth.startsWith('Bearer ')) {
        throw new HttpError(401, 'Missing or invalid token');
    }
    try {
        const payload = jwt.verify(auth.slice(7), SECRET, { algorithms: ['HS256'] });
        return { mobile: payload.sub, role: payload.role, name: payload.name };
    } catch {
        throw new HttpError(401, 'Invalid or expired token');
    }
}

export function requireAdmin(event) {
    const user = requireUser(event);
    if (user.role !== 'admin') {
        throw new HttpError(403, 'Access Denied');
    }
    return user;
}
