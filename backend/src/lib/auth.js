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
    const header = event.headers?.authorization || event.headers?.Authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new HttpError(401, 'Please log in first');

    try {
        const p = jwt.verify(token, SECRET, { algorithms: ['HS256'] });
        return { mobile: p.sub, role: p.role, name: p.name };
    } catch {
        throw new HttpError(401, 'Session expired. Please log in again');
    }
}

// TRAP 3 (Role Check) - the real protection lives here, on the server.
export function requireAdmin(event) {
    const user = requireUser(event);
    if (user.role !== 'admin') throw new HttpError(403, 'Access Denied');
    return user;
}