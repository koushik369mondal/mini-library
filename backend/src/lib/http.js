export class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

export const json = (statusCode, data) => ({
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data)
});

export const ok = (data) => json(200, data);
export const created = (data) => json(201, data);

export function parseBody(event) {
    if (!event.body) return {};
    try {
        const raw = event.isBase64Encoded
            ? Buffer.from(event.body, 'base64').toString('utf8')
            : event.body;
        return JSON.parse(raw);
    } catch {
        throw new HttpError(400, 'Invalid JSON body');
    }
}

export function router(routes) {
    return async (event) => {
        try {
            const fn = routes[event.routeKey];
            if (!fn) throw new HttpError(404, 'Route not found');
            return await fn(event);
        } catch (err) {
            if (err instanceof HttpError) {
                return json(err.status, { message: err.message });
            }
            console.error('Unhandled error:', err);
            return json(500, { message: 'Internal server error' });
        }
    };
}
